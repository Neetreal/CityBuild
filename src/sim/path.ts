// Поиск пути A* по клеткам. Дороги быстрее, лес медленнее, сквозь здания — почти никогда.
import { SIZE } from '../shared/config';
import { isTree } from '../shared/buildings';
import { walkable, type Grid } from '../shared/placement';
import type { Way } from '../shared/protocol';

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const DIAG = 1.4142;

/** Шагов симуляции на клетку травы. */
export const WALK_TICKS = 5;
const MIN_COST = 0.6;

function tileCost(g: Grid, i: number): number {
  if (g.road[i]) return 0.6;
  if (g.bat[i]) return 12;
  if (isTree(g.obj[i])) return 1.5;
  if (g.obj[i]) return 1.8;
  return 1;
}

export class PathFinder {
  private gen = 0;
  private seen = new Uint32Array(SIZE * SIZE);
  private closed = new Uint32Array(SIZE * SIZE);
  private cost = new Float32Array(SIZE * SIZE);
  private from = new Int32Array(SIZE * SIZE);
  private heap = new Int32Array(SIZE * SIZE * 8);
  private key = new Float32Array(SIZE * SIZE * 8);
  private n = 0;

  private push(i: number, k: number) {
    const { heap, key } = this;
    let p = this.n++;
    while (p > 0) {
      const q = (p - 1) >> 1;
      if (key[q] <= k) break;
      heap[p] = heap[q];
      key[p] = key[q];
      p = q;
    }
    heap[p] = i;
    key[p] = k;
  }

  private pop(): number {
    const { heap, key } = this;
    const top = heap[0];
    const last = --this.n;
    const li = heap[last];
    const lk = key[last];
    let p = 0;
    for (;;) {
      let c = p * 2 + 1;
      if (c >= last) break;
      if (c + 1 < last && key[c + 1] < key[c]) c++;
      if (key[c] >= lk) break;
      heap[p] = heap[c];
      key[p] = key[c];
      p = c;
    }
    heap[p] = li;
    key[p] = lk;
    return top;
  }

  /** Клетки от старта до цели включительно или null. */
  find(g: Grid, sx: number, sy: number, tx: number, ty: number): number[] | null {
    const start = sy * SIZE + sx;
    const goal = ty * SIZE + tx;
    if (start === goal) return [start];
    if (!walkable(g, goal)) return null;
    const gen = ++this.gen;
    const { seen, closed, cost, from } = this;
    const h = (x: number, y: number) => {
      const dx = Math.abs(x - tx);
      const dy = Math.abs(y - ty);
      return (dx + dy + (DIAG - 2) * Math.min(dx, dy)) * MIN_COST * 1.15;
    };
    this.n = 0;
    seen[start] = gen;
    cost[start] = 0;
    from[start] = -1;
    this.push(start, h(sx, sy));
    while (this.n > 0) {
      const i = this.pop();
      if (closed[i] === gen) continue;
      closed[i] = gen;
      if (i === goal) {
        const out: number[] = [];
        for (let k = i; k >= 0; k = from[k]) out.push(k);
        return out.reverse();
      }
      const x = i % SIZE;
      const y = (i - x) / SIZE;
      for (let d = 0; d < 8; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
        const j = ny * SIZE + nx;
        if (closed[j] === gen || !walkable(g, j)) continue;
        // Не срезаем углы через воду и скалы
        if (d > 3 && (!walkable(g, y * SIZE + nx) || !walkable(g, ny * SIZE + x))) continue;
        const c = cost[i] + tileCost(g, j) * (d > 3 ? DIAG : 1);
        if (seen[j] === gen && c >= cost[j]) continue;
        seen[j] = gen;
        cost[j] = c;
        from[j] = i;
        this.push(j, c + h(nx, ny));
      }
    }
    return null;
  }

  /** Путь с временем прибытия в каждую точку; прямые участки склеены. */
  route(g: Grid, fx: number, fy: number, tx: number, ty: number, t0: number): Way[] | null {
    const cells = this.find(g, Math.round(fx), Math.round(fy), tx, ty);
    if (!cells) return null;
    const out: Way[] = [[fx, fy, t0]];
    let t = t0;
    let lastDx = 9;
    let lastDy = 9;
    let lastPace = -1;
    let px = fx;
    let py = fy;
    for (let k = 1; k < cells.length; k++) {
      const x = cells[k] % SIZE;
      const y = (cells[k] - x) / SIZE;
      const dx = x - px;
      const dy = y - py;
      const pace = Math.min(tileCost(g, cells[k]), 1.8) * WALK_TICKS;
      t = Math.round((t + pace * Math.sqrt(dx * dx + dy * dy)) * 10) / 10;
      if (dx === lastDx && dy === lastDy && pace === lastPace) out[out.length - 1] = [x, y, t];
      else out.push([x, y, t]);
      lastDx = dx;
      lastDy = dy;
      lastPace = pace;
      px = x;
      py = y;
    }
    return out;
  }
}
