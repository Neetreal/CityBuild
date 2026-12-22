// Самое нужное из MQTT 3.1.1 поверх WebSocket: слушать одну тему и отправлять байты в другие.
// Открытые серверы MQTT пускают всех без регистрации, поэтому годятся как почта между браузерами.

export type Bytes = Uint8Array<ArrayBuffer>;

/** Подключение к одной службе. */
export interface Line {
  send(to: string, data: Uint8Array): void;
  /** Зовут дважды в секунду: напомнить о себе и заметить, что связь умерла. */
  beat(now: number): void;
  close(): void;
}

export interface On {
  up(): void;
  hear(data: Bytes): void;
  /** Связь пропала или не появилась. После этого подключение больше не нужно. */
  down(): void;
}

const CONNACK = 2;
const PUBLISH = 3;
const SUBACK = 9;
/** Как часто напоминаем о себе, мс. */
const PING = 20_000;
/** Служба отвечает на каждое напоминание. Молчит столько — связи нет, хотя браузер этого ещё не заметил. */
const DEAD = 50_000;
/** Через сколько секунд молчания служба сама нас отключит. С запасом: у скрытой вкладки часы отстают. */
const KEEP = 90;

const utf = new TextEncoder();
const word = (n: number) => [n >> 8, n & 255];
const str = (s: string) => {
  const b = utf.encode(s);
  return [...word(b.length), ...b];
};

export function packet(head: number, ...parts: ArrayLike<number>[]): Bytes {
  const size = parts.reduce((n, p) => n + p.length, 0);
  // Длина пишется по семь бит, старший бит говорит, что дальше есть ещё
  const len: number[] = [];
  let rest = size;
  do {
    len.push(rest > 127 ? (rest & 127) | 128 : rest);
    rest >>= 7;
  } while (rest);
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

/** Пакеты идут сплошным потоком: в одном сообщении WebSocket их может быть и два, и половина. */
export function unpack(take: (head: number, body: Bytes) => void) {
  let rest: Bytes = new Uint8Array(0);
  return (chunk: Uint8Array) => {
    const all = new Uint8Array(rest.length + chunk.length);
    all.set(rest);
    all.set(chunk, rest.length);
    rest = all;
    while (rest.length > 1) {
      let size = 0;
      let at = 1;
      for (let more = true; more; at++) {
        if (at >= rest.length || at > 4) return;
        size += (rest[at] & 127) << (7 * (at - 1));
        more = rest[at] > 127;
      }
      if (rest.length < at + size) return;
      const head = rest[0];
      const body = rest.slice(at, at + size);
      rest = rest.subarray(at + size);
      take(head, body);
    }
  };
}

export function mqtt(url: string, login: string, topic: string, on: On): Line {
  const ws = new WebSocket(url, 'mqtt');
  ws.binaryType = 'arraybuffer';
  let over = false;
  let heard = Date.now();
  let pinged = heard;
  const put = (p: Bytes) => {
    if (ws.readyState === 1) ws.send(p);
  };
  const end = () => {
    if (over) return;
    over = true;
    ws.close();
    on.down();
  };
  const take = unpack((head, body) => {
    const kind = head >> 4;
    if (over) return;
    if (kind === CONNACK) {
      if (body[1]) end();
      else put(packet(0x82, word(1), str(topic), [0]));
    } else if (kind === SUBACK) {
      if (body[2] > 2) end();
      else on.up();
    } else if (kind === PUBLISH) {
      on.hear(body.slice(2 + ((body[0] << 8) | body[1]) + (head & 6 ? 2 : 0)));
    }
  });
  ws.onopen = () => {
    const id = `citybuild-${Math.random().toString(36).slice(2, 12)}`;
    put(packet(0x10, str('MQTT'), [4, login ? 0xc2 : 2], word(KEEP), str(id), login ? [...str(login), ...str(login)] : []));
  };
  ws.onmessage = (e: MessageEvent<ArrayBuffer>) => {
    heard = Date.now();
    take(new Uint8Array(e.data));
  };
  ws.onclose = end;
  ws.onerror = end;
  return {
    send: (to, data) => put(packet(0x30, str(to), data)),
    beat(now) {
      if (now - heard > DEAD) return end();
      if (now - pinged < PING) return;
      pinged = now;
      put(packet(0xc0));
    },
    close() {
      over = true;
      put(packet(0xe0));
      ws.close();
    },
  };
}
