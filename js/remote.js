// NIGHTFALL — remote players: a real character, a name tag, and walk/run/idle
// driven by how fast the peer is actually moving.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';

const WANT = { idle: 'Idle', walk: 'Walk', run: 'Run', shoot: 'Gun_Shoot' };

function tagTexture(name) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = 'rgba(6,9,13,0.62)';
  g.fillRect(0, 44, 256, 20);
  g.font = 'bold 26px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ff8a1f';
  g.fillText(String(name || 'PLAYER').slice(0, 14).toUpperCase(), 128, 22);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Remotes {
  constructor(scene) {
    this.scene = scene;
    this.loader = new GLTFLoader();
    this.proto = null;
    this.clips = {};
    this.list = new Map();
    this.root = new THREE.Group();
    this.root.name = 'remotes';
    scene.add(this.root);
  }

  async load() {
    const g = await this.loader.loadAsync('assets/models/player_swat.glb');
    // Box3.setFromObject on a skinned rig before its matrices are updated
    // reports a bogus ~63 unit height, which scaled every remote player down to
    // 5 cm and made them invisible. Measure the real geometry instead.
    g.scene.updateMatrixWorld(true);
    const mn = new THREE.Vector3(1e9, 1e9, 1e9);
    const mx = new THREE.Vector3(-1e9, -1e9, -1e9);
    g.scene.traverse((m) => {
      if (!m.isMesh || !m.geometry) return;
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox;
      if (!b) return;
      for (const v of [b.min, b.max]) {
        const w = v.clone().applyMatrix4(m.matrixWorld);
        mn.min(w); mx.max(w);
      }
    });
    const height = mx.y - mn.y;
    this.proto = g;
    this.scale = height > 0.4 ? 1.8 / height : 1;
    for (const c of g.animations) {
      const n = (c.name || '').split('|').pop();
      if (WANT[n]) this.clips[WANT[n]] = c;
    }
    return this;
  }

  add(peer) {
    if (this.list.has(peer.id)) { const e = this.list.get(peer.id); e.name = peer.name; return e; }
    if (!this.proto) return null;
    const root = skClone(this.proto.scene);
    root.scale.setScalar(this.scale);
    const mixer = new THREE.AnimationMixer(root);
    const actions = {};
    for (const k of Object.keys(this.clips)) {
      const a = mixer.clipAction(this.clips[k]);
      a.enabled = true;
      a.setLoop(THREE.LoopRepeat, Infinity);
      actions[k] = a;
    }
    if (actions.idle) actions.idle.play();
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTexture(peer.name), transparent: true, depthTest: false }));
    tag.scale.set(1.5, 0.38, 1);
    tag.position.set(0, 2.02, 0);
    root.add(tag);
    this.root.add(root);
    const e = {
      id: peer.id, name: peer.name, root, mixer, actions, current: 'idle',
      target: new THREE.Vector3(), pos: new THREE.Vector3(), yaw: 0, targetYaw: 0, speed: 0, last: 0, tag,
    };
    this.list.set(peer.id, e);
    return e;
  }

  remove(id) {
    const e = this.list.get(id);
    if (!e) return;
    this.root.remove(e.root);
    e.mixer.stopAllAction();
    this.list.delete(id);
  }

  clear() { for (const id of [...this.list.keys()]) this.remove(id); }

  applyState(id, s) {
    const e = this.list.get(id);
    if (!e) return;
    e.target.set(s.x, s.y, s.z);
    e.targetYaw = s.yaw;
    e.speed = s.mv || 0;
    if (!e.last) { e.pos.copy(e.target); e.root.position.copy(e.pos); }
    e.last = performance.now();
  }

  update(dt) {
    const now = performance.now();
    for (const e of this.list.values()) {
      // a peer that stops sending (tab backgrounded, phone locked, walking off)
      // must not keep gliding on its last speed forever
      if (e.last && now - e.last > 600) e.speed = 0;
      // a peer that jumps more than eight metres in one step teleported (spawn or
    // respawn); gliding them across the map looks like a ghost
    if (e.pos.distanceTo(e.target) > 8) e.pos.copy(e.target);
    e.pos.lerp(e.target, Math.min(1, dt * 12));
      e.root.position.copy(e.pos);
      let d = e.targetYaw - e.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      e.yaw += d * Math.min(1, dt * 10);
      e.root.rotation.y = e.yaw;
      // walk is 4.7 m/s and sprint 7.6 m/s in player.js: 3.2 put every walk in
      // the run clip, so a walking friend sprinted on the other screen
      const want = e.speed > 6.0 ? 'run' : e.speed > 0.4 ? 'walk' : 'idle';
      if (want !== e.current) {
        const prev = e.actions[e.current];
        const next = e.actions[want];
        if (next) {
          next.reset().play();
          if (prev) prev.crossFadeTo(next, 0.18, false);
        }
        e.current = want;
      }
      const act = e.actions[e.current];
      if (act) {
        const base = e.current === 'run' ? 7.6 : e.current === 'walk' ? 4.7 : 1;
        act.timeScale = e.current === 'idle' ? 1 : Math.max(0.6, Math.min(1.6, e.speed / base));
      }
      e.mixer.update(dt);
    }
  }
}
