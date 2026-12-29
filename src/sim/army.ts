// Дружины: отряды жителей города. Маршируют ногами по общим маршрутам,
// дерутся за провинцию на месте, захват — когда оборона мертва три раунда подряд.
import { ADULT_AGE, seasonOf } from '../shared/config';
import { idx, walkable } from '../shared/placement';
import { FOODS } from '../shared/resources';
import { abort, setPlan } from './citizens';
import { razeBuilding, removeCitizen } from './towns';
import { provinceDefense, relOf, type Army, type Citizen, type Town, type World } from './world';

/** Раунд боя, шагов симуляции. */
const ROUND = 60;
/** Раундов без обороны нужно для захвата провинции. */
const CAPTURE_ROUNDS = 3;

const provOf = (w: World, x: number, y: number) => w.map.province[idx(Math.round(x), Math.round(y))];
const hallProvOf = (w: World, townId: number) => {
  const t = w.towns.get(townId);
  const hall = t && w.buildings.get(t.hall);
  return hall ? w.map.province[idx(hall.x + 2, hall.y + 2)] : -1;
};
const soldierStr = (c: Citizen) => (c.armyEquip ? 2 : 1);

/** Сила живых воинов дружины: голый воин — единица, со снаряжением — две. */
export function armyStrength(w: World, a: Army): number {
  let n = 0;
  for (const id of a.members) {
    const c = w.citizens.get(id);
    if (c && c.army === a.id && c.hp > 0) n += soldierStr(c);
  }
  return n;
}

/** Уводит жителя из дружины в обычную жизнь; инструмент возвращается на склад, если не погиб. */
function leaveArmy(w: World, t: Town, c: Citizen, gearBack: boolean) {
  if (c.armyEquip && gearBack) t.res.tools++;
  c.armyEquip = false;
  c.army = 0;
  abort(w, c);
  w.ch.people.add(c.id);
}

/** Снять жителя с работы, вернув его груз на общий склад. */
function releaseWork(w: World, t: Town, c: Citizen) {
  if (c.carry) {
    t.res[c.carry.r] += c.carry.n;
    c.carry = null;
  }
  const b = c.work ? w.buildings.get(c.work) : undefined;
  if (b) {
    const i = b.staff.indexOf(c.id);
    if (i >= 0) b.staff.splice(i, 1);
    w.touch(b);
  }
  c.work = 0;
}

/** Собрать дружину из взрослых жителей: сначала безработных, потом занятых. Снаряжение — инструменты со склада. */
export function formArmy(w: World, t: Town, n: number): string | null {
  if (!Number.isInteger(n) || n < 1 || n > 30) return 'Неверное число дружинников';
  const pool = [...w.citizensOf(t.id)]
    .filter((c) => !c.army && c.hp > 0 && w.age(c) >= ADULT_AGE)
    .sort((a, b) => (a.work ? 1 : 0) - (b.work ? 1 : 0) || a.id - b.id);
  if (pool.length < n) return `Взрослых только ${pool.length} — дружину не собрать`;
  const army: Army = { id: w.nextId++, town: t.id, members: [], target: -1, progress: 0, alerted: false, season: seasonOf(w.tick), tiles: [] };
  w.armies.set(army.id, army);
  const picked = pool.slice(0, n);
  for (const c of picked) {
    releaseWork(w, t, c);
    abort(w, c);
    c.army = army.id;
    c.armyEquip = t.res.tools > 0;
    if (c.armyEquip) t.res.tools--;
    army.members.push(c.id);
    w.ch.people.add(c.id);
  }
  const eq = picked.filter((c) => c.armyEquip).length;
  w.log(t, 'good', `Сформирована дружина: ${n} воинов${eq ? `, снаряжено ${eq}` : ' — без снаряжения, нужны инструменты'}`, w.buildings.get(t.hall));
  return null;
}

/** Распустить дружину: воины возвращаются к жизни, снаряжение — на склад. */
export function disbandArmy(w: World, t: Town, id: number): string | null {
  const a = w.armies.get(id);
  if (!a || a.town !== t.id) return 'Нет такой дружины';
  for (const mid of a.members) {
    const c = w.citizens.get(mid);
    if (c && c.army === a.id) leaveArmy(w, t, c, true);
  }
  w.armies.delete(a.id);
  w.log(t, 'info', `Дружина распущена: ${a.members.length} воинов вернулись к мирным делам`, w.buildings.get(t.hall));
  return null;
}

/** Клетки провинции, куда можно прийти ногами. */
function provTiles(w: World, prov: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < w.map.province.length; i++) {
    if (w.map.province[i] === prov && !w.bat[i] && walkable(w, i)) out.push(i);
  }
  return out;
}

/** Приказ дружине: -1 — домой в стойбище; своя провинция — оборона; чужая нейтральная — штурм. */
export function orderArmy(w: World, t: Town, id: number, prov: number): string | null {
  const a = w.armies.get(id);
  if (!a || a.town !== t.id) return 'Нет такой дружины';
  if (prov === -1) {
    a.target = -1;
    a.tiles = [];
    a.progress = 0;
    a.alerted = false;
    for (const mid of a.members) {
      const c = w.citizens.get(mid);
      if (c && c.army === a.id) abort(w, c);
    }
    w.log(t, 'info', 'Дружина возвращается домой', w.buildings.get(t.hall));
    return null;
  }
  const p = w.map.provinces[prov];
  if (!p) return 'Нет такой провинции';
  const owner = w.provOwner[prov];
  if (owner <= 0) return 'Свободную землю не штурмуют — её покупают за монеты';
  if (owner !== t.id) {
    const other = w.towns.get(owner);
    if (!other) return 'Нет такого города';
    const rel = relOf(t, owner);
    if (rel === 'truce') return 'Во время перемирия штурмовать нельзя';
    if (rel !== 'war') return `Сначала объявите войну городу ${other.name}`;
  }
  const hall = w.buildings.get(t.hall)!;
  if (w.regionAt(p.x, p.y) !== w.regionAt(...w.door(hall))) return 'Дружина не дойдёт: между вами вода, а кораблей нет';
  const tiles = provTiles(w, prov);
  if (!tiles.length) return 'В эту провинцию не пройти';
  a.target = prov;
  a.tiles = tiles;
  a.progress = 0;
  a.alerted = false;
  for (const mid of a.members) {
    const c = w.citizens.get(mid);
    if (c && c.army === a.id) abort(w, c);
  }
  w.log(t, 'info', owner === t.id ? `Дружина встала на оборону земли` : `Дружина идёт на штурм провинции`, p);
  return null;
}

/** Питание и жалованье дружины раз в сезон; голодная дружина разбегается. */
function upkeep(w: World, t: Town, a: Army) {
  const s = seasonOf(w.tick);
  if (a.season === s) return;
  a.season = s;
  const alive = a.members.filter((id) => w.citizens.get(id)?.army === a.id);
  if (!alive.length) return;
  let need = alive.length * 3;
  let got = 0;
  for (const f of FOODS) {
    const take = Math.min(t.res[f], need - got);
    if (take > 0) {
      t.res[f] -= take;
      got += take;
    }
    if (got >= need) break;
  }
  const pay = Math.min(t.gold, alive.length);
  t.gold -= pay;
  if (got < alive.length * 2) {
    const gone: string[] = [];
    for (const id of alive) {
      const c = w.citizens.get(id)!;
      if (w.rng.next() < 0.5) {
        leaveArmy(w, t, c, true);
        gone.push(c.name);
      }
    }
    if (gone.length) {
      a.members = a.members.filter((id) => w.citizens.get(id)?.army === a.id);
      w.log(t, 'bad', `Город не кормит дружину: ушли ${gone.length} ${gone.length === 1 ? 'воин' : 'воинов'}`, w.buildings.get(t.hall));
    }
  }
}

/** Один раунд боя за провинцию нападающей дружины. */
function resolve(w: World, a: Army) {
  const prov = a.target;
  const ownerId = w.provOwner[prov];
  const atkTown = w.towns.get(a.town);
  const defTown = w.towns.get(ownerId);
  if (!atkTown || !defTown || ownerId === a.town) return;
  const attackers = a.members
    .map((id) => w.citizens.get(id))
    .filter((c): c is Citizen => !!c && c.army === a.id && c.hp > 0 && provOf(w, c.x, c.y) === prov);
  if (!attackers.length) {
    a.progress = 0;
    return;
  }
  const atkStr = attackers.reduce((n, c) => n + soldierStr(c), 0);
  // Оборона: башни провинции плюс свои дружины, стоящие на ней
  let defStr = provinceDefense(w, prov);
  const defenders: Citizen[] = [];
  for (const d of w.armies.values()) {
    if (d.town !== ownerId || d.target !== prov) continue;
    for (const id of d.members) {
      const c = w.citizens.get(id);
      if (c && c.army === d.id && c.hp > 0 && provOf(w, c.x, c.y) === prov) {
        defenders.push(c);
        defStr += soldierStr(c);
      }
    }
  }
  // Стражники башен провинции тоже живые люди под ударом
  const towers = [...w.buildings.values()].filter((b) => b.kind === 'tower' && b.done && w.map.province[idx(b.x, b.y)] === prov);
  for (const b of towers) {
    for (const id of b.staff) {
      const c = w.citizens.get(id);
      if (c && c.hp > 0 && provOf(w, c.x, c.y) === prov && !defenders.includes(c)) defenders.push(c);
    }
  }
  if (!a.alerted) {
    a.alerted = true;
    w.log(defTown, 'bad', `Отряды города ${atkTown.name} штурмуют вашу провинцию!`, w.map.provinces[prov]);
    w.log(atkTown, 'info', `Дружина штурмует провинцию города ${defTown.name}`, w.map.provinces[prov]);
  }
  if (defStr <= 0) {
    a.progress++;
    if (a.progress >= CAPTURE_ROUNDS) capture(w, a, prov, defTown);
    return;
  }
  a.progress = 0;
  // Живой обороны нет: штурмующие бьют по самим башням, пока те не рухнут
  if (!defenders.length) {
    for (const b of towers) {
      b.hp -= atkStr;
      if (b.hp <= 0) {
        defTown.res.tools += b.equip;
        w.log(defTown, 'bad', `Сторожевая башня разрушена штурмом города ${atkTown.name}`, b);
        razeBuilding(w, b);
      }
    }
    return;
  }
  const total = atkStr + defStr;
  for (const c of attackers) if (w.rng.next() < (defStr / total) * 0.4) c.hp = -50;
  for (const c of defenders) if (w.rng.next() < (atkStr / total) * 0.25) c.hp = -50;
}

/** Провинция захвачена: постройки снесены, владелец сменился, репутация штурмовавшего пала. */
function capture(w: World, a: Army, prov: number, defTown: Town) {
  const atkTown = w.towns.get(a.town)!;
  // Флаг столицы — до сноса построек: с ратушей спрашивать уже некого
  const isHall = prov === hallProvOf(w, defTown.id);
  for (const b of [...w.buildings.values()]) {
    if (b.town !== defTown.id || w.map.province[idx(b.x, b.y)] !== prov) continue;
    if (b.kind === 'tower') defTown.res.tools += b.equip;
    razeBuilding(w, b);
  }
  w.provOwner[prov] = atkTown.id;
  atkTown.claimed++;
  atkTown.rep -= 6;
  w.ch.provinces = true;
  a.progress = 0;
  // Чужие дружины, державшие эту землю, отступают домой
  for (const d of w.armies.values()) {
    if (d.town === defTown.id && d.target === prov) {
      d.target = -1;
      d.tiles = [];
      for (const mid of d.members) {
        const c = w.citizens.get(mid);
        if (c && c.army === d.id) abort(w, c);
      }
    }
  }
  w.log(atkTown, 'good', `Дружина захватила провинцию города ${defTown.name}`, w.map.provinces[prov]);
  w.log(defTown, 'bad', `Город ${atkTown.name} захватил вашу провинцию`, w.map.provinces[prov]);
  // Столичная провинция — не просто земля: с ратушей пал и сам город
  if (isHall) destroyTown(w, defTown);
}

/** Город уничтожен войной: здания снесены, жители погибли, дружины распались, земля стала свободной. */
export function destroyTown(w: World, t: Town) {
  for (const b of [...w.buildingsOf(t.id)]) razeBuilding(w, b);
  for (const c of [...w.citizensOf(t.id)]) removeCitizen(w, c);
  for (const a of [...w.armies.values()]) if (a.town === t.id) w.armies.delete(a.id);
  for (const o of w.towns.values()) {
    if (o.id === t.id) continue;
    delete o.rel[t.id];
    delete o.truceUntil[t.id];
    o.offers = o.offers.filter((x) => x.from !== t.id && x.to !== t.id);
  }
  for (let i = 0; i < w.provOwner.length; i++) if (w.provOwner[i] === t.id) w.provOwner[i] = 0;
  w.towns.delete(t.id);
  w.ch.provinces = true;
}

/** Шаг всех дружин: чистка списков, снабжение, походные планы и бои. */
export function armyStep(w: World) {
  for (const a of [...w.armies.values()]) {
    a.members = a.members.filter((id) => w.citizens.get(id)?.army === a.id);
    const t = w.towns.get(a.town);
    if (!t || !a.members.length) {
      w.armies.delete(a.id);
      continue;
    }
    upkeep(w, t, a);
    if (a.target < 0) continue;
    if (a.target >= 0 && !a.tiles.length) a.tiles = provTiles(w, a.target);
    for (let i = 0; i < a.members.length; i++) {
      const c = w.citizens.get(a.members[i]);
      if (!c || c.plan.length || c.path) continue;
      if (provOf(w, c.x, c.y) === a.target) {
        setPlan(w, c, 'guard', [{ k: 'wait', t: 120 }]);
      } else if (a.tiles.length) {
        const tile = a.tiles[(i * 37 + a.id * 11) % a.tiles.length];
        setPlan(w, c, 'march', [
          { k: 'go', x: tile % w.map.size, y: Math.floor(tile / w.map.size) },
          { k: 'wait', t: 40 },
        ]);
      }
    }
  }
  if (w.tick % ROUND === 0) {
    for (const a of [...w.armies.values()]) {
      if (a.target >= 0 && w.provOwner[a.target] !== a.town) resolve(w, a);
    }
  }
}
