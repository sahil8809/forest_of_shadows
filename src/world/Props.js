import * as THREE from 'three';
import { buildGrassClump, buildRock } from './TreeFactory.js';
import { CLEARING } from './Terrain.js';
import { mulberry32, pointInBox } from '../core/MathUtil.js';
import { makeBox } from './Cabin.js';

let GRASS_GEO = null;

export function buildGrass(world, count, seed) {
  if (!GRASS_GEO) GRASS_GEO = buildGrassClump();
  const rnd = mulberry32(seed + 404);
  const im = new THREE.InstancedMesh(GRASS_GEO, world.M.grass, count);
  const tmp = new THREE.Object3D();
  const col = new THREE.Color();
  let n = 0, guard = 0;
  while (n < count && guard++ < count * 5) {
    const a = rnd() * Math.PI * 2;
    const d = 3 + Math.sqrt(rnd()) * 60;
    const x = CLEARING.x + Math.cos(a) * d, z = CLEARING.z + Math.sin(a) * d;
    if (world.terrain.dirtAmount(x, z) > 0.45 && rnd() > 0.15) continue;
    if (world.footprints.some((b) => pointInBox(x, z, b, 0.3))) continue;
    tmp.position.set(x, world.terrain.height(x, z) - 0.02, z);
    tmp.rotation.set(0, rnd() * 6.28, 0);
    const s = 0.6 + rnd() * 0.6;
    tmp.scale.set(s, s * (0.7 + rnd() * 0.6), s);
    tmp.updateMatrix();
    im.setMatrixAt(n, tmp.matrix);
    const k = 0.75 + rnd() * 0.5;
    im.setColorAt(n, col.setRGB(k, k * (0.95 + rnd() * 0.1), k * 0.9));
    n++;
  }
  im.count = n;
  im.receiveShadow = true;
  im.castShadow = false;
  im.computeBoundingSphere();
  return im;
}

export function buildRocks(world, seed, count = 40) {
  const rnd = mulberry32(seed + 77);
  const g = new THREE.Group();
  const geos = [buildRock(11), buildRock(12, 0.5), buildRock(13, 0.75)];
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 9 + Math.sqrt(rnd()) * 48;
    const x = CLEARING.x + Math.cos(a) * d, z = CLEARING.z + Math.sin(a) * d;
    if (world.footprints.some((b) => pointInBox(x, z, b, 1.5))) continue;
    if (Math.hypot(x - world.firePos.x, z - world.firePos.z) < 5) continue;
    if (world.forest && world.forest.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.6)) continue;
    const big = rnd() < 0.18;
    const s = big ? 0.9 + rnd() * 0.8 : 0.15 + rnd() * 0.35;
    const m = new THREE.Mesh(geos[i % 3], world.M.stone);
    m.position.set(x, world.terrain.height(x, z) - s * 0.15, z);
    m.scale.set(s * (1 + rnd() * 0.5), s, s * (1 + rnd() * 0.5));
    m.rotation.y = rnd() * 6.28;
    m.castShadow = big;
    m.receiveShadow = true;
    g.add(m);
    if (big) world.circles.push({ x, z, r: s * 1.1 });
  }
  return g;
}

// Layered billboards of soft noise for low-lying volumetric-looking fog, tinted by the bonfire.
export class FogLayer {
  constructor(T, count, seed, terrain, area = 70) {
    const rnd = mulberry32(seed + 900);
    this.uniforms = {
      uMap: { value: T.fog },
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(0x3a4a66) },
      uFireColor: { value: new THREE.Color(0xff8a40) },
      uFirePos: { value: new THREE.Vector3() },
      uFireI: { value: 1 },
      uOpacity: { value: 0.12 },
    };
    const geo = new THREE.PlaneGeometry(1, 1);
    const seeds = new Float32Array(count);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime; uniform vec3 uCamPos;
        varying vec2 vUv; varying float vFade; varying vec3 vCenter;
        void main(){
          vec3 center = (modelMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
          center.x += sin(uTime * 0.05 + aSeed * 6.0) * 4.0;
          center.z += cos(uTime * 0.04 + aSeed * 4.0) * 4.0;
          float s = length(instanceMatrix[0].xyz);
          vec3 right = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
          vec3 wp = center + right * position.x * s + vec3(0.0, 1.0, 0.0) * position.y * s * 0.42;
          vUv = uv; vCenter = center;
          float d = distance(uCamPos, center);
          vFade = smoothstep(3.0, 12.0, d) * (1.0 - smoothstep(70.0, 110.0, d));
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uColor, uFireColor, uFirePos; uniform float uFireI, uOpacity, uTime;
        varying vec2 vUv; varying float vFade; varying vec3 vCenter;
        void main(){
          vec2 uv = vUv; uv.x += sin(uTime * 0.1 + vCenter.x) * 0.05;
          float a = texture2D(uMap, uv).a * uOpacity * vFade;
          float warm = uFireI * exp(-distance(vCenter.xz, uFirePos.xz) / 9.0);
          vec3 col = mix(uColor, uFireColor, clamp(warm, 0.0, 0.8));
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    const tmp = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2;
      const d = 6 + Math.sqrt(rnd()) * area;
      const x = CLEARING.x + Math.cos(a) * d, z = CLEARING.z + Math.sin(a) * d;
      const s = 9 + rnd() * 9;
      tmp.position.set(x, terrain.height(x, z) + s * 0.12 + rnd() * 1.2, z);
      tmp.scale.setScalar(s);
      tmp.updateMatrix();
      this.mesh.setMatrixAt(i, tmp.matrix);
      seeds[i] = rnd();
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  update(time, camera, fogColor, firePos, fireI, density) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uCamPos.value.copy(camera.position);
    u.uColor.value.copy(fogColor).multiplyScalar(1.6).addScalar(0.015);
    u.uFirePos.value.copy(firePos);
    u.uFireI.value = fireI;
    u.uOpacity.value = density;
  }
}

// Abandoned houses for "The Abandoned Village".
export function buildVillage(world, seed) {
  const rnd = mulberry32(seed + 5150);
  const M = world.M;
  const g = new THREE.Group();
  const candles = [];
  const lights = [];
  const spots = [
    [-21, -8, 0], [20, -12, Math.PI / 2], [-26, 18, Math.PI / 2], [24, 22, 0], [2, -28, 0], [-6, 36, Math.PI / 2],
  ];
  spots.forEach(([x, z, rot], i) => {
    const h = new THREE.Group();
    const w = 5 + rnd() * 1.5, d = 4.5 + rnd() * 1.5, wh = 2.4 + rnd() * 0.5;
    const y = world.terrain.height(x, z);
    makeBox(h, M.stone, w + 0.2, 0.5, d + 0.2, 0, 0.1, 0, { scale: 1.5 });
    makeBox(h, M.planksOld, w, wh, 0.2, 0, wh / 2 + 0.3, -d / 2);
    makeBox(h, M.planksOld, 0.2, wh, d, -w / 2, wh / 2 + 0.3, 0);
    makeBox(h, M.planksOld, 0.2, wh, d, w / 2, wh / 2 + 0.3, 0);
    // front wall with a gap for the broken door
    makeBox(h, M.planksOld, w * 0.35, wh, 0.2, -w * 0.325, wh / 2 + 0.3, d / 2);
    makeBox(h, M.planksOld, w * 0.45, wh, 0.2, w * 0.275, wh / 2 + 0.3, d / 2);
    makeBox(h, M.planksOld, w * 0.2, 0.5, 0.2, -0.05 * w, wh + 0.05, d / 2);
    // door hanging off a hinge
    makeBox(h, M.darkWood, w * 0.19, wh - 0.6, 0.06, -0.1 * w + 0.35, (wh - 0.6) / 2 + 0.35, d / 2 + 0.45, { ry: -1.1, rz: 0.08, scale: 1 });
    // dark windows boarded up
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.8), M.glassDark);
    win.position.set(w * 0.27, wh * 0.6 + 0.3, d / 2 + 0.11);
    h.add(win);
    for (let k = 0; k < 2; k++) makeBox(h, M.planksOld, 1.15, 0.12, 0.05, w * 0.27, wh * 0.55 + 0.3 + k * 0.25, d / 2 + 0.15, { rz: (k ? 0.3 : -0.25), scale: 1 });
    if (i % 2 === 0) {
      // a faint candle still burning inside
      const cm = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.6 });
      const cw = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.75), cm);
      cw.position.set(-w / 2 - 0.11, wh * 0.6 + 0.3, 0);
      cw.rotation.y = -Math.PI / 2;
      h.add(cw);
      const cl = new THREE.PointLight(0xff9040, 3, 0, 2);
      cl.position.set(-w / 2 - 0.9, wh * 0.6 + 0.3, 0);
      h.add(cl);
      candles.push(cm);
      lights.push(cl);
    }
    // sagging roof with holes
    const slope = 0.55;
    for (const side of [-1, 1]) {
      const n = 3;
      for (let k = 0; k < n; k++) {
        if (rnd() < 0.3) continue;
        const len = (d + 0.8) / n;
        makeBox(h, M.roofOld, w / 2 / Math.cos(slope) + 0.4, 0.12, len, side * w / 4, wh + 0.3 + Math.tan(slope) * w / 4, -d / 2 - 0.4 + len * (k + 0.5), {
          rz: -side * slope + (rnd() - 0.5) * 0.1, rx: (rnd() - 0.5) * 0.08, scale: 1.2,
        });
      }
    }
    h.position.set(x, y, z);
    h.rotation.y = rot;
    h.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.add(h);
    const hw = rot ? d / 2 + 0.3 : w / 2 + 0.3, hd = rot ? w / 2 + 0.3 : d / 2 + 0.3;
    const vb = { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, height: wh + 1.5, village: true };
    world.boxes.push(vb);
    world.footprints.push(vb);
  });
  // broken fences and a well
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    if (rnd() < 0.3) continue;
    const r = 40, x = CLEARING.x + Math.cos(a) * r, z = CLEARING.z + Math.sin(a) * r;
    const post = makeBox(g, M.planksOld, 0.14, 1.2, 0.14, x, world.terrain.height(x, z) + 0.5, z, { rz: (rnd() - 0.5) * 0.4, scale: 1 });
    post.castShadow = true;
    if (rnd() < 0.6) makeBox(g, M.planksOld, 0.08, 0.12, 9.5, x, world.terrain.height(x, z) + 0.8, z, { ry: -a, rx: (rnd() - 0.5) * 0.3, scale: 1 });
  }
  const wx = 12, wz = -20, wy = world.terrain.height(wx, wz);
  const well = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.1, 0.9, 14, 1, true), M.stone);
  well.position.set(wx, wy + 0.45, wz);
  well.material = M.stone;
  g.add(well);
  makeBox(g, M.darkWood, 0.12, 2.0, 0.12, wx - 0.9, wy + 1.0, wz, { scale: 1 });
  makeBox(g, M.darkWood, 0.12, 2.0, 0.12, wx + 0.9, wy + 1.0, wz, { scale: 1 });
  makeBox(g, M.roofOld, 2.4, 0.08, 1.4, wx, wy + 2.05, wz, { rz: 0.1, scale: 1 });
  world.circles.push({ x: wx, z: wz, r: 1.2 });
  return { group: g, candles, lights };
}
