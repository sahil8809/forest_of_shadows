import * as THREE from 'three';
import { fbm, smoothstep, lerp } from '../core/MathUtil.js';

// Heightfield terrain. The clearing around the cabin is flat; hills rise toward the horizon.
export const CLEARING = { x: 0, z: 4, r: 17 };

export class Terrain {
  constructor(seed = 1, env = {}) {
    this.seed = seed;
    this.env = env;
    this.size = 340;
  }

  height(x, z) {
    const d = Math.hypot(x - CLEARING.x, z - CLEARING.z);
    const flat = smoothstep(CLEARING.r, CLEARING.r + 22, d);
    let h = (fbm(x * 0.018 + this.seed, z * 0.018, 4, this.seed) - 0.45) * 5.0 * flat;
    h += smoothstep(75, 150, d) * (10 + fbm(x * 0.008, z * 0.008, 3, this.seed + 5) * 34);
    return h;
  }

  build(material) {
    const seg = 220;
    const geo = new THREE.PlaneGeometry(this.size, this.size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const grass = new THREE.Color(this.env.grassColor ?? 0x4f5f3c);
    const dirt = new THREE.Color(this.env.dirtColor ?? 0x4b3f33);
    const darkGrass = new THREE.Color(this.env.darkGrassColor ?? 0x2f3b27);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, this.height(x, z));
      const n = fbm(x * 0.05, z * 0.05, 3, this.seed + 9);
      const d = Math.hypot(x - CLEARING.x, z - CLEARING.z);
      // trampled dirt around the cabin, porch and bonfire + a worn path
      const nearCabin = 1 - smoothstep(4, 9, Math.hypot(x * 0.8, (z - 2) * 0.7));
      const nearFire = 1 - smoothstep(2.5, 6.5, Math.hypot(x, z - 10));
      const path = (1 - smoothstep(0.8, 2.2, Math.abs(x + 1.2 + Math.sin(z * 0.15) * 1.2))) * smoothstep(-6, 5, z) * (1 - smoothstep(28, 40, z));
      let dirtAmt = Math.max(nearCabin, nearFire, path * 0.8) * (0.7 + n * 0.5);
      dirtAmt += smoothstep(0.62, 0.72, n) * 0.5;
      c.copy(grass).lerp(darkGrass, smoothstep(0.3, 0.7, fbm(x * 0.02, z * 0.02, 3, this.seed + 3)) * 0.8 + smoothstep(20, 60, d) * 0.3);
      c.lerp(dirt, Math.min(dirtAmt, 1));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    this.mesh = mesh;
    return mesh;
  }

  dirtAmount(x, z) {
    const nearCabin = 1 - smoothstep(4, 9, Math.hypot(x * 0.8, (z - 2) * 0.7));
    const nearFire = 1 - smoothstep(2.5, 6.5, Math.hypot(x, z - 10));
    return Math.max(nearCabin, nearFire);
  }

  // Distant ridge silhouettes so the horizon reads like the reference art.
  buildRidges(color = 0x0c111a) {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color, fog: false });
    this.ridgeMats = [];
    for (let ring = 0; ring < 2; ring++) {
      const R = 230 + ring * 60;
      const segs = 96;
      const verts = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const h = 20 + ring * 18 + fbm(Math.cos(a) * 3 + ring * 10, Math.sin(a) * 3, 4, this.seed + ring) * (55 + ring * 30);
        verts.push([Math.cos(a) * R, Math.sin(a) * R, h]);
      }
      const pos = [];
      for (let i = 0; i < segs; i++) {
        const [x0, z0, h0] = verts[i], [x1, z1, h1] = verts[i + 1];
        pos.push(x0, -5, z0, x1, -5, z1, x1, h1, z1, x0, -5, z0, x1, h1, z1, x0, h0, z0);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const m = mat.clone();
      m.color.offsetHSL(0, 0, ring * -0.01);
      m.side = THREE.DoubleSide;
      m.userData.shade = 0.62 - ring * 0.12;
      this.ridgeMats.push(m);
      g.add(new THREE.Mesh(geo, m));
    }
    return g;
  }

  lerpColor(a, b, t) { return lerp(a, b, t); }
}
