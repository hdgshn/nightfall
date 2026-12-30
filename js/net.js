// NIGHTFALL — online: Supabase Realtime over a raw WebSocket, no dependency.
// Rooms are realtime channels: a room code is the channel name, so nothing is
// written to the database and no room can touch another room's state.
const WSS = 'wss://nansdfsbpxsgswbrodlt.supabase.co/realtime/v1/websocket';
const KEY = 'sb_publishable_QWFarPG6SRQbgNcjwvvK0w_d70K698M';

export class Net {
  constructor() {
    this.id = 'p' + Math.random().toString(36).slice(2, 9);
    this.ws = null;
    this.topic = null;
    this.ref = 0;
    this.joined = false;
    this.status = 'offline';
    this.code = null;
    this.me = null;
    this.peers = new Map();      // peer id -> { id, name, ready, host, squad }
    this.onPeers = null;         // (list) => void
    this.onState = null;         // (id, state) => void
    this.onChat = null;          // (from, text) => void
    this.onEvent = null;         // (event, payload) => void
    this.onStatus = null;
    this._hb = null;
    this._q = [];
  }

  _setStatus(s) { this.status = s; if (this.onStatus) this.onStatus(s); }
  _nextRef() { return String(++this.ref); }
  _raw(obj) {
    if (this.ws && this.ws.readyState === 1 && this.joined) this.ws.send(JSON.stringify(obj));
    else this._q.push(obj);
  }

  connect() {
    if (this.ws) return;
    this._setStatus('connecting');
    const url = WSS + '?apikey=' + encodeURIComponent(KEY) + '&vsn=1.0.0';
    let ws;
    try { ws = new WebSocket(url); } catch (e) { this._setStatus('error'); return; }
    this.ws = ws;
    ws.onopen = () => { this._setStatus('open'); this._joinChannel(); };
    ws.onerror = () => { this._setStatus('error'); };
    ws.onclose = () => { this._setStatus('closed'); this.joined = false; this.ws = null; clearInterval(this._hb); };
    ws.onmessage = (ev) => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      this._handle(m);
    };
  }

  _joinChannel() {
    const topic = 'realtime:nf-' + this.code;
    this.topic = topic;
    const payload = { config: { broadcast: { self: false, ack: false }, presence: { key: this.id }, postgres_changes: [] } };
    this.ws.send(JSON.stringify({ topic, event: 'phx_join', payload, ref: this._nextRef() }));
    clearInterval(this._hb);
    this._hb = setInterval(() => {
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: this._nextRef() }));
    }, 25000);
  }

  join(code, me) {
    this.code = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    this.me = me;
    if (!this.ws) this.connect();
    else if (!this.joined) this._joinChannel();
    else this.track(me);
  }

  _flush() {
    this.joined = true;
    this._setStatus('joined');
    const q = this._q; this._q = [];
    for (const o of q) this.ws.send(JSON.stringify(o));
    if (this.me) this.track(this.me);
  }

  track(me) {
    this.me = me;
    if (!this.joined) return;
    this.ws.send(JSON.stringify({
      topic: this.topic, event: 'presence',
      payload: { type: 'presence', event: 'track', payload: me }, ref: this._nextRef(),
    }));
  }

  send(event, payload) {
    this._raw({ topic: this.topic, event: 'broadcast', payload: { type: 'broadcast', event, payload }, ref: this._nextRef() });
  }

  chat(text) { this.send('chat', { id: this.id, name: (this.me && this.me.name) || 'PLAYER', text }); }

  _handle(m) {
    if (m.event === 'phx_reply' && m.payload && m.payload.status === 'ok') {
      if (m.topic === this.topic && !this.joined) this._flush();
      return;
    }
    if (m.event === 'phx_error' || (m.payload && m.payload.status === 'error')) {
      this._setStatus('error');
      return;
    }
    if (m.event === 'presence_state') {
      this.peers.clear();
      for (const key of Object.keys(m.payload || {})) {
        const metas = (m.payload[key] && m.payload[key].metas) || [];
        const meta = metas[0] || {};
        if (key === this.id) continue;
        this.peers.set(key, { id: key, name: meta.name || 'PLAYER', ready: !!meta.ready, host: !!meta.host, squad: meta.squad || 2 });
      }
      this._emitPeers();
      return;
    }
    if (m.event === 'presence_diff') {
      const j = (m.payload && m.payload.joins) || {};
      const l = (m.payload && m.payload.leaves) || {};
      for (const key of Object.keys(l)) this.peers.delete(key);
      for (const key of Object.keys(j)) {
        const meta = (j[key].metas && j[key].metas[0]) || {};
        if (key === this.id) continue;
        this.peers.set(key, { id: key, name: meta.name || 'PLAYER', ready: !!meta.ready, host: !!meta.host, squad: meta.squad || 2 });
      }
      this._emitPeers();
      return;
    }
    if (m.event === 'broadcast') {
      const e = (m.payload && m.payload.event) || '';
      const p = (m.payload && m.payload.payload) || {};
      if (e === 'state' && this.onState) this.onState(p.id, p);
      else if (e === 'chat' && this.onChat) this.onChat(p.name || 'PLAYER', p.text || '');
      else if (this.onEvent) this.onEvent(e, p);
    }
  }

  _emitPeers() {
    if (this.onPeers) this.onPeers([...this.peers.values()]);
  }

  leave() {
    try { if (this.ws) this.ws.close(); } catch (e) { }
    clearInterval(this._hb);
    this.ws = null; this.joined = false; this.peers.clear(); this._setStatus('offline');
  }
}

export const newRoomCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
};
