// Расстояния пешком. По прямой цель может быть рядом, а в обход реки — далеко.
import { SIZE } from '../shared/config';
import { BUILDINGS } from '../shared/buildings';
import { idx, walkable } from '../shared/placement';
import type { Building, World } from './world';

/** Обход в ширину от источников. visit получает клетку, расстояние и номер источника. */
function flood(w: World, from: number[], max: number, visit: (i: number, d: number, src: number) => void) {
  const seen = new Uint8Array(SIZE * SIZE);
  let front: [number, number][] = [];
  from.forEach((i, s) => {
    if (seen[i] || !walkable(w, i)) return;
    seen[i] = 1;
    visit(i, 0, s);
    front.push([i, s]);
  });
  for (let d = 1; d <= max && front.length; d++) {
    const next: [number, number][] = [];
    for (const [i, s] of front) {
      const x = i % SIZE;
      for (const j of [x > 0 ? i - 1 : -1, x < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE]) {
        if (j < 0 || j >= SIZE * SIZE || seen[j] || !walkable(w, j)) continue;
        seen[j] = 1;
        visit(j, d, s);
        next.push([j, s]);
      }
    }
    front = next;
  }
}

const reachCache = new WeakMap<Building, { v: number; tiles: Set<number> }>();

/** Клетки, до которых от здания недалеко идти. Мост или новый склад сбрасывают расчёт. */
export function reach(w: World, b: Building): Set<number> {
  const old = reachCache.get(b);
  if (old && old.v === w.navVersion) return old.tiles;
  const tiles = new Set<number>();
  const [x, y] = w.door(b);
  flood(w, [idx(x, y)], (BUILDINGS[b.kind].radius ?? 8) * 2.2 + 4, (i) => tiles.add(i));
  reachCache.set(b, { v: w.navVersion, tiles });
  return tiles;
}

const storeCache = new WeakMap<World, Map<number, { v: number; near: Int32Array }>>();

/** Ближайший по ходьбе склад для каждой клетки. */
export function nearestStore(w: World, town: number, x: number, y: number): Building | null {
  let byTown = storeCache.get(w);
  if (!byTown) storeCache.set(w, (byTown = new Map()));
  let f = byTown.get(town);
  if (!f || f.v !== w.navVersion) {
    const near = new Int32Array(SIZE * SIZE);
    const stores = [...w.buildingsOf(town)].filter((b) => b.done && BUILDINGS[b.kind].cap);
    flood(w, stores.map((b) => idx(...w.door(b))), SIZE * 4, (i, _d, s) => {
      near[i] = stores[s].id;
    });
    f = { v: w.navVersion, near };
    byTown.set(town, f);
  }
  return w.buildings.get(f.near[idx(Math.round(x), Math.round(y))]) ?? null;
}
