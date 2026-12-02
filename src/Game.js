import * as THREE from 'three';
import { RenderPipeline } from './core/Renderer.js';
import { Input } from './core/Input.js';
import { bus } from './core/EventBus.js';
import { buildTextures } from './core/Textures.js';
import { buildMaterials, sharedUniforms } from './core/Materials.js';
import { ParticleSystem } from './core/Particles.js';
import { clamp, damp, lerp } from './core/MathUtil.js';
import { Sky } from './world/Sky.js';
import { World } from './world/World.js';
import { DayNight } from './systems/DayNight.js';
import { Bonfire } from './systems/Bonfire.js';
import { FireFX } from './systems/FireFX.js';
import { HauntEvents } from './systems/HauntEvents.js';
import { TreeSystem } from './systems/TreeSystem.js';
import { WoodSystem } from './systems/WoodSystem.js';
import { Inventory } from './systems/Inventory.js';
import { HouseSystem } from './systems/HouseSystem.js';
import { LevelManager } from './systems/LevelManager.js';
import { SaveSystem } from './systems/SaveSystem.js';
import { Player } from './player/Player.js';
import { GhostDirector } from './ai/GhostDirector.js';
import { buildWatcher } from './ai/GhostModels.js';
import { AudioManager } from './audio/AudioManager.js';
import { UI } from './ui/UI.js';
import { LEVELS } from './levels/levels.js';
import { NOTES } from './levels/story.js';
import { Pickups, Wards } from './systems/Pickups.js';
import { Sanity } from './systems/Sanity.js';
import { Rain } from './systems/Rain.js';
import { effectiveLevel, UPGRADES } from './systems/Progression.js';
import { snapshot, restore } from './systems/Checkpoint.js';
import { NavGrid } from './ai/NavGrid.js';
import { NoiseSystem } from './ai/Noise.js';
import { Perception } from './ai/Perception.js';
import { AIDebug } from './ai/AIDebug.js';

const tick = () => new Promise((r) => setTimeout(r, 16));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const CAUSES = {
  tree: 'Crushed beneath a falling tree.',
  branches: 'Crushed by falling branches.',
  watcher: 'The Watcher reached you while you looked away.',
  stalker: 'The Night Stalker dragged you into the dark.',
  lurker: 'The Lurker struck from behind.',
  darkness: 'The cold dark seeped into your bones.',
  house: 'Your cabin collapsed. There is nowhere left to hide.',
  hollow: 'The Hollow swept you aside like a dead leaf.',
  madness: 'Your mind broke in the dark.',
};

// Orchestrates every system and owns the game state machine:
// loading → menu → playing ⇄ paused → dying | won → menu
export class Game {
  constructor() {
    this.state = 'loading';
    this.time = 0;
    this.hurt = 0;
    this.feedT = 0;
    this.menuT = 0;
    this.hitStop = 0;
    this.scareFx = 0;
    this.torch = { lit: false, time: 0, max: 80 };
    window.__fos = this;
  }

  async boot() {
    this.save = new SaveSystem();
    this.audio = new AudioManager();
    this.ui = new UI(this);
    const ui = this.ui;
    ui.loading(0.05, 'Lighting the lantern…');
    await tick();
    this.container = document.getElementById('app');
    this.pipeline = new RenderPipeline(this.container);
    this.renderer = this.pipeline.renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 1400);
    this.scene.add(this.camera);
    this.pipeline.setScene(this.scene, this.camera);
    this.pipeline.resize();
    this.input = new Input(this.renderer.domElement);

    ui.loading(0.15, 'Weaving bark and needles…');
    await tick();
    this.T = buildTextures();
    this.M = buildMaterials(this.T);
    ui.loading(0.45, 'Raising the sky…');
    await tick();
    this.sky = new Sky();
    this.scene.add(this.sky.mesh);
    this.dayNight = new DayNight(this.scene, this.sky);
    this.world = new World(this.scene, this.M, this.T);
    this.fx = {
      sparks: new ParticleSystem(600, { texture: this.T.glow, additive: true, renderOrder: 6 }),
      smoke: new ParticleSystem(320, { texture: this.T.smoke, renderOrder: 7 }),
      dust: new ParticleSystem(500, { texture: this.T.smoke, renderOrder: 7 }),
      chips: new ParticleSystem(400, { texture: this.T.soft }),
      leaves: new ParticleSystem(400, { texture: this.T.soft }),
      mist: new ParticleSystem(300, { texture: this.T.smoke, renderOrder: 7 }),
      motes: new ParticleSystem(260, { texture: this.T.glow, additive: true }),
      crows: new ParticleSystem(120, { texture: this.T.soft, renderOrder: 7 }),
    };
    for (const f of Object.values(this.fx)) this.scene.add(f.points);

    this.player = new Player(this.camera, this.input, this.world, this.M);
    this.scene.add(this.player.body.group);
    this.inventory = new Inventory();
    this.house = new HouseSystem(this);
    this.trees = new TreeSystem(this);
    this.wood = new WoodSystem(this);
    this.noise = new NoiseSystem();
    this.perception = new Perception(this);
    this.ghosts = new GhostDirector(this);
    this.aiDebug = new AIDebug(this);
    this.levels = new LevelManager(this);
    this.events = new HauntEvents(this);
    // hand torch: world-space flame + light (light always present so shaders never recompile)
    this.torchFire = new FireFX(this.T.flame, 110, 0.55);
    this.scene.add(this.torchFire.points);
    this.torchLight = new THREE.PointLight(0xffa050, 0, 0, 2);
    this.scene.add(this.torchLight);
    this._tipPos = new THREE.Vector3();
    this.pickups = new Pickups(this);
    this.wards = new Wards(this);
    this.sanity = new Sanity(this);
    this.rain = new Rain();
    this.scene.add(this.rain.lines);
    this.pickupsTaken = new Set();
    this.mods = { axePower: 1 };
    this.eHold = 0;

    ui.loading(0.6, 'Growing the forest…');
    await tick();
    this.applySettings({}, true);
    this.loadLevel(LEVELS[0], true);
    ui.loading(0.9, 'Something stirs between the pines…');
    await tick();
    // a silent figure watching the menu
    this.showcase = buildWatcher(this.T);
    this.scene.add(this.showcase.group);
    this.placeShowcase();
    this.bindEvents();
    this.state = 'menu';
    ui.syncSettings();
    ui.showMenu();
    // warm up shaders before revealing
    this.renderer.compile(this.scene, this.camera);
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
    await wait(200);
    ui.loading(1);
    ui.loaded();
  }

  placeShowcase() {
    const g = this.showcase.group;
    // find a clear spot at the tree line, visible from the menu camera
    let x = 9, z = -6, best = -1;
    for (let i = 0; i < 60; i++) {
      const cx = 6 + (i % 10) * 0.9, cz = -10 + Math.floor(i / 10) * 1.2;
      const clear = Math.min(...this.world.forest.trees.map((t) => Math.hypot(t.x - cx, t.z - cz)));
      if (clear < 1.3 || this.world.insideBox(cx, cz, 1)) continue;
      if (this.world.lineBlocked(5.6, 18.6, cx, cz)) continue;
      const score = clear > 1.3 ? 10 - Math.abs(cx - 9.5) - Math.abs(cz + 6.5) : -1;
      if (score > best) { best = score; x = cx; z = cz; }
    }
    g.position.set(x, this.world.height(x, z), z);
    g.rotation.y = Math.atan2(6 - x, 21 - z);
    const r = this.showcase.rig;
    r.head.rotation.set(0.1, 0.25, 0.4);
    r.armL.root.rotation.x = -0.2;
    r.armR.root.rotation.x = -0.6;
    g.visible = true;
  }

  bindEvents() {
    bus.on('pointerlock', (locked) => {
      if (!locked && this.state === 'playing') this.pause();
      this.ui.resumeHint(this.state === 'playing' && !locked);
    });
    addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' && e.code !== 'KeyP') return;
      if (this.state === 'playing' && (!this.input.locked || e.code === 'KeyP')) this.pause();
      else if (this.state === 'paused' && this.ui.current === 'pause') this.resume();
    });
    addEventListener('blur', () => { if (this.state === 'playing') this.pause(); });
    this.renderer.domElement.addEventListener('click', () => {
      if (this.state === 'playing' && !this.input.locked) this.input.requestLock();
    });
    bus.on('player:hurt', (amount, cause) => {
      if (amount < 4 && cause !== 'tree') return;
      this.hurt = Math.min(1, this.hurt + amount / 35);
      this.audio.play('hurt');
    });
    bus.on('player:dead', (cause) => this.lose(cause, CAUSES[cause] || 'The forest claimed you.'));
    bus.on('house:destroyed', () => this.lose('house', CAUSES.house));
    bus.on('level:lost', ({ cause, msg }) => this.lose(cause, msg));
    bus.on('level:won', ({ stats }) => this.win(stats));
    bus.on('fire:out', () => { if (this.state === 'playing') this.audio.play('fireOut', this.bonfire.pos); });
    bus.on('player:step', (sprint, surface, crouch) => {
      this.audio.play(surface === 'wood' ? 'footWood' : 'footstep', null, { sprint, soft: crouch });
      // wooden floors creak: louder than the forest floor
      this.playerNoise(sprint ? 'sprint' : crouch ? 'crouch' : 'walk', surface === 'wood' ? 1.3 : 1);
    });
    // ---- noises the monsters can hear ----
    bus.on('player:land', () => this.playerNoise('land'));
    bus.on('player:jump', () => this.playerNoise('jump'));
    bus.on('tree:chop', (t) => { this.noise.emit(t.x, t.z, 'chop'); this.lastBusyT = this.time; });
    bus.on('tree:fall', (t) => this.nav?.rasterTree(t));
    bus.on('tree:landed', (t) => { this.noise.emit(t.x + t.dir.x * t.L * 0.5, t.z + t.dir.z * t.L * 0.5, 'treeCrash'); });
    bus.on('tree:cut', (t) => this.nav?.rasterTree(t));
    bus.on('house:damaged', () => { const c = this.world.cabin.group.position; this.noise.emit(c.x, c.z, 'houseHit', { fromPlayer: false }); });
    bus.on('player:hurt', (amount, cause) => { if (['watcher', 'stalker', 'lurker', 'hollow'].includes(cause)) this.sanity.hit(8); });
    bus.on('player:land', () => this.audio.play('land'));
    addEventListener('resize', () => this.onResize());
    this.onResize();
  }

  // Camera used for gameplay aiming: the player's eyes while playing (same in first and third person).
  get aimCam() { return this.state === 'menu' ? this.camera : this.player.eyeCam; }

  // A noise made by the player at their position (monsters hear it within its loudness radius).
  playerNoise(kind, mul = 1) {
    const p = this.player.pos;
    this.noise.emit(p.x, p.z, kind, { mul, inside: this.world.cabin.isInside(p.x, p.z) });
  }

  onResize() {
    this.pipeline.resize();
    for (const f of Object.values(this.fx)) f.setScale(this.pipeline.pixelScale);
    this.bonfire?.setScale(this.pipeline.pixelScale);
    this.torchFire?.setScale(this.pipeline.pixelScale);
  }

  applySettings(s, initial = false) {
    if (!initial) this.save.setSettings(s);
    const S = this.save.settings;
    this.player.settings.sensitivity = S.sensitivity;
    this.player.settings.invertY = S.invertY;
    if (initial) this.player.setView(S.view);
    this.camera.fov = S.fov;
    this.camera.updateProjectionMatrix();
    this.pipeline.setExposure(1.2 * S.brightness);
    this.audio.setVolumes(S);
    if (initial || (s.quality && s.quality !== this.pipeline.quality)) {
      this.pipeline.applyQuality(S.quality);
      this.dayNight.dir.castShadow = S.quality !== 'low';
      this.dayNight.dir.shadow.mapSize.setScalar(S.quality === 'high' ? 2048 : 1024);
      this.dayNight.dir.shadow.map?.dispose();
      this.dayNight.dir.shadow.map = null;
      this.bonfire?.setShadows(S.quality === 'high');
      this.onResize();
    }
  }

  // Build a night's environment and reset every system.
  loadLevel(L0, menu = false) {
    const S = this.save.settings;
    const L = menu ? L0 : effectiveLevel(L0, this.save.data.upgrades || {}, S.difficulty || 'normal');
    this.level = L;
    this.mods = L.mods || { axePower: 1, torchMax: 80, staminaMul: 1, sanityMul: 1, startSalt: 0, startOil: 0, embers: 1 };
    const q = S.quality;
    this.ghosts.clear();
    this.wood.clear();
    this.events.clear();
    this.world.build(L, q);
    if (this.bonfire) this.scene.remove(this.bonfire.group);
    this.bonfire = new Bonfire(this.M, this.T, this.world.firePos, this.fx, L.fire);
    this.bonfire.setShadows(q === 'high');
    this.bonfire.setScale(this.pipeline.pixelScale);
    this.scene.add(this.bonfire.group);
    this.torch.lit = false;
    this.torch.time = 0;
    this.torch.max = this.mods.torchMax;
    this.torchFire.clear();
    this.torchLight.intensity = 0;
    this.hitStop = 0;
    this.scareFx = 0;
    this.dayNight.configure(L);
    this.trees.setup(this.world, L);
    this.wood.setup(this.world);
    this.house.reset(L.house);
    this.inventory.reset(L.capacity, this.mods.startOil, this.mods.startSalt);
    const sp = this.world.spawn;
    this.player.reset(sp, Math.atan2(sp.x - 0.6, sp.z - 2));
    this.player.staminaMul = this.mods.staminaMul;
    this.sanity.reset(this.mods.sanityMul);
    this.wards.clear();
    this.pickupsTaken = new Set();
    this.world.cabin.setDoor(false);
    this.world.cabin.setBarricade(0);
    // navigation grid for the monsters (trees, rocks, cabin walls, furniture; the door cell opens with the door)
    if (!menu) this.nav = new NavGrid(this.world);
    this.noise.reset();
    this.lastBusyT = -99;
    for (const f of Object.values(this.fx)) f.clear();
    this.hurt = 0;
    this.cpDone = new Set();
    this.audio.level = L.id;
    this.rain.setActive(!menu && !!L.env.storm);
    if (menu) {
      this.events.level = null;
      this.pickups.clear();
      this.dayNight.setHour(22.4);
      this.bonfire.fuel = 85;
      if (this.showcase) { this.scene.add(this.showcase.group); this.placeShowcase(); }
    } else {
      if (this.showcase) this.scene.remove(this.showcase.group);
      this.ghosts.setup(L);
      this.levels.start(L);
      this.events.setup(L);
      this.pickups.setup(L, new Set(this.save.data.notes || []));
    }
    this.renderer.compile(this.scene, this.camera);
  }

  continueGame() {
    const cp = this.save.data.checkpoint;
    if (cp) this.startLevel(cp.level, { fromCheckpoint: true });
    else this.startLevel(this.save.data.lastLevel || 1);
  }

  buyUpgrade(id) {
    const u = UPGRADES.find((x) => x.id === id);
    const d = this.save.data;
    d.upgrades = d.upgrades || {};
    const lvl = d.upgrades[id] || 0;
    if (!u || lvl >= u.costs.length || (d.embers || 0) < u.costs[lvl]) return false;
    d.embers -= u.costs[lvl];
    d.upgrades[id] = lvl + 1;
    this.save.persist();
    return true;
  }

  saveCheckpoint(label) {
    this.save.data.checkpoint = snapshot(this, label);
    this.save.persist();
    this.audio.play('saved');
    bus.emit('checkpoint', label);
  }

  openNote(note) {
    this.state = 'reading';
    this.ui.showReader(note);
    this.ui.prompt(null);
    this.audio.play('pageTurn');
  }

  closeNote() {
    this.ui.hideReader();
    this.state = 'playing';
    this.input.enabled = true;
    if (!this.input.locked) this.input.requestLock();
    this.last = performance.now();
  }

  async startLevel(id, opts = {}) {
    const L = LEVELS[clamp(id, 1, 7) - 1];
    const cp = opts.fromCheckpoint && this.save.data.checkpoint?.level === L.id ? this.save.data.checkpoint : null;
    if (!cp) { this.save.data.checkpoint = null; this.save.persist(); }
    this.audio.init();
    this.input.requestLock();
    this.input.enabled = false;
    this.state = 'transition';
    this.ui.hideScreens();
    this.ui.fadeOut();
    this.audio.duck(false);
    this.audio.stopAllLoops();
    await wait(650);
    this.loadLevel(L, false);
    if (cp) { restore(this, cp); this.nav?.rebuild(); for (const h of [24, 27]) if (this.dayNight.hour >= h) this.cpDone.add(h); }
    this.save.setLast(L.id);
    this.state = 'playing';
    this.input.enabled = true;
    this.ui.hud(true);
    this.ui.levelCard(cp ? { ...L, intro: `Resuming from ${cp.label}. Keep going.` } : L);
    this.ui.resumeHint(!this.input.locked);
    this.audio.play('levelStart');
    await wait(120);
    this.ui.fadeIn();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.enabled = false;
    this.input.exitLock();
    this.ui.showPause(this.level);
    this.ui.resumeHint(false);
    this.audio.duck(true);
  }

  resume() {
    if (this.state !== 'paused') return;
    this.ui.hideScreens();
    this.state = 'playing';
    this.input.enabled = true;
    this.input.requestLock();
    this.audio.duck(false);
    this.last = performance.now();
    setTimeout(() => this.ui.resumeHint(this.state === 'playing' && !this.input.locked), 300);
  }

  async quitToMenu() {
    this.state = 'transition';
    this.input.enabled = false;
    this.input.exitLock();
    this.ui.hideScreens();
    this.ui.hud(false);
    this.ui.fadeOut();
    this.audio.duck(false);
    this.audio.stopAllLoops();
    this.levels.stop();
    this.events.clear();
    await wait(600);
    this.loadLevel(LEVELS[0], true);
    this.state = 'menu';
    this.ui.showMenu();
    this.ui.fadeIn();
  }

  lose(cause, msg) {
    if (this.state !== 'playing') return;
    this.state = 'dying';
    this.levels.ended = true;
    this.events.clear();
    this.input.enabled = false;
    this.trees.preview.visible = false;
    this.ui.prompt(null);
    this.audio.play('death');
    if (cause !== 'tree') this.audio.play('stinger');
    this.hurt = 1;
    setTimeout(() => {
      this.input.exitLock();
      this.audio.stopAllLoops();
      this.state = 'over';
      const embers = Math.round((this.levels.score || 0) * 0.25 * (this.mods.embers || 1));
      this.save.data.embers = (this.save.data.embers || 0) + embers;
      this.save.persist();
      const hasCp = this.save.data.checkpoint?.level === this.level.id;
      this.ui.showGameOver(this.level, msg, this.levels.stats, embers, hasCp);
    }, 2600);
  }

  win(stats) {
    if (this.state !== 'playing') return;
    this.state = 'won';
    this.input.enabled = false;
    this.events.clear();
    this.trees.preview.visible = false;
    this.ui.prompt(null);
    this.audio.play('victory');
    this.save.unlock(this.level.id + 1);
    this.save.recordWin(this.level.id, {
      house: Math.round(this.house.frac * 100), fed: stats.fed, health: Math.round(this.player.health), felled: stats.felled,
      score: stats.score, stars: stats.stars,
    });
    if (this.level.id < 7) this.save.setLast(this.level.id + 1);
    setTimeout(() => {
      this.input.exitLock();
      this.audio.stopAllLoops();
      this.state = 'over';
      const embers = Math.round((stats.score || 0) * (this.mods.embers || 1));
      this.save.data.embers = (this.save.data.embers || 0) + embers;
      this.save.data.checkpoint = null;
      this.save.persist();
      this.ui.showVictory(this.level, stats, embers);
    }, 3200);
  }

  // ---------------------------------------------------------------- loop
  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    if (this.manual) { this.last = now; return; }
    const dt = Math.min(0.05, Math.max(0.0001, (now - this.last) / 1000));
    this.last = now;
    try {
      this.step(dt);
    } catch (e) {
      console.error(e);
    }
    this.input.endFrame();
  }

  step(dt) {
    const st = this.state;
    if (st === 'paused') {
      this.pipeline.render(0);
      return;
    }
    if (st === 'reading') {
      const i = this.input;
      if (i.wasPressed('KeyE') || i.wasPressed('Space') || i.wasPressed('Enter') || i.wasPressed('Escape') || i.clicked) this.closeNote();
      this.pipeline.render(0);
      return;
    }
    if (this.hitStop > 0) { this.hitStop -= dt; dt *= 0.12; }
    this.time += dt;
    sharedUniforms.uTime.value = this.time;
    if (st === 'menu') this.updateMenu(dt);
    else if (st === 'playing') this.updatePlaying(dt);
    else if (st === 'transition') this.updateWorld(dt, true);
    else this.updateAftermath(dt);
    this.pipeline.render(dt);
  }

  updateWorld(dt, frozenClock = false) {
    const p = this.player;
    this.dayNight.update(dt, { fireStrength: this.bonfire.strength, playerPos: p.pos, time: this.time, frozen: frozenClock });
    sharedUniforms.uWind.value = 0.4 + this.dayNight.wind * 1.4;
    this.bonfire.update(dt, this.camera, this.time, this.dayNight.wind);
    this.trees.update(dt, this.time);
    this.world.cabin.update(dt, (x, z) => this.world.groundAt(x, z), this.house.frac, this.time);
    this.wards.update(dt);
    this.rain.update(dt, this.camera.position, this.dayNight.wind, this.world.cabin);
    this.wood.update(dt, this.aimCam);
    const ground = (x, z) => this.world.height(x, z);
    for (const f of Object.values(this.fx)) f.update(dt, this.time, ground);
    this.world.fogLayer.update(this.time, this.camera, this.dayNight.fog.color, this.bonfire.pos, this.bonfire.intensity, 0.1 + this.dayNight.nightness * 0.05 * (this.level.env.fogDensity / 0.022));
    for (const m of this.world.terrain.ridgeMats) m.color.copy(this.dayNight.fog.color).multiplyScalar(m.userData.shade);
    const cf = 0.35 + Math.abs(Math.sin(this.time * 7.3) * Math.sin(this.time * 2.1)) * 0.4;
    for (const c of this.world.candles) c.opacity = cf;
    this.world.candleLights.forEach((l, i) => { l.intensity = 2 + cf * 3 + Math.sin(this.time * (11 + i)) * 0.4; });
    this.ambientParticles(dt);
    this.updateTorch(dt);
    this.updateHeatHaze();
  }

  updateTorch(dt) {
    const tr = this.torch;
    const p = this.player;
    p.torch.update(dt, tr.lit && this.state !== 'menu', p.speed || 0, this.time);
    const tp = p.thirdPerson && p.body.group.visible && this.state !== 'menu';
    if (tp) p.torch.group.visible = false; // the body holds the torch in third person
    if (tr.lit) {
      tr.time -= dt;
      if (tr.time <= 0) {
        tr.lit = false;
        this.audio.play('torchOut');
        this.ui.toast('Your torch burned out');
      }
    }
    const k = p.torch.k * (tr.lit ? Math.min(1, 0.35 + tr.time / 10) : 0.4);
    this.camera.updateMatrixWorld();
    if (tp) { p.body.group.updateMatrixWorld(); p.body.tip.getWorldPosition(this._tipPos); }
    else p.torch.tip.getWorldPosition(this._tipPos);
    const tip = this._tipPos;
    if (k > 0.05 && (tp ? p.body.torch.visible : p.torch.group.visible)) {
      this._torchAcc = (this._torchAcc || 0) + dt * 55 * k;
      let n = Math.floor(this._torchAcc);
      this._torchAcc -= n;
      if (n > 0) this.torchFire.emit(n, tip.x, tip.y - 0.03, tip.z, { r: 0.035, h: 0.02, size: [0.1 * (0.6 + k * 0.6), 0.2 * (0.6 + k * 0.6)], life: [0.28, 0.55], vy: [0.4, 0.9], heat: [0.85, 1.02], pull: 4, vx: this.dayNight.wind * 0.2 });
      if (Math.random() < dt * 4) this.fx.sparks.emit(1, { x: tip.x, y: tip.y + 0.1, z: tip.z, vy: 1.2, vSpread: [0.4, 0.4, 0.4], life: [0.4, 1], size: [0.012, 0.02], color: [1, 0.6, 0.2], gravity: -0.3, turb: 4 });
    }
    this.torchFire.update(dt, this.time, this.dayNight.wind * 0.6);
    this.torchLight.position.set(tip.x, tip.y + 0.25, tip.z);
    const fl = 0.82 + 0.18 * Math.sin(this.time * 17) * Math.sin(this.time * 6.3);
    this.torchLight.intensity = 6.5 * k * fl;
  }

  updateHeatHaze() {
    const fx = this.pipeline.fx;
    const b = this.bonfire;
    const v = this._hv || (this._hv = new THREE.Vector3());
    v.set(b.pos.x, b.pos.y + 1.9, b.pos.z);
    const dist = v.distanceTo(this.camera.position);
    v.project(this.camera);
    const vis = v.z < 1 && Math.abs(v.x) < 1.4 && Math.abs(v.y) < 1.4;
    fx.uHeat.value.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, clamp(1.6 / Math.max(dist, 0.5), 0.03, 0.6), vis ? b.intensity * clamp(1 - dist / 35, 0, 1) : 0);
  }

  onScare(fake = false) {
    this.scareFx = 1;
    this.player.addShake(1.3);
    if (!fake) this.hurt = Math.max(this.hurt, 0.6);
    this.sanity.hit(fake ? 8 : 15);
  }

  lightTorch() {
    const tr = this.torch;
    if (tr.lit) { this.ui.toast('Your torch is already burning'); return; }
    if (this.bonfire.out) { this.ui.toast('The fire is dead. Nothing to light a torch with'); return; }
    if (this.inventory.wood < 1) { this.ui.toast('You need 1 log to make a torch'); return; }
    this.inventory.remove(1);
    tr.lit = true;
    tr.time = tr.max;
    this.audio.play('torchLight');
    this.playerNoise('torch');
    bus.emit('torch:lit');
  }

  ambientParticles(dt) {
    const cam = this.camera.position;
    this._moteAcc = (this._moteAcc || 0) + dt * 7;
    const ffly = this.level.env.fireflies && this.dayNight.nightness < 0.85;
    while (this._moteAcc > 1) {
      this._moteAcc--;
      const a = Math.random() * Math.PI * 2, d = 2 + Math.random() * 16;
      const x = cam.x + Math.cos(a) * d, z = cam.z + Math.sin(a) * d;
      const y = this.world.height(x, z) + 0.3 + Math.random() * 2.5;
      if (ffly) {
        this.fx.motes.emit(1, { x, y, z, vSpread: [0.3, 0.15, 0.3], life: [3, 6], size: [0.05, 0.08], color: [0.75, 1, 0.35], alpha: 0.9, turb: 0.8, fadeIn: 0.3 });
      } else {
        const blood = this.level.id === 7;
        this.fx.motes.emit(1, { x, y: y + 1, z, vx: this.dayNight.wind * 0.6, vy: -0.08, vSpread: [0.2, 0.05, 0.2], life: [4, 7], size: [0.018, 0.03], color: blood ? [0.9, 0.35, 0.25] : [0.55, 0.6, 0.7], alpha: 0.6, turb: 0.4, fadeIn: 0.3 });
      }
    }
    // chimney smoke
    this._chimAcc = (this._chimAcc || 0) + dt * 2;
    if (this._chimAcc > 1 && !this.world.cabin.breakables.find((b) => b.kind === 'chimney')?.broken) {
      this._chimAcc = 0;
      const c = this.world.cabin.chimneyTop;
      this.fx.smoke.emit(1, { x: c.x, y: c.y + this.world.cabin.group.position.y, z: c.z, spread: [0.1, 0, 0.1], vx: this.dayNight.wind * 0.9, vy: 0.8, vSpread: [0.1, 0.2, 0.1], life: [5, 8], size: [0.35, 0.5], sizeEnd: 5, color: [0.42, 0.43, 0.47], alpha: 0.3, turb: 0.4, fadeIn: 0.15, fadePow: 1.2 });
    }
  }

  // One-time automatic quality downgrade on slow machines (unless the player picked a quality).
  autoQuality(dt) {
    if (this.save.data.qualityChosen || this._aqDone) return;
    this._aq = this._aq || { t: 0, n: 0, sum: 0 };
    const a = this._aq;
    a.t += dt;
    if (a.t < 1.5) return;
    a.n++;
    a.sum += dt;
    if (a.t < 5) return;
    this._aqDone = true;
    const fps = a.n / a.sum;
    const q = this.save.settings.quality;
    const next = fps < 24 ? 'low' : fps < 40 && q === 'high' ? 'medium' : null;
    if (next && next !== q) {
      this.applySettings({ quality: next });
      this.ui.syncSettings();
    }
  }

  updateMenu(dt) {
    this.menuT += dt;
    this.autoQuality(dt);
    const a = 0.36 + Math.sin(this.menuT * 0.045) * 0.12;
    const R = 15.5 + Math.sin(this.menuT * 0.03) * 1.2;
    this.camera.position.set(Math.sin(a) * R, this.world.height(Math.sin(a) * R, 4 + Math.cos(a) * R) + 2.1 + Math.sin(this.menuT * 0.1) * 0.15, 4 + Math.cos(a) * R);
    this.camera.lookAt(-3.6, 2.9, 3.5);
    this.player.axe.pivot.visible = false;
    this.player.body.group.visible = false;
    this.bonfire.fuel = Math.max(this.bonfire.fuel, 75);
    this.updateWorld(dt, true);
    this.ghosts.danger = 0;
    const fx = this.pipeline.fx;
    fx.uDanger.value = 0.12;
    fx.uDamage.value = 0;
    this.audio.updateListener(this.camera);
    this.audio.update(dt, this.audioState(0.15));
    // the watcher's eyes breathe
    if (this.showcase) this.showcase.eyeMats[1].opacity = 0.4 + Math.sin(this.menuT * 0.8) * 0.15;
  }

  audioState(danger) {
    return {
      danger, darkness: this.dayNight.darkness, nightness: this.dayNight.nightness, wind: this.dayNight.wind, time: this.time,
      fireI: this.bonfire.out ? 0 : this.bonfire.intensity, firePos: this.bonfire.pos, listener: this.camera.position,
      level: this.level.id, alive: this.player.alive, torchI: this.torch.lit ? this.player.torch.k : 0,
      rain: this.rain.active, inside: this.world.cabin.isInside(this.camera.position.x, this.camera.position.z),
      stamina: this.player.stamina, insane: this.sanity.insanity,
    };
  }

  // Context-sensitive interaction under the crosshair: logs, items, the door, the bed.
  interaction() {
    const p = this.player;
    const cab = this.world.cabin;
    if (p.hidden) return { kind: 'unhide', prompt: '<kbd>E</kbd>Come out from under the bed' };
    const log = this.wood.target, item = this.pickups.target;
    if (log && (!item || log.mesh.position.distanceTo(p.eyeCam.position) < item.group.position.distanceTo(p.eyeCam.position))) {
      return { kind: 'log', obj: log, prompt: this.inventory.full ? 'Your arms are full. Feed the fire first' : '<kbd>E</kbd>Collect log' };
    }
    if (item) {
      const names = { note: 'Read the page', herb: 'Eat the glowing herbs', oil: 'Take the oil', salt: 'Take the salt' };
      return { kind: 'item', obj: item, prompt: `<kbd>E</kbd>${names[item.type]}` };
    }
    const dc = cab.doorCenter;
    const cam = p.eyeCam.position;
    const dx = dc.x - cam.x, dz = dc.z - cam.z, dd = Math.hypot(dx, dz);
    const f = p.forward;
    if (dd < 2.7 && (dx * f.x + dz * f.z) / (dd || 1) > 0.35) {
      if (cab.barricade > 0) return { kind: 'door', prompt: `Barricaded · ${Math.round(cab.barricade)}%&nbsp;&nbsp;<kbd>Hold E</kbd>Pull the boards off` };
      let pr = `<kbd>E</kbd>${cab.doorOpen ? 'Close' : 'Open'} the door`;
      if (this.inventory.wood >= 2) pr += '&nbsp;&nbsp;<kbd>Hold E</kbd>Barricade · 2 logs';
      return { kind: 'door', prompt: pr };
    }
    if (cab.isInside(p.pos.x, p.pos.z)) {
      const b = cab.bedSpot;
      const bw = cab.world(b.x, b.z);
      if (Math.hypot(p.pos.x - bw.x, p.pos.z - bw.z) < 2.0) return { kind: 'bed', prompt: '<kbd>E</kbd>Hide under the bed' };
    }
    return null;
  }

  doInteract(it, hold = false) {
    const p = this.player, cab = this.world.cabin;
    switch (it.kind) {
      case 'unhide': {
        p.hidden = false;
        const w = cab.world(-1.2, -0.6);
        p.pos.set(w.x, this.world.groundAt(w.x, w.z), w.z);
        this.audio.play('rustle', p.pos);
        break;
      }
      case 'bed': {
        p.hidden = true;
        const w = cab.world(-2.05, -0.72);
        p.pos.set(w.x, this.world.groundAt(w.x, w.z), w.z);
        p.yaw = Math.atan2(-((-1.38) - (-2.05)), -(2.4 - (-0.72)));
        p.pitch = 0.05;
        this.audio.play('rustle', p.pos);
        this.playerNoise('crouch');
        bus.emit('player:hide');
        break;
      }
      case 'log':
        if (this.inventory.full) this.ui.toast('You cannot carry any more wood');
        else if (this.wood.collect(it.obj)) { this.inventory.add(1); this.levels.onCollect(); this.audio.play('logPickup'); this.playerNoise('logPickup'); }
        break;
      case 'item': {
        const item = this.pickups.collect(it.obj);
        if (!item) break;
        this.pickupsTaken.add(item.id);
        if (item.type === 'note') {
          const note = NOTES.find((n) => n.id === item.noteId);
          const d = this.save.data;
          d.notes = [...new Set([...(d.notes || []), note.id])];
          this.save.persist();
          this.levels.stats.notes++;
          bus.emit('note');
          this.sanity.restore(5);
          this.openNote(note);
        } else if (item.type === 'herb') {
          p.heal(25);
          this.sanity.restore(15);
          this.audio.play('herb');
          bus.emit('herb');
        } else if (item.type === 'oil') {
          this.inventory.oil++;
          this.audio.play('logPickup');
          this.ui.toast('Oil: press F at the bonfire (with no wood in hand) to pour it');
        } else {
          this.inventory.salt++;
          this.audio.play('logPickup');
          this.ui.toast('Salt: press G to pour a ring nothing can cross');
        }
        break;
      }
      case 'door':
        if (hold) {
          if (cab.barricade > 0) {
            cab.setBarricade(0);
            this.inventory.add(1);
            this.audio.play('hammer', cab.doorCenter);
            this.noise.emit(cab.doorCenter.x, cab.doorCenter.z, 'barricade', { mul: 0.6 });
          } else if (this.inventory.wood >= 2) {
            if (cab.doorOpen) cab.setDoor(false);
            this.inventory.remove(2);
            cab.setBarricade(100);
            this.audio.play('hammer', cab.doorCenter);
            this.noise.emit(cab.doorCenter.x, cab.doorCenter.z, 'barricade');
            bus.emit('barricade');
          }
        } else if (cab.barricade > 0) this.ui.toast('The door is barricaded');
        else {
          cab.setDoor(!cab.doorOpen);
          this.audio.play(cab.doorOpen ? 'doorOpen' : 'doorClose', cab.doorCenter);
          this.noise.emit(cab.doorCenter.x, cab.doorCenter.z, 'door', { inside: true });
        }
        break;
    }
  }

  updatePlaying(dt) {
    const p = this.player;
    const inp = this.input;
    const cab = this.world.cabin;
    p.axe.pivot.visible = !p.hidden;
    // V: switch first / third person
    if (inp.wasPressed('KeyV') && p.alive) {
      const v = p.toggleView();
      this.save.setSettings({ view: v });
      if (p.hidden) this.ui.toast('Third person resumes when you leave your hiding place');
      else this.ui.toast(v === 'tp' ? 'Third-person view' : 'First-person view');
    }
    const hitNow = p.update(dt, this.time, {});
    if (p.alive && !p.hidden && (inp.clicked || inp.mouseDown)) {
      if (p.axe.swing()) { this.audio.play('axeWhoosh'); this.lastBusyT = this.time; }
    }
    const target = p.alive && !p.hidden ? this.trees.findTarget(p.eyeCam) : null;
    const pv = this.trees.updatePreview(target, p.pos, !!target);
    if (hitNow) {
      const gh = this.ghosts.axeTarget(p.eyeCam);
      const t2 = gh ? null : this.trees.findTarget(p.eyeCam, 3.1);
      if (gh) {
        const res = this.ghosts.hit(gh);
        p.axe.rebound = 1;
        p.kick = -0.05;
        p.addShake(res === 'immune' ? 0.2 : 0.35);
        this.hitStop = res === 'immune' ? 0.05 : 0.09;
        if (res !== 'immune') this.audio.play('axeFlesh', gh.pos.clone().setY(gh.pos.y + 1.2));
      } else if (t2) {
        this.trees.chop(t2, p.pos, this.mods.axePower);
        p.axe.rebound = 1;
        p.kick = -0.03;
        p.addShake(0.12);
      }
    }

    // ----- interactions -----
    this.pickups.update(dt, p.eyeCam, this.time);
    let prompt = null, warn = false, cross = target ? (pv?.danger ? 'danger' : 'tree') : 'idle';
    const it = p.alive ? this.interaction() : null;
    const fireD = Math.hypot(p.pos.x - this.bonfire.pos.x, p.pos.z - this.bonfire.pos.z);
    if (it) {
      prompt = it.prompt;
      if (it.kind === 'log' || it.kind === 'item') cross = 'log';
      if (it.kind === 'door' && this.eHold > 0.12 && inp.isDown('KeyE')) prompt = `${cab.barricade > 0 ? 'Pulling boards off' : 'Barricading'}… ${'▮'.repeat(Math.min(6, Math.floor(this.eHold / 0.15)))}`;
    } else if (fireD < 3.4 && p.alive) {
      if (this.inventory.wood > 0) {
        prompt = `<kbd>F</kbd>Feed the fire · ${this.inventory.wood} log${this.inventory.wood > 1 ? 's' : ''}`;
        if (this.bonfire.fuel > this.bonfire.maxFuel - 3) prompt = 'The fire is full';
        if (!this.torch.lit && !this.bonfire.out) prompt += '&nbsp;&nbsp;&nbsp;<kbd>T</kbd>Torch';
      } else if (this.inventory.oil > 0) prompt = '<kbd>F</kbd>Pour oil on the fire';
      else prompt = this.bonfire.out ? 'The fire is dead. Bring wood' : 'Bring wood to feed the fire';
    } else if (target && p.alive) {
      warn = !!pv?.danger;
      prompt = warn ? '<kbd>Click</kbd>Chop · it will fall on your cabin' : `<kbd>Click</kbd>Chop · ${Math.ceil(target.hp)} more`;
    }
    this.ui.prompt(prompt, warn);
    // E: tap = act on press (door acts on release), hold = barricade
    if (inp.wasPressed('KeyE')) {
      this.eHold = 0;
      this.eTarget = it;
      this.eDone = false;
      if (it && it.kind !== 'door') { this.doInteract(it); this.eDone = true; }
    }
    if (inp.isDown('KeyE') && this.eTarget && !this.eDone) {
      this.eHold += dt;
      if (this.eTarget.kind === 'door' && this.eHold > 0.9) {
        if (cab.barricade > 0 || this.inventory.wood >= 2) this.doInteract(this.eTarget, true);
        else this.ui.toast('You need 2 logs to barricade the door');
        this.eDone = true;
      }
    } else if (!inp.isDown('KeyE') && this.eTarget && !this.eDone) {
      if (this.eTarget.kind === 'door') this.doInteract(this.eTarget, false);
      this.eDone = true;
      this.eHold = 0;
    }
    if (!inp.isDown('KeyE')) this.eHold = 0;
    // F: feed wood (tap or hold), or pour oil
    this.feedT -= dt;
    if (p.alive && fireD < 3.4 && this.inventory.wood > 0 && (inp.wasPressed('KeyF') || (inp.isDown('KeyF') && this.feedT <= 0))) {
      this.feedT = 0.3;
      if (this.bonfire.fuel <= this.bonfire.maxFuel - 3) {
        const used = this.bonfire.addLogs(1);
        if (used) {
          this.inventory.remove(used);
          this.levels.onFeed(used);
          this.audio.play('fireAdd', this.bonfire.pos);
          this.noise.emit(this.bonfire.pos.x, this.bonfire.pos.z, 'feed');
          this.lastBusyT = this.time;
        }
      } else if (inp.wasPressed('KeyF')) this.ui.toast('The fire cannot take more yet');
    } else if (p.alive && fireD < 3.4 && this.inventory.oil > 0 && inp.wasPressed('KeyF')) {
      this.inventory.oil--;
      this.bonfire.pourOil();
      this.audio.play('oilPour', this.bonfire.pos);
      this.noise.emit(this.bonfire.pos.x, this.bonfire.pos.z, 'oil');
      this.lastBusyT = this.time;
      this.levels.add(25, 'Oil on the fire');
    } else if (inp.wasPressed('KeyF') && fireD >= 3.4) {
      this.ui.toast('Too far from the bonfire');
    }
    if (p.alive && inp.wasPressed('KeyT')) {
      if (fireD < 3.4) this.lightTorch();
      else this.ui.toast(this.torch.lit ? 'Your torch is burning' : 'Light a torch at the bonfire');
    }
    if (p.alive && inp.wasPressed('KeyG')) {
      if (this.inventory.salt > 0) {
        this.inventory.salt--;
        this.wards.place(p.pos.x, p.pos.z);
        this.audio.play('saltPour');
        this.playerNoise('salt');
        this.lastBusyT = this.time;
        this.levels.hint('salt', 'Nothing from the forest can cross the salt while it lasts.', 4);
      } else this.ui.toast('You have no salt');
    }

    this.updateWorld(dt);
    this.noise.update(dt);
    this.ghosts.update(dt);
    this.aiDebug.update(dt);
    const ctx = this.ghosts.buildCtx();
    this.events.update(dt, ctx);

    // ----- darkness, warmth, sanity and healing -----
    const inside = cab.isInside(p.pos.x, p.pos.z);
    if (inside) this.levels.hint('cabinin', 'The cabin is warm and steadies the mind. <b>Tap E</b> at the door to close it, <b>hold E</b> to barricade it, and hide under the bed if something gets in.', 8);
    const lampOn = cab.blackout <= 0;
    const inLight = (!this.bonfire.out && fireD < this.bonfire.lightRadius) || this.torch.lit;
    const drain = this.level.darknessDrain || 0;
    let cold = false;
    if (p.alive && drain && !inLight && !inside && (this.bonfire.out || this.dayNight.darkness > 0.7)) {
      cold = true;
      p.health -= drain * dt * (this.bonfire.out ? 1 : 0.45);
      this.hurt = Math.max(this.hurt, 0.22 + Math.sin(this.time * 3) * 0.06);
      if (p.health <= 0) { p.health = 0.01; p.damage(1, 'darkness'); }
    }
    this.sanity.update(dt, {
      inLight, inside, lampOn, darkness: this.dayNight.darkness, danger: this.ghosts.danger, watcherSeen: this.ghosts.watcherSeen,
      hidden: p.hidden, dawn: ctx.dawn, alive: p.alive, ctx,
    });
    if (p.alive && this.sanity.value <= 0) {
      p.health -= 1.2 * dt;
      if (p.health <= 0) { p.health = 0.01; p.damage(1, 'madness'); }
    }
    if (p.alive && !cold) {
      if (inLight || (inside && lampOn)) p.heal(2.0 * dt);
      else if (p.lastHurt > 8) p.heal(0.5 * dt);
    }

    // ----- midnight checkpoints -----
    for (const [h, label] of [[24, '00:00'], [27, '03:00']]) {
      if (!this.cpDone.has(h) && this.dayNight.hour >= h && p.alive && !this.levels.ended) {
        this.cpDone.add(h);
        this.saveCheckpoint(label);
      }
    }

    this.levels.update(dt);

    // ----- post FX + audio + HUD -----
    this.hurt = Math.max(0, this.hurt - dt * 0.9);
    const danger = this.ghosts.danger;
    const fx = this.pipeline.fx;
    fx.uDanger.value = damp(fx.uDanger.value, clamp(danger * 0.9 + (p.health < 30 ? 0.3 : 0), 0, 1), 3, dt);
    fx.uDamage.value = this.hurt * 0.85;
    fx.uVig.value = damp(fx.uVig.value, p.hidden ? 1.7 : 0.85, 4, dt);
    fx.uInsane.value = damp(fx.uInsane.value, clamp((this.sanity.insanity - 0.4) / 0.6, 0, 1), 1.5, dt);
    this.scareFx = Math.max(0, this.scareFx - dt * 2.2);
    fx.uAber.value = 1 + this.scareFx * 7;
    this.audio.updateListener(this.camera);
    this.audio.update(dt, this.audioState(danger));
    const dn = this.dayNight;
    const boss = this.ghosts.boss;
    this.ui.update({
      clock: dn.clockString(), progress: dn.progress, remaining: (1 - dn.progress) * dn.duration,
      health: p.health, house: this.house.frac, stamina: p.stamina, wood: this.inventory.wood, capacity: this.inventory.capacity,
      fuel: this.bonfire.fuelFrac, fireOut: this.bonfire.out, danger, alert: this.ghosts.alert, noise: this.noise.playerLevel, crouch: p.crouching, objectives: this.levels.objectiveStatus(), cross, hurt: this.hurt * 0.7,
      torch: this.torch.lit ? this.torch.time / this.torch.max : -1, score: this.levels.score,
      sanity: this.sanity.value, oil: this.inventory.oil, salt: this.inventory.salt,
      boss: boss && boss.active ? boss.hp / boss.maxHp : null,
    });
  }

  updateAftermath(dt) {
    const p = this.player;
    this.dayNight.flash = 0;
    this.pipeline.fx.uFlash.value = 0;
    this.pipeline.fx.uInsane.value = Math.max(0, this.pipeline.fx.uInsane.value - dt);
    this.pipeline.fx.uAber.value = 1;
    p.update(dt, this.time, {});
    this.updateWorld(dt, this.state !== 'won');
    if (this.state === 'dying' || this.state === 'won') this.ghosts.update(dt);
    const fx = this.pipeline.fx;
    this.hurt = Math.max(0, this.hurt - dt * 0.4);
    fx.uDamage.value = this.state === 'won' ? 0 : this.hurt;
    fx.uDanger.value = damp(fx.uDanger.value, this.state === 'won' ? 0 : 0.6, 2, dt);
    this.audio.updateListener(this.camera);
    this.audio.update(dt, this.audioState(this.state === 'won' ? 0 : this.ghosts.danger));
  }
}
