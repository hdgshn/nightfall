// NIGHTFALL — world: dead city, sky, lights, props
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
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
    this.lampLights = [];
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
    M.glass = facadeMaterial('glass', { litChance: 0.44, emissive: 2.3, tile: 14 });
    M.glass2 = facadeMaterial('glass', { litChance: 0.28, emissive: 1.0, tile: 11, tint: '#1a222b' });
    M.office = facadeMaterial('office', { litChance: 0.4, emissive: 2.0, tile: 12 });
    M.office2 = facadeMaterial('office', { litChance: 0.3, emissive: 1.0, tile: 10, tint: '#6a6357' });
    M.brick = facadeMaterial('brick', { litChance: 0.46, emissive: 2.1, tile: 9 });
    M.panel = facadeMaterial('panel', { litChance: 0.3, emissive: 1.7, tile: 13 });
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
    M.paint = new THREE.MeshStandardMaterial({ color: 0x8f8f88, roughness: 0.92 });
    M.paintY = new THREE.MeshStandardMaterial({ color: 0xd8b53a, roughness: 0.8 });
    M.lampOn = new THREE.MeshStandardMaterial({ color: 0xfff0cf, emissive: 0xffd9a0, emissiveIntensity: 5.5, roughness: 0.4 });
    M.redLight = new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff2a10, emissiveIntensity: 3.5 });
    M.greenLight = new THREE.MeshStandardMaterial({ color: 0x35ff7a, emissive: 0x20ff60, emissiveIntensity: 3.0 });
    M.foliage = new THREE.MeshStandardMaterial({ color: 0x2f4630, roughness: 0.9 });
    M.trunk = new THREE.MeshStandardMaterial({ color: 0x3a2f26, roughness: 0.95 });
    M.glassBroken = new THREE.MeshStandardMaterial({ color: 0x0a1016, roughness: 0.25, metalness: 0.6 });
    M.carPaint = new THREE.MeshStandardMaterial({ color: 0x5d2a24, roughness: 0.45, metalness: 0.55 });
    M.burnt = new THREE.MeshStandardMaterial({ color: 0x1a1917, roughness: 0.96, metalness: 0.15 });
    M.puddle = new THREE.MeshStandardMaterial({ color: 0x0d141c, roughness: 0.3, metalness: 0.35, transparent: true, opacity: 0.55, depthWrite: false });
    M.patch = new THREE.MeshStandardMaterial({ color: 0x2a2b2d, roughness: 0.95 });
    M.awning = new THREE.MeshStandardMaterial({ color: 0x3a1c18, roughness: 0.9 });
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
    scene.backgroundIntensity = 0.30;
    const env = pmrem.fromEquirectangular(hdr);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.55;
    this.envMap = env.texture;
    hdr.dispose();
    pmrem.dispose();

    scene.fog = new THREE.FogExp2(0x0d1219, 0.0072);

    // sun — low dusk light
    const sun = new THREE.DirectionalLight(0xffb072, 2.75);
    sun.position.set(138, 104, 168);
    sun.castShadow = this.quality !== 'low';
    const sc = sun.shadow;
    const smallMap = this.quality !== 'high';
    sc.mapSize.set(this.quality === 'high' ? 2048 : smallMap ? 512 : 1024, this.quality === 'high' ? 2048 : smallMap ? 512 : 1024);
    sc.camera.near = 1; sc.camera.far = 420;
    // tight box: the sun follows the player (see update()), so a wide box only
    // buys blocky texels. 512 texels across 80 units is 0.16 m per texel; the
    // old 200-unit box was 0.39 m and turned the car's shadow into a slab.
    const d = this.quality === 'low' ? 26 : this.quality === 'high' ? 64 : 40;
    sc.camera.left = -d; sc.camera.right = d; sc.camera.top = d; sc.camera.bottom = -d;
    sc.bias = -0.0006;
    sc.normalBias = 0.04;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;

    const hemi = new THREE.HemisphereLight(0x33506f, 0x0f0c09, 0.17);
    scene.add(hemi);
    this.hemi = hemi;

    // cold fill from the opposite side
    const fill = new THREE.DirectionalLight(0x5b7ba8, 0.12);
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
    // the plane's UVs are already scaled by `rep`; repeating the texture again here
    // multiplied the tiling twice (~7500x) and the road sampled as flat grey
    const mat = this.mats.road.clone();
    mat.map = this.texRoadD.clone(); mat.map.needsUpdate = true;
    mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping; mat.map.repeat.set(1, 1);
    mat.normalMap = this.texRoadN.clone(); mat.normalMap.wrapS = mat.normalMap.wrapT = THREE.RepeatWrapping;
    mat.normalMap.repeat.set(1, 1); mat.normalMap.needsUpdate = true;
    mat.roughnessMap = this.texRoadR.clone(); mat.roughnessMap.wrapS = mat.roughnessMap.wrapT = THREE.RepeatWrapping;
    mat.roughnessMap.repeat.set(1, 1); mat.roughnessMap.needsUpdate = true;
    mat.color.setHex(0x8f959b);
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

  async _streetProps() {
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
    // Real street lights are the most expensive thing on a mobile GPU, so the
    // scene keeps a fixed pool of them (never more, so shaders never recompile)
    // and re-assigns the pool to the nearest lamps as the player walks.
    this.lampPositions = lampPositions;
    const nLights = this.quality === 'low' ? 3 : 4;
    for (let i = 0; i < nLights; i++) {
      const pl = new THREE.PointLight(0xffcf92, 110, 30, 2);
      pl.position.set(0, -50, 0);
      this.root.add(pl);
      this.lights.push(pl);
      this.lampLights.push(pl);
    }
    // warm pool on the asphalt under every lamp, so the street reads as lit
    // from a distance where the real lights do not reach
    const poolTex = (() => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 128;
      const cx = cv.getContext('2d');
      const rg = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
      rg.addColorStop(0, 'rgba(255,214,150,0.95)');
      rg.addColorStop(0.35, 'rgba(255,188,116,0.42)');
      rg.addColorStop(0.7, 'rgba(255,168,96,0.12)');
      rg.addColorStop(1, 'rgba(255,150,80,0)');
      cx.fillStyle = rg;
      cx.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const poolGeo = new THREE.PlaneGeometry(20, 20);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, opacity: 1.0, fog: true,
    });
    const pools = new THREE.Group();
    const gtex = glowTexture('#fff2d0', 'rgba(255,150,60,0)');
    const gmat = new THREE.SpriteMaterial({ map: gtex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 });
    for (const [x, y, z] of lampPositions) {
      const sp = new THREE.Sprite(gmat);
      sp.position.set(x, y + 0.05, z);
      sp.scale.set(4.6, 4.6, 1);
      pools.add(sp);
    }
    this.poolMeshes = [];
    for (const [x, , z] of lampPositions) {
      const m = new THREE.Mesh(poolGeo, poolMat);
      m.position.set(x, this.groundHeightAt(x, z) + 0.03, z);
      m.renderOrder = 2;
      pools.add(m);
      this.poolMeshes.push({ m, x, z });
    }
    this.poolTick = 0;
    this.root.add(pools);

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
      for (let i = 0; i < 22; i++) {
        const x = rand(p.minX + 4, p.maxX - 4), z = rand(p.minZ + 4, p.maxZ - 4);
        const th = rand(3.2, 5.8);
        const trunk = new THREE.CylinderGeometry(0.16, 0.30, th, 6);
        trunk.translate(x, th / 2 + 0.14, z); push('trunk', trunk);
        const nb = randInt(4, 7);
        for (let c = 0; c < nb; c++) {
          const bl = rand(1.0, 2.6);
          const br = new THREE.CylinderGeometry(0.03, 0.09, bl, 4);
          const ang = rand(0, Math.PI * 2), tilt = rand(0.5, 1.15);
          br.rotateZ(tilt); br.rotateY(ang);
          br.translate(x + Math.cos(ang) * bl * 0.28, th * rand(0.62, 0.98) + 0.14 + bl * 0.2, z + Math.sin(ang) * bl * 0.28);
          push('trunk', br);
        }
        this.collider.add(x - 0.35, z - 0.35, x + 0.35, z + 0.35, 0, th);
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

    // ---- road wear: patches and puddles ----
    const patches = [], puddles = [];
    for (let i = 0; i < 90; i++) {
      const onX = rnd() < 0.5;
      const line = -half + randInt(0, CITY.blocks) * CITY.pitch;
      const along = rand(-half, half);
      const x = onX ? along : line + rand(-CITY.street / 2 + 1, CITY.street / 2 - 1);
      const z = onX ? line + rand(-CITY.street / 2 + 1, CITY.street / 2 - 1) : along;
      const g = new THREE.PlaneGeometry(rand(1.6, 7), rand(1.6, 7));
      g.rotateX(-Math.PI / 2); g.rotateY(rand(0, Math.PI)); g.translate(x, 0.006, z);
      patches.push(g);
    }
    for (let i = 0; i < 26; i++) {
      const onX = rnd() < 0.5;
      const line = -half + randInt(0, CITY.blocks) * CITY.pitch;
      const along = rand(-half, half);
      const x = onX ? along : line + rand(-4, 4);
      const z = onX ? line + rand(-4, 4) : along;
      const g = new THREE.CircleGeometry(rand(0.9, 3.2), 10);
      g.rotateX(-Math.PI / 2); g.scale(1, 1, rand(0.6, 1.4)); g.translate(x, 0.012, z);
      puddles.push(g);
    }
    if (patches.length) { const m = new THREE.Mesh(mergeGeometries(patches, false), this.mats.patch); m.receiveShadow = true; this.root.add(m); }
    if (puddles.length) { const m = new THREE.Mesh(mergeGeometries(puddles, false), this.mats.puddle); this.root.add(m); }

    // ---- storefront awnings at street level ----
    const awnings = [];
    for (const bl of this.blocks) {
      for (let k = 0; k < 3; k++) {
        if (rnd() < 0.45) continue;
        const side = randInt(0, 3);
        const t = rand(0.15, 0.85);
        let x, z, ry;
        if (side === 0) { x = bl.minX + (bl.maxX - bl.minX) * t; z = bl.minZ - 0.4; ry = 0; }
        else if (side === 1) { x = bl.minX + (bl.maxX - bl.minX) * t; z = bl.maxZ + 0.4; ry = Math.PI; }
        else if (side === 2) { x = bl.minX - 0.4; z = bl.minZ + (bl.maxZ - bl.minZ) * t; ry = Math.PI / 2; }
        else { x = bl.maxX + 0.4; z = bl.minZ + (bl.maxZ - bl.minZ) * t; ry = -Math.PI / 2; }
        const g = new THREE.BoxGeometry(3.2, 0.16, 1.5);
        g.rotateY(ry); g.translate(x, 3.0, z);
        awnings.push(g);
      }
    }
    if (awnings.length) { const m = new THREE.Mesh(mergeGeometries(awnings, false), this.mats.awning); m.castShadow = true; this.root.add(m); }

    // ---- parked / wrecked cars along the curbs (real sedan + SUV models) ----
    const carLoader = new GLTFLoader();
    const carTemplates = [];
    for (const spec of [{ file: 'assets/models/car_sedan.glb', len: 4.68 }, { file: 'assets/models/car_suv.glb', len: 4.62 }]) {
      try {
        const g = await carLoader.loadAsync(spec.file);
        const root = g.scene;
        root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        const bb = new THREE.Box3().setFromObject(root);
        const size = bb.getSize(new THREE.Vector3());
        const s = spec.len / Math.max(size.x, size.z);
        const holder = new THREE.Group();
        root.position.set(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
        holder.add(root);
        holder.scale.setScalar(s);
        carTemplates.push(holder);
      } catch (e) { console.warn('car model failed', spec.file, e); }
    }
    const carMergedMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.42 });
    const carPaint = [0x2f3a45, 0x6b7076, 0x8d2f2f, 0x27404f, 0xb9b6ae, 0x3c4a34, 0x5a4632, 0x9c9a92];
    const makeCar = (template, burnt, colorHex) => {
      const car = template.clone(true);
      let body = null, bodyCount = -1;
      car.traverse((o) => {
        if (!o.isMesh) return;
        if (/wheel|tyre|tire/i.test(o.name)) return;
        const n = o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
        if (n > bodyCount) { bodyCount = n; body = o; }
      });
      if (burnt) {
        car.traverse((o) => {
          if (!o.isMesh) return;
          o.material = new THREE.MeshStandardMaterial({ color: 0x1d1a17, roughness: 0.95, metalness: 0.05 });
        });
      } else if (body) {
        body.material = body.material.clone();
        body.material.color = new THREE.Color(colorHex);
        body.material.metalness = 0.6;
        body.material.roughness = 0.34;
      }
      // Bake every part of the car into one geometry with vertex colours so a
      // whole car is a single draw call instead of one per panel.
      car.updateMatrixWorld(true);
      const parts = [];
      car.traverse((o) => {
        if (!o.isMesh) return;
        let g = o.geometry.clone();
        if (g.index) g = g.toNonIndexed();
        g.applyMatrix4(o.matrixWorld);
        const c = (o.material && o.material.color) ? o.material.color : new THREE.Color(0xffffff);
        const n = g.attributes.position.count;
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        for (const key of Object.keys(g.attributes)) {
          if (key !== 'position' && key !== 'normal' && key !== 'color') g.deleteAttribute(key);
        }
        parts.push(g);
      });
      const geo = mergeGeometries(parts, false);
      if (!geo) return car;
      const mesh = new THREE.Mesh(geo, carMergedMat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.burnt = !!burnt;
      return mesh;
    };
    this.carTemplates = carTemplates;
    const CAR_CAP = 260;
    const addCar = (x, z, yaw, burnt) => {
      if ((this.cars ? this.cars.length : 0) >= CAR_CAP) return;
      if (Math.hypot(x - 0, z - 13) < 9) return; // keep the spawn point clear
      const L = rand(4.5, 4.85), Wd = rand(1.82, 1.95);
      const gy = this.groundHeightAt(x, z);
      if (carTemplates.length) {
        const ti = randInt(0, carTemplates.length - 1);
        const tpl = carTemplates[ti];
        const paint = pick(carPaint);
        const car = makeCar(tpl, burnt, paint);
        const k = L / (4.6 * tpl.scale.x);
        car.scale.multiplyScalar(k);
        car.position.set(x, gy, z);
        car.rotation.y = yaw - Math.PI / 2 + rand(-0.05, 0.05);
        car.userData.burnt = !!burnt;
        car.userData.paint = paint;
        car.userData.tplIndex = ti;
        this.root.add(car);
        (this.cars || (this.cars = [])).push(car);
      }
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const hx = Math.abs(cs) * L / 2 + Math.abs(sn) * Wd / 2;
      const hz = Math.abs(sn) * L / 2 + Math.abs(cs) * Wd / 2;
      this.collider.add(x - hx, z - hz, x + hx, z + hz, 0, 1.6);
    };
    for (const bl of this.blocks) {
      for (const side of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          if (rnd() < 0.45) continue;
          const along = rand(bl.minZ + 6, bl.maxZ - 6);
          const x = side < 0 ? bl.minX - 5.0 : bl.maxX + 5.0;
          if (!this.nav.isFree(x, along)) continue;
          addCar(x, along, Math.PI / 2 + rand(-0.04, 0.04), rnd() < 0.45);
        }
        for (let k = 0; k < 3; k++) {
          if (rnd() < 0.5) continue;
          const along = rand(bl.minX + 6, bl.maxX - 6);
          const z = side < 0 ? bl.minZ - 5.0 : bl.maxZ + 5.0;
          if (!this.nav.isFree(along, z)) continue;
          addCar(along, z, rand(-0.04, 0.04), rnd() < 0.5);
        }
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
      // no real PointLight per barrel: nine of them was nine extra lights in
      // every shader. The sprite and the emissive core carry the look instead.
      const light = null;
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

    // embers drifting up from the fires
    const NE = this.quality === 'low' ? 90 : 260;
    const epos = new Float32Array(NE * 3);
    for (let i = 0; i < NE; i++) {
      epos[i * 3] = rand(-CITY.half, CITY.half);
      epos[i * 3 + 1] = rand(0.5, 26);
      epos[i * 3 + 2] = rand(-CITY.half, CITY.half);
    }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(epos, 3));
    this.embers = new THREE.Points(eg, new THREE.PointsMaterial({ color: 0xff9a3c, size: 0.12, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.root.add(this.embers);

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
      // snap to whole shadow texels, otherwise the edge crawls as he walks
      const sc = this.sun.shadow;
      const span = (sc.camera.right - sc.camera.left) || 80;
      const tex = span / (sc.mapSize.x || 512);
      const px = Math.round(playerPos.x / tex) * tex;
      const pz = Math.round(playerPos.z / tex) * tex;
      this.sun.target.position.set(px, 0, pz);
      this.sun.position.set(px - 140, 90, pz + 120);
      this.sun.target.updateMatrixWorld();
    }
    // nearest street lamps get the real lights; the rest keep their glow only
    if (this.lampLights && this.lampPositions) {
      const px = playerPos.x, pz = playerPos.z;
      if (!this._lampSort || (this._lampTick = (this._lampTick || 0) + dt) > 0.4) {
        this._lampTick = 0;
        this._lampSort = this.lampPositions
          .map((p) => ({ p, d: (p[0] - px) ** 2 + (p[2] - pz) ** 2 }))
          .sort((a, b) => a.d - b.d)
          .slice(0, this.lampLights.length);
      }
      for (let i = 0; i < this.lampLights.length; i++) {
        const e = this._lampSort[i];
        if (!e) continue;
        this.lampLights[i].position.set(e.p[0], e.p[1] - 0.15, e.p[2]);
      }
    }
    // only the pools close to the player are drawn (huge overdraw otherwise)
    if (this.poolMeshes) {
      this.poolTick += dt;
      if (this.poolTick > 0.5) {
        this.poolTick = 0;
        const px = playerPos.x, pz = playerPos.z;
        const near = this.poolMeshes
          .map((p) => ({ p, d: (p.x - px) ** 2 + (p.z - pz) ** 2 }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 14);
        const keep = new Set(near.map((n) => n.p.m));
        for (const p of this.poolMeshes) p.m.visible = keep.has(p.m);
      }
    }
    for (const f of this.fires) {
      const fl = 0.75 + Math.sin(time * 9 + f.seed) * 0.12 + Math.sin(time * 21 + f.seed * 2) * 0.08;
      f.fire.scale.set(1.05 * fl, 1.8 * fl, 1);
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
    if (this.embers) {
      const ea = this.embers.geometry.attributes.position.array;
      for (let i = 0; i < ea.length; i += 3) {
        ea[i + 1] += dt * (0.8 + (i % 7) * 0.12);
        ea[i] += Math.sin(time * 0.7 + i) * dt * 0.5;
        if (ea[i + 1] > 30) ea[i + 1] = 0.4;
      }
      this.embers.geometry.attributes.position.needsUpdate = true;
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
