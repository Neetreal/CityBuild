// Земля: рельеф, трава, песок, скалы, дороги, снег, границы владений и подсветка инструментов.
import * as THREE from 'three';
import { SIZE, WATER_Y, setSize } from '../../shared/config';
import { BUILDINGS, footprint, isTree, type Kind } from '../../shared/buildings';
import { doorTile } from '../../shared/buildings';
import { claimError, idx } from '../../shared/placement';
import { Terrain, isLand, isWater } from '../../shared/worldgen';
import type { Game } from '../game';
import { CLOUDS, NOISE, U } from './materials';

/** Вершин на клетку: сглаживает берега. */
const SUB = 2;
const PX = 8;

/** Состояния клетки в слое разметки. */
export const Plan = { none: 0, ok: 85, bad: 170, target: 255 } as const;

export class Ground {
  readonly mesh: THREE.Mesh;
  private readonly base = new Float32Array((SIZE * SUB + 1) * (SIZE * SUB + 1));
  private readonly height = new Float32Array((SIZE * SUB + 1) * (SIZE * SUB + 1));
  readonly depthTex: THREE.DataTexture;
  private readonly kind: THREE.DataTexture;
  private readonly own: THREE.DataTexture;
  private readonly prov: THREE.DataTexture;
  /** Размытый цвет владельца чужой земли (RGB = цвет × маска, A = маска): границы красятся для всех одинаково. */
  private readonly ownCol: THREE.DataTexture;
  private readonly plan: THREE.DataTexture;
  private readonly paint: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  /** Ближайшая провинция для каждой клетки, чтобы границы доходили до воды. */
  private readonly provExt = new Int16Array(SIZE * SIZE);
  private flatKey = '';
  readonly u = {
    uKind: { value: null as THREE.Texture | null },
    uPaint: { value: null as THREE.Texture | null },
    uOwn: { value: null as THREE.Texture | null },
    uProv: { value: null as THREE.Texture | null },
    uOwnCol: { value: null as THREE.Texture | null },
    uPlan: { value: null as THREE.Texture | null },
    uTownColor: { value: new THREE.Color('#c8452f') },
    /** Режим «Земли». */
    uLand: { value: 0 },
    uHoverProv: { value: -1 },
    /** Подсветка плодородия. */
    uFert: { value: 0 },
    uCircle: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** Рамка выбранного здания: x0, z0, x1, z1. */
    uSelect: { value: new THREE.Vector4() },
    uSelectOn: { value: 0 },
  };

  constructor(private readonly game: Game) {
    setSize(game.map.size);
    const { map } = game;
    this.smoothHeights();
    this.height.set(this.base);

    const g = new THREE.BufferGeometry();
    const pos = new Float32Array((SIZE * SUB + 1) * (SIZE * SUB + 1) * 3);
    for (let j = 0; j < (SIZE * SUB + 1); j++) {
      for (let i = 0; i < (SIZE * SUB + 1); i++) {
        const k = (j * (SIZE * SUB + 1) + i) * 3;
        pos[k] = i / SUB;
        pos[k + 2] = j / SUB;
      }
    }
    const index = new Uint32Array(((SIZE * SUB + 1) - 1) * ((SIZE * SUB + 1) - 1) * 6);
    let q = 0;
    for (let j = 0; j < (SIZE * SUB + 1) - 1; j++) {
      for (let i = 0; i < (SIZE * SUB + 1) - 1; i++) {
        const a = j * (SIZE * SUB + 1) + i;
        // Диагонали чередуются, чтобы склоны не выглядели гребёнкой
        const t = (i + j) % 2 ? [a, a + (SIZE * SUB + 1), a + 1, a + 1, a + (SIZE * SUB + 1), a + (SIZE * SUB + 1) + 1] : [a, a + (SIZE * SUB + 1), a + (SIZE * SUB + 1) + 1, a, a + (SIZE * SUB + 1) + 1, a + 1];
        for (const v of t) index[q++] = v;
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((SIZE * SUB + 1) * (SIZE * SUB + 1) * 3), 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));

    const mat = new THREE.MeshLambertMaterial();
    this.patch(mat);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;

    const tex = (data: Uint8Array, linear: boolean) => {
      const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
      t.magFilter = t.minFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
      t.needsUpdate = true;
      return t;
    };
    this.kind = tex(new Uint8Array(SIZE * SIZE * 4), true);
    this.own = tex(new Uint8Array(SIZE * SIZE * 4), true);
    this.prov = tex(new Uint8Array(SIZE * SIZE * 4), false);
    this.ownCol = tex(new Uint8Array(SIZE * SIZE * 4), true);
    this.plan = tex(new Uint8Array(SIZE * SIZE * 4), false);
    const half = new Uint16Array((SIZE + 1) * (SIZE + 1));
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(map.height[i]);
    this.depthTex = new THREE.DataTexture(half, SIZE + 1, SIZE + 1, THREE.RedFormat, THREE.HalfFloatType);
    this.depthTex.magFilter = this.depthTex.minFilter = THREE.LinearFilter;
    this.depthTex.needsUpdate = true;

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE * PX;
    this.ctx = canvas.getContext('2d')!;
    this.paint = new THREE.CanvasTexture(canvas);
    this.paint.flipY = false;
    this.paint.generateMipmaps = true;
    this.paint.minFilter = THREE.LinearMipmapLinearFilter;
    this.paint.anisotropy = 4;
    this.paint.colorSpace = THREE.NoColorSpace;

    this.u.uKind.value = this.kind;
    this.u.uPaint.value = this.paint;
    this.u.uOwn.value = this.own;
    this.u.uProv.value = this.prov;
    this.u.uOwnCol.value = this.ownCol;
    this.u.uPlan.value = this.plan;

    this.spreadProvinces();
    this.updateKind();
    this.upload();
  }

  get paintTexture() {
    return this.paint;
  }

  /** Сплайн по узлам карты: берега и склоны становятся плавными. */
  private smoothHeights() {
    const src = this.game.map.height;
    const S = SIZE + 1;
    const at = (x: number, y: number) => src[Math.min(SIZE, Math.max(0, y)) * S + Math.min(SIZE, Math.max(0, x))];
    const cr = (a: number, b: number, c: number, d: number, t: number) =>
      b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    for (let j = 0; j < (SIZE * SUB + 1); j++) {
      for (let i = 0; i < (SIZE * SUB + 1); i++) {
        const x = i / SUB;
        const y = j / SUB;
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        const row = (r: number) => cr(at(xi - 1, yi + r), at(xi, yi + r), at(xi + 1, yi + r), at(xi + 2, yi + r), x - xi);
        this.base[j * (SIZE * SUB + 1) + i] = cr(row(-1), row(0), row(1), row(2), y - yi);
      }
    }
  }

  heightAt(x: number, z: number): number {
    const fx = Math.min((SIZE * SUB + 1) - 1.001, Math.max(0, x * SUB));
    const fz = Math.min((SIZE * SUB + 1) - 1.001, Math.max(0, z * SUB));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const h = this.height;
    const a = j * (SIZE * SUB + 1) + i;
    return (h[a] * (1 - u) + h[a + 1] * u) * (1 - v) + (h[a + (SIZE * SUB + 1)] * (1 - u) + h[a + (SIZE * SUB + 1) + 1] * u) * v;
  }

  /** Высота, на которой стоит житель: земля или настил моста. */
  walkAt(x: number, z: number): number {
    const h = this.heightAt(x, z);
    const i = idx(Math.min(SIZE - 1, Math.max(0, Math.floor(x))), Math.min(SIZE - 1, Math.max(0, Math.floor(z))));
    return this.game.road[i] && isWater(this.game.map.terrain[i]) ? Math.max(h, WATER_Y + 0.24) : h;
  }

  buildingLevel(k: Kind, x: number, y: number, r: number): number {
    const [w, h] = footprint(k, r);
    let s = 0;
    let n = 0;
    for (let j = y * SUB; j <= (y + h) * SUB; j++) {
      for (let i = x * SUB; i <= (x + w) * SUB; i++) {
        s += this.base[j * (SIZE * SUB + 1) + i];
        n++;
      }
    }
    return Math.max(WATER_Y + 0.14, s / n);
  }

  /** Выравнивает площадки под зданиями. */
  flatten() {
    const list = [...this.game.buildings.values()];
    const key = list.map((b) => b.id).join();
    if (key === this.flatKey) return false;
    this.flatKey = key;
    this.height.set(this.base);
    for (const b of list) {
      const [w, h] = footprint(b.k, b.r);
      const level = this.buildingLevel(b.k, b.x, b.y, b.r);
      for (let j = b.y * SUB; j <= (b.y + h) * SUB; j++) for (let i = b.x * SUB; i <= (b.x + w) * SUB; i++) this.height[j * (SIZE * SUB + 1) + i] = level;
    }
    this.upload();
    return true;
  }

  private upload() {
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nor = this.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const p = pos.array as Float32Array;
    const n = nor.array as Float32Array;
    const h = this.height;
    for (let j = 0; j < (SIZE * SUB + 1); j++) {
      for (let i = 0; i < (SIZE * SUB + 1); i++) {
        const a = j * (SIZE * SUB + 1) + i;
        const l = h[i > 0 ? a - 1 : a];
        const r = h[i < (SIZE * SUB + 1) - 1 ? a + 1 : a];
        const u = h[j > 0 ? a - (SIZE * SUB + 1) : a];
        const d = h[j < (SIZE * SUB + 1) - 1 ? a + (SIZE * SUB + 1) : a];
        const nx = ((l - r) * SUB) / 2;
        const nz = ((u - d) * SUB) / 2;
        const len = Math.sqrt(nx * nx + 1 + nz * nz);
        p[a * 3 + 1] = h[a];
        n[a * 3] = nx / len;
        n[a * 3 + 1] = 1 / len;
        n[a * 3 + 2] = nz / len;
      }
    }
    pos.needsUpdate = nor.needsUpdate = true;
    this.mesh.geometry.computeBoundingSphere();
  }

  /** Каналы: песок, скала, плодородие, густота леса. */
  updateKind() {
    const { map, obj } = this.game;
    const d = this.kind.image.data as Uint8Array;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const i = idx(x, y);
        const t = map.terrain[i];
        d[i * 4] = t <= Terrain.sand ? 255 : 0;
        d[i * 4 + 1] = t === Terrain.rock ? 255 : 0;
        d[i * 4 + 2] = Math.round((map.fertility[i] || 0.45) * 255);
        let trees = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < SIZE && yy < SIZE && isTree(obj[idx(xx, yy)])) trees++;
          }
        }
        d[i * 4 + 3] = Math.round((trees / 9) * 255);
      }
    }
    this.kind.needsUpdate = true;
  }

  private spreadProvinces() {
    const { province } = this.game.map;
    this.provExt.set(province);
    let front: number[] = [];
    for (let i = 0; i < SIZE * SIZE; i++) if (province[i] >= 0) front.push(i);
    for (let step = 0; step < 7 && front.length; step++) {
      const next: number[] = [];
      for (const i of front) {
        const x = i % SIZE;
        for (const j of [x > 0 ? i - 1 : -1, x < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE]) {
          if (j >= 0 && j < SIZE * SIZE && this.provExt[j] < 0) {
            this.provExt[j] = this.provExt[i];
            next.push(j);
          }
        }
      }
      front = next;
    }
  }

  provinceAt(x: number, z: number): number {
    if (x < 0 || z < 0 || x >= SIZE || z >= SIZE) return -1;
    return this.provExt[idx(Math.floor(x), Math.floor(z))];
  }

  updateProvinces(town: number) {
    const g = this.game;
    const p = this.prov.image.data as Uint8Array;
    const o = this.own.image.data as Uint8Array;
    const state = g.provOwner.map((owner, id) => (owner === town && town ? 1 : owner ? 2 : town && !claimError(g, id, town) ? 3 : 0));
    const mine = new Float32Array(SIZE * SIZE);
    const other = new Float32Array(SIZE * SIZE);
    const owners = new Int32Array(SIZE * SIZE);
    // Стыки двух чужих городов: в общей маске other такой стык не виден, поэтому помечаем его отдельно в B-канал uOwn
    const seam = new Float32Array(SIZE * SIZE);
    // Цвет владельца чужой земли в линейном свете, по городу один раз
    const townCols = new Map<number, [number, number, number]>();
    for (const t of g.towns.values()) {
      const c = new THREE.Color(t.color);
      townCols.set(t.id, [Math.min(1, c.r), Math.min(1, c.g), Math.min(1, c.b)]);
    }
    const fr = new Float32Array(SIZE * SIZE);
    const fg = new Float32Array(SIZE * SIZE);
    const fb = new Float32Array(SIZE * SIZE);
    for (let i = 0; i < SIZE * SIZE; i++) {
      const id = this.provExt[i];
      p[i * 4] = id + 1;
      p[i * 4 + 1] = id < 0 ? 0 : state[id] * 80;
      p[i * 4 + 2] = isLand(g.map.terrain[i]) || g.map.terrain[i] === Terrain.rock ? 255 : 0;
      p[i * 4 + 3] = 255;
      mine[i] = id >= 0 && state[id] === 1 ? 1 : 0;
      other[i] = id >= 0 && state[id] === 2 ? 1 : 0;
      owners[i] = id >= 0 ? g.provOwner[id] : 0;
      if (id >= 0 && state[id] === 2) {
        const c = townCols.get(g.provOwner[id]);
        if (c) {
          fr[i] = c[0];
          fg[i] = c[1];
          fb[i] = c[2];
        }
      }
    }
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const i = idx(x, y);
        const own = owners[i];
        if (!own || own === town) continue;
        for (const n of [x + 1 < SIZE ? i + 1 : -1, y + 1 < SIZE ? i + SIZE : -1]) {
          if (n >= 0 && owners[n] && owners[n] !== own && owners[n] !== town) seam[i] = seam[n] = 1;
        }
      }
    }
    // Двойное размытие: ступеньки клеток превращаются в плавную линию
    const blur = (a: Float32Array, passes = 2) => {
      for (let pass = 0; pass < passes; pass++) {
        const src = a.slice();
        for (let y = 0; y < SIZE; y++) {
          for (let x = 0; x < SIZE; x++) {
            let s = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) s += src[idx(Math.min(SIZE - 1, Math.max(0, x + dx)), Math.min(SIZE - 1, Math.max(0, y + dy)))];
            }
            a[idx(x, y)] = s / 9;
          }
        }
      }
    };
    blur(mine);
    blur(other);
    blur(fr);
    blur(fg);
    blur(fb);
    blur(seam, 1);
    const oc = this.ownCol.image.data as Uint8Array;
    for (let i = 0; i < SIZE * SIZE; i++) {
      o[i * 4] = Math.round(mine[i] * 255);
      o[i * 4 + 1] = Math.round(other[i] * 255);
      o[i * 4 + 2] = Math.round(Math.min(1, seam[i]) * 255);
      o[i * 4 + 3] = 255;
      oc[i * 4] = Math.round(Math.min(1, fr[i]) * 255);
      oc[i * 4 + 1] = Math.round(Math.min(1, fg[i]) * 255);
      oc[i * 4 + 2] = Math.round(Math.min(1, fb[i]) * 255);
      oc[i * 4 + 3] = Math.round(Math.min(1, other[i]) * 255);
    }
    this.prov.needsUpdate = this.own.needsUpdate = true;
    this.ownCol.needsUpdate = true;
  }

  /** Разметка клеток инструментом. */
  setPlan(cells: Iterable<[number, number]>) {
    const d = this.plan.image.data as Uint8Array;
    d.fill(0);
    for (const [i, v] of cells) d[i * 4] = v;
    this.plan.needsUpdate = true;
  }

  /** Дороги, утоптанные дворы и тень под стенами. Каналы: дорога, двор, затенение. */
  repaint() {
    const { ctx, game } = this;
    const { road, map } = game;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIZE * PX, SIZE * PX);
    ctx.globalCompositeOperation = 'lighten';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const onRoad = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && road[idx(x, y)] === 1;
    const seg: number[][] = [];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (!onRoad(x, y) || isWater(map.terrain[idx(x, y)])) continue;
        const cx = x + 0.5;
        const cy = y + 0.5;
        seg.push([cx, cy, cx, cy]);
        for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
          if (!onRoad(x + dx, y + dy)) continue;
          if (dx && dy && (onRoad(x + dx, y) || onRoad(x, y + dy))) continue;
          seg.push([cx, cy, cx + dx, cy + dy]);
        }
        // Дорога доходит до мостков
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          if (onRoad(x + dx, y + dy) && isWater(map.terrain[idx(x + dx, y + dy)])) seg.push([cx, cy, cx + dx * 0.7, cy + dy * 0.7]);
        }
      }
    }
    // Тропинка от двери к соседней дороге
    const doors: number[][] = [];
    const steps: number[][] = [];
    for (const b of game.buildings.values()) {
      const [dx, dy] = doorTile(b.k, b.x, b.y, b.r);
      const [ox, oy] = [[0, 1], [1, 0], [0, -1], [-1, 0]][b.r];
      // Нет дороги — только вытоптанный пятачок у порога
      if (!onRoad(dx + ox, dy + oy)) steps.push([dx + 0.5 + ox * 0.3, dy + 0.5 + oy * 0.3, dx + 0.5 + ox * 0.55, dy + 0.5 + oy * 0.55]);
      else doors.push([dx + 0.5 + ox * 0.1, dy + 0.5 + oy * 0.1, dx + 0.5 + ox, dy + 0.5 + oy]);
    }
    const strokes = (list: number[][], widths: [number, number][], channel: 0 | 1 | 2) => {
      for (const [w, v] of widths) {
        ctx.strokeStyle = `rgb(${[0, 1, 2].map((c) => (c === channel ? v : 0)).join()})`;
        ctx.lineWidth = w * PX;
        ctx.beginPath();
        for (const [a, b, c, d] of list) {
          ctx.moveTo(a * PX, b * PX);
          ctx.lineTo(c * PX + 0.01, d * PX);
        }
        ctx.stroke();
      }
    };
    strokes(seg, [[1.0, 60], [0.84, 125], [0.66, 200], [0.48, 255]], 0);
    strokes(doors, [[0.6, 70], [0.42, 140], [0.28, 190]], 0);
    strokes(steps, [[0.75, 60], [0.5, 110], [0.3, 140]], 1);

    for (const b of game.buildings.values()) {
      const [w, h] = footprint(b.k, b.r);
      const soft = b.k === 'garden' ? 0 : BUILDINGS[b.k].cat === 'raw' ? 215 : 165;
      const box = (grow: number, color: string, r: number) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect((b.x - grow) * PX, (b.y - grow) * PX, (w + grow * 2) * PX, (h + grow * 2) * PX, r * PX);
        ctx.fill();
      };
      if (b.k === 'field') {
        box(-0.04, 'rgb(0,200,0)', 0.2);
        continue;
      }
      if (soft) {
        box(0.12, `rgb(0,${soft * 0.4},0)`, 0.6);
        box(-0.08, `rgb(0,${soft * 0.75},0)`, 0.55);
        box(-0.25, `rgb(0,${soft},0)`, 0.45);
      }
      box(0.06, 'rgb(0,0,50)', 0.5);
      box(-0.12, 'rgb(0,0,110)', 0.4);
      box(-0.28, 'rgb(0,0,190)', 0.3);
    }
    ctx.globalCompositeOperation = 'source-over';
    this.paint.needsUpdate = true;
  }

  private patch(mat: THREE.MeshLambertMaterial) {
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, U, this.u);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = position;\nvWN = normal;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vWPos;
varying vec3 vWN;
uniform float uTime, uSnow, uFrost, uAutumn, uSpring, uCloud, uLand, uHoverProv, uFert, uSelectOn;
uniform sampler2D uKind;
uniform sampler2D uPaint;
uniform sampler2D uOwn;
uniform sampler2D uProv;
uniform sampler2D uPlan;
uniform sampler2D uOwnCol;
uniform vec3 uTownColor;
uniform vec4 uCircle, uSelect;
#define SIZE ${this.game.map.size}.0
${NOISE}
${CLOUDS}
float boxDist(vec2 p, vec4 r, float round) {
  vec2 c = (r.xy + r.zw) * 0.5, h = (r.zw - r.xy) * 0.5;
  vec2 d = abs(p - c) - h + round;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - round;
}
float provId(vec2 p) { return floor(texture2D(uProv, p / SIZE).r * 255.0 + 0.5); }
vec3 ownerColorAt(vec2 p) {
  vec4 oc = texture2D(uOwnCol, p / SIZE);
  return clamp(oc.rgb / max(oc.a, 0.001), 0.0, 1.5);
}`)
        .replace('#include <color_fragment>', `
vec2 P = vWPos.xz;
float H = vWPos.y;
float big = fbm2(P * 0.16);
float mid = fbm2(P * 0.95 + 31.0);
float fine = vnoise(P * 9.0);
float blades = vnoise(vec2(P.x * 26.0 + mid * 3.0, P.y * 9.0));
vec2 warp = (vec2(vnoise(P * 1.3), vnoise(P * 1.3 + 17.0)) - 0.5) * 1.1;
vec4 kind = texture2D(uKind, (P + warp) / SIZE);
vec4 pt = texture2D(uPaint, P / SIZE);

// Трава: летом сочная, осенью выгорает; бедная почва желтее
float lush = clamp(kind.b * 1.25 - 0.2 + (big - 0.5) * 0.5, 0.0, 1.0);
vec3 summer = mix(vec3(0.40, 0.43, 0.15), vec3(0.19, 0.32, 0.075), lush);
vec3 spring = mix(vec3(0.42, 0.49, 0.16), vec3(0.24, 0.42, 0.09), lush);
vec3 autumn = mix(vec3(0.46, 0.38, 0.14), vec3(0.33, 0.33, 0.10), lush);
vec3 grass = mix(mix(summer, spring, uSpring), autumn, uAutumn);
grass *= 0.86 + 0.2 * mid + 0.1 * fine + 0.12 * (blades - 0.5);
grass = mix(grass, grass * vec3(0.62, 0.66, 0.6) + vec3(0.03, 0.02, 0.0), kind.a * 0.8);

vec3 sand = mix(vec3(0.70, 0.57, 0.34), vec3(0.80, 0.69, 0.46), mid) * (0.94 + 0.1 * fine);
sand *= mix(0.62, 1.0, smoothstep(-0.24, -0.02, H + (mid - 0.5) * 0.06));
float strata = vnoise(vec2(H * 5.5 + mid * 2.0, big * 3.0));
vec3 rock = mix(vec3(0.27, 0.25, 0.235), vec3(0.50, 0.475, 0.44), strata * 0.7 + fine * 0.3);
float steep = 1.0 - vWN.y;
float sandy = smoothstep(0.35, 0.65, kind.r);
float rocky = smoothstep(0.32, 0.68, kind.g + steep * 0.35 - 0.06);
diffuseColor.rgb = mix(grass, sand, sandy);
diffuseColor.rgb = mix(diffuseColor.rgb, rock, rocky);
// Трава цепляется за пологие уступы
diffuseColor.rgb = mix(diffuseColor.rgb, grass * 0.9, rocky * smoothstep(0.86, 0.97, vWN.y) * (1.0 - smoothstep(0.5, 1.6, H)) * 0.7);

float yard = smoothstep(0.3, 0.62, pt.g + (mid - 0.5) * 0.3);
vec3 dirt = mix(vec3(0.33, 0.23, 0.13), vec3(0.46, 0.34, 0.20), mid) * (0.92 + 0.14 * fine);
diffuseColor.rgb = mix(diffuseColor.rgb, dirt, yard * 0.85);
float road = smoothstep(0.34, 0.60, pt.r + (vnoise(P * 4.2) - 0.5) * 0.26);
vec3 track = mix(vec3(0.44, 0.33, 0.20), vec3(0.58, 0.46, 0.30), mid * 0.7 + fine * 0.3);
track *= 0.93 + 0.12 * vnoise(P * 17.0);
diffuseColor.rgb = mix(diffuseColor.rgb, track * mix(0.74, 1.0, smoothstep(0.45, 0.9, pt.r)), road);

// Снег ложится пятнами, на дорогах притоптан, на пиках лежит всегда
float cover = smoothstep(0.0, 0.3, uSnow * 1.3 - fbm2(P * 0.7) * 0.95);
cover = max(cover, smoothstep(3.1, 4.0, H + (mid - 0.5) * 1.6));
cover *= smoothstep(0.55, 0.8, vWN.y + (mid - 0.5) * 0.2) * smoothstep(-0.25, -0.19, H);
vec3 snowCol = mix(vec3(0.80, 0.86, 0.94), vec3(0.93, 0.96, 1.0), mid);
diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, cover * (1.0 - 0.62 * road) * (1.0 - 0.3 * yard));
// Иней: при лёгком морозе без снега земля серебрится пятнами и на дорожках
float frost = uFrost * smoothstep(0.08, 0.5, 0.62 - fbm2(P * 0.55) * 0.85 - (hash21(P * 3.1) - 0.5) * 0.12) * smoothstep(0.6, 0.92, vWN.y) * smoothstep(-0.2, -0.04, H);
vec3 frostCol = mix(vec3(0.78, 0.85, 0.94), vec3(0.92, 0.95, 0.99), fine);
diffuseColor.rgb = mix(diffuseColor.rgb, frostCol, frost * (1.0 - cover) * (1.0 - 0.55 * road));
diffuseColor.rgb *= 1.0 - 0.5 * pt.b;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  // Скалы гранёные, как и всё остальное; земля гладкая
  vec3 flatN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  float rk = smoothstep(0.3, 0.7, texture2D(uKind, vWPos.xz / SIZE).g + (1.0 - vWN.y) * 0.4);
  normal = normalize(mix(normal, flatN, rk * 0.85));
}`)
        .replace('#include <opaque_fragment>', `
outgoingLight *= cloudShade(P);
float land = smoothstep(-0.26, -0.16, H);
// Граница владений: тонкая линия и мягкая кайма внутрь
vec3 ownT = texture2D(uOwn, P / SIZE).rgb;
float ow = max(fwidth(ownT.x), 1e-4);
float od = (ownT.x - 0.5) / ow;
float rim = 1.0 - smoothstep(0.8, 2.2, abs(od - 0.6));
outgoingLight = mix(outgoingLight, uTownColor * 1.15, (rim * 0.75 + (1.0 - smoothstep(0.5, 0.78, ownT.x)) * step(0.5, ownT.x) * 0.22) * land);
// Чужая земля: заметная кайма и лёгкая заливка цветом города-владельца — одним для всех смотрящих
float ew = max(fwidth(ownT.y), 1e-4);
float orim = 1.0 - smoothstep(0.8, 2.2, abs((ownT.y - 0.5) / ew - 0.6));
float ofill = (1.0 - smoothstep(0.5, 0.78, ownT.y)) * step(0.5, ownT.y);
outgoingLight = mix(outgoingLight, ownerColorAt(P), (orim * 0.9 + ofill * 0.16) * land);
// Стык двух чужих городов: полоска ровно на границе — где цвет равен середине между цветами по сторонам; каждая половина красится своим цветом вплотную
vec3 cPX = ownerColorAt(P + vec2(2.0, 0.0)), cMX = ownerColorAt(P - vec2(2.0, 0.0));
vec3 cPZ = ownerColorAt(P + vec2(0.0, 2.0)), cMZ = ownerColorAt(P - vec2(0.0, 2.0));
float useX = step(length(cPZ - cMZ), length(cPX - cMX));
vec3 seamCP = mix(cPZ, cPX, useX), seamCM = mix(cMZ, cMX, useX);
vec3 seamAxis = seamCP - seamCM;
float seamLen = max(length(seamAxis), 1e-4);
float seamT = dot(ownerColorAt(P) - (seamCP + seamCM) * 0.5, seamAxis / seamLen) / seamLen;
float seamBand = (1.0 - smoothstep(0.8, 2.2, abs(seamT) / max(fwidth(seamT), 1e-5))) * smoothstep(0.3, 0.5, ownT.b);
outgoingLight = mix(outgoingLight, (seamT >= 0.0 ? seamCP : seamCM) * 1.1, seamBand * 0.9 * land);

if (uFert > 0.0) {
  float f = texture2D(uKind, P / SIZE).b;
  vec3 heat = f < 0.5 ? mix(vec3(0.62, 0.16, 0.07), vec3(0.78, 0.55, 0.10), f * 2.0) : mix(vec3(0.78, 0.55, 0.10), vec3(0.12, 0.46, 0.10), f * 2.0 - 1.0);
  outgoingLight = mix(outgoingLight, heat, uFert * 0.45 * land * (1.0 - rocky) * (1.0 - sandy));
}
if (uLand > 0.0) {
  vec2 w2 = (vec2(vnoise(P * 0.9 + 3.0), vnoise(P * 0.9 + 23.0)) - 0.5) * 0.7;
  vec2 pp = P + w2;
  float id = provId(pp);
  float e = max(0.07, fwidth(P.x) * 1.4);
  float edge = 0.0;
  edge = max(edge, step(0.5, abs(id - provId(pp + vec2(e, 0.0)))));
  edge = max(edge, step(0.5, abs(id - provId(pp - vec2(e, 0.0)))));
  edge = max(edge, step(0.5, abs(id - provId(pp + vec2(0.0, e)))));
  edge = max(edge, step(0.5, abs(id - provId(pp - vec2(0.0, e)))));
  float st = floor(texture2D(uProv, pp / SIZE).g * 255.0 / 80.0 + 0.5);
  vec3 tone = outgoingLight;
  if (id > 0.5 && st < 0.5) tone = mix(vec3(dot(outgoingLight, vec3(0.33))), outgoingLight, 0.45) * 0.78;
  if (st > 1.5 && st < 2.5) tone = mix(outgoingLight, ownerColorAt(pp), 0.35);
  if (st > 2.5) tone = mix(outgoingLight, vec3(0.9, 0.95, 1.0), 0.16);
  if (abs(id - 1.0 - uHoverProv) < 0.5 && st > 2.5) tone = mix(outgoingLight, vec3(1.0, 0.82, 0.35), 0.38);
  tone = mix(tone, vec3(1.0), edge * 0.7);
  outgoingLight = mix(outgoingLight, tone, uLand * land);
}
if (uCircle.w > 0.0) {
  float d = length(P - uCircle.xy) - uCircle.z;
  float px = fwidth(d);
  outgoingLight = mix(outgoingLight, vec3(1.0), ((1.0 - smoothstep(px * 0.6, px * 1.8, abs(d))) * 0.9 + step(d, 0.0) * 0.09) * uCircle.w);
}
float plan = texture2D(uPlan, P / SIZE).r;
if (plan > 0.1) {
  vec2 c = fract(P) - 0.5;
  float bd = max(abs(c.x), abs(c.y));
  float px = fwidth(P.x);
  if (plan > 0.9) {
    float ring = abs(length(c) - 0.4);
    outgoingLight = mix(outgoingLight, vec3(1.0, 0.8, 0.25), (1.0 - smoothstep(px * 0.5 + 0.02, px * 1.6 + 0.03, ring)) * 0.9);
  } else {
    vec3 tone = plan < 0.5 ? vec3(0.32, 0.62, 1.0) : vec3(0.95, 0.22, 0.12);
    float line = smoothstep(0.5 - px * 1.5 - 0.03, 0.5 - px * 0.5, bd);
    outgoingLight = mix(outgoingLight, tone, 0.42 + line * 0.38);
  }
}
if (uSelectOn > 0.0) {
  float d = boxDist(P, uSelect, 0.35);
  float px = fwidth(d);
  outgoingLight = mix(outgoingLight, vec3(1.0), (1.0 - smoothstep(px * 0.7, px * 2.0 + 0.03, abs(d - 0.06))) * uSelectOn);
  outgoingLight += vec3(0.25) * (1.0 - smoothstep(0.0, 0.7, abs(d))) * 0.35 * uSelectOn;
}
#include <opaque_fragment>`);
    };
    // Программа печёт размер карты в шейдер: ключ обязан его учитывать, иначе Three переиспользует программу меню (144) для большой карты
    const groundSize = this.game.map.size;
    mat.customProgramCacheKey = () => `cb-ground-${groundSize}`;
  }
}
