import * as THREE from 'three';

// Shared uniforms animated once per frame (wind, time).
export const sharedUniforms = {
  uTime: { value: 0 },
  uWind: { value: 0.5 },
};

// Injects wind sway into a standard material's vertex shader.
function addWind(mat, { start = 1.5, amount = 0.003, mode = 'height' } = {}) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uWind = sharedUniforms.uWind;
    const hExpr = mode === 'height' ? `max(position.y - ${start.toFixed(2)}, 0.0)` : 'uv.y';
    shader.vertexShader =
      'uniform float uTime;\nuniform float uWind;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 wo = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            wo = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          #endif
          float hgt = ${hExpr};
          float ph = wo.x * 0.21 + wo.z * 0.17;
          float sw = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.3 + ph * 1.7) * 0.25 + sin(uTime * 5.1 + ph * 3.1 + position.y) * 0.08;
          float k = hgt * hgt * ${amount.toFixed(5)} * uWind;
          transformed.x += sw * k;
          transformed.z += cos(uTime * 0.9 + ph * 1.3) * 0.5 * k;
        }`
      );
  };
  mat.customProgramCacheKey = () => `wind-${mode}-${start}-${amount}`;
  return mat;
}

// Fresnel rim glow so dark ghosts read against darker backgrounds.
export function addRim(mat, color, strength) {
  mat.userData.rim = { value: strength };
  mat.userData.rimColor = { value: new THREE.Color(color) };
  mat.onBeforeCompile = (s) => {
    s.uniforms.uRim = mat.userData.rim;
    s.uniforms.uRimColor = mat.userData.rimColor;
    s.fragmentShader =
      'uniform vec3 uRimColor;\nuniform float uRim;\n' +
      s.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float fres = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.4);
        totalEmissiveRadiance += uRimColor * fres * uRim;`
      );
  };
  mat.customProgramCacheKey = () => 'rim';
  return mat;
}

export function buildMaterials(T) {
  const M = {};
  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o });

  M.tree = addWind(std({ map: T.tree.map, normalMap: T.tree.normalMap, vertexColors: true, roughness: 0.95 }), { start: 1.5, amount: 0.0032 });
  M.bark = std({ map: T.tree.map, normalMap: T.tree.normalMap, roughness: 0.95 });
  M.logEnd = std({ map: T.logEnd.map, roughness: 0.9 });

  const g = T.ground;
  g.map.repeat.set(70, 70);
  g.normalMap.repeat.set(70, 70);
  M.ground = std({ map: g.map, normalMap: g.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), vertexColors: true, roughness: 1 });

  M.planks = std({ map: T.planks.map, normalMap: T.planks.normalMap, roughness: 0.85 });
  M.planksOld = std({ map: T.planks.map, normalMap: T.planks.normalMap, roughness: 0.95, color: 0x8f8984 });
  M.trim = std({ map: T.planks.map, normalMap: T.planks.normalMap, color: 0x9c8f86, roughness: 0.85 });
  M.darkWood = std({ map: T.planks.map, normalMap: T.planks.normalMap, color: 0x5c4535, roughness: 0.8 });
  M.roof = std({ map: T.roof.map, normalMap: T.roof.normalMap, roughness: 0.9 });
  M.roofOld = std({ map: T.roof.map, normalMap: T.roof.normalMap, roughness: 0.95, color: 0x7a7470 });
  M.brick = std({ map: T.brick.map, normalMap: T.brick.normalMap, roughness: 0.9 });
  M.stone = std({ map: T.stone.map, normalMap: T.stone.normalMap, roughness: 0.95 });
  M.metal = std({ color: 0x8e949a, metalness: 0.85, roughness: 0.32 });
  M.darkMetal = std({ color: 0x2a2826, metalness: 0.7, roughness: 0.5 });
  M.glassWarm = std({ color: 0x110804, emissive: 0xffa04a, emissiveIntensity: 2.0, roughness: 0.2 });
  M.glassDark = std({ color: 0x07090b, roughness: 0.15, metalness: 0.4 });
  M.lampGlass = std({ color: 0x221104, emissive: 0xffc070, emissiveIntensity: 4.0 });
  M.charcoal = std({
    map: T.charcoal.map, normalMap: T.charcoal.normalMap, emissiveMap: T.charcoal.emissiveMap,
    emissive: 0xff7a2a, emissiveIntensity: 2.0, roughness: 1,
  });
  M.grass = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), { mode: 'uv', amount: 0.28 });
  M.bush = addWind(std({ map: T.tree.map, vertexColors: true, roughness: 1 }), { start: 0.2, amount: 0.02 });
  M.skin = std({ map: T.skin.map, normalMap: T.skin.normalMap, roughness: 0.75 });
  return M;
}

// Remaps a geometry's UVs into a sub-rectangle of an atlas.
export function remapUV(geo, u0, u1, v0 = 0, v1 = 1) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
  uv.needsUpdate = true;
  return geo;
}

export function paint(geo, fn) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(c, pos.getX(i), pos.getY(i), pos.getZ(i), i);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
