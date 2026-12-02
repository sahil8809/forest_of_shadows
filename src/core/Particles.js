import * as THREE from 'three';

// CPU-simulated point particles with per-particle size, colour and alpha.
// Used for sparks, smoke, wood chips, dust, mist, leaves and ghost wisps.
export class ParticleSystem {
  constructor(capacity, { texture, additive = false, renderOrder = 0, fog = true } = {}) {
    this.cap = capacity;
    this.n = 0;
    const f = (k = 1) => new Float32Array(capacity * k);
    this.p = f(3); this.v = f(3);
    this.life = f(); this.max = f(); this.s0 = f(); this.s1 = f();
    this.c = f(3); this.a0 = f(); this.grav = f(); this.drag = f(); this.turb = f(); this.fin = f(); this.fpow = f();
    this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(f(3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(f(4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(f(1), 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.aPos);
    this.geo.setAttribute('aColor', this.aCol);
    this.geo.setAttribute('aSize', this.aSize);
    this.geo.setDrawRange(0, 0);
    this.additive = additive;
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: texture }, uScale: { value: 600 } }]),
      vertexShader: /* glsl */ `
        attribute float aSize; attribute vec4 aColor;
        uniform float uScale;
        varying vec4 vColor; varying float vDepth;
        void main(){
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mvPosition.z, 0.1);
          gl_Position = projectionMatrix * mvPosition;
          vColor = aColor; vDepth = -mvPosition.z;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 fogColor; uniform float fogDensity;
        varying vec4 vColor; varying float vDepth;
        void main(){
          vec4 t = texture2D(uMap, gl_PointCoord);
          float a = t.a * vColor.a;
          if (a < 0.004) discard;
          float ff = ${fog ? '1.0 - exp(-fogDensity * fogDensity * vDepth * vDepth)' : '0.0'};
          vec3 col = vColor.rgb * t.rgb;
          ${additive ? 'col *= (1.0 - ff);' : 'col = mix(col, fogColor, ff);'}
          gl_FragColor = vec4(col, a);
        }`,
      transparent: true,
      depthWrite: false,
      fog: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
  }

  setScale(s) { this.mat.uniforms.uScale.value = s; }

  emit(count, o) {
    const rnd = Math.random;
    for (let k = 0; k < count; k++) {
      if (this.n >= this.cap) return;
      const i = this.n++;
      const sp = o.spread || [0, 0, 0];
      this.p[i * 3] = o.x + (rnd() - 0.5) * 2 * sp[0];
      this.p[i * 3 + 1] = o.y + (rnd() - 0.5) * 2 * sp[1];
      this.p[i * 3 + 2] = o.z + (rnd() - 0.5) * 2 * sp[2];
      const vs = o.vSpread || [0, 0, 0];
      this.v[i * 3] = (o.vx || 0) + (rnd() - 0.5) * 2 * vs[0];
      this.v[i * 3 + 1] = (o.vy || 0) + (rnd() - 0.5) * 2 * vs[1];
      this.v[i * 3 + 2] = (o.vz || 0) + (rnd() - 0.5) * 2 * vs[2];
      const life = o.life ? o.life[0] + rnd() * (o.life[1] - o.life[0]) : 1;
      this.life[i] = life; this.max[i] = life;
      const s = o.size ? o.size[0] + rnd() * (o.size[1] - o.size[0]) : 0.2;
      this.s0[i] = s; this.s1[i] = s * (o.sizeEnd ?? 1);
      const c = o.color || [1, 1, 1];
      const cv = o.colorVar || 0;
      const shade = 1 - rnd() * cv;
      this.c[i * 3] = c[0] * shade; this.c[i * 3 + 1] = c[1] * shade; this.c[i * 3 + 2] = c[2] * shade;
      this.a0[i] = o.alpha ?? 1;
      this.grav[i] = o.gravity ?? 0;
      this.drag[i] = o.drag ?? 0;
      this.turb[i] = o.turb ?? 0;
      this.fin[i] = o.fadeIn ?? 0.08;
      this.fpow[i] = o.fadePow ?? 1;
    }
  }

  _copy(dst, src) {
    for (let k = 0; k < 3; k++) {
      this.p[dst * 3 + k] = this.p[src * 3 + k];
      this.v[dst * 3 + k] = this.v[src * 3 + k];
      this.c[dst * 3 + k] = this.c[src * 3 + k];
    }
    this.life[dst] = this.life[src]; this.max[dst] = this.max[src];
    this.s0[dst] = this.s0[src]; this.s1[dst] = this.s1[src]; this.a0[dst] = this.a0[src];
    this.grav[dst] = this.grav[src]; this.drag[dst] = this.drag[src]; this.turb[dst] = this.turb[src];
    this.fin[dst] = this.fin[src]; this.fpow[dst] = this.fpow[src];
  }

  update(dt, time = 0, groundFn = null) {
    let n = this.n;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        n--;
        if (i !== n) this._copy(i, n);
        i--;
      }
    }
    this.n = n;
    const P = this.aPos.array, C = this.aCol.array, S = this.aSize.array;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.v[i3] *= dr; this.v[i3 + 1] *= dr; this.v[i3 + 2] *= dr;
      this.v[i3 + 1] -= this.grav[i] * dt;
      if (this.turb[i] > 0) {
        const tb = this.turb[i];
        this.v[i3] += Math.sin(time * 3.1 + this.p[i3 + 1] * 2.3 + i) * tb * dt;
        this.v[i3 + 2] += Math.cos(time * 2.7 + this.p[i3 + 1] * 1.9 + i * 1.3) * tb * dt;
      }
      this.p[i3] += this.v[i3] * dt;
      this.p[i3 + 1] += this.v[i3 + 1] * dt;
      this.p[i3 + 2] += this.v[i3 + 2] * dt;
      if (groundFn && this.grav[i] > 0) {
        const gy = groundFn(this.p[i3], this.p[i3 + 2]) + 0.03;
        if (this.p[i3 + 1] < gy) {
          this.p[i3 + 1] = gy;
          this.v[i3] *= 0.5; this.v[i3 + 2] *= 0.5;
          this.v[i3 + 1] = Math.abs(this.v[i3 + 1]) * 0.25;
        }
      }
      const t = 1 - this.life[i] / this.max[i];
      const a = this.a0[i] * Math.min(1, t / Math.max(this.fin[i], 1e-3)) * Math.pow(1 - t, this.fpow[i]);
      P[i3] = this.p[i3]; P[i3 + 1] = this.p[i3 + 1]; P[i3 + 2] = this.p[i3 + 2];
      C[i * 4] = this.c[i3]; C[i * 4 + 1] = this.c[i3 + 1]; C[i * 4 + 2] = this.c[i3 + 2]; C[i * 4 + 3] = a;
      S[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
    }
    this.geo.setDrawRange(0, n);
    if (n > 0) {
      this.aPos.needsUpdate = true;
      this.aCol.needsUpdate = true;
      this.aSize.needsUpdate = true;
    }
  }

  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
}
