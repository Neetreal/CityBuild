// Соединение между браузерами. Сначала они находят друг друга по почте (post.ts), потом соединяются
// напрямую (direct.ts). Если сети напрямую не пускают, вся игра идёт той же почтой (flow.ts).
import type { Ears, Wire } from '../client/way';
import { newToken } from '../room/code';
import { Direct, setup } from './direct';
import { canZip, Flow } from './flow';
import type { Bytes } from './mqtt';
import { canCarry, nameOf, openPost, type Post } from './post';
import { HELLO, newKeys, placeOf, senderOf, type Keys, type Secret } from './seal';

/** Сколько ждать хоть одну службу, мс. */
const FOR_POST = 12_000;
/** Сколько ждать ответа хозяина, когда почта уже есть. */
const FOR_ANSWER = 6000;
/** Сколько ждать соединения, когда хозяин ответил. */
const FOR_PATH = 7000;
/** То же, если внешний адрес не нашёлся: внутри своей сети соединяются сразу. */
const FOR_HOME = 3500;
/** Записка могла потеряться: пока не соединились, повторяем её. */
const REPEAT = 1500;
/** Город шлёт новости десять раз в секунду. Столько без новостей — хозяин пропал. */
const SILENCE = 12_000;
/** Почту гостя закрываем не сразу: пока города нет на связи, о нём спрашивают снова и снова. */
const IDLE = 60_000;
/** Гость поздоровался и пропал. */
const STALE = 40_000;
/** Самое длинное сообщение: от друга — команда, от хозяина — город целиком. */
const FROM_GUEST = 64 * 1024;
const FROM_HOST = 32 * 1024 * 1024;
/** Больше стольких соединений сразу никому не нужно: играют до восьми. */
const MAX_GUESTS = 24;

export const absent = (code: string) => `Города ${code} сейчас нет на связи. Войти можно, пока играет его хозяин`;
const nobody = 'Не отвечает ни одна из служб, через которые игроки находят друг друга. Проверьте интернет, VPN и блокировщики';
const noPath = 'Город нашёлся, но соединиться с ним не вышло. Попробуйте другую сеть, включите или отключите VPN';

/** Что пишут друг другу до соединения. Приветствие гостя и ответы хозяина. */
interface Hello {
  /** Ящик гостя: куда отвечать. */
  box: string;
  /** Напрямую не вышло, играем по почте. */
  relay?: boolean;
}
interface Note {
  sdp?: string;
  /** Можно играть по почте. В ответ на прямой звонок — только по почте. */
  relay?: boolean;
  bye?: boolean;
}

const utf = new TextEncoder();
const write = (n: Hello | Note): Uint8Array => utf.encode(JSON.stringify(n));
/** Записки начинаются со скобки, куски игры — нет. */
const BRACE = 0x7b;
function read<T>(body: Bytes | null): T | null {
  if (body?.[0] !== BRACE) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body)) as T;
  } catch {
    return null;
  }
}

// --- Часы ---

const clocks = new Set<() => void>();
/** Зовут дважды в секунду из потока с городом: у скрытой вкладки собственные часы почти стоят. */
export const beat = () => {
  for (const f of [...clocks]) f();
};

/** Через какие службы собеседник отвечал. Пишем в ту, что оказалась быстрее, а подвела — в следующую. */
class Routes {
  readonly list: number[] = [];
  private turned = 0;
  add(via: number) {
    if (!this.list.includes(via)) this.list.push(via);
  }
  pick(post: Post, again: boolean): number | undefined {
    if (again && Date.now() - this.turned > 1000) {
      this.turned = Date.now();
      this.list.push(this.list.shift()!);
    }
    const up = post.up();
    return this.list.find((v) => up.includes(v));
  }
}

/** Игра по почте: общая часть для гостя и хозяина. */
function relay(post: Post, box: string, secret: Secret, routes: Routes, limit: number, on: { text(t: string): void; close(): void }): Flow {
  return new Flow((note, again) => void secret.seal(note).then((sealed) => post.send(box, sealed, routes.pick(post, again))), limit, on);
}

// --- Гость ---

interface Mail {
  box: string;
  post: Post;
  ears: Set<{ up(via: number): void; hear(note: Bytes, via: number): void }>;
  /** С какого времени на связи есть хоть одна служба. */
  since: number;
  /** Когда почта понадобилась в последний раз. */
  used: number;
}

let mail: Mail | null = null;

/** Почта гостя одна на страницу. */
function borrow(): Mail {
  if (mail) return mail;
  const box = newToken();
  const m: Mail = {
    box,
    ears: new Set(),
    since: 0,
    used: Date.now(),
    post: openPost(box, newToken(), {
      up: (via) => {
        if (m.post.up().length === 1) m.since = Date.now();
        for (const e of [...m.ears]) e.up(via);
      },
      hear: (note, via) => {
        for (const e of [...m.ears]) e.hear(note, via);
      },
    }),
  };
  const tick = () => {
    m.post.beat();
    if (m.ears.size) m.used = Date.now();
    else if (Date.now() - m.used > IDLE) {
      clocks.delete(tick);
      m.post.close();
      mail = null;
    }
  };
  clocks.add(tick);
  return (mail = m);
}

/** Как идут дела у гостя: словами для него и подробно для хозяина. */
export interface Teller {
  step(text: string): void;
  report(text: string): void;
  /** Соединились; byMail — не напрямую, а через почту. */
  path(byMail: boolean): void;
}

/** Города, до которых прямого пути нет: в следующий раз не тратим на него время. */
const detours = new Set<string>();

/** Соединиться с городом друга. */
export function callHost(code: string, ears: Ears, tell: Teller): Wire {
  let over = false;
  let found = false;
  let line: Wire | null = null;
  const story: string[] = [];
  const end = (why?: string) => {
    if (over) return;
    over = true;
    line?.close();
    if (why) tell.report([`Службы: ${mail?.post.report() ?? 'нет'}`, ...(found ? story : ['Хозяин не ответил'])].join('. '));
    ears.close(why);
  };
  const dial = (byMail: boolean) => {
    line = call(code, byMail, {
      met: (via) => {
        found = true;
        story.push(`Хозяин ответил через ${nameOf(via)}`);
        if (!byMail) tell.step('Город нашёлся, соединяемся…');
      },
      open: () => {
        if (over) return;
        if (byMail) detours.add(code);
        tell.path(byMail);
        ears.open();
      },
      text: (t) => !over && ears.text(t),
      close: (why, details) => {
        if (details) story.push(details);
        if (byMail && why) detours.delete(code);
        if (over) return;
        if (why === noPath && !byMail && canZip()) {
          tell.step('Напрямую к городу не пускают, пробуем через посредника…');
          return dial(true);
        }
        end(why && found ? noPath : why);
      },
    });
  };
  dial(detours.has(code) && canZip());
  return { send: (text) => line?.send(text), close: () => end() };
}

interface CallEars {
  met(via: number): void;
  open(): void;
  text(t: string): void;
  close(why?: string, details?: string): void;
}

/** Одна попытка: только напрямую или только по почте. */
function call(code: string, byMail: boolean, on: CallEars): Wire {
  const { post, box, ears } = borrow();
  const up = () => post.up().filter((v) => !byMail || canCarry(v));
  const began = Date.now();
  const routes = new Routes();
  let over = false;
  let keys: Keys | null = null;
  let host: { who: string; secret: Secret; box: string } | null = null;
  let hello: { box: string; note: Bytes } | null = null;
  let direct: Direct | null = null;
  let flow: Flow | null = null;
  /** Прощание запечатано заранее: когда вкладку закрывают, шифровать уже некогда. */
  let bye: Bytes | null = null;
  let met = 0;
  let opened = false;
  let heard = 0;
  let said = 0;

  const end = (why?: string) => {
    if (over) return;
    over = true;
    clocks.delete(tick);
    ears.delete(me);
    if (byMail && host && bye) send(host.box, bye, up());
    const details = opened ? '' : byMail ? 'Через посредника: не вышло' : direct ? `Напрямую: ${direct.report()}` : '';
    direct?.close();
    flow?.close();
    on.close(why, details);
  };
  const open = () => {
    if (over || opened) return;
    opened = true;
    heard = Date.now();
    // Напрямую почта больше не нужна: если не понадобится снова, скоро закроется
    if (!byMail) ears.delete(me);
    on.open();
  };
  const text = (t: string) => {
    if (!over) on.text(t);
  };

  const send = (to: string, note: Bytes, through: number[]) => {
    for (const v of through) post.send(to, note, v);
  };
  const knock = (through = up()) => {
    said = Date.now();
    if (!host) hello && send(hello.box, hello.note, through);
    else if (direct?.sdp) void host.secret.seal(write({ sdp: direct.sdp })).then((note) => !opened && send(host!.box, note, up()));
  };

  let work: Promise<void> = Promise.resolve();
  const receive = async (note: Bytes, via: number) => {
    const who = senderOf(note);
    if (over || !keys || !who || (host && host.who !== who)) return;
    const secret = host?.secret ?? (await keys.talk(note));
    const body = await secret.open(note);
    if (over || !body) return;
    heard = Date.now();
    routes.add(via);
    if (!host) {
      host = { who, secret, box: hello!.box };
      met = said = heard;
      bye = await secret.seal(write({ bye: true }));
      on.met(via);
    }
    const m = read<Note>(body);
    if (!m) return flow?.take(body);
    if (m.bye) return end();
    if (m.relay && !byMail) end(noPath);
    else if (m.sdp && !byMail) {
      const config = await setup();
      if (over) return;
      direct ??= new Direct(config, false, FROM_HOST, {
        news: () => knock(),
        open,
        text: (t) => {
          heard = Date.now();
          text(t);
        },
        close: () => end(opened ? undefined : noPath),
      });
      direct.take(m.sdp);
    } else if (m.relay && byMail && !flow) {
      flow = relay(post, host.box, secret, routes, FROM_HOST, { text, close: () => end() });
      open();
    }
  };
  const me = {
    up: (via: number) => {
      if (!host && up().includes(via)) knock([via]);
    },
    // Не вышло даже начать: в браузере нет WebRTC
    hear: (note: Bytes, via: number) => void (work = work.then(() => receive(note, via)).catch(() => end(noPath))),
  };

  const tick = () => {
    const now = Date.now();
    flow?.beat();
    if (opened) return now - heard > SILENCE ? end() : undefined;
    if (met) {
      if (now - met > (direct && !direct.outside ? FOR_HOME : FOR_PATH)) return end(noPath);
    } else if (!up().length) {
      if (now - began > FOR_POST) end(nobody);
      return;
    } else if (now - Math.max(began, mail?.since ?? 0) > FOR_ANSWER) return end(absent(code));
    if (now - said > REPEAT) knock();
  };

  ears.add(me);
  clocks.add(tick);
  void placeOf(code)
    .then(async (place) => {
      keys = await newKeys(place);
      hello = { box: place.box, note: await keys.hello.seal(write({ box, relay: byMail })) };
      if (!over) knock();
    })
    .catch(() => end(nobody));
  return { send: (t) => (direct ?? flow)?.send(t), close: () => end() };
}

// --- Хозяин ---

/** Открыть город друзьям. Возвращает функцию, которая закрывает дверь. */
export function openDoor(code: string, token: string, greet: (guest: Wire) => Ears, seen: (open: boolean) => void): () => void {
  const began = Date.now();
  const guests = new Map<string, Guest>();
  let post: Post | null = null;
  let open = false;
  let told = false;
  let shut = false;

  const tick = () => {
    if (!post) return;
    post.beat();
    for (const g of [...guests.values()]) g.beat();
    const up = post.up().length > 0;
    // Вначале даём службам время: сразу пугать, что друзья не войдут, незачем
    if (up === open && (told || Date.now() - began < FOR_POST)) return;
    open = up;
    told = true;
    seen(up);
  };
  void Promise.all([placeOf(code), setup()]).then(async ([place, config]) => {
    const keys = await newKeys(place);
    if (shut) return;
    post = openPost(place.box, token, {
      up: tick,
      hear: (note, via) => {
        const who = senderOf(note);
        if (!who) return;
        let g = guests.get(who);
        if (!g) {
          if (guests.size >= MAX_GUESTS) return;
          guests.set(who, (g = new Guest(post!, keys, config, greet, () => guests.delete(who))));
        }
        g.hear(note, via);
      },
    });
    clocks.add(tick);
  }).catch((e) => {
    console.error('Город не открыть для друзей:', e);
    seen(false);
  });
  return () => {
    shut = true;
    clocks.delete(tick);
    for (const g of [...guests.values()]) g.close();
    post?.close();
  };
}

/** Один друг у двери хозяина. */
class Guest {
  private readonly began = Date.now();
  private readonly routes = new Routes();
  private box = '';
  private secret: Secret | null = null;
  private direct: Direct | null = null;
  private flow: Flow | null = null;
  private bye: Bytes | null = null;
  private ears: Ears | null = null;
  private heard = Date.now();
  private over = false;
  private work: Promise<unknown> = Promise.resolve();

  constructor(private readonly post: Post, private readonly keys: Keys, private readonly config: RTCConfiguration, private readonly greet: (guest: Wire) => Ears, private readonly gone: () => void) {}

  hear(note: Bytes, via: number) {
    this.work = this.work.then(() => (this.over ? undefined : this.receive(note, via))).catch(() => {});
  }

  beat() {
    const now = Date.now();
    this.flow?.beat();
    // Прямое соединение само замечает, что друг пропал, а почта — нет
    if (this.ears ? this.flow && now - this.heard > SILENCE : now - this.began > STALE) this.close();
  }

  close() {
    if (this.over) return;
    this.over = true;
    if (this.flow && this.bye) this.post.send(this.box, this.bye);
    this.direct?.close();
    this.flow?.close();
    this.ears?.close();
    this.gone();
  }

  private async receive(note: Bytes, via: number) {
    if (note[0] === HELLO) {
      if (!this.secret) {
        const hello = read<Hello>(await this.keys.hello.open(note));
        // Чужая записка: кода города её автор не знает
        if (typeof hello?.box !== 'string') return this.close();
        this.box = hello.box;
        this.secret = await this.keys.talk(note);
        this.bye = await this.secret.seal(write({ bye: true }));
        if (this.over) return;
        if (hello.relay) this.carry();
        else this.connect();
      }
      this.routes.add(via);
      return this.answer([via]);
    }
    // Не поздоровался: этот разговор уже закончен, а друг о том ещё не знает
    if (!this.secret) return this.close();
    const body = await this.secret.open(note);
    if (!body || this.over) return;
    this.heard = Date.now();
    this.routes.add(via);
    const m = read<Note>(body);
    if (!m) return this.flow?.take(body);
    if (m.bye) return this.close();
    if (m.sdp) this.direct?.take(m.sdp);
    // Друг повторяет записку: возможно, не получил нашу
    if (!this.ears) return this.answer([via]);
  }

  private connect() {
    try {
      this.direct = new Direct(this.config, true, FROM_GUEST, {
        news: () => void this.answer(this.routes.list),
        open: () => this.enter(this.direct!),
        text: (t) => this.ears?.text(t),
        close: () => {
          if (this.ears) return this.close();
          this.direct = null;
          void this.answer(this.routes.list);
        },
      });
    } catch {
      // В этом браузере нет WebRTC: ответим, что играть можно только по почте
    }
  }

  private carry() {
    this.flow = relay(this.post, this.box, this.secret!, this.routes, FROM_GUEST, { text: (t) => this.ears?.text(t), close: () => this.close() });
    this.enter(this.flow);
  }

  private enter(path: Direct | Flow) {
    // Закрываем не сразу, чтобы успело дойти последнее сообщение
    this.ears = this.greet({ send: (t) => path.send(t), close: () => setTimeout(() => this.close(), 1000) });
    this.ears.open();
  }

  private async answer(via: number[]) {
    if (this.over) return;
    const sdp = this.direct?.sdp;
    if (this.direct && (!sdp || this.ears)) return;
    const note = await this.secret!.seal(write(sdp ? { sdp } : { relay: true }));
    for (const v of via) this.post.send(this.box, note, v);
  }
}
