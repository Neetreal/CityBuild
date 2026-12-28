// Хозяин города: комната, которая живёт прямо в браузере. Сам хозяин и друзья для неё — просто
// подключения, как для сервера. Открыт всегда один город; когда хозяин выходит, город закрывается для всех.
import { isCode, newCode } from '../room/code';
import { Room, type Conn, type RoomFile } from '../room/room';
import { session, type Lobby, type Session } from '../room/session';
import { yearOf } from '../shared/config';
import { World } from '../sim/world';
import type { Card } from '../client/way';
import type { Lock, Shelf } from './shelf';

/** Страница → поток с городом. */
export type ToHost =
  | { k: 'open'; id: number; guest: boolean }
  | { k: 'msg'; id: number; text: string }
  | { k: 'close'; id: number }
  | { k: 'save' }
  /** Взять город себе: он сохранён здесь и не открыт в другой вкладке. */
  | { k: 'take'; ask: number; code: string }
  | { k: 'cards'; ask: number }
  /** Город целиком, чтобы скачать его файлом. */
  | { k: 'copy'; ask: number; code: string }
  /** Город из файла. Ответ — код комнаты или null, если файл не подошёл. */
  | { k: 'paste'; ask: number; text: string }
  /** Удалить сохранение. Ответ — true, если вышло. */
  | { k: 'drop'; ask: number; code: string };

/** Поток с городом → страница. */
export type FromHost =
  | { k: 'msg'; id: number; text: string }
  | { k: 'close'; id: number }
  | { k: 'answer'; ask: number; v: unknown }
  /** Браузер не даёт сохранить город (on) или снова даёт. */
  | { k: 'unsaved'; on: boolean }
  /** Часы для страницы: когда вкладка скрыта, её собственные почти стоят. */
  | { k: 'beat' };

/** Через сколько после команды игрока город сохраняется, мс. Закрытая вкладка ждать не станет. */
const SOON = 1200;

export type Taken = 'mine' | 'busy' | 'none' | 'broken';

/** Подключение, у которого на другом конце страница. */
class Line implements Conn {
  readyState = 1;
  /** За медленными друзьями следит страница: очередь на отправку видна только ей. */
  readonly bufferedAmount = 0;
  constructor(readonly id: number, private readonly post: (m: FromHost) => void) {}
  send(text: string) {
    if (this.readyState === 1) this.post({ k: 'msg', id: this.id, text });
  }
  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.post({ k: 'close', id: this.id });
  }
  terminate() {
    this.close();
  }
}

export class Host {
  private room: Room | null = null;
  private free: (() => void) | null = null;
  private readonly talks = new Map<number, { line: Line; talk: Session; guest: boolean }>();
  /** Сообщения обрабатываются строго по очереди, даже когда приходится ждать диск. */
  private queue: Promise<void> = Promise.resolve();
  private warned = false;
  private soon: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly shelf: Shelf, private readonly lock: Lock, private readonly post: (m: FromHost) => void) {}

  handle(m: ToHost): Promise<void> {
    this.queue = this.queue.then(() => this.act(m)).catch((e) => console.error('Ошибка в городе:', e));
    return this.queue;
  }

  private async act(m: ToHost) {
    switch (m.k) {
      case 'open': {
        const line = new Line(m.id, this.post);
        this.talks.set(m.id, { line, guest: m.guest, talk: session(line, m.guest ? this.guests : this.owner) });
        return;
      }
      case 'msg':
        await this.talks.get(m.id)?.talk.message(m.text);
        if (this.room?.touched) this.soon ??= setTimeout(() => void this.handle({ k: 'save' }), SOON);
        return;
      case 'close': {
        const t = this.talks.get(m.id);
        this.talks.delete(m.id);
        if (!t) return;
        t.line.readyState = 3;
        t.talk.close();
        return t.guest ? undefined : this.shut();
      }
      case 'save':
        return this.save();
      case 'take':
        return this.answer(m.ask, await this.take(m.code));
      case 'cards':
        return this.answer(m.ask, await this.shelf.cards().catch(() => []));
      case 'copy':
        return this.answer(m.ask, this.room?.code === m.code ? JSON.stringify(this.room.toFile()) : await this.shelf.read(m.code).catch(() => null));
      case 'paste':
        return this.answer(m.ask, await this.paste(m.text).catch(() => null));
      case 'drop':
        return this.answer(m.ask, await this.drop(m.code).catch(() => false));
    }
  }

  /** Удалить сохранение: нельзя, если город открыт здесь или занят другой вкладкой. */
  private async drop(code: string): Promise<boolean> {
    if (!isCode(code) || this.room?.code === code) return false;
    const free = await this.lock(code);
    if (!free) return false;
    try {
      if (!(await this.shelf.read(code).catch(() => null))) return false;
      await this.shelf.drop(code);
      return true;
    } finally {
      free();
    }
  }

  private answer(ask: number, v: unknown) {
    this.post({ k: 'answer', ask, v });
  }

  /** Хозяин создаёт города и открывает свои. */
  private readonly owner: Lobby = {
    create: async (seed, size, opts) => {
      await this.shut();
      const code = await this.freshCode();
      this.free = await this.lock(code);
      this.room = new Room(code, new World(seed, { size }), opts);
      return this.room;
    },
    find: (code) => this.opened(code),
  };

  /** Друзья видят только тот город, который сейчас открыт. */
  private readonly guests: Lobby = { find: (code) => this.opened(code) };

  private opened(code: string) {
    return this.room?.code === code ? this.room : null;
  }

  private async freshCode(): Promise<string> {
    const taken = new Set((await this.shelf.cards().catch(() => [] as Card[])).map((c) => c.code));
    let code = newCode();
    while (taken.has(code)) code = newCode();
    return code;
  }

  private async take(code: string): Promise<Taken> {
    if (this.room?.code === code) return 'mine';
    await this.shut();
    const free = await this.lock(code);
    if (!free) return 'busy';
    const file = await this.shelf.read(code).catch(() => null);
    if (!file) {
      free();
      return 'none';
    }
    try {
      this.room = Room.restore(JSON.parse(file) as RoomFile);
    } catch (e) {
      console.error(`Не удалось открыть город ${code}:`, e);
      free();
      return 'broken';
    }
    this.free = free;
    return 'mine';
  }

  /** Сохранить и закрыть город. Друзья остаются ждать, пока хозяин вернётся. */
  private async shut() {
    const room = this.room;
    if (!room) return;
    for (const [id, t] of this.talks) {
      if (!t.guest) continue;
      t.talk.close();
      t.line.close();
      this.talks.delete(id);
    }
    room.stop();
    await this.save();
    this.room = null;
    this.free?.();
    this.free = null;
  }

  async save() {
    if (this.soon) clearTimeout(this.soon);
    this.soon = null;
    const room = this.room;
    if (!room?.changed) return;
    const card = cardOf(room);
    if (!card) return;
    room.changed = false;
    room.touched = false;
    try {
      await this.shelf.write(card, JSON.stringify(room.toFile()));
      if (this.warned) this.post({ k: 'unsaved', on: false });
      this.warned = false;
    } catch (e) {
      room.changed = true;
      if (!this.warned) {
        console.error('Город не сохранился:', e);
        this.post({ k: 'unsaved', on: true });
      }
      this.warned = true;
    }
  }

  private async paste(text: string): Promise<string | null> {
    const file = JSON.parse(text) as RoomFile;
    if (!isCode(file.code)) return null;
    // Такой город здесь уже есть: кладём рядом, а не поверх, чтобы не потерять ни один из них
    if (await this.shelf.read(file.code)) {
      file.code = await this.freshCode();
      file.players = [];
    }
    const card = cardOf(Room.restore(file));
    if (!card) return null;
    await this.shelf.write(card, JSON.stringify(file));
    return file.code;
  }
}

/** Пустую карту без города хранить незачем: для неё карточки нет. */
function cardOf(room: Room): Card | null {
  const town = room.world.towns.values().next().value;
  return town ? { code: room.code, name: town.name, year: yearOf(room.world.tick), pop: [...room.world.citizensOf(town.id)].length, at: Date.now() } : null;
}
