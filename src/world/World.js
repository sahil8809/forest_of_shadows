import * as THREE from 'three';
import { Terrain, CLEARING } from './Terrain.js';
import { Forest, PLAY_RADIUS } from './Forest.js';
import { Cabin } from './Cabin.js';
import { buildGrass, buildRocks, FogLayer, buildVillage } from './Props.js';
import { pointInBox, segmentHitsBox } from '../core/MathUtil.js';

// Builds a level's environment and answers spatial queries (collision, line of sight).
export class World {
  constructor(scene, M, T) {
    this.scene = scene;
    this.M = M;
    this.T = T;
    this.root = null;
    this.firePos = new THREE.Vector3(0, 0, 10.5);
    this.spawn = new THREE.Vector3(4.6, 0, 17.6);
  }

  build(level, quality) {
    this.dispose();
    const env = level.env;
    this.root = new THREE.Group();
    this.boxes = [];       // collision boxes (walls, railings, buildings)
    this.footprints = [];  // whole-building footprints (spawn exclusion, log push-out, tree impacts)
    this.circles = [];
    this.terrain = new Terrain(level.seed, env);
    this.root.add(this.terrain.build(this.M.ground));
    this.ridges = this.terrain.buildRidges();
    this.root.add(this.ridges);
    this.firePos.y = this.terrain.height(this.firePos.x, this.firePos.z);
    this.spawn.y = this.terrain.height(this.spawn.x, this.spawn.z);

    this.cabin = new Cabin(this.M, new THREE.Vector3(0, this.terrain.height(0, 0), 0));
    this.root.add(this.cabin.group);
    this.footprints.push({ ...this.cabin.box, cabin: true });
    this.boxes.push(...this.cabin.buildColliders());
    this.circles.push({ x: this.firePos.x, z: this.firePos.z, r: 1.25 });

    if (env.village) {
      const v = buildVillage(this, level.seed);
      this.root.add(v.group);
      this.candles = v.candles;
      this.candleLights = v.lights;
    } else { this.candles = []; this.candleLights = []; }

    this.forest = new Forest(this, { ...env, seed: level.seed, bgTrees: quality === 'low' ? 450 : quality === 'medium' ? 700 : 950 });
    this.root.add(this.forest.build());
    this.root.add(buildRocks(this, level.seed, env.rocks ?? 46));
    const grassCount = quality === 'low' ? 3500 : quality === 'medium' ? 9000 : 16000;
    this.root.add(buildGrass(this, Math.round(grassCount * (env.grass ?? 1)), level.seed));
    this.fogLayer = new FogLayer(this.T, quality === 'low' ? 40 : 80, level.seed, this.terrain);
    this.root.add(this.fogLayer.mesh);
    this.scene.add(this.root);
    return this;
  }

  dispose() {
    if (!this.root) return;
    this.scene.remove(this.root);
    // Geometry for trees/grass is cached and shared; only dispose per-level geometry.
    this.terrain.mesh.geometry.dispose();
    this.root = null;
  }

  height(x, z) { return this.terrain.height(x, z); }

  // Walkable ground: terrain, or the cabin floor / porch / steps.
  groundAt(x, z) {
    const f = this.cabin.floorAt(x, z);
    return f === null ? this.terrain.height(x, z) : Math.max(f, this.terrain.height(x, z));
  }

  surfaceAt(x, z) { return this.cabin.floorAt(x, z) === null ? 'ground' : 'wood'; }

  // Push a circle (player/ghost) out of trees, rocks, the bonfire and buildings.
  resolve(pos, radius, { trees = true, boxes = true, boundary = true } = {}) {
    if (trees) {
      for (const t of this.forest.trees) {
        const r = (t.state === 'standing' ? t.rb + 0.12 : t.rb * 0.95) + radius;
        const dx = pos.x - t.x, dz = pos.z - t.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          pos.x = t.x + (dx / d) * r;
          pos.z = t.z + (dz / d) * r;
        }
      }
      for (const c of this.circles) {
        const r = c.r + radius;
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          pos.x = c.x + (dx / d) * r;
          pos.z = c.z + (dz / d) * r;
        }
      }
    }
    if (boxes) {
      for (const b of this.boxes) {
        if (b.disabled || !pointInBox(pos.x, pos.z, b, radius)) continue;
        const dl = pos.x - (b.minX - radius), dr = b.maxX + radius - pos.x;
        const db = pos.z - (b.minZ - radius), df = b.maxZ + radius - pos.z;
        const m = Math.min(dl, dr, db, df);
        if (m === dl) pos.x = b.minX - radius;
        else if (m === dr) pos.x = b.maxX + radius;
        else if (m === db) pos.z = b.minZ - radius;
        else pos.z = b.maxZ + radius;
      }
    }
    if (boundary) {
      const dx = pos.x - CLEARING.x, dz = pos.z - CLEARING.z;
      const d = Math.hypot(dx, dz);
      if (d > PLAY_RADIUS) {
        pos.x = CLEARING.x + (dx / d) * PLAY_RADIUS;
        pos.z = CLEARING.z + (dz / d) * PLAY_RADIUS;
      }
    }
    return pos;
  }

  // True when a standing trunk or a building blocks the straight line between two points.
  lineBlocked(ax, az, bx, bz, ignoreTree = null) {
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    for (const t of this.forest.trees) {
      if (t.state !== 'standing' || t === ignoreTree) continue;
      const tt = ((t.x - ax) * dx + (t.z - az) * dz) / (len2 || 1);
      if (tt <= 0.02 || tt >= 0.98) continue;
      const cx = ax + dx * tt, cz = az + dz * tt;
      if (Math.hypot(t.x - cx, t.z - cz) < t.rb + 0.04) return true;
    }
    for (const b of this.boxes) if (!b.disabled && !b.furniture && segmentHitsBox(ax, az, bx, bz, b)) return true;
    return false;
  }

  insideBox(x, z, pad = 0) { return this.footprints.some((b) => pointInBox(x, z, b, pad)); }
}
