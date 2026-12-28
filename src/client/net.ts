// Связь с городом: вход, переподключение, разбор сообщений. Где город живёт, знает way.
import { way } from '#way';
import { PROTOCOL, type BotLevel, type ClientMsg, type Command, type Hello, type ServerMsg } from '../shared/protocol';
import { Game } from './game';
import * as S from './store';
import type { Want, Wire } from './way';

type Remote = { x: number; y: number; tool: string | null; r: number; at: number };

/** Курсоры других игроков. */
export const cursors = new Map<number, Remote>();

export const events: {
  world: (g: Game, first: boolean) => void;
  ping: (x: number, y: number, color: string) => void;
} = { world: () => {}, ping: () => {} };

let wire: Wire | null = null;
let retry = 0;
let timer = 0;
let wanted: Want | null = null;

/** fresh — просимся новым игроком: ключ этой вкладки может быть занят той, с которой её скопировали. */
function hello(fresh: boolean): Hello {
  const code = wanted?.k === 'join' ? wanted.room : '';
  const own = code && !fresh ? S.memory.get(`token:${code}`, 'tab') : '';
  return {
    v: PROTOCOL,
    name: S.myName.value.trim() || 'Безымянный',
    color: S.myColor.value,
    token: own || (code ? S.memory.get(`token:${code}`) : ''),
    own: !!own,
  };
}

export function send(m: ClientMsg) {
  wire?.send(JSON.stringify(m));
}

export const command = (c: Command) => send({ k: 'cmd', c });

export function createRoom(seed: string, size: number, opts: { bots: number; level: BotLevel; cap: number }) {
  wanted = { k: 'create', seed, size, ...opts };
  open();
}

export function joinRoom(code: string) {
  wanted = { k: 'join', room: code.trim().toUpperCase() };
  open();
}

export function leaveRoom() {
  wanted = null;
  clearTimeout(timer);
  hangUp();
  way.leave();
  S.link.value = 'menu';
  S.room.value = '';
  S.town.value = null;
  S.game.now = null;
  S.players.value = [];
  S.feed.value = [];
  S.selected.value = null;
  S.panel.value = null;
  S.setTool({ k: 'look' });
  cursors.clear();
}

function hangUp() {
  const w = wire;
  wire = null;
  w?.close();
}

function open() {
  if (!wanted) return;
  clearTimeout(timer);
  S.failure.value = '';
  if (S.link.value === 'menu') S.link.value = 'connecting';
  hangUp();
  const w = way.dial(wanted, {
    open: (fresh = false) => {
      if (w !== wire || !wanted) return;
      const me = hello(fresh && S.room.value === '');
      send(wanted.k === 'create' ? { k: 'create', seed: wanted.seed, size: wanted.size, bots: wanted.bots, level: wanted.level, cap: wanted.cap, ...me } : { k: 'join', room: wanted.room, ...me });
    },
    text: (t) => {
      if (w === wire) receive(JSON.parse(t) as ServerMsg);
    },
    close: (why) => {
      if (w !== wire || !wanted) return;
      wire = null;
      if (S.link.value === 'connecting' && (why || retry >= 2)) {
        wanted = null;
        retry = 0;
        S.link.value = 'menu';
        S.failure.value = why ?? 'Город не отвечает. Попробуйте ещё раз';
        return;
      }
      if (S.link.value === 'playing') S.link.value = 'lost';
      retry++;
      timer = window.setTimeout(open, Math.min(20_000, 500 * 1.7 ** retry));
    },
  });
  wire = w;
}

function receive(m: ServerMsg) {
  switch (m.k) {
    case 'welcome': {
      retry = 0;
      const first = S.room.value !== m.room || !S.game.now;
      wanted = { k: 'join', room: m.room };
      S.memory.set(`token:${m.room}`, m.token, 'tab');
      S.memory.set(`token:${m.room}`, m.token);
      // Свои города браузер помнит и так, а этот без кода потом не найти
      if (S.place.value !== 'here') S.memory.set('last', m.room);
      S.me.value = m.you;
      S.capPlayers.value = m.cap ?? 8;
      S.room.value = m.room;
      S.speed.value = m.speed;
      S.players.value = m.players;
      let g = S.game.now;
      if (first || !g) g = new Game(m.seed, m.size, m.provS, m.snap);
      else g.load(m.snap);
      g.speed = m.speed;
      S.game.now = g;
      S.feed.value = [];
      for (const c of m.chat) S.addLine({ chat: c }, false);
      refresh(g);
      way.enter(m.room);
      events.world(g, first);
      if (first) S.setTool(S.town.value ? { k: 'look' } : { k: 'found' });
      S.link.value = 'playing';
      return;
    }
    case 'delta': {
      const g = S.game.now;
      if (!g) return;
      const prev = S.town.value?.id ?? 0;
      g.delta(m);
      if (m.towns || m.b || m.bx || m.c || m.cx) refresh(g);
      const active = S.town.value?.id ?? 0;
      const mine = S.self.value?.towns;
      // Ленты городов: свои города видно всегда, чужие — только когда в них строишь
      for (const l of m.log ?? []) if (!l.town || l.town === active || mine?.includes(l.town)) S.addLine({ log: l });
      townArrived(g, prev);
      return;
    }
    case 'speed':
      if (S.game.now) S.game.now.speed = m.v;
      S.speed.value = m.v;
      return;
    case 'players': {
      S.players.value = m.list;
      for (const id of cursors.keys()) if (!m.list.some((p) => p.id === id && p.online)) cursors.delete(id);
      const g = S.game.now;
      if (g) {
        // Город мог появиться или я мог переключиться в другой
        const prev = S.town.value?.id ?? 0;
        refresh(g);
        townArrived(g, prev);
      }
      return;
    }
    case 'chat':
      return S.addLine({ chat: { from: m.from, color: m.color, text: m.text } });
    case 'ping':
      return events.ping(m.x, m.y, S.players.value.find((p) => p.id === m.id)?.color ?? '#ffffff');
    case 'cursor':
      cursors.set(m.id, { x: m.x, y: m.y, tool: m.tool, r: m.r, at: performance.now() });
      return;
    case 'reject':
      S.site.value = null;
      return S.toast(m.text);
    case 'fail':
      leaveRoom();
      S.failure.value = m.text;
      return;
    case 'detail':
      S.detail.value = m.d;
      return;
  }
}

function refresh(g: Game) {
  const id = S.self.value?.town ?? 0;
  S.town.value = (id && g.towns.get(id)) || null;
  const s = S.selected.value;
  if (s && !(s.k === 'b' ? g.buildings.has(s.id) : g.people.has(s.id))) S.selected.value = null;
  S.rev.value++;
}

/** Мой город появился или я переключился в другой: показать его и подъехать камерой. */
function townArrived(g: Game, prev: number) {
  const now = S.town.value?.id ?? 0;
  if (!now || now === prev) return;
  S.site.value = null;
  S.setTool({ k: 'look' });
  if (!prev) way.enter(S.room.value);
  events.world(g, false);
}

// Вернулись на вкладку после сна — не ждём таймер
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S.link.value === 'lost') open();
});
