import { Ghost } from './Ghost.js';
import { buildWatcher } from './GhostModels.js';
import { clamp, damp } from '../core/MathUtil.js';
import { bus } from '../core/EventBus.js';
import { PERSONALITY } from './Personalities.js';

// THE WATCHER — psychological pressure.
// Moves only while unobserved and freezes the instant you look at it (in every state); its pose changes
// between glances. Long-sighted, sees well in the dark, but hears poorly. It patrols vantage points at the
// tree line and watches the clearing; once it has seen you it closes in whenever you look away, follows you
// to the cabin window, and searches where it last saw you. Reaching you unseen is a heavy hit.
export class Watcher extends Ghost {
  constructor(game, diff) {
    super(game, 'watcher', buildWatcher(game.T), diff);
    this.unseen = 0;
    this.glimpseCd = 0;
    this.attackT = 0;
    this.faceHeight = 2.95;
    this.initAI(PERSONALITY.watcher);
    this.newPose();
  }

  activate(delay) { this.state = 'waiting'; this.timer = delay; this.targetOpacity = 0; }

  newPose() {
    const r = this.rig;
    const rnd = Math.random;
    r.head.rotation.set((rnd() - 0.3) * 0.5, (rnd() - 0.5) * 0.8, (rnd() - 0.5) * 1.0);
    r.armL.root.rotation.x = -rnd() * 1.4;
    r.armR.root.rotation.x = -rnd() * 1.4;
    r.armL.knee.rotation.x = -rnd() * 0.8;
    r.armR.knee.rotation.x = -rnd() * 0.8;
    r.torso.rotation.x = 0.05 + rnd() * 0.3;
    r.torso.rotation.z = (rnd() - 0.5) * 0.2;
    const stride = (rnd() - 0.5) * 0.6;
    r.legL.root.rotation.x = stride;
    r.legR.root.rotation.x = -stride;
  }

  banish(cause = 'tree') {
    if (['waiting', 'vanish', 'gone', 'attack'].includes(this.state)) return;
    this.state = 'vanish';
    this.targetOpacity = 0;
    this.game.audio.play('ghostShriek', this.pos.clone().setY(this.pos.y + 2.5), { pitch: 0.6 });
    bus.emit('ghost:banished', this.type, cause);
  }

  // The axe glances off it like stone.
  onAxeHit(player) {
    const p = this.pos.clone().setY(this.pos.y + 1.6);
    this.game.audio.play('clang', p);
    this.game.fx.sparks.emit(18, { x: p.x, y: p.y, z: p.z, spread: [0.1, 0.2, 0.1], vSpread: [2.5, 2, 2.5], life: [0.2, 0.6], size: [0.02, 0.04], color: [0.8, 0.9, 1], gravity: 9 });
    const dx = this.pos.x - player.pos.x, dz = this.pos.z - player.pos.z, l = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / l) * 0.4;
    this.pos.z += (dz / l) * 0.4;
    this.ai.awareness = 1.6; // you certainly have its attention now
    this.ai.lastKnown = { x: player.pos.x, z: player.pos.z };
    this.ai.lastSeenT = this.game.time;
    if (this.state !== 'chase') this.setState('chase');
    return 'immune';
  }

  // Vantage points at the tree line, looking into the clearing.
  pickPatrolPoint(ctx) {
    const nav = this.game.nav, f = ctx.fire;
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 20 + Math.random() * 12;
      const x = f.pos.x + Math.cos(a) * r, z = f.pos.z - 6 + Math.sin(a) * r;
      if (Math.hypot(x, z - 4) > 56) continue;
      const w = nav ? nav.nearestWalkable(x, z, 3) : { x, z };
      if (w) return w;
    }
    return null;
  }

  // While it waits at a vantage point it stares at the clearing (or wherever it last noticed you).
  lookAround(dt) {
    const ctx = this.game.ghosts.ctx;
    const t = this.ai.lastKnown || this.ai.investigate || ctx.fire.pos;
    this.faceTo(t.x + Math.sin(this.stateT * 0.4) * 3, t.z, dt, 1.5);
    this.heading = { x: Math.sin(this.group.rotation.y), z: Math.cos(this.group.rotation.y) };
  }

  onEnter(s) {
    if (s === 'chase') bus.emit('ghost:detect', this.type);
  }

  update(dt, ctx) {
    this.fade(dt, this.state === 'vanish' ? 3 : 1.2);
    this.glimpseCd -= dt;
    const p = ctx.player.pos;
    const dist = this.distTo(p);
    if (this.state === 'waiting') {
      this.danger = 0;
      this.timer -= dt;
      if (this.timer <= 0 && ctx.nightness > 0.35 && !ctx.dawn) {
        const sp = this.spawnPoint(ctx, 30, 40);
        this.placeAt(sp.x, sp.z);
        this.faceTo(ctx.fire.pos.x, ctx.fire.pos.z, 1, 100);
        this.ai.awareness = 0.2;
        this.state = 'idle';
        this.setState('patrol');
        this.targetOpacity = 1;
        this.newPose();
        bus.emit('ghost:spawn', this.type);
      }
      return;
    }
    if (this.state === 'vanish') {
      this.danger = damp(this.danger, 0, 3, dt);
      if (this.opacity < 0.02) {
        this.state = ctx.dawn ? 'gone' : 'waiting';
        this.timer = 9 + Math.random() * 9;
        this.ai.awareness = 0;
      }
      this.droneLoop();
      return;
    }
    if (this.state === 'gone') { this.danger = 0; return; }
    if (this.state === 'attack') { this.doAttack(dt, ctx); this.droneLoop(); return; }
    if (ctx.dawn) { this.state = 'vanish'; this.targetOpacity = 0; return; }

    // ---- the gaze rule: frozen whenever the player is looking at it ----
    const seen = this.isSeen(ctx);
    if (seen) {
      if (!this.seen && this.unseen > 0.6 && this.glimpseCd <= 0 && dist < 30) {
        this.game.audio.play('watcherSeen', this.pos.clone().setY(this.pos.y + 2.6), { near: 1 - dist / 30 });
        this.glimpseCd = 2.5;
        bus.emit('watcher:seen', dist);
      }
      this.unseen = 0;
      this.seenTime += dt;
      // being stared at gives it a fix on you
      if (this.ai.awareness > 0.3) { this.ai.lastKnown = { x: p.x, z: p.z, inside: ctx.inside }; this.ai.lastSeenT = ctx.time; }
    } else {
      if (this.seen) this.newPose();
      this.unseen += dt;
      this.seenTime = 0;
      let moved = 0;
      switch (this.state) {
        case 'idle': this.doIdle(dt, ctx); break;
        case 'patrol': moved = this.doPatrol(dt, ctx) * dt; break;
        case 'investigate': moved = this.doInvestigate(dt, ctx) * dt; break;
        case 'search': moved = this.doSearch(dt, ctx) * dt; break;
        case 'return': moved = this.doReturn(dt, ctx) * dt; break;
        case 'chase': moved = this.doChase(dt, ctx); break;
      }
      this.stepAcc = (this.stepAcc || 0) + moved;
      if (this.stepAcc > 1.7 && dist < 22) { this.stepAcc = 0; this.game.audio.play('heavyStep', this.pos); }
    }
    this.seen = seen;
    const near = clamp(1 - dist / 34, 0, 1);
    const aware = this.state === 'chase' ? 1 : this.state === 'search' || this.state === 'investigate' ? 0.75 : 0.45;
    this.danger = near * (seen ? 0.8 : 1) * aware;
    this.eyeGlow(seen ? 1.2 : 0.8);
    this.droneLoop();
  }

  // Close in while unseen; at the cabin it stands at the window, at the fire it waits at the light's edge.
  doChase(dt, ctx) {
    const p = ctx.player.pos;
    const dist = this.distTo(p);
    const belief = this.believedPlayer(ctx);
    const tgt = ctx.hidden ? { x: this.pos.x, z: this.pos.z, tag: 'lost', guarded: true } : this.chaseTarget(ctx, true, belief);
    const base = (1.4 + 2.4 * ctx.darkness) * this.speedMul;
    const speed = base * (dist > 24 ? 2.0 : 1) * (this.unseen > 3 ? 1.25 : 1);
    const moved = this.navTo(tgt.x, tgt.z, speed, dt, ctx, { stop: tgt.tag === 'player' && !tgt.guarded ? 1.0 : 0, repathDist: 1.0, repath: 1.2 });
    this.faceTo(belief.x, belief.z, dt, 8);
    const sameSide = this.game.world.cabin.isInside(this.pos.x, this.pos.z) === ctx.inside;
    if (this.ai.canSee && dist < this.P.attackRange && sameSide && !ctx.hidden && !this.playerInSafe(ctx) && ctx.player.alive) {
      this.setState('attack');
      this.attackT = 0;
      this.hitDone = false;
      this.faceTo(p.x, p.z, 1, 100);
      this.rig.armL.root.rotation.x = -1.6;
      this.rig.armR.root.rotation.x = -1.6;
      this.rig.head.rotation.set(0.3, 0, 0);
    }
    return moved;
  }

  doAttack(dt, ctx) {
    this.attackT += dt;
    this.danger = 1;
    if (this.attackT > 0.18 && !this.hitDone) {
      this.hitDone = true;
      ctx.player.damage(42 * this.damageMul, 'watcher');
      ctx.player.addShake(1.0);
      this.game.audio.play('stinger', null, { variant: 'watcher' });
      this.game.ghosts.scare(this, 0.7);
    }
    if (this.attackT > 0.6) {
      this.hitDone = false;
      this.state = 'vanish';
      this.targetOpacity = 0;
    }
  }

  droneLoop() {
    // ominous drone grows as it closes in
    if (!['waiting', 'vanish', 'gone'].includes(this.state)) {
      if (!this.loop) this.loop = this.game.audio.loop('watcherDrone');
      this.loop?.set(this.pos, this.danger * this.danger * 0.9 * this.opacity);
    } else if (this.loop) {
      this.loop.set(this.pos, 0);
    }
  }

  eyeGlow(k) {
    this.model.eyeMats[0].emissiveIntensity = 9 * k;
    this.model.eyeMats[1].opacity = 0.55 * k * this.opacity;
  }
}
