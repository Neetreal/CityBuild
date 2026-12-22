// Точка входа сервера: один порт для страницы и WebSocket.
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/protocol';
import { yearOf } from '../shared/config';
import type { Room } from './room';
import { createRoom, findRoom, isCode, saveAll, startHousekeeping } from './rooms';
import { serveStatic } from './static';

const PORT = Number(process.env.PORT ?? 3000);
const PROD = process.argv.includes('--prod');
/** Сообщений в секунду от одного клиента. */
const RATE = 80;

const http = createServer((req, res) => {
  const url = req.url ?? '/';
  if (url.startsWith('/api/room/')) {
    const code = url.slice('/api/room/'.length).split('?')[0].toUpperCase();
    const room = isCode(code) ? findRoom(code) : null;
    const town = room?.world.towns.values().next().value;
    res.writeHead(room ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(room ? {
      code: room.code,
      town: town?.name ?? null,
      year: yearOf(room.world.tick),
      players: room.online.map((p) => p.name),
    } : { error: 'Комната не найдена' }));
    return;
  }
  void page(req, res);
});

let page: (req: Parameters<ReturnType<typeof serveStatic>>[0], res: Parameters<ReturnType<typeof serveStatic>>[1]) => unknown;

if (PROD) {
  if (!existsSync('dist/index.html')) {
    console.error('Нет сборки клиента. Запустите: npm run build');
    process.exit(1);
  }
  page = serveStatic('dist');
} else {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ server: { middlewareMode: true, hmr: { server: http }, allowedHosts: true }, appType: 'spa' });
  page = (req, res) => vite.middlewares(req, res);
}

// --- WebSocket ---

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: { threshold: 1024 } });

http.on('upgrade', (req, socket, head) => {
  // Остальные апгрейды (горячая перезагрузка Vite) обрабатывает сам Vite
  if (new URL(req.url ?? '/', 'http://x').pathname === '/ws') wss.handleUpgrade(req, socket, head, (ws) => connect(ws));
  else if (PROD) socket.destroy();
});

const alive = new WeakSet<WebSocket>();

function connect(ws: WebSocket) {
  let room: Room | null = null;
  let player: Exclude<ReturnType<Room['join']>, string> | null = null;
  let budget = RATE;
  let refill = Date.now();
  let noted = false;
  alive.add(ws);
  ws.on('pong', () => alive.add(ws));
  ws.on('error', () => ws.terminate());

  const fail = (text: string) => {
    ws.send(JSON.stringify({ k: 'fail', text } satisfies ServerMsg));
    ws.close();
  };

  ws.on('message', (data) => {
    const now = Date.now();
    budget = Math.min(RATE, budget + ((now - refill) * RATE) / 1000);
    refill = now;
    if (--budget < 0) return;
    let m: ClientMsg;
    try {
      m = JSON.parse(String(data)) as ClientMsg;
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    try {
      receive(m);
    } catch (e) {
      // Испорченное сообщение одного клиента не должно уронить игру остальным.
      // Пишем один раз на соединение, чтобы журнал нельзя было завалить
      if (!noted) console.error('Ошибка в сообщении клиента:', e);
      noted = true;
    }
  });

  const receive = (m: ClientMsg) => {
    if (room && player) return room.handle(player, m);
    if (m.k === 'create') {
      const seed = typeof m.seed === 'string' ? m.seed.trim().slice(0, 32) : '';
      room = createRoom(seed || randomSeed());
      if (!room) return fail('Сервер переполнен. Попробуйте позже');
    } else if (m.k === 'join') {
      room = findRoom(String(m.room).toUpperCase());
      if (!room) return fail('Такой комнаты нет. Проверьте код или создайте новую');
    } else return;
    const p = room.join(ws, { name: m.name, color: m.color, token: String(m.token ?? ''), own: m.own === true });
    if (typeof p === 'string') {
      room = null;
      return fail(p);
    }
    player = p;
  };

  ws.on('close', () => {
    if (!room || !player) return;
    room.leave(player, ws);
    if (!room.online.length) saveAll();
  });
}

// Проверка связи: мёртвые соединения закрываем, живые не даём закрыть прокси
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) ws.terminate();
    else {
      alive.delete(ws);
      ws.ping();
    }
  }
}, 20_000).unref();

const WORDS = ['лукоморье', 'дубрава', 'излучина', 'предгорье', 'заречье', 'полесье', 'долина', 'перевал', 'взморье', 'пуща'];
const randomSeed = () => `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${Math.floor(Math.random() * 900 + 100)}`;

// --- Запуск и остановка ---

startHousekeeping();
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    saveAll();
    process.exit(0);
  });
}

http.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Порт ${PORT} занят. Укажите другой, например: PORT=${PORT + 1} npm start` : e);
  process.exit(1);
});

http.listen(PORT, '0.0.0.0', () => {
  const { port } = http.address() as AddressInfo;
  console.log(`CityBuild запущен: http://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`В локальной сети: http://${a.address}:${port}`);
  }
});
