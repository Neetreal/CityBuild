// Вода: цвет по глубине, пена у берега, блики, лёд зимой.
import * as THREE from 'three';
import { SIZE, WATER_Y } from '../../shared/config';
import type { Ground } from './ground';
import { CLOUDS, NOISE, U } from './materials';

export class Water {
  readonly mesh: THREE.Mesh;
  readonly u = {
    uSun: { value: new THREE.Vector3(0.4, 0.8, 0.4) },
    uSunColor: { value: new THREE.Color('#fff2d8') },
    uLight: { value: 1 },
    uSky: { value: new THREE.Color('#bcd6e2') },
  };

  constructor(ground: Ground) {
    const g = new THREE.PlaneGeometry(1200, 1200).rotateX(-Math.PI / 2).translate(SIZE / 2, WATER_Y, SIZE / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...U,
        ...this.u,
        uDepth: { value: ground.depthTex },
        uCircle: ground.u.uCircle,
        uPlan: ground.u.uPlan,
      },
      vertexShader: /* glsl */ `
        varying vec3 vP;
        #include <fog_pars_vertex>
        void main() {
          vP = position;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vP;
        uniform float uTime, uSnow, uCloud, uLight;
        uniform vec3 uSun, uSunColor, uSky;
        uniform sampler2D uDepth, uPlan;
        uniform vec4 uCircle;
        #define N ${SIZE}.0
        #include <common>
        #include <fog_pars_fragment>
        ${NOISE}
        ${CLOUDS}
        float waves(vec2 p) {
          return vnoise(p * 1.1 + uTime * vec2(0.22, 0.13)) * 0.6 + vnoise(p * 2.7 - uTime * vec2(0.17, 0.26)) * 0.4;
        }
        void main() {
          vec2 P = vP.xz;
          vec2 uv = (P + 0.5) / (N + 1.0);
          float inside = step(0.0, min(min(P.x, P.y), min(N - P.x, N - P.y)));
          float h = mix(-3.2, texture2D(uDepth, clamp(uv, 0.0, 1.0)).r, inside);
          float depth = ${WATER_Y} - h;
          float far = length(cameraPosition - vP);
          float calm = 1.0 / (1.0 + far * 0.012);
          float e = 0.12;
          float w0 = waves(P);
          vec3 n = normalize(vec3((w0 - waves(P + vec2(e, 0.0))) * 1.5 * calm, 1.0, (w0 - waves(P + vec2(0.0, e))) * 1.5 * calm));
          vec3 V = normalize(cameraPosition - vP);

          vec3 shallow = vec3(0.15, 0.42, 0.40);
          vec3 mid = vec3(0.045, 0.23, 0.30);
          vec3 deep = vec3(0.018, 0.105, 0.19);
          vec3 col = mix(shallow, mid, smoothstep(0.05, 0.8, depth));
          col = mix(col, deep, smoothstep(0.7, 2.8, depth + (w0 - 0.5) * 0.4));
          col *= 0.92 + 0.16 * w0;
          float diff = 0.55 + 0.45 * max(dot(n, uSun), 0.0);
          col *= diff * uLight;
          float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
          col = mix(col, uSky * uLight, fres * 0.55);
          float spec = pow(max(dot(reflect(-uSun, n), V), 0.0), 90.0);
          col += uSunColor * spec * 0.5 * uLight;

          // Пена: кромка и набегающая волна
          float lap = depth + (vnoise(P * 3.1 + uTime * 0.25) - 0.5) * 0.09;
          float foam = smoothstep(0.075, 0.02, lap);
          float roll = 0.2 + 0.07 * sin(uTime * 0.7 + vnoise(P * 0.35) * 9.0);
          foam = max(foam, smoothstep(0.03, 0.0, abs(lap - roll)) * 0.5 * vnoise(P * 2.3 + 5.0));
          col = mix(col, vec3(0.86, 0.93, 0.93) * uLight, foam * 0.75);

          // Лёд нарастает от берега
          float ice = smoothstep(0.0, 0.16, uSnow * 1.5 - 0.35 - depth * 0.62 - fbm2(P * 0.6) * 0.5);
          float cracks = smoothstep(0.03, 0.0, abs(vnoise(P * 1.9) - 0.5)) * 0.25;
          vec3 iceCol = mix(vec3(0.33, 0.50, 0.62), vec3(0.62, 0.75, 0.84), fbm2(P * 1.3)) - cracks * 0.3;
          col = mix(col, iceCol * uLight, ice * 0.9);

          col *= cloudShade(P);
          if (uCircle.w > 0.0) {
            float d = length(P - uCircle.xy) - uCircle.z;
            float px = fwidth(d);
            col = mix(col, vec3(1.0), (smoothstep(px * 1.8, px * 0.6, abs(d)) * 0.9 + step(d, 0.0) * 0.12) * uCircle.w);
          }
          float plan = texture2D(uPlan, clamp(P / N, 0.0, 1.0)).r * inside;
          if (plan > 0.1 && plan < 0.9) col = mix(col, plan < 0.5 ? vec3(0.32, 0.62, 1.0) : vec3(0.95, 0.22, 0.12), 0.45);

          float alpha = mix(0.5, 0.97, smoothstep(0.0, 0.7, depth));
          alpha = max(max(alpha, foam * 0.8), ice * 0.95) * smoothstep(-0.012, 0.012, depth);
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const waterSize = SIZE;
    mat.customProgramCacheKey = () => `cb-water-${waterSize}`;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
}
