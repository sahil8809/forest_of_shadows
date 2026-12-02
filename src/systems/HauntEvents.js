import * as THREE from 'three';
import { buildWatcher, buildLurker } from '../ai/GhostModels.js';
import { bus } from '../core/EventBus.js';

const rand = (a, b) => a + Math.random() * (b - a);

function setModelOpacity(model, a) {
  for (const m of model.mats) {
    const base = m.userData.baseOpacity ?? 1;
    if (!m.transparent) { m.transparent = true; m.needsUpdate = true; }
    m.opacity = base * a;
    m.depthWrite = a > 0.6;
  }
  model.group.visible = a > 0.01;
}

// Scripted haunting events that keep every night unpredictable:
//  apparition — a figure watches from the trees and is gone when you look
//  gust       — a cold wind tears at the flames (costs fuel)
//  widowmaker — a rotten tree creaks and falls toward you; get out of the way
//  knock      — the cabin lights die and something knocks from inside
//  crows      — a flock bursts screaming from the canopy
//  footsteps  — heavy steps circle you in the dark, then a whisper behind you
//  lightning  — storm flashes reveal figures standing among the pines
export class HauntEvents {
  constructor(game) {
    this.game = game;
    this.models = null;
    this.active = [];
    this.pool = [];
  }

  ensureModels() {
    if (this.models) return;
    const T = this.game.T;
    this.models = { watchers: [buildWatcher(T), buildWatcher(T), buildWatcher(T)], lurker: buildLurker(T) };
    this.inUse = new Set();
  }

  allModels() { return [...this.models.watchers, this.models.lurker]; }

  setup(level) {
    this.clear();
    this.ensureModels();
    for (const m of this.allModels()) { this.game.scene.add(m.group); setModelOpacity(m, 0); }
    this.level = level;
    const ev = level.events || {};
    this.pool = ev.pool || [];
    this.interval = ev.interval || [30, 50];
    this.timer = ev.first ?? 40;
    this.storm = !!level.env.storm;
    this.stormT = rand(6, 14);
    this.last = null;
  }

  clear() {
    if (this.models) for (const m of this.allModels()) { setModelOpacity(m, 0); this.game.scene.remove(m.group); }
    this.inUse?.clear();
    this.active = [];
    this.game.trees?.hideWarning?.();
    if (this.game.dayNight) this.game.dayNight.flash = 0;
  }

  update(dt, ctx) {
    if (!this.level) return;
    if (!ctx.dawn) {
      this.timer -= dt;
      if (this.timer <= 0 && this.pool.length) {
        const k = this.pick(ctx);
        if (k) this.start(k, ctx);
        this.timer = rand(this.interval[0], this.interval[1]);
      }
      if (this.storm && ctx.nightness > 0.5) {
        this.stormT -= dt;
        if (this.stormT <= 0) { this.start('lightning', ctx); this.stormT = rand(9, 22); }
      }
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      e.t += dt;
      if (this[e.kind + 'Run'](e, dt, ctx) === false) this.active.splice(i, 1);
    }
  }

  pick(ctx) {
    const g = this.game;
    const tutDone = !this.level.tutorial || g.levels.tutStep >= 6;
    const busy = new Set(this.active.map((e) => e.kind));
    const ok = this.pool.filter((k) => {
      if (k === this.last || busy.has(k)) return false;
      if (k === 'widowmaker' && !tutDone) return false;
      if ((k === 'apparition' || k === 'footsteps') && ctx.nightness < 0.3) return false;
      if (k === 'knock' && Math.hypot(ctx.player.pos.x, ctx.player.pos.z - 2) > 30) return false;
      return true;
    });
    if (!ok.length) return null;
    const k = ok[Math.floor(Math.random() * ok.length)];
    this.last = k;
    return k;
  }

  start(kind, ctx, opts = {}) {
    if (!this.models) return;
    const e = { kind, t: 0, ...opts };
    if (this[kind + 'Start'](e, ctx) === false) return;
    this.active.push(e);
    bus.emit('event:start', kind);
  }

  freeModel(preferLurker = false) {
    const list = preferLurker ? [this.models.lurker, ...this.models.watchers] : [...this.models.watchers, this.models.lurker];
    return list.find((m) => !this.inUse.has(m)) || null;
  }

  // Put a figure beside a trunk, at a given angle and distance from the player.
  placeFigure(model, ctx, ang, dist) {
    const p = ctx.player.pos;
    let x = p.x + Math.cos(ang) * dist, z = p.z + Math.sin(ang) * dist;
    let best = null, bd = 6;
    for (const t of this.game.world.forest.trees) {
      if (t.state !== 'standing') continue;
      const d = Math.hypot(t.x - x, t.z - z);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) {
      const dx = best.x - p.x, dz = best.z - p.z, l = Math.hypot(dx, dz) || 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      x = best.x + (dx / l) * 0.3 + (-dz / l) * side * (best.rb + 0.55);
      z = best.z + (dz / l) * 0.3 + (dx / l) * side * (best.rb + 0.55);
    }
    if (this.game.world.insideBox(x, z, 1)) return false;
    model.group.position.set(x, this.game.world.height(x, z), z);
    model.group.rotation.y = Math.atan2(p.x - x, p.z - z);
    const r = model.rig;
    if (r.head) r.head.rotation.set((Math.random() - 0.3) * 0.4, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.9);
    return true;
  }

  // ---------- apparition ----------
  apparitionStart(e, ctx) {
    const m = this.freeModel(this.level.id >= 3 && Math.random() < 0.45);
    if (!m) return false;
    const f = ctx.camFwd;
    const ang = Math.atan2(f.z, f.x) + (Math.random() < 0.5 ? -1 : 1) * rand(0.5, 0.85);
    if (!this.placeFigure(m, ctx, ang, rand(20, 30))) return false;
    this.inUse.add(m);
    e.m = m; e.a = 0; e.seen = 0; e.gone = false;
  }
  apparitionRun(e, dt, ctx) {
    const m = e.m;
    const cam = ctx.camera.position;
    const gp = m.group.position;
    const dx = gp.x - cam.x, dz = gp.z - cam.z, d = Math.hypot(dx, dz);
    const look = (dx * ctx.camFwd.x + dz * ctx.camFwd.z) / (d || 1);
    if (!e.gone && look > 0.975 && !this.game.world.lineBlocked(cam.x, cam.z, gp.x, gp.z)) e.seen += dt;
    if (!e.gone && (e.seen > 0.3 || e.t > 9)) {
      e.gone = true;
      if (e.seen > 0.3) {
        this.game.audio.play('whisper', gp.clone().setY(gp.y + 2), { pitch: 0.8 });
        this.game.sanity.hit(5);
        if (!e.fake) bus.emit('event:glimpse');
      }
    }
    e.a = e.gone ? Math.max(0, e.a - dt * 3) : Math.min(0.92, e.a + dt * 0.8);
    setModelOpacity(m, e.a);
    if (m.eyeMats) m.eyeMats[1].opacity = 0.55 * e.a;
    if (e.gone && e.a <= 0) { this.inUse.delete(m); return false; }
  }

  // ---------- hallucinated attack (no damage) ----------
  fakeScareStart(e, ctx) {
    const m = this.freeModel(Math.random() < 0.5);
    if (!m) return false;
    this.inUse.add(m);
    e.m = m;
    e.face = m === this.models.lurker ? 1.95 : 2.95;
    this.game.audio.play('stinger', null, { variant: m === this.models.lurker ? 'lurker' : 'watcher' });
    this.game.onScare(true);
  }
  fakeScareRun(e, dt, ctx) {
    const cam = ctx.camera.position, f = ctx.camFwd, m = e.m;
    m.group.position.set(cam.x + f.x * 1.05, cam.y - e.face, cam.z + f.z * 1.05);
    m.group.rotation.y = Math.atan2(cam.x - m.group.position.x, cam.z - m.group.position.z);
    const a = e.t < 0.35 ? 1 : Math.max(0, 1 - (e.t - 0.35) * 5);
    setModelOpacity(m, a);
    if (m.eyeMats) { m.eyeMats[1].opacity = 0.05; m.eyeMats[0].emissiveIntensity = 2.2; }
    if (a <= 0) { if (m.eyeMats) m.eyeMats[0].emissiveIntensity = 9; this.inUse.delete(m); return false; }
  }

  // ---------- gust ----------
  gustStart(e) {
    const g = this.game;
    g.audio.play('gust');
    g.bonfire.gustHit(9 + this.level.id * 1.5);
    g.dayNight.windBoost = 1.6;
    g.levels.hint('gust', 'A cold gust tears at the flames. Keep the fire fed.', 5);
  }
  gustRun(e, dt, ctx) {
    const p = ctx.player.pos;
    if (e.t < 4) {
      this.game.fx.leaves.emit(3, {
        x: p.x - 10, y: p.y + 0.5 + Math.random() * 3, z: p.z + (Math.random() - 0.5) * 16, vx: 7, vy: 0.4,
        vSpread: [1.5, 0.8, 1.5], life: [2, 3.5], size: [0.05, 0.1], color: [0.3, 0.25, 0.15], colorVar: 0.5, gravity: 0.3, turb: 3,
      });
      return true;
    }
    return false;
  }

  // ---------- widowmaker ----------
  widowmakerStart(e, ctx) {
    const g = this.game;
    const p = ctx.player.pos;
    const target = g.trees.findTarget(g.player.eyeCam);
    const cands = g.world.forest.trees.filter((t) => {
      if (t.state !== 'standing' || t === target) return false;
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < 4 || d > Math.min(14, t.L + 0.3)) return false;
      const dir = { x: (p.x - t.x) / d, z: (p.z - t.z) / d };
      return !g.trees.pathHitsCabin(t, dir);
    });
    if (!cands.length) return false;
    e.tree = cands[Math.floor(Math.random() * cands.length)];
    e.phase = 'warn';
    e.tree.bigShake = true;
    g.audio.play('treeCreak', new THREE.Vector3(e.tree.x, e.tree.y + 4, e.tree.z));
    g.ui.hint('<b>Timber!</b> A rotten tree is coming down. Get clear!', 4);
  }
  widowmakerRun(e, dt, ctx) {
    const g = this.game, t = e.tree, p = ctx.player.pos;
    if (e.phase === 'warn') {
      if (t.state !== 'standing') { g.trees.hideWarning(); t.bigShake = false; return false; }
      t.shake = 1;
      const dx = p.x - t.x, dz = p.z - t.z, l = Math.hypot(dx, dz) || 1;
      e.dir = { x: dx / l, z: dz / l };
      g.trees.showWarning(t, e.dir);
      if (Math.random() < dt * 6) g.fx.leaves.emit(2, { x: t.x, y: t.y + t.H * 0.6, z: t.z, spread: [1.2, 1, 1.2], life: [2, 3], size: [0.05, 0.09], color: [0.16, 0.22, 0.14], gravity: 0.8, turb: 1.5 });
      if (e.t > 1.4 && !e.creak2) { e.creak2 = true; g.audio.play('treeCreak', new THREE.Vector3(t.x, t.y + 4, t.z)); }
      if (e.t > 2.6) {
        g.trees.hideWarning();
        t.bigShake = false;
        g.trees.fell(t, e.dir, true);
        e.phase = 'fall';
        e.aim = p.clone();
      }
      return true;
    }
    if (t.state === 'falling') return true;
    // landed: reward a close call
    if (ctx.player.alive) {
      const rx = p.x - t.x, rz = p.z - t.z;
      const along = rx * t.dir.x + rz * t.dir.z, lat = Math.abs(rx * t.dir.z - rz * t.dir.x);
      if (along > 0 && along < t.L + 1 && lat < 3.5) bus.emit('event:closecall');
    }
    return false;
  }

  // ---------- knock ----------
  knockStart(e) {
    const c = this.game.world.cabin;
    c.blackout = 4.8;
    e.door = new THREE.Vector3(-1.38, 1.5, 2.3).add(c.group.position);
    e.marks = [0.5, 1.7, 3.0];
  }
  knockRun(e) {
    while (e.marks.length && e.t > e.marks[0]) { e.marks.shift(); this.game.audio.play('knock', e.door); }
    if (e.t > 3.8 && !e.wh) { e.wh = true; this.game.audio.play('whisper', e.door, { pitch: 0.7 }); }
    return e.t < 5;
  }

  // ---------- crows ----------
  crowsStart(e, ctx) {
    const p = ctx.player.pos;
    const ts = this.game.world.forest.trees.filter((t) => t.state === 'standing' && Math.hypot(t.x - p.x, t.z - p.z) > 10 && Math.hypot(t.x - p.x, t.z - p.z) < 26);
    if (!ts.length) return false;
    const t = ts[Math.floor(Math.random() * ts.length)];
    const y = t.y + t.H * 0.8;
    this.game.fx.crows.emit(34, {
      x: t.x, y, z: t.z, spread: [1.2, 1, 1.2], vy: 3.5, vSpread: [4, 1.5, 4], life: [2.5, 4.5],
      size: [0.18, 0.32], color: [0.02, 0.02, 0.03], gravity: -0.8, drag: 0.15, turb: 6, fadeIn: 0.02, fadePow: 0.4,
    });
    this.game.audio.play('crows', new THREE.Vector3(t.x, y, t.z));
  }
  crowsRun() { return false; }

  // ---------- footsteps ----------
  footstepsStart(e) { e.ang = Math.random() * Math.PI * 2; e.n = 0; e.next = 0; }
  footstepsRun(e, dt, ctx) {
    const p = ctx.player.pos;
    if (e.t >= e.next) {
      if (e.n < 10) {
        this.game.audio.play('heavyStep', new THREE.Vector3(p.x + Math.cos(e.ang) * 8, p.y, p.z + Math.sin(e.ang) * 8));
        e.ang += 0.42;
        e.n++;
        e.next += 0.58;
      } else {
        const f = ctx.camFwd;
        this.game.audio.play('whisper', new THREE.Vector3(p.x - f.x * 1.1, p.y + 1.6, p.z - f.z * 1.1), { pitch: 1.1 });
        return false;
      }
    }
    return true;
  }

  // ---------- lightning ----------
  lightningStart(e, ctx) {
    e.flashes = [0, rand(0.18, 0.35)];
    if (Math.random() < 0.5) e.flashes.push(rand(0.5, 0.7));
    e.thunderT = rand(0.7, 2.2);
    e.figures = [];
    const f = ctx.camFwd;
    const base = Math.atan2(f.z, f.x);
    const n = this.level.id >= 5 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const m = this.freeModel();
      if (!m) break;
      if (this.placeFigure(m, ctx, base + (i - (n - 1) / 2) * 0.55 + rand(-0.15, 0.15), rand(14, 26))) {
        this.inUse.add(m);
        e.figures.push(m);
      }
    }
  }
  lightningRun(e, dt) {
    let f = 0;
    for (const ft of e.flashes) if (e.t > ft) f = Math.max(f, Math.exp(-(e.t - ft) * 14));
    this.game.dayNight.flash = f;
    this.game.pipeline.fx.uFlash.value = f;
    const show = e.t < 0.9 ? Math.min(1, f * 1.6) : 0;
    for (const m of e.figures) setModelOpacity(m, show);
    if (!e.thundered && e.t > e.thunderT) { e.thundered = true; this.game.audio.play('thunder', null, { near: 1.6 / e.thunderT }); if (e.figures.length) this.game.sanity.hit(6); }
    if (e.t > Math.max(e.thunderT, 1.0) + 0.1) {
      for (const m of e.figures) { setModelOpacity(m, 0); this.inUse.delete(m); }
      this.game.dayNight.flash = 0;
      this.game.pipeline.fx.uFlash.value = 0;
      return false;
    }
    return true;
  }
}
