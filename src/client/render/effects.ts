// Дым, пыль, осадки, метки игроков.
import * as THREE from 'three';
import { U } from './materials';
import type { Emitter } from './town';

const PUFFS = 7;

/** Клубы дыма: вся анимация в шейдере, на процессоре только список труб. */
export class Smoke {
  readonly mesh: THREE.InstancedMesh;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly cap = 160 * PUFFS;
  private key = '';

  constructor() {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 2), 2);
    geo.setAttribute('aAt', this.at);
    geo.setAttribute('aLook', this.look);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: U.uTime, uSnow: U.uSnow },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec2 aLook;
        uniform float uTime;
        varying float vA; varying float vShade; varying float vDark;
        void main() {
          float t = fract(uTime * 0.16 + aAt.w);
          float n = aAt.w * 43.0;
          vec3 c = aAt.xyz + vec3(t * t * 0.95 + sin(n + t * 5.0) * 0.06, t * 1.5, t * 0.38 + cos(n * 1.7 + t * 4.0) * 0.06);
          float r = (0.05 + 0.2 * sqrt(t)) * (0.7 + 0.5 * aLook.x);
          vA = smoothstep(0.0, 0.08, t) * pow(1.0 - t, 1.4) * 0.5 * aLook.x;
          vShade = 0.72 + 0.28 * normal.y;
          vDark = aLook.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(c + position * r, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying float vShade; varying float vDark;
        void main() {
          gl_FragColor = vec4(mix(vec3(0.93, 0.93, 0.92), vec3(0.24, 0.22, 0.22), vDark) * vShade, vA);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.cap);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 5;
  }

  set(list: Emitter[]) {
    const use = list.slice(0, this.cap / PUFFS);
    const key = use.map((e) => `${e.x.toFixed(1)},${e.z.toFixed(1)},${e.power},${e.y.toFixed(1)}`).join('|');
    if (key === this.key) return;
    this.key = key;
    use.forEach((e, k) => {
      for (let j = 0; j < PUFFS; j++) {
        const i = k * PUFFS + j;
        this.at.setXYZW(i, e.x, e.y, e.z, j / PUFFS + ((e.x * 7 + e.z * 13) % 1) / PUFFS);
        this.look.setXY(i, e.power, e.dark);
      }
    });
    this.mesh.count = use.length * PUFFS;
    this.at.needsUpdate = this.look.needsUpdate = true;
  }
}

/** Снег и дождь вокруг точки взгляда. */
export class Weather {
  readonly mesh: THREE.InstancedMesh;
  private readonly u = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uSize: { value: 30 },
    uAmount: { value: 0 },
    uRain: { value: 0 },
  };
  static readonly COUNT = 2600;
  private clock = 0;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    const seed = new Float32Array(Weather.COUNT * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uSize, uAmount, uRain;
        uniform vec3 uCenter;
        varying float vA; varying vec2 vUv2;
        void main() {
          float fall = mix(0.55 + aSeed.w * 0.35, 9.0 + aSeed.w * 3.0, uRain);
          vec3 box = vec3(uSize, uSize * 0.6, uSize);
          vec3 p = aSeed.xyz * box;
          p.y -= uTime * fall;
          p.x += mix(uTime * 0.5 + sin(uTime * 0.8 + aSeed.w * 40.0) * 0.4, uTime * 1.6, uRain);
          p.z += mix(cos(uTime * 0.6 + aSeed.x * 40.0) * 0.4, 0.0, uRain);
          p = mod(p - uCenter, box) + uCenter - vec3(box.x * 0.5, 0.0, box.z * 0.5);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float px = -mv.z * 0.0016;
          vec2 s = mix(vec2(0.022 + px, 0.022 + px), vec2(0.004 + px * 0.5, 0.34), uRain);
          mv.xy += position.xy * s * (0.6 + 0.8 * aSeed.w);
          vA = step(aSeed.x * 0.5 + aSeed.z * 0.5, uAmount) * mix(0.9, 0.28, uRain);
          vUv2 = position.xy * 2.0;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uRain;
        varying float vA; varying vec2 vUv2;
        void main() {
          float a = mix(smoothstep(1.0, 0.35, length(vUv2)), smoothstep(1.0, 0.2, abs(vUv2.x)), uRain);
          gl_FragColor = vec4(mix(vec3(1.0), vec3(0.78, 0.86, 0.93), uRain), a * vA);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, Weather.COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  update(target: THREE.Vector3, dist: number, snow: number, rain: number, dt = 0, slow = false) {
    // На паузе осадки почти замирают: свои часы вместо общего времени сцены
    this.clock += dt * (slow ? 0.05 : 1);
    this.u.uTime.value = this.clock;
    const amount = Math.max(snow, rain);
    this.mesh.visible = amount > 0.02;
    this.u.uAmount.value = amount;
    this.u.uRain.value = rain > snow ? 1 : 0;
    this.u.uSize.value = Math.min(70, Math.max(16, dist * 1.25));
    this.u.uCenter.value.copy(target);
  }
}

/** Осенний листопад: кувыркающиеся листки вокруг точки взгляда, на паузе почти замеряют. */
export class Leaves {
  readonly mesh: THREE.InstancedMesh;
  private readonly u = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uSize: { value: 30 },
    uAmount: { value: 0 },
  };
  static readonly COUNT = 900;
  private clock = 0;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    const seed = new Float32Array(Leaves.COUNT * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uSize, uAmount;
        uniform vec3 uCenter;
        varying float vA; varying vec2 vUv2; varying float vCol;
        void main() {
          vec3 box = vec3(uSize, uSize * 0.45, uSize);
          vec3 p = aSeed.xyz * box;
          p.y -= uTime * (0.45 + aSeed.w * 0.5);
          float sway = uTime * (0.6 + aSeed.x) + aSeed.w * 40.0;
          p.x += sin(sway) * 0.8 + uTime * 0.35;
          p.z += cos(sway * 0.8) * 0.8;
          p = mod(p - uCenter, box) + uCenter - vec3(box.x * 0.5, 0.0, box.z * 0.5);
          float a1 = uTime * (1.2 + aSeed.y * 2.0) + aSeed.x * 40.0;
          float a2 = uTime * (0.9 + aSeed.z * 1.7) + aSeed.w * 40.0;
          mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cos(a1), sin(a1), 0.0, -sin(a1), cos(a1));
          mat3 rz = mat3(cos(a2), sin(a2), 0.0, -sin(a2), cos(a2), 0.0, 0.0, 0.0, 1.0);
          vec3 lp = rz * rx * vec3(position.xy, 0.0) * (0.13 + aSeed.z * 0.11);
          vA = step(aSeed.x * 0.5 + aSeed.z * 0.5, uAmount);
          vCol = aSeed.y;
          vUv2 = position.xy * 2.0;
          gl_Position = projectionMatrix * viewMatrix * vec4(p + lp, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec2 vUv2; varying float vCol;
        void main() {
          float a = smoothstep(1.0, 0.5, length(vUv2 * vec2(1.0, 1.6))) * vA * 0.95;
          vec3 col = mix(vec3(0.85, 0.45, 0.10), vec3(0.96, 0.72, 0.16), smoothstep(0.0, 0.5, vCol));
          col = mix(col, vec3(0.72, 0.24, 0.08), smoothstep(0.5, 1.0, vCol));
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, Leaves.COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  update(target: THREE.Vector3, dist: number, amount: number, dt = 0, slow = false) {
    this.clock += dt * (slow ? 0.05 : 1);
    this.u.uTime.value = this.clock;
    this.mesh.visible = amount > 0.02;
    this.u.uAmount.value = Math.min(1, amount);
    this.u.uSize.value = Math.min(70, Math.max(16, dist * 1.25));
    this.u.uCenter.value.copy(target);
  }
}

/** Недолгие вспышки: пыль над законченной стройкой, круги меток. */
export class Bursts {
  readonly group = new THREE.Group();
  private readonly dust: { m: THREE.InstancedMesh; t: number; v: THREE.Vector3[]; at: THREE.Vector3 }[] = [];
  private readonly rings: { m: THREE.Group; t: number }[] = [];
  private readonly geo = new THREE.IcosahedronGeometry(1, 0);

  puff(x: number, y: number, z: number, size: number) {
    const n = 16;
    const m = new THREE.InstancedMesh(this.geo, new THREE.MeshLambertMaterial({ color: '#d9c9a4', transparent: true, depthWrite: false }), n);
    m.frustumCulled = false;
    const v = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * (0.7 + Math.random() * 0.5), 0.25 + Math.random() * 0.5, Math.sin(a) * (0.7 + Math.random() * 0.5)).multiplyScalar(size);
    });
    this.group.add(m);
    this.dust.push({ m, t: 0, v, at: new THREE.Vector3(x, y, z) });
  }

  ring(x: number, y: number, z: number, color: string) {
    const g = new THREE.Group();
    g.position.set(x, y + 0.05, z);
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, side: THREE.DoubleSide }),
      );
      r.renderOrder = 8;
      g.add(r);
    }
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 5, 8, 1, true).translate(0, 2.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false }),
    );
    beam.renderOrder = 8;
    g.add(beam);
    this.group.add(g);
    this.rings.push({ m: g, t: 0 });
  }

  update(dt: number) {
    const m4 = new THREE.Matrix4();
    for (let k = this.dust.length - 1; k >= 0; k--) {
      const d = this.dust[k];
      d.t += dt / 1.1;
      const e = 1 - (1 - Math.min(1, d.t)) ** 3;
      d.v.forEach((v, i) => {
        const r = 0.12 + 0.24 * e;
        m4.makeScale(r, r, r).setPosition(d.at.x + v.x * (0.5 + e), d.at.y + 0.1 + v.y * e, d.at.z + v.z * (0.5 + e));
        d.m.setMatrixAt(i, m4);
      });
      d.m.instanceMatrix.needsUpdate = true;
      (d.m.material as THREE.MeshLambertMaterial).opacity = 0.7 * (1 - Math.min(1, d.t));
      if (d.t >= 1) {
        this.group.remove(d.m);
        (d.m.material as THREE.Material).dispose();
        d.m.dispose();
        this.dust.splice(k, 1);
      }
    }
    for (let k = this.rings.length - 1; k >= 0; k--) {
      const r = this.rings[k];
      r.t += dt / 3.2;
      r.m.children.forEach((c, i) => {
        const mat = (c as THREE.Mesh).material as THREE.MeshBasicMaterial;
        if (i < 2) {
          const t = (r.t * 3 + i * 0.5) % 1;
          c.scale.setScalar(0.3 + t * 2.2);
          mat.opacity = (1 - t) * Math.min(1, (1 - r.t) * 4);
        } else mat.opacity = 0.55 * Math.min(1, (1 - r.t) * 3);
      });
      if (r.t >= 1) {
        this.group.remove(r.m);
        for (const c of r.m.children as THREE.Mesh[]) {
          c.geometry.dispose();
          (c.material as THREE.Material).dispose();
        }
        this.rings.splice(k, 1);
      }
    }
  }
}
