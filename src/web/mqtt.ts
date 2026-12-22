// Самое нужное из MQTT 3.1.1 поверх WebSocket: слушать одну тему и отправлять байты в другие.
// Общедоступные серверы MQTT пускают всех без регистрации.

const CONNACK = 2;
const PUBLISH = 3;
const SUBACK = 9;
/** Сколько секунд сервер ждёт от нас хоть чего-нибудь. Напоминаем о себе вдвое чаще. */
const KEEP = 50;

const utf = new TextEncoder();
const word = (n: number) => [n >> 8, n & 255];
const str = (s: string) => {
  const b = utf.encode(s);
  return [...word(b.length), ...b];
};

function packet(head: number, ...parts: ArrayLike<number>[]): Uint8Array<ArrayBuffer> {
  const size = parts.reduce((n, p) => n + p.length, 0);
  // Длина пишется по семь бит: старший говорит, что дальше есть ещё
  const len: number[] = [];
  for (let n = size; ; n >>= 7) {
    len.push(n > 127 ? (n & 127) | 128 : n);
    if (n <= 127) break;
  }
  const out = new Uint8Array(1 + len.length + size);
  out[0] = head;
  out.set(len, 1);
  let at = 1 + len.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Сервер шлёт пакеты сплошным потоком: в одном сообщении WebSocket их может быть полтора. */
function unpack(take: (head: number, body: Uint8Array) => void) {
  let rest = new Uint8Array(0);
  return (chunk: Uint8Array) => {
    const all = new Uint8Array(rest.length + chunk.length);
    all.set(rest);
    all.set(chunk, rest.length);
    rest = all;
    for (;;) {
      let size = 0;
      let at = 1;
      let more = true;
      while (more) {
        if (at >= rest.length || at > 4) return;
        size += (rest[at] & 127) << (7 * (at - 1));
        more = rest[at++] > 127;
      }
      if (rest.length < at + size) return;
      const head = rest[0];
      const body = rest.subarray(at, at + size);
      rest = rest.subarray(at + size);
      take(head, body);
    }
  };
}

export interface Line {
  send(topic: string, data: Uint8Array): void;
  close(): void;
  /** Сколько байт ещё не ушло в сеть. */
  waiting(): number;
}

export function mqtt(url: string, login: string, topic: string, on: { up(): void; hear(data: Uint8Array): void; down(): void }): Line {
  const ws = new WebSocket(url, 'mqtt');
  ws.binaryType = 'arraybuffer';
  let beat: ReturnType<typeof setInterval> | undefined;
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    clearInterval(beat);
    ws.close();
    on.down();
  };
  const put = (p: Uint8Array<ArrayBuffer>) => {
    if (ws.readyState === 1) ws.send(p);
  };
  const take = unpack((head, body) => {
    const kind = head >> 4;
    if (kind === CONNACK) {
      if (body[1]) return end();
      put(packet(0x82, word(1), str(topic), [0]));
      beat = setInterval(() => put(packet(0xc0)), (KEEP * 1000) / 2);
    } else if (kind === SUBACK) {
      if (body[2] > 2) return end();
      on.up();
    } else if (kind === PUBLISH) {
      const from = 2 + ((body[0] << 8) | body[1]) + (head & 6 ? 2 : 0);
      on.hear(body.slice(from));
    }
  });
  ws.onopen = () => {
    const id = `cb${Math.random().toString(36).slice(2, 12)}`;
    put(packet(0x10, str('MQTT'), [4, login ? 0xc2 : 2], word(KEEP), str(id), login ? [...str(login), ...str(login)] : []));
  };
  ws.onmessage = (e: MessageEvent<ArrayBuffer>) => take(new Uint8Array(e.data));
  ws.onclose = end;
  ws.onerror = end;
  return {
    send: (to, data) => put(packet(0x30, str(to), data)),
    close: () => {
      put(packet(0xe0));
      over = true;
      clearInterval(beat);
      ws.close();
    },
    waiting: () => ws.bufferedAmount,
  };
}
