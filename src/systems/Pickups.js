import * as THREE from 'three';
import { mulberry32, pointInBox } from '../core/MathUtil.js';
import { CLEARING } from '../world/Terrain.js';
import { NOTES } from '../levels/story.js';

// Collectible items scattered in the forest each night:
//  note  — a page of the story (journal)          herb — +25 health, +15 sanity
//  oil   — pour on the bonfire for a huge flare    salt — pour a ring ghosts cannot cross (G)
export class Pickups {
  constructor(game) {
    this.game = game;
    this.items = [];
    this.group = new THREE.Group();
    this.target = null;
    const T = game.T;
    // paper texture
    const c = document.createElement('canvas');
    c.width = 128; c.height = 160;
    const x = c.getContext('2d');
    x.fillStyle = '#d8ceb4'; x.fillRect(0, 0, 128, 160);
    x.strokeStyle = 'rgba(60,40,20,0.55)'; x.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) { x.beginPath(); x.moveTo(14, 22 + i * 11); x.lineTo(110 - (i % 3) * 14, 22 + i * 11); x.stroke(); }
    x.fillStyle = 'rgba(90,60,30,0.25)'; x.beginPath(); x.arc(96, 128, 22, 0, 6.3); x.fill();
    const paper = new THREE.CanvasTexture(c);
    paper.colorSpace = THREE.SRGBColorSpace;
    this.mats = {
      paper: new THREE.MeshStandardMaterial({ map: paper, roughness: 0.95, side: THREE.DoubleSide, emissive: 0x2a2418, emissiveIntensity: 0.6 }),
      cap: new THREE.MeshStandardMaterial({ color: 0x1a4a40, emissive: 0x40ffc8, emissiveIntensity: 1.4, roughness: 0.5 }),
      stem: new THREE.MeshStandardMaterial({ color: 0xcfc6b0, roughness: 0.8 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x8a5214, emissive: 0x3a1a00, emissiveIntensity: 0.8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.88 }),
      cork: new THREE.MeshStandardMaterial({ color: 0x6b4a2a, roughness: 1 }),
      sack: new THREE.MeshStandardMaterial({ color: 0xd9d2c2, roughness: 1, map: game.M.planks.map }),
    };
    this.glow = {
      note: new THREE.SpriteMaterial({ map: T.glow, color: 0xfff0c8, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }),
      herb: new THREE.SpriteMaterial({ map: T.glow, color: 0x40ffc8, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }),
      oil: new THREE.SpriteMaterial({ map: T.glow, color: 0xffa040, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }),
      salt: new THREE.SpriteMaterial({ map: T.glow, color: 0xdfe8ff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }),
    };
  }

  model(type) {
    const g = new THREE.Group();
    const M = this.mats;
    if (type === 'note') {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.34), M.paper);
      p.rotation.x = -Math.PI / 2 + 0.15;
      p.position.y = 0.04;
      g.add(p);
    } else if (type === 'herb') {
      for (let i = 0; i < 5; i++) {
        const a = i * 1.3, r = 0.06 + (i % 3) * 0.05, h = 0.07 + (i % 2) * 0.06;
        const st = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, h, 6), M.stem);
        st.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.035 + (i % 2) * 0.015, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), M.cap);
        cap.position.set(Math.cos(a) * r, h, Math.sin(a) * r);
        g.add(st, cap);
      }
    } else if (type === 'oil') {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.07, 0.2, 12), M.glass);
      b.position.y = 0.1;
      const n = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.04, 0.08, 10), M.glass);
      n.position.y = 0.24;
      const k = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.04, 8), M.cork);
      k.position.y = 0.3;
      g.add(b, n, k);
    } else {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), M.sack);
      s.scale.set(1, 0.8, 1);
      s.position.y = 0.1;
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.08, 8), M.sack);
      t.position.y = 0.22;
      g.add(s, t);
    }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const sp = new THREE.Sprite(this.glow[type]);
    sp.scale.setScalar(type === 'note' ? 1.1 : 0.9);
    sp.position.y = 0.25;
    g.add(sp);
    g.userData.sprite = sp;
    return g;
  }

  clear() {
    for (const it of this.items) this.group.remove(it.group);
    this.items = [];
    this.target = null;
  }

  setup(level, notesFound, skipIds = []) {
    this.clear();
    this.game.scene.add(this.group);
    const world = this.game.world;
    const rnd = mulberry32(level.seed * 7 + 4242);
    const trees = world.forest.trees;
    const place = (nearTree) => {
      for (let k = 0; k < 60; k++) {
        let x, z;
        if (nearTree) {
          const t = trees[Math.floor(rnd() * trees.length)];
          const d = Math.hypot(t.x - CLEARING.x, t.z - CLEARING.z);
          if (d < 14 || d > 48) continue;
          const a = rnd() * Math.PI * 2;
          x = t.x + Math.cos(a) * (t.rb + 0.5); z = t.z + Math.sin(a) * (t.rb + 0.5);
        } else {
          const a = rnd() * Math.PI * 2, d = 10 + Math.sqrt(rnd()) * 40;
          x = CLEARING.x + Math.cos(a) * d; z = CLEARING.z + Math.sin(a) * d;
        }
        if (world.footprints.some((b) => pointInBox(x, z, b, 1.5))) continue;
        if (Math.hypot(x - world.firePos.x, z - world.firePos.z) < 4) continue;
        if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < t.rb + 0.35)) continue;
        return { x, z };
      }
      return null;
    };
    const list = [];
    for (const n of NOTES.filter((n) => n.night === level.id)) list.push({ type: 'note', noteId: n.id, near: true });
    const pk = level.pickups || {};
    for (let i = 0; i < (pk.herb ?? 4); i++) list.push({ type: 'herb', near: true });
    for (let i = 0; i < (pk.oil ?? 2); i++) list.push({ type: 'oil' });
    for (let i = 0; i < (pk.salt ?? 2); i++) list.push({ type: 'salt', near: rnd() < 0.5 });
    list.forEach((spec, i) => {
      const pos = place(spec.near);
      if (!pos) return;
      if (skipIds.includes(i)) return;
      if (spec.type === 'note' && notesFound.has(spec.noteId)) return;
      const g = this.model(spec.type);
      g.position.set(pos.x, world.groundAt(pos.x, pos.z), pos.z);
      g.rotation.y = rnd() * Math.PI * 2;
      this.group.add(g);
      this.items.push({ id: i, ...spec, group: g, x: pos.x, z: pos.z, phase: rnd() * 6 });
    });
  }

  findTarget(camera, reach = 2.6) {
    const cp = camera.position;
    const dir = camera.getWorldDirection(new THREE.Vector3());
    let best = null, bs = -1;
    for (const it of this.items) {
      const p = it.group.position;
      const dx = p.x - cp.x, dy = p.y + 0.1 - cp.y, dz = p.z - cp.z;
      const hd = Math.hypot(dx, dz);
      if (hd > reach) continue;
      const d = Math.hypot(dx, dy, dz);
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (dot < 0.55 && hd > 1.0) continue;
      const score = dot - hd * 0.1;
      if (score > bs) { bs = score; best = it; }
    }
    return best;
  }

  collect(it) {
    const i = this.items.indexOf(it);
    if (i < 0) return null;
    this.group.remove(it.group);
    this.items.splice(i, 1);
    if (this.target === it) this.target = null;
    return it;
  }

  collectedIds(totalSpawned) { return totalSpawned; }

  update(dt, camera, time) {
    for (const it of this.items) {
      const sp = it.group.userData.sprite;
      sp.position.y = 0.25 + Math.sin(time * 2 + it.phase) * 0.05;
      sp.material.opacity = (it === this.target ? 0.9 : 0.35) + Math.sin(time * 3 + it.phase) * 0.1;
      if (it.type === 'note') it.group.rotation.z = Math.sin(time * 3 + it.phase) * 0.06;
    }
    this.target = this.game.player.alive ? this.findTarget(camera) : null;
  }
}

// Salt rings: ghosts cannot enter them while they last.
export class Wards {
  constructor(game) {
    this.game = game;
    this.circles = [];
    this.group = new THREE.Group();
    this.mat = new THREE.MeshBasicMaterial({ color: 0xe8eef8, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
    this.glowMat = new THREE.MeshBasicMaterial({ map: game.T.glow, color: 0xbfd2ff, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false });
  }

  clear() {
    for (const c of this.circles) this.group.remove(c.mesh);
    this.circles = [];
    if (!this.group.parent) this.game.scene.add(this.group);
  }

  place(x, z) {
    if (this.circles.length >= 2) { const old = this.circles.shift(); this.group.remove(old.mesh); }
    const r = 2.5;
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.12, r + 0.06, 64), this.mat.clone());
    ring.rotation.x = -Math.PI / 2;
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(r * 2.6, r * 2.6), this.glowMat.clone());
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.01;
    g.add(ring, glow);
    g.position.set(x, this.game.world.groundAt(x, z) + 0.04, z);
    this.group.add(g);
    this.circles.push({ x, z, r, t: 45, mesh: g, ring, glow });
  }

  contains(x, z, pad = 0) {
    return this.circles.find((c) => Math.hypot(x - c.x, z - c.z) < c.r + pad) || null;
  }

  update(dt) {
    for (let i = this.circles.length - 1; i >= 0; i--) {
      const c = this.circles[i];
      c.t -= dt;
      const k = Math.min(1, c.t / 5);
      c.ring.material.opacity = 0.85 * k;
      c.glow.material.opacity = 0.25 * k * (0.8 + Math.sin(this.game.time * 3) * 0.2);
      if (Math.random() < dt * 8) {
        const a = Math.random() * Math.PI * 2;
        this.game.fx.motes.emit(1, { x: c.x + Math.cos(a) * c.r, y: c.mesh.position.y + 0.1, z: c.z + Math.sin(a) * c.r, vy: 0.4, vSpread: [0.1, 0.1, 0.1], life: [1, 2], size: [0.03, 0.05], color: [0.8, 0.88, 1], alpha: 0.8 });
      }
      if (c.t <= 0) { this.group.remove(c.mesh); this.circles.splice(i, 1); }
    }
  }
}
