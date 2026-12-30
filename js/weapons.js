// NIGHTFALL — weapons: models, viewmodel animation, hitscan, effects
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { clamp, damp, lerp, rand, pick } from './utils.js';
import { muzzleTexture, smokeTexture, holeTexture, bloodTexture, glowTexture, flashTexture } from './textures.js';

export const WEAPONS = {
  akm: {
    id: 'akm', name: 'AKM', type: 'ASSAULT RIFLE', model: 'assets/models/kestrel.glb', raw: true,
    mag: 30, reserve: 210, rpm: 600, dmg: 27, auto: true, pellets: 1,
    spread: 0.0075, adsSpread: 0.0018, recoil: 0.019, recoilY: 0.006,
    range: 220, sound: 'akm', reloadTime: 2.1, adsFov: 62, scope: false, rotY: -Math.PI / 2,
    desc: '7.62 battle rifle. Hard hitting, kicks like a mule, unforgiving on full auto.',
    stats: { dmg: 78, rate: 62, acc: 55, mob: 60 },
  },
  sniper: {
    id: 'sniper', name: 'AWM', type: 'SNIPER RIFLE', model: 'assets/models/sniper.glb',
    mag: 5, reserve: 35, rpm: 48, dmg: 135, auto: false, pellets: 1,
    spread: 0.02, adsSpread: 0.0002, recoil: 0.06, recoilY: 0.012,
    range: 600, sound: 'sniper', reloadTime: 2.9, adsFov: 16, scope: true, rotY: Math.PI / 2,
    desc: 'Bolt action, .338. One shot drops a walker. Hold your breath on the scope.',
    stats: { dmg: 100, rate: 18, acc: 96, mob: 30 },
  },
  shotgun: {
    id: 'shotgun', name: 'M870', type: 'PUMP SHOTGUN', model: 'assets/models/shotgun.glb',
    mag: 6, reserve: 54, rpm: 72, dmg: 19, auto: false, pellets: 9,
    spread: 0.055, adsSpread: 0.038, recoil: 0.045, recoilY: 0.01,
    range: 45, sound: 'shotgun', reloadTime: 2.6, adsFov: 68, scope: false, rotY: 0, scale: 0.86,
    desc: '12 gauge. Nine pellets, room clearing close range. Useless past 40 metres.',
    stats: { dmg: 92, rate: 26, acc: 30, mob: 72 },
  },
};

// ---------------------------------------------------------------- effects
export class Effects {
  constructor(scene, quality = 'med') {
    this.scene = scene;
    this.quality = quality;
    this.muzzleTex = muzzleTexture();
    this.smokeTex = smokeTexture();
    this.holeTex = holeTexture();
    this.bloodTex = bloodTexture();
    this.flashTex = flashTexture();
    this.tracers = [];
    this.decals = [];
    this.puffs = [];
    this.sparks = [];
    this.maxDecals = quality === 'low' ? 26 : 60;
    this.pool = [];
  }

  muzzleFlash(parent, localPos) {
    const mat = new THREE.SpriteMaterial({ map: this.muzzleTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xffd9a0 });
    const s = new THREE.Sprite(mat);
    s.position.copy(localPos);
    s.scale.set(0.085, 0.085, 1); // view-model scale: 0.42 covered a third of the screen
    s.material.rotation = rand(0, Math.PI);
    parent.add(s);
    const light = new THREE.PointLight(0xffb060, 3.5, 7, 2);
    light.position.copy(localPos);
    parent.add(light);
    let t = 0;
    const obj = { s, light, t, parent };
    this.sparks.push(obj);
    return obj;
  }

  update(dt) {
    if (this.fpMixer) this.fpMixer.update(dt);
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const o = this.sparks[i];
      o.t += dt;
      const life = 0.06;
      const k = 1 - o.t / life;
      if (k <= 0) { o.parent.remove(o.s); o.parent.remove(o.light); this.sparks.splice(i, 1); continue; }
      o.s.material.opacity = k;
      o.light.intensity = 8 * k;
      o.s.scale.setScalar(0.42 * (1 + (1 - k) * 0.8));
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.t += dt;
      if (t.t > 0.08) { this.scene.remove(t.mesh); t.mesh.geometry.dispose(); this.tracers.splice(i, 1); }
      else t.mesh.material.opacity = 1 - t.t / 0.08;
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) { this.scene.remove(p.s); p.s.material.dispose(); this.puffs.splice(i, 1); continue; }
      p.s.material.opacity = p.op * (1 - k);
      p.s.scale.setScalar(p.size * (0.6 + k * 2.2));
      p.s.position.addScaledVector(p.vel, dt);
      p.vel.y += 0.4 * dt;
    }
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.t += dt;
      if (d.t > 26) { this.scene.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh.material.dispose(); this.decals.splice(i, 1); }
    }
  }

  tracer(from, to) {
    const g = new THREE.BufferGeometry().setFromPoints([from, to]);
    const m = new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const mesh = new THREE.Line(g, m);
    this.scene.add(mesh);
    this.tracers.push({ mesh, t: 0 });
  }

  impact(point, normal, kind = 'concrete', blood = false) {
    // dust / sparks puff
    const n = kind === 'flesh' ? 5 : 4;
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({
        map: blood ? this.bloodTex : this.smokeTex,
        color: blood ? 0x8a1010 : (kind === 'metal' ? 0xffcf8a : 0x9a958c),
        transparent: true, opacity: blood ? 0.85 : 0.55, depthWrite: false,
      });
      const s = new THREE.Sprite(mat);
      s.position.copy(point).addScaledVector(normal, 0.04);
      s.scale.setScalar(rand(0.12, 0.3));
      const vel = normal.clone().multiplyScalar(rand(0.5, 2.2)).add(new THREE.Vector3(rand(-1, 1), rand(0.2, 1.4), rand(-1, 1)));
      this.scene.add(s);
      this.puffs.push({ s, t: 0, life: rand(0.3, 0.7), size: rand(0.14, 0.34), op: blood ? 0.85 : 0.5, vel });
    }
    // decal
    if (!blood) {
      const g = new THREE.PlaneGeometry(0.16, 0.16);
      const m = new THREE.MeshBasicMaterial({ map: this.holeTex, transparent: true, depthWrite: false, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -4 });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.copy(point).addScaledVector(normal, 0.012);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
      mesh.quaternion.copy(q);
      this.scene.add(mesh);
      this.decals.push({ mesh, t: 0 });
      if (this.decals.length > this.maxDecals) {
        const d = this.decals.shift();
        this.scene.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh.material.dispose();
      }
    }
  }
}

// ---------------------------------------------------------------- weapons
export class Weapons {
  constructor(renderer, camera, player, audio, world, effects, onHit) {
    this.renderer = renderer;
    this.camera = camera;
    this.player = player;
    this.audio = audio;
    this.world = world;
    this.fx = effects;
    this.onHit = onHit || (() => {});
    this.scene = new THREE.Scene();          // separate view-model scene
    this.vmCam = new THREE.PerspectiveCamera(55, 1, 0.01, 12);
    this.scene.add(new THREE.HemisphereLight(0xb9d3ee, 0x2a2320, 2.4));
    const key = new THREE.DirectionalLight(0xffd7b0, 3.1);
    key.position.set(-1, 2, 1.5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fb0ff, 1.2);
    rim.position.set(2, 1, -1.5);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xfff0dd, 1.1);
    fill.position.set(0.6, 0.4, 2.0);
    this.scene.add(fill);

    this.loader = new GLTFLoader();
    this.models = {};
    this.state = {
      current: 'akm',
      ammo: {}, reserve: {},
      reloading: false, reloadT: 0, reloadDur: 0,
      cooldown: 0, ads: 0, adsTarget: 0,
      kick: 0, kickVel: 0, kickRot: 0,
      swayX: 0, swayY: 0, bob: 0, pumpT: 0, boltT: 0,
      lastShot: 0, shotsInBurst: 0,
    };
    for (const k of Object.keys(WEAPONS)) {
      this.state.ammo[k] = WEAPONS[k].mag;
      this.state.reserve[k] = WEAPONS[k].reserve;
    }
    this.rigs = {};
    this.enabled = false;
    this.raycaster = new THREE.Raycaster();
    this._tmp = new THREE.Vector3();
  }

  _buildArms(rig) {
    const mk = (c, r, mt) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: mt === undefined ? 0.03 : mt });
    // readable fabric/leather instead of black silhouettes: olive sleeve,
    // brown glove, a little self-lit so they never crush to black
    const glove = mk(0x5b3d26, 0.88); glove.emissive = new THREE.Color(0x241a10); glove.emissiveIntensity = 0.9;
    const glove2 = mk(0x74502f, 0.8); glove2.emissive = new THREE.Color(0x2a1d12); glove2.emissiveIntensity = 0.9;
    const sleeve = mk(0x2b3024, 0.96); sleeve.emissive = new THREE.Color(0x101208); sleeve.emissiveIntensity = 0.9;
    const cuff = mk(0x2b2f22, 0.9); cuff.emissive = new THREE.Color(0x0e100a); cuff.emissiveIntensity = 0.9;
    const g = new THREE.Group();
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    // view-model rifle is drawn ~0.62 m long, so arms are built at that same
    // reduced scale: each arm is its own group, scaled about the hand contact
    // point so the hand stays on the weapon while palm and forearm stay in
    // proportion with the rifle.
    const AS = 0.72;

    const limb = (parent, a, b, r1, r2, mat) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      if (len < 1e-4) return null;
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, len, 16, 1, true), mat);
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
      parent.add(mesh);
      return mesh;
    };

    const arm = (hand, elbow, fwd, up, side, extra) => {
      const grp = new THREE.Group();
      grp.position.copy(hand);
      grp.scale.setScalar(AS);
      {
        const mm0 = new THREE.Matrix4().lookAt(V(0, 0, 0), fwd.clone().normalize(), up.clone().normalize());
        grp.quaternion.setFromRotationMatrix(mm0);
      }
      const inner = new THREE.Group();
      grp.add(inner);
      grp.userData.inner = inner;
      // a hand, not a mitten: smaller palm, fingers curled round the grip
      // palm: flattened across the grip, not a ball. A capsule is round in every
      // direction, so it read as a tan blob from the player's eye; squashing the
      // cross-section and widening it gives the back of a gloved hand.
      const palm = new THREE.Mesh(new THREE.CapsuleGeometry(0.0225, 0.052, 4, 12), glove);
      palm.scale.set(1.28, 1.05, 0.50);
      palm.rotation.x = Math.PI / 2;
      palm.position.set(side * 0.004, 0, -0.002);
      inner.add(palm);
      // four separate fingers curling round the grip: proximal segment forward
      // and down, distal segment closing back under it, with a real gap between
      // fingers so they read as fingers and not one lump
      for (let i = 0; i < 4; i++) {
        const y = (i - 1.5) * 0.0152;
        const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.0118, 0.040, 3, 10), glove2);
        f.position.set(side * 0.004, y - 0.004, -0.030);
        f.rotation.set(1.02, 0, 0);
        inner.add(f);
        const tip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0104, 0.026, 3, 10), glove2);
        tip.position.set(side * 0.004 - 0.008 * side, y - 0.011, -0.050);
        tip.rotation.set(2.10, 0, 0);
        inner.add(tip);
        // knuckle on the top edge of the hand, where the glove creases
        const kn = new THREE.Mesh(new THREE.SphereGeometry(0.0112, 8, 6), glove);
        kn.position.set(side * 0.004, y + 0.006, -0.014);
        inner.add(kn);
      }
      // thumb: two segments laid over the top of the grip, pointing forward
      const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.0126, 0.038, 3, 10), glove2);
      th.position.set(-0.016 * side, 0.019, -0.026);
      th.rotation.set(0.55, 0.22 * side, 1.15 * side);
      inner.add(th);
      const th2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0112, 0.026, 3, 10), glove2);
      th2.position.set(-0.020 * side, 0.023, -0.048);
      th2.rotation.set(1.05, 0.18 * side, 1.10 * side);
      inner.add(th2);
      // The elbow is given in the weapon's space. The arm group is rotated so its
      // local -Z points along `fwd`, so the elbow offset has to be brought into
      // that rotated frame first; using it raw sent forearms off at whatever
      // angle the hand happened to face.
      const le = elbow.clone().sub(hand).divideScalar(AS);
      const c1 = le.clone().multiplyScalar(0.22);
      // wrist then forearm, tapering: narrow at the wrist, widest at the elbow,
      // so the arm is a limb and not a uniform stick
      limb(inner, V(0, 0, 0), c1, 0.0125, 0.0150, glove);
      limb(inner, c1, le, 0.0158, 0.0122, sleeve);
      const cdir = le.clone().normalize();
      const cuffRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0172, 0.0152, 0.030, 14), cuff);
      cuffRing.position.copy(c1).addScaledVector(cdir, 0.006);
      cuffRing.quaternion.setFromUnitVectors(V(0, 1, 0), cdir);
      inner.add(cuffRing);
      grp.name = 'arm';
      const mm = new THREE.Matrix4().lookAt(V(0, 0, 0), fwd.clone().normalize(), up.clone().normalize());
      grp.quaternion.setFromRotationMatrix(mm);
      grp.scale.setScalar(AS);
      g.add(grp);
      return grp;
    };

    // right hand on the pistol grip, left on the handguard (pivot space: -Z is the muzzle)
    // forearms are ~26 cm, not 80: the old elbow points put a long cylinder
    // across the frame ("a hand like an aeroplane"). They now drop down and
    // back out of the bottom of the screen within a forearm's length.
    // hands placed from the real mesh, not eyeballed offsets: the trigger mesh
    // gives the grip, the front meshes give the handguard. Guessed offsets kept
    // sending the support hand off to the right because the arm group's axes are
    // not the gun's axes.
    rig.pivot.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(rig.pivot.matrixWorld).invert();
    const boxOf = (test) => {
      const b = new THREE.Box3(); let any = false;
      rig.root.traverse((o) => {
        if (!o.isMesh || !o.geometry || !test(o.name || '')) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox.clone()
          .applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
        b.union(bb); any = true;
      });
      return any ? b : null;
    };
    const centre = (b) => b.getCenter(new THREE.Vector3());
    const allB = rig.box || boxOf(() => true);
    const modelC = allB ? allB.getCenter(new THREE.Vector3()) : new THREE.Vector3();
    const modelS = allB ? allB.getSize(new THREE.Vector3()) : new THREE.Vector3(0.06, 0.12, 0.6);
    // Hands from the weapon's own bounds: the barrel runs toward -Z (the muzzle
    // marker sits at min z), so the pistol grip is at the rear-bottom and the
    // handguard is forward along the same centreline. Both hands sit on that
    // centreline, which is what keeps them on the gun instead of floating beside it.
    const gripPt = new THREE.Vector3(modelC.x + 0.006, (allB ? allB.min.y : -0.06) + modelS.y * 0.16, (allB ? allB.max.z : 0.3) - modelS.z * 0.42);
    const hgPt = new THREE.Vector3(modelC.x, (allB ? allB.min.y : -0.06) + modelS.y * 0.40, (allB ? allB.min.z : -0.3) + modelS.z * 0.46);
    arm(gripPt, gripPt.clone().add(new THREE.Vector3(0.055, -0.150, 0.055)), V(-0.92, -0.30, -0.25), V(0, 1, 0), 1);
    arm(hgPt, hgPt.clone().add(new THREE.Vector3(-0.045, -0.140, 0.060)), V(0.52, 0.58, -0.26), V(0, 0, -1), -1);
    g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
    rig.pivot.add(g);
    rig.arms = g;
    return g;
  }

  // first-person legs: kept on the player's yaw only, so the camera pitches
  // down over them the way a real body reads.
  _buildLegs() {
    if (this.legs) return;
    const mk = (c, r, m) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m === undefined ? 0.02 : m });
    const trouser = mk(0x2c3128, 0.95), trouser2 = mk(0x343a2e, 0.94), boot = mk(0x3a2a1c, 0.8), sole = mk(0x131110, 0.9);
    const g = new THREE.Group();
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const limb = (a, b, r1, r2, mat) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, len, 16, 1, false), mat);
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
      g.add(mesh);
      return mesh;
    };
    for (const sgn of [-1, 1]) {
      const hip = V(0.115 * sgn, 0.97, 0.060);
      const knee = V(0.150 * sgn, 0.50, -0.150);
      const ankle = V(0.150 * sgn, 0.12, -0.330);
      limb(hip, knee, 0.086, 0.064, trouser);
      limb(knee, ankle, 0.062, 0.040, trouser2);
      // joints: a knee that reads as a knee, not the flat cap of a tube
      const hipBall = new THREE.Mesh(new THREE.SphereGeometry(0.098, 16, 12), trouser);
      hipBall.position.copy(hip);
      hipBall.scale.set(1, 1.1, 1);
      g.add(hipBall);
      const kneePad = new THREE.Mesh(new THREE.SphereGeometry(0.072, 16, 12), trouser2);
      kneePad.position.copy(knee);
      kneePad.scale.set(1.0, 0.85, 1.0);
      g.add(kneePad);
      const ankleBall = new THREE.Mesh(new THREE.SphereGeometry(0.046, 14, 10), trouser2);
      ankleBall.position.copy(ankle);
      ankleBall.scale.set(1, 0.8, 1);
      g.add(ankleBall);
      // a cuff where the trouser meets the boot
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.075, 16, 1, true), trouser);
      cuff.position.set(ankle.x, ankle.y + 0.055, ankle.z - 0.004);
      g.add(cuff);
      // boot: ankle collar the trouser tucks into, shaft narrowing down to the
      // instep, then a foot that is longer forward than it is wide, toe box, sole
      const bt = new THREE.Group();
      bt.position.set(0.150 * sgn, 0, -0.330);
      bt.rotation.y = -0.13 * sgn;                       // toes splay outward
      const add = (geo, mat, x, y, z, rx) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        if (rx) m.rotation.x = rx;
        bt.add(m);
        return m;
      };
      add(new THREE.BoxGeometry(0.092, 0.070, 0.112), boot, 0, 0.258, -0.004);
      add(new THREE.BoxGeometry(0.090, 0.100, 0.118), boot, 0, 0.186, -0.014);
      add(new THREE.BoxGeometry(0.096, 0.080, 0.136), boot, 0, 0.104, -0.026);
      add(new THREE.BoxGeometry(0.116, 0.078, 0.250), boot, 0, 0.054, -0.118);
      add(new THREE.BoxGeometry(0.106, 0.062, 0.070), boot, 0, 0.046, -0.262, -0.14);
      add(new THREE.BoxGeometry(0.122, 0.030, 0.286), sole, 0, 0.016, -0.120);
      add(new THREE.BoxGeometry(0.100, 0.042, 0.086), sole, 0, 0.028, 0.014);
      g.add(bt);
    }
    g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
    // the world scene, not the view-model scene the weapon lives in
    const worldScene = (this.world && this.world.scene) || this.scene;
    worldScene.add(g);
    this.legs = g;
  }

  _updateLegs() {
    if (!this.legs) return;
    const p = this.player;
    this.legs.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.legs.rotation.y = p.yaw;
    // a step reads in the hips: shorten and lift the legs a touch while moving
    const sp = Math.hypot(p.vel.x, p.vel.z);
    const k = p.crouching ? 0.68 : 1;
    this.legs.scale.set(1, k, 1);
    this.legs.position.y = p.pos.y + Math.abs(Math.sin(p.bobT)) * Math.min(sp / 7, 1) * 0.02;
  }

  async _loadFpBody() {
    if (this._bodyTried) return;
    this._bodyTried = true;
    try {
      const g = await this.loader.loadAsync('assets/models/player_swat.glb');
      const body = skClone(g.scene);
      body.traverse(o => {
        if (o.isMesh || o.isSkinnedMesh) { o.frustumCulled = false; if (/head|visor/i.test(o.name)) o.visible = false; }
      });
      const grp = new THREE.Group();
      grp.add(body);
      grp.position.set(0.03, -1.50, 0.18);
      grp.rotation.y = Math.PI;
      grp.position.set(0, 0, 0);
      grp.rotation.y = Math.PI;
      this.scene.add(grp);
      this.fpBody = grp;
      if (g.animations && g.animations.length) {
        this.fpMixer = new THREE.AnimationMixer(body);
        const clip = g.animations.find(a => /Idle_Gun$/.test(a.name)) || g.animations.find(a => /Idle_Gun/.test(a.name)) || g.animations[0];
        this.fpMixer.clipAction(clip).play();
        this.fpClipName = clip.name;
        this.fpMixer.update(0.12);
      }
      // align the posed forearms to the rifle: right hand on the grip, left on the handguard
      const findBone = (re) => { let hit = null; body.traverse(o => { if (!hit && re.test(o.name)) hit = o; }); return hit; };
      const armR = findBone(/LowerArm[._]?R/i), armL = findBone(/LowerArm[._]?L/i);
      if (armR && armL) {
        grp.updateMatrixWorld(true);
        const vR = armR.getWorldPosition(new THREE.Vector3());
        const vL = armL.getWorldPosition(new THREE.Vector3());
        const grip = new THREE.Vector3(0.148, -0.170, -0.42);
        const hand = new THREE.Vector3(0.060, -0.120, -0.70);
        const want = grip.distanceTo(hand);
        const have = vR.distanceTo(vL) || 0.33;
        const s = want / have;
        grp.scale.setScalar(s);
        grp.position.copy(grip).sub(vR.multiplyScalar(s));
        grp.visible = false; // parked: needs purpose-built arms, rig torso blocks the view
        this.fpAlign = { span: +have.toFixed(3), scale: +s.toFixed(3) };
      } else { grp.visible = false; }
    } catch (e) { this.fpBody = null; }
  }

  async load(onProgress) {
    const keys = Object.keys(WEAPONS);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const def = WEAPONS[k];
      const gltf = await this.loader.loadAsync(def.model);
      const root = gltf.scene;
      // the shotgun ships as a skinned mesh with no animation: its bone rig
      // collapses the geometry into a featureless tube, so swap it for a static
      // mesh built from the same bind-pose geometry
      {
        const skins = [];
        root.traverse((o) => { if (o.isSkinnedMesh) skins.push(o); });
        for (const sm of skins) {
          const m = new THREE.Mesh(sm.geometry, sm.material);
          m.name = sm.name;
          m.position.copy(sm.position);
          m.quaternion.copy(sm.quaternion);
          m.scale.copy(sm.scale);
          if (sm.parent) { sm.parent.add(m); sm.parent.remove(sm); }
        }
      }
      if (def.raw) {
        // The Kestrel GLB is one authored object: rifle plus skinned arms, already
        // in the right relative position. So transform the RIG as a unit - one
        // scale from the combined bounds, one centring of the whole root - and
        // never touch the rifle meshes on their own, which is what pulled the
        // hands off the handguard in earlier attempts.
        root.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
        root.updateMatrixWorld(true);
        const whole = new THREE.Box3().setFromObject(root);
        const wsz = whole.getSize(new THREE.Vector3());
        const wc = whole.getCenter(new THREE.Vector3());
        const one = 0.95 / Math.max(wsz.x, wsz.y, wsz.z, 1e-6);
        const pivot = new THREE.Group();
        pivot.add(root);
        root.scale.setScalar(one);
        root.position.set(-wc.x * one, -wc.y * one, -wc.z * one);
        this.scene.add(pivot);
        const r = { id: def.id, def, root, pivot, holder: root, base: root, muzzle: null, box: null, len: 0.62, raw: true };
        root.traverse((o) => { if (!r.muzzle && /muzzle/i.test(o.name || '')) r.muzzle = o; });
        this.rigs[def.id] = r;
        onProgress && onProgress((i + 1) / keys.length, def.name);
        continue;
      }
      // normalise: centre at origin, longest axis along -Z
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3(); box.getSize(size);
      const center = new THREE.Vector3(); box.getCenter(center);
      root.position.sub(center);
      const holder = new THREE.Group();
      holder.add(root);
      holder.rotation.y = def.rotY || 0;
      // scale so the weapon is roughly 0.62 m long
      const spanXZ = Math.max(size.x, size.z);
      const longest = Math.max(spanXZ, size.y);
      const s = (0.62 / (size.y > spanXZ * 2.5 ? spanXZ : longest)) * (def.scale || 1);
      holder.scale.setScalar(s);
      // shift in PIVOT space (after rotation and scale) so the weapon is centred
      // on the pivot in x/y with its stock at the pivot and the barrel forward.
      const base = new THREE.Group();
      base.add(holder);
      base.updateMatrixWorld(true);
      const hb = new THREE.Box3().setFromObject(holder);
      // centre on the pivot in x/y; leave z alone so the model stays in front of the near plane
      base.position.set(-(hb.min.x + hb.max.x) / 2, -(hb.min.y + hb.max.y) / 2, 0);
      base.updateMatrixWorld(true);
      const shifted = new THREE.Box3().setFromObject(holder);
      // material pass: make it read as steel + wood + polymer
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          if ('roughness' in m) {
            const c = m.color ? m.color.clone() : new THREE.Color(0x555555);
            const lum = 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
            // dark parts -> steel, mid warm parts -> wood / polymer
            if (lum < 0.10) { m.color.setRGB(0.21, 0.22, 0.23); m.metalness = 0.85; m.roughness = 0.42; }
            else if (lum > 0.28 && c.r > c.b * 1.2) { m.color.setRGB(0.56, 0.34, 0.17); m.metalness = 0.08; m.roughness = 0.55; }
            else { m.color.setRGB(0.22, 0.23, 0.24); m.metalness = 0.72; m.roughness = 0.40; }
            m.envMapIntensity = 1.0;
            m.needsUpdate = true;
          }
        }
      });
      // ---- material pass by part name: an AK reads as real because the wood
      // and the blued steel are different materials, not one grey slab
      {
        const grain = (() => {
          const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
          const g2 = cv.getContext('2d');
          g2.fillStyle = '#6d3f1e'; g2.fillRect(0, 0, 64, 64);
          for (let i = 0; i < 90; i++) {
            const y = Math.random() * 64;
            g2.strokeStyle = `rgba(${40 + Math.random() * 30},${20 + Math.random() * 16},${8 + Math.random() * 10},${0.25 + Math.random() * 0.35})`;
            g2.lineWidth = 0.6 + Math.random() * 1.4;
            g2.beginPath();
            g2.moveTo(0, y);
            g2.bezierCurveTo(20, y + (Math.random() - 0.5) * 5, 44, y + (Math.random() - 0.5) * 5, 64, y + (Math.random() - 0.5) * 4);
            g2.stroke();
          }
          const t = new THREE.CanvasTexture(cv);
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(2, 1);
          t.colorSpace = THREE.SRGBColorSpace;
          return t;
        })();
        const woodMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: grain, roughness: 0.58, metalness: 0.05, envMapIntensity: 0.55 });
        const steelMat = new THREE.MeshStandardMaterial({ color: 0x4e5862, roughness: 0.42, metalness: 0.34, envMapIntensity: 1.0, emissive: new THREE.Color(0x0b0e11), emissiveIntensity: 1 });
        const darkSteel = new THREE.MeshStandardMaterial({ color: 0x424b54, roughness: 0.38, metalness: 0.30, envMapIntensity: 1.0, emissive: new THREE.Color(0x090b0d), emissiveIntensity: 1 });
        const polyMat = new THREE.MeshStandardMaterial({ color: 0x2b2f34, roughness: 0.72, metalness: 0.08, envMapIntensity: 0.5 });
        root.traverse((o) => {
          if (!o.isMesh) return;
          const n = (o.name || '').toLowerCase();
          if (/front|stock|grip|hand/.test(n)) { o.material = woodMat; return; }
          if (/mag/.test(n)) { o.material = darkSteel; return; }
          if (/^base/.test(n)) { o.material = steelMat; o.scale.x *= 0.90; return; }
          if (/safety|bolt|trigger|select/.test(n)) { o.material = darkSteel; return; }
          if (/barrel|muzzle|sight/.test(n)) { o.material = steelMat; return; }
          o.material = polyMat;
        });
      }
      // ---- iron sights: measure the top of the gun, then build a rear notch and a front post
      {
        base.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(base.matrixWorld).invert();
        const verts = [];
        const vv = new THREE.Vector3();
        root.traverse((o) => {
          if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
          const pos = o.geometry.attributes.position;
          o.updateMatrixWorld(true);
          const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
          const step = Math.max(1, Math.floor(pos.count / 3500));
          for (let i = 0; i < pos.count; i += step) {
            vv.fromBufferAttribute(pos, i).applyMatrix4(m);
            verts.push(vv.x, vv.y, vv.z);
          }
        });
        const topAt = (zq, w) => {
          let best = -1e9;
          for (let i = 0; i < verts.length; i += 3) {
            if (Math.abs(verts[i + 2] - zq) <= w && verts[i + 1] > best) best = verts[i + 1];
          }
          return best > -1e8 ? best : 0;
        };
        const zF = shifted.min.z, zB = shifted.max.z, L = Math.max(0.2, zB - zF);
        const zNotch = zF + 0.66 * L;   // rear of the receiver
        const zPost = zF + 0.20 * L;    // gas block / front sight base
        const yN = topAt(zNotch, L * 0.035), yP = topAt(zPost, L * 0.035);
        const yS = Math.max(yN, yP) + 0.016;   // sight line 16 mm over the receiver top, AK-style
        const steel = new THREE.MeshStandardMaterial({ color: 0x24262a, metalness: 0.86, roughness: 0.34, emissive: 0x0d0e10, emissiveIntensity: 1 });
        const blk = (w, h, d, x, y, z) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, Math.max(h, 0.0035), d), steel);
          m.position.set(x, y, z);
          m.castShadow = false; m.frustumCulled = false;
          base.add(m);
          return m;
        };
        // rear notch: floor plate plus two ears with a gap the front post sits in
        blk(0.012, 0.003, 0.010, 0, yN + 0.0015, zNotch);
        const earH = Math.max(0.007, yS - yN);
        blk(0.0016, earH, 0.008, 0.0042, yN + earH * 0.5, zNotch);
        blk(0.0016, earH, 0.008, -0.0042, yN + earH * 0.5, zNotch);
        // front post on a small base, its tip level with the notch shoulders
        const postH = Math.max(0.010, yS - yP);
        blk(0.008, 0.004, 0.009, 0, yP + 0.002, zPost);
        blk(0.0020, postH, 0.005, 0, yP + postH * 0.5, zPost);
        // the butt stock sits between the notch and the eye once the eye moves
        // back; hide it at full aim so the sight picture is the sights, not the stock
        const hideOnAds = [];
        root.traverse((o) => {
          if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
          const pa = o.geometry.attributes.position;
          o.updateMatrixWorld(true);
          const mm = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
          let zmin = 1e9, zmax = -1e9;
          for (let i = 0; i < pa.count; i += Math.max(1, Math.floor(pa.count / 400))) {
            vv.fromBufferAttribute(pa, i).applyMatrix4(mm);
            if (vv.z < zmin) zmin = vv.z;
            if (vv.z > zmax) zmax = vv.z;
          }
          if ((zmin + zmax) / 2 > zNotch + 0.06) hideOnAds.push(o);
        });
        this.rigsSights = this.rigsSights || {};
        this.rigsSights[k] = {
          hideOnAds,
          x: base.position.x, y: base.position.y + yS,
          zNotch, zPost, yS, yN, yP, zF, zB, L,
        };
      }
      const pivot = new THREE.Group();
      pivot.add(base);
      pivot.visible = false;
      this.scene.add(pivot);
      this.rigs[k] = { pivot, base, holder, root, size, box: shifted, def, muzzle: new THREE.Object3D(), sight: (this.rigsSights && this.rigsSights[k]) || null, hideOnAds: (this.rigsSights && this.rigsSights[k] && this.rigsSights[k].hideOnAds) || null };
      // muzzle marker at the front tip, in pivot space
      const mz = new THREE.Object3D();
      mz.position.set(0, (shifted.min.y + shifted.max.y) / 2, shifted.min.z - 0.015);
      base.add(mz);
      this.rigs[k].muzzle = mz;
      this.rigs[k].len = shifted.max.z - shifted.min.z;
      if (!this.rigs[k].raw) this._buildArms(this.rigs[k]);
      onProgress && onProgress((i + 1) / keys.length, def.name);
    }
    this.select('akm', true);
    this._buildLegs();
    await this._loadFpBody();
    this.enabled = true;
  }

  select(id, silent = false) {
    if (!this.rigs[id]) return;
    for (const k of Object.keys(this.rigs)) this.rigs[k].pivot.visible = (k === id);
    this.state.current = id;
    this.state.reloading = false;
    this.state.reloadT = 0;
    this.state.cooldown = 0.35;
    if (!silent) this.audio.swap();
  }

  next() {
    const keys = Object.keys(WEAPONS);
    const i = keys.indexOf(this.state.current);
    this.select(keys[(i + 1) % keys.length]);
  }

  get def() { return WEAPONS[this.state.current]; }
  get rig() { return this.rigs[this.state.current]; }

  startReload() {
    const s = this.state, def = this.def;
    if (s.reloading) return;
    if (s.ammo[def.id] >= def.mag) return;
    if (s.reserve[def.id] <= 0) return;
    s.reloading = true;
    s.reloadT = 0;
    s.reloadDur = def.reloadTime;
    this.audio.reload(def.id === 'sniper' ? 'bolt' : (def.id === 'shotgun' ? 'shotgun' : 'mag'));
  }

  _finishReload() {
    const s = this.state, def = this.def;
    const need = def.mag - s.ammo[def.id];
    const take = Math.min(need, s.reserve[def.id]);
    s.ammo[def.id] += take;
    s.reserve[def.id] -= take;
    s.reloading = false;
  }

  fire(enemies) {
    const s = this.state, def = this.def;
    if (s.reloading || s.cooldown > 0) return false;
    if (s.ammo[def.id] <= 0) {
      this.audio.dryFire();
      s.cooldown = 0.25;
      this.startReload();
      return false;
    }
    s.ammo[def.id]--;
    s.cooldown = 60 / def.rpm;
    this.audio.shot(def.sound);
    // view-model kick
    s.kickVel += def.recoil * 26;
    s.kickRot += def.recoil * 1.5;
    this.player.addRecoil(def.recoil * (1 - s.ads * 0.45), rand(-1, 1) * def.recoilY);
    const mzWorld = new THREE.Vector3();
    this.rigs[def.id].muzzle.getWorldPosition(mzWorld);
    // convert view-model muzzle into world space along the camera
    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);
    const camPos = this.camera.position.clone();
    // Rounds leave the barrel, not the eye. The view model is drawn in its own
    // scene that mirrors the camera, so a muzzle position in that scene is a
    // camera-space point: the camera's world matrix puts it in the world.
    let origin = camPos.clone();
    {
      const r0 = this.rigs[def.id];
      if (r0 && r0.muzzle) {
        const m = new THREE.Vector3();
        r0.muzzle.getWorldPosition(m);
        if (m.lengthSq() > 1e-6) origin = this.camera.localToWorld(m.clone());
      }
    }
    // Direction: from the muzzle to the point the crosshair is actually on. The
    // camera ray is traced first to find that distance, because aiming at a fixed
    // far point would put close-range holes off by the muzzle offset. This keeps
    // the hole on the crosshair at any range even though the barrel is canted.
    const preHit = this._raycast(camPos, camDir, def.range, enemies);
    const aimDist = preHit ? preHit.dist : def.range;
    const aimAt = camPos.clone().addScaledVector(camDir, aimDist);
    const baseDir = aimAt.clone().sub(origin).normalize();
    const spread = lerp(def.spread, def.adsSpread, s.ads) * (this.player.sprinting ? 2.2 : 1);
    const hits = [];
    for (let p = 0; p < def.pellets; p++) {
      const dir = baseDir.clone();
      dir.x += rand(-spread, spread); dir.y += rand(-spread, spread); dir.z += rand(-spread, spread);
      dir.normalize();
      const hit = this._raycast(origin, dir, def.range, enemies);
      if (hit) hits.push(hit);
      if (p === 0 || def.pellets > 1) {
        const end = hit ? hit.point : origin.clone().addScaledVector(dir, def.range * 0.6);
        this.fx.tracer(origin.clone().addScaledVector(camDir, 0.5).add(new THREE.Vector3(0.14, -0.12, 0)), end);
      }
    }
    // muzzle flash in the view-model scene
    const rig = this.rigs[def.id];
    this.fx.muzzleFlash(rig.base, rig.muzzle.position.clone());
    if (def.id === 'shotgun') s.pumpT = 0.35;
    if (def.id === 'sniper') s.boltT = 0.55;
    if (s.ammo[def.id] === 0) this.startReload();
    return hits;
  }

  _raycast(origin, dir, range, enemies) {
    let best = null;
    // enemies
    if (enemies) {
      const hit = enemies.raycast(origin, dir, range);
      if (hit) best = hit;
    }
    // world
    const wd = this.world.collider.raycastY(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, best ? best.dist : range);
    if (wd < (best ? best.dist : range)) {
      const point = origin.clone().addScaledVector(dir, wd);
      const normal = dir.clone().negate();
      normal.y = Math.abs(normal.y) * 0.3 + 0.1;
      normal.normalize();
      best = { point, normal, dist: wd, type: 'world', kind: 'concrete' };
    }
    if (best) {
      const isFlesh = best.type === 'enemy';
      this.fx.impact(best.point, best.normal || dir.clone().negate(), isFlesh ? 'flesh' : best.kind || 'concrete', isFlesh);
      this.audio.impact(isFlesh ? (best.head ? 'head' : 'flesh') : (best.kind || 'concrete'));
    }
    return best;
  }

  update(dt, input, enemies) {
    this._updateLegs();
    if (!this.enabled) return;
    const s = this.state, def = this.def;
    s.cooldown = Math.max(0, s.cooldown - dt);

    // aiming
    s.adsTarget = (input.aim && !this.player.sprinting) ? 1 : 0;
    s.ads = damp(s.ads, s.adsTarget, 12, dt);

    // reload progress
    if (s.reloading) {
      s.reloadT += dt;
      if (s.reloadT >= s.reloadDur) this._finishReload();
    }

    // firing
    if (input.fire && !this.player.dead) {
      if (def.auto || s.cooldown <= 0) {
        if (def.auto) this.fire(enemies);
        else if (!input._fireLatch) { this.fire(enemies); input._fireLatch = true; }
      }
    }
    if (!input.fire) input._fireLatch = false;

    if (input.reload && !s.reloading) this.startReload();
    if (input.swap && !s.reloading) { this.next(); input.swap = false; }

    // ---------- view model pose ----------
    const rig = this.rigs[s.current];
    if (!rig) return;
    const p = this.player;
    // sway from look velocity + movement
    const lookVX = clamp((p.yaw - (this._lastYaw ?? p.yaw)) / Math.max(dt, 0.001), -3, 3);
    const lookVY = clamp((p.pitch - (this._lastPitch ?? p.pitch)) / Math.max(dt, 0.001), -3, 3);
    this._lastYaw = p.yaw; this._lastPitch = p.pitch;
    s.swayX = damp(s.swayX, clamp(lookVX * 0.02, -0.05, 0.05), 8, dt);
    s.swayY = damp(s.swayY, clamp(lookVY * 0.02, -0.05, 0.05), 8, dt);

    const planar = Math.hypot(p.vel.x, p.vel.z);
    s.bob += dt * (p.sprinting ? 12 : 8) * Math.min(planar / 5, 1.4);
    const bobX = Math.sin(s.bob) * 0.008 * Math.min(planar / 6, 1);
    const bobY = Math.abs(Math.cos(s.bob)) * 0.008 * Math.min(planar / 6, 1);

    // spring for kick
    s.kickVel -= s.kick * 130 * dt;
    s.kickVel *= Math.exp(-9 * dt);
    s.kick += s.kickVel * dt;
    s.kickRot = damp(s.kickRot, 0, 10, dt);

    const hip = def.raw
      ? { pos: new THREE.Vector3(0.160, -0.240, -0.62), rot: new THREE.Euler(0.010, 0.000, 0) }
      : {
        pos: new THREE.Vector3(0.145, -0.232, -0.58),
        rot: new THREE.Euler(0.010, 0.000, 0.000),
      };
    const ads = {
      // eye sits just over the receiver so the iron sights line up on the crosshair
      pos: new THREE.Vector3(0.0, -0.072, -0.50),
      rot: new THREE.Euler(0.0, 0.012, 0.0),
    };
    if (def.id === 'sniper') {
      hip.pos.set(0.185, -0.155, -0.53);
      ads.pos.set(0.006, 0.010, -0.60);
    }
    if (def.id === 'shotgun') {
      // the shotgun model is long: at the shared hip height its receiver and
      // stock sat below the bottom edge and only the barrel was on screen
      hip.pos.set(0.085, -0.115, -0.70);
      ads.pos.set(0.006, 0.012, -0.58);
    }
    // aim pose anchored to the modelled iron sights. The view model shrinks to
    // 0.6 at full aim and the eye sits EYE metres behind the notch, so the rear
    // of the gun falls behind the view-model near plane instead of filling the
    // frame as a plank.
    const aimK = 1 - 0.25 * s.ads;   // 0.75 at full aim: reads as a rifle, still clipped behind the near plane
    if (rig.sight && !def.scope) {
      const EYE = 0.250;
      ads.pos.set(-aimK * rig.sight.x, -aimK * rig.sight.y, -EYE - aimK * rig.sight.zNotch);
      ads.rot.set(0, 0, 0);
    }
    // keep the gun inside the frame on tall phone screens (narrow aspect)
    {
      const halfW = Math.abs(hip.pos.z) * Math.tan((this.vmCam.fov * Math.PI / 180) / 2) * this.vmCam.aspect;
      const maxX = Math.max(0.030, halfW - 0.042);
      if (hip.pos.x > maxX) hip.pos.x = maxX;
    }
    // reload dip
    const reloadK = s.reloading ? Math.sin(clamp(s.reloadT / s.reloadDur, 0, 1) * Math.PI) : 0;
    const pos = hip.pos.clone().lerp(ads.pos, s.ads);
    const rot = new THREE.Euler(
      lerp(hip.rot.x, ads.rot.x, s.ads) + s.kickRot * 0.35 + s.swayY,
      lerp(hip.rot.y, ads.rot.y, s.ads) + s.swayX,
      lerp(hip.rot.z, ads.rot.z, s.ads) + reloadK * 0.5,
    );
    pos.y -= reloadK * 0.13;
    // looking steeply down: swing the rifle and arms out to the lower right so
    // the legs and boots are what fills the frame
    const lookDownK = clamp((-this.player.pitch - 0.80) / 0.55, 0, 1);
    pos.x += lookDownK * 0.26;
    pos.y -= lookDownK * 0.34;
    pos.z += lookDownK * 0.10;
    rot.x += lookDownK * 0.55;
    rot.z -= lookDownK * 0.55;
    rot.y -= lookDownK * 0.20;
    pos.x += bobX; pos.y += bobY;
    pos.z += s.kick * 0.9;
    // The gun sits low and to the right of the eye, so a barrel held parallel to
    // the view axis reads as pointing up and to the left of the crosshair. Swing
    // it back onto the aim ray at CONVERGE metres; the shot itself is always the
    // camera ray, so this is what makes barrel and rounds agree. Fade it out at
    // full aim so the sights stay true when looking down them.
    // The model is normalised at load so its barrel already lies along -Z, which
    // is the camera's forward axis. So the pose is a plain rotation with zero
    // roll: the weapon's up stays the camera's up and it can never lie on its
    // side. A small inward yaw swings the muzzle onto the crosshair.
    // Pose is NOT aligned to the aim ray any more: a real first-person weapon is
    // held parallel to the view axis with a small inward cant, and the round -
    // not the barrel - goes to the crosshair. 2.5 degrees in, 0.6 up, no roll.
    rot.y += 0.044 * (1 - s.ads);
    rot.x += 0.010 * (1 - s.ads);
    rot.z = 0;
    rig.pivot.position.copy(pos);
    rig.pivot.rotation.copy(rot);
    if (rig.aimDebug) {
      rig.aimDebug.barrel = bDir.toArray().map(v => +v.toFixed(3));
      rig.aimDebug.ray = rayPt.toArray().map(v => +v.toFixed(3));
      rig.aimDebug.fixK = +fixK.toFixed(2);
    }
    // a phone held upright has a narrow view: the rifle was eating the street
    const narrow = this.vmCam.aspect < 0.75;
    rig.pivot.scale.setScalar(aimK * (narrow ? 0.78 : 0.88));
    // view-model near plane: at full aim everything closer than ~24 cm is clipped
    // away, which removes the rear of the receiver from the sight picture
    const nearWant = lerp(0.012, 0.235, s.ads);
    if (Math.abs(this.vmCam.near - nearWant) > 0.0005) {
      this.vmCam.near = nearWant;
      this.vmCam.updateProjectionMatrix();
    }
    // ADS: the butt stock drops out of the sight picture (it is behind the eye)
    if (rig.hideOnAds) {
      const hide = s.ads > 0.55;
      for (const m of rig.hideOnAds) if (m.visible === hide) m.visible = !hide;
    }
    // ADS: pull the arms in tight so only hands and a short forearm show
    if (rig.arms) {
      const k = 1 - 0.52 * s.ads;
      rig.arms.position.y = -0.105 * s.ads;
      for (const a of rig.arms.children) if (a.userData.inner) a.userData.inner.scale.setScalar(k);
    }
    // pump / bolt animation
    if (s.pumpT > 0) {
      s.pumpT = Math.max(0, s.pumpT - dt);
      rig.holder.position.z = Math.sin((1 - s.pumpT / 0.35) * Math.PI) * 0.05;
      rig.holder.rotation.x = Math.sin((1 - s.pumpT / 0.35) * Math.PI) * 0.06;
    } else { rig.holder.position.z = damp(rig.holder.position.z, 0, 12, dt); rig.holder.rotation.x = damp(rig.holder.rotation.x, 0, 12, dt); }
    if (s.boltT > 0) {
      s.boltT = Math.max(0, s.boltT - dt);
      const k = 1 - s.boltT / 0.55;
      rig.holder.rotation.z = Math.sin(k * Math.PI) * -0.10;
    } else rig.holder.rotation.z = damp(rig.holder.rotation.z, 0, 10, dt);

    // fov: ads zoom
    const baseFov = this.baseFov || 85;
    const targetFov = lerp(baseFov, def.adsFov, s.ads);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = damp(this.camera.fov, targetFov, 14, dt);
      this.camera.updateProjectionMatrix();
    }
    this.vmCam.fov = lerp(55, def.scope ? 34 : 46, s.ads);
    this.vmCam.updateProjectionMatrix();
    // hide weapon entirely when fully scoped
    rig.pivot.visible = !(def.scope && s.ads > 0.92);
  }

  resize(aspect) {
    this.vmCam.aspect = aspect;
    this.vmCam.updateProjectionMatrix();
  }

  render(renderer) {
    renderer.clearDepth();
    renderer.render(this.scene, this.vmCam);
  }

  hudAmmo() {
    const s = this.state, d = this.def;
    return { mag: s.ammo[d.id], reserve: s.reserve[d.id], name: d.name, reloading: s.reloading };
  }
}
