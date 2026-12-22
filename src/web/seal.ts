// Конверты для записок. Почта общая на весь мир, читать её может кто угодно, а в записках адреса
// игроков и сама игра, когда прямого пути нет. Поэтому всё зашифровано ключом, который знают двое.
import type { Bytes } from './mqtt';

/** Первая записка: прочесть её может каждый, кто знает код города. */
export const HELLO = 0;
/** Остальные: только тот, кому написано. */
export const TALK = 1;

const PUB = 65;
const HEAD = 1 + PUB;
const IV = 12;
const ROUNDS = 100_000;

const utf = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Город, как его видно по почте. */
export interface Place {
  /** Ящик, куда ему пишут. Код города по нему не узнать, если не перебирать все подряд. */
  box: string;
  secret: Bytes;
}

const places = new Map<string, Promise<Place>>();

export function placeOf(code: string): Promise<Place> {
  let p = places.get(code);
  if (!p) {
    p = (async () => {
      const key = await crypto.subtle.importKey('raw', utf.encode(code), 'PBKDF2', false, ['deriveBits']);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf.encode('CityBuild'), iterations: ROUNDS }, key, 384));
      return { box: hex(bits.subarray(0, 16)), secret: bits.slice(16) };
    })();
    places.set(code, p);
  }
  return p;
}

export interface Secret {
  seal(body: Uint8Array): Promise<Bytes>;
  /** null — записка не нам или испорчена. */
  open(note: Bytes): Promise<Bytes | null>;
}

export interface Keys {
  hello: Secret;
  /** Общий ключ с автором записки. */
  talk(note: Bytes): Promise<Secret>;
}

/** Кто написал: в начале каждой записки открытый ключ автора. null — это вообще не записка. */
export const senderOf = (note: Uint8Array) => (note.length > HEAD + IV && note[0] <= TALK && note[1] === 4 ? hex(note.subarray(1, HEAD)) : null);

/** Пара ключей на один разговор. */
export async function newKeys(place: Place): Promise<Keys> {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const mine = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));
  const secret = async (kind: number, from: Uint8Array): Promise<Secret> => {
    const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', concat(from)), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const head = concat([kind] as unknown as Uint8Array, mine);
    return {
      async seal(body) {
        const iv = crypto.getRandomValues(new Uint8Array(IV));
        return concat(head, iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, key, concat(body))));
      },
      async open(note) {
        try {
          return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: note.slice(HEAD, HEAD + IV), additionalData: note.slice(0, HEAD) }, key, note.slice(HEAD + IV)));
        } catch {
          return null;
        }
      },
    };
  };
  return {
    hello: await secret(HELLO, place.secret),
    async talk(note) {
      const theirs = await crypto.subtle.importKey('raw', note.slice(1, HEAD), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, privateKey, 256));
      // Секрет города тоже в деле: не зная кода, выдать себя за хозяина нельзя
      return secret(TALK, concat(shared, place.secret));
    },
  };
}
