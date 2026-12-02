import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/MathUtil.js';
import { bus } from '../core/EventBus.js';
import { PlayerBody } from './PlayerBody.js';

const _aim = new THREE.Vector3();

const ease = (t) => t * t * (3 - 2 * t);

// First-person axe viewmodel with a keyframed swing.
export class Axe {
  constructor(M) {
    this.pivot = new THREE.Group();
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x6b4a30, roughness: 0.7, map: M.planks.map });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.78, 10), handleMat);
    handle.position.y = 0.27;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.2, 10), new THREE.MeshStandardMaterial({ color: 0x1d1714, roughness: 0.9 }));
    grip.position.y = -0.02;
    const s = new THREE.Shape();
    s.moveTo(-0.04, 0.045);
    s.lineTo(0.06, 0.04);
    s.lineTo(0.165, 0.095);
    s.quadraticCurveTo(0.2, 0.005, 0.16, -0.09);
    s.lineTo(0.06, -0.03);
    s.lineTo(-0.04, -0.04);
    s.lineTo(-0.05, 0.0);
    s.lineTo(-0.04, 0.045);
    const hg = new THREE.ExtrudeGeometry(s, { depth: 0.024, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 });
    hg.translate(0, 0, -0.012);
    hg.rotateY(Math.PI / 2);
    const head = new THREE.Mesh(hg, M.metal);
    head.position.y = 0.6;
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.17, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 1, roughness: 0.18 })
    );
    edge.position.set(0, 0.6, -0.178);
    edge.rotation.x = 0.1;
    this.pivot.add(handle, grip, head, edge);
    this.pivot.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.renderOrder = 10; } });
    this.rest = { x: 0.42, y: -0.56, z: -0.62, rx: -0.28, ry: 0.5, rz: -0.12 };
    this.pivot.scale.setScalar(0.85);
    this.state = 'idle';
    this.t = 0;
    this.hitFired = false;
    this.rebound = 0;
    this.bob = 0;
  }

  swing() {
    if (this.state !== 'idle') return false;
    this.state = 'swing';
    this.t = 0;
    this.hitFired = false;
    this.rebound = 0;
    return true;
  }

  // Returns true on the frame the blade reaches its target.
  update(dt, moveSpeed, sprint, time) {
    let fire = false;
    const r = this.rest;
    let x = r.x, y = r.y, z = r.z, rx = r.rx, ry = r.ry, rz = r.rz;
    this.bob += dt * moveSpeed * 1.9;
    const bobAmt = Math.min(moveSpeed / 6, 1);
    x += Math.sin(this.bob) * 0.025 * bobAmt;
    y += Math.abs(Math.cos(this.bob)) * 0.02 * bobAmt + Math.sin(time * 1.4) * 0.006;
    if (sprint) { rx -= 0.25; y -= 0.06; x += 0.05; }
    if (this.state === 'swing') {
      this.t += dt;
      const t = this.t;
      const W = 0.17, S = 0.31, E = 0.62;
      if (t < W) {
        const k = ease(t / W);
        rx = lerp(r.rx, 0.65, k); y = lerp(r.y, r.y + 0.12, k); rz = lerp(r.rz, -0.25, k); x = lerp(r.x, r.x + 0.05, k);
      } else if (t < S) {
        let k = (t - W) / (S - W);
        k = k * k;
        if (this.rebound) k = Math.min(k, 0.62);
        rx = lerp(0.65, -1.5, k); y = lerp(r.y + 0.12, -0.62, k); rz = lerp(-0.25, 0.3, k); x = lerp(r.x + 0.05, 0.16, k); z = lerp(r.z, -0.72, k);
        if (!this.hitFired && t > W + (S - W) * 0.7) { this.hitFired = true; fire = true; }
      } else if (t < E) {
        const k = ease((t - S) / (E - S));
        const sk = this.rebound ? 0.62 : 1;
        rx = lerp(lerp(0.65, -1.5, sk), r.rx, k); y = lerp(lerp(r.y + 0.12, -0.62, sk), r.y, k);
        rz = lerp(0.3, r.rz, k); x = lerp(0.16, r.x, k); z = lerp(-0.72, r.z, k);
      } else {
        this.state = 'idle';
      }
    }
    const p = this.pivot;
    p.position.set(damp(p.position.x, x, 30, dt), damp(p.position.y, y, 30, dt), damp(p.position.z, z, 30, dt));
    p.rotation.set(damp(p.rotation.x, rx, 30, dt), damp(p.rotation.y, ry, 30, dt), damp(p.rotation.z, rz, 30, dt));
    return fire;
  }
}

// Hand torch held in the left hand. Its flame is a world-space particle emitter at `tip`.
export class TorchView {
  constructor(M) {
    this.group = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.85, map: M.planks.map });
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.56, 8), wood);
    stick.position.y = 0.05;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.032, 0.15, 10), M.charcoal);
    head.position.y = 0.38;
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 6, 12), M.darkMetal);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.3;
    this.tip = new THREE.Object3D();
    this.tip.position.y = 0.45;
    this.group.add(stick, head, band, this.tip);
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.renderOrder = 10; } });
    this.k = 0;
    this.group.visible = false;
  }

  update(dt, lit, moveSpeed, time) {
    this.k = damp(this.k, lit ? 1 : 0, 7, dt);
    const g = this.group;
    g.visible = this.k > 0.01;
    const b = Math.min(moveSpeed / 6, 1);
    g.position.set(-0.36 + Math.sin(time * 1.9) * 0.008, -0.48 - (1 - this.k) * 0.5 + Math.abs(Math.sin(time * 6 * b)) * 0.02 * b, -0.6);
    g.rotation.set(-0.12 + Math.sin(time * 1.3) * 0.02, 0, 0.2);
  }
}

// Player controller: movement, sprint/stamina, crouch, jump, collision, head bob, camera shake, health.
// Camera: first person (default) or third person over the shoulder (V toggles). Gameplay aiming
// (chopping, picking up, doors) always uses `eyeCam`, a camera at the player's eyes; in third person it is
// aimed at whatever is under the crosshair, so targeting works the same in both views.
export class Player {
  constructor(camera, input, world, M) {
    this.camera = camera;
    this.input = input;
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.radius = 0.38;
    this.eye = 1.65;
    this.axe = new Axe(M);
    camera.add(this.axe.pivot);
    this.torch = new TorchView(M);
    camera.add(this.torch.group);
    this.body = new PlayerBody(M, this.axe);
    this.eyeCam = new THREE.PerspectiveCamera();
    this.view = 'fp';
    this.tpBlend = 0;
    this.camDist = 3;
    this.settings = { sensitivity: 1, invertY: false };
    this.reset(new THREE.Vector3(0, 0, 10), 0);
  }

  reset(spawn, yaw) {
    this.pos.copy(spawn);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = -0.05;
    this.health = 100;
    this.stamina = 100;
    this.exhausted = false;
    this.alive = true;
    this.onGround = true;
    this.shake = 0;
    this.kick = 0;
    this.stepDist = 0;
    this.bobPhase = 0;
    this.lastHurt = 99;
    this.speed = 0;
    this.sprinting = false;
    this.crouching = false;
    this.eyeCur = this.eye;
    this.tpBlend = this.view === 'tp' ? 1 : 0;
    this.camDist = 3;
    this.hidden = false;
    this.sanity = 100;
    this.staminaMul = this.staminaMul ?? 1;
  }

  setView(v) { this.view = v === 'tp' ? 'tp' : 'fp'; }
  toggleView() { this.setView(this.view === 'tp' ? 'fp' : 'tp'); return this.view; }
  // third person is used only while alive and not hiding (death and the bed always use first person)
  get thirdPerson() { return this.tpBlend > 0.5; }

  // Is a third-person camera sample point inside something solid? (tree trunks, walls, the cabin shell)
  camBlocked(x, y, z, trees, headInside) {
    const w = this.world;
    for (const t of trees) if (Math.hypot(t.x - x, t.z - z) < t.rb + 0.22) return true;
    for (const b of w.boxes) {
      if (b.disabled || b.furniture) continue;
      if (x < b.minX - 0.18 || x > b.maxX + 0.18 || z < b.minZ - 0.18 || z > b.maxZ + 0.18) continue;
      if (b.low && y > w.groundAt(x, z) + 1.25) continue;
      return true;
    }
    const cab = w.cabin;
    const inside = cab.isInside(x, z);
    if (inside !== headInside) return true; // never through the cabin walls or roof
    if (inside && y > cab.roofHeight(x) - 0.45) return true;
    return false;
  }

  // Over-the-shoulder camera position, pulled in when something is in the way.
  thirdPersonPos(eyeY, dt, out) {
    const yaw = this.yaw, pitch = this.pitch;
    const cp = Math.cos(pitch);
    const fx = -Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = -Math.cos(yaw) * cp;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const hx = this.pos.x, hy = this.pos.y + eyeY, hz = this.pos.z;
    const want = this.crouching ? 2.4 : 3.0;
    // desired direction from the head: back along the view, a little right and up
    let dx = -fx * want + rx * 0.45, dy = -fy * want + 0.22, dz = -fz * want + rz * 0.45;
    const L = Math.hypot(dx, dy, dz);
    dx /= L; dy /= L; dz /= L;
    const near = this.world.forest.trees.filter((t) => t.state === 'standing' && Math.abs(t.x - hx) < L + 1 && Math.abs(t.z - hz) < L + 1);
    const headInside = this.world.cabin.isInside(hx, hz);
    let free = L;
    for (let d = 0.2; d <= L + 1e-6; d += 0.15) {
      if (this.camBlocked(hx + dx * d, hy + dy * d, hz + dz * d, near, headInside)) { free = Math.max(0.25, d - 0.2); break; }
    }
    // snap in when blocked, ease back out when clear
    this.camDist = free < this.camDist ? free : damp(this.camDist, free, 4, dt);
    const d = Math.min(this.camDist, L);
    out.set(hx + dx * d, hy + dy * d, hz + dz * d);
    const gy = this.world.groundAt(out.x, out.z) + 0.3;
    if (out.y < gy) out.y = gy;
    return out;
  }

  get forward() { return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  addShake(a) { this.shake = Math.min(1.5, this.shake + a); }

  damage(amount, cause) {
    if (!this.alive) return;
    this.health -= amount;
    this.lastHurt = 0;
    bus.emit('player:hurt', amount, cause);
    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      bus.emit('player:dead', cause);
    }
  }

  heal(a) { this.health = Math.min(100, this.health + a); }

  update(dt, time, { locked }) {
    const inp = this.input;
    const sens = this.settings.sensitivity * 0.0022;
    this.yaw -= inp.mouseDX * sens;
    this.pitch -= inp.mouseDY * sens * (this.settings.invertY ? -1 : 1);
    if (inp.isDown('ArrowLeft')) this.yaw += dt * 2.2;
    if (inp.isDown('ArrowRight')) this.yaw -= dt * 2.2;
    if (inp.isDown('ArrowUp')) this.pitch += dt * 1.6;
    if (inp.isDown('ArrowDown')) this.pitch -= dt * 1.6;
    this.pitch = clamp(this.pitch, -1.45, 1.45);

    let mx = 0, mz = 0;
    if (this.alive && !this.hidden) {
      if (inp.isDown('KeyW')) mz -= 1;
      if (inp.isDown('KeyS')) mz += 1;
      if (inp.isDown('KeyA')) mx -= 1;
      if (inp.isDown('KeyD')) mx += 1;
    }
    const len = Math.hypot(mx, mz);
    if (len > 0) { mx /= len; mz /= len; }
    // crouch (hold C): slow and quiet, harder for monsters to see or hear
    this.crouching = this.alive && !this.hidden && inp.isDown('KeyC');
    const wantSprint = inp.isDown('ShiftLeft') || inp.isDown('ShiftRight');
    this.sprinting = wantSprint && !this.crouching && len > 0 && mz < 0.2 && !this.exhausted && this.stamina > 0;
    const speed = this.sprinting ? 7.0 : this.crouching ? 2.0 : 4.2;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = (mx * cy + mz * sy) * speed;
    const wz = (-mx * sy + mz * cy) * speed;
    const accel = this.onGround ? 12 : 2.5;
    this.vel.x = damp(this.vel.x, wx, accel, dt);
    this.vel.z = damp(this.vel.z, wz, accel, dt);
    if (this.alive && !this.hidden && inp.wasPressed('Space') && this.onGround) {
      this.vel.y = 5.4;
      this.onGround = false;
      bus.emit('player:jump');
    }
    this.vel.y -= 18 * dt;
    this.pos.addScaledVector(this.vel, dt);
    this.world.resolve(this.pos, this.radius);
    const gy = this.world.groundAt(this.pos.x, this.pos.z);
    if (this.pos.y <= gy) {
      if (!this.onGround && this.vel.y < -6) bus.emit('player:land', -this.vel.y);
      this.pos.y = gy;
      this.vel.y = 0;
      this.onGround = true;
    } else if (this.pos.y > gy + 0.05) {
      this.onGround = false;
    }

    // stamina
    if (this.sprinting) {
      this.stamina -= 20 * dt * this.staminaMul;
      if (this.stamina <= 0) { this.stamina = 0; this.exhausted = true; bus.emit('player:exhausted'); }
    } else {
      this.stamina = Math.min(100, this.stamina + (this.exhausted ? 10 : 16) * dt);
      if (this.exhausted && this.stamina > 35) this.exhausted = false;
    }

    // footsteps + bob
    const hs = Math.hypot(this.vel.x, this.vel.z);
    this.speed = hs;
    if (this.onGround && hs > 0.6) {
      this.stepDist += hs * dt;
      this.bobPhase += hs * dt * 1.75;
      const stride = this.sprinting ? 2.2 : this.crouching ? 1.1 : 1.6;
      if (this.stepDist > stride) { this.stepDist = 0; bus.emit('player:step', this.sprinting, this.world.surfaceAt(this.pos.x, this.pos.z), this.crouching); }
    }
    const bobK = this.onGround ? Math.min(hs / 4.2, 1.4) : 0;
    const bobY = Math.sin(this.bobPhase * 2) * 0.045 * bobK;
    const bobX = Math.sin(this.bobPhase) * 0.03 * bobK;

    this.lastHurt += dt;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.kick = damp(this.kick, 0, 10, dt);
    const sh = this.shake * this.shake;
    const cam = this.camera;
    this.eyeCur = damp(this.eyeCur ?? this.eye, this.crouching ? 1.15 : this.eye, 10, dt);
    const eye = !this.alive ? damp(cam.position.y - this.pos.y, 0.35, 2.5, dt) : this.hidden ? 0.28 : this.eyeCur;
    cam.position.set(
      this.pos.x + bobX * Math.cos(this.yaw) + (Math.random() - 0.5) * sh * 0.22,
      this.pos.y + eye + bobY + (Math.random() - 0.5) * sh * 0.22,
      this.pos.z - bobX * Math.sin(this.yaw) + (Math.random() - 0.5) * sh * 0.22
    );
    cam.rotation.order = 'YXZ';
    const deadRoll = this.alive ? 0 : 0.6;
    cam.rotation.set(this.pitch + this.kick + (Math.random() - 0.5) * sh * 0.05, this.yaw, bobX * 0.25 + deadRoll);

    // gameplay eye (aiming) always at the head
    const ec = this.eyeCam;
    ec.position.set(this.pos.x, this.pos.y + eye, this.pos.z);
    ec.rotation.order = 'YXZ';
    ec.rotation.set(this.pitch, this.yaw, 0);

    // third person: blend the camera out behind the shoulder
    const tpOn = this.view === 'tp' && this.alive && !this.hidden;
    this.tpBlend = damp(this.tpBlend, tpOn ? 1 : 0, 9, dt);
    if (Math.abs(this.tpBlend - (tpOn ? 1 : 0)) < 0.002) this.tpBlend = tpOn ? 1 : 0;
    if (this.tpBlend > 0) {
      const tp = this.thirdPersonPos(eye, dt, this._tp || (this._tp = new THREE.Vector3()));
      tp.x += (Math.random() - 0.5) * sh * 0.22;
      tp.y += (Math.random() - 0.5) * sh * 0.22;
      const k = this.tpBlend * this.tpBlend * (3 - 2 * this.tpBlend);
      cam.position.lerp(tp, k);
      cam.rotation.z *= 1 - k;
      if (tpOn) {
        // aim the gameplay eye at the point under the crosshair (a few metres past the player)
        cam.updateMatrixWorld();
        cam.getWorldDirection(_aim);
        const reach = cam.position.distanceTo(ec.position) + 2.6;
        ec.lookAt(cam.position.x + _aim.x * reach, cam.position.y + _aim.y * reach, cam.position.z + _aim.z * reach);
      }
    } else this.camDist = this.crouching ? 2.4 : 3.0;
    ec.updateMatrixWorld();

    // body is visible in third person (unless the camera is squeezed right up against the head)
    this.body.update(dt, this, this.torch.k);
    this.body.group.visible = this.tpBlend > 0.15 && !this.hidden && (this.camDist > 1.2 || this.tpBlend < 1);
    // first-person viewmodels while in first person, or when the third-person camera is squeezed into the head
    const fpVis = this.tpBlend < 0.5 || !this.body.group.visible;
    this.axe.pivot.visible = !this.hidden && fpVis;
    if (!fpVis) this.torch.group.visible = false;
    return this.hidden ? false : this.axe.update(dt, this.alive ? hs : 0, this.sprinting, time);
  }
}
