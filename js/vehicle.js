// NIGHTFALL — drivable cars
import * as THREE from 'three';
import { clamp } from './utils.js';

const MAX_FWD = 25;      // m/s (~90 km/h)
const MAX_REV = 7;
const ACCEL = 11;
const BRAKE = 22;
const TURN = 1.9;        // rad/s at full lock
const RADIUS = 1.12;     // collision radius of the car body
const WHEEL_R = 0.34;

export class Vehicle {
  constructor(world, audio) {
    this.world = world;
    this.audio = audio;
    this.current = null;   // { root, wheels, pos, yaw, speed, parked, boxes }
    this.near = null;
    this.lastCrash = 0;
  }

  get driving() { return !!this.current; }

  // closest visible parked car within maxD
  nearest(x, z, maxD = 3.6) {
    let best = null, bd = maxD * maxD;
    for (const c of (this.world.cars || [])) {
      if (!c.visible) continue;
      const dx = c.position.x - x, dz = c.position.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = c; }
    }
    this.near = best;
    return best;
  }

  // Build a drivable copy of the parked car, with the wheels on their own
  // pivots so they can roll and the front pair can steer.
  enter(parked, player) {
    if (this.current || !parked) return false;
    const tpls = this.world.carTemplates || [];
    const tpl = tpls[parked.userData.tplIndex] || tpls[0];
    if (!tpl) return false;

    const root = new THREE.Group();
    const model = tpl.clone(true);
    model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

    // repaint the body to match the parked car
    const paint = parked.userData.paint;
    if (paint != null) {
      let body = null, bodyCount = -1;
      model.traverse((o) => {
        if (!o.isMesh) return;
        if (/wheel|tyre|tire/i.test(o.name)) return;
        const n = o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
        if (n > bodyCount) { bodyCount = n; body = o; }
      });
      if (body && body.material) {
        body.material = body.material.clone();
        body.material.color = new THREE.Color(paint);
        body.material.metalness = 0.6;
        body.material.roughness = 0.34;
      }
    }

    // scale to the parked car's size
    const k = parked.scale.x / tpl.scale.x;
    root.add(model);
    root.scale.setScalar(k);
    root.position.copy(parked.position);
    root.rotation.y = parked.rotation.y;
    root.updateMatrixWorld(true);

    // group the wheel meshes into the four corners
    const found = [];
    model.traverse((o) => {
      if (!o.isMesh || !/wheel|tyre|tire/i.test(o.name)) return;
      // the wheel transforms are baked into the geometry, so the object's own
      // position is 0,0,0 for every wheel: use the bounding box centre instead
      const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      found.push({ mesh: o, p: c, v: o.geometry.attributes.position ? o.geometry.attributes.position.count : 0, nm: (o.name || '').slice(-22) });
    });
    // Work in the CAR's own frame: the body is rotated in world space, so world
    // x/z signs say nothing about which wheel is which.
    const local = found.map((f) => ({ mesh: f.mesh, l: root.worldToLocal(f.p.clone()) }));

    // A wheel mesh that spans the whole car is one axle shared by both wheels:
    // rolling it turns both wheels about the car's centre line, which reads as a
    // spinning bar. Split the geometry down the middle so each wheel gets its
    // own hub and rolls on its own axis.
    const splitSpans = (mesh) => {
      const g = mesh.geometry;
      const pos = g.attributes.position;
      if (!pos) return null;
      g.computeBoundingBox();
      const bb = g.boundingBox;
      const ext = [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z];
      // split along whichever geometry axis runs across the CAR, not simply the
      // longest one: a rotated wheel mesh can be longest along its own z
      let ax = ext.indexOf(Math.max(ext[0], ext[1], ext[2]));
      if (root) {
        const xw = new THREE.Vector3().setFromMatrixColumn(root.matrixWorld, 0).normalize();
        const d = xw.transformDirection(new THREE.Matrix4().copy(mesh.matrixWorld).invert());
        const a2 = (Math.abs(d.x) >= Math.abs(d.y) && Math.abs(d.x) >= Math.abs(d.z)) ? 0 : (Math.abs(d.y) >= Math.abs(d.z) ? 1 : 2);
        if (ext[a2] > ext[ax] * 0.5) ax = a2;
      }
      const mid = [bb.min.x + ext[0] / 2, bb.min.y + ext[1] / 2, bb.min.z + ext[2] / 2][ax];
      const src = g.index ? g.index.array : null;
      const n = src ? src.length : pos.count;
      const A = [], B = [];
      const gx = (i) => ax === 0 ? pos.getX(i) : ax === 1 ? pos.getY(i) : pos.getZ(i);
      for (let i = 0; i < n; i += 3) {
        const i0 = src ? src[i] : i, i1 = src ? src[i + 1] : i + 1, i2 = src ? src[i + 2] : i + 2;
        const m = (gx(i0) + gx(i1) + gx(i2)) / 3;
        (m < mid ? A : B).push(i0, i1, i2);
      }
      if (!A.length || !B.length) return null;
      return [A, B].map((list) => {
        const ng = g.clone();
        ng.setIndex(list);
        ng.computeBoundingBox();
        return ng;
      });
    };

    this._dbg = [];
    const expanded = [];
    for (const f of local) {
      const bb = new THREE.Box3().setFromObject(f.mesh);
      const s1 = root.worldToLocal(bb.min.clone()), s2 = root.worldToLocal(bb.max.clone());
      const wx = Math.abs(s2.x - s1.x), wy = Math.abs(s2.y - s1.y), wz = Math.abs(s2.z - s1.z);
      const spans = wx > 1.15 * Math.max(wy, wz) && wx > 0.9;
      (this._dbg || (this._dbg = [])).push(f.nm + ' ' + wx.toFixed(2) + '/' + wy.toFixed(2) + '/' + wz.toFixed(2) + (spans ? ' SPAN' : ''));
      const halves = spans ? splitSpans(f.mesh) : null;
      if (!halves) { expanded.push(f); continue; }
      f.mesh.visible = false;
      for (const g of halves) {
        const m = new THREE.Mesh(g, f.mesh.material);
        m.name = f.mesh.name;
        m.position.copy(f.mesh.position);
        m.quaternion.copy(f.mesh.quaternion);
        m.scale.copy(f.mesh.scale);
        m.castShadow = true; m.receiveShadow = true;
        f.mesh.parent.add(m);
        root.updateMatrixWorld(true);
        const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
        expanded.push({ mesh: m, l: root.worldToLocal(c.clone()), v: 0, nm: f.nm + '-split' });
      }
    }
    local.length = 0;
    for (const f of expanded) local.push(f);

    // cluster the wheels into two axles by their local z
    const axles = [];
    for (const f of local) {
      let a = axles.find((x) => Math.abs(x.z - f.l.z) < 0.5);
      if (!a) { a = { z: f.l.z, items: [] }; axles.push(a); }
      a.items.push(f);
      a.z = a.items.reduce((acc, it) => acc + it.l.z, 0) / a.items.length;
    }
    axles.sort((p, q) => p.z - q.z);

    // which end is the front? The end with more body beyond its axle (bonnet
    // overhang is longer than the boot), so no assumption about model facing.
    let bMin = Infinity, bMax = -Infinity;
    model.traverse((o) => {
      if (!o.isMesh) return;
      const bb = new THREE.Box3().setFromObject(o);
      const c1 = root.worldToLocal(bb.min.clone()), c2 = root.worldToLocal(bb.max.clone());
      bMin = Math.min(bMin, c1.z, c2.z); bMax = Math.max(bMax, c1.z, c2.z);
    });
    // Prefer the model's own wheel names when it has them: the overhang
    // heuristic ties on the SUV (0.57 m rear vs 0.58 m front) and sent it down
    // the road tail-first. A mesh called Front* is a fact; an overhang is a guess.
    const namedF = local.filter((f) => /front/i.test(f.mesh.name || '')).map((f) => f.l.z);
    const namedB = local.filter((f) => /back|rear/i.test(f.mesh.name || '')).map((f) => f.l.z);
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const frontAtNeg = namedF.length && namedB.length
      ? mean(namedF) < mean(namedB)
      : axles.length >= 2
        ? Math.abs(axles[0].z - bMin) > Math.abs(axles[axles.length - 1].z - bMax)
        : true;

    const wheels = [];
    for (const a of axles) {
      const isFront = axles.length < 2 ? true : (frontAtNeg ? a === axles[0] : a === axles[axles.length - 1]);
      // split this axle left/right (a single rear-axle mesh stays one group)
      const sides = new Map();
      for (const it of a.items) {
        const key = it.l.x < -0.05 ? 'L' : it.l.x > 0.05 ? 'R' : 'C';
        if (!sides.has(key)) sides.set(key, []);
        sides.get(key).push(it);
      }
      for (const list of sides.values()) {
        const centre = new THREE.Vector3();
        for (const it of list) centre.add(it.l);
        centre.multiplyScalar(1 / list.length);
        const steer = new THREE.Group();
        steer.position.copy(centre);
        root.add(steer);
        const roll = new THREE.Group();
        steer.add(roll);
        steer.updateMatrixWorld(true);
        for (const it of list) roll.attach(it.mesh);
        wheels.push({ steer, roll, front: isFront });
      }
    }

    // A model whose nose points +Z would drive tail-first, because the
    // controller's forward is -Z. Flip the whole assembly inside root so the
    // visual nose leads, and the chase camera ends up behind the boot instead
    // of staring at the bonnet.
    if (!frontAtNeg) {
      const flip = new THREE.Group();
      flip.rotation.y = Math.PI;
      while (root.children.length) flip.add(root.children[0]);
      root.add(flip);
      root.updateMatrixWorld(true);
    }

    // the parked car (and its collider box) gets out of the way while driving
    parked.visible = false;
    const saved = [];
    const boxes = this.world.collider.boxes;
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      if (Math.hypot(cx - parked.position.x, cz - parked.position.z) < 3.2) {
        saved.push(b); boxes.splice(i, 1);
      }
    }

    this.world.root.add(root);
    this.current = {
      root, wheels, parked, boxes: saved,
      pos: new THREE.Vector3(parked.position.x, parked.position.y, parked.position.z),
      yaw: parked.rotation.y,
      speed: 0,
      steer: 0,
    };

    if (this.audio && this.audio.engineOn) this.audio.engineOn();
    if (player) {
      player.pos.set(this.current.pos.x, this.current.pos.y, this.current.pos.z);
      player.vel.set(0, 0, 0);
      player.yaw = this.current.yaw;
      player.pitch = 0.03;
      player.sprinting = false;
      player.crouching = false;
    }
    return true;
  }

  exit(player) {
    const v = this.current;
    if (!v) return;
    // step out on the driver's side (right of the car)
    const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
    let px = v.pos.x + rx * 2.4, pz = v.pos.z + rz * 2.4;
    if (this.world.collider.hits(px, pz, 0.5)) { px = v.pos.x - rx * 2.4; pz = v.pos.z - rz * 2.4; }
    if (player) {
      player.pos.set(px, this.world.groundHeightAt(px, pz), pz);
      player.vel.set(0, 0, 0);
      player.yaw = v.yaw;
    }
    v.parked.visible = true;
    for (const b of v.boxes) this.world.collider.boxes.push(b);
    this.world.root.remove(v.root);
    if (this.audio && this.audio.engineOff) this.audio.engineOff();
    this.current = null;
  }

  // one physics step; inp is the UI input object
  drive(dt, inp, keys = {}) {
    const v = this.current;
    if (!v) return;

    // ---- throttle + steering from touch stick or keys ----
    let throttle = 0, steerIn = 0;
    if (inp.touchActive) { throttle = -clamp(inp.moveZ, -1, 1); steerIn = clamp(inp.moveX, -1, 1); }
    else {
      if (keys['KeyW'] || keys['ArrowUp']) throttle += 1;
      if (keys['KeyS'] || keys['ArrowDown']) throttle -= 1;
      if (keys['KeyA'] || keys['ArrowLeft']) steerIn -= 1;
      if (keys['KeyD'] || keys['ArrowRight']) steerIn += 1;
    }
    if (inp.carThrottle) throttle = clamp(throttle + inp.carThrottle, -1, 1);

    // ---- longitudinal ----
    if (throttle > 0.01) v.speed += ACCEL * throttle * dt;
    else if (throttle < -0.01) {
      if (v.speed > 0.6) v.speed -= BRAKE * dt;          // brake first
      else v.speed += ACCEL * 0.7 * throttle * dt;        // then reverse
    }
    // drag + rolling resistance
    v.speed -= v.speed * (throttle === 0 ? 1.5 : 0.45) * dt;
    if (Math.abs(v.speed) < 0.06 && Math.abs(throttle) < 0.01) v.speed = 0;
    v.speed = clamp(v.speed, -MAX_REV, MAX_FWD);

    // ---- steering: needs speed, reverses when reversing ----
    v.steer += (steerIn - v.steer) * Math.min(1, dt * 8);
    const grip = clamp(Math.abs(v.speed) / 5, 0, 1);
    v.yaw -= v.steer * TURN * grip * dt * (v.speed < 0 ? -1 : 1);

    // ---- move + collide ----
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    const step = v.speed * dt;
    const nx = v.pos.x + fx * step, nz = v.pos.z + fz * step;
    const blocked = (x, z) => this.world.collider.hits(x, z, RADIUS) || Math.abs(x) > 260 || Math.abs(z) > 260;
    let crashed = false;
    if (!blocked(nx, v.pos.z)) v.pos.x = nx; else crashed = true;
    if (!blocked(v.pos.x, nz)) v.pos.z = nz; else crashed = true;
    if (crashed) {
      const hitSpeed = Math.abs(v.speed);
      if (hitSpeed > 4 && this.audio && this.audio.impact) {
        const now = performance.now();
        if (now - this.lastCrash > 380) { this.lastCrash = now; this.audio.impact('metal'); }
      }
      v.speed *= -0.18;
    }
    v.pos.y = this.world.groundHeightAt(v.pos.x, v.pos.z);

    // ---- push to the scene ----
    v.root.position.copy(v.pos);
    v.root.rotation.y = v.yaw;
    for (const w of v.wheels) {
      if (w.front) w.steer.rotation.y = v.steer * 0.5;
      w.roll.rotation.x += (v.speed * dt) / WHEEL_R;
    }

    if (this.audio && this.audio.engineRev) this.audio.engineRev(clamp(Math.abs(v.speed) / MAX_FWD, 0, 1), throttle);
  }
}
