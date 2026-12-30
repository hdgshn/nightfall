// NIGHTFALL — all audio synthesised at runtime (no samples, no licences)
export class Audio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.volume = 0.8;
    this.ambientNodes = [];
    this.lastDistant = 0;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 22;
    this.comp.ratio.value = 7;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.22;
    this.master.connect(this.comp).connect(ctx.destination);

    // reverb bus (generated impulse)
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(2.6, 2.4);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.32;
    this.reverb.connect(this.reverbGain).connect(this.master);

    // noise source buffer
    this.noise = this._noiseBuffer(2);
    this.ready = true;
    this._ambient();
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  _noiseBuffer(sec) {
    const ctx = this.ctx, n = ctx.sampleRate * sec;
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _impulse(sec, decay) {
    const ctx = this.ctx, n = ctx.sampleRate * sec;
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
      }
    }
    return b;
  }

  _noiseBurst({ dur = 0.2, type = 'bandpass', freq = 1200, q = 1, gain = 0.6, when = 0, slideTo = null, dest = null }) {
    const ctx = this.ctx, t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 1;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g);
    g.connect(dest || this.master);
    g.connect(this.reverb);
    src.start(t, Math.random() * 1.5, dur + 0.05);
    return { src, g };
  }

  _tone({ freq = 200, dur = 0.2, type = 'sine', gain = 0.4, when = 0, slideTo = null, dest = null }) {
    const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type; o.frequency.value = freq;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.master); g.connect(this.reverb);
    o.start(t); o.stop(t + dur + 0.02);
    return { o, g };
  }

  // ---------- weapons ----------
  shot(kind = 'akm') {
    if (!this.ready) return;
    if (kind === 'akm') {
      // three layers: the snap that stings, the body that thumps, the tail
      this._noiseBurst({ dur: 0.035, type: 'highpass', freq: 4200, gain: 1.15 });
      this._noiseBurst({ dur: 0.10, type: 'bandpass', freq: 1800, q: 0.6, gain: 0.85, slideTo: 400 });
      this._tone({ freq: 150, dur: 0.16, type: 'sine', gain: 0.8, slideTo: 42 });
      this._tone({ freq: 250, dur: 0.085, type: 'triangle', gain: 0.28, slideTo: 105 });
      this._noiseBurst({ dur: 0.75, type: 'lowpass', freq: 900, gain: 0.20, when: 0.04, slideTo: 220 });
      this._noiseBurst({ dur: 0.5, type: 'bandpass', freq: 1100, q: 0.8, gain: 0.10, when: 0.12 });
      this._noiseBurst({ dur: 0.045, type: 'highpass', freq: 5200, gain: 0.12, when: 0.13 });
    } else if (kind === 'sniper') {
      // supersonic snap, then a tail that rolls down the street and slaps back
      this._noiseBurst({ dur: 0.045, type: 'highpass', freq: 5200, gain: 1.2 });
      this._noiseBurst({ dur: 0.07, type: 'bandpass', freq: 2600, q: 2.4, gain: 0.9 });
      this._tone({ freq: 105, dur: 0.45, type: 'sine', gain: 0.9, slideTo: 28 });
      this._noiseBurst({ dur: 0.9, type: 'bandpass', freq: 1000, q: 0.5, gain: 0.5, slideTo: 180 });
      this._noiseBurst({ dur: 2.4, type: 'lowpass', freq: 700, gain: 0.20, when: 0.12, slideTo: 120 });
      this._noiseBurst({ dur: 1.0, type: 'bandpass', freq: 800, q: 0.7, gain: 0.12, when: 0.34 });
      this._tone({ freq: 60, dur: 1.4, type: 'triangle', gain: 0.10, when: 0.2, slideTo: 30 });
      this._noiseBurst({ dur: 0.10, type: 'bandpass', freq: 1500, q: 3, gain: 0.16, when: 0.55 });
      this._noiseBurst({ dur: 0.09, type: 'bandpass', freq: 1100, q: 3, gain: 0.14, when: 0.92 });
    } else if (kind === 'shotgun') {
      // no crack at all: a low boom with a wide body and a long soft tail
      this._tone({ freq: 82, dur: 0.5, type: 'sine', gain: 1.0, slideTo: 26 });
      this._noiseBurst({ dur: 0.42, type: 'lowpass', freq: 1200, gain: 0.95, slideTo: 150 });
      this._noiseBurst({ dur: 0.16, type: 'bandpass', freq: 320, q: 1.1, gain: 0.55 });
      this._noiseBurst({ dur: 0.05, type: 'highpass', freq: 3000, gain: 0.22 });
      this._noiseBurst({ dur: 1.3, type: 'lowpass', freq: 420, gain: 0.18, when: 0.08, slideTo: 110 });
      this._noiseBurst({ dur: 0.06, type: 'bandpass', freq: 1800, q: 3, gain: 0.10, when: 0.34 });
      this._noiseBurst({ dur: 0.06, type: 'bandpass', freq: 1400, q: 3, gain: 0.12, when: 0.46 });
    }
  }

  dryFire() {
    if (!this.ready) return;
    // firing pin on an empty chamber: a hard little click plus the spring
    this._noiseBurst({ dur: 0.012, type: 'highpass', freq: 5000, gain: 0.34 });
    this._noiseBurst({ dur: 0.03, type: 'bandpass', freq: 1900, q: 8, gain: 0.26 });
    this._tone({ freq: 320, dur: 0.05, type: 'triangle', gain: 0.10, slideTo: 180 });
  }

  reload(kind = 'mag') {
    if (!this.ready) return;
    if (kind === 'shotgun') {
      // three shells pushed into the tube, then the pump racked
      for (let i = 0; i < 3; i++) {
        const w = 0.12 + i * 0.30;
        this._noiseBurst({ dur: 0.05, type: 'bandpass', freq: 2400 + i * 120, q: 5, gain: 0.20, when: w });
        this._tone({ freq: 1400 + i * 90, dur: 0.06, type: 'triangle', gain: 0.06, when: w, slideTo: 900 });
      }
      this._noiseBurst({ dur: 0.07, type: 'bandpass', freq: 1700, q: 3, gain: 0.22, when: 1.25 });
      this._noiseBurst({ dur: 0.07, type: 'bandpass', freq: 1200, q: 3, gain: 0.26, when: 1.42 });
      this._tone({ freq: 300, dur: 0.12, type: 'triangle', gain: 0.10, when: 1.42, slideTo: 160 });
      return;
    }
    if (kind === 'bolt') {
      // bolt lifted, drawn back, pushed home, locked down, then a clip seated
      this._noiseBurst({ dur: 0.06, type: 'bandpass', freq: 2100, q: 6, gain: 0.22, when: 0.08 });
      this._noiseBurst({ dur: 0.09, type: 'bandpass', freq: 1300, q: 4, gain: 0.24, when: 0.30 });
      this._noiseBurst({ dur: 0.08, type: 'bandpass', freq: 1600, q: 5, gain: 0.26, when: 0.86 });
      this._noiseBurst({ dur: 0.06, type: 'highpass', freq: 3400, gain: 0.20, when: 1.12 });
      this._tone({ freq: 2100, dur: 0.16, type: 'triangle', gain: 0.07, when: 1.14, slideTo: 1500 });
      this._noiseBurst({ dur: 0.05, type: 'bandpass', freq: 2600, q: 7, gain: 0.16, when: 1.45 });
      return;
    }
    // magazine out, magazine in, bolt released
    this._noiseBurst({ dur: 0.07, type: 'bandpass', freq: 2000, q: 5, gain: 0.24, when: 0.05 });
    this._tone({ freq: 190, dur: 0.10, type: 'triangle', gain: 0.08, when: 0.06, slideTo: 120 });
    this._noiseBurst({ dur: 0.08, type: 'bandpass', freq: 1400, q: 2.5, gain: 0.26, when: 0.55 });
    this._tone({ freq: 150, dur: 0.12, type: 'sine', gain: 0.14, when: 0.56, slideTo: 90 });
    this._noiseBurst({ dur: 0.06, type: 'highpass', freq: 3000, gain: 0.24, when: 1.15 });
    this._noiseBurst({ dur: 0.05, type: 'bandpass', freq: 2400, q: 6, gain: 0.18, when: 1.32 });
  }

  swap() {
    if (!this.ready) return;
    this._noiseBurst({ dur: 0.1, type: 'bandpass', freq: 1800, q: 2, gain: 0.18 });
  }

  // ---------- impacts ----------
  impact(kind = 'concrete') {
    if (!this.ready) return;
    if (kind === 'concrete') {
      this._noiseBurst({ dur: 0.12, type: 'bandpass', freq: 2400, q: 0.8, gain: 0.3, slideTo: 700 });
      this._noiseBurst({ dur: 0.25, type: 'lowpass', freq: 1200, gain: 0.1 });
    } else if (kind === 'metal') {
      this._noiseBurst({ dur: 0.22, type: 'bandpass', freq: 3200, q: 6, gain: 0.3, slideTo: 1800 });
      this._tone({ freq: 1800, dur: 0.2, type: 'triangle', gain: 0.1, slideTo: 900 });
    } else if (kind === 'flesh') {
      this._noiseBurst({ dur: 0.14, type: 'lowpass', freq: 700, gain: 0.42, slideTo: 200 });
      this._tone({ freq: 90, dur: 0.12, type: 'sine', gain: 0.2 });
      // wet burst, then the thing grunts because it was hit
      this._noiseBurst({ dur: 0.10, type: 'bandpass', freq: 900, q: 3, gain: 0.18, slideTo: 400 });
      this._tone({ freq: 120, dur: 0.22, type: 'sawtooth', gain: 0.10, when: 0.03, slideTo: 70 });
    } else if (kind === 'head') {
      this._noiseBurst({ dur: 0.18, type: 'lowpass', freq: 1100, gain: 0.5, slideTo: 160 });
      this._noiseBurst({ dur: 0.3, type: 'bandpass', freq: 500, q: 1.5, gain: 0.2 });
      this._noiseBurst({ dur: 0.16, type: 'bandpass', freq: 700, q: 2, gain: 0.26, slideTo: 200 });
      this._tone({ freq: 75, dur: 0.3, type: 'sawtooth', gain: 0.12, when: 0.02, slideTo: 45 });
    }
  }

  whizz() {
    if (!this.ready) return;
    this._noiseBurst({ dur: 0.18, type: 'bandpass', freq: 3000, q: 9, gain: 0.16, slideTo: 700 });
  }

  // ---------- creatures ----------
  growl(vol = 1) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const base = 52 + Math.random() * 42;
    const dur = 0.85 + Math.random() * 0.5;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.20 * vol, t + 0.09);
    out.gain.setValueAtTime(0.20 * vol, t + dur * 0.55);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 680; f.Q.value = 7;
    f.connect(out); out.connect(this.master); out.connect(this.reverb);
    // two throats a few Hz apart: reads as a wet animal, not a synth note
    for (let i = 0; i < 2; i++) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(base * (i ? 1.02 : 1), t);
      o.frequency.linearRampToValueAtTime(base * 1.45, t + dur * 0.4);
      o.frequency.linearRampToValueAtTime(base * 0.78, t + dur);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 6 + Math.random() * 7;
      const lg = ctx.createGain(); lg.gain.value = 12;
      lfo.connect(lg).connect(o.frequency);
      const og = ctx.createGain(); og.gain.value = i ? 0.45 : 1;
      o.connect(og).connect(f);
      o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
    }
    // breath / saliva
    this._noiseBurst({ dur: dur * 0.9, type: 'bandpass', freq: 420, q: 1.2, gain: 0.07 * vol });
    this._noiseBurst({ dur: 0.22, type: 'bandpass', freq: 1500, q: 2, gain: 0.03 * vol, when: 0.1 });
  }

  scream() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(320, t);
    o.frequency.exponentialRampToValueAtTime(760, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(300, t + 0.75);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    o.connect(f).connect(g); g.connect(this.master); g.connect(this.reverb);
    o.start(t); o.stop(t + 0.85);
  }

  // ---------- player ----------
  footstep(sprint = false) {
    if (!this.ready) return;
    this._noiseBurst({ dur: sprint ? 0.1 : 0.13, type: 'lowpass', freq: sprint ? 900 : 600, gain: sprint ? 0.16 : 0.1 });
  }
  hurt() {
    if (!this.ready) return;
    this._noiseBurst({ dur: 0.2, type: 'lowpass', freq: 500, gain: 0.3, slideTo: 120 });
    this._tone({ freq: 120, dur: 0.25, type: 'sine', gain: 0.25, slideTo: 60 });
  }
  heartbeat() {
    if (!this.ready) return;
    this._tone({ freq: 62, dur: 0.18, type: 'sine', gain: 0.22, slideTo: 40 });
    this._tone({ freq: 55, dur: 0.16, type: 'sine', gain: 0.16, when: 0.24, slideTo: 38 });
  }
  ui() {
    if (!this.ready) return;
    this._noiseBurst({ dur: 0.04, type: 'highpass', freq: 4200, gain: 0.1 });
  }

  // ---------- ambience ----------
  _ambient() {
    const ctx = this.ctx;
    // wind bed, with a slow gust on top so it never sits still
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420; f.Q.value = 0.6;
    const g = ctx.createGain(); g.gain.value = 0.05;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 0.035;
    lfo.connect(lg).connect(g.gain);
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.021;
    const lg2 = ctx.createGain(); lg2.gain.value = 260;
    lfo2.connect(lg2).connect(f.frequency);
    src.connect(f).connect(g).connect(this.master);
    src.start(); lfo.start(); lfo2.start();
    this.ambientNodes.push(src, lfo, lfo2);
    // low city rumble
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 38;
    const og = ctx.createGain(); og.gain.value = 0.05;
    o.connect(og).connect(this.master); o.start();
    this.ambientNodes.push(o);
    // a far off moan bed: quiet, irregular, so the city is never silent
    this.nextMoan = 8 + Math.random() * 12;
    this.nextSiren = 40 + Math.random() * 70;
  }

  // a distant air raid siren: slow rise and fall, far enough to be a texture
  _siren() {
    const ctx = this.ctx, t = ctx.currentTime, dur = 7 + Math.random() * 4;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(560, t);
    o.frequency.linearRampToValueAtTime(720, t + dur * 0.5);
    o.frequency.linearRampToValueAtTime(540, t + dur);
    const vib = ctx.createOscillator(); vib.frequency.value = 5.2;
    const vg = ctx.createGain(); vg.gain.value = 7;
    vib.connect(vg).connect(o.frequency);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.022, t + dur * 0.35);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    o.connect(f).connect(g);
    if (pan) { pan.pan.value = Math.random() * 1.6 - 0.8; g.connect(pan).connect(this.master); }
    else g.connect(this.master);
    g.connect(this.reverb);
    o.start(t); vib.start(t); o.stop(t + dur + 0.1); vib.stop(t + dur + 0.1);
  }

  // something walking that is not close, and not alive
  _moan() {
    const ctx = this.ctx, t = ctx.currentTime, dur = 1.2 + Math.random() * 1.4;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const base = 70 + Math.random() * 50;
    o.frequency.setValueAtTime(base, t);
    o.frequency.linearRampToValueAtTime(base * 1.3, t + dur * 0.45);
    o.frequency.linearRampToValueAtTime(base * 0.85, t + dur);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 340; f.Q.value = 5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.016 + Math.random() * 0.012, t + dur * 0.4);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    o.connect(f).connect(g);
    if (pan) { pan.pan.value = Math.random() * 1.8 - 0.9; g.connect(pan).connect(this.master); }
    else g.connect(this.master);
    g.connect(this.reverb);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------- car engine ----------
  engineOn() {
    if (!this.ctx || this.engine) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 52;
    const sub = ctx.createOscillator(); sub.type = 'square'; sub.frequency.value = 26;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 5;
    const g = ctx.createGain(); g.gain.value = 0;
    osc.connect(lp); sub.connect(lp); lp.connect(g); g.connect(this.master);
    osc.start(); sub.start();
    g.gain.setTargetAtTime(0.15, t, 0.18);
    this.engine = { osc, sub, lp, g };
  }

  engineRev(ratio, throttle = 0) {
    if (!this.engine || !this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 46 + ratio * 118 + Math.max(0, throttle) * 12;
    this.engine.osc.frequency.setTargetAtTime(f, t, 0.09);
    this.engine.sub.frequency.setTargetAtTime(f * 0.5, t, 0.09);
    this.engine.lp.frequency.setTargetAtTime(300 + ratio * 1250, t, 0.12);
    this.engine.g.gain.setTargetAtTime(0.12 + ratio * 0.1, t, 0.12);
  }

  engineOff() {
    const e = this.engine;
    if (!e || !this.ctx) return;
    this.engine = null;
    const t = this.ctx.currentTime;
    e.g.gain.setTargetAtTime(0, t, 0.1);
    setTimeout(() => { try { e.osc.stop(); e.sub.stop(); } catch (err) { } }, 700);
  }

  distantWar(dt) {
    if (!this.ready) return;
    this.nextSiren -= dt;
    if (this.nextSiren <= 0) { this.nextSiren = 70 + Math.random() * 90; this._siren(); }
    this.nextMoan -= dt;
    if (this.nextMoan <= 0) { this.nextMoan = 14 + Math.random() * 26; this._moan(); }
    this.lastDistant -= dt;
    if (this.lastDistant > 0) return;
    const r = Math.random();
    if (r < 0.22) {
      // a short burst of firefight somewhere out past the buildings
      const n = 3 + Math.floor(Math.random() * 4);
      let w = 0;
      for (let i = 0; i < n; i++) {
        this._noiseBurst({ dur: 0.09, type: 'bandpass', freq: 700 + Math.random() * 500, q: 0.8, gain: 0.035 + Math.random() * 0.02, when: w });
        w += 0.09 + Math.random() * 0.08;
      }
      this.lastDistant = 5 + Math.random() * 8;
      return;
    }
    this.lastDistant = 3.5 + Math.random() * 9;
    const far = Math.random() < 0.65;
    const g = far ? 0.05 + Math.random() * 0.05 : 0.12;
    this._noiseBurst({ dur: far ? 1.6 : 0.5, type: 'lowpass', freq: far ? 220 : 500, gain: g, slideTo: 80 });
    if (!far) this._tone({ freq: 45, dur: 0.9, type: 'sine', gain: g * 1.4, slideTo: 25 });
  }
}
