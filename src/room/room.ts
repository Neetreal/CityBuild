// Комната: один мир и игроки в нём. Крутит симуляцию и рассылает изменения.
// Живёт на сервере или в браузере хозяина города, поэтому ничего не знает ни о Node.js, ни о странице.
import { MAX_PLAYERS, PLAYER_COLORS, SPEEDS, yearOf } from '../shared/config';
import type { ChatLine, ClientMsg, Hello, PlayerView, RoomInfo, ServerMsg } from '../shared/protocol';
import { okCell, run } from '../sim/commands';
import { setSize } from '../shared/config';
import { load, save, type SaveData } from '../sim/save';
import { foundTown, step } from '../sim/towns';
import { buildingView, citizenDetail, citizenView, snapshot, townView } from '../sim/views';
import { World } from '../sim/world';
import { newToken } from './code';

const FLUSH_MS = 100;
/** Клиент, который не успевает читать, отключается и заходит заново со свежим снимком. */
const MAX_BUFFER = 8 * 1024 * 1024;

/** Соединение с игроком. Устроено как WebSocket: на сервере это он и есть. */
export interface Conn {
  /** 1 — открыто. */
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(text: string): void;
  close(): void;
  terminate(): void;
}

export interface Player {
  id: number;
  token: string;
  name: string;
  color: string;
  /** В каком городе игрок сейчас строит. 0 — ещё не выбрал. */
  town: number;
  /** Городы, которые этот игрок основал. */
  towns: number[];
  ws: Conn | null;
}

export interface RoomFile {
  code: string;
  players: Omit<Player, 'ws'>[];
  chat: ChatLine[];
  world: SaveData;
}

const clean = (s: unknown, max: number) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

export class Room {
  readonly players = new Map<number, Player>();
  private chat: ChatLine[] = [];
  private speed = 1;
  private timer: NodeJS.Timeout | null = null;
  private last = 0;
  private acc = 0;
  private beat = 0;
  private hot = false;
  /** Когда ушёл последний игрок. */
  emptySince = Date.now();
  /** Есть что сохранять: время шло или игроки что-то меняли, в том числе на паузе. */
  changed = false;
  /** Игроки что-то поменяли сами. Это обиднее всего потерять, поэтому сохраняют вскоре после команды. */
  touched = false;

  constructor(readonly code: string, readonly world: World) {}

  static restore(f: RoomFile): Room {
    const room = new Room(f.code, load(f.world));
    // В старых сохранениях поля towns ещё не было
    for (const p of f.players) room.players.set(p.id, { ...p, towns: p.towns ?? [], ws: null });
    room.chat = f.chat;
    return room;
  }

  toFile(): RoomFile {
    return {
      code: this.code,
      players: [...this.players.values()].map(({ ws: _, ...p }) => p),
      chat: this.chat,
      world: save(this.world),
    };
  }

  get online(): Player[] {
    return [...this.players.values()].filter((p) => p.ws);
  }

  /** Что видно снаружи, до входа. */
  info(): RoomInfo {
    const names = [...this.world.towns.values()].map((t) => t.name);
    return { code: this.code, town: names.join(', ') || null, year: yearOf(this.world.tick), players: this.online.map((p) => p.name) };
  }

  // --- Вход и выход ---

  join(ws: Conn, hello: Omit<Hello, 'v'>): Player | string {
    const name = clean(hello.name, 20) || 'Безымянный';
    let p = [...this.players.values()].find((q) => q.token === hello.token);
    if (p?.ws) {
      if (hello.own) {
        this.send(p, { k: 'fail', text: 'Игра открыта в другой вкладке' });
        p.ws.close();
        p.ws = null;
      } else p = undefined;
    }
    if (!p) {
      if (this.online.length >= MAX_PLAYERS) return `В комнате уже ${MAX_PLAYERS} игроков`;
      const id = Math.max(0, ...this.players.keys()) + 1;
      p = { id, token: newToken(), name, color: '', town: 0, towns: [], ws: null };
      this.players.set(id, p);
      // Давно ушедших забываем, чтобы список не рос бесконечно
      for (const q of this.players.values()) if (this.players.size > 40 && !q.ws && q !== p) this.players.delete(q.id);
    }
    p.name = name;
    const taken = new Set(this.online.map((q) => q.color));
    const wish = (PLAYER_COLORS as readonly string[]).includes(hello.color) ? hello.color : PLAYER_COLORS[0];
    p.color = taken.has(wish) ? (PLAYER_COLORS.find((c) => !taken.has(c)) ?? wish) : wish;
    // Сначала дослать накопленное остальным, чтобы снимок и дельты не пересеклись
    this.flush();
    p.ws = ws;
    this.send(p, {
      k: 'welcome', you: p.id, token: p.token, room: this.code, seed: this.world.seed, size: this.world.map.size, provS: this.world.map.provS, speed: this.speed,
      players: this.playerList(), snap: snapshot(this.world), chat: this.chat.slice(-30),
    });
    this.broadcast({ k: 'players', list: this.playerList() });
    this.start();
    return p;
  }

  leave(p: Player, ws: Conn) {
    if (p.ws !== ws) return;
    p.ws = null;
    this.broadcast({ k: 'players', list: this.playerList() });
    if (!this.online.length) {
      this.emptySince = Date.now();
      this.stop();
    }
  }

  private playerList(): PlayerView[] {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, town: p.town, towns: [...p.towns], online: !!p.ws }));
  }

  // --- Сообщения игрока ---

  handle(p: Player, m: ClientMsg) {
    // Входящая команда может трогать клетки мира до шага — держим размер под этой комнатой
    setSize(this.world.map.size);
    const w = this.world;
    switch (m.k) {
      case 'cmd': {
        const c = m.c;
        if (!c || typeof c !== 'object') return;
        if (c.k === 'found') {
          if (!okCell(c.x, c.y) || ![0, 1, 2, 3].includes(c.r)) return this.send(p, { k: 'reject', text: 'Неверное место' });
          // Первый свой город — бесплатно; каждый следующий стоит 100 из казны текущего города
          const pay = p.towns.length ? w.towns.get(p.town) : undefined;
          if (p.towns.length && (!pay || pay.gold < 100)) return this.send(p, { k: 'reject', text: 'Для нового города нужно 100 золота' });
          const t = foundTown(w, clean(c.name, 24) || 'Новый город', p.color, c.x, c.y, c.r, p.towns);
          if (typeof t === 'string') return this.send(p, { k: 'reject', text: t });
          if (pay) pay.gold -= 100;
          p.towns.push(t.id);
          p.town = t.id;
          this.broadcast({ k: 'players', list: this.playerList() });
        } else {
          const t = w.towns.get(p.town);
          if (!t) return this.send(p, { k: 'reject', text: 'Сначала основайте город' });
          const err = run(w, t, c, p.name);
          if (err) return this.send(p, { k: 'reject', text: err });
        }
        this.hot = true;
        this.changed = true;
        this.touched = true;
        return;
      }
      case 'switch': {
        if (!w.towns.has(m.id) || p.town === m.id) return;
        p.town = m.id;
        this.broadcast({ k: 'players', list: this.playerList() });
        return;
      }
      case 'speed':
        if (!(SPEEDS as readonly number[]).includes(m.v) || m.v === this.speed) return;
        this.speed = m.v;
        return this.broadcast({ k: 'speed', v: m.v, by: p.name });
      case 'chat': {
        const text = clean(m.text, 200);
        if (!text) return;
        const line = { from: p.name, color: p.color, text };
        this.chat = [...this.chat.slice(-59), line];
        return this.broadcast({ k: 'chat', ...line });
      }
      case 'ping':
        if (Number.isFinite(m.x) && Number.isFinite(m.y)) this.broadcast({ k: 'ping', id: p.id, x: m.x, y: m.y });
        return;
      case 'cursor':
        if (Number.isFinite(m.x) && Number.isFinite(m.y)) {
          const tool = clean(m.tool, 16) || null;
          this.broadcast({ k: 'cursor', id: p.id, x: m.x, y: m.y, tool, r: Number(m.r) & 3 }, p);
        }
        return;
      case 'inspect': {
        const c = w.citizens.get(m.id);
        if (c) this.send(p, { k: 'detail', d: citizenDetail(w, c) });
        return;
      }
    }
  }

  // --- Ход времени и рассылка ---

  private start() {
    if (this.timer) return;
    this.last = performance.now();
    this.timer = setInterval(() => this.frame(), FLUSH_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private frame() {
    const now = performance.now();
    this.acc += (Math.min(now - this.last, 500) * this.speed) / 100;
    this.last = now;
    const n = Math.floor(this.acc);
    this.acc -= n;
    // До основания города время стоит
    if (this.world.towns.size && n) {
      try {
        for (let k = 0; k < n; k++) step(this.world);
        this.changed = true;
      } catch (e) {
        // Сбой в одном городе не должен остановить остальные комнаты
        console.error(`Комната ${this.code}, тик ${this.world.tick}:`, e);
        this.speed = 0;
        this.broadcast({ k: 'speed', v: 0, by: '' });
        this.broadcast({ k: 'chat', from: 'CityBuild', color: '#c9a45c', text: 'В городе произошёл сбой, время остановлено. Снимите паузу, чтобы попробовать продолжить' });
      }
    }
    this.flush();
  }

  private flush() {
    const w = this.world;
    const ch = w.ch;
    this.beat++;
    const m: Extract<ServerMsg, { k: 'delta' }> = { k: 'delta', tick: w.tick };
    if (ch.tiles.size) {
      m.tiles = [];
      for (const i of ch.tiles) m.tiles.push(i, w.obj[i], w.amt[i], w.road[i], w.mark[i]);
    }
    const slow = this.hot || ch.urgent || this.beat % 4 === 0;
    if (slow && ch.buildings.size) m.b = [...ch.buildings].map((id) => w.buildings.get(id)).filter((b) => !!b).map(buildingView);
    if (ch.goneB.length) m.bx = ch.goneB;
    if (ch.people.size) m.c = [...ch.people].map((id) => w.citizens.get(id)).filter((c) => !!c).map(citizenView);
    if (ch.goneC.length) m.cx = ch.goneC;
    if (ch.moves.length) m.m = ch.moves;
    if (ch.provinces) m.prov = w.provOwner;
    if (ch.log.length) m.log = ch.log;
    if (this.hot || this.beat % 5 === 0) {
      m.towns = [...w.towns.values()].map((t) => townView(w, t));
      m.market = w.market;
    }
    // Изменения зданий копятся до медленного такта, остальное уже ушло
    const keep = slow ? [] : [...ch.buildings];
    this.broadcast(m);
    ch.clear();
    for (const id of keep) ch.buildings.add(id);
    this.hot = false;
  }

  private send(p: Player, m: ServerMsg) {
    if (p.ws?.readyState === 1) p.ws.send(JSON.stringify(m));
  }

  private broadcast(m: ServerMsg, except?: Player) {
    const text = JSON.stringify(m);
    for (const p of this.players.values()) {
      if (!p.ws || p === except || p.ws.readyState !== 1) continue;
      if (p.ws.bufferedAmount > MAX_BUFFER) p.ws.terminate();
      else p.ws.send(text);
    }
  }
}
