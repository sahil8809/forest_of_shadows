import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { remapUV, paint } from '../core/Materials.js';
import { mulberry32, hash2, clamp } from '../core/MathUtil.js';

const BARK = [0.02, 0.48];
const LEAF = [0.52, 0.98];

function jitter(geo, amt, seed, yScale = 0.5) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const kx = Math.round(x * 97 + y * 13), kz = Math.round(z * 97 - y * 31);
    p.setXYZ(
      i,
      x + (hash2(kx, kz, seed) - 0.5) * amt,
      y + (hash2(kx, kz, seed + 1) - 0.5) * amt * yScale,
      z + (hash2(kx, kz, seed + 2) - 0.5) * amt
    );
  }
  return geo;
}

function stumpGeometry(rb, cut) {
  const g = new THREE.CylinderGeometry(rb * 0.92, rb * 1.08, cut, 10, 1);
  g.translate(0, cut / 2, 0);
  // remap side UVs into the bark region; caps keep their own UVs (log-end material)
  const uv = g.attributes.uv;
  const sideCount = g.groups[0].count;
  const idx = g.index.array;
  const touched = new Set();
  for (let k = 0; k < sideCount; k++) {
    const vi = idx[g.groups[0].start + k];
    if (touched.has(vi)) continue;
    touched.add(vi);
    uv.setXY(vi, BARK[0] + (BARK[1] - BARK[0]) * uv.getX(vi), uv.getY(vi) * 0.1);
  }
  return g;
}

export function buildPine(seed) {
  const r = mulberry32(seed * 7919 + 13);
  const H = 9.5 + r() * 7;
  const cut = 0.55;
  const L = H - cut;
  const rb = 0.22 + r() * 0.16;
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.05, rb * 0.9, L, 8, 6);
  trunk.translate(0, L / 2, 0);
  jitter(trunk, 0.05, seed);
  remapUV(trunk, BARK[0], BARK[1], 0, 1);
  paint(trunk, (c, x, y) => c.setScalar(0.75 + 0.25 * (y / L)));
  trunk.computeVertexNormals();
  parts.push(trunk);

  const tiers = 7 + Math.floor(r() * 3);
  const maxR = (0.15 + r() * 0.05) * H;
  const fStart = L * (0.2 + r() * 0.12);
  const tint = 0.85 + r() * 0.3;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const rad = maxR * (1 - t * 0.85) * (0.88 + r() * 0.24);
    const h = rad * (1.25 + r() * 0.45) + 0.6;
    const y = fStart + (L - fStart - h * 0.55) * Math.pow(t, 0.9);
    const cone = new THREE.ConeGeometry(rad, h, 12, 3);
    const pos = cone.attributes.position;
    const ph = r() * 10;
    for (let j = 0; j < pos.count; j++) {
      let px = pos.getX(j), py = pos.getY(j), pz = pos.getZ(j);
      const rr = Math.hypot(px, pz);
      if (rr > 0.01) {
        const ang = Math.atan2(pz, px);
        const wob = 1 + 0.22 * Math.sin(ang * 5 + ph) + 0.12 * Math.sin(ang * 11 + ph * 2);
        px *= wob; pz *= wob;
        if (py < -h / 2 + 0.01) py -= rad * (0.25 + 0.15 * Math.sin(ang * 7 + ph));
      }
      pos.setXYZ(j, px, py, pz);
    }
    cone.translate(0, y + h / 2, 0);
    jitter(cone, 0.18, seed + i * 3);
    remapUV(cone, LEAF[0], LEAF[1], t * 0.5, t * 0.5 + 0.5);
    paint(cone, (c, x, yy, z) => {
      const local = clamp((yy - y) / h, 0, 1);
      const radial = Math.hypot(x, z) / rad;
      const k = (0.38 + 0.55 * local + 0.2 * radial) * tint;
      c.setRGB(k * 0.95, k, k * 0.92);
    });
    cone.computeVertexNormals();
    parts.push(cone);
  }
  const upper = mergeGeometries(parts);
  const stump = stumpGeometry(rb, cut);
  return { type: 'pine', upper, stump, H, L, rb, cut, foliageR: maxR, fStart, logs: clamp(Math.round(L / 2.6), 2, 5) };
}

export function buildDead(seed) {
  const r = mulberry32(seed * 104729 + 7);
  const H = 7 + r() * 5;
  const cut = 0.55;
  const L = H - cut;
  const rb = 0.2 + r() * 0.12;
  const parts = [];
  const bend = (y) => [Math.sin(y * 0.35 + seed) * 0.28 * (y / L), Math.cos(y * 0.27 + seed) * 0.22 * (y / L)];
  const trunk = new THREE.CylinderGeometry(0.04, rb * 0.9, L, 7, 10);
  trunk.translate(0, L / 2, 0);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const [bx, bz] = bend(tp.getY(i));
    tp.setX(i, tp.getX(i) + bx);
    tp.setZ(i, tp.getZ(i) + bz);
  }
  jitter(trunk, 0.06, seed);
  remapUV(trunk, BARK[0], BARK[1]);
  parts.push(trunk);

  const addBranch = (x0, y0, z0, len, rad, yaw, tilt, depth) => {
    const g = new THREE.CylinderGeometry(0.015, rad, len, 5, 4);
    g.translate(0, len / 2, 0);
    const p = g.attributes.position;
    const curl = (r() - 0.5) * 0.8;
    for (let i = 0; i < p.count; i++) {
      const yy = p.getY(i) / len;
      p.setX(i, p.getX(i) + yy * yy * curl);
    }
    g.rotateZ(-(Math.PI / 2 - tilt));
    g.rotateY(yaw);
    g.translate(x0, y0, z0);
    remapUV(g, BARK[0], BARK[1]);
    parts.push(g);
    if (depth > 0) {
      const f = 0.55 + r() * 0.3;
      const dir = new THREE.Vector3(Math.cos(tilt), Math.sin(tilt), 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      addBranch(x0 + dir.x * len * f, y0 + dir.y * len * f, z0 + dir.z * len * f, len * 0.5, rad * 0.5, yaw + (r() - 0.5) * 1.6, tilt + 0.2 + r() * 0.3, depth - 1);
    }
  };
  const nb = 6 + Math.floor(r() * 4);
  for (let i = 0; i < nb; i++) {
    const y0 = L * (0.35 + r() * 0.55);
    const [bx, bz] = bend(y0);
    const len = (1.4 + r() * 2.4) * (1 - (y0 / L) * 0.45);
    const rad = rb * 0.35 * (1 - y0 / L) + 0.04;
    addBranch(bx, y0, bz, len, rad, r() * Math.PI * 2, 0.25 + r() * 0.7, 1);
  }
  const upper = mergeGeometries(parts.map((g) => g.index ? g : g));
  paint(upper, (c, x, y) => c.setRGB(0.62 + 0.15 * (y / L), 0.58 + 0.14 * (y / L), 0.56 + 0.13 * (y / L)));
  upper.computeVertexNormals();
  const stump = stumpGeometry(rb, cut);
  return { type: 'dead', upper, stump, H, L, rb, cut, foliageR: 1.6, fStart: L * 0.4, logs: clamp(Math.round(L / 3), 2, 4) };
}

// Upper + stump merged for non-interactive background instancing.
export function fullGeometry(v) {
  const stump = new THREE.CylinderGeometry(v.rb * 0.92, v.rb * 1.08, v.cut, 8, 1, true);
  stump.translate(0, v.cut / 2, 0);
  remapUV(stump, BARK[0], BARK[1], 0, 0.1);
  const up = v.upper.clone();
  up.translate(0, v.cut, 0);
  paint(stump, (c) => c.setScalar(0.7));
  stump.computeVertexNormals();
  const strip = (g) => {
    const out = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv', 'color']) out.setAttribute(k, g.attributes[k]);
    out.setIndex(g.index);
    return out;
  };
  return mergeGeometries([strip(stump), strip(up)]);
}

export function buildBush(seed) {
  const r = mulberry32(seed * 31 + 3);
  const parts = [];
  const n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const rad = 0.35 + r() * 0.5;
    const g = new THREE.IcosahedronGeometry(rad, 1);
    g.scale(1, 0.75, 1);
    jitter(g, rad * 0.5, seed + i);
    g.translate((r() - 0.5) * 1.1, rad * 0.55, (r() - 0.5) * 1.1);
    remapUV(g, LEAF[0], LEAF[1]);
    g.computeVertexNormals();
    parts.push(g);
  }
  const geo = mergeGeometries(parts);
  paint(geo, (c, x, y) => {
    const k = 0.35 + y * 0.45;
    c.setRGB(k * 0.9, k, k * 0.85);
  });
  return geo;
}

export function buildGrassClump() {
  const parts = [];
  const r = mulberry32(99);
  for (let b = 0; b < 6; b++) {
    const h = 0.22 + r() * 0.3;
    const w = 0.035 + r() * 0.03;
    const ang = r() * Math.PI;
    const lean = (r() - 0.5) * 0.5;
    const ox = (r() - 0.5) * 0.3, oz = (r() - 0.5) * 0.3;
    const segs = 3;
    const pos = [], uv = [], idx = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const ww = w * (1 - t * 0.9);
      const bend = lean * t * t;
      pos.push(-ww, t * h, bend, ww, t * h, bend);
      uv.push(0, t, 1, t);
      if (s < segs) {
        const a = s * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.rotateY(ang);
    g.translate(ox, 0, oz);
    g.computeVertexNormals();
    // normals pointing up-ish look better for grass lighting
    const nr = g.attributes.normal;
    for (let i = 0; i < nr.count; i++) nr.setXYZ(i, nr.getX(i) * 0.3, 1, nr.getZ(i) * 0.3);
    parts.push(g);
  }
  const geo = mergeGeometries(parts);
  const uvs = geo.attributes.uv;
  paint(geo, (c, x, y, z, i) => {
    const t = uvs.getY(i);
    c.setRGB(0.12 + t * 0.26, 0.17 + t * 0.3, 0.09 + t * 0.14);
  });
  return geo;
}

export function buildRock(seed, flat = 0.6) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  jitter(g, 0.55, seed, 1);
  g.scale(1, flat, 1);
  g.computeVertexNormals();
  return g;
}
