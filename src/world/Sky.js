import * as THREE from 'three';

// Procedural sky dome: gradient, stars, moon with craters, soft moving clouds, sun glow.
export class Sky {
  constructor() {
    this.uniforms = {
      uZenith: { value: new THREE.Color(0x050812) },
      uHorizon: { value: new THREE.Color(0x141c30) },
      uGround: { value: new THREE.Color(0x05070a) },
      uSunDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonDir: { value: new THREE.Vector3(0.3, 0.6, -0.7).normalize() },
      uSunColor: { value: new THREE.Color(0xffa060) },
      uMoonColor: { value: new THREE.Color(0xdfe8ff) },
      uStars: { value: 1 },
      uTime: { value: 0 },
      uCloud: { value: 0.5 },
      uCloudColor: { value: new THREE.Color(0x2a3248) },
      uMoonGlow: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main(){
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith, uHorizon, uGround, uSunDir, uMoonDir, uSunColor, uMoonColor, uCloudColor;
        uniform float uStars, uTime, uCloud, uMoonGlow;
        varying vec3 vDir;
        float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float s = 0.0, a = 0.5; for(int i=0;i<5;i++){ s += a*n2(p); p *= 2.03; a *= 0.5; } return s; }
        void main(){
          vec3 d = normalize(vDir);
          float e = d.y;
          vec3 col = mix(uHorizon, uZenith, pow(clamp(e, 0.0, 1.0), 0.5));
          if (e < 0.0) col = mix(uHorizon, uGround, clamp(-e * 5.0, 0.0, 1.0));
          // sun glow (dusk/dawn)
          float sd = max(dot(d, uSunDir), 0.0);
          col += uSunColor * (pow(sd, 6.0) * 0.55 + pow(sd, 120.0) * 2.0) * smoothstep(-0.25, 0.05, uSunDir.y);
          // stars
          if (e > 0.0 && uStars > 0.01) {
            vec3 sp = d * 220.0;
            vec3 cell = floor(sp);
            float h = hash(cell);
            if (h > 0.965) {
              vec3 f = fract(sp) - 0.5;
              float tw = 0.6 + 0.4 * sin(uTime * (1.5 + h * 6.0) + h * 80.0);
              float s = smoothstep(0.16, 0.0, length(f)) * tw * (h - 0.965) * 28.0;
              col += vec3(0.85, 0.9, 1.0) * s * uStars * smoothstep(0.0, 0.25, e);
            }
          }
          // moon
          float md = dot(d, uMoonDir);
          float msz = 0.9985;
          float disc = smoothstep(msz, msz + 0.0004, md);
          if (disc > 0.0) {
            vec3 t1 = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
            vec3 t2 = cross(uMoonDir, t1);
            vec2 mp = vec2(dot(d, t1), dot(d, t2)) * 40.0;
            float crater = fbm(mp * 1.8 + 3.0);
            col = mix(col, uMoonColor * (0.75 + crater * 0.45) * 1.6, disc);
          }
          col += uMoonColor * (pow(max(md, 0.0), 900.0) * 0.6 + pow(max(md, 0.0), 40.0) * 0.06 + pow(max(md,0.0), 6.0) * 0.022) * uMoonGlow;
          // clouds
          if (e > 0.0) {
            vec2 cp = d.xz / (e + 0.12) * 1.6 + vec2(uTime * 0.008, uTime * 0.003);
            float c = fbm(cp);
            float cm = smoothstep(0.5, 0.82, c) * uCloud * smoothstep(0.0, 0.25, e);
            vec3 cc = uCloudColor + uMoonColor * pow(max(md, 0.0), 8.0) * 0.25 + uSunColor * pow(sd, 3.0) * 0.4 * smoothstep(-0.2, 0.1, uSunDir.y);
            col = mix(col, cc, cm * 0.8);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
}
