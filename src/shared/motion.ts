// Общие для сервера и клиента расчёты движения и проходимости.
import { SIZE } from './config';
import { walkable, type Grid } from './placement';
import type { Way } from './protocol';

/** Где находится идущий в момент t. Общая формула для сервера и клиента. */
export function along(path: Way[], t: number): [number, number] {
  const n = path.length;
  if (t <= path[0][2]) return [path[0][0], path[0][1]];
  for (let k = 1; k < n; k++) {
    const b = path[k];
    if (t < b[2]) {
      const a = path[k - 1];
      const f = (t - a[2]) / (b[2] - a[2] || 1);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
  }
  return [path[n - 1][0], path[n - 1][1]];
}

/** Связные области, по которым можно ходить: до чужой области дойти нельзя. */
export function labelRegions(g: Grid, out: Int16Array): void {
  out.fill(0);
  let id = 0;
  const stack: number[] = [];
  for (let s = 0; s < SIZE * SIZE; s++) {
    if (out[s] || !walkable(g, s)) continue;
    id++;
    out[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % SIZE;
      for (const j of [x > 0 ? i - 1 : -1, x < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE]) {
        if (j >= 0 && j < SIZE * SIZE && !out[j] && walkable(g, j)) {
          out[j] = id;
          stack.push(j);
        }
      }
    }
  }
}
