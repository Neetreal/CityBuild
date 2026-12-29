// Сцена целиком: камера, свет, сезоны и слои мира.
import * as THREE from 'three';
import { COLD_AT, SIZE, TICKS_PER_YEAR, WATER_Y, setSize, temperature } from '../../shared/config';
import { footprint, type Kind } from '../../shared/buildings';
import type { BuildingView } from '../../shared/protocol';
import type { Game, Person } from '../game';
import { Bursts, Leaves, Smoke, Weather } from './effects';
import { Ground } from './ground';
import { rand } from './instances';
import { U } from './materials';
import { buildingModel } from './models';
import { Nature } from './nature';
import { People } from './people';
import { TownLayer } from './town';
import { Water } from './water';

const DEG = Math.PI / 180;
const MIN = 7;
const MAX = 105;

const step = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Вид природы в данный момент года, p от 0 (первый день весны) до 1.
 * Оттепель начинается в конце зимы, чтобы весна встречала уже зеленью и остатками снега.
 */
export function seasonLook(p: number) {
  const late = p > 0.5;
  return {
    snow: late ? step(0.735, 0.8, p) * (1 - 0.8 * step(0.93, 1, p)) : 0.2 * (1 - step(0, 0.05, p)),
    autumn: late || p > 0.4 ? step(0.49, 0.6, p) * (1 - step(0.95, 1, p)) : 0,
    bare: late ? step(0.665, 0.765, p) * (1 - 0.7 * step(0.955, 1, p)) : 0.3 * (1 - step(0, 0.06, p)),
    spring: late ? step(0.95, 1, p) * 0.75 : mix(0.75, 1, step(0, 0.06, p)) * (1 - step(0.2, 0.33, p)),
    summer: step(0.24, 0.34, p) * (1 - step(0.44, 0.52, p)),
    winter: late ? step(0.72, 0.82, p) * (1 - 0.75 * step(0.93, 1, p)) : 0.25 * (1 - step(0, 0.06, p)),
    fall: step(0.5, 0.62, p) * (1 - step(0.74, 0.82, p)),
  };
}

/** Иней: белый налёт при лёгком морозе, когда снежный покров ещё тонок или уже сошёл. */
export const frostOf = (temp: number, snow: number) => Math.min(1, Math.max(0, (3 - temp) / 6)) * (1 - snow * 0.85);

const FLASH_COLOR = new THREE.Color('#dfe9ff');

type Quality = 'auto' | 'high' | 'low';

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.5, 700);
  readonly bursts = new Bursts();
  private readonly sun = new THREE.DirectionalLight('#fff1d6', 2.6);
  private readonly sky = new THREE.HemisphereLight('#cfe3f2', '#8a8156', 1.5);
  private readonly smoke = new Smoke();
  private readonly weather = new Weather();
  private readonly leaves = new Leaves();
  /** Пауза игры: осадки замедляются почти до остановки. */
  weatherSlow = false;
  /** Текущий иней (0..1) — для интерфейса и проверок. */
  frostNow = 0;
  /** Яркость ближайшей молнии прямо сейчас (0..~1.3). */
  flashNow = 0;
  /** Сколько молний ударило с начала сессии. */
  thunderCount = 0;
  /** Вызывается при ударе молнии: аргумент — доля расстояния (0 — рядом, 1 — далеко). */
  onFlash?: (far: number) => void;
  private flashAt = 0.6;
  private flashEcho = 0;
  private readonly fog = new THREE.Fog('#b9d2dc', 120, 420);

  game!: Game;
  ground!: Ground;
  private water!: Water;
  private nature!: Nature;
  private town!: TownLayer;
  private people!: People;
  private layers: THREE.Object3D[] = [];
  /** Чей город показываем: от этого зависят границы и цвет. */
  myTown = 0;

  /** Куда смотрит камера: текущее положение и цель, к которой она плывёт. */
  readonly rig = { x: SIZE / 2, z: SIZE / 2, y: 0, dist: 46, yaw: 0.6, tilt: 0 };
  readonly goal = { x: SIZE / 2, z: SIZE / 2, dist: 46, yaw: 0.6, tilt: 0 };

  /** Невидимая модель для точной проверки попадания. */
  private readonly probe = new THREE.Mesh(undefined, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  private readonly ghosts = new Map<string, { mesh: THREE.Mesh; key: string }>();
  private readonly ghostMat = new Map<string, THREE.MeshLambertMaterial>();
  private slow = 0;
  private kindDirty = false;
  private quality: Quality = 'auto';
  private ratio = 1;
  private frames = { n: 0, t: 0, calm: 0, at: 0 };
  /** Небыстрое кружение камеры для меню. */
  drift = 0;
  /** Сдвиг картинки вправо, доля ширины: слева остаётся место под меню. */
  shift = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0007;
    this.sun.shadow.normalBias = 0.025;
    this.scene.fog = this.fog;
    this.scene.background = this.fog.color;
    this.scene.add(this.sun, this.sun.target, this.sky, this.smoke.mesh, this.weather.mesh, this.leaves.mesh, this.bursts.group);
    this.setQuality('auto');
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality) {
    this.quality = q;
    const max = Math.min(2, devicePixelRatio || 1);
    this.ratio = q === 'low' ? Math.min(1, max) : max;
    this.setShadow(q === 'low' ? 1024 : 2048);
    this.resize();
  }

  private setShadow(size: number) {
    const { shadow } = this.sun;
    if (shadow.mapSize.x === size) return;
    shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // На узком экране шире угол, чтобы влезало столько же земли
    this.camera.fov = w / h < 1 ? 46 : 32;
    this.camera.updateProjectionMatrix();
  }

  /** Показать мир: в меню — пустая карта, в игре — город. */
  show(game: Game) {
    // Размер — мировой для этой карты: слои строятся по общему SIZE и обязаны совпасть с её картой
    setSize(game.map.size);
    // Другая карта — центр орбиты переехал в новый центр мира
    const changed = this.game !== game;
    if (changed) {
      const h = game.map.size / 2;
      this.rig.x = this.goal.x = h;
      this.rig.z = this.goal.z = h;
    }
    for (const l of this.layers) this.scene.remove(l);
    if (this.ground) {
      this.ground.mesh.geometry.dispose();
      this.nature.group.traverse((o) => o instanceof THREE.InstancedMesh && o.dispose());
    }
    this.clearGhosts();
    this.game = game;
    this.ground = new Ground(game);
    this.water = new Water(this.ground);
    this.nature = new Nature(game, this.ground);
    this.town = new TownLayer(game, this.ground);
    this.people = new People(game, this.ground);
    this.layers = [this.ground.mesh, this.water.mesh, this.nature.group, this.town.group, this.people.group];
    this.scene.add(...this.layers);
    for (let i = 0; i < SIZE * SIZE; i++) game.dirtyTiles.add(i);
    game.dirtyRoads = game.dirtyBuildings = game.dirtyMarks = game.dirtyProvinces = true;
  }

  // --- Камера ---

  lookAt(x: number, z: number, dist?: number, instant = false) {
    this.goal.x = x;
    this.goal.z = z;
    if (dist) this.goal.dist = dist;
    if (instant) Object.assign(this.rig, this.goal);
  }

  pan(dx: number, dz: number, instant = false) {
    const g = this.goal;
    g.x = Math.min(SIZE - 3, Math.max(3, g.x + dx));
    g.z = Math.min(SIZE - 3, Math.max(3, g.z + dz));
    if (instant) {
      this.rig.x = g.x;
      this.rig.z = g.z;
    }
  }

  /** Сдвиг в осях экрана: вправо и вперёд. */
  panScreen(right: number, forward: number) {
    const { yaw } = this.rig;
    this.pan(Math.cos(yaw) * right - Math.sin(yaw) * forward, -Math.sin(yaw) * right - Math.cos(yaw) * forward);
  }

  zoom(factor: number, at?: THREE.Vector3 | null) {
    const g = this.goal;
    const d = Math.min(MAX, Math.max(MIN, g.dist * factor));
    const f = d / g.dist;
    if (at) this.pan((at.x - g.x) * (1 - f), (at.z - g.z) * (1 - f));
    g.dist = d;
  }

  turn(yaw: number, tilt = 0) {
    this.goal.yaw += yaw;
    this.goal.tilt = Math.min(22, Math.max(-16, this.goal.tilt + tilt));
  }

  private moveCamera(dt: number) {
    const { rig, goal } = this;
    if (this.drift) goal.yaw += dt * this.drift;
    const k = 1 - Math.exp(-dt * 11);
    rig.x += (goal.x - rig.x) * k;
    rig.z += (goal.z - rig.z) * k;
    rig.dist += (goal.dist - rig.dist) * k;
    rig.yaw += (goal.yaw - rig.yaw) * k;
    rig.tilt += (goal.tilt - rig.tilt) * k;
    const floor = Math.max(WATER_Y, this.ground.heightAt(rig.x, rig.z));
    rig.y += (floor - rig.y) * (1 - Math.exp(-dt * 6));

    const t = Math.log(rig.dist / MIN) / Math.log(MAX / MIN);
    const pitch = (mix(30, 58, t) + rig.tilt) * DEG;
    const c = this.camera;
    const flat = Math.cos(pitch) * rig.dist;
    c.position.set(rig.x + Math.sin(rig.yaw) * flat, rig.y + 0.4 + Math.sin(pitch) * rig.dist, rig.z + Math.cos(rig.yaw) * flat);
    const under = c.position.x > 0 && c.position.z > 0 && c.position.x < SIZE && c.position.z < SIZE ? this.ground.heightAt(c.position.x, c.position.z) : WATER_Y;
    c.position.y = Math.max(c.position.y, under + 1.6);
    c.lookAt(rig.x, rig.y + 0.4, rig.z);
    c.near = Math.max(0.4, rig.dist * 0.08);
    c.far = rig.dist * 4 + 420;
    // На узком экране меню закрывает низ, поэтому картинку поднимаем
    const wide = innerWidth > 900;
    if (this.shift) c.setViewOffset(innerWidth, innerHeight, wide ? -this.shift * innerWidth : 0, wide ? 0 : innerHeight * 0.3, innerWidth, innerHeight);
    else if (c.view?.enabled) c.clearViewOffset();
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  // --- Свет и сезон ---

  private weatherAt(tick: number, look: ReturnType<typeof seasonLook>) {
    // Одинаково у всех игроков: зависит только от времени мира
    const slot = Math.floor(tick / 420);
    const f = (tick / 420) % 1;
    const on = (s: number) => (rand(s, 91) < 0.34 ? 1 : 0);
    const v = mix(on(slot), on(slot + 1), step(0.8, 1, f));
    return { snow: look.snow > 0.5 ? 0.35 + 0.65 * v : 0, rain: look.snow < 0.2 ? v * Math.max(look.fall, look.spring * 0.8, look.summer * 0.55) : 0, gloom: v };
  }

  private light(dt: number) {
    const tick = this.game.time;
    const p = (tick % TICKS_PER_YEAR) / TICKS_PER_YEAR;
    const look = seasonLook(p);
    const w = this.weatherAt(tick, look);
    U.uTime.value += dt;
    U.uSnow.value = look.snow;
    U.uAutumn.value = look.autumn;
    U.uBare.value = look.bare;
    U.uSpring.value = look.spring;
    U.uGlow.value = mix(0.12, 1.15, look.winter) + look.fall * 0.35;
    const gloom = Math.max(w.rain, w.snow > 0.5 ? w.snow * 0.6 : 0);
    U.uCloud.value = mix(0.2, 0.05, gloom);
    const temp = temperature(tick);
    this.frostNow = frostOf(temp, look.snow);
    U.uFrost.value = this.frostNow;

    const tint = (a: string, b: string, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);
    const color = tint('#fff0d2', '#ffe0b8', look.fall).lerp(new THREE.Color('#e9f0ff'), look.winter * 0.75);
    const power = mix(2.75, 2.35, look.winter) * (1 - gloom * 0.45);
    this.sun.color.copy(color);
    this.sun.intensity = power;
    this.sky.color.copy(tint('#cfe4f3', '#c8d6ea', look.winter));
    this.sky.groundColor.copy(tint('#8d8455', '#b4bccb', look.winter));
    this.sky.intensity = mix(1.5, 1.62, look.winter);
    this.fog.color.copy(tint('#b5d3de', '#c9d5df', Math.max(look.winter, gloom * 0.8)));
    this.fog.near = this.rig.dist * 1.6 + 40;
    this.fog.far = this.rig.dist * 3.4 + 300;
    this.renderer.toneMappingExposure = mix(1.02, 0.94, look.winter);

    // Гроза: в тёплый дождь бьют молнии — вспышка света, иногда двойная с эхом
    if (w.rain > 0.35 && temp > 7) {
      this.flashAt -= dt;
      if (this.flashAt <= 0) {
        this.flashNow = 0.55 + Math.random() * 0.75;
        this.flashEcho = Math.random() < 0.45 ? 0.14 + Math.random() * 0.3 : 0;
        this.flashAt = 2 + (Math.random() * 7) / Math.max(0.4, w.rain);
        this.thunderCount++;
        this.onFlash?.(Math.random());
      }
    } else {
      this.flashAt = Math.min(this.flashAt, 0.5);
    }
    if (this.flashEcho > 0) {
      this.flashEcho -= dt;
      if (this.flashEcho <= 0) this.flashNow = Math.max(this.flashNow, 0.4 + Math.random() * 0.5);
    }
    this.flashNow = Math.max(0, this.flashNow - dt * 3.2 * (0.4 + this.flashNow));
    if (this.flashNow > 0.01) {
      this.sun.intensity += this.flashNow * 2.4;
      this.sky.intensity += this.flashNow * 1.6;
      this.fog.color.lerp(FLASH_COLOR, this.flashNow * 0.55);
      this.renderer.toneMappingExposure += this.flashNow * 0.3;
    }

    // Солнце: летом выше, зимой ниже. Тень следует за камерой по сетке текселей
    const el = mix(52, 33, look.winter) * DEG;
    const az = 0.7;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    const s = Math.min(78, Math.max(11, this.rig.dist * 0.78));
    const cam = this.sun.shadow.camera;
    if (Math.abs(cam.right - s) > s * 0.02) {
      cam.left = cam.bottom = -s;
      cam.right = cam.top = s;
      cam.near = 1;
      cam.far = 260;
      cam.updateProjectionMatrix();
    }
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const texel = (cam.right * 2) / this.sun.shadow.mapSize.x;
    const c = new THREE.Vector3(this.rig.x, this.rig.y, this.rig.z);
    const a = Math.round(c.dot(right) / texel) * texel;
    const b = Math.round(c.dot(up) / texel) * texel;
    const d = c.dot(dir);
    const at = right.multiplyScalar(a).add(up.multiplyScalar(b)).add(dir.clone().multiplyScalar(d));
    this.sun.target.position.copy(at);
    this.sun.position.copy(at).addScaledVector(dir, 130);

    this.water.u.uSun.value.copy(dir);
    this.water.u.uSunColor.value.copy(color);
    this.water.u.uLight.value = mix(1.05, 0.95, look.winter) * (1 - gloom * 0.2);
    this.water.u.uSky.value.copy(this.fog.color);
    const center = new THREE.Vector3(this.rig.x, this.rig.y - 1, this.rig.z);
    this.weather.update(center, this.rig.dist, w.snow, w.rain, dt, this.weatherSlow);
    this.leaves.update(center, this.rig.dist, look.fall, dt, this.weatherSlow);
  }

  // --- Кадр ---

  frame(dt: number) {
    const g = this.game;
    g.advance(dt);
    this.moveCamera(dt);
    this.light(dt);

    const cold = temperature(g.time) < COLD_AT;
    if (g.dirtyBuildings && this.ground.flatten()) for (let i = 0; i < SIZE * SIZE; i++) g.dirtyTiles.add(i);
    if (g.dirtyRoads || g.dirtyBuildings) this.ground.repaint();
    if (g.dirtyRoads) this.town.updateRoads();
    if (g.dirtyTiles.size) {
      this.nature.update(g.dirtyTiles);
      this.kindDirty = true;
      g.dirtyMarks = true;
      g.dirtyTiles.clear();
    }
    if (g.dirtyMarks) this.nature.updateMarks();
    if (g.dirtyProvinces) {
      this.ground.updateProvinces(this.myTown);
      const c = g.towns.get(this.myTown)?.color;
      if (c) this.ground.u.uTownColor.value.set(c);
    }
    for (const b of g.finished) {
      const [w, h] = footprint(b.k, b.r);
      this.bursts.puff(b.x + w / 2, this.ground.buildingLevel(b.k, b.x, b.y, b.r), b.y + h / 2, Math.max(w, h) * 0.45);
    }
    g.finished.length = 0;

    this.slow -= dt;
    const building = [...g.buildings.values()].some((b) => !b.done);
    if (g.dirtyBuildings || building || this.slow <= 0) {
      this.town.update(dt, cold);
      this.smoke.set(this.town.emitters);
    }
    if (this.slow <= 0) {
      this.slow = 0.7;
      if (this.kindDirty) this.ground.updateKind();
      this.kindDirty = false;
    }
    g.dirtyBuildings = g.dirtyRoads = g.dirtyMarks = g.dirtyProvinces = false;

    this.town.animate(dt);
    this.people.update(this.town.piles);
    this.nature.setNear(this.rig.dist < 48);
    this.bursts.update(dt);
    this.renderer.render(this.scene, this.camera);
    this.adapt();
  }

  /** Если кадры не успевают, снижаем разрешение; назад не возвращаем, чтобы картинка не дёргалась. */
  private adapt() {
    const f = this.frames;
    const now = performance.now();
    const took = now - f.at;
    f.at = now;
    // Секунда без кадров — это спящая вкладка, а не слабый компьютер
    if (this.quality !== 'auto' || document.hidden || took > 1000) return;
    f.n++;
    f.t += took;
    if (f.t < 2500) return;
    const ms = f.t / f.n;
    f.n = f.t = 0;
    f.calm++;
    // Первые секунды уходят на загрузку и компиляцию шейдеров. Ровные 30 кадров не трогаем:
    // так браузеры берегут батарею
    if (f.calm < 3 || ms < 37) return;
    if (this.ratio > 1) this.ratio = Math.max(1, this.ratio - 0.4);
    else if (this.sun.shadow.mapSize.x > 1024) this.setShadow(1024);
    else if (this.ratio > 0.7) this.ratio = Math.max(0.7, this.ratio - 0.15);
    else return;
    this.resize();
  }

  // --- Что под курсором ---

  private ray(px: number, py: number): THREE.Ray {
    const v = new THREE.Vector3((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1, 0.5).unproject(this.camera);
    const o = this.camera.position;
    return new THREE.Ray(o.clone(), v.sub(o).normalize());
  }

  /** Точка на плоскости взгляда: нужна для плавного перетаскивания карты. */
  planePoint(px: number, py: number): THREE.Vector3 | null {
    return this.ray(px, py).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.rig.y), new THREE.Vector3());
  }

  groundPoint(px: number, py: number): THREE.Vector3 | null {
    const r = this.ray(px, py);
    if (r.direction.y > -0.02) return null;
    const top = 6.5;
    const start = Math.max(0, (top - r.origin.y) / r.direction.y);
    const end = (-0.6 - r.origin.y) / r.direction.y;
    const p = new THREE.Vector3();
    const above = (t: number) => {
      r.at(t, p);
      return p.y - Math.max(WATER_Y, this.ground.heightAt(p.x, p.z));
    };
    let lo = start;
    const dt = 0.35;
    for (let t = start; t <= end + dt; t += dt) {
      if (above(t) <= 0) {
        let hi = t;
        for (let k = 0; k < 12; k++) {
          const m = (lo + hi) / 2;
          if (above(m) > 0) lo = m;
          else hi = m;
        }
        r.at(hi, p);
        return p;
      }
      lo = t;
    }
    return null;
  }

  /** Здание под курсором. Сначала грубо по коробке, потом точно по самой модели: у ратуши высокая только башня. */
  buildingAt(px: number, py: number): BuildingView | undefined {
    const ray = this.ray(px, py);
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    const near: { b: BuildingView; d: number; y: number }[] = [];
    for (const b of this.game.buildings.values()) {
      const [w, h] = footprint(b.k, b.r);
      const y = this.ground.buildingLevel(b.k, b.x, b.y, b.r);
      const tall = buildingModel(b.k, b.lvl, 0).height * (b.done ? 1 : Math.max(0.35, b.p));
      box.min.set(b.x - 0.1, y - 0.1, b.y - 0.1);
      box.max.set(b.x + w + 0.1, y + tall, b.y + h + 0.1);
      if (ray.intersectBox(box, hit)) near.push({ b, d: hit.distanceTo(ray.origin), y });
    }
    near.sort((a, c) => a.d - c.d);
    let best: BuildingView | undefined;
    let bd = Infinity;
    const caster = new THREE.Raycaster(ray.origin, ray.direction);
    for (const { b, d, y } of near) {
      if (d > bd) break;
      if (!b.done) continue;
      const [w, h] = footprint(b.k, b.r);
      const m = this.probe;
      m.geometry = buildingModel(b.k, b.lvl, 0).geo;
      m.position.set(b.x + w / 2, y, b.y + h / 2);
      m.rotation.y = (b.r * Math.PI) / 2;
      m.updateMatrixWorld();
      const t = caster.intersectObject(m, false)[0]?.distance ?? Infinity;
      if (t < bd) {
        bd = t;
        best = b;
      }
    }
    if (best) return best;
    // Мимо стен, но внутри двора: поле, стройка, мощёная площадка
    const p = this.groundPoint(px, py);
    return p ? this.game.at(Math.floor(p.x), Math.floor(p.z)) : undefined;
  }

  personAt(px: number, py: number): Person | undefined {
    let best: Person | undefined;
    let bd = 15 ** 2;
    for (const p of this.game.people.values()) {
      if (p.now.in && !p.moving) continue;
      const s = this.project(p.sx + 0.5, this.ground.walkAt(p.sx + 0.5, p.sy + 0.5) + 0.22, p.sy + 0.5);
      if (!s) continue;
      const d = (s[0] - px) ** 2 + (s[1] - py) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** Экранные координаты точки мира или null, если она за кадром. */
  project(x: number, y: number, z: number): [number, number, number] | null {
    const v = new THREE.Vector3(x, y, z);
    const d = v.distanceTo(this.camera.position);
    v.project(this.camera);
    if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) return null;
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight, d];
  }

  // --- Чертежи будущих зданий ---

  /** Полупрозрачное здание: своё (id 'me') или того, кто строит рядом. */
  setGhost(id: string, g: { k: Kind; x: number; y: number; r: number; ok: boolean; color?: string } | null) {
    let e = this.ghosts.get(id);
    if (!g) {
      if (e) e.mesh.visible = false;
      return;
    }
    if (!e || e.key !== g.k) {
      if (e) this.scene.remove(e.mesh);
      const mesh = new THREE.Mesh(buildingModel(g.k).geo, this.ghostMaterial('ok'));
      mesh.renderOrder = 4;
      this.scene.add(mesh);
      this.ghosts.set(id, (e = { mesh, key: g.k }));
    }
    const [w, h] = footprint(g.k, g.r);
    e.mesh.visible = true;
    e.mesh.material = this.ghostMaterial(g.color ?? (g.ok ? 'ok' : 'bad'));
    e.mesh.position.set(g.x + w / 2, this.ground.buildingLevel(g.k, g.x, g.y, g.r) + 0.03, g.y + h / 2);
    e.mesh.rotation.y = (g.r * Math.PI) / 2;
  }

  private ghostMaterial(kind: string): THREE.MeshLambertMaterial {
    let m = this.ghostMat.get(kind);
    if (!m) {
      const own = kind === 'ok' || kind === 'bad';
      m = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: own ? 0.82 : 0.5 });
      if (kind === 'bad') m.color.set('#ff6b55');
      else if (!own) m.color.set(kind).lerp(new THREE.Color('#ffffff'), 0.35);
      m.emissive.set(kind === 'bad' ? '#7a1408' : own ? '#1d2c36' : '#111111');
      this.ghostMat.set(kind, m);
    }
    return m;
  }

  clearGhosts() {
    for (const { mesh } of this.ghosts.values()) this.scene.remove(mesh);
    this.ghosts.clear();
  }

  /** Обводка выбранного здания и круг его радиуса. */
  setSelection(b: BuildingView | undefined, radius = 0) {
    const u = this.ground.u;
    u.uSelectOn.value = b ? 1 : 0;
    if (b) {
      const [w, h] = footprint(b.k, b.r);
      u.uSelect.value.set(b.x, b.y, b.x + w, b.y + h);
    }
    if (b && radius) this.setCircle(b.x + footprint(b.k, b.r)[0] / 2, b.y + footprint(b.k, b.r)[1] / 2, radius);
    else this.setCircle(0, 0, 0);
  }

  setCircle(x: number, z: number, r: number) {
    this.ground.u.uCircle.value.set(x, z, r, r > 0 ? 1 : 0);
  }

  setLandMode(on: boolean) {
    this.ground.u.uLand.value = on ? 1 : 0;
  }
}
