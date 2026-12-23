// Правила размещения. Клиент подсвечивает ими чертёж, сервер — окончательно проверяет.
import { SIZE } from './config';
import { BUILDINGS, doorTile, footprint, isDeposit, type Kind } from './buildings';
import { Terrain, isLand, isWater, type MapData } from './worldgen';

/** То, что нужно знать о мире для проверки. Есть и на сервере, и на клиенте. */
export interface Grid {
  map: MapData;
  obj: Uint8Array;
  amt: Uint16Array;
  road: Uint8Array;
  /** Номер здания на клетке или 0. */
  bat: Int32Array;
  /** Город-владелец каждой провинции или 0. */
  provOwner: number[];
  /** Номер связной области, по которой можно ходить; 0 — нельзя. */
  region: Int16Array;
}

export const idx = (x: number, y: number) => y * SIZE + x;
export const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;

export function ownerAt(g: Grid, i: number): number {
  const p = g.map.province[i];
  return p < 0 ? 0 : g.provOwner[p];
}

/** По клетке можно ходить: суша или мост. */
export const walkable = (g: Grid, i: number) => {
  const t = g.map.terrain[i];
  return isLand(t) || (t === Terrain.shallow && g.road[i] === 1);
};

/** Подходящие залежи, кусты или деревья в радиусе здания. */
export function countTargets(g: Grid, kind: Kind, x: number, y: number, rot: number): number {
  const def = BUILDINGS[kind];
  if (!def.radius) return 0;
  const [w, h] = footprint(kind, rot);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = def.radius;
  let n = 0;
  for (let ty = Math.floor(cy - r); ty <= cy + r; ty++) {
    for (let tx = Math.floor(cx - r); tx <= cx + r; tx++) {
      if (!inside(tx, ty)) continue;
      const dx = tx + 0.5 - cx;
      const dy = ty + 0.5 - cy;
      if (dx * dx + dy * dy > r * r) continue;
      const i = idx(tx, ty);
      if (def.gather) {
        if ((def.gather.objs as number[]).includes(g.obj[i])) n++;
      } else if (def.needsWater) {
        if (isWater(g.map.terrain[i])) n++;
      } else if (kind === 'hunter') {
        if (g.obj[i] >= 1 && g.obj[i] <= 3) n++;
      }
    }
  }
  return n;
}

/** Причина, по которой здесь нельзя строить, или null. */
export function placementError(
  g: Grid,
  kind: Kind,
  x: number,
  y: number,
  rot: number,
  town: number,
  /** Область, где живут горожане: туда должна вести дорога. */
  home = 0,
  /** Городы основателя: для новой ратуши — не дальше двух клеток от своей земли. */
  near?: readonly number[],
): string | null {
  const def = BUILDINGS[kind];
  const [w, h] = footprint(kind, rot);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return 'Неверное место';
  if (x < 1 || y < 1 || x + w > SIZE - 1 || y + h > SIZE - 1) return 'За краем карты';
  for (let ty = y; ty < y + h; ty++) {
    for (let tx = x; tx < x + w; tx++) {
      const i = idx(tx, ty);
      if (!isLand(g.map.terrain[i])) return g.map.terrain[i] === Terrain.rock ? 'Мешают горы' : 'Нельзя строить на воде';
      if (g.bat[i]) return 'Место занято';
      if (g.road[i]) return 'Здесь дорога';
      if (isDeposit(g.obj[i])) return 'Мешают залежи';
      if (kind === 'townhall') {
        const p = g.map.province[i];
        if (p < 0) return 'Слишком маленький остров';
        if (g.provOwner[p]) return 'Земля уже занята другим городом';
      } else if (ownerAt(g, i) !== town) {
        return 'Это не ваша земля';
      }
    }
  }
  if (kind === 'townhall' && near?.length && !closeToTerritory(g, x, y, w, h, near)) {
    return 'Не дальше двух клеток от своей земли';
  }
  if (def.gather && countTargets(g, kind, x, y, rot) === 0) {
    if (kind === 'quarry') return 'Рядом нет камня';
    if (kind === 'claypit') return 'Рядом нет глины';
    if (kind === 'mine') return 'Рядом нет руды или угля';
    if (kind === 'gatherer') return 'Рядом нет ягодных кустов';
    return 'Рядом нет деревьев';
  }
  if (def.needsWater && countTargets(g, kind, x, y, rot) < 8) return 'Нужно место у воды';
  if (home) {
    const [dx, dy] = doorTile(kind, x, y, rot);
    if (g.region[idx(dx, dy)] !== home) return 'Сюда не дойти: нужен мост';
  }
  return null;
}

/** Есть ли земля игрока (towns) не дальше двух не занятых клеток от места ратуши. */
function closeToTerritory(g: Grid, x: number, y: number, w: number, h: number, towns: readonly number[]): boolean {
  for (let ty = y - 3; ty < y + h + 3; ty++) {
    for (let tx = x - 3; tx < x + w + 3; tx++) {
      if (!inside(tx, ty)) continue;
      const prov = g.map.province[idx(tx, ty)];
      if (prov < 0 || !towns.includes(g.provOwner[prov])) continue;
      const dx = Math.max(0, x - tx, tx - (x + w - 1));
      const dy = Math.max(0, y - ty, ty - (y + h - 1));
      if (Math.max(dx, dy) <= 3) return true;
    }
  }
  return false;
}

/** Ближайшее к точке место, где встанет ратуша (её левый верхний угол). */
export function hallSite(g: Grid, at: { x: number; y: number }, near?: readonly number[]): { x: number; y: number } | null {
  for (let r = 0; r < 12; r++) {
    for (let y = at.y - r; y <= at.y + r; y++) {
      for (let x = at.x - r; x <= at.x + r; x++) {
        if (Math.max(Math.abs(x - at.x), Math.abs(y - at.y)) !== r) continue;
        if (!placementError(g, 'townhall', x - 2, y - 2, 0, 0, 0, near)) return { x: x - 2, y: y - 2 };
      }
    }
  }
  return null;
}

/** Причина, по которой нельзя проложить дорогу, или null. */
export function roadError(g: Grid, i: number, town: number): string | null {
  const t = g.map.terrain[i];
  if (t === Terrain.rock) return 'Мешают горы';
  if (t === Terrain.deep) return 'Слишком глубоко для моста';
  if (g.road[i]) return 'Дорога уже есть';
  if (g.bat[i]) return 'Место занято';
  if (isDeposit(g.obj[i])) return 'Мешают залежи';
  if (ownerAt(g, i) !== town) return 'Это не ваша земля';
  return null;
}

/** Цена следующей провинции. */
export const claimCost = (owned: number) => 40 + 20 * Math.max(0, owned - 3);

export function claimError(g: Grid, prov: number, town: number): string | null {
  const p = g.map.provinces[prov];
  if (!p) return 'Нет такой провинции';
  if (g.provOwner[prov] === town) return 'Это уже ваша земля';
  if (g.provOwner[prov]) return 'Землёй владеет другой город';
  if (!p.near.some((n) => g.provOwner[n] === town)) return 'Провинция должна граничить с вашей';
  return null;
}

/** Клетки дороги между двумя точками: сначала по длинной стороне, потом по короткой. */
export function roadLine(x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = [];
  const horizontal = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  const sx = Math.sign(x1 - x0);
  const sy = Math.sign(y1 - y0);
  let x = x0;
  let y = y0;
  if (inside(x, y)) out.push(idx(x, y));
  const alongX = () => {
    while (x !== x1) {
      x += sx;
      if (inside(x, y)) out.push(idx(x, y));
    }
  };
  const alongY = () => {
    while (y !== y1) {
      y += sy;
      if (inside(x, y)) out.push(idx(x, y));
    }
  };
  if (horizontal) {
    alongX();
    alongY();
  } else {
    alongY();
    alongX();
  }
  return out;
}
