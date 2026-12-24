// Генерация карты по строке-сиду. Одинаково работает на сервере и в браузере,
// поэтому сам рельеф по сети не передаётся.
import { WATER_Y, mapSize, setSize } from './config';
import { MATURE, Obj, isTree } from './buildings';
import { Noise, Rng, hashString } from './rng';

export const Terrain = { deep: 0, shallow: 1, sand: 2, grass: 3, rock: 4 } as const;

export interface Province {
  id: number;
  /** Клетка суши около центра: сюда ставим подпись. */
  x: number;
  y: number;
  /** Сколько в провинции пригодной земли. */
  land: number;
  near: number[];
  deposits: number[];
  fertility: number;
}

export interface MapData {
  seed: string;
  size: number;
  /** Сторона клетки провинций: 16 у новых карт, 12 и 24 у старых сохранений. */
  provS: number;
  /** Высоты вершин, (size+1)². */
  height: Float32Array;
  terrain: Uint8Array;
  fertility: Float32Array;
  /** 0 — холодный север, 1 — тёплый юг. */
  warmth: Float32Array;
  /** Номер провинции клетки или -1. */
  province: Int16Array;
  provinces: Province[];
  /** Начальные деревья, кусты и залежи. */
  obj: Uint8Array;
  amt: Uint16Array;
  /** Хорошие места для ратуши, лучшие впереди. */
  starts: { x: number; y: number }[];
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (v: number) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};

export const isLand = (t: number) => t === Terrain.sand || t === Terrain.grass;
export const isWater = (t: number) => t <= Terrain.shallow;

export const PROV_S = 16;
export const PROV_S_OLD = 12;
/** Все ячейки, что были у карт: смена PROV_S добавляет сюда прежнюю, старые карты не должны пересобраться. */
const PAST_PROV_S = new Set([PROV_S_OLD, 24, PROV_S]);

export function generateMap(seed: string, size?: number, provS?: number): MapData {
  const N = mapSize(size);
  // Старые сохранения просят прежнюю ячейку — их карты обязаны собраться байт в байт
  const S = provS != null && PAST_PROV_S.has(provS) ? provS : PROV_S;
  setSize(N);
  const V = N + 1;
  const base = hashString(seed);
  const rng = new Rng(base ^ 0x5eed);
  const land = new Noise(base + 1);
  const mount = new Noise(base + 2);
  const detail = new Noise(base + 3);
  const forest = new Noise(base + 4);
  const soil = new Noise(base + 5);

  // --- Высоты ---
  const elev = new Float32Array(V * V);
  const height = new Float32Array(V * V);
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < V; i++) {
      const u = (i / N) * 2 - 1;
      const v = (j / N) * 2 - 1;
      const round = Math.sqrt(u * u + v * v);
      const edge = Math.max(Math.abs(u), Math.abs(v));
      const fall = round * 0.55 + edge * 0.45;
      let e = land.fbm(i * 0.021 + 5, j * 0.021 + 9, 4) * 0.95 + 0.5 - fall * fall * fall * 0.85;
      if (edge > 0.86) e -= ((edge - 0.86) / 0.14) * 1.1;
      elev[j * V + i] = e;

      let h: number;
      if (e < 0) {
        h = Math.max(WATER_Y + e * 3.4, -3.2);
      } else {
        h = WATER_Y + 0.27 * smooth(e / 0.08) + (detail.at(i * 0.27, j * 0.27) * 0.05 + 0.03) * smooth(e / 0.1);
        const mask = mount.fbm(i * 0.03 + 40, j * 0.03 + 70, 3);
        const m = (mask - 0.23) * smooth((e - 0.16) / 0.2);
        if (m > 0) {
          const ridge = 1 - Math.abs(detail.at(i * 0.11 + 200, j * 0.11 + 100));
          h += m * (7 + 9 * ridge) + m * detail.at(i * 0.5, j * 0.5) * 3;
        }
      }
      height[j * V + i] = h;
    }
  }

  const terrain = new Uint8Array(N * N);
  const classify = () => {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const a = y * V + x;
        const hs = [height[a], height[a + 1], height[a + V], height[a + V + 1]];
        const avg = (hs[0] + hs[1] + hs[2] + hs[3]) / 4;
        const spread = Math.max(...hs) - Math.min(...hs);
        const e = (elev[a] + elev[a + 1] + elev[a + V] + elev[a + V + 1]) / 4;
        let t: number = Terrain.grass;
        if (avg < WATER_Y - 0.02) t = avg < WATER_Y - 1.15 ? Terrain.deep : Terrain.shallow;
        else if (avg > 0.7 || (avg > 0.3 && spread > 0.6)) t = Terrain.rock;
        else if (e < 0.07) t = Terrain.sand;
        terrain[y * N + x] = t;
      }
    }
  };
  classify();

  carveRivers(N, height, terrain, new Noise(base + 6), rng);
  classify();
  // Песок только у воды, низины внутри острова зарастают травой
  const shore = distanceField(N, (i) => isWater(terrain[i]), 5);
  for (let i = 0; i < N * N; i++) if (terrain[i] === Terrain.sand && shore[i] > 2) terrain[i] = Terrain.grass;

  // --- Климат и плодородие ---
  const warmth = new Float32Array(N * N);
  const fertility = new Float32Array(N * N);
  const wet = distanceField(N, (i) => isWater(terrain[i]), 6);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const w = clamp((y / N - 0.5) * 1.15 + 0.5 + soil.fbm(x * 0.03 + 11, y * 0.03 + 3, 2) * 0.35, 0, 1);
      warmth[i] = w;
      const near = 1 - clamp(wet[i] / 6, 0, 1);
      const f = 0.58 + soil.fbm(x * 0.045, y * 0.045, 3) * 0.55 + near * 0.16 - (w < 0.3 ? (0.3 - w) * 0.9 : 0);
      fertility[i] = terrain[i] === Terrain.grass ? clamp(f, 0.2, 1) : terrain[i] === Terrain.sand ? 0.2 : 0;
    }
  }

  const { province, provinces } = makeProvinces(N, terrain, new Noise(base + 7), rng, S);

  // --- Залежи, кусты, лес ---
  const obj = new Uint8Array(N * N);
  const amt = new Uint16Array(N * N);
  const tilesOf: number[][] = provinces.map(() => []);
  for (let i = 0; i < N * N; i++) if (province[i] >= 0 && terrain[i] === Terrain.grass) tilesOf[province[i]].push(i);
  const nearRock = distanceField(N, (i) => terrain[i] === Terrain.rock, 8);

  const blob = (start: number, type: number, n: number, lo: number, hi: number) => {
    const open = [start];
    let placed = 0;
    while (open.length && placed < n) {
      const i = open.splice(rng.int(open.length), 1)[0];
      if (obj[i] || terrain[i] !== Terrain.grass) continue;
      obj[i] = type;
      amt[i] = Math.floor(rng.range(lo, hi));
      placed++;
      const x = i % N;
      const y = (i - x) / N;
      if (x > 1) open.push(i - 1);
      if (x < N - 2) open.push(i + 1);
      if (y > 1) open.push(i - N);
      if (y < N - 2) open.push(i + N);
    }
    return placed;
  };

  for (const p of provinces) {
    const tiles = tilesOf[p.id];
    if (tiles.length < 30) continue;
    const rocky = tiles.some((i) => nearRock[i] < 4);
    const coastal = tiles.filter((i) => wet[i] <= 3).length > 14;
    const away = (i: number) => Math.abs((i % N) - p.x) + Math.abs(Math.floor(i / N) - p.y) >= 5;
    const place = (type: number, chance: number, prefer: (i: number) => boolean, lo: number, hi: number) => {
      if (!rng.chance(chance)) return;
      let spots = tiles.filter((i) => !obj[i] && away(i) && prefer(i));
      if (!spots.length) spots = tiles.filter((i) => !obj[i] && away(i));
      if (!spots.length) return;
      if (blob(rng.pick(spots), type, 7 + rng.int(6), lo, hi) >= 4) p.deposits.push(type);
    };
    // На провинции 12×12 попытка ровно одна — генерация старых сидов не меняется,
    // а на больших провинциях столько же попыток на каждые 144 клетки, чтобы
    // залежи и ягоды не поредели вчетверо
    const tries = Math.max(1, Math.round((S * S) / 144));
    for (let k = 0; k < tries; k++) {
      place(Obj.stone, 0.45, (i) => nearRock[i] < 6, 180, 320);
      place(Obj.clay, coastal ? 0.42 : 0.14, (i) => wet[i] <= 4, 160, 280);
      place(Obj.ore, rocky ? 0.5 : 0.1, (i) => nearRock[i] < 5, 160, 300);
      place(Obj.coal, rocky ? 0.5 : 0.1, (i) => nearRock[i] < 5, 160, 300);
      // Ягодник в большинстве провинций
      const spots = tiles.filter((i) => !obj[i] && away(i));
      if (spots.length && rng.chance(0.72)) {
        const c = rng.pick(spots);
        const cx = c % N;
        const cy = Math.floor(c / N);
        for (let q = 0; q < 11; q++) {
          const x = cx + rng.int(7) - 3;
          const y = cy + rng.int(7) - 3;
          const i = y * N + x;
          if (x > 1 && y > 1 && x < N - 2 && y < N - 2 && !obj[i] && terrain[i] === Terrain.grass) {
            obj[i] = Obj.bush;
            amt[i] = MATURE;
          }
        }
      }
    }
  }

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (terrain[i] !== Terrain.grass || obj[i]) continue;
      const f = forest.fbm(x * 0.055 + 3, y * 0.055 + 8, 3) + forest.at(x * 0.31, y * 0.31) * 0.12;
      const w = warmth[i];
      const dry = w > 0.75 ? (w - 0.75) * 0.5 : 0;
      const p = f - dry > 0.06 ? 0.86 : f - dry > -0.05 ? 0.42 : 0.04;
      if (!rng.chance(p)) {
        if (f > -0.12 && f < 0.05 && rng.chance(0.01)) {
          obj[i] = Obj.bush;
          amt[i] = MATURE;
        }
        continue;
      }
      const s = detail.at(x * 0.09 + 60, y * 0.09 + 30) + rng.range(-0.35, 0.35);
      obj[i] = w < 0.36 + s * 0.2 ? Obj.pine : s > 0.12 ? Obj.birch : s < -0.28 ? Obj.pine : Obj.oak;
      amt[i] = rng.chance(0.86) ? MATURE : 20 + rng.int(70);
    }
  }

  for (const p of provinces) {
    const t = tilesOf[p.id];
    p.fertility = t.length ? t.reduce((s, i) => s + fertility[i], 0) / t.length : 0;
  }

  const starts = findStarts(N, terrain, obj, fertility, warmth, provinces);
  return { seed, size: N, provS: S, height, terrain, fertility, warmth, province, provinces, obj, amt, starts };
}

/** Расстояние (в шагах) до ближайшей клетки-источника, не дальше max. */
function distanceField(N: number, src: (i: number) => boolean, max: number): Float32Array {
  const d = new Float32Array(N * N).fill(max);
  let front: number[] = [];
  for (let i = 0; i < N * N; i++) {
    if (src(i)) {
      d[i] = 0;
      front.push(i);
    }
  }
  for (let step = 1; step < max && front.length; step++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % N;
      for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N]) {
        if (j >= 0 && j < N * N && d[j] > step) {
          d[j] = step;
          next.push(j);
        }
      }
    }
    front = next;
  }
  return d;
}

/** Реки: ищем извилистый путь от предгорий к морю и углубляем русло. */
function carveRivers(N: number, height: Float32Array, terrain: Uint8Array, noise: Noise, rng: Rng) {
  const V = N + 1;
  // Море — вода, связанная с краем карты
  const sea = new Uint8Array(N * N);
  const stack = [0];
  sea[0] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % N;
    for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N]) {
      if (j >= 0 && j < N * N && !sea[j] && isWater(terrain[j])) {
        sea[j] = 1;
        stack.push(j);
      }
    }
  }
  // Дейкстра от моря корзинами: стоимость клетки зависит от шума, горы обходим
  const dist = new Float32Array(N * N).fill(1e9);
  const from = new Int32Array(N * N).fill(-1);
  const buckets: number[][] = [];
  const push = (i: number, d: number) => {
    const b = Math.floor(d);
    (buckets[b] ??= []).push(i);
  };
  for (let i = 0; i < N * N; i++) {
    if (sea[i]) {
      dist[i] = 0;
      push(i, 0);
    }
  }
  for (let b = 0; b < buckets.length; b++) {
    const q = buckets[b];
    if (!q) continue;
    for (let k = 0; k < q.length; k++) {
      const i = q[k];
      if (Math.floor(dist[i]) < b) continue;
      const x = i % N;
      const y = (i - x) / N;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 1 || ny < 1 || nx >= N - 1 || ny >= N - 1) continue;
          const j = ny * N + nx;
          const n = noise.fbm(nx * 0.09, ny * 0.09, 2) + 0.5;
          const cost = (1 + Math.max(0, n) * 5 + (terrain[j] === Terrain.rock ? 14 : 0)) * (dx && dy ? 1.414 : 1);
          if (dist[i] + cost < dist[j] - 1e-6) {
            dist[j] = dist[i] + cost;
            from[j] = i;
            push(j, dist[j]);
          }
        }
      }
    }
  }
  const cand: number[] = [];
  for (let i = 0; i < N * N; i++) if (terrain[i] === Terrain.grass && dist[i] > 60) cand.push(i);
  cand.sort((a, b) => dist[b] - dist[a] || a - b);
  const top = cand.slice(0, Math.floor(cand.length * 0.45));
  const sources: number[] = [];
  for (let tries = 0; tries < 80 && sources.length < 3 && top.length; tries++) {
    const c = rng.pick(top);
    const far = sources.every((s) => Math.abs((s % N) - (c % N)) + Math.abs(Math.floor(s / N) - Math.floor(c / N)) > 46);
    if (far) sources.push(c);
  }
  const wetDist = new Float32Array(V * V).fill(99);
  for (const s of sources) {
    let pts: [number, number][] = [];
    for (let i = s, k = 0; i >= 0 && k < 500; i = from[i], k++) {
      if (k % 3 === 0 || from[i] < 0) pts.push([(i % N) + 0.5, Math.floor(i / N) + 0.5]);
      if (sea[i]) break;
    }
    for (let r = 0; r < 2; r++) {
      const q: [number, number][] = [pts[0]];
      for (let k = 0; k < pts.length - 1; k++) {
        const [ax, ay] = pts[k];
        const [bx, by] = pts[k + 1];
        q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
      q.push(pts[pts.length - 1]);
      pts = q;
    }
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[k + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = dx * dx + dy * dy || 1;
      // У истока река уже
      const slim = Math.max(0, 1 - k / 26) * 0.7;
      for (let j = Math.max(0, Math.floor(Math.min(ay, by)) - 3); j <= Math.min(N, Math.ceil(Math.max(ay, by)) + 3); j++) {
        for (let i = Math.max(0, Math.floor(Math.min(ax, bx)) - 3); i <= Math.min(N, Math.ceil(Math.max(ax, bx)) + 3); i++) {
          const t = clamp(((i - ax) * dx + (j - ay) * dy) / len, 0, 1);
          const ex = i - ax - dx * t;
          const ey = j - ay - dy * t;
          const d = Math.sqrt(ex * ex + ey * ey) + slim;
          if (d < wetDist[j * V + i]) wetDist[j * V + i] = d;
        }
      }
    }
  }
  for (let a = 0; a < V * V; a++) {
    if (wetDist[a] < 3.2) height[a] = Math.min(height[a], WATER_Y + (wetDist[a] - 1.45) * 0.62);
  }
}

function makeProvinces(N: number, terrain: Uint8Array, warp: Noise, rng: Rng, S: number) {
  const K = Math.ceil(N / S);
  const cx: number[] = [];
  const cy: number[] = [];
  for (let j = 0; j < K; j++) {
    for (let i = 0; i < K; i++) {
      const w = Math.min(S, N - i * S);
      const h = Math.min(S, N - j * S);
      const r1 = rng.range(-0.34, 0.34);
      const r2 = rng.range(-0.34, 0.34);
      // Полная ячейка — тем же выражением, что и раньше: старые карты не меняются.
      // Карты без кратной сетки (72 и 216 при клетке 16) добирают узкий последний ряд и столбец.
      cx.push(w === S ? (i + 0.5 + r1) * S : i * S + (0.5 + r1) * w);
      cy.push(h === S ? (j + 0.5 + r2) * S : j * S + (0.5 + r2) * h);
    }
  }
  const shore = distanceField(N, (i) => !isWater(terrain[i]), 4);
  const raw = new Int16Array(N * N).fill(-1);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const t = y * N + x;
      if (shore[t] > 2) continue;
      const wx = x + warp.at(x * 0.11, y * 0.11) * 3.2;
      const wy = y + warp.at(x * 0.11 + 50, y * 0.11 + 50) * 3.2;
      const gi = Math.floor(wx / S);
      const gj = Math.floor(wy / S);
      let best = 1e9;
      for (let j = Math.max(0, gj - 2); j <= Math.min(K - 1, gj + 2); j++) {
        for (let i = Math.max(0, gi - 2); i <= Math.min(K - 1, gi + 2); i++) {
          const c = j * K + i;
          const d = (cx[c] - wx) * (cx[c] - wx) + (cy[c] - wy) * (cy[c] - wy);
          if (d < best) {
            best = d;
            raw[t] = c;
          }
        }
      }
    }
  }
  // Мелкие обрезки присоединяем к соседу с самой длинной общей границей
  const total = K * K;
  for (let pass = 0; pass < 4; pass++) {
    const landN = new Int32Array(total);
    for (let i = 0; i < N * N; i++) if (raw[i] >= 0 && isLand(terrain[i])) landN[raw[i]]++;
    const border = new Map<number, Map<number, number>>();
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const a = raw[y * N + x];
        if (a < 0) continue;
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          if (x + dx >= N || y + dy >= N) continue;
          const b = raw[(y + dy) * N + x + dx];
          if (b < 0 || b === a) continue;
          for (const [p, q] of [[a, b], [b, a]]) {
            const m = border.get(p) ?? new Map<number, number>();
            m.set(q, (m.get(q) ?? 0) + 1);
            border.set(p, m);
          }
        }
      }
    }
    const to = new Int32Array(total).map((_, i) => i);
    for (let p = 0; p < total; p++) {
      if (landN[p] === 0 || landN[p] >= 45) {
        if (landN[p] === 0) to[p] = -1;
        continue;
      }
      let best = -1;
      let len = 0;
      for (const [q, l] of border.get(p) ?? []) {
        if (landN[q] >= 45 && l > len) {
          best = q;
          len = l;
        }
      }
      if (best >= 0) to[p] = best;
      else if (pass === 3) to[p] = -1;
    }
    for (let i = 0; i < N * N; i++) if (raw[i] >= 0) raw[i] = to[raw[i]];
  }

  const index = new Map<number, number>();
  const province = new Int16Array(N * N).fill(-1);
  const sum: { x: number; y: number; n: number }[] = [];
  for (let i = 0; i < N * N; i++) {
    if (raw[i] < 0) continue;
    let id = index.get(raw[i]);
    if (id === undefined) {
      id = index.size;
      index.set(raw[i], id);
      sum.push({ x: 0, y: 0, n: 0 });
    }
    province[i] = id;
    if (isLand(terrain[i])) {
      sum[id].x += i % N;
      sum[id].y += Math.floor(i / N);
      sum[id].n++;
    }
  }
  const near = sum.map(() => new Set<number>());
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const a = province[y * N + x];
      if (a < 0) continue;
      const r = x + 1 < N ? province[y * N + x + 1] : -1;
      const d = y + 1 < N ? province[(y + 1) * N + x] : -1;
      for (const b of [r, d]) {
        if (b >= 0 && b !== a) {
          near[a].add(b);
          near[b].add(a);
        }
      }
    }
  }
  const provinces: Province[] = sum.map((s, id) => {
    const mx = s.x / s.n;
    const my = s.y / s.n;
    return { id, x: Math.round(mx), y: Math.round(my), land: s.n, near: [...near[id]], deposits: [], fertility: 0 };
  });
  // Центр масс может попасть в воду: берём ближайшую клетку суши
  const best = provinces.map(() => 1e9);
  const mid = provinces.map((p) => [p.x, p.y]);
  for (let i = 0; i < N * N; i++) {
    const id = province[i];
    if (id < 0 || !isLand(terrain[i])) continue;
    const x = i % N;
    const y = Math.floor(i / N);
    const d = (x - mid[id][0]) ** 2 + (y - mid[id][1]) ** 2;
    if (d < best[id]) {
      best[id] = d;
      provinces[id].x = x;
      provinces[id].y = y;
    }
  }
  return { province, provinces };
}

function findStarts(
  N: number,
  terrain: Uint8Array,
  obj: Uint8Array,
  fertility: Float32Array,
  warmth: Float32Array,
  provinces: Province[],
) {
  const scored: { x: number; y: number; s: number }[] = [];
  for (const p of provinces) {
    if (p.land < 70) continue;
    let flat = 0;
    let trees = 0;
    let bush = 0;
    let stone = 0;
    let water = 0;
    let fert = 0;
    let clear = 0;
    for (let y = Math.max(0, p.y - 15); y <= Math.min(N - 1, p.y + 15); y++) {
      for (let x = Math.max(0, p.x - 15); x <= Math.min(N - 1, p.x + 15); x++) {
        const i = y * N + x;
        const r = Math.max(Math.abs(x - p.x), Math.abs(y - p.y));
        if (r <= 9 && terrain[i] === Terrain.grass) {
          flat++;
          fert += fertility[i];
        }
        if (r <= 3 && isLand(terrain[i]) && obj[i] < Obj.stone) clear++;
        if (r <= 13 && isTree(obj[i])) trees++;
        if (r <= 12 && obj[i] === Obj.bush) bush++;
        if (r <= 14 && obj[i] === Obj.stone) stone++;
        if (r <= 12 && isWater(terrain[i])) water++;
      }
    }
    if (flat < 190 || clear < 44) continue;
    const mild = 1 - Math.abs(warmth[p.y * N + p.x] - 0.6) * 1.2;
    const s =
      flat / 361 +
      (Math.min(trees, 170) / 170) * 1.6 +
      (Math.min(bush, 14) / 14) * 1.8 +
      (stone >= 6 ? 1.8 : 0) +
      (Math.min(water, 40) / 40) * 1.1 +
      (fert / flat) * 1.2 +
      mild;
    scored.push({ x: p.x, y: p.y, s });
  }
  scored.sort((a, b) => b.s - a.s || a.x - b.x);
  const out: { x: number; y: number }[] = [];
  for (const c of scored) {
    if (out.length >= 6) break;
    if (out.every((o) => Math.abs(o.x - c.x) + Math.abs(o.y - c.y) > 30)) out.push({ x: c.x, y: c.y });
  }
  if (!out.length) {
    const p = [...provinces].sort((a, b) => b.land - a.land)[0];
    out.push({ x: p.x, y: p.y });
  }
  return out;
}
