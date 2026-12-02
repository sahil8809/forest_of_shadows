// Mid-night checkpoints: a compact snapshot of the night that can be rebuilt after loading the level.
export function snapshot(g, label) {
  const p = g.player;
  return {
    level: g.level.id, label, elapsed: g.dayNight.elapsed,
    fuel: g.bonfire.fuel, wood: g.inventory.wood, oil: g.inventory.oil, salt: g.inventory.salt,
    health: p.health, sanity: g.sanity.value, pos: [p.pos.x, p.pos.y, p.pos.z], yaw: p.yaw,
    house: g.house.health, torch: { lit: g.torch.lit, time: g.torch.time },
    door: g.world.cabin.doorOpen, barricade: g.world.cabin.barricade,
    cut: g.world.forest.trees.filter((t) => t.state !== 'standing').map((t) => t.id),
    logs: g.wood.logs.map((l) => [l.mesh.position.x, l.mesh.position.z, l.mesh.rotation.y]),
    taken: [...g.pickupsTaken],
    stats: { ...g.levels.stats }, score: g.levels.score, tutStep: g.levels.tutStep, hints: [...g.levels.seenHints],
    boss: g.ghosts.boss ? { hp: g.ghosts.boss.hp, gone: g.ghosts.boss.state === 'gone' || g.ghosts.boss.state === 'dying' } : null,
  };
}

export function restore(g, s) {
  const p = g.player;
  g.dayNight.elapsed = s.elapsed;
  g.bonfire.fuel = s.fuel;
  g.bonfire.out = s.fuel <= 0;
  g.bonfire.intensity = s.fuel > 0 ? 0.8 : 0;
  g.inventory.wood = 0;
  g.inventory.add(s.wood);
  g.inventory.oil = s.oil;
  g.inventory.salt = s.salt;
  p.health = Math.max(30, s.health);
  g.sanity.value = Math.max(40, s.sanity);
  p.pos.set(...s.pos);
  p.yaw = s.yaw;
  g.house.health = s.house;
  g.torch.lit = s.torch.lit;
  g.torch.time = s.torch.time;
  g.world.cabin.setDoor(s.door);
  g.world.cabin.setBarricade(s.barricade);
  for (const t of g.world.forest.trees) {
    if (!s.cut.includes(t.id)) continue;
    t.state = 'cut';
    t.upper.visible = false;
  }
  for (const [x, z, a] of s.logs) {
    g.wood.spawn(x, z, a);
    const l = g.wood.logs[g.wood.logs.length - 1];
    l.mesh.position.y = l.gy;
    l.landed = true;
  }
  g.pickupsTaken = new Set(s.taken);
  for (const it of [...g.pickups.items]) if (g.pickupsTaken.has(it.id)) g.pickups.collect(it);
  Object.assign(g.levels.stats, s.stats);
  g.levels.score = s.score;
  g.levels.tutStep = s.tutStep;
  g.levels.seenHints = new Set(s.hints);
  if (s.boss && g.ghosts.boss) {
    g.ghosts.boss.hp = s.boss.hp;
    if (s.boss.gone) { g.ghosts.boss.state = 'gone'; g.ghosts.boss.setOpacity(0); g.levels.stats.bossDown = true; }
  }
}
