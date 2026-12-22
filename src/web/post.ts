// Почта: через неё браузеры находят друг друга, пока прямого соединения между ними нет.
// Службы бесплатные, и надеяться на одну нельзя: любая может сломаться или не открываться у чьего-то
// провайдера. Поэтому подключаемся ко всем сразу, и достаточно одной общей. Стоят они у разных хозяев
// (Amazon, Google, OVH, Hetzner, Cloudflare), а часть — на обычном порту сайтов, который открыт везде.
import { mqtt, type Bytes, type Line, type On } from './mqtt';
import { nostr } from './nostr';

interface Service {
  name: string;
  /** Годится, чтобы пропускать через неё всю игру. Остальные только знакомят. */
  bulk: boolean;
  dial(address: string, on: On): Line;
}

const broker = (name: string, url: string, login = ''): Service => ({ name, bulk: true, dial: (address, on) => mqtt(url, login, address, on) });
const board = (name: string, url: string): Service => ({ name, bulk: false, dial: (address, on) => nostr(url, address, on) });

const SERVICES: Service[] = [
  broker('HiveMQ', 'wss://broker.hivemq.com:8884/mqtt'),
  broker('shiftr.io', 'wss://public.cloud.shiftr.io', 'public'),
  broker('EMQX', 'wss://broker.emqx.io:8084/mqtt'),
  broker('Mosquitto', 'wss://test.mosquitto.org:8081/mqtt'),
  board('nos.lol', 'wss://nos.lol'),
  board('Snort', 'wss://relay.snort.social'),
  board('Damus', 'wss://relay.damus.io'),
];

/** Под каким именем службы знают ящик. */
const address = (box: string) => `citybuild/${box}`;

/** Продержалась столько — служба работает, а обрыв случайный, мс. */
const STEADY = 30_000;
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

export function openPost(box: string, on: { up(via: number): void; hear(note: Bytes, via: number): void }): Post {
  const lines = SERVICES.map((service) => ({ service, line: null as Line | null, up: false, began: 0, took: 0, tries: 0, next: 0 }));
  let closed = false;

  const dial = (l: (typeof lines)[number], via: number) => {
    l.began = Date.now();
    const down = () => {
      // Служба, которая сразу отключает, не лучше той, что не пускает: стучимся к ней всё реже
      if (l.up && Date.now() - l.began > STEADY) l.tries = 0;
      l.up = false;
      l.line = null;
      // Пока не отвечает никто, пробуем чаще: возможно, человек как раз чинит интернет
      const longest = lines.some((x) => x.up) ? 60_000 : 10_000;
      l.next = Date.now() + Math.min(longest, 3000 * 2 ** l.tries++);
    };
    try {
      l.line = l.service.dial(address(box), {
        up: () => {
          l.up = true;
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
        if (l.up && (via === undefined || via === k)) l.line?.send(address(to), note);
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
