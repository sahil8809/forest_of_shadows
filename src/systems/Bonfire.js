import * as THREE from 'three';
import { buildRock } from '../world/TreeFactory.js';
import { clamp, damp, fbm } from '../core/MathUtil.js';
import { FireFX } from './FireFX.js';
import { bus } from '../core/EventBus.js';

// Bonfire: fuel economy, particle flames, glowing coal bed, sparks, smoke,
// a flickering shadow-casting light, and the safe zone ghosts respect.
export class Bonfire {
  constructor(M, T, position, fx, cfg) {
    this.M = M;
    this.T = T;
    this.fx = fx;
    this.pos = position.clone();
    this.maxFuel = 100;
    this.fuel = cfg.startFuel ?? 60;
    this.burnRate = cfg.burnRate ?? 0.4;
    this.logFuel = cfg.logFuel ?? 18;
    this.intensity = this.fuel > 0 ? 1 : 0;
    this.heat = 1;
    this.flare = 0;
    this.out = this.fuel <= 0;
    this.outTime = 0;
    this.sparkAcc = 0;
    this.smokeAcc = 0;
    this.flameAcc = 0;
    this.gust = 0;
    this.frameN = 0;
    this.group = new THREE.Group();
    this.group.position.copy(position);
    this.build();
  }

  build() {
    const { M, T } = this;
    const g = this.group;
    // stone ring
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2;
      const r = new THREE.Mesh(buildRock(300 + i, 0.55), M.stone);
      r.position.set(Math.cos(a) * 1.08, 0.06, Math.sin(a) * 1.08);
      r.scale.setScalar(0.17 + ((i * 37) % 10) / 90);
      r.rotation.set(i, i * 2, 0);
      r.castShadow = r.receiveShadow = true;
      g.add(r);
    }
    // charred logs: teepee + two crossed at the base
    const logGeo = new THREE.CylinderGeometry(0.07, 0.1, 1.25, 9, 3);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const m = new THREE.Mesh(logGeo, M.charcoal);
      m.position.set(Math.cos(a) * 0.3, 0.42, Math.sin(a) * 0.3);
      m.lookAt(0, 1.5, 0);
      m.rotateX(Math.PI / 2);
      m.castShadow = true;
      g.add(m);
    }
    for (const [a, y] of [[0.4, 0.1], [2.1, 0.16]]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.4, 9), M.charcoal);
      m.rotation.set(0, a, Math.PI / 2);
      m.position.y = y;
      m.castShadow = true;
      g.add(m);
    }
    // coal chunks
    for (let i = 0; i < 16; i++) {
      const c = new THREE.Mesh(new THREE.DodecahedronGeometry(0.05 + (i % 4) * 0.015, 0), M.charcoal);
      const a = i * 2.39, r = 0.1 + (i % 5) * 0.09;
      c.position.set(Math.cos(a) * r, 0.04, Math.sin(a) * r);
      c.rotation.set(i, i * 0.7, 0);
      g.add(c);
    }
    // glowing coal points
    const N = 46;
    const pos = new Float32Array(N * 3);
    this.coalCol = new Float32Array(N * 3);
    this.coalSeed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.62;
      pos.set([Math.cos(a) * r, 0.05 + Math.random() * 0.08, Math.sin(a) * r], i * 3);
      this.coalSeed[i] = Math.random() * 100;
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.coalAttr = new THREE.BufferAttribute(this.coalCol, 3).setUsage(THREE.DynamicDrawUsage);
    cg.setAttribute('color', this.coalAttr);
    this.coals = new THREE.Points(cg, new THREE.PointsMaterial({
      map: T.glow, size: 0.16, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    }));
    g.add(this.coals);
    // ember bed + wide ground glow
    this.emberMat = new THREE.MeshBasicMaterial({ map: T.glow, color: 0xff4a10, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), this.emberMat);
    bed.rotation.x = -Math.PI / 2;
    bed.position.y = 0.05;
    g.add(bed);
    this.glowMat = new THREE.MeshBasicMaterial({ map: T.glow, color: 0xff7a30, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), this.glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.03;
    g.add(glow);
    // particle flames (local space of the group)
    this.flames = new FireFX(T.flame, 320, 0.42);
    g.add(this.flames.points);
    // light
    this.light = new THREE.PointLight(0xff8a3d, 60, 0, 2);
    this.light.position.set(0, 1.4, 0);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(512, 512);
    this.light.shadow.camera.near = 0.4;
    this.light.shadow.camera.far = 32;
    this.light.shadow.bias = -0.004;
    this.light.shadow.radius = 3;
    this.light.shadow.autoUpdate = false;
    g.add(this.light);
    this.lightCold = new THREE.Color(0xff6a20);
    this.lightHot = new THREE.Color(0xffa458);
  }

  setShadows(on) { this.light.castShadow = on; }
  setScale(s) { this.flames.setScale(s); }

  get fuelFrac() { return this.fuel / this.maxFuel; }
  // Radius inside which ghosts will not attack (shrinks as the fire weakens).
  get safeRadius() { return this.out ? 0 : 2.5 + 7.5 * this.intensity; }
  // Radius of strong light that burns the Night Stalker.
  get lightRadius() { return this.out ? 0 : 3.5 + 9 * this.intensity; }
  // 0..1 strength used by the darkness model.
  get strength() { return this.out ? 0 : 0.25 + 0.75 * this.fuelFrac; }

  addLogs(n) {
    const space = this.maxFuel - this.fuel;
    if (space < 2) return 0;
    const usable = Math.min(n, Math.ceil(space / this.logFuel));
    this.fuel = Math.min(this.maxFuel, this.fuel + usable * this.logFuel);
    this.flare = 1;
    if (this.out) {
      this.out = false;
      this.outTime = 0;
      bus.emit('fire:lit');
    }
    this.fx.sparks.emit(45, {
      x: this.pos.x, y: this.pos.y + 0.6, z: this.pos.z, spread: [0.4, 0.2, 0.4],
      vy: 4, vSpread: [1.5, 1.5, 1.5], life: [0.8, 2.2], size: [0.03, 0.06], sizeEnd: 0.3,
      color: [1, 0.55, 0.15], gravity: -0.6, drag: 0.6, turb: 3,
    });
    return usable;
  }

  // Something smothers the fire (Lurker, the Hollow).
  smother(amount) {
    if (this.out) return;
    this.fuel = Math.max(0, this.fuel - amount);
    this.gust = 1;
    for (let i = 0; i < 14; i++) this.fx.smoke.emit(1, { x: this.pos.x, y: this.pos.y + 0.6, z: this.pos.z, spread: [0.6, 0.3, 0.6], vy: 1.6, vSpread: [0.8, 0.5, 0.8], life: [3, 5], size: [0.8, 1.4], sizeEnd: 4, color: [0.5, 0.5, 0.52], alpha: 0.45, turb: 1 });
    if (this.fuel <= 0) { this.out = true; this.outTime = 0; bus.emit('fire:out'); }
  }

  // Oil poured on the fire: a roaring flare and a big jump in fuel.
  pourOil() {
    this.fuel = Math.min(this.maxFuel, this.fuel + 40);
    this.flare = 2.2;
    if (this.out) { this.out = false; this.outTime = 0; bus.emit('fire:lit'); }
    this.fx.sparks.emit(90, { x: this.pos.x, y: this.pos.y + 0.8, z: this.pos.z, spread: [0.5, 0.3, 0.5], vy: 6, vSpread: [2.5, 2.5, 2.5], life: [0.8, 2.5], size: [0.03, 0.07], sizeEnd: 0.3, color: [1, 0.6, 0.2], gravity: -0.5, drag: 0.5, turb: 4 });
  }

  // Wind gust event: the flames gutter and lose fuel.
  gustHit(amount) {
    this.gust = 1;
    if (!this.out) this.fuel = Math.max(0.5, this.fuel - amount);
  }

  update(dt, camera, time, wind) {
    if (this.light.castShadow && (this.frameN++ & 1) === 0) this.light.shadow.needsUpdate = true;
    if (!this.out) {
      this.fuel -= this.burnRate * dt * (1 + wind * 0.25);
      if (this.fuel <= 0) {
        this.fuel = 0;
        this.out = true;
        bus.emit('fire:out');
      }
    } else this.outTime += dt;
    this.flare = Math.max(0, this.flare - dt * 0.7);
    const flareK = Math.min(this.flare, 1.6);
    this.gust = Math.max(0, this.gust - dt * 0.35);
    const target = this.out ? 0 : 0.28 + 0.72 * Math.sqrt(this.fuelFrac);
    this.intensity = damp(this.intensity, target, this.out ? 1.4 : 2, dt);
    this.heat = damp(this.heat, this.out ? Math.max(0, 0.55 - this.outTime * 0.015) : 1, 0.5, dt);
    const flick = 0.8 + 0.2 * fbm(time * 4.6, 0.5, 3, 7) + 0.05 * Math.sin(time * 31) - this.gust * 0.35 * Math.abs(Math.sin(time * 13));
    const I = this.intensity * (1 + flareK * 0.45) * (1 - this.gust * 0.4);
    this.light.intensity = 64 * I * flick + 3 * this.heat;
    this.light.color.copy(this.lightCold).lerp(this.lightHot, clamp(flick * I, 0, 1));
    this.light.position.set(Math.sin(time * 5.3) * 0.08 + wind * 0.1, 1.3 + I * 0.3, Math.cos(time * 4.1) * 0.08);
    this.emberMat.opacity = clamp(0.2 + this.heat * 0.7, 0, 1) * (0.8 + 0.2 * flick);
    this.glowMat.opacity = 0.3 * I * flick + 0.06 * this.heat;
    this.M.charcoal.emissiveIntensity = 0.3 + this.heat * 1.4 + I * 1.4;
    // coal shimmer
    for (let i = 0; i < this.coalSeed.length; i++) {
      const s = this.coalSeed[i];
      const k = this.heat * (0.35 + 0.65 * Math.max(0, Math.sin(time * (1.3 + (s % 1.7)) + s) * 0.5 + 0.5 * Math.sin(time * 4.7 + s * 3)));
      this.coalCol[i * 3] = k * 1.0;
      this.coalCol[i * 3 + 1] = k * 0.32;
      this.coalCol[i * 3 + 2] = k * 0.06;
    }
    this.coalAttr.needsUpdate = true;

    // flames
    const W = wind * (1 + this.gust * 3);
    if (I > 0.02) {
      this.flameAcc += dt * (32 + 92 * I);
      let n = Math.floor(this.flameAcc);
      this.flameAcc -= n;
      const sz = 0.68 + 0.62 * I;
      while (n-- > 0) {
        if (Math.random() < 0.7) {
          this.flames.emit(1, 0, 0.22, 0, { r: 0.18 + 0.24 * I, h: 0.15, size: [0.5 * sz, 0.95 * sz], life: [0.55 * (0.7 + 0.5 * I), 1.05 * (0.7 + 0.5 * I)], vy: [0.5, 1.2], heat: [0.78, 1.02], pull: 2.6, vx: W * 0.4 });
        } else {
          this.flames.emit(1, 0, 0.12, 0, { r: 0.32 + 0.2 * I, h: 0.1, size: [0.18, 0.34], life: [0.22, 0.45], vy: [0.2, 0.6], heat: [0.92, 1.08], pull: 1.0, vx: W * 0.2 });
        }
      }
    }
    this.flames.update(dt, time, W);

    // sparks + smoke
    const fx = this.fx;
    this.sparkAcc += dt * (3 + 22 * I);
    while (this.sparkAcc > 1) {
      this.sparkAcc--;
      if (I < 0.03 && Math.random() > this.heat * 0.2) continue;
      fx.sparks.emit(1, {
        x: this.pos.x, y: this.pos.y + 0.6, z: this.pos.z, spread: [0.3, 0.2, 0.3],
        vx: W * 0.8, vy: 1.8 + I * 2.6, vSpread: [0.7, 0.9, 0.7], life: [0.7, 2.4], size: [0.022, 0.045], sizeEnd: 0.25,
        color: [1, 0.55 + Math.random() * 0.3, 0.15], gravity: -0.4, drag: 0.4, turb: 5,
      });
    }
    this.smokeAcc += dt * (this.out ? 3 * this.heat + 0.5 : 2.5 + I * 3);
    while (this.smokeAcc > 1) {
      this.smokeAcc--;
      const grey = this.out ? 0.42 : 0.13;
      fx.smoke.emit(1, {
        x: this.pos.x, y: this.pos.y + 1.6 + I * 1.3, z: this.pos.z, spread: [0.3, 0.2, 0.3],
        vx: W * 1.3, vy: 1.0 + I * 0.8, vSpread: [0.3, 0.3, 0.3], life: [4, 7], size: [0.7, 1.1], sizeEnd: 4.5,
        color: [grey, grey * 0.98, grey * 1.04], alpha: this.out ? 0.25 : 0.38, turb: 0.8, fadeIn: 0.2, fadePow: 1.4,
      });
    }
  }
}
