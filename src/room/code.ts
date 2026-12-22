// Коды комнат, ключи игроков и случайные карты. Работает и на сервере, и в браузере.

// Без похожих символов: O и 0, I и 1
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const WORDS = ['лукоморье', 'дубрава', 'излучина', 'предгорье', 'заречье', 'полесье', 'долина', 'перевал', 'взморье', 'пуща'];

const bytes = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)));

export const isCode = (s: unknown): s is string => typeof s === 'string' && /^[A-Z2-9]{5}$/.test(s);

export const newCode = () => bytes(5).map((b) => ALPHABET[b % ALPHABET.length]).join('');

/** Ключ, по которому игрок возвращается на своё место. */
export const newToken = () => bytes(16).map((b) => b.toString(16).padStart(2, '0')).join('');

/** Слово для карты: что ввёл игрок или случайное. */
export const seedFrom = (s: unknown) =>
  (typeof s === 'string' ? s.trim().slice(0, 32) : '') ||
  `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${Math.floor(Math.random() * 900 + 100)}`;
