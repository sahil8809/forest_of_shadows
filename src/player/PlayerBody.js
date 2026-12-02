import * as THREE from 'three';
import { damp, lerp } from '../core/MathUtil.js';

// Simple low-poly woodsman shown only in third-person view (hidden in first person).
// Model faces -Z (same as the camera) so group.rotation.y = player yaw.
export class PlayerBody {
  constructor(M, axe) {
    const g = (this.group = new THREE.Group());
    const mat = (color, rough = 0.85, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
    const jacket = mat(0x5b2a22), jacketDark = mat(0x3a1b17), pants = mat(0x2b2f36), boots = mat(0x1d1612, 0.9);
    const skin = mat(0xc29274, 0.7), hat = mat(0x2a3036, 0.95), belt = mat(0x1a1410, 0.6);
    const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    const cyl = (r0, r1, h, m) => new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 8), m);

    // body pivot (lowered when crouching)
    this.hips = new THREE.Group();
    this.hips.position.y = 0.95;
    g.add(this.hips);
    this.torso = new THREE.Group();
    this.hips.add(this.torso);
    const chest = box(0.44, 0.58, 0.25, jacket);
    chest.position.y = 0.3;
    const collar = box(0.3, 0.08, 0.2, jacketDark);
    collar.position.y = 0.61;
    const beltM = box(0.45, 0.07, 0.26, belt);
    beltM.position.y = 0.03;
    const pack = box(0.3, 0.36, 0.12, jacketDark);
    pack.position.set(0, 0.32, 0.18);
    this.torso.add(chest, collar, beltM, pack);
    // head
    this.head = new THREE.Group();
    this.head.position.y = 0.74;
    this.torso.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 10), skin);
    const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.133, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), hat);
    beanie.position.y = 0.02;
    const brim = cyl(0.136, 0.136, 0.05, hat);
    brim.position.y = 0.03;
    const beard = box(0.17, 0.1, 0.08, mat(0x3b2a1e, 1));
    beard.position.set(0, -0.08, -0.08);
    this.head.add(skull, beanie, brim, beard);

    // two-segment-looking limbs: one pivot at the shoulder/hip, the limb hangs along -Y
    const limb = (len, r, m, endM, endSize) => {
      const root = new THREE.Group();
      const seg = cyl(r, r * 0.85, len, m);
      seg.position.y = -len / 2;
      const end = endM === boots ? box(0.12, 0.1, 0.24, endM) : new THREE.Mesh(new THREE.SphereGeometry(endSize, 8, 6), endM);
      end.position.set(0, -len - 0.02, endM === boots ? -0.05 : 0);
      const hand = new THREE.Group();
      hand.position.y = -len - 0.02;
      root.add(seg, end, hand);
      return { root, hand };
    };
    this.legL = limb(0.86, 0.08, pants, boots);
    this.legR = limb(0.86, 0.08, pants, boots);
    this.legL.root.position.set(-0.11, 0, 0);
    this.legR.root.position.set(0.11, 0, 0);
    this.hips.add(this.legL.root, this.legR.root);
    this.armL = limb(0.6, 0.06, jacket, skin, 0.055);
    this.armR = limb(0.6, 0.06, jacket, skin, 0.055);
    this.armL.root.position.set(-0.29, 0.55, 0);
    this.armR.root.position.set(0.29, 0.55, 0);
    this.torso.add(this.armL.root, this.armR.root);

    // axe in the right hand (shares the viewmodel's geometry and materials)
    this.axe = new THREE.Group();
    for (const c of axe.pivot.children) this.axe.add(c.clone());
    this.axe.position.y = -0.02;
    this.axe.rotation.x = -Math.PI / 2;
    this.axe.position.z = 0.12;
    this.armR.hand.add(this.axe);
    // torch in the left hand; `tip` is where the flame particles are emitted
    this.torch = new THREE.Group();
    const stick = cyl(0.022, 0.028, 0.6, mat(0x4a3322));
    stick.position.y = 0.15;
    const thead = cyl(0.045, 0.035, 0.15, mat(0x1b1612, 1));
    thead.position.y = 0.48;
    this.tip = new THREE.Object3D();
    this.tip.position.y = 0.56;
    this.torch.add(stick, thead, this.tip);
    this.torch.rotation.x = -Math.PI / 2;
    this.torch.visible = false;
    this.armL.hand.add(this.torch);

    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.renderOrder = 0; } });
    g.visible = false;
    this.phase = 0;
    this.crouch = 0;
  }

  // Pose the body from the player state. axe: the viewmodel Axe (its swing timing drives the chop).
  update(dt, p, torchK) {
    const g = this.group;
    g.position.copy(p.pos);
    g.rotation.y = p.yaw;
    const speed = p.alive ? p.speed || 0 : 0;
    this.phase += dt * speed * 2.1;
    const amt = Math.min(1, speed / 4.2);
    const s = Math.sin(this.phase);
    this.crouch = damp(this.crouch, p.crouching ? 1 : 0, 10, dt);
    const c = this.crouch;
    // legs: walk cycle; crouch bends them forward at the hip and drops the body
    this.hips.position.y = 0.95 - c * 0.38 + Math.abs(Math.cos(this.phase)) * 0.03 * amt;
    this.legL.root.rotation.x = s * 0.65 * amt - c * 0.9;
    this.legR.root.rotation.x = -s * 0.65 * amt - c * 0.9;
    this.torso.rotation.x = -c * 0.35 - (p.sprinting ? 0.18 : 0);
    // head follows the look pitch a little
    this.head.rotation.x = damp(this.head.rotation.x, p.pitch * 0.5, 12, dt);

    // right arm: idle swing, or the chop keyed to the viewmodel swing timing
    const ax = p.axe;
    let ra = 0.25 - s * 0.45 * amt;
    if (ax.state === 'swing') {
      const t = ax.t, W = 0.17, S = 0.31, E = 0.62;
      if (t < W) ra = lerp(0.25, 2.7, t / W);
      else if (t < S) ra = lerp(2.7, ax.rebound ? 1.4 : 0.8, (t - W) / (S - W));
      else if (t < E) ra = lerp(ax.rebound ? 1.4 : 0.8, 0.25, (t - S) / (E - S));
    }
    this.armR.root.rotation.x = damp(this.armR.root.rotation.x, ra, 25, dt);
    this.armR.root.rotation.z = 0.1;
    // left arm: holds the torch out in front when lit, otherwise swings
    const tk = torchK;
    this.torch.visible = tk > 0.05;
    this.armL.root.rotation.x = lerp(s * 0.45 * amt + 0.1, 1.25, tk);
    this.armL.root.rotation.z = -0.1 + tk * 0.15;
  }
}
