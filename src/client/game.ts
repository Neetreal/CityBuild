// Мир глазами клиента: копия состояния сервера и плавное время между сообщениями.
import { SIZE, TICKS_PER_SEC } from '../shared/config';
import { footprint } from '../shared/buildings';
import { along, labelRegions } from '../shared/motion';
import { idx, type Grid } from '../shared/placement';
import type { BuildingView, CitizenView, MoveView, ServerMsg, Snapshot, TownView } from '../shared/protocol';
import { RES, type Res } from '../shared/resources';
import { generateMap, isWater, type MapData } from '../shared/worldgen';

const u8 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface Person extends CitizenView {
  now: MoveView;
  /** Ещё не наступившие для клиента перемены. */
  next: MoveView[];
  /** Положение на экране, клетки. */
  sx: number;
  sy: number;
  heading: number;
  moving: boolean;
  /** Накопленная фаза шага или взмаха. */
  phase: number;
}

type Delta = Extract<ServerMsg, { k: 'delta' }>;

export class Game implements Grid {
  readonly map: MapData;
  obj: Uint8Array;
  amt: Uint16Array;
  road!: Uint8Array;
  mark!: Uint8Array;
  bat!: Int32Array;
  region!: Int16Array;
  provOwner: number[];
  buildings = new Map<number, BuildingView>();
  people = new Map<number, Person>();
  towns = new Map<number, TownView>();
  market = Object.fromEntries(RES.map((r) => [r, 1])) as Record<Res, number>;

  /** Плавное время клиента, чуть позади сервера. */
  time = 0;
  speed = 1;
  private serverTick = 0;
  private heardAt = 0;

  // Что перерисовать: разбирает рендер
  readonly dirtyTiles = new Set<number>();
  dirtyRoads = true;
  dirtyBuildings = true;
  dirtyProvinces = true;
  dirtyMarks = true;
  /** Только что законченные стройки: для вспышки пыли. */
  readonly finished: BuildingView[] = [];

  constructor(readonly seed: string, size?: number, provS?: number, snap?: Snapshot) {
    // generateMap выставляет SIZE — после него можно считать клеточные массивы
    this.map = generateMap(seed, size, provS);
    const n = this.map.size * this.map.size;
    this.road = new Uint8Array(n);
    this.mark = new Uint8Array(n);
    this.bat = new Int32Array(n);
    this.region = new Int16Array(n);
    this.obj = this.map.obj.slice();
    this.amt = this.map.amt.slice();
    this.provOwner = this.map.provinces.map(() => 0);
    if (snap) this.load(snap);
    else labelRegions(this, this.region);
  }

  /** Полный снимок: при входе и после обрыва связи. */
  load(s: Snapshot) {
    this.obj = u8(s.obj);
    this.amt = new Uint16Array(u8(s.amt).buffer);
    this.road = u8(s.road);
    this.mark = u8(s.mark);
    this.provOwner = s.prov;
    this.market = s.market;
    this.bat.fill(0);
    this.buildings.clear();
    for (const b of s.buildings) this.setBuilding(b);
    this.people.clear();
    for (const c of s.citizens) this.setCitizen(c);
    this.towns.clear();
    for (const t of s.towns) this.towns.set(t.id, t);
    this.time = this.serverTick = s.tick;
    this.heardAt = performance.now();
    for (const m of s.moves) this.move(m, true);
    labelRegions(this, this.region);
    for (let i = 0; i < SIZE * SIZE; i++) this.dirtyTiles.add(i);
    this.dirtyRoads = this.dirtyBuildings = this.dirtyProvinces = this.dirtyMarks = true;
  }

  private setBuilding(b: BuildingView) {
    const old = this.buildings.get(b.id);
    if (old && !old.done && b.done) this.finished.push(b);
    this.buildings.set(b.id, b);
    // Сетка занятости: новое здание штампуем, переехавшее — сначала освобождаем старое пятно
    if (!old || old.x !== b.x || old.y !== b.y || old.r !== b.r) {
      if (old) {
        const [ow, oh] = footprint(old.k, old.r);
        for (let y = old.y; y < old.y + oh; y++)
          for (let x = old.x; x < old.x + ow; x++)
            if (this.bat[idx(x, y)] === b.id) this.bat[idx(x, y)] = 0;
      }
      const [w, h] = footprint(b.k, b.r);
      for (let y = b.y; y < b.y + h; y++) for (let x = b.x; x < b.x + w; x++) this.bat[idx(x, y)] = b.id;
    }
    this.dirtyBuildings = true;
  }

  private setCitizen(c: CitizenView) {
    const old = this.people.get(c.id);
    if (old) {
      Object.assign(old, c);
      return;
    }
    const now: MoveView = { id: c.id, t: this.serverTick, x: 0, y: 0, in: 0, a: 'arrive' };
    this.people.set(c.id, { ...c, now, next: [], sx: -1, sy: -1, heading: 0, moving: false, phase: c.id * 1.7 });
  }

  private move(m: MoveView, instant = false) {
    const p = this.people.get(m.id);
    if (!p) return;
    if (instant || p.sx < 0) {
      p.now = m;
      p.next = [];
      [p.sx, p.sy] = m.p ? along(m.p, this.time) : [m.x, m.y];
    } else p.next.push(m);
  }

  delta(d: Delta) {
    this.serverTick = d.tick;
    this.heardAt = performance.now();
    if (d.tiles) {
      let bridge = false;
      for (let k = 0; k < d.tiles.length; k += 5) {
        const i = d.tiles[k];
        this.obj[i] = d.tiles[k + 1];
        this.amt[i] = d.tiles[k + 2];
        if (this.road[i] !== d.tiles[k + 3]) {
          this.road[i] = d.tiles[k + 3];
          this.dirtyRoads = true;
          bridge ||= isWater(this.map.terrain[i]);
        }
        if (this.mark[i] !== d.tiles[k + 4]) {
          this.mark[i] = d.tiles[k + 4];
          this.dirtyMarks = true;
        }
        this.dirtyTiles.add(i);
      }
      if (bridge) labelRegions(this, this.region);
    }
    for (const b of d.b ?? []) this.setBuilding(b);
    for (const id of d.bx ?? []) {
      const b = this.buildings.get(id);
      if (!b) continue;
      const [w, h] = footprint(b.k, b.r);
      for (let y = b.y; y < b.y + h; y++) {
        for (let x = b.x; x < b.x + w; x++) if (this.bat[idx(x, y)] === id) this.bat[idx(x, y)] = 0;
      }
      this.buildings.delete(id);
      this.dirtyBuildings = true;
    }
    for (const c of d.c ?? []) this.setCitizen(c);
    for (const id of d.cx ?? []) this.people.delete(id);
    for (const m of d.m ?? []) this.move(m);
    if (d.prov) {
      this.provOwner = d.prov;
      this.dirtyProvinces = true;
    }
    if (d.market) this.market = d.market;
    // Список городов в дельте полный: погибший в войне город должен исчезнуть, а не остаться призраком
    if (d.towns) {
      this.towns.clear();
      for (const t of d.towns) this.towns.set(t.id, t);
    }
  }

  /** Двигает время и жителей. dt — секунды. */
  advance(dt: number) {
    const rate = this.speed * TICKS_PER_SEC;
    // Сервер шлёт время раз в 100 мс; держимся чуть позади, чтобы путь всегда был известен
    const heard = Math.min(1, (performance.now() - this.heardAt) / 1000);
    const goal = this.serverTick + heard * rate - this.speed * 1.5;
    this.time += dt * rate;
    const off = goal - this.time;
    if (Math.abs(off) > 12 + 10 * this.speed) this.time = goal;
    else this.time += off * Math.min(1, dt * 3);

    const t = this.time;
    for (const p of this.people.values()) {
      while (p.next.length && (p.next[0].t <= t || p.next.length > 6)) p.now = p.next.shift()!;
      const m = p.now;
      let x = m.x;
      let y = m.y;
      p.moving = false;
      if (m.p) {
        [x, y] = along(m.p, t);
        p.moving = t < m.p[m.p.length - 1][2] && t >= m.p[0][2];
      }
      const dx = x - p.sx;
      const dy = y - p.sy;
      const d = Math.hypot(dx, dy);
      if (d > 0.004 && p.moving) {
        const want = Math.atan2(dx, dy);
        let turn = want - p.heading;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        p.heading += turn * Math.min(1, dt * 12);
      }
      p.phase += p.moving ? d * 11 : dt * Math.min(3, this.speed) * 6.5;
      p.sx = x;
      p.sy = y;
    }
  }

  /** Здание под клеткой. */
  at(x: number, y: number): BuildingView | undefined {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return undefined;
    return this.buildings.get(this.bat[idx(x, y)]);
  }
}
