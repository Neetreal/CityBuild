// Команды игроков. Клиенту не доверяем: каждая проверяется здесь.
import { SIZE, TICKS_PER_SEASON, TICKS_PER_YEAR, setSize } from '../shared/config';
import { BRIDGE_COST, BUILDINGS, HALL_MAX, HALL_UPGRADES, MOVE_COST, Obj, ROAD_COST, isTree, type Kind } from '../shared/buildings';
import { deal } from '../shared/market';
import { claimCost, claimError, idx, inside, ownerAt, placementError, roadError } from '../shared/placement';
import { MARK_BERRIES, MARK_STONE, MARK_TREES, type Command } from '../shared/protocol';
import { RES, RESOURCES, RES_GEN, type Res } from '../shared/resources';
import { ERAS, HALL_FOR_ERA, TECH, canResearch, eraOf } from '../shared/tech';
import { isWater } from '../shared/worldgen';
import { finishResearch, moveBuilding, razeBuilding, startBuilding } from './towns';
import { disbandArmy, formArmy, orderArmy } from './army';
import { avail, relOf, setRel, storageCap, tradeLeft, type Town, type World } from './world';

const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isRes = (r: unknown): r is Res => typeof r === 'string' && (RES as readonly string[]).includes(r);

export const ownedProvinces = (w: World, t: Town) => w.provOwner.filter((o) => o === t.id).length;

const OFFER_TEXT: Record<string, string> = {
  friend: 'предложение дружбы',
  ally: 'предложение союза',
  truce: 'предложение перемирия на год',
  demand: 'притязание на вашу провинцию',
  aid: 'просьбу о помощи',
  peace: 'предложение мира',
};

/** Сколько стоит помощь в монетах — для репутации за подарки союзникам. */
const valueOf = (res: Res | 'gold', n: number) => (res === 'gold' ? n : n * RESOURCES[res].price);

/** Поместится ли ресурс на складе города. */
const canReceive = (w: World, t: Town, res: Res | 'gold', n: number) =>
  res === 'gold' || Object.values(t.res).reduce((s, v) => s + v, 0) + n <= storageCap(w, t);

/** Перемещает запас между городами. Проверки — до вызова. */
function sendStock(from: Town, to: Town, res: Res | 'gold', n: number) {
  if (res === 'gold') {
    from.gold -= n;
    to.gold += n;
  } else {
    from.res[res] -= n;
    to.res[res] += n;
  }
}

/** Подпись количества помощи: «100 монет», «50 древесины». */
const amountLabel = (res: Res | 'gold', n: number) => (res === 'gold' ? `${n} монет` : `${n} ${RES_GEN[res]}`);

/** Убирает все предложения между двумя городами с обоих списков. */
function purgeOffers(w: World, a: number, b: number) {
  for (const t of [w.towns.get(a), w.towns.get(b)]) {
    if (t) t.offers = t.offers.filter((o) => !((o.from === a && o.to === b) || (o.from === b && o.to === a)));
    if (t) t.offers = t.offers.filter((o) => o.until > w.tick);
  }
}

/** Граничит ли провинция с землёй города. */
const borders = (w: World, prov: number, townId: number) => w.map.provinces[prov]?.near.some((n) => w.provOwner[n] === townId) ?? false;

/** Провинцию можно продать, только если на ней ничего не стоит: здания остаются за продавцом. */
const provinceFree = (w: World, prov: number) => ![...w.buildings.values()].some((b) => w.footTiles(b).some((i) => w.map.province[i] === prov));

/** Земля под собственной ратушей — не товар. */
const hallProvinceOf = (w: World, townId: number) => {
  const t = w.towns.get(townId);
  const hall = t && w.buildings.get(t.hall);
  return hall ? w.map.province[idx(hall.x + 2, hall.y + 2)] : -1;
};

/** Политика между городами: предложения и решения по ним. */
function diplo(w: World, t: Town, cmd: Extract<Command, { k: 'diplo' }>, who: string): string | null {
  const other = int(cmd.to) ? w.towns.get(cmd.to) : undefined;
  if (!other || other.id === t.id) return 'Нет такого города';
  const rel = relOf(t, other.id);
  const hallOf = (town: Town) => w.buildings.get(town.hall);
  switch (cmd.act) {
    case 'propose': {
      const kind = cmd.kind;
      if (kind !== 'friend' && kind !== 'ally' && kind !== 'truce' && kind !== 'province' && kind !== 'demand' && kind !== 'aid' && kind !== 'peace') return 'Неверное предложение';
      if (other.offers.some((o) => o.from === t.id && o.kind === kind)) return 'Такое предложение уже отправлено';
      let provObj: { x: number; y: number } | undefined;
      if (kind === 'peace' && rel !== 'war') return 'Мириться можно, только пока идёт война с этим городом';
      if (rel === 'war' && kind !== 'peace') return 'Сначала заключите мир с этим городом';
      if (kind === 'friend' && rel !== 'neutral') return rel === 'truce' ? 'Сначала дождёмся конца перемирия' : 'Отношения уже оформлены';
      if (kind === 'ally' && (rel === 'ally' || rel === 'truce')) return rel === 'ally' ? 'Уже союзники' : 'Сначала дождёмся конца перемирия';
      if (kind === 'truce' && rel !== 'neutral') return 'Перемирие нужно только при нейтралитете — у нас и так договор';
      if (kind === 'province' || kind === 'demand') {
        if (!int(cmd.prov) || !w.map.provinces[cmd.prov]) return 'Нет такой провинции';
        if (kind === 'province' && (!int(cmd.price) || cmd.price < 1 || cmd.price > 1_000_000)) return 'Неверная цена';
        if (kind === 'demand' && rel === 'truce') return 'Во время перемирия землю не требуют';
        if (w.provOwner[cmd.prov] !== other.id) return 'Эта провинция не принадлежит городу';
        if (hallProvinceOf(w, other.id) === cmd.prov) return kind === 'demand' ? 'Нельзя требовать землю под ратушей' : 'Нельзя купить землю под ратушей';
        if (!provinceFree(w, cmd.prov)) return 'Сначала уберите постройки с этой земли';
        if (!borders(w, cmd.prov, t.id)) return 'Провинция не граничит с вашей землёй';
        provObj = w.map.provinces[cmd.prov];
      }
      if (kind === 'aid') {
        if (cmd.res !== 'gold' && !isRes(cmd.res)) return 'Неверная просьба';
        if (!int(cmd.n) || cmd.n < 1 || cmd.n > 100_000) return 'Неверное количество';
      }
      const offer = {
        id: w.nextId++, from: t.id, to: other.id, kind,
        ...(kind === 'province' ? { prov: cmd.prov, price: cmd.price } : {}),
        ...(kind === 'demand' ? { prov: cmd.prov } : {}),
        ...(kind === 'aid' ? { res: cmd.res, amount: cmd.n } : {}),
        until: w.tick + TICKS_PER_SEASON,
      };
      other.offers.push(offer);
      w.log(other, 'info', `${who} (${t.name}): ${kind === 'province' ? `предлагает ${cmd.price} монет за вашу провинцию` : kind === 'aid' ? `просит помощи: ${amountLabel(cmd.res!, cmd.n!)}` : OFFER_TEXT[kind]}`, provObj ?? hallOf(t));
      return null;
    }
    case 'accept':
    case 'reject': {
      const offer = int(cmd.offer) ? t.offers.find((o) => o.id === cmd.offer && o.from === other.id) : undefined;
      if (!offer) return 'Нет такого предложения';
      if (offer.until <= w.tick) {
        t.offers = t.offers.filter((o) => o.id !== offer.id);
        return 'Предложение устарело';
      }
      if (cmd.act === 'reject') {
        t.offers = t.offers.filter((o) => o.id !== offer.id);
        if (offer.kind === 'demand') {
          // Отказ притязанию охлаждает отношения и портит репутацию притязателя
          other.rep -= 3;
          if (rel === 'ally') setRel(t, other, 'friend');
          else if (rel === 'friend') setRel(t, other, 'neutral');
        }
        if (offer.kind === 'aid' && (rel === 'friend' || rel === 'ally')) t.rep -= 2;
        w.log(other, 'info', `${who} (${t.name}): отклонил ${offer.kind === 'province' ? 'предложение о выкупе провинции' : OFFER_TEXT[offer.kind]}`, hallOf(t));
        return null;
      }
      const what = offer.kind === 'province' ? 'выкуп провинции' : OFFER_TEXT[offer.kind];
      if (offer.kind === 'friend' && rel !== 'neutral') { purgeOffers(w, t.id, other.id); return 'Отношения уже оформлены'; }
      if (offer.kind === 'ally' && rel === 'ally') { purgeOffers(w, t.id, other.id); return 'Уже союзники'; }
      if (offer.kind === 'truce' && rel !== 'neutral') { purgeOffers(w, t.id, other.id); return 'Перемирие уже не нужно — отношения оформлены'; }
      if (offer.kind === 'peace') {
        if (rel !== 'war') { purgeOffers(w, t.id, other.id); return 'Война уже окончена'; }
        setRel(t, other, 'neutral');
        purgeOffers(w, t.id, other.id);
        w.log(t, 'good', `${who}: мир с городом ${other.name} заключён`, hallOf(other));
        w.log(other, 'good', `Город ${t.name} принял мир: война окончена`, hallOf(t));
        return null;
      }
      if (offer.kind === 'province') {
        // Предложил покупатель (other), принимает продавец (t) — деньги текут от покупателя к продавцу
        const p = offer.prov!;
        if (w.provOwner[p] !== t.id) { purgeOffers(w, t.id, other.id); return 'Провинция уже не принадлежит городу'; }
        if (hallProvinceOf(w, t.id) === p || !provinceFree(w, p)) { purgeOffers(w, t.id, other.id); return 'Эту землю уже нельзя продать'; }
        if (!borders(w, p, other.id)) return 'Провинция больше не граничит с землёй покупателя';
        if (other.gold < offer.price!) return `У покупателя не хватает: нужно ${offer.price} монет`;
        other.gold -= offer.price!;
        t.gold += offer.price!;
        other.claimed++;
        w.provOwner[p] = other.id;
        w.ch.provinces = true;
        purgeOffers(w, t.id, other.id);
        w.log(other, 'good', `Провинция выкуплена у города ${t.name} за ${offer.price} монет`, w.map.provinces[p]);
        w.log(t, 'info', `Город ${other.name} выкупил вашу провинцию за ${offer.price} монет`, w.map.provinces[p]);
        return null;
      }
      if (offer.kind === 'demand') {
        // Принимает владелец (t), провинция уходит притязателю (other) бесплатно
        const p = offer.prov!;
        if (w.provOwner[p] !== t.id) { purgeOffers(w, t.id, other.id); return 'Провинция уже не принадлежит городу'; }
        if (hallProvinceOf(w, t.id) === p || !provinceFree(w, p)) { purgeOffers(w, t.id, other.id); return 'Эту землю уже нельзя отдать'; }
        if (!borders(w, p, other.id)) return 'Провинция больше не граничит с землёй притязателя';
        w.provOwner[p] = other.id;
        other.claimed++;
        w.ch.provinces = true;
        purgeOffers(w, t.id, other.id);
        w.log(other, 'good', `Город ${t.name} уступил вам провинцию по притязанию`, w.map.provinces[p]);
        w.log(t, 'info', `Притязание города ${other.name}: провинция отошла ему`, w.map.provinces[p]);
        return null;
      }
      if (offer.kind === 'aid') {
        // Просил other, помогает t
        const res = offer.res!;
        const n = offer.amount!;
        if (res === 'gold' && t.gold < n) return `Нужно ${n} монет`;
        if (res !== 'gold' && avail(t, res) < n) return `На складе не хватает: ${RESOURCES[res].name.toLowerCase()}`;
        if (!canReceive(w, other, res, n)) return 'Городу не поместится на складе';
        sendStock(t, other, res, n);
        if (rel === 'friend' || rel === 'ally') t.rep += Math.min(3, Math.floor(valueOf(res, n) / 150));
        purgeOffers(w, t.id, other.id);
        w.log(other, 'good', `Город ${t.name} прислал помощь: ${amountLabel(res, n)}`, hallOf(t));
        w.log(t, 'good', `${who}: отправлена помощь городу ${other.name} — ${amountLabel(res, n)}`, hallOf(other));
        return null;
      }
      if (offer.kind === 'friend') setRel(t, other, 'friend');
      if (offer.kind === 'ally') {
        setRel(t, other, 'ally');
        delete t.truceUntil[other.id];
        delete other.truceUntil[t.id];
      }
      if (offer.kind === 'truce') {
        setRel(t, other, 'truce');
        const until = w.tick + TICKS_PER_YEAR;
        t.truceUntil[other.id] = until;
        other.truceUntil[t.id] = until;
      }
      purgeOffers(w, t.id, other.id);
      w.log(t, 'good', `${who}: принято — ${what} с городом ${other.name}`, hallOf(other));
      w.log(other, 'good', `Город ${t.name} принял: ${what}`, hallOf(t));
      return null;
    }
    case 'cancel': {
      const offer = int(cmd.offer) ? other.offers.find((o) => o.id === cmd.offer && o.from === t.id) : undefined;
      if (!offer) return 'Нет такого предложения';
      other.offers = other.offers.filter((o) => o.id !== offer.id);
      w.log(other, 'info', `${t.name} отозвал своё предложение`, hallOf(t));
      return null;
    }
    case 'gift': {
      if (rel === 'war') return 'Нельзя одаривать врага во время войны';
      const res = cmd.res;
      if (res !== 'gold' && !isRes(res)) return 'Неверный подарок';
      if (!int(cmd.n) || cmd.n < 1 || cmd.n > 100_000) return 'Неверное количество';
      const n = cmd.n;
      if (res === 'gold' && t.gold < n) return `Нужно ${n} монет`;
      if (res !== 'gold' && avail(t, res) < n) return `На складе не хватает: ${RESOURCES[res].name.toLowerCase()}`;
      if (!canReceive(w, other, res, n)) return 'Городу не поместится на складе';
      sendStock(t, other, res, n);
      if (rel === 'friend' || rel === 'ally') t.rep += Math.min(3, Math.floor(valueOf(res, n) / 150));
      w.log(other, 'good', `${t.name} прислал подарок: ${amountLabel(res, n)}`, hallOf(t));
      w.log(t, 'good', `${who}: подарок городу ${other.name} — ${amountLabel(res, n)}`, hallOf(other));
      return null;
    }
    case 'war': {
      if (rel === 'war') return 'Война уже идёт';
      if (rel === 'truce') return 'Во время перемирия войну объявить нельзя';
      // Предательство союзника бьёт по репутации сильнее войны с нейтралом
      t.rep -= rel === 'ally' ? 15 : rel === 'friend' ? 8 : 3;
      setRel(t, other, 'war');
      purgeOffers(w, t.id, other.id);
      w.log(t, 'bad', `${who}: объявлена война городу ${other.name}`, hallOf(other));
      w.log(other, 'bad', `Город ${t.name} объявил вам войну!`, hallOf(t));
      return null;
    }
    case 'break': {
      if (rel === 'war') return 'Войну заканчивают миром или победой';
      if (rel === 'neutral') return 'Отношений нет — рвать нечего';
      if (rel === 'truce') return 'Перемирие нельзя нарушить досрочно';
      const was = rel === 'ally' ? 'союз' : 'дружбу';
      setRel(t, other, 'neutral');
      purgeOffers(w, t.id, other.id);
      t.rep -= rel === 'ally' ? 12 : 4;
      w.log(t, 'info', `${who}: разорван ${was} с городом ${other.name}`, hallOf(other));
      w.log(other, 'bad', `Город ${t.name} разорвал ${was} с вами`, hallOf(t));
      return null;
    }
  }
}

/** Выполняет команду от имени города. Возвращает причину отказа или null. */
export function run(w: World, t: Town, cmd: Command, who: string): string | null {
  setSize(w.map.size);
  const own = (id: number) => {
    const b = int(id) ? w.buildings.get(id) : undefined;
    return b && b.town === t.id ? b : null;
  };
  switch (cmd.k) {
    case 'build': {
      const def = Object.hasOwn(BUILDINGS, cmd.b) ? BUILDINGS[cmd.b as Kind] : undefined;
      if (!def || cmd.b === 'townhall' || !int(cmd.r) || cmd.r < 0 || cmd.r > 3) return 'Такого здания нет';
      if (def.tech && !t.techs.includes(def.tech)) return `Сначала изучите: ${TECH[def.tech].name.toLowerCase()}`;
      const hall = w.buildings.get(t.hall)!;
      const err = placementError(w, cmd.b, cmd.x, cmd.y, cmd.r, t.id, w.regionAt(...w.door(hall)));
      if (err) return err;
      if (def.gold && t.gold < def.gold) return `Нужно ${def.gold} монет`;
      t.gold -= def.gold ?? 0;
      const nb = startBuilding(w, t, cmd.b, cmd.x, cmd.y, cmd.r);
      // Копия существующего здания: те же настройки, что у образца
      if (int(cmd.want)) nb.want = Math.max(0, Math.min(def.jobs, cmd.want));
      if (cmd.prio) nb.prio = true;
      if (cmd.b === 'field' && (cmd.crop === 'turnip' || cmd.crop === 'wheat')) nb.crop = cmd.crop;
      return null;
    }
    case 'move': {
      const b = own(cmd.id);
      if (!b) return 'Это не ваше здание';
      if (b.kind === 'townhall') return 'Ратушу переместить нельзя';
      if (!int(cmd.r) || cmd.r < 0 || cmd.r > 3) return 'Неверный поворот';
      if (b.x === cmd.x && b.y === cmd.y && b.rot === cmd.r) return 'Здание уже на этом месте';
      const hall = w.buildings.get(t.hall)!;
      const err = placementError(w, b.kind, cmd.x, cmd.y, cmd.r, t.id, w.regionAt(...w.door(hall)), undefined, b.id);
      if (err) return err;
      if (t.gold < MOVE_COST) return `Нужно ${MOVE_COST} монет`;
      t.gold -= MOVE_COST;
      moveBuilding(w, b, cmd.x, cmd.y, cmd.r);
      return null;
    }
    case 'road': {
      if (!Array.isArray(cmd.tiles) || cmd.tiles.length > 300) return 'Слишком длинная дорога';
      let last: string | null = null;
      let placed = 0;
      let bridge = false;
      // Дорогу можно вести через землю друзей и союзников
      const allow = new Set(Object.entries(t.rel).filter(([, r]) => r === 'friend' || r === 'ally').map(([id]) => Number(id)));
      for (const i of cmd.tiles) {
        if (!int(i) || i < 0 || i >= SIZE * SIZE) continue;
        const err = roadError(w, i, t.id, allow);
        if (err) {
          last = err;
          continue;
        }
        const water = isWater(w.map.terrain[i]);
        const cost = water ? BRIDGE_COST : ROAD_COST;
        if (t.gold < cost) {
          last = 'Не хватает монет на дорогу';
          break;
        }
        t.gold -= cost;
        w.road[i] = 1;
        if (w.obj[i]) w.setObj(i, 0, 0);
        w.ch.tiles.add(i);
        placed++;
        bridge ||= water;
      }
      if (bridge) w.relabel();
      return placed ? null : (last ?? 'Здесь нельзя проложить дорогу');
    }
    case 'unroad': {
      if (!Array.isArray(cmd.tiles) || cmd.tiles.length > 2000) return 'Слишком большой участок';
      let bridge = false;
      for (const i of cmd.tiles) {
        if (!int(i) || i < 0 || i >= SIZE * SIZE || !w.road[i] || ownerAt(w, i) !== t.id) continue;
        w.road[i] = 0;
        w.ch.tiles.add(i);
        bridge ||= isWater(w.map.terrain[i]);
      }
      if (bridge) w.relabel();
      return null;
    }
    case 'raze': {
      const b = own(cmd.id);
      if (!b) return 'Это не ваше здание';
      if (b.kind === 'townhall') return 'Ратушу снести нельзя';
      // Снаряжение стражи сносят вместе с башней — инструменты возвращаются на склад
      if (b.kind === 'tower') t.res.tools += b.equip;
      razeBuilding(w, b);
      w.log(t, 'info', `${who}: снос — ${BUILDINGS[b.kind].name.toLowerCase()}`, b);
      return null;
    }
    case 'mark': {
      const { x0, y0, x1, y1, what, on } = cmd;
      if (![x0, y0, x1, y1, what].every(int)) return 'Неверный участок';
      let n = 0;
      for (let y = Math.max(0, Math.min(y0, y1)); y <= Math.min(SIZE - 1, Math.max(y0, y1)); y++) {
        for (let x = Math.max(0, Math.min(x0, x1)); x <= Math.min(SIZE - 1, Math.max(x0, x1)); x++) {
          const i = idx(x, y);
          if (ownerAt(w, i) !== t.id) continue;
          if (!on) {
            if (w.mark[i] === t.id) w.setMark(i, 0);
            continue;
          }
          const o = w.obj[i];
          const fits =
            (what & MARK_TREES && isTree(o)) ||
            (what & MARK_STONE && o === Obj.stone) ||
            (what & MARK_BERRIES && o === Obj.bush && w.amt[i] >= 100);
          if (fits && !w.mark[i]) {
            w.setMark(i, t.id);
            n++;
          }
        }
      }
      return on && !n ? 'Здесь нечего собирать' : null;
    }
    case 'claim': {
      const err = int(cmd.p) ? claimError(w, cmd.p, t.id) : 'Нет такой провинции';
      if (err) return err;
      const cost = claimCost(ownedProvinces(w, t));
      if (t.gold < cost) return `Нужно ${cost} монет`;
      t.gold -= cost;
      t.claimed++;
      w.provOwner[cmd.p] = t.id;
      w.ch.provinces = true;
      w.log(t, 'good', `${who}: присоединена новая провинция`, w.map.provinces[cmd.p]);
      return null;
    }
    case 'upgrade': {
      const b = w.buildings.get(t.hall);
      if (!b || !b.done || b.kind !== 'townhall') return 'Ратуша не готова';
      if (b.lvl >= HALL_MAX) return 'Ратуша уже максимального уровня';
      const up = HALL_UPGRADES[b.lvl - 1];
      if (eraOf(t.techs) < up.era) return `Откроется в эпохе «${ERAS[up.era].name}»`;
      if (t.gold < up.gold) return `Нужно ${up.gold} монет`;
      const lack = (Object.entries(up.cost) as [Res, number][]).filter(([r, n]) => avail(t, r) < n);
      if (lack.length) {
        return `Не хватает: ${lack.map(([r, n]) => `${n} ${RES_GEN[r]}`).join(', ')}`;
      }
      t.gold -= up.gold;
      for (const [r, n] of Object.entries(up.cost) as [Res, number][]) t.res[r] -= n;
      b.lvl++;
      w.touch(b);
      w.log(t, 'good', `Ратуша улучшена до ${b.lvl}-го уровня`, b);
      return null;
    }
    case 'staff': {
      const b = own(cmd.id);
      if (!b || !int(cmd.n)) return 'Это не ваше здание';
      b.want = Math.max(0, Math.min(BUILDINGS[b.kind].jobs, cmd.n));
      w.touch(b);
      return null;
    }
    case 'prio': {
      const b = own(cmd.id);
      if (!b) return 'Это не ваше здание';
      b.prio = !!cmd.on;
      w.touch(b);
      return null;
    }
    case 'crop': {
      const b = own(cmd.id);
      if (!b || b.kind !== 'field' || (cmd.c !== 'turnip' && cmd.c !== 'wheat')) return 'Это не поле';
      if (b.crop !== cmd.c) {
        b.crop = cmd.c;
        b.plots.fill(0);
        w.touch(b);
      }
      return null;
    }
    case 'research': {
      if (!Object.hasOwn(TECH, cmd.id)) return 'Нет такой технологии';
      const hallB = w.buildings.get(t.hall);
      const hl = hallB?.lvl ?? 1;
      const needHall = HALL_FOR_ERA[TECH[cmd.id].era];
      if (hl < needHall) return `Сначала улучшите ратушу до ${needHall}-го уровня`;
      if (!canResearch(cmd.id, t.techs, hl)) return 'Технология пока недоступна';
      t.research = cmd.id;
      finishResearch(w, t);
      return null;
    }
    case 'trade': {
      if (!isRes(cmd.r) || !int(cmd.n) || cmd.n === 0 || Math.abs(cmd.n) > 200) return 'Неверная сделка';
      const n = cmd.n;
      if (tradeLeft(w, t) < Math.abs(n)) return 'Торговцы заняты до следующего сезона';
      if (n < 0 && avail(t, cmd.r) < -n) return `На складе не хватает: ${RESOURCES[cmd.r].name.toLowerCase()}`;
      if (n > 0 && t.res[cmd.r] + n > storageCap(w, t)) return 'Не хватит места на складе';
      const d = deal(cmd.r, w.market[cmd.r], n);
      if (t.gold + d.gold < 0) return `Нужно ${-d.gold} монет`;
      t.gold += d.gold;
      t.res[cmd.r] += n;
      w.market[cmd.r] = d.mult;
      t.traded += Math.abs(n);
      t.tradedTotal += Math.abs(n);
      return null;
    }
    case 'minfree': {
      if (!int(cmd.n)) return 'Неверное число';
      t.minFree = Math.max(0, Math.min(30, cmd.n));
      return null;
    }
    case 'rename': {
      const name = typeof cmd.name === 'string' ? cmd.name.trim() : '';
      if (!name) return 'Название не может быть пустым';
      if (name.length > 24) return 'Слишком длинное название (до 24 символов)';
      if (name === t.name) return null;
      t.name = name;
      w.log(t, 'good', `Город переименован: теперь он — ${name}`);
      return null;
    }
    case 'diplo':
      return diplo(w, t, cmd, who);
    case 'army': {
      if (cmd.act === 'form') return formArmy(w, t, cmd.n ?? 0);
      if (cmd.act === 'disband') return int(cmd.id) ? disbandArmy(w, t, cmd.id!) : 'Нет такой дружины';
      if (cmd.act === 'target') return int(cmd.id) && int(cmd.prov) ? orderArmy(w, t, cmd.id!, cmd.prov!) : 'Неверный приказ';
      return 'Неизвестный приказ';
    }
    case 'found':
      return 'Город уже основан';
  }
  return 'Неизвестная команда';
}

/** Проверка координат, пришедших по сети. */
export const okCell = (x: unknown, y: unknown) => int(x) && int(y) && inside(x, y);
