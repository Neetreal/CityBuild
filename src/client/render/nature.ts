// Лес, кусты, залежи, трава и камыш.
import * as THREE from 'three';
import { SIZE, WATER_Y } from '../../shared/config';
import { Obj, isTree } from '../../shared/buildings';
import { idx } from '../../shared/placement';
import { Terrain, isLand } from '../../shared/worldgen';
import type { Game } from '../game';
import type { Ground } from './ground';
import { Instances, place, rand } from './instances';
import { Kit } from './kit';
import { U, makeDepth, makeMaterial } from './materials';

const CH = 36;

const LEAF = { glow: 1, tint: 1 };

function pine(): THREE.BufferGeometry {
  const k = new Kit(11);
  k.cone(0.075, 0.05, 0.42, 5, 0, -0.08, 0, '#6b4c33', { open: true });
  const tiers = [[0.46, 0.24, 0.52], [0.38, 0.52, 0.48], [0.29, 0.8, 0.44], [0.19, 1.06, 0.42]];
  tiers.forEach(([r, y, h], j) => {
    k.at(0, y, 0, () => k.cone(r, 0, h, 8, 0, 0, 0, ['#3a5e3c', '#426a43', '#4c774b', '#578455'][j], { sway: 0.3 + j * 0.45, vary: 0.05, open: true }), j * 0.55);
    k.at(0, y - 0.035, 0, () => k.cone(r * 0.86, r, 0.04, 8, 0, 0, 0, '#2c4a33', { sway: 0.3 + j * 0.45, open: true }), j * 0.55);
  });
  return k.build(0.25);
}

function oak(): THREE.BufferGeometry {
  const k = new Kit(12);
  k.cone(0.1, 0.06, 0.62, 5, 0, -0.08, 0, '#6d5239', { open: true });
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + 0.3;
    k.cone(0.035, 0, 0.46, 3, Math.sin(a) * 0.03, 0.46 + i * 0.03, Math.cos(a) * 0.03, '#6d5239', { ry: a, rx: 0.75, open: true });
  }
  const crown: [number, number, number, number, string][] = [
    [0, 1.02, 0, 0.42, '#7b9b45'], [0.26, 0.84, 0.12, 0.31, '#6d8f3e'], [-0.25, 0.82, 0.12, 0.31, '#74953f'],
    [0.04, 0.8, -0.28, 0.32, '#668739'], [-0.06, 0.78, 0.3, 0.27, '#81a24a'],
  ];
  for (const [x, y, z, r, c] of crown) k.blob(r, r * 0.86, r, x, y, z, c, { ...LEAF, rough: 0.26, sway: y, ry: x * 9 + z * 5, vary: 0.05 });
  return k.build(0.2);
}

function birch(): THREE.BufferGeometry {
  const k = new Kit(13);
  k.cone(0.055, 0.03, 0.95, 6, 0, -0.08, 0, '#e4e1d6', { vary: 0.02, open: true });
  // Чёрточки на коре
  for (let i = 0; i < 8; i++) {
    k.at(0, 0.06 + i * 0.09, 0, () => {
      const z = 0.052 - i * 0.0021;
      k.face([[-0.024, 0, z], [0.024, 0, z], [0.024, 0.024, z], [-0.024, 0.024, z]], '#3c3a37');
    }, i * 2.3);
  }
  for (let i = 0; i < 4; i++) k.cone(0.018, 0, 0.36, 3, 0, 0.5 + i * 0.09, 0, '#cfcabb', { ry: i * 1.7, rx: 0.6, open: true });
  const crown: [number, number, number, number, string][] = [
    [0, 1.12, 0, 0.29, '#a3b957'], [0.15, 0.84, 0.05, 0.25, '#95ad4c'], [-0.15, 0.8, -0.05, 0.25, '#9cb351'], [0.0, 0.76, 0.14, 0.21, '#8aa345'],
  ];
  for (const [x, y, z, r, c] of crown) k.blob(r, r * 1.22, r, x, y, z, c, { ...LEAF, rough: 0.22, sway: y * 1.2, ry: x * 11 + z * 7, vary: 0.05 });
  return k.build(0.15);
}

function bush(): THREE.BufferGeometry {
  const k = new Kit(14);
  const c: [number, number, number, number, string][] = [[0, 0.16, 0, 0.25, '#55803f'], [0.2, 0.12, 0.1, 0.18, '#4b7638'], [-0.18, 0.11, 0.12, 0.17, '#5d8944'], [0.02, 0.1, -0.2, 0.17, '#4b7638']];
  for (const [x, y, z, r, col] of c) k.blob(r, r * 0.85, r, x, y, z, col, { tint: 1, rough: 0.3, sway: 0.25, vary: 0.06, ry: x * 8 });
  // Ягоды видны, только когда созрели
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4;
    const r = 0.1 + (i % 4) * 0.07;
    k.blob(0.042, 0.042, 0.042, Math.cos(a) * r, 0.34 - r * 0.55, Math.sin(a) * r, '#c42f33', { glow: 2, rough: 0.05, vary: 0.25, detail: -1 });
  }
  return k.build(0.3);
}

function deposit(kind: 'stone' | 'clay' | 'ore' | 'coal'): THREE.BufferGeometry {
  const k = new Kit(20 + kind.length);
  if (kind === 'clay') {
    k.blob(0.5, 0.13, 0.46, 0, 0.02, 0, '#b0683f', { rough: 0.3, vary: 0.05 });
    k.blob(0.26, 0.17, 0.24, 0.12, 0.08, -0.08, '#c07a4a', { rough: 0.35 });
    k.blob(0.18, 0.12, 0.2, -0.2, 0.08, 0.14, '#a45f39', { rough: 0.35 });
    return k.build(0.25);
  }
  const base = { stone: '#a7a296', ore: '#8a7468', coal: '#5d5b5c' }[kind];
  const vein = { stone: '#c6c0b1', ore: '#b0592f', coal: '#1f1e22' }[kind];
  k.blob(0.34, 0.33, 0.3, 0.05, 0.13, -0.03, base, { rough: 0.42, vary: 0.05 });
  k.blob(0.22, 0.22, 0.24, -0.24, 0.08, 0.16, base, { rough: 0.42, vary: 0.08 });
  k.blob(0.18, 0.15, 0.17, 0.27, 0.06, 0.24, vein, { rough: 0.45, vary: 0.1 });
  if (kind !== 'stone') {
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + 0.4;
      k.blob(0.085, 0.085, 0.085, 0.05 + Math.cos(a) * 0.25, 0.16 + (i % 3) * 0.09, -0.03 + Math.sin(a) * 0.22, vein, { rough: 0.5, vary: 0.2 });
    }
  } else k.blob(0.13, 0.1, 0.13, -0.05, 0.05, -0.32, vein, { rough: 0.45 });
  return k.build(0.3);
}

/** Пучок травы; flower — с цветами. */
function tuft(flower: string | null): THREE.BufferGeometry {
  const k = new Kit(flower ? 31 : 30);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257;
    const x = Math.cos(a) * 0.05;
    const z = Math.sin(a) * 0.05;
    const h = 0.13 + (i % 3) * 0.035;
    const tip: [number, number, number] = [x * 2.6, h, z * 2.6];
    const s = 0.016;
    const c = i % 2 ? '#87a04a' : '#6f8c3c';
    k.face([[x - s, 0, z], [x + s, 0, z], tip], c, { sway: 0.5 });
    k.face([[x + s, 0, z], [x - s, 0, z], tip], c, { sway: 0.5 });
  }
  if (flower) {
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + 0.6;
      k.blob(0.024, 0.02, 0.024, Math.cos(a) * 0.09, 0.13 + i * 0.02, Math.sin(a) * 0.09, flower, { rough: 0.2, sway: 0.5, glow: 3, detail: -1 });
    }
  }
  return k.build(0);
}

function reed(): THREE.BufferGeometry {
  const k = new Kit(33);
  for (let i = 0; i < 6; i++) {
    const x = (k.rng.next() - 0.5) * 0.34;
    const z = (k.rng.next() - 0.5) * 0.34;
    const h = 0.34 + k.rng.next() * 0.22;
    k.box(0.014, h, 0.014, x, -0.12, z, '#7f9147', { sway: 0.4 });
    if (i % 2) k.cone(0.02, 0.018, 0.09, 5, x, h - 0.16, z, '#6d4a2d', { sway: 0.55 });
  }
  return k.build(0);
}

/** Скальные зубцы: оживляют гладкие склоны. */
function crag(): THREE.BufferGeometry {
  const k = new Kit(35);
  k.blob(0.62, 0.8, 0.5, 0, 0.1, 0, '#8f897e', { rough: 0.5, vary: 0.05 });
  k.blob(0.42, 0.5, 0.44, 0.46, 0.02, 0.2, '#9a9488', { rough: 0.5, vary: 0.05 });
  k.blob(0.36, 0.42, 0.34, -0.4, 0, 0.26, '#857f75', { rough: 0.5, vary: 0.05 });
  return k.build(0.2);
}

const inst = [{ name: 'aInst', size: 4 }];
const m4 = new THREE.Matrix4();

export class Nature {
  /** Чанков по стороне: зависит от размера карты текущего мира. */
  private readonly PER = SIZE / CH;
  readonly group = new THREE.Group();
  private readonly decor = new THREE.Group();
  private readonly layers: { obj: number; sets: Instances[] }[] = [];
  private readonly ribbons: Instances;

  constructor(private readonly game: Game, private readonly ground: Ground) {
    const leaf = makeMaterial('leaf');
    const leafDepth = makeDepth('leaf');
    const geos: [number, THREE.BufferGeometry][] = [
      [Obj.pine, pine()], [Obj.oak, oak()], [Obj.birch, birch()], [Obj.bush, bush()],
      [Obj.stone, deposit('stone')], [Obj.clay, deposit('clay')], [Obj.ore, deposit('ore')], [Obj.coal, deposit('coal')],
    ];
    for (const [obj, geo] of geos) {
      const sets: Instances[] = [];
      for (let c = 0; c < this.PER * this.PER; c++) {
        const cx = ((c % this.PER) + 0.5) * CH;
        const cz = (Math.floor(c / this.PER) + 0.5) * CH;
        const bounds = new THREE.Sphere(new THREE.Vector3(cx, 1, cz), CH * 0.72 + 3);
        sets.push(new Instances(this.group, geo, leaf, inst, { cast: true, receive: true, depth: leafDepth, bounds }));
      }
      this.layers.push({ obj, sets });
    }
    const band = new Kit(40);
    band.cone(0.1, 0.1, 0.07, 8, 0, 0.3, 0, '#d23c2a', { vary: 0 });
    this.ribbons = new Instances(this.group, band.build(0), new THREE.MeshBasicMaterial({ vertexColors: true }), []);
    this.group.add(this.decor);
    this.scatter();
    this.crags(leaf, leafDepth);
  }

  private crags(mat: THREE.Material, depth: THREE.Material) {
    const { map } = this.game;
    const list: [number, number, number, number][] = [];
    for (let y = 1; y < SIZE - 1; y++) {
      for (let x = 1; x < SIZE - 1; x++) {
        const i = idx(x, y);
        if (map.terrain[i] !== Terrain.rock || rand(i, 80) > 0.3) continue;
        const px = x + rand(i, 81);
        const pz = y + rand(i, 82);
        const g = this.ground;
        const slope = Math.abs(g.heightAt(px + 0.4, pz) - g.heightAt(px - 0.4, pz)) + Math.abs(g.heightAt(px, pz + 0.4) - g.heightAt(px, pz - 0.4));
        list.push([px, pz, 0.45 + rand(i, 83) ** 2 * 1.1 + Math.min(0.5, slope * 0.35), rand(i, 84)]);
      }
    }
    const s = new Instances(this.group, crag(), mat, inst, { cast: true, receive: true, depth });
    s.begin(Math.max(1, list.length));
    for (const [x, z, size, r] of list) {
      const n = s.add(place(m4, x, this.ground.heightAt(x, z) - 0.18 * size, z, r * 6.28, size, size * (0.7 + r * 0.8), size));
      s.set('aInst', n, r, 1, 0, 0);
    }
    s.end();
  }

  /** Трава и цветы по лугам, камыш у воды. Под дорогами и домами исчезают сами. */
  private scatter() {
    const { map } = this.game;
    const mat = makeMaterial('leaf', { side: THREE.DoubleSide });
    const base = mat.onBeforeCompile;
    const paint = { value: this.ground.paintTexture };
    mat.onBeforeCompile = (s, r) => {
      base.call(mat, s, r);
      s.uniforms.uPaint = paint;
      s.uniforms.uSnow = U.uSnow;
      s.vertexShader = s.vertexShader
        .replace('attribute vec3 aFx;', 'attribute vec3 aFx;\nuniform sampler2D uPaint;\nuniform float uSnow;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vec4 ptv = texture2D(uPaint, instanceMatrix[3].xz / ${this.game.map.size}.0);
transformed *= step(ptv.r + ptv.g, 0.12) * (1.0 - 0.8 * uSnow);
if (aFx.x > 2.5) transformed *= 1.0 - uAutumn;`);
    };
    const decorSize = this.game.map.size;
    mat.customProgramCacheKey = () => `cb-decor-${decorSize}`;
    const kinds = [tuft(null), tuft('#f2e8d8'), tuft('#e7c24a'), tuft('#8f7fd0'), reed()];
    const lists: { x: number; z: number; r: number }[][][] = kinds.map(() => Array.from({ length: this.PER * this.PER }, () => []));
    for (let y = 1; y < SIZE - 1; y++) {
      for (let x = 1; x < SIZE - 1; x++) {
        const i = idx(x, y);
        const t = map.terrain[i];
        const c = Math.floor(y / CH) * this.PER + Math.floor(x / CH);
        if (t === Terrain.grass) {
          const n = rand(i, 1) < 0.55 ? 1 + Math.floor(rand(i, 2) * 2.4) : 0;
          for (let k = 0; k < n; k++) {
            const meadow = rand(Math.floor(x / 5) * 31 + Math.floor(y / 5) * 977, 3);
            const f = rand(i, 10 + k) < 0.35 ? (meadow < 0.3 ? 1 : meadow < 0.5 ? 2 : meadow < 0.62 ? 3 : 0) : 0;
            lists[f][c].push({ x: x + rand(i, 20 + k), z: y + rand(i, 30 + k), r: rand(i, 40 + k) });
          }
        }
        if ((t === Terrain.shallow || t === Terrain.sand) && rand(Math.floor(x / 4) * 53 + Math.floor(y / 4) * 619, 5) < 0.3) {
          const shore = [idx(x + 1, y), idx(x - 1, y), idx(x, y + 1), idx(x, y - 1)].some((j) => isLand(map.terrain[j]) !== isLand(t));
          for (let k = 0; shore && k < 2; k++) {
            const px = x + rand(i, 50 + k);
            const pz = y + rand(i, 60 + k);
            const h = this.ground.heightAt(px, pz);
            if (h < WATER_Y + 0.04 && h > WATER_Y - 0.28) lists[4][c].push({ x: px, z: pz, r: rand(i, 70 + k) });
          }
        }
      }
    }
    kinds.forEach((geo, k) => {
      lists[k].forEach((list, c) => {
        if (!list.length) return;
        const cx = ((c % this.PER) + 0.5) * CH;
        const cz = (Math.floor(c / this.PER) + 0.5) * CH;
        const s = new Instances(this.decor, geo, mat, inst, { receive: true, bounds: new THREE.Sphere(new THREE.Vector3(cx, 0, cz), CH * 0.72 + 1) });
        s.begin(list.length);
        for (const q of list) {
          const y = k === 4 ? WATER_Y : this.ground.heightAt(q.x, q.z);
          const n = s.add(place(m4, q.x, y, q.z, q.r * 6.28, 0.8 + q.r * 0.7));
          s.set('aInst', n, q.r, 1, 0, 0);
        }
        s.end();
      });
    });
  }

  /** Мелочи видны только вблизи. */
  setNear(near: boolean) {
    this.decor.visible = near;
  }

  update(dirty: Set<number>) {
    const chunks = new Set<number>();
    for (const i of dirty) chunks.add(Math.floor(Math.floor(i / SIZE) / CH) * this.PER + Math.floor((i % SIZE) / CH));
    const { obj, amt } = this.game;
    for (const c of chunks) {
      const x0 = (c % this.PER) * CH;
      const y0 = Math.floor(c / this.PER) * CH;
      const by = new Map<number, number[]>();
      for (let y = y0; y < y0 + CH; y++) {
        for (let x = x0; x < x0 + CH; x++) {
          const i = idx(x, y);
          if (!obj[i]) continue;
          const list = by.get(obj[i]);
          if (list) list.push(i);
          else by.set(obj[i], [i]);
        }
      }
      for (const { obj: o, sets } of this.layers) {
        const list = by.get(o) ?? [];
        const s = sets[c];
        if (!list.length && !s.mesh) continue;
        s.begin(list.length);
        for (const i of list) {
          const [px, pz] = this.spot(i);
          const grow = isTree(o) ? 0.28 + 0.72 * Math.min(1, amt[i] / 100) : o === Obj.bush ? 1 : 0.62 + 0.38 * Math.min(1, amt[i] / 200);
          const size = isTree(o) ? 1.02 + rand(i, 4) * 0.5 : 0.9 + rand(i, 4) * 0.35;
          const wide = 0.9 + rand(i, 6) * 0.22;
          const n = s.add(place(m4, px, this.ground.heightAt(px, pz) - 0.02, pz, rand(i, 5) * 6.28, size * grow * wide, size * grow, size * grow * wide));
          s.set('aInst', n, rand(i, 7), amt[i] / 100, 0, 0);
        }
        s.end();
      }
    }
  }

  private spot(i: number): [number, number] {
    const loose = isTree(this.game.obj[i]) ? 0.5 : 0.24;
    return [(i % SIZE) + 0.5 + (rand(i, 8) - 0.5) * loose, Math.floor(i / SIZE) + 0.5 + (rand(i, 9) - 0.5) * loose];
  }

  /** Красные ленты на помеченных деревьях и камнях. */
  updateMarks() {
    const { mark, obj } = this.game;
    const list: number[] = [];
    for (let i = 0; i < mark.length; i++) if (mark[i] && obj[i]) list.push(i);
    if (!list.length && !this.ribbons.mesh) return;
    this.ribbons.begin(list.length);
    for (const i of list) {
      const [x, z] = this.spot(i);
      const tree = isTree(obj[i]);
      this.ribbons.add(place(m4, x, this.ground.heightAt(x, z) - (tree ? 0 : 0.12), z, 0, tree ? 1.25 : 3.4, tree ? 1.3 : 1, tree ? 1.25 : 3.4));
    }
    this.ribbons.end();
  }
}
