// Сервер целиком: отдельный процесс и настоящие WebSocket-соединения.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PLAYER_COLORS } from '../src/shared/config';
import { hallSite, idx, placementError } from '../src/shared/placement';
import { PROTOCOL, type ServerMsg } from '../src/shared/protocol';
import { World } from '../src/sim/world';

const SEED = 'долина';
const data = mkdtempSync(join(tmpdir(), 'citybuild-'));
let server: ChildProcess;
let port = 0;

async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], { env: { ...process.env, PORT: '0', DATA_DIR: data }, stdio: ['ignore', 'pipe', 'inherit'] });
  port = await new Promise<number>((done, fail) => {
    server.stdout!.on('data', (d) => {
      const m = /localhost:(\d+)/.exec(String(d));
      if (m) done(Number(m[1]));
    });
    server.once('exit', (code) => fail(new Error(`Сервер вышел с кодом ${code}`)));
  });
}

const stop = () => new Promise<void>((done) => {
  server.removeAllListeners('exit');
  server.once('exit', () => done());
  server.kill('SIGTERM');
});

type Of<K extends ServerMsg['k']> = Extract<ServerMsg, { k: K }>;

class Client {
  readonly got: ServerMsg[] = [];
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => this.got.push(JSON.parse(String(d)) as ServerMsg));
  }

  static async open() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const c = new Client(ws);
    await new Promise((done, fail) => ws.once('open', done).once('error', fail));
    return c;
  }

  send(m: unknown) {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }

  /** Ждёт сообщение, которое уже пришло или придёт. */
  async wait<K extends ServerMsg['k']>(k: K, fits: (m: Of<K>) => boolean = () => true): Promise<Of<K>> {
    for (let t = 0; t < 100; t++) {
      const m = this.got.find((q) => q.k === k && fits(q as Of<K>));
      if (m) return m as Of<K>;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Не дождались «${k}». Пришло: ${this.got.map((q) => q.k).join(', ')}`);
  }
}

const hello = (name: string, token = '') => ({ v: PROTOCOL, name, color: PLAYER_COLORS[0], token, own: false });

beforeAll(start);
afterAll(async () => {
  await stop();
  rmSync(data, { recursive: true, force: true });
});

describe('сервер', () => {
  it('двое строят один город, и он переживает перезапуск', async () => {
    const anna = await Client.open();
    anna.send({ k: 'create', seed: SEED, ...hello('Аня') });
    const me = await anna.wait('welcome');
    expect(me.seed).toBe(SEED);
    expect(me.snap.towns).toEqual([]);

    const w = new World(SEED);
    const at = hallSite(w, w.map.starts[0])!;
    anna.send({ k: 'cmd', c: { k: 'found', x: at.x, y: at.y, r: 0, name: 'Берёзовый Яр' } });
    const town = (await anna.wait('delta', (d) => !!d.towns?.length)).towns![0];
    expect(town.name).toBe('Берёзовый Яр');

    const boris = await Client.open();
    boris.send({ k: 'join', room: me.room.toLowerCase(), ...hello('Боря') });
    const him = await boris.wait('welcome');
    expect(him.snap.towns.map((t) => t.name)).toEqual(['Берёзовый Яр']);
    const colors = him.players.map((p) => p.color);
    expect(new Set(colors).size).toBe(2);

    // У вошедшего города нет — он выбирает: войти в чужой или основать свой
    expect(him.players.find((p) => p.name === 'Боря')?.town).toBe(0);
    expect(him.players.find((p) => p.name === 'Аня')?.towns).toEqual([town.id]);
    boris.send({ k: 'switch', id: town.id });
    expect(
      (await boris.wait('players', (m) => m.list.find((p) => p.name === 'Боря')?.town === town.id)).list.find((p) => p.name === 'Боря')?.town,
    ).toBe(town.id);

    // Что построил один, видит другой
    w.provOwner = him.snap.prov;
    const hall = him.snap.buildings.find((b) => b.k === 'townhall')!;
    for (let y = hall.y; y < hall.y + 4; y++) for (let x = hall.x; x < hall.x + 4; x++) w.bat[idx(x, y)] = hall.id;
    let spot: [number, number] | null = null;
    for (let r = 3; r < 20 && !spot; r++) {
      for (let y = hall.y - r; y <= hall.y + r && !spot; y++) for (let x = hall.x - r; x <= hall.x + r && !spot; x++) if (!placementError(w, 'house', x, y, 0, town.id)) spot = [x, y];
    }
    boris.send({ k: 'cmd', c: { k: 'build', b: 'house', x: spot![0], y: spot![1], r: 0 } });
    const house = (await anna.wait('delta', (d) => !!d.b?.some((b) => b.k === 'house'))).b!.find((b) => b.k === 'house')!;
    expect([house.x, house.y]).toEqual(spot);

    anna.send({ k: 'chat', text: '  Привет! ' });
    expect(await boris.wait('chat')).toMatchObject({ from: 'Аня', text: 'Привет!' });
    boris.send({ k: 'speed', v: 0 });
    expect((await anna.wait('speed')).v).toBe(0);

    await stop();
    await start();
    const back = await Client.open();
    back.send({ k: 'join', room: me.room, ...hello('Аня', me.token) });
    const again = await back.wait('welcome');
    expect(again.you).toBe(me.you);
    expect(again.snap.towns[0].name).toBe('Берёзовый Яр');
    expect(again.snap.buildings.some((b) => b.id === house.id)).toBe(true);
    expect(again.chat.at(-1)?.text).toBe('Привет!');
  });

  it('незнакомый код комнаты: понятный отказ', async () => {
    const c = await Client.open();
    c.send({ k: 'join', room: 'ZZZZZ', ...hello('Кто-то') });
    expect((await c.wait('fail')).text).toMatch(/комнаты нет/);
  });

  it('испорченные сообщения не роняют игру остальным', async () => {
    const good = await Client.open();
    good.send({ k: 'create', seed: 'x', ...hello('Аня') });
    await good.wait('welcome');
    // JSON может подменить toString: приведение такого объекта к строке бросает ошибку
    const evil = { toString: 1, valueOf: 1 };
    const bad = await Client.open();
    for (const m of ['{', 'null', '[]', '{"k":"__proto__"}', { k: 'join', v: PROTOCOL, room: evil }, { k: 'create', v: PROTOCOL, seed: evil, name: evil, color: evil, token: '' }]) bad.send(m);
    await bad.wait('welcome');
    for (const k of ['found', 'build', 'raze', 'road', 'mark', 'trade', '__proto__']) bad.send({ k: 'cmd', c: { k, x: evil, y: evil, r: evil, b: evil, id: evil, n: evil, tiles: evil, name: evil } });
    for (const m of [{ k: 'cursor', x: 1, y: 1, tool: evil, r: evil }, { k: 'chat', text: evil }, { k: 'speed', v: evil }]) bad.send(m);
    good.send({ k: 'chat', text: 'я ещё здесь' });
    expect((await good.wait('chat')).text).toBe('я ещё здесь');
  });
});
