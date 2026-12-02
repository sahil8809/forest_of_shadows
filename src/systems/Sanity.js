import * as THREE from 'three';
import { clamp } from '../core/MathUtil.js';
import { bus } from '../core/EventBus.js';

// Sanity: drained by darkness, nearby danger and staring at the Watcher; restored by light, the lit cabin and herbs.
// Below half the forest starts lying to you (fake figures, fake sounds, fake attacks). At zero your mind breaks and health drains.
export class Sanity {
  constructor(game) {
    this.game = game;
    this.reset(1);
  }

  reset(mult) {
    this.value = 100;
    this.mult = mult;
    this.hallT = 25;
    this.warned = false;
  }

  get insanity() { return clamp(1 - this.value / 100, 0, 1); }

  hit(n) { this.value = clamp(this.value - n * this.mult, 0, 100); }
  restore(n) { this.value = clamp(this.value + n, 0, 100); }

  update(dt, s) {
    let drain = 0, regen = 0;
    if (!s.inLight && !(s.inside && s.lampOn)) drain += 0.35 + 0.75 * s.darkness;
    if (s.danger > 0.45) drain += (s.danger - 0.45) * 3.5;
    if (s.watcherSeen) drain += 2.2;
    if (s.inLight) regen += 2.0;
    if (s.inside && s.lampOn) regen += 1.6;
    if (s.hidden) regen += 0.4;
    this.value = clamp(this.value + (regen - drain * this.mult) * dt, 0, 100);
    if (this.value < 40 && !this.warned) {
      this.warned = true;
      bus.emit('sanity:low');
    }
    if (this.value > 60) this.warned = false;
    // hallucinations
    if (this.value < 55 && !s.dawn && s.alive) {
      this.hallT -= dt * (1 + (55 - this.value) / 25);
      if (this.hallT <= 0) {
        this.hallT = 9 + Math.random() * 10;
        this.hallucinate(s.ctx);
      }
    }
  }

  hallucinate(ctx) {
    const g = this.game;
    const r = Math.random();
    if (this.value < 30 && r < 0.35) { g.events.start('fakeScare', ctx); return; }
    if (r < 0.65) { g.events.start('apparition', ctx, { fake: true }); return; }
    const p = ctx.player.pos;
    const a = Math.random() * Math.PI * 2, d = 4 + Math.random() * 8;
    const pos = new THREE.Vector3(p.x + Math.cos(a) * d, p.y + 1.4, p.z + Math.sin(a) * d);
    const k = ['whisper', 'footstepsFar', 'knock', 'giggle', 'stalkerGrowl'][Math.floor(Math.random() * 5)];
    g.audio.play(k, pos);
  }
}
