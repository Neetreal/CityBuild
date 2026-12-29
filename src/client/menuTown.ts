// Живая картинка за меню: небольшое село без сервера. Правила те же, что в игре.
import { BUILDINGS, footprint, type Kind } from '../shared/buildings';
import { hallSite, idx, inside, placementError, roadError } from '../shared/placement';
import type { BuildingView, CitizenView, MoveView, Way } from '../shared/protocol';
import { Game } from './game';

/** Карта и время года, на которых село смотрится лучше всего. */
const SEED = 'долина';
const START = 1750;

// Клетки относительно левого верхнего угла ратуши (она 4×4, дверь на юг)
const PLAN: [Kind, number, number, number, lvl?: number][] = [
  ['house', -3, 2, 0, 2], ['house', -6, 2, 0, 1], ['house', -9, 2, 0, 3], ['tavern', 5, 1, 0], ['tradepost', 9, 1, 0],
  ['house', 0, 6, 1, 2], ['house', 0, 9, 1, 1], ['house', 3, 6, 3, 3], ['bakery', 3, 9, 3], ['mill', -4, -2, 0],
  ['house', -4, 5, 2, 1], ['house', -7, 5, 2, 2], ['field', 7, 6, 0], ['field', -8, 8, 0], ['school', 6, -4, 0],
  ['garden', 14, 2, 0], ['house', 14, 5, 2, 2], ['lumberjack', -11, -2, 0], ['house', 0, -4, 0, 1], ['smithy', -1, 13, 2],
];
const STREETS: [number, number, number, number][] = [[-10, 4, 15, 4], [2, 5, 2, 12], [-3, 12, 7, 12]];

export function menuGame(): Game {
  const g = new Game(SEED);
  const at = hallSite(g, g.map.starts[0]) ?? { x: 70, y: 70 };
  let id = 1;
  const put = (k: Kind, x: number, y: number, r: number, lvl = 1): boolean => {
    if (placementError(g, k, x, y, r, k === 'townhall' ? 0 : 1)) return false;
    const b: BuildingView = {
      id: id++, k, t: 1, x, y, r, done: true, p: 1, got: {}, lvl, want: BUILDINGS[k].jobs, staff: BUILDINGS[k].jobs, equip: BUILDINGS[k].jobs, folk: 4,
      in: {}, out: {}, st: 'ok', prio: false, warm: true, charm: 0, made: {}, madePrev: {},
      ...(k === 'field' ? { crop: x < at.x ? ('turnip' as const) : ('wheat' as const), plots: '4'.repeat(25) } : {}),
    };
    // Под зданием ничего не растёт
    const [w, h] = footprint(k, r);
    const tiles: number[] = [];
    for (let ty = y; ty < y + h; ty++) for (let tx = x; tx < x + w; tx++) tiles.push(idx(tx, ty), 0, 0, 0, 0);
    g.delta({ k: 'delta', tick: START, b: [b], tiles });
    return true;
  };
  put('townhall', at.x, at.y, 0);
  g.provOwner = g.provOwner.map(() => 1);
  const tiles: number[] = [];
  for (const [x0, y0, x1, y1] of STREETS) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = idx(at.x + x, at.y + y);
        if (inside(at.x + x, at.y + y) && !roadError(g, i, 1)) tiles.push(i, 0, 0, 1, 0);
      }
    }
  }
  g.delta({ k: 'delta', tick: START, tiles });
  for (const [k, x, y, r, lvl] of PLAN) put(k, at.x + x, at.y + y, r, lvl);
  // Границ в меню нет
  g.provOwner = g.provOwner.map(() => 0);

  // Прохожие ходят по улицам туда и обратно
  const people: CitizenView[] = [];
  const moves: MoveView[] = [];
  for (let k = 0; k < 14; k++) {
    const [x0, y0, x1, y1] = STREETS[k % 3];
    const flat = y0 === y1;
    const span = flat ? x1 - x0 : y1 - y0;
    let t = START - 40 * k;
    let a = (k * 7) % span;
    const way: Way[] = [];
    for (let n = 0; n < 90; n++) {
      const x = at.x + x0 + (flat ? a : 0);
      const y = at.y + y0 + (flat ? 0 : a);
      if (!g.road[idx(x, y)]) {
        a = (a + 1) % span;
        continue;
      }
      way.push([x, y, t]);
      const b = (a + 3 + ((k * 5 + n * 11) % Math.max(2, span - 3))) % (span + 1);
      t += Math.max(4, Math.abs(b - a) * 4.4);
      a = b;
    }
    people.push({ id: 100 + k, t: 1, n: '', f: k % 2 === 0, born: START - (k % 5 === 4 ? 6000 : 24000), h: 0, w: 0 });
    moves.push({ id: 100 + k, t: START - 1000, x: way[0][0], y: way[0][1], p: way, in: 0, a: 'walk' });
  }
  g.delta({ k: 'delta', tick: START, c: people, m: moves });
  g.finished.length = 0;
  g.time = START;
  return g;
}

export const menuCenter = (g: Game) => {
  const hall = [...g.buildings.values()].find((b) => b.k === 'townhall');
  return { x: (hall?.x ?? 70) + 2, y: (hall?.y ?? 70) + 4 };
};
