import * as THREE from 'three';
import { fbm, valueNoise, hash2, clamp, lerp, smoothstep } from './MathUtil.js';

// All textures are generated procedurally at load time (no external assets).

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// fn(x, y, u, v, out) writes r,g,b (0..1) to out[0..2] and height to out[3].
function generate(w, h, fn, { normalStrength = 3, normals = true, alpha = false } = {}) {
  const col = makeCanvas(w, h);
  const ctx = col.getContext('2d');
  const img = ctx.createImageData(w, h);
  const hgt = new Float32Array(w * h);
  const out = [0, 0, 0, 0, 1];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[4] = 1;
      fn(x, y, x / w, y / h, out);
      const i = y * w + x;
      img.data[i * 4] = clamp(out[0], 0, 1) * 255;
      img.data[i * 4 + 1] = clamp(out[1], 0, 1) * 255;
      img.data[i * 4 + 2] = clamp(out[2], 0, 1) * 255;
      img.data[i * 4 + 3] = alpha ? clamp(out[4], 0, 1) * 255 : 255;
      hgt[i] = out[3];
    }
  }
  ctx.putImageData(img, 0, 0);
  const res = { canvas: col };
  if (normals) {
    const nc = makeCanvas(w, h);
    const nctx = nc.getContext('2d');
    const nimg = nctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const l = hgt[y * w + ((x - 1 + w) % w)], r = hgt[y * w + ((x + 1) % w)];
        const u = hgt[((y - 1 + h) % h) * w + x], d = hgt[((y + 1) % h) * w + x];
        let nx = -(r - l) * normalStrength, ny = (d - u) * normalStrength, nz = 1;
        const len = Math.hypot(nx, ny, nz);
        const i = (y * w + x) * 4;
        nimg.data[i] = (nx / len * 0.5 + 0.5) * 255;
        nimg.data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
        nimg.data[i + 2] = (nz / len * 0.5 + 0.5) * 255;
        nimg.data[i + 3] = 255;
      }
    }
    nctx.putImageData(nimg, 0, 0);
    res.normalCanvas = nc;
  }
  return res;
}

function pair(gen, opts = {}) {
  const map = toTexture(gen.canvas, opts);
  const normalMap = gen.normalCanvas ? toTexture(gen.normalCanvas, { ...opts, srgb: false }) : null;
  return { map, normalMap };
}

const mix3 = (out, a, b, t) => {
  out[0] = lerp(a[0], b[0], t);
  out[1] = lerp(a[1], b[1], t);
  out[2] = lerp(a[2], b[2], t);
};
const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

function groundTex() {
  const P = 8;
  const litterA = hex(0x8a7a62), litterB = hex(0x6f7556), moss = hex(0x5d7046), dark = hex(0x3a3328);
  return generate(512, 512, (x, y, u, v, o) => {
    const n = fbm(u * P, v * P, 5, 3, P);
    const m = fbm(u * P * 2 + 5, v * P * 2, 3, 9, P * 2);
    const speck = valueNoise(u * 128, v * 128, 21, 128);
    const speck2 = valueNoise(u * 64 + 3, v * 64, 33, 64);
    mix3(o, litterA, litterB, smoothstep(0.35, 0.65, m));
    const t = smoothstep(0.55, 0.75, n);
    o[0] = lerp(o[0], moss[0], t); o[1] = lerp(o[1], moss[1], t); o[2] = lerp(o[2], moss[2], t);
    const b = 0.75 + n * 0.45 + (speck > 0.82 ? 0.25 : 0) - (speck2 < 0.18 ? 0.3 : 0);
    if (speck2 < 0.18) { o[0] = lerp(o[0], dark[0], 0.6); o[1] = lerp(o[1], dark[1], 0.6); o[2] = lerp(o[2], dark[2], 0.6); }
    o[0] *= b; o[1] *= b; o[2] *= b;
    o[3] = n * 0.6 + speck * 0.25 - (speck2 < 0.18 ? 0.2 : 0);
  }, { normalStrength: 4 });
}

// Atlas: left half bark, right half needles. Shared by every tree for one draw call per tree.
function treeAtlas() {
  const barkA = hex(0x4b3a2c), barkB = hex(0x2a211a), needleA = hex(0x24402a), needleB = hex(0x3d6141), needleDark = hex(0x0f1d13);
  return generate(512, 512, (x, y, u, v, o) => {
    if (u < 0.5) {
      const bu = u * 2;
      const ridge = fbm(bu * 8, v * 2, 4, 5, 8);
      const groove = valueNoise(bu * 18 + ridge * 3, v * 1.5, 11, 18);
      const g = smoothstep(0.25, 0.5, groove);
      mix3(o, barkB, barkA, ridge * 0.8 + 0.2);
      const k = 0.55 + 0.6 * g;
      o[0] *= k; o[1] *= k; o[2] *= k;
      o[3] = g * 0.8 + ridge * 0.4;
    } else {
      const fu = (u - 0.5) * 2;
      const n1 = valueNoise(fu * 90, v * 30, 7);
      const n2 = valueNoise(fu * 40 + 9, v * 70, 13);
      const n3 = fbm(fu * 6, v * 6, 3, 17);
      const needle = Math.max(smoothstep(0.55, 0.8, n1), smoothstep(0.6, 0.85, n2));
      mix3(o, needleA, needleB, n3);
      o[0] = lerp(needleDark[0], o[0], 0.35 + needle * 0.75);
      o[1] = lerp(needleDark[1], o[1], 0.35 + needle * 0.75);
      o[2] = lerp(needleDark[2], o[2], 0.35 + needle * 0.75);
      o[3] = needle * 0.7 + n3 * 0.3;
    }
  }, { normalStrength: 2.5 });
}

function planksTex() {
  const rows = 8;
  const woodA = hex(0x7a5236), woodB = hex(0x553621), gap = hex(0x1c120b);
  return generate(512, 512, (x, y, u, v, o) => {
    const row = Math.floor(v * rows);
    const fr = v * rows - row;
    const rowHash = hash2(row, 7, 1);
    const seam = (u + rowHash) % 1;
    const grain = fbm(u * 4 + rowHash * 10, v * 60, 4, 3 + row, 4);
    const streak = valueNoise(u * 2 + rowHash * 4, v * 160, 41, 2);
    mix3(o, woodB, woodA, grain * 0.7 + streak * 0.3);
    const tint = 0.85 + rowHash * 0.3;
    const round = 0.62 + 0.38 * Math.sin(Math.PI * fr);
    let k = tint * round;
    const edge = fr < 0.06 || fr > 0.94 || seam < 0.006 || seam > 0.994;
    // knots
    const kx = hash2(row, 3, 9), kd = Math.hypot((u - kx) * 6, (fr - 0.5) * 0.8);
    if (kd < 0.12) k *= 0.6 + kd * 3;
    if (edge) { o[0] = gap[0]; o[1] = gap[1]; o[2] = gap[2]; k = 1; }
    o[0] *= k; o[1] *= k; o[2] *= k;
    o[3] = edge ? -0.5 : Math.sin(Math.PI * fr) * 0.8 + grain * 0.2;
  }, { normalStrength: 2.2 });
}

function roofTex() {
  const rows = 10;
  const a = hex(0x3b3129), b = hex(0x231c17);
  return generate(256, 256, (x, y, u, v, o) => {
    const row = Math.floor(v * rows);
    const fr = v * rows - row;
    const off = (row % 2) * 0.5;
    const cols = 6;
    const cu = (u * cols + off) % cols;
    const col = Math.floor(cu);
    const fc = cu - col;
    const h = hash2(row, col, 4);
    const n = fbm(u * 16, v * 16, 3, 2, 16);
    mix3(o, b, a, h * 0.6 + n * 0.4);
    let k = 0.55 + fr * 0.6;
    if (fc < 0.03 || fc > 0.97) k *= 0.35;
    o[0] *= k; o[1] *= k; o[2] *= k;
    o[3] = fr + n * 0.2 - (fc < 0.03 || fc > 0.97 ? 0.4 : 0);
  }, { normalStrength: 3 });
}

function brickTex() {
  const rows = 8, cols = 4;
  const a = hex(0x7d3f2c), b = hex(0x5a2a1d), mortar = hex(0x5b5650);
  return generate(256, 256, (x, y, u, v, o) => {
    const row = Math.floor(v * rows);
    const fr = v * rows - row;
    const cu = (u * cols + (row % 2) * 0.5) % cols;
    const col = Math.floor(cu);
    const fc = cu - col;
    const n = fbm(u * 20, v * 20, 3, 6, 20);
    const h = hash2(row, col, 8);
    mix3(o, b, a, h * 0.7 + n * 0.3);
    const m = fr < 0.08 || fc < 0.04;
    if (m) mix3(o, mortar, mortar, 0);
    const k = m ? 0.8 + n * 0.3 : 0.8 + n * 0.4;
    o[0] *= k; o[1] *= k; o[2] *= k;
    o[3] = m ? 0 : 0.6 + n * 0.3;
  }, { normalStrength: 3 });
}

function stoneTex() {
  const a = hex(0x77756e), b = hex(0x46453f), moss = hex(0x4b5a39);
  return generate(256, 256, (x, y, u, v, o) => {
    const n = fbm(u * 6, v * 6, 5, 12, 6);
    const r = 1 - Math.abs(valueNoise(u * 10, v * 10, 2, 10) * 2 - 1);
    const crack = smoothstep(0.9, 0.98, r);
    mix3(o, b, a, n);
    const mm = smoothstep(0.62, 0.75, fbm(u * 4 + 3, v * 4, 3, 19, 4));
    o[0] = lerp(o[0], moss[0], mm * 0.8); o[1] = lerp(o[1], moss[1], mm * 0.8); o[2] = lerp(o[2], moss[2], mm * 0.8);
    const k = 1 - crack * 0.6;
    o[0] *= k; o[1] *= k; o[2] *= k;
    o[3] = n - crack * 0.5;
  }, { normalStrength: 4 });
}

function logEndTex() {
  const inner = hex(0xc49a6c), ring = hex(0x8a6239), bark = hex(0x3a2a1e);
  return generate(128, 128, (x, y, u, v, o) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.hypot(dx, dy) * 2;
    const n = fbm(u * 6, v * 6, 3, 4);
    const rings = 0.5 + 0.5 * Math.sin(r * 38 + n * 5);
    mix3(o, ring, inner, rings * 0.6 + 0.3);
    if (r > 0.86) mix3(o, bark, bark, 0);
    const crack = Math.abs(Math.atan2(dy, dx) - 0.7) < 0.03 && r < 0.7;
    if (crack) { o[0] *= 0.4; o[1] *= 0.4; o[2] *= 0.4; }
    o[3] = rings * 0.3;
  }, { normalStrength: 1.5, normals: false });
}

function charcoalTex() {
  // color + an emissive map of glowing cracks
  const em = makeCanvas(256, 256);
  const ectx = em.getContext('2d');
  const eimg = ectx.createImageData(256, 256);
  const gen = generate(256, 256, (x, y, u, v, o) => {
    const n = fbm(u * 8, v * 8, 4, 31, 8);
    const r = 1 - Math.abs(valueNoise(u * 12, v * 5, 5, 12) * 2 - 1);
    const crack = smoothstep(0.82, 0.97, r);
    const c = 0.05 + n * 0.1;
    o[0] = c; o[1] = c * 0.95; o[2] = c * 0.9;
    o[3] = n - crack * 0.4;
    const i = (y * 256 + x) * 4;
    const glow = crack * (0.6 + n * 0.6);
    eimg.data[i] = clamp(glow * 1.0, 0, 1) * 255;
    eimg.data[i + 1] = clamp(glow * 0.35, 0, 1) * 255;
    eimg.data[i + 2] = clamp(glow * 0.05, 0, 1) * 255;
    eimg.data[i + 3] = 255;
  }, { normalStrength: 3 });
  ectx.putImageData(eimg, 0, 0);
  const p = pair(gen);
  p.emissiveMap = toTexture(em);
  return p;
}

function skinTex() {
  const a = hex(0x2e2a28), b = hex(0x161312);
  return generate(256, 256, (x, y, u, v, o) => {
    const n = fbm(u * 6, v * 6, 5, 50, 6);
    const r = 1 - Math.abs(valueNoise(u * 9, v * 14, 51, 9) * 2 - 1);
    const vein = smoothstep(0.85, 0.97, r);
    mix3(o, b, a, n);
    const k = 1 - vein * 0.35;
    o[0] *= k; o[1] *= k; o[2] *= k;
    o[3] = n * 0.8 + vein * 0.3;
  }, { normalStrength: 5 });
}

// Ragged vertical strands with alpha (ghost hair / tattered shroud).
function strandsTex() {
  const c = generate(128, 256, (x, y, u, v, o) => {
    const col = Math.floor(u * 22);
    const fu = u * 22 - col;
    const len = 0.55 + hash2(col, 1, 3) * 0.45;
    const wob = Math.sin(v * 9 + col) * 0.12;
    const w = 0.35 + hash2(col, 2, 3) * 0.4;
    const inStrand = Math.abs(fu - 0.5 + wob) < w * 0.5 * (1 - v * 0.6);
    const alive = v < len;
    const n = valueNoise(u * 40, v * 80, 61);
    const shade = 0.02 + n * 0.05;
    o[0] = shade; o[1] = shade * 1.05; o[2] = shade * 1.15;
    o[3] = 0;
    o[4] = inStrand && alive ? smoothstep(len, len - 0.15, v) * (0.8 + n * 0.2) : 0;
  }, { normals: false, alpha: true });
  return toTexture(c.canvas, { repeat: true });
}

function radial(size, fn) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1), v = y / (size - 1);
      const r = Math.hypot(u - 0.5, v - 0.5) * 2;
      const [cr, cg, cb, a] = fn(r, u, v);
      const i = (y * size + x) * 4;
      img.data[i] = cr * 255; img.data[i + 1] = cg * 255; img.data[i + 2] = cb * 255; img.data[i + 3] = clamp(a, 0, 1) * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function previewTex() {
  // Fall-direction marker: chevrons along the strip, fading toward the tip.
  const c = makeCanvas(64, 256);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(64, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 64; x++) {
      const u = x / 63, v = 1 - y / 255;
      const edge = smoothstep(0.5, 0.36, Math.abs(u - 0.5));
      const chevron = ((v * 9 - Math.abs(u - 0.5) * 1.6) % 1 + 1) % 1;
      const ch = smoothstep(0.0, 0.08, chevron) * smoothstep(0.38, 0.28, chevron);
      const border = smoothstep(0.42, 0.47, Math.abs(u - 0.5)) * smoothstep(0.5, 0.47, Math.abs(u - 0.5));
      const a = (edge * 0.18 + ch * 0.55 * edge + border * 0.7) * smoothstep(0.0, 0.06, v);
      const i = (y * 64 + x) * 4;
      img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255; img.data[i + 3] = clamp(a, 0, 1) * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

// 8 hand-shaped flame tongues (4x2 atlas) for the particle fire. Greyscale density, linear colour.
function flameAtlas() {
  const W = 512, H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let f = 0; f < 8; f++) {
    const ox = (f % 4) * 128, oy = Math.floor(f / 4) * 128, seed = f * 17 + 3;
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const u = (x / 127) * 2 - 1;
        const v = 1 - y / 127;
        const n = fbm(u * 1.6 + seed, v * 2.2 - seed * 0.3, 4, seed);
        const n2 = fbm(u * 4 + seed * 2, v * 5, 3, seed + 5);
        const xx = u + (n - 0.5) * 0.9 * v + (n2 - 0.5) * 0.15;
        const w = Math.pow(1 - v, 0.7) * 0.48 + 0.035;
        const d = 1 - Math.abs(xx) / w;
        let s = smoothstep(0, 0.55, d);
        s *= smoothstep(0, 0.22, v + n2 * 0.1);
        s *= smoothstep(1.0, 0.45 + 0.35 * n, v);
        s *= 0.55 + 0.6 * n2;
        const core = smoothstep(0.35, 1.0, d) * (1 - v);
        const val = clamp(s * 0.85 + core * 0.35 * s, 0, 1) * 255;
        const i = ((oy + y) * W + ox + x) * 4;
        img.data[i] = val; img.data[i + 1] = val; img.data[i + 2] = val; img.data[i + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function buildTextures() {
  const T = {};
  T.ground = pair(groundTex());
  T.tree = pair(treeAtlas(), { repeat: false });
  T.planks = pair(planksTex());
  T.roof = pair(roofTex());
  T.brick = pair(brickTex());
  T.stone = pair(stoneTex());
  T.logEnd = pair(logEndTex(), { repeat: false });
  T.charcoal = charcoalTex();
  T.skin = pair(skinTex());
  T.strands = strandsTex();
  T.soft = radial(64, (r) => [1, 1, 1, Math.pow(clamp(1 - r, 0, 1), 1.6)]);
  T.glow = radial(128, (r) => [1, 1, 1, Math.pow(clamp(1 - r, 0, 1), 2.6)]);
  T.smoke = radial(128, (r, u, v) => {
    const n = fbm(u * 5, v * 5, 4, 77);
    return [1, 1, 1, clamp((1 - r) * 1.4 - 0.25, 0, 1) * (0.35 + n * 0.9)];
  });
  T.fog = radial(128, (r, u, v) => {
    const n = fbm(u * 3 + 1, v * 3, 4, 91);
    return [1, 1, 1, Math.pow(clamp(1 - r, 0, 1), 1.5) * (0.4 + n * 0.9) * smoothstep(0.0, 0.35, v) * smoothstep(1.0, 0.6, v) * 1.2];
  });
  T.preview = previewTex();
  T.flame = flameAtlas();
  return T;
}
