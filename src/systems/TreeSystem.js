import * as THREE from 'three';
import { bus } from '../core/EventBus.js';
import { pointInBox, clamp } from '../core/MathUtil.js';

const G = 9.81;
const XAXIS = new THREE.Vector3(1, 0, 0);

// Tree chopping, fall prediction, rigid-rod falling physics, crush checks, house impacts, log spawning.
export class TreeSystem {
  constructor(game) {
    this.game = game;
    this.preview = this.makeStrip(0xdfe9ff);
    this.previewMat = this.preview.material;
    this.warn = this.makeStrip(0xff2a1a);
    this.previewSegs = 24;
    this.tmp = new THREE.Vector3();
    this.q = new THREE.Quaternion();
  }

  // A ground-hugging arrow strip used for the fall preview and for event warnings.
  makeStrip(color) {
    const segs = 24;
    const pos = new Float32Array((segs + 1) * 2 * 3);
    const uv = new Float32Array((segs + 1) * 2 * 2);
    const idx = [];
    for (let i = 0; i <= segs; i++) {
      uv.set([0, i / segs, 1, i / segs], i * 4);
      if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ map: this.game.T.preview, transparent: true, depthWrite: false, color, opacity: 0.8, fog: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = 4;
    m.visible = false;
    return m;
  }

  layStrip(mesh, t, dir) {
    const pos = mesh.geometry.attributes.position;
    const segs = this.previewSegs;
    const L = t.L + 0.6;
    const px = -dir.z, pz = dir.x;
    for (let i = 0; i <= segs; i++) {
      const s = 0.4 + (i / segs) * L;
      const w = i / segs > 0.35 ? 0.85 : 0.55;
      const cx = t.x + dir.x * s, cz = t.z + dir.z * s;
      pos.setXYZ(i * 2, cx - px * w, this.world.height(cx - px * w, cz - pz * w) + 0.07, cz - pz * w);
      pos.setXYZ(i * 2 + 1, cx + px * w, this.world.height(cx + px * w, cz + pz * w) + 0.07, cz + pz * w);
    }
    pos.needsUpdate = true;
    mesh.visible = true;
  }

  showWarning(t, dir) {
    this.layStrip(this.warn, t, dir);
    this.warn.material.opacity = 0.55 + Math.abs(Math.sin(this.game.time * 9)) * 0.4;
  }
  hideWarning() { this.warn.visible = false; }

  setup(world, level) {
    this.world = world;
    this.trees = world.forest.trees;
    this.windDev = level.windDeviation ?? 0.1;
    this.game.scene.add(this.preview, this.warn);
    this.preview.visible = false;
    this.warn.visible = false;
    this.felled = 0;
  }

  findTarget(camera, maxDist = 3.0) {
    const o = camera.position;
    const d = camera.getWorldDirection(this.tmp);
    const a = d.x * d.x + d.z * d.z;
    let best = null, bestT = maxDist;
    if (a > 1e-4) {
      for (const t of this.trees) {
        if (t.state !== 'standing') continue;
        const r = t.rb + 0.18;
        const ox = o.x - t.x, oz = o.z - t.z;
        const b = 2 * (ox * d.x + oz * d.z);
        const c = ox * ox + oz * oz - r * r;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        let th = (-b - Math.sqrt(disc)) / (2 * a);
        if (th < 0) th = (-b + Math.sqrt(disc)) / (2 * a);
        if (th <= 0 || th >= bestT) continue;
        const y = o.y + d.y * th;
        if (y < t.y - 0.3 || y > t.y + 4.5) continue;
        best = t; bestT = th;
      }
    }
    if (!best) {
      // generous fallback: facing a trunk at arm's length
      const f = this.game.player.forward;
      for (const t of this.trees) {
        if (t.state !== 'standing') continue;
        const dx = t.x - o.x, dz = t.z - o.z;
        const dist = Math.hypot(dx, dz);
        if (dist < t.rb + 1.5 && (dx * f.x + dz * f.z) / dist > 0.75) return t;
      }
    }
    return best;
  }

  fallDir(t, from) {
    let dx = t.x - from.x, dz = t.z - from.z;
    const l = Math.hypot(dx, dz) || 1;
    dx = dx / l + t.lean.x;
    dz = dz / l + t.lean.z;
    const l2 = Math.hypot(dx, dz) || 1;
    return { x: dx / l2, z: dz / l2 };
  }

  radiusAt(t, s) {
    if (t.type === 'dead') return s < t.L * 0.35 ? t.rb + 0.2 : 1.0;
    if (s < t.fStart * t.s) return t.rb + 0.25;
    const k = clamp((s - t.fStart * t.s) / (t.L - t.fStart * t.s), 0, 1);
    return t.foliageR * (1 - k) * 0.75 + 0.35;
  }

  // Does a tree falling flat in `dir` intersect the cabin footprint?
  pathHitsCabin(t, dir) {
    const box = this.world.cabin.hitBox;
    for (let s = 0.8; s <= t.L + 0.5; s += 0.4) {
      const px = t.x + dir.x * s, pz = t.z + dir.z * s;
      if (pointInBox(px, pz, box, this.radiusAt(t, s) * 0.6)) return true;
    }
    return false;
  }

  updatePreview(target, playerPos, show) {
    if (!target || !show) { this.preview.visible = false; return null; }
    const dir = this.fallDir(target, playerPos);
    const danger = this.pathHitsCabin(target, dir);
    this.layStrip(this.preview, target, dir);
    this.previewMat.color.set(danger ? 0xff3b2f : 0xdfe9ff);
    this.previewMat.opacity = (danger ? 0.75 : 0.5) + Math.sin(this.game.time * 6) * 0.15;
    this.preview.visible = true;
    return { dir, danger };
  }

  chop(t, playerPos, power = 1) {
    const fx = this.game.fx;
    const toP = new THREE.Vector3(playerPos.x - t.x, 0, playerPos.z - t.z).normalize();
    const hit = new THREE.Vector3(t.x + toP.x * t.rb, t.y + 1.1, t.z + toP.z * t.rb);
    fx.chips.emit(14, {
      x: hit.x, y: hit.y, z: hit.z, spread: [0.05, 0.08, 0.05],
      vx: toP.x * 2.5, vy: 2, vz: toP.z * 2.5, vSpread: [1.6, 1.4, 1.6], life: [0.6, 1.3], size: [0.04, 0.09],
      color: [0.78, 0.6, 0.4], colorVar: 0.4, gravity: 9, drag: 0.5,
    });
    if (t.type === 'pine') {
      fx.leaves.emit(6, {
        x: t.x, y: t.y + t.H * 0.6, z: t.z, spread: [t.foliageR * 0.6, t.H * 0.25, t.foliageR * 0.6],
        vSpread: [0.3, 0.2, 0.3], life: [2, 4], size: [0.05, 0.09], color: [0.16, 0.24, 0.15], colorVar: 0.3, gravity: 0.6, drag: 1.5, turb: 1.5,
      });
    }
    t.hp -= power;
    t.shake = 1;
    t.hits = (t.hits || 0) + 1;
    // a growing notch of fresh pale wood where the axe bites
    if (!t.notch) {
      this.notchGeo = this.notchGeo || new THREE.BoxGeometry(1, 1, 1);
      this.notchMat = this.notchMat || new THREE.MeshStandardMaterial({ color: 0xe0c08e, roughness: 0.9, map: this.game.M.logEnd.map });
      t.notch = new THREE.Mesh(this.notchGeo, this.notchMat);
      t.upper.add(t.notch);
      const c = Math.cos(t.rotY), sn = Math.sin(t.rotY);
      const lx = toP.x * c - toP.z * sn, lz = toP.x * sn + toP.z * c;
      const r = (t.rb / t.s) * 0.82;
      t.notch.position.set(lx * r, Math.max(0.15, (1.1 - t.cut) / t.s), lz * r);
      t.notch.rotation.y = Math.atan2(lx, lz);
    }
    const k = Math.min(t.hits, 7);
    t.notch.scale.set((0.14 + 0.035 * k) / t.s, (0.08 + 0.02 * k) / t.s, (0.08 + 0.012 * k) / t.s);
    this.game.audio.play('axeHit', hit);
    bus.emit('tree:chop', t);
    if (t.hp <= 0) this.fell(t, this.fallDir(t, playerPos));
    return hit;
  }

  fell(t, dir, exact = false) {
    const ang = Math.atan2(dir.z, dir.x) + (exact ? 0 : (Math.random() * 2 - 1) * this.windDev);
    t.dir = { x: Math.cos(ang), z: Math.sin(ang) };
    t.axis = new THREE.Vector3(t.dir.z, 0, -t.dir.x).normalize();
    t.state = 'falling';
    t.theta = 0.025;
    t.omega = 0.1;
    t.bounced = false;
    t.crushed = false;
    t.nearMissed = false;
    t.fallT = 0;
    // resting angle adapts to terrain at the tip
    const tipY = this.world.height(t.x + t.dir.x * t.L, t.z + t.dir.z * t.L);
    const rise = tipY - (t.y + t.cut);
    t.restTheta = clamp(Math.PI / 2 - Math.atan2(rise + 0.35, t.L), 1.15, 1.68);
    const p = new THREE.Vector3(t.x, t.y + 3, t.z);
    this.game.audio.play('treeCreak', p);
    bus.emit('tree:fall', t);
  }

  _poseTree(t) {
    this.q.setFromAxisAngle(t.axis, t.theta);
    t.upper.quaternion.copy(this.q).multiply(t.quat);
  }

  _obstacleHit(t) {
    const st = Math.sin(t.theta), ct = Math.cos(t.theta);
    for (let s = 1; s <= t.L; s += 0.5) {
      const px = t.x + t.dir.x * s * st, pz = t.z + t.dir.z * s * st;
      const py = t.y + t.cut + s * ct;
      const rad = this.radiusAt(t, s) * 0.5;
      for (const b of this.world.footprints) {
        const box = b.cabin ? this.world.cabin.hitBox : b;
        if (!pointInBox(px, pz, box, rad)) continue;
        const top = b.cabin ? this.world.cabin.roofHeight(px) : this.world.height(px, pz) + (b.height ?? 4);
        if (py - rad < top) return { box: b, point: new THREE.Vector3(px, Math.min(py, top), pz) };
      }
    }
    return null;
  }

  _crushCheck(t) {
    const player = this.game.player;
    if (!player.alive || t.crushed) return;
    const rx = player.pos.x - t.x, rz = player.pos.z - t.z;
    const along = rx * t.dir.x + rz * t.dir.z;
    const lat = Math.abs(rx * t.dir.z - rz * t.dir.x);
    const st = Math.sin(t.theta), ct = Math.cos(t.theta);
    if (along < 0.2 || st < 0.05) return;
    const s = along / st;
    if (s > t.L + 0.3) return;
    const hy = t.y + t.cut + s * ct;
    if (hy > player.pos.y + 1.9 || hy < player.pos.y - 0.5) return;
    const lethal = s < (t.fStart * t.s) ? t.rb + 0.45 : Math.max(t.rb + 0.45, this.radiusAt(t, s) * 0.45);
    if (lat < lethal && t.theta > 0.55) {
      t.crushed = true;
      player.damage(999, 'tree');
    } else if (lat < lethal + 1.4 && !t.nearMissed && t.theta > 0.9) {
      t.nearMissed = true;
      player.damage(12, 'branches');
      player.addShake(0.6);
    }
  }

  _impact(t, obstacle) {
    const g = this.game;
    const fx = g.fx;
    const st = Math.sin(t.theta), ct = Math.cos(t.theta);
    for (let s = 1; s <= t.L; s += 1.2) {
      const px = t.x + t.dir.x * s * st, pz = t.z + t.dir.z * s * st;
      const py = obstacle ? t.y + t.cut + s * ct : this.world.height(px, pz) + 0.2;
      fx.dust.emit(3, {
        x: px, y: py, z: pz, spread: [0.6, 0.2, 0.6], vSpread: [1.2, 0.6, 1.2], vy: 0.6, life: [1.5, 3],
        size: [0.8, 1.4], sizeEnd: 2.5, color: [0.32, 0.29, 0.25], alpha: 0.35, drag: 1.2, fadeIn: 0.1,
      });
      if (t.type === 'pine' && s > t.fStart * t.s) {
        fx.leaves.emit(5, {
          x: px, y: py + 0.8, z: pz, spread: [1.2, 0.6, 1.2], vy: 1.5, vSpread: [2, 1.5, 2], life: [1.5, 3.5],
          size: [0.05, 0.1], color: [0.15, 0.24, 0.14], colorVar: 0.3, gravity: 1.2, drag: 1.2, turb: 2,
        });
      }
    }
    const mid = new THREE.Vector3(t.x + t.dir.x * t.L * 0.5 * st, t.y + 0.5, t.z + t.dir.z * t.L * 0.5 * st);
    g.audio.play('treeCrash', mid, { size: t.L });
    const dist = mid.distanceTo(g.player.pos);
    g.player.addShake(Math.max(0, 1 - dist / 28) * 0.9);
    let hitCabin = false;
    if (obstacle && obstacle.box.cabin) {
      hitCabin = true;
      const dmg = Math.round(12 + t.L * 1.9);
      g.house.damage(dmg, obstacle.point);
    }
    // banish ghosts caught underneath
    g.ghosts.crushCheck(t);
    bus.emit('tree:landed', t, hitCabin);
  }

  update(dt, time) {
    for (const t of this.trees) {
      if (t.state === 'standing' && t.shake > 0) {
        t.shake = Math.max(0, t.shake - dt * 2.5);
        const w = Math.sin(time * 38) * 0.012 * t.shake;
        this.q.setFromAxisAngle(XAXIS, w * (t.bigShake ? 4 : 1));
        t.upper.quaternion.copy(this.q).multiply(t.quat);
      } else if (t.state === 'falling') {
        t.fallT += dt;
        const alpha = ((3 * G) / (2 * t.L)) * Math.sin(t.theta) * 0.9;
        t.omega += alpha * dt;
        t.theta += t.omega * dt;
        if (t.fallT > 0.7 && !t.whooshed) { t.whooshed = true; this.game.audio.play('treeWhoosh', new THREE.Vector3(t.x, t.y + t.H * 0.5, t.z)); }
        this._crushCheck(t);
        const obs = t.bounced ? null : this._obstacleHit(t);
        if (obs) {
          this._poseTree(t);
          t.state = 'fallen';
          t.fallenT = 0;
          t.onObstacle = true;
          this._impact(t, obs);
          continue;
        }
        if (t.theta >= t.restTheta) {
          t.theta = t.restTheta;
          if (!t.bounced) {
            t.bounced = true;
            t.omega = -t.omega * 0.16;
            this._impact(t, null);
          } else {
            t.state = 'fallen';
            t.fallenT = 0;
          }
        }
        this._poseTree(t);
      } else if (t.state === 'fallen') {
        t.fallenT += dt;
        if (t.fallenT > 1.6) this._breakIntoLogs(t);
      }
    }
  }

  _breakIntoLogs(t) {
    t.state = 'cut';
    t.upper.visible = false;
    this.felled++;
    const st = Math.sin(t.theta);
    const fx = this.game.fx;
    for (let s = 1; s <= t.L; s += 1.5) {
      const px = t.x + t.dir.x * s * st, pz = t.z + t.dir.z * s * st;
      fx.dust.emit(2, {
        x: px, y: this.world.height(px, pz) + 0.5, z: pz, spread: [0.6, 0.3, 0.6], vy: 0.4, vSpread: [0.6, 0.3, 0.6],
        life: [1, 2], size: [0.8, 1.2], sizeEnd: 2, color: [0.3, 0.28, 0.24], alpha: 0.3,
      });
    }
    this.game.wood.spawnFromTree(t);
    bus.emit('tree:cut', t);
  }
}
