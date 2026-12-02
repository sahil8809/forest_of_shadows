import { CLEARING } from '../world/Terrain.js';

// Navigation grid for monster pathfinding and line-of-sight.
//
// Two layers over a 160 m x 160 m area at 0.5 m resolution:
//   solid  — where a monster cannot stand (trunks, stumps, rocks, walls, furniture, the fire ring, buildings)
//   opaque — what blocks sight (trunks and walls; not rocks, stumps or furniture)
// The cabin doorway is a special cell type that is walkable only while the door is open.
//
// A* runs on typed arrays with a binary heap, an expansion cap and generation stamps (no per-search clearing),
// so a typical 30 m search costs well under a millisecond. Paths are string-pulled with grid raycasts.

const FREE = 0, SOLID = 1, DOOR = 2;
const SQRT2 = Math.SQRT2;

export class NavGrid {
  constructor(world, { cell = 0.5, half = 80, inflate = 0.25 } = {}) {
    this.world = world;
    this.cell = cell;
    this.inflate = inflate;
    this.ox = CLEARING.x - half;
    this.oz = CLEARING.z - half;
    this.w = Math.ceil((half * 2) / cell);
    this.h = this.w;
    const n = this.w * this.h;
    this.solid = new Uint8Array(n);
    this.opaque = new Uint8Array(n);
    this.cost = new Float32Array(n);
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.gen = 1;
    this.heap = new Int32Array(n);
    this.heapF = new Float32Array(n);
    this.stats = { searches: 0, expanded: 0, ms: 0 };
    this.rebuild();
  }

  // ---------- coordinates ----------
  cx(x) { return Math.floor((x - this.ox) / this.cell); }
  cz(z) { return Math.floor((z - this.oz) / this.cell); }
  idx(ix, iz) { return iz * this.w + ix; }
  inside(ix, iz) { return ix >= 0 && iz >= 0 && ix < this.w && iz < this.h; }
  wx(ix) { return this.ox + (ix + 0.5) * this.cell; }
  wz(iz) { return this.oz + (iz + 0.5) * this.cell; }

  // ---------- rasterising ----------
  markCircle(layer, x, z, r, v) {
    const c = this.cell;
    const x0 = this.cx(x - r), x1 = this.cx(x + r), z0 = this.cz(z - r), z1 = this.cz(z + r);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        if (!this.inside(ix, iz)) continue;
        const dx = this.wx(ix) - x, dz = this.wz(iz) - z;
        if (dx * dx + dz * dz <= (r + c * 0.35) * (r + c * 0.35)) layer[this.idx(ix, iz)] = v;
      }
    }
  }

  markBox(layer, b, pad, v) {
    const x0 = this.cx(b.minX - pad), x1 = this.cx(b.maxX + pad), z0 = this.cz(b.minZ - pad), z1 = this.cz(b.maxZ + pad);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        if (!this.inside(ix, iz)) continue;
        const x = this.wx(ix), z = this.wz(iz);
        if (x < b.minX - pad || x > b.maxX + pad || z < b.minZ - pad || z > b.maxZ + pad) continue;
        layer[this.idx(ix, iz)] = v;
      }
    }
  }

  rebuild() {
    this.solid.fill(FREE);
    this.opaque.fill(0);
    const W = this.world, I = this.inflate;
    for (const t of W.forest.trees) this.rasterTree(t);
    for (const c of W.circles) this.markCircle(this.solid, c.x, c.z, c.r + I, SOLID);
    for (const b of W.boxes) {
      if (b.door) continue;
      this.markBox(this.solid, b, b.furniture ? 0.1 : I, SOLID);
      if (!b.furniture) this.markBox(this.opaque, b, 0, 1);
    }
    // the doorway: walkable only while the door is open
    const d = W.cabin.doorBox;
    if (d) {
      const inner = { minX: d.minX + 0.18, maxX: d.maxX - 0.18, minZ: d.minZ - 0.3, maxZ: d.maxZ + 0.3 };
      this.markBox(this.solid, inner, 0, DOOR);
      this.doorBox = d;
    }
  }

  rasterTree(t) {
    const I = this.inflate;
    if (t.state === 'standing') {
      this.markCircle(this.solid, t.x, t.z, t.rb + 0.12 + I, SOLID);
      this.markCircle(this.opaque, t.x, t.z, t.rb, 1);
    } else {
      // clear the old trunk footprint, then block the stump only
      this.markCircle(this.solid, t.x, t.z, t.rb + 0.12 + I, FREE);
      this.markCircle(this.opaque, t.x, t.z, t.rb + 0.1, 0);
      this.markCircle(this.solid, t.x, t.z, t.rb * 0.95 + I * 0.6, SOLID);
    }
  }

  // ---------- queries ----------
  passable(i) {
    const s = this.solid[i];
    if (s === FREE) return true;
    if (s === DOOR) return this.world.cabin.doorOpen;
    return false;
  }

  walkable(x, z) {
    const ix = this.cx(x), iz = this.cz(z);
    if (!this.inside(ix, iz)) return true; // outside the grid is open forest
    return this.passable(this.idx(ix, iz));
  }

  nearestWalkable(x, z, maxR = 6) {
    const ix = this.cx(x), iz = this.cz(z);
    if (this.inside(ix, iz) && this.passable(this.idx(ix, iz))) return { x, z };
    const rMax = Math.ceil(maxR / this.cell);
    for (let r = 1; r <= rMax; r++) {
      let best = null, bd = 1e9;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const jx = ix + dx, jz = iz + dz;
          if (!this.inside(jx, jz) || !this.passable(this.idx(jx, jz))) continue;
          const d = dx * dx + dz * dz;
          if (d < bd) { bd = d; best = { x: this.wx(jx), z: this.wz(jz) }; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  // Grid DDA walk. layer: 'solid' (movement) or 'opaque' (sight). Returns true if blocked.
  rayBlocked(ax, az, bx, bz, layer = 'opaque') {
    const L = layer === 'opaque' ? this.opaque : null;
    let ix = this.cx(ax), iz = this.cz(az);
    const tx = this.cx(bx), tz = this.cz(bz);
    const dx = bx - ax, dz = bz - az;
    const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const c = this.cell;
    const invX = dx !== 0 ? Math.abs(c / dx) : Infinity, invZ = dz !== 0 ? Math.abs(c / dz) : Infinity;
    let tMaxX = dx !== 0 ? ((dx > 0 ? this.ox + (ix + 1) * c - ax : ax - (this.ox + ix * c)) / Math.abs(dx)) : Infinity;
    let tMaxZ = dz !== 0 ? ((dz > 0 ? this.oz + (iz + 1) * c - az : az - (this.oz + iz * c)) / Math.abs(dz)) : Infinity;
    let guard = this.w * 2 + 4;
    while (guard-- > 0) {
      if (ix === tx && iz === tz) return false;
      if (tMaxX < tMaxZ) { tMaxX += invX; ix += stepX; } else { tMaxZ += invZ; iz += stepZ; }
      if (ix === tx && iz === tz) return false;
      if (!this.inside(ix, iz)) continue;
      const i = this.idx(ix, iz);
      if (L ? L[i] : !this.passable(i)) return true;
    }
    return false;
  }

  // ---------- A* ----------
  findPath(sx, sz, gx, gz, { maxExpand = 7000, avoid = null } = {}) {
    const t0 = performance.now();
    let s = this.nearestWalkable(sx, sz, 3);
    let e = this.nearestWalkable(gx, gz, 4);
    if (!s || !e) return null;
    const six = this.cx(s.x), siz = this.cz(s.z), eix = this.cx(e.x), eiz = this.cz(e.z);
    if (!this.inside(six, siz) || !this.inside(eix, eiz)) return [{ x: gx, z: gz }];
    const start = this.idx(six, siz), goal = this.idx(eix, eiz);
    const gen = ++this.gen;
    const W = this.w;
    const heap = this.heap, hf = this.heapF;
    let hn = 0;
    const h = (i) => {
      const dx = Math.abs((i % W) - eix), dz = Math.abs(((i / W) | 0) - eiz);
      return (dx + dz + (SQRT2 - 2) * Math.min(dx, dz));
    };
    const push = (i, f) => {
      let k = hn++;
      while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= f) break; heap[k] = heap[p]; hf[k] = hf[p]; k = p; }
      heap[k] = i; hf[k] = f;
    };
    const pop = () => {
      const top = heap[0];
      const li = heap[--hn], lf = hf[hn];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= hn) break;
        if (c + 1 < hn && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        heap[k] = heap[c]; hf[k] = hf[c]; k = c;
      }
      heap[k] = li; hf[k] = lf;
      return top;
    };
    this.stamp[start] = gen;
    this.g[start] = 0;
    this.parent[start] = -1;
    push(start, h(start));
    let best = start, bestH = h(start), expanded = 0, found = false;
    const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2]];
    while (hn > 0) {
      const cur = pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      if (cur === goal) { found = true; break; }
      if (++expanded > maxExpand) break;
      const hc = h(cur);
      if (hc < bestH) { bestH = hc; best = cur; }
      const ix = cur % W, iz = (cur / W) | 0;
      for (const [dx, dz, w] of NB) {
        const jx = ix + dx, jz = iz + dz;
        if (!this.inside(jx, jz)) continue;
        const j = jz * W + jx;
        if (!this.passable(j)) continue;
        if (dx && dz && (!this.passable(iz * W + jx) || !this.passable(jz * W + ix))) continue; // no corner cutting
        let step = w;
        if (avoid) step += avoid(this.wx(jx), this.wz(jz)) * w;
        const ng = this.g[cur] + step;
        if (this.stamp[j] === gen && ng >= this.g[j]) continue;
        this.stamp[j] = gen;
        this.g[j] = ng;
        this.parent[j] = cur;
        push(j, ng + h(j));
      }
    }
    const end = found ? goal : best;
    const cells = [];
    for (let i = end; i !== -1; i = this.parent[i]) { cells.push(i); if (cells.length > 4000) break; }
    cells.reverse();
    const pts = cells.map((i) => ({ x: this.wx(i % W), z: this.wz((i / W) | 0) }));
    if (found) pts[pts.length - 1] = { x: e.x === gx ? gx : e.x, z: e.z === gz ? gz : e.z };
    const out = this.smooth(pts);
    out.partial = !found;
    this.stats.searches++;
    this.stats.expanded += expanded;
    this.stats.ms += performance.now() - t0;
    return out;
  }

  // String-pull: drop waypoints that have a clear straight walk between them.
  smooth(pts) {
    if (pts.length <= 2) return pts.slice(1);
    const out = [];
    let a = 0;
    while (a < pts.length - 1) {
      let b = pts.length - 1;
      while (b > a + 1 && this.rayBlocked(pts[a].x, pts[a].z, pts[b].x, pts[b].z, 'solid')) b--;
      out.push(pts[b]);
      a = b;
    }
    return out;
  }
}
