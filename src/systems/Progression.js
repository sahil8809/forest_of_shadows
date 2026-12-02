// Workbench upgrades (bought with embers between nights) and difficulty modes.

export const UPGRADES = [
  { id: 'axe', name: 'Sharpened axe', desc: 'Each chop bites deeper. Trees fall faster and blows land harder.', costs: [350, 800, 1500] },
  { id: 'back', name: "Woodsman's back", desc: 'Carry 2 more logs per level.', costs: [300, 700, 1300] },
  { id: 'pit', name: 'Stone fire pit', desc: 'The bonfire burns 12% slower per level.', costs: [400, 900, 1600] },
  { id: 'roof', name: 'Reinforced roof', desc: '+25 cabin durability per level.', costs: [400, 1000] },
  { id: 'torch', name: 'Pitch-soaked torch', desc: 'Torches burn 30 seconds longer per level.', costs: [300, 800] },
  { id: 'lungs', name: 'Iron lungs', desc: 'Sprinting costs 25% less breath per level.', costs: [250, 700] },
  { id: 'mind', name: 'Steady mind', desc: 'Lose your sanity 20% slower per level.', costs: [400, 1000] },
  { id: 'salt', name: 'Salt pouch', desc: 'Start each night with an extra handful of salt.', costs: [350, 900] },
  { id: 'oil', name: 'Oil flask', desc: 'Start each night with a flask of oil.', costs: [300, 800] },
];

export const DIFFICULTY = {
  easy: { label: 'Easy', ghostSpeed: 0.85, ghostDamage: 0.65, burn: 0.8, drain: 0.6, sanity: 0.7, embers: 0.7 },
  normal: { label: 'Normal', ghostSpeed: 1, ghostDamage: 1, burn: 1, drain: 1, sanity: 1, embers: 1 },
  nightmare: { label: 'Nightmare', ghostSpeed: 1.2, ghostDamage: 1.4, burn: 1.2, drain: 1.3, sanity: 1.35, embers: 1.5 },
};

// Returns an effective copy of a level with difficulty and upgrades applied, plus player-side modifiers.
export function effectiveLevel(L, upgrades = {}, difficulty = 'normal') {
  const u = (id) => upgrades[id] || 0;
  const D = DIFFICULTY[difficulty] || DIFFICULTY.normal;
  const out = JSON.parse(JSON.stringify(L));
  out.base = L;
  out.capacity = L.capacity + 2 * u('back');
  out.fire.burnRate = L.fire.burnRate * (1 - 0.12 * u('pit')) * D.burn;
  out.house = L.house + 25 * u('roof');
  out.darknessDrain = (L.darknessDrain || 0) * D.drain;
  out.difficulty = { ...(L.difficulty || {}) };
  out.difficulty.ghostSpeed = (out.difficulty.ghostSpeed ?? 1) * D.ghostSpeed;
  out.difficulty.ghostDamage = (out.difficulty.ghostDamage ?? 1) * D.ghostDamage;
  out.mods = {
    axePower: 1 + 0.45 * u('axe'),
    torchMax: 80 + 30 * u('torch'),
    staminaMul: 1 - 0.25 * u('lungs'),
    sanityMul: (1 - 0.2 * u('mind')) * D.sanity,
    startSalt: u('salt'),
    startOil: u('oil'),
    embers: D.embers,
    difficulty,
  };
  return out;
}
