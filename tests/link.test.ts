// Связь между браузерами: конверты, почта с потерями и вход друга, которого напрямую не пускают.
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import type { Ears, Wire } from '../src/client/way';
import { PLAYER_COLORS } from '../src/shared/config';
import { PROTOCOL, type ClientMsg, type ServerMsg } from '../src/shared/protocol';
import { Flow } from '../src/web/flow';
import { Host, type FromHost } from '../src/web/host';
import { mqtt, packet, unpack, type Bytes } from '../src/web/mqtt';
import { newKeys, placeOf, senderOf } from '../src/web/seal';

const utf = new TextEncoder();
const real = globalThis.setTimeout;
const nap = (ms: number) => new Promise((r) => real(r, ms));

/** Часы теста идут быстрее настоящих. Шифрование и сжатие работают по-настоящему, им нужны паузы. */
async function pass(ms: number, each = () => {}) {
  for (let t = 0; t < ms; t += 25) {
    vi.advanceTimersByTime(25);
    each();
    await nap(1);
  }
}
/** Ждём, пока что-то случится, но не дольше ms по часам теста. */
async function until(what: () => unknown, ms = 10_000, each = () => {}) {
  for (let t = 0; t < ms && !what(); t += 50) await pass(50, each);
}
const fake = () => vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
afterEach(() => vi.useRealTimers());

describe('конверты', () => {
  it('записку прочтёт только тот, кому она написана', async () => {
    const place = await placeOf('ABCDE');
    const [host, guest, spy] = [await newKeys(place), await newKeys(place), await newKeys(place)];
    const hello = await guest.hello.seal(utf.encode('привет'));
    expect(new TextDecoder().decode((await host.hello.open(hello))!)).toBe('привет');

    const answer = await (await host.talk(hello)).seal(utf.encode('мой адрес 192.168.0.7'));
    expect(new TextDecoder().decode((await (await guest.talk(answer)).open(answer))!)).toBe('мой адрес 192.168.0.7');
    // Подсмотревший знает код города и видел обе записки, но ответ ему не открыть
    expect(await (await spy.talk(answer)).open(answer)).toBeNull();
    expect(new TextDecoder('latin1').decode(answer)).not.toContain('192.168');
    expect(senderOf(answer)).not.toBe(senderOf(hello));
  });

  it('без кода города не прочесть приветствие и не выдать себя за хозяина', async () => {
    const [mine, other] = [await placeOf('ABCDE'), await placeOf('ABCDF')];
    expect(mine.box).toMatch(/^[0-9a-f]{32}$/);
    expect(mine.box).not.toBe(other.box);
    const [guest, thief] = [await newKeys(mine), await newKeys(other)];
    const hello = await guest.hello.seal(utf.encode('{}'));
    expect(await thief.hello.open(hello)).toBeNull();
    const lie = await (await thief.talk(hello)).seal(utf.encode('{"relay":true}'));
    expect(await (await guest.talk(lie)).open(lie)).toBeNull();
  });

  it('испорченная записка не открывается и ничего не роняет', async () => {
    const keys = await newKeys(await placeOf('ABCDE'));
    const note = await keys.hello.seal(utf.encode('привет'));
    note[note.length - 1] ^= 1;
    expect(await keys.hello.open(note)).toBeNull();
    for (const junk of [new Uint8Array(0), new Uint8Array(200), utf.encode('{"hello":1}'), note.slice(0, 40)]) {
      expect(senderOf(junk)).toBeNull();
      expect(await keys.hello.open(junk)).toBeNull();
    }
  });
});

describe('игра по почте', () => {
  /** Два конца и почта между ними. */
  function pair(o: { loss: number; late: number; limit?: number }) {
    const got: [string[], string[]] = [[], []];
    const over = [0, 0];
    let notes = 0;
    let bytes = 0;
    const ends: Flow[] = [];
    // Потери одинаковы при каждом запуске
    let seed = 7;
    const dice = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const put = (to: number) => (note: Bytes) => {
      notes++;
      bytes += note.length;
      if (dice() < o.loss) return;
      setTimeout(() => ends[to].take(note), 20 + dice() * o.late);
      // Изредка почта приносит одно и то же дважды
      if (dice() < 0.1) setTimeout(() => ends[to].take(note), 20 + dice() * o.late);
    };
    for (const k of [0, 1]) ends.push(new Flow(put(1 - k), o.limit ?? 1e7, { text: (t) => got[k].push(t), close: () => over[k]++ }));
    return { ends, got, over, beat: () => ends.forEach((e) => e.beat()), stat: () => ({ notes, bytes }) };
  }

  it('всё доходит по порядку, хотя почта теряет каждую четвёртую записку и путает остальные', async () => {
    fake();
    const p = pair({ loss: 0.25, late: 400 });
    // Случайный текст почти не сжимается, поэтому займёт много записок
    const long = Array.from({ length: 9000 }, (_, i) => String.fromCodePoint(0x430 + ((i * i * 7919) % 32))).join('') + '🏠'.repeat(5000) + crypto.randomUUID().repeat(1500);
    const down = Array.from({ length: 60 }, (_, i) => (i === 5 ? long : `новость ${i}`));
    const up = Array.from({ length: 25 }, (_, i) => `команда ${i}`);
    for (let k = 0; k < 60; k++) {
      p.ends[0].send(down[k]);
      if (up[k]) p.ends[1].send(up[k]);
      await pass(100, p.beat);
    }
    await until(() => p.got[1].length === 60 && p.got[0].length === 25, 20_000, p.beat);
    expect(p.got[1]).toEqual(down);
    expect(p.got[0]).toEqual(up);
    expect(p.over).toEqual([0, 0]);
  });

  it('частые мелкие новости собираются в пачки', async () => {
    fake();
    const p = pair({ loss: 0, late: 0 });
    let size = 0;
    for (let k = 0; k < 100; k++) {
      const text = JSON.stringify({ k: 'delta', tick: k, m: Array.from({ length: 40 }, (_, i) => (i * k) % 97) });
      size += text.length;
      p.ends[0].send(text);
      await pass(100, p.beat);
    }
    await until(() => p.got[1].length === 100, 5000, p.beat);
    expect(p.got[1].length).toBe(100);
    expect(p.stat().notes).toBeLessThan(75);
    expect(p.stat().bytes).toBeLessThan(size * 0.7);
  });

  it('если почта пропала совсем, соединение закрывается, а не висит', async () => {
    fake();
    const p = pair({ loss: 1, late: 0 });
    p.ends[0].send('есть кто живой?');
    await pass(15_000, p.beat);
    expect(p.over[0]).toBe(0);
    await pass(8000, p.beat);
    expect(p.over[0]).toBe(1);
  });

  it('слишком длинное сообщение обрывает соединение, даже если хорошо сжалось', async () => {
    fake();
    const p = pair({ loss: 0, late: 0, limit: 50_000 });
    p.ends[0].send('x'.repeat(40_000));
    await until(() => p.got[1].length, 5000, p.beat);
    expect(p.got[1].length).toBe(1);
    p.ends[0].send('x'.repeat(3_000_000));
    await until(() => p.over[1], 10_000, p.beat);
    expect(p.over[1]).toBe(1);
  });
});

describe('MQTT', () => {
  it('пакеты разбираются, как бы ни порезал их поток', () => {
    const sizes = [0, 1, 125, 126, 127, 128, 300, 16_383, 16_384, 70_000];
    const all = sizes.map((n, i) => packet(0x30 + (i % 2), new Uint8Array(n).fill(i)));
    const flat = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    all.reduce((at, p) => (flat.set(p, at), at + p.length), 0);
    for (const step of [1, 7, 1000, flat.length]) {
      const got: [number, number, number][] = [];
      const take = unpack((head, body) => got.push([head, body.length, body[0] ?? -1]));
      for (let at = 0; at < flat.length; at += step) take(flat.subarray(at, at + step));
      expect(got).toEqual(sizes.map((n, i) => [0x30 + (i % 2), n, n ? i : -1]));
    }
  });

  it('подключается, слышит свою тему и замечает обрыв', async () => {
    const seen: number[][] = [];
    const wss = new WebSocketServer({ port: 0, handleProtocols: () => 'mqtt' });
    await new Promise((r) => wss.once('listening', r));
    wss.on('connection', (ws) => {
      const take = unpack((head, body) => {
        seen.push([head, ...body]);
        const kind = head >> 4;
        if (kind === 1) ws.send(packet(0x20, [0, 0]));
        if (kind === 8) ws.send(packet(0x90, [body[0], body[1], 0]));
        if (kind === 3) ws.send(packet(0x30, body));
      });
      ws.on('message', (d) => take(new Uint8Array(d as Buffer)));
    });
    const got: string[] = [];
    let down = 0;
    const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
    const line = await new Promise<ReturnType<typeof mqtt>>((ok) => {
      const l = mqtt(url, 'public', 'город/1', { up: () => ok(l), hear: (d) => got.push(new TextDecoder().decode(d)), down: () => down++ });
    });
    line.send('город/1', utf.encode('записка'));
    for (let t = 0; t < 40 && !got.length; t++) await nap(25);
    expect(got).toEqual(['записка']);
    // Имя протокола, версия, вход с паролем и чистый сеанс
    expect(seen[0].slice(0, 9)).toEqual([0x10, 0, 4, ...utf.encode('MQTT'), 4, 0xc2]);
    for (const c of wss.clients) c.terminate();
    for (let t = 0; t < 40 && !down; t++) await nap(25);
    expect(down).toBe(1);
    wss.close();
  });
});

// Почта в памяти вместо настоящих служб. WebRTC в Node.js нет, поэтому напрямую здесь не соединиться
const hub = vi.hoisted(() => ({
  boxes: new Map<string, Set<(note: Uint8Array<ArrayBuffer>, via: number) => void>>(),
  /** Какие службы работают у того, кто подключается следующим. */
  works: [0, 1, 2] as number[],
  loss: 0,
  through: [] as number[],
  sent: [] as Uint8Array[],
}));

vi.mock('../src/web/post', () => ({
  canCarry: (via: number) => via > 0,
  nameOf: (via: number) => `служба ${via}`,
  openPost(box: string, on: { up(via: number): void; hear(note: Uint8Array<ArrayBuffer>, via: number): void }) {
    const works = hub.works;
    let live: number[] = [];
    const hear = (note: Uint8Array<ArrayBuffer>, via: number) => live.includes(via) && on.hear(note, via);
    hub.boxes.set(box, (hub.boxes.get(box) ?? new Set()).add(hear));
    for (const via of works) {
      setTimeout(() => {
        live.push(via);
        on.up(via);
      }, 100 + via * 50);
    }
    return {
      send(to: string, note: Uint8Array<ArrayBuffer>, via?: number) {
        for (const v of live) {
          if (via !== undefined && via !== v) continue;
          hub.through.push(v);
          hub.sent.push(note);
          if (Math.random() >= hub.loss) setTimeout(() => hub.boxes.get(to)?.forEach((f) => f(note, v)), 30);
        }
      },
      up: () => live,
      beat() {},
      close() {
        live = [];
        hub.boxes.get(box)?.delete(hear);
      },
      report: () => works.join(),
    };
  },
}));

describe('друг, которого не пускают напрямую', () => {
  let peers: typeof import('../src/web/peers');
  let seal: typeof import('../src/web/seal');
  let ticker: ReturnType<typeof setInterval>;

  /** Свежая страница: почта и память о городах без прямого пути у каждой свои. */
  async function page() {
    clearInterval(ticker);
    vi.resetModules();
    peers = await import('../src/web/peers');
    seal = await import('../src/web/seal');
    ticker = setInterval(peers.beat, 500);
  }
  beforeEach(async () => {
    Object.assign(hub, { works: [0, 1, 2], loss: 0, through: [], sent: [] });
    hub.boxes.clear();
    fake();
    await page();
  });
  afterEach(() => clearInterval(ticker));

  const hello = (name: string) => ({ v: PROTOCOL, name, color: PLAYER_COLORS[0], token: '', own: false });

  /** Хозяин с настоящей комнатой и открытой дверью, как на странице. */
  async function town() {
    const lines = new Map<number, (m: FromHost) => void>();
    const host = new Host({ read: async () => null, write: async () => {}, drop: async () => {}, cards: async () => [] }, async () => () => {}, (m) => 'id' in m && lines.get(m.id)?.(m));
    let room = '';
    let seq = 1;
    const mine: ServerMsg[] = [];
    lines.set(1, (m) => m.k === 'msg' && mine.push(JSON.parse(m.text) as ServerMsg));
    await host.handle({ k: 'open', id: 1, guest: false });
    await host.handle({ k: 'msg', id: 1, text: JSON.stringify({ k: 'create', seed: 'долина', ...hello('Аня') }) });
    for (const m of mine) if (m.k === 'welcome') room = m.room;
    // Адрес города считается долго: заранее, чтобы часы теста не убежали
    await seal.placeOf(room);
    const seen: boolean[] = [];
    const left: number[] = [];
    const greet = (guest: Wire): Ears => {
      const id = ++seq;
      lines.set(id, (m) => (m.k === 'msg' ? guest.send(m.text) : m.k === 'close' && guest.close()));
      return {
        open: () => void host.handle({ k: 'open', id, guest: true }),
        text: (text) => void host.handle({ k: 'msg', id, text }),
        close: () => {
          left.push(id);
          lines.delete(id);
          void host.handle({ k: 'close', id });
        },
      };
    };
    const shut = peers.openDoor(room, greet, (v) => seen.push(v));
    return { room, mine, seen, left, shut, stop: () => host.handle({ k: 'close', id: 1 }) };
  }

  function friend(code: string) {
    const f = { got: [] as ServerMsg[], steps: [] as string[], opened: 0, closed: null as string | null, report: '', byMail: null as boolean | null, wire: null as unknown as Wire };
    f.wire = peers.callHost(
      code,
      { open: () => f.opened++, text: (t) => f.got.push(JSON.parse(t) as ServerMsg), close: (why) => (f.closed = why ?? '') },
      { step: (t) => f.steps.push(t), report: (t) => (f.report = t), path: (m) => (f.byMail = m) },
    );
    return f;
  }
  const say = (f: { wire: Wire }, m: ClientMsg) => f.wire.send(JSON.stringify(m));

  it('входит через почту и играет, хотя она теряет каждую пятую записку', async () => {
    const t = await town();
    hub.loss = 0.2;
    const f = friend(t.room);
    await until(() => f.opened);
    expect(t.seen).toEqual([true]);
    expect(f).toMatchObject({ opened: 1, byMail: true, closed: null });
    say(f, { k: 'join', room: t.room, ...hello('Боря') });
    await until(() => f.got.some((m) => m.k === 'delta'));
    const welcome = f.got[0] as Extract<ServerMsg, { k: 'welcome' }>;
    expect(welcome).toMatchObject({ k: 'welcome', room: t.room });
    expect(welcome.players.map((p) => p.name)).toEqual(['Аня', 'Боря']);
    say(f, { k: 'chat', text: 'Привет! 🏠' });
    await until(() => t.mine.some((m) => m.k === 'chat'));
    expect(t.mine.find((m) => m.k === 'chat')).toMatchObject({ from: 'Боря', text: 'Привет! 🏠' });

    // Вышел — хозяин узнаёт сразу, а не когда устанет ждать
    hub.loss = 0;
    f.wire.close();
    await until(() => t.left.length, 3000);
    expect(t.left).toEqual([2]);
    t.shut();
    await t.stop();
  });

  it('хватает одной общей службы, а через PeerJS сама игра не идёт', async () => {
    hub.works = [0, 1];
    const t = await town();
    await until(() => t.seen.length);
    await pass(500);
    hub.works = [0, 1, 2];
    const f = friend(t.room);
    await until(() => f.opened);
    expect(f.opened).toBe(1);
    hub.through = [];
    say(f, { k: 'join', room: t.room, ...hello('Боря') });
    await until(() => f.got.length > 5);
    expect(f.got.length).toBeGreaterThan(5);
    expect(new Set(hub.through)).toEqual(new Set([1]));

    // Во второй раз друг сразу идёт в обход и на прямой путь времени не тратит
    f.wire.close();
    const again = friend(t.room);
    await until(() => again.opened, 3000);
    expect(again).toMatchObject({ opened: 1, byMail: true });
    t.shut();
    // Хозяин попрощался
    await until(() => again.closed !== null, 3000);
    expect(again.closed).toBe('');
    await t.stop();
  });

  it('в записках не видно ни имён, ни кода города', async () => {
    const t = await town();
    const f = friend(t.room);
    await until(() => f.opened);
    say(f, { k: 'join', room: t.room, ...hello('Борислав') });
    await until(() => f.got.length);
    expect(f.got[0].k).toBe('welcome');
    const all = hub.sent.map((n) => new TextDecoder().decode(n)).join('');
    for (const secret of ['Борислав', t.room, 'welcome', 'relay']) expect(all).not.toContain(secret);
    expect([...hub.boxes.keys()].join()).not.toContain(t.room);
    t.shut();
    await t.stop();
  });

  it('объясняет, почему не вошёл: города нет или нет связи', async () => {
    await seal.placeOf('ZZZZZ');
    const f = friend('ZZZZZ');
    await until(() => f.closed);
    expect(f.closed).toBe(peers.absent('ZZZZZ'));
    expect(f.report).toContain('Хозяин не ответил');

    hub.works = [];
    await page();
    await seal.placeOf('ZZZZZ');
    const g = friend('ZZZZZ');
    await until(() => g.closed, 20_000);
    expect(g.closed).toContain('Не отвечает ни одна из служб');
  });

  it('пропавшего хозяина и пропавшего друга замечают обе стороны', async () => {
    const t = await town();
    const f = friend(t.room);
    await until(() => f.opened);
    say(f, { k: 'join', room: t.room, ...hello('Боря') });
    await until(() => f.got.length > 3);
    hub.loss = 1;
    await until(() => f.closed !== null && t.left.length, 20_000);
    expect(f.closed).toBe('');
    expect(t.left).toEqual([2]);
    t.shut();
    await t.stop();
  });
});
