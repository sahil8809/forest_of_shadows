import { clamp, lerp, smoothstep } from '../core/MathUtil.js';

// Fully procedural Web Audio: 3D (HRTF) one-shots, ambience beds, ghost loops, adaptive tension music.
export class AudioManager {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.settings = { master: 0.8, sfx: 1, ambience: 0.8, music: 0.7 };
    this.danger = 0;
    this.timers = { animal: 8, creak: 15, heart: 0, crackle: 0, whisper: 20 };
    this.loops = new Set();
    this.level = 1;
  }

  init() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.amb = ctx.createGain();
    this.music = ctx.createGain();
    this.ui = ctx.createGain();
    this.sfx.connect(this.master);
    this.amb.connect(this.master);
    this.music.connect(this.master);
    this.ui.connect(this.master);
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(3.2, 2.6);
    const rv = ctx.createGain();
    rv.gain.value = 0.55;
    this.reverb.connect(rv).connect(this.master);
    this.white = this._noiseBuffer(false);
    this.brown = this._noiseBuffer(true);
    this.ready = true;
    this.setVolumes(this.settings);
    this._startBeds();
  }

  setVolumes(s) {
    this.settings = { ...this.settings, ...s };
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.master, t, 0.05);
    this.sfx.gain.setTargetAtTime(this.settings.sfx, t, 0.05);
    this.amb.gain.setTargetAtTime(this.settings.ambience, t, 0.05);
    this.music.gain.setTargetAtTime(this.settings.music, t, 0.05);
    this.ui.gain.setTargetAtTime(this.settings.sfx, t, 0.05);
  }

  // Duck the world while paused but keep UI sounds alive.
  duck(on) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const k = on ? 0 : 1;
    this.sfx.gain.setTargetAtTime(this.settings.sfx * k, t, 0.08);
    this.amb.gain.setTargetAtTime(this.settings.ambience * (on ? 0.25 : 1), t, 0.08);
    this.music.gain.setTargetAtTime(this.settings.music * k, t, 0.08);
  }

  // ---------- building blocks ----------
  _noiseBuffer(brown) {
    const len = this.ctx.sampleRate * 3;
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return b;
  }

  _impulse(sec, decay) {
    const rate = this.ctx.sampleRate, len = rate * sec;
    const b = this.ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return b;
  }

  _panner(pos, ref = 3) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = 1.1;
    p.maxDistance = 300;
    this._setPos(p, pos);
    return p;
  }

  _setPos(p, pos) {
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; }
    else p.setPosition(pos.x, pos.y, pos.z);
  }

  // Output chain for a one-shot. Returns the input gain node.
  _out(pos, { reverb = 0.25, bus = this.sfx, ref = 3 } = {}) {
    const g = this.ctx.createGain();
    let tail = g;
    if (pos) { const p = this._panner(pos, ref); g.connect(p); tail = p; }
    tail.connect(bus);
    if (reverb > 0) {
      const s = this.ctx.createGain();
      s.gain.value = reverb;
      tail.connect(s).connect(this.reverb);
    }
    return g;
  }

  _src(buf = this.white, loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = loop;
    return s;
  }

  _filter(type, f, q = 1) {
    const n = this.ctx.createBiquadFilter();
    n.type = type;
    n.frequency.value = f;
    n.Q.value = q;
    return n;
  }

  _env(param, t0, attack, peak, decay) {
    param.setValueAtTime(0.0001, t0);
    param.linearRampToValueAtTime(peak, t0 + attack);
    param.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  _noiseBurst(out, t0, { type = 'bandpass', f = 1000, q = 1, gain = 0.5, attack = 0.002, decay = 0.1, f2 = null, buf = this.white }) {
    const s = this._src(buf);
    const fl = this._filter(type, f, q);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + attack + decay);
    const g = this.ctx.createGain();
    this._env(g.gain, t0, attack, gain, decay);
    s.connect(fl).connect(g).connect(out);
    s.start(t0, Math.random() * 2);
    s.stop(t0 + attack + decay + 0.05);
  }

  _tone(out, t0, { type = 'sine', f = 200, f2 = null, gain = 0.5, attack = 0.005, decay = 0.2, glide = null, detune = 0 }) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    o.detune.value = detune;
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + (glide ?? attack + decay));
    const g = this.ctx.createGain();
    this._env(g.gain, t0, attack, gain, decay);
    o.connect(g).connect(out);
    o.start(t0);
    o.stop(t0 + attack + decay + 0.05);
    return o;
  }

  updateListener(cam) {
    if (!this.ready) return;
    const l = this.ctx.listener;
    const p = cam.position;
    const f = cam.getWorldDirection(this._v || (this._v = cam.position.clone()));
    if (l.positionX) {
      l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
      l.forwardX.value = f.x; l.forwardY.value = f.y; l.forwardZ.value = f.z;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
    this.listenerPos = p;
  }

  // ---------- one-shots ----------
  play(name, pos = null, o = {}) {
    if (!this.ready) return;
    const fn = this['_s_' + name];
    if (fn) {
      try { fn.call(this, pos, o, this.ctx.currentTime + 0.005); } catch (e) { console.warn('audio', name, e); }
    }
  }

  _s_axeHit(pos, o, t) {
    const out = this._out(pos, { reverb: 0.2, ref: 2 });
    const v = 0.9 + Math.random() * 0.2;
    this._tone(out, t, { f: 190 * v, f2: 80, gain: 0.9, attack: 0.002, decay: 0.2, glide: 0.1 });
    this._noiseBurst(out, t, { f: 1100 * v, q: 1.4, gain: 0.7, decay: 0.09 });
    this._noiseBurst(out, t, { type: 'highpass', f: 4000, gain: 0.25, decay: 0.025 });
    this._noiseBurst(out, t + 0.01, { type: 'lowpass', f: 400, gain: 0.5, decay: 0.12, buf: this.brown });
  }
  _s_axeWhoosh(pos, o, t) {
    const out = this._out(null, { reverb: 0 });
    this._noiseBurst(out, t, { f: 500, f2: 1800, q: 1.5, gain: 0.12, attack: 0.08, decay: 0.15 });
  }
  _s_treeCreak(pos, o, t) {
    const out = this._out(pos, { reverb: 0.35, ref: 6 });
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const dur = 2.2;
    const curve = new Float32Array(64);
    for (let i = 0; i < 64; i++) curve[i] = 55 + Math.random() * 35 + i * 0.6;
    osc.frequency.setValueCurveAtTime(curve, t, dur);
    const bp1 = this._filter('bandpass', 650, 7), bp2 = this._filter('bandpass', 1500, 9);
    const am = this.ctx.createGain();
    const grain = new Float32Array(128);
    for (let i = 0; i < 128; i++) grain[i] = Math.random() < 0.6 ? 0.2 + Math.random() * 0.8 : 0.02;
    am.gain.setValueCurveAtTime(grain, t, dur);
    const g = this.ctx.createGain();
    this._env(g.gain, t, 0.3, 0.55, dur - 0.3);
    osc.connect(bp1); osc.connect(bp2);
    bp1.connect(am); bp2.connect(am);
    am.connect(g).connect(out);
    osc.start(t); osc.stop(t + dur + 0.1);
    for (let i = 0; i < 7; i++) this._noiseBurst(out, t + 0.15 + Math.random() * 1.8, { type: 'highpass', f: 1500, gain: 0.3 + Math.random() * 0.4, decay: 0.03 + Math.random() * 0.05 });
    this._noiseBurst(out, t, { type: 'bandpass', f: 900, q: 0.8, gain: 0.6, decay: 0.15 });
  }
  _s_treeWhoosh(pos, o, t) {
    const out = this._out(pos, { reverb: 0.3, ref: 6 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 300, f2: 1600, gain: 0.5, attack: 0.6, decay: 0.6 });
    for (let i = 0; i < 10; i++) this._noiseBurst(out, t + Math.random() * 1.1, { type: 'highpass', f: 2500, gain: 0.12, decay: 0.04 });
  }
  _s_treeCrash(pos, o, t) {
    const out = this._out(pos, { reverb: 0.5, ref: 8 });
    const k = clamp((o.size || 10) / 12, 0.6, 1.3);
    this._tone(out, t, { f: 62 * (1.2 - k * 0.2), f2: 32, gain: 1.0 * k, attack: 0.005, decay: 1.2, glide: 0.6 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 2600, f2: 250, gain: 0.9 * k, attack: 0.01, decay: 1.9, buf: this.brown });
    this._noiseBurst(out, t, { type: 'bandpass', f: 700, q: 0.6, gain: 0.6, decay: 0.5 });
    for (let i = 0; i < 26; i++) this._noiseBurst(out, t + Math.random() * 1.3, { type: 'highpass', f: 2000 + Math.random() * 2000, gain: 0.15 + Math.random() * 0.3, decay: 0.02 + Math.random() * 0.05 });
  }
  _s_logThud(pos, o, t) {
    const out = this._out(pos, { reverb: 0.1, ref: 2 });
    this._tone(out, t, { f: 150, f2: 70, gain: 0.35, decay: 0.15, glide: 0.1 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 700, gain: 0.25, decay: 0.08 });
  }
  _s_footstep(pos, o, t) {
    const out = this._out(null, { reverb: 0.05, bus: this.sfx });
    const g = o.sprint ? 0.26 : o.soft ? 0.07 : 0.17;
    this._noiseBurst(out, t, { f: 500 + Math.random() * 500, q: 0.8, gain: g, decay: 0.08 });
    this._noiseBurst(out, t + 0.025, { type: 'highpass', f: 2200, gain: g * 0.4, decay: 0.05 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 200, gain: g * 0.9, decay: 0.07, buf: this.brown });
  }
  _s_land(pos, o, t) {
    const out = this._out(null, { reverb: 0.05 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 300, gain: 0.5, decay: 0.15, buf: this.brown });
    this._noiseBurst(out, t, { f: 700, gain: 0.25, decay: 0.1 });
  }
  _s_logPickup(pos, o, t) {
    const out = this._out(null, { reverb: 0.05 });
    this._tone(out, t, { f: 230, f2: 120, gain: 0.3, decay: 0.12, glide: 0.08 });
    this._tone(out, t + 0.09, { f: 200, f2: 110, gain: 0.22, decay: 0.12, glide: 0.08 });
    this._noiseBurst(out, t, { f: 1200, gain: 0.15, decay: 0.06 });
  }
  _s_fireAdd(pos, o, t) {
    const out = this._out(pos, { reverb: 0.15, ref: 3 });
    this._tone(out, t, { f: 160, f2: 90, gain: 0.3, decay: 0.15 });
    this._noiseBurst(out, t + 0.05, { type: 'lowpass', f: 400, f2: 2200, gain: 0.45, attack: 0.15, decay: 0.7, buf: this.brown });
    for (let i = 0; i < 14; i++) this._noiseBurst(out, t + 0.1 + Math.random() * 1.0, { type: 'highpass', f: 3000, gain: 0.1 + Math.random() * 0.25, decay: 0.015 });
  }
  _s_fireOut(pos, o, t) {
    const out = this._out(pos, { reverb: 0.3, ref: 4 });
    this._noiseBurst(out, t, { type: 'highpass', f: 2500, f2: 6000, gain: 0.35, attack: 0.05, decay: 2.2 });
    this._tone(out, t, { f: 90, f2: 40, gain: 0.4, decay: 2, glide: 2 });
  }
  _s_houseHit(pos, o, t) {
    const out = this._out(pos, { reverb: 0.45, ref: 6 });
    this._tone(out, t, { f: 80, f2: 38, gain: 0.9, decay: 0.9, glide: 0.4 });
    this._noiseBurst(out, t, { f: 850, q: 0.7, gain: 0.8, decay: 0.45 });
    for (let i = 0; i < 16; i++) this._noiseBurst(out, t + Math.random() * 0.8, { f: 1500 + Math.random() * 2500, q: 2, gain: 0.2 + Math.random() * 0.3, decay: 0.04 });
  }
  _s_glassBreak(pos, o, t) {
    const out = this._out(pos, { reverb: 0.4, ref: 4 });
    this._noiseBurst(out, t, { type: 'highpass', f: 3000, gain: 0.6, decay: 0.25 });
    for (let i = 0; i < 14; i++) this._tone(out, t + Math.random() * 0.5, { f: 2500 + Math.random() * 4500, gain: 0.06 + Math.random() * 0.08, decay: 0.15 + Math.random() * 0.2 });
  }
  _s_owl(pos, o, t) {
    const out = this._out(pos, { reverb: 0.6, bus: this.amb, ref: 20 });
    const hoot = (t0, d) => {
      const f = this._filter('lowpass', 900);
      f.connect(out);
      this._tone(f, t0, { f: 390, f2: 330, gain: 0.35, attack: 0.06, decay: d, glide: d });
    };
    hoot(t, 0.35); hoot(t + 0.6, 0.18); hoot(t + 0.85, 0.5);
  }
  _s_wolf(pos, o, t) {
    const out = this._out(pos, { reverb: 0.8, bus: this.amb, ref: 25 });
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, t);
    osc.frequency.linearRampToValueAtTime(520, t + 1.1);
    osc.frequency.linearRampToValueAtTime(480, t + 2.4);
    osc.frequency.linearRampToValueAtTime(300, t + 3.8);
    const vib = this.ctx.createOscillator();
    vib.frequency.value = 5.5;
    const vg = this.ctx.createGain();
    vg.gain.value = 7;
    vib.connect(vg).connect(osc.frequency);
    const lp = this._filter('lowpass', 1300, 2);
    const bp = this._filter('bandpass', 800, 1.2);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.6);
    g.gain.setValueAtTime(0.22, t + 2.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.9);
    osc.connect(lp).connect(bp).connect(g).connect(out);
    osc.start(t); vib.start(t);
    osc.stop(t + 4); vib.stop(t + 4);
  }
  _s_whisper(pos, o, t) {
    const out = this._out(pos, { reverb: 0.55, ref: 2.5 });
    const dur = 1.4 + Math.random() * 1.2;
    const pitch = o.pitch || 1;
    const formants = [[350, 900, 2500], [600, 1100, 2700], [300, 2200, 3000], [500, 1600, 2600]];
    const src = this._src();
    const hp = this._filter('highpass', 600);
    src.connect(hp);
    const sum = this.ctx.createGain();
    for (let k = 0; k < 3; k++) {
      const bp = this._filter('bandpass', formants[0][k] * pitch, 8);
      const steps = Math.floor(dur / 0.11);
      for (let i = 0; i < steps; i++) bp.frequency.setValueAtTime(formants[Math.floor(Math.random() * 4)][k] * pitch, t + i * 0.11);
      hp.connect(bp).connect(sum);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    for (let i = 0; i < dur / 0.16; i++) {
      const tt = t + i * 0.16;
      g.gain.linearRampToValueAtTime(Math.random() < 0.8 ? 0.35 + Math.random() * 0.35 : 0.02, tt + 0.05);
      g.gain.linearRampToValueAtTime(0.05, tt + 0.14);
    }
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    sum.connect(g).connect(out);
    src.start(t, Math.random()); src.stop(t + dur + 0.1);
  }
  _s_knock(pos, o, t) {
    const out = this._out(pos, { reverb: 0.5, ref: 4 });
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      this._tone(out, t + i * 0.2, { f: 320, f2: 140, gain: 0.6, decay: 0.08, glide: 0.05 });
      this._noiseBurst(out, t + i * 0.2, { f: 900, gain: 0.3, decay: 0.05 });
    }
  }
  _s_branchSnap(pos, o, t) {
    const out = this._out(pos, { reverb: 0.5, ref: 4 });
    this._noiseBurst(out, t, { type: 'highpass', f: 1800, gain: 0.9, decay: 0.05 });
    this._noiseBurst(out, t + 0.04, { type: 'highpass', f: 2500, gain: 0.4, decay: 0.03 });
    this._tone(out, t, { f: 120, f2: 60, gain: 0.3, decay: 0.1 });
  }
  _s_footstepsFar(pos, o, t) {
    const n = 4 + Math.floor(Math.random() * 4);
    const out = this._out(pos, { reverb: 0.5, ref: 3 });
    for (let i = 0; i < n; i++) {
      this._noiseBurst(out, t + i * 0.42, { f: 600, q: 0.8, gain: 0.35, decay: 0.09 });
      this._noiseBurst(out, t + i * 0.42, { type: 'lowpass', f: 220, gain: 0.35, decay: 0.08, buf: this.brown });
    }
  }
  _s_axeFlesh(pos, o, t) {
    const out = this._out(pos, { reverb: 0.25, ref: 2 });
    this._tone(out, t, { f: 120, f2: 50, gain: 0.8, decay: 0.2 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 900, gain: 0.6, decay: 0.15 });
    this._noiseBurst(out, t + 0.02, { f: 2400, q: 2, gain: 0.25, decay: 0.08 });
  }
  _s_clang(pos, o, t) {
    const out = this._out(pos, { reverb: 0.6, ref: 3 });
    for (const [f, g, d] of [[523, 0.3, 0.9], [1231, 0.22, 0.7], [1873, 0.16, 0.5], [2650, 0.12, 0.35], [3720, 0.08, 0.25]]) this._tone(out, t, { f, gain: g, attack: 0.001, decay: d });
    this._noiseBurst(out, t, { type: 'highpass', f: 3000, gain: 0.5, decay: 0.03 });
  }
  _s_gust(pos, o, t) {
    const out = this._out(null, { reverb: 0.3, bus: this.amb });
    const s = this._src(this.white);
    const bp = this._filter('bandpass', 200, 0.7);
    bp.frequency.setValueAtTime(200, t);
    bp.frequency.exponentialRampToValueAtTime(950, t + 1.4);
    bp.frequency.exponentialRampToValueAtTime(300, t + 3.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.7, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.8);
    const pan = this.ctx.createStereoPanner();
    pan.pan.setValueAtTime(-0.9, t);
    pan.pan.linearRampToValueAtTime(0.9, t + 3.5);
    s.connect(bp).connect(g).connect(pan).connect(out);
    s.start(t, Math.random()); s.stop(t + 4);
  }
  _s_crows(pos, o, t) {
    const out = this._out(pos, { reverb: 0.5, ref: 8 });
    for (let i = 0; i < 8; i++) {
      const tt = t + Math.random() * 1.6;
      const f0 = 600 + Math.random() * 250;
      const bp = this._filter('bandpass', 1300 + Math.random() * 400, 3);
      bp.connect(out);
      this._tone(bp, tt, { type: 'sawtooth', f: f0, f2: f0 * 0.7, gain: 0.5, attack: 0.01, decay: 0.2, glide: 0.18 });
    }
    for (let i = 0; i < 16; i++) this._noiseBurst(out, t + Math.random() * 1.2, { f: 1800, q: 1, gain: 0.08, decay: 0.05 });
  }
  _s_thunder(pos, o, t) {
    const out = this._out(null, { reverb: 0.9, bus: this.amb });
    const near = clamp(o.near ?? 1, 0.4, 1.6);
    this._noiseBurst(out, t, { type: 'highpass', f: 1500, gain: 0.35 * near, decay: 0.25 });
    this._noiseBurst(out, t + 0.05, { type: 'lowpass', f: 700, f2: 90, gain: 1.0 * near, attack: 0.05, decay: 4.2, buf: this.brown });
    this._tone(out, t + 0.05, { f: 45, f2: 28, gain: 0.7 * near, attack: 0.1, decay: 3.2 });
    for (let i = 0; i < 6; i++) this._noiseBurst(out, t + 0.3 + Math.random() * 2, { type: 'lowpass', f: 400, gain: 0.4 * near, attack: 0.05, decay: 0.6, buf: this.brown });
  }
  _s_torchLight(pos, o, t) {
    const out = this._out(null, { reverb: 0.15 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 300, f2: 2800, gain: 0.5, attack: 0.08, decay: 0.5, buf: this.brown });
    for (let i = 0; i < 10; i++) this._noiseBurst(out, t + 0.1 + Math.random() * 0.6, { type: 'highpass', f: 3500, gain: 0.15, decay: 0.012 });
  }
  _s_torchOut(pos, o, t) {
    const out = this._out(null, { reverb: 0.2 });
    this._noiseBurst(out, t, { type: 'highpass', f: 3000, f2: 7000, gain: 0.25, attack: 0.02, decay: 1.2 });
  }
  _s_footWood(pos, o, t) {
    const out = this._out(null, { reverb: 0.08 });
    const g = o.sprint ? 0.3 : o.soft ? 0.08 : 0.2;
    this._tone(out, t, { f: 140 + Math.random() * 30, f2: 90, gain: g, decay: 0.09 });
    this._noiseBurst(out, t, { f: 900, q: 2, gain: g * 0.5, decay: 0.05 });
    if (Math.random() < 0.3) this._tone(out, t + 0.04, { type: 'sawtooth', f: 300 + Math.random() * 200, f2: 220, gain: 0.03, decay: 0.15 });
  }
  _s_doorOpen(pos, o, t) {
    const out = this._out(pos, { reverb: 0.3, ref: 3 });
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const c = new Float32Array(32);
    for (let i = 0; i < 32; i++) c[i] = 180 + Math.sin(i * 0.5) * 60 + Math.random() * 30 + i * 4;
    osc.frequency.setValueCurveAtTime(c, t, 0.7);
    const bp = this._filter('bandpass', 1400, 8);
    const g = this.ctx.createGain();
    this._env(g.gain, t, 0.05, 0.18, 0.65);
    osc.connect(bp).connect(g).connect(out);
    osc.start(t); osc.stop(t + 0.8);
  }
  _s_doorClose(pos, o, t) {
    const out = this._out(pos, { reverb: 0.35, ref: 3 });
    this._tone(out, t, { f: 110, f2: 60, gain: 0.7, decay: 0.25 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 900, gain: 0.5, decay: 0.15 });
    this._noiseBurst(out, t + 0.02, { type: 'highpass', f: 3000, gain: 0.15, decay: 0.03 });
  }
  _s_doorBang(pos, o, t) {
    const out = this._out(pos, { reverb: 0.45, ref: 4 });
    this._tone(out, t, { f: 90, f2: 45, gain: 1.0, decay: 0.35 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 1200, gain: 0.8, decay: 0.25 });
    this._noiseBurst(out, t + 0.01, { f: 2200, q: 2, gain: 0.25, decay: 0.08 });
  }
  _s_doorBurst(pos, o, t) {
    this._s_doorBang(pos, o, t);
    const out = this._out(pos, { reverb: 0.5, ref: 4 });
    for (let i = 0; i < 18; i++) this._noiseBurst(out, t + Math.random() * 0.5, { f: 1200 + Math.random() * 2500, q: 2, gain: 0.25 + Math.random() * 0.3, decay: 0.05 });
  }
  _s_hammer(pos, o, t) {
    const out = this._out(pos, { reverb: 0.3, ref: 3 });
    for (let i = 0; i < 3; i++) {
      this._tone(out, t + i * 0.18, { f: 900, f2: 500, gain: 0.25, decay: 0.08 });
      this._noiseBurst(out, t + i * 0.18, { f: 2000, q: 3, gain: 0.3, decay: 0.04 });
      this._tone(out, t + i * 0.18, { f: 160, f2: 90, gain: 0.35, decay: 0.1 });
    }
  }
  _s_pageTurn(pos, o, t) {
    const out = this._out(null, { reverb: 0.05, bus: this.ui });
    this._noiseBurst(out, t, { type: 'highpass', f: 2500, f2: 5000, gain: 0.2, attack: 0.05, decay: 0.2 });
    this._noiseBurst(out, t + 0.12, { type: 'bandpass', f: 3000, gain: 0.12, decay: 0.15 });
  }
  _s_herb(pos, o, t) {
    const out = this._out(null, { reverb: 0.6, bus: this.ui });
    for (const [f, d] of [[880, 0], [1318.5, 0.08], [1760, 0.16]]) this._tone(out, t + d, { f, gain: 0.07, attack: 0.01, decay: 0.8 });
  }
  _s_oilPour(pos, o, t) {
    const out = this._out(pos, { reverb: 0.3, ref: 3 });
    for (let i = 0; i < 6; i++) this._tone(out, t + i * 0.09, { f: 300 + Math.random() * 120, f2: 180, gain: 0.15, decay: 0.07 });
    this._noiseBurst(out, t + 0.45, { type: 'lowpass', f: 300, f2: 3500, gain: 0.9, attack: 0.08, decay: 1.2, buf: this.brown });
  }
  _s_saltPour(pos, o, t) {
    const out = this._out(null, { reverb: 0.2 });
    this._noiseBurst(out, t, { type: 'highpass', f: 4000, gain: 0.2, attack: 0.2, decay: 1.0 });
    for (const [f, d] of [[660, 0.3], [990, 0.4]]) this._tone(out, t + d, { f, gain: 0.04, decay: 1.2 });
  }
  _s_smother(pos, o, t) {
    const out = this._out(pos, { reverb: 0.4, ref: 5 });
    this._noiseBurst(out, t, { type: 'highpass', f: 2000, f2: 6000, gain: 0.5, attack: 0.05, decay: 1.6 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 400, gain: 0.5, decay: 0.4, buf: this.brown });
  }
  _s_cabinClaw(pos, o, t) {
    const out = this._out(pos, { reverb: 0.4, ref: 5 });
    for (let i = 0; i < 4; i++) this._noiseBurst(out, t + i * 0.06, { f: 1800 + i * 400, f2: 900, q: 3, gain: 0.45, decay: 0.12 });
    this._tone(out, t, { f: 100, f2: 55, gain: 0.6, decay: 0.2 });
  }
  _s_bossRoar(pos, o, t) {
    const out = this._out(pos, { reverb: 0.9, ref: 14 });
    const dur = o.death ? 3.5 : 2.4;
    for (const f of [42, 55, 61.7, 82.4]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 1.3, t);
      osc.frequency.exponentialRampToValueAtTime(f * (o.death ? 0.5 : 0.85), t + dur);
      const lp = this._filter('lowpass', 500, 2);
      const g = this.ctx.createGain();
      this._env(g.gain, t, 0.25, 0.22, dur);
      osc.connect(lp).connect(g).connect(out);
      osc.start(t); osc.stop(t + dur + 0.3);
    }
    this._noiseBurst(out, t, { type: 'bandpass', f: 220, q: 1.5, gain: 1.2, attack: 0.2, decay: dur, buf: this.brown });
  }
  _s_bossStep(pos, o, t) {
    const out = this._out(pos, { reverb: 0.6, ref: 12 });
    this._tone(out, t, { f: 48, f2: 26, gain: 1.0, decay: 0.6 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 300, gain: 0.8, decay: 0.4, buf: this.brown });
    for (let i = 0; i < 5; i++) this._noiseBurst(out, t + 0.05 + Math.random() * 0.3, { type: 'highpass', f: 2500, gain: 0.12, decay: 0.03 });
  }
  _s_bossSwipe(pos, o, t) {
    const out = this._out(pos, { reverb: 0.4, ref: 6 });
    this._noiseBurst(out, t, { f: 400, f2: 2400, q: 1, gain: 0.8, attack: 0.08, decay: 0.3 });
    this._tone(out, t + 0.2, { f: 70, f2: 35, gain: 0.9, decay: 0.4 });
  }
  _s_breath(pos, o, t) {
    const out = this._out(null, { reverb: 0.02 });
    const inhale = o.inhale;
    this._noiseBurst(out, t, { f: inhale ? 1100 : 700, f2: inhale ? 1500 : 500, q: 0.9, gain: (inhale ? 0.07 : 0.06) * (o.k || 1), attack: inhale ? 0.18 : 0.06, decay: inhale ? 0.35 : 0.45 });
  }
  _s_saved(pos, o, t) {
    const out = this._out(null, { reverb: 0.5, bus: this.ui });
    this._tone(out, t, { f: 440, gain: 0.05, attack: 0.05, decay: 1 });
    this._tone(out, t + 0.1, { f: 659, gain: 0.04, attack: 0.05, decay: 1 });
  }
  _s_heavyStep(pos, o, t) {
    const out = this._out(pos, { reverb: 0.4, ref: 3 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 260, gain: 0.55, decay: 0.16, buf: this.brown });
    this._noiseBurst(out, t + 0.02, { f: 700, q: 0.8, gain: 0.3, decay: 0.12 });
    this._noiseBurst(out, t + 0.06, { type: 'highpass', f: 2600, gain: 0.08, decay: 0.05 });
  }
  _s_rustle(pos, o, t) {
    const out = this._out(pos, { reverb: 0.2, ref: 3 });
    this._noiseBurst(out, t, { f: 2500, q: 0.7, gain: 0.3, attack: 0.05, decay: 0.2 });
  }
  _s_skitter(pos, o, t) {
    const out = this._out(pos, { reverb: 0.25, ref: 3 });
    for (let i = 0; i < 3; i++) this._noiseBurst(out, t + i * 0.05 + Math.random() * 0.02, { type: 'highpass', f: 2800, gain: 0.35, decay: 0.02 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 300, gain: 0.3, decay: 0.06, buf: this.brown });
  }
  _s_giggle(pos, o, t) {
    const out = this._out(pos, { reverb: 0.6, ref: 3 });
    const bp = this._filter('bandpass', 1400, 1.5);
    bp.connect(out);
    for (let i = 0; i < 5; i++) {
      const f0 = 700 - i * 40 + Math.random() * 60;
      this._tone(bp, t + i * 0.11, { type: 'triangle', f: f0, f2: f0 * 0.7, gain: 0.35, attack: 0.01, decay: 0.08, glide: 0.08 });
      this._noiseBurst(out, t + i * 0.11, { type: 'highpass', f: 3500, gain: 0.08, decay: 0.05 });
    }
  }
  _s_stinger(pos, o, t) {
    const out = this._out(null, { reverb: 0.5 });
    const lp = this._filter('lowpass', 7000, 1);
    lp.frequency.exponentialRampToValueAtTime(400, t + 1.8);
    lp.connect(out);
    const base = o.variant === 'lurker' ? 146.8 : o.variant === 'watcher' ? 98 : 110;
    for (const r of [1, 1.059, 1.414, 1.498, 2.12, 2.83]) {
      this._tone(lp, t, { type: 'sawtooth', f: base * r, gain: 0.16, attack: 0.008, decay: 1.8, detune: (Math.random() - 0.5) * 30 });
    }
    this._tone(out, t, { f: 55, f2: 30, gain: 1.0, decay: 1.3, glide: 0.8 });
    this._noiseBurst(out, t, { type: 'highpass', f: 1500, gain: 0.5, decay: 0.4 });
  }
  _s_watcherSeen(pos, o, t) {
    const near = clamp(o.near ?? 0.5, 0, 1);
    const out = this._out(pos, { reverb: 0.7, ref: 10 });
    this._tone(out, t, { f: 46, f2: 38, gain: 0.5 + near * 0.5, attack: 0.01, decay: 1.6 });
    const scr = this.ctx.createOscillator();
    scr.type = 'sawtooth';
    scr.frequency.setValueAtTime(1500 + near * 600, t);
    scr.frequency.exponentialRampToValueAtTime(1100, t + 0.7);
    const vib = this.ctx.createOscillator();
    vib.frequency.value = 9;
    const vg = this.ctx.createGain();
    vg.gain.value = 25;
    vib.connect(vg).connect(scr.frequency);
    const bp = this._filter('bandpass', 2000, 3);
    const g = this.ctx.createGain();
    this._env(g.gain, t, 0.02, 0.05 + near * 0.12, 0.8);
    scr.connect(bp).connect(g).connect(out);
    scr.start(t); vib.start(t); scr.stop(t + 0.9); vib.stop(t + 0.9);
  }
  _s_stalkerGrowl(pos, o, t) {
    const out = this._out(pos, { reverb: 0.4, ref: 5 });
    const dur = 1.3 + Math.random() * 0.6;
    const src = this._src(this.white);
    const bp = this._filter('bandpass', 170, 3);
    const am = this.ctx.createGain();
    am.gain.value = 0.5;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 26 + Math.random() * 8;
    const lg = this.ctx.createGain();
    lg.gain.value = 0.5;
    lfo.connect(lg).connect(am.gain);
    const g = this.ctx.createGain();
    this._env(g.gain, t, 0.25, 1.4, dur);
    src.connect(bp).connect(am).connect(g).connect(out);
    const saw = this.ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(68, t);
    saw.frequency.linearRampToValueAtTime(52, t + dur);
    const sl = this._filter('lowpass', 260);
    const sg = this.ctx.createGain();
    this._env(sg.gain, t, 0.3, 0.25, dur);
    saw.connect(sl).connect(sg).connect(out);
    src.start(t); lfo.start(t); saw.start(t);
    src.stop(t + dur + 0.4); lfo.stop(t + dur + 0.4); saw.stop(t + dur + 0.4);
  }
  _scream(pos, t, { f0, f1, f2, dur, gain, ref = 6 }) {
    const out = this._out(pos, { reverb: 0.6, ref });
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.linearRampToValueAtTime(f1, t + dur * 0.3);
    osc.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const vib = this.ctx.createOscillator();
    vib.frequency.value = 11;
    const vg = this.ctx.createGain();
    vg.gain.value = 40;
    vib.connect(vg).connect(osc.frequency);
    const bp = this._filter('bandpass', 1900, 1.8);
    const g = this.ctx.createGain();
    this._env(g.gain, t, 0.03, gain, dur);
    osc.connect(bp).connect(g).connect(out);
    this._noiseBurst(out, t, { type: 'highpass', f: 2500, gain: gain * 0.6, attack: 0.02, decay: dur * 0.8 });
    osc.start(t); vib.start(t); osc.stop(t + dur + 0.1); vib.stop(t + dur + 0.1);
  }
  _s_stalkerScreech(pos, o, t) { this._scream(pos, t, { f0: 850, f1: 1450, f2: 650, dur: o.short ? 0.4 : 0.95, gain: 0.5 }); }
  _s_ghostShriek(pos, o, t) { const p = o.pitch || 1; this._scream(pos, t, { f0: 1200 * p, f1: 900 * p, f2: 200 * p, dur: 1.4, gain: 0.45, ref: 8 }); }
  _s_lurkerRush(pos, o, t) {
    const out = this._out(pos, { reverb: 0.3, ref: 3 });
    this._noiseBurst(out, t, { type: 'bandpass', f: 800, f2: 3000, q: 1, gain: 0.6, attack: 0.15, decay: 0.4 });
    this._s_whisper(pos, { pitch: 1.6 }, t);
  }
  _s_claw(pos, o, t) {
    const out = this._out(null, { reverb: 0.2 });
    for (let i = 0; i < 3; i++) this._noiseBurst(out, t + i * 0.03, { type: 'highpass', f: 2000 + i * 800, f2: 6000, gain: 0.4, decay: 0.08 });
    this._tone(out, t + 0.05, { f: 110, f2: 55, gain: 0.7, decay: 0.25 });
  }
  _s_hurt(pos, o, t) {
    const out = this._out(null, { reverb: 0.1 });
    this._tone(out, t, { f: 70, f2: 40, gain: 0.7, decay: 0.35 });
    this._noiseBurst(out, t + 0.05, { f: 500, q: 2, gain: 0.25, attack: 0.03, decay: 0.3 });
  }
  _s_death(pos, o, t) {
    const out = this._out(null, { reverb: 0.8 });
    for (const f of [55, 58.3, 82.4, 110.5]) this._tone(out, t, { type: 'sawtooth', f, f2: f * 0.5, gain: 0.12, attack: 0.05, decay: 4, glide: 4 });
    this._tone(out, t, { f: 40, gain: 0.8, decay: 2.5 });
  }
  _s_heartbeat(pos, o, t) {
    const out = this._out(null, { reverb: 0, bus: this.music });
    const g = 0.45 + (o.k || 0) * 0.4;
    this._tone(out, t, { f: 58, f2: 40, gain: g, attack: 0.01, decay: 0.12 });
    this._tone(out, t + 0.16, { f: 52, f2: 36, gain: g * 0.7, attack: 0.01, decay: 0.16 });
  }
  _s_uiClick(pos, o, t) {
    const out = this._out(null, { reverb: 0.15, bus: this.ui });
    this._tone(out, t, { type: 'triangle', f: 520, f2: 260, gain: 0.12, decay: 0.08 });
  }
  _s_uiHover(pos, o, t) {
    const out = this._out(null, { reverb: 0.1, bus: this.ui });
    this._tone(out, t, { f: 900, gain: 0.025, decay: 0.05 });
  }
  _s_victory(pos, o, t) {
    const out = this._out(null, { reverb: 0.7, bus: this.music });
    for (const [f, d] of [[220, 0], [277.2, 0.15], [329.6, 0.3], [440, 0.45]]) this._tone(out, t + d, { f, gain: 0.12, attack: 0.6, decay: 4 });
    for (let i = 0; i < 9; i++) {
      const tt = t + 1 + Math.random() * 4;
      const f0 = 3000 + Math.random() * 2000;
      this._tone(out, tt, { f: f0, f2: f0 * 1.3, gain: 0.03, attack: 0.01, decay: 0.12, glide: 0.1 });
    }
  }
  _s_levelStart(pos, o, t) {
    const out = this._out(null, { reverb: 0.8, bus: this.music });
    this._tone(out, t, { f: 41, gain: 0.7, attack: 0.02, decay: 3 });
    this._noiseBurst(out, t, { type: 'lowpass', f: 300, f2: 80, gain: 0.5, attack: 0.5, decay: 2.5, buf: this.brown });
  }

  // ---------- loops ----------
  loop(type) {
    if (!this.ready) return null;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = this._panner({ x: 0, y: 0, z: 0 }, 4);
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(p).connect(this.sfx);
    const send = ctx.createGain();
    send.gain.value = 0.3;
    p.connect(send).connect(this.reverb);
    const nodes = [];
    let rateParam = null;
    if (type === 'watcherDrone') {
      for (const [f, a] of [[46, 0.5], [69.3, 0.3], [97.9, 0.12]]) {
        const o = ctx.createOscillator();
        o.frequency.value = f;
        o.detune.value = (Math.random() - 0.5) * 20;
        const og = ctx.createGain();
        og.gain.value = a;
        o.connect(og).connect(g);
        o.start(t);
        nodes.push(o);
      }
      const n = this._src(this.white, true);
      const bp = this._filter('bandpass', 2400, 6);
      const ng = ctx.createGain();
      ng.gain.value = 0.15;
      n.connect(bp).connect(ng).connect(g);
      n.start(t);
      nodes.push(n);
    } else if (type === 'stalkerBreath') {
      const n = this._src(this.white, true);
      const bp = this._filter('bandpass', 380, 2.5);
      const am = ctx.createGain();
      am.gain.value = 0.4;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.7;
      const lg = ctx.createGain();
      lg.gain.value = 0.4;
      lfo.connect(lg).connect(am.gain);
      n.connect(bp).connect(am).connect(g);
      n.start(t); lfo.start(t);
      nodes.push(n, lfo);
      rateParam = lfo.frequency;
    }
    const handle = {
      set: (pos, gain, rate = 1) => {
        if (pos) this._setPos(p, { x: pos.x, y: pos.y + 1.5, z: pos.z });
        g.gain.setTargetAtTime(Math.max(0, gain), ctx.currentTime, 0.15);
        if (rateParam) rateParam.setTargetAtTime(0.7 * rate, ctx.currentTime, 0.3);
      },
      stop: () => {
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
        setTimeout(() => { nodes.forEach((n) => { try { n.stop(); } catch (e) {} }); g.disconnect(); }, 600);
        this.loops.delete(handle);
      },
    };
    this.loops.add(handle);
    return handle;
  }

  stopAllLoops() { for (const l of [...this.loops]) l.stop(); }

  // Persistent ambience beds: wind, fire, crickets, tension drone.
  _startBeds() {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // wind (stereo, two filtered brown-noise layers)
    this.windGains = [];
    this.windFilters = [];
    for (const pan of [-0.7, 0.7]) {
      const s = this._src(this.brown, true);
      const bp = this._filter('bandpass', 400, 0.6);
      const g = ctx.createGain();
      g.gain.value = 0.15;
      const sp = ctx.createStereoPanner();
      sp.pan.value = pan;
      s.connect(bp).connect(g).connect(sp).connect(this.amb);
      s.start(t, Math.random() * 2);
      this.windGains.push(g);
      this.windFilters.push(bp);
    }
    const hiss = this._src(this.white, true);
    const hp = this._filter('highpass', 5000);
    this.leafGain = ctx.createGain();
    this.leafGain.gain.value = 0.01;
    hiss.connect(hp).connect(this.leafGain).connect(this.amb);
    hiss.start(t);
    // fire bed (positional)
    this.firePanner = this._panner({ x: 0, y: 1, z: 10 }, 2.5);
    this.fireGain = ctx.createGain();
    this.fireGain.gain.value = 0;
    this.fireGain.connect(this.firePanner).connect(this.amb);
    const roar = this._src(this.brown, true);
    const rl = this._filter('lowpass', 520);
    roar.connect(rl).connect(this.fireGain);
    roar.start(t);
    this.crackleOut = ctx.createGain();
    this.crackleOut.connect(this.firePanner);
    // crickets (silence when danger is near — a classic tell)
    const cr = ctx.createOscillator();
    cr.frequency.value = 4400;
    const crAm = ctx.createGain();
    crAm.gain.value = 0;
    const crL = ctx.createOscillator();
    crL.type = 'square';
    crL.frequency.value = 28;
    const crLg = ctx.createGain();
    crLg.gain.value = 0.5;
    crL.connect(crLg).connect(crAm.gain);
    const crP = ctx.createOscillator();
    crP.type = 'square';
    crP.frequency.value = 1.6;
    const crPg = ctx.createGain();
    crPg.gain.value = 0.5;
    const crMix = ctx.createGain();
    crMix.gain.value = 0;
    crP.connect(crPg).connect(crMix.gain);
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    cr.connect(crAm).connect(crMix).connect(this.cricketGain).connect(this.amb);
    cr.start(t); crL.start(t); crP.start(t);
    // tension drone
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    const dl = this._filter('lowpass', 320, 2);
    const dlfo = ctx.createOscillator();
    dlfo.frequency.value = 0.07;
    const dlg = ctx.createGain();
    dlg.gain.value = 140;
    dlfo.connect(dlg).connect(dl.frequency);
    dlfo.start(t);
    dl.connect(this.droneGain).connect(this.music);
    const dsend = ctx.createGain();
    dsend.gain.value = 0.4;
    this.droneGain.connect(dsend).connect(this.reverb);
    for (const [f, ty] of [[55, 'sine'], [82.6, 'sine'], [110.4, 'triangle'], [58.3, 'sawtooth']]) {
      const o = ctx.createOscillator();
      o.type = ty;
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = ty === 'sawtooth' ? 0.08 : 0.3;
      o.connect(og).connect(dl);
      o.start(t);
    }
    this.tensionGain = ctx.createGain();
    this.tensionGain.gain.value = 0;
    const trem = ctx.createOscillator();
    trem.frequency.value = 7;
    const tremG = ctx.createGain();
    tremG.gain.value = 0.5;
    const tAm = ctx.createGain();
    tAm.gain.value = 0.5;
    trem.connect(tremG).connect(tAm.gain);
    trem.start(t);
    for (const f of [1318.5, 1396.9, 987.8]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      o.connect(tAm);
      o.start(t);
    }
    tAm.connect(this.tensionGain).connect(this.music);
  }

  // Per-frame ambience driver.
  update(dt, s) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.danger = s.danger;
    const tc = 0.25;
    // wind
    const w = s.wind;
    this.windGains.forEach((g, i) => g.gain.setTargetAtTime(0.06 + w * 0.22 * (0.8 + 0.4 * Math.sin(s.time * 0.3 + i * 2)), now, 0.4));
    this.windFilters.forEach((f, i) => f.frequency.setTargetAtTime(250 + w * 500 + Math.sin(s.time * 0.21 + i) * 120, now, 0.5));
    this.leafGain.gain.setTargetAtTime(0.004 + w * 0.02, now, 0.4);
    // fire
    if (s.firePos) this._setPos(this.firePanner, { x: s.firePos.x, y: s.firePos.y + 0.8, z: s.firePos.z });
    this.fireGain.gain.setTargetAtTime(s.fireI * 0.55, now, tc);
    this.timers.crackle -= dt;
    if (this.timers.crackle <= 0 && s.fireI > 0.02) {
      this.timers.crackle = 0.03 + Math.random() * (0.25 - s.fireI * 0.15);
      this._noiseBurst(this.crackleOut, now + 0.01, { type: 'highpass', f: 1800 + Math.random() * 3500, gain: (0.08 + Math.random() * 0.4) * s.fireI, decay: 0.004 + Math.random() * 0.02 });
      if (Math.random() < 0.08) this._noiseBurst(this.crackleOut, now + 0.01, { type: 'bandpass', f: 600, gain: 0.3 * s.fireI, decay: 0.05 });
    }
    // rain bed (muffled indoors)
    if (s.rain !== undefined) {
      if (!this.rainGain) {
        const src = this._src(this.white, true);
        this.rainLP = this._filter('lowpass', 7000, 0.5);
        const hp = this._filter('highpass', 900, 0.5);
        this.rainGain = this.ctx.createGain();
        this.rainGain.gain.value = 0;
        src.connect(hp).connect(this.rainLP).connect(this.rainGain).connect(this.amb);
        src.start(now);
      }
      this.rainGain.gain.setTargetAtTime(s.rain ? (s.inside ? 0.14 : 0.2) : 0, now, 0.6);
      this.rainLP.frequency.setTargetAtTime(s.inside ? 1400 : 7000, now, 0.3);
    }
    // breathing when exhausted or terrified
    const breathK = Math.max(s.stamina < 35 ? (35 - s.stamina) / 35 : 0, s.danger > 0.7 ? (s.danger - 0.7) * 3 : 0, s.insane > 0.6 ? 0.5 : 0);
    if (breathK > 0.1 && s.alive) {
      this.timers.breath = (this.timers.breath ?? 0) - dt;
      if (this.timers.breath <= 0) {
        this.breathIn = !this.breathIn;
        this.timers.breath = this.breathIn ? 0.45 : 0.55 + (1 - breathK) * 0.4;
        this.play('breath', null, { inhale: this.breathIn, k: 0.6 + breathK });
      }
    }
    // hand torch crackle
    if (s.torchI > 0.05) {
      this.timers.torch = (this.timers.torch ?? 0) - dt;
      if (this.timers.torch <= 0) {
        this.timers.torch = 0.05 + Math.random() * 0.2;
        if (!this.torchOut) { this.torchOut = this.ctx.createGain(); this.torchOut.gain.value = 0.6; this.torchOut.connect(this.sfx); }
        this._noiseBurst(this.torchOut, now + 0.01, { type: 'highpass', f: 2500 + Math.random() * 3000, gain: (0.05 + Math.random() * 0.15) * s.torchI, decay: 0.006 + Math.random() * 0.012 });
      }
    }
    // crickets quiet down near danger and outside the night
    const cricket = s.nightness * (1 - smoothstep(0.15, 0.45, s.danger)) * 0.012;
    this.cricketGain.gain.setTargetAtTime(cricket, now, 0.8);
    // music: adaptive drone + dissonant tension layer
    this.droneGain.gain.setTargetAtTime(0.03 + s.darkness * 0.04 + s.danger * 0.16, now, 0.6);
    this.tensionGain.gain.setTargetAtTime(smoothstep(0.5, 1, s.danger) * 0.035, now, 0.4);
    // heartbeat
    if (s.danger > 0.38 && s.alive) {
      this.timers.heart -= dt;
      if (this.timers.heart <= 0) {
        const k = (s.danger - 0.38) / 0.62;
        this.timers.heart = lerp(1.05, 0.42, k);
        this.play('heartbeat', null, { k });
      }
    }
    // distant wildlife and random forest sounds
    this.timers.animal -= dt;
    if (this.timers.animal <= 0) {
      this.timers.animal = 10 + Math.random() * 18;
      const a = Math.random() * Math.PI * 2, d = 40 + Math.random() * 40;
      const pos = { x: s.listener.x + Math.cos(a) * d, y: 8, z: s.listener.z + Math.sin(a) * d };
      if (s.nightness > 0.5 && s.level >= 2 && Math.random() < 0.35) this.play('wolf', pos);
      else if (s.nightness > 0.3) this.play('owl', pos);
    }
    this.timers.creak -= dt;
    if (this.timers.creak <= 0) {
      this.timers.creak = 12 + Math.random() * 20;
      const a = Math.random() * Math.PI * 2, d = 15 + Math.random() * 25;
      const pos = { x: s.listener.x + Math.cos(a) * d, y: 4, z: s.listener.z + Math.sin(a) * d };
      this.play(Math.random() < 0.5 ? 'branchSnap' : 'treeCreak', pos);
    }
    if (s.danger > 0.5) {
      this.timers.whisper -= dt;
      if (this.timers.whisper <= 0) {
        this.timers.whisper = 6 + Math.random() * 10;
        const a = Math.random() * Math.PI * 2;
        this.play('whisper', { x: s.listener.x + Math.cos(a) * 3, y: s.listener.y, z: s.listener.z + Math.sin(a) * 3 });
      }
    }
  }
}
