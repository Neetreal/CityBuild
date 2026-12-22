// Серверы Nostr как почта: короткие записки нужного нам вида они не хранят, а сразу раздают тем, кто
// их ждёт. Регистрация не нужна, но записку надо подписать, поэтому у каждого подключения свой ключ.
import { schnorr, utils } from '@noble/secp256k1';
import type { Line, On } from './mqtt';

/** Записки видов с 20000 по 29999 серверы не хранят. */
const KIND = 27_643;
/** Как часто проверяем, жива ли связь, мс. */
const PING = 25_000;
/** На проверку сервер отвечает сразу. Молчит столько — связи нет. */
const DEAD = 60_000;

const utf = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const pack = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''));
const unpack = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function nostr(url: string, address: string, on: On): Line {
  const ws = new WebSocket(url);
  const key = utils.randomSecretKey();
  const author = hex(schnorr.getPublicKey(key));
  let over = false;
  let heard = Date.now();
  let asked = heard;
  let up = false;
  const put = (m: unknown[]) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(m));
  };
  const end = () => {
    if (over) return;
    over = true;
    ws.close();
    on.down();
  };
  // Повторная просьба под тем же именем заменяет прежнюю, а сервер снова отвечает: заодно это и проверка связи
  const ask = () => put(['REQ', 'city', { kinds: [KIND], '#x': [address] }]);
  ws.onopen = ask;
  ws.onmessage = (e: MessageEvent<string>) => {
    if (over) return;
    heard = Date.now();
    try {
      const [kind, , event] = JSON.parse(e.data) as [string, string, { content?: string }?];
      if (kind === 'EVENT') on.hear(unpack(String(event?.content)));
      // Сервер отказал: его правила изменились
      else if (kind === 'CLOSED') end();
      else if (kind === 'EOSE' && !up) {
        up = true;
        on.up();
      }
    } catch {
      // Не наша записка
    }
  };
  ws.onclose = end;
  ws.onerror = end;
  return {
    send(to, data) {
      const at = Math.floor(Date.now() / 1000);
      const tags = [['x', to]];
      const content = pack(data);
      void (async () => {
        const id = new Uint8Array(await crypto.subtle.digest('SHA-256', utf.encode(JSON.stringify([0, author, at, KIND, tags, content]))));
        const sig = await schnorr.signAsync(id, key);
        put(['EVENT', { id: hex(id), pubkey: author, created_at: at, kind: KIND, tags, content, sig: hex(sig) }]);
      })();
    },
    beat(now) {
      if (now - heard > DEAD) return end();
      if (now - asked < PING) return;
      asked = now;
      ask();
    },
    close() {
      over = true;
      ws.close();
    },
  };
}
