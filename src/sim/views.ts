// Что из состояния мира видят клиенты.
import { ADULT_AGE, TICKS_PER_SEASON } from '../shared/config';
import { BUILDINGS } from '../shared/buildings';
import type { BuildingView, CitizenDetail, CitizenView, Snapshot, TownView } from '../shared/protocol';
import { RES, type Res, type ResMap } from '../shared/resources';
import { moveView } from './citizens';
import { ownedProvinces } from './commands';
import { happyOf, questProgress } from './towns';
import { bedsOf, storageCap, townDefense, tradeLeft, type Building, type Citizen, type Town, type World } from './world';

export const toB64 = (a: Uint8Array | Uint16Array) => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};

const trim = (m: ResMap): ResMap => {
  const out: ResMap = {};
  for (const [r, n] of Object.entries(m)) if (n) out[r as Res] = Math.round(n * 10) / 10;
  return out;
};

export function buildingView(b: Building): BuildingView {
  const def = BUILDINGS[b.kind];
  return {
    id: b.id, k: b.kind, t: b.town, x: b.x, y: b.y, r: b.rot, done: b.done,
    p: b.done || !def.work ? 1 : Math.round((b.work / def.work) * 100) / 100,
    got: trim(b.got), lvl: b.lvl, want: b.want, staff: b.staff.length, equip: b.equip ?? 0, folk: b.folk.length,
    in: trim(b.in), out: trim(b.out), st: b.status, prio: b.prio, warm: b.warm, charm: b.charm,
    ...(b.kind === 'field' ? { crop: b.crop, plots: b.plots.map((v) => (v <= 0 ? 0 : v >= 100 ? 5 : 1 + Math.floor(v / 25))).join('') } : {}),
    made: trim(b.made), madePrev: trim(b.madePrev),
  };
}

export const citizenView = (c: Citizen): CitizenView => ({
  id: c.id, t: c.town, n: c.name, f: c.female, born: c.born, h: c.home, w: c.work,
});

export function citizenDetail(w: World, c: Citizen): CitizenDetail {
  const r = Math.round;
  const h = happyOf(w.towns.get(c.town)!, c, c.home ? w.buildings.get(c.home) : undefined);
  return { id: c.id, sat: r(c.sat), heat: r(c.heat), rest: r(c.rest), fun: r(c.fun), hp: r(c.hp), happy: r(h.all) };
}

export function townView(w: World, t: Town): TownView {
  let pop = 0;
  let adults = 0;
  let free = 0;
  let homeless = 0;
  let teachers = 0;
  for (const c of w.citizensOf(t.id)) {
    pop++;
    if (!c.home) homeless++;
    if (w.age(c) < ADULT_AGE) continue;
    adults++;
    if (!c.work) free++;
    else if (w.buildings.get(c.work)?.kind === 'school') teachers++;
  }
  let beds = 0;
  for (const b of w.buildingsOf(t.id)) beds += bedsOf(b);
  return {
    id: t.id, name: t.name, color: t.color,
    res: Object.fromEntries(RES.map((r) => [r, Math.floor(t.res[r])])) as Record<Res, number>,
    cap: storageCap(w, t), gold: Math.floor(t.gold), income: t.income,
    sci: Math.floor(t.sci), sciRate: Math.round(adults * 2 + (teachers * TICKS_PER_SEASON * 2.2) / 185),
    techs: t.techs, research: t.research, hallLvl: w.buildings.get(t.hall)?.lvl ?? 1, pop, adults, free, minFree: t.minFree, beds, homeless,
    happy: Math.round(t.happy),
    parts: { food: Math.round(t.parts.food), home: Math.round(t.parts.home), heat: Math.round(t.parts.heat), fun: Math.round(t.parts.fun) },
    variety: t.variety, toolCover: Math.round(t.toolCover * 100) / 100, tradeLeft: tradeLeft(w, t),
    provinces: ownedProvinces(w, t), quest: t.quest, questNow: questProgress(w, t),
    made: trim(t.made), used: trim(t.used), madePrev: trim(t.madePrev), usedPrev: trim(t.usedPrev),
    rel: { ...(t.rel ?? {}) }, truceUntil: { ...(t.truceUntil ?? {}) },
    offersIn: (t.offers ?? []).filter((o) => o.until > w.tick).map((o) => ({ ...o })),
    offersOut: [...w.towns.values()].flatMap((o) => (o.offers ?? []).filter((x) => x.from === t.id && x.until > w.tick).map((x) => ({ ...x }))),
    rep: t.rep ?? 0,
    defense: townDefense(w, t),
    armies: [...w.armies.values()].filter((a) => a.town === t.id).map((a) => {
      let n = 0;
      let equip = 0;
      for (const id of a.members) {
        const c = w.citizens.get(id);
        if (c && c.army === a.id && c.hp > 0) {
          n++;
          if (c.armyEquip) equip++;
        }
      }
      return { id: a.id, n, equip, target: a.target };
    }),
    soldiers: [...w.armies.values()].filter((a) => a.town === t.id)
      .reduce((s, a) => s + a.members.filter((id) => { const c = w.citizens.get(id); return !!c && c.army === a.id && c.hp > 0; }).length, 0),
  };
}

export function snapshot(w: World): Snapshot {
  return {
    tick: w.tick,
    obj: toB64(w.obj), amt: toB64(w.amt), road: toB64(w.road), mark: toB64(w.mark),
    prov: w.provOwner,
    buildings: [...w.buildings.values()].map(buildingView),
    citizens: [...w.citizens.values()].map(citizenView),
    moves: [...w.citizens.values()].map((c) => moveView(w, c)),
    towns: [...w.towns.values()].map((t) => townView(w, t)),
    market: w.market,
  };
}
