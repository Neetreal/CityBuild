import { describe, expect, it } from 'vitest';
import type { ClientMsg, Hello, ServerMsg } from '../src/shared/protocol';
import { Room, type Conn, type Player } from '../src/room/room';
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
