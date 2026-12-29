// Поведение жителей. Каждый составляет план из простых шагов, выполняет его и думает снова.
import {
  ADULT_AGE, CARRY, COLD_AT, SIZE, TICKS_PER_SEASON, seasonOf, temperature,
} from '../shared/config';
import { BUILDINGS, MATURE, Obj, footprint, isDeposit, isTree, type ObjType } from '../shared/buildings';
import { along } from '../shared/motion';
import { idx, inside, walkable } from '../shared/placement';
import type { Act, MoveView } from '../shared/protocol';
import { FOODS, type Res } from '../shared/resources';
import { Terrain, isLand, isWater } from '../shared/worldgen';
import { nearestStore, reach } from './nav';
import { finishBuilding } from './towns';
import {
  add, avail, storageCap,
  type Building, type Citizen, type Step, type Town, type World,
} from './world';

const RES_OF: Record<number, Res> = {
  [Obj.pine]: 'wood', [Obj.oak]: 'wood', [Obj.birch]: 'wood', [Obj.bush]: 'berries',
  [Obj.stone]: 'stone', [Obj.clay]: 'clay', [Obj.ore]: 'ore', [Obj.coal]: 'coal',
};
const ACT_OF: Partial<Record<Res, Act>> = { wood: 'cut', berries: 'pick' };

/** Сколько времени и добычи даёт одна клетка при ручном сборе. */
const HAND: Record<string, { ticks: number; amount: number }> = {
  wood: { ticks: 45, amount: 5 },
  berries: { ticks: 30, amount: 5 },
  stone: { ticks: 75, amount: 3 },
  clay: { ticks: 60, amount: 3 },
  ore: { ticks: 80, amount: 2 },
  coal: { ticks: 80, amount: 2 },
};

export const carryCap = (t: Town) => Math.round(CARRY * (t.techs.includes('carts') ? 1.5 : 1));

/** Скорость работы: настроение и инструменты. */
export const workSpeed = (t: Town) => (0.65 + (0.5 * t.happy) / 100) * (0.7 + 0.3 * t.toolCover);

const isRipe = (obj: number, amt: number) => (isDeposit(obj) ? amt > 0 : amt >= MATURE);

const dist = (ax: number, ay: number, bx: number, by: number) => Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2);

// --- Планы и брони ---

function reserve(w: World, c: Citizen, s: Step, sign: 1 | -1) {
  switch (s.k) {
    case 'cut':
    case 'plant':
    case 'sow':
    case 'reap':
      if (sign > 0) w.tileRsv.set(s.i, c.id);
      else if (w.tileRsv.get(s.i) === c.id) w.tileRsv.delete(s.i);
      break;
    case 'take': {
      const t = w.towns.get(c.town);
      if (t) add(t.rsv, s.r, sign * s.n);
      break;
    }
    case 'give': {
      const b = w.buildings.get(s.b);
      if (b) add(b.inc, s.r, sign * s.n);
      break;
    }
    case 'pull': {
      const b = w.buildings.get(s.b);
      if (b) add(b.outRsv, s.r, sign * s.n);
      break;
    }
    case 'build': {
      const b = w.buildings.get(s.b);
      if (b) b.crew += sign;
      break;
    }
  }
}

export function setPlan(w: World, c: Citizen, goal: Act, steps: Step[]): true {
  c.goal = goal;
  c.plan = steps;
  for (const s of steps) reserve(w, c, s, 1);
  return true;
}

/** После загрузки брони восстанавливаются из планов. */
export function restoreReservations(w: World) {
  for (const c of w.citizens.values()) for (const s of c.plan) reserve(w, c, s, 1);
}

/** Бросить дела. Груз остаётся в руках: житель сам отнесёт его на склад. */
export function abort(w: World, c: Citizen) {
  for (const s of c.plan) reserve(w, c, s, -1);
  c.plan = [];
  if (c.path) {
    [c.x, c.y] = along(c.path, w.tick);
    c.path = null;
  }
  c.in = 0;
  c.wake = w.tick + 1;
}

/** Здание исчезло: все, кто связан с ним планами, переосмысляют жизнь. */
export function abortFor(w: World, building: number) {
  for (const c of w.citizens.values()) {
    if (c.in === building || c.plan.some((s) => 'b' in s && s.b === building)) abort(w, c);
  }
}

// --- Главный цикл жителя ---

interface Sent { path: unknown; in: number; carry: Res | undefined; goal: Act; x: number; y: number }
const sent = new WeakMap<Citizen, Sent>();

export function moveView(w: World, c: Citizen): MoveView {
  return {
    id: c.id,
    t: c.path ? c.path[0][2] : w.tick,
    x: Math.round(c.x * 100) / 100,
    y: Math.round(c.y * 100) / 100,
    ...(c.path ? { p: c.path } : {}),
    in: c.in,
    ...(c.carry ? { c: c.carry.r } : {}),
    a: c.goal,
  };
}

function publish(w: World, c: Citizen) {
  const s = sent.get(c);
  const carry = c.carry?.r;
  if (s && s.path === c.path && s.in === c.in && s.carry === carry && s.goal === c.goal && s.x === c.x && s.y === c.y) return;
  sent.set(c, { path: c.path, in: c.in, carry, goal: c.goal, x: c.x, y: c.y });
  w.ch.moves.push(moveView(w, c));
}

export function act(w: World, c: Citizen) {
  for (let guard = 0; guard < 16 && c.wake <= w.tick; guard++) {
    if (c.path) {
      const e = c.path[c.path.length - 1];
      c.x = e[0];
      c.y = e[1];
      c.path = null;
    }
    const s = c.plan.shift();
    if (!s) {
      c.in = 0;
      think(w, c);
      if (!c.plan.length && c.wake <= w.tick) c.wake = w.tick + 15;
      continue;
    }
    reserve(w, c, s, -1);
    if (!exec(w, c, s)) {
      abort(w, c);
      c.wake = w.tick + 10;
    }
  }
  publish(w, c);
}

function walk(w: World, c: Citizen, x: number, y: number, near = false): boolean {
  if (!near && Math.round(c.x) === x && Math.round(c.y) === y) return true;
  if (w.regionAt(c.x, c.y) !== w.regionAt(x, y)) return false;
  const p = w.paths.route(w, c.x, c.y, x, y, w.tick);
  if (!p) return false;
  if (p.length < 2) return true;
  if (near) {
    // Останавливаемся рядом с деревом или камнем, а не внутри него
    const a = p[p.length - 2];
    const b = p[p.length - 1];
    const len = dist(a[0], a[1], b[0], b[1]);
    const f = Math.max(0, len - 0.6) / (len || 1);
    p[p.length - 1] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, Math.round((a[2] + (b[2] - a[2]) * f) * 10) / 10];
  }
  c.in = 0;
  c.path = p;
  c.wake = Math.max(w.tick + 1, Math.ceil(p[p.length - 1][2]));
  return true;
}

const round = (w: World, v: number) => Math.floor(v + w.rng.next());

function exec(w: World, c: Citizen, s: Step): boolean {
  const t = w.towns.get(c.town)!;
  switch (s.k) {
    case 'go':
      return walk(w, c, s.x, s.y, s.near);
    case 'door': {
      const b = w.buildings.get(s.b);
      return !!b && walk(w, c, ...w.door(b));
    }
    case 'store': {
      const b = nearestStore(w, c.town, c.x, c.y);
      return !!b && walk(w, c, ...w.door(b));
    }
    case 'wait':
      c.in = s.in && w.buildings.has(s.in) ? s.in : 0;
      c.wake = w.tick + Math.max(1, Math.round(s.t));
      return true;
    case 'cut':
      return cut(w, c, t, s.i, !!s.rm);
    case 'gain':
      if (s.n <= 0) return true;
      c.carry = { r: s.r, n: s.n };
      produced(w, c, t, s.r, s.n);
      return true;
    case 'take': {
      const n = Math.min(s.n, Math.floor(t.res[s.r]));
      if (n <= 0 || c.carry) return false;
      t.res[s.r] -= n;
      c.carry = { r: s.r, n };
      return true;
    }
    case 'drop':
      if (c.carry) t.res[c.carry.r] += c.carry.n;
      c.carry = null;
      return true;
    case 'give': {
      const b = w.buildings.get(s.b);
      if (!b || !c.carry || c.carry.r !== s.r) return false;
      add(b.done ? b.in : b.got, s.r, c.carry.n);
      add(t.used, s.r, c.carry.n);
      c.carry = null;
      w.touch(b);
      return true;
    }
    case 'pull': {
      const b = w.buildings.get(s.b);
      const n = Math.min(s.n, Math.floor(b?.out[s.r] ?? 0));
      if (!b || n <= 0 || c.carry) return false;
      add(b.out, s.r, -n);
      c.carry = { r: s.r, n };
      w.touch(b);
      return true;
    }
    case 'build': {
      const b = w.buildings.get(s.b);
      if (!b || b.done) return true;
      b.work += s.n * workSpeed(t) * (t.techs.includes('architecture') ? 1.5 : 1);
      w.touch(b);
      if (b.work >= BUILDINGS[b.kind].work) finishBuilding(w, b);
      return true;
    }
    case 'craft': {
      const b = w.buildings.get(s.b);
      const rec = b && BUILDINGS[b.kind].recipe;
      if (!b || !rec) return false;
      const need = Object.entries(rec.in) as [Res, number][];
      if (need.some(([r, n]) => (b.in[r] ?? 0) < n)) return false;
      for (const [r, n] of need) add(b.in, r, -n);
      w.touch(b);
      return true;
    }
    case 'made': {
      const b = w.buildings.get(s.b);
      const rec = b && BUILDINGS[b.kind].recipe;
      if (!b || !rec) return false;
      for (const [r, n] of Object.entries(rec.out) as [Res, number][]) {
        add(b.out, r, n);
        produced(w, c, t, r, n);
      }
      w.touch(b);
      return true;
    }
    case 'plant':
      if (!w.obj[s.i] && !w.bat[s.i] && !w.road[s.i]) {
        const warm = w.map.warmth[s.i];
        w.setObj(s.i, warm < 0.35 ? Obj.pine : w.rng.pick([Obj.oak, Obj.birch, Obj.pine]), 8);
      }
      return true;
    case 'sow': {
      const b = w.buildings.get(s.b);
      if (!b) return false;
      const p = plotAt(b, s.i);
      if (b.plots[p] === 0) b.plots[p] = 1;
      w.touch(b);
      return true;
    }
    case 'reap': {
      const b = w.buildings.get(s.b);
      if (!b) return false;
      const p = plotAt(b, s.i);
      if (b.plots[p] < 100) return true;
      if (c.carry && c.carry.r !== b.crop) return false;
      b.plots[p] = 0;
      const n = round(w, plotYield(w, t, s.i));
      c.carry = { r: b.crop, n: (c.carry?.n ?? 0) + n };
      add(t.made, b.crop, n);
      add(t.madeTotal, b.crop, n);
      add(b.made, b.crop, n);
      w.touch(b);
      return true;
    }
    case 'teach':
      t.sci += 2.2;
      return true;
    case 'eat': {
      let units = Math.ceil((100 - c.sat) / 22);
      while (units-- > 0) {
        const f = FOODS.reduce((a, b) => (t.res[b] > t.res[a] ? b : a));
        if (t.res[f] < 1) break;
        t.res[f] -= 1;
        add(t.used, f, 1);
        c.sat = Math.min(100, c.sat + 22);
      }
      c.wake = w.tick + 12;
      return true;
    }
    case 'rested':
      c.rest = Math.max(c.rest, c.home ? 100 : 65);
      return true;
    case 'drink': {
      const b = w.buildings.get(s.b);
      if (!b || (b.in.ale ?? 0) < 1) return true;
      add(b.in, 'ale', -1);
      add(t.used, 'ale', 1);
      c.fun = Math.min(100, c.fun + 75);
      w.touch(b);
      return true;
    }
  }
}

/** Учесть добытое в статистике города, а если это работа по специальности, то и здания. */
function produced(w: World, c: Citizen, t: Town, r: Res, n: number, own = true) {
  add(t.made, r, n);
  add(t.madeTotal, r, n);
  const b = own && c.work ? w.buildings.get(c.work) : null;
  if (b) {
    add(b.made, r, n);
    w.touch(b);
  }
}

const plotAt = (b: Building, i: number) => (Math.floor(i / SIZE) - b.y) * BUILDINGS.field.w + (i % SIZE) - b.x;

export const plotYield = (w: World, t: Town, i: number) =>
  8 * w.map.fertility[i] * (t.techs.includes('rotation') ? 1.3 : 1);

function cut(w: World, c: Citizen, t: Town, i: number, rm: boolean): boolean {
  const obj = w.obj[i];
  if (!obj) return true;
  const r = RES_OF[obj];
  if (c.carry && c.carry.r !== r) return false;
  const job = c.work ? BUILDINGS[w.buildings.get(c.work)?.kind ?? 'house'].gather : undefined;
  const pro = !!job && (job.objs as number[]).includes(obj);
  const saws = (r === 'wood' || r === 'stone') && t.techs.includes('saws') ? 1.3 : 1;
  const base = pro ? job!.amount : HAND[r].amount;
  let n = 0;
  if (isTree(obj)) {
    n = round(w, base * saws * Math.min(1, w.amt[i] / MATURE));
    w.setObj(i, 0, 0);
  } else if (obj === Obj.bush) {
    if (w.amt[i] >= MATURE) n = base;
    if (rm) w.setObj(i, 0, 0);
    else {
      w.setObj(i, obj, 0);
      w.setMark(i, 0);
    }
  } else {
    n = Math.min(w.amt[i], round(w, base * saws));
    if (w.amt[i] - n <= 0) w.setObj(i, 0, 0);
    else w.amt[i] -= n;
  }
  if (n > 0) {
    c.carry = { r, n: (c.carry?.n ?? 0) + n };
    produced(w, c, t, r, n, pro);
  }
  return true;
}

// --- Выбор дела ---

function think(w: World, c: Citizen) {
  const t = w.towns.get(c.town);
  const hall = t && w.buildings.get(t.hall);
  if (!t || !hall) return;
  // Отрезан от города (снесли мост): переправляем на свой берег
  if (w.regionAt(c.x, c.y) !== w.regionAt(...w.door(hall))) rescue(w, c, hall);

  // Дружинник с приказом: походом и боем управляет армия, обычные нужды и работы — не для него
  const army = c.army ? w.armies.get(c.army) : undefined;
  if (army && army.target >= 0) return;

  // Проголодался — сначала поесть: и груз, и еда лежат на складе, дорога одна
  if (c.sat < 40 && FOODS.some((f) => t.res[f] >= 1)) return void setPlan(w, c, 'eat', [{ k: 'store' }, { k: 'eat' }]);
  if (c.carry) return void setPlan(w, c, 'haul', [{ k: 'store' }, { k: 'drop' }]);

  const home = c.home ? w.buildings.get(c.home) : undefined;
  const cold = localTemp(w, c.x, c.y) < COLD_AT;
  if (cold && c.heat < 40) {
    const b = home?.warm ? home : hall;
    return void setPlan(w, c, 'warm', [{ k: 'door', b: b.id }, { k: 'wait', t: 80, in: b.id }]);
  }
  if (c.rest < 22) {
    const b = home ?? hall;
    return void setPlan(w, c, 'rest', [{ k: 'door', b: b.id }, { k: 'wait', t: 140, in: b.id }, { k: 'rested' }]);
  }
  if (c.fun < 40 && w.age(c) >= ADULT_AGE) {
    const inn = openTavern(w, c);
    if (inn) return void setPlan(w, c, 'fun', [{ k: 'door', b: inn.id }, { k: 'wait', t: 80, in: inn.id }, { k: 'drink', b: inn.id }]);
  }
  if (w.age(c) >= ADULT_AGE) {
    const b = c.work ? w.buildings.get(c.work) : undefined;
    if (b?.done && work(w, c, t, b)) return;
    if (labor(w, c, t)) return;
  }
  // Свободное время: зимой у печки, летом на улице
  if (cold && home) return void setPlan(w, c, 'warm', [{ k: 'door', b: home.id }, { k: 'wait', t: 90 + w.rng.int(60), in: home.id }]);
  const a = home ?? hall;
  for (let k = 0; k < 6; k++) {
    const x = a.x + w.rng.int(11) - 5;
    const y = a.y + w.rng.int(11) - 5;
    if (inside(x, y) && !w.bat[idx(x, y)] && walkable(w, idx(x, y)) && w.regionAt(x, y) === w.regionAt(c.x, c.y)) {
      return void setPlan(w, c, 'idle', [{ k: 'go', x, y }, { k: 'wait', t: 30 + w.rng.int(60) }]);
    }
  }
}

function rescue(w: World, c: Citizen, hall: Building) {
  let to = w.door(hall);
  const own = w.regionAt(...to);
  let best = Infinity;
  const cx = Math.round(c.x);
  const cy = Math.round(c.y);
  for (let y = cy - 8; y <= cy + 8; y++) {
    for (let x = cx - 8; x <= cx + 8; x++) {
      if (!inside(x, y) || w.region[idx(x, y)] !== own) continue;
      const d = dist(x, y, cx, cy);
      if (d < best) {
        best = d;
        to = [x, y];
      }
    }
  }
  [c.x, c.y] = to;
}

/** На севере карты холоднее. */
export const localTemp = (w: World, x: number, y: number) =>
  temperature(w.tick) + (w.map.warmth[idx(Math.round(x), Math.round(y))] - 0.5) * 8;

function openTavern(w: World, c: Citizen): Building | null {
  let best: Building | null = null;
  let bd = 45;
  for (const b of w.buildingsOf(c.town)) {
    if (b.kind !== 'tavern' || !b.done || !b.staff.length || (b.in.ale ?? 0) < 1) continue;
    const d = dist(c.x, c.y, b.x, b.y);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

function setStatus(w: World, b: Building, s: Building['status']) {
  if (b.status === s) return;
  b.status = s;
  w.touch(b);
}

/** Работа по профессии. false — сейчас делать нечего, можно помочь городу. */
function work(w: World, c: Citizen, t: Town, b: Building): boolean {
  const def = BUILDINGS[b.kind];
  const speed = workSpeed(t);
  // До своей работы не дойти (снесли мост): лучше помочь на этом берегу
  if (w.regionAt(c.x, c.y) !== w.regionAt(...w.door(b))) return false;
  if (def.gather) return gather(w, c, t, b, speed);
  if (def.recipe) return craft(w, c, t, b, speed);
  const cap = storageCap(w, t);
  switch (b.kind) {
    case 'fisher': {
      if (t.res.fish >= cap) return setStatus(w, b, 'full'), false;
      const spots = shoreTiles(w, b);
      if (!spots.length) return setStatus(w, b, 'notarget'), false;
      const i = w.rng.pick(spots);
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'fish', [
        { k: 'go', x: i % SIZE, y: Math.floor(i / SIZE) },
        { k: 'wait', t: 110 / speed },
        { k: 'gain', r: 'fish', n: Math.round(6 * waterShare(w, b)) },
        { k: 'store' },
        { k: 'drop' },
      ]);
    }
    case 'hunter': {
      if (t.res.meat >= cap) return setStatus(w, b, 'full'), false;
      const trees = treesNear(w, b, def.radius!);
      const n = Math.round(7 * Math.min(1, trees.length / 90));
      if (n < 1) return setStatus(w, b, 'notarget'), false;
      const i = w.rng.pick(trees);
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'hunt', [
        { k: 'go', x: i % SIZE, y: Math.floor(i / SIZE), near: true },
        { k: 'wait', t: 120 / speed },
        { k: 'gain', r: 'meat', n },
        { k: 'store' },
        { k: 'drop' },
      ]);
    }
    case 'forester': {
      if (seasonOf(w.tick) === 3) return setStatus(w, b, 'season'), false;
      const steps: Step[] = [];
      const used = new Set<number>();
      const ok = reach(w, b);
      for (let k = 0; k < 30 && used.size < 3; k++) {
        const r = def.radius!;
        const x = b.x + w.rng.int(r * 2 + 1) - r;
        const y = b.y + w.rng.int(r * 2 + 1) - r;
        const i = idx(x, y);
        if (!inside(x, y) || used.has(i) || !ok.has(i) || !canPlant(w, i)) continue;
        used.add(i);
        steps.push({ k: 'go', x, y }, { k: 'wait', t: 28 / speed }, { k: 'plant', i });
      }
      if (!steps.length) return setStatus(w, b, 'notarget'), false;
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'plant', steps);
    }
    case 'field':
      return farm(w, c, t, b, speed);
    case 'school':
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'teach', [{ k: 'door', b: b.id }, { k: 'wait', t: 150 / speed, in: b.id }, { k: 'teach', b: b.id }]);
    case 'tavern': {
      const have = (b.in.ale ?? 0) + (b.inc.ale ?? 0);
      if (have < 8 && avail(t, 'ale') > 0) {
        const n = Math.min(carryCap(t), avail(t, 'ale'));
        return setPlan(w, c, 'haul', [{ k: 'store' }, { k: 'take', r: 'ale', n }, { k: 'door', b: b.id }, { k: 'give', b: b.id, r: 'ale', n }]);
      }
      if (have <= 0) return setStatus(w, b, 'noale'), false;
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'serve', [{ k: 'door', b: b.id }, { k: 'wait', t: 120, in: b.id }]);
    }
    case 'tradepost':
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'trade', [{ k: 'door', b: b.id }, { k: 'wait', t: 160, in: b.id }]);
    case 'tower':
      // Стража стоит у башни на виду, а не прячется внутри
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'guard', [{ k: 'door', b: b.id }, { k: 'wait', t: 160 / speed }]);
  }
  return false;
}

function canPlant(w: World, i: number): boolean {
  if (w.obj[i] || w.bat[i] || w.road[i] || w.tileRsv.has(i)) return false;
  if (w.map.terrain[i] !== Terrain.grass) return false;
  // Оставляем проходы и не сажаем вплотную к зданиям и дорогам
  let trees = 0;
  for (const j of [i - 1, i + 1, i - SIZE, i + SIZE]) {
    if (w.bat[j] || w.road[j]) return false;
    if (isTree(w.obj[j])) trees++;
  }
  return trees < 3;
}

const shoreCache = new WeakMap<Building, number[]>();
function shoreTiles(w: World, b: Building): number[] {
  let s = shoreCache.get(b);
  if (!s) {
    s = [];
    const r = BUILDINGS.fisher.radius!;
    for (let y = b.y - r; y <= b.y + 1 + r; y++) {
      for (let x = b.x - r; x <= b.x + 1 + r; x++) {
        const i = idx(x, y);
        if (!inside(x, y) || !isLand(w.map.terrain[i])) continue;
        if ([i - 1, i + 1, i - SIZE, i + SIZE].some((j) => isWater(w.map.terrain[j]))) s.push(i);
      }
    }
    shoreCache.set(b, s);
  }
  const ok = reach(w, b);
  return s.filter((i) => ok.has(i) && (!w.bat[i] || w.bat[i] === b.id));
}

const waterCache = new WeakMap<Building, number>();
function waterShare(w: World, b: Building): number {
  let v = waterCache.get(b);
  if (v === undefined) {
    let n = 0;
    for (let y = b.y - 4; y <= b.y + 5; y++) {
      for (let x = b.x - 4; x <= b.x + 5; x++) if (inside(x, y) && isWater(w.map.terrain[idx(x, y)])) n++;
    }
    waterCache.set(b, (v = Math.min(1, 0.5 + n / 50)));
  }
  return v;
}

function treesNear(w: World, b: Building, r: number): number[] {
  const out: number[] = [];
  const ok = reach(w, b);
  for (let y = Math.max(0, b.y - r); y <= Math.min(SIZE - 1, b.y + 1 + r); y++) {
    for (let x = Math.max(0, b.x - r); x <= Math.min(SIZE - 1, b.x + 1 + r); x++) {
      const i = idx(x, y);
      if (isTree(w.obj[i]) && w.amt[i] >= MATURE && ok.has(i)) out.push(i);
    }
  }
  return out;
}

function gather(w: World, c: Citizen, t: Town, b: Building, speed: number): boolean {
  const def = BUILDINGS[b.kind];
  const g = def.gather!;
  const cap = storageCap(w, t);
  // Разные ресурсы (руда и уголь): сначала тот, которого меньше
  const byRes = new Map<Res, ObjType[]>();
  for (const o of g.objs) {
    const r = RES_OF[o];
    byRes.set(r, [...(byRes.get(r) ?? []), o]);
  }
  const wanted = [...byRes].filter(([r]) => t.res[r] < cap).sort((a, z) => t.res[a[0]] - t.res[z[0]]);
  if (!wanted.length) return setStatus(w, b, 'full'), false;
  const [fw, fh] = footprint(b.kind, b.rot);
  const cx = b.x + (fw - 1) / 2;
  const cy = b.y + (fh - 1) / 2;
  const trips = Math.max(1, Math.floor(carryCap(t) / g.amount));
  const ok = reach(w, b);
  for (const [r, objs] of wanted) {
    const steps: Step[] = [];
    const picked: number[] = [];
    let px = c.x;
    let py = c.y;
    for (let k = 0; k < trips; k++) {
      const i = nearestTarget(w, cx, cy, def.radius!, px, py, objs, ok, picked);
      if (i < 0) break;
      picked.push(i);
      px = i % SIZE;
      py = Math.floor(i / SIZE);
      steps.push({ k: 'go', x: px, y: py, near: true }, { k: 'wait', t: g.ticks / speed }, { k: 'cut', i });
    }
    if (!steps.length) continue;
    steps.push({ k: 'store' }, { k: 'drop' });
    setStatus(w, b, 'ok');
    return setPlan(w, c, ACT_OF[r] ?? 'dig', steps);
  }
  setStatus(w, b, b.kind === 'gatherer' && seasonOf(w.tick) === 3 ? 'season' : 'notarget');
  return false;
}

function nearestTarget(
  w: World, cx: number, cy: number, r: number, px: number, py: number,
  objs: readonly number[], ok: Set<number>, skip: readonly number[],
): number {
  let best = -1;
  let bd = Infinity;
  for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(SIZE - 1, cy + r); y++) {
    for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(SIZE - 1, cx + r); x++) {
      const i = y * SIZE + x;
      if (!objs.includes(w.obj[i]) || !isRipe(w.obj[i], w.amt[i])) continue;
      const dc = dist(x, y, cx, cy);
      if (dc > r) continue;
      const d = dist(x, y, px, py) + dc * 0.4;
      if (d >= bd || !ok.has(i) || w.tileRsv.has(i) || skip.includes(i)) continue;
      bd = d;
      best = i;
    }
  }
  return best;
}

function craft(w: World, c: Citizen, t: Town, b: Building, speed: number): boolean {
  const rec = BUILDINGS[b.kind].recipe!;
  const cap = carryCap(t);
  const [out, batch] = Object.entries(rec.out)[0] as [Res, number];
  const ready = Math.floor((b.out[out] ?? 0) - (b.outRsv[out] ?? 0));
  const full = t.res[out] >= storageCap(w, t);
  const haul = (n: number) =>
    setPlan(w, c, 'haul', [{ k: 'door', b: b.id }, { k: 'pull', b: b.id, r: out, n }, { k: 'store' }, { k: 'drop' }]);

  if (!full && ready >= cap) return haul(cap);
  const needs = Object.entries(rec.in) as [Res, number][];
  const canCraft = needs.every(([r, n]) => (b.in[r] ?? 0) >= n);
  if (canCraft && ready < batch * 3) {
    setStatus(w, b, 'ok');
    const pace = speed * (t.techs.includes('guilds') ? 1.25 : 1);
    return setPlan(w, c, 'craft', [
      { k: 'door', b: b.id },
      { k: 'craft', b: b.id },
      { k: 'wait', t: rec.ticks / pace, in: b.id },
      { k: 'made', b: b.id },
    ]);
  }
  if (full && ready >= batch * 3) return setStatus(w, b, 'full'), false;
  // Подносим то сырьё, которого меньше всего
  let pick: { r: Res; n: number; share: number } | null = null;
  let missing = false;
  for (const [r, n] of needs) {
    const have = (b.in[r] ?? 0) + (b.inc[r] ?? 0);
    if (have >= n * 2) continue;
    const got = Math.min(avail(t, r), Math.max(1, Math.min(cap, Math.ceil(n * 3 - have))));
    if (got <= 0) {
      if (have < n) missing = true;
      continue;
    }
    const share = have / n;
    if (!pick || share < pick.share) pick = { r, n: got, share };
  }
  if (pick && !missing) {
    const { r, n } = pick;
    setStatus(w, b, 'ok');
    return setPlan(w, c, 'haul', [{ k: 'store' }, { k: 'take', r, n }, { k: 'door', b: b.id }, { k: 'give', b: b.id, r, n }]);
  }
  if (ready > 0 && !full) return haul(Math.min(ready, cap));
  if (missing) setStatus(w, b, 'noinput');
  return false;
}

/** Последний день, когда ещё есть смысл сеять. */
const SOW_UNTIL = TICKS_PER_SEASON * 1.45;

function farm(w: World, c: Citizen, t: Town, b: Building, speed: number): boolean {
  const steps = reapSteps(w, c, t, b, speed);
  if (steps) {
    setStatus(w, b, 'ok');
    return setPlan(w, c, 'reap', steps);
  }
  const yearTick = w.tick % (TICKS_PER_SEASON * 4);
  if (yearTick < SOW_UNTIL && localTemp(w, b.x, b.y) > 2) {
    const free = fieldTiles(w, b, (v) => v === 0).slice(0, 5);
    if (free.length) {
      setStatus(w, b, 'ok');
      return setPlan(w, c, 'sow', free.flatMap((i): Step[] => [
        { k: 'go', x: i % SIZE, y: Math.floor(i / SIZE) },
        { k: 'wait', t: 14 / speed },
        { k: 'sow', b: b.id, i },
      ]));
    }
  }
  setStatus(w, b, b.plots.some((v) => v > 0) ? 'ok' : 'season');
  return false;
}

function fieldTiles(w: World, b: Building, ok: (v: number) => boolean): number[] {
  const out: number[] = [];
  const W = BUILDINGS.field.w;
  for (let p = 0; p < b.plots.length; p++) {
    const i = idx(b.x + (p % W), b.y + Math.floor(p / W));
    if (ok(b.plots[p]) && !w.tileRsv.has(i)) out.push(i);
  }
  return out;
}

function reapSteps(w: World, c: Citizen, t: Town, b: Building, speed: number): Step[] | null {
  if (t.res[b.crop] >= storageCap(w, t) * 1.5) return null;
  const ripe = fieldTiles(w, b, (v) => v >= 100);
  if (!ripe.length) return null;
  let load = 0;
  const cap = carryCap(t) * 1.4;
  const steps: Step[] = [];
  for (const i of ripe) {
    load += plotYield(w, t, i);
    if (steps.length && load > cap) break;
    steps.push({ k: 'go', x: i % SIZE, y: Math.floor(i / SIZE) }, { k: 'wait', t: 16 / speed }, { k: 'reap', b: b.id, i });
  }
  if (w.regionAt(c.x, c.y) !== w.region[ripe[0]]) return null;
  steps.push({ k: 'store' }, { k: 'drop' });
  return steps;
}

// --- Общие работы: стройка, расчистка, помощь ---

function labor(w: World, c: Citizen, t: Town): boolean {
  const cap = carryCap(t);
  const store = storageCap(w, t);
  const reg = w.regionAt(c.x, c.y);
  const speed = workSpeed(t);
  const sites: { b: Building; s: number }[] = [];
  const done: Building[] = [];
  for (const b of w.buildingsOf(t.id)) {
    if (b.done) done.push(b);
    else sites.push({ b, s: (b.prio ? 0 : 1000) + b.id * 0.4 + dist(c.x, c.y, b.x, b.y) });
  }
  if (seasonOf(w.tick) === 2) {
    for (const b of done) {
      if (b.kind !== 'field' || b.plots.filter((v) => v >= 100).length < 6) continue;
      const steps = reapSteps(w, c, t, b, speed);
      if (steps) return setPlan(w, c, 'reap', steps);
    }
  }
  sites.sort((a, z) => a.s - z.s);
  for (const { b } of sites) {
    const job = siteJob(w, c, t, b, cap, reg, speed);
    if (job) return setPlan(w, c, job.goal, job.steps);
  }
  const marks = w.marks.get(t.id);
  if (marks?.size) {
    const steps = cutChain(w, c, [...marks], cap, reg, speed, false, (r) => t.res[r] < store);
    if (steps) return setPlan(w, c, steps.goal, steps.steps);
  }
  for (const b of done) {
    for (const r of Object.keys(b.out) as Res[]) {
      const ready = Math.floor((b.out[r] ?? 0) - (b.outRsv[r] ?? 0));
      // Мастера выносят готовое сами, полными ношами. Свободные помогают, если накопилось или на складе пусто
      if (ready < 1 || (b.staff.length && t.res[r] >= 1 && ready < cap * 1.5)) continue;
      if (t.res[r] >= store) continue;
      return setPlan(w, c, 'haul', [
        { k: 'door', b: b.id }, { k: 'pull', b: b.id, r, n: Math.min(ready, cap) }, { k: 'store' }, { k: 'drop' },
      ]);
    }
  }
  return false;
}

/** Срезать несколько ближайших клеток одного ресурса и отнести на склад. */
function cutChain(
  w: World, c: Citizen, tiles: number[], cap: number, reg: number, speed: number, rm: boolean, want: (r: Res) => boolean,
): { goal: Act; steps: Step[] } | null {
  const steps: Step[] = [];
  let res: Res | null = null;
  let load = 0;
  let px = c.x;
  let py = c.y;
  const picked = new Set<number>();
  while (load < cap) {
    let best = -1;
    let bd = Infinity;
    for (const i of tiles) {
      const o = w.obj[i];
      if (!o || picked.has(i) || w.tileRsv.has(i) || w.region[i] !== reg) continue;
      const r = RES_OF[o];
      if ((res && r !== res) || (!rm && (!want(r) || !isRipe(o, w.amt[i])))) continue;
      const d = dist(px, py, i % SIZE, Math.floor(i / SIZE));
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) break;
    res = RES_OF[w.obj[best]];
    const h = HAND[res];
    picked.add(best);
    px = best % SIZE;
    py = Math.floor(best / SIZE);
    const grown = isTree(w.obj[best]) ? Math.max(0.3, w.amt[best] / MATURE) : 1;
    steps.push({ k: 'go', x: px, y: py, near: true }, { k: 'wait', t: (h.ticks * grown) / speed }, { k: 'cut', i: best, rm });
    load += h.amount;
  }
  if (!res) return null;
  steps.push({ k: 'store' }, { k: 'drop' });
  return { goal: ACT_OF[res] ?? 'dig', steps };
}

function siteJob(
  w: World, c: Citizen, t: Town, b: Building, cap: number, reg: number, speed: number,
): { goal: Act; steps: Step[] } | null {
  const [dx, dy] = w.door(b);
  if (w.region[idx(dx, dy)] !== reg) return null;
  const def = BUILDINGS[b.kind];
  const tiles = w.footTiles(b);
  const blocked = tiles.filter((i) => w.obj[i]);
  if (blocked.length) {
    const job = cutChain(w, c, blocked, cap, reg, speed, true, () => true);
    if (job) return job;
  }
  let pending = false;
  for (const [r, n] of Object.entries(def.cost) as [Res, number][]) {
    const got = b.got[r] ?? 0;
    if (got < n) pending = true;
    const need = Math.min(n - got - (b.inc[r] ?? 0), cap, avail(t, r));
    if (need <= 0) continue;
    return {
      goal: 'haul',
      steps: [{ k: 'store' }, { k: 'take', r, n: need }, { k: 'door', b: b.id }, { k: 'give', b: b.id, r, n: need }],
    };
  }
  if (pending || blocked.length || b.crew >= Math.min(6, Math.ceil((def.w * def.h) / 2) + 1)) return null;
  const spot = w.rng.pick(tiles);
  return {
    goal: 'build',
    steps: [{ k: 'go', x: spot % SIZE, y: Math.floor(spot / SIZE) }, { k: 'wait', t: 40 }, { k: 'build', b: b.id, n: 40 }],
  };
}
