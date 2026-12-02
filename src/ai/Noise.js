// Noise events monsters can hear. Each event has a position and a loudness radius (metres at which
// a monster with normal hearing just notices it). Monsters query events newer than their last check,
// so a sound is heard once per monster and nothing is scanned twice.
export const LOUDNESS = {
  crouch: 2.5, walk: 7, sprint: 16, land: 9, jump: 5,
  chop: 18, treeCrash: 34, logPickup: 4, feed: 6, oil: 10, torch: 6,
  door: 10, doorSlam: 14, barricade: 16, salt: 3,
  houseHit: 26, glass: 22, claw: 12,
};

export class NoiseSystem {
  constructor() {
    this.events = [];
    this.time = 0;
    this.playerLevel = 0; // smoothed loudness of the player, for the HUD meter
  }

  reset() { this.events = []; this.time = 0; this.playerLevel = 0; }

  // fromPlayer: true when the player made it (monsters ignore each other's sounds)
  emit(x, z, kind, { radius = null, fromPlayer = true, inside = false, mul = 1 } = {}) {
    const r = (radius ?? LOUDNESS[kind] ?? 8) * mul;
    this.events.push({ x, z, r, kind, t: this.time, fromPlayer, inside });
    if (fromPlayer) this.playerLevel = Math.max(this.playerLevel, Math.min(1, r / 18));
  }

  update(dt) {
    this.time += dt;
    this.playerLevel = Math.max(0, this.playerLevel - dt * 0.6);
    // keep two seconds of history; monsters tick several times a second
    if (this.events.length && this.time - this.events[0].t > 2) this.events = this.events.filter((e) => this.time - e.t <= 2);
  }

  since(t) {
    const out = [];
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (e.t <= t) break;
      out.push(e);
    }
    return out;
  }
}
