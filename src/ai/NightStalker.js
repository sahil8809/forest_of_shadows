import * as THREE from 'three';
import { Ghost } from './Ghost.js';
import { buildStalker } from './GhostModels.js';
import { clamp, damp } from '../core/MathUtil.js';
import { bus } from '../core/EventBus.js';
import { PERSONALITY } from './Personalities.js';

// THE NIGHT STALKER — wakes with the darkness and circles the edge of the light.
// Sharp hearing, average eyes. Once it has noticed you it shadows you silently from 7–10 m, slipping out of
// sight when you turn around, and strikes when it gets an opening: your back turned, your hands busy
// (chopping, feeding the fire), your health low, or the fire dead. Hit and run, then back into the dark.
// Strong firelight burns it and drives it back. It besieges the cabin door and searches inside for you.
export class NightStalker extends Ghost {
  constructor(game, diff, extra = false) {
    super(game, 'stalker', buildStalker(game.T), diff);
    this.extra = extra;
    this.phase = Math.random() * 10;
    this.exposure = 0;
    this.attackCd = 0;
    this.lungeT = 0;
    this.orbitAng = Math.random() * Math.PI * 2;
    this.growlCd = 3;
    this.wake = diff.stalkerWake ?? 0.45;
    this.faceHeight = 1.9;
    this.hits = 0;
    this.raidT = 30 + Math.random() * 25;
    this.bangT = 0;
    this.bangs = 0;
    this.avoidsLight = true;
    this.initAI(PERSONALITY.stalker);
  }

  activate(delay) { this.state = 'dormant'; this.timer = delay; this.targetOpacity = 0; }

  banish(cause = 'tree') {
    if (this.state === 'dormant' || this.state === 'vanish' || this.state === 'gone') return;
    this.state = 'vanish';
    this.targetOpacity = 0;
    this.hits = 0;
    this.game.audio.play('ghostShriek', this.pos.clone().setY(this.pos.y + 1.2), { pitch: 1.3 });
    bus.emit('ghost:banished', this.type, cause);
  }

  // An axe blow staggers it and drives it off; three blows banish it for a while.
  onAxeHit(player) {
    this.hits++;
    const dx = this.pos.x - player.pos.x, dz = this.pos.z - player.pos.z, l = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / l) * 3.2;
    this.pos.z += (dz / l) * 3.2;
    this.game.world.resolve(this.pos, 0.35, { boundary: false });
    this.pos.y = this.game.world.height(this.pos.x, this.pos.z);
    const fx = this.game.fx;
    fx.mist.emit(24, { x: this.pos.x, y: this.pos.y + 1.2, z: this.pos.z, spread: [0.4, 0.4, 0.4], vy: 0.5, vSpread: [1.4, 0.6, 1.4], life: [0.8, 1.6], size: [0.4, 0.8], sizeEnd: 2.5, color: [0.08, 0.07, 0.07], alpha: 0.6, drag: 1.2 });
    if (this.hits >= 3) { this.banish('axe'); return 'banished'; }
    this.ai.awareness = 1.4;
    this.ai.lastKnown = { x: player.pos.x, z: player.pos.z, inside: this.game.world.cabin.isInside(player.pos.x, player.pos.z) };
    this.ai.lastSeenT = this.game.time;
    this.state = 'flee';
    this.timer = 2.2;
    this.targetOpacity = 0.75;
    this.lungeT = 0;
    this.attackCd = 1.5;
    this.game.audio.play('stalkerScreech', this.pos.clone().setY(this.pos.y + 1.2), { short: true });
    return 'stagger';
  }

  // Patrol: circle just outside the fire's light (raids the cabin from here).
  pickPatrolPoint(ctx) {
    const f = ctx.fire, nav = this.game.nav;
    const R = Math.max(f.lightR + 5, 14) + Math.random() * 6;
    for (let i = 0; i < 6; i++) {
      this.orbitAng += 0.5 + Math.random() * 0.5;
      const x = f.pos.x + Math.cos(this.orbitAng) * R, z = f.pos.z + Math.sin(this.orbitAng) * R;
      const w = nav ? nav.nearestWalkable(x, z, 3) : { x, z };
      if (w) return w;
    }
    return null;
  }

  onEnter(s, prev) {
    if (s === 'chase') {
      this.shadowSide = Math.random() < 0.5 ? -1 : 1;
      this.scaredThisHunt = false;
      if (prev !== 'attack') {
        bus.emit('ghost:detect', this.type);
        bus.emit('stalker:hunt');
      }
    }
    if (s === 'investigate' && Math.random() < 0.5) this.game.audio.play('stalkerGrowl', this.pos.clone().setY(this.pos.y + 1), { soft: true });
  }

  // Is there an opening to strike?
  opportunity(ctx, dist) {
    const p = ctx.player.pos;
    if (ctx.fire.out) return true; // no fire: it simply hunts
    if (dist > 9) return false;
    const tx = this.pos.x - p.x, tz = this.pos.z - p.z, tl = Math.hypot(tx, tz) || 1;
    const facing = (ctx.camFwd.x * tx + ctx.camFwd.z * tz) / tl; // 1 = player looks straight at it
    if (facing < -0.15) return true; // back turned
    if (ctx.busy) return true; // chopping / feeding the fire
    if (ctx.player.health < 35) return true;
    if (this.ai.chaseT > 26 * (1.4 - this.P.aggression)) return true; // patience runs out
    return false;
  }

  update(dt, ctx) {
    this.fade(dt, this.state === 'vanish' || this.state === 'flee' ? 2.5 : 1.5);
    const p = ctx.player.pos;
    const f = ctx.fire;
    const ai = this.ai;
    const dist = this.distTo(p);
    const fireDist = Math.hypot(this.pos.x - f.pos.x, this.pos.z - f.pos.z);
    const cab = this.game.world.cabin;
    let speed = 0;
    this.attackCd -= dt;
    this.growlCd -= dt;
    this.silent = false;
    const active = ctx.darkness > this.wake || f.out;
    if (ctx.dawn && !['dormant', 'vanish', 'gone'].includes(this.state)) { this.state = 'vanish'; this.targetOpacity = 0; }
    switch (this.state) {
      case 'dormant':
        this.danger = 0;
        this.timer -= dt;
        if (this.timer <= 0 && active && !ctx.dawn) {
          const sp = this.spawnPoint(ctx, 26, 36, false);
          this.placeAt(sp.x, sp.z);
          this.orbitAng = Math.atan2(this.pos.z - f.pos.z, this.pos.x - f.pos.x);
          ai.awareness = f.out ? 0.6 : 0;
          ai.lastKnown = null;
          this.state = 'idle';
          this.setState('patrol');
          this.targetOpacity = 1;
          bus.emit('ghost:spawn', this.type);
          this.game.audio.play('stalkerGrowl', this.pos.clone().setY(this.pos.y + 1));
        }
        break;
      case 'idle':
        this.doIdle(dt, ctx);
        this.danger = clamp(1 - dist / 30, 0, 1) * 0.3;
        break;
      case 'patrol': {
        if (!active && ctx.darkness < this.wake - 0.15) { this.state = 'vanish'; this.targetOpacity = 0; break; }
        speed = this.doPatrol(dt, ctx);
        if (this.growlCd < 0) { this.growlCd = 6 + Math.random() * 8; this.game.audio.play('stalkerGrowl', this.pos.clone().setY(this.pos.y + 1)); }
        // raid the cabin while the player is far away
        const cp = cab.group.position;
        const cabD = Math.hypot(p.x - cp.x, p.z - cp.z);
        this.raidT -= dt;
        if (this.raidT <= 0 && cabD > 22 && !ctx.inside && !this.game.house.destroyed) {
          const sides = [[-3.45, -1.0], [3.45, -0.6], [0.5, -3.95]];
          const sd = sides[Math.floor(Math.random() * sides.length)];
          const w = cab.world(sd[0], sd[1]);
          this.raidSpot = this.game.nav?.nearestWalkable(w.x, w.z, 1.5) || w;
          this.state = 'raid';
          this.claws = 0;
          this.bangT = 2;
          this.raidT = 50 + Math.random() * 30;
          bus.emit('stalker:raid');
          break;
        }
        // with the fire dead it doesn't need to notice you first
        if (f.out && !ctx.hidden) { ai.awareness = Math.max(ai.awareness, 1); ai.lastKnown = { x: p.x, z: p.z, inside: ctx.inside }; ai.lastSeenT = ctx.time; this.setState('chase'); }
        this.danger = clamp(1 - dist / 30, 0, 1) * 0.4;
        break;
      }
      case 'investigate':
        speed = this.doInvestigate(dt, ctx);
        this.danger = clamp(1 - dist / 30, 0, 1) * 0.55;
        break;
      case 'search':
        speed = this.doSearch(dt, ctx);
        if (Math.random() < dt * 0.35) this.game.audio.play('stalkerGrowl', this.pos.clone().setY(this.pos.y + 1));
        this.danger = cab.isInside(this.pos.x, this.pos.z) && ctx.inside ? 0.95 : clamp(1.1 - dist / 26, 0.35, 0.85);
        break;
      case 'return':
        // trapped in the cabin with the door shut? burst out
        if (cab.isInside(this.pos.x, this.pos.z) && !cab.doorOpen) { speed = this.doLeave(dt, ctx); break; }
        speed = this.doReturn(dt, ctx);
        this.danger = clamp(1 - dist / 30, 0, 1) * 0.4;
        break;
      case 'raid': {
        const rs = this.raidSpot;
        const moved = this.navTo(rs.x, rs.z, 4.2 * this.speedMul, dt, ctx, { avoidLight: true });
        speed = moved / dt;
        if (Math.hypot(this.pos.x - rs.x, this.pos.z - rs.z) < 1.2) {
          this.faceTo(cab.group.position.x, cab.group.position.z, dt, 5);
          this.bangT -= dt;
          if (this.bangT <= 0) {
            this.bangT = 1.6;
            this.claws++;
            const pt = new THREE.Vector3(rs.x, this.pos.y + 1.6, rs.z);
            this.game.house.damage(5 * this.damageMul, pt, 1);
            this.game.audio.play('cabinClaw', pt);
          }
        } else this.faceHeading(dt, 6);
        if (this.stateT > 40) this.claws = 4; // couldn't get there
        if (this.claws >= 4) { this.state = 'patrol'; this.setState('return'); }
        else if (ai.awareness >= 1 && ai.lastKnown) this.setState('chase');
        else if (dist < 10) { ai.awareness = 1; ai.lastKnown = { x: p.x, z: p.z, inside: ctx.inside }; ai.lastSeenT = ctx.time; this.setState('chase'); }
        this.danger = clamp(1 - dist / 30, 0, 1) * 0.5;
        break;
      }
      case 'chase':
        speed = this.doChase(dt, ctx, dist);
        break;
      case 'attack':
        speed = this.doAttack(dt, ctx, dist);
        break;
      case 'siege': {
        // the player shut themselves in: hammer at the door until it gives
        if (!ctx.inside || cab.doorOpen) { this.setState(cab.doorOpen ? 'chase' : 'search'); this.state === 'chase' && (this.ai.chaseT = 0); break; }
        this.faceTo(cab.doorCenter.x, cab.doorCenter.z, dt, 8);
        // it can't hear you any more: after a while it gives up and searches around the cabin
        if (ctx.time - Math.max(ai.lastHeardT, ai.lastSeenT) > 20 && this.stateT > 20) { ai.lastKnown = { x: p.x, z: p.z, inside: true }; this.setState('search'); break; }
        this.bangT -= dt;
        if (this.bangT <= 0) {
          this.bangT = 1.4;
          this.game.audio.play('doorBang', cab.doorCenter);
          this.game.noise.emit(cab.doorCenter.x, cab.doorCenter.z, 'houseHit', { fromPlayer: false, radius: 12 });
          ctx.player.addShake(0.25);
          if (cab.barricade > 0) {
            cab.setBarricade(Math.max(0, cab.barricade - 8 * this.damageMul));
            this.game.fx.chips.emit(10, { x: cab.doorCenter.x, y: cab.doorCenter.y, z: cab.doorCenter.z - 0.2, spread: [0.4, 0.4, 0.1], vSpread: [1.5, 1.5, 1.5], life: [0.6, 1.2], size: [0.04, 0.09], color: [0.6, 0.5, 0.4], gravity: 9 });
            if (cab.barricade <= 0) { this.game.audio.play('doorBurst', cab.doorCenter); cab.setDoor(true); bus.emit('door:burst'); }
          } else if (++this.bangs >= 2) {
            this.bangs = 0;
            this.game.audio.play('doorBurst', cab.doorCenter);
            cab.setDoor(true);
            bus.emit('door:burst');
          }
        }
        this.danger = 0.85;
        break;
      }
      case 'leave':
        speed = this.doLeave(dt, ctx);
        break;
      case 'flee': {
        this.timer -= dt;
        const ax = this.pos.x - f.pos.x, az = this.pos.z - f.pos.z, al = Math.hypot(ax, az) || 1;
        speed = 7 * this.speedMul;
        this.moveTo(this.pos.x + (ax / al) * 5, this.pos.z + (az / al) * 5, speed, dt, ctx, { respectFire: false });
        this.faceTo(this.pos.x + ax, this.pos.z + az, dt, 8);
        this.danger = 0.3;
        if (this.timer <= 0) {
          this.targetOpacity = 1;
          this.state = 'idle';
          this.setState(ai.awareness >= 0.6 && ai.lastKnown ? 'search' : 'return');
        }
        break;
      }
      case 'vanish':
        this.danger = damp(this.danger, 0, 3, dt);
        if (this.opacity < 0.02) {
          this.state = ctx.dawn ? 'gone' : 'dormant';
          this.timer = 10 + Math.random() * 10;
          ai.awareness = 0;
        }
        break;
      default:
        this.danger = 0;
    }

    // Light exposure: the bonfire's strong light burns the stalker.
    const torchBurn = ctx.torch.lit && dist < ctx.torch.radius * 0.8;
    const exposed = ['patrol', 'investigate', 'search', 'return', 'chase', 'attack', 'raid'].includes(this.state);
    if (exposed && ((f.lightR > 0 && fireDist < f.lightR) || torchBurn)) {
      this.exposure += dt * (torchBurn && !(fireDist < f.lightR) ? 1.25 : 1.5 + f.intensity * 2);
      this.setOpacity(Math.max(0.35, this.opacity - dt * 0.8));
      if (this.exposure > 0.7) {
        this.exposure = 0;
        this.state = 'flee';
        this.stateT = 0;
        this.timer = 3.5 + Math.random() * 2;
        this.targetOpacity = 0.6;
        this.game.audio.play('ghostShriek', this.pos.clone().setY(this.pos.y + 1.2), { pitch: 1.5 });
        bus.emit('stalker:burned');
      }
    } else {
      this.exposure = Math.max(0, this.exposure - dt);
    }

    // skittering limbs: footsteps you can place in 3D (it goes silent while shadowing you)
    this.stepAcc = (this.stepAcc || 0) + speed * dt;
    if (this.stepAcc > 1.3 && this.opacity > 0.3) { this.stepAcc = 0; if (!this.silent) this.game.audio.play('skitter', this.pos); }
    this.animate(dt, speed, ctx);
    if (!['dormant', 'vanish', 'gone', 'idle'].includes(this.state)) {
      const hot = this.state === 'attack' || (this.state === 'chase' && f.out) || this.state === 'siege';
      const vol = this.silent ? 0.12 : hot ? 0.8 : 0.35;
      if (!this.loop) this.loop = this.game.audio.loop('stalkerBreath');
      this.loop?.set(this.pos, vol * this.opacity, hot ? 1.6 : 1);
    } else if (this.loop) this.loop.set(this.pos, 0);
  }

  // Chase = silent shadowing: keep 7–10 m behind where it believes you are, out of your view.
  doChase(dt, ctx, dist) {
    const ai = this.ai, p = ctx.player.pos, f = ctx.fire, cab = this.game.world.cabin;
    const belief = this.believedPlayer(ctx);
    const tgt = this.chaseTarget(ctx, false, belief);
    // the player shut the door: besiege it
    if (tgt.tag === 'door' && !cab.doorOpen && Math.hypot(this.pos.x - tgt.x, this.pos.z - tgt.z) < 1.1) { this.setState('siege'); this.bangT = 0.6; this.danger = 0.85; return 0; }
    const meIn = cab.isInside(this.pos.x, this.pos.z);
    const fury = f.out ? 1.25 : 1;
    let speed, moved;
    const opportunity = ai.canSee && this.attackCd < 0 && !tgt.guarded && tgt.tag === 'player' && this.opportunity(ctx, dist);
    if (opportunity || f.out || ctx.inside || meIn || tgt.tag !== 'player') {
      // committed: rush in (through the door if needed)
      speed = (4.6 + ctx.darkness * 1.2) * this.speedMul * fury;
      moved = this.navTo(tgt.x, tgt.z, speed, dt, ctx, { stop: tgt.tag === 'player' && !tgt.guarded ? 1.1 : 0, repathDist: 0.8, repath: 1 });
      this.faceTo(belief.x, belief.z, dt, 9);
      if (opportunity && dist < 6 && dist > 1.5) this.startLunge(ctx);
      else if (ai.canSee && dist < 1.8 && this.attackCd < 0 && !tgt.guarded) this.startLunge(ctx);
      this.danger = clamp(1.15 - dist / 26, 0.55, 1);
      return moved / Math.max(dt, 1e-4);
    }
    // shadowing: hold a spot behind/beside the player, slip away from their gaze
    const seen = ai.canSee && this.isSeen(ctx);
    const fx = ctx.camFwd.x, fz = ctx.camFwd.z;
    let gx, gz;
    if (seen) {
      // break line of sight: dart to the nearest tree on the far side
      this.silent = false;
      const c = this.coverFrom(p);
      gx = c.x; gz = c.z;
      speed = 6 * this.speedMul;
    } else {
      this.silent = true;
      const R = 8;
      const sx = -fz * this.shadowSide, sz = fx * this.shadowSide;
      gx = belief.x - fx * R * 0.85 + sx * R * 0.5;
      gz = belief.z - fz * R * 0.85 + sz * R * 0.5;
      const w = this.game.nav?.nearestWalkable(gx, gz, 3);
      if (w) { gx = w.x; gz = w.z; }
      const off = Math.hypot(gx - this.pos.x, gz - this.pos.z);
      speed = Math.min(this.P.speed.investigate + 1.2, 1.5 + off * 0.6) * this.speedMul;
      if (Math.random() < dt * 0.12) this.shadowSide *= -1;
    }
    moved = this.navTo(gx, gz, speed, dt, ctx, { avoidLight: true, repathDist: 1.2, repath: 1.5 });
    this.faceTo(belief.x, belief.z, dt, 6);
    this.danger = clamp(1 - dist / 24, 0.35, 0.8);
    return moved / Math.max(dt, 1e-4);
  }

  coverFrom(p) {
    let best = null, bd = 1e9;
    for (const t of this.game.world.forest.trees) {
      if (t.state !== 'standing') continue;
      const dx = t.x - this.pos.x, dz = t.z - this.pos.z;
      if (Math.abs(dx) > 8 || Math.abs(dz) > 8) continue;
      const d = Math.hypot(dx, dz);
      if (d > 8) continue;
      const ux = t.x - p.x, uz = t.z - p.z, ul = Math.hypot(ux, uz) || 1;
      const cx = t.x + (ux / ul) * (t.rb + 0.9), cz = t.z + (uz / ul) * (t.rb + 0.9);
      const dd = Math.hypot(cx - this.pos.x, cz - this.pos.z) + (ul < 5 ? 10 : 0);
      if (dd < bd) { bd = dd; best = { x: cx, z: cz }; }
    }
    if (best) return best;
    const ax = this.pos.x - p.x, az = this.pos.z - p.z, al = Math.hypot(ax, az) || 1;
    return { x: this.pos.x + (ax / al) * 6, z: this.pos.z + (az / al) * 6 };
  }

  startLunge(ctx) {
    this.setState('attack');
    this.lungeT = 0;
    this.hitDone = false;
    this.game.audio.play('stalkerScreech', this.pos.clone().setY(this.pos.y + 1), { short: true });
  }

  // Attack: a fast lunge; one claw strike, then spring back and melt into the dark.
  doAttack(dt, ctx, dist) {
    const p = ctx.player.pos, cab = this.game.world.cabin;
    this.lungeT += dt;
    const tgt = this.chaseTarget(ctx, false, { x: p.x, z: p.z, inside: ctx.inside });
    const speed = 9.5 * this.speedMul;
    const moved = this.moveTo(tgt.x, tgt.z, speed, dt, ctx, { respectFire: true, stop: 1.0 });
    this.faceTo(p.x, p.z, dt, 12);
    this.danger = 1;
    const sameSide = cab.isInside(this.pos.x, this.pos.z) === ctx.inside;
    if (!this.hitDone && dist < 1.75 && sameSide && ctx.player.alive && !this.playerInSafe(ctx) && !ctx.hidden) {
      this.hitDone = true;
      this.attackCd = 1.3;
      ctx.player.damage(21 * this.damageMul, 'stalker');
      ctx.player.addShake(0.7);
      if (!this.scaredThisHunt) { this.scaredThisHunt = true; this.game.ghosts.scare(this, 0.55); }
      this.game.audio.play('claw', ctx.camera.position);
      this.game.noise.emit(this.pos.x, this.pos.z, 'claw', { fromPlayer: false });
      // hit and run: spring back
      const bx = this.pos.x - p.x, bz = this.pos.z - p.z, bl = Math.hypot(bx, bz) || 1;
      this.pos.x += (bx / bl) * 2.2;
      this.pos.z += (bz / bl) * 2.2;
      this.game.world.resolve(this.pos, 0.35, { boundary: false });
      this.ai.chaseT = 0;
      this.state = 'attack';
      this.setState('chase');
      this.attackCd = ctx.fire.out ? 1.3 : 4 + Math.random() * 3; // with a fire lit it retreats to stalk again
      return moved / Math.max(dt, 1e-4);
    }
    if (this.lungeT > 1.1 || ctx.hidden || this.playerInSafe(ctx)) { this.attackCd = 1.2; this.setState('chase'); }
    return moved / Math.max(dt, 1e-4);
  }

  // Get out of the cabin (bursting the door if it was shut behind it), then go back to patrolling.
  doLeave(dt, ctx) {
    const cab = this.game.world.cabin;
    const r = cab.routeOut(this.pos);
    if (!r) { this.state = 'leave'; this.setState('return'); return 0; }
    if (!cab.doorOpen && Math.hypot(this.pos.x - cab.doorCenter.x, this.pos.z - cab.doorCenter.z) < 1.4) {
      this.bangT -= dt;
      if (this.bangT <= 0) { this.bangT = 1.2; this.game.audio.play('doorBang', cab.doorCenter); if (++this.bangs >= 2) { this.bangs = 0; cab.setBarricade(0); cab.setDoor(true); this.game.audio.play('doorBurst', cab.doorCenter); bus.emit('door:burst'); } }
    }
    const moved = this.navTo(r.x, r.z, 3 * this.speedMul, dt, ctx, { respectFire: false });
    this.faceHeading(dt, 6);
    this.danger = 0.5;
    return moved / Math.max(dt, 1e-4);
  }

  animate(dt, speed, ctx) {
    const r = this.rig;
    this.phase += dt * (1.5 + speed * 1.6);
    const ph = this.phase;
    const amp = Math.min(1, 0.25 + speed / 6);
    r.limbs.forEach((l, i) => {
      const off = (i === 0 || i === 3) ? 0 : Math.PI;
      const s = Math.sin(ph + off);
      l.root.rotation.x = s * 0.55 * amp + (l.front ? -0.25 : 0.25);
      l.root.rotation.z = l.base.z - Math.max(0, Math.cos(ph + off)) * 0.25 * amp * l.side;
      l.knee.rotation.z = l.base.kz + Math.max(0, -s) * 0.3 * amp * l.side;
    });
    const bob = Math.abs(Math.sin(ph)) * 0.08 * amp;
    r.torso.position.y = 1.08 + bob;
    r.head.position.y = 1.42 + bob;
    // jittery head twitches
    if (Math.random() < dt * 2) this.twitch = (Math.random() - 0.5) * 0.9;
    this.twitch = damp(this.twitch || 0, 0, 3, dt);
    r.head.rotation.z = this.twitch + Math.sin(ph * 0.5) * 0.08;
    r.head.rotation.x = -0.2 + Math.sin(ctx.time * 1.7) * 0.05;
    r.tendrils.forEach((t, i) => { t.rotation.x = Math.sin(ctx.time * 2 + i) * 0.08; t.rotation.z = Math.cos(ctx.time * 1.6 + i * 2) * 0.08; });
  }
}
