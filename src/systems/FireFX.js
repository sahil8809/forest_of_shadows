import * as THREE from 'three';

const VS = /* glsl */ `
  attribute float aAge; attribute float aSize; attribute float aSeed; attribute float aHeat;
  uniform float uScale;
  varying float vAge; varying float vSeed; varying float vHeat; varying float vDepth;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float grow = mix(0.5, 1.0, smoothstep(0.0, 0.22, aAge)) * mix(1.0, 0.3, smoothstep(0.45, 1.0, aAge));
    gl_PointSize = aSize * grow * uScale / max(-mv.z, 0.05);
    gl_Position = projectionMatrix * mv;
    vAge = aAge; vSeed = aSeed; vHeat = aHeat; vDepth = -mv.z;
  }
`;
const FS = /* glsl */ `
  uniform sampler2D uAtlas; uniform float uBright; uniform vec3 fogColor; uniform float fogDensity;
  varying float vAge; varying float vSeed; varying float vHeat; varying float vDepth;
  // black-body-ish ramp: dull red -> orange -> yellow -> pale core
  vec3 ramp(float t){
    vec3 c = mix(vec3(0.32, 0.025, 0.0), vec3(0.95, 0.22, 0.02), smoothstep(0.0, 0.32, t));
    c = mix(c, vec3(1.0, 0.5, 0.1), smoothstep(0.28, 0.58, t));
    c = mix(c, vec3(1.0, 0.78, 0.38), smoothstep(0.58, 0.86, t));
    c = mix(c, vec3(1.0, 0.93, 0.78), smoothstep(0.86, 1.0, t));
    return c;
  }
  void main(){
    vec2 pc = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);
    if (fract(vSeed * 7.13) > 0.5) pc.x = 1.0 - pc.x;
    float frame = floor(fract(vSeed) * 8.0);
    vec2 cell = vec2(mod(frame, 4.0), floor(frame / 4.0));
    float d = texture2D(uAtlas, (cell + clamp(pc, 0.01, 0.99)) / vec2(4.0, 2.0)).r;
    float fade = smoothstep(0.0, 0.1, vAge) * (1.0 - smoothstep(0.5, 1.0, vAge));
    float temp = clamp(d * vHeat * (1.05 - vAge * 0.95), 0.0, 1.0);
    vec3 col = ramp(temp);
    float a = d * fade;
    if (a < 0.003) discard;
    float ff = 1.0 - exp(-fogDensity * fogDensity * vDepth * vDepth);
    gl_FragColor = vec4(col * uBright * (1.0 - ff), a);
  }
`;

// Particle flame: many short-lived flame tongues that rise, wobble, converge and cool from white to red.
// Used by the bonfire and the hand torch.
export class FireFX {
  constructor(atlas, capacity = 260, bright = 0.6) {
    this.cap = capacity;
    this.n = 0;
    const f = (k = 1) => new Float32Array(capacity * k);
    this.p = f(3); this.v = f(3); this.o = f(2);
    this.age = f(); this.life = f(); this.size = f(); this.seed = f(); this.heat = f(); this.pull = f();
    this.geo = new THREE.BufferGeometry();
    const dyn = (arr, k) => new THREE.BufferAttribute(arr, k).setUsage(THREE.DynamicDrawUsage);
    this.aPos = dyn(f(3), 3); this.aAge = dyn(f(), 1); this.aSize = dyn(f(), 1); this.aSeed = dyn(f(), 1); this.aHeat = dyn(f(), 1);
    this.geo.setAttribute('position', this.aPos);
    this.geo.setAttribute('aAge', this.aAge);
    this.geo.setAttribute('aSize', this.aSize);
    this.geo.setAttribute('aSeed', this.aSeed);
    this.geo.setAttribute('aHeat', this.aHeat);
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uAtlas: { value: atlas }, uScale: { value: 600 }, uBright: { value: bright } }]),
      vertexShader: VS,
      fragmentShader: FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
  }

  setScale(s) { this.mat.uniforms.uScale.value = s; }

  // o: { r (spawn radius), size:[a,b], life:[a,b], vy:[a,b], heat:[a,b], pull, vx, vz }
  emit(count, x, y, z, o) {
    const R = Math.random;
    for (let k = 0; k < count; k++) {
      if (this.n >= this.cap) return;
      const i = this.n++;
      const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * (o.r ?? 0.3);
      this.p[i * 3] = x + Math.cos(a) * rr;
      this.p[i * 3 + 1] = y + R() * (o.h ?? 0.1);
      this.p[i * 3 + 2] = z + Math.sin(a) * rr;
      this.o[i * 2] = x; this.o[i * 2 + 1] = z;
      this.v[i * 3] = (o.vx ?? 0) + (R() - 0.5) * 0.3;
      this.v[i * 3 + 1] = o.vy[0] + R() * (o.vy[1] - o.vy[0]);
      this.v[i * 3 + 2] = (o.vz ?? 0) + (R() - 0.5) * 0.3;
      this.age[i] = 0;
      this.life[i] = o.life[0] + R() * (o.life[1] - o.life[0]);
      this.size[i] = o.size[0] + R() * (o.size[1] - o.size[0]);
      this.seed[i] = R();
      const centre = 1 - rr / Math.max(o.r ?? 0.3, 1e-3);
      this.heat[i] = (o.heat[0] + R() * (o.heat[1] - o.heat[0])) * (0.8 + 0.25 * centre);
      this.pull[i] = o.pull ?? 2.2;
    }
  }

  _copy(d, s) {
    for (let k = 0; k < 3; k++) { this.p[d * 3 + k] = this.p[s * 3 + k]; this.v[d * 3 + k] = this.v[s * 3 + k]; }
    this.o[d * 2] = this.o[s * 2]; this.o[d * 2 + 1] = this.o[s * 2 + 1];
    this.age[d] = this.age[s]; this.life[d] = this.life[s]; this.size[d] = this.size[s];
    this.seed[d] = this.seed[s]; this.heat[d] = this.heat[s]; this.pull[d] = this.pull[s];
  }

  update(dt, time, wind = 0) {
    let n = this.n;
    for (let i = 0; i < n; i++) {
      this.age[i] += dt / this.life[i];
      if (this.age[i] >= 1) { n--; if (i !== n) this._copy(i, n); i--; }
    }
    this.n = n;
    const P = this.aPos.array;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const y = this.p[i3 + 1];
      // buoyancy, turbulence, convergence toward the flame axis, wind lean
      this.v[i3 + 1] += 1.6 * dt;
      this.v[i3] += (Math.sin(time * 9 + this.seed[i] * 40 + y * 4) * 1.6 + (this.o[i * 2] - this.p[i3]) * this.pull[i] + wind * 1.2) * dt;
      this.v[i3 + 2] += (Math.cos(time * 8 + this.seed[i] * 31 + y * 3.5) * 1.6 + (this.o[i * 2 + 1] - this.p[i3 + 2]) * this.pull[i]) * dt;
      const dr = Math.max(0, 1 - 2.2 * dt);
      this.v[i3] *= dr; this.v[i3 + 2] *= dr;
      this.p[i3] += this.v[i3] * dt;
      this.p[i3 + 1] += this.v[i3 + 1] * dt;
      this.p[i3 + 2] += this.v[i3 + 2] * dt;
      P[i3] = this.p[i3]; P[i3 + 1] = this.p[i3 + 1]; P[i3 + 2] = this.p[i3 + 2];
      this.aAge.array[i] = this.age[i];
      this.aSize.array[i] = this.size[i];
      this.aSeed.array[i] = this.seed[i];
      this.aHeat.array[i] = this.heat[i];
    }
    this.geo.setDrawRange(0, n);
    if (n) {
      this.aPos.needsUpdate = true; this.aAge.needsUpdate = true; this.aSize.needsUpdate = true;
      this.aSeed.needsUpdate = true; this.aHeat.needsUpdate = true;
    }
  }

  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
}
