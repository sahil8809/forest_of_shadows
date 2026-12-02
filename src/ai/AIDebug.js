import * as THREE from 'three';

const COLORS = { watcher: 0x9fd0ff, stalker: 0xff6a55, lurker: 0xd9e8a0, hollow: 0xffb040 };
const MAX_PTS = 64;

// F9: monster AI debug overlay. A text panel with each monster's state, awareness and what it is doing,
// plus its current A* path and last-known-player marker drawn in the world. Costs nothing while hidden.
export class AIDebug {
  constructor(game) {
    this.game = game;
    this.on = false;
    this.el = document.createElement('div');
    this.el.id = 'ai-debug';
    this.el.className = 'hidden';
    document.body.appendChild(this.el);
    this.lines = new Map();
    this.markers = new Map();
    this.textT = 0;
    addEventListener('keydown', (e) => { if (e.code === 'F9') { e.preventDefault(); this.toggle(); } });
  }

  toggle(on = !this.on) {
    this.on = on;
    this.el.className = on ? '' : 'hidden';
    if (!on) this.clear();
  }

  clear() {
    for (const l of this.lines.values()) { this.game.scene.remove(l); l.geometry.dispose(); }
    for (const m of this.markers.values()) { this.game.scene.remove(m); m.geometry.dispose(); }
    this.lines.clear();
    this.markers.clear();
  }

  line(g) {
    let l = this.lines.get(g);
    if (!l) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PTS * 3), 3));
      l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: COLORS[g.type] || 0xffffff, depthTest: false, transparent: true, opacity: 0.9, fog: false }));
      l.renderOrder = 999;
      l.frustumCulled = false;
      this.game.scene.add(l);
      this.lines.set(g, l);
      const m = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: COLORS[g.type] || 0xffffff, depthTest: false, fog: false, side: THREE.DoubleSide }));
      m.renderOrder = 999;
      this.game.scene.add(m);
      this.markers.set(g, m);
    }
    return l;
  }

  update(dt) {
    if (!this.on) return;
    const game = this.game, gd = game.ghosts, w = game.world;
    for (const [g, l] of this.lines) if (!gd.ghosts.includes(g)) { game.scene.remove(l); game.scene.remove(this.markers.get(g)); this.lines.delete(g); this.markers.delete(g); }
    for (const g of gd.ghosts) {
      const l = this.line(g), mk = this.markers.get(g);
      const arr = l.geometry.attributes.position.array;
      const ai = g.ai;
      let n = 0;
      const put = (x, z) => { if (n >= MAX_PTS) return; arr[n * 3] = x; arr[n * 3 + 1] = w.groundAt(x, z) + 0.25; arr[n * 3 + 2] = z; n++; };
      if (g.group.visible && ai) {
        put(g.pos.x, g.pos.z);
        if (ai.path) for (let i = ai.pathI; i < ai.path.length; i++) put(ai.path[i].x, ai.path[i].z);
      }
      l.geometry.setDrawRange(0, n);
      l.geometry.attributes.position.needsUpdate = true;
      l.visible = n > 1;
      const lk = ai?.lastKnown;
      mk.visible = !!lk && g.group.visible;
      if (lk) mk.position.set(lk.x, w.groundAt(lk.x, lk.z) + 0.1, lk.z);
    }
    this.textT -= dt;
    if (this.textT > 0) return;
    this.textT = 0.2;
    const p = game.player.pos;
    const rows = [`AI DEBUG (F9)   alert: ${gd.alert.toUpperCase()}   noise: ${(game.noise.playerLevel * 100).toFixed(0)}%   posture: ${(gd.ctx.posture ?? 1).toFixed(2)}${gd.ctx.playerLit ? ' lit' : ''}`];
    rows.push(`paths/frame budget ${gd.stats.pathMs.toFixed(2)} ms · total paths ${gd.stats.paths} · AI ${gd.stats.frameMs.toFixed(2)} ms/frame · queue ${gd.pathQueue.length}`);
    rows.push('');
    for (const g of gd.ghosts) {
      const ai = g.ai;
      const d = g.distTo(p).toFixed(1).padStart(5);
      const a = ai ? ai.awareness.toFixed(2) : '-';
      const sees = ai?.canSee ? 'SEES' : '    ';
      const lk = ai?.lastKnown ? `${(game.time - ai.lastSeenT).toFixed(0)}s ago` : '-';
      const extra = ai ? `path ${ai.path ? ai.path.length - ai.pathI : 0}${ai.path?.partial ? 'p' : ''} stuck ${ai.stuckEvents}` : '';
      rows.push(`${g.type.padEnd(8)} ${g.state.padEnd(11)} d${d}m  aware ${a} ${sees} seen:${lk.padEnd(7)} ${extra}`);
    }
    this.el.textContent = rows.join('\n');
  }
}
