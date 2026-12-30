// NIGHTFALL — small utilities
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const isTouch = () => ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
export const isMobileUA = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

// ---- input ----
export const keys = Object.create(null);
export function bindKeys() {
  addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
}

// ---- simple AABB world ----
export class Collider {
  constructor() { this.boxes = []; }
  add(minX, minZ, maxX, maxZ, minY = 0, maxY = 100) {
    this.boxes.push({ minX, minZ, maxX, maxZ, minY, maxY });
  }
  // returns corrected position for a circle of radius r at (x,z)
  resolve(x, z, r, y = 0, height = 1.8) {
    for (const b of this.boxes) {
      if (y + height < b.minY || y > b.maxY) continue;
      const cx = clamp(x, b.minX, b.maxX);
      const cz = clamp(z, b.minZ, b.maxZ);
      let dx = x - cx, dz = z - cz;
      let d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (r - d);
          x += (dx / d) * push; z += (dz / d) * push;
        } else {
          // centre inside the box: push out along the smallest axis
          const toL = x - b.minX, toR = b.maxX - x, toB = z - b.minZ, toT = b.maxZ - z;
          const m = Math.min(toL, toR, toB, toT);
          if (m === toL) x = b.minX - r; else if (m === toR) x = b.maxX + r;
          else if (m === toB) z = b.minZ - r; else z = b.maxZ + r;
        }
      }
    }
    return { x, z };
  }
  hits(x, z, r) {
    for (const b of this.boxes) {
      const cx = clamp(x, b.minX, b.maxX), cz = clamp(z, b.minZ, b.maxZ);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }
  raycastY(ox, oy, oz, dx, dy, dz, maxDist) {
    // cheap ray vs AABB list, returns distance or Infinity
    let best = maxDist;
    for (const b of this.boxes) {
      let t0 = 0, t1 = best;
      const lo = [b.minX, b.minY, b.minZ], hi = [b.maxX, b.maxY, b.maxZ];
      const o = [ox, oy, oz], d = [dx, dy, dz];
      let ok = true;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(d[i]) < 1e-8) { if (o[i] < lo[i] || o[i] > hi[i]) { ok = false; break; } continue; }
        let ta = (lo[i] - o[i]) / d[i], tb = (hi[i] - o[i]) / d[i];
        if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) { ok = false; break; }
      }
      if (ok && t0 > 0.001 && t0 < best) best = t0;
    }
    return best;
  }
}

// coarse navigation grid for enemies
export class NavGrid {
  constructor(minX, minZ, maxX, maxZ, cell = 2) {
    this.minX = minX; this.minZ = minZ; this.cell = cell;
    this.w = Math.ceil((maxX - minX) / cell);
    this.h = Math.ceil((maxZ - minZ) / cell);
    this.blocked = new Uint8Array(this.w * this.h);
  }
  idx(x, z) {
    const cx = Math.floor((x - this.minX) / this.cell), cz = Math.floor((z - this.minZ) / this.cell);
    if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return -1;
    return cz * this.w + cx;
  }
  blockBox(minX, minZ, maxX, maxZ, pad = 0.9) {
    const c = this.cell;
    const x0 = Math.floor((minX - pad - this.minX) / c), x1 = Math.floor((maxX + pad - this.minX) / c);
    const z0 = Math.floor((minZ - pad - this.minZ) / c), z1 = Math.floor((maxZ + pad - this.minZ) / c);
    for (let z = Math.max(0, z0); z <= Math.min(this.h - 1, z1); z++)
      for (let x = Math.max(0, x0); x <= Math.min(this.w - 1, x1); x++)
        this.blocked[z * this.w + x] = 1;
  }
  isFree(x, z) { const i = this.idx(x, z); return i >= 0 && !this.blocked[i]; }
  cellCenter(i) {
    const cx = i % this.w, cz = (i - cx) / this.w;
    return [this.minX + (cx + 0.5) * this.cell, this.minZ + (cz + 0.5) * this.cell];
  }
  // A* — returns array of [x,z] waypoints or null
  findPath(sx, sz, tx, tz, maxNodes = 4000) {
    const start = this.idx(sx, sz), goal = this.idx(tx, tz);
    if (start < 0 || goal < 0) return null;
    if (this.blocked[goal]) {
      // walk outward from goal to find a free cell
      let found = -1;
      const gx = goal % this.w, gz = (goal - gx) / this.w;
      for (let r = 1; r <= 6 && found < 0; r++) {
        for (let dz = -r; dz <= r && found < 0; dz++) for (let dx = -r; dx <= r; dx++) {
          const nx = gx + dx, nz = gz + dz;
          if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h) continue;
          const i = nz * this.w + nx;
          if (!this.blocked[i]) { found = i; break; }
        }
      }
      if (found < 0) return null;
      return this.findPath(sx, sz, this.cellCenter(found)[0], this.cellCenter(found)[1], maxNodes);
    }
    const W = this.w, H = this.h, N = W * H;
    const gScore = new Float32Array(N).fill(Infinity);
    const fScore = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const open = [start];
    const inOpen = new Uint8Array(N);
    gScore[start] = 0;
    const hx = (i) => { const cx = i % W, cz = (i - cx) / W; const gx = goal % W, gz = (goal - gx) / W; return Math.hypot(cx - gx, cz - gz); };
    fScore[start] = hx(start); inOpen[start] = 1;
    let nodes = 0;
    while (open.length && nodes++ < maxNodes) {
      // pick lowest f
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (fScore[open[i]] < fScore[open[bi]]) bi = i;
      const cur = open.splice(bi, 1)[0];
      inOpen[cur] = 0;
      if (cur === goal) {
        const path = [];
        let c = cur;
        while (c !== -1) { path.push(this.cellCenter(c)); c = came[c]; }
        path.reverse();
        return path;
      }
      const cx = cur % W, cz = (cur - cx) / W;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        const ni = nz * W + nx;
        if (this.blocked[ni]) continue;
        if (dx && dz && (this.blocked[cz * W + nx] || this.blocked[nz * W + cx])) continue;
        const step = (dx && dz) ? 1.41421 : 1;
        const ng = gScore[cur] + step;
        if (ng < gScore[ni]) {
          came[ni] = cur; gScore[ni] = ng; fScore[ni] = ng + hx(ni);
          if (!inOpen[ni]) { open.push(ni); inOpen[ni] = 1; }
        }
      }
    }
    return null;
  }
}
