// NIGHTFALL — bootstrap and game loop
import * as THREE from 'three';
import { World, CITY } from './world.js?v=18';
import { Player } from './player.js?v=18';
import { Weapons, Effects, WEAPONS } from './weapons.js?v=18';
import { Enemies } from './enemies.js?v=18';
import { Audio } from './audio.js?v=18';
import { Vehicle } from './vehicle.js?v=18';
import { UI } from './ui.js?v=18';
// single source of truth for the build string: bump on every ship
export const BUILD = 'v26';
import { clamp, damp, rand, isTouch, isMobileUA } from './utils.js?v=18';
import { Net, newRoomCode, newSecret } from './net.js?v=18';
import { Remotes } from './remote.js?v=18';

class Game {
  constructor() {
    this.state = 'boot';
    this.clock = new THREE.Clock();
    this.wave = 0;
    this.waveTimer = 0;
    this.betweenWaves = false;
    this.kills = 0;
    this.runStart = 0;
    this.menuCamT = 0;
    this.deathT = 0;
    this.mmT = 0;
    this.fpsSamples = [];
    this.vehicle = null;
    this._noInput = {
      keys: {}, moveX: 0, moveZ: 0, touchActive: false, lookDX: 0, lookDY: 0,
      fire: false, aim: false, jump: false, crouch: false, sprint: false, reload: false, swap: false,
    };
  }

  async init() {
    this.testMode = location.search.includes('test=');
    const _tq = new URLSearchParams(location.search);
    this.testCar = _tq.get('car');
    this.harnessVehCam = _tq.get('vehcam');
    this.testSteer = parseFloat(_tq.get('steer') || '0');
    this.testWpn = _tq.get('w');
    this.harnessRoom = _tq.get('room');
    this.harnessAuto = _tq.get('auto');
    this.harnessName = _tq.get('name') || 'PLAYER';
    this.harnessSecret = _tq.get('secret') || '';
    this.harnessRaf = _tq.has('raf');
    this.net = new Net();
    this.remotes = null;
    this.online = null;
    this._netT = 0;
    this._host = false;
    const canvas = document.getElementById('gl');
    const touchDev = isTouch();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !touchDev, powerPreference: 'high-performance', alpha: false, preserveDrawingBuffer: location.search.includes('test=') });
    // a phone at DPR 3 was drawing 9x the pixels for no visible gain
    this.renderer.setPixelRatio(touchDev ? Math.min(devicePixelRatio, 1) : Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(85, innerWidth / innerHeight, 0.08, 1400);
    this.scene.add(this.camera);

    this.audio = new Audio();
    this.ui = new UI(this);

    const lowEnd = isMobileUA() && (navigator.hardwareConcurrency || 4) <= 4;
    const q = lowEnd ? 'low' : 'med';
    this.ui.setLoading(0.02, 'building the city');

    this.world = new World(this.renderer, this.scene, q);
    await this.world.build((p, label) => this.ui.setLoading(0.05 + p * 0.55, label));

    this.ui.setLoading(0.65, 'loading the dead');
    this.player = new Player(this.camera, this.world, this.audio);
    this.player.spawn(0, 4, 0);
    this.player.speedScale = 1;

    this.fx = new Effects(this.scene, q);
    this.weapons = new Weapons(this.renderer, this.camera, this.player, this.audio, this.world, this.fx, null);
    this.ui.setLoading(0.7, 'arming up');
    await this.weapons.load((p, n) => this.ui.setLoading(0.7 + p * 0.15, 'weapon: ' + n));
    this.weapons.baseFov = this.camera.fov;

    this.enemies = new Enemies(this.scene, this.world, this.audio, this.player, this.fx);
    this.ui.setLoading(0.86, 'waking the dead');
    await this.enemies.load((p, n) => this.ui.setLoading(0.86 + p * 0.1, 'creature: ' + n));

    this.applySettings(this.ui.settings);
    this.ui.setLoading(1, 'ready');
    this.ui.show('menu');
    this.state = 'menu';
    this.menuCamT = 0;

    addEventListener('resize', () => this.onResize());
    this.onResize();
    // first gesture unlocks audio
    const unlock = () => { this.audio.init(); this.audio.resume(); };
    addEventListener('pointerdown', unlock, { once: true });
    addEventListener('keydown', unlock, { once: true });

    // touch controls belong to gameplay only: startRun shows them, every screen hides them

    this.loop();
  }

  onResize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.weapons.resize(w / h);
    // landscape hint for phones held portrait
    const portrait = h > w * 1.05;
    document.getElementById('rotate-hint').classList.toggle('hidden', !(portrait && isTouch()));
  }

  applySettings(s) {
    this.settings = s;
    this.audio.setVolume(s.vol);
    const touchDev = isTouch();
    // 'auto' picks the preset from the device; anything else is the player's call
    const q = (s.quality === 'auto' || !s.quality) ? (touchDev ? 'med' : 'high') : s.quality;
    this.quality = q;
    const pr = touchDev
      ? (q === 'low' ? 0.72 : q === 'high' ? Math.min(devicePixelRatio, 1.5) : 1)
      : (q === 'low' ? 0.85 : q === 'high' ? Math.min(devicePixelRatio, 2) : Math.min(devicePixelRatio, 1.35));
    this.renderer.setPixelRatio(pr);
    const shadows = s.shadows !== 'off';
    this.renderer.shadowMap.enabled = shadows;
    if (this.world && this.world.sun) {
      this.world.sun.castShadow = shadows;
      const shLevel = s.shadows === 'high' ? 'high' : s.shadows === 'off' ? 'off' : (q === 'high' ? 'high' : 'low');
      const sm = touchDev ? (shLevel === 'high' ? 1024 : 512) : (shLevel === 'high' ? 2048 : 1024);
      this.world.sun.shadow.mapSize.set(sm, sm);
      if (this.world.sun.shadow.map) { this.world.sun.shadow.map.dispose(); this.world.sun.shadow.map = null; }
    }
    const fov = s.fov || 85;
    this.baseFov = fov;
    if (this.weapons) { this.weapons.baseFov = fov; if (this.weapons.state.ads < 0.1) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); } }
    this.ui.input.touchSens = s.tsens;
    if (this.scene) this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }

  // ---------------- run lifecycle ----------------
  startRun() {
    this.audio.init(); this.audio.resume();
    this.autoQ = { n: 0, sum: 0 };
    this.player.spawn(1.7, 13, Math.PI); // off the painted centre line: standing on it put a white bar up the middle of the screen
    this.enemies.clear();
    this.wave = 0;
    this.kills = 0;
    this.waveTimer = 1.6;
    this.betweenWaves = true;
    this.runStart = performance.now();
    this.state = 'playing';
    this.ui.show(null);
    this.ui.hud.classList.remove('hidden');
    this.ui.el.dead.classList.add('hidden');
    this.ui.el.pause.classList.add('hidden');
    if (isTouch()) this.ui.touch.classList.remove('hidden');
    else if (!this.testMode) { try { document.getElementById('gl').requestPointerLock(); } catch (e) { } }
    this.ui.toast('SURVIVE');
    this.audio.heartbeat();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.ui.prevScreen = 'pause';
    this.ui.show('pause');
    if (document.pointerLockElement) document.exitPointerLock();
  }

  resume() {
    this.state = 'playing';
    this.ui.show(null);
    this.ui.hud.classList.remove('hidden');
    if (isTouch()) this.ui.touch.classList.remove('hidden');
    if (!isTouch()) document.getElementById('gl').requestPointerLock();
  }

  togglePause() {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  quitToMenu() {
    this.state = 'menu';
    this.ui.show('menu');
    this.ui.el.pause.classList.add('hidden');
    this.ui.el.dead.classList.add('hidden');
    this.enemies.clear();
    this.player.spawn(0, 4, 0);
    if (document.pointerLockElement) document.exitPointerLock();
    this.refreshMenuStats();
  }

  refreshMenuStats() {
    let best = { wave: 0, kills: 0 };
    try { best = JSON.parse(localStorage.getItem('nightfall.best') || '{"wave":0,"kills":0}'); } catch (e) { }
    document.getElementById('stat-wave').textContent = best.wave || 0;
    document.getElementById('stat-kills').textContent = best.kills || 0;
  }

  saveBest() {
    let best = { wave: 0, kills: 0 };
    try { best = JSON.parse(localStorage.getItem('nightfall.best') || '{"wave":0,"kills":0}'); } catch (e) { }
    best.wave = Math.max(best.wave || 0, this.wave);
    best.kills = Math.max(best.kills || 0, this.kills);
    try { localStorage.setItem('nightfall.best', JSON.stringify(best)); } catch (e) { }
  }

  die() {
    this.state = 'dead';
    this.saveBest();
    const secs = Math.round((performance.now() - this.runStart) / 1000);
    document.getElementById('dead-wave').textContent = this.wave;
    document.getElementById('dead-kills').textContent = this.kills;
    document.getElementById('dead-time').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    this.ui.show('dead');
    this.ui.hud.classList.add('hidden');
    this.ui.touch.classList.add('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    this.audio.growl(1);
  }

  selectWeapon(id) {
    if (this.weapons) this.weapons.select(id);
  }

  // ---------------- waves ----------------
  updateWaves(dt) {
    if (this.betweenWaves) {
      this.waveTimer -= dt;
      if (this.waveTimer <= 0) {
        this.wave++;
        this.betweenWaves = false;
        const n = Math.min(6 + this.wave * 3, this.enemies.maxAlive);
        const spawned = this.enemies.spawnWave(n, this.player.pos.x, this.player.pos.z, 95);
        this.ui.toast(`WAVE ${this.wave}`);
        this.ui.killFeed(`WAVE ${this.wave} — ${spawned} HOSTILES`);
        this.audio.heartbeat();
      }
    } else if (this.enemies.alive === 0) {
      this.betweenWaves = true;
      this.waveTimer = 4.5;
      this.ui.toast('AREA CLEAR');
    }
  }

  // ---------------- loop ----------------
  loop() {
    if (!this.testMode || this.harnessRaf) requestAnimationFrame(() => this.loop());
    const dt = this.testMode ? 0.0166 : Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.state === 'playing') {
      this.updatePlaying(dt, t);
    } else if (this.state === 'menu' || this.state === 'boot') {
      this.updateMenuCam(dt, t);
      this.world.update(dt, this.player.pos, t);
      this.fx.update(dt);
      this.enemies.update(dt, t);
    } else {
      this.world.update(dt * 0.2, this.player.pos, t);
    }

    if (this.harnessVehCam && this.vehicle && this.vehicle.current) {
      const v = this.vehicle.current;
      // hold the steering every frame: the drive code damps it back to zero
      if (this.testSteer) {
        v.steer = this.testSteer;
        for (const w of v.wheels) if (w.front) w.steer.rotation.y = this.testSteer * 0.5;
      }
      const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      if (this.harnessVehCam === 'ahead') {
        // three-quarter view from in front of the car, so the steered wheels face the camera
        this.camera.position.set(v.pos.x + rx * 3.2 - fx * 5.0, v.pos.y + 1.05, v.pos.z + rz * 3.2 - fz * 5.0);
        this.camera.lookAt(v.pos.x, v.pos.y + 0.5, v.pos.z);
      } else {
        const side = this.harnessVehCam === 'front' ? 2.6 : 4.6;
        this.camera.position.set(v.pos.x + rx * side - fx * 5.6, v.pos.y + 1.35, v.pos.z + rz * side - fz * 5.6);
        this.camera.lookAt(v.pos.x, v.pos.y + 0.55, v.pos.z);
      }
    }

    this.renderer.clear();
    if (this.debugView === 'weapon') {
      if (this.weapons.enabled) this.weapons.render(this.renderer);
      return;
    }
    this.renderer.render(this.scene, this.camera);
    if ((this.state === 'playing' || this.debugView === 'weapon+world') && this.weapons.enabled) {
      this.weapons.render(this.renderer);
    }
  }

  updateMenuCam(dt, t) {
    this.menuCamT += dt;
    const a = this.menuCamT * 0.035;
    const r = 46 + Math.sin(this.menuCamT * 0.12) * 6;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    this.camera.position.set(x, 3.2 + Math.sin(this.menuCamT * 0.2) * 0.5, z);
    this.camera.lookAt(0, 26 + Math.sin(this.menuCamT * 0.15) * 3, 0);
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.player.pos.set(0, 0, 0);
  }

  enterCar(parked) {
    if (!this.vehicle || this.vehicle.driving) return;
    if (this.vehicle.enter(parked, this.player)) {
      if (this.weapons) this.weapons.enabled = false;
      this.ui.input.aim = false;
      const am = document.querySelector('.hud-br');
      if (am) am.style.display = 'none';
    }
  }

  exitCar() {
    if (!this.vehicle || !this.vehicle.driving) return;
    this.vehicle.exit(this.player);
    if (this.weapons) this.weapons.enabled = true;
    const am = document.querySelector('.hud-br');
    if (am) am.style.display = '';
  }

  // ---------------- online: lobby, presence, state ----------------
  openLobby() {
    this._lobMeta();
    const n = document.getElementById('lob-name');
    if (n && !n.value) n.value = localStorage.getItem('nightfall.name') || '';
    this._lobbyStatus();
  }
  _lobbyStatus() {
    const el = document.getElementById('lob-status');
    if (!el) return;
    const st = this.net.status || 'offline';
    const code = (this.online && this.online.code) || '';
    const map = {
      connecting: 'CONNECTING TO ROOM SERVER',
      connected: code ? 'ROOM ' + code + ' READY' : 'READY',
      reconnecting: 'CONNECTION LOST - RECONNECTING',
      error: 'CONNECTING TO ROOM SERVER',
      offline: 'OFFLINE',
      'no-secret': 'ROOM LINK IS INCOMPLETE',
    };
    el.textContent = map[st] || st.toUpperCase();
  }
  _lobbyRender(list) {
    const el = document.getElementById('lob-list');
    if (!el) return;
    const mine = { id: this.net.id, name: (this.net.me && this.net.me.name) || 'YOU', ready: true, host: this._host };
    const all = [mine].concat(list || []);
    el.innerHTML = all.map((p) => '<div class="lob-p' + (p.host ? ' host' : '') + '"><span>' +
      String(p.name || '').replace(/[<>&"]/g, '') + (p.host ? ' \u00b7 HOST' : '') + '</span><i>' +
      (p.ready ? 'READY' : 'WAITING') + '</i></div>').join('');
  }
  _lobMeta() {
    const v = document.getElementById('lob-ver');
    if (v) v.textContent = BUILD;
    const h = document.getElementById('lob-host');
    if (!h) return;
    const host = location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1' || host === '';
    h.textContent = local ? 'LOCAL BUILD - INVITE LINK WONT WORK' : host;
    h.className = local ? 'warn' : '';
  }

  _lobRoomLines(code, secret) {
    const show = document.getElementById('lob-show');
    if (!show) return;
    const host = location.hostname;
    const local = host === 'localhost' || host === '127.0.0.1' || host === '';
    const link = local ? 'local build - open the live site to get a working link'
      : location.origin + location.pathname + '?r=' + code + '&s=' + secret;
    show.classList.remove('hidden');
    show.innerHTML =
      '<div><span class="lk">ROOM CODE</span><span class="lv code">' + code + '</span></div>' +
      '<div><span class="lk">JOIN CODE</span><span class="lv">' + code + '-' + secret + '</span></div>' +
      '<div><span class="lk">INVITE LINK</span><span class="lv">' + link + '</span></div>';
  }

  _lobbyChatLine(who, text) {
    const el = document.getElementById('lob-chat');
    if (!el) return;
    const d = document.createElement('div');
    d.innerHTML = '<b>' + String(who).replace(/[<>&"]/g, '').slice(0, 12) + '</b> ' + String(text).replace(/[<>&"]/g, '').slice(0, 120);
    el.appendChild(d);
    el.scrollTop = el.scrollHeight;
  }
  _netWire() {
    this.net.onStatus = () => this._lobbyStatus();
    this.net.onPeers = (list) => {
      this._lobbyRender(list);
      if (this.remotes && this.online && this.online.inMatch) {
        for (const p of list) {
          const fresh = !this.remotes.list.has(p.id);
          this.remotes.add(p);
          // someone is in the room but has not sent a position yet: stand them
          // at the room spawn rather than at the world origin
          if (fresh) this.remotes.applyState(p.id, { x: 1.7, y: 0, z: 13, yaw: Math.PI, mv: 0 });
        }
      }
    };
    this.net.onState = (id, st) => {
      if (!this.remotes || id === this.net.id) return;
      if (!this.remotes.list.has(id)) {
        const p = this.net.peers.get(id) || { id, name: 'PLAYER' };
        if (!this.remotes.add(p)) return;
      }
      this.remotes.applyState(id, st);
    };
    this.net.onChat = (who, text) => this._lobbyChatLine(who, text);
    this.net.onEvent = (e) => { if (e === 'start') this.beginOnlineMatch(); };
  }
  async _joinNet(code, secret, name, host) {
    this._netWire();
    this._host = host;
    this.online = { code, secret, name, host, inMatch: false };
    const sq = document.getElementById('lob-squad');
    // connect first: the character model can take a moment to load and the
    // room must not wait for it
    this.net.join(code, secret, { name, host, ready: true, squad: sq ? +sq.value : 2 });
    this._lobbyStatus();
    if (!this.remotes) {
      this.remotes = new Remotes(this.scene);
      this.remotes.load().then(() => {
        if (this.online && this.online.inMatch) for (const p of this.net.peers.values()) this.remotes.add(p);
      }).catch((e) => {
        const d = document.createElement('div');
        d.style.cssText = 'position:fixed;left:4px;bottom:120px;z-index:99999;color:#f66;background:#000;font:11px monospace;padding:4px';
        d.textContent = 'REMOTE ERR ' + e.message;
        document.body.appendChild(d);
      });
    }
  }
  // an invite link carries the room and its secret: ?r=CODE&s=SECRET
  autoJoinFromLink() {
    const q = new URLSearchParams(location.search);
    const r = q.get('r'), sec = q.get('s');
    if (!r || !sec) return false;
    const n = document.getElementById('lob-name');
    if (n && !n.value) n.value = localStorage.getItem('nightfall.name') || '';
    this.ui.show('lobby');
    const show = document.getElementById('lob-show');
    if (show) {
      show.classList.remove('hidden');
      show.innerHTML = 'INVITED TO <b>' + r.toUpperCase() + '</b><br><span style="font:600 11px system-ui;color:#9fb0c2">type a name and press JOIN</span>';
    }
    const c = document.getElementById('lob-code');
    if (c) c.value = r.toUpperCase() + '-' + sec;
    return true;
  }
  async createRoom() {
    const n = document.getElementById('lob-name');
    const name = ((n && n.value) || 'PLAYER').trim().slice(0, 12) || 'PLAYER';
    try { localStorage.setItem('nightfall.name', name); } catch (e) { }
    const code = newRoomCode();
    const secret = newSecret();
    this._lobRoomLines(code, secret);
    await this._joinNet(code, secret, name, true);
    this._lobRoomLines(code, secret);
  }
  async joinRoom() {
    const n = document.getElementById('lob-name');
    const c = document.getElementById('lob-code');
    const name = ((n && n.value) || 'PLAYER').trim().slice(0, 12) || 'PLAYER';
    const raw = ((c && c.value) || '').trim();
    if (raw.length < 3) return;
    let code = raw.toUpperCase(), secret = '';
    if (raw.includes('r=')) {
      const q = new URLSearchParams(raw.slice(raw.indexOf('?')));
      code = (q.get('r') || '').toUpperCase();
      secret = q.get('s') || '';
    } else if (raw.includes('-')) {
      const parts = raw.split('-');
      code = parts[0].toUpperCase();
      secret = parts.slice(1).join('');
    }
    try { localStorage.setItem('nightfall.name', name); } catch (e) { }
    await this._joinNet(code, secret, name, false);
    if (!secret) {
      const show = document.getElementById('lob-show');
      if (show) { show.classList.remove('hidden'); show.innerHTML = 'NEEDS THE FULL JOIN CODE<br><span style="font:600 11px system-ui;color:#9fb0c2">the 4 letters alone cannot open a room</span>'; }
    }
  }
  hostStart() {
    if (!this.online) return;
    this.net.send('start', { by: this.net.id });
    this.beginOnlineMatch();
  }
  beginOnlineMatch() {
    if (!this.online || this.online.inMatch) return;
    this.online.inMatch = true;
    document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
    if (this.state !== 'playing') this.startRun();
  }
  lobbyChat() {
    const el = document.getElementById('lob-msg');
    if (!el || !el.value.trim()) return;
    this.net.chat(el.value.trim());
    el.value = '';
  }
  async netAutoJoin() {
    const auto = this.harnessAuto || 'host';
    await this._joinNet(this.harnessRoom, this.harnessSecret, this.harnessName, auto === 'host');
    this.beginOnlineMatch();
    if (auto !== 'host') this.player.spawn(4.6, 11.0, Math.PI * 0.78);
  }

  updatePlaying(dt, t) {
    try { this._updatePlaying(dt, t); } catch (e) {
      if (!this._loopErr) {
        this._loopErr = e;
        const d = document.createElement('div');
        d.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99999;color:#f00;background:#000;font:11px monospace;padding:6px;max-width:382px;white-space:pre-wrap';
        d.textContent = 'LOOPERR ' + e.message + ' | ' + ((e.stack || '').split('\n')[1] || '');
        document.body.appendChild(d);
      }
    }
  }

  _updatePlaying(dt, t) {
    // harness: select the requested weapon once its rig has actually loaded, and
    // keep the id on screen so a capture can never silently show the wrong gun
    if (this.testMode && this.testWpn && this.weapons && this.weapons.rigs && this.weapons.rigs[this.testWpn]) {
      if (this.weapons.state.current !== this.testWpn) this.weapons.select(this.testWpn);
      if (!this._wpnTag) {
        this._wpnTag = document.createElement('div');
        this._wpnTag.style.cssText = 'position:fixed;left:4px;bottom:60px;z-index:99999;color:#0f0;background:#000;font:10px monospace;padding:3px;white-space:pre-wrap;max-width:382px';
        document.body.appendChild(this._wpnTag);
      }
      const rg = this.weapons.rigs[this.weapons.state.current];
      const d = (rg && rg.def) || {};
      let t = 'RIG ' + this.weapons.state.current + ' ' + (d.model || '');
      if (this.harnessRoom) t = 'LOG ' + ((globalThis.__netlog || []).slice(-5).join(' ; ')) + '\n' + 'NET ' + this.net.status + ' room=' + this.harnessRoom + ' peers=' + this.net.peers.size + ' remote=' + (this.remotes ? this.remotes.list.size : 0) + ' | ' + t;
      const vv = this.vehicle && this.vehicle.current;
      if (vv) {
        const fronts = vv.wheels.filter((w) => w.front).length;
        const dfx = -Math.sin(vv.yaw), dfz = -Math.cos(vv.yaw);
        const behind = (this.camera.position.x - vv.pos.x) * dfx + (this.camera.position.z - vv.pos.z) * dfz;
        t = 'DRIVE wheels=' + vv.wheels.length + ' front=' + fronts + ' rear=' + (vv.wheels.length - fronts) +
          ' spd=' + vv.speed.toFixed(1) + ' behind=' + behind.toFixed(1) +
          ' upY=' + this.camera.up.y.toFixed(2) + ' roll=' + this.camera.rotation.z.toFixed(2) + ' | ' + t;
      }
      this._wpnTag.textContent = t;
    }
    // ---- online: publish my state, and animate everyone else
    if (this.online && this.net.status === 'connected') {
      this._netT -= dt;
      if (this._netT <= 0) {
        this._netT = 0.1;
        const p = this.player.pos;
        const mv = Math.hypot(this.player.vel.x, this.player.vel.z);
        this.net.send('state', {
          id: this.net.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
          yaw: +this.player.yaw.toFixed(2), mv: +mv.toFixed(1),
        });
      }
    }
    if (this.remotes) this.remotes.update(dt);
    const inp = this.ui.input;
    if (!this.vehicle) this.vehicle = new Vehicle(this.world, this.audio);
    // ---- auto quality: watch real frame time for the first few seconds and
    // settle on a level the phone can actually hold ----
    if (this.autoQ && !this.testMode) {
      this.autoQ.n++; this.autoQ.sum += dt;
      if (this.autoQ.n >= 180) {
        const avg = this.autoQ.sum / this.autoQ.n;
        this.autoQ = null;
        const s = Object.assign({}, this.ui.settings);
        let q = (s.quality === 'auto' || !s.quality) ? (isTouch() ? 'med' : 'high') : s.quality;
        if (avg > 0.024 && q !== 'low') q = q === 'high' ? 'med' : 'low';
        else if (avg > 0.0175 && q === 'high') q = 'med';
        if (q !== s.quality) {
          s.quality = q;
          if (q === 'low' && s.shadows === 'high') s.shadows = 'low';
          this.ui.settings = s;
          if (this.ui.saveSettings) this.ui.saveSettings();
          this.applySettings(s);
          if (this.ui.toast) this.ui.toast('QUALITY ' + q.toUpperCase());
        }
      }
    }
    // look
    const look = this.ui.consumeLook();
    if (look.dx || look.dy) this.player.look(look.dx, look.dy, inp.touchActive ? this.ui.settings.tsens : 1);

    const carBtn = document.getElementById('t-car');
    if (this.vehicle.driving) {
      this.vehicle.drive(dt, inp, inp.keys);
      const v = this.vehicle.current;
      // sit the camera in the driver's seat
      const cfx = -Math.sin(v.yaw), cfz = -Math.cos(v.yaw);
      this.player.pos.set(v.pos.x + cfx * 0.85, v.pos.y, v.pos.z + cfz * 0.85);
      this.player.vel.set(0, 0, 0);
      this.player.yaw = v.yaw;
      this.player.pitch = 0.02;
      if (carBtn) { carBtn.classList.add('show'); carBtn.textContent = 'GET OUT'; }
      if (inp.car) { inp.car = false; this.exitCar(); }
    } else {
      if (this.testCar !== null && this.testCar !== undefined) {
        const any = this.vehicle.nearest(this.player.pos.x, this.player.pos.z, 600);
        if (any) {
          let err = null;
          try { this.enterCar(any); } catch (e) { err = e; }
          const tv = this.vehicle.current;
          if (tv) {
            tv.speed = parseFloat(this.testCar) || 0;
            tv.steer = this.testSteer;
            for (const w of tv.wheels) if (w.front) w.steer.rotation.y = this.testSteer * 0.5;
            tv.root.position.copy(tv.pos);
            tv.root.rotation.y = tv.yaw;
          }
        }
      }
      const near = this.vehicle.nearest(this.player.pos.x, this.player.pos.z, 3.6);
      if (carBtn) {
        carBtn.classList.toggle('show', !!near);
        carBtn.textContent = 'GET IN';
      }
      if (inp.car) { inp.car = false; if (near) this.enterCar(near); }
    }
    this.player.update(dt, this.vehicle.driving ? this._noInput : inp);
    if (this.vehicle.driving) {
      // third person: pull back and up behind the car so he can see where he is going
      const v = this.vehicle.current;
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      // distance from the car's own size, so a long SUV and a small sedan both frame well
      if (!v.camLen) {
        const bb = new THREE.Box3().setFromObject(v.root);
        const sz = bb.getSize(new THREE.Vector3());
        v.camLen = Math.max(sz.x, sz.z) || 4.7;
      }
      // smooth the heading the camera follows so a hard steer cannot snap it,
      // and keep it strictly behind the direction of travel
      if (v.camYaw === undefined) v.camYaw = v.yaw;
      let dy = v.yaw - v.camYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      v.camYaw += dy * Math.min(1, dt * 7);
      const cfx = -Math.sin(v.camYaw), cfz = -Math.cos(v.camYaw);
      const back = v.camLen * 1.55, up = v.camLen * 0.62;
      const cx = v.pos.x - cfx * back, cz = v.pos.z - cfz * back;
      const ground = this.world.groundHeightAt(cx, cz);
      this.camera.position.set(cx, Math.max(v.pos.y + up, ground + 1.25), cz);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(v.pos.x + cfx * v.camLen * 1.2, v.pos.y + 1.05, v.pos.z + cfz * v.camLen * 1.2);
      this.camera.rotation.z = 0;
    }
    this.weapons.update(dt, inp, this.enemies);
    this.enemies.update(dt, t);
    this.world.update(dt, this.player.pos, t);
    this.fx.update(dt);
    this.audio.distantWar(dt);
    inp.reload = false;
    inp.jump = false;

    // HUD
    const ammo = this.weapons.hudAmmo();
    const scoped = this.weapons.def.scope && this.weapons.state.ads > 0.9;
    this.ui.updateHud({
      health: this.player.health, armor: this.player.armor, ammo,
      wave: this.wave, weaponId: this.weapons.state.current,
      ads: this.weapons.state.ads, scoped,
    });
    this.mmT -= dt;
    if (this.mmT <= 0) { this.mmT = 0.1; this.ui.drawMinimap(this.world, this.player, this.enemies); }

    // low health heartbeat
    if (this.player.health < 35) {
      this._hb = (this._hb || 0) - dt;
      if (this._hb <= 0) { this._hb = 1.1; this.audio.heartbeat(); this.ui.damageFlash(); }
    }

    this.updateWaves(dt);

    if (this.player.dead) {
      this.deathT += dt;
      if (this.deathT > 1.4) { this.deathT = 0; this.die(); }
    }
  }
}

// hits: weapon -> enemies feedback
const game = new Game();
window.__nightfall = game;

const origInit = game.init.bind(game);
game.init = async function () {
  await origInit();
  // wire hit feedback once everything exists
  game.weapons.onHit = (hit) => {
    if (hit.type === 'enemy') {
      const killed = game.enemies.damage(hit.enemy, game.weapons.def.dmg * (hit.head ? 2.4 : 1), hit.head);
      game.ui.hitMarker(killed);
      if (killed) {
        game.kills++;
        game.ui.killFeed(hit.head ? 'HEADSHOT' : 'KILL');
      }
    }
  };
  // hook the internal raycast result into onHit
  const origRay = game.weapons._raycast.bind(game.weapons);
  game.weapons._raycast = function (o, d, r, en) {
    const hit = origRay(o, d, r, en);
    if (hit && this.onHit) this.onHit(hit);
    return hit;
  };
};

game.init().catch((err) => {
  console.error(err);
  const el = document.getElementById('load-text');
  if (el) el.textContent = 'FAILED: ' + (err && err.message ? err.message : err);
});

// ---------- in-page diagnostics (?test=1) ----------
const DIAG = { errors: [] };
addEventListener('error', (e) => { DIAG.errors.push(String(e.message) + ' @' + (e.filename || '') + ':' + (e.lineno || '')); });
addEventListener('unhandledrejection', (e) => { DIAG.errors.push('promise: ' + String((e.reason && e.reason.message) || e.reason)); });
window.__diag = DIAG;
window.game = game;   // diagnostics and the online test harness read this


if (location.search.includes('test=')) {
  game.testMode = true;
  if (location.search.includes('test=2')) game.debugView = 'weapon';
  const frame = () => new Promise((r) => { game.loop(); setTimeout(r, 0); });
  const ticks = async (n) => { for (let i = 0; i < n; i++) await frame(); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    while (game.state === 'boot') await wait(150);
    const _menuQ = new URLSearchParams(location.search).get('menu');
    if (_menuQ) {
      document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
      game.ui.show(_menuQ);
      return;
    }
    if (new URLSearchParams(location.search).has('lob')) {
      document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
      game.ui.show('lobby');
      game._lobMeta();
      game._lobRoomLines('8VCW', 'gvda4kw6');
      const st = document.getElementById('lob-status');
      if (st) st.textContent = 'ROOM 8VCW READY';
      const nm = document.getElementById('lob-name');
      if (nm) nm.value = 'FADY';
      return;
    }
    await ticks(3);
    if (location.search.includes('handdump=1')) {
      if (game.state !== 'playing') {
        document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
        game.startRun();
        await ticks(14);
        game.weapons.select(new URLSearchParams(location.search).get('w') || 'akm');
        await ticks(10);
      }
      const w = game.weapons, rg = w.rigs[w.state.current];
      rg.pivot.updateMatrixWorld(true);
      const W = innerWidth, H = innerHeight;
      const proj = (v) => { const q = v.clone().project(w.vmCam); return [Math.round((q.x + 1) / 2 * W), Math.round((1 - q.y) / 2 * H)]; };
      const b = rg.box;
      const out = {
        pivotPos: rg.pivot.position.toArray().map((n) => +n.toFixed(3)),
        pivotRot: [rg.pivot.rotation.x, rg.pivot.rotation.y, rg.pivot.rotation.z].map((n) => +n.toFixed(3)),
        pivotScale: +rg.pivot.scale.x.toFixed(2),
        box: b ? { min: b.min.toArray().map((n) => +n.toFixed(3)), max: b.max.toArray().map((n) => +n.toFixed(3)) } : null,
        boxPx: b ? { tl: proj(new THREE.Vector3(b.min.x, b.max.y, b.min.z)), br: proj(new THREE.Vector3(b.max.x, b.min.y, b.max.z)) } : null,
        arms: rg.arms ? rg.arms.children.map((a) => {
          const wp = new THREE.Vector3(); a.getWorldPosition(wp);
          const lp = wp.clone(); rg.pivot.worldToLocal(lp);
          return { local: lp.toArray().map((n) => +n.toFixed(3)), px: proj(wp) };
        }) : null,
        errs: DIAG.errors.slice(0, 4),
      };
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(out) }); } catch (e) { }
      document.title = 'HAND_READY';
      return;
    }
    if (location.search.includes('walkhold=1')) {
      // the hold while walking: same pose the player sees when moving
      if (game.state !== 'playing') {
        document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
        game.startRun();
        await ticks(14);
        game.weapons.select(new URLSearchParams(location.search).get('w') || 'akm');
        await ticks(10);
      }
      game.ui.input.keys = game.ui.input.keys || {};
      game.ui.input.keys['KeyW'] = true;
      await ticks(50);
      document.title = 'WALK_READY';
      return;
    }
    if (location.search.includes('aimtest=1')) {
      // a wall at a known distance, a burst into it, and where the holes land on
      // screen compared with the crosshair
      if (game.state !== 'playing') {
        document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
        game.startRun();
        await ticks(14);
        game.weapons.select(new URLSearchParams(location.search).get('w') || 'akm');
        await ticks(10);
      }
      game.enemies.clear();
      const D = parseFloat(new URLSearchParams(location.search).get('aimdist') || '8');
      // turn to face the nearest real wall. Shots hit the world collider, not the
      // scene graph, so a synthetic plane gets no bullet holes - this aims at a
      // building that the collider actually knows about.
      const col = game.weapons.world.collider;
      let bestYaw = game.player.yaw, bestD = 0;
      for (let a = 0; a < 96; a++) {
        const y = (a / 96) * Math.PI * 2;
        const dx = -Math.sin(y), dz = -Math.cos(y);
        const d = col.raycastY(game.player.pos.x, game.player.pos.y + 1.6, game.player.pos.z, dx, 0, dz, 60);
        if (d > 1.5 && d < 20 && (bestD === 0 || Math.abs(d - D) < Math.abs(bestD - D))) { bestD = d; bestYaw = y; }
      }
      game.player.yaw = bestYaw;
      game.player.pitch = 0;
      await ticks(6);
      const fxS = game.fx || game.weapons.fx;
      const before = fxS.decals.length;
      game.ui.input.fire = true; await ticks(9); game.ui.input.fire = false;
      await ticks(6);
      const W = innerWidth, H = innerHeight;
      const proj = (p) => { const v = p.clone().project(game.camera); return { x: Math.round((v.x + 1) / 2 * W), y: Math.round((1 - v.y) / 2 * H) }; };
      const holes = fxS.decals.slice(before).map((d) => { const p = new THREE.Vector3(); d.mesh.getWorldPosition(p); return proj(p); });
      const out = { dist: D, w: W, h: H, centre: { x: Math.round(W / 2), y: Math.round(H / 2) }, holes, errs: DIAG.errors.slice(0, 4) };
      try {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:6px;bottom:52px;z-index:99999;font:11px monospace;color:#0f0;background:rgba(0,0,0,.75);padding:4px;white-space:pre';
        box.textContent = 'AIMTEST D=' + D + '  centre=' + out.centre.x + ',' + out.centre.y + '\n' +
          holes.map((h, i) => 'hit' + i + ' ' + h.x + ',' + h.y + '  d=(' + (h.x - out.centre.x) + ',' + (h.y - out.centre.y) + ')').join('\n');
        document.body.appendChild(box);
      } catch (e) { }
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(out) }); } catch (e) { }
      document.title = 'AIM_READY';
      return;
    }
    if (location.search.includes('wpn=1')) {
      document.querySelectorAll('.screen').forEach(el => el.classList.add('hidden'));
      game.startRun();
      await ticks(10);
      game.weapons.select(new URLSearchParams(location.search).get('w') || 'akm');
      await ticks(10);
      if (game.harnessRoom) game.netAutoJoin();
      const poseQ = new URLSearchParams(location.search).get('pose');
      if (poseQ) {
        const a = poseQ.split(',').map(Number);
        game.player.spawn(a[0], a[1], a[2] ?? Math.PI);
        game.enemies.clear();
        await ticks(6);
        const dpos = document.createElement('div');
        dpos.style.cssText = 'position:fixed;left:6px;bottom:120px;z-index:9999;color:#0f0;background:#000;font:11px monospace;padding:3px';
        dpos.textContent = 'POS ' + [game.player.pos.x, game.player.pos.z, game.player.yaw, game.player.pitch].map(v => v.toFixed(2)).join(' ');
        document.body.appendChild(dpos);
      }
      if (location.search.includes('perf=1')) {
        const gl = game.renderer.getContext();
        const N = 45;
        game.loop(); gl.finish();
        const t0 = performance.now();
        for (let i = 0; i < N; i++) { game.loop(); gl.finish(); }
        const ms = (performance.now() - t0) / N;
        let nl = 0, ns = 0;
        game.scene.traverse((o) => { if (o.isLight) { nl++; if (o.castShadow) ns++; } });
        const info = game.renderer.info.render;
        const d = document.createElement('div');
        d.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99999;color:#0f0;background:#000;font:14px monospace;padding:8px;white-space:pre;line-height:1.4;border:1px solid #0f0';
        d.textContent = 'PERF ' + ms.toFixed(1) + 'ms  ' + (1000 / ms).toFixed(0) + 'fps\n'
          + 'calls ' + info.calls + '  tris ' + Math.round(info.triangles / 1000) + 'k\n'
          + 'lights ' + nl + ' (shadow ' + ns + ')\n'
          + 'pr ' + game.renderer.getPixelRatio().toFixed(2) + '  ' + game.settings.quality
          + '  shadowmap ' + (game.world.sun ? game.world.sun.shadow.mapSize.x : 0);
        document.body.appendChild(d);
        document.title = 'PERF ' + ms.toFixed(1) + ' ' + info.calls + ' ' + nl;
        await ticks(2);
      }
      if (location.search.includes('ads=1')) { game.ui.input.aim = true; await ticks(40); }
      if (location.search.includes('sdump=1')) {
        const rg = game.weapons.rigs[game.weapons.state.current];
        const pp = rg.pivot.position, pr = rg.pivot.rotation;
        const piv = rg.pivot; piv.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(piv.matrixWorld).invert();
        const out = [];
        rg.root.traverse(o => {
          if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
          const g = o.geometry;
          if (!g.boundingBox) g.computeBoundingBox();
          const bb = g.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
          out.push([o.name || 'mesh', +bb.min.z.toFixed(3), +bb.max.z.toFixed(3), +bb.min.y.toFixed(3), +bb.max.y.toFixed(3), +bb.min.x.toFixed(3), +bb.max.x.toFixed(3), o.visible, o.material && o.material.color ? o.material.color.getHexString() : '']);
        });
        document.title = 'MESH ' + JSON.stringify(out) + ' SIGHT ' + JSON.stringify({
          sight: rg.sight && { x: +rg.sight.x.toFixed(3), y: +rg.sight.y.toFixed(3), zN: +rg.sight.zNotch.toFixed(3), zP: +rg.sight.zPost.toFixed(3), yN: +rg.sight.yN.toFixed(3), yP: +rg.sight.yP.toFixed(3), zF: +rg.sight.zF.toFixed(3), zB: +rg.sight.zB.toFixed(3) },
          pivot: [+pp.x.toFixed(3), +pp.y.toFixed(3), +pp.z.toFixed(3)],
          rot: [+pr.x.toFixed(3), +pr.y.toFixed(3), +pr.z.toFixed(3)],
          ads: +game.weapons.state.ads.toFixed(2),
          cam: [game.weapons.vmCam.position.x, game.weapons.vmCam.position.y, game.weapons.vmCam.position.z, game.weapons.vmCam.fov],
        });
        return;
      }
      if (location.search.includes('look=down')) { game.player.pitch = -1.30; await ticks(6); }
      if (location.search.includes('noarms=1')) { const rg = game.weapons.rigs[game.weapons.state.current]; if (rg.arms) rg.arms.visible = false; await ticks(3); }
      if (location.search.includes('nolegs=1')) { if (game.weapons.legs) game.weapons.legs.visible = false; await ticks(3); }
      if (location.search.includes('nowpn=1')) { const rg = game.weapons.rigs[game.weapons.state.current]; rg.pivot.visible = false; await ticks(3); }
      if (location.search.includes('look=aim')) { game.player.pitch = -0.02; await ticks(6); }
      if (location.search.includes('vm=1')) {
        let sideCam = null;
        if (location.search.includes('vmview=side')) {
          sideCam = new THREE.PerspectiveCamera(40, 390 / 844, 0.01, 20);
          sideCam.fov = 30; sideCam.updateProjectionMatrix();
          sideCam.position.set(2.30, -0.05, 0.05);
          sideCam.lookAt(0.02, -0.16, -0.35);
        } else if (location.search.includes('vmview=front')) {
          sideCam = new THREE.PerspectiveCamera(40, 390 / 844, 0.01, 20);
          sideCam.position.set(0.02, -0.02, -1.6);
          sideCam.lookAt(0.02, -0.16, -0.5);
        }
        game.loop = () => {
          game.renderer.setClearColor(0x1a1d21, 1); game.renderer.clear();
          if (sideCam) game.renderer.render(game.weapons.scene, sideCam); else game.weapons.render(game.renderer);
        };
        game.loop();
        document.title = 'DIAG_READY';
        return;
      }
      game.loop();
      const rig = game.weapons.rig;
      const bb = rig ? new THREE.Box3().setFromObject(rig.base) : null;
      const out = {
        enabled: game.weapons.enabled, state: game.state, current: game.weapons.state.current,
        rigVisible: rig ? rig.pivot.visible : null,
        pivotPos: rig ? rig.pivot.position.toArray().map(v => +v.toFixed(3)) : null,
        pivotRot: rig ? rig.pivot.rotation.toArray().slice(0,3).map(v => +v.toFixed(3)) : null,
        baseScale: rig ? rig.base.scale.toArray().map(v => +v.toFixed(3)) : null,
        modelBox: bb ? { min: bb.min.toArray().map(v => +v.toFixed(2)), max: bb.max.toArray().map(v => +v.toFixed(2)) } : null,
        vmCam: [game.weapons.vmCam.aspect, game.weapons.vmCam.fov, game.weapons.vmCam.position.toArray().map(v => +v.toFixed(2))],
        sceneKids: game.weapons.scene.children.length,
        fpBody: game.weapons.fpBody ? {
          pos: game.weapons.fpBody.position.toArray().map(v => +v.toFixed(2)),
          box: (() => { const b = new THREE.Box3().setFromObject(game.weapons.fpBody); return { min: b.min.toArray().map(v => +v.toFixed(2)), max: b.max.toArray().map(v => +v.toFixed(2)) }; })(),
          clip: game.weapons.fpClipName || null,
        } : null,
      };
      const rc = new THREE.Raycaster();
      const probeNdc = (x, y) => {
        rc.setFromCamera(new THREE.Vector2(x, y), game.camera);
        const hits = rc.intersectObjects(game.scene.children, true).filter(h => h.object.visible);
        const h = hits[0];
        return h ? { name: h.object.name || h.object.type, dist: +h.distance.toFixed(2), pos: h.point.toArray().map(v => +v.toFixed(1)) } : null;
      };
      const el = document.elementFromPoint(195, 745);
      out.elBottom = el ? { tag: el.tagName, id: el.id, cls: el.className, bg: getComputedStyle(el).backgroundColor, rect: [Math.round(el.getBoundingClientRect().x), Math.round(el.getBoundingClientRect().y), Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] } : null;
      out.hitCentreBottom = probeNdc(0.02, -0.88);
      out.camKids = game.camera.children.map(c => {
        const b = new THREE.Box3().setFromObject(c); const s = b.getSize(new THREE.Vector3());
        return { n: c.name || c.type, t: c.type, sz: s.toArray().map(v => +v.toFixed(2)), p: c.position.toArray().map(v => +v.toFixed(2)), v: c.visible, m: (c.material && c.material.type) || null };
      });
      out.sceneTop = game.scene.children.map(c => c.name || c.type);
      {
        const w = game.weapons, cam = w.vmCam;
        const proj = (o) => { const v = new THREE.Vector3(); o.getWorldPosition(v); v.project(cam); return [+((v.x + 1) * 195).toFixed(0), +((1 - v.y) * 422).toFixed(0), +v.z.toFixed(3)]; };
        out.hands = [];
        w.scene.traverse(o => { if (o.name === 'handR' || o.name === 'handL') out.hands.push({ n: o.name, px: proj(o) }); });
      }
      {
        const pv = game.weapons.rig.pivot; pv.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(pv.matrixWorld).invert();
        out.parts = [];
        game.weapons.rig.base.traverse(o => {
          if (!o.isMesh) return;
          const b = new THREE.Box3().setFromObject(o); b.applyMatrix4(inv);
          const mm = Array.isArray(o.material) ? o.material[0] : o.material;
          out.parts.push({ m: (mm && mm.name) || o.name || '?', min: b.min.toArray().map(v => +v.toFixed(2)), max: b.max.toArray().map(v => +v.toFixed(2)) });
        });
      }
      out.hitLeftBottom = probeNdc(-0.70, -0.75);
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(out) }); } catch (e) { }
      document.title = 'DIAG_READY';
      return;
    }
    if (location.search.includes('cars=1')) {
      document.querySelectorAll('.screen').forEach(el => el.classList.add('hidden'));
      game.startRun();
      await ticks(6);
      game.enemies.clear();
      const list = (game.world.cars || []).filter(c => c.position.length() > 0);
      const cam = new URLSearchParams(location.search);
      if (cam.get('mode') === 'close' && list.length) {
        // stand 3.5 m in front of a parked car and look at it
        const live = list.filter(k => !k.userData.burnt);
        const pool = live.length ? live : list;
        let c = pool[0], best = 1e9;
        for (const k of pool) { const d = k.position.distanceTo(game.player.pos); if (d < best) { best = d; c = k; } }
        const fx = Math.sin(c.rotation.y), fz = Math.cos(c.rotation.y);
        const px = c.position.x + fx * 4.4 + fz * 1.9, pz = c.position.z + fz * 4.4 - fx * 1.9;
        game.player.pos.set(px, game.world.groundHeightAt(px, pz), pz);
        game.player.yaw = Math.atan2(px - c.position.x, pz - c.position.z);
        game.player.pitch = -0.06;
      }
      await ticks(8);
      game.loop();
      const probe = { cars: list.length, playerPos: game.player.pos.toArray().map(v => +v.toFixed(2)) };
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(probe) }); } catch (e) { }
      document.title = 'DIAG_READY';
      return;
    }
    if (location.search.includes('corpse=1')) {
      document.querySelectorAll('.screen').forEach(el => el.classList.add('hidden'));
      game.startRun();
      await ticks(6);
      game.enemies.clear();
      const e = game.enemies.spawn('walker', game.player.pos.x + 0.05, game.player.pos.z + 3.4);
      await ticks(2);
      const bbA = new THREE.Box3().setFromObject(e.root);
      const aliveBox = { h: +(bbA.max.y - bbA.min.y).toFixed(2), w: +(bbA.max.x - bbA.min.x).toFixed(2), yMin: +bbA.min.y.toFixed(2) };
      const dclip = e.actions.death ? e.actions.death.getClip() : null;
      const scaleTracks = dclip ? dclip.tracks.filter(t => t.name.endsWith('.scale')).map(t => t.name) : [];
      window.__aliveBox = aliveBox; window.__scaleTracks = scaleTracks;
      const dumpRig = () => {
        const bones = [], meshes = [];
        e.root.updateMatrixWorld(true);
        e.root.traverse((o) => {
          const ws = new THREE.Vector3();
          o.getWorldScale(ws);
          if (o.isBone && ws.x > 2) bones.push([o.name, +ws.x.toFixed(1), +ws.y.toFixed(1), +ws.z.toFixed(1)]);
          if (o.isMesh || o.isSkinnedMesh) {
            o.geometry.computeBoundingSphere();
            const r = o.geometry.boundingSphere ? o.geometry.boundingSphere.radius : 0;
            meshes.push([o.name || o.type, +ws.x.toFixed(3), +(r * ws.x).toFixed(2), !!o.isSkinnedMesh, o.visible]);
          }
        });
        bones.sort((a, b) => b[1] - a[1]);
        return { bones: bones.slice(0, 10), meshes: meshes.slice(0, 10) };
      };
      const bonePos = () => {
        const out = {};
        e.root.updateMatrixWorld(true);
        e.root.traverse((o) => {
          if (o.isBone && ['Root','Hips','Head','FootL','FootR','HandL','HandR','Torso','Neck'].includes(o.name)) {
            const v = new THREE.Vector3(); o.getWorldPosition(v);
            out[o.name] = [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
          }
        });
        return out;
      };
      const bonesAlive = bonePos();
      const kids = [];
      e.root.children.forEach((c) => { const ws = new THREE.Vector3(); c.getWorldScale(ws); kids.push([c.name || c.type, +ws.x.toFixed(2), c.visible, c.isSkinnedMesh ? 'skinned' : c.type]); });
      const skinnedBox = () => {
        const b = new THREE.Box3(); let ok = false, hasFn = null;
        e.root.updateMatrixWorld(true);
        e.root.traverse((o) => {
          if (o.isSkinnedMesh) {
            hasFn = typeof o.computeBoundingBox;
            if (typeof o.computeBoundingBox === 'function') {
              o.computeBoundingBox();
              const bb = o.boundingBox.clone().applyMatrix4(o.matrixWorld);
              b.union(bb); ok = true;
            }
          }
        });
        return ok ? { yMin: +b.min.y.toFixed(2), yMax: +b.max.y.toFixed(2), h: +(b.max.y - b.min.y).toFixed(2), w: +(b.max.x - b.min.x).toFixed(2), d: +(b.max.z - b.min.z).toFixed(2), hasFn } : { hasFn };
      };
      const skinAlive = skinnedBox();
      const rigAlive = dumpRig();
      const t0 = new URLSearchParams(location.search);
      if (t0.get('alive') !== '1') {
        game.enemies.damage(e, 99999, true);
        for (let i = 0; i < 220; i++) game.updatePlaying(0.0166, i * 0.0166);
      } else {
        for (let i = 0; i < 4; i++) game.updatePlaying(0.0166, i * 0.0166);
      }
      const t = new URLSearchParams(location.search);
      if (t.get('look') === 'down') { game.player.pitch = -0.42; }
      const bb = new THREE.Box3().setFromObject(e.root);
      const probe = {
        dead: e.dead, state: e.state, deadT: +e.deadT.toFixed(2),
        hasDeathClip: !!(e.clips && e.clips.death),
        cur: e.current ? e.current.getClip().name : null,
        curTime: e.current ? +e.current.time.toFixed(2) : null,
        curDur: e.current ? +e.current.getClip().duration.toFixed(2) : null,
        rootPos: e.root.position.toArray().map(v => +v.toFixed(2)),
        rootScale: e.root.scale.toArray().map(v => +v.toFixed(3)),
        innerScale: e.inner ? e.inner.scale.toArray().map(v => +v.toFixed(3)) : null,
        bbox: { yMin: +bb.min.y.toFixed(2), yMax: +bb.max.y.toFixed(2), h: +(bb.max.y - bb.min.y).toFixed(2), w: +(bb.max.x - bb.min.x).toFixed(2), d: +(bb.max.z - bb.min.z).toFixed(2) },
        pos: e.pos.toArray().map(v => +v.toFixed(2)),
        cam: game.camera.position.toArray().map(v => +v.toFixed(2)),
        enemies: game.enemies.list.length,
        aliveBox: window.__aliveBox,
        scaleTrackCount: window.__scaleTracks.length,
        scaleTracks: window.__scaleTracks.slice(0, 6),
        clipTracks: dclipTotal(),
        rigAlive,
        bonesAlive,
        skinAlive,
        skinDead: skinnedBox(),
        bonesDead: bonePos(),
        kids,
        rigDead: dumpRig(),
      };
      function dclipTotal() { try { return e.actions.death.getClip().tracks.length; } catch (x) { return -1; } }
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(probe) }); } catch (err) { }
      if (t.get('hide') === '1') e.root.visible = false;
      if (t.get('view') === 'side') {
        game.camera.position.set(e.pos.x - 1.5, 2.4, e.pos.z - 2.4);
        game.camera.lookAt(e.pos.x, 0.35, e.pos.z + 0.5);
        game.renderer.render(game.scene, game.camera);
      }
      game.loop();
      document.title = 'DIAG_READY';
      return;
    }
    if (location.search.includes('lang=ar') && window.NFI18N) window.NFI18N.setLang('ar');
    if (location.search.includes('lang=en') && window.NFI18N) window.NFI18N.setLang('en');
    if (location.search.includes('screen=credits')) {
      document.querySelectorAll('.screen').forEach(el => el.classList.add('hidden'));
      game.ui.show('credits');
      await ticks(6);
      game.loop();
      if (location.search.includes('rects=1')) {
        const sc = document.querySelector('#credits .set-wrap');
        const hd = document.querySelector('#credits .brand.small');
        const xb = document.querySelector('#credits .xbtn');
        const rb = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left), Math.round(r.width), Math.round(r.height)]; };
        document.title = 'RECTS ' + JSON.stringify({ wrap: rb(sc), head: rb(hd), x: rb(xb), st: sc.scrollTop, sh: sc.scrollHeight, ch: sc.clientHeight, ws: getComputedStyle(sc).paddingTop, hs: getComputedStyle(hd).lineHeight, hf: getComputedStyle(hd).fontSize });
        return;
      }
      document.title = 'DIAG_READY';
      return;
    }
    if (location.search.includes('screen=settings')) {
      document.querySelectorAll('.screen').forEach(el => el.classList.add('hidden'));
      game.ui.show('settings');
      await ticks(6);
      game.loop();
      document.title = 'DIAG_READY';
      return;
    }
    if (location.search.includes('test=2')) {
      document.querySelectorAll('.screen').forEach(el => el.classList.add('hidden'));
      const qp = new URLSearchParams(location.search);
      const w = qp.get('w');
      if (w) game.selectWeapon(w);
      const rig = game.weapons.rig;
      const f = (k, d) => (qp.has(k) ? parseFloat(qp.get(k)) : d);
      game._poseOverride = {
        px: f('px', 0.185), py: f('py', -0.150), pz: f('pz', -0.52),
        rx: f('rx', 0.03), ry: f('ry', -0.07), rz: f('rz', 0.02),
      };
      const origUpdate = game.weapons.update.bind(game.weapons);
      game.weapons.update = function (dt, inp, en) {
        origUpdate(dt, inp, en);
        const o = game._poseOverride;
        const r = this.rig;
        if (o && r) {
          r.pivot.position.set(o.px, o.py, o.pz);
          r.pivot.rotation.set(o.rx, o.ry, o.rz);
        }
      };
      const o = game._poseOverride;
      rig.pivot.position.set(o.px, o.py, o.pz);
      rig.pivot.rotation.set(o.rx, o.ry, o.rz);
      rig.pivot.visible = true;
      await ticks(6);
      game.loop();
      try {
        const cv = document.getElementById('gl');
        const d = cv.toDataURL('image/png');
        await fetch('/cap', { method: 'POST', body: d });
      } catch (e) { }
      document.title = 'DIAG_READY';
      return;
    }
    game.startRun();
    await ticks(6);
    if (location.search.includes('probe=combat')) {
      game.enemies.clear();
      const e = game.enemies.spawn('walker', game.player.pos.x + 1.2, game.player.pos.z + 3.2);
      const log = [];
      let tdCalls = 0, attackFrames = 0, lastState = '';
      const origTD = game.player.takeDamage.bind(game.player);
      game.player.takeDamage = function (a, d) { tdCalls++; return origTD(a, d); };
      for (let i = 0; i < 90; i++) {
        game.updatePlaying(0.0166, i * 0.0166);
        if (e.state === 'attack') attackFrames++;
        if (e.state !== lastState) { lastState = e.state; log.push([i, e.state, +e.pos.distanceTo(game.player.pos).toFixed(2), Math.round(game.player.health), +e.attackWindup.toFixed(2)]); }
      }
      const out = { health: Math.round(game.player.health), dead: game.player.dead, tdCalls, attackFrames, log: log.slice(0, 14), errs: DIAG.errors.slice(0, 5) };
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(out) }); } catch (err) { }
      return;
    }
    game.enemies.spawnWave(8, 0, 0, 55);
    await ticks(10);
    game.ui.input.fire = true;
    await ticks(14);
    game.ui.input.fire = false;
    await ticks(4);
    game.ui.input.aim = true;
    await ticks(8);
    game.ui.input.aim = false;
    game.selectWeapon('sniper');
    await ticks(6);
    game.ui.input.fire = true; await ticks(3); game.ui.input.fire = false;
    game.selectWeapon('shotgun');
    await ticks(6);
    game.ui.input.fire = true; await ticks(3); game.ui.input.fire = false;
    await ticks(10);
    if (location.search.includes('nofog')) {
      game.scene.fog = null;
      game.scene.background = new THREE.Color(0x556677);
      await ticks(4);
    }
    const info = game.renderer.info;
    const out = {
      state: game.state, wave: game.wave, kills: game.kills,
      enemies: game.enemies.list.length, alive: game.enemies.alive,
      health: Math.round(game.player.health),
      pos: [game.player.pos.x.toFixed(1), game.player.pos.y.toFixed(1), game.player.pos.z.toFixed(1)],
      ammo: game.weapons.hudAmmo(), weapon: game.weapons.state.current,
      tris: info.render.triangles, calls: info.render.calls,
      tex: info.memory.textures, geo: info.memory.geometries,
      errors: DIAG.errors.slice(0, 10),
      enemyY: game.enemies.list.slice(0, 3).map((e) => [e.type, e.root.scale.x.toFixed(3), e.pos.y.toFixed(2), e.root.position.y.toFixed(2)]),
      sceneKids: game.scene.children.length, worldKids: game.world.root.children.length, bg: !!game.scene.background, env: !!game.scene.environment, camPos: game.camera.position.toArray().map(v=>+v.toFixed(1)),
      rigY: game.weapons.rig ? [game.weapons.rig.pivot.position.toArray().map((v) => v.toFixed(2)), game.weapons.rig.pivot.visible] : null,
    };
    if (!location.search.includes('quiet')) {
      const pre = document.createElement('pre');
      pre.id = 'diag';
      pre.textContent = JSON.stringify(out);
      pre.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;color:#0f0;background:#000;font-size:10px;max-width:52vw;white-space:pre-wrap';
      document.body.appendChild(pre);
    }
    document.title = 'DIAG_READY';
  })();
}
