import * as THREE from 'three';
import { clamp, lerp, smoothstep, damp, fbm } from '../core/MathUtil.js';

const C = (h) => new THREE.Color(h);
// Lighting keyframes by sun elevation.
const STOPS = [
  { e: -0.4, zen: C(0x050a17), hor: C(0x1b2640), sky: C(0x41557f), gnd: C(0x12161c), hemi: 1.15, light: C(0xa9bfe8), li: 0.85, fog: C(0x162034), cloud: C(0x222c44) },
  { e: -0.12, zen: C(0x0b1230), hor: C(0x3a3352), sky: C(0x454a70), gnd: C(0x101014), hemi: 0.9, light: C(0x8a90c0), li: 0.35, fog: C(0x231f34), cloud: C(0x2e2844) },
  { e: -0.02, zen: C(0x1c2654), hor: C(0x9a5468), sky: C(0x6a5a7a), gnd: C(0x1a1612), hemi: 0.85, light: C(0xd08070), li: 0.35, fog: C(0x3c2c40), cloud: C(0x5a3a50) },
  { e: 0.1, zen: C(0x3f5a8c), hor: C(0xf0a062), sky: C(0xc49a7a), gnd: C(0x3a3022), hemi: 0.7, light: C(0xffb070), li: 1.7, fog: C(0x9a7a6a), cloud: C(0xd09070) },
  { e: 0.35, zen: C(0x3d6fa6), hor: C(0xb6c8d4), sky: C(0xbcd2e8), gnd: C(0x4a4232), hemi: 1.0, light: C(0xfff1dd), li: 2.4, fog: C(0xa6b6c0), cloud: C(0xe0e6ee) },
];

// Dynamic day/night cycle + darkness model. Owns the sky uniforms, lights and fog.
export class DayNight {
  constructor(scene, sky) {
    this.scene = scene;
    this.sky = sky;
    this.hemi = new THREE.HemisphereLight(0x2c3a5c, 0x0b0d10, 0.5);
    this.dir = new THREE.DirectionalLight(0x9fb4e0, 0.4);
    const d = this.dir;
    d.castShadow = true;
    d.shadow.mapSize.set(2048, 2048);
    const s = d.shadow.camera;
    s.left = -42; s.right = 42; s.top = 42; s.bottom = -42; s.near = 1; s.far = 220;
    d.shadow.bias = -0.0006;
    d.shadow.normalBias = 0.04;
    scene.add(this.hemi, d, d.target);
    this.fog = new THREE.FogExp2(0x0d1320, 0.02);
    scene.fog = this.fog;
    this.hour = 20;
    this.darkness = 0;
    this.nightness = 1;
    this.wind = 0.4;
    this.flash = 0;
    this.windBoost = 0;
    this.cur = {};
    for (const k of ['zen', 'hor', 'sky', 'gnd', 'light', 'fog', 'cloud']) this.cur[k] = new THREE.Color();
    this.moonDir = new THREE.Vector3(0.45, 0.42, -0.78).normalize();
    this.sunDir = new THREE.Vector3();
    this.configure({ startHour: 20, endHour: 30, duration: 300, env: {} });
  }

  configure(level) {
    this.startHour = level.startHour;
    this.endHour = level.endHour;
    this.duration = level.duration;
    this.env = level.env || {};
    this.hour = this.startHour;
    this.elapsed = 0;
    this.moonColor = new THREE.Color(this.env.moonColor ?? 0xdfe8ff);
    this.lightTint = new THREE.Color(this.env.lightTint ?? 0xffffff);
    this.fogTint = new THREE.Color(this.env.fogTint ?? 0xffffff);
    this.sky.uniforms.uMoonColor.value.copy(this.moonColor);
    this.sky.uniforms.uCloud.value = this.env.cloud ?? 0.5;
    this.smoothDark = 0;
    this.update(0, { fireStrength: 1, playerPos: new THREE.Vector3(), time: 0 });
  }

  get progress() { return clamp(this.elapsed / this.duration, 0, 1); }
  get done() { return this.elapsed >= this.duration; }

  clockString() {
    const h = Math.floor(this.hour) % 24;
    const m = Math.floor((this.hour % 1) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  setHour(h) {
    this.hour = h;
    this.elapsed = ((h - this.startHour) / (this.endHour - this.startHour)) * this.duration;
  }

  update(dt, { fireStrength, playerPos, time, frozen = false }) {
    if (!frozen) {
      this.elapsed += dt;
      this.hour = lerp(this.startHour, this.endHour, this.progress);
    }
    const H = this.hour;
    const e = Math.sin(((H - 6) / 24) * Math.PI * 2);
    const phi = ((H - 18) / 12) * Math.PI;
    this.sunDir.set(Math.sin(phi) * 0.8 + 0.3, e, -Math.cos(phi)).normalize();
    this.elevation = e;

    // interpolate keyframes
    let a = STOPS[0], b = STOPS[STOPS.length - 1], t = 0;
    if (e <= STOPS[0].e) { a = b = STOPS[0]; }
    else if (e >= b.e) { a = b; }
    else {
      for (let i = 0; i < STOPS.length - 1; i++) {
        if (e >= STOPS[i].e && e <= STOPS[i + 1].e) { a = STOPS[i]; b = STOPS[i + 1]; t = (e - a.e) / (b.e - a.e); break; }
      }
    }
    const c = this.cur;
    for (const k of ['zen', 'hor', 'sky', 'gnd', 'light', 'fog', 'cloud']) c[k].copy(a[k]).lerp(b[k], t);
    const hemiI = lerp(a.hemi, b.hemi, t);
    const lightI = lerp(a.li, b.li, t);

    this.nightness = smoothstep(0.08, -0.25, e);
    // Darkness: deep night with a weak fire is darkest.
    const target = clamp(this.nightness * (1 - 0.7 * fireStrength), 0, 1);
    this.smoothDark = damp(this.smoothDark, target, 1.5, dt || 1);
    this.darkness = this.smoothDark;
    const dimFromFire = this.nightness * (1 - fireStrength) * 0.55;
    const env = this.env;
    const nightMix = this.nightness;

    // night tint per level (blood moon, haunted green, etc.)
    if (env.nightSky) {
      const tint = new THREE.Color(env.nightSky);
      c.hor.lerp(tint, nightMix * 0.6);
      c.fog.lerp(tint.clone().multiplyScalar(0.8), nightMix * 0.55);
      c.cloud.lerp(tint, nightMix * 0.4);
    }
    c.fog.multiply(this.fogTint);

    const u = this.sky.uniforms;
    u.uZenith.value.copy(c.zen);
    u.uHorizon.value.copy(c.hor).multiplyScalar(1 - dimFromFire * 0.5);
    u.uGround.value.copy(c.fog).multiplyScalar(0.5);
    u.uSunDir.value.copy(this.sunDir);
    u.uMoonDir.value.copy(this.moonDir);
    u.uStars.value = smoothstep(0.02, -0.2, e) * (env.stars ?? 1);
    u.uCloudColor.value.copy(c.cloud);
    u.uTime.value = time;
    u.uMoonGlow.value = 0.6 + nightMix * 0.8;

    // directional: sun by day, moon at night, crossfading through dusk
    const sunW = smoothstep(-0.04, 0.06, e);
    const dirVec = new THREE.Vector3().copy(this.moonDir).lerp(this.sunDir, sunW).normalize();
    const moonI = (env.moonIntensity ?? 1) * 0.85;
    const li = sunW > 0.01 ? lightI : moonI * smoothstep(-0.02, -0.2, e) + lightI * 0.2;
    this.dir.color.copy(sunW > 0.5 ? c.light : this.moonColor.clone().lerp(c.light, 0.4)).multiply(this.lightTint);
    this.dir.intensity = li * (1 - dimFromFire);
    // shadow camera follows the player, snapped to texels to avoid shimmer
    const snap = 84 / 2048;
    const tx = Math.round(playerPos.x / snap) * snap, tz = Math.round(playerPos.z / snap) * snap;
    this.dir.target.position.set(tx, 0, tz);
    this.dir.position.set(tx + dirVec.x * 100, Math.max(dirVec.y, 0.25) * 100, tz + dirVec.z * 100);

    this.hemi.color.copy(c.sky).multiply(this.lightTint);
    this.hemi.groundColor.copy(c.gnd);
    this.hemi.intensity = hemiI * (1 - dimFromFire) * (env.ambient ?? 1);

    this.fog.color.copy(c.fog).multiplyScalar(1 - dimFromFire * 0.6);
    const baseDensity = lerp(0.006, env.fogDensity ?? 0.022, this.nightness);
    this.fog.density = baseDensity * (1 + dimFromFire * 1.1);

    // wind gusts (+ scripted gust events)
    this.windBoost = Math.max(0, this.windBoost - (dt || 0) * 0.35);
    this.wind = (env.wind ?? 0.4) * (0.6 + 0.8 * fbm(time * 0.08, 3.3, 3, 2)) + this.windBoost;
    // lightning
    if (this.flash > 0.001) {
      const f = this.flash;
      this.hemi.intensity += f * 3.2;
      this.dir.intensity += f * 5;
      this.dir.color.lerp(new THREE.Color(0xdfe8ff), Math.min(1, f));
      const pale = new THREE.Color(0x8c9ab8);
      u.uZenith.value.lerp(pale, f * 0.5);
      u.uHorizon.value.lerp(pale, f * 0.7);
      u.uCloudColor.value.lerp(new THREE.Color(0xc0cbe0), f * 0.8);
      this.fog.color.lerp(pale, f * 0.5);
    }
  }
}
