// NIGHTFALL — the dead: zombie AI, animation, pathfinding
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { clamp, damp, rand, randInt, pick, lerp } from './utils.js';

const TYPES = {
  walker: {
    model: 'assets/models/zombie.glb', hp: 100, speed: 1.55, run: 3.4, dmg: 12, scale: 1.0,
    radius: 0.42, height: 1.8, tint: 0x6d7a5c, eyes: 0xff4a1e,
    clips: { idle: 'Idle', walk: 'Walk', run: 'Run_Arms', attack: 'Punch', death: 'Death', hit: 'HitReact' },
  },
  runner: {
    model: 'assets/models/zombie.glb', hp: 70, speed: 2.6, run: 5.6, dmg: 9, scale: 0.94,
    radius: 0.4, height: 1.72, tint: 0x7a6a52, eyes: 0xffa020,
    clips: { idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Run_Attack', death: 'Death', hit: 'HitReact' },
  },
  brute: {
    model: 'assets/models/brute.glb', hp: 260, speed: 1.2, run: 2.6, dmg: 26, scale: 1.45,
    radius: 0.6, height: 2.4, tint: 0x5c6a52, eyes: 0xff2a10,
    clips: { idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Punch', death: 'Death', hit: 'HitReact' },
  },
  skeleton: {
    model: 'assets/models/skeleton.glb', hp: 60, speed: 2.0, run: 4.2, dmg: 10, scale: 1.0,
    radius: 0.38, height: 1.78, tint: 0xb9b2a0, eyes: 0x66ccff,
    clips: { idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Attack', death: 'Death', hit: 'HitRecieve' },
  },
};

function findClip(clips, key) {
  if (!clips || !clips.length) return null;
  const want = (key || '').toLowerCase();
  return clips.find((c) => c.name.toLowerCase().endsWith(want)) ||
    clips.find((c) => c.name.toLowerCase().includes(want)) || null;
}

export class Enemies {
  constructor(scene, world, audio, player, fx) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;
    this.player = player;
    this.fx = fx;
    this.list = [];
    this.protos = {};
    this.loader = new GLTFLoader();
    this.kills = 0;
    this.growlTimer = rand(2, 6);
    this.root = new THREE.Group();
    scene.add(this.root);
    this.maxAlive = 14;
  }

  async load(onProgress) {
    const ids = Object.keys(TYPES);
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const t = TYPES[id];
      if (this.protos[t.model]) continue;
      const gltf = await this.loader.loadAsync(t.model);
      // measure the character from its skeleton: the bind-pose bounding box of these
      // glbs is polluted by stray geometry (84 units for a 1.8 m zombie), which made
      // every enemy spawn about 40x too small to see.
      let minY = Infinity, maxY = -Infinity;
      gltf.scene.traverse((o) => {
        if (!o.isBone) return;
        o.updateWorldMatrix(true, false);
        const y = o.matrixWorld.elements[13];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      });
      let hh = maxY - minY;
      if (!isFinite(hh) || hh < 0.05) {
        const bb = new THREE.Box3().setFromObject(gltf.scene);
        hh = Math.max(0.001, bb.max.y - bb.min.y);
        minY = bb.min.y;
      }
      this.protos[t.model] = { scene: gltf.scene, animations: gltf.animations, unit: 1 / hh, baseY: minY };
      onProgress && onProgress((i + 1) / ids.length, id);
    }
  }

  spawn(typeId, x, z) {
    const t = TYPES[typeId];
    const proto = this.protos[t.model];
    if (!proto) return null;
    const clone = cloneSkinned(proto.scene);
    clone.scale.setScalar(t.height * proto.unit * (t.scale / 1.0));
    clone.position.y = -proto.baseY * t.height * proto.unit;
    clone.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const newMats = mats.map((m) => {
          const c = m.clone();
          if (c.color) c.color.setHex(t.tint);
          c.roughness = 0.88;
          c.metalness = 0.02;
          c.envMapIntensity = 0.5;
          // lift the silhouette: these creatures were reading as pure black
          if (c.emissive) c.emissive.setHex(t.tint).multiplyScalar(0.30);
          return c;
        });
        o.material = Array.isArray(o.material) ? newMats : newMats[0];
      }
    });
    // glowing eyes on the head bone
    let head = null;
    clone.traverse((o) => { if (!head && o.isBone && /head/i.test(o.name)) head = o; });
    if (head) {
      // the head bone carries a ~130x scale in these rigs, so eye geometry and
      // offsets have to be divided by it or they become 5 m glowing spheres
      head.updateWorldMatrix(true, false);
      const hw = new THREE.Vector3();
      head.getWorldScale(hw);
      const k = 1 / Math.max(0.0001, Math.abs(hw.x));
      const eyeMat = new THREE.MeshBasicMaterial({ color: t.eyes });
      const g = new THREE.SphereGeometry(0.024, 6, 5);
      const e1 = new THREE.Mesh(g, eyeMat);
      e1.position.set(-0.075 * k, 0.06 * k, 0.09 * k); e1.scale.setScalar(k);
      const e2 = new THREE.Mesh(g, eyeMat);
      e2.position.set(0.075 * k, 0.06 * k, 0.09 * k); e2.scale.setScalar(k);
      head.add(e1, e2);
      const glow = new THREE.PointLight(t.eyes, 0.6, 2.2, 2);
      glow.position.set(0, 0.05 * k, 0.1 * k);
      head.add(glow);
    }
// A death clip that animates bone .scale on this rig (LowerLegL/R) blows the
// corpse up into a flat slab, because those bones carry a huge rest scale.
// Play the death pose without its scale tracks so it only rotates/translates.
const _noScaleClips = new WeakMap();
function stripScaleTracks(clip) {
  let c = _noScaleClips.get(clip);
  if (!c) {
    c = clip.clone();
    c.name = clip.name;
    c.tracks = c.tracks.filter((t) => !t.name.endsWith('.scale'));
    _noScaleClips.set(clip, c);
  }
  return c;
}

    const mixer = new THREE.AnimationMixer(clone);
    const actions = {};
    for (const key of Object.keys(t.clips)) {
      const clip = findClip(proto.animations, t.clips[key]);
      if (clip) {
        const a = mixer.clipAction(key === 'death' ? stripScaleTracks(clip) : clip);
        a.enabled = true;
        actions[key] = a;
      }
    }
    const e = {
      id: Math.random().toString(36).slice(2), type: typeId, def: t,
      root: clone, mixer, actions, current: null,
      hp: t.hp, maxHp: t.hp, pos: new THREE.Vector3(x, this.world.groundHeightAt(x, z), z),
      yaw: rand(0, Math.PI * 2), state: 'idle', stateT: 0,
      path: null, pathI: 0, repathT: 0, attackCd: 0, stagger: 0, dead: false, deadT: 0,
      radius: t.radius, height: t.height, speed: t.speed, target: null,
      soundT: rand(3, 14),
    };
    clone.position.copy(e.pos);
    this.root.add(clone);
    this.list.push(e);
    this._play(e, 'idle');
    return e;
  }

  _play(e, key, fade = 0.22) {
    const a = e.actions[key];
    if (!a || e.current === a) return;
    const prev = e.current;
    a.reset();
    a.setLoop(key === 'death' ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = key === 'death';
    a.timeScale = 1;
    a.fadeIn(fade).play();
    if (prev) prev.fadeOut(fade);
    e.current = a;
  }

  pickType() {
    const roll = Math.random();
    return roll < 0.16 ? 'brute' : roll < 0.34 ? 'skeleton' : roll < 0.62 ? 'runner' : 'walker';
  }

  spawnWave(count, centerX = 0, centerZ = 0, radius = 70) {
    let spawned = 0, guard = 0;
    const nav = this.world.nav;
    // the ring shrinks when the requested radius falls outside the nav grid or inside
    // buildings, which is what made waves come back empty at radius 95
    let r0 = radius;
    while (spawned < count && guard++ < count * 60) {
      if (guard % (count * 15 + 1) === 0) r0 = Math.max(34, r0 * 0.72);
      const ang = rand(0, Math.PI * 2);
      const r = rand(r0 * 0.55, r0);
      const x = centerX + Math.cos(ang) * r, z = centerZ + Math.sin(ang) * r;
      if (!nav.isFree(x, z)) continue;
      const d = Math.hypot(x - this.player.pos.x, z - this.player.pos.z);
      if (d < 26) continue;
      this.spawn(this.pickType(), x, z);
      spawned++;
    }
    // last resort: any free cell in the grid, so a wave always fills
    let guard2 = 0;
    while (spawned < count && guard2++ < 600) {
      const i = Math.floor(Math.random() * nav.w * nav.h);
      if (nav.blocked[i]) continue;
      const [cx, cz] = nav.cellCenter(i);
      const d = Math.hypot(cx - this.player.pos.x, cz - this.player.pos.z);
      if (d < 26 || d > 150) continue;
      this.spawn(this.pickType(), cx, cz);
      spawned++;
    }
    return spawned;
  }

  get alive() { return this.list.filter((e) => !e.dead).length; }

  damage(e, dmg, head = false) {
    if (e.dead) return;
    e.hp -= dmg;
    if (e.hp <= 0) {
      e.dead = true;
      e.state = 'dead';
      e.deadT = 0;
      // The model's own Death clip collapses this rig into a flat pancake
      // (mesh spreads 3.6 m wide and sinks into the road), so freeze the last
      // standing pose and topple the whole body over instead.
      const idle = e.actions.idle;
      if (idle) {
        idle.reset(); idle.setLoop(THREE.LoopOnce, 1); idle.clampWhenFinished = true;
        idle.play(); idle.time = 0.25; idle.paused = true; e.current = idle;
      } else if (e.current) { e.current.paused = true; }
      e.fallSign = Math.random() < 0.5 ? 1 : -1;
      e.fallLift = (e.def && e.def.height ? e.def.height : 1.8) * 0.16;
      this.kills++;
      this.audio.growl(0.5);
      return true;
    }
    // hit reaction
    if (Math.random() < 0.6) {
      e.stagger = head ? 0.55 : 0.3;
      this._play(e, 'hit', 0.08);
      e.current && (e.current.timeScale = 1.6);
    }
    this.audio.growl(0.6);
    return false;
  }

  raycast(origin, dir, range) {
    let best = null;
    for (const e of this.list) {
      if (e.dead) continue;
      const base = e.pos;
      // two spheres: torso + head
      const torso = new THREE.Vector3(base.x, base.y + e.height * 0.55, base.z);
      const head = new THREE.Vector3(base.x, base.y + e.height * 0.92, base.z);
      const checks = [
        { c: head, r: e.radius * 1.15, head: true },
        { c: torso, r: e.radius * 1.55, head: false },
      ];
      for (const ch of checks) {
        const oc = ch.c.clone().sub(origin);
        const t = oc.dot(dir);
        if (t < 0 || t > range) continue;
        const closest = origin.clone().addScaledVector(dir, t);
        const d = closest.distanceTo(ch.c);
        if (d < ch.r) {
          const dist = t - Math.sqrt(Math.max(0, ch.r * ch.r - d * d));
          if (!best || dist < best.dist) {
            best = {
              point: origin.clone().addScaledVector(dir, dist),
              normal: dir.clone().negate(), dist, type: 'enemy', head: ch.head, enemy: e,
            };
          }
        }
      }
    }
    return best;
  }

  update(dt, time) {
    const player = this.player;
    const px = player.pos.x, pz = player.pos.z;

    // ambient growls
    this.growlTimer -= dt;
    if (this.growlTimer <= 0) {
      this.growlTimer = rand(3, 9);
      const near = this.list.filter((e) => !e.dead && e.pos.distanceTo(player.pos) < 26);
      if (near.length) this.audio.growl(0.35 + Math.random() * 0.4);
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      // a corpse must stop moving: once dead the skeleton is frozen and the body
      // just topples, otherwise the arms and legs keep running on the ground
      if (!e.dead) e.mixer.update(dt);
      e.stateT += dt;
      e.attackCd = Math.max(0, e.attackCd - dt);
      e.stagger = Math.max(0, e.stagger - dt);

      if (e.dead) {
        e.deadT += dt;
        const k = Math.min(1, e.deadT / 0.55);
        const s = k * k * (3 - 2 * k);
        e.root.rotation.set((e.fallSign || 1) * (Math.PI / 2 - 0.10) * s, e.yaw, 0, 'YXZ');
        e.root.position.y = e.pos.y + (e.fallLift || 0.3) * s;
        if (e.deadT > 8) {
          this.root.remove(e.root);
          this.list.splice(i, 1);
        }
        continue;
      }

      const dx = px - e.pos.x, dz = pz - e.pos.z;
      const dist = Math.hypot(dx, dz);

      // sound
      e.soundT -= dt;
      if (e.soundT <= 0) { e.soundT = rand(4, 16); if (dist < 18) this.audio.growl(0.4); }

      // --- state machine ---
      if (e.stagger > 0) {
        // frozen in hit reaction
      } else if (e.state === 'attack' && e.attackWindup > -0.2) {
        // committed to the swing: never let the range check cancel a windup that already started
      } else if (dist < (e.type === 'brute' ? 2.6 : 1.9) && e.attackCd <= 0) {
        e.state = 'attack';
        e.attackCd = e.type === 'brute' ? 2.1 : 1.5;
        e.attackWindup = 0.45;
        this._play(e, 'attack', 0.12);
        if (dist < 9) this.audio.scream();
      } else if (dist < 90) {
        e.state = 'chase';
      } else {
        e.state = 'idle';
      }

      if (e.state === 'attack') {
        e.attackWindup -= dt;
        if (e.attackWindup <= 0 && e.attackWindup > -0.2) {
          // deal damage once per swing
          if (dist < (e.type === 'brute' ? 3.2 : 2.4) && !player.dead) {
            player.takeDamage(e.def.dmg * (e.type === 'brute' ? 1.6 : 1));
          }
          e.attackWindup = -0.25;
        }
        // face the player
        const targetYaw = Math.atan2(dx, dz);
        e.yaw = this._turn(e.yaw, targetYaw, dt * 6);
      } else if (e.state === 'chase') {
        const speed = dist < 14 ? e.def.run : e.def.speed;
        this._moveToward(e, px, pz, speed, dt);
        this._play(e, dist < 16 ? 'run' : 'walk', 0.28);
        if (e.actions.run) e.actions.run.timeScale = clamp(speed / 3.2, 0.7, 1.6);
      } else {
        this._play(e, 'idle', 0.3);
      }

      // keep them out of buildings (belt & braces on top of pathfinding)
      const res = this.world.collider.resolve(e.pos.x, e.pos.z, e.radius, e.pos.y + 0.3, e.height);
      e.pos.x = res.x; e.pos.z = res.z;
      e.pos.y = damp(e.pos.y, this.world.groundHeightAt(e.pos.x, e.pos.z), 12, dt);

      e.root.position.copy(e.pos);
      e.root.rotation.y = e.yaw;
    }
  }

  _turn(cur, target, maxStep) {
    let d = target - cur;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return cur + clamp(d, -maxStep, maxStep);
  }

  _moveToward(e, tx, tz, speed, dt) {
    e.repathT -= dt;
    const needsPath = !e.path || e.repathT <= 0;
    if (needsPath) {
      e.repathT = rand(0.9, 1.8);
      const p = this.world.nav.findPath(e.pos.x, e.pos.z, tx, tz);
      if (p && p.length > 1) { e.path = p; e.pathI = 1; }
      else e.path = null;
    }
    let gx = tx, gz = tz;
    if (e.path && e.pathI < e.path.length) {
      const wp = e.path[e.pathI];
      gx = wp[0]; gz = wp[1];
      if (Math.hypot(gx - e.pos.x, gz - e.pos.z) < 1.6) {
        e.pathI++;
        if (e.pathI < e.path.length) { gx = e.path[e.pathI][0]; gz = e.path[e.pathI][1]; }
        else { e.path = null; gx = tx; gz = tz; }
      }
    }
    const dx = gx - e.pos.x, dz = gz - e.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    // separation from other dead so they don't stack
    let sepX = 0, sepZ = 0;
    for (const o of this.list) {
      if (o === e || o.dead) continue;
      const ox = e.pos.x - o.pos.x, oz = e.pos.z - o.pos.z;
      const od = Math.hypot(ox, oz);
      const minD = e.radius + o.radius + 0.35;
      if (od > 0.001 && od < minD) { sepX += (ox / od) * (minD - od) * 2.2; sepZ += (oz / od) * (minD - od) * 2.2; }
    }
    const step = speed * dt;
    e.pos.x += (dx / d) * step + sepX * dt * 2;
    e.pos.z += (dz / d) * step + sepZ * dt * 2;
    const targetYaw = Math.atan2(dx, dz);
    e.yaw = this._turn(e.yaw, targetYaw, dt * 7);
  }

  clear() {
    for (const e of this.list) this.root.remove(e.root);
    this.list.length = 0;
    this.kills = 0;
  }
}
