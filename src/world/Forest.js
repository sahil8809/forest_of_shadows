import * as THREE from 'three';
import { buildPine, buildDead, fullGeometry, buildBush } from './TreeFactory.js';
import { CLEARING } from './Terrain.js';
import { mulberry32, pointInBox } from '../core/MathUtil.js';

// Geometry variants are expensive to generate, so they are cached across levels.
const CACHE = { pines: null, dead: null, full: new Map(), bushes: null };
function variants() {
  if (!CACHE.pines) {
    CACHE.pines = Array.from({ length: 8 }, (_, i) => buildPine(i + 1));
    CACHE.dead = Array.from({ length: 4 }, (_, i) => buildDead(i + 101));
    CACHE.bushes = Array.from({ length: 4 }, (_, i) => buildBush(i + 7));
  }
  return CACHE;
}
function full(v) {
  if (!CACHE.full.has(v)) CACHE.full.set(v, fullGeometry(v));
  return CACHE.full.get(v);
}

export const PLAY_RADIUS = 54;

export class Forest {
  constructor(world, cfg) {
    this.world = world;
    this.cfg = cfg;
    this.trees = [];
    this.group = new THREE.Group();
  }

  build() {
    const { world, cfg } = this;
    const M = world.M;
    const V = variants();
    const rnd = mulberry32(cfg.seed * 31 + 7);
    const terrain = world.terrain;
    const blocked = (x, z, pad) => {
      for (const b of world.footprints) if (pointInBox(x, z, b, pad + 1.5)) return true;
      if (Math.hypot(x - world.firePos.x, z - world.firePos.z) < 6 + pad) return true;
      if (Math.hypot(x - world.spawn.x, z - world.spawn.z) < 3.5) return true;
      return false;
    };

    // --- cuttable trees ---
    const placed = [];
    const minR = CLEARING.r * (cfg.clearingScale ?? 0.62);
    let attempts = 0;
    while (placed.length < cfg.treeCount && attempts++ < 6000) {
      const a = rnd() * Math.PI * 2;
      const d = minR + Math.sqrt(rnd()) * (PLAY_RADIUS - 2 - minR);
      const x = CLEARING.x + Math.cos(a) * d;
      const z = CLEARING.z + Math.sin(a) * d;
      if (blocked(x, z, 0)) continue;
      const spacing = 3.4 + rnd() * 1.2;
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < spacing)) continue;
      placed.push({ x, z });
    }
    const stumpMats = [M.bark, M.logEnd, M.logEnd];
    placed.forEach((p, i) => {
      const dead = rnd() < (cfg.deadRatio ?? 0);
      const v = dead ? V.dead[Math.floor(rnd() * V.dead.length)] : V.pines[Math.floor(rnd() * V.pines.length)];
      const s = 0.82 + rnd() * 0.36;
      const y = terrain.height(p.x, p.z);
      const rotY = rnd() * Math.PI * 2;
      const upper = new THREE.Mesh(v.upper, M.tree);
      upper.position.set(p.x, y + v.cut * s, p.z);
      upper.rotation.y = rotY;
      upper.scale.setScalar(s);
      upper.castShadow = true;
      upper.receiveShadow = true;
      const stump = new THREE.Mesh(v.stump, stumpMats);
      stump.position.set(p.x, y, p.z);
      stump.rotation.y = rotY;
      stump.scale.setScalar(s);
      stump.castShadow = true;
      stump.receiveShadow = true;
      this.group.add(upper, stump);
      const la = rnd() * Math.PI * 2, lm = rnd() * 0.4;
      const hp = Math.round(3 + v.L * s / 4 + (dead ? -1 : 0));
      this.trees.push({
        id: i, x: p.x, z: p.z, y, s, v, type: v.type, upper, stump, rotY,
        H: v.H * s, L: v.L * s, fStart: v.fStart, rb: v.rb * s, cut: v.cut * s, foliageR: v.foliageR * s,
        hp, maxHp: hp, state: 'standing',
        lean: { x: Math.cos(la) * lm, z: Math.sin(la) * lm },
        theta: 0, omega: 0, dir: { x: 0, z: 1 }, shake: 0, quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
        logs: v.logs,
      });
    });

    // --- background trees (instanced, not interactive) ---
    const pools = new Map();
    const addInst = (v, m, shadow) => {
      const key = v.type + V[v.type === 'pine' ? 'pines' : 'dead'].indexOf(v) + (shadow ? 's' : '');
      if (!pools.has(key)) pools.set(key, { v, shadow, mats: [] });
      pools.get(key).mats.push(m);
    };
    const tmp = new THREE.Object3D();
    const bgCount = cfg.bgTrees ?? 900;
    let bgPlaced = 0, guard = 0;
    while (bgPlaced < bgCount && guard++ < bgCount * 4) {
      const a = rnd() * Math.PI * 2;
      const d = PLAY_RADIUS + 1 + Math.pow(rnd(), 0.8) * 115;
      const x = CLEARING.x + Math.cos(a) * d, z = CLEARING.z + Math.sin(a) * d;
      if (Math.abs(x) > 165 || Math.abs(z) > 165) continue;
      const dead = rnd() < (cfg.deadRatio ?? 0) * 0.7;
      const v = dead ? V.dead[Math.floor(rnd() * V.dead.length)] : V.pines[Math.floor(rnd() * V.pines.length)];
      const s = 0.9 + rnd() * 0.6;
      tmp.position.set(x, terrain.height(x, z) - 0.1, z);
      tmp.rotation.set(0, rnd() * Math.PI * 2, 0);
      tmp.scale.setScalar(s);
      tmp.updateMatrix();
      addInst(v, tmp.matrix.clone(), d < PLAY_RADIUS + 18);
      bgPlaced++;
    }
    for (const { v, shadow, mats } of pools.values()) {
      const im = new THREE.InstancedMesh(full(v), M.tree, mats.length);
      mats.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = shadow;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    }

    // --- bushes ---
    const bushMats = V.bushes.map(() => []);
    for (let i = 0; i < (cfg.bushes ?? 140); i++) {
      const a = rnd() * Math.PI * 2;
      const d = 9 + Math.sqrt(rnd()) * 110;
      const x = CLEARING.x + Math.cos(a) * d, z = CLEARING.z + Math.sin(a) * d;
      if (blocked(x, z, 1)) continue;
      if (this.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.6)) continue;
      tmp.position.set(x, terrain.height(x, z) - 0.05, z);
      tmp.rotation.set(0, rnd() * 6.28, 0);
      tmp.scale.setScalar(0.7 + rnd() * 0.8);
      tmp.updateMatrix();
      bushMats[i % bushMats.length].push(tmp.matrix.clone());
    }
    V.bushes.forEach((g, i) => {
      if (!bushMats[i].length) return;
      const im = new THREE.InstancedMesh(g, M.bush, bushMats[i].length);
      bushMats[i].forEach((m, k) => im.setMatrixAt(k, m));
      im.receiveShadow = true;
      im.castShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    });
    return this.group;
  }

  standing() { return this.trees.filter((t) => t.state === 'standing'); }
}
