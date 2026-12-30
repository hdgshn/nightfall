// NIGHTFALL — UI, HUD, touch controls
import { clamp, isTouch } from './utils.js';
import { WEAPONS } from './weapons.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(game) {
    this.game = game;
    this.screens = ['loading', 'menu', 'lobby', 'arsenal', 'settings', 'credits', 'pause', 'dead', 'layout'];
    this.el = {};
    for (const s of this.screens) this.el[s] = $(s);
    this.hud = $('hud');
    this.touch = $('touch');
    this.input = {
      keys: {}, moveX: 0, moveZ: 0, touchActive: false, lookDX: 0, lookDY: 0,
      fire: false, aim: false, jump: false, crouch: false, sprint: false, reload: false, swap: false,
      touchSens: 1, car: false,
    };
    this.settings = this._loadSettings();
    if (window.NFI18N) window.NFI18N.setLang(window.NFI18N.detect());
    this._bindMenu();
    this._bindPauseTap();
    this._bindSettings();
    this._bindTouch();
    this._bindLayout();
    this._bindDesktop();
    this.buildArsenal();
    this.minimap = $('minimap');
    this.mmCtx = this.minimap.getContext('2d');
    this.hudCache = {};
  }

  // ---------- settings ----------
  _loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem('nightfall.settings') || '{}'); } catch (e) { }
    return Object.assign({ quality: 'auto', shadows: 'auto', fov: 85, sens: 1, vol: 0.8, tsens: 1, gore: 'on' }, s);
  }
  saveSettings() {
    try { localStorage.setItem('nightfall.settings', JSON.stringify(this.settings)); } catch (e) { }
  }
  _bindSettings() {
    const langSel = $('set-lang');
    if (langSel && window.NFI18N) {
      langSel.value = window.NFI18N.detect();
      langSel.addEventListener('change', () => {
        window.NFI18N.setLang(langSel.value);
        this.toast(langSel.value === 'ar' ? 'تم تغيير اللغة' : 'LANGUAGE SET');
      });
    }
    const s = this.settings;
    const q = $('set-quality'), sh = $('set-shadows'), fov = $('set-fov'), sens = $('set-sens'),
      vol = $('set-vol'), ts = $('set-tsens'), gore = $('set-gore');
    q.value = s.quality; sh.value = s.shadows; fov.value = s.fov; sens.value = s.sens; vol.value = s.vol; ts.value = s.tsens; gore.value = s.gore;
    $('set-fov-v').textContent = s.fov; $('set-sens-v').textContent = Number(s.sens).toFixed(2);
    $('set-vol-v').textContent = Math.round(s.vol * 100); $('set-tsens-v').textContent = Number(s.tsens).toFixed(2);
    const apply = () => {
      s.fov = +fov.value; s.sens = +sens.value; s.vol = +vol.value; s.tsens = +ts.value;
      s.gore = gore.value; s.quality = q.value; s.shadows = sh.value;
      $('set-fov-v').textContent = s.fov; $('set-sens-v').textContent = s.sens.toFixed(2);
      $('set-vol-v').textContent = Math.round(s.vol * 100); $('set-tsens-v').textContent = s.tsens.toFixed(2);
      this.input.touchSens = s.tsens;
      this.saveSettings();
      this.game.applySettings(s);
    };
    [q, sh, fov, sens, vol, ts, gore].forEach((el) => el.addEventListener('input', apply));
  }

  // ---------- menu ----------
  // A tap on the in-match pause button must work even when the click event is
  // swallowed: a HUD layer on top, a preventDefault from a drag handler, or a
  // handler bound before the button existed. Capture the pointer on the way up
  // and, if the release lands inside the button, pause directly.
  _bindPauseTap() {
    const hit = (e) => {
      const b = document.getElementById('pause-btn');
      if (!b) return false;
      if (document.body.classList.contains('laying-out')) return false;
      const r = b.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    const fire = (e) => {
      if (!hit(e)) return;
      const g = this.game;
      if (!g || g.state !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      try { g.pause(); } catch (err) { }
    };
    document.addEventListener('pointerup', fire, true);
    document.addEventListener('touchend', (e) => {
      const t = e.changedTouches && e.changedTouches[0];
      if (t) fire(t);
    }, true);
  }

  _bindMenu() {
    document.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        this.game.audio.ui();
        switch (act) {
          case 'play': this.game.startRun(); break;
          case 'arsenal': this.show('arsenal'); break;
          case 'online': this.show('lobby'); this.game.openLobby && this.game.openLobby(); break;
          case 'lobcreate': this.game.createRoom && this.game.createRoom(); break;
          case 'lobjoin': this.game.joinRoom && this.game.joinRoom(); break;
          case 'lobstart': this.game.hostStart && this.game.hostStart(); break;
          case 'lobsend': this.game.lobbyChat && this.game.lobbyChat(); break;
          case 'settings': this.prevScreen = this.current; this.show('settings'); break;
          case 'credits': this.show('credits'); break;
          case 'online': this.toast('ONLINE SQUADS ARRIVE IN STAGE 2'); break;
          case 'back': this.show(this.prevScreen && this.prevScreen !== 'settings' ? this.prevScreen : 'menu'); break;
          case 'resume': this.game.resume(); break;
          case 'quit': this.game.quitToMenu(); break;
          case 'pause': this.game.pause(); break;
          case 'layout': this.openLayout(); break;
          case 'laydone': this.show('pause'); break;
          case 'layreset': this.resetLayout(); break;
          case 'askquit': {
            const pc = document.querySelector('.pause-card');
            if (pc) pc.classList.toggle('confirming');
            break;
          }
          case 'retry': this.game.startRun(); break;
        }
      });
    });
  }

  show(id) {
    for (const s of this.screens) if (this.el[s]) this.el[s].classList.toggle('hidden', s !== id);
    if (id !== 'loading') this.current = id;
    document.body.classList.toggle('laying-out', id === 'layout');
    if (id && id !== 'layout') {
      // any screen (menu, pause, settings, dead...) owns the view: no HUD, no touch controls behind it
      this.hud.classList.add('hidden');
      this.touch.classList.add('hidden');
    }
    if (id === 'layout') {
      // the layout editor edits the real controls, so they stay on screen
      this.hud.classList.remove('hidden');
      this.touch.classList.remove('hidden');
    }
    if (id !== 'pause') {
      const pc = document.querySelector('.pause-card');
      if (pc) pc.classList.remove('confirming');
    }
  }

  setLoading(p, label) {
    $('load-fill').style.right = `${Math.round((1 - p) * 100)}%`;
    if (label) $('load-text').textContent = label.toUpperCase();
  }

  // ---------- arsenal ----------
  buildArsenal() {
    const grid = $('ar-grid');
    grid.innerHTML = '';
    for (const id of Object.keys(WEAPONS)) {
      const w = WEAPONS[id];
      const card = document.createElement('div');
      card.className = 'wcard' + (this.game.weapons && this.game.weapons.state.current === id ? ' sel' : '');
      card.dataset.weapon = id;
      card.innerHTML = `
        <div class="wtype">${w.type}</div>
        <h3>${w.name}</h3>
        <div class="wstats">
          ${Object.entries(w.stats).map(([k, v]) => `<div class="wstat"><span>${k.toUpperCase()}</span><i><b style="width:${v}%"></b></i></div>`).join('')}
        </div>
        <div class="wdesc">${w.desc}</div>`;
      card.addEventListener('click', () => {
        this.game.audio.ui();
        this.game.selectWeapon(id);
        grid.querySelectorAll('.wcard').forEach((c) => c.classList.toggle('sel', c.dataset.weapon === id));
      });
      grid.appendChild(card);
    }
  }

  // ---------- touch ----------
  _bindTouch() {
    const inp = this.input;
    const stickZone = $('stick-zone'), base = $('stick-base'), knob = $('stick-knob'), look = $('look-zone');
    let stickId = null;
    // fixed-base stick: the base never moves, the knob travels from its centre.
    const MAX_R = 46;   // knob travel in px (base is 132 px wide)
    const DEAD = 6;     // dead zone in px before any input registers

    const centre = () => {
      const r = base.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const applyStick = (cx, cy) => {
      const c = centre();
      let dx = cx - c.x, dy = cy - c.y;
      const d = Math.hypot(dx, dy);
      const clamped = Math.min(d, MAX_R);
      if (d > 0.0001) { dx = (dx / d) * clamped; dy = (dy / d) * clamped; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      if (clamped <= DEAD || d < 0.0001) { inp.moveX = 0; inp.moveZ = 0; return; }
      // analog magnitude, smooth from the dead zone to full deflection, direction preserved
      const mag = (clamped - DEAD) / (MAX_R - DEAD);
      const ux = dx / clamped, uy = dy / clamped;
      inp.moveX = ux * mag;   // screen right  = +X = strafe right
      inp.moveZ = uy * mag;   // screen down   = +Z = walk backward (matches the keyboard W/S convention)
    };
    const startStick = (e) => {
      const t = e.changedTouches ? e.changedTouches[0] : e;
      stickId = t.identifier ?? 'mouse';
      inp.touchActive = true;
      applyStick(t.clientX, t.clientY);
    };
    const moveStick = (e) => {
      if (stickId === null) return;
      const t = Array.from(e.changedTouches || [e]).find((x) => (x.identifier ?? 'mouse') === stickId);
      if (!t) return;
      applyStick(t.clientX, t.clientY);
    };
    const endStick = () => {
      stickId = null;
      knob.style.transform = 'translate(0px, 0px)';
      inp.moveX = 0; inp.moveZ = 0; inp.touchActive = false;
    };
    stickZone.addEventListener('touchstart', (e) => { e.preventDefault(); startStick(e); }, { passive: false });
    stickZone.addEventListener('touchmove', (e) => { e.preventDefault(); moveStick(e); }, { passive: false });
    stickZone.addEventListener('touchend', (e) => { e.preventDefault(); endStick(); }, { passive: false });
    stickZone.addEventListener('touchcancel', endStick);

    let lookId = null, lastX = 0, lastY = 0;
    look.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      if (lookId !== null) return;
      lookId = t.identifier; lastX = t.clientX; lastY = t.clientY;
    }, { passive: false });
    look.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier !== lookId) continue;
        inp.lookDX += (t.clientX - lastX);
        inp.lookDY += (t.clientY - lastY);
        lastX = t.clientX; lastY = t.clientY;
      }
    }, { passive: false });
    const endLook = (e) => {
      for (const t of (e.changedTouches || [])) if (t.identifier === lookId) lookId = null;
    };
    look.addEventListener('touchend', endLook);
    look.addEventListener('touchcancel', endLook);

    const hold = (el, on, off) => {
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); on(); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); off && off(); }, { passive: false });
      el.addEventListener('touchcancel', () => off && off());
    };
    hold($('t-fire'), () => { inp.fire = true; }, () => { inp.fire = false; });
    hold($('t-aim'), () => { inp.aim = !inp.aim; }, null);
    hold($('t-reload'), () => { inp.reload = true; }, () => { inp.reload = false; });
    hold($('t-jump'), () => { inp.jump = true; }, null);
    hold($('t-crouch'), () => { inp.crouch = !inp.crouch; }, null);
    hold($('t-swap'), () => { inp.swap = true; }, null);
    hold($('t-sprint'), () => { inp.sprint = !inp.sprint; }, null);
    hold($('t-car'), () => { inp.car = true; }, null);
  }

  // ---------- desktop ----------
  _bindDesktop() {
    const canvas = document.getElementById('gl');
    const inp = this.input;
    addEventListener('keydown', (e) => {
      inp.keys[e.code] = true;
      if (e.code === 'KeyR') inp.reload = true;
      if (e.code === 'Digit1') this.game.selectWeapon('akm');
      if (e.code === 'Digit2') this.game.selectWeapon('sniper');
      if (e.code === 'Digit3') this.game.selectWeapon('shotgun');
      if (e.code === 'KeyQ') inp.swap = true;
      if (e.code === 'KeyC' || e.code === 'ControlLeft') inp.crouch = !inp.crouch;
      if (e.code === 'ShiftLeft') inp.sprint = true;
      if (e.code === 'Space') inp.jump = true;
      if (e.code === 'Escape') this.game.togglePause();
    });
    addEventListener('keyup', (e) => {
      inp.keys[e.code] = false;
      if (e.code === 'ShiftLeft') inp.sprint = false;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (this.game.state !== 'playing') return;
      if (document.pointerLockElement !== canvas) { canvas.requestPointerLock(); return; }
      if (e.button === 0) inp.fire = true;
      if (e.button === 2) inp.aim = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) inp.fire = false;
      if (e.button === 2) inp.aim = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      inp.lookDX += e.movementX * this.settings.sens;
      inp.lookDY += e.movementY * this.settings.sens;
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== canvas && this.game.state === 'playing') this.game.pause();
    });
    addEventListener('wheel', (e) => { if (this.game.state === 'playing') inp.swap = true; }, { passive: true });
  }

  consumeLook() {
    const d = { dx: this.input.lookDX, dy: this.input.lookDY };
    this.input.lookDX = 0; this.input.lookDY = 0;
    return d;
  }

  // ---------- HUD ----------
  updateHud(state) {
    const hp = Math.max(0, Math.round(state.health));
    if (this.hudCache.hp !== hp) {
      $('hp-fill').style.width = hp + '%';
      $('hp-num').textContent = hp;
      this.hudCache.hp = hp;
    }
    const ar = Math.round(state.armor);
    if (this.hudCache.ar !== ar) { $('ar-fill').style.width = ar + '%'; this.hudCache.ar = ar; }
    const a = state.ammo;
    if (this.hudCache.mag !== a.mag || this.hudCache.res !== a.reserve) {
      $('ammo-mag').textContent = a.mag;
      $('ammo-res').textContent = '/ ' + a.reserve;
      $('ammo-mag').parentElement.classList.toggle('low', a.mag <= Math.max(1, Math.round(a.mag * 0.15)));
      this.hudCache.mag = a.mag; this.hudCache.res = a.reserve;
    }
    if (this.hudCache.wname !== a.name) { $('wpn-name').textContent = a.name; this.hudCache.wname = a.name; }
    if (this.hudCache.wave !== state.wave) { $('wave-num').textContent = state.wave; this.hudCache.wave = state.wave; }
    // weapon slots
    if (this.hudCache.slots !== state.weaponId) {
      const ids = Object.keys(WEAPONS);
      $('wpn-slots').innerHTML = ids.map((id) => `<i class="wslot${id === state.weaponId ? ' on' : ''}"></i>`).join('');
      this.hudCache.slots = state.weaponId;
    }
    $('crosshair').classList.toggle('ads', state.ads > 0.6);
    $('scope').classList.toggle('hidden', !state.scoped);
  }

  hitMarker(kill = false) {
    const hm = $('hitmark');
    hm.classList.add('on');
    hm.classList.toggle('kill', kill);
    clearTimeout(this._hmT);
    this._hmT = setTimeout(() => hm.classList.remove('on'), kill ? 220 : 110);
  }

  damageFlash() {
    const v = $('dmg-vignette');
    v.style.opacity = 0.9;
    clearTimeout(this._dmgT);
    this._dmgT = setTimeout(() => { v.style.opacity = 0; }, 180);
  }

  killFeed(text) {
    const kf = $('killfeed');
    const d = document.createElement('div');
    d.className = 'kf';
    d.textContent = text;
    kf.appendChild(d);
    setTimeout(() => d.remove(), 3400);
    while (kf.children.length > 4) kf.firstChild.remove();
  }

  // ---------- layout editor ----------
  _loadLayout() {
    try { return JSON.parse(localStorage.getItem('nightfall.layout') || '{}'); } catch (e) { return {}; }
  }
  saveLayout() {
    try { localStorage.setItem('nightfall.layout', JSON.stringify(this.layout)); } catch (e) { }
  }
  applyLayout() {
    const lay = this.layout || (this.layout = this._loadLayout());
    for (const el of document.querySelectorAll('[data-drag]')) {
      const p = lay[el.dataset.drag];
      if (p) {
        el.style.left = p.x + '%'; el.style.top = p.y + '%';
        el.style.right = 'auto'; el.style.bottom = 'auto';
        el.style.transform = 'translate(-50%,-50%)';
      } else {
        el.style.left = ''; el.style.top = ''; el.style.right = ''; el.style.bottom = '';
        el.style.transform = '';
      }
    }
  }
  openLayout() {
    this.prevScreen = 'pause';
    this.show('layout');
    this.toast('DRAG THE CONTROLS', 1400);
  }
  resetLayout() {
    this.layout = {};
    this.saveLayout();
    this.applyLayout();
    this.toast('LAYOUT RESET');
  }
  _bindLayout() {
    this.layout = this._loadLayout();
    this.applyLayout();
    addEventListener('resize', () => this.applyLayout());
    let drag = null;
    const start = (e) => {
      if (!document.body.classList.contains('laying-out')) return;
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      drag = {
        el, key: el.dataset.drag,
        dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2),
        w: r.width, h: r.height,
        prev: { left: el.style.left, top: el.style.top, right: el.style.right, bottom: el.style.bottom, transform: el.style.transform },
      };
      el.classList.add('dragging');
      try { el.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault();
    };
    const move = (e) => {
      if (!drag) return;
      const cx = clamp(e.clientX - drag.dx, drag.w / 2 + 4, innerWidth - drag.w / 2 - 4);
      const cy = clamp(e.clientY - drag.dy, drag.h / 2 + 4, innerHeight - drag.h / 2 - 4);
      drag.el.style.left = cx + 'px'; drag.el.style.top = cy + 'px';
      drag.el.style.right = 'auto'; drag.el.style.bottom = 'auto';
      drag.el.style.transform = 'translate(-50%,-50%)';
    };
    const end = () => {
      if (!drag) return;
      const { el, key, prev } = drag;
      el.classList.remove('dragging');
      const r = el.getBoundingClientRect();
      const others = Array.from(document.querySelectorAll('[data-drag]')).filter((o) => o !== el);
      const clash = others.find((o) => {
        const b = o.getBoundingClientRect();
        return r.left < b.right + 4 && r.right > b.left - 4 && r.top < b.bottom + 4 && r.bottom > b.top - 4;
      });
      if (clash) {
        el.style.left = prev.left; el.style.top = prev.top;
        el.style.right = prev.right; el.style.bottom = prev.bottom;
        el.style.transform = prev.transform;
        this.toast('CONTROLS CANNOT OVERLAP');
      } else {
        this.layout[key] = {
          x: +(((r.left + r.width / 2) / innerWidth) * 100).toFixed(3),
          y: +(((r.top + r.height / 2) / innerHeight) * 100).toFixed(3),
        };
        this.saveLayout();
        this.applyLayout();
      }
      drag = null;
    };
    for (const el of document.querySelectorAll('[data-drag]')) el.addEventListener('pointerdown', start);
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  toast(msg, ms = 1800) {
    const t = $('toast');
    t.textContent = msg;
    t.style.opacity = 1;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { t.style.opacity = 0; }, ms);
  }

  prompt(msg) {
    const p = $('prompt');
    if (!msg) { p.classList.add('hidden'); return; }
    p.textContent = msg;
    p.classList.remove('hidden');
  }

  // ---------- minimap ----------
  drawMinimap(world, player, enemies) {
    const c = this.mmCtx, W = this.minimap.width, H = this.minimap.height;
    const range = 90; // metres shown
    const scale = W / (range * 2);
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(6,9,13,.85)';
    c.fillRect(0, 0, W, H);
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(player.yaw);
    // blocks
    c.fillStyle = 'rgba(90,100,112,.35)';
    for (const b of world.blocks) {
      const x = (b.minX - player.pos.x) * scale, y = (b.minZ - player.pos.z) * scale;
      const w = (b.maxX - b.minX) * scale, h = (b.maxZ - b.minZ) * scale;
      c.fillRect(x, y, w, h);
    }
    // enemies
    for (const e of enemies.list) {
      if (e.dead) continue;
      const x = (e.pos.x - player.pos.x) * scale, y = (e.pos.z - player.pos.z) * scale;
      if (Math.hypot(x, y) > W / 2 - 4) continue;
      c.fillStyle = e.type === 'brute' ? '#ff7a1a' : '#ff3a3a';
      c.beginPath(); c.arc(x, y, e.type === 'brute' ? 3.2 : 2.2, 0, Math.PI * 2); c.fill();
    }
    c.restore();
    // player arrow
    c.save();
    c.translate(W / 2, H / 2);
    c.fillStyle = '#5fd0ff';
    c.beginPath(); c.moveTo(0, -6); c.lineTo(4.5, 5); c.lineTo(0, 2.5); c.lineTo(-4.5, 5); c.closePath(); c.fill();
    c.restore();
    // frame
    c.strokeStyle = 'rgba(255,255,255,.25)';
    c.lineWidth = 1;
    c.strokeRect(0.5, 0.5, W - 1, H - 1);
  }
}
