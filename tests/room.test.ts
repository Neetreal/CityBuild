import { describe, expect, it } from 'vitest';
import type { ClientMsg, Command, Hello, ServerMsg } from '../src/shared/protocol';
import { Room, type Conn, type Player } from '../src/room/room';
import { hallProvince, hallSite, idx, inside, placementError } from '../src/shared/placement';
import { World } from '../src/sim/world';
import { settle } from './bot';
import { setSize } from '../src/shared/config';
import { step as simStep } from '../src/sim/towns';

// Шаг мира напрямую (Room в frame() делает то же самое по таймеру).
const stepWorld = (w: World) => {
  setSize(w.map.size);
  simStep(w);
};

class Wire implements Conn {
  readyState = 1;
  bufferedAmount = 0;
  readonly box: ServerMsg[] = [];
  send(text: string) {
    this.box.push(JSON.parse(text) as ServerMsg);
  }
  close() {
    this.readyState = 3;
  }
  terminate() {
    this.close();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms: number) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (f()) return true;
    await wait(50);
  }
  return false;
};

const hello = (name: string): Omit<Hello, 'v'> => ({ name, color: '', token: '', own: false });

/** Место для дома рядом с ратушей — так же, как его ищет настоящий игрок. */
function spotNear(w: World, town: number): [number, number] {
  const hall = [...w.buildings.values()].find((b) => b.kind === 'townhall' && b.town === town)!;
  for (let r = 3; r < 30; r++) {
    for (let y = hall.y - r; y <= hall.y + r; y++) {
      for (let x = hall.x - r; x <= hall.x + r; x++) {
        if (!placementError(w, 'house', x, y, 0, town)) return [x, y];
      }
    }
  }
  throw new Error('Рядом с ратушей нет места для дома');
}

describe('свои города', () => {
  it('входящий получает выбор, земля у каждого города своя', () => {
    const w = new World('города');
    const room = new Room('ГОРОДА', w);
    const a = new Wire();
    const b = new Wire();
    const pa = room.join(a, hello('Аня')) as Player;
    const pb = room.join(b, hello('Боря')) as Player;
    try {
      // Городов пока нет — у обоих города тоже нет
      expect(pa.town).toBe(0);
      expect(pb.town).toBe(0);

      // Аня основывает город
      const at1 = hallSite(w, w.map.starts[0])!;
      room.handle(pa, { k: 'cmd', c: { k: 'found', x: at1.x, y: at1.y, r: 0, name: 'Берёзовый Яр' } });
      const first = [...w.towns.values()][0];
      expect(pa.town).toBe(first.id);
      expect(pa.towns).toEqual([first.id]);
      // Борю в город не поселили — он сам выбирает
      expect(pb.town).toBe(0);

      // Боря входит в город Ани и строит у неё дом
      room.handle(pb, { k: 'switch', id: first.id });
      expect(pb.town).toBe(first.id);
      const [hx, hy] = spotNear(w, first.id);
      room.handle(pb, { k: 'cmd', c: { k: 'build', b: 'house', x: hx, y: hy, r: 0 } });
      expect(b.box.some((m) => m.k === 'reject')).toBe(false);
      expect([...w.buildings.values()].filter((q) => q.kind === 'house').length).toBe(1);

      // Потом Боря основывает свой город — теперь у каждого свой
      const at2 = w.map.starts.slice(1).map((s) => hallSite(w, s)).find((s) => s)!;
      room.handle(pb, { k: 'cmd', c: { k: 'found', x: at2.x, y: at2.y, r: 0, name: 'Второй берег' } });
      const second = [...w.towns.values()][1];
      expect(pb.towns).toEqual([second.id]);
      expect(pb.town).toBe(second.id);
      // Аня осталась в своём городе
      expect(pa.town).toBe(first.id);

      // Чужую землю Аня не застроит: активен её первый город
      const [fx, fy] = spotNear(w, second.id);
      expect(placementError(w, 'house', fx, fy, 0, first.id)).toBe('Это не ваша земля');
      room.handle(pa, { k: 'cmd', c: { k: 'build', b: 'house', x: fx, y: fy, r: 0 } });
      expect(a.box.some((m) => m.k === 'reject' && m.text.includes('ваша земля'))).toBe(true);
      // И дом в чужом городе не вырос
      expect([...w.buildings.values()].filter((q) => q.kind === 'house').length).toBe(1);
    } finally {
      room.leave(pa, a);
      room.leave(pb, b);
    }
  });

  it('новый город стоит 100 золота и требует своей земли рядом', () => {
    const w = new World('расходы');
    const room = new Room('РАСХОДЫ', w);
    const a = new Wire();
    const pa = room.join(a, hello('Аня')) as Player;
    const rejects = () => a.box.filter((m) => m.k === 'reject');
    try {
      // Первый город — бесплатно
      const at1 = hallSite(w, w.map.starts[0])!;
      room.handle(pa, { k: 'cmd', c: { k: 'found', x: at1.x, y: at1.y, r: 0, name: 'Берёзовый Яр' } });
      const first = [...w.towns.values()][0];
      expect(pa.towns).toEqual([first.id]);
      expect(first.gold).toBe(300);
      expect(rejects()).toHaveLength(0);

      // Место, валидное без правила дистанции, но далёкое от своей земли
      let far: { x: number; y: number } | null = null;
      let farErr = '';
      for (let y = 4; y < 136 && !far; y++) {
        for (let x = 4; x < 136; x++) {
          if (placementError(w, 'townhall', x, y, 0, 0) !== null) continue;
          const err = placementError(w, 'townhall', x, y, 0, 0, 0, [first.id]);
          if (err === null) continue;
          far = { x, y };
          farErr = err;
          break;
        }
      }
      expect(far).not.toBeNull();
      expect(farErr).toBe('Не дальше двух провинций от своей земли');
      room.handle(pa, { k: 'cmd', c: { k: 'found', x: far!.x, y: far!.y, r: 0, name: 'Дальний' } });
      expect(rejects().at(-1)?.text).toContain('своей земли');
      expect(w.towns.size).toBe(1);
      expect(first.gold).toBe(300);

      // Рядом со своей землёй — место годится
      let near: { x: number; y: number } | null = null;
      for (let y = 4; y < 136 && !near; y++) {
        for (let x = 4; x < 136; x++) {
          if (placementError(w, 'townhall', x, y, 0, 0, 0, [first.id]) === null) {
            near = { x, y };
            break;
          }
        }
      }
      expect(near).not.toBeNull();

      // Единица — провинция: место в соседней провинции, но дальше трёх клеток от своей земли,
      // по клеткам не прошло бы, по провинциям — проходит
      let provFar: { x: number; y: number } | null = null;
      for (let y = 4; y < 136 && !provFar; y++) {
        for (let x = 4; x < 136; x++) {
          if (placementError(w, 'townhall', x, y, 0, 0, 0, [first.id]) !== null) continue;
          let byTiles = false;
          for (let ty = y - 3; ty < y + 4 && !byTiles; ty++) {
            for (let tx = x - 3; tx < x + 4; tx++) {
              if (!inside(tx, ty)) continue;
              const p = w.map.province[idx(tx, ty)];
              if (p >= 0 && w.provOwner[p] === first.id) {
                byTiles = true;
                break;
              }
            }
          }
          if (!byTiles) provFar = { x, y };
        }
      }
      expect(provFar).not.toBeNull();

      // Годное место, но без денег — отказ
      first.gold = 50;
      room.handle(pa, { k: 'cmd', c: { k: 'found', x: near!.x, y: near!.y, r: 0, name: 'Рядом' } });
      expect(rejects().at(-1)?.text).toContain('100');
      expect(w.towns.size).toBe(1);
      expect(first.gold).toBe(50);

      // С деньгами — основан, ровно 100 списано
      first.gold = 150;
      const before = rejects().length;
      room.handle(pa, { k: 'cmd', c: { k: 'found', x: near!.x, y: near!.y, r: 0, name: 'Рядом' } });
      expect(rejects()).toHaveLength(before);
      expect(w.towns.size).toBe(2);
      expect(first.gold).toBe(50);
      expect(pa.towns).toHaveLength(2);
      expect(pa.town).toBe([...w.towns.values()][1].id);
    } finally {
      room.leave(pa, a);
    }
  });
});

describe('боты', () => {
  it('при создании комнаты боты основывают свои города на разных стартовых точках', () => {
    const w = new World('боты');
    const room = new Room('БОТЫ', w, { bots: 2, cap: 3, level: 'medium' });
    const bots = [...room.players.values()].filter((p) => p.bot);
    expect(bots).toHaveLength(2);
    expect(w.towns.size).toBe(2);
    expect(new Set(bots.map((p) => p.color)).size).toBe(2);
    expect(new Set(bots.map((p) => p.town)).size).toBe(2);
    for (const p of bots) expect(w.towns.get(p.town)?.name).toBeTruthy();
    expect(room.cap).toBe(3);
    expect(room.info().bots).toBe(2);
    room.stop();
  });

  it('ботов больше, чем стартовых точек, не бывает; настройки режутся по краям', () => {
    const w = new World('потолок');
    const room = new Room('ПОТОЛОК', w, { bots: 99, cap: 99 });
    expect(room.cap).toBe(8);
    expect([...room.players.values()].filter((p) => p.bot).length).toBeLessThanOrEqual(w.map.starts.length);
    expect([...room.players.values()].filter((p) => p.bot).length).toBeGreaterThan(0);
    room.stop();
  });

  it('лимит игроков: сверх cap не пускаем, но вернувшийся по ключу проходит', () => {
    const w = new World('лимит');
    const room = new Room('ЛИМИТ', w, { bots: 1, cap: 1 });
    const a = new Wire();
    const pa = room.join(a, hello('Аня')) as Player;
    expect(typeof pa).toBe('object');
    const b = new Wire();
    const denied = room.join(b, hello('Боря'));
    expect(typeof denied).toBe('string');
    expect(denied).toContain('уже 1 игрок');
    // Тот же игрок по своему ключу снова заходит свободно (сначала старое соединение закрылось)
    room.leave(pa, a);
    const a2 = new Wire();
    const again = room.join(a2, { name: 'Аня', color: '', token: pa.token, own: false });
    expect(typeof again).toBe('object');
    room.stop();
  });

  it('бот развивает свой город сам: появляются здания и жители работают', () => {
    const w = new World('развитие');
    const room = new Room('РАЗВИТИЕ', w, { bots: 1, cap: 2 });
    const bot = [...room.players.values()].find((p) => p.bot)!;
    const town = w.towns.get(bot.town)!;
    const YEAR = 4800;
    for (let k = 0; k < YEAR * 2; k++) {
      stepWorld(w);
      if (w.tick % 50 === 0) room.thinkBots();
    }
    const buildings = [...w.buildingsOf(town.id)];
    expect(buildings.length).toBeGreaterThan(4);
    expect(buildings.some((b) => b.kind === 'house')).toBe(true);
    expect(buildings.some((b) => b.done)).toBe(true);
    expect([...w.citizensOf(town.id)].length).toBeGreaterThan(0);
    room.stop();
  });

  it('если человек зашёл управлять бот-городом, бот в него не вмешивается', () => {
    const w = new World('хозяин');
    const room = new Room('ХОЗЯИН', w, { bots: 1, cap: 2 });
    const bot = [...room.players.values()].find((p) => p.bot)!;
    const town = w.towns.get(bot.town)!;
    const wire = new Wire();
    const human = room.join(wire, hello('Аня')) as Player;
    human.town = town.id;
    const before = [...w.buildingsOf(town.id)].length;
    // Продвигаем тики за порог thinkBots и думаем: бот обязан промолчать
    for (let k = 0; k < 60; k++) stepWorld(w);
    room.thinkBots();
    expect([...w.buildingsOf(town.id)]).toHaveLength(before);
    // Человек ушёл — бот снова получает голос (тик-порог пройден ещё раз)
    human.town = 0;
    for (let k = 0; k < 1200; k++) {
      stepWorld(w);
      if (w.tick % 50 === 0) room.thinkBots();
    }
    expect([...w.buildingsOf(town.id)].length).toBeGreaterThan(before);
    room.stop();
  });

  it('боты и лимит переживают сохранение и восстановление комнаты', () => {
    const w = new World('память');
    const room = new Room('ПАМЯТЬ', w, { bots: 2, cap: 4 });
    const file = room.toFile();
    const restored = Room.restore(file);
    expect(restored.cap).toBe(4);
    expect([...restored.players.values()].filter((p) => p.bot)).toHaveLength(2);
    expect(restored.world.towns.size).toBe(2);
    expect(() => restored.thinkBots()).not.toThrow();
    room.stop();
    restored.stop();
  });

  it('лёгкая сложность доходит до ботов и переживает сохранение', () => {
    const w = new World('лёгкие');
    const room = new Room('ЛЁГКИЕ', w, { bots: 2, cap: 4, level: 'easy' });
    expect(room.level).toBe('easy');
    const bots = [...room.players.values()].filter((p) => p.bot);
    expect(bots).toHaveLength(2);
    for (const p of bots) expect(p.level).toBe('easy');
    expect(room.info().level).toBe('easy');
    const restored = Room.restore(room.toFile());
    expect(restored.level).toBe('easy');
    for (const p of [...restored.players.values()].filter((q) => q.bot)) expect(p.level).toBe('easy');
    expect(() => restored.thinkBots()).not.toThrow();
    room.stop();
    restored.stop();
  });

  it('лёгкий бот развивается, но не уходит дальше второй эпохи', () => {
    const w = new World('спокойный');
    const room = new Room('СПОКОЙ', w, { bots: 1, cap: 2, level: 'easy' });
    const bot = [...room.players.values()].find((p) => p.bot)!;
    const town = w.towns.get(bot.town)!;
    const YEAR = 4800;
    for (let k = 0; k < YEAR * 2; k++) {
      stepWorld(w);
      if (w.tick % 50 === 0) room.thinkBots();
    }
    const buildings = [...w.buildingsOf(town.id)];
    const hall = w.buildings.get(town.hall)!;
    expect(buildings.length).toBeGreaterThan(2);
    expect([...w.citizensOf(town.id)].length).toBeGreaterThan(0);
    expect(hall.lvl).toBeLessThanOrEqual(2);
    expect(town.techs).not.toContain('metallurgy');
    room.stop();
  });

  it('сложная сложность доходит до ботов и переживает сохранение', () => {
    const w = new World('жёсткие');
    const room = new Room('ЖЁСТКИЕ', w, { bots: 2, cap: 4, level: 'hard' });
    expect(room.level).toBe('hard');
    for (const p of [...room.players.values()].filter((q) => q.bot)) expect(p.level).toBe('hard');
    expect(room.info().level).toBe('hard');
    const restored = Room.restore(room.toFile());
    expect(restored.level).toBe('hard');
    for (const p of [...restored.players.values()].filter((q) => q.bot)) expect(p.level).toBe('hard');
    expect(() => restored.thinkBots()).not.toThrow();
    room.stop();
    restored.stop();
  });

  it('сложный бот за два года развивается не слабее среднего', () => {
    const run = (level: 'medium' | 'hard') => {
      const w = new World('развитие');
      const room = new Room('ХАРД', w, { bots: 1, cap: 2, level });
      const bot = [...room.players.values()].find((p) => p.bot)!;
      const town = w.towns.get(bot.town)!;
      const YEAR = 4800;
      for (let k = 0; k < YEAR * 2; k++) {
        stepWorld(w);
        room.thinkBots();
      }
      const out = { buildings: [...w.buildingsOf(town.id)].length, pop: [...w.citizensOf(town.id)].length };
      room.stop();
      return out;
    };
    const medium = run('medium');
    const hard = run('hard');
    expect(hard.buildings).toBeGreaterThan(medium.buildings);
    expect(hard.pop).toBeGreaterThanOrEqual(medium.pop);
  });
});

describe('сбой симуляции', () => {
  it('останавливает время, объясняет игроку, и после починки игра идёт дальше', async () => {
    const w = new World('сбой');
    settle(w);
    const room = new Room('СБОЙ1', w);
    const wire = new Wire();
    const joined = room.join(wire, { name: 'Аня', color: '', token: '', own: false } satisfies Omit<Hello, 'v'>);
    expect(typeof joined === 'string' ? joined : '').toBe('');
    const p = joined as Player;
    try {
      // Ломаем карту: следующий шаг симуляции споткнётся о неё
      const map = w.map;
      (w as unknown as { map: null }).map = null;
      expect(await until(() => wire.box.some((m) => m.k === 'speed' && m.v === 0), 8000)).toBe(true);
      expect(wire.box.some((m) => m.k === 'chat' && m.text.includes('сбой'))).toBe(true);
      const frozen = w.tick;
      await wait(400);
      expect(w.tick).toBe(frozen);
      // Починили — игрок снимает паузу, время снова идёт
      (w as unknown as { map: typeof map }).map = map;
      room.handle(p, { k: 'speed', v: 1 } satisfies ClientMsg);
      expect(await until(() => w.tick > frozen + 2, 8000)).toBe(true);
    } finally {
      room.leave(p, wire);
    }
  }, 30000);
});

describe('провинции вокруг ратуши', () => {
  it('новую ратушу ставят не дальше двух провинций от своей', () => {
    const w = new World('граница');
    const room = new Room('ГРАНИЦА', w);
    const a = new Wire();
    const pa = room.join(a, hello('Аня')) as Player;
    try {
      const at = hallSite(w, w.map.starts[0])!;
      room.handle(pa, { k: 'cmd', c: { k: 'found', x: at.x, y: at.y, r: 0, name: 'Яр' } });
      const first = [...w.towns.values()][0];
      // Расстояния от ратуши по соседним провинциям
      const hall = hallProvince(w, first.id);
      const dist = new Map<number, number>([[hall, 0]]);
      let front = [hall];
      while (front.length) {
        const next: number[] = [];
        for (const p of front) {
          for (const q of w.map.provinces[p].near) {
            if (dist.has(q)) continue;
            dist.set(q, (dist.get(p) ?? 0) + 1);
            next.push(q);
          }
        }
        front = next;
      }
      // Место под ратушу целиком в одной провинции на заданном расстоянии
      const spot = (d: number) => {
        for (let y = 4; y < 136; y++) {
          for (let x = 4; x < 136; x++) {
            const p = w.map.province[idx(x, y)];
            if (dist.get(p) !== d) continue;
            let whole = true;
            for (let yy = y; yy < y + 4 && whole; yy++) {
              for (let xx = x; xx < x + 4; xx++) if (w.map.province[idx(xx, yy)] !== p) whole = false;
            }
            if (!whole) continue;
            if (placementError(w, 'townhall', x, y, 0, 0) !== null) continue;
            return { x, y };
          }
        }
        return null;
      };
      const two = spot(2);
      const three = spot(3);
      expect(two).not.toBeNull();
      expect(placementError(w, 'townhall', two!.x, two!.y, 0, 0, 0, [first.id])).toBeNull();
      expect(three).not.toBeNull();
      expect(placementError(w, 'townhall', three!.x, three!.y, 0, 0, 0, [first.id])).toBe('Не дальше двух провинций от своей земли');
    } finally {
      room.leave(pa, a);
    }
  });

  it('землю покупают не дальше уровня ратуши, а ратушу улучшают по эпохам', () => {
    // На этой карте от ратушки есть цепочка провинций длиной шесть
    const w = new World('города');
    const room = new Room('ПОКУПКА', w);
    const a = new Wire();
    const pa = room.join(a, hello('Аня')) as Player;
    const rejects = () => a.box.filter((m) => m.k === 'reject');
    const cmd = (c: Command) => room.handle(pa, { k: 'cmd', c });
    try {
      const at = hallSite(w, w.map.starts[0])!;
      cmd({ k: 'found', x: at.x, y: at.y, r: 0, name: 'Яр' });
      const t = [...w.towns.values()][0];
      const hallB = w.buildings.get(t.hall)!;
      t.gold = 99999;
      Object.assign(t.res, { wood: 999, stone: 999, clay: 999, ore: 999, iron: 999, tools: 999, pottery: 999, ale: 999 });
      const hall = hallProvince(w, t.id);
      // Кратчайший путь по соседним провинциям до шестой
      const parent = new Map<number, number>([[hall, -1]]);
      const dist = new Map<number, number>([[hall, 0]]);
      let front = [hall];
      let six: number | null = null;
      while (front.length) {
        const next: number[] = [];
        for (const p of front) {
          for (const q of w.map.provinces[p].near) {
            if (dist.has(q)) continue;
            dist.set(q, (dist.get(p) ?? 0) + 1);
            parent.set(q, p);
            if (six === null && dist.get(q) === 6) six = q;
            next.push(q);
          }
        }
        front = next;
      }
      expect(six).not.toBeNull();
      const path: number[] = [];
      for (let p = six!; p !== -1; p = parent.get(p)!) path.unshift(p); // path[0] — провинция ратуши

      // Уровень 1: покупается только первое кольцо, дальше — отказ с номером радиуса
      if (w.provOwner[path[1]] !== t.id) cmd({ k: 'claim', p: path[1] });
      expect(w.provOwner[path[1]]).toBe(t.id);
      cmd({ k: 'claim', p: path[2] });
      expect(rejects().at(-1)?.text).toBe('Не дальше одной провинции от ратуши');
      expect(w.provOwner[path[2]]).toBe(0);

      // Улучшение до 2-го уровня: эпоха «Тёмные века» — стартовая, хватает ресурсов
      cmd({ k: 'upgrade' });
      expect(hallB.lvl).toBe(2);
      expect(w.buildings.get(t.hall)!.lvl).toBe(2);
      cmd({ k: 'claim', p: path[2] });
      expect(w.provOwner[path[2]]).toBe(t.id);
      cmd({ k: 'claim', p: path[3] });
      expect(rejects().at(-1)?.text).toBe('Не дальше двух провинций от ратуши');

      // 3-й уровень требует Средневековья: три технологий Тёмных веков
      cmd({ k: 'upgrade' });
      expect(rejects().at(-1)?.text).toBe('Откроется в эпохе «Средневековье»');
      t.techs.push('farming', 'forestry', 'pottery');
      cmd({ k: 'upgrade' });
      expect(hallB.lvl).toBe(3);
      cmd({ k: 'claim', p: path[3] });
      expect(w.provOwner[path[3]]).toBe(t.id);
      cmd({ k: 'claim', p: path[4] });
      expect(rejects().at(-1)?.text).toBe('Не дальше трёх провинций от ратуши');

      // 4-й уровень требует Расцвета: четыре технологии Средневековья
      cmd({ k: 'upgrade' });
      expect(rejects().at(-1)?.text).toBe('Откроется в эпохе «Расцвет»');
      t.techs.push('milling', 'carts', 'brewing', 'writing');
      cmd({ k: 'upgrade' });
      expect(hallB.lvl).toBe(4);
      cmd({ k: 'claim', p: path[4] });
      expect(w.provOwner[path[4]]).toBe(t.id);
      cmd({ k: 'claim', p: path[5] });
      expect(rejects().at(-1)?.text).toBe('Не дальше четырёх провинций от ратуши');
      expect(w.provOwner[path[5]]).toBe(0);

      // Больше улучшать нечего
      cmd({ k: 'upgrade' });
      expect(rejects().at(-1)?.text).toBe('Ратуша уже максимального уровня');
    } finally {
      room.leave(pa, a);
    }
  });
});
