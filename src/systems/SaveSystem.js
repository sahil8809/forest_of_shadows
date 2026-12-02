// Progress + settings persistence (localStorage, with an in-memory fallback when storage is unavailable).
export const DEFAULT_SETTINGS = {
  sensitivity: 1, invertY: false, fov: 72, brightness: 1.0, quality: 'high',
  master: 0.8, sfx: 1, ambience: 0.8, music: 0.7, headBob: true, difficulty: 'normal', view: 'fp',
};

export class SaveSystem {
  constructor() {
    this.key = 'forest_of_shadows_v1';
    this.data = { unlocked: 1, best: {}, settings: { ...DEFAULT_SETTINGS }, lastLevel: 1, embers: 0, upgrades: {}, notes: [], checkpoint: null };
    try {
      const raw = localStorage.getItem(this.key);
      if (raw) {
        const d = JSON.parse(raw);
        this.data = { ...this.data, ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) } };
      }
    } catch (e) { /* storage unavailable: progress lasts for this session */ }
  }
  persist() {
    try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch (e) {}
  }
  get settings() { return this.data.settings; }
  setSettings(s) { this.data.settings = { ...this.data.settings, ...s }; this.persist(); }
  get unlocked() { return this.data.unlocked; }
  unlock(id) { this.data.unlocked = Math.max(this.data.unlocked, Math.min(7, id)); this.persist(); }
  setLast(id) { this.data.lastLevel = id; this.persist(); }
  best(id) { return this.data.best[id] || null; }
  recordWin(id, stats) {
    const prev = this.data.best[id];
    if (!prev || (stats.score ?? 0) > (prev.score ?? 0)) this.data.best[id] = { ...stats, stars: Math.max(stats.stars ?? 1, prev?.stars ?? 0), at: Date.now() };
    else prev.stars = Math.max(prev.stars ?? 1, stats.stars ?? 1);
    this.persist();
  }
  reset() {
    this.data.unlocked = 1;
    this.data.best = {};
    this.data.lastLevel = 1;
    this.data.embers = 0;
    this.data.upgrades = {};
    this.data.notes = [];
    this.data.checkpoint = null;
    this.persist();
  }
}
