import { bus } from '../core/EventBus.js';

// Cabin durability. Visual destruction is delegated to the Cabin model.
export class HouseSystem {
  constructor(game) { this.game = game; this.reset(100); }
  reset(max) {
    this.max = max;
    this.health = max;
    this.destroyed = false;
  }
  get frac() { return this.health / this.max; }
  damage(amount, point, parts = null) {
    if (this.destroyed) return;
    const g = this.game;
    this.health = Math.max(0, this.health - amount);
    const broken = g.world.cabin.breakNear(point, parts ?? 2 + Math.round(amount / 18), g.scene);
    const fx = g.fx;
    fx.dust.emit(26, {
      x: point.x, y: point.y, z: point.z, spread: [1.5, 0.8, 1.5], vy: 1, vSpread: [2, 1.4, 2],
      life: [1.5, 3.5], size: [0.8, 1.6], sizeEnd: 3, color: [0.34, 0.3, 0.27], alpha: 0.45, drag: 1.4,
    });
    fx.chips.emit(40, {
      x: point.x, y: point.y, z: point.z, spread: [1.2, 0.5, 1.2], vy: 3, vSpread: [3, 2, 3],
      life: [1, 2.2], size: [0.05, 0.14], color: [0.45, 0.32, 0.22], colorVar: 0.5, gravity: 10, drag: 0.3,
    });
    if (broken.some((b) => b.kind === 'glass')) {
      g.audio.play('glassBreak', point);
      fx.sparks.emit(20, { x: point.x, y: point.y, z: point.z, spread: [0.5, 0.4, 0.5], vSpread: [2.5, 2, 2.5], vy: 1, life: [0.4, 1], size: [0.03, 0.05], color: [0.8, 0.85, 0.9], gravity: 9 });
    }
    g.audio.play('houseHit', point);
    bus.emit('house:damaged', amount, this.health);
    if (this.health <= 0) {
      this.destroyed = true;
      bus.emit('house:destroyed');
    }
  }
}
