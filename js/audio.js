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
      this._noiseBurst({ dur: 0.16, type: 'bandpass', freq: 1500, q: 0.7, gain: 0.85, slideTo: 260 });
      this._tone({ freq: 130, dur: 0.18, type: 'sine', gain: 0.55, slideTo: 45 });
      this._noiseBurst({ dur: 0.05, type: 'highpass', freq: 3800, gain: 0.35 });
      this._noiseBurst({ dur: 0.5, type: 'lowpass', freq: 900, gain: 0.16, when: 0.05 });
    } else if (kind === 'sniper') {
      this._noiseBurst({ dur: 0.5, type: 'bandpass', freq: 900, q: 0.5, gain: 1.0, slideTo: 120 });
      this._tone({ freq: 90, dur: 0.55, type: 'sine', gain: 0.8, slideTo: 32 });
      this._noiseBurst({ dur: 0.08, type: 'highpass', freq: 2600, gain: 0.5 });
      this._noiseBurst({ dur: 1.4, type: 'lowpass', freq: 700, gain: 0.22, when: 0.09 });
      this._tone({ freq: 60, dur: 1.1, type: 'triangle', gain: 0.12, when: 0.1, slideTo: 30 });
    } else if (kind === 'shotgun') {
      this._noiseBurst({ dur: 0.34, type: 'lowpass', freq: 2200, gain: 1.0, slideTo: 300 });
      this._tone({ freq: 70, dur: 0.34, type: 'sine', gain: 0.75, slideTo: 30 });
      this._noiseBurst({ dur: 0.9, type: 'lowpass', freq: 500, gain: 0.2, when: 0.06 });
    }
    // shell / mechanism
    this._noiseBurst({ dur: 0.045, type: 'highpass', freq: 5200, gain: 0.12, when: 0.14 });
  }

  dryFire() {
    if (!this.ready) return;
    this._noiseBurst({ dur: 0.05, type: 'highpass', freq: 3400, gain: 0.2 });
  }

  reload(kind = 'mag') {
    if (!this.ready) return;
    this._noiseBurst({ dur: 0.06, type: 'bandpass', freq: 2200, q: 2, gain: 0.22, when: 0.05 });
    this._noiseBurst({ dur: 0.08, type: 'bandpass', freq: 1400, q: 2, gain: 0.26, when: 0.55 });
    this._noiseBurst({ dur: 0.06, type: 'highpass', freq: 3000, gain: 0.24, when: 1.15 });
    if (kind === 'bolt') this._noiseBurst({ dur: 0.12, type: 'bandpass', freq: 900, q: 3, gain: 0.2, when: 1.5 });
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
    } else if (kind === 'head') {
      this._noiseBurst({ dur: 0.18, type: 'lowpass', freq: 1100, gain: 0.5, slideTo: 160 });
      this._noiseBurst({ dur: 0.3, type: 'bandpass', freq: 500, q: 1.5, gain: 0.2 });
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
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const base = 55 + Math.random() * 40;
    o.frequency.setValueAtTime(base, t);
    o.frequency.linearRampToValueAtTime(base * 1.5, t + 0.35);
    o.frequency.linearRampToValueAtTime(base * 0.8, t + 0.9);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 7 + Math.random() * 6;
    const lfoG = ctx.createGain(); lfoG.gain.value = 14;
    lfo.connect(lfoG).connect(o.frequency);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * vol, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    o.connect(f).connect(g); g.connect(this.master); g.connect(this.reverb);
    o.start(t); lfo.start(t); o.stop(t + 1.05); lfo.stop(t + 1.05);
    this._noiseBurst({ dur: 0.5, type: 'bandpass', freq: 400, q: 1.2, gain: 0.06 * vol });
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
    // wind bed
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420; f.Q.value = 0.6;
    const g = ctx.createGain(); g.gain.value = 0.05;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 0.035;
    lfo.connect(lg).connect(g.gain);
    src.connect(f).connect(g).connect(this.master);
    src.start(); lfo.start();
    this.ambientNodes.push(src, lfo);
    // low city rumble
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 38;
    const og = ctx.createGain(); og.gain.value = 0.05;
    o.connect(og).connect(this.master); o.start();
    this.ambientNodes.push(o);
  }

  // distant battle: called every frame with dt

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
    this.lastDistant -= dt;
    if (this.lastDistant > 0) return;
    this.lastDistant = 4 + Math.random() * 9;
    const far = Math.random() < 0.65;
    const g = far ? 0.05 + Math.random() * 0.05 : 0.12;
    this._noiseBurst({ dur: far ? 1.6 : 0.5, type: 'lowpass', freq: far ? 220 : 500, gain: g, slideTo: 80 });
    if (!far) this._tone({ freq: 45, dur: 0.9, type: 'sine', gain: g * 1.4, slideTo: 25 });
  }
}
