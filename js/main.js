// NIGHTFALL — bootstrap and game loop
import * as THREE from 'three';
import { World, CITY } from './world.js';
import { Player } from './player.js';
import { Weapons, Effects, WEAPONS } from './weapons.js';
import { Enemies } from './enemies.js';
import { Audio } from './audio.js';
import { UI } from './ui.js';
import { clamp, damp, rand, isTouch, isMobileUA } from './utils.js';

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
  }

  async init() {
    this.testMode = location.search.includes('test=');
    const canvas = document.getElementById('gl');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, preserveDrawingBuffer: location.search.includes('test=') });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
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
    const pr = s.quality === 'low' ? 0.75 : s.quality === 'high' ? Math.min(devicePixelRatio, 2) : Math.min(devicePixelRatio, 1.35);
    this.renderer.setPixelRatio(pr);
    const shadows = s.shadows !== 'off';
    this.renderer.shadowMap.enabled = shadows;
    if (this.world && this.world.sun) {
      this.world.sun.castShadow = shadows;
      this.world.sun.shadow.mapSize.set(s.shadows === 'high' ? 2048 : 1024, s.shadows === 'high' ? 2048 : 1024);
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
    this.player.spawn(0, 13, Math.PI); // mid-block: spawning on a crosswalk put a white stripe across the whole screen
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
    if (!this.testMode) requestAnimationFrame(() => this.loop());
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

  updatePlaying(dt, t) {
    const inp = this.ui.input;
    // look
    const look = this.ui.consumeLook();
    if (look.dx || look.dy) this.player.look(look.dx, look.dy, inp.touchActive ? this.ui.settings.tsens : 1);
    this.player.update(dt, inp);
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

if (location.search.includes('test=')) {
  game.testMode = true;
  if (location.search.includes('test=2')) game.debugView = 'weapon';
  const frame = () => new Promise((r) => { game.loop(); setTimeout(r, 0); });
  const ticks = async (n) => { for (let i = 0; i < n; i++) await frame(); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    while (game.state === 'boot') await wait(150);
    await ticks(3);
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
    if (location.search.includes('probe=stick')) {
      game.ui.touch.classList.remove('hidden');
      await ticks(4);
      const zone = document.getElementById('stick-zone');
      const base = document.getElementById('stick-base');
      const b = base.getBoundingClientRect();
      const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
      const mk = (type, x, y) => {
        const t = new Touch({ identifier: 1, target: zone, clientX: x, clientY: y, pageX: x, pageY: y, radiusX: 2, radiusY: 2, force: 1 });
        const empty = type === 'touchend';
        zone.dispatchEvent(new TouchEvent(type, { touches: empty ? [] : [t], targetTouches: empty ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
      };
      const measure = async (dx, dy, label) => {
        const p0x = game.player.pos.x, p0z = game.player.pos.z;
        mk('touchstart', cx, cy);
        mk('touchmove', cx + dx, cy + dy);
        await ticks(1);
        const mx = game.ui.input.moveX, mz = game.ui.input.moveZ;
        await ticks(30);
        const ddx = game.player.pos.x - p0x, ddz = game.player.pos.z - p0z;
        mk('touchend', cx + dx, cy + dy);
        await ticks(2);
        const yaw = game.player.yaw;
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const len = Math.hypot(ddx, ddz) || 1;
        return { label, moveX: +mx.toFixed(2), moveZ: +mz.toFixed(2), dist: +len.toFixed(2),
          dotForward: +((ddx * fx + ddz * fz) / len).toFixed(2),
          dotRight: +((ddx * rx + ddz * rz) / len).toFixed(2) };
      };
      const up = await measure(0, -46, 'forward');
      const right = await measure(46, 0, 'right');
      const out = { up, right, baseRect: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)],
        innerW: innerWidth, innerH: innerHeight, stickVisible: !game.ui.touch.classList.contains('hidden') };
      try { await fetch('/probe', { method: 'POST', body: JSON.stringify(out) }); } catch (e) { }
      document.title = 'DIAG_READY';
      return;
    }
    if (location.search.includes('pausetest')) {
      await ticks(24);
      game.pause();
      await ticks(4);
      if (location.search.includes('pausesettings')) { game.ui.prevScreen = 'pause'; game.ui.show('settings'); }
      if (location.search.includes('pauseconfirm')) { const pc = document.querySelector('.pause-card'); if (pc) pc.classList.add('confirming'); }
      await ticks(6);
      document.title = 'DIAG_READY';
      return;
    }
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
    const pre = document.createElement('pre');
    pre.id = 'diag';
    pre.textContent = JSON.stringify(out);
    pre.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;color:#0f0;background:#000;font-size:10px;max-width:52vw;white-space:pre-wrap';
    document.body.appendChild(pre);
    document.title = 'DIAG_READY';
  })();
}
