// Комната: один мир и игроки в нём. Крутит симуляцию и рассылает изменения.
// Живёт на сервере или в браузере хозяина города, поэтому ничего не знает ни о Node.js, ни о странице.
import { MAX_PLAYERS, PLAYER_COLORS, SPEEDS, yearOf } from '../shared/config';
import { hallSite } from '../shared/placement';
import type { BotLevel, ChatLine, ClientMsg, Hello, PlayerView, RoomInfo, ServerMsg } from '../shared/protocol';
import { plural } from '../shared/text';
import { Bot } from '../sim/bot';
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
  /** Городом управляет бот: у него нет соединения, а команды шлёт Room по расписанию. */
  bot?: boolean;
  level?: BotLevel;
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
  /** Настройки комнаты из создания игры; в старых сохранениях их нет. */
  settings?: { cap: number; level: BotLevel };
  world: SaveData;
}

/** Что хозяин выбрал на стартовом экране: боты, их сложность и сколько людей пустим. */
export interface RoomOpts {
  bots?: number;
  level?: BotLevel;
  cap?: number;
}

const BOT_RULERS = ['Веда', 'Добрыня', 'Милана', 'Тихон', 'Снежана', 'Ростислав', 'Забава', 'Гостомысл'];
const BOT_TOWNS = ['Дубрава', 'Белозёрск', 'Лукоморье', 'Медовый Яр', 'Заречье', 'Ясный Бор', 'Журавлиха', 'Светлогорье', 'Рябиновка', 'Тихая Заводь', 'Соколья Гора', 'Липовец'];

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

const clean = (s: unknown, max: number) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

export class Room {
  readonly players = new Map<number, Player>();
  /** Сколько людей одновременно может быть в комнате (боты в лимит не входят). */
  cap = MAX_PLAYERS;
  /** Сложность ботов из создания игры; старые сохранения без неё — «средняя». */
  level: BotLevel = 'medium';
  private botsCtl = new Map<number, Bot>();
  private botBeat = 0;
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

  constructor(readonly code: string, readonly world: World, opts?: RoomOpts) {
    if (!opts) return;
    this.cap = clampInt(opts.cap, 1, MAX_PLAYERS, MAX_PLAYERS);
    this.level = opts.level === 'easy' || opts.level === 'hard' ? opts.level : 'medium';
    const n = clampInt(opts.bots, 0, MAX_PLAYERS, 0);
    if (n) this.spawnBots(n);
  }

  /** Бот-города основываются сразу, на стартовых точках карты подальше друг от друга. */
  private spawnBots(n: number) {
    const w = this.world;
    const spots = [...w.map.starts];
    const shuffle = <T,>(a: T[]) => {
      for (let i = a.length - 1; i > 0; i--) {
        const j = w.rng.int(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    shuffle(spots);
    const townNames = shuffle([...BOT_TOWNS]);
    const used = new Set([...this.players.values()].map((p) => p.color));
    let made = 0;
    for (const spot of spots) {
      if (made >= n) break;
      const at = hallSite(w, spot, [...w.towns.keys()]);
      if (!at) continue;
      const color = PLAYER_COLORS.find((c) => !used.has(c));
      if (!color) break;
      const name = townNames[made] ?? `Город ${made + 1}`;
      const t = foundTown(w, name, color, at.x, at.y, 0);
      if (typeof t === 'string') continue;
      const id = Math.max(0, ...this.players.keys()) + 1;
      const ruler = BOT_RULERS[made % BOT_RULERS.length];
      const p: Player = { id, token: `bot:${id}`, name: ruler, color, town: t.id, towns: [t.id], ws: null, bot: true, level: this.level };
      this.players.set(id, p);
      this.botsCtl.set(id, new Bot(w, t, this.level));
      used.add(color);
      this.chat.push({ from: ruler, color, text: `Мой город ${name} — приходите в гости, нам есть что предложить` });
      made++;
    }
  }

  /** Боты просыпаются раз в 25 тиков; свой ритм (лёгкий реже, сложный чаще) держит сам бот. Если человек зашёл в бот-город — бот ждёт. */
  thinkBots() {
    const bucket = Math.floor(this.world.tick / 25);
    if (bucket <= this.botBeat) return;
    this.botBeat = bucket;
    for (const [id, bot] of this.botsCtl) {
      const p = this.players.get(id);
      if (!p) continue;
      // Город бота пал в войне — приказы отдавать некому и незачем
      if (!this.world.towns.has(p.town)) {
        this.botsCtl.delete(id);
        continue;
      }
      if ([...this.players.values()].some((h) => !h.bot && h.ws && h.town === p.town)) continue;
      try {
        bot.think();
      } catch (e) {
        console.error(`Бот ${p.name} (${this.code}):`, e);
      }
    }
  }

  static restore(f: RoomFile): Room {
    const room = new Room(f.code, load(f.world), f.settings);
    // В старых сохранениях поля towns ещё не было
    for (const p of f.players) room.players.set(p.id, { ...p, towns: p.towns ?? [], ws: null });
    for (const p of room.players.values()) {
      if (!p.bot) continue;
      const t = room.world.towns.get(p.towns[0] ?? p.town);
      if (t) room.botsCtl.set(p.id, new Bot(room.world, t, p.level ?? room.level));
    }
    room.chat = f.chat;
    return room;
  }

  toFile(): RoomFile {
    return {
      code: this.code,
      players: [...this.players.values()].map(({ ws: _, ...p }) => p),
      chat: this.chat,
      settings: { cap: this.cap, level: this.level },
      world: save(this.world),
    };
  }

  get online(): Player[] {
    return [...this.players.values()].filter((p) => p.ws);
  }

  /** Что видно снаружи, до входа. */
  info(): RoomInfo {
    const names = [...this.world.towns.values()].map((t) => t.name);
    const bots = [...this.players.values()].filter((p) => p.bot).length;
    return { code: this.code, town: names.join(', ') || null, year: yearOf(this.world.tick), players: this.online.map((p) => p.name), bots, level: bots ? this.level : undefined };
  }

  // --- Вход и выход ---

  join(ws: Conn, hello: Omit<Hello, 'v'>): Player | string {
    const name = clean(hello.name, 20) || 'Безымянный';
    // Ботов по ключу не ищем: их token — служебный, а пустой token мог бы совпасть с ботом
    let p = hello.token ? [...this.players.values()].find((q) => !q.bot && q.token === hello.token) : undefined;
    if (p?.ws) {
      if (hello.own) {
        this.send(p, { k: 'fail', text: 'Игра открыта в другой вкладке' });
        p.ws.close();
        p.ws = null;
      } else p = undefined;
    }
    if (!p) {
      if (this.online.length >= this.cap) return `В комнате уже ${this.cap} ${plural(this.cap, 'игрок', 'игрока', 'игроков')}`;
      const id = Math.max(0, ...this.players.keys()) + 1;
      p = { id, token: newToken(), name, color: '', town: 0, towns: [], ws: null };
      this.players.set(id, p);
      // Давно ушедших забываем, чтобы список не рос бесконечно
      for (const q of this.players.values()) if (this.players.size > 40 && !q.ws && q !== p) this.players.delete(q.id);
    }
    p.name = name;
    // Цвета бот-городов заняты всегда, чтобы города не сливались на карте
    const taken = new Set([...this.players.values()].filter((q) => q.ws || q.bot).map((q) => q.color));
    const wish = (PLAYER_COLORS as readonly string[]).includes(hello.color) ? hello.color : PLAYER_COLORS[0];
    p.color = taken.has(wish) ? (PLAYER_COLORS.find((c) => !taken.has(c)) ?? wish) : wish;
    // Сначала дослать накопленное остальным, чтобы снимок и дельты не пересеклись
    this.flush();
    p.ws = ws;
    this.send(p, {
      k: 'welcome', you: p.id, token: p.token, room: this.code, seed: this.world.seed, size: this.world.map.size, provS: this.world.map.provS, speed: this.speed, cap: this.cap,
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
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, bot: p.bot || undefined, level: p.bot ? p.level ?? this.level : undefined, town: p.town, towns: [...p.towns], online: !!p.ws }));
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
          // Первый свой город — бесплатно; каждый следующий стоит 100 из казны живого города.
          // Погибший в войне город казны не держит: основывать новый можно сразу.
          p.towns = p.towns.filter((id) => w.towns.has(id));
          const pay = p.towns.length ? w.towns.get(p.towns[p.towns.length - 1]) : undefined;
          if (pay && pay.gold < 100) return this.send(p, { k: 'reject', text: 'Для нового города нужно 100 золота' });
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
        this.thinkBots();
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
