// Игра по почте, когда сети не пускают браузеры друг к другу напрямую. Почта теряет записки и меняет их
// местами, поэтому каждая пронумерована, а неподтверждённые отправляются снова. Чтобы не нагружать чужую
// службу, сообщения копятся по трети секунды и сжимаются: выходит 3–6 КБ в секунду.
import type { Bytes } from './mqtt';
import { concat } from './seal';

/** Байт в одной записке. */
const PIECE = 12_000;
/** Столько записок может быть в пути сразу. */
const WINDOW = 8;
/** Записку не подтвердили — отправляем снова, мс. */
const AGAIN = 1500;
/** Получатель сам сказал, что она потерялась: столько ждать незачем. */
const SOON = 300;
const GATHER = 300;
/** Подтверждение ждёт попутной записки, мс. */
const PATIENCE = 400;
/** Столько без единого подтверждения — связи нет. */
const GIVE_UP = 20_000;
/** Кто отстал настолько, пусть зайдёт заново и получит город целиком. */
const MAX_QUEUE = 4 * 1024 * 1024;

/** Последний кусок пачки. */
const LAST = 1;
/** Перед этой запиской что-то пропало. */
const GAP = 2;
/** Вид записки, её номер, до какого номера дошли встречные. */
const HEAD = 9;

interface Sent {
  flags: number;
  body: Uint8Array;
  /** Когда отправлена в последний раз и который это раз. */
  at: number;
  tries: number;
}

/** Старые браузеры сжимать не умеют, им остаётся только прямой путь. */
export const canZip = () => typeof CompressionStream !== 'undefined';

const zip = async (text: string) =>
  new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());

async function unzip(data: Bytes, limit: number): Promise<string> {
  const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  for (let size = 0; ; ) {
    const { done, value } = await out.read();
    if (done) return new TextDecoder().decode(concat(...parts));
    parts.push(value);
    size += value.length;
    if (size > limit) {
      void out.cancel().catch(() => {});
      throw new Error('Слишком длинное сообщение');
    }
  }
}

export class Flow {
  private texts: string[] = [];
  /** Знаков в очереди. */
  private queued = 0;
  private pieces: { last: boolean; body: Uint8Array }[] = [];
  private readonly flight = new Map<number, Sent>();
  private sent = 0;
  private packing = false;
  private packed = 0;
  private moved = Date.now();
  /** Всё до этого номера получено. */
  private got = 0;
  private readonly early = new Map<number, { last: boolean; body: Uint8Array }>();
  private parts: Uint8Array[] = [];
  private size = 0;
  /** С какого времени должны подтверждение, 0 — не должны. */
  private owe = 0;
  private gap = false;
  private reading: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private over = false;

  /** put отправляет записку; again — прошлая попытка пропала, лучше выбрать другую службу. */
  constructor(private readonly put: (note: Bytes, again: boolean) => void, private readonly limit: number, private readonly on: { text(t: string): void; close(): void }) {}

  send(text: string) {
    if (this.over) return;
    this.texts.push(text);
    this.queued += text.length;
    if (this.queued > MAX_QUEUE) return this.close();
    this.beat();
  }

  /** Часы. Зовут дважды в секунду и заодно при каждом сообщении: у скрытой вкладки таймеры почти стоят. */
  beat() {
    if (this.over) return;
    const now = Date.now();
    if (!this.flight.size) this.moved = now;
    else if (now - this.moved > GIVE_UP) return this.close();
    for (const [n, f] of this.flight) if (now - f.at >= AGAIN * f.tries) this.post(n, f);
    if (this.texts.length && !this.packing && !this.pieces.length) {
      if (now - this.packed >= GATHER) void this.pack();
      else this.wake(GATHER - (now - this.packed));
    }
    if (!this.owe) return;
    if (now - this.owe >= PATIENCE || this.gap) this.confirm();
    else this.wake(PATIENCE - (now - this.owe));
  }

  /** Пришла записка от другой стороны. */
  take(note: Bytes) {
    if (this.over || note.length < HEAD) return;
    const v = new DataView(note.buffer, note.byteOffset, HEAD);
    const flags = v.getUint8(0);
    const n = v.getUint32(1);
    const seen = v.getUint32(5);
    for (const k of this.flight.keys()) {
      if (k > seen) continue;
      this.flight.delete(k);
      this.moved = Date.now();
    }
    const lost = flags & GAP && this.flight.get(seen + 1);
    if (lost && Date.now() - lost.at > SOON) this.post(seen + 1, lost);
    if (n) this.accept(n, { last: !!(flags & LAST), body: note.subarray(HEAD) });
    this.push();
    this.beat();
  }

  close() {
    if (this.over) return;
    this.over = true;
    if (this.timer) clearTimeout(this.timer);
    this.on.close();
  }

  private wake(ms: number) {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.beat();
    }, ms);
  }

  private async pack() {
    this.packing = true;
    this.packed = Date.now();
    const text = JSON.stringify(this.texts);
    this.texts = [];
    this.queued = 0;
    const all = await zip(text).catch(() => null);
    this.packing = false;
    if (!all) return this.close();
    for (let at = 0; at < all.length; at += PIECE) this.pieces.push({ last: at + PIECE >= all.length, body: all.subarray(at, at + PIECE) });
    this.push();
  }

  private push() {
    while (!this.over && this.pieces.length && this.flight.size < WINDOW) {
      const { last, body } = this.pieces.shift()!;
      const f = { flags: last ? LAST : 0, body, at: 0, tries: 0 };
      this.flight.set(++this.sent, f);
      this.post(this.sent, f);
    }
  }

  private post(n: number, f: Sent) {
    f.at = Date.now();
    this.write(n, f.flags, f.body, f.tries++ > 0);
  }

  private confirm() {
    this.write(0, 0, new Uint8Array(0), false);
  }

  private write(n: number, flags: number, body: Uint8Array, again: boolean) {
    const head = new DataView(new ArrayBuffer(HEAD));
    head.setUint8(0, flags | (this.gap ? GAP : 0));
    head.setUint32(1, n);
    head.setUint32(5, this.got);
    this.owe = 0;
    this.gap = false;
    this.put(concat(new Uint8Array(head.buffer), body), again);
  }

  private accept(n: number, piece: { last: boolean; body: Uint8Array }) {
    this.owe ||= Date.now();
    // Уже было: значит, пропало наше подтверждение. Повторяем его сразу
    if (n <= this.got || this.early.has(n)) this.owe = 1;
    else if (n <= this.got + WINDOW) this.early.set(n, piece);
    for (let next = this.early.get(this.got + 1); next; next = this.early.get(this.got + 1)) {
      this.early.delete(++this.got);
      this.parts.push(next.body);
      this.size += next.body.length;
      if (this.size > this.limit) return this.close();
      if (!next.last) continue;
      const all = concat(...this.parts);
      this.parts = [];
      this.size = 0;
      this.reading = this.reading.then(async () => {
        const texts = JSON.parse(await unzip(all, this.limit)) as unknown[];
        for (const t of texts) if (!this.over && typeof t === 'string') this.on.text(t);
      }).catch(() => this.close());
    }
    this.gap = this.early.size > 0;
  }
}
