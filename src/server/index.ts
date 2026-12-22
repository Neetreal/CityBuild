// Точка входа сервера: один порт для страницы и WebSocket.
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { isCode } from '../room/code';
import { session } from '../room/session';
import { createRoom, findRoom, saveAll, startHousekeeping } from './rooms';
import { serveStatic } from './static';

const PORT = Number(process.env.PORT ?? 3000);
const PROD = process.argv.includes('--prod');

const http = createServer((req, res) => {
  const url = req.url ?? '/';
  if (url.startsWith('/api/room/')) {
    const code = url.slice('/api/room/'.length).split('?')[0].toUpperCase();
    const room = isCode(code) ? findRoom(code) : null;
    res.writeHead(room ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(room?.info() ?? { error: 'Комната не найдена' }));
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
  alive.add(ws);
  ws.on('pong', () => alive.add(ws));
  ws.on('error', () => ws.terminate());
  const s = session(ws, { create: createRoom, find: findRoom, empty: saveAll });
  ws.on('message', (data) => void s.message(String(data)));
  ws.on('close', () => s.close());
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
