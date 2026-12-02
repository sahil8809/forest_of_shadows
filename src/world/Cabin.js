import * as THREE from 'three';

// World-scale box UVs so textures keep a consistent size on any box.
export function boxGeo(w, h, d, scale = 2) {
  const g = new THREE.BoxGeometry(w, h, d);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    if (ax > 0.5) uv.setXY(i, z / scale, y / scale);
    else if (ay > 0.5) uv.setXY(i, x / scale, z / scale);
    else uv.setXY(i, x / scale, y / scale);
  }
  return g;
}

export function makeBox(parent, mat, w, h, d, x, y, z, { scale = 2, shadow = true, rx = 0, ry = 0, rz = 0 } = {}) {
  const m = new THREE.Mesh(boxGeo(w, h, d, scale), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function gable(mat, w, base, peak, depth) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, peak - base);
  s.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 2, p.getY(i) / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.y = base;
  m.castShadow = m.receiveShadow = true;
  return m;
}

// The player's cabin, modelled after the reference: porch, railing, steps, lantern, glowing window, brick chimney.
// Breakable parts detach as debris when a tree lands on the house.
export class Cabin {
  constructor(M, position = new THREE.Vector3()) {
    this.M = M;
    this.group = new THREE.Group();
    this.group.position.copy(position);
    this.breakables = [];
    this.debris = [];
    this.windowGlass = [];
    this.build();
    // Collision footprint (world-space XZ) and the roof profile used for falling trees.
    const p = position;
    this.box = { minX: p.x - 3.35, maxX: p.x + 3.35, minZ: p.z - 3.8, maxZ: p.z + 5.0 };
    this.hitBox = { minX: p.x - 3.75, maxX: p.x + 3.75, minZ: p.z - 4.0, maxZ: p.z + 4.95 };
  }

  roofHeight(x) {
    const lx = Math.abs(x - this.group.position.x);
    return this.group.position.y + Math.max(2.8, 4.6 - lx * 0.466);
  }

  addBreakable(obj, kind) {
    obj.updateWorldMatrix(true, true);
    this.breakables.push({ obj, kind, broken: false });
  }

  build() {
    const { M } = this;
    const g = this.group;
    // foundation + floor
    makeBox(g, M.stone, 6.3, 0.52, 6.2, 0, 0.24, -0.5, { scale: 1.5 });
    makeBox(g, M.darkWood, 6.3, 0.16, 2.15, 0, 0.42, 3.55, { scale: 1.5 });
    for (const x of [-2.95, 0, 2.95]) makeBox(g, M.darkWood, 0.2, 0.4, 0.2, x, 0.18, 4.5);
    // walls
    makeBox(g, M.planks, 6.0, 2.6, 0.22, 0, 1.8, -3.39);
    makeBox(g, M.planks, 0.22, 2.6, 6.0, -2.89, 1.8, -0.5);
    makeBox(g, M.planks, 0.22, 2.6, 6.0, 2.89, 1.8, -0.5);
    // front wall with a real doorway
    makeBox(g, M.planks, 1.08, 2.6, 0.22, -2.46, 1.8, 2.39);
    makeBox(g, M.planks, 3.84, 2.6, 0.22, 1.08, 1.8, 2.39);
    makeBox(g, M.planks, 1.08, 0.48, 0.22, -1.38, 2.86, 2.39);
    for (const [x, z] of [[-3, -3.45], [3, -3.45], [-3, 2.45], [3, 2.45]]) makeBox(g, M.trim, 0.3, 2.7, 0.3, x, 1.82, z, { scale: 1 });
    // gables
    const gf = gable(M.planks, 6.0, 3.1, 4.5, 0.2); gf.position.z = 2.3; g.add(gf);
    const gb = gable(M.planks, 6.0, 3.1, 4.5, 0.2); gb.position.z = -3.5; g.add(gb);

    // roof: 4 panels per slope, breakable
    const slope = Math.atan(0.466);
    const z0 = -3.9, z1 = 4.85, n = 4;
    const len = (z1 - z0) / n;
    for (const side of [-1, 1]) {
      for (let i = 0; i < n; i++) {
        const zc = z0 + len * (i + 0.5);
        const panel = makeBox(g, M.roof, 4.1, 0.14, len + 0.02, side * 1.86, 3.77, zc, { rz: -side * slope, scale: 1.2 });
        this.addBreakable(panel, 'roof');
      }
      // fascia along the front + back edges
      makeBox(g, M.trim, 4.1, 0.22, 0.08, side * 1.86, 3.72, z1 + 0.04, { rz: -side * slope, scale: 1 });
      makeBox(g, M.trim, 4.1, 0.22, 0.08, side * 1.86, 3.72, z0 - 0.04, { rz: -side * slope, scale: 1 });
    }
    makeBox(g, M.trim, 0.3, 0.12, z1 - z0 + 0.1, 0, 4.62, (z0 + z1) / 2, { scale: 1 });
    // porch beams (the pale cross beams in the reference)
    makeBox(g, M.trim, 6.0, 0.22, 0.22, 0, 3.0, 4.6, { scale: 1 });
    makeBox(g, M.trim, 0.22, 0.22, 1.2, -1.6, 3.35, 4.75, { scale: 1 });
    makeBox(g, M.trim, 0.22, 0.22, 1.2, 1.6, 3.35, 4.75, { scale: 1 });
    // porch posts
    for (const x of [-2.95, 2.95]) makeBox(g, M.trim, 0.18, 2.55, 0.18, x, 1.78, 4.45, { scale: 1 });

    // railings (breakable segments)
    const rail = (x0, x1, z, alongZ = false) => {
      const seg = new THREE.Group();
      const L = Math.abs(x1 - x0);
      const mid = (x0 + x1) / 2;
      if (!alongZ) {
        makeBox(seg, M.darkWood, L, 0.08, 0.1, mid, 1.45, z, { scale: 1 });
        makeBox(seg, M.darkWood, L, 0.06, 0.08, mid, 0.62, z, { scale: 1 });
        for (let x = Math.min(x0, x1) + 0.08; x < Math.max(x0, x1); x += 0.16) makeBox(seg, M.darkWood, 0.06, 0.8, 0.06, x, 1.02, z, { scale: 1, shadow: true });
      } else {
        makeBox(seg, M.darkWood, 0.1, 0.08, L, z, 1.45, mid, { scale: 1 });
        makeBox(seg, M.darkWood, 0.08, 0.06, L, z, 0.62, mid, { scale: 1 });
        for (let q = Math.min(x0, x1) + 0.08; q < Math.max(x0, x1); q += 0.16) makeBox(seg, M.darkWood, 0.06, 0.8, 0.06, z, 1.02, q, { scale: 1 });
      }
      g.add(seg);
      this.addBreakable(seg, 'rail');
    };
    rail(-2.95, -2.0, 4.5);
    rail(-0.5, 1.2, 4.5);
    rail(1.2, 2.95, 4.5);
    rail(2.5, 4.45, -2.95, true);
    rail(2.5, 4.45, 2.95, true);
    makeBox(g, M.trim, 0.14, 1.1, 0.14, -2.0, 1.0, 4.5, { scale: 1 });
    makeBox(g, M.trim, 0.14, 1.1, 0.14, -0.5, 1.0, 4.5, { scale: 1 });
    // steps
    for (let i = 0; i < 3; i++) makeBox(g, M.darkWood, 1.5, 0.12, 0.34, -1.25, 0.36 - i * 0.16, 4.75 + i * 0.3, { scale: 1 });

    // hinged door (pivot on its left edge) + frame
    this.doorPivot = new THREE.Group();
    this.doorPivot.position.set(-1.9, 0.5, 2.4);
    for (let i = 0; i < 4; i++) makeBox(this.doorPivot, M.darkWood, 0.25, 2.08, 0.07, 0.14 + i * 0.255, 1.05, 0, { scale: 1 });
    makeBox(this.doorPivot, M.darkWood, 0.98, 0.12, 0.05, 0.52, 1.7, 0.06, { scale: 1 });
    makeBox(this.doorPivot, M.darkWood, 0.98, 0.12, 0.05, 0.52, 0.45, 0.06, { scale: 1 });
    makeBox(this.doorPivot, M.metal, 0.05, 0.16, 0.06, 0.9, 0.95, 0.08, { scale: 1 });
    makeBox(this.doorPivot, M.metal, 0.05, 0.16, 0.06, 0.9, 0.95, -0.08, { scale: 1 });
    g.add(this.doorPivot);
    this.doorAngle = 0;
    this.doorOpen = false;
    // barricade planks across the inside of the doorway
    this.barricadeGroup = new THREE.Group();
    for (const [y, rz] of [[0.95, 0.12], [1.6, -0.1], [2.15, 0.06]]) makeBox(this.barricadeGroup, M.planksOld, 1.4, 0.16, 0.06, -1.38, y, 2.2, { rz, scale: 1 });
    this.barricadeGroup.visible = false;
    g.add(this.barricadeGroup);
    this.barricade = 0;
    makeBox(g, M.trim, 1.25, 0.12, 0.12, -1.38, 2.64, 2.55, { scale: 1 });
    makeBox(g, M.trim, 0.12, 2.15, 0.12, -1.95, 1.6, 2.55, { scale: 1 });
    makeBox(g, M.trim, 0.12, 2.15, 0.12, -0.8, 1.6, 2.55, { scale: 1 });

    // front window (glowing)
    const glassF = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.15), M.glassWarm.clone());
    glassF.position.set(1.3, 1.95, 2.515);
    g.add(glassF);
    this.windowGlass.push(glassF);
    this.addBreakable(glassF, 'glass');
    makeBox(g, M.trim, 1.95, 0.12, 0.14, 1.3, 2.58, 2.56, { scale: 1 });
    makeBox(g, M.trim, 2.05, 0.1, 0.22, 1.3, 1.33, 2.58, { scale: 1 });
    makeBox(g, M.trim, 0.12, 1.25, 0.14, 0.38, 1.95, 2.56, { scale: 1 });
    makeBox(g, M.trim, 0.12, 1.25, 0.14, 2.22, 1.95, 2.56, { scale: 1 });
    makeBox(g, M.trim, 0.06, 1.15, 0.08, 1.3, 1.95, 2.55, { scale: 1, shadow: false });
    // awning over the side window (like the reference)
    const glassS = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.95), M.glassWarm.clone());
    glassS.position.set(3.015, 1.95, -0.6);
    glassS.rotation.y = Math.PI / 2;
    g.add(glassS);
    this.windowGlass.push(glassS);
    this.addBreakable(glassS, 'glass');
    makeBox(g, M.trim, 0.14, 0.1, 1.55, 3.05, 2.48, -0.6, { scale: 1 });
    makeBox(g, M.trim, 0.2, 0.1, 1.6, 3.08, 1.43, -0.6, { scale: 1 });
    makeBox(g, M.darkMetal, 0.7, 0.05, 1.7, 3.3, 2.75, -0.6, { rz: -0.35, scale: 1 });

    // lantern between the door and window
    const lantern = new THREE.Group();
    makeBox(lantern, M.darkMetal, 0.06, 0.06, 0.25, 0, 0.18, -0.1, { scale: 1, shadow: false });
    makeBox(lantern, M.darkMetal, 0.2, 0.05, 0.2, 0, 0.15, 0.02, { scale: 1, shadow: false });
    makeBox(lantern, M.darkMetal, 0.18, 0.04, 0.18, 0, -0.15, 0.02, { scale: 1, shadow: false });
    const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.24, 8), M.lampGlass.clone());
    lg.position.set(0, 0, 0.02);
    lantern.add(lg);
    lantern.position.set(-0.32, 2.25, 2.62);
    g.add(lantern);
    this.lanternGlass = lg;
    this.lanternLight = new THREE.PointLight(0xffb066, 6, 0, 2);
    this.lanternLight.position.set(-0.32, 2.2, 2.95);
    g.add(this.lanternLight);
    this.windowLight = new THREE.PointLight(0xff9a50, 3, 0, 2);
    this.windowLight.position.set(1.3, 1.9, 3.2);
    g.add(this.windowLight);
    this.addBreakable(lantern, 'lantern');

    // chimney
    makeBox(g, M.brick, 0.8, 2.6, 0.8, 1.95, 3.65, -2.2, { scale: 1.2 });
    const top = new THREE.Group();
    makeBox(top, M.brick, 0.8, 0.7, 0.8, 1.95, 5.3, -2.2, { scale: 1.2 });
    makeBox(top, M.stone, 0.95, 0.12, 0.95, 1.95, 5.7, -2.2, { scale: 1 });
    g.add(top);
    this.addBreakable(top, 'chimney');
    this.chimneyTop = new THREE.Vector3(1.95, 5.85, -2.2);

    this.buildInterior();

    // woodpile against the left wall
    const logGeo = new THREE.CylinderGeometry(0.14, 0.14, 1.1, 8);
    logGeo.rotateX(Math.PI / 2);
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 9 - row; i++) {
        const m = new THREE.Mesh(logGeo, [this.M.bark, this.M.logEnd, this.M.logEnd]);
        m.position.set(-3.35 - (i % 2) * 0.02, 0.14 + row * 0.25, -2.6 + i * 0.29 + row * 0.14);
        m.rotation.y = Math.PI / 2;
        m.rotation.x = (i * 0.37) % 0.2;
        m.castShadow = m.receiveShadow = true;
        g.add(m);
      }
    }
  }

  buildInterior() {
    const { M } = this;
    const g = this.group;
    makeBox(g, M.darkWood, 5.5, 0.04, 5.5, 0, 0.52, -0.5, { scale: 1.2 });
    // ceiling beams
    for (const z of [-2.4, -0.5, 1.4]) makeBox(g, M.trim, 5.6, 0.16, 0.16, 0, 3.05, z, { scale: 1 });
    // bed (back-left corner)
    const fabric = new THREE.MeshStandardMaterial({ color: 0x8a7d68, roughness: 1 });
    const blanket = new THREE.MeshStandardMaterial({ color: 0x5a2420, roughness: 0.95, map: this.M.planks.map });
    makeBox(g, M.darkWood, 1.15, 0.22, 2.05, -2.05, 0.88, -2.2, { scale: 1 });
    for (const [x, z] of [[-2.55, -3.15], [-1.55, -3.15], [-2.55, -1.25], [-1.55, -1.25]]) makeBox(g, M.darkWood, 0.08, 0.36, 0.08, x, 0.7, z, { scale: 1 });
    makeBox(g, M.darkWood, 1.15, 0.7, 0.08, -2.05, 1.2, -3.2, { scale: 1 });
    makeBox(g, fabric, 1.05, 0.14, 1.95, -2.05, 1.06, -2.2, { scale: 1 });
    makeBox(g, blanket, 1.08, 0.06, 1.3, -2.05, 1.15, -1.85, { scale: 1 });
    makeBox(g, fabric, 0.6, 0.1, 0.35, -2.05, 1.18, -2.95, { scale: 1 });
    this.bedSpot = new THREE.Vector3(-2.05, 0.5, -2.2);
    // iron stove under the chimney with a glowing grate
    makeBox(g, M.darkMetal, 0.75, 0.75, 0.65, 1.95, 0.9, -2.75, { scale: 1 });
    makeBox(g, M.darkMetal, 0.16, 1.9, 0.16, 1.95, 2.2, -2.75, { scale: 1 });
    this.grateMat = new THREE.MeshStandardMaterial({ color: 0x110500, emissive: 0xff5a18, emissiveIntensity: 2.2 });
    const grate = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.22), this.grateMat);
    grate.position.set(1.95, 0.85, -2.42);
    g.add(grate);
    // table, chairs, lamp
    makeBox(g, M.darkWood, 1.3, 0.06, 0.8, 1.5, 1.27, 0.2, { scale: 1 });
    for (const [x, z] of [[0.95, -0.12], [2.05, -0.12], [0.95, 0.52], [2.05, 0.52]]) makeBox(g, M.darkWood, 0.06, 0.74, 0.06, x, 0.89, z, { scale: 1 });
    for (const [x, z, r] of [[1.5, 0.9, 0], [1.5, -0.5, Math.PI]]) {
      makeBox(g, M.darkWood, 0.45, 0.05, 0.45, x, 0.95, z, { scale: 1 });
      makeBox(g, M.darkWood, 0.45, 0.6, 0.05, x, 1.25, z + (r ? -0.2 : 0.2), { scale: 1 });
    }
    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.08, 10), M.darkMetal);
    lampBase.position.set(1.3, 1.34, 0.25);
    g.add(lampBase);
    this.lampMat = M.lampGlass.clone();
    const lampGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.2, 10), this.lampMat);
    lampGlass.position.set(1.3, 1.48, 0.25);
    g.add(lampGlass);
    this.lampLight = new THREE.PointLight(0xffb070, 5, 0, 2);
    this.lampLight.position.set(1.3, 1.75, 0.25);
    g.add(this.lampLight);
    // shelf with jars, a rug
    makeBox(g, M.darkWood, 0.3, 0.05, 1.4, -2.62, 1.9, 0.6, { scale: 1 });
    for (let i = 0; i < 5; i++) {
      const j = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.14 + (i % 2) * 0.05, 8), new THREE.MeshStandardMaterial({ color: [0x6a5a3a, 0x3a4a3a, 0x7a3a2a][i % 3], roughness: 0.4, metalness: 0.1 }));
      j.position.set(-2.6, 2.0, 0.05 + i * 0.27);
      g.add(j);
    }
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.2), new THREE.MeshStandardMaterial({ color: 0x5a1e1a, roughness: 1, map: this.M.roof.map }));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(-0.4, 0.545, 0.6);
    rug.receiveShadow = true;
    g.add(rug);
  }

  // ---------- spatial helpers (world space) ----------
  local(x, z) { return { x: x - this.group.position.x, z: z - this.group.position.z }; }
  world(lx, lz) { return { x: lx + this.group.position.x, z: lz + this.group.position.z }; }
  isInside(x, z) {
    const l = this.local(x, z);
    return l.x > -2.78 && l.x < 2.78 && l.z > -3.28 && l.z < 2.3;
  }
  onPorch(x, z) {
    const l = this.local(x, z);
    return l.x > -3.0 && l.x < 3.0 && l.z >= 2.3 && l.z < 4.7;
  }
  // Floor height on the cabin, porch and steps; null when on open ground.
  floorAt(x, z) {
    const l = this.local(x, z);
    const base = this.group.position.y;
    if (l.x > -3.1 && l.x < 3.1 && l.z > -3.55 && l.z < 4.62) return base + 0.5;
    if (l.x > -2.0 && l.x < -0.5 && l.z >= 4.62 && l.z < 5.6) return base + 0.5 * (1 - (l.z - 4.62) / 0.98);
    return null;
  }
  get doorCenter() { return new THREE.Vector3(-1.38, 1.6, 2.39).add(this.group.position); }

  // Collision boxes: walls, door (when closed), railings, woodpile, bed, stove, table.
  buildColliders() {
    const B = (x0, x1, z0, z1, extra = {}) => { const a = this.world(x0, z0), b = this.world(x1, z1); return { minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z, ...extra }; };
    this.doorBox = B(-1.92, -0.84, 2.25, 2.55, { door: true });
    this.colliders = [
      B(-3.05, 3.05, -3.55, -3.25), B(-3.05, -2.75, -3.55, 2.55), B(2.75, 3.05, -3.55, 2.55),
      B(-3.05, -1.92, 2.25, 2.55), B(-0.84, 3.05, 2.25, 2.55), this.doorBox,
      // porch railings and the woodpile are low: the third-person camera may pass above them
      B(-3.05, -2.0, 4.4, 4.6, { low: true }), B(-0.5, 3.05, 4.4, 4.6, { low: true }), B(-3.08, -2.9, 2.5, 4.6, { low: true }), B(2.9, 3.08, 2.5, 4.6, { low: true }),
      B(-3.65, -3.08, -2.85, 0.0, { low: true }),
      B(-2.65, -1.45, -3.25, -1.15, { furniture: true }), B(1.55, 2.35, -3.15, -2.38, { furniture: true }), B(0.82, 2.18, -0.2, 0.6, { furniture: true }),
    ];
    return this.colliders;
  }

  setDoor(open) {
    this.doorOpen = open;
    if (this.doorBox) this.doorBox.disabled = open;
  }

  setBarricade(hp) {
    this.barricade = hp;
    this.barricadeGroup.visible = hp > 0;
  }

  // Ghost routing into / out of the cabin through the porch and doorway.
  routeIn(p, finalSpot = null) {
    const l = this.local(p.x, p.z);
    const W = (x, z, tag) => ({ ...this.world(x, z), tag });
    if (this.isInside(p.x, p.z)) return null;
    if (this.onPorch(p.x, p.z)) {
      if (finalSpot) return W(finalSpot.x, finalSpot.z, 'spot');
      return this.doorOpen ? W(-1.38, 1.0, 'enter') : W(-1.38, 3.0, 'door');
    }
    const nearSteps = l.z > 4.3 && l.x > -2.3 && l.x < -0.2;
    if (nearSteps) return W(-1.3, 3.6, 'porch');
    if (l.z < 5.4 && Math.abs(l.x) < 4.3) return W(l.x < -1.25 ? -4.6 : 4.6, 6.6, 'corner');
    return W(-1.25, 6.2, 'steps');
  }

  routeOut(p) {
    const W = (x, z, tag) => ({ ...this.world(x, z), tag });
    if (this.isInside(p.x, p.z)) return W(-1.38, 3.2, 'exit');
    if (this.onPorch(p.x, p.z)) return W(-1.25, 6.4, 'steps');
    return null;
  }

  // Detach the nearest intact parts and throw them as debris.
  breakNear(worldPoint, count, scene) {
    const tmp = new THREE.Vector3();
    const cands = this.breakables
      .filter((b) => !b.broken)
      .map((b) => {
        b.obj.getWorldPosition(tmp);
        return { b, d: tmp.distanceTo(worldPoint), pos: tmp.clone() };
      })
      .sort((a, b) => a.d - b.d)
      .filter((c) => c.d < 5.5)
      .slice(0, count);
    const out = [];
    for (const { b, pos } of cands) {
      b.broken = true;
      out.push({ kind: b.kind, pos });
      if (b.kind === 'glass') {
        b.obj.material.emissiveIntensity = 0;
        b.obj.material.color.set(0x050505);
        continue;
      }
      if (b.kind === 'lantern') {
        this.lanternLight.intensity = 0;
        this.lanternGlass.material.emissiveIntensity = 0;
      }
      scene.attach(b.obj);
      const away = pos.clone().sub(worldPoint).setY(0).normalize();
      this.debris.push({
        obj: b.obj,
        vel: new THREE.Vector3(away.x * (2 + Math.random() * 3), 2 + Math.random() * 3, away.z * (2 + Math.random() * 3)),
        ang: new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6),
        life: 9 + Math.random() * 4,
        settled: false,
      });
    }
    return out;
  }

  update(dt, groundFn, healthFrac, time) {
    this.blackout = Math.max(0, (this.blackout || 0) - dt);
    const dark = this.blackout > 0 ? 0 : 1;
    // door swing
    const target = this.doorOpen ? 1.62 : 0;
    this.doorAngle += (target - this.doorAngle) * Math.min(1, dt * 7);
    this.doorPivot.rotation.y = this.doorAngle;
    // interior lamp + stove
    const lf = 0.9 + 0.1 * Math.sin(time * 7.1) * Math.sin(time * 2.3);
    this.lampLight.intensity = 5 * lf * dark * (healthFrac < 0.3 ? 0.6 : 1);
    this.lampMat.emissiveIntensity = 4 * dark;
    this.grateMat.emissiveIntensity = 1.6 + Math.sin(time * 3.1) * 0.4;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (!d.settled) {
        d.vel.y -= 14 * dt;
        d.obj.position.addScaledVector(d.vel, dt);
        d.obj.rotation.x += d.ang.x * dt;
        d.obj.rotation.y += d.ang.y * dt;
        d.obj.rotation.z += d.ang.z * dt;
        const gy = groundFn(d.obj.position.x, d.obj.position.z) + 0.1;
        if (d.obj.position.y < gy) {
          d.obj.position.y = gy;
          d.vel.multiplyScalar(0.35);
          d.vel.y = Math.abs(d.vel.y) * 0.3;
          d.ang.multiplyScalar(0.4);
          if (d.vel.length() < 0.6) d.settled = true;
        }
      }
      if (d.life < 2) d.obj.position.y -= dt * 0.25;
      if (d.life <= 0) {
        d.obj.removeFromParent();
        this.debris.splice(i, 1);
      }
    }
    // Damaged cabins flicker their lights.
    const lanternAlive = !this.breakables.find((b) => b.kind === 'lantern')?.broken;
    if (lanternAlive) {
      const fl = healthFrac < 0.45 ? (Math.sin(time * 23) * Math.sin(time * 7.3) > 0.55 ? 0.15 : 1) : 1;
      this.lanternLight.intensity = 6 * fl * dark * (0.92 + Math.sin(time * 9.1) * 0.08);
      this.lanternGlass.material.emissiveIntensity = 4 * fl * dark;
    }
    const glassAlive = this.windowGlass.filter((w) => !this.breakables.find((b) => b.obj === w)?.broken).length;
    this.windowLight.intensity = glassAlive ? 3 * (healthFrac < 0.3 ? 0.4 : 1) * dark : 0;
    // window glow (off when broken or during a blackout)
    for (const w of this.windowGlass) {
      const broken = this.breakables.find((b) => b.obj === w)?.broken;
      if (!broken) w.material.emissiveIntensity = 2.0 * dark;
    }
  }
}
