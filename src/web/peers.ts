// Прямые соединения между браузерами (WebRTC). Находят друг друга через бесплатную службу PeerJS:
// она только знакомит браузеры, сама игра через неё не идёт.
import { Peer, util, type DataConnection } from 'peerjs';
import type { Ears, Wire } from '../client/way';
import { newToken } from '../room/code';
import { cut, join } from './pieces';

/** Имена в службе общие для всех игр мира, поэтому с приставкой. */
const PREFIX = 'neetreal-citybuild-';
/** Сколько ждать соединения, мс. Об отсутствии города служба сообщает раньше, секунд через пять. */
const PATIENCE = 20_000;
/** Город шлёт новости десять раз в секунду. Столько проверок подряд без новостей — хозяин пропал. */
const SILENCE = 4;
const CHECK = 2500;
/** Кто отстал настолько, пусть зайдёт заново и получит город целиком. */
const MAX_QUEUE = 4 * 1024 * 1024;
/** Самое длинное сообщение: от друга — команда, от хозяина — город целиком. */
const FROM_GUEST = 64 * 1024;
const FROM_HOST = 32 * 1024 * 1024;
/** Больше стольких соединений сразу никому не нужно: играют до восьми. */
const MAX_GUESTS = 24;

export const absent = (code: string) => `Города ${code} сейчас нет на связи. Войти можно, пока играет его хозяин`;
const NO_MEETING = 'Нет связи со службой, которая соединяет игроков. Проверьте интернет';
const NO_PATH = 'Город нашёлся, но соединиться с ним не вышло. Попробуйте другую сеть или отключите VPN';

let ready: Promise<RTCConfiguration> | undefined;

/**
 * Сертификат соединения делаем заранее, один на вкладку. Иначе браузер создаёт его на ходу для каждого
 * соединения, иногда не успевает к ответу, и друг ждёт у закрытой двери.
 */
const setup = () =>
  (ready ??= Promise.resolve()
    .then(() => RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' } as AlgorithmIdentifier))
    .then((c) => ({ ...util.defaultConfig, certificates: [c] }) as RTCConfiguration)
    .catch(() => util.defaultConfig as RTCConfiguration));

function say(c: DataConnection, text: string) {
  if (!c.open) return;
  if (c.dataChannel.bufferedAmount > MAX_QUEUE) return c.close();
  for (const piece of cut(text)) c.send(piece);
}

/** Соединиться с городом друга. */
export function callHost(code: string, ears: Ears): Wire {
  let over = false;
  let met = false;
  let talk: DataConnection | null = null;
  let quiet = 0;
  let watch = 0;
  let peer: Peer | null = null;
  const end = (why?: string) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    clearInterval(watch);
    peer?.destroy();
    ears.close(why);
  };
  const timer = setTimeout(() => end(met ? NO_PATH : NO_MEETING), PATIENCE);

  void setup().then((config) => {
    if (over) return;
    const p = (peer = new Peer(PREFIX + newToken(), { config }));
    p.on('open', () => {
      met = true;
      const c = p.connect(PREFIX + code, { serialization: 'raw', reliable: true });
      c.on('open', () => {
        clearTimeout(timer);
        watch = window.setInterval(() => ++quiet > SILENCE && end(), CHECK);
        talk = c;
        ears.open();
      });
      const take = join(ears.text, FROM_HOST, end);
      c.on('data', (piece) => {
        quiet = 0;
        take(piece);
      });
      c.on('close', () => end());
      c.on('error', () => end(talk ? undefined : NO_PATH));
    });
    p.on('error', (e) => {
      if (e.type === 'peer-unavailable') end(absent(code));
      // Когда браузеры уже соединились, служба больше не нужна
      else if (!talk) end(met ? NO_PATH : NO_MEETING);
    });
  });
  return { send: (text) => talk && say(talk, text), close: () => end() };
}

/** Открыть город друзьям. Возвращает функцию, которая закрывает дверь. */
export function openDoor(code: string, token: string, greet: (guest: Wire) => Ears, seen: (open: boolean) => void): () => void {
  let peer: Peer | null = null;
  let timer = 0;
  let tries = 0;
  let guests = 0;
  let shut = false;

  // Связь со службой пропала или имя ещё занято прошлым запуском: пробуем снова.
  // Друзья, которые уже в городе, этого не замечают
  const again = () => {
    seen(false);
    clearTimeout(timer);
    if (!shut) timer = window.setTimeout(() => (!peer || peer.destroyed ? void start() : peer.reconnect()), Math.min(30_000, 1000 * 2 ** tries++));
  };
  const start = async () => {
    const config = await setup();
    if (shut) return;
    peer = new Peer(PREFIX + code, { token, config });
    peer.on('open', () => {
      tries = 0;
      seen(true);
    });
    peer.on('disconnected', again);
    peer.on('close', again);
    // Следом придёт «disconnected» или «close», там и решаем, что делать
    peer.on('error', () => {});
    peer.on('connection', (c) => {
      if (c.serialization !== 'raw' || guests >= MAX_GUESTS) return c.close();
      c.on('open', () => {
        guests++;
        // Закрываем не сразу, чтобы успело дойти последнее сообщение
        const ears = greet({ send: (text) => say(c, text), close: () => setTimeout(() => c.close(), 1000) });
        c.on('data', join(ears.text, FROM_GUEST, () => c.close()));
        c.on('close', () => {
          guests--;
          ears.close();
        });
        ears.open();
      });
      c.on('error', () => c.close());
    });
  };
  void start();
  return () => {
    shut = true;
    clearTimeout(timer);
    peer?.destroy();
  };
}
