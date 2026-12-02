import { bus } from '../core/EventBus.js';

// Wood carried by the player.
export class Inventory {
  constructor() { this.reset(10); }
  reset(capacity, oil = 0, salt = 0) {
    this.wood = 0;
    this.oil = oil;
    this.salt = salt;
    this.capacity = capacity;
    bus.emit('inventory', this.wood, this.capacity);
  }
  get full() { return this.wood >= this.capacity; }
  add(n = 1) {
    const k = Math.min(n, this.capacity - this.wood);
    this.wood += k;
    bus.emit('inventory', this.wood, this.capacity);
    return k;
  }
  remove(n = 1) {
    const k = Math.min(n, this.wood);
    this.wood -= k;
    bus.emit('inventory', this.wood, this.capacity);
    return k;
  }
}
