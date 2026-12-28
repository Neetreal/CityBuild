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

/** Здание, как оно выглядит и на сервере (Building), и на клиенте (BuildingView). */
type AnyBuilding = { kind?: Kind; k?: Kind; x: number; y: number; town?: number; t?: number; lvl?: number };
/** Мир, где видны здания — чтобы найти ратушу города. */
export type WithBuildings = Grid & { buildings: { values(): IterableIterator<AnyBuilding> } };

/** Провинция, в которой стоит ратуша города; -1 — ратуши нет. */
export function hallProvince(g: WithBuildings, townId: number): number {
  for (const b of g.buildings.values()) {
    const kind = b.kind ?? b.k;
    const owner = b.town ?? b.t;
    if (kind === 'townhall' && owner === townId) return g.map.province[idx(b.x + 2, b.y + 2)];
  }
  return -1;
}

/** Есть ли путь от провинции from до to не длиннее max переходов по соседним провинциям. */
function reached(g: Grid, from: number, to: number, max: number): boolean {
  if (from === to) return true;
  if (from < 0 || to < 0) return false;
  const seen = new Set([from]);
  let front = [from];
  for (let d = 0; d < max && front.length; d++) {
    const next: number[] = [];
    for (const p of front) {
      for (const q of g.map.provinces[p]?.near ?? []) {
        if (seen.has(q)) continue;
        if (q === to) return true;
        seen.add(q);
        next.push(q);
      }
    }
    front = next;
  }
  return false;
}

/** Причина, по которой здесь нельзя строить, или null. */
export function placementError(
  g: WithBuildings,
  kind: Kind,
  x: number,
  y: number,
  rot: number,
  town: number,
  /** Область, где живут горожане: туда должна вести дорога. */
  home = 0,
  /** Городы основателя: для новой ратуши — не дальше двух провинций от ратуши. */
  near?: readonly number[],
  /** Здание, которое переезжает: его собственные клетки место не занимают. */
  ignore = 0,
): string | null {
  const def = BUILDINGS[kind];
  const [w, h] = footprint(kind, rot);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return 'Неверное место';
  if (x < 1 || y < 1 || x + w > SIZE - 1 || y + h > SIZE - 1) return 'За краем карты';
  for (let ty = y; ty < y + h; ty++) {
    for (let tx = x; tx < x + w; tx++) {
      const i = idx(tx, ty);
      if (!isLand(g.map.terrain[i])) return g.map.terrain[i] === Terrain.rock ? 'Мешают горы' : 'Нельзя строить на воде';
      if (g.bat[i] && g.bat[i] !== ignore) return 'Место занято';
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
    return 'Не дальше двух провинций от своей земли';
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

/** Соседство провинций по8 направлениям; строится один раз на карту. */
/**
 * Есть ли место для новой ратуши не дальше двух провинций от ратуши основателя
 * (сама провинция ратуши в счёт не входит).
 */
function closeToTerritory(g: WithBuildings, x: number, y: number, w: number, h: number, towns: readonly number[]): boolean {
  const goal = new Set<number>();
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (!inside(xx, yy)) continue;
      const p = g.map.province[idx(xx, yy)];
      if (p >= 0) goal.add(p);
    }
  }
  if (!goal.size) return false;
  const seen = new Set<number>();
  let front: number[] = [];
  for (const id of towns) {
    const hall = hallProvince(g, id);
    if (hall >= 0 && !seen.has(hall)) {
      seen.add(hall);
      front.push(hall);
    }
  }
  // Соседняя провинция — одна, через соседнюю — две; дальше нельзя
  for (let step = 0; step < 2 && front.length; step++) {
    const next: number[] = [];
    for (const p of front) {
      for (const q of g.map.provinces[p]?.near ?? []) {
        if (seen.has(q)) continue;
        seen.add(q);
        if (goal.has(q)) return true;
        next.push(q);
      }
    }
    front = next;
  }
  return false;
}

/** Ближайшее к точке место, где встанет ратуша (её левый верхний угол). */
export function hallSite(g: WithBuildings, at: { x: number; y: number }, near?: readonly number[]): { x: number; y: number } | null {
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
/** allow — чужие города, чью землю можно пересекать дорогой (друзья и союзники). */
export function roadError(g: Grid, i: number, town: number, allow?: ReadonlySet<number>): string | null {
  const t = g.map.terrain[i];
  if (t === Terrain.rock) return 'Мешают горы';
  if (t === Terrain.deep) return 'Слишком глубоко для моста';
  if (g.road[i]) return 'Дорога уже есть';
  if (g.bat[i]) return 'Место занято';
  if (isDeposit(g.obj[i])) return 'Мешают залежи';
  const owner = ownerAt(g, i);
  if (owner !== town && !(owner && allow?.has(owner))) return 'Это не ваша земля';
  return null;
}

/** Цена следующей провинции. */
export const claimCost = (owned: number) => 40 + 20 * Math.max(0, owned - 3);

/** Уровень ратуши города: дальше этого числа провинций землю не покупают. */
function hallLevel(g: WithBuildings, townId: number): number {
  for (const b of g.buildings.values()) {
    const kind = b.kind ?? b.k;
    const owner = b.town ?? b.t;
    if (kind === 'townhall' && owner === townId) return b.lvl ?? 1;
  }
  return 1;
}

const FAR = ['', 'одной', 'двух', 'трёх', 'четырёх'];

export function claimError(g: WithBuildings, prov: number, town: number): string | null {
  const p = g.map.provinces[prov];
  if (!p) return 'Нет такой провинции';
  if (g.provOwner[prov] === town) return 'Это уже ваша земля';
  if (g.provOwner[prov]) return 'Землёй владеет другой город';
  // Радиус от ратуши равен её уровню; сама её провинция в счёт не входит
  const hall = hallProvince(g, town);
  const lvl = hallLevel(g, town);
  if (hall >= 0 && !reached(g, hall, prov, lvl)) {
    return `Не дальше ${FAR[lvl] ?? lvl} провин${lvl === 1 ? 'ции' : 'ций'} от ратуши`;
  }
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
