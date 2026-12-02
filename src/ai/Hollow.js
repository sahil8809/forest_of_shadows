import * as THREE from 'three';
import { Ghost } from './Ghost.js';
import { buildHollow } from './GhostModels.js';
import { clamp, damp } from '../core/MathUtil.js';
import { bus } from '../core/EventBus.js';
import { PERSONALITY } from './Personalities.js';

// THE HOLLOW — final night boss. It walks to the bonfire to smother it with its hands.
// Only fire wounds it: strike it while your torch burns, let the bonfire scorch it,
// or drop a tree on its crown. It retreats after each smothering and returns.
export class Hollow extends Ghost {
  constructor(game, diff) {
    super(game, 'hollow', buildHollow(game.T), diff);
    this.maxHp = 100;
    this.hp = 100;
    this.faceHeight = 6.5;
    this.stepAcc = 0;
    this.attackCd = 0;
    this.phase = 0;
    // the boss doesn't hunt the player (it goes for the fire), but it uses the shared path-following
    this.initAI(PERSONALITY.watcher);
    this.noSense = true;
  }

  activate(delay) { this.state = 'waiting'; this.timer = delay; this.targetOpacity = 0; }

  get active() { return ['walk', 'retreat', 'wait2'].includes(this.state); }

  defeat() {
    if (this.state === 'dying' || this.state === 'gone') return;
    this.state = 'dying';
    this.targetOpacity = 0;
    const fx = this.game.fx;
    fx.mist.emit(80, { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, spread: [1.5, 3, 1.5], vy: 1.5, vSpread: [3, 2, 3], life: [2, 4], size: [1, 2], sizeEnd: 5, color: [0.06, 0.04, 0.04], alpha: 0.6, drag: 0.8, turb: 2 });
    this.game.audio.play('bossRoar', this.pos.clone().setY(this.pos.y + 6), { death: true });
    bus.emit('boss:defeated');
  }

  wound(n) {
    if (!this.active) return;
    this.hp = Math.max(0, this.hp - n);
    if (this.hp <= 0) this.defeat();
  }

  onAxeHit(player) {
    const p = this.pos.clone().setY(this.pos.y + 3);
    if (this.game.torch.lit) {
      this.wound(9 * (this.game.mods?.axePower ?? 1));
      this.game.audio.play('ghostShriek', p, { pitch: 0.45 });
      this.game.fx.sparks.emit(30, { x: player.pos.x + (this.pos.x - player.pos.x) * 0.5, y: player.pos.y + 1.4, z: player.pos.z + (this.pos.z - player.pos.z) * 0.5, spread: [0.3, 0.3, 0.3], vSpread: [3, 2, 3], life: [0.4, 1], size: [0.03, 0.06], color: [1, 0.5, 0.15], gravity: 4 });
      return this.hp <= 0 ? 'banished' : 'stagger';
    }
    this.game.audio.play('clang', p);
    bus.emit('boss:immune');
    return 'immune';
  }

  crushedBy(t) {
    if (!this.active) return false;
    const rx = this.pos.x - t.x, rz = this.pos.z - t.z;
    const along = rx * t.dir.x + rz * t.dir.z;
    const lat = Math.abs(rx * t.dir.z - rz * t.dir.x);
    return along > 0.4 && along < t.L + 1 && lat < 3.0;
  }

  walkableNear(x, z) { return this.game.nav?.nearestWalkable(x, z, 5) || { x, z }; }

  // A stuck boss just pushes on (it doesn't use the brain's states).
  onStuck() {}

  banish(cause) {
    if (cause === 'tree' && this.active) {
      this.wound(40);
      this.game.audio.play('bossRoar', this.pos.clone().setY(this.pos.y + 6));
      bus.emit('boss:crushed');
    }
  }

  update(dt, ctx) {
    this.fade(dt, this.state === 'dying' ? 0.8 : 1);
    const f = ctx.fire, p = ctx.player.pos;
    const fireDist = Math.hypot(this.pos.x - f.pos.x, this.pos.z - f.pos.z);
    const dist = this.distTo(p);
    this.attackCd -= dt;
    let moved = 0;
    switch (this.state) {
      case 'waiting':
        this.danger = 0;
        if (this.game.dayNight.progress > 0.3 && !ctx.dawn) {
          this.timer -= dt;
          if (this.timer <= 0) {
            const sp = this.spawnPoint(ctx, 40, 48, false);
            this.placeAt(sp.x, sp.z);
            this.state = 'walk';
            this.targetOpacity = 1;
            this.game.audio.play('bossRoar', this.pos.clone().setY(this.pos.y + 6));
            bus.emit('boss:spawn');
          }
        }
        break;
      case 'walk':
        if (ctx.dawn) { this.state = 'gone'; this.targetOpacity = 0; break; }
        moved = this.navTo(f.pos.x, f.pos.z, 1.15 * this.speedMul, dt, ctx, { respectFire: false, stop: 2.0, ignoreSalt: true, repath: 4 });
        this.faceHeading(dt, 2);
        if (f.lightR > 0 && fireDist < f.lightR) {
          this.wound(dt * 1.6 * f.intensity);
          if (Math.random() < dt * 10) this.game.fx.smoke.emit(1, { x: this.pos.x, y: this.pos.y + 3 + Math.random() * 3, z: this.pos.z, spread: [0.8, 0.5, 0.8], vy: 1.2, life: [1.5, 3], size: [0.6, 1], sizeEnd: 3, color: [0.1, 0.08, 0.07], alpha: 0.4 });
        }
        if (fireDist < 2.6 && !f.out) {
          this.game.bonfire.smother(999);
          this.game.audio.play('bossRoar', this.pos.clone().setY(this.pos.y + 6));
          bus.emit('boss:smother');
          this.state = 'retreat';
          const ax = this.pos.x - f.pos.x, az = this.pos.z - f.pos.z, al = Math.hypot(ax, az) || 1;
          this.retreatTo = this.walkableNear(f.pos.x + (ax / al) * 34, f.pos.z + (az / al) * 34);
          this.stateT = 0;
        } else if (fireDist < 2.6 && f.out) {
          this.state = 'retreat';
          this.retreatTo = this.walkableNear(f.pos.x + 30, f.pos.z - 20);
          this.stateT = 0;
        }
        break;
      case 'retreat':
        moved = this.navTo(this.retreatTo.x, this.retreatTo.z, 2.0 * this.speedMul, dt, ctx, { respectFire: false, ignoreSalt: true, repath: 4 });
        this.faceHeading(dt, 2);
        if (Math.hypot(this.pos.x - this.retreatTo.x, this.pos.z - this.retreatTo.z) < 1.5 || this.stateT > 45) { this.state = 'wait2'; this.timer = 26; }
        break;
      case 'wait2':
        this.faceTo(f.pos.x, f.pos.z, dt, 2);
        this.timer -= dt;
        if (this.timer <= 0 && !ctx.dawn) { this.state = 'walk'; this.game.audio.play('bossRoar', this.pos.clone().setY(this.pos.y + 6)); }
        if (ctx.dawn) { this.state = 'gone'; this.targetOpacity = 0; }
        break;
      case 'dying':
        if (this.opacity < 0.02) this.state = 'gone';
        break;
      default:
    }
    // swipe at the player when close
    if (this.active && dist < 3.6 && this.attackCd <= 0 && ctx.player.alive && !ctx.hidden) {
      this.attackCd = 2.4;
      ctx.player.damage(24 * this.damageMul, 'hollow');
      const kx = p.x - this.pos.x, kz = p.z - this.pos.z, kl = Math.hypot(kx, kz) || 1;
      ctx.player.vel.x += (kx / kl) * 9;
      ctx.player.vel.z += (kz / kl) * 9;
      ctx.player.vel.y = 3;
      ctx.player.addShake(1.2);
      this.game.audio.play('bossSwipe', this.pos.clone().setY(this.pos.y + 3));
    }
    // heavy steps that shake the ground
    this.stepAcc += moved;
    if (this.stepAcc > 1.7) {
      this.stepAcc = 0;
      this.game.audio.play('bossStep', this.pos);
      ctx.player.addShake(clamp(0.5 - dist / 60, 0, 0.5));
    }
    this.danger = this.active ? clamp(1.1 - dist / 32, 0.35, 1) : 0;
    // slow lumbering animation
    this.phase += moved * 1.4;
    const r = this.rig;
    r.legL.root.rotation.x = Math.sin(this.phase) * 0.35;
    r.legR.root.rotation.x = -Math.sin(this.phase) * 0.35;
    r.armL.root.rotation.x = -0.3 - Math.sin(this.phase) * 0.25;
    r.armR.root.rotation.x = -0.3 + Math.sin(this.phase) * 0.25;
    r.head.rotation.z = Math.sin(ctx.time * 0.7) * 0.12;
    this.model.eyeMats[1].opacity = 0.6 * this.opacity;
  }
}
