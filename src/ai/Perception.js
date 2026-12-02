import { clamp } from '../core/MathUtil.js';

// Monster senses.
//
// Sight: a vision cone (personality fov), full range ahead, reduced range in the periphery and almost none
// behind. Range is scaled by how visible the player is: darkness hides you, firelight or a torch makes you
// a beacon, crouching makes you smaller, sprinting makes you obvious. Trunks and walls block line of sight.
// A player hiding under the bed cannot be seen at all.
//
// Hearing: every noise has a loudness radius; a monster hears it if it is within radius × its hearing.
// Walls muffle sound between the cabin's inside and outside.
export class Perception {
  constructor(game) {
    this.game = game;
  }

  // Posture factor of the player right now (computed once per frame by the director).
  posture(ctx) {
    if (ctx.hidden || !ctx.player.alive) return 0;
    if (ctx.crouch) return 0.55;
    if (ctx.sprinting) return 1.25;
    return ctx.moving ? 1 : 0.8;
  }

  // 0 = not seen, otherwise 0..1 strength (1 = close and in plain view).
  sight(m, ctx) {
    const P = m.P;
    if (!ctx.posture) return 0;
    const p = ctx.player.pos;
    const dx = p.x - m.pos.x, dz = p.z - m.pos.z;
    const d = Math.hypot(dx, dz);
    // firelight or a torch makes you a beacon; otherwise darkness hides you (less from night-sighted monsters)
    const light = ctx.playerLit ? 1.25 : 1 - ctx.darkness * P.darkSight;
    const range = P.sight * light * ctx.posture;
    if (d > range) return 0;
    const fx = Math.sin(m.group.rotation.y), fz = Math.cos(m.group.rotation.y);
    const cos = (dx * fx + dz * fz) / (d || 1);
    const half = Math.cos(((P.fov / 2) * Math.PI) / 180);
    let r = range;
    if (cos < half) r *= cos > -0.25 ? P.periph : 0.1; // peripheral vision / behind
    if (d > Math.max(r, 1.6)) return 0;
    const nav = this.game.nav;
    if (nav && nav.rayBlocked(m.pos.x, m.pos.z, p.x, p.z, 'opaque')) return 0;
    return clamp(1 - d / Math.max(r, 1.6), 0.05, 1);
  }

  // 0 = not heard, otherwise 0..1 strength.
  hear(m, n, ctx) {
    const d = Math.hypot(n.x - m.pos.x, n.z - m.pos.z);
    let r = n.r * m.P.hearing;
    const cab = this.game.world.cabin;
    if (cab.isInside(m.pos.x, m.pos.z) !== cab.isInside(n.x, n.z)) r *= cab.doorOpen ? 0.8 : 0.5;
    if (d > r) return 0;
    return clamp(1 - d / r, 0.05, 1);
  }
}
