// NIGHTFALL — procedural texture factory (no external files needed)
import * as THREE from 'three';
import { rand, pick } from './utils.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function tex(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// ---------------- building facades ----------------
// One tile = `cols` windows wide, `rows` floors tall.
export function makeFacade(style, opts = {}) {
  const S = 512;
  const cols = opts.cols || 4, rows = opts.rows || 4;
  const cw = S / cols, ch = S / rows;
  const base = canvas(S, S), b = base.getContext('2d');
  const emis = canvas(S, S), e = emis.getContext('2d');
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);

  const tones = {
    glass: ['#1b2733', '#233242', '#16202b', '#2a3a4a'],
    office: ['#5a5f66', '#6b6a63', '#4c5259', '#6d6257'],
    brick: ['#6b4034', '#7a4a38', '#5c3a30', '#83513c'],
    panel: ['#7b7f85', '#8a8579', '#6a6f75', '#8f8a7e'],
    dark: ['#2b2f35', '#343a41', '#23272c', '#3b3f45'],
  }[style] || ['#666'];
  const tone = opts.tint || pick(tones);
  b.fillStyle = tone; b.fillRect(0, 0, S, S);

  // subtle vertical grime
  for (let i = 0; i < 90; i++) {
    const x = rand(0, S), w = rand(1, 7);
    b.fillStyle = `rgba(0,0,0,${rand(0.02, 0.09)})`;
    b.fillRect(x, 0, w, S);
  }

  const winTones = ['#0d1a24', '#122430', '#0a141c', '#16303c'];
  const litWarm = ['#ffd9a0', '#ffc978', '#ffe8c4', '#ffb964'];
  const litCool = ['#bfe4ff', '#9fd4ff', '#d8f0ff'];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw, y = r * ch;
      let wx, wy, ww, wh;
      if (style === 'glass') {
        wx = x + cw * 0.03; wy = y + ch * 0.06; ww = cw * 0.94; wh = ch * 0.86;
      } else if (style === 'office') {
        wx = x + cw * 0.13; wy = y + ch * 0.16; ww = cw * 0.74; wh = ch * 0.6;
      } else if (style === 'brick') {
        wx = x + cw * 0.2; wy = y + ch * 0.2; ww = cw * 0.6; wh = ch * 0.55;
      } else {
        wx = x + cw * 0.06; wy = y + ch * 0.12; ww = cw * 0.88; wh = ch * 0.66;
      }
      // window glass
      const g = b.createLinearGradient(wx, wy, wx + ww * 0.3, wy + wh);
      const gt = pick(winTones);
      g.addColorStop(0, gt);
      g.addColorStop(0.45, style === 'glass' ? '#2c4657' : gt);
      g.addColorStop(1, '#05090d');
      b.fillStyle = g;
      b.fillRect(wx, wy, ww, wh);
      // reflection streak
      if (Math.random() < 0.55) {
        b.save(); b.globalAlpha = rand(0.05, 0.18); b.fillStyle = '#cfe8ff';
        b.beginPath();
        b.moveTo(wx, wy + wh); b.lineTo(wx + ww * 0.55, wy); b.lineTo(wx + ww, wy);
        b.lineTo(wx + ww * 0.45, wy + wh); b.closePath(); b.fill(); b.restore();
      }
      // frame
      b.strokeStyle = style === 'glass' ? 'rgba(140,160,175,.35)' : 'rgba(20,22,26,.75)';
      b.lineWidth = style === 'glass' ? 2 : 3;
      b.strokeRect(wx, wy, ww, wh);
      // mullion
      if (ww > 26) {
        b.strokeStyle = 'rgba(10,12,15,.5)'; b.lineWidth = 2;
        b.beginPath(); b.moveTo(wx + ww / 2, wy); b.lineTo(wx + ww / 2, wy + wh); b.stroke();
      }
      // spandrel / sill
      if (style === 'office' || style === 'panel') {
        b.fillStyle = 'rgba(0,0,0,.22)';
        b.fillRect(x, y + ch * 0.8, cw, ch * 0.12);
        b.fillStyle = 'rgba(255,255,255,.06)';
        b.fillRect(x, y + ch * 0.78, cw, ch * 0.02);
      }
      // lit windows (emissive)
      const litChance = opts.litChance ?? 0.34;
      if (Math.random() < litChance) {
        const warm = Math.random() < 0.75;
        const col = warm ? pick(litWarm) : pick(litCool);
        e.save();
        e.globalAlpha = rand(0.55, 1);
        e.fillStyle = col;
        e.fillRect(wx, wy, ww, wh);
        e.globalAlpha = 0.18;
        e.filter = 'blur(6px)';
        e.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
        e.restore();
        // occasional silhouette
        if (Math.random() < 0.18) {
          e.fillStyle = 'rgba(0,0,0,.75)';
          e.fillRect(wx + ww * rand(0.1, 0.6), wy + wh * 0.45, ww * 0.22, wh * 0.55);
        }
      }
    }
    // floor band
    b.fillStyle = 'rgba(0,0,0,.16)';
    b.fillRect(0, r * ch, S, 2);
  }

  // roof-ish dirt at the bottom of tile
  const dg = b.createLinearGradient(0, S * 0.7, 0, S);
  dg.addColorStop(0, 'rgba(0,0,0,0)'); dg.addColorStop(1, 'rgba(0,0,0,.28)');
  b.fillStyle = dg; b.fillRect(0, 0, S, S);

  return { map: tex(base), emissive: tex(emis) };
}

export function facadeMaterial(style, opts = {}) {
  const { map, emissive } = makeFacade(style, opts);
  const isGlass = style === 'glass';
  const warm = opts.warm ?? (style === 'brick' ? 0xffab5e : style === 'office' ? 0xffd2a0 : style === 'panel' ? 0xffc07a : 0xffcb92);
  const m = new THREE.MeshStandardMaterial({
    map,
    emissiveMap: emissive,
    emissive: new THREE.Color(warm),
    emissiveIntensity: opts.emissive ?? 1.0,
    roughness: isGlass ? 0.12 : (style === 'brick' ? 0.92 : 0.78),
    metalness: isGlass ? 0.55 : 0.06,
    envMapIntensity: isGlass ? 1.35 : 0.5,
    color: 0xffffff,
  });
  m.userData.tile = opts.tile || 12; // world metres covered by one tile
  return m;
}

// ---------------- effect sprites ----------------
export function glowTexture(inner = '#fff6d8', outer = 'rgba(255,120,20,0)') {
  const c = canvas(128, 128), x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner); g.addColorStop(0.35, 'rgba(255,170,60,.85)'); g.addColorStop(1, outer);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return tex(c, true, false);
}

export function muzzleTexture() {
  const c = canvas(256, 256), x = c.getContext('2d');
  x.translate(128, 128);
  const g = x.createRadialGradient(0, 0, 0, 0, 0, 120);
  g.addColorStop(0, 'rgba(255,255,240,1)');
  g.addColorStop(0.18, 'rgba(255,220,140,.95)');
  g.addColorStop(0.45, 'rgba(255,140,40,.45)');
  g.addColorStop(1, 'rgba(255,90,0,0)');
  x.fillStyle = g;
  x.beginPath(); x.arc(0, 0, 120, 0, Math.PI * 2); x.fill();
  // star spikes
  x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    x.save(); x.rotate((i / 6) * Math.PI * 2 + rand(-0.2, 0.2));
    const sg = x.createLinearGradient(0, 0, 0, -120);
    sg.addColorStop(0, 'rgba(255,240,200,.9)'); sg.addColorStop(1, 'rgba(255,120,0,0)');
    x.fillStyle = sg;
    x.beginPath(); x.moveTo(-7, 0); x.lineTo(0, -rand(80, 125)); x.lineTo(7, 0); x.closePath(); x.fill();
    x.restore();
  }
  return tex(c, true, false);
}

export function smokeTexture() {
  const c = canvas(128, 128), x = c.getContext('2d');
  for (let i = 0; i < 22; i++) {
    const r = rand(18, 52), px = rand(30, 98), py = rand(30, 98);
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(190,190,190,.30)');
    g.addColorStop(1, 'rgba(120,120,120,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
  }
  return tex(c, true, false);
}

export function holeTexture() {
  const c = canvas(64, 64), x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.35, 'rgba(12,10,9,.95)');
  g.addColorStop(0.55, 'rgba(60,50,44,.5)');
  g.addColorStop(1, 'rgba(40,34,30,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return tex(c, true, false);
}

export function bloodTexture() {
  const c = canvas(128, 128), x = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const px = rand(30, 98), py = rand(30, 98), r = rand(4, 26);
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(90,6,6,.95)'); g.addColorStop(1, 'rgba(50,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
  }
  return tex(c, true, false);
}

export function flashTexture() {
  const c = canvas(32, 32), x = c.getContext('2d');
  const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  return tex(c, true, false);
}

// sign / billboard canvas with big type
export function signTexture(text, color = '#ff5a1a', bg = '#0a0d12') {
  const c = canvas(512, 256), x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 512, 256);
  x.strokeStyle = color; x.lineWidth = 6; x.strokeRect(10, 10, 492, 236);
  x.fillStyle = color; x.font = 'bold 92px Arial Black, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.shadowColor = color; x.shadowBlur = 26;
  x.fillText(text, 256, 128);
  return tex(c, true, false);
}
