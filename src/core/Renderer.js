import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

// Final cinematic pass: chromatic aberration, vignette, grain, danger grading, damage flash, fades.
const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.03 },
    uVig: { value: 0.85 },
    uDanger: { value: 0 },
    uDamage: { value: 0 },
    uFade: { value: 0 },
    uAber: { value: 1 },
    uRes: { value: new THREE.Vector2(1920, 1080) },
    uHeat: { value: new THREE.Vector4(0.5, 0.5, 0.1, 0) },
    uAspect: { value: 1.78 },
    uFlash: { value: 0 },
    uInsane: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uGrain, uVig, uDanger, uDamage, uFade, uAber, uAspect, uFlash, uInsane;
    uniform vec2 uRes;
    uniform vec4 uHeat;
    varying vec2 vUv;
    float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      // heat haze rising above the bonfire
      vec2 hd = (uv - uHeat.xy) * vec2(uAspect, 1.0);
      float hm = exp(-dot(hd, hd) / max(uHeat.z * uHeat.z, 1e-5)) * smoothstep(-uHeat.z * 0.7, uHeat.z * 0.3, uv.y - uHeat.y) * uHeat.w;
      uv += vec2(sin(uv.y * 140.0 - uTime * 10.0) * 0.6 + sin(uv.y * 60.0 + uv.x * 45.0 - uTime * 6.5) * 0.4, cos(uv.x * 95.0 + uTime * 7.0) * 0.6) * 0.0026 * hm;
      // madness: slow warping of the world
      float ins = uInsane * uInsane;
      uv += vec2(sin(uv.y * 7.0 + uTime * 1.3), cos(uv.x * 6.0 + uTime * 1.1)) * 0.007 * ins;
      vec2 d = uv - 0.5;
      float r = length(d);
      // subtle heat/fear wobble when danger is very high
      uv += vec2(sin(uv.y*40.0 + uTime*6.0), cos(uv.x*30.0 + uTime*5.0)) * 0.0012 * smoothstep(0.75,1.0,uDanger);
      float ab = uAber * (0.0015 + 0.009 * uDanger + 0.01 * uDamage) * r;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + d * ab * 2.0).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - d * ab * 2.0).b;
      // double vision
      vec3 ghost = texture2D(tDiffuse, uv + vec2(sin(uTime * 0.7), cos(uTime * 0.9)) * 0.012 * ins).rgb;
      col = mix(col, max(col, ghost), 0.55 * ins);
      col *= mix(vec3(1.0), vec3(0.9, 1.04, 0.92), uInsane * 0.6);
      float l = dot(col, vec3(0.299,0.587,0.114));
      col = mix(col, vec3(l) * vec3(0.88,0.95,1.08), uDanger * 0.4);
      float v = smoothstep(0.9, 0.22, r * (1.0 + uDanger * 0.45 + ins * (0.3 + 0.15 * sin(uTime * 2.2))));
      col *= mix(1.0, v, uVig);
      col = mix(col, vec3(0.38,0.0,0.01), uDamage * smoothstep(0.15, 0.8, r) * 0.9);
      float g = rand(floor(uv * uRes * 0.5) + fract(uTime * 7.31) * 91.0) - 0.5;
      col += g * uGrain * (1.0 + uDanger * 0.8);
      col += vec3(0.75, 0.82, 1.0) * uFlash * 0.18;
      col *= 1.0 - uFade;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class RenderPipeline {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.setSize(innerWidth, innerHeight);
    r.domElement.id = 'gl';
    container.prepend(r.domElement);

    this.scene = null;
    this.camera = null;
    this.quality = 'high';
    this.time = 0;
    this._buildComposer(4);
    addEventListener('resize', () => this.resize());
  }

  _buildComposer(samples) {
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples });
    this.composer?.dispose?.();
    this.composer = new EffectComposer(r, rt);
    this.renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.6, 0.55, 0.78);
    this.output = new OutputPass();
    this.final = new ShaderPass(FinalShader);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.output);
    this.composer.addPass(this.final);
    if (this.scene) this.setScene(this.scene, this.camera);
    this.resize();
  }

  get fx() { return this.final.uniforms; }

  setScene(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
  }

  applyQuality(q) {
    this.quality = q;
    const r = this.renderer;
    const pr = q === 'high' ? Math.min(devicePixelRatio, 1.5) : q === 'medium' ? Math.min(devicePixelRatio, 1.0) : 0.75;
    r.setPixelRatio(pr);
    r.shadowMap.enabled = q !== 'low';
    this._buildComposer(q === 'high' ? 4 : q === 'medium' ? 2 : 0);
    this.bloom.enabled = q !== 'low';
    if (this.scene) this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }

  setExposure(v) { this.renderer.toneMappingExposure = v; }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.fx.uRes.value.set(s.x, s.y);
    this.fx.uAspect.value = w / h;
    this.pixelScale = s.y / (2 * Math.tan(((this.camera?.fov || 70) * Math.PI) / 360));
  }

  render(dt) {
    this.time += dt;
    this.fx.uTime.value = this.time;
    this.composer.render(dt);
  }
}
