// Сохранение и загрузка мира. Рельеф восстанавливается из сида.
import { mapSize, setSize } from '../shared/config';
import { PROV_S_OLD } from '../shared/worldgen';
import { restoreReservations } from './citizens';
import { toB64 } from './views';
import { World, type Army, type Building, type Citizen, type Town } from './world';

const VERSION = 2;

const u8 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface SaveData {
  v: number;
  seed: string;
  /** Сторона карты в клетках; у старых сохранений отсутствует — тогда 144. */
  size?: number;
  /** Клетка провинций; у старых сохранений отсутствует — тогда 12. */
  provS?: number;
  tick: number;
  rng: number;
  nextId: number;
  obj: string;
  amt: string;
  road: string;
  mark: string;
  prov: number[];
  market: World['market'];
  towns: Town[];
  buildings: Building[];
  citizens: Citizen[];
  /** Дружины; у старых сохранений отсутствуют — тогда дружин нет. */
  armies?: Army[];
}

export function save(w: World): SaveData {
  return {
    v: VERSION, seed: w.seed, size: w.map.size, provS: w.map.provS, tick: w.tick, rng: w.rng.state, nextId: w.nextId,
    obj: toB64(w.obj), amt: toB64(w.amt), road: toB64(w.road), mark: toB64(w.mark),
    prov: w.provOwner, market: w.market,
    towns: [...w.towns.values()].map((t) => ({ ...t, rsv: {} })),
    buildings: [...w.buildings.values()].map((b) => ({ ...b, inc: {}, outRsv: {}, crew: 0 })),
    citizens: [...w.citizens.values()],
    armies: [...w.armies.values()].map((a) => ({ ...a, members: [...a.members], tiles: [...a.tiles] })),
  };
}

export function load(d: SaveData): World {
  // Версию 1 поддерживаем: там не было размера карты и клетки провинций
  if (d.v !== 1 && d.v !== VERSION) throw new Error(`Сохранение версии ${d.v} не поддерживается`);
  const w = new World(d.seed, { size: mapSize(d.size), provS: d.provS ?? PROV_S_OLD });
  setSize(w.map.size);
  w.tick = d.tick;
  w.rng.state = d.rng;
  w.nextId = d.nextId;
  w.obj = u8(d.obj);
  w.amt = new Uint16Array(u8(d.amt).buffer);
  w.road = u8(d.road);
  w.provOwner = [...d.prov];
  w.market = { ...d.market };
  // Копируем глубоко, чтобы мир не делил объекты с сохранением
  const copy = structuredClone({ t: d.towns, b: d.buildings, c: d.citizens });
  for (const t of copy.t) {
    // У старых сохранений политики нет — город начинает с нейтралитета ко всем
    t.rel ??= {};
    t.truceUntil ??= {};
    t.offers ??= [];
    t.rep ??= 0;
    w.towns.set(t.id, t);
  }
  for (const b of copy.b) {
    // У старых сохранений уровня может не быть — ратуша и дома начинаются с первого
    if (!(b.lvl >= 1)) b.lvl = 1;
    // У старых сохранений снаряжения стражи ещё не было
    b.equip ??= 0;
    b.hp ??= b.kind === 'tower' ? 30 : 0;
    w.buildings.set(b.id, b);
    for (const i of w.footTiles(b)) w.bat[i] = b.id;
  }
  for (const c of copy.c) {
    // У старых сохранений дружин ещё не было
    c.army ??= 0;
    c.armyEquip ??= false;
    w.citizens.set(c.id, c);
  }
  for (const a of d.armies ?? []) {
    a.tiles ??= [];
    a.members = a.members.filter((id) => w.citizens.get(id)?.army === a.id);
    if (a.members.length) w.armies.set(a.id, a);
  }
  const mark = u8(d.mark);
  for (let i = 0; i < mark.length; i++) if (mark[i]) w.setMark(i, mark[i]);
  w.relabel();
  restoreReservations(w);
  w.ch.clear();
  return w;
}
