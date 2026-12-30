// NIGHTFALL — online rooms over a public MQTT broker (secure WebSocket).
// No account, no key, works from a static page. The MQTT client is written
// here: CONNECT / SUBSCRIBE / PUBLISH QoS0 / PINGREQ is all a room needs.
const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
// ?broker=wss://host:port/mqtt overrides the list, so a test can point the game
// at a broker it can actually reach
const OVERRIDE = (() => { try { return new URLSearchParams(location.search).get('broker') || ''; } catch (e) { return ''; } })();
const step = (m) => { const w = globalThis; (w.__netlog || (w.__netlog = [])).push(Date.now() % 1000000 + ' ' + m); };
const enc = new TextEncoder();
const dec = new TextDecoder();

const varint = (n) => { const b = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 0x80; b.push(d); } while (n > 0); return b; };
const mstr = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
const pkt = (type, flags, body) => new Uint8Array([(type << 4) | flags, ...varint(body.length), ...body]);

export class Net {
  constructor() {
    this.id = 'p' + Math.random().toString(36).slice(2, 9);
    this.ws = null;
    this.status = 'offline';
    this.code = null;
    this.secret = null;
    this.base = null;
    this.me = null;
    this.peers = new Map();       // peer id -> {id,name,ready,host,squad,seen}
    this.onPeers = null;
    this.onState = null;
    this.onChat = null;
    this.onEvent = null;
    this.onStatus = null;
    this._buf = new Uint8Array(0);
    this._pid = 1;
    this._ping = null;
    this._pres = null;
    this._sweep = null;
    this._try = 0;
    this._broker = 0;
    this._retryT = null;
    this._want = false;
  }

  _setStatus(s) { this.status = s; if (this.onStatus) this.onStatus(s); }

  topic(leaf) { return 'nightfall/' + this.code + '/' + this.secret + '/' + leaf; }

  join(code, secret, me) {
    this.code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    this.secret = String(secret || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
    this.me = me;
    this.base = 'nightfall/' + this.code + '/' + this.secret + '/';
    this._want = true;
    step('join code=' + this.code + ' secret=' + (this.secret ? this.secret.length : 0));
    if (!this.secret) { this._setStatus('no-secret'); return; }
    this._open();
  }

  // Two brokers are opened at the same time and whichever handshake finishes
  // first wins. A cold EMQX handshake from some networks takes ten seconds or
  // more, and a player staring at CREATE ROOM cannot tell that from broken.
  _open() {
    this._closeAll();
    const urls = OVERRIDE
      ? [OVERRIDE]
      : [BROKERS[this._broker % BROKERS.length], BROKERS[(this._broker + 1) % BROKERS.length]];
    this._setStatus(this._try ? 'reconnecting' : 'connecting');
    const race = { done: false, socks: [] };
    this._race = race;
    const giveUp = () => {
      if (race.done) return;
      race.done = true;
      for (const s of race.socks) { try { s.close(); } catch (e) { } }
      race.socks = [];
      this.ws = null;
      step('open timeout');
      if (this._want) this._retry();
    };
    for (const url of urls) {
      let ws;
      step('open ' + url);
      try { ws = new WebSocket(url, 'mqtt'); } catch (e) { step('ctor throw'); continue; }
      ws.binaryType = 'arraybuffer';
      race.socks.push(ws);
      ws.onopen = () => {
        if (race.done) { try { ws.close(); } catch (e) { } return; }
        race.done = true;
        clearTimeout(this._openT);
        for (const s of race.socks) if (s !== ws) { try { s.close(); } catch (e) { } }
        race.socks = [];
        step('onopen ' + url.replace('wss://', '').split('/')[0]);
        this._live(ws);
      };
      ws.onmessage = (ev) => { if (this.ws === ws) this._onData(new Uint8Array(ev.data)); };
      ws.onerror = () => { step('onerror'); };
      ws.onclose = (ev) => {
        if (this.ws !== ws) return;
        step('onclose ' + (ev && ev.code));
        clearInterval(this._ping); clearInterval(this._pres); clearInterval(this._sweep);
        this.ws = null;
        if (this._want) this._retry();
      };
    }
    clearTimeout(this._openT);
    this._openT = setTimeout(giveUp, 3500);
  }

  _live(ws) {
    this.ws = ws;
    this._buf = new Uint8Array(0);
    const cid = 'nf-' + this.id + '-' + Math.random().toString(36).slice(2, 6);
    const body = [...mstr('MQTT'), 4, 0x02, 0, 60, ...mstr(cid)];
    try { ws.send(pkt(1, 0, body)); } catch (e) { }
    this._setStatus('connected');
    this._try = 0;
    for (const leaf of ['state', 'chat', 'signal', 'presence']) this._sub(this.topic(leaf));
    step('subscribed ' + this.topic('state'));
    this.announce();
    clearInterval(this._ping);
    this._ping = setInterval(() => { try { ws.send(new Uint8Array([0xC0, 0x00])); } catch (e) { } }, 20000);
    clearInterval(this._pres);
    this._pres = setInterval(() => this.announce(), 3000);
    clearInterval(this._sweep);
    this._sweep = setInterval(() => this._sweepPeers(), 4000);
  }

  _closeAll() {
    clearTimeout(this._openT);
    if (this._race) {
      this._race.done = true;
      for (const s of this._race.socks) { try { s.close(); } catch (e) { } }
      this._race.socks = [];
    }
    if (this.ws) { try { this.ws.close(); } catch (e) { } this.ws = null; }
  }

  _retry() {
    clearTimeout(this._retryT);
    this._try++;
    if (this._try > 6) { this._broker++; this._try = 0; }
    const wait = Math.min(15000, 800 * Math.pow(1.7, this._try));
    this._setStatus('reconnecting');
    this._retryT = setTimeout(() => { if (this._want) this._open(); }, wait);
  }

  _sub(topic) {
    if (!this.ws || this.ws.readyState !== 1) return;
    const body = [(this._pid >> 8) & 255, this._pid & 255, ...mstr(topic), 0];
    this._pid = (this._pid + 1) & 0xffff;
    this.ws.send(pkt(8, 2, body));
  }

  _pub(topic, obj) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    const payload = enc.encode(JSON.stringify(obj));
    const body = [...mstr(topic), ...payload];
    this.ws.send(pkt(3, 0, body));
    return true;
  }

  announce() {
    if (!this.me) return;
    this._pub(this.topic('presence'), { room: this.code, from: this.id, t: 'hi', name: this.me.name, host: !!this.me.host, ready: true, squad: this.me.squad || 2 });
  }

  send(event, payload) {
    this._pub(this.topic('state'), Object.assign({ room: this.code, from: this.id, t: event }, payload));
  }

  signal(to, data) { this._pub(this.topic('signal'), { room: this.code, from: this.id, t: 'sig', to, data }); }

  chat(text) {
    this._pub(this.topic('chat'), { room: this.code, from: this.id, t: 'chat', name: (this.me && this.me.name) || 'PLAYER', text: String(text).slice(0, 120) });
  }

  _sweepPeers() {
    const now = Date.now();
    let changed = false;
    for (const [id, p] of this.peers) if (now - p.seen > 11000) { this.peers.delete(id); changed = true; }
    if (changed && this.onPeers) this.onPeers([...this.peers.values()]);
  }

  _onData(chunk) {
    const buf = new Uint8Array(this._buf.length + chunk.length);
    buf.set(this._buf); buf.set(chunk, this._buf.length);
    this._buf = buf;
    for (;;) {
      if (this._buf.length < 2) return;
      let mul = 1, len = 0, i = 1, d;
      do {
        if (i >= this._buf.length) return;
        d = this._buf[i++]; len += (d & 127) * mul; mul *= 128;
      } while (d & 128);
      if (this._buf.length < i + len) return;
      const head = this._buf[0];
      const body = this._buf.subarray(i, i + len);
      this._buf = this._buf.subarray(i + len);
      const type = head >> 4;
      if (type === 3) this._onPublish(body);
    }
  }

  _onPublish(body) {
    let i = 0;
    const tlen = (body[i] << 8) | body[i + 1]; i += 2;
    const topic = dec.decode(body.subarray(i, i + tlen)); i += tlen;
    let msg;
    try { msg = JSON.parse(dec.decode(body.subarray(i))); } catch (e) { return; }
    if (!msg || msg.room !== this.code) return;         // not our room: ignore
    if (msg.from === this.id) return;
    const leaf = topic.split('/').pop();
    if (leaf === 'presence') {
      step('peer ' + msg.from + ' ' + (msg.name || ''));
      const known = this.peers.get(msg.from);
      this.peers.set(msg.from, { id: msg.from, name: msg.name || 'PLAYER', ready: !!msg.ready, host: !!msg.host, squad: msg.squad || 2, seen: Date.now() });
      if (!known || known.name !== msg.name) { if (this.onPeers) this.onPeers([...this.peers.values()]); }
      if (!known && this.onEvent) this.onEvent('peer', this.peers.get(msg.from));
      return;
    }
    if (leaf === 'chat') { if (this.onChat) this.onChat(msg.name || 'PLAYER', msg.text || ''); return; }
    if (leaf === 'signal') { if (this.onSignal && (!msg.to || msg.to === this.id)) this.onSignal(msg.from, msg.data); return; }
    if (leaf === 'state') {
      if (msg.t === 'bye') { this.peers.delete(msg.from); if (this.onPeers) this.onPeers([...this.peers.values()]); return; }
      if (msg.t === 'start') { if (this.onEvent) this.onEvent('start', msg); return; }
      if (this.onState) this.onState(msg.from, msg);
    }
  }

  leave() {
    this._want = false;
    clearTimeout(this._retryT);
    clearInterval(this._ping); clearInterval(this._pres); clearInterval(this._sweep);
    try { this._pub(this.topic('state'), { room: this.code, from: this.id, t: 'bye' }); } catch (e) { }
    this._closeAll();
    this.peers.clear(); this._setStatus('offline');
  }
}

export const newRoomCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
};

export const newSecret = () => {
  const A = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
};
