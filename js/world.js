// NIGHTFALL — world: dead city, sky, lights, props
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Collider, NavGrid, rand, randInt, pick, clamp, lerp, mulberry32 } from './utils.js';
import { facadeMaterial, glowTexture, smokeTexture, signTexture } from './textures.js';

export const CITY = {
  blocks: 6,          // blocks per axis
  block: 54,          // block size (m)
  street: 17,         // street width (m)
  get pitch() { return this.block + this.street; },
  get span() { return this.blocks * this.pitch; },
  get half() { return this.span / 2; }
};

function boxGeo(w, h, d, tileW = 12, tileH = 12) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const scales = [
    [d / tileW, h / tileH], [d / tileW, h / tileH],
    [w / tileW, d / tileH], [w / tileW, d / tileH],
    [w / tileW, h / tileH], [w / tileW, h / tileH],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = scales[f];
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
  return g;
}

export class World {
  constructor(renderer, scene, quality = 'med') {
    this.renderer = renderer;
    this.scene = scene;
    this.quality = quality;
    this.collider = new Collider();
    this.lights = [];
    this.fires = [];
    this.time = 0;
    this.rng = mulberry32(20261230);
    this.streetLights = [];
    this.root = new THREE.Group();
    scene.add(this.root);

    const S = CITY.span;
    this.nav = new NavGrid(-CITY.half - 10, -CITY.half - 10, CITY.half + 10, CITY.half + 10, 2.0);
  }

  async build(onProgress = () => {}) {
    const steps = [
      ['textures', () => this._materials()],
      ['sky', () => this._sky()],
      ['ground', () => this._ground()],
      ['buildings', () => this._buildings()],
      ['streets', () => this._streetProps()],
      ['atmosphere', () => this._atmosphere()],
    ];
    for (let i = 0; i < steps.length; i++) {
      onProgress(i / steps.length, steps[i][0]);
      await steps[i][1]();
    }
    onProgress(1, 'ready');
  }

  _materials() {
    const M = this.mats = {};
    M.glass = facadeMaterial('glass', { litChance: 0.4, emissive: 1.15, tile: 14 });
    M.glass2 = facadeMaterial('glass', { litChance: 0.28, emissive: 1.0, tile: 11, tint: '#1a222b' });
    M.office = facadeMaterial('office', { litChance: 0.38, emissive: 1.0, tile: 12 });
    M.office2 = facadeMaterial('office', { litChance: 0.3, emissive: 1.0, tile: 10, tint: '#6a6357' });
    M.brick = facadeMaterial('brick', { litChance: 0.42, emissive: 0.95, tile: 9 });
    M.panel = facadeMaterial('panel', { litChance: 0.34, emissive: 1.0, tile: 13 });
    M.dark = facadeMaterial('dark', { litChance: 0.2, emissive: 0.8, tile: 10 });

    const loader = new THREE.TextureLoader();
    const load = (u, rep = 1) => {
      const t = loader.load(u);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rep, rep);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    };
    const loadN = (u, rep = 1) => {
      const t = loader.load(u);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rep, rep);
      return t;
    };
    this.texRoadD = load('assets/tex/road_d.webp', 1);
    this.texRoadN = loadN('assets/tex/road_n.webp', 1);
    this.texRoadR = loadN('assets/tex/road_r.webp', 1);
    this.texWalkD = load('assets/tex/walk_d.webp', 1);
    this.texWalkN = loadN('assets/tex/walk_n.webp', 1);
    this.texBrickD = load('assets/tex/brick_d.webp', 1);
    this.texBrickN = loadN('assets/tex/brick_n.webp', 1);

    M.road = new THREE.MeshStandardMaterial({
      map: this.texRoadD, normalMap: this.texRoadN, roughnessMap: this.texRoadR,
      roughness: 0.92, metalness: 0.05, color: 0x9aa0a6,
    });
    M.road.userData.tile = 8;
    M.walk = new THREE.MeshStandardMaterial({
      map: this.texWalkD, normalMap: this.texWalkN, roughness: 0.9, metalness: 0.04, color: 0xb9bcc0,
    });
    M.walk.userData.tile = 6;
    M.curb = new THREE.MeshStandardMaterial({ color: 0x6b6f74, roughness: 0.95 });
    M.concrete = new THREE.MeshStandardMaterial({ color: 0x5c6065, roughness: 0.94, metalness: 0.02 });
    M.darkMetal = new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.55, metalness: 0.75 });
    M.metal = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.42, metalness: 0.85 });
    M.rubber = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.95 });
    M.paint = new THREE.MeshStandardMaterial({ color: 0xd8d8d0, roughness: 0.8 });
    M.paintY = new THREE.MeshStandardMaterial({ color: 0xd8b53a, roughness: 0.8 });
    M.lampOn = new THREE.MeshStandardMaterial({ color: 0xffe9c0, emissive: 0xffd9a0, emissiveIntensity: 3.2, roughness: 0.4 });
    M.redLight = new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff2a10, emissiveIntensity: 3.5 });
    M.greenLight = new THREE.MeshStandardMaterial({ color: 0x35ff7a, emissive: 0x20ff60, emissiveIntensity: 3.0 });
    M.foliage = new THREE.MeshStandardMaterial({ color: 0x2f4630, roughness: 0.9 });
    M.trunk = new THREE.MeshStandardMaterial({ color: 0x3a2f26, roughness: 0.95 });
    M.glassBroken = new THREE.MeshStandardMaterial({ color: 0x0a1016, roughness: 0.25, metalness: 0.6 });
  }

  async _sky() {
    const scene = this.scene;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const loader = new THREE.DataTextureLoader ? null : null;
    // RGBELoader is imported dynamically to keep initial parse small
    const { RGBELoader } = await import('three/addons/loaders/RGBELoader.js');
    const rgbe = new RGBELoader();
    const hdr = await rgbe.loadAsync('assets/hdr/sky.hdr');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = hdr;
    scene.backgroundIntensity = 0.42;
    const env = pmrem.fromEquirectangular(hdr);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.7;
    this.envMap = env.texture;
    hdr.dispose();
    pmrem.dispose();

    scene.fog = new THREE.FogExp2(0x161a21, 0.0072);

    // sun — low dusk light
    const sun = new THREE.DirectionalLight(0xff9a52, 1.7);
    sun.position.set(-140, 90, 120);
    sun.castShadow = this.quality !== 'low';
    const sc = sun.shadow;
    sc.mapSize.set(this.quality === 'high' ? 2048 : 1024, this.quality === 'high' ? 2048 : 1024);
    sc.camera.near = 1; sc.camera.far = 420;
    const d = 120;
    sc.camera.left = -d; sc.camera.right = d; sc.camera.top = d; sc.camera.bottom = -d;
    sc.bias = -0.0006;
    sc.normalBias = 0.04;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;

    const hemi = new THREE.HemisphereLight(0x6f8fb0, 0x1d1814, 0.42);
    scene.add(hemi);
    this.hemi = hemi;

    // cold fill from the opposite side
    const fill = new THREE.DirectionalLight(0x6f8fb5, 0.35);
    fill.position.set(120, 60, -140);
    scene.add(fill);
    this.fill = fill;
  }

  _ground() {
    const S = CITY.span + 260;
    const g = new THREE.PlaneGeometry(S, S, 1, 1);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    const rep = S / 8;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rep, uv.getY(i) * rep);
    const mat = this.mats.road.clone();
    mat.map = this.texRoadD.clone(); mat.map.needsUpdate = true;
    mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping; mat.map.repeat.set(rep, rep);
    mat.normalMap = this.texRoadN.clone(); mat.normalMap.repeat.set(rep, rep); mat.normalMap.needsUpdate = true;
    mat.roughnessMap = this.texRoadR.clone(); mat.roughnessMap.repeat.set(rep, rep); mat.roughnessMap.needsUpdate = true;
    const ground = new THREE.Mesh(g, mat);
    ground.receiveShadow = true;
    this.root.add(ground);
    this.ground = ground;
  }

  _buildings() {
    const rnd = this.rng;
    const buckets = {};
    const push = (key, geo) => { (buckets[key] = buckets[key] || []).push(geo); };
    const SIDE = 0.14; // sidewalk height

    const blockList = [];
    for (let i = 0; i < CITY.blocks; i++) {
      for (let j = 0; j < CITY.blocks; j++) {
        const minX = -CITY.half + i * CITY.pitch + CITY.street / 2;
        const minZ = -CITY.half + j * CITY.pitch + CITY.street / 2;
        blockList.push({ i, j, minX, minZ, maxX: minX + CITY.block, maxZ: minZ + CITY.block });
      }
    }
    this.blocks = blockList;
    const park = blockList.find((b) => b.i === 2 && b.j === 3) || blockList[0];
    this.park = park;

    for (const bl of blockList) {
      // sidewalk slab
      const w = bl.maxX - bl.minX + 3.2, d = bl.maxZ - bl.minZ + 3.2;
      const slab = boxGeo(w, SIDE, d, 6, 6);
      slab.translate((bl.minX + bl.maxX) / 2, SIDE / 2, (bl.minZ + bl.maxZ) / 2);
      push('walk', slab);

      if (bl === park) continue;

      const cx = (bl.minX + bl.maxX) / 2, cz = (bl.minZ + bl.maxZ) / 2;
      const distC = Math.hypot(cx, cz) / CITY.half; // 0 centre → 1 edge
      const lots = this._splitLots(bl, rnd);

      for (const lot of lots) {
        const inset = rand(0.6, 2.2);
        const bx0 = lot.minX + inset, bx1 = lot.maxX - inset;
        const bz0 = lot.minZ + inset, bz1 = lot.maxZ - inset;
        const bw = bx1 - bx0, bd = bz1 - bz0;
        if (bw < 5 || bd < 5) continue;
        const lcx = (bx0 + bx1) / 2, lcz = (bz0 + bz1) / 2;
        const dl = Math.hypot(lcx, lcz) / CITY.half;
        let hMax = lerp(150, 26, clamp(dl * 1.15, 0, 1));
        let hMin = lerp(48, 10, clamp(dl * 1.2, 0, 1));
        let h = rand(hMin, hMax);
        if (rnd() < 0.14) h *= rand(0.45, 0.7);
        h = Math.max(9, h);

        let key;
        if (h > 62) key = rnd() < 0.5 ? 'glass' : 'glass2';
        else if (h > 30) key = rnd() < 0.45 ? 'office' : (rnd() < 0.5 ? 'office2' : 'panel');
        else key = rnd() < 0.62 ? 'brick' : (rnd() < 0.5 ? 'panel' : 'dark');
        const mat = this.mats[key];
        const tile = mat.userData.tile || 12;

        // main volume (possibly stepped)
        const steps = h > 60 && rnd() < 0.55 ? 2 : 1;
        let yBase = SIDE, remaining = h;
        let w0 = bw, d0 = bd, x0 = bx0, z0 = bz0;
        for (let s = 0; s < steps; s++) {
          const frac = s === 0 ? (steps === 2 ? rand(0.55, 0.72) : 1) : 1;
          const hh = remaining * frac;
          const g = boxGeo(w0, hh, d0, tile, tile);
          g.translate(x0 + w0 / 2, yBase + hh / 2, z0 + d0 / 2);
          push(key, g);
          yBase += hh; remaining -= hh;
          const shrinkX = w0 * rand(0.1, 0.22), shrinkZ = d0 * rand(0.1, 0.22);
          x0 += shrinkX; z0 += shrinkZ; w0 -= shrinkX * 2; d0 -= shrinkZ * 2;
        }

        // parapet
        const pg = new THREE.BoxGeometry(bw + 0.5, 0.9, bd + 0.5);
        pg.translate(bx0 + bw / 2, SIDE + h - 0.2, bz0 + bd / 2);
        push('concrete', pg);

        // rooftop clutter
        if (bw > 10 && bd > 10) {
          const nAc = randInt(1, 3);
          for (let a = 0; a < nAc; a++) {
            const aw = rand(1.6, 3.4), ad = rand(1.6, 3.2), ah = rand(0.8, 1.6);
            const ag = new THREE.BoxGeometry(aw, ah, ad);
            ag.translate(bx0 + rand(2, bw - 2), SIDE + h + ah / 2, bz0 + rand(2, bd - 2));
            push('metal', ag);
          }
          if (h < 45 && rnd() < 0.5) {
            // wooden water tower
            const tx = bx0 + bw * rand(0.25, 0.75), tz = bz0 + bd * rand(0.25, 0.75);
            const th = rand(3.4, 5.2), tr = rand(1.3, 2.0);
            const tank = new THREE.CylinderGeometry(tr, tr * 1.05, th, 10, 1);
            tank.translate(tx, SIDE + h + 1.4 + th / 2, tz);
            push('trunk', tank);
            const cone = new THREE.ConeGeometry(tr * 1.1, 1.1, 10);
            cone.translate(tx, SIDE + h + 1.4 + th + 0.5, tz);
            push('trunk', cone);
            for (let l = 0; l < 4; l++) {
              const ang = (l / 4) * Math.PI * 2;
              const leg = new THREE.BoxGeometry(0.14, 1.5, 0.14);
              leg.translate(tx + Math.cos(ang) * tr * 0.7, SIDE + h + 0.75, tz + Math.sin(ang) * tr * 0.7);
              push('darkMetal', leg);
            }
          }
          if (h > 40 && rnd() < 0.55) {
            const ah = rand(4, 12);
            const ant = new THREE.CylinderGeometry(0.07, 0.12, ah, 5);
            ant.translate(bx0 + bw / 2, SIDE + h + ah / 2, bz0 + bd / 2);
            push('metal', ant);
          }
        }

        this.collider.add(bx0, bz0, bx1, bz1, 0, SIDE + h);
        this.nav.blockBox(bx0, bz0, bx1, bz1, 0.7);
      }
    }

    for (const key of Object.keys(buckets)) {
      const geo = mergeGeometries(buckets[key], false);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.mats[key]);
      mesh.castShadow = key !== 'walk';
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.root.add(mesh);
    }
  }

  _splitLots(bl, rnd) {
    const lots = [];
    const mode = rnd();
    if (mode < 0.3) { lots.push({ ...bl }); return lots; }
    const split = (r) => {
      const w = r.maxX - r.minX, d = r.maxZ - r.minZ;
      const vertical = w > d ? true : false;
      const t = rand(0.38, 0.62);
      if (vertical) {
        const m = r.minX + w * t;
        return [{ minX: r.minX, maxX: m, minZ: r.minZ, maxZ: r.maxZ }, { minX: m, maxX: r.maxX, minZ: r.minZ, maxZ: r.maxZ }];
      }
      const m = r.minZ + d * t;
      return [{ minX: r.minX, maxX: r.maxX, minZ: r.minZ, maxZ: m }, { minX: r.minX, maxX: r.maxX, minZ: m, maxZ: r.maxZ }];
    };
    let rects = [{ minX: bl.minX, maxX: bl.maxX, minZ: bl.minZ, maxZ: bl.maxZ }];
    const target = mode < 0.65 ? 2 : 3;
    while (rects.length < target) {
      const idx = randInt(0, rects.length - 1);
      const parts = split(rects[idx]);
      rects.splice(idx, 1, ...parts);
    }
    return rects;
  }

  _streetProps() {
    const buckets = {};
    const push = (k, g) => { (buckets[k] = buckets[k] || []).push(g); };
    const rnd = this.rng;
    const half = CITY.half;

    // ---- road markings: crosswalks + lane dashes ----
    const markGeo = [];
    for (let i = 0; i <= CITY.blocks; i++) {
      for (let j = 0; j <= CITY.blocks; j++) {
        const cx = -half + i * CITY.pitch;
        const cz = -half + j * CITY.pitch;
        // crosswalk stripes across each of the 4 approaches
        for (let k = 0; k < 7; k++) {
          const off = (k - 3) * 1.5;
          const s1 = new THREE.BoxGeometry(2.6, 0.02, 0.55);
          s1.translate(cx + off, 0.015, cz + CITY.street / 2 + 1.4);
          markGeo.push(s1);
          const s2 = s1.clone(); s2.translate(0, 0, -(CITY.street / 2 + 1.4) * 2); markGeo.push(s2);
          const s3 = new THREE.BoxGeometry(0.55, 0.02, 2.6);
          s3.translate(cx + CITY.street / 2 + 1.4, 0.015, cz + off);
          markGeo.push(s3);
          const s4 = s3.clone(); s4.translate(-(CITY.street / 2 + 1.4) * 2, 0, 0); markGeo.push(s4);
        }
      }
    }
    // lane dashes down the middle of every street
    for (let i = 0; i <= CITY.blocks; i++) {
      const c = -half + i * CITY.pitch;
      for (let s = -half; s < half; s += 7) {
        const g1 = new THREE.BoxGeometry(0.22, 0.02, 3.2);
        g1.translate(c, 0.015, s);
        markGeo.push(g1);
        const g2 = new THREE.BoxGeometry(3.2, 0.02, 0.22);
        g2.translate(s, 0.015, c);
        markGeo.push(g2);
      }
    }
    const mark = new THREE.Mesh(mergeGeometries(markGeo, false), this.mats.paint);
    mark.receiveShadow = true;
    this.root.add(mark);

    // ---- street lights ----
    const lampPositions = [];
    for (const bl of this.blocks) {
      const corners = [[bl.minX - 1.6, bl.minZ - 1.6], [bl.maxX + 1.6, bl.minZ - 1.6], [bl.minX - 1.6, bl.maxZ + 1.6], [bl.maxX + 1.6, bl.maxZ + 1.6]];
      for (const [x, z] of corners) {
        if (rnd() < 0.28) continue;
        const pole = new THREE.CylinderGeometry(0.1, 0.16, 7.4, 8);
        pole.translate(x, 3.7, z);
        push('darkMetal', pole);
        const arm = new THREE.BoxGeometry(1.9, 0.14, 0.14);
        arm.translate(x + 0.95, 7.3, z);
        push('darkMetal', arm);
        const head = new THREE.BoxGeometry(0.75, 0.16, 0.42);
        head.translate(x + 1.8, 7.2, z);
        push('lampOn', head);
        lampPositions.push([x + 1.8, 7.0, z]);
        this.collider.add(x - 0.22, z - 0.22, x + 0.22, z + 0.22, 0, 7.4);
      }
    }
    // a few real lights near the middle of the map
    lampPositions.sort((a, b) => (a[0] ** 2 + a[2] ** 2) - (b[0] ** 2 + b[2] ** 2));
    const nLights = this.quality === 'low' ? 3 : 7;
    for (let i = 0; i < Math.min(nLights, lampPositions.length); i++) {
      const [x, y, z] = lampPositions[i];
      const pl = new THREE.PointLight(0xffd9a0, 26, 26, 2);
      pl.position.set(x, y, z);
      this.root.add(pl);
      this.lights.push(pl);
    }

    // ---- traffic lights ----
    for (const bl of this.blocks) {
      if (rnd() < 0.55) continue;
      const x = bl.minX - 2.2, z = bl.minZ - 2.2;
      const pole = new THREE.CylinderGeometry(0.09, 0.11, 4.6, 6);
      pole.translate(x, 2.3, z); push('darkMetal', pole);
      const body = new THREE.BoxGeometry(0.34, 0.9, 0.3);
      body.translate(x, 4.2, z); push('darkMetal', body);
      const lamp = new THREE.SphereGeometry(0.11, 8, 6);
      lamp.translate(x, rnd() < 0.5 ? 4.45 : 3.95, z + 0.16);
      push(rnd() < 0.5 ? 'redLight' : 'greenLight', lamp);
      this.collider.add(x - 0.2, z - 0.2, x + 0.2, z + 0.2, 0, 4.6);
    }

    // ---- park ----
    if (this.park) {
      const p = this.park;
      for (let i = 0; i < 26; i++) {
        const x = rand(p.minX + 4, p.maxX - 4), z = rand(p.minZ + 4, p.maxZ - 4);
        const th = rand(3.4, 6.2);
        const trunk = new THREE.CylinderGeometry(0.22, 0.34, th, 6);
        trunk.translate(x, th / 2 + 0.14, z); push('trunk', trunk);
        for (let c = 0; c < 3; c++) {
          const r = rand(1.6, 2.6) - c * 0.35;
          const cone = new THREE.SphereGeometry(r, 7, 5);
          cone.scale(1, 0.8, 1);
          cone.translate(x + rand(-0.4, 0.4), th + 0.9 + c * 1.15, z + rand(-0.4, 0.4));
          push('foliage', cone);
        }
        this.collider.add(x - 0.4, z - 0.4, x + 0.4, z + 0.4, 0, th);
      }
      for (let i = 0; i < 10; i++) {
        const x = rand(p.minX + 5, p.maxX - 5), z = rand(p.minZ + 5, p.maxZ - 5);
        const seat = new THREE.BoxGeometry(2.0, 0.12, 0.5);
        seat.translate(x, 0.62, z); push('trunk', seat);
        const back = new THREE.BoxGeometry(2.0, 0.5, 0.1);
        back.translate(x, 0.92, z - 0.2); push('trunk', back);
      }
    }

    // ---- barricades, sandbags, dumpsters, hydrants, bins ----
    const props = [];
    for (let i = 0; i < 40; i++) {
      const ang = rand(0, Math.PI * 2), rad = rand(20, half - 12);
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      if (this.nav.isFree(x, z) === false) continue;
      const t = rnd();
      if (t < 0.32) {
        const g = new THREE.BoxGeometry(rand(2.0, 3.2), 1.05, 0.7);
        g.rotateY(rand(0, Math.PI));
        g.translate(x, 0.55, z);
        push('concrete', g);
        this.collider.add(x - 1.4, z - 0.6, x + 1.4, z + 0.6, 0, 1.05);
      } else if (t < 0.5) {
        for (let s = 0; s < 4; s++) {
          const g = new THREE.BoxGeometry(0.9, 0.34, 0.55);
          g.translate(x + rand(-1.6, 1.6), 0.17 + (s % 2) * 0.34, z + rand(-0.4, 0.4));
          push('trunk', g);
        }
      } else if (t < 0.68) {
        const g = new THREE.BoxGeometry(2.2, 1.4, 1.3);
        g.translate(x, 0.72, z); push('darkMetal', g);
        this.collider.add(x - 1.1, z - 0.7, x + 1.1, z + 0.7, 0, 1.4);
      } else if (t < 0.84) {
        const g = new THREE.CylinderGeometry(0.16, 0.18, 0.8, 7);
        g.translate(x, 0.4, z); push('redLight', g);
      } else {
        const g = new THREE.CylinderGeometry(0.34, 0.3, 1.0, 8);
        g.translate(x, 0.5, z); push('darkMetal', g);
      }
    }

    // ---- burning barrels with fire + smoke ----
    const fireTex = glowTexture();
    const smokeTex = smokeTexture();
    for (let i = 0; i < 9; i++) {
      const ang = rand(0, Math.PI * 2), rad = rand(28, half - 16);
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      if (!this.nav.isFree(x, z)) continue;
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.38, 1.1, 10), this.mats.darkMetal);
      barrel.position.set(x, 0.55, z);
      barrel.castShadow = true;
      this.root.add(barrel);
      const fireMat = new THREE.SpriteMaterial({ map: fireTex, color: 0xffb060, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
      const fire = new THREE.Sprite(fireMat);
      fire.position.set(x, 1.5, z);
      fire.scale.set(1.15, 1.9, 1);
      this.root.add(fire);
      const light = new THREE.PointLight(0xff8a30, 18, 20, 2);
      light.position.set(x, 1.8, z);
      this.root.add(light);
      // smoke plume
      const smokes = [];
      for (let s = 0; s < 5; s++) {
        const sm = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color: 0x555a60, transparent: true, opacity: 0.0, depthWrite: false }));
        sm.position.set(x, 2 + s, z);
        this.root.add(sm);
        smokes.push({ sprite: sm, phase: s / 5 });
      }
      this.fires.push({ fire, light, smokes, x, z, seed: rand(0, 10) });
      this.collider.add(x - 0.5, z - 0.5, x + 0.5, z + 0.5, 0, 1.1);
    }

    // merge the prop buckets
    for (const key of Object.keys(buckets)) {
      const geo = mergeGeometries(buckets[key], false);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.mats[key]);
      mesh.castShadow = key !== 'foliage';
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
  }

  _atmosphere() {
    // floating dust / ash
    const N = this.quality === 'low' ? 400 : 1400;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = rand(-CITY.half, CITY.half);
      pos[i * 3 + 1] = rand(0.4, 40);
      pos[i * 3 + 2] = rand(-CITY.half, CITY.half);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: 0xcfd6de, size: 0.09, sizeAttenuation: true, transparent: true, opacity: 0.5, depthWrite: false });
    this.dust = new THREE.Points(g, m);
    this.root.add(this.dust);

    // distant smoke columns
    const smokeTex = smokeTexture();
    this.plumes = [];
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + rand(-0.3, 0.3);
      const rad = CITY.half * rand(0.9, 1.5);
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      for (let s = 0; s < 7; s++) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color: 0x3d434b, transparent: true, opacity: 0.22, depthWrite: false }));
        const sc = 16 + s * 9;
        sp.scale.set(sc, sc, 1);
        sp.position.set(x, 26 + s * 13, z);
        this.root.add(sp);
        this.plumes.push({ sp, base: x, z, s, drift: rand(0.2, 0.6) });
      }
    }
  }

  // called when the player moves — keeps shadows & fog centred
  update(dt, playerPos, time) {
    this.time = time;
    if (this.sun) {
      this.sun.target.position.set(playerPos.x, 0, playerPos.z);
      this.sun.position.set(playerPos.x - 140, 90, playerPos.z + 120);
      this.sun.target.updateMatrixWorld();
    }
    for (const f of this.fires) {
      const fl = 0.75 + Math.sin(time * 9 + f.seed) * 0.12 + Math.sin(time * 21 + f.seed * 2) * 0.08;
      f.fire.scale.set(1.05 * fl, 1.8 * fl, 1);
      f.light.intensity = 15 * fl + rand(0, 3);
      for (const s of f.smokes) {
        s.phase += dt * 0.11;
        if (s.phase > 1) s.phase -= 1;
        const p = s.phase;
        s.sprite.position.set(f.x + p * 2.2, 1.6 + p * 9, f.z + Math.sin(p * 4) * 0.6);
        const sc = 1.6 + p * 5.5;
        s.sprite.scale.set(sc, sc, 1);
        s.sprite.material.opacity = 0.30 * (1 - p);
      }
    }
    for (const p of this.plumes) {
      p.sp.position.x = p.base + Math.sin(time * 0.1 + p.s) * 6 + time * p.drift * 0.4;
    }
    if (this.dust) {
      const arr = this.dust.geometry.attributes.position.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] -= dt * 0.6;
        arr[i] += Math.sin(time + i) * dt * 0.3;
        if (arr[i + 1] < 0.2) arr[i + 1] = 40;
      }
      this.dust.geometry.attributes.position.needsUpdate = true;
    }
  }

  // flat-ground height (sidewalks are 0.14)
  groundHeightAt(x, z) {
    for (const bl of this.blocks) {
      if (x > bl.minX - 1.6 && x < bl.maxX + 1.6 && z > bl.minZ - 1.6 && z < bl.maxZ + 1.6) return 0.14;
    }
    return 0;
  }
}
