// Здания, стройки, мосты, посевы и всё, что с ними связано.
import * as THREE from 'three';
import { SIZE, WATER_Y } from '../../shared/config';
import { BUILDINGS, doorTile, footprint } from '../../shared/buildings';
import { idx } from '../../shared/placement';
import type { BuildingView } from '../../shared/protocol';
import type { Res } from '../../shared/resources';
import { isWater } from '../../shared/worldgen';
import type { Game } from '../game';
import type { Ground } from './ground';
import { Instances, place, rand } from './instances';
import { Kit } from './kit';
import { makeDepth, makeMaterial } from './materials';
import { HOUSE_VARIANTS, buildingModel, modelKey, sailsGeometry, scaffoldGeometry } from './models';
import { C } from './parts';

const m4 = new THREE.Matrix4();
const tmpColor = new THREE.Color();
const BLD = [{ name: 'aInst', size: 4 }, { name: 'aTown', size: 3 }];

export interface Emitter {
  x: number;
  y: number;
  z: number;
  /** Густота и темнота дыма. */
  power: number;
  dark: number;
}

function wheat(): THREE.BufferGeometry {
  const k = new Kit(61);
  for (let i = 0; i < 26; i++) {
    const x = -0.42 + ((i % 6) + k.rng.next() * 0.7) * 0.155;
    const z = -0.42 + (Math.floor(i / 6) + k.rng.next() * 0.6) * 0.19;
    const a = k.rng.next() * 3;
    const h = 0.32 + k.rng.next() * 0.1;
    const dx = Math.cos(a) * 0.03;
    const dz = Math.sin(a) * 0.03;
    for (const s of [1, -1]) {
      k.face([[x - dx * s, 0, z - dz * s], [x + dx * s, 0, z + dz * s], [x + dx * 0.5 * s, h * 0.7, z + dz * 0.5 * s], [x - dx * 0.5 * s, h * 0.7, z - dz * 0.5 * s]], '#c2ab62', { sway: 0.5, vary: 0.15 });
      k.face([[x - dx * 0.9 * s, h * 0.66, z - dz * 0.9 * s], [x + dx * 0.9 * s, h * 0.66, z + dz * 0.9 * s], [x, h, z]], '#e6c873', { sway: 1, vary: 0.15 });
    }
  }
  return k.build(0.35);
}

function turnips(): THREE.BufferGeometry {
  const k = new Kit(62);
  for (let i = 0; i < 9; i++) {
    const x = -0.32 + (i % 3) * 0.32 + (k.rng.next() - 0.5) * 0.08;
    const z = -0.32 + Math.floor(i / 3) * 0.32 + (k.rng.next() - 0.5) * 0.08;
    k.blob(0.065, 0.05, 0.065, x, 0.03, z, '#d8b45c', { rough: 0.1, vary: 0.1 });
    for (let j = 0; j < 5; j++) {
      const a = j * 1.257 + i;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      for (const s of [1, -1]) {
        k.face([[x - dz * 0.028 * s, 0.05, z + dx * 0.028 * s], [x + dz * 0.028 * s, 0.05, z - dx * 0.028 * s], [x + dx * 0.13 + dz * 0.03 * s, 0.17, z + dz * 0.13 - dx * 0.03 * s], [x + dx * 0.13 - dz * 0.03 * s, 0.17, z + dz * 0.13 + dx * 0.03 * s]], '#b9c98a', { sway: 0.3, vary: 0.2 });
      }
    }
  }
  return k.build(0.35);
}

function bridge(corner: boolean): THREE.BufferGeometry {
  const k = new Kit(63);
  const y = 0.2;
  for (let i = 0; i < 7; i++) k.box(0.72, 0.045, 0.128, 0, y, -0.43 + i * 0.1435, C.plank, { vary: 0.22 });
  for (const s of [-1, 1]) {
    k.box(0.07, 0.07, 1.0, s * 0.3, y - 0.07, 0, C.logDark);
    k.cone(0.05, 0.045, 1.4, 6, s * 0.34, y - 1.4, 0, C.logDark);
    if (corner) continue;
    for (const z of [-0.44, 0.06]) k.box(0.05, 0.3, 0.05, s * 0.36, y, z, C.logPale);
    k.box(0.035, 0.04, 1.0, s * 0.36, y + 0.24, 0, C.logPale);
  }
  return k.build(0);
}

export class TownLayer {
  readonly group = new THREE.Group();
  private readonly mat = makeMaterial('building');
  private readonly depth = makeDepth('building');
  private readonly sets = new Map<string, Instances>();
  private readonly scaffolds = new Map<string, Instances>();
  private readonly sails: Instances;
  private readonly crops: { wheat: Instances; turnip: Instances };
  private readonly bridges: Instances[];
  /** Плавная готовность строек. */
  private readonly shown = new Map<number, number>();
  private readonly spin = new Map<number, number>();
  readonly piles = new Map<Res, [number, number, number, number][]>();
  emitters: Emitter[] = [];

  constructor(private readonly game: Game, private readonly ground: Ground) {
    this.sails = new Instances(this.group, sailsGeometry(), this.mat, BLD, { cast: true, depth: this.depth });
    const leaf = makeMaterial('leaf');
    const leafDepth = makeDepth('leaf');
    const ch = [{ name: 'aInst', size: 4 }];
    this.crops = {
      wheat: new Instances(this.group, wheat(), leaf, ch, { receive: true, color: true, depth: leafDepth }),
      turnip: new Instances(this.group, turnips(), leaf, ch, { receive: true, color: true, depth: leafDepth }),
    };
    this.bridges = [false, true].map((c) => new Instances(this.group, bridge(c), this.mat, BLD, { cast: true, receive: true, depth: this.depth }));
  }

  /** Точка модели в мире: x, z — от центра здания. */
  static toWorld(b: BuildingView, x: number, z: number): [number, number] {
    const [w, h] = footprint(b.k, b.r);
    const a = (b.r * Math.PI) / 2;
    return [b.x + w / 2 + x * Math.cos(a) + z * Math.sin(a), b.y + h / 2 - x * Math.sin(a) + z * Math.cos(a)];
  }

  private set(key: string, make: () => THREE.BufferGeometry): Instances {
    let s = this.sets.get(key);
    if (!s) this.sets.set(key, (s = new Instances(this.group, make(), this.mat, BLD, { cast: true, receive: true, depth: this.depth })));
    return s;
  }

  static isLit(b: BuildingView): boolean {
    if (!b.done) return false;
    if (b.k === 'townhall') return true;
    if (b.k === 'house') return b.folk > 0 && b.warm;
    return b.staff > 0 && b.st === 'ok';
  }

  update(dt: number, cold: boolean) {
    const { game } = this;
    const list = [...game.buildings.values()];
    const by = new Map<string, BuildingView[]>();
    const sites = new Map<string, BuildingView[]>();
    this.piles.clear();
    this.emitters = [];

    for (const b of list) {
      const variant = Math.floor(rand(b.id, 3) * HOUSE_VARIANTS);
      const key = modelKey(b.k, b.lvl, variant);
      const l = by.get(key);
      if (l) l.push(b);
      else by.set(key, [b]);
      if (!b.done) {
        const old = this.shown.get(b.id) ?? 0;
        this.shown.set(b.id, old + (b.p - old) * Math.min(1, dt * 5));
        if (b.k !== 'field') {
          const sk = `${BUILDINGS[b.k].w}x${BUILDINGS[b.k].h}`;
          const sl = sites.get(sk);
          if (sl) sl.push(b);
          else sites.set(sk, [b]);
        }
        this.stack(b);
      } else this.shown.delete(b.id);
    }

    for (const [key, s] of this.sets) if (!by.has(key) && s.mesh) s.mesh.visible = false;
    for (const [key, group] of by) {
      const b0 = group[0];
      const variant = Math.floor(rand(b0.id, 3) * HOUSE_VARIANTS);
      const model = buildingModel(b0.k, b0.lvl, variant);
      const s = this.set(key, () => model.geo);
      s.begin(group.length);
      for (const b of group) {
        const [x, z] = TownLayer.toWorld(b, 0, 0);
        const y = this.ground.buildingLevel(b.k, b.x, b.y, b.r);
        const n = s.add(place(m4, x, y, z, (b.r * Math.PI) / 2));
        this.dress(s, n, b, model.height);
        if (b.done) for (const [sx, sy, sz] of model.smoke) this.smoke(b, sx, y + sy, sz, cold);
      }
      s.end();
    }

    for (const [key, s] of this.scaffolds) if (!sites.has(key) && s.mesh) s.mesh.visible = false;
    for (const [key, group] of sites) {
      let s = this.scaffolds.get(key);
      if (!s) {
        const { w, h } = BUILDINGS[group[0].k];
        this.scaffolds.set(key, (s = new Instances(this.group, scaffoldGeometry(w, h), this.mat, BLD, { cast: true, receive: true, depth: this.depth })));
      }
      s.begin(group.length);
      for (const b of group) {
        const [x, z] = TownLayer.toWorld(b, 0, 0);
        // Леса под высоту текущего уровня: улучшенная ратуша выше стройки первого уровня
        const top = buildingModel(b.k, b.lvl, 0).height * 0.72;
        const n = s.add(place(m4, x, this.ground.buildingLevel(b.k, b.x, b.y, b.r), z, (b.r * Math.PI) / 2, 1, Math.max(0.5, top), 1));
        s.set('aInst', n, 1, 0, 9, 0);
        s.set('aTown', n, 1, 1, 1);
      }
      s.end();
    }
    this.plant(list.filter((b) => b.k === 'field' && b.done));
  }

  private dress(s: Instances, n: number, b: BuildingView, height: number) {
    const p = b.done ? 1 : Math.min(0.998, 0.04 + 0.95 * (this.shown.get(b.id) ?? 0));
    s.set('aInst', n, p, TownLayer.isLit(b) ? 1 : 0, height + 0.02, 0);
    tmpColor.set(this.game.towns.get(b.t)?.color ?? '#c8452f');
    s.set('aTown', n, tmpColor.r, tmpColor.g, tmpColor.b);
  }

  /** Привезённые материалы лежат у входа. */
  private stack(b: BuildingView) {
    const [dx, dy] = doorTile(b.k, b.x, b.y, b.r);
    const [ox, oy] = [[0, 1], [1, 0], [0, -1], [-1, 0]][b.r];
    let k = 0;
    for (const [r, n] of Object.entries(b.got) as [Res, number][]) {
      // Чем выше стройка, тем меньше осталось в штабеле
      const left = Math.ceil((n * (1 - b.p)) / 7);
      for (let j = 0; j < Math.min(6, left); j++, k++) {
        const side = (k % 3) - 1;
        const x = dx + 0.5 + ox * 0.3 + (oy ? side * 0.4 : 0);
        const z = dy + 0.5 + oy * 0.3 + (ox ? side * 0.4 : 0);
        const y = this.ground.heightAt(x, z) + Math.floor(k / 3) * 0.2;
        const list = this.piles.get(r);
        const at: [number, number, number, number] = [x, y, z, rand(b.id * 7 + k, 2) * 0.6];
        if (list) list.push(at);
        else this.piles.set(r, [at]);
      }
    }
  }

  private smoke(b: BuildingView, x: number, y: number, z: number, cold: boolean) {
    const def = BUILDINGS[b.k];
    let power = 0;
    let dark = 0.12;
    if (b.k === 'townhall') power = cold ? 0.8 : 0.35;
    else if (b.k === 'house') power = b.folk > 0 && b.warm && cold ? 0.65 : 0;
    else if (def.recipe) {
      power = b.staff > 0 && b.st === 'ok' ? 1 : 0;
      dark = b.k === 'smelter' ? 0.62 : b.k === 'smithy' ? 0.45 : b.k === 'charcoal' ? 0.5 : 0.2;
    } else power = b.staff > 0 && (b.st === 'ok' || cold) ? 0.5 : 0;
    if (!power) return;
    const [wx, wz] = TownLayer.toWorld(b, x, z);
    this.emitters.push({ x: wx, y, z: wz, power, dark });
  }

  private plant(fields: BuildingView[]) {
    const W = BUILDINGS.field.w;
    const lists = { wheat: [] as [number, number, number, number][], turnip: [] as [number, number, number, number][] };
    for (const b of fields) {
      if (!b.plots) continue;
      const y = this.ground.buildingLevel(b.k, b.x, b.y, b.r) + 0.03;
      for (let p = 0; p < b.plots.length; p++) {
        const v = b.plots.charCodeAt(p) - 48;
        if (v > 0) lists[b.crop ?? 'turnip'].push([b.x + (p % W) + 0.5, y, b.y + Math.floor(p / W) + 0.5, v]);
      }
    }
    for (const crop of ['wheat', 'turnip'] as const) {
      const s = this.crops[crop];
      const l = lists[crop];
      if (!l.length && !s.mesh) continue;
      s.begin(l.length);
      for (const [x, y, z, v] of l) {
        const f = v / 5;
        const i = idx(Math.floor(x), Math.floor(z));
        const n = s.add(place(m4, x, y, z, Math.floor(rand(i, 1) * 4) * 1.5708, 0.72 + 0.28 * f, 0.18 + 0.82 * f, 0.72 + 0.28 * f));
        s.set('aInst', n, rand(i, 2), 1, 0, 0);
        // Пшеница зелёная, к жатве золотая; ботва репы всегда зелёная
        if (crop === 'wheat') tmpColor.setRGB(0.36 + 0.64 * f ** 3, 0.62 + 0.3 * f ** 3, 0.25 + 0.4 * f ** 3);
        else tmpColor.setRGB(0.5, 0.72 - 0.08 * f, 0.3);
        s.mesh.setColorAt(n, tmpColor);
      }
      s.end();
    }
  }

  /** Мосты: настил вдоль дороги, на поворотах без перил. */
  updateRoads() {
    const { road, map } = this.game;
    const lists: [number, number, number][][] = [[], []];
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && road[idx(x, y)] === 1;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const i = idx(x, y);
        if (!road[i] || !isWater(map.terrain[i])) continue;
        const ew = +on(x - 1, y) + +on(x + 1, y);
        const ns = +on(x, y - 1) + +on(x, y + 1);
        lists[ew && ns ? 1 : 0].push([x + 0.5, y + 0.5, ew > ns ? Math.PI / 2 : 0]);
      }
    }
    lists.forEach((l, k) => {
      const s = this.bridges[k];
      if (!l.length && !s.mesh) return;
      s.begin(l.length);
      for (const [x, z, a] of l) {
        const n = s.add(place(m4, x, WATER_Y, z, a));
        s.set('aInst', n, 1, 0, 9, 0);
        s.set('aTown', n, 1, 1, 1);
      }
      s.end();
    });
  }

  /** Вращение крыльев мельниц. */
  animate(dt: number) {
    const mills = [...this.game.buildings.values()].filter((b) => b.k === 'mill' && (b.done || b.p > 0.9));
    if (!mills.length && !this.sails.mesh) return;
    this.sails.begin(mills.length);
    const { sails, height } = buildingModel('mill');
    const [sx, sy, sz] = sails!;
    const spin = new THREE.Matrix4();
    for (const b of mills) {
      const a = (this.spin.get(b.id) ?? b.id) + dt * (b.staff && b.st === 'ok' ? 1.1 : 0.12) * Math.min(2, Math.max(0.3, this.game.speed));
      this.spin.set(b.id, a);
      const [x, z] = TownLayer.toWorld(b, sx, sz);
      const y = this.ground.buildingLevel(b.k, b.x, b.y, b.r) + sy;
      const n = this.sails.add(place(m4, x, y, z, (b.r * Math.PI) / 2).multiply(spin.makeRotationZ(a)));
      this.dress(this.sails, n, { ...b, done: true }, height);
    }
    this.sails.end();
  }
}
