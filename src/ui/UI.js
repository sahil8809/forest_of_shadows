import { LEVELS } from '../levels/levels.js';
import { NOTES } from '../levels/story.js';
import { UPGRADES } from '../systems/Progression.js';

const $ = (s) => document.querySelector(s);
const SCREENS = ['menu', 'levels', 'settings', 'howto', 'pause', 'gameover', 'victory', 'workbench', 'journal'];
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// DOM layer: menus, settings, level select, HUD, prompts, hints and end screens.
export class UI {
  constructor(game) {
    this.game = game;
    this.back = 'menu';
    this.cache = {};
    this.el = {
      hud: $('#hud'), clock: $('#clock'), clockSub: $('#clock-sub'), nightBar: $('#night-bar i'), nightDot: $('#night-bar b'),
      danger: $('#hud-danger'), dangerLabel: $('#danger-label'), eye: $('#eye-g'), noise: $('#noise-meter'), noiseBar: $('#noise-meter i'),
      objectives: $('#objectives'), tutorial: $('#tutorial'), hint: $('#hint'),
      crosshair: $('#crosshair'), prompt: $('#prompt'), toast: $('#toast'),
      health: $('.bar.health'), house: $('.bar.house'), stam: $('.bar.stam'), stamRow: $('.stam-row'),
      wood: $('.wood'), woodCount: $('#wood-count'), woodCap: $('#wood-cap'),
      fire: $('.fire'), fuel: $('.bar.fuel'), fuelPct: $('#fuel-pct'),
      levelCard: $('#level-card'), dmg: $('#damage-flash'), fade: $('#fade'), resume: $('#resume-hint'),
      hudRoman: $('#hud-level .roman'), hudName: $('#hud-level .lname'),
      score: $('#score'), popups: $('#popups'), torch: $('.torch-row'), torchBar: $('.bar.torch'), torchSec: $('#torch-sec'),
      mind: $('.bar.mind'), oil: $('#oil-count'), salt: $('#salt-count'), boss: $('#boss'), bossBar: $('.bar.bossbar'), reader: $('#reader'),
    };
    this.bindButtons();
    this.buildSettings();
  }

  // ---------- screens ----------
  show(id) {
    for (const s of SCREENS) $('#' + s).classList.toggle('hidden', s !== id);
    this.current = id;
  }
  hideScreens() { this.show(null); }

  bindButtons() {
    const g = this.game;
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      g.audio.init();
      g.audio.play('uiClick');
      const act = b.dataset.act;
      switch (act) {
        case 'continue': g.continueGame(); break;
        case 'checkpoint': g.startLevel(g.level.id, { fromCheckpoint: true }); break;
        case 'workbench': this.back = this.current === 'menu' ? 'menu' : this.current; this.showWorkbench(); break;
        case 'journal': this.back = 'menu'; this.showJournal(); break;
        case 'new': g.startLevel(1); break;
        case 'levels': this.showLevels(); break;
        case 'settings': this.back = this.current; this.syncSettings(); this.show('settings'); break;
        case 'howto': this.back = this.current; this.show('howto'); break;
        case 'back': { const to = ['pause', 'victory', 'gameover'].includes(this.back) ? this.back : 'menu'; if (to === 'menu') this.refreshMenu(); this.show(to); if (to === 'menu') this.back = 'menu'; break; }
        case 'resume': g.resume(); break;
        case 'restart': case 'retry': g.startLevel(g.level.id); break;
        case 'next': g.startLevel(Math.min(7, g.level.id + 1)); break;
        case 'quit': g.quitToMenu(); break;
      }
    });
    document.addEventListener('mouseover', (e) => {
      const b = e.target.closest('button');
      if (b && b !== this._hov) { this._hov = b; this.game.audio.play('uiHover'); }
    });
    $('#reset-progress').addEventListener('click', () => {
      const btn = $('#reset-progress');
      if (btn.dataset.confirm) {
        g.save.reset();
        btn.textContent = 'Progress reset';
        delete btn.dataset.confirm;
        this.refreshMenu();
      } else {
        btn.dataset.confirm = '1';
        btn.textContent = 'Click again to confirm';
        setTimeout(() => { if (btn.dataset.confirm) { delete btn.dataset.confirm; btn.textContent = 'Reset progress'; } }, 3000);
      }
    });
  }

  refreshMenu() {
    const s = this.game.save;
    const last = s.data.lastLevel || 1;
    const btn = $('#btn-continue');
    const has = s.unlocked > 1 || s.data.best[1];
    btn.classList.toggle('hidden', !has);
    const L = LEVELS[Math.min(last, 7) - 1];
    const cp = s.data.checkpoint;
    $('#continue-sub').textContent = cp ? `Night ${LEVELS[cp.level - 1].roman}, from ${cp.label}` : `Night ${L.roman}, ${L.name}`;
    if (cp) btn.classList.remove('hidden');
    $('#menu-embers').textContent = `${(s.data.embers || 0).toLocaleString('en-US')} embers`;
    $('#menu-notes').textContent = `${(s.data.notes || []).length} / ${NOTES.length}`;
  }

  showMenu() { this.refreshMenu(); this.show('menu'); this.hud(false); }

  showLevels() {
    const s = this.game.save;
    const grid = $('#level-grid');
    grid.innerHTML = LEVELS.map((L) => {
      const locked = L.id > s.unlocked;
      const best = s.best(L.id);
      return `<button class="lvl${locked ? ' locked' : ''}" data-level="${L.id}" ${locked ? 'aria-disabled="true"' : ''}>
        <span class="num">${L.roman}</span><span class="nm">${L.name}</span><span class="bl">${L.blurb}</span>
        <span class="best">${best ? `<span class="stars sm">${this.starsHTML(best.stars ?? 1)}</span> Best ${(best.score ?? 0).toLocaleString('en-US')}` : locked ? '' : 'Not yet survived'}</span></button>`;
    }).join('');
    grid.querySelectorAll('.lvl').forEach((b) => b.addEventListener('click', () => {
      if (b.classList.contains('locked')) return;
      this.game.audio.init();
      this.game.audio.play('uiClick');
      this.game.startLevel(+b.dataset.level);
    }));
    this.back = 'menu';
    this.show('levels');
  }

  // ---------- settings ----------
  buildSettings() {
    const g = this.game;
    const fmt = {
      sensitivity: (v) => (+v).toFixed(2), fov: (v) => `${v}°`, brightness: (v) => `${Math.round(v * 100)}%`,
      master: (v) => `${Math.round(v * 100)}`, sfx: (v) => `${Math.round(v * 100)}`, ambience: (v) => `${Math.round(v * 100)}`, music: (v) => `${Math.round(v * 100)}`,
    };
    for (const k of Object.keys(fmt)) {
      const inp = $('#s-' + k);
      inp.addEventListener('input', () => {
        $('#o-' + k).textContent = fmt[k](inp.value);
        this.paintRange(inp);
        g.applySettings({ [k]: +inp.value });
      });
    }
    this.fmt = fmt;
    $('#s-invertY').addEventListener('change', (e) => g.applySettings({ invertY: e.target.checked }));
    $('#s-difficulty').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      g.applySettings({ difficulty: b.dataset.v });
      this.syncSettings();
    }));
    $('#s-quality').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      g.save.data.qualityChosen = true;
      g.applySettings({ quality: b.dataset.v });
      this.syncSettings();
    }));
  }

  paintRange(inp) {
    const p = ((inp.value - inp.min) / (inp.max - inp.min)) * 100;
    inp.style.setProperty('--p', p + '%');
  }

  syncSettings() {
    const s = this.game.save.settings;
    for (const k of Object.keys(this.fmt)) {
      const inp = $('#s-' + k);
      inp.value = s[k];
      $('#o-' + k).textContent = this.fmt[k](s[k]);
      this.paintRange(inp);
    }
    $('#s-invertY').checked = !!s.invertY;
    $('#s-quality').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === s.quality));
    $('#s-difficulty').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === (s.difficulty || 'normal')));
  }

  // ---------- loading / fade ----------
  loading(p, text) {
    $('.ld-bar i').style.width = `${Math.round(p * 100)}%`;
    if (text) $('.ld-text').textContent = text;
  }
  loaded() { $('#loading').classList.add('done'); setTimeout(() => $('#loading').remove(), 1400); }
  fadeOut() { this.el.fade.classList.add('on'); }
  fadeIn() { this.el.fade.classList.remove('on'); }

  // ---------- HUD ----------
  hud(on) {
    this.el.hud.classList.toggle('hidden', !on);
    if (!on) { this.tutorial(null); this.prompt(null); this.el.resume.classList.add('hidden'); }
  }

  levelCard(L) {
    const c = this.el.levelCard;
    c.classList.add('hidden');
    void c.offsetWidth;
    c.querySelector('.lc-num').textContent = `Night ${L.roman}`;
    c.querySelector('.lc-name').textContent = L.name;
    c.querySelector('.lc-intro').textContent = L.intro;
    c.classList.remove('hidden');
    clearTimeout(this._cardT);
    this._cardT = setTimeout(() => c.classList.add('hidden'), 5200);
    this.el.hudRoman.textContent = L.roman;
    this.el.hudName.textContent = L.name;
    this.cache = {};
    this.clearHints();
    this.cardUntil = performance.now() + 5200;
  }

  setText(key, el, v) {
    if (this.cache[key] === v) return;
    this.cache[key] = v;
    el.textContent = v;
  }
  setWidth(key, bar, frac) {
    const v = Math.round(Math.max(0, Math.min(1, frac)) * 1000) / 10;
    if (this.cache[key] === v) return;
    this.cache[key] = v;
    bar.firstElementChild.style.width = v + '%';
  }
  setClass(key, el, cls, on) {
    const k = key + cls;
    if (this.cache[k] === on) return;
    this.cache[k] = on;
    el.classList.toggle(cls, on);
  }

  update(d) {
    const e = this.el;
    this.setText('clock', e.clock, d.clock);
    const p = d.progress * 100;
    if (Math.abs((this.cache.prog || 0) - p) > 0.2) {
      this.cache.prog = p;
      e.nightBar.style.width = p + '%';
      e.nightDot.style.left = p + '%';
    }
    const rem = Math.max(0, d.remaining);
    this.setText('rem', e.clockSub, rem > 1 ? `${fmtTime(rem)} until dawn` : 'Dawn');
    this.setWidth('hp', e.health, d.health / 100);
    this.setClass('hp', e.health, 'low', d.health < 30);
    this.setWidth('house', e.house, d.house);
    this.setClass('house', e.house, 'low', d.house < 0.3);
    this.setWidth('stam', e.stam, d.stamina / 100);
    this.setClass('stam', e.stamRow, 'full', d.stamina > 99);
    this.setText('wood', e.woodCount, String(d.wood));
    this.setText('cap', e.woodCap, `/ ${d.capacity}`);
    this.setClass('wood', e.wood, 'full', d.wood >= d.capacity);
    this.setWidth('fuel', e.fuel, d.fuel);
    this.setText('fuelpct', e.fuelPct, d.fireOut ? 'Out' : `${Math.round(d.fuel * 100)}%`);
    this.setClass('fire', e.fire, 'out', d.fireOut);
    this.setClass('fire', e.fire, 'low', !d.fireOut && d.fuel < 0.2);
    // danger eye
    // label follows what the monsters are actually doing (AI alert), with the old danger level as a fallback
    const dg = d.danger;
    const alert = d.alert || 'calm';
    const state = alert === 'hunted' ? 'hunted' : alert === 'searching' ? 'searching' : dg > 0.62 ? 'hunted' : dg > 0.3 ? 'uneasy' : 'calm';
    if (this.cache.dstate !== state) {
      this.cache.dstate = state;
      e.danger.className = state;
      e.dangerLabel.textContent = { hunted: 'Hunted', searching: 'Searching', uneasy: 'Uneasy', calm: 'Calm' }[state];
    }
    if (e.noise) {
      const nw = Math.round((d.noise || 0) * 100);
      if (this.cache.noise !== nw) { this.cache.noise = nw; e.noiseBar.style.width = nw + '%'; }
      this.setClass('crouch', e.noise, 'crouch', !!d.crouch);
    }
    const open = (0.15 + dg * 0.95).toFixed(2);
    if (this.cache.eye !== open) { this.cache.eye = open; e.eye.style.transform = `scaleY(${Math.min(1, open)})`; }
    // objectives
    const key = d.objectives.map((o) => o.text + o.prog + o.done + o.failed).join('|');
    if (this.cache.obj !== key) {
      this.cache.obj = key;
      e.objectives.innerHTML = d.objectives.map((o) => {
        const warn = (o.type === 'keepFire' && o.prog) || (o.type === 'house' && d.house * 100 < o.percent + 15);
        const cls = o.type === 'keepFire' || o.type === 'house' ? (warn ? 'warn' : '') : o.done ? 'done' : '';
        return `<li class="${cls}"><span>${o.text}</span><span class="pg">${o.prog}</span></li>`;
      }).join('');
    }
    this.setClass('ch', e.crosshair, 'tree', d.cross === 'tree' || d.cross === 'danger');
    this.setClass('ch', e.crosshair, 'log', d.cross === 'log');
    this.setClass('ch', e.crosshair, 'danger', d.cross === 'danger');
    e.dmg.style.opacity = d.hurt.toFixed(2);
    this.setText('score', e.score, d.score.toLocaleString('en-US'));
    this.setWidth('mind', e.mind, d.sanity / 100);
    this.setClass('mind', e.mind, 'low', d.sanity < 35);
    this.setText('oil', e.oil, String(d.oil));
    this.setText('salt', e.salt, String(d.salt));
    this.setClass('boss', e.boss, 'hidden', d.boss === null);
    if (d.boss !== null) this.setWidth('bossw', e.bossBar, d.boss);
    const lit = d.torch >= 0;
    this.setClass('torch', e.torch, 'hidden', !lit);
    if (lit) {
      this.setWidth('torchw', e.torchBar, d.torch);
      this.setText('torchs', e.torchSec, `${Math.ceil(d.torch * 80)}s`);
      this.setClass('torch', e.torch, 'low', d.torch < 0.15);
    }
  }

  popup(n, label) {
    const el = document.createElement('div');
    el.className = 'pop' + (n < 0 ? ' neg' : '');
    el.innerHTML = `<b>${n > 0 ? '+' : ''}${n}</b> ${label}`;
    this.el.popups.appendChild(el);
    while (this.el.popups.children.length > 4) this.el.popups.firstElementChild.remove();
    setTimeout(() => el.remove(), 1700);
  }

  showReader(note) {
    $('#note-kicker').textContent = `Journal page · Night ${LEVELS[note.night - 1].roman}`;
    $('#note-title').textContent = note.title;
    $('#note-text').innerHTML = note.text;
    this.el.reader.classList.remove('hidden');
  }
  hideReader() { this.el.reader.classList.add('hidden'); }

  showJournal() {
    const found = new Set(this.game.save.data.notes || []);
    $('#jr-count').textContent = `${found.size} / ${NOTES.length}`;
    $('#journal-list').innerHTML = NOTES.map((n) => found.has(n.id)
      ? `<article class="jn"><div class="nt">Night ${LEVELS[n.night - 1].roman}</div><h4>${n.title}</h4><p>${n.text}</p></article>`
      : `<article class="jn missing"><div class="nt">Night ${LEVELS[n.night - 1].roman}</div><h4>A page you have not found</h4><p>It is somewhere in the forest, near the trees.</p></article>`).join('');
    this.show('journal');
  }

  showWorkbench() {
    const s = this.game.save;
    const ups = s.data.upgrades || {};
    const bal = s.data.embers || 0;
    $('#wb-embers').textContent = bal.toLocaleString('en-US');
    $('#up-grid').innerHTML = UPGRADES.map((u) => {
      const lvl = ups[u.id] || 0;
      const max = lvl >= u.costs.length;
      const cost = max ? 0 : u.costs[lvl];
      return `<div class="up"><h4>${u.name}</h4><div class="pips">${u.costs.map((_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div><p>${u.desc}</p>
        <button class="buy" data-up="${u.id}" ${max || cost > bal ? 'disabled' : ''}>${max ? 'Fully upgraded' : `Upgrade · ${cost.toLocaleString('en-US')} embers`}</button></div>`;
    }).join('');
    $('#up-grid').querySelectorAll('.buy').forEach((b) => b.addEventListener('click', () => {
      this.game.audio.play('uiClick');
      if (this.game.buyUpgrade(b.dataset.up)) { this.game.audio.play('herb'); this.showWorkbench(); }
    }));
    this.show('workbench');
  }

  starsHTML(n) { return [1, 2, 3].map((i) => `<i class="${i <= n ? 'on' : ''}">★</i>`).join(''); }

  prompt(html, warn = false) {
    const p = this.el.prompt;
    if (!html) { if (!p.classList.contains('hidden')) p.classList.add('hidden'); this.cache.prompt = null; return; }
    if (this.cache.prompt !== html) { p.innerHTML = html; this.cache.prompt = html; }
    p.classList.toggle('warn', warn);
    p.classList.remove('hidden');
  }

  toast(text) {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.remove('on'), 1800);
  }

  // Hints queue up and wait for the level title card to clear, so text never overlaps.
  hint(html, dur = 7) {
    this.hintQ = this.hintQ || [];
    this.hintQ.push([html, dur]);
    this.pumpHints();
  }

  pumpHints() {
    if (this._hintBusy) return;
    const wait = Math.max(0, (this.cardUntil || 0) - performance.now());
    if (wait > 0) { clearTimeout(this._pumpT); this._pumpT = setTimeout(() => this.pumpHints(), wait + 60); return; }
    const next = this.hintQ?.shift();
    if (!next) return;
    const [html, dur] = next;
    const h = this.el.hint;
    h.innerHTML = html;
    h.classList.add('hidden');
    void h.offsetWidth;
    h.classList.remove('hidden');
    this._hintBusy = true;
    clearTimeout(this._hintT);
    this._hintT = setTimeout(() => { h.classList.add('hidden'); this._hintBusy = false; this.pumpHints(); }, (this.hintQ.length ? Math.min(dur, 4.5) : dur) * 1000);
  }

  clearHints() {
    this.hintQ = [];
    this._hintBusy = false;
    clearTimeout(this._hintT);
    clearTimeout(this._pumpT);
    this.el.hint.classList.add('hidden');
  }

  tutorial(html, step, total) {
    const t = this.el.tutorial;
    if (!html) { t.classList.add('hidden'); this.cache.tut = null; return; }
    if (this.cache.tut === html) return;
    this.cache.tut = html;
    t.querySelector('.tut-step').textContent = `Lesson ${step} of ${total}`;
    t.querySelector('.tut-text').innerHTML = html;
    t.classList.add('hidden');
    void t.offsetWidth;
    t.classList.remove('hidden');
  }

  resumeHint(on) { this.el.resume.classList.toggle('hidden', !on); }

  // ---------- end screens ----------
  statsHTML(s, extra = []) {
    const rows = [
      ['Time survived', fmtTime(s.time)], ['Trees felled', s.felled], ['Logs collected', s.collected], ['Logs burned', s.fed],
      ...extra,
    ];
    if (s.banished) rows.push(['Ghosts crushed', s.banished]);
    return rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  }

  showGameOver(L, cause, stats, embers = 0, hasCp = false) {
    $('#go-embers').textContent = embers ? `+${embers.toLocaleString('en-US')} embers for the workbench` : '';
    $('#btn-cp').classList.toggle('hidden', !hasCp);
    $('#btn-retry').classList.toggle('primary', !hasCp);
    $('#go-kicker').textContent = `Night ${L.roman} · ${L.name}`;
    $('#go-cause').textContent = cause;
    $('#go-stats').innerHTML = this.statsHTML(stats, [['Cabin', `${Math.round(this.game.house.frac * 100)}%`], ['Score', `${(stats.score ?? 0).toLocaleString('en-US')}`]]);
    this.hud(false);
    this.show('gameover');
  }

  showVictory(L, stats, embers = 0) {
    $('#v-embers').textContent = embers ? `+${embers.toLocaleString('en-US')} embers for the workbench` : '';
    $('#v-kicker').textContent = `Night ${L.roman} survived`;
    $('#v-text').textContent = L.id === 7
      ? 'The blood moon sets. The forest lets you go. You have survived every night.'
      : 'The sun climbs through the pines and the shadows retreat. For now.';
    $('#v-stats').innerHTML = this.statsHTML(stats, [['Cabin', `${Math.round(this.game.house.frac * 100)}%`], ['Health', `${Math.round(this.game.player.health)}`], ['Dawn bonus', `+${stats.bonus}`], ['Score', `<b>${stats.score.toLocaleString('en-US')}</b>`]]);
    $('#v-stars').innerHTML = this.starsHTML(stats.stars);
    $('#v-starhint').textContent = stats.stars >= 3 ? 'A perfect night.' : stats.stars === 2 ? 'Third star: keep the cabin above 80% and never let the fire go out.' : 'Next star: end the night with the cabin above 60%.';
    $('#btn-next').classList.toggle('hidden', L.id >= 7);
    this.hud(false);
    this.show('victory');
  }

  showPause(L) {
    $('#pause-sub').textContent = `Night ${L.roman} · ${L.name}`;
    this.back = 'pause';
    this.show('pause');
  }
}
