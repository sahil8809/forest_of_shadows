import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addRim } from '../core/Materials.js';
import { mulberry32 } from '../core/MathUtil.js';

// Procedurally modelled ghosts. Each returns { group, rig, mats, eyeMats, height }.

function capsule(r, len, mat, seg = 8) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, seg), mat);
  m.castShadow = true;
  return m;
}

// A two-bone limb hanging along -Y from its pivot. Returns { root, upper, lower, end }.
function limb(l1, l2, r1, r2, mat) {
  const root = new THREE.Group();
  const up = capsule(r1, l1, mat);
  up.position.y = -l1 / 2;
  root.add(up);
  const knee = new THREE.Group();
  knee.position.y = -l1;
  root.add(knee);
  const lo = capsule(r2, l2, mat);
  lo.position.y = -l2 / 2;
  knee.add(lo);
  const end = new THREE.Group();
  end.position.y = -l2;
  knee.add(end);
  return { root, knee, end };
}

function claws(parent, n, len, mat, spread = 0.5) {
  for (let i = 0; i < n; i++) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.014, len, 5), mat);
    const a = (i / (n - 1) - 0.5) * spread;
    c.position.set(Math.sin(a) * 0.05, -len / 2, Math.cos(a) * 0.02);
    c.rotation.set(Math.PI + 0.25, 0, a * 0.8);
    c.castShadow = true;
    parent.add(c);
  }
}

function eyes(parent, positions, color, size, T) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 9 });
  const glowMat = new THREE.SpriteMaterial({ map: T.glow, color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  for (const [x, y, z, sx = 1.6, rz = 0] of positions) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(size, 10, 8), mat);
    e.scale.set(sx, 0.75, 0.6);
    e.position.set(x, y, z);
    e.rotation.z = rz;
    parent.add(e);
    const s = new THREE.Sprite(glowMat);
    s.position.set(x, y, z + 0.02);
    s.scale.setScalar(size * 14);
    parent.add(s);
  }
  return [mat, glowMat];
}

function strandSheet(T, color) {
  return new THREE.MeshStandardMaterial({ color, map: T.strands, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1, transparent: false });
}

// Hanging ragged strips arranged in a ring.
function strands(count, ringR, yTop, hMin, hMax, seed, wMin = 0.25, wMax = 0.5, arc = Math.PI * 2) {
  const r = mulberry32(seed);
  const parts = [];
  for (let i = 0; i < count; i++) {
    const h = hMin + r() * (hMax - hMin);
    const w = wMin + r() * (wMax - wMin);
    const g = new THREE.PlaneGeometry(w, h, 1, 4);
    g.translate(0, -h / 2, 0);
    // flare outward toward the bottom
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) p.setZ(k, p.getZ(k) + (-p.getY(k) / h) * 0.18 * (0.5 + r()));
    const a = (i / count) * arc + r() * 0.3 - arc / 2 + Math.PI / 2;
    g.rotateY(-a + Math.PI / 2);
    g.translate(Math.cos(a) * ringR, yTop - r() * 0.25, Math.sin(a) * ringR);
    const uv = g.attributes.uv;
    const u0 = r() * 0.7;
    for (let k = 0; k < uv.count; k++) uv.setX(k, u0 + uv.getX(k) * 0.3);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

export function collectMats(group) {
  const set = new Set();
  group.traverse((o) => {
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => set.add(m));
  });
  const mats = [...set];
  for (const m of mats) {
    m.userData.baseOpacity = m.opacity;
  }
  return mats;
}

// THE WATCHER — a towering, shaggy shadow with pale slit eyes.
export function buildWatcher(T) {
  const g = new THREE.Group();
  const body = addRim(new THREE.MeshStandardMaterial({ color: 0x07080b, roughness: 1 }), 0x6a88c0, 0.7);
  const hair = strandSheet(T, 0x08090c);
  const torso = capsule(0.27, 0.95, body);
  torso.scale.set(1, 1, 0.72);
  torso.position.y = 2.05;
  torso.rotation.x = 0.12;
  g.add(torso);
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), body);
  hips.position.y = 1.52;
  hips.scale.set(1, 0.8, 0.75);
  g.add(hips);
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 2.62, 0.08);
  g.add(headPivot);
  const neck = capsule(0.07, 0.18, body);
  neck.position.y = 0.08;
  headPivot.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), body);
  head.scale.set(0.82, 1.45, 0.95);
  head.position.y = 0.33;
  headPivot.add(head);
  const eyeMats = eyes(headPivot, [[-0.07, 0.37, 0.205, 1.8, 0.35], [0.07, 0.37, 0.205, 1.8, -0.35]], 0xdff2ff, 0.03, T);
  const hood = new THREE.Mesh(strands(14, 0.2, 0.55, 0.5, 0.9, 3, 0.15, 0.3), hair);
  headPivot.add(hood);
  const rig = { head: headPivot, torso };
  for (const side of [-1, 1]) {
    const arm = limb(0.78, 0.82, 0.065, 0.05, body);
    arm.root.position.set(side * 0.38, 2.42, 0);
    arm.root.rotation.z = side * 0.12;
    arm.knee.rotation.x = -0.15;
    claws(arm.end, 4, 0.36, body, 0.9);
    const armHair = new THREE.Mesh(strands(7, 0.07, -0.05, 0.6, 1.1, 10 + side, 0.12, 0.22), hair);
    arm.root.add(armHair);
    g.add(arm.root);
    rig[side < 0 ? 'armL' : 'armR'] = arm;
    const leg = limb(0.78, 0.82, 0.085, 0.06, body);
    leg.root.position.set(side * 0.17, 1.5, 0);
    leg.root.rotation.z = side * 0.06;
    g.add(leg.root);
    rig[side < 0 ? 'legL' : 'legR'] = leg;
  }
  const shroud = new THREE.Mesh(strands(46, 0.28, 2.55, 0.9, 1.9, 5, 0.25, 0.5), hair);
  g.add(shroud);
  const skirt = new THREE.Mesh(strands(24, 0.3, 1.7, 0.6, 1.3, 9, 0.25, 0.45), hair);
  g.add(skirt);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, rig, mats: collectMats(g), eyeMats, height: 3.1 };
}

// THE NIGHT STALKER — an emaciated long-limbed crawler with tendrils on its back.
export function buildStalker(T) {
  const g = new THREE.Group();
  const skin = addRim(new THREE.MeshStandardMaterial({ color: 0x5e5550, map: T.skin.map, normalMap: T.skin.normalMap, roughness: 0.65 }), 0x8c96b4, 0.42);
  const dark = new THREE.MeshStandardMaterial({ color: 0x0a0808, roughness: 0.8 });
  const torso = capsule(0.17, 0.85, skin);
  torso.rotation.x = Math.PI / 2 - 0.4;
  torso.position.set(0, 1.08, 0.05);
  torso.scale.set(1, 1, 0.8);
  g.add(torso);
  for (let i = 0; i < 6; i++) {
    const v = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), skin);
    v.position.set(0, 1.0 + i * 0.07 + 0.17, -0.35 + i * 0.13);
    g.add(v);
  }
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.42, 0.55);
  g.add(headPivot);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), skin);
  skull.scale.set(0.85, 1.0, 1.3);
  skull.position.z = 0.08;
  headPivot.add(skull);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), dark);
  jaw.scale.set(0.8, 0.5, 1.0);
  jaw.position.set(0, -0.1, 0.16);
  headPivot.add(jaw);
  const eyeMats = eyes(headPivot, [[-0.06, 0.04, 0.285, 1.2], [0.06, 0.04, 0.285, 1.2]], 0xf4f8ff, 0.03, T);
  const rig = { head: headPivot, torso, limbs: [] };
  const defs = [
    { side: -1, front: true, x: -0.22, y: 1.25, z: 0.42, l1: 0.95, l2: 1.1 },
    { side: 1, front: true, x: 0.22, y: 1.25, z: 0.42, l1: 0.95, l2: 1.1 },
    { side: -1, front: false, x: -0.18, y: 1.0, z: -0.42, l1: 0.88, l2: 1.0 },
    { side: 1, front: false, x: 0.18, y: 1.0, z: -0.42, l1: 0.88, l2: 1.0 },
  ];
  for (const d of defs) {
    const l = limb(d.l1, d.l2, 0.06, 0.045, skin);
    l.root.position.set(d.x, d.y, d.z);
    l.base = { z: d.side * 1.3, kz: -d.side * 1.72 };
    l.root.rotation.z = l.base.z;
    l.knee.rotation.z = l.base.kz;
    if (d.front) claws(l.end, 5, 0.34, dark, 1.2);
    l.side = d.side;
    l.front = d.front;
    g.add(l.root);
    rig.limbs.push(l);
  }
  // tendrils
  const r = mulberry32(42);
  const tendrilMat = addRim(new THREE.MeshStandardMaterial({ color: 0x141010, roughness: 0.9 }), 0x6a4040, 0.3);
  rig.tendrils = [];
  for (let i = 0; i < 7; i++) {
    const pts = [];
    const bx = (r() - 0.5) * 0.25, bz = -0.2 + r() * 0.5;
    for (let k = 0; k < 6; k++) {
      const t = k / 5;
      pts.push(new THREE.Vector3(bx + Math.sin(t * 3 + i) * 0.25 * t + bx * t * 2, 1.2 + t * (0.6 + r() * 0.5), bz - t * 0.5 + Math.cos(t * 4 + i) * 0.15 * t));
    }
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.014 * (1 + r()), 5), tendrilMat);
    g.add(tube);
    rig.tendrils.push(tube);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  // scale the whole rig up so it reads as a large, menacing crawler
  const outer = new THREE.Group();
  g.scale.setScalar(1.3);
  outer.add(g);
  return { group: outer, rig, mats: collectMats(outer), eyeMats, height: 2.1 };
}

// THE LURKER — a pale, hunched figure with long black hair and a gaping mouth.
export function buildLurker(T) {
  const g = new THREE.Group();
  const skin = addRim(new THREE.MeshStandardMaterial({ color: 0xbdb8ae, emissive: 0x2c3038, roughness: 0.6, map: T.skin.map, transparent: true, opacity: 0.94 }), 0xbcd0ff, 0.75);
  skin.color.set(0xd8d2c6);
  const dark = new THREE.MeshStandardMaterial({ color: 0x020202, roughness: 1 });
  const hair = strandSheet(T, 0x050505);
  const torso = capsule(0.15, 0.65, skin);
  torso.position.set(0, 1.45, 0.08);
  torso.rotation.x = 0.55;
  torso.scale.set(1, 1, 0.75);
  g.add(torso);
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), skin);
  pelvis.position.set(0, 1.04, -0.05);
  pelvis.scale.set(1, 0.8, 0.8);
  g.add(pelvis);
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.88, 0.36);
  g.add(headPivot);
  const neck = capsule(0.045, 0.22, skin);
  neck.rotation.x = 0.9;
  neck.position.set(0, -0.06, -0.08);
  headPivot.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), skin);
  head.scale.set(0.88, 1.25, 1.0);
  head.position.set(0, 0.08, 0.06);
  headPivot.add(head);
  for (const x of [-0.055, 0.055]) {
    const sock = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), dark);
    sock.scale.set(1.2, 1.4, 0.6);
    sock.position.set(x, 0.12, 0.19);
    headPivot.add(sock);
  }
  const eyeMats = eyes(headPivot, [[-0.055, 0.12, 0.215, 0.6], [0.055, 0.12, 0.215, 0.6]], 0xffd8c8, 0.012, T);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), dark);
  mouth.scale.set(0.8, 1.7, 0.4);
  mouth.position.set(0, -0.06, 0.19);
  headPivot.add(mouth);
  const hairMesh = new THREE.Mesh(strands(26, 0.15, 0.32, 0.8, 1.4, 77, 0.1, 0.2, Math.PI * 1.55), hair);
  hairMesh.rotation.y = Math.PI;
  headPivot.add(hairMesh);
  const fringe = new THREE.Mesh(strands(8, 0.17, 0.3, 0.35, 0.7, 78, 0.08, 0.14, 1.2), hair);
  headPivot.add(fringe);
  const rig = { head: headPivot, torso };
  for (const side of [-1, 1]) {
    const arm = limb(0.62, 0.7, 0.04, 0.032, skin);
    arm.root.position.set(side * 0.2, 1.72, 0.28);
    arm.root.rotation.set(-0.35, 0, side * 0.08);
    arm.knee.rotation.x = -0.3;
    claws(arm.end, 4, 0.2, skin, 0.7);
    g.add(arm.root);
    rig[side < 0 ? 'armL' : 'armR'] = arm;
    const leg = limb(0.55, 0.56, 0.055, 0.04, skin);
    leg.root.position.set(side * 0.11, 1.05, -0.05);
    leg.root.rotation.x = 0.35;
    leg.knee.rotation.x = -0.6;
    g.add(leg.root);
    rig[side < 0 ? 'legL' : 'legR'] = leg;
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: g, rig, mats: collectMats(g), eyeMats, height: 2.1 };
}

// THE HOLLOW — the forest itself, a giant crowned in branches. Final night boss.
export function buildHollow(T) {
  const base = buildWatcher(T);
  base.eyeMats[0].emissive.set(0xff3a1a);
  base.eyeMats[1].color.set(0xff5030);
  for (const m of base.mats) if (m.userData.rimColor) { m.userData.rimColor.value.set(0xc0402a); m.userData.rim.value = 1.4; }
  const crownMat = addRim(new THREE.MeshStandardMaterial({ color: 0x0c0907, roughness: 1 }), 0xc0402a, 1.2);
  const r = mulberry32(777);
  const branch = (x0, y0, z0, dir, len, rad, depth) => {
    const pts = [new THREE.Vector3(x0, y0, z0)];
    let p = pts[0].clone(), d = dir.clone();
    for (let i = 1; i <= 5; i++) {
      d.x += (r() - 0.5) * 0.4; d.z += (r() - 0.5) * 0.4; d.y += 0.15; d.normalize();
      p = p.clone().addScaledVector(d, len / 5);
      pts.push(p);
    }
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, rad, 5), crownMat);
    base.rig.head.add(tube);
    if (depth > 0) for (let k = 0; k < 2; k++) {
      const q = pts[2 + k * 2];
      branch(q.x, q.y, q.z, new THREE.Vector3(d.x + (r() - 0.5) * 1.2, 0.6, d.z + (r() - 0.5) * 1.2).normalize(), len * 0.55, rad * 0.6, depth - 1);
    }
  };
  for (const side of [-1, 1]) {
    branch(side * 0.08, 0.55, 0, new THREE.Vector3(side * 0.7, 0.7, 0.1).normalize(), 0.9, 0.025, 2);
    branch(side * 0.05, 0.6, -0.05, new THREE.Vector3(side * 0.3, 1, -0.3).normalize(), 0.7, 0.02, 1);
  }
  const outer = new THREE.Group();
  base.group.scale.setScalar(2.2);
  outer.add(base.group);
  return { group: outer, rig: base.rig, mats: collectMats(outer), eyeMats: base.eyeMats, height: 3.1 * 2.2 };
}
