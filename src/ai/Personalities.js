// Per-monster tuning for the shared AI brain.
//   sight      metres at which a lit, moving player is noticed straight ahead
//   fov        degrees of the vision cone; outside it only `periph` of the range applies
//   darkSight  0..1 how much darkness hides the player from it (0 = sees perfectly in the dark)
//   hearing    multiplier on every noise's loudness radius
//   gain       how quickly awareness builds; decay how quickly it fades
//   memory     seconds it keeps chasing the last known position after losing sight
//   searchTime seconds spent searching before giving up; leash = max seconds of a fruitless chase
//   aggression 0..1 willingness to commit to an attack
export const PERSONALITY = {
  watcher: {
    sight: 36, fov: 150, periph: 0.45, darkSight: 0.25, hearing: 0.6, gain: 0.85, decay: 0.08,
    memory: 12, searchTime: 20, leash: 60, aggression: 0.55, attackRange: 1.7,
    speed: { patrol: 1.6, investigate: 2.0, search: 1.8, return: 2.0 },
  },
  stalker: {
    sight: 24, fov: 120, periph: 0.35, darkSight: 0.45, hearing: 1.35, gain: 1.25, decay: 0.12,
    memory: 7, searchTime: 15, leash: 40, aggression: 0.85, attackRange: 1.7,
    speed: { patrol: 3.0, investigate: 3.8, search: 2.6, return: 3.2 },
  },
  lurker: {
    sight: 16, fov: 110, periph: 0.3, darkSight: 0.55, hearing: 1.7, gain: 0.9, decay: 0.16,
    memory: 5, searchTime: 11, leash: 30, aggression: 1.0, attackRange: 1.5,
    speed: { patrol: 7.5, investigate: 8.5, search: 6.5, return: 7.5 },
  },
};
