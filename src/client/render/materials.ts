// Материалы мира. Один набор общих значений управляет сезоном, ветром и светом окон.
import * as THREE from 'three';

export const U = {
  uTime: { value: 0 },
  /** Снежный покров, 0..1. */
  uSnow: { value: 0 },
  /** Иней: белый налёт при лёгком морозе, когда снега ещё нет, 0..1. */
  uFrost: { value: 0 },
  /** Осенняя окраска листвы. */
  uAutumn: { value: 0 },
  /** Насколько облетели листья. */
  uBare: { value: 0 },
  /** Весенняя свежесть зелени. */
  uSpring: { value: 0 },
  /** Свет в окнах. */
  uGlow: { value: 0.2 },
  /** Тени облаков. */
  uCloud: { value: 0.2 },
};

/** Шум для шейдеров. */
export const NOISE = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) { return vnoise(p) * 0.65 + vnoise(p * 2.13 + 7.7) * 0.35; }
`;

export const CLOUDS = /* glsl */ `
float cloudShade(vec2 p) {
  return 1.0 - uCloud * smoothstep(0.42, 0.78, fbm2(p * 0.022 + uTime * vec2(0.013, 0.006)));
}
`;

export type Look = 'building' | 'leaf' | 'plain' | 'person';

const VERT_HEAD: Record<Look, string> = {
  building: 'attribute vec4 aInst;\nattribute vec3 aTown;\nvarying vec3 vInst;\nvarying float vLocalY;',
  leaf: 'attribute vec4 aInst;\nuniform float uTime, uBare, uAutumn, uSpring;',
  plain: '',
  person: 'attribute vec4 aInst;\nattribute vec3 aCloth;\nattribute vec3 aCloth2;\nuniform float uTime;',
};

/** Части тела крутим в вершинном шейдере: одна сетка на всех жителей. */
const PERSON = /* glsl */ `
  // aInst: фаза, размах шага, вид работы, пол (1 — женщина) + 2 для груза в руках
  float part = aFx.z;
  float phase = aInst.x;
  float walk = aInst.y;
  float job = aInst.z;
  float female = mod(aInst.w, 2.0);
  float cargo = step(1.5, aInst.w);
  float swing = sin(phase) * walk;
  float hide = 1.0;
  vec3 pivot = vec3(0.0);
  float ang = 0.0;
  if (part > 0.5 && part < 1.5) { pivot = vec3(0.0, 0.17, 0.0); ang = swing * 0.75; hide = 1.0 - female; }
  else if (part > 1.5 && part < 2.5) { pivot = vec3(0.0, 0.17, 0.0); ang = -swing * 0.75; hide = 1.0 - female; }
  else if (part > 2.5 && part < 3.5) { pivot = vec3(0.0, 0.3, 0.0); ang = mix(-swing * 0.8, -1.25, cargo); }
  else if (part > 3.5 && part < 5.5) {
    pivot = vec3(0.0, 0.3, 0.0);
    ang = mix(swing * 0.8, -1.25, cargo);
    if (job > 0.5) ang = -1.5 + sin(phase) * 0.95;
    if (part > 4.5) hide = step(0.5, job) * step(job, 1.5);
  }
  else if (part > 5.5 && part < 6.5) { hide = female; pivot = vec3(0.0, 0.2, 0.0); ang = swing * 0.12; }
  else if (part > 6.5 && part < 7.5) hide = 1.0 - female;
  else if (part > 7.5) hide = female;
  // Наклон корпуса при работе в земле и на ходу
  float lean = (job > 1.5 ? 0.55 + 0.12 * sin(phase * 0.7) : 0.0) + walk * 0.07;
  float ca = cos(ang), sa = sin(ang);
  vec3 q = transformed - pivot;
  q.yz = vec2(q.y * ca - q.z * sa, q.y * sa + q.z * ca);
  transformed = (q + pivot) * hide;
  objectNormal.yz = vec2(objectNormal.y * ca - objectNormal.z * sa, objectNormal.y * sa + objectNormal.z * ca);
  if (part < 0.5 || part > 2.5) {
    vec3 b = transformed - vec3(0.0, 0.17, 0.0);
    float cl = cos(lean), sl = sin(lean);
    b.yz = vec2(b.y * cl - b.z * sl, b.y * sl + b.z * cl);
    transformed = mix(transformed, b + vec3(0.0, 0.17, 0.0), step(0.001, hide));
  }
  transformed.y += abs(sin(phase)) * walk * 0.02;
`;

const LEAF = /* glsl */ `
  // aInst: зерно, рост, —, —. aFx: x — листва (опадает), y — листва (желтеет), z — качание
  float gust = sin(uTime * 1.6 + aInst.x * 40.0 + instanceMatrix[3].x * 0.35) * 0.6 + sin(uTime * 2.9 + aInst.x * 90.0) * 0.4;
  transformed.x += gust * aFx.z * 0.045;
  transformed.z += gust * aFx.z * 0.02;
  float fall = aFx.x > 0.5 && aFx.x < 1.5 ? smoothstep(aInst.x * 0.5, aInst.x * 0.5 + 0.5, uBare) : 0.0;
  // Ягоды: есть, пока куст не обобран и не зима
  if (aFx.x > 1.5 && aFx.x < 2.5) transformed *= step(0.99, aInst.y) * step(uBare, 0.5);
  vec3 core = vec3(0.0, position.y * 0.82, 0.0);
  transformed = mix(transformed, core, fall * 0.995);
`;

/** Добавляет материалу снег, сезонную окраску, рост стройки и тени облаков. */
function patch(mat: THREE.Material, look: Look, depth = false) {
  mat.onBeforeCompile = (s) => {
    // Второе имя: в вершинном и фрагментном шейдере точность разная
    Object.assign(s.uniforms, U, { uBareF: U.uBare });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aFx;
${VERT_HEAD[look]}
${depth ? '' : 'varying vec3 vFx;\nvarying vec3 vWN;\nvarying vec3 vWPos;\nvarying vec3 vTint;'}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${depth && look === 'person' ? 'vec3 objectNormal = vec3(0.0);' : ''}
${look === 'person' ? PERSON : ''}
${look === 'leaf' ? LEAF : ''}
${look === 'building' ? 'vInst = aInst.xyz;\nvLocalY = position.y;' : ''}
${depth ? '' : `
vFx = aFx;
vTint = vec3(1.0);
#ifdef USE_INSTANCING
  vec4 wp4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
#else
  vec4 wp4 = modelMatrix * vec4(transformed, 1.0);
  vWN = normalize(mat3(modelMatrix) * objectNormal);
#endif
vWPos = wp4.xyz;
${look === 'building' ? 'vTint = aTown;' : ''}
${look === 'person' ? 'vTint = aFx.y > 1.5 ? aCloth2 : aCloth;' : ''}
${look === 'leaf' ? `
float seedA = fract(aInst.x * 7.31);
vec3 fallCol = seedA < 0.36 ? vec3(0.86, 0.55, 0.12) : seedA < 0.7 ? vec3(0.78, 0.31, 0.09) : vec3(0.72, 0.6, 0.16);
vTint = mix(vec3(-1.0), fallCol * (0.75 + 0.5 * fract(aInst.x * 31.7)), 1.0);
vFx.x = smoothstep(aInst.x * 0.55, aInst.x * 0.55 + 0.45, uAutumn);` : ''}`}`);

    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform float uTime, uSnow, uFrost, uGlow, uCloud, uSpring;
${look === 'leaf' && !depth ? 'uniform float uBareF;' : ''}
${depth ? '' : 'varying vec3 vFx;\nvarying vec3 vWN;\nvarying vec3 vWPos;\nvarying vec3 vTint;'}
${look === 'building' ? 'varying vec3 vInst;\nvarying float vLocalY;' : ''}
${NOISE}
${CLOUDS}`);
    if (look === 'building') {
      // Стройка растёт снизу вверх с неровным краем
      s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vInst.x < 0.999 && vLocalY > vInst.x * vInst.z) discard;`);
    }
    if (depth) return;
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
${look === 'building' || look === 'person' ? 'if (vFx.y > 0.5) diffuseColor.rgb = vTint * (0.7 + 0.6 * diffuseColor.g);' : ''}
${look === 'leaf' ? `
if (vFx.y > 0.5) {
  diffuseColor.rgb = mix(diffuseColor.rgb, vTint * (0.55 + diffuseColor.g), vFx.x);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.18, 1.16, 0.8), uSpring);
  // Кусты зимой — тёмные прутья
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.09, 0.06) + diffuseColor.rgb * 0.1, uBareF * 0.85);
}` : ''}
float snowMask = clamp(uSnow * 1.6 - 0.6 + uFrost * 0.55, 0.0, 1.0) * smoothstep(${look === 'leaf' ? '0.52, 0.72' : '0.25, 0.62'}, vWN.y + (vnoise(vWPos.xz * ${look === 'leaf' ? '9.0 + vWPos.y * 4.0' : '5.0'}) - 0.5) * ${look === 'leaf' ? '0.75' : '0.35'});
${look === 'person' ? 'snowMask = 0.0;' : ''}
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.91, 0.97), snowMask * 0.95);`)
      .replace('#include <opaque_fragment>', `
outgoingLight *= cloudShade(vWPos.xz);
${look === 'building' ? 'outgoingLight += vFx.x * vInst.y * uGlow * vec3(1.0, 0.62, 0.22) * (0.92 + 0.08 * sin(uTime * 5.0 + vWPos.x * 9.0));' : ''}
#include <opaque_fragment>`);
  };
  // Разные варианты не должны делить одну программу
  mat.customProgramCacheKey = () => `cb-${look}-${depth}`;
}

export function makeMaterial(look: Look, extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, ...extra });
  patch(m, look);
  return m;
}

export function makeDepth(look: Look): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial();
  patch(m, look, true);
  return m;
}
