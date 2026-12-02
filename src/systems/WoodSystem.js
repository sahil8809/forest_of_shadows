import * as THREE from 'three';
import { pointInBox } from '../core/MathUtil.js';

// Wood logs lying on the ground: spawning from felled trees, drop animation, targeting and pickup.
export class WoodSystem {
  constructor(game) {
    this.game = game;
    const M = game.M;
    this.geo = new THREE.CylinderGeometry(0.17, 0.18, 1.15, 10);
    this.geo.rotateZ(Math.PI / 2);
    this.mats = [M.bark, M.logEnd, M.logEnd];
    const hb = M.bark.clone();
    hb.emissive = new THREE.Color(0x6a4318);
    hb.emissiveIntensity = 0.55;
    const he = M.logEnd.clone();
    he.emissive = new THREE.Color(0x6a4318);
    he.emissiveIntensity = 0.55;
    this.hiMats = [hb, he, he];
    this.logs = [];
    this.group = new THREE.Group();
    this.target = null;
  }

  setup(world) {
    this.world = world;
    this.clear();
    this.game.scene.add(this.group);
  }

  clear() {
    for (const l of this.logs) this.group.remove(l.mesh);
    this.logs = [];
    this.target = null;
  }

  spawn(x, z, angle, delay = 0) {
    const mesh = new THREE.Mesh(this.geo, this.mats);
    const gy = this.world.height(x, z) + 0.17;
    mesh.position.set(x, gy + 0.9, z);
    mesh.rotation.set(0, angle, (Math.random() - 0.5) * 0.1);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.logs.push({ mesh, x, z, gy, vy: 0, delay, landed: false });
  }

  spawnFromTree(t) {
    const st = Math.sin(t.theta);
    const n = t.logs;
    const perpX = -t.dir.z, perpZ = t.dir.x;
    for (let i = 0; i < n; i++) {
      const s = t.L * (0.12 + (0.72 * i) / Math.max(1, n - 1));
      const off = (Math.random() - 0.5) * 0.7;
      let x = t.x + t.dir.x * s * st + perpX * off;
      let z = t.z + t.dir.z * s * st + perpZ * off;
      // never leave logs inside a building
      for (const b of this.world.footprints) {
        if (!pointInBox(x, z, b, 0.4)) continue;
        const dl = x - b.minX, dr = b.maxX - x, db = z - b.minZ, df = b.maxZ - z;
        const m = Math.min(dl, dr, db, df);
        if (m === dl) x = b.minX - 0.8; else if (m === dr) x = b.maxX + 0.8; else if (m === db) z = b.minZ - 0.8; else z = b.maxZ + 0.8;
      }
      const angle = -Math.atan2(t.dir.z, t.dir.x) + (Math.random() - 0.5) * 0.6;
      this.spawn(x, z, angle, i * 0.06);
    }
  }

  // Closest log in front of the camera within reach.
  findTarget(camera, reach = 2.8) {
    const cp = camera.position;
    const dir = camera.getWorldDirection(new THREE.Vector3());
    let best = null, bestScore = -1;
    for (const l of this.logs) {
      if (!l.landed) continue;
      const dx = l.mesh.position.x - cp.x, dy = l.mesh.position.y - cp.y, dz = l.mesh.position.z - cp.z;
      const hd = Math.hypot(dx, dz);
      if (hd > reach) continue;
      const d = Math.hypot(dx, dy, dz);
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (dot < 0.6 && hd > 1.1) continue;
      const score = dot - hd * 0.1;
      if (score > bestScore) { bestScore = score; best = l; }
    }
    return best;
  }

  collect(log) {
    const i = this.logs.indexOf(log);
    if (i < 0) return false;
    this.group.remove(log.mesh);
    this.logs.splice(i, 1);
    if (this.target === log) this.target = null;
    return true;
  }

  update(dt, camera) {
    for (const l of this.logs) {
      if (l.landed) continue;
      if (l.delay > 0) { l.delay -= dt; continue; }
      l.vy -= 16 * dt;
      l.mesh.position.y += l.vy * dt;
      if (l.mesh.position.y <= l.gy) {
        l.mesh.position.y = l.gy;
        if (Math.abs(l.vy) > 2) { l.vy = -l.vy * 0.25; this.game.audio.play('logThud', l.mesh.position); }
        else { l.landed = true; l.mesh.rotation.z = 0; }
      }
    }
    const t = this.game.player.alive ? this.findTarget(camera) : null;
    if (t !== this.target) {
      if (this.target) this.target.mesh.material = this.mats;
      if (t) t.mesh.material = this.hiMats;
      this.target = t;
    }
    const pulse = 0.35 + Math.sin(this.game.time * 5) * 0.2;
    this.hiMats[0].emissiveIntensity = pulse;
    this.hiMats[1].emissiveIntensity = pulse;
  }
}
