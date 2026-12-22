// Прямое соединение не пропускает длинные сообщения, а город целиком весит сотни килобайт.
// Режем текст на куски; первый знак куска говорит, последний ли он.
const SIZE = 16_000;
const MORE = '+';
const LAST = '.';

export function* cut(text: string): Generator<string> {
  let from = 0;
  while (text.length - from > SIZE) {
    let to = from + SIZE;
    // Не рвём знак из двух половин, например эмодзи
    const c = text.charCodeAt(to - 1);
    if (c >= 0xd800 && c < 0xdc00) to--;
    yield MORE + text.slice(from, to);
    from = to;
  }
  yield LAST + text.slice(from);
}

/** Собирает куски обратно. limit — сколько знаков готовы принять: защита от чужого бесконечного сообщения. */
export function join(done: (text: string) => void, limit: number, over: () => void) {
  let parts: string[] = [];
  let size = 0;
  return (piece: unknown) => {
    if (typeof piece !== 'string' || !piece) return;
    parts.push(piece.slice(1));
    size += piece.length;
    if (size > limit) {
      parts = [];
      size = 0;
      return over();
    }
    if (piece[0] !== LAST) return;
    const text = parts.join('');
    parts = [];
    size = 0;
    done(text);
  };
}
