// Игрок-бот: ведёт город обычными командами, как человек.
// Живёт в комнате рядом с людьми: Room зовёт think() раз в 25 тиков для каждого бот-города,
// а ритм по сложности держит сам бот: лёгкий — раз в 150 тиков, средний — раз в 50, сложный — раз в 25.
import { BUILDINGS, HALL_MAX, HALL_UPGRADES, footprint, type Kind } from '../shared/buildings';
import { claimCost, claimError, countTargets, idx, placementError, roadLine } from '../shared/placement';
import { FOODS, type Res } from '../shared/resources';
import type { BotLevel } from '../shared/protocol';
import { TECH, canResearch, eraOf, type TechId } from '../shared/tech';
import { run, ownedProvinces } from './commands';
import { step } from './towns';
import { TICKS_PER_YEAR } from '../shared/config';
import { avail, bedsOf, foodTotal, provinceDefense, relOf, townDefense, type Town, World } from './world';
import { armyStrength } from './army';

const ORDER: TechId[] = [
  'farming', 'forestry', 'charcoal', 'pottery', 'trade', 'milling', 'carts', 'brewing', 'writing', 'mining', 'gardens',
  'metallurgy', 'rotation', 'architecture', 'saws', 'guilds',
];

export class Bot {
  constructor(readonly w: World, readonly t: Town, readonly level: BotLevel = 'medium') {}

  private get easy() {
    return this.level === 'easy';
  }

  private get hard() {
    return this.level === 'hard';
  }

  /** Как часто бот принимает решения, в тиках. */
  private get interval() {
    return this.easy ? 150 : this.hard ? 25 : 50;
  }

  private count(k: Kind, done = false) {
    let n = 0;
    for (const b of this.w.buildingsOf(this.t.id)) if (b.kind === k && (!done || b.done)) n++;
    return n;
  }

  private place(kind: Kind): boolean {
    const { w, t } = this;
    const def = BUILDINGS[kind];
    if (def.tech && !t.techs.includes(def.tech)) return false;
    const cost = def.cost;
    if ((cost.stone ?? 0) > t.res.stone + 10 || (cost.wood ?? 0) > t.res.wood + 20 || (def.gold ?? 0) > t.gold) return false;
    const hall = w.buildings.get(t.hall)!;
    const home = w.regionAt(...w.door(hall));
    let best: [number, number] | null = null;
    let bs = -Infinity;
    const R = 26;
    for (let y = hall.y - R; y <= hall.y + R; y++) {
      for (let x = hall.x - R; x <= hall.x + R; x++) {
        if (placementError(w, kind, x, y, 0, t.id, home)) continue;
        const [bw, bh] = footprint(kind, 0);
        let near = 0;
        for (let yy = y - 1; yy <= y + bh; yy++) for (let xx = x - 1; xx <= x + bw; xx++) if (w.bat[idx(xx, yy)]) near++;
        if (near && kind !== 'field') continue;
        const d = Math.hypot(x - hall.x - 1, y - hall.y - 1);
        let s = -d;
        if (def.radius && kind !== 'garden') s += Math.min(countTargets(w, kind, x, y, 0), kind === 'hunter' ? 120 : 40) * (kind === 'hunter' ? 0.2 : 0.7);
        if (kind === 'field') s += w.map.fertility[idx(x + 2, y + 2)] * 25;
        if (kind === 'house') s -= Math.max(0, 6 - d) * 2;
        if (s > bs) {
          bs = s;
          best = [x, y];
        }
      }
    }
    return !!best && run(w, t, { k: 'build', b: kind, x: best[0], y: best[1], r: 0 }, 'Бот') === null;
  }

  /** Политика: отвечает на чужие предложения по характеру сложности, раз в год — со своими. */
  private diplo() {
    const { w, t } = this;
    const popOf = (id: number) => [...w.citizensOf(id)].length;
    const mine = popOf(t.id);
    const armyStrOf = (town: Town) => [...w.armies.values()].filter((a) => a.town === town.id).reduce((s, a) => s + armyStrength(w, a), 0);
    for (const o of [...t.offers]) {
      const from = w.towns.get(o.from);
      if (!from) continue;
      const theirs = popOf(from.id);
      let yes = false;
      if (o.kind === 'friend') yes = this.easy || theirs >= mine * (this.hard ? 0.5 : 0.35);
      if (o.kind === 'ally') {
        const allies = Object.values(t.rel).filter((r) => r === 'ally').length;
        yes = (this.easy || theirs >= mine * (this.hard ? 0.8 : 0.6)) && from.rep >= (this.hard ? -10 : -20) && allies < 3;
      }
      if (o.kind === 'truce') yes = this.easy || theirs >= mine;
      if (o.kind === 'province') {
        const cost = claimCost(ownedProvinces(w, t)) + (this.easy ? 40 : this.hard ? 220 : 120) - (relOf(t, from.id) === 'ally' ? 80 : 0);
        yes = (o.price ?? 0) >= cost;
      }
      if (o.kind === 'aid') {
        const rel = relOf(t, from.id);
        const n = o.amount ?? 0;
        if (o.res === 'gold') yes = t.gold > n + (this.easy ? 80 : this.hard ? 420 : 220) && (rel !== 'neutral' || this.easy);
        else if (o.res) yes = avail(t, o.res) > n * (this.easy ? 1.5 : this.hard ? 3 : 2) && (rel !== 'neutral' || this.easy);
      }
      if (o.kind === 'demand') {
        const ratio = theirs / Math.max(1, mine);
        yes = ratio >= (this.easy ? 1 : this.hard ? 1.6 : 1.3);
        // Угроза у границы сильнее голой численности: крепкая башня рядом заставляет уступить
        if (!yes && ratio >= 1 && townDefense(w, from) > townDefense(w, t) + 8) yes = true;
      }
      if (o.kind === 'peace') {
        // Мир принимают, когда война явно проигрывается; побеждающий воюет дальше
        const ms = armyStrOf(t);
        yes = ms === 0 || armyStrOf(from) >= ms * 1.5 || ms < 4;
      }
      run(w, t, { k: 'diplo', to: from.id, act: yes ? 'accept' : 'reject', offer: o.id }, 'Бот');
    }
    // Свои инициативы — в начале года, не чаще
    if (w.tick % TICKS_PER_YEAR >= this.interval) return;
    // Проигрываем войну вдвое по силе — запросить мир прежде новых инициатив
    for (const o of w.towns.values()) {
      if (o.id === t.id || relOf(t, o.id) !== 'war') continue;
      if (t.offers.some((x) => x.from === t.id && x.kind === 'peace')) continue;
      const ts = armyStrOf(o);
      if (ts >= 6 && armyStrOf(t) * 2 <= ts) {
        run(w, t, { k: 'diplo', to: o.id, act: 'propose', kind: 'peace' }, 'Бот');
        return;
      }
    }
    const hall = w.buildings.get(t.hall)!;
    const others = [...w.towns.values()]
      .filter((o) => o.id !== t.id)
      .sort((a, b) => {
        const ha = w.buildings.get(a.hall)!;
        const hb = w.buildings.get(b.hall)!;
        return Math.hypot(ha.x - hall.x, ha.y - hall.y) - Math.hypot(hb.x - hall.x, hb.y - hall.y);
      });
    const o = others[0];
    if (!o) return;
    // Помощь голодающему другу или союзнику — подарок едой со своего избытка
    if (foodTotal(t) / Math.max(1, mine) > 7) {
      for (const f of others) {
        const fr = relOf(t, f.id);
        if (fr !== 'friend' && fr !== 'ally') continue;
        if (foodTotal(f) / Math.max(1, popOf(f.id)) >= 3) continue;
        const res = FOODS.reduce((best, r) => (avail(t, r) > avail(t, best) ? r : best), FOODS[0]);
        if (avail(t, res) > 120) run(w, t, { k: 'diplo', to: f.id, act: 'gift', res, n: 120 }, 'Бот');
        break;
      }
    }
    if (t.offers.some((x) => x.from === o.id) || o.offers.some((x) => x.from === t.id)) return;
    const rel = relOf(t, o.id);
    const theirs = popOf(o.id);
    // Сложный бот давит на слабого соседа притязанием на свободную граничащую землю;
    // крепкую оборону соседа он не трогает, пока сам не станет заметно сильнее неё
    if (this.hard && rel !== 'truce' && mine >= theirs * 1.4 && (townDefense(w, t) >= townDefense(w, o) || mine >= theirs * 2.4)) {
      const hallB = w.buildings.get(o.hall)!;
      const hallProv = w.map.province[idx(hallB.x + 2, hallB.y + 2)];
      const built = new Set<number>();
      for (const bd of w.buildings.values()) for (const i of w.footTiles(bd)) built.add(w.map.province[i]);
      const p = w.map.provinces.find((q) => w.provOwner[q.id] === o.id && q.id !== hallProv && !built.has(q.id) && q.near.some((n) => w.provOwner[n] === t.id));
      if (p) {
        run(w, t, { k: 'diplo', to: o.id, act: 'propose', kind: 'demand', prov: p.id }, 'Бот');
        return;
      }
    }
    if (rel === 'neutral') {
      if (this.hard && theirs >= mine * 0.7) run(w, t, { k: 'diplo', to: o.id, act: 'propose', kind: 'ally' }, 'Бот');
      else if (this.easy || theirs >= mine * 0.4) run(w, t, { k: 'diplo', to: o.id, act: 'propose', kind: 'friend' }, 'Бот');
      return;
    }
    if (rel === 'friend' && !this.easy && t.gold > 400) run(w, t, { k: 'diplo', to: o.id, act: 'propose', kind: 'ally' }, 'Бот');
  }

  /** Дружины: формирует по численности и сложности; сложный штурмует слабую чужую землю, остальные обороняют границу. */
  private army() {
    const { w, t } = this;
    const pop = [...w.citizensOf(t.id)].length;
    const mine = [...w.armies.values()].find((a) => a.town === t.id);
    if (!mine) {
      const size = this.hard ? 8 : this.easy ? 5 : 6;
      let need = this.hard ? 24 : this.easy ? 48 : 34;
      // Идёт война — дружина нужнее размера города
      if (Object.values(t.rel).includes('war')) need = Math.min(need, 16);
      if (pop >= need) run(w, t, { k: 'army', act: 'form', n: size }, 'Бот');
      return;
    }
    // Приказы пересматриваем не чаще раза в год
    if (w.tick % TICKS_PER_YEAR >= this.interval) return;
    const hall = w.buildings.get(t.hall)!;
    const hallProv = w.map.province[idx(hall.x + 2, hall.y + 2)];
    if (this.hard && armyStrength(w, mine) >= 6) {
      const str = armyStrength(w, mine);
      const hallProvs = new Set<number>();
      for (const o of w.towns.values()) {
        const h = w.buildings.get(o.hall)!;
        hallProvs.add(w.map.province[idx(h.x + 2, h.y + 2)]);
      }
      const cands = w.map.provinces
        .filter((q) => {
          const o = w.provOwner[q.id];
          if (o === t.id || o <= 0 || relOf(t, o) === 'truce') return false;
          if (!q.near.some((n) => w.provOwner[n] === t.id)) return false;
          return provinceDefense(w, q.id) < str;
        })
        .sort((a, b) => (hallProvs.has(a.id) ? 1 : 0) - (hallProvs.has(b.id) ? 1 : 0) || provinceDefense(w, a.id) - provinceDefense(w, b.id));
      const c = cands[0];
      if (c && mine.target !== c.id) {
        // Штурм — только после объявления войны
        if (relOf(t, w.provOwner[c.id]) !== 'war') run(w, t, { k: 'diplo', to: w.provOwner[c.id], act: 'war' }, 'Бот');
        else run(w, t, { k: 'army', act: 'target', id: mine.id, prov: c.id }, 'Бот');
        return;
      }
    }
    // Оборона: своя граничащая с чужими провинция с самой крепкой башней
    if (mine.target < 0 || w.provOwner[mine.target] === t.id) {
      const own = w.map.provinces.filter((q) => w.provOwner[q.id] === t.id && q.id !== hallProv && q.near.some((n) => w.provOwner[n] > 0 && w.provOwner[n] !== t.id));
      own.sort((a, b) => provinceDefense(w, b.id) - provinceDefense(w, a.id));
      if (own[0] && mine.target !== own[0].id) run(w, t, { k: 'army', act: 'target', id: mine.id, prov: own[0].id }, 'Бот');
    }
  }

  think() {
    const { w, t } = this;
    // Ритм — по мировому тику, а не по состоянию бота: после загрузки мир идёт точно так же
    if (w.tick % this.interval !== 0) return;
    const thoughts = Math.floor(w.tick / this.interval);
    if (!t.research) {
      const next = ORDER.find(
        (id) => canResearch(id, t.techs, this.w.buildings.get(this.t.hall)?.lvl ?? 1) && (!this.easy || TECH[id].era === 0 || thoughts % 3 === 0),
      );
      if (next) run(w, t, { k: 'research', id: next }, 'Бот');
    }
    this.diplo();
    this.army();
    const hall = w.buildings.get(t.hall)!;
    const pop = [...w.citizensOf(t.id)].length;
    const sites = [...w.buildingsOf(t.id)].filter((b) => !b.done).length;
    if (sites >= (this.easy ? 1 : this.hard ? 5 : 3)) return;
    const beds = [...w.buildingsOf(t.id)].reduce((n, b) => n + bedsOf(b), 0) + (this.count('house') - this.count('house', true)) * 5;
    if (t.res.wood < 60) run(w, t, { k: 'mark', x0: hall.x - 9, y0: hall.y - 9, x1: hall.x + 12, y1: hall.y + 12, what: 1, on: true }, 'Бот');
    if (t.res.stone < 30 && !this.count('quarry')) run(w, t, { k: 'mark', x0: hall.x - 24, y0: hall.y - 24, x1: hall.x + 24, y1: hall.y + 24, what: 2, on: true }, 'Бот');

    // Запас еды: сколько единиц на жителя (в год он съедает около 18)
    const food = foodTotal(t) / Math.max(1, pop);
    const foodSite = [...w.buildingsOf(t.id)].some((b) => !b.done && ['gatherer', 'fisher', 'hunter', 'field'].includes(b.kind));
    if (food < 5) {
      for (const r of ['stone', 'pottery', 'clay', 'wood'] as const) if (t.res[r] > (this.easy ? 160 : this.hard ? 60 : 90)) run(w, t, { k: 'trade', r, n: -30 }, 'Бот');
      for (const r of ['turnip', 'fish'] as const) if (t.gold > (this.easy ? 160 : this.hard ? 40 : 80)) run(w, t, { k: 'trade', r, n: 25 }, 'Бот');
    }
    // Ратушу сложный бот улучшает в первую очередь — эпохи открываются раньше
    const tryUpgrade = () => {
      if (hall.lvl >= (this.easy ? 2 : HALL_MAX)) return;
      const up = HALL_UPGRADES[hall.lvl - 1];
      const lack = (Object.entries(up.cost) as [Res, number][]).some(([r, n]) => avail(t, r) < n);
      if (eraOf(t.techs) >= up.era && t.gold >= up.gold + (this.easy ? 200 : 0) && food >= (this.easy ? 8 : 0) && !lack) run(w, t, { k: 'upgrade' }, 'Бот');
    };
    if (this.hard) tryUpgrade();
    const want = (k: Kind, n: number) => this.count(k) < n && this.place(k);
    if (want('gatherer', 1)) return;
    if (want('lumberjack', 1)) return;
    if (want('house', 2)) return;
    if (food < 14 && !foodSite) {
      if (this.place(t.techs.includes('farming') && this.count('field') < pop / 6 ? 'field' : 'fisher')) return;
      if (this.count('gatherer') < 3 && this.place('gatherer')) return;
      if (this.place('hunter')) return;
    }
    if (pop > (this.hard ? 10 : 14) && want('quarry', 1)) return;
    if (beds < pop + (this.hard ? 6 : 3) && this.place('house')) return;
    if (want('warehouse', Math.floor(pop / (this.hard ? 12 : 16)))) return;
    if (want('lumberjack', 1 + Math.floor(pop / (this.hard ? 10 : 14)))) return;
    if (want('forester', Math.floor(pop / (this.hard ? 14 : 20)))) return;
    if (pop > (this.hard ? 14 : 18) && want('claypit', 1)) return;
    if (pop > (this.hard ? 14 : 18) && want('potter', 1)) return;
    if (pop > (this.hard ? 16 : 22) && want('tradepost', 1)) return;
    if (pop > (this.hard ? 16 : 22) && want('mill', 1)) return;
    if (pop > (this.hard ? 16 : 22) && want('bakery', 1)) return;
    if (pop > (this.hard ? 20 : 26) && want('brewery', 1)) return;
    if (pop > (this.hard ? 20 : 26) && want('tavern', 1)) return;
    if (pop > (this.hard ? 20 : 26) && want('school', 1)) return;
    // Сторожевые башни: сложный бот сторожит границы рано и крепко, остальные — когда вырастут
    if (pop > (this.hard ? 18 : this.easy ? 40 : 26) && want('tower', this.hard && pop > 40 ? 2 : 1)) return;
    if (pop > (this.hard ? 26 : 34) && want('mine', 1)) return;
    if (this.count('smelter') + this.count('smithy') > 0 && want('charcoal', 1 + (pop > (this.hard ? 50 : 70) ? 1 : 0))) return;
    if (pop > (this.hard ? 26 : 34) && want('smelter', 1)) return;
    if (pop > (this.hard ? 26 : 34) && want('smithy', 1)) return;
    if (want('garden', Math.floor(pop / 15))) return;
    let k = 0;
    for (const b of w.buildingsOf(t.id)) if (b.kind === 'field' && t.techs.includes('milling')) run(w, t, { k: 'crop', id: b.id, c: k++ % 2 ? 'turnip' : 'wheat' }, 'Бот');
    // Улучшение ратуши покупаем раньше продаж: радиус покупки земли равен уровню,
    // а продажа излишков не должна съесть материалы улучшения.
    // Лёгкий бот не поднимает ратушу выше второго уровня: третьей эпохи и её технологий у него не будет
    tryUpgrade();
    // Излишки продаём, инструменты докупаем
    for (const r of ['wood', 'pottery', 'stone', 'fish', 'turnip'] as const) {
      if (t.res[r] > (this.easy ? 260 : this.hard ? 120 : 160)) run(w, t, { k: 'trade', r, n: -30 }, 'Бот');
    }
    if (t.res.tools < 4 && t.gold > (this.easy ? 300 : this.hard ? 80 : 150)) run(w, t, { k: 'trade', r: 'tools', n: 5 }, 'Бот');
    const cost = claimCost(ownedProvinces(w, t));
    if (t.gold > cost + (this.easy ? 400 : this.hard ? 40 : 120)) {
      const p = w.map.provinces
        .filter((q) => !claimError(w, q.id, t.id) && q.land > 50)
        .sort((a, b) => Math.hypot(a.x - hall.x, a.y - hall.y) - Math.hypot(b.x - hall.x, b.y - hall.y))[0];
      if (p) run(w, t, { k: 'claim', p: p.id }, 'Бот');
    }
    // Дорога от ратуши к случайному зданию
    if (t.gold > (this.hard ? 150 : 250)) {
      const all = [...w.buildingsOf(t.id)];
      const b = all[Math.floor((w.tick / 50) % all.length)];
      const [ax, ay] = w.door(hall);
      const [bx, by] = w.door(b);
      run(w, t, { k: 'road', tiles: roadLine(ax, ay + 1, bx, by + 1) }, 'Бот');
    }
  }

  play(ticks: number, onSeason?: (tick: number) => void) {
    for (let k = 0; k < ticks; k++) {
      step(this.w);
      if (this.w.tick % 25 === 0) this.think();
      if (onSeason && this.w.tick % 1200 === 1199) onSeason(this.w.tick);
    }
  }
}

