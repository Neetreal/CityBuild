// Почта: через неё браузеры находят друг друга, пока прямого соединения между ними нет.
// Службы бесплатные, и надеяться на одну нельзя: любая может сломаться или не открываться у чьего-то
// провайдера. Поэтому подключаемся ко всем сразу, и достаточно одной общей. Стоят они у разных хозяев:
// Cloudflare, Amazon в Европе и в Америке, Google, OVH.
import { mqtt, type Bytes, type Line, type On } from './mqtt';

interface Service {
  name: string;
  /** Годится, чтобы пропускать через неё всю игру. PeerJS только знакомит. */
  bulk: boolean;
  /** Под каким именем служба знает ящик. */
  address(box: string): string;
  dial(address: string, token: string, on: On): Line;
}

const broker = (name: string, url: string, login = ''): Service => ({
  name,
  bulk: true,
  address: (box) => `citybuild/${box}`,
  dial: (address, _, on) => mqtt(url, login, address, on),
});

const SERVICES: Service[] = [
  { name: 'PeerJS', bulk: false, address: (box) => `citybuild-${box}`, dial: peerjs },
  broker('HiveMQ', 'wss://broker.hivemq.com:8884/mqtt'),
  broker('shiftr.io', 'wss://public.cloud.shiftr.io', 'public'),
  broker('EMQX', 'wss://broker.emqx.io:8084/mqtt'),
  broker('Mosquitto', 'wss://test.mosquitto.org:8081/mqtt'),
];

/** Самая длинная записка, которую готовы читать. */
const MAX_NOTE = 64 * 1024;

export interface Post {
  /** via — номер службы. Без него записка уходит через все, какие на связи. */
  send(box: string, note: Uint8Array, via?: number): void;
  /** Номера служб на связи. */
  up(): number[];
  beat(): void;
  close(): void;
  /** Что с каждой службой, словами. */
  report(): string;
}

export const canCarry = (via: number) => SERVICES[via].bulk;
export const nameOf = (via: number) => SERVICES[via].name;

/** token — ключ хозяина ящика: по нему PeerJS узнаёт его после обрыва. */
export function openPost(box: string, token: string, on: { up(via: number): void; hear(note: Bytes, via: number): void }): Post {
  const lines = SERVICES.map((service) => ({ service, line: null as Line | null, up: false, began: 0, took: 0, tries: 0, next: 0 }));
  let closed = false;

  const dial = (l: (typeof lines)[number], via: number) => {
    l.began = Date.now();
    const down = () => {
      l.up = false;
      l.line = null;
      // Пока не отвечает никто, пробуем чаще: возможно, человек как раз чинит интернет
      const longest = lines.some((x) => x.up) ? 60_000 : 10_000;
      l.next = Date.now() + Math.min(longest, 3000 * 2 ** l.tries++);
    };
    try {
      l.line = l.service.dial(l.service.address(box), token, {
        up: () => {
          l.up = true;
          l.tries = 0;
          l.took = Date.now() - l.began;
          on.up(via);
        },
        hear: (note) => !closed && note.length <= MAX_NOTE && on.hear(note, via),
        down,
      });
    } catch {
      down();
    }
  };
  lines.forEach(dial);

  return {
    send(to, note, via) {
      lines.forEach((l, k) => {
        if (l.up && (via === undefined || via === k)) l.line?.send(l.service.address(to), note);
      });
    },
    up: () => lines.flatMap((l, k) => (l.up ? [k] : [])),
    beat() {
      const now = Date.now();
      lines.forEach((l, k) => {
        if (l.line) l.line.beat(now);
        else if (!closed && now >= l.next) dial(l, k);
      });
    },
    close() {
      closed = true;
      for (const l of lines) {
        l.line?.close();
        l.line = null;
        l.up = false;
      }
    },
    report: () => lines.map((l) => `${l.service.name}: ${l.up ? `да, ${(l.took / 1000).toFixed(1)} с` : 'нет'}`).join('; '),
  };
}

const HEARTBEAT = 5000;

/** Служба PeerJS без её библиотеки: она пересылает записку тому, чьё имя в ней указано. */
function peerjs(id: string, token: string, on: On): Line {
  const ws = new WebSocket(`wss://0.peerjs.com/peerjs?key=peerjs&id=${id}&token=${token}&version=1.5.5`);
  let over = false;
  let said = 0;
  const end = () => {
    if (over) return;
    over = true;
    ws.close();
    on.down();
  };
  const put = (m: object) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(m));
  };
  ws.onmessage = (e: MessageEvent<string>) => {
    if (over) return;
    try {
      const m = JSON.parse(e.data) as { type: string; payload?: string };
      if (m.type === 'OPEN') on.up();
      else if (m.type === 'OFFER') on.hear(Uint8Array.from(atob(String(m.payload)), (c) => c.charCodeAt(0)));
      // Имя ещё занято прошлым запуском или служба нас не хочет
      else if (m.type === 'ID-TAKEN' || m.type === 'ERROR' || m.type === 'INVALID-KEY') end();
    } catch {
      // Не наша записка
    }
  };
  ws.onclose = end;
  ws.onerror = end;
  return {
    send: (dst, data) => put({ type: 'OFFER', dst, payload: btoa(String.fromCharCode(...data)) }),
    beat(now) {
      if (now - said < HEARTBEAT) return;
      said = now;
      put({ type: 'HEARTBEAT' });
    },
    close() {
      over = true;
      ws.close();
    },
  };
}
