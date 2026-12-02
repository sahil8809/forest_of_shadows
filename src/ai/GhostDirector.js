import * as THREE from 'three';
import { Watcher } from './Watcher.js';
import { NightStalker } from './NightStalker.js';
import { Lurker } from './Lurker.js';
import { Hollow } from './Hollow.js';
import { bus } from '../core/EventBus.js';

const TYPES = { watcher: Watcher, stalker: NightStalker, lurker: Lurker };

const INACTIVE = new Set(['inactive', 'dormant', 'waiting', 'away', 'vanish', 'gone', 'dying']);
const PERCEPTION_TICK = 0.125; // seconds between sense updates per monster (staggered)
const PATHS_PER_FRAME = 3;
const PATH_BUDGET_MS = 2.5;

// Spawns ghosts for the level, scales them with darkness, adds extra hunters when the fire dies,
// sends everything back into the forest at dawn, and aggregates the danger level.
// Also owns the AI scheduling: staggered perception ticks and a budgeted A* request queue
// (one pending request per monster, so no duplicate searches).
export class GhostDirector {
  constructor(game) {
    this.game = game;
    this.ghosts = [];
    this.danger = 0;
    this.ctx = { camFwd: new THREE.Vector3(), fire: { pos: new THREE.Vector3() }, torch: { lit: false, radius: 7 } };
    this.scareCd = 0;
    this._v = new THREE.Vector3();
    this.pathQueue = [];
    this.alert = 'calm';
    this.stats = { paths: 0, pathMs: 0, senses: 0, frameMs: 0 };
  }

  setup(level) {
    this.clear();
    this.level = level;
    const diff = level.difficulty || {};
    for (const spec of level.ghosts || []) {
      const G = TYPES[spec.type];
      const gh = new G(this.game, diff);
      gh.activate(spec.delay ?? 0);
      this.ghosts.push(gh);
    }
    this.boss = null;
    if (level.boss) { this.boss = new Hollow(this.game, diff); this.boss.activate(level.boss.delay ?? 0); this.ghosts.push(this.boss); }
    this.extraType = level.fireOutSpawn || null;
    this.extra = null;
    this.danger = 0;
  }

  clear() {
    this.pathQueue = [];
    for (const g of this.ghosts) g.dispose();
    this.ghosts = [];
    this.extra = null;
    this.boss = null;
    this.watcherSeen = false;
  }

  buildCtx() {
    const g = this.game;
    const c = this.ctx;
    c.player = g.player;
    c.camera = g.camera;
    g.camera.getWorldDirection(c.camFwd);
    c.camFwd.y = 0;
    c.camFwd.normalize();
    c.darkness = g.dayNight.darkness;
    c.nightness = g.dayNight.nightness;
    c.dawn = g.dayNight.progress > 0.965;
    c.time = g.time;
    const b = g.bonfire;
    c.fire.pos.copy(b.pos);
    c.fire.safeR = b.safeRadius;
    c.fire.lightR = b.lightRadius;
    c.fire.out = b.out;
    c.fire.intensity = b.intensity;
    c.viewDist = 30 + (1 - c.darkness) * 45 + (g.torch?.lit ? 10 : 0);
    c.torch.lit = !!g.torch?.lit;
    c.inside = g.world.cabin.isInside(g.player.pos.x, g.player.pos.z);
    c.hidden = !!g.player.hidden;
    c.wards = g.wards?.circles || [];
    const pl = g.player;
    c.crouch = !!pl.crouching;
    c.sprinting = !!pl.sprinting;
    c.moving = pl.speed > 0.6;
    const fd = Math.hypot(pl.pos.x - b.pos.x, pl.pos.z - b.pos.z);
    c.playerLit = (!b.out && fd < b.lightRadius) || c.torch.lit;
    c.busy = g.time - (g.lastBusyT ?? -99) < 1.5;
    c.posture = g.perception ? g.perception.posture(c) : 1;
    return c;
  }

  update(dt) {
    if (!this.ghosts.length && !this.extraType) { this.danger = 0; this.watcherSeen = false; return; }
    const ctx = this.buildCtx();
    // A dead fire draws something worse out of the trees.
    if (this.extraType && !this.extra && ctx.fire.out && this.game.bonfire.outTime > 6 && !ctx.dawn) {
      const G = TYPES[this.extraType];
      const diff = { ...(this.level.difficulty || {}), ghostSpeed: (this.level.difficulty?.ghostSpeed ?? 1) * 1.1 };
      this.extra = new G(this.game, diff, true);
      this.extra.activate(0);
      this.ghosts.push(this.extra);
      bus.emit('ghost:extra', this.extraType);
    }
    if (this.extra && !ctx.fire.out && ['dormant', 'waiting', 'away'].includes(this.extra.state)) {
      this.extra.dispose();
      this.ghosts.splice(this.ghosts.indexOf(this.extra), 1);
      this.extra = null;
    }
    const t0 = performance.now();
    // staggered perception ticks
    for (const g of this.ghosts) {
      if (!g.ai) continue;
      const ai = g.ai;
      ai.senseAcc = (ai.senseAcc || 0) + dt;
      ai.senseT -= dt;
      if (ai.senseT <= 0) {
        g.sense(ctx, ai.senseAcc);
        this.stats.senses++;
        ai.senseAcc = 0;
        ai.senseT = PERCEPTION_TICK;
      }
    }
    this.processPaths(ctx);
    let d = 0;
    this.scareCd -= dt;
    let alert = 0;
    for (const g of this.ghosts) {
      g.stateT += dt;
      if (g.state === 'chase' && g.ai) g.ai.chaseT += dt;
      g.update(dt, ctx);
      if (!INACTIVE.has(g.state)) {
        const lvl = ['chase', 'attack', 'siege', 'walk'].includes(g.state) ? 3 : ['search', 'investigate', 'raid'].includes(g.state) ? 2 : 0;
        alert = Math.max(alert, lvl);
      }
      d = Math.max(d, g.danger || 0);
      // jump scare: the ghost is suddenly right in your face
      if (g.scareT > 0) {
        g.scareT -= dt;
        const cam = this.game.camera.position, f = ctx.camFwd;
        g.pos.set(cam.x + f.x * 1.05, cam.y - g.faceHeight, cam.z + f.z * 1.05);
        g.group.rotation.y = Math.atan2(cam.x - g.pos.x, cam.z - g.pos.z);
        g.setOpacity(1);
        for (const m of g.model.mats) if (m.userData.rim) { m.userData.baseRim ??= m.userData.rim.value; m.userData.rim.value = m.userData.baseRim * 0.25; }
        g.model.eyeMats[1].opacity = 0.05;
        g.model.eyeMats[0].emissiveIntensity = 2.2;
        if (g.scareT <= 0) {
          g.pos.copy(g.scarePrev);
          for (const m of g.model.mats) if (m.userData.rim) m.userData.rim.value = m.userData.baseRim;
          g.model.eyeMats[0].emissiveIntensity = 9;
        }
      }
    }
    d = Math.max(d, ctx.darkness * 0.3);
    this.watcherSeen = this.ghosts.some((g) => g.type === 'watcher' && g.seen && !INACTIVE.has(g.state) && g.distTo(this.game.player.pos) < 28);
    this.alert = alert === 3 ? 'hunted' : alert === 2 ? 'searching' : 'calm';
    this.stats.frameMs = this.stats.frameMs * 0.95 + (performance.now() - t0) * 0.05;
    this.danger += (d - this.danger) * Math.min(1, dt * 3);
  }

  // ---------- pathfinding queue ----------
  requestPath(g, x, z, avoidLight = false) {
    const ai = g.ai;
    if (ai.pathReq) { ai.pathReq.x = x; ai.pathReq.z = z; ai.pathReq.avoidLight = avoidLight; return; }
    ai.pathReq = { x, z, avoidLight };
    this.pathQueue.push(g);
  }

  processPaths(ctx) {
    const nav = this.game.nav;
    if (!nav) { this.pathQueue = []; return; }
    const t0 = performance.now();
    let n = 0;
    while (this.pathQueue.length && n < PATHS_PER_FRAME && performance.now() - t0 < PATH_BUDGET_MS) {
      const g = this.pathQueue.shift();
      const req = g.ai.pathReq;
      g.ai.pathReq = null;
      if (!req || !this.ghosts.includes(g)) continue;
      const f = ctx.fire;
      const avoid = req.avoidLight && !f.out ? (x, z) => (Math.hypot(x - f.pos.x, z - f.pos.z) < f.lightR + 2 ? 4 : 0) : null;
      const path = nav.findPath(g.pos.x, g.pos.z, req.x, req.z, { avoid });
      g.ai.path = path;
      g.ai.pathI = 0;
      g.ai.pathGoal = { x: req.x, z: req.z };
      g.ai.pathAge = 0;
      g.ai.needPath = false;
      n++;
      this.stats.paths++;
    }
    this.stats.pathMs = performance.now() - t0;
  }

  crushCheck(tree) {
    for (const g of this.ghosts) if (g.crushedBy(tree)) g.banish('tree');
  }

  scare(g, dur = 0.6) {
    if (this.scareCd > 0 || !this.game.player.alive) return;
    this.scareCd = 5;
    g.scareT = dur;
    g.scarePrev = g.pos.clone();
    this.game.onScare();
  }

  // Ghost in front of the player within axe reach.
  axeTarget(camera, reach = 2.7) {
    const cp = camera.position;
    const dir = camera.getWorldDirection(this._v);
    const dl = Math.hypot(dir.x, dir.z) || 1;
    let best = null, bd = 1e9;
    for (const g of this.ghosts) {
      if (!g.group.visible || g.opacity < 0.4 || !g.onAxeHit) continue;
      if (INACTIVE.has(g.state)) continue;
      const cx = g.pos.x - cp.x, cz = g.pos.z - cp.z;
      const hd = Math.hypot(cx, cz);
      if (hd > reach + (g.type === 'hollow' ? 2.2 : 0.6)) continue;
      if ((cx * dir.x + cz * dir.z) / (hd * dl || 1) < 0.55) continue;
      if (hd < bd) { bd = hd; best = g; }
    }
    return best;
  }

  hit(g) {
    const res = g.onAxeHit(this.game.player);
    bus.emit('ghost:hit', g.type, res);
    return res;
  }

  nearest() {
    let best = null, bd = 1e9;
    for (const g of this.ghosts) {
      if (!g.group.visible) continue;
      const d = g.distTo(this.game.player.pos);
      if (d < bd) { bd = d; best = g; }
    }
    return best ? { ghost: best, dist: bd } : null;
  }
}
