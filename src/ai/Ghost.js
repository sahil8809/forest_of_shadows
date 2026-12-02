import * as THREE from 'three';
import { damp, angleWrap, clamp } from '../core/MathUtil.js';

const V = new THREE.Vector3();
const STANDARD = new Set(['idle', 'patrol', 'investigate', 'chase', 'attack', 'search', 'return']);

// Shared monster behaviour.
//
// Lifecycle: spawning, fading, crushing, banishing (unchanged from the original game).
// Brain (new): every monster runs the same perception → awareness → state machine:
//   idle → patrol → investigate → chase → attack → search → return → patrol
// Senses are ticked by the GhostDirector at ~8 Hz (staggered), movement every frame.
// Movement follows A* paths on the NavGrid, falls back to direct steering for short clear moves,
// and detects being stuck (repath, sidestep, then give up the target).
export class Ghost {
  constructor(game, type, model, diff) {
    this.game = game;
    this.type = type;
    this.model = model;
    this.group = model.group;
    this.rig = model.rig;
    this.pos = this.group.position;
    this.height = model.height;
    this.state = 'inactive';
    this.stateT = 0;
    this.opacity = 0;
    this.targetOpacity = 0;
    this.danger = 0;
    this.speedMul = diff.ghostSpeed ?? 1;
    this.damageMul = diff.ghostDamage ?? 1;
    this.timer = 0;
    this.seen = false;
    this.seenTime = 0;
    this.heading = { x: 0, z: 1 };
    this.group.visible = false;
    this.loop = null;
    game.scene.add(this.group);
    this.setOpacity(0);
  }

  // ------------------------------------------------------------------ brain
  initAI(personality) {
    this.P = personality;
    this.ai = {
      awareness: 0, canSee: false, sight: 0, lastKnown: null, lastSeenT: -99, lastHeardT: -99, lastVel: { x: 0, z: 0 },
      investigate: null, noiseT: 0, chaseT: 0, searchPts: [], searchT: 0, lookT: 0, ignoreT: 0, home: null,
      patrolPt: null, patrolWait: 0,
      path: null, pathI: 0, pathGoal: null, pathAge: 0, needPath: false, pathReq: null,
      progT: 0, progMoved: 0, progExpect: 0, stuck: 0, stuckEvents: 0,
      senseT: Math.random() * 0.12,
    };
  }

  isStandard(s = this.state) { return STANDARD.has(s); }

  setState(s) {
    if (this.state === s) return;
    const prev = this.state;
    this.state = s;
    this.stateT = 0;
    if (this.ai) {
      this.ai.path = null;
      this.ai.pathGoal = null;
      if (s === 'chase') this.ai.chaseT = 0;
      if (s === 'search') this.buildSearch();
      if (s === 'investigate') this.ai.lookT = 0;
    }
    this.onEnter?.(s, prev);
  }

  // Can this monster perceive right now? (not while dormant, vanishing or gone)
  canSense() { return this.opacity > 0.2 && this.group.visible; }

  // Called by the director at the perception tick rate with the elapsed time since the last tick.
  sense(ctx, dt) {
    const ai = this.ai, P = this.P;
    if (!ai || this.noSense) return;
    ai.ignoreT = Math.max(0, ai.ignoreT - dt);
    let s = 0, heard = null, heardS = 0;
    if (this.canSense()) {
      s = this.game.perception.sight(this, ctx);
      for (const n of this.game.noise.since(ai.noiseT)) {
        if (!n.fromPlayer) continue;
        const h = this.game.perception.hear(this, n, ctx);
        if (h > heardS) { heardS = h; heard = n; }
      }
    }
    ai.noiseT = this.game.noise.time;
    ai.sight = s;
    ai.canSee = s > 0;
    const p = ctx.player.pos;
    if (s > 0) {
      ai.awareness += P.gain * (0.5 + 1.7 * s) * dt * (ctx.sprinting ? 1.3 : 1);
      ai.lastKnown = { x: p.x, z: p.z, inside: ctx.inside };
      ai.lastSeenT = ctx.time;
      ai.lastVel = { x: ctx.player.vel.x, z: ctx.player.vel.z };
    }
    if (heard) {
      ai.awareness += P.gain * 0.7 * heardS;
      ai.lastHeardT = ctx.time;
      const d = Math.hypot(heard.x - this.pos.x, heard.z - this.pos.z);
      const err = d * 0.12 * (1 - heardS);
      ai.investigate = { x: heard.x + (Math.random() - 0.5) * err, z: heard.z + (Math.random() - 0.5) * err, inside: heard.inside };
      // a loud nearby sound while hunting updates where it thinks you are
      if (heardS > 0.45 && (this.state === 'chase' || this.state === 'search')) {
        ai.lastKnown = { ...ai.investigate };
        ai.lastSeenT = Math.max(ai.lastSeenT, ctx.time - P.memory * 0.5);
      }
    }
    if (!s && !heard) {
      const hunting = this.state === 'chase' || this.state === 'search';
      ai.awareness -= P.decay * dt * (hunting ? 0.5 : 1);
    }
    if (ai.ignoreT > 0) ai.awareness = Math.min(ai.awareness, 0.6);
    ai.awareness = clamp(ai.awareness, 0, 1.6);
    this.think(ctx);
  }

  // Standard state transitions. Monster-specific states (siege, raid, flee, smother...) are left alone.
  think(ctx) {
    if (!this.isStandard() || this.state === 'attack') return;
    const ai = this.ai, P = this.P, a = ai.awareness;
    const lost = ctx.time - ai.lastSeenT;
    switch (this.state) {
      case 'idle':
      case 'patrol':
      case 'return':
        if (a >= 1 && ai.lastKnown) this.setState('chase');
        else if (a >= 0.35 && (ai.investigate || ai.lastKnown)) this.setState('investigate');
        break;
      case 'investigate':
        if (a >= 1 && ai.lastKnown) this.setState('chase');
        break;
      case 'search':
        if (ai.canSee && a >= 0.7) this.setState('chase');
        break;
      case 'chase':
        if (!ai.canSee && lost > P.memory) this.setState('search');
        else if (!ai.canSee && ai.chaseT > P.leash) this.setState('search');
        else if (ai.chaseT > P.leash * 1.8) { ai.ignoreT = 8; ai.awareness = 0.4; this.setState('search'); }
        break;
    }
  }

  // Where it believes the player is right now (exact while seen, remembered + projected otherwise).
  believedPlayer(ctx) {
    const ai = this.ai;
    if (ai.canSee || !ai.lastKnown) return { x: ctx.player.pos.x, z: ctx.player.pos.z, inside: ctx.inside, exact: ai.canSee };
    const k = Math.min(1.5, ctx.time - ai.lastSeenT);
    return { x: ai.lastKnown.x + ai.lastVel.x * k * 0.6, z: ai.lastKnown.z + ai.lastVel.z * k * 0.6, inside: ai.lastKnown.inside, exact: false };
  }

  // Search plan: last known spot, where you were heading, the cabin if you were near it, nearby cover.
  buildSearch() {
    const ai = this.ai;
    const g = this.game, nav = g.nav;
    const base = ai.lastKnown || ai.investigate || { x: this.pos.x, z: this.pos.z };
    const pts = [{ x: base.x, z: base.z }];
    pts.push({ x: base.x + ai.lastVel.x * 2, z: base.z + ai.lastVel.z * 2 });
    const cab = g.world.cabin;
    const cp = cab.group.position;
    if (base.inside || Math.hypot(base.x - cp.x, base.z - cp.z) < 16) {
      pts.push(cab.world(-1.3, 3.4)); // porch, by the door
      if (cab.doorOpen) pts.push(cab.world(0.2, -0.8)); // inside
      pts.push(cab.world(1.3, 3.3)); // by the window
    }
    const trees = g.world.forest.trees.filter((t) => t.state === 'standing' && Math.hypot(t.x - base.x, t.z - base.z) < 11);
    for (let i = 0; i < 4; i++) {
      if (trees.length && Math.random() < 0.7) {
        const t = trees[Math.floor(Math.random() * trees.length)];
        const a = Math.random() * Math.PI * 2;
        pts.push({ x: t.x + Math.cos(a) * (t.rb + 1), z: t.z + Math.sin(a) * (t.rb + 1) });
      } else {
        const a = Math.random() * Math.PI * 2, d = 4 + Math.random() * 6;
        pts.push({ x: base.x + Math.cos(a) * d, z: base.z + Math.sin(a) * d });
      }
    }
    ai.searchPts = pts.map((p) => (nav ? nav.nearestWalkable(p.x, p.z, 3) : p)).filter(Boolean);
    ai.searchT = this.P.searchTime;
    ai.lookT = 0;
  }

  // ------------------------------------------------------------------ common state behaviours
  // Each returns the speed used this frame (for animation and footsteps).
  doIdle(dt, ctx) {
    this.lookAround(dt);
    if (this.stateT > 1.5 + Math.random() * 0.02) this.setState('patrol');
    return 0;
  }

  doPatrol(dt, ctx) {
    const ai = this.ai;
    if (ai.patrolWait > 0) {
      ai.patrolWait -= dt;
      this.lookAround(dt);
      return 0;
    }
    if (!ai.patrolPt || Math.hypot(ai.patrolPt.x - this.pos.x, ai.patrolPt.z - this.pos.z) < 0.8) {
      if (ai.patrolPt) { ai.patrolWait = 1 + Math.random() * 2.5; ai.patrolPt = null; return 0; }
      ai.patrolPt = this.pickPatrolPoint(ctx);
      if (!ai.patrolPt) return 0;
    }
    const sp = this.P.speed.patrol * this.speedMul;
    const m = this.navTo(ai.patrolPt.x, ai.patrolPt.z, sp, dt, ctx, { avoidLight: this.avoidsLight });
    this.faceHeading(dt, 4);
    return m / Math.max(dt, 1e-4);
  }

  doInvestigate(dt, ctx) {
    const ai = this.ai;
    const t = ai.investigate || ai.lastKnown;
    if (!t) { this.setState('return'); return 0; }
    const d = Math.hypot(t.x - this.pos.x, t.z - this.pos.z);
    if (d > 1.0 && this.stateT < 25) {
      const m = this.navTo(t.x, t.z, this.P.speed.investigate * this.speedMul, dt, ctx, { avoidLight: this.avoidsLight });
      this.faceHeading(dt, 5);
      return m / Math.max(dt, 1e-4);
    }
    ai.lookT += dt;
    this.lookAround(dt);
    if (ai.lookT > 2.5) {
      ai.investigate = null;
      this.setState(ai.awareness > 0.5 ? 'search' : 'return');
    }
    return 0;
  }

  doSearch(dt, ctx) {
    const ai = this.ai;
    ai.searchT -= dt;
    if (ai.searchT <= 0 || !ai.searchPts.length) { ai.awareness = Math.min(ai.awareness, 0.3); this.setState('return'); return 0; }
    const t = ai.searchPts[0];
    const d = Math.hypot(t.x - this.pos.x, t.z - this.pos.z);
    if (d > 0.9) {
      const m = this.navTo(t.x, t.z, this.P.speed.search * this.speedMul, dt, ctx, { avoidLight: this.avoidsLight });
      this.faceHeading(dt, 5);
      return m / Math.max(dt, 1e-4);
    }
    ai.lookT += dt;
    this.lookAround(dt);
    if (ai.lookT > 1.3) { ai.lookT = 0; ai.searchPts.shift(); }
    return 0;
  }

  doReturn(dt, ctx) {
    const ai = this.ai;
    if (!ai.home) ai.home = this.pickPatrolPoint(ctx);
    if (!ai.home) { this.setState('patrol'); return 0; }
    const d = Math.hypot(ai.home.x - this.pos.x, ai.home.z - this.pos.z);
    if (d < 1.2 || this.stateT > 30) { ai.home = null; this.setState('patrol'); return 0; }
    const m = this.navTo(ai.home.x, ai.home.z, this.P.speed.return * this.speedMul, dt, ctx, { avoidLight: this.avoidsLight });
    this.faceHeading(dt, 4);
    return m / Math.max(dt, 1e-4);
  }

  // Default patrol: walkable points in a ring around the clearing, outside the firelight.
  pickPatrolPoint(ctx) {
    const nav = this.game.nav;
    const f = ctx.fire;
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.max(f.lightR + 5, 16) + Math.random() * 22;
      const x = f.pos.x + Math.cos(a) * r, z = f.pos.z + Math.sin(a) * r;
      if (Math.hypot(x, z - 4) > 58) continue;
      const w = nav ? nav.nearestWalkable(x, z, 3) : { x, z };
      if (w) return w;
    }
    return null;
  }

  lookAround(dt) {
    this.group.rotation.y += Math.sin(this.stateT * 1.3 + this.pos.x) * dt * 1.2;
    this.heading = { x: Math.sin(this.group.rotation.y), z: Math.cos(this.group.rotation.y) };
  }

  faceHeading(dt, rate = 6) { this.faceTo(this.pos.x + this.heading.x, this.pos.z + this.heading.z, dt, rate); }

  // ------------------------------------------------------------------ navigation
  // Path-following movement toward (x, z). Requests A* paths from the director's budgeted queue.
  navTo(x, z, speed, dt, ctx, opts = {}) {
    const ai = this.ai, nav = this.game.nav;
    const stop = opts.stop ?? 0;
    const dGoal = Math.hypot(x - this.pos.x, z - this.pos.z);
    if (dGoal <= Math.max(0.05, stop)) { if (ai) ai.path = null; return 0; }
    if (!nav || !ai) return this.moveTo(x, z, speed, dt, ctx, opts);
    // short, clear moves don't need a path
    if (dGoal < 7 && !nav.rayBlocked(this.pos.x, this.pos.z, x, z, 'solid')) {
      ai.path = null;
      return this.track(this.moveTo(x, z, speed, dt, ctx, opts), speed, dt, ctx);
    }
    ai.pathAge += dt;
    const goalMoved = !ai.pathGoal || Math.hypot(ai.pathGoal.x - x, ai.pathGoal.z - z) > (opts.repathDist ?? 1.5);
    if (goalMoved || ai.pathAge > (opts.repath ?? 3) || ai.needPath) this.game.ghosts.requestPath(this, x, z, !!opts.avoidLight);
    let tx = x, tz = z, onPath = false;
    if (ai.path && ai.path.length) {
      while (ai.pathI < ai.path.length - 1 && Math.hypot(ai.path[ai.pathI].x - this.pos.x, ai.path[ai.pathI].z - this.pos.z) < 0.5) ai.pathI++;
      const wp = ai.path[ai.pathI];
      const last = ai.pathI === ai.path.length - 1;
      if (!(last && !ai.path.partial)) { tx = wp.x; tz = wp.z; onPath = true; }
    }
    const moved = this.moveTo(tx, tz, speed, dt, ctx, { ...opts, stop: onPath ? 0 : stop, noAvoid: onPath });
    return this.track(moved, speed, dt, ctx);
  }

  // Stuck detection: if it barely moves while trying to, repath and sidestep; after repeated failures give up.
  track(moved, speed, dt, ctx) {
    const ai = this.ai;
    ai.progT += dt;
    ai.progMoved += moved;
    ai.progExpect += speed * dt;
    if (ai.progT > 0.8) {
      if (ai.progExpect > 0.6 && ai.progMoved < ai.progExpect * 0.2) {
        ai.stuck++;
        ai.stuckEvents++;
        ai.needPath = true;
        const a = Math.random() * Math.PI * 2;
        this.pos.x += Math.cos(a) * 0.35;
        this.pos.z += Math.sin(a) * 0.35;
        this.game.world.resolve(this.pos, 0.35, { boundary: false });
        if (ai.stuck >= 3) { ai.stuck = 0; this.onStuck(ctx); }
      } else ai.stuck = Math.max(0, ai.stuck - 1);
      ai.progT = 0; ai.progMoved = 0; ai.progExpect = 0;
    }
    return moved;
  }

  // Default reaction to a target it cannot reach: abandon it.
  onStuck() {
    const ai = this.ai;
    ai.patrolPt = null;
    ai.home = null;
    if (this.state === 'search') ai.searchPts.shift();
    else if (this.state === 'investigate') { ai.investigate = null; this.setState('search'); }
    else if (this.state === 'chase') this.setState('search');
    else if (this.state === 'return') this.setState('patrol');
  }

  // ------------------------------------------------------------------ lifecycle (original)
  dispose() {
    this.game.scene.remove(this.group);
    this.loop?.stop();
    this.loop = null;
  }

  setOpacity(a) {
    this.opacity = a;
    for (const m of this.model.mats) {
      const base = m.userData.baseOpacity ?? 1;
      const o = base * a;
      const tr = o < 0.999 || base < 1;
      if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; }
      m.opacity = o;
      m.depthWrite = o > 0.5;
    }
    this.group.visible = a > 0.01;
  }

  fade(dt, rate = 2) {
    if (Math.abs(this.opacity - this.targetOpacity) > 0.002) this.setOpacity(damp(this.opacity, this.targetOpacity, rate, dt));
  }

  placeAt(x, z) {
    const nav = this.game.nav;
    const w = nav ? nav.nearestWalkable(x, z, 4) || { x, z } : { x, z };
    this.pos.set(w.x, this.game.world.groundAt(w.x, w.z), w.z);
    if (this.ai) { this.ai.path = null; this.ai.pathGoal = null; }
  }

  // Point far away from the player, outside their view and the fire's light.
  spawnPoint(ctx, minD, maxD, behind = true) {
    const p = ctx.player.pos;
    const f = ctx.camFwd;
    const baseAng = Math.atan2(f.z, f.x);
    for (let i = 0; i < 30; i++) {
      const ang = behind ? baseAng + Math.PI + (Math.random() - 0.5) * 2.4 : Math.random() * Math.PI * 2;
      const d = minD + Math.random() * (maxD - minD);
      const x = p.x + Math.cos(ang) * d, z = p.z + Math.sin(ang) * d;
      if (this.game.world.insideBox(x, z, 1.5)) continue;
      if (Math.hypot(x - ctx.fire.pos.x, z - ctx.fire.pos.z) < ctx.fire.lightR + 3) continue;
      if (Math.hypot(x, z - 4) > 75) continue;
      if (this.game.nav && !this.game.nav.walkable(x, z)) continue;
      return { x, z };
    }
    return { x: p.x - f.x * maxD, z: p.z - f.z * maxD };
  }

  distTo(p) { return Math.hypot(p.x - this.pos.x, p.z - this.pos.z); }

  // Is the PLAYER looking at this monster? (any body sample inside the view with a clear line of sight)
  isSeen(ctx, samples = null) {
    if (!this.group.visible || !ctx.player.alive) return false;
    const cam = ctx.camera;
    const d = this.distTo(cam.position);
    if (d > ctx.viewDist) return false;
    this.group.updateMatrixWorld();
    const nav = this.game.nav;
    const pts = samples || [[0, this.height * 0.85, 0], [0, this.height * 0.45, 0], [0.35, this.height * 0.6, 0], [-0.35, this.height * 0.6, 0]];
    for (const [ox, oy, oz] of pts) {
      V.set(ox, oy, oz).applyMatrix4(this.group.matrixWorld);
      const wx = V.x, wz = V.z;
      V.project(cam);
      if (V.z > 1 || Math.abs(V.x) > 0.98 || Math.abs(V.y) > 0.98) continue;
      const blocked = nav ? nav.rayBlocked(cam.position.x, cam.position.z, wx, wz, 'opaque') : this.game.world.lineBlocked(cam.position.x, cam.position.z, wx, wz);
      if (blocked) continue;
      return true;
    }
    return false;
  }

  faceTo(x, z, dt, rate = 6) {
    const target = Math.atan2(x - this.pos.x, z - this.pos.z);
    const diff = angleWrap(target - this.group.rotation.y);
    this.group.rotation.y += diff * Math.min(1, rate * dt);
  }

  // Low-level steering (trunk avoidance unless following a path); never enters the bonfire's safe radius.
  moveTo(tx, tz, speed, dt, ctx, { respectFire = true, stop = 0, ignoreSalt = false, noAvoid = false } = {}) {
    let dx = tx - this.pos.x, dz = tz - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < Math.max(0.05, stop)) return 0;
    dx /= dist; dz /= dist;
    let ax = 0, az = 0;
    if (!noAvoid) {
      for (const t of this.game.world.forest.trees) {
        if (t.state !== 'standing') continue;
        const ox = t.x - this.pos.x, oz = t.z - this.pos.z;
        if (Math.abs(ox) > 3 || Math.abs(oz) > 3) continue;
        const od = Math.hypot(ox, oz);
        if (od > 3 || od < 1e-3) continue;
        const ahead = (ox * dx + oz * dz) / od;
        if (ahead < 0.2) continue;
        const lat = ox * -dz + oz * dx;
        const push = (1 - od / 3) * ahead * 1.6;
        ax += (lat > 0 ? dz : -dz) * push;
        az += (lat > 0 ? -dx : dx) * push;
      }
    }
    const mx = dx + ax, mz = dz + az;
    const ml = Math.hypot(mx, mz) || 1;
    const step = Math.min(speed * dt, dist - stop);
    const ox0 = this.pos.x, oz0 = this.pos.z;
    this.pos.x += (mx / ml) * step;
    this.pos.z += (mz / ml) * step;
    this.game.world.resolve(this.pos, 0.35, { boundary: false });
    if (respectFire && ctx.fire.safeR > 0) {
      const fx = this.pos.x - ctx.fire.pos.x, fz = this.pos.z - ctx.fire.pos.z;
      const fd = Math.hypot(fx, fz);
      if (fd < ctx.fire.safeR) {
        this.pos.x = ctx.fire.pos.x + (fx / (fd || 1)) * ctx.fire.safeR;
        this.pos.z = ctx.fire.pos.z + (fz / (fd || 1)) * ctx.fire.safeR;
      }
    }
    if (!ignoreSalt) {
      for (const c of ctx.wards) {
        const sx = this.pos.x - c.x, sz = this.pos.z - c.z, sd = Math.hypot(sx, sz);
        if (sd < c.r + 0.4) { this.pos.x = c.x + (sx / (sd || 1)) * (c.r + 0.4); this.pos.z = c.z + (sz / (sd || 1)) * (c.r + 0.4); }
      }
    }
    this.pos.y = this.game.world.groundAt(this.pos.x, this.pos.z);
    const mvx = this.pos.x - ox0, mvz = this.pos.z - oz0;
    const moved = Math.hypot(mvx, mvz);
    if (moved > 1e-4) this.heading = { x: mvx / moved, z: mvz / moved };
    return moved;
  }

  // When the player stands in the safe zone, ghosts wait at its edge instead.
  safeTarget(ctx, at = null) {
    const p = at || ctx.player.pos;
    const f = ctx.fire;
    const pd = Math.hypot(p.x - f.pos.x, p.z - f.pos.z);
    if (f.safeR > 0 && pd < f.safeR + 0.8) {
      const k = (f.safeR + 1.0) / (pd || 1);
      return { x: f.pos.x + (p.x - f.pos.x) * k, z: f.pos.z + (p.z - f.pos.z) * k, guarded: true };
    }
    return { x: p.x, z: p.z, guarded: false };
  }

  playerInSafe(ctx) {
    const p = ctx.player.pos, f = ctx.fire;
    if (ctx.wards.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r)) return true;
    return f.safeR > 0 && Math.hypot(p.x - f.pos.x, p.z - f.pos.z) < f.safeR;
  }

  // Where to go to reach a target (default: where it believes the player is): through the cabin door
  // if they are inside, to the edge of a salt ring or the firelight if they are protected.
  chaseTarget(ctx, windowSpot = false, belief = null) {
    const b = belief || this.believedPlayer(ctx);
    const cab = this.game.world.cabin;
    const meIn = cab.isInside(this.pos.x, this.pos.z);
    const tIn = cab.isInside(b.x, b.z);
    if (tIn && !meIn) {
      const r = cab.routeIn(this.pos, windowSpot && !cab.doorOpen ? { x: 1.3, z: 3.25 } : null);
      if (r) return { x: r.x, z: r.z, guarded: false, tag: r.tag };
    }
    if (!tIn && meIn) {
      const r = cab.routeOut(this.pos);
      if (r) return { x: r.x, z: r.z, guarded: false, tag: r.tag };
    }
    const w = ctx.wards.find((c) => Math.hypot(b.x - c.x, b.z - c.z) < c.r);
    if (w) {
      const dx = this.pos.x - w.x, dz = this.pos.z - w.z, d = Math.hypot(dx, dz) || 1;
      return { x: w.x + (dx / d) * (w.r + 0.5), z: w.z + (dz / d) * (w.r + 0.5), guarded: true };
    }
    return { ...this.safeTarget(ctx, b), tag: 'player' };
  }

  crushedBy(t) {
    if (!this.group.visible || this.opacity < 0.3) return false;
    const rx = this.pos.x - t.x, rz = this.pos.z - t.z;
    const along = rx * t.dir.x + rz * t.dir.z;
    const lat = Math.abs(rx * t.dir.z - rz * t.dir.x);
    return along > 0.4 && along < t.L && lat < 1.6;
  }

  banish() {}

  update() {}
}
