// Прямой путь между браузерами (WebRTC): быстрый и без посредников, но пускают на него не все сети.
import { cut, join } from './pieces';

/**
 * У кого спросить свой адрес в интернете: без него браузеры из разных сетей не встретятся.
 * Хватает одного ответа, а хозяева у служб разные, чтобы не закрылись все сразу.
 */
const STUN = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478', 'stun:global.stun.twilio.com:3478', 'stun:stun.framasoft.org:3478'];
/** Кто отстал настолько, пусть зайдёт заново и получит город целиком. */
const MAX_QUEUE = 4 * 1024 * 1024;

let ready: Promise<RTCConfiguration> | undefined;

/**
 * Сертификат соединения делаем заранее, один на вкладку. Иначе браузер создаёт его на ходу для каждого
 * соединения, иногда не успевает к ответу, и друг ждёт у закрытой двери.
 */
export const setup = () =>
  (ready ??= Promise.resolve()
    .then(() => RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' } as AlgorithmIdentifier))
    .then((c) => ({ iceServers: [{ urls: STUN }], certificates: [c] }))
    .catch(() => ({ iceServers: [{ urls: STUN }] })));

/** Адреса внутри своей сети находятся сразу, внешний — позже. Немного ждём, чтобы отправить их вместе, мс. */
const TOGETHER = 150;

const addresses = (sdp: string) => sdp.split(/\r?\n/).filter((l) => l.startsWith('a=candidate:'));

export class Direct {
  private readonly pc: RTCPeerConnection;
  private readonly dc: RTCDataChannel;
  private readonly known = new Set<string>();
  private met = false;
  private over = false;
  private state = '';
  /** Описания обрабатываются строго по очереди. */
  private work: Promise<void> = Promise.resolve();

  /** offers — начинает хозяин. news зовут, когда своё описание пора отправить (ещё раз): нашлись адреса. */
  constructor(config: RTCConfiguration, private readonly offers: boolean, limit: number, private readonly on: { news(): void; open(): void; text(t: string): void; close(): void }) {
    const pc = (this.pc = new RTCPeerConnection(config));
    const dc = (this.dc = pc.createDataChannel('city', { negotiated: true, id: 0 }));
    let soon: ReturnType<typeof setTimeout> | null = null;
    const news = () => {
      if (soon) clearTimeout(soon);
      soon = null;
      if (!this.over) on.news();
    };
    pc.onicecandidate = ({ candidate: c }) => {
      // Поиск закончен, а адресов нет: этому браузеру соединяться напрямую запрещено
      if (!c && !this.sdp) this.close();
      else if (!c || c.type === 'srflx') news();
      else soon ??= setTimeout(news, TOGETHER);
    };
    // Когда собеседник пропал без прощания, Chrome говорит об этом только в connectionState
    pc.oniceconnectionstatechange = pc.onconnectionstatechange = () => {
      if (this.over) return;
      this.state = pc.iceConnectionState;
      if (this.state === 'failed' || pc.connectionState === 'failed') this.close();
    };
    dc.onopen = () => !this.over && on.open();
    dc.onclose = () => this.close();
    const take = join(on.text, limit, () => this.close());
    dc.onmessage = (e) => !this.over && take(e.data);
    if (offers) this.then(async () => pc.setLocalDescription(await pc.createOffer()));
  }

  /** Описание своего конца со всеми адресами, что уже нашлись. Пусто — отправлять пока нечего. */
  get sdp() {
    const sdp = this.pc.localDescription?.sdp ?? '';
    return addresses(sdp).length ? sdp : '';
  }

  /** Нашёлся ли внешний адрес. Без него соединиться можно только внутри одной сети. */
  get outside() {
    return this.sdp.includes(' typ srflx');
  }

  /** Описание другого конца. Приходит по нескольку раз: записки теряются, а адреса находятся не сразу. */
  take(sdp: string) {
    this.then(async () => {
      const fresh = addresses(sdp).filter((a) => !this.known.has(a));
      for (const a of fresh) this.known.add(a);
      if (this.met) {
        for (const a of fresh) await this.pc.addIceCandidate({ candidate: a.slice(2), sdpMLineIndex: 0 }).catch(() => {});
        return;
      }
      this.met = true;
      await this.pc.setRemoteDescription({ type: this.offers ? 'answer' : 'offer', sdp });
      if (!this.offers) await this.pc.setLocalDescription(await this.pc.createAnswer());
    });
  }

  send(text: string) {
    if (this.dc.readyState !== 'open') return;
    if (this.dc.bufferedAmount > MAX_QUEUE) return this.close();
    for (const piece of cut(text)) this.dc.send(piece);
  }

  close() {
    if (this.over) return;
    this.over = true;
    this.dc.close();
    this.pc.close();
    this.on.close();
  }

  /** Какие адреса нашлись у обеих сторон: по этому видно, почему не вышло. */
  report() {
    const kinds = (l: string[]) => [...new Set(l.map((a) => / typ (\w+)/.exec(a)?.[1] ?? '?'))].join(', ') || 'нет';
    return `свои адреса: ${kinds(addresses(this.pc.localDescription?.sdp ?? ''))}; адреса хозяина: ${kinds([...this.known])}; ${this.state || 'не начали'}`;
  }

  private then(f: () => Promise<void>) {
    this.work = this.work.then(() => (this.over ? undefined : f())).catch(() => this.close());
  }
}
