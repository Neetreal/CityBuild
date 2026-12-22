// Связь с сервером: вход, переподключение, разбор сообщений.
import type { ClientMsg, Command, ServerMsg } from '../shared/protocol';
import { Game } from './game';
import * as S from './store';

type Remote = { x: number; y: number; tool: string | null; r: number; at: number };

/** Курсоры других игроков. */
export const cursors = new Map<number, Remote>();

export const events: {
  world: (g: Game, first: boolean) => void;
  ping: (x: number, y: number, color: string) => void;
} = { world: () => {}, ping: () => {} };

let ws: WebSocket | null = null;
let retry = 0;
let timer = 0;
let wanted: { k: 'create'; seed: string } | { k: 'join'; room: string } | null = null;

function hello() {
  const code = wanted?.k === 'join' ? wanted.room : '';
  const own = code ? S.memory.get(`token:${code}`, 'tab') : '';
  return {
    name: S.myName.value.trim() || 'Безымянный',
    color: S.myColor.value,
    token: own || (code ? S.memory.get(`token:${code}`) : ''),
    own: !!own,
  };
}

export function send(m: ClientMsg) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(m));
}

export const command = (c: Command) => send({ k: 'cmd', c });

export function createRoom(seed: string) {
  wanted = { k: 'create', seed };
  open();
}

export function joinRoom(code: string) {
  wanted = { k: 'join', room: code.trim().toUpperCase() };
  open();
}

export function leaveRoom() {
  wanted = null;
  clearTimeout(timer);
  ws?.close();
  ws = null;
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
  history.replaceState(null, '', '/');
}

function open() {
  if (!wanted) return;
  clearTimeout(timer);
  S.failure.value = '';
  if (S.link.value === 'menu') S.link.value = 'connecting';
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    if (!wanted || sock !== ws) return sock.close();
    send(wanted.k === 'create' ? { k: 'create', seed: wanted.seed, ...hello() } : { k: 'join', room: wanted.room, ...hello() });
  };
  sock.onmessage = (e) => {
    if (sock === ws) receive(JSON.parse(String(e.data)) as ServerMsg);
  };
  sock.onclose = () => {
    if (sock !== ws || !wanted) return;
    if (S.link.value === 'connecting' && retry >= 2) {
      wanted = null;
      retry = 0;
      S.link.value = 'menu';
      S.failure.value = 'Сервер не отвечает. Попробуйте ещё раз';
      return;
    }
    if (S.link.value === 'playing') S.link.value = 'lost';
    retry++;
    timer = window.setTimeout(open, Math.min(8000, 500 * 1.7 ** retry));
  };
}

function receive(m: ServerMsg) {
  switch (m.k) {
    case 'welcome': {
      retry = 0;
      const first = S.room.value !== m.room || !S.game.now;
      wanted = { k: 'join', room: m.room };
      S.memory.set(`token:${m.room}`, m.token, 'tab');
      S.memory.set(`token:${m.room}`, m.token);
      S.memory.set('last', m.room);
      S.me.value = m.you;
      S.room.value = m.room;
      S.speed.value = m.speed;
      S.players.value = m.players;
      let g = S.game.now;
      if (first || !g) g = new Game(m.seed, m.snap);
      else g.load(m.snap);
      g.speed = m.speed;
      S.game.now = g;
      S.feed.value = [];
      for (const c of m.chat) S.addLine({ chat: c }, false);
      history.replaceState(null, '', `/${m.room}`);
      refresh(g);
      events.world(g, first);
      if (first) S.setTool(S.town.value ? { k: 'look' } : { k: 'found' });
      S.link.value = 'playing';
      return;
    }
    case 'delta': {
      const g = S.game.now;
      if (!g) return;
      const had = !!S.town.value;
      g.delta(m);
      if (m.towns || m.b || m.bx || m.c || m.cx) refresh(g);
      for (const l of m.log ?? []) if (!l.town || l.town === S.town.value?.id) S.addLine({ log: l });
      if (!had && S.town.value) {
        S.site.value = null;
        S.setTool({ k: 'look' });
        events.world(g, false);
      }
      return;
    }
    case 'speed':
      if (S.game.now) S.game.now.speed = m.v;
      S.speed.value = m.v;
      return;
    case 'players':
      S.players.value = m.list;
      for (const id of cursors.keys()) if (!m.list.some((p) => p.id === id && p.online)) cursors.delete(id);
      return;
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
      wanted = null;
      ws?.close();
      ws = null;
      leaveRoom();
      S.failure.value = m.text;
      return;
    case 'detail':
      S.detail.value = m.d;
      return;
  }
}

function refresh(g: Game) {
  const id = S.self.value?.town || g.towns.keys().next().value;
  S.town.value = (id && g.towns.get(id)) || null;
  const s = S.selected.value;
  if (s && !(s.k === 'b' ? g.buildings.has(s.id) : g.people.has(s.id))) S.selected.value = null;
  S.rev.value++;
}

// Вернулись на вкладку после сна — не ждём таймер
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S.link.value === 'lost') open();
});
