import { describe, expect, it } from 'vitest';
import type { ClientMsg, Hello, ServerMsg } from '../src/shared/protocol';
import { Room, type Conn, type Player } from '../src/room/room';
import { hallSite, placementError } from '../src/shared/placement';
import { World } from '../src/sim/world';
import { settle } from './bot';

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
