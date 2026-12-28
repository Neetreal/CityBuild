// Одно подключение к игре: вход в комнату, разбор сообщений, выход.
import { PROTOCOL, type ClientMsg, type ServerMsg } from '../shared/protocol';
import { isCode, seedFrom } from './code';
import type { Conn, Player, Room, RoomOpts } from './room';

/** Сообщений в секунду от одного клиента. */
const RATE = 80;

type Maybe<T> = T | Promise<T>;

/** Откуда берутся комнаты: с диска сервера или из памяти браузера. */
export interface Lobby {
  /** null — места больше нет. Кому нельзя создавать комнаты, тому этот метод не дают. */
  create?(seed: string, size?: number, opts?: RoomOpts): Maybe<Room | null>;
  find(code: string): Maybe<Room | null>;
  /** Из комнаты вышел последний игрок. */
  empty?(room: Room): void;
}

export interface Session {
  message(text: string): Promise<void>;
  close(): void;
}

export function session(conn: Conn, lobby: Lobby): Session {
  let room: Room | null = null;
  let player: Player | null = null;
  let budget = RATE;
  let refill = Date.now();
  let entering = false;
  let closed = false;
  let noted = false;

  const say = (m: ServerMsg) => conn.send(JSON.stringify(m));
  const fail = (text: string) => {
    say({ k: 'fail', text });
    conn.close();
  };

  const receive = async (m: ClientMsg) => {
    if (room && player) return room.handle(player, m);
    if (entering || (m.k !== 'create' && m.k !== 'join' && m.k !== 'look')) return;
    if (m.k !== 'look' && m.v !== PROTOCOL) {
      return fail(m.v > PROTOCOL ? 'В этом городе открыта старая версия игры. Пусть хозяин обновит страницу' : 'Вышла новая версия игры. Обновите страницу');
    }
    entering = true;
    try {
      const code = m.k === 'create' ? '' : String(m.room).toUpperCase();
      const r = m.k === 'create' ? await lobby.create?.(seedFrom(m.seed), m.size, { bots: m.bots, level: m.level, cap: m.cap }) : isCode(code) ? await lobby.find(code) : null;
      // Пока искали комнату, игрок мог уйти
      if (closed) return;
      if (m.k === 'look') return say({ k: 'look', room: r?.info() ?? null });
      if (!r) return fail(m.k === 'create' ? 'Новый город сейчас не создать. Попробуйте позже' : 'Такой комнаты нет. Проверьте код или создайте новую');
      const p = r.join(conn, { name: m.name, color: m.color, token: String(m.token ?? ''), own: m.own === true });
      if (typeof p === 'string') return fail(p);
      room = r;
      player = p;
    } finally {
      entering = false;
    }
  };

  return {
    async message(text) {
      const now = Date.now();
      budget = Math.min(RATE, budget + ((now - refill) * RATE) / 1000);
      refill = now;
      if (--budget < 0) return;
      let m: ClientMsg;
      try {
        m = JSON.parse(text) as ClientMsg;
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      try {
        await receive(m);
      } catch (e) {
        // Испорченное сообщение одного клиента не должно уронить игру остальным.
        // Пишем один раз на соединение, чтобы журнал нельзя было завалить
        if (!noted) console.error('Ошибка в сообщении клиента:', e);
        noted = true;
      }
    },
    close() {
      closed = true;
      if (!room || !player) return;
      room.leave(player, conn);
      if (!room.online.length) lobby.empty?.(room);
    },
  };
}
