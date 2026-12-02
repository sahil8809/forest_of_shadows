import * as THREE from 'three';
import { Ghost } from './Ghost.js';
import { buildLurker } from './GhostModels.js';
import { clamp, damp, lerp } from '../core/MathUtil.js';
import { bus } from '../core/EventBus.js';
import { PERSONALITY } from './Personalities.js';

// THE LURKER — hides in darkness behind trees and moves only in quick dashes from trunk to trunk while
// unseen. Short-sighted (it has to lean out and peek to see past its tree) but with the sharpest ears.
// It drifts toward noises, creeps in on you once it knows where you are, throws sounds to distract you,
// and ambushes when you are close, unaware (back turned) and outside any light. After striking it melts
// back into the forest. It also sneaks to the bonfire and smothers it while you are far away.
export class Lurker extends Ghost {
  constructor(game, diff) {
    super(game, 'lurker', buildLurker(game.T), diff);
    this.tree = null;
    this.peek = 0;
    this.peekTarget = 0;
    this.peekSide = 1;
    this.moveT = 4;
    this.peekT = 3;
    this.distractT = 6;
    this.spot = new THREE.Vector3();
    this.phase = 0;
    this.faceHeight = 1.95;
    this.smotherCd = 45 + Math.random() * 30;
    this.dashing = false;
    this.avoidsLight = true;
    this.initAI(PERSONALITY.lurker);
  }

  activate(delay) { this.state = 'away'; this.timer = delay; this.targetOpacity = 0; }

  banish(cause = 'tree') {
    if (['away', 'vanish', 'gone'].includes(this.state)) return;
    this.vanish(true);
    this.timer = 18 + Math.random() * 10;
    bus.emit('ghost:banished', this.type, cause);
  }

  onAxeHit() {
    this.banish('axe');
    return 'banished';
  }

  vanish(shriek = false) {
    this.state = 'vanish';
    this.targetOpacity = 0;
    this.dashing = false;
    this.peekTarget = 0;
    const fx = this.game.fx;
    fx.mist.emit(30, { x: this.pos.x, y: this.pos.y + 1.2, z: this.pos.z, spread: [0.3, 0.8, 0.3], vy: 0.6, vSpread: [1, 0.5, 1], life: [1, 2.5], size: [0.5, 1], sizeEnd: 3, color: [0.75, 0.78, 0.82], alpha: 0.35, drag: 1, turb: 1 });
    this.game.audio.play(shriek ? 'ghostShriek' : 'whisper', this.pos.clone().setY(this.pos.y + 1.7), { pitch: 1.8 });
  }

  // A standing tree between minD and maxD from `focus`, in the dark (away from the firelight).
  pickTree(ctx, minD, maxD, focus = null) {
    const p = focus || this.focus(ctx);
    const f = ctx.fire;
    const avoidR = f.out ? 0 : Math.max(f.safeR + 2, f.lightR * 0.75);
    const cands = [];
    for (const t of this.game.world.forest.trees) {
      if (t.state !== 'standing' || t === this.tree) continue;
      const dx = t.x - p.x, dz = t.z - p.z;
      if (Math.abs(dx) > maxD || Math.abs(dz) > maxD) continue;
      const d = Math.hypot(dx, dz);
      if (d < minD || d > maxD) continue;
      if (Math.hypot(t.x - f.pos.x, t.z - f.pos.z) < avoidR) continue;
      if (Math.hypot(t.x, t.z - 4) > 62) continue;
      // prefer trees not too far from where it is now (it moves in hops)
      const hop = Math.hypot(t.x - this.pos.x, t.z - this.pos.z);
      cands.push({ t, s: d * 0.6 + hop * 0.4 + Math.random() * 3 });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.s - b.s);
    return cands[Math.floor(Math.random() * Math.min(4, cands.length))].t;
  }

  // What it is hiding from / creeping toward: where it believes you are, the noise it heard, or the clearing.
  focus(ctx) {
    const ai = this.ai;
    if (this.state === 'chase' || this.state === 'attack') return this.believedPlayer(ctx);
    if (this.state === 'investigate' && ai.investigate) return ai.investigate;
    if (this.state === 'search' && ai.searchPts.length) return ai.searchPts[0];
    if (ai.lastKnown && ctx.time - ai.lastSeenT < 30) return ai.lastKnown;
    return ctx.fire.pos;
  }

  // Behind the tree as seen from the focus point; leaning out sideways while peeking.
  hideSpot(ctx, out, focus = null) {
    const t = this.tree, p = focus || this.focus(ctx);
    let dx = t.x - p.x, dz = t.z - p.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const lean = this.peek * 0.75 * this.peekSide;
    out.set(t.x + dx * (t.rb + 0.32) - dz * lean, 0, t.z + dz * (t.rb + 0.32) + dx * lean);
    out.y = this.game.world.height(out.x, out.z);
    return out;
  }

  onEnter(s) {
    if (s === 'chase') bus.emit('ghost:detect', this.type);
    if (s === 'investigate' || s === 'chase') this.moveT = Math.min(this.moveT, 0.8 + Math.random());
  }

  onStuck() {
    this.tree = null;
    this.dashing = false;
    this.ai.patrolPt = null;
    if (this.state === 'search') this.ai.searchPts.shift();
  }

  // Shared tree-hopping movement. Hides behind `this.tree` and dashes to the next one chosen by `next()`
  // whenever it is not being looked at. Returns the speed used this frame.
  hop(dt, ctx, next, dashSpeed, hold = [2.5, 5]) {
    const seen = this.isSeen(ctx);
    if (!this.tree || this.tree.state !== 'standing') { this.tree = next(); this.dashing = !!this.tree; if (!this.tree) return 0; }
    this.hideSpot(ctx, this.spot);
    if (this.dashing) {
      this.peekTarget = 0;
      const moved = this.navTo(this.spot.x, this.spot.z, dashSpeed * this.speedMul, dt, ctx, { avoidLight: true, repathDist: 0.8 });
      this.faceHeading(dt, 10);
      if (Math.random() < dt * 3) this.game.audio.play('rustle', this.pos);
      if (this.distTo(this.spot) < 0.45) { this.dashing = false; this.moveT = hold[0] + Math.random() * (hold[1] - hold[0]); }
      return moved / Math.max(dt, 1e-4);
    }
    // hiding
    this.pos.lerp(this.spot, Math.min(1, dt * 6));
    const f = this.focus(ctx);
    this.faceTo(f.x, f.z, dt, 5);
    this.moveT -= dt;
    this.peekT -= dt;
    const eager = this.state === 'chase' || this.state === 'investigate' || this.state === 'search';
    if (this.peekT <= 0 && this.peekTarget === 0) {
      this.peekTarget = 1;
      this.peekSide = Math.random() < 0.5 ? -1 : 1;
      this.peekT = 1.2 + Math.random() * 1.5;
    } else if (this.peekT <= 0) {
      this.peekTarget = 0;
      this.peekT = eager ? 0.6 + Math.random() * 1.2 : 3 + Math.random() * 4;
    }
    if (seen && this.peek > 0.3) {
      this.seenTime += dt;
      if (this.seenTime > 0.45) {
        this.peekTarget = 0;
        this.peekT = 4 + Math.random() * 3;
        this.seenTime = 0;
        this.game.audio.play('giggle', this.pos.clone().setY(this.pos.y + 1.8));
        bus.emit('lurker:seen');
      }
    }
    if (this.moveT <= 0 && !seen) {
      const n = next();
      if (n && n !== this.tree) { this.tree = n; this.dashing = true; this.peekTarget = 0; }
      this.moveT = hold[0] + Math.random() * (hold[1] - hold[0]);
    }
    return 0;
  }

  update(dt, ctx) {
    this.fade(dt, this.state === 'vanish' ? 3.5 : 2);
    const p = ctx.player.pos;
    const ai = this.ai;
    const dist = this.distTo(p);
    const toX = (this.pos.x - ctx.camera.position.x) / (dist || 1), toZ = (this.pos.z - ctx.camera.position.z) / (dist || 1);
    const facing = toX * ctx.camFwd.x + toZ * ctx.camFwd.z;
    let speed = 0;
    if (ctx.dawn && !['away', 'vanish', 'gone'].includes(this.state)) this.vanish();
    const P = this.P;
    if (this.state === 'patrol' || this.state === 'idle') this.smotherCd -= dt;
    switch (this.state) {
      case 'away':
        this.danger = 0;
        this.timer -= dt;
        if (this.timer <= 0 && ctx.nightness > 0.4 && !ctx.dawn) {
          // appears behind a tree at the edge of the clearing (not next to you: it doesn't know where you are)
          this.tree = this.pickTree(ctx, 18, 32, ctx.fire.pos);
          if (!this.tree || Math.hypot(this.tree.x - p.x, this.tree.z - p.z) < 14) { this.tree = null; this.timer = 3; break; }
          ai.awareness = 0; ai.lastKnown = null; ai.investigate = null;
          this.hideSpot(ctx, this.spot, ctx.fire.pos);
          this.placeAt(this.spot.x, this.spot.z);
          this.dashing = false;
          this.state = 'patrol';
          this.setState('idle');
          this.targetOpacity = 1;
          this.moveT = 3 + Math.random() * 3;
          bus.emit('ghost:spawn', this.type);
        }
        break;
      case 'idle':
        // waits behind its tree, watching the clearing
        speed = this.hop(dt, ctx, () => null, P.speed.patrol);
        if (this.stateT > 6 + Math.random() * 0.1) this.setState('patrol');
        this.ambient(dt, ctx, dist);
        break;
      case 'patrol':
        // tree to tree around the clearing, in the dark
        speed = this.hop(dt, ctx, () => this.pickTree(ctx, 14, 30, ctx.fire.pos), P.speed.patrol, [3, 6]);
        this.ambient(dt, ctx, dist);
        if (this.state !== 'patrol') break;
        if (this.maybeSmother(ctx)) break;
        break;
      case 'investigate': {
        const t = ai.investigate || ai.lastKnown;
        if (!t) { this.setState('return'); break; }
        const d = Math.hypot(t.x - this.pos.x, t.z - this.pos.z);
        if (d > 7 && this.stateT < 25) {
          speed = this.hop(dt, ctx, () => this.pickTree(ctx, Math.max(2, d - 10), Math.max(6, d - 3), t), P.speed.investigate, [1, 2.5]);
        } else {
          // close enough: watch the spot from cover
          speed = this.hop(dt, ctx, () => null, P.speed.investigate);
          ai.lookT += dt;
          if (ai.lookT > 4) { ai.investigate = null; this.setState(ai.awareness > 0.5 ? 'search' : 'return'); }
        }
        this.danger = clamp(1 - dist / 25, 0, 1) * 0.55;
        break;
      }
      case 'chase': {
        // creep in, tree by tree, until it is close and you aren't looking
        const b = this.believedPlayer(ctx);
        const bd = Math.hypot(b.x - this.pos.x, b.z - this.pos.z);
        speed = this.hop(dt, ctx, () => this.pickTree(ctx, Math.max(3, bd - 9), Math.max(6, bd - 2.5), b), P.speed.investigate, [0.8, 2.2]);
        this.danger = clamp(1 - dist / 25, 0, 1) * 0.7;
        const reach = 7.5 * (0.8 + ctx.darkness * 0.4);
        if (dist < reach && ai.canSee && facing < 0.25 && !ctx.inside && !ctx.hidden && !this.playerInSafe(ctx) && !ctx.torch.lit && ctx.player.alive) {
          this.dashing = false;
          this.peekTarget = 0;
          this.setState('attack');
          this.game.audio.play('lurkerRush', this.pos.clone().setY(this.pos.y + 1.5));
          break;
        }
        if (this.distractT <= 0) { this.distract(ctx); this.distractT = 6 + Math.random() * 7; }
        this.distractT -= dt;
        break;
      }
      case 'attack': {
        // the ambush
        speed = 10 * this.speedMul;
        if (this.playerInSafe(ctx) || ctx.torch.lit || ctx.hidden || this.stateT > 2.5) { this.vanish(); this.timer = 8 + Math.random() * 6; break; }
        this.moveTo(p.x, p.z, speed, dt, ctx, { stop: 1.0 });
        this.faceTo(p.x, p.z, dt, 14);
        this.danger = 1;
        if (dist < P.attackRange && ctx.player.alive) {
          ctx.player.damage(32 * this.damageMul, 'lurker');
          ctx.player.addShake(1.0);
          this.game.audio.play('stinger', null, { variant: 'lurker' });
          this.game.ghosts.scare(this, 0.6);
          this.vanish();
          this.timer = 16 + Math.random() * 10;
        }
        break;
      }
      case 'search':
        if (ai.searchPts.length) {
          const t = ai.searchPts[0];
          if (Math.hypot(t.x - this.pos.x, t.z - this.pos.z) > 6) {
            ai.searchT -= dt;
            if (ai.searchT <= 0) { ai.awareness = Math.min(ai.awareness, 0.3); this.setState('return'); break; }
            speed = this.hop(dt, ctx, () => this.pickTree(ctx, 1, 6, t), P.speed.search, [0.8, 2]);
            if (this.stateT > 1 && !this.dashing && this.moveT > 1.5) this.moveT = 1.5;
          } else {
            this.tree = null; this.dashing = false;
            speed = this.doSearch(dt, ctx);
          }
        } else speed = this.doSearch(dt, ctx);
        this.danger = clamp(1 - dist / 25, 0, 1) * 0.6;
        break;
      case 'return':
        this.tree = null;
        speed = this.doReturn(dt, ctx);
        if (this.state === 'patrol') { this.tree = this.pickTree(ctx, 14, 30, ctx.fire.pos); this.dashing = !!this.tree; }
        this.danger = clamp(1 - dist / 25, 0, 1) * 0.4;
        break;
      case 'smother': {
        const f = ctx.fire;
        speed = 7.5 * this.speedMul;
        this.navTo(f.pos.x, f.pos.z, speed, dt, ctx, { respectFire: false, stop: 1.5 });
        this.faceTo(f.pos.x, f.pos.z, dt, 8);
        if (dist < 8 || ctx.dawn || f.out) { this.vanish(); this.smotherCd = 40; break; }
        if (Math.hypot(this.pos.x - f.pos.x, this.pos.z - f.pos.z) < 1.9) {
          this.game.bonfire.smother(24);
          this.game.audio.play('smother', f.pos.clone().setY(f.pos.y + 0.8));
          bus.emit('lurker:smother');
          this.vanish();
          this.smotherCd = 70 + Math.random() * 30;
        }
        this.danger = 0.4;
        break;
      }
      case 'vanish':
        this.danger = damp(this.danger, 0, 3, dt);
        if (this.opacity < 0.02) {
          this.state = ctx.dawn ? 'gone' : 'away';
          if (!(this.timer > 0)) this.timer = 14 + Math.random() * 10;
          ai.awareness = 0;
          this.tree = null;
        }
        break;
      default:
        this.danger = 0;
    }
    this.peek = damp(this.peek, this.peekTarget, 5, dt);
    this.animate(dt, speed, ctx);
  }

  // Idle/patrol extras: distractions once it has an idea where you are, ambient danger.
  ambient(dt, ctx, dist) {
    this.distractT -= dt;
    if (this.distractT <= 0 && this.ai.awareness > 0.2) { this.distract(ctx); this.distractT = 9 + Math.random() * 9; }
    this.danger = clamp(1 - dist / 25, 0, 1) * 0.45;
  }

  // Sneak to the bonfire and smother it while you are far away.
  maybeSmother(ctx) {
    const p = ctx.player.pos;
    const fd = Math.hypot(p.x - ctx.fire.pos.x, p.z - ctx.fire.pos.z);
    if (this.smotherCd <= 0 && fd > 24 && !ctx.fire.out && this.game.level.id >= 5) {
      this.tree = null; this.dashing = false;
      this.state = 'smother';
      this.stateT = 0;
      this.ai.path = null;
      return true;
    }
    return false;
  }

  distract(ctx) {
    const p = ctx.player.pos;
    if (ctx.inside) {
      // knock on the cabin walls from outside
      const cab = this.game.world.cabin;
      const spots = [[-3.1, -1.5], [3.1, 0.5], [0, -3.6], [2.0, 2.6]];
      const s = spots[Math.floor(Math.random() * spots.length)];
      const w = cab.world(s[0], s[1]);
      this.game.audio.play(Math.random() < 0.6 ? 'knock' : 'giggle', new THREE.Vector3(w.x, cab.group.position.y + 1.6, w.z));
      return;
    }
    // sounds come from a direction away from where it actually is
    const away = Math.atan2(p.z - this.pos.z, p.x - this.pos.x) + (Math.random() - 0.5) * 2;
    const d = 8 + Math.random() * 8;
    const pos = new THREE.Vector3(p.x + Math.cos(away) * d, p.y + 1.2, p.z + Math.sin(away) * d);
    const kinds = ['knock', 'branchSnap', 'whisper', 'footstepsFar'];
    const k = kinds[Math.floor(Math.random() * kinds.length)];
    this.game.audio.play(k, pos);
    bus.emit('lurker:distract', k);
  }

  animate(dt, speed, ctx) {
    const r = this.rig;
    this.phase += dt * (1 + speed * 1.4);
    const run = Math.min(1, speed / 8);
    const s = Math.sin(this.phase);
    r.legL.root.rotation.x = 0.35 + s * 0.9 * run;
    r.legR.root.rotation.x = 0.35 - s * 0.9 * run;
    r.armL.root.rotation.x = -0.35 - s * 0.7 * run - (this.state === 'attack' ? 1.2 : 0);
    r.armR.root.rotation.x = -0.35 + s * 0.7 * run - (this.state === 'attack' ? 1.2 : 0);
    r.head.rotation.z = lerp(Math.sin(ctx.time * 0.7) * 0.15, this.peekSide * 0.9, this.peek);
    r.head.rotation.y = Math.sin(ctx.time * 0.5) * 0.1;
    r.torso.rotation.z = this.peekSide * this.peek * 0.35;
  }
}
