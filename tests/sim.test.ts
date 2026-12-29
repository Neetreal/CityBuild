import { describe, expect, it } from 'vitest';
import { BUILDINGS, MOVE_COST, footprint, type Kind } from '../src/shared/buildings';
import { claimError, idx, placementError, roadError } from '../src/shared/placement';
import type { Command } from '../src/shared/protocol';
import { RES, type Res } from '../src/shared/resources';
import { run } from '../src/sim/commands';
import { load, save } from '../src/sim/save';
import { step } from '../src/sim/towns';
import { bedsOf, foodTotal, provinceDefense, relOf, towerDefense, townDefense, type Town } from '../src/sim/world';
import { Bot, World, settle } from './bot';

const YEAR = 4800;

function spotFor(w: World, t: Town, kind: Kind): [number, number] {
  const hall = w.buildings.get(t.hall)!;
  for (let r = 3; r < 30; r++) {
    for (let y = hall.y - r; y <= hall.y + r; y++) {
      for (let x = hall.x - r; x <= hall.x + r; x++) {
        if (!placementError(w, kind, x, y, 0, t.id, w.regionAt(...w.door(hall)))) return [x, y];
      }
    }
  }
  throw new Error(`Нет места: ${kind}`);
}

/** Что записывают в выработку здания. У остальных — то, что стоит в рецепте. */
const MAKES: Partial<Record<Kind, Res[]>> = {
  gatherer: ['berries'], hunter: ['meat'], fisher: ['fish'], lumberjack: ['wood'], field: ['turnip', 'wheat'],
  quarry: ['stone'], claypit: ['clay'], mine: ['ore', 'coal'],
};

/** Всё, что должно быть верно в любой момент игры. */
function checkInvariants(w: World) {
  const rsv = new Map<string, number>();
  const plus = (k: string, n: number) => rsv.set(k, (rsv.get(k) ?? 0) + n);
  for (const c of w.citizens.values()) {
    if (c.work) expect(w.buildings.get(c.work)?.staff, `${c.name} на работе`).toContain(c.id);
    if (c.home) expect(w.buildings.get(c.home)?.folk, `${c.name} дома`).toContain(c.id);
    for (const v of [c.x, c.y, c.sat, c.heat, c.rest, c.fun, c.hp]) expect(Number.isFinite(v)).toBe(true);
    expect(w.regionAt(c.x, c.y), `${c.name} на суше`).toBeGreaterThan(0);
    for (const s of c.plan) {
      if (s.k === 'take') plus(`town${c.town}:${s.r}`, s.n);
      if (s.k === 'give') plus(`inc${s.b}:${s.r}`, s.n);
      if (s.k === 'pull') plus(`out${s.b}:${s.r}`, s.n);
      if (s.k === 'build') plus(`crew${s.b}`, 1);
    }
  }
  for (const t of w.towns.values()) {
    expect(t.gold).toBeGreaterThanOrEqual(0);
    for (const r of RES) {
      expect(t.res[r], `${t.name}: ${r}`).toBeGreaterThanOrEqual(0);
      expect(t.rsv[r] ?? 0, `бронь ${r}`).toBe(rsv.get(`town${t.id}:${r}`) ?? 0);
    }
  }
  const occupied = new Int32Array(w.bat.length);
  for (const b of w.buildings.values()) {
    for (const i of w.footTiles(b)) occupied[i] = b.id;
    expect(b.staff.length).toBeLessThanOrEqual(BUILDINGS[b.kind].jobs);
    if (b.kind === 'house') expect(b.folk.length).toBeLessThanOrEqual(bedsOf(b));
    expect(new Set(b.staff).size).toBe(b.staff.length);
    const makes = MAKES[b.kind] ?? Object.keys(BUILDINGS[b.kind].recipe?.out ?? {});
    for (const r of Object.keys(b.made)) expect(makes, `${b.kind} не делает ${r}`).toContain(r);
    expect(b.crew).toBe(rsv.get(`crew${b.id}`) ?? 0);
    for (const r of RES) {
      expect(b.in[r] ?? 0).toBeGreaterThanOrEqual(0);
      expect(b.out[r] ?? 0).toBeGreaterThanOrEqual(0);
      expect(b.inc[r] ?? 0, `в пути ${b.kind} ${r}`).toBe(rsv.get(`inc${b.id}:${r}`) ?? 0);
      expect(b.outRsv[r] ?? 0).toBe(rsv.get(`out${b.id}:${r}`) ?? 0);
    }
  }
  expect(occupied).toEqual(w.bat);
}

describe('стройка', () => {
  it('жители привозят материалы и строят дом, древесина списывается ровно по цене', () => {
    const w = new World('стройка');
    const t = settle(w);
    const [x, y] = spotFor(w, t, 'house');
    const trees = w.footTiles({ kind: 'house', x, y, rot: 0 } as never).filter((i) => w.obj[i]).length;
    const before = t.res.wood;
    expect(run(w, t, { k: 'build', b: 'house', x, y, r: 0 }, 'тест')).toBeNull();
    const house = [...w.buildings.values()].find((b) => b.kind === 'house')!;
    for (let k = 0; k < 900 && !house.done; k++) step(w);
    expect(house.done).toBe(true);
    if (!trees) expect(before - t.res.wood).toBe(BUILDINGS.house.cost.wood);
    for (let k = 0; k < 20; k++) step(w);
    expect(house.folk.length).toBeGreaterThan(0);
  });

  it('снос стройки возвращает материалы, снос готового дома — половину', () => {
    const w = new World('снос');
    const t = settle(w);
    const [x, y] = spotFor(w, t, 'warehouse');
    run(w, t, { k: 'build', b: 'warehouse', x, y, r: 0 }, 'тест');
    const b = [...w.buildings.values()].find((q) => q.kind === 'warehouse')!;
    for (let k = 0; k < 2000 && !b.done; k++) step(w);
    expect(b.done).toBe(true);
    const wood = t.res.wood;
    expect(run(w, t, { k: 'raze', id: b.id }, 'тест')).toBeNull();
    expect(t.res.wood - wood).toBe(18);
    checkInvariants(w);
  });

  it('углежог: без технологии строить нельзя, а дрова в нём дают уголь', () => {
    const w = new World('углежог');
    const t = settle(w);
    const [x, y] = spotFor(w, t, 'charcoal');
    expect(run(w, t, { k: 'build', b: 'charcoal', x, y, r: 0 }, 'тест')).toMatch(/углежжение/i);
    t.techs.push('charcoal');
    expect(run(w, t, { k: 'build', b: 'charcoal', x, y, r: 0 }, 'тест')).toBeNull();
    const b = [...w.buildings.values()].find((q) => q.kind === 'charcoal')!;
    for (let k = 0; k < 1500 && !b.done; k++) step(w);
    expect(b.done).toBe(true);
    if (t.res.wood < 20) t.res.wood = 50;
    const before = t.res.coal;
    for (let k = 0; k < 4000 && t.res.coal === before; k++) step(w);
    expect(t.res.coal).toBeGreaterThan(before);
    checkInvariants(w);
  });

  it('столярная мастерская: без лесничества нельзя, а дерево с камнем вместе дают инструменты', () => {
    const w = new World('столяр');
    const t = settle(w);
    const [x, y] = spotFor(w, t, 'carpenter');
    expect(run(w, t, { k: 'build', b: 'carpenter', x, y, r: 0 }, 'тест')).toMatch(/лесничество/i);
    // Рецепт — единый: рукоять и основа делаются вместе, по отдельности инструментов нет
    expect(BUILDINGS.carpenter.recipe?.in).toEqual({ wood: 6, stone: 3 });
    expect(BUILDINGS.carpenter.recipe?.out).toEqual({ tools: 3 });
    t.techs.push('forestry');
    expect(run(w, t, { k: 'build', b: 'carpenter', x, y, r: 0 }, 'тест')).toBeNull();
    const b = [...w.buildings.values()].find((q) => q.kind === 'carpenter')!;
    for (let k = 0; k < 1500 && !b.done; k++) step(w);
    expect(b.done).toBe(true);
    t.res.wood = 200;
    t.res.stone = 100;
    for (let k = 0; k < 6000 && !b.made.tools; k++) step(w);
    expect(b.made.tools).toBeGreaterThan(0);
    checkInvariants(w);
  });

  it('птичник: без земледелия нельзя, а репа в нём даёт мясо', () => {
    const w = new World('птичник');
    const t = settle(w);
    const [x, y] = spotFor(w, t, 'coop');
    expect(run(w, t, { k: 'build', b: 'coop', x, y, r: 0 }, 'тест')).toMatch(/земледелие/i);
    expect(BUILDINGS.coop.recipe?.in).toEqual({ turnip: 3 });
    expect(BUILDINGS.coop.recipe?.out).toEqual({ meat: 2 });
    t.techs.push('farming');
    expect(run(w, t, { k: 'build', b: 'coop', x, y, r: 0 }, 'тест')).toBeNull();
    const b = [...w.buildings.values()].find((q) => q.kind === 'coop')!;
    for (let k = 0; k < 1500 && !b.done; k++) step(w);
    expect(b.done).toBe(true);
    t.res.turnip = 100;
    for (let k = 0; k < 6000 && !b.made.meat; k++) step(w);
    expect(b.made.meat).toBeGreaterThan(0);
    checkInvariants(w);
  });

  it('загон скота: без севооборота нельзя, а репа в нём даёт мясо', () => {
    const w = new World('загон');
    const t = settle(w);
    const [x, y] = spotFor(w, t, 'cattle');
    expect(run(w, t, { k: 'build', b: 'cattle', x, y, r: 0 }, 'тест')).toMatch(/севооборот/i);
    expect(BUILDINGS.cattle.recipe?.in).toEqual({ turnip: 8 });
    expect(BUILDINGS.cattle.recipe?.out).toEqual({ meat: 5 });
    t.techs.push('rotation');
    expect(run(w, t, { k: 'build', b: 'cattle', x, y, r: 0 }, 'тест')).toBeNull();
    const b = [...w.buildings.values()].find((q) => q.kind === 'cattle')!;
    for (let k = 0; k < 2000 && !b.done; k++) step(w);
    expect(b.done).toBe(true);
    t.res.turnip = 200;
    for (let k = 0; k < 8000 && !b.made.meat; k++) step(w);
    expect(b.made.meat).toBeGreaterThan(0);
    checkInvariants(w);
  });
});

describe('город живёт', () => {
  it.each(['долина', 'предгорье', 'лукоморье'])('карта «%s»: бот проходит 5 зим и растёт', (seed) => {
    const w = new World(seed);
    const t = settle(w);
    const bot = new Bot(w, t);
    bot.play(YEAR * 5, () => {
      checkInvariants(w);
      w.ch.clear();
    });
    expect([...w.citizensOf(t.id)].length).toBeGreaterThan(20);
    expect(t.techs.length).toBeGreaterThan(5);
    expect(foodTotal(t)).toBeGreaterThan(0);
  });

  it('новые инструменты раздают сразу, а не со следующего сезона', () => {
    const w = new World('инструменты');
    const t = settle(w);
    const bot = new Bot(w, t);
    bot.play(YEAR, () => w.ch.clear());
    t.res.tools = 0;
    for (let k = 0; k < YEAR * 2 && t.toolCover === 1; k++) {
      step(w);
      t.res.tools = 0;
    }
    expect(t.toolCover).toBeLessThan(1);
    t.res.tools = 20;
    for (let k = 0; k < 20; k++) step(w);
    expect(t.toolCover).toBe(1);
    expect(t.res.tools).toBeLessThan(20);
    checkInvariants(w);
  });

  it('осенью город предупреждает, чего не хватит на зиму, а с запасами молчит', () => {
    const autumn = (wood: number, berries: number) => {
      const w = new World('осень');
      const t = settle(w);
      const [x, y] = spotFor(w, t, 'house');
      run(w, t, { k: 'build', b: 'house', x, y, r: 0 }, 'тест');
      while (w.tick < YEAR / 2 - 1) {
        step(w);
        t.res.berries = 90;
      }
      t.res.wood = wood;
      t.res.berries = berries;
      w.ch.clear();
      step(w);
      return w.ch.log.map((l) => l.text).filter((s) => s.startsWith('На зиму'));
    };
    expect(autumn(500, 500)).toEqual([]);
    expect(autumn(3, 500)).toEqual(['На зиму нужно около 10 дров, а есть 3']);
    expect(autumn(3, 20)[0]).toMatch(/^На зиму нужно около \d+ еды и 10 дров, а есть \d+ и 3$/);
  });

  it('голодный бросает дело и идёт есть: при полном складе голод не наступает', () => {
    const w = new World('карта8');
    const t = settle(w);
    const bot = new Bot(w, t);
    const bad: string[] = [];
    const log = w.log.bind(w);
    w.log = (tn, kind, text, at) => {
      if (kind === 'bad' && (text.includes('голод') || text.includes('умер'))) bad.push(text);
      log(tn, kind, text, at);
    };
    bot.play(YEAR * 2, () => w.ch.clear());
    w.log = log;
    expect(bad).toEqual([]);
    checkInvariants(w);
  });

  it('без еды и дров город вымирает: зима опасна', () => {
    const w = new World('голод');
    const t = settle(w);
    for (const r of RES) t.res[r as Res] = 0;
    for (let k = 0; k < YEAR; k++) step(w);
    expect(w.citizens.size).toBeLessThan(5);
  });
});

describe('команды', () => {
  it('мусор по сети не ломает мир', () => {
    const w = new World('мусор');
    const t = settle(w);
    const junk: unknown[] = [
      { k: 'build', b: 'castle', x: 5, y: 5, r: 0 },
      { k: 'build', b: 'constructor', x: 5, y: 5, r: 0 },
      { k: 'build', b: 'house', x: 1.5, y: NaN, r: 0 },
      { k: 'build', b: 'house', x: -40, y: 9999, r: 0 },
      { k: 'build', b: 'house', x: 50, y: 50, r: 7 },
      { k: 'build', b: 'townhall', x: 50, y: 50, r: 0 },
      { k: 'road', tiles: [-1, 1e9, 'x', null, 2.5] },
      { k: 'road', tiles: 'нет' },
      { k: 'raze', id: t.hall },
      { k: 'raze', id: 'x' },
      { k: 'mark', x0: 0, y0: 0, x1: Infinity, y1: 3, what: 1, on: true },
      { k: 'claim', p: -5 },
      { k: 'claim', p: 1e6 },
      { k: 'staff', id: 999, n: 3 },
      { k: 'research', id: 'toString' },
      { k: 'research', id: 'guilds' },
      { k: 'trade', r: 'gold', n: 5 },
      { k: 'trade', r: 'wood', n: 1e9 },
      { k: 'trade', r: 'wood', n: 5 },
      { k: 'minfree', n: 'много' },
      { k: 'nonsense' },
    ];
    for (const c of junk) expect(run(w, t, c as Command, 'тест'), JSON.stringify(c)).toBeTypeOf('string');
    checkInvariants(w);
  });

  it('исследование: при достаточных очках технология изучается сразу по команде, без ожидания тиков', () => {
    const w = new World('наука-сразу');
    const t = settle(w);
    t.sci = 100;
    expect(run(w, t, { k: 'research', id: 'forestry' }, 'тест')).toBeNull();
    expect(t.techs).toContain('forestry');
    expect(t.sci).toBe(75);
    expect(t.research).toBeNull();
    // Очков не хватает — технология просто назначается, как раньше
    t.sci = 0;
    expect(run(w, t, { k: 'research', id: 'farming' }, 'тест')).toBeNull();
    expect(t.techs).not.toContain('farming');
    expect(t.research).toBe('farming');
    checkInvariants(w);
  });

  it('продажа приносит меньше, чем стоит покупка, и роняет цену', () => {
    const w = new World('рынок');
    const t = settle(w);
    const bot = new Bot(w, t);
    bot.play(YEAR * 3);
    const post = [...w.buildingsOf(t.id)].find((b) => b.kind === 'tradepost' && b.done && b.staff.length);
    expect(post, 'бот построил торговый пост').toBeTruthy();
    t.traded = 0;
    t.gold = 1000;
    t.res.wood = 100;
    w.market.wood = 1;
    expect(run(w, t, { k: 'trade', r: 'wood', n: -50 }, 'тест')).toBeNull();
    expect(w.market.wood).toBeLessThan(1);
    const earned = t.gold - 1000;
    t.traded = 0;
    expect(run(w, t, { k: 'trade', r: 'wood', n: 50 }, 'тест')).toBeNull();
    expect(t.gold).toBeLessThan(1000);
    expect(earned).toBeGreaterThan(0);
  });
});

describe('сохранение', () => {
  it('после загрузки мир идёт точно так же, как без неё', () => {
    const a = new World('память');
    const ta = settle(a);
    const bot = new Bot(a, ta);
    bot.play(YEAR * 1.6);
    const b = load(JSON.parse(JSON.stringify(save(a))));
    checkInvariants(b);
    const botB = new Bot(b, b.towns.get(ta.id)!);
    bot.play(1500);
    botB.play(1500);
    expect(save(b)).toEqual(save(a));
  });
});

describe('несколько городов на карте', () => {
  it('у каждого своя земля, склад и жители; чужое трогать нельзя', () => {
    const w = new World('соседи');
    const a = settle(w, 0, 'Верхний');
    const b = settle(w, 1, 'Нижний');
    expect(a.id).not.toBe(b.id);
    const hallB = w.buildings.get(b.hall)!;
    expect(run(w, a, { k: 'raze', id: hallB.id }, 'тест')).toBeTruthy();
    expect(run(w, a, { k: 'build', b: 'house', x: hallB.x + 6, y: hallB.y, r: 0 }, 'тест')).toBeTruthy();
    const provB = w.map.province[idx(hallB.x, hallB.y)];
    expect(claimError(w, provB, a.id)).toBeTruthy();

    const bots = [new Bot(w, a), new Bot(w, b)];
    for (let k = 0; k < YEAR * 3; k++) {
      step(w);
      if (w.tick % 50 === 0) for (const bot of bots) bot.think();
      if (w.tick % 1200 === 0) checkInvariants(w);
    }
    for (const t of [a, b]) {
      expect([...w.citizensOf(t.id)].length, t.name).toBeGreaterThan(12);
      for (const q of w.buildingsOf(t.id)) {
        const [fw, fh] = footprint(q.kind, q.rot);
        for (let y = q.y; y < q.y + fh; y++) {
          for (let x = q.x; x < q.x + fw; x++) expect(w.provOwner[w.map.province[idx(x, y)]]).toBe(t.id);
        }
      }
    }
  });
});

describe('политика между городами', () => {
  function twoTowns(seed = 'политика') {
    const w = new World(seed);
    return { w, a: settle(w, 0, 'Север'), b: settle(w, 1, 'Юг') };
  }

  it('союз вступает только после принятия и виден с обеих сторон', () => {
    const { w, a, b } = twoTowns();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест')).toBeNull();
    expect(b.offers).toHaveLength(1);
    expect(relOf(a, b.id)).toBe('neutral');
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест')).toBeTruthy();
    const id = b.offers[0].id;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'accept', offer: id }, 'тест')).toBeTruthy();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'reject', offer: id }, 'тест')).toBeNull();
    expect(b.offers).toHaveLength(0);
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест')).toBeNull();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('ally');
    expect(relOf(b, a.id)).toBe('ally');
  });

  it('разрыв союза возвращает нейтралитет и роняет репутацию; перемирие истекает', () => {
    const { w, a, b } = twoTowns();
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'break' }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('neutral');
    expect(relOf(b, a.id)).toBe('neutral');
    expect(a.rep).toBe(-12);

    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'truce' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(relOf(a, b.id)).toBe('truce');
    expect(a.truceUntil[b.id]).toBeGreaterThan(w.tick);
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'break' }, 'тест')).toBeTruthy();
    a.truceUntil[b.id] = w.tick + 5;
    b.truceUntil[a.id] = w.tick + 5;
    for (let k = 0; k < 30; k++) step(w);
    expect(relOf(a, b.id)).toBe('neutral');
    expect(relOf(b, a.id)).toBe('neutral');
  });

  it('провинцию можно выкупить у соседа по согласию и по цене; землю под ратушей — нельзя', () => {
    const { w, a, b } = twoTowns('торговля землей');
    const built = new Set<number>();
    for (const bd of w.buildings.values()) for (const i of w.footTiles(bd)) built.add(w.map.province[i]);
    const p = w.map.provinces.find((q) => w.provOwner[q.id] === a.id && !built.has(q.id) && q.near.some((n) => w.provOwner[n] === a.id))!.id;
    w.provOwner[p] = b.id;
    a.gold = 1000;
    b.gold = 100;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'province', prov: p, price: 500 }, 'тест')).toBeNull();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест')).toBeNull();
    expect(w.provOwner[p]).toBe(a.id);
    expect(a.gold).toBe(500);
    expect(b.gold).toBe(600);
    const hallB = w.buildings.get(b.hall)!;
    const hallProv = w.map.province[idx(hallB.x + 2, hallB.y + 2)];
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'province', prov: hallProv, price: 500 }, 'тест')).toBeTruthy();
  });

  it('дорога через землю союзника строится, через чужую — нет', () => {
    const { w, a, b } = twoTowns('дороги дружбы');
    const tile = w.map.province.findIndex((pv, i) => w.provOwner[pv] === b.id && roadError(w, i, a.id, new Set([b.id])) === null)!;
    expect(tile).toBeGreaterThanOrEqual(0);
    a.gold = 100;
    expect(run(w, a, { k: 'road', tiles: [tile] }, 'тест')).toBeTruthy();
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'friend' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(run(w, a, { k: 'road', tiles: [tile] }, 'тест')).toBeNull();
    expect(w.road[tile]).toBe(1);
  });

  it('сложный бот принимает союз от равного города сам', () => {
    const { w, a, b } = twoTowns('бот-дипломат');
    const bot = new Bot(w, b, 'hard');
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест')).toBeNull();
    bot.think();
    expect(relOf(a, b.id)).toBe('ally');
    expect(relOf(b, a.id)).toBe('ally');
  });

  it('притязание передаёт землю бесплатно; отказ охлаждает союз и роняет репутацию', () => {
    const { w, a, b } = twoTowns('притязания');
    const built = new Set<number>();
    for (const bd of w.buildings.values()) for (const i of w.footTiles(bd)) built.add(w.map.province[i]);
    const p = w.map.provinces.find((q) => w.provOwner[q.id] === a.id && !built.has(q.id) && q.near.some((n) => w.provOwner[n] === a.id))!.id;
    w.provOwner[p] = b.id;
    a.gold = 1000;
    b.gold = 100;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'demand', prov: p }, 'тест')).toBeNull();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест')).toBeNull();
    expect(w.provOwner[p]).toBe(a.id);
    expect(a.gold).toBe(1000);
    expect(b.gold).toBe(100);

    // Отказ союзнику: союз остывает до дружбы, репутация притязателя падает
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    const q = w.map.provinces.find((x) => x.id !== p && w.provOwner[x.id] === a.id && !built.has(x.id) && x.near.some((n) => w.provOwner[n] === a.id))!.id;
    w.provOwner[q] = b.id;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'demand', prov: q }, 'тест')).toBeNull();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'reject', offer: b.offers[0].id }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('friend');
    expect(a.rep).toBe(-3);
    expect(w.provOwner[q]).toBe(b.id);

    // Землю под ратушей требовать нельзя
    const hallB = w.buildings.get(b.hall)!;
    const hallProv = w.map.province[idx(hallB.x + 2, hallB.y + 2)];
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'demand', prov: hallProv }, 'тест')).toBeTruthy();
  });

  it('просьба о помощи: помощник отдаёт запас и получает репутацию; отказ другу её роняет', () => {
    const { w, a, b } = twoTowns('помощь');
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'friend' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    a.gold = 1000;
    b.gold = 50;
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'propose', kind: 'aid', res: 'gold', n: 300 }, 'тест')).toBeNull();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'accept', offer: a.offers[0].id }, 'тест')).toBeNull();
    expect(a.gold).toBe(700);
    expect(b.gold).toBe(350);
    expect(a.rep).toBe(2); // min(3, floor(300/150)) — помощь другу

    // Отказ другу в просьбе роняет репутацию отказавшего
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'propose', kind: 'aid', res: 'gold', n: 100 }, 'тест')).toBeNull();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'reject', offer: a.offers[0].id }, 'тест')).toBeNull();
    expect(a.rep).toBe(0);

    // Принять просьбу дороже своих денег нельзя
    a.gold = 10;
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'propose', kind: 'aid', res: 'gold', n: 500 }, 'тест')).toBeNull();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'accept', offer: a.offers[0].id }, 'тест')).toBeTruthy();
  });

  it('подарок передаёт запас сразу; другу — с ростом репутации, нейтральному — без', () => {
    const { w, a, b } = twoTowns('подарки');
    a.gold = 500;
    b.gold = 0;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'gift', res: 'gold', n: 200 }, 'тест')).toBeNull();
    expect(a.gold).toBe(300);
    expect(b.gold).toBe(200);
    expect(a.rep).toBe(0);
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'gift', res: 'gold', n: 900 }, 'тест')).toBeTruthy();
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'friend' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'gift', res: 'gold', n: 150 }, 'тест')).toBeNull();
    expect(a.rep).toBe(1); // floor(150/150)
    a.res.wood += 300;
    (Object.keys(b.res) as Array<keyof typeof b.res>).forEach((r) => { b.res[r] = 0; });
    const bw = b.res.wood;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'gift', res: 'wood', n: 120 }, 'тест')).toBeNull();
    expect(b.res.wood).toBe(bw + 120);
  });
});

describe('сторожевая башня и оборона', () => {
  function townWithTower() {
    const w = new World('башня');
    const t = settle(w);
    t.res.wood += 500;
    t.res.stone += 500;
    const [x, y] = spotFor(w, t, 'tower');
    expect(run(w, t, { k: 'build', b: 'tower', x, y, r: 0 }, 'тест')).toBeNull();
    const b = [...w.buildingsOf(t.id)].find((q) => q.kind === 'tower')!;
    b.done = true;
    return { w, t, b };
  }

  it('пустая башня держит 2, стражник без снаряжения — 1, со снаряжением — 3', () => {
    const { w, t, b } = townWithTower();
    expect(towerDefense(w, b)).toBe(2);
    const folks = [...w.citizensOf(t.id)].slice(0, 3);
    for (const c of folks) { c.x = b.x; c.y = b.y; }
    b.staff = folks.map((c) => c.id);
    expect(towerDefense(w, b)).toBe(5);
    b.equip = 2;
    expect(towerDefense(w, b)).toBe(9);
    // Ушедший с башни стражник оборону не держит, хоть и числится в штате
    folks[0].x = b.x + 40;
    folks[0].y = b.y + 40;
    expect(towerDefense(w, b)).toBe(8);
    folks[0].x = b.x;
    folks[0].y = b.y;
    expect(townDefense(w, t)).toBe(9);
    expect(provinceDefense(w, w.map.province[idx(b.x, b.y)])).toBe(9);
    b.done = false;
    expect(towerDefense(w, b)).toBe(0);
    expect(townDefense(w, t)).toBe(0);
  });

  it('стража получает инструменты со склада сама; снос возвращает их на склад', () => {
    const { w, t, b } = townWithTower();
    t.res.tools = 2;
    b.want = 2;
    for (let k = 0; k < 60; k++) step(w);
    expect(b.staff.length).toBeGreaterThan(0);
    expect(b.equip).toBe(Math.min(b.staff.length, 2));
    expect(b.equip).toBeGreaterThan(0);
    expect(t.res.tools).toBe(2 - b.equip);
    const eq = b.equip;
    expect(run(w, t, { k: 'raze', id: b.id }, 'тест')).toBeNull();
    expect(t.res.tools).toBe(eq);
  });
});

describe('дружины и штурм провинций', () => {
  function twoSettled(seed: string) {
    const w = new World(seed);
    return { w, a: settle(w, 0, 'Север'), b: settle(w, 1, 'Юг') };
  }
  /** Чужая незанятая провинция у границы своих земель, как в тесте выкупа. */
  function borderProv(w: World, from: Town, to: Town) {
    const built = new Set<number>();
    for (const bd of w.buildings.values()) for (const i of w.footTiles(bd)) built.add(w.map.province[i]);
    const p = w.map.provinces.find((q) => w.provOwner[q.id] === from.id && !built.has(q.id) && q.near.some((n) => w.provOwner[n] === from.id))!.id;
    w.provOwner[p] = to.id;
    return p;
  }

  it('дружина собирается из взрослых, снаряжается инструментами и распускается обратно', () => {
    const w = new World('дружина-сбор');
    const t = settle(w);
    t.res.tools = 2;
    expect(run(w, t, { k: 'army', act: 'form', n: 4 }, 'тест')).toBeNull();
    const a = [...w.armies.values()][0];
    expect(a.members).toHaveLength(4);
    expect(t.res.tools).toBe(0);
    expect(a.members.filter((id) => w.citizens.get(id)!.armyEquip).length).toBe(2);
    for (const id of a.members) {
      expect(w.citizens.get(id)!.army).toBe(a.id);
      expect(w.citizens.get(id)!.work).toBe(0);
    }
    expect(run(w, t, { k: 'army', act: 'disband', id: a.id }, 'тест')).toBeNull();
    expect(w.armies.size).toBe(0);
    expect(t.res.tools).toBe(2);
    expect(run(w, t, { k: 'army', act: 'form', n: 99 }, 'тест')).toBeTruthy();
  });

  it('приказы: штурм только после объявления войны; в войне разрешена и столица', () => {
    const { w, a, b } = twoSettled('дружина-приказ');
    const p = borderProv(w, a, b);
    a.res.tools = 10;
    run(w, a, { k: 'army', act: 'form', n: 3 }, 'тест');
    const army = [...w.armies.values()][0];
    const order = (prov: number) => run(w, a, { k: 'army', act: 'target', id: army.id, prov }, 'тест');
    // Нейтральная земля без войны — нельзя
    expect(order(p)).toBeTruthy();
    // Объявлена война — штурм разрешён, включая столичную провинцию
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('war');
    expect(order(p)).toBeNull();
    const hallB = w.buildings.get(b.hall)!;
    const hallProv = w.map.province[idx(hallB.x + 2, hallB.y + 2)];
    expect(order(hallProv)).toBeNull();
    // Мир возвращает запрет
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'peace' }, 'тест')).toBeNull();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('neutral');
    expect(order(p)).toBeTruthy();
    // Дружба и перемирие штурм тоже запрещают, свою землю оборонять можно всегда
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'friend' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(order(p)).toBeTruthy();
    run(w, a, { k: 'diplo', to: b.id, act: 'break' }, 'тест');
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'truce' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(order(p)).toBeTruthy();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeTruthy();
    const own = w.map.provinces.find((q) => w.provOwner[q.id] === a.id)!.id;
    expect(order(own)).toBeNull();
  });

  it('дружина захватывает беззащитную провинцию; репутация захватчика падает', () => {
    const { w, a, b } = twoSettled('дружина-захват');
    const p = borderProv(w, a, b);
    a.res.tools = 10;
    a.res.berries += 400;
    expect(run(w, a, { k: 'army', act: 'form', n: 6 }, 'тест')).toBeNull();
    const army = [...w.armies.values()][0];
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeNull();
    expect(run(w, a, { k: 'army', act: 'target', id: army.id, prov: p }, 'тест')).toBeNull();
    let steps = 0;
    while (w.provOwner[p] !== a.id && steps < 40000) {
      step(w);
      steps++;
    }
    expect(w.provOwner[p]).toBe(a.id);
    expect(a.rep).toBe(-9); // война с нейтралом −3, захват −6
    expect(w.armies.get(army.id)?.members.length ?? 0).toBeGreaterThan(0);
  });

  it('слабая дружина разбивается о башню со стражей и провинцию не берёт', () => {
    const { w, a, b } = twoSettled('дружина-оборона');
    const p = borderProv(w, a, b);
    // Башня на захваченной провинции: один стражник (want=1), снаряжён своим инструментом
    b.res.wood += 500;
    b.res.stone += 500;
    const hall = w.buildings.get(b.hall)!;
    let spot: [number, number] | null = null;
    for (let i = 0; i < w.map.province.length && !spot; i++) {
      if (w.map.province[i] !== p) continue;
      const x = i % w.map.size;
      const y = Math.floor(i / w.map.size);
      if (!placementError(w, 'tower', x, y, 0, b.id, w.regionAt(...w.door(hall)))) spot = [x, y];
    }
    expect(spot).toBeTruthy();
    expect(run(w, b, { k: 'build', b: 'tower', x: spot![0], y: spot![1], r: 0 }, 'тест')).toBeNull();
    const tw = [...w.buildingsOf(b.id)].find((q) => q.kind === 'tower')!;
    tw.done = true;
    tw.want = 1;
    const gc = [...w.citizensOf(b.id)][0];
    gc.work = tw.id;
    tw.staff = [gc.id];
    gc.x = tw.x;
    gc.y = tw.y;
    gc.plan = [];
    gc.path = null;
    a.res.tools = 0;
    a.res.berries += 400;
    expect(run(w, a, { k: 'army', act: 'form', n: 3 }, 'тест')).toBeNull();
    const army = [...w.armies.values()].find((x) => x.town === a.id)!;
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeNull();
    expect(run(w, a, { k: 'army', act: 'target', id: army.id, prov: p }, 'тест')).toBeNull();
    let steps = 0;
    while (w.armies.has(army.id) && steps < 40000) {
      step(w);
      steps++;
    }
    expect(w.provOwner[p]).toBe(b.id);
    expect(w.buildings.has(tw.id)).toBe(true);
  });

  it('война с союзником роняет репутацию на 15; мир возвращает нейтралитет', () => {
    const { w, a, b } = twoSettled('война-мир');
    run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'ally' }, 'тест');
    run(w, b, { k: 'diplo', to: a.id, act: 'accept', offer: b.offers[0].id }, 'тест');
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('war');
    expect(relOf(b, a.id)).toBe('war');
    expect(a.rep).toBe(-15);
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeTruthy();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'break' }, 'тест')).toBeTruthy();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'friend' }, 'тест')).toBeTruthy();
    expect(run(w, b, { k: 'diplo', to: a.id, act: 'propose', kind: 'peace' }, 'тест')).toBeNull();
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'accept', offer: a.offers[0].id }, 'тест')).toBeNull();
    expect(relOf(a, b.id)).toBe('neutral');
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'propose', kind: 'peace' }, 'тест')).toBeTruthy();
  });

  it('захват столицы в войне уничтожает город целиком', () => {
    const { w, a, b } = twoSettled('война-столица');
    a.res.tools = 10;
    a.res.berries += 400;
    expect(run(w, a, { k: 'army', act: 'form', n: 7 }, 'тест')).toBeNull();
    const army = [...w.armies.values()][0];
    expect(run(w, a, { k: 'diplo', to: b.id, act: 'war' }, 'тест')).toBeNull();
    const hallB = w.buildings.get(b.hall)!;
    const hallProv = w.map.province[idx(hallB.x + 2, hallB.y + 2)];
    expect(run(w, a, { k: 'army', act: 'target', id: army.id, prov: hallProv }, 'тест')).toBeNull();
    let steps = 0;
    while (w.towns.has(b.id) && steps < 80000) {
      step(w);
      steps++;
    }
    expect(w.towns.has(b.id)).toBe(false);
    expect(w.provOwner[hallProv]).toBe(a.id);
    expect(w.provOwner.filter((o) => o === b.id)).toHaveLength(0);
    expect([...w.citizensOf(b.id)]).toHaveLength(0);
    expect([...w.armies.values()].filter((x) => x.town === b.id)).toHaveLength(0);
    expect(relOf(a, b.id)).toBe('neutral');
  });
});

describe('копирование и перемещение зданий', () => {
  /** Город с готовым домом и запасом монет/материалов. */
  function townWithHouse() {
    const w = new World('переезд');
    const t = settle(w);
    t.gold = 100;
    t.res.wood += 500;
    t.res.stone += 500;
    const [x, y] = spotFor(w, t, 'house');
    expect(run(w, t, { k: 'build', b: 'house', x, y, r: 0 }, 'тест')).toBeNull();
    const house = [...w.buildingsOf(t.id)].find((q) => q.kind === 'house')!;
    house.done = true;
    house.work = BUILDINGS.house.work;
    return { w, t, house, x, y };
  }

  it('переезд: монеты списаны, здание на новом месте, старое свободно', () => {
    const { w, t, house, x, y } = townWithHouse();
    const [nx, ny] = spotFor(w, t, 'house');
    expect(nx !== x || ny !== y).toBe(true);
    const gold = t.gold;
    expect(run(w, t, { k: 'move', id: house.id, x: nx, y: ny, r: 0 }, 'тест')).toBeNull();
    expect([house.x, house.y]).toEqual([nx, ny]);
    expect(t.gold).toBe(gold - MOVE_COST);
    expect(w.bat[idx(x, y)]).toBe(0);
    expect(w.bat[idx(nx, ny)]).toBe(house.id);
    expect(house.done).toBe(true);
  });

  it('переезд на своё же место, ратуши и без монет запрещены', () => {
    const { w, t, house, x, y } = townWithHouse();
    expect(run(w, t, { k: 'move', id: house.id, x, y, r: 0 }, 'тест')).toContain('уже на этом месте');
    const hall = w.buildings.get(t.hall)!;
    const [hx, hy] = spotFor(w, t, 'warehouse');
    expect(run(w, t, { k: 'move', id: hall.id, x: hx, y: hy, r: 0 }, 'тест')).toContain('Ратушу');
    t.gold = MOVE_COST - 1;
    const [nx, ny] = spotFor(w, t, 'house');
    expect(run(w, t, { k: 'move', id: house.id, x: nx, y: ny, r: 0 }, 'тест')).toBe(`Нужно ${MOVE_COST} монет`);
    expect([house.x, house.y]).toEqual([x, y]);
  });

  it('копия здания получает настройки образца: работников, приоритет, культуру', () => {
    const { w, t } = townWithHouse();
    t.techs.push('farming');
    const [fx, fy] = spotFor(w, t, 'field');
    expect(run(w, t, { k: 'build', b: 'field', x: fx, y: fy, r: 0, want: 2, prio: true, crop: 'wheat' }, 'тест')).toBeNull();
    const field = [...w.buildingsOf(t.id)].find((q) => q.kind === 'field')!;
    expect(field.want).toBe(2);
    expect(field.prio).toBe(true);
    expect(field.crop).toBe('wheat');
    // want больше нормы урезается
    const [gx, gy] = spotFor(w, t, 'gatherer');
    expect(run(w, t, { k: 'build', b: 'gatherer', x: gx, y: gy, r: 0, want: 999 }, 'тест')).toBeNull();
    const g = [...w.buildingsOf(t.id)].find((q) => q.kind === 'gatherer')!;
    expect(g.want).toBe(BUILDINGS.gatherer.jobs);
  });
});

describe('переименование города', () => {
  it('команда rename меняет имя; пустое и длинное запрещены', () => {
    const w = new World('имена');
    const t = settle(w);
    expect(run(w, t, { k: 'rename', name: '  Новый Яр ' }, 'тест')).toBeNull();
    expect(t.name).toBe('Новый Яр');
    expect(run(w, t, { k: 'rename', name: '   ' }, 'тест')).toContain('пустым');
    expect(t.name).toBe('Новый Яр');
    expect(run(w, t, { k: 'rename', name: 'а'.repeat(25) }, 'тест')).toContain('24');
    expect(t.name).toBe('Новый Яр');
    // То же имя — без ошибки и без дублей в ленте
    expect(run(w, t, { k: 'rename', name: 'Новый Яр' }, 'тест')).toBeNull();
  });
});
