import { bus } from '../core/EventBus.js';

const TUTORIAL = [
  { text: 'Walk up to a tree and swing your axe with <b>Left Click</b>.', until: (s) => s.chops > 0 },
  { text: 'The arrow on the ground shows where the tree will fall: <b>away from you</b>. Red means it will hit your cabin, so circle the trunk to change it.', until: (s) => s.falls > 0 },
  { text: 'Stand clear. A falling tree that lands on you is <b>instant death</b>.', until: (s) => s.felled > 0 },
  { text: 'Pick up the logs with <b>E</b>.', until: (s) => s.collected >= 2 },
  { text: 'Return to the bonfire and press <b>F</b> to feed it.', until: (s) => s.fed > 0 },
  { text: 'Keep the fire burning until dawn. Watch the fuel meter, bottom right.', until: (s, t) => t > 9 },
];

// Objectives, statistics, tutorial flow and the win/lose rules for the current night.
export class LevelManager {
  constructor(game) {
    this.game = game;
    this.unsubs = [];
  }

  start(level) {
    this.stop();
    this.level = level;
    this.ended = false;
    this.stats = { chops: 0, falls: 0, felled: 0, collected: 0, fed: 0, notes: 0, bossDown: false, fireOutCur: 0, fireOutMax: 0, fireOutTotal: 0, time: 0, banished: 0, cabinHits: 0 };
    this.score = 0;
    this.timedHints = level.id === 2 ? [[22, 'torch', 'Press <b>T</b> at the bonfire to light a torch (1 log). It wards off the cold dark and some of what lives in it.']] : [];
    this.tutStep = level.tutorial ? 0 : -1;
    this.game.ui.tutorial(null);
    this.tutT = 0;
    this.seenHints = new Set();
    const on = (e, f) => this.unsubs.push(bus.on(e, f));
    on('tree:chop', () => this.stats.chops++);
    on('tree:fall', () => this.stats.falls++);
    on('tree:cut', () => { this.stats.felled++; this.add(20, 'Timber'); });
    on('ghost:hit', (type, res) => {
      if (res === 'stagger') this.add(30, 'Repelled');
      if (res === 'immune') this.hint('immune', 'The axe glances off it like stone. <b>Only your gaze holds the Watcher.</b>', 5);
    });
    on('event:glimpse', () => this.add(15, 'Glimpse'));
    on('event:closecall', () => this.add(40, 'Close call'));
    on('torch:lit', () => this.hint('torchlit', 'The torch keeps the cold dark off you, and the crawling thing hates its light.', 5));
    on('stalker:raid', () => this.hint('raid', 'Something is tearing at your cabin. Go back and drive it off!', 6));
    on('lurker:smother', () => this.hint('smother', 'Something crept up and smothered your fire while you were away.', 6));
    on('door:burst', () => this.hint('burst', 'The door gives way!', 3));
    on('sanity:low', () => this.hint('sanity', 'Your mind is slipping. <b>Firelight, the lit cabin and glowing herbs</b> will steady it. Not everything you see is real.', 7));
    on('boss:spawn', () => this.hint('boss', 'The Hollow walks toward your fire. <b>Only fire wounds it:</b> strike it while your torch burns, or drop a tree on it.', 9));
    on('boss:immune', () => this.hint('bossimm', 'Your axe does nothing. <b>Light a torch first.</b>', 4));
    on('boss:crushed', () => this.add(150, 'Tree on the Hollow'));
    on('boss:smother', () => this.hint('bosssm', 'It smothered the fire! Relight it before the dark takes everything.', 5));
    on('boss:defeated', () => { this.stats.bossDown = true; this.add(1000, 'The Hollow is banished'); });
    on('note', () => this.add(50, 'Journal page'));
    on('herb', () => this.add(10, 'Herbs'));
    on('checkpoint', (label) => this.game.ui.toast(`Progress saved · ${label}`));
    on('tree:landed', (t, hitCabin) => { if (hitCabin) { this.stats.cabinHits++; this.add(-50, 'Cabin hit'); this.hint('cabin', 'Your cabin was hit. Check the ground arrow before the last chop.'); } });
    on('ghost:banished', (type, cause) => {
      this.stats.banished++;
      if (cause === 'tree') { this.add(150, 'Crushed a ghost'); this.hint('banish', 'A falling tree drove it back into the dark.'); }
      else this.add(75, 'Banished');
    });
    on('fire:out', () => {
      if (this.level.darknessDrain) this.hint('fireout', 'The fire is out. Away from it, the cold dark will drain your health. Relight it with <b>F</b>.');
    });
    on('ghost:spawn', (type) => {
      if (type === 'watcher') this.hint('watcher', 'Something is watching from the trees. <b>It cannot move while you look at it.</b>');
      if (type === 'stalker') this.hint('stalker', 'Something crawls at the edge of the light. <b>Firelight burns it, and your axe can drive it off.</b>');
      if (type === 'lurker') this.hint('lurker', 'You are not alone. <b>Sounds may not come from where the danger is.</b> A torch or an axe will send it away.');
    });
    on('ghost:extra', () => this.hint('extra', 'The dark fire has drawn something else out of the forest.'));
    on('player:exhausted', () => this.hint('stamina', 'Out of breath. Stamina recovers when you stop sprinting.'));
  }

  stop() {
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }

  hint(key, html, dur = 7) {
    if (this.seenHints.has(key)) return;
    this.seenHints.add(key);
    this.game.ui.hint(html, dur);
  }

  onCollect() { this.stats.collected++; this.add(5); }
  onFeed(n) { this.stats.fed += n; this.add(10 * n, 'Fire fed'); }

  add(n, label) {
    if (this.ended) return;
    this.score = Math.max(0, this.score + n);
    if (label) this.game.ui.popup(n, label);
  }

  objectiveStatus() {
    const s = this.stats;
    return this.level.objectives.map((o) => {
      let cur = 0, done = false, failed = false, prog = '';
      if (o.type === 'fell') { cur = s.felled; done = cur >= o.count; prog = `${Math.min(cur, o.count)}/${o.count}`; }
      if (o.type === 'collect') { cur = s.collected; done = cur >= o.count; prog = `${Math.min(cur, o.count)}/${o.count}`; }
      if (o.type === 'feed') { cur = s.fed; done = cur >= o.count; prog = `${Math.min(cur, o.count)}/${o.count}`; }
      if (o.type === 'keepFire') {
        failed = s.fireOutCur > o.seconds;
        done = !failed;
        prog = this.game.bonfire.out ? `${Math.max(0, Math.ceil(o.seconds - s.fireOutCur))}s` : '';
      }
      if (o.type === 'boss') {
        done = !!s.bossDown;
        prog = this.game.ghosts.boss && !done ? `${Math.ceil(this.game.ghosts.boss.hp)}%` : '';
      }
      if (o.type === 'house') {
        const pct = this.game.house.frac * 100;
        failed = pct < o.percent;
        done = !failed;
        prog = `${Math.round(pct)}%`;
      }
      return { text: o.text, done, failed, prog, type: o.type, percent: o.percent };
    });
  }

  update(dt) {
    if (this.ended) return;
    const g = this.game;
    const s = this.stats;
    s.time += dt;
    for (const h of this.timedHints) if (!this.seenHints.has(h[1]) && s.time > h[0]) this.hint(h[1], h[2], 8);
    if (g.bonfire.out) {
      s.fireOutCur += dt;
      s.fireOutTotal += dt;
      s.fireOutMax = Math.max(s.fireOutMax, s.fireOutCur);
    } else s.fireOutCur = 0;

    if (this.tutStep >= 0 && this.tutStep < TUTORIAL.length) {
      this.tutT += dt;
      const step = TUTORIAL[this.tutStep];
      g.ui.tutorial(step.text, this.tutStep + 1, TUTORIAL.length);
      if (step.until(s, this.tutT)) { this.tutStep++; this.tutT = 0; if (this.tutStep >= TUTORIAL.length) g.ui.tutorial(null); }
    }

    const status = this.objectiveStatus();
    const fail = status.find((o) => o.failed);
    if (fail) {
      if (fail.type === 'keepFire') return this.end(false, 'darkness', 'The fire stayed dead too long. The dark came in.');
      if (fail.type === 'house') return this.end(false, 'house', 'Your cabin could not take any more.');
    }
    if (g.dayNight.done) {
      const allDone = status.every((o) => o.done);
      if (allDone) this.end(true);
      else if (status.find((o) => o.type === 'boss' && !o.done)) this.end(false, 'boss', 'Dawn came, but the Hollow still walks. It will be back.');
      else this.end(false, 'undone', 'Dawn came, but the work was left undone.');
    }
  }

  end(win, cause, msg) {
    if (this.ended) return;
    const s = this.stats;
    if (win) {
      const house = this.game.house.frac * 100;
      const bonus = 500 + Math.round(house * 3) + Math.round(this.game.player.health * 2) + (s.fireOutTotal < 1 ? 200 : 0);
      this.score += bonus;
      s.bonus = bonus;
      s.stars = 1 + (house >= 60 ? 1 : 0) + (house >= 80 && s.fireOutTotal < 1 ? 1 : 0);
    }
    s.score = this.score;
    this.ended = true;
    bus.emit(win ? 'level:won' : 'level:lost', { cause, msg, stats: this.stats });
  }
}
