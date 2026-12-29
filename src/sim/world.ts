// Состояние мира. Никаких обращений к сети или браузеру: только данные и правила.
import { AGE_PER_YEAR, TICKS_PER_YEAR } from '../shared/config';
import { BUILDINGS, HALL_CAP_STEP, HOUSE_LEVELS, doorTile, footprint, type Kind } from '../shared/buildings';
import { labelRegions } from '../shared/motion';
import { idx, type Grid } from '../shared/placement';
import type { Act, Crop, DiploOffer, LogEntry, MoveView, RelState, Status, Way } from '../shared/protocol';
import { FOODS, RES, emptyRes, type Res, type ResMap } from '../shared/resources';
import { Rng, hashString } from '../shared/rng';
import type { TechId } from '../shared/tech';
import { generateMap, type MapData } from '../shared/worldgen';
import { PathFinder } from './path';

/** Элементарные действия жителя. Только данные, чтобы план можно было сохранить. */
export type Step =
  | { k: 'go'; x: number; y: number; near?: boolean }
  | { k: 'door'; b: number }
  | { k: 'store' }
  | { k: 'wait'; t: number; in?: number }
  | { k: 'cut'; i: number; rm?: boolean }
  | { k: 'gain'; r: Res; n: number }
  | { k: 'take'; r: Res; n: number }
  | { k: 'drop' }
  | { k: 'give'; b: number; r: Res; n: number }
  | { k: 'pull'; b: number; r: Res; n: number }
  | { k: 'build'; b: number; n: number }
  | { k: 'craft'; b: number }
  | { k: 'made'; b: number }
  | { k: 'plant'; i: number }
  | { k: 'sow'; b: number; i: number }
  | { k: 'reap'; b: number; i: number }
  | { k: 'teach'; b: number }
  | { k: 'eat' }
  | { k: 'rested' }
  | { k: 'drink'; b: number };

export interface Citizen {
  id: number;
  town: number;
  name: string;
  female: boolean;
  /** Шаг рождения, может быть отрицательным. */
  born: number;
  /** Возраст, до которого доживёт. */
  span: number;
  home: number;
  work: number;
  x: number;
  y: number;
  path: Way[] | null;
  plan: Step[];
  goal: Act;
  carry: { r: Res; n: number } | null;
  /** Шаг, на котором житель проснётся и продолжит план. */
  wake: number;
  sat: number;
  heat: number;
  rest: number;
  fun: number;
  hp: number;
  in: number;
  /** Дружина, в которой служит житель; 0 — не служит. */
  army: number;
  /** Выдан ли воину инструмент со склада города. */
  armyEquip: boolean;
}

export interface Building {
  id: number;
  kind: Kind;
  town: number;
  x: number;
  y: number;
  rot: number;
  done: boolean;
  got: ResMap;
  work: number;
  lvl: number;
  want: number;
  staff: number[];
  folk: number[];
  in: ResMap;
  out: ResMap;
  status: Status;
  prio: boolean;
  /** Запас тепла в доме, шагов. */
  fuel: number;
  warm: boolean;
  charm: number;
  /** Сезонов подряд без нужных товаров. */
  lack: number;
  crop: Crop;
  plots: number[];
  made: ResMap;
  madePrev: ResMap;
  /** Стражников со снаряжением — только у сторожевой башни: инструмент выдан стражнику в руки. */
  equip: number;
  /** Прочность башни под штурмом; у остальных зданий не используется. */
  hp: number;
  /** Брони: пересчитываются по планам жителей и не сохраняются. */
  inc: ResMap;
  outRsv: ResMap;
  crew: number;
}

export interface Town {
  id: number;
  name: string;
  color: string;
  founded: number;
  hall: number;
  res: Record<Res, number>;
  gold: number;
  income: number;
  sci: number;
  techs: TechId[];
  research: TechId | null;
  minFree: number;
  traded: number;
  tradedTotal: number;
  claimed: number;
  quest: number;
  /** Номер достигнутого титула. */
  rank: number;
  toolCover: number;
  /** Сколько инструментов износилось за сезон и сколько из них ещё нечем заменить. */
  toolNeed: number;
  toolDebt: number;
  happy: number;
  parts: { food: number; home: number; heat: number; fun: number };
  variety: number;
  made: ResMap;
  used: ResMap;
  madePrev: ResMap;
  usedPrev: ResMap;
  madeTotal: ResMap;
  /** Когда последний раз предупреждали о проблеме. */
  warned: Record<string, number>;
  /** Брони на складе, не сохраняются. */
  rsv: ResMap;
  /** Отношения с другими городами: номер города → состояние, нейтралитет не хранится. */
  rel: Partial<Record<number, RelState>>;
  /** До какого тика действует перемирие с городом. */
  truceUntil: Partial<Record<number, number>>;
  /** Входящие дипломатические предложения. */
  offers: DiploOffer[];
  /** Репутация: разрывы договоров её роняют, будущие партнёры это помнят. */
  rep: number;
}

/** Дружина: отряд жителей одного города с приказом на провинцию. */
export interface Army {
  id: number;
  town: number;
  /** Жители-воины по номерам; погибшие и ушедшие вычищаются каждый шаг армии. */
  members: number[];
  /** Провинция-цель похода или обороны; −1 — стойбище, дружина дома. */
  target: number;
  /** Раундов подряд провинция без обороны под штурмом: после трёх — захват. */
  progress: number;
  /** Штурм уже оплакивали по соседям: не спамить журналом каждый раунд. */
  alerted: boolean;
  /** Сезон, когда дружина последний раз ела из запасов города. */
  season: number;
  /** Клетки приказа: точки сбора воинов в провинции-цели. */
  tiles: number[];
}

/** Что изменилось с прошлой отправки клиентам. */
export class Changes {
  tiles = new Set<number>();
  buildings = new Set<number>();
  /** Изменения, которые нельзя задерживать: стройка начата, закончена, снесена. */
  urgent = false;
  goneB: number[] = [];
  people = new Set<number>();
  goneC: number[] = [];
  moves: MoveView[] = [];
  provinces = false;
  log: LogEntry[] = [];
  clear() {
    this.tiles.clear();
    this.buildings.clear();
    this.urgent = false;
    this.goneB = [];
    this.people.clear();
    this.goneC = [];
    this.moves = [];
    this.provinces = false;
    this.log = [];
  }
}

export class World implements Grid {
  readonly map: MapData;
  tick = 0;
  obj: Uint8Array;
  amt: Uint16Array;
  road!: Uint8Array;
  /** Город, пометивший клетку для сбора, или 0. */
  mark!: Uint8Array;
  bat!: Int32Array;
  region!: Int16Array;
  provOwner: number[];
  towns = new Map<number, Town>();
  buildings = new Map<number, Building>();
  citizens = new Map<number, Citizen>();
  armies = new Map<number, Army>();
  /** Множитель цены на общем рынке. */
  market: Record<Res, number>;
  rng: Rng;
  nextId = 1;
  readonly paths!: PathFinder;
  /** Клетки, за которые уже кто-то взялся: клетка → житель. */
  tileRsv = new Map<number, number>();
  marks = new Map<number, Set<number>>();
  readonly ch = new Changes();

  constructor(readonly seed: string, opts?: { size?: number; provS?: number }) {
    // generateMap выставляет SIZE — после него можно считать клеточные массивы
    this.map = generateMap(seed, opts?.size, opts?.provS);
    const n = this.map.size * this.map.size;
    this.road = new Uint8Array(n);
    this.mark = new Uint8Array(n);
    this.bat = new Int32Array(n);
    this.region = new Int16Array(n);
    this.paths = new PathFinder();
    this.obj = this.map.obj.slice();
    this.amt = this.map.amt.slice();
    this.provOwner = this.map.provinces.map(() => 0);
    this.rng = new Rng(hashString(seed) ^ 0xc17b);
    this.market = Object.fromEntries(RES.map((r) => [r, 1])) as Record<Res, number>;
    labelRegions(this, this.region);
  }

  /** Растёт, когда меняются мосты или склады: сбрасывает расчёты расстояний. */
  navVersion = 1;

  relabel() {
    labelRegions(this, this.region);
    this.navVersion++;
  }

  regionAt(x: number, y: number): number {
    return this.region[idx(Math.round(x), Math.round(y))];
  }

  setObj(i: number, obj: number, amt: number) {
    this.obj[i] = obj;
    this.amt[i] = amt;
    this.ch.tiles.add(i);
    if (!obj) this.setMark(i, 0);
  }

  setMark(i: number, town: number) {
    const was = this.mark[i];
    if (was === town) return;
    if (was) this.marks.get(was)?.delete(i);
    this.mark[i] = town;
    if (town) {
      let s = this.marks.get(town);
      if (!s) this.marks.set(town, (s = new Set()));
      s.add(i);
    }
    this.ch.tiles.add(i);
  }

  touch(b: Building) {
    this.ch.buildings.add(b.id);
  }

  log(town: Town | number, kind: LogEntry['kind'], text: string, at?: { x: number; y: number }) {
    this.ch.log.push({
      town: typeof town === 'number' ? town : town.id,
      kind,
      text,
      ...(at ? { x: Math.round(at.x), y: Math.round(at.y) } : {}),
    });
  }

  /** Сообщение о проблеме, не чаще раза в полсезона. */
  warn(town: Town, key: string, text: string, at?: { x: number; y: number }) {
    if (this.tick - (town.warned[key] ?? -1e9) < 700) return;
    town.warned[key] = this.tick;
    this.log(town, 'bad', text, at);
  }

  door(b: Building): [number, number] {
    return doorTile(b.kind, b.x, b.y, b.rot);
  }

  footTiles(b: Building): number[] {
    const [w, h] = footprint(b.kind, b.rot);
    const out: number[] = [];
    for (let y = b.y; y < b.y + h; y++) for (let x = b.x; x < b.x + w; x++) out.push(idx(x, y));
    return out;
  }

  age(c: Citizen): number {
    return ((this.tick - c.born) / TICKS_PER_YEAR) * AGE_PER_YEAR;
  }

  *buildingsOf(town: number): Generator<Building> {
    for (const b of this.buildings.values()) if (b.town === town) yield b;
  }

  *citizensOf(town: number): Generator<Citizen> {
    for (const c of this.citizens.values()) if (c.town === town) yield c;
  }
}

export const newBuilding = (id: number, kind: Kind, town: number, x: number, y: number, rot: number): Building => ({
  id, kind, town, x, y, rot,
  done: false, got: {}, work: 0, lvl: 1, want: BUILDINGS[kind].jobs,
  staff: [], folk: [], in: {}, out: {}, status: 'ok', prio: false,
  fuel: 0, warm: true, charm: 0, lack: 0,
  crop: 'turnip', plots: kind === 'field' ? new Array(BUILDINGS.field.w * BUILDINGS.field.h).fill(0) : [],
  made: {}, madePrev: {}, equip: 0, hp: kind === 'tower' ? 30 : 0, inc: {}, outRsv: {}, crew: 0,
});

export const newTown = (id: number, name: string, color: string, tick: number): Town => ({
  id, name, color, founded: tick, hall: 0,
  res: emptyRes(), gold: 0, income: 0, sci: 0, techs: [], research: null,
  minFree: 2, traded: 0, tradedTotal: 0, claimed: 0, quest: 0, rank: 0, toolCover: 1, toolNeed: 0, toolDebt: 0,
  happy: 60, parts: { food: 50, home: 50, heat: 100, fun: 60 }, variety: 0,
  made: {}, used: {}, madePrev: {}, usedPrev: {}, madeTotal: {}, warned: {}, rsv: {},
  rel: {}, truceUntil: {}, offers: [], rep: 0,
});

export const add = (m: ResMap, r: Res, n: number) => {
  m[r] = (m[r] ?? 0) + n;
};

/** Отношения города с другим; отсутствующее — нейтралитет. */
export const relOf = (a: Town, other: number): RelState => a.rel[other] ?? 'neutral';

/** Ставит отношения симметрично с обеих сторон. */
export function setRel(a: Town, b: Town, rel: RelState) {
  if (rel === 'neutral') {
    delete a.rel[b.id];
    delete b.rel[a.id];
    delete a.truceUntil[b.id];
    delete b.truceUntil[a.id];
  } else {
    a.rel[b.id] = rel;
    b.rel[a.id] = rel;
  }
}

/** Свободно на складе с учётом брони. */
export const avail = (t: Town, r: Res) => Math.floor(t.res[r] - (t.rsv[r] ?? 0));

/** Оборона одной готовой башни: остов всегда держит немного, стражник без снаряжения — единицу, со снаряжением — три.
 * Считаются стражники, которые физически на земле башни: идущий на смену ещё не держит оборону. */
export function towerDefense(w: World, b: Building): number {
  if (!b.done || b.kind !== 'tower') return 0;
  const tp = w.map.province[idx(b.x, b.y)];
  let g = 0;
  for (const id of b.staff) {
    const c = w.citizens.get(id);
    if (c && w.map.province[idx(Math.round(c.x), Math.round(c.y))] === tp) g++;
  }
  const e = Math.min(b.equip, g);
  return 2 + e * 3 + (g - e);
}

/** Оборона провинции: башни, стоящие на её земле. */
export function provinceDefense(w: World, prov: number): number {
  let n = 0;
  for (const b of w.buildings.values()) if (b.kind === 'tower' && w.map.province[idx(b.x, b.y)] === prov) n += towerDefense(w, b);
  return n;
}

/** Суммарная оборона всех башен города — сила, которую видят соседи. */
export function townDefense(w: World, t: Town): number {
  let n = 0;
  for (const b of w.buildingsOf(t.id)) n += towerDefense(w, b);
  return n;
}

export function storageCap(w: World, t: Town): number {
  let cap = 0;
  for (const b of w.buildingsOf(t.id)) {
    if (!b.done) continue;
    cap += BUILDINGS[b.kind].cap ?? 0;
    // Каждый уровень ратуши сверх первого даёт +100 к складу
    if (b.kind === 'townhall') cap += HALL_CAP_STEP * (b.lvl - 1);
  }
  return cap;
}

export const foodTotal = (t: Town) => FOODS.reduce((s, r) => s + t.res[r], 0);

export const bedsOf = (b: Building) => (b.kind === 'house' && b.done ? HOUSE_LEVELS[b.lvl - 1].cap : 0);

export function tradeLeft(w: World, t: Town): number {
  let staff = 0;
  for (const b of w.buildingsOf(t.id)) if (b.kind === 'tradepost' && b.done) staff += b.staff.length;
  // Друзья и союзники ведут караваны через свои торговые посты — вдвое скромнее своих
  for (const o of w.towns.values()) {
    const r = relOf(t, o.id);
    if (r !== 'friend' && r !== 'ally') continue;
    for (const b of w.buildingsOf(o.id)) if (b.kind === 'tradepost' && b.done) staff += b.staff.length / 2;
  }
  return Math.max(0, staff * 60 - t.traded);
}
