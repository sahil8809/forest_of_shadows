import * as THREE from 'three';

// Streaked rain around the camera for storm nights. Drops never fall inside the cabin.
export class Rain {
  constructor(count = 1800) {
    this.count = count;
    this.head = new Float32Array(count * 3);
    this.speed = new Float32Array(count);
    const pos = new Float32Array(count * 6);
    this.geo = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.attr);
    this.mat = new THREE.LineBasicMaterial({ color: 0xa8b6cc, transparent: true, opacity: 0.32, depthWrite: false, fog: true });
    this.lines = new THREE.LineSegments(this.geo, this.mat);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    this.lines.renderOrder = 9;
    this.active = false;
    this.seeded = false;
  }

  setActive(on) { this.active = on; this.lines.visible = on; this.seeded = false; }

  respawn(i, c, top) {
    this.head[i * 3] = c.x + (Math.random() - 0.5) * 44;
    this.head[i * 3 + 1] = top ? c.y + 10 + Math.random() * 8 : c.y - 3 + Math.random() * 21;
    this.head[i * 3 + 2] = c.z + (Math.random() - 0.5) * 44;
    this.speed[i] = 13 + Math.random() * 6;
  }

  update(dt, camPos, wind, cabin) {
    if (!this.active) return;
    if (!this.seeded) { for (let i = 0; i < this.count; i++) this.respawn(i, camPos, false); this.seeded = true; }
    const P = this.attr.array;
    const wx = wind * 3;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      this.head[i3] += wx * dt;
      this.head[i3 + 1] -= this.speed[i] * dt;
      const x = this.head[i3], y = this.head[i3 + 1], z = this.head[i3 + 2];
      if (y < camPos.y - 4 || Math.abs(x - camPos.x) > 24 || Math.abs(z - camPos.z) > 24) { this.respawn(i, camPos, true); continue; }
      const hidden = cabin && cabin.floorAt(x, z) !== null && y < cabin.roofHeight(x) && Math.abs(z - cabin.group.position.z) < 3.9;
      const o = i * 6;
      if (hidden) { P[o] = P[o + 3] = 0; P[o + 1] = P[o + 4] = -999; P[o + 2] = P[o + 5] = 0; continue; }
      P[o] = x; P[o + 1] = y; P[o + 2] = z;
      P[o + 3] = x - wx * 0.04; P[o + 4] = y + 0.55; P[o + 5] = z;
    }
    this.attr.needsUpdate = true;
  }
}
