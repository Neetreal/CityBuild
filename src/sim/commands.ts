// Команды игроков. Клиенту не доверяем: каждая проверяется здесь.
import { SIZE, setSize } from '../shared/config';
import { BRIDGE_COST, BUILDINGS, HALL_MAX, HALL_UPGRADES, MOVE_COST, Obj, ROAD_COST, isTree, type Kind } from '../shared/buildings';
import { deal } from '../shared/market';
import { claimCost, claimError, idx, inside, ownerAt, placementError, roadError } from '../shared/placement';
import { MARK_BERRIES, MARK_STONE, MARK_TREES, type Command } from '../shared/protocol';
import { RES, RESOURCES, RES_GEN, type Res } from '../shared/resources';
import { ERAS, HALL_FOR_ERA, TECH, canResearch, eraOf } from '../shared/tech';
import { isWater } from '../shared/worldgen';
import { finishResearch, moveBuilding, razeBuilding, startBuilding } from './towns';
import { avail, storageCap, tradeLeft, type Town, type World } from './world';

const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isRes = (r: unknown): r is Res => typeof r === 'string' && (RES as readonly string[]).includes(r);

export const ownedProvinces = (w: World, t: Town) => w.provOwner.filter((o) => o === t.id).length;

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
      for (const i of cmd.tiles) {
        if (!int(i) || i < 0 || i >= SIZE * SIZE) continue;
        const err = roadError(w, i, t.id);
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
    case 'found':
      return 'Город уже основан';
  }
  return 'Неизвестная команда';
}

/** Проверка координат, пришедших по сети. */
export const okCell = (x: unknown, y: unknown) => int(x) && int(y) && inside(x, y);
