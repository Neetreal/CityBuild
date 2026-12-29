// Хозяйство города и природа: сезоны, налоги, жильё, наука, рост населения.
import {
  ADULT_AGE, AGE_PER_YEAR, COLD_AT, SEASONS, SIZE, TICKS_PER_SEASON, TICKS_PER_YEAR, seasonOf, setSize, temperature, yearOf,
} from '../shared/config';
import { BUILDINGS, HOUSE_LEVELS, MATURE, Obj, isTree } from '../shared/buildings';
import { idx, inside, placementError, walkable } from '../shared/placement';
import { QUESTS, TITLES } from '../shared/quests';
import { FOODS, RES, type Res } from '../shared/resources';
import { TECH } from '../shared/tech';
import { plural } from '../shared/text';
import { Terrain } from '../shared/worldgen';
import { abort, abortFor, act, localTemp, plotYield, setPlan } from './citizens';
import { armyStep } from './army';
import { FEMALE, MALE } from './names';
import {
  add, avail, bedsOf, foodTotal, newBuilding, newTown, relOf, setRel,
  type Building, type Citizen, type Town, type World,
} from './world';

// --- Основной шаг симуляции ---

export function step(w: World) {
  setSize(w.map.size);
  w.tick++;
  const t = w.tick;
  if (t % TICKS_PER_SEASON === 0) season(w);
  nature(w);
  for (const b of w.buildings.values()) {
    if ((t + b.id) % 20 !== 0 || !b.done) continue;
    if (b.kind === 'house') heatHouse(w, b);
    else if (b.kind === 'field') growField(w, b);
  }
  for (const c of w.citizens.values()) {
    if ((t + c.id) % 20 === 0 && !needs(w, c)) continue;
    if (c.wake <= t) act(w, c);
  }
  for (const town of w.towns.values()) if ((t + town.id) % 10 === 0) manage(w, town);
  armyStep(w);
}

// --- Основание города и здания ---

export function foundTown(w: World, name: string, color: string, x: number, y: number, r: number, nearby?: readonly number[]): Town | string {
  setSize(w.map.size);
  const err = placementError(w, 'townhall', x, y, r, 0, 0, nearby);
  if (err) return err;
  // Номер города хранится в байтовой карте пометок, поэтому у городов свой счётчик
  const t = newTown(w.towns.size + 1, name, color, w.tick);
  w.towns.set(t.id, t);
  const hall = newBuilding(w.nextId++, 'townhall', t.id, x, y, r);
  hall.done = true;
  t.hall = hall.id;
  putBuilding(w, hall);
  w.navVersion++;
  for (const i of w.footTiles(hall)) if (w.obj[i]) w.setObj(i, 0, 0);

  // Земля под ратушей и ближайшие соседи: всего три провинции
  const mine = new Set(w.footTiles(hall).map((i) => w.map.province[i]));
  const near = [...mine]
    .flatMap((p) => w.map.provinces[p].near)
    .filter((p) => !mine.has(p) && !w.provOwner[p] && w.map.provinces[p].land >= 40)
    .sort((a, b) => {
      const d = (p: number) => (w.map.provinces[p].x - x) ** 2 + (w.map.provinces[p].y - y) ** 2;
      return d(a) - d(b);
    });
  for (const p of near) {
    if (mine.size >= 3) break;
    mine.add(p);
  }
  for (const p of mine) w.provOwner[p] = t.id;
  w.ch.provinces = true;

  t.gold = 300;
  Object.assign(t.res, { wood: 120, stone: 40, berries: 90, tools: 16 });
  for (let k = 0; k < 10; k++) {
    const c = spawn(w, t, k % 2 === 0, k < 8 ? w.rng.range(17, 32) : w.rng.range(3, 9));
    const [sx, sy] = spotNear(w, hall, 6);
    c.x = sx;
    c.y = sy;
  }
  w.log(0, 'good', `Основан город ${name}`, hall);
  return t;
}

function putBuilding(w: World, b: Building) {
  w.buildings.set(b.id, b);
  for (const i of w.footTiles(b)) w.bat[i] = b.id;
  w.touch(b);
  w.ch.urgent = true;
}

export function startBuilding(w: World, t: Town, kind: Building['kind'], x: number, y: number, r: number): Building {
  const b = newBuilding(w.nextId++, kind, t.id, x, y, r);
  putBuilding(w, b);
  for (const i of w.footTiles(b)) w.setMark(i, 0);
  return b;
}

export function finishBuilding(w: World, b: Building) {
  if (b.done) return;
  const def = BUILDINGS[b.kind];
  b.done = true;
  b.work = def.work;
  w.touch(b);
  w.ch.urgent = true;
  if (b.kind === 'house' || b.kind === 'garden') refreshCharm(w, b.town);
  if (def.cap) w.navVersion++;
  w.log(b.town, 'build', `Построено: ${def.name.toLowerCase()}`, b);
}

/** Здание переезжает: клетки освобождаются и занимаются заново; работники и жильцы остаются при своих местах. */
export function moveBuilding(w: World, b: Building, x: number, y: number, r: number) {
  for (const i of w.footTiles(b)) w.bat[i] = 0;
  b.x = x;
  b.y = y;
  b.rot = r;
  for (const i of w.footTiles(b)) w.bat[i] = b.id;
  if (b.kind === 'house' || b.kind === 'garden') refreshCharm(w, b.town);
  if (BUILDINGS[b.kind].cap) w.navVersion++;
  w.touch(b);
}

export function razeBuilding(w: World, b: Building) {
  const t = w.towns.get(b.town)!;
  abortFor(w, b.id);
  for (const id of b.staff) release(w, id, 'work');
  for (const id of b.folk) release(w, id, 'home');
  // Из готового здания возвращается половина материалов, из стройки — всё привезённое
  if (b.done) for (const [r, n] of Object.entries(BUILDINGS[b.kind].cost)) t.res[r as Res] += Math.floor(n / 2);
  else for (const [r, n] of Object.entries(b.got)) t.res[r as Res] += n;
  for (const buf of [b.in, b.out]) for (const [r, n] of Object.entries(buf)) t.res[r as Res] += Math.floor(n);
  for (const i of w.footTiles(b)) w.bat[i] = 0;
  w.buildings.delete(b.id);
  w.ch.buildings.delete(b.id);
  w.ch.goneB.push(b.id);
  w.ch.urgent = true;
  if (b.kind === 'garden') refreshCharm(w, b.town);
  if (BUILDINGS[b.kind].cap) w.navVersion++;
}

function release(w: World, id: number, what: 'work' | 'home') {
  const c = w.citizens.get(id);
  if (!c) return;
  c[what] = 0;
  w.ch.people.add(id);
}

function refreshCharm(w: World, town: number) {
  const gardens = [...w.buildingsOf(town)].filter((b) => b.kind === 'garden' && b.done);
  for (const h of w.buildingsOf(town)) {
    if (h.kind !== 'house') continue;
    const near = gardens.filter((g) => Math.hypot(g.x - h.x, g.y - h.y) <= BUILDINGS.garden.radius!).length;
    const charm = Math.min(25, near * 13);
    if (charm !== h.charm) {
      h.charm = charm;
      w.touch(h);
    }
  }
}

// --- Жители ---

function spawn(w: World, t: Town, female: boolean, age: number): Citizen {
  const c: Citizen = {
    id: w.nextId++, town: t.id, name: w.rng.pick(female ? FEMALE : MALE), female,
    born: Math.round(w.tick - (age / AGE_PER_YEAR) * TICKS_PER_YEAR), span: w.rng.range(58, 82),
    home: 0, work: 0, x: 0, y: 0, path: null, plan: [], goal: 'idle', carry: null,
    wake: w.tick + 1 + w.rng.int(10),
    sat: w.rng.range(70, 100), heat: 100, rest: w.rng.range(60, 100), fun: w.rng.range(60, 90), hp: 100, in: 0, army: 0, armyEquip: false,
  };
  w.citizens.set(c.id, c);
  w.ch.people.add(c.id);
  return c;
}

function spotNear(w: World, b: Building, r: number): [number, number] {
  const [dx, dy] = w.door(b);
  for (let k = 0; k < 40; k++) {
    const x = dx + w.rng.int(r * 2 + 1) - r;
    const y = dy + w.rng.int(r * 2 + 1) - r;
    if (inside(x, y) && walkable(w, idx(x, y)) && !w.bat[idx(x, y)] && w.regionAt(x, y) === w.regionAt(dx, dy)) return [x, y];
  }
  return [dx, dy];
}

export function removeCitizen(w: World, c: Citizen) {
  abort(w, c);
  for (const key of ['work', 'home'] as const) {
    const b = c[key] ? w.buildings.get(c[key]) : undefined;
    if (!b) continue;
    const list = key === 'work' ? b.staff : b.folk;
    const k = list.indexOf(c.id);
    if (k >= 0) list.splice(k, 1);
    w.touch(b);
  }
  w.citizens.delete(c.id);
  w.ch.people.delete(c.id);
  w.ch.goneC.push(c.id);
}

/** Потребности. false — житель умер. */
function needs(w: World, c: Citizen): boolean {
  const child = w.age(c) < ADULT_AGE;
  // Дружинник в лагере: еда и отдых — из походных запасов города (см. sim/army), голодом не мучается
  if (c.army) {
    c.sat = Math.max(c.sat, 60);
    c.rest = Math.max(c.rest, 60);
  } else {
    c.sat = Math.max(0, c.sat - (child ? 0.8 : 1.5));
    c.rest = Math.max(0, c.rest - (child ? 0.4 : 1.05));
    c.fun = Math.max(20, c.fun - 0.5);
  }
  const at = c.in ? w.buildings.get(c.in) : undefined;
  const T = localTemp(w, c.x, c.y);
  if (T >= COLD_AT) c.heat = Math.min(100, c.heat + 6);
  else if (at?.kind === 'house') c.heat = at.warm ? Math.min(100, c.heat + 14) : Math.max(0, c.heat - (COLD_AT - T) * 0.05);
  else if (at?.kind === 'townhall') c.heat = Math.min(75, Math.max(c.heat, c.heat + 9));
  else if (!at) c.heat = Math.max(0, c.heat - (COLD_AT - T) * 0.13);

  // У лагеря дружины всегда есть костёр и еда из обоза: боец не мёрзнет и не голодает
  if (c.army) c.heat = Math.max(c.heat, 55);

  const town = w.towns.get(c.town)!;
  // Проголодался посреди долгого дела: бросает его и идёт есть. Без этого рыбалка
  // или дальняя доставка доводят его до нуля, хотя в складе еда есть
  if (!c.army && c.sat < 40 && c.goal !== 'eat' && FOODS.some((f) => town.res[f] >= 1)) abort(w, c);

  if (c.sat <= 0) c.hp -= 2.2;
  if (c.heat <= 0) c.hp -= 3;
  if (c.sat > 15 && c.heat > 15) c.hp = Math.min(100, c.hp + 1);
  if (c.hp <= 0) {
    if (c.army) w.log(town, 'bad', `${c.name} ${c.female ? 'погибла' : 'погиб'} в бою`, c);
    else {
      const cause = c.sat <= 0 ? 'от голода' : 'от холода';
      w.log(town, 'bad', `${c.name} ${c.female ? 'умерла' : 'умер'} ${cause}`, c);
    }
    removeCitizen(w, c);
    return false;
  }
  if (w.age(c) > c.span) {
    const age = Math.floor(w.age(c));
    w.log(town, 'info', `${c.name} мирно ${c.female ? 'ушла' : 'ушёл'} в ${age} ${plural(age, 'год', 'года', 'лет')}`, c);
    removeCitizen(w, c);
    return false;
  }
  return true;
}

const VARIETY = [0, 35, 65, 85, 100, 100];

export function happyOf(t: Town, c: Citizen, home: Building | undefined) {
  const food = c.sat * 0.5 + VARIETY[t.variety] * 0.5;
  const house = home ? Math.min(100, HOUSE_LEVELS[home.lvl - 1].comfort + home.charm) : 0;
  return { food, home: house, heat: c.heat, fun: c.fun, all: food * 0.35 + house * 0.25 + c.heat * 0.15 + c.fun * 0.25 };
}

/** Если очков науки хватает — технология изучена сразу, не дожидаясь следующего тика (важно на паузе). */
export function finishResearch(w: World, t: Town) {
  if (!t.research || t.sci < TECH[t.research].cost) return;
  t.sci -= TECH[t.research].cost;
  t.techs.push(t.research);
  w.log(t, 'good', `Изучено: ${TECH[t.research].name.toLowerCase()}`);
  t.research = null;
}

// --- Управление городом раз в секунду ---

/** Истекшие предложения гаснут молча; истекшее перемирие возвращает обе стороны к нейтралитету. */
function expireDiplomacy(w: World, t: Town) {
  t.offers = t.offers.filter((o) => o.until > w.tick);
  for (const [id, until] of Object.entries(t.truceUntil) as [string, number][]) {
    if (until > w.tick) continue;
    delete t.truceUntil[Number(id)];
    const other = w.towns.get(Number(id));
    if (!other || relOf(t, other.id) !== 'truce') continue;
    setRel(t, other, 'neutral');
    w.log(t, 'info', `Перемирие с городом ${other.name} закончилось`, w.buildings.get(other.hall));
    w.log(other, 'info', `Перемирие с городом ${t.name} закончилось`, w.buildings.get(t.hall));
  }
}

function manage(w: World, t: Town) {
  expireDiplomacy(w, t);
  const people = [...w.citizensOf(t.id)];
  const adults = people.filter((c) => w.age(c) >= ADULT_AGE);
  assignHomes(w, t, people);
  if (t.toolDebt) handOutTools(t);
  assignJobs(w, t, adults);
  // Стражу башен снаряжают инструментами со склада; ушедшую смену разоружают обратно
  for (const b of w.buildingsOf(t.id)) {
    if (b.kind !== 'tower' || !b.done) continue;
    const g = Math.min(b.staff.length, b.want);
    if (b.equip > g) {
      t.res.tools += b.equip - g;
      b.equip = g;
      w.touch(b);
    }
    while (b.equip < g && t.res.tools > 0) {
      t.res.tools--;
      b.equip++;
      w.touch(b);
    }
  }

  t.variety = FOODS.filter((f) => t.res[f] >= Math.max(5, people.length * 0.4)).length;
  const sum = { food: 0, home: 0, heat: 0, fun: 0, all: 0 };
  for (const c of people) {
    const h = happyOf(t, c, c.home ? w.buildings.get(c.home) : undefined);
    for (const k of ['food', 'home', 'heat', 'fun', 'all'] as const) sum[k] += h[k] / people.length;
  }
  t.happy = sum.all;
  t.parts = { food: sum.food, home: sum.home, heat: sum.heat, fun: sum.fun };

  t.sci += (adults.length * 2 * 10) / TICKS_PER_SEASON;
  finishResearch(w, t);

  const q = QUESTS[t.quest];
  if (q && questProgress(w, t) >= q.goal) {
    t.gold += q.gold;
    t.quest++;
    w.log(t, 'good', `Цель достигнута: ${q.title.toLowerCase()}. Награда ${q.gold} монет`);
  }

  const rank = TITLES.filter(([n]) => people.length >= n).length - 1;
  if (rank > t.rank) {
    t.rank = rank;
    w.log(t, 'good', `${t.name} теперь ${TITLES[rank][1].toLowerCase()}`);
  }

  if (people.length && foodTotal(t) < people.length) w.warn(t, 'food', 'Еда почти кончилась');
  else if (people.length && foodTotal(t) < people.length * 2.1) w.warn(t, 'lowfood', 'Еды осталось на полсезона');
  if (people.filter((c) => c.sat <= 0).length > people.length * 0.1)
    w.warn(t, 'hunger', foodTotal(t) >= people.length * 2.1 ? 'Жители голодают, хотя еда в складе есть' : 'Жители голодают');
}

export function questProgress(w: World, t: Town): number {
  const q = QUESTS[t.quest];
  if (!q) return 0;
  const count = (f: (b: Building) => boolean) => [...w.buildingsOf(t.id)].filter((b) => b.done && f(b)).length;
  const total = (r: Res) => t.madeTotal[r] ?? 0;
  switch (q.id) {
    case 'food': return count((b) => b.kind === 'gatherer' || b.kind === 'fisher' || b.kind === 'hunter');
    case 'wood': return count((b) => b.kind === 'lumberjack');
    case 'homes': return count((b) => b.kind === 'house');
    case 'stock': return Math.floor(t.res.wood);
    case 'tech': return t.techs.length;
    case 'claim': return t.claimed;
    case 'harvest': return total('turnip') + total('wheat');
    case 'variety': return FOODS.filter((f) => t.res[f] >= 10).length;
    case 'trade': return t.tradedTotal;
    case 'lvl2': return count((b) => b.kind === 'house' && b.lvl >= 2);
    case 'lvl3': return count((b) => b.kind === 'house' && b.lvl >= 3);
    case 'bread': return total('bread');
    case 'tools': return total('tools');
    default: return [...w.citizensOf(t.id)].length; // pop15, pop30, …
  }
}

function assignHomes(w: World, t: Town, people: Citizen[]) {
  const homeless = people.filter((c) => !c.home);
  if (!homeless.length) return;
  const open = [...w.buildingsOf(t.id)].filter((b) => bedsOf(b) > b.folk.length);
  for (const c of homeless) {
    if (!open.length) return;
    const work = c.work ? w.buildings.get(c.work) : undefined;
    const from = work ?? c;
    open.sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y));
    const h = open[0];
    c.home = h.id;
    h.folk.push(c.id);
    w.ch.people.add(c.id);
    w.touch(h);
    if (h.folk.length >= bedsOf(h)) open.shift();
  }
}

function assignJobs(w: World, t: Town, adults: Citizen[]) {
  const open: Building[] = [];
  for (const b of w.buildingsOf(t.id)) {
    if (!b.done || !BUILDINGS[b.kind].jobs) continue;
    while (b.staff.length > b.want) {
      const id = b.staff.pop()!;
      release(w, id, 'work');
      const c = w.citizens.get(id);
      if (c) abort(w, c);
      w.touch(b);
    }
    if (b.staff.length < b.want) open.push(b);
    const idle = b.staff.length === 0;
    if (idle !== (b.status === 'nostaff')) {
      b.status = idle ? 'nostaff' : 'ok';
      w.touch(b);
    }
  }
  const free = adults.filter((c) => !c.work && !c.army);
  let spare = free.length - t.minFree;
  const rank = (b: Building) => (b.prio ? 100 : 0) + BUILDINGS[b.kind].prio;
  while (spare > 0 && open.length) {
    open.sort((a, b) => rank(b) - rank(a) || a.staff.length / a.want - b.staff.length / b.want || a.id - b.id);
    const b = open[0];
    let best = 0;
    for (let k = 1; k < free.length; k++) {
      const d = (c: Citizen) => Math.hypot(c.x - b.x, c.y - b.y);
      if (d(free[k]) < d(free[best])) best = k;
    }
    const c = free.splice(best, 1)[0];
    c.work = b.id;
    b.staff.push(c.id);
    w.ch.people.add(c.id);
    w.touch(b);
    spare--;
    if (b.staff.length >= b.want) open.shift();
  }
}

// --- Сезоны ---

function season(w: World) {
  const s = seasonOf(w.tick);
  w.log(0, 'info', s === 0 ? `Наступила весна. Год ${yearOf(w.tick)}` : `Наступил${['а', 'о', 'а', 'а'][s]} ${SEASONS[s].toLowerCase()}`);
  for (const t of w.towns.values()) {
    if (s === 0) {
      t.madePrev = t.made;
      t.usedPrev = t.used;
      t.made = {};
      t.used = {};
      for (const b of w.buildingsOf(t.id)) {
        b.madePrev = b.made;
        b.made = {};
        w.touch(b);
      }
    }
    t.traded = 0;
    taxes(w, t);
    wearTools(w, t);
    if (s === 3) freezeFields(w, t);
    upgradeHouses(w, t);
    grow(w, t, s);
    if (s === 2) winterAhead(w, t);
  }
  for (const r of RES) w.market[r] += (1 - w.market[r]) * 0.35;
}

/** Осенью ещё есть время запастись. За зиму дом сжигает около 10 поленьев, житель съедает около 5 единиц еды. */
function winterAhead(w: World, t: Town) {
  const homes = [...w.buildingsOf(t.id)].filter((b) => b.kind === 'house' && b.done && b.folk.length).length;
  let food = foodTotal(t);
  for (const b of w.buildingsOf(t.id)) {
    if (b.kind !== 'field' || b.crop !== 'turnip') continue;
    // Репа, которую ещё предстоит убрать
    w.footTiles(b).forEach((i, k) => (food += b.plots[k] ? plotYield(w, t, i) : 0));
  }
  const lack = [
    { name: 'еды', need: [...w.citizensOf(t.id)].length * 5, have: Math.floor(food) },
    { name: 'дров', need: homes * 10, have: Math.floor(t.res.wood + t.res.coal * 2) },
  ].filter((q) => q.have < q.need);
  if (!lack.length) return;
  w.log(t, 'bad', `На зиму нужно около ${lack.map((q) => `${q.need} ${q.name}`).join(' и ')}, а есть ${lack.map((q) => q.have).join(' и ')}`);
}

function taxes(w: World, t: Town) {
  let tax = 0;
  let upkeep = 0;
  for (const b of w.buildingsOf(t.id)) {
    if (!b.done) continue;
    upkeep += BUILDINGS[b.kind].upkeep ?? 0;
    if (b.kind !== 'house') continue;
    const adults = b.folk.filter((id) => w.age(w.citizens.get(id)!) >= ADULT_AGE).length;
    tax += adults * HOUSE_LEVELS[b.lvl - 1].tax;
  }
  t.income = Math.round(tax * (0.6 + (0.5 * t.happy) / 100) - upkeep);
  t.gold = Math.max(0, t.gold + t.income);
}

function wearTools(w: World, t: Town) {
  const workers = [...w.citizensOf(t.id)].filter((c) => c.work).length;
  const was = t.toolCover;
  t.toolNeed = t.toolDebt = Math.floor(workers * 0.12 + w.rng.next());
  handOutTools(t);
  if (was === 1 && t.toolCover < 1) w.log(t, 'bad', 'Инструменты кончились: работа идёт медленнее');
}

/** Меняет изношенные инструменты на новые, как только те появляются на складе. */
function handOutTools(t: Town) {
  const take = Math.min(t.toolDebt, Math.floor(avail(t, 'tools')));
  t.res.tools -= take;
  t.toolDebt -= take;
  if (take) add(t.used, 'tools', take);
  t.toolCover = t.toolNeed ? 1 - t.toolDebt / t.toolNeed : 1;
}

function freezeFields(w: World, t: Town) {
  let lost = 0;
  for (const b of w.buildingsOf(t.id)) {
    if (b.kind !== 'field') continue;
    lost += b.plots.filter((v) => v >= 100).length;
    b.plots.fill(0);
    w.touch(b);
  }
  if (lost > 5) w.log(t, 'bad', `Мороз погубил неубранный урожай: ${lost} ${plural(lost, 'грядка', 'грядки', 'грядок')}`);
}

function upgradeHouses(w: World, t: Town) {
  const houses = [...w.buildingsOf(t.id)].filter((b) => b.kind === 'house' && b.done);
  let left = Math.max(2, Math.floor(houses.length / 4));
  const spend = (r: Res, n: number) => {
    if (avail(t, r) < n) return false;
    t.res[r] -= n;
    add(t.used, r, n);
    return true;
  };
  for (const b of houses) {
    const lvl = b.lvl;
    if (lvl === 1) {
      if (left > 0 && t.techs.includes('pottery') && b.folk.length >= 3 && t.happy >= 48 && spend('pottery', 2)) b.lvl = 2;
    } else {
      const ok = spend('pottery', 1) && (lvl < 3 || spend('ale', 1));
      b.lack = ok ? 0 : b.lack + 1;
      if (b.lack >= 2) {
        b.lvl--;
        b.lack = 0;
        w.log(t, 'bad', `Дом обеднел: не хватает ${lvl === 3 ? 'керамики или эля' : 'керамики'}`, b);
        for (const id of b.folk.splice(bedsOf(b))) release(w, id, 'home');
      } else if (ok && lvl === 2 && left > 0 && t.techs.includes('architecture') && t.happy >= 55 && spend('ale', 2)) b.lvl = 3;
    }
    if (b.lvl > lvl) {
      left--;
      w.log(t, 'good', `Дом вырос до ${b.lvl}-го уровня`, b);
    }
    if (b.lvl !== lvl) w.touch(b);
  }
}

function grow(w: World, t: Town, s: number) {
  const people = [...w.citizensOf(t.id)];
  const houses = [...w.buildingsOf(t.id)].filter((b) => b.kind === 'house' && b.done);
  if (!people.length) return;
  const fed = foodTotal(t) >= people.length * 3;

  if (fed && t.happy >= 40) {
    for (const h of houses) {
      for (const id of [...h.folk]) {
        const c = w.citizens.get(id)!;
        const a = w.age(c);
        if (!c.female || a < 18 || a > 42 || h.folk.length >= bedsOf(h) || !w.rng.chance((0.14 * t.happy) / 60)) continue;
        const kid = spawn(w, t, w.rng.chance(0.5), 0);
        [kid.x, kid.y] = w.door(h);
        kid.home = h.id;
        h.folk.push(kid.id);
        w.touch(h);
        w.log(t, 'good', `${kid.female ? 'Родилась' : 'Родился'} ${kid.name}`, h);
      }
    }
  }

  const beds = houses.reduce((n, h) => n + bedsOf(h) - h.folk.length, 0) - people.filter((c) => !c.home).length;
  if (s !== 3 && beds > 0 && fed && t.happy >= 45) {
    const n = Math.min(beds, 8, 2 + Math.floor((people.length * 0.1 * t.happy) / 60));
    const hall = w.buildings.get(t.hall)!;
    const [x, y] = spotNear(w, hall, 22);
    for (let k = 0; k < n; k++) {
      const c = spawn(w, t, w.rng.chance(0.5), w.rng.range(16, 30));
      c.x = x;
      c.y = y;
      setPlan(w, c, 'arrive', [{ k: 'door', b: hall.id }]);
    }
    w.log(t, 'good', n === 1 ? 'В город пришёл переселенец' : `В город пришли переселенцы: ${n}`, { x, y });
  } else if (s !== 3 && beds > 0 && !fed) {
    w.warn(t, 'nofood', 'Переселенцы обходят город стороной: мало еды');
  }

  if (t.happy < 22 && people.length > 6) {
    const gone = people.filter((c) => c.home === people[0].home).slice(0, 3);
    for (const c of gone) removeCitizen(w, c);
    w.log(t, 'bad', `Город покинули недовольные жители: ${gone.length}`);
  }
}

// --- Природа ---

function nature(w: World) {
  const s = seasonOf(w.tick);
  if (s === 3) return;
  const slice = Math.ceil((SIZE * SIZE) / 200);
  const start = (w.tick % 200) * slice;
  for (let i = start; i < Math.min(start + slice, SIZE * SIZE); i++) {
    const o = w.obj[i];
    if (!o) continue;
    if (isTree(o)) {
      if (w.amt[i] < MATURE) {
        const stage = Math.floor(w.amt[i] / 20);
        w.amt[i] = Math.min(MATURE, w.amt[i] + 5);
        if (Math.floor(w.amt[i] / 20) !== stage) w.ch.tiles.add(i);
      } else if (s < 2 && w.rng.chance(0.0025)) {
        sprout(w, i, o);
      }
    } else if (o === Obj.bush && w.amt[i] < MATURE) {
      w.amt[i] = Math.min(MATURE, w.amt[i] + 20);
      if (w.amt[i] >= MATURE) w.ch.tiles.add(i);
    }
  }
}

function sprout(w: World, from: number, kind: number) {
  const x = (from % SIZE) + w.rng.int(5) - 2;
  const y = Math.floor(from / SIZE) + w.rng.int(5) - 2;
  if (x < 2 || y < 2 || x > SIZE - 3 || y > SIZE - 3) return;
  const i = idx(x, y);
  if (w.obj[i] || w.map.terrain[i] !== Terrain.grass) return;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const j = idx(x + dx, y + dy);
      if (w.bat[j] || w.road[j]) return;
    }
  }
  w.setObj(i, kind, 5);
}

function growField(w: World, b: Building) {
  if (temperature(w.tick) < 4) return;
  let changed = false;
  for (let p = 0; p < b.plots.length; p++) {
    const v = b.plots[p];
    if (v <= 0 || v >= 100) continue;
    b.plots[p] = Math.min(100, v + 1.25 * (0.9 + ((p * 7) % 10) * 0.02));
    if (Math.floor(v / 25) !== Math.floor(b.plots[p] / 25)) changed = true;
  }
  if (changed) w.touch(b);
}

function heatHouse(w: World, b: Building) {
  const T = localTemp(w, b.x, b.y);
  let warm = true;
  if (T < COLD_AT && b.folk.length) {
    const t = w.towns.get(b.town)!;
    b.fuel -= 20 * Math.min(1.4, Math.max(0.2, (COLD_AT - T) / 19));
    while (b.fuel <= 0) {
      const coal = avail(t, 'coal');
      const wood = avail(t, 'wood');
      const r: Res | null = coal >= 1 && coal >= wood ? 'coal' : wood >= 1 ? 'wood' : null;
      if (!r) break;
      t.res[r] -= 1;
      add(t.used, r, 1);
      b.fuel += r === 'coal' ? 180 : 90;
    }
    warm = b.fuel > 0;
    if (!warm) w.warn(t, 'cold', 'Дома стынут: нет ни дров, ни угля', b);
  }
  if (warm !== b.warm) {
    b.warm = warm;
    w.touch(b);
  }
}
