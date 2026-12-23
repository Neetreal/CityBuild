// Игра без сервера. Город живёт в отдельном потоке браузера (worker.ts) у того, кто его открыл,
// там же сохраняется, а друзья соединяются с этим браузером напрямую.
import * as S from '../client/store';
import type { Card, Ears, Seen, Way, Wire } from '../client/way';
import { isCode } from '../room/code';
import type { ServerMsg } from '../shared/protocol';
import type { FromHost, Taken, ToHost } from './host';
import { absent, beat, callHost, openDoor, type Teller } from './peers';

const NO_WORKER = 'Город не запустился. Перезагрузите страницу';

// --- Поток с городом ---

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const lines = new Map<number, Pick<Ears, 'text' | 'close'>>();
const asks = new Map<number, (v: unknown) => void>();
let seq = 0;
let alive = false;
let broken = false;

const post = (m: ToHost) => worker.postMessage(m);

worker.onmessage = ({ data: m }: MessageEvent<FromHost>) => {
  alive = true;
  switch (m.k) {
    case 'msg':
      return lines.get(m.id)?.text(m.text);
    case 'close':
      return lines.get(m.id)?.close();
    case 'answer':
      asks.get(m.ask)?.(m.v);
      asks.delete(m.ask);
      return;
    case 'unsaved':
      S.unsaved.value = m.on;
      return;
    case 'beat':
      return beat();
  }
};

// Поток не загрузился. Обычная ошибка внутри него город не останавливает
worker.onerror = () => {
  if (alive) return;
  broken = true;
  for (const answer of asks.values()) answer(null);
  asks.clear();
  for (const line of [...lines.values()]) line.close(NO_WORKER);
};

type Question = { k: 'take' | 'copy' | 'drop'; code: string } | { k: 'cards' } | { k: 'paste'; text: string };

const ask = <T>(q: Question) =>
  new Promise<T | null>((ok) => {
    if (broken) return ok(null);
    const id = ++seq;
    asks.set(id, ok as (v: unknown) => void);
    post({ ...q, ask: id });
  });

/** Своё подключение к городу, который открыт в этой вкладке. */
function ownLine(ears: Ears): Wire {
  const id = ++seq;
  const hang = () => {
    if (!lines.delete(id)) return false;
    post({ k: 'close', id });
    return true;
  };
  lines.set(id, { text: ears.text, close: (why) => hang() && ears.close(why) });
  post({ k: 'open', id, guest: false });
  S.place.value = 'here';
  queueMicrotask(() => (broken ? lines.get(id)?.close(NO_WORKER) : ears.open()));
  return { send: (text) => post({ k: 'msg', id, text }), close: hang };
}

let friend: Wire | null = null;

const tell: Teller = {
  step: (text) => (S.step.value = text),
  report: (text) => {
    S.step.value = '';
    S.report.value = `${text}. ${navigator.userAgent}`;
  },
  path: (byMail) => {
    S.relayed.value = byMail;
    S.step.value = '';
    S.report.value = '';
  },
};

function call(code: string, ears: Ears): Wire {
  S.step.value = '';
  return callHost(code, ears, tell);
}

function friendLine(code: string, ears: Ears): Wire {
  S.place.value = 'friend';
  return (friend = call(code, ears));
}

// --- Дверь для друзей ---

let door: { code: string; close: () => void } | null = null;

function open(code: string) {
  if (door?.code === code) return;
  door?.close();
  const greet = (guest: Wire): Ears => {
    const id = ++seq;
    lines.set(id, { text: guest.send, close: guest.close });
    return {
      open: () => post({ k: 'open', id, guest: true }),
      text: (text) => post({ k: 'msg', id, text }),
      close: () => {
        if (lines.delete(id)) post({ k: 'close', id });
      },
    };
  };
  door = { code, close: openDoor(code, greet, (v) => (S.door.value = v ? 'open' : 'shut')) };
}

function shut() {
  door?.close();
  door = null;
  S.door.value = 'wait';
}

const hosting = () => S.place.value === 'here' && S.link.value === 'playing';

// Вкладку прячут или закрывают: сохраняем сейчас, потом может быть поздно
const hide = () => post({ k: 'save' });
document.addEventListener('visibilitychange', () => document.hidden && hide());
addEventListener('pagehide', () => {
  hide();
  // Прощаемся явно: иначе остальные ещё с полминуты думали бы, что мы в игре
  shut();
  friend?.close();
});
// Вернулись кнопкой «назад»: страница ожила целиком, а дверь закрыта
addEventListener('pageshow', (e) => {
  if (e.persisted && hosting()) open(S.room.value);
});
// Закрытая вкладка хозяина выгоняет всех, поэтому браузер переспросит
addEventListener('beforeunload', (e) => {
  if (hosting() && S.online.value.length > 1) e.preventDefault();
});
// Ссылку на другой город вставили в адрес этой же вкладки: сама страница от этого не перезагружается
addEventListener('hashchange', () => location.reload());

// --- Для клиента ---

const page = () => location.href.split('#')[0];

/** Спросить у города друга, кто он и кто в нём сейчас. */
function peek(code: string): Promise<Seen> {
  return new Promise((ok) => {
    const none = (why?: string): Seen => ({ room: null, why: why && why !== absent(code) ? `${why}. Пробуем снова…` : `${absent(code)}. Ждём…`, wait: true });
    const wire = call(code, {
      open: () => wire.send(JSON.stringify({ k: 'look', room: code })),
      text: (text) => {
        const m = JSON.parse(text) as ServerMsg;
        if (m.k !== 'look') return;
        ok(m.room ? { room: m.room, mine: false } : none());
        wire.close();
      },
      close: (why) => ok(none(why)),
    });
  });
}

const cards = async () => (await ask<Card[]>({ k: 'cards' })) ?? [];

export const way: Way = {
  link: (code) => `${page()}#${code}`,
  invited: () => {
    const code = location.hash.slice(1).toUpperCase();
    return isCode(code) ? code : '';
  },

  async look(code) {
    const mine = (await cards()).find((c) => c.code === code);
    return mine ? { room: { code, town: mine.name, year: mine.year, players: [] }, mine: true } : peek(code);
  },

  dial(want, ears) {
    let wire: Wire | null = null;
    let over = false;
    if (want.k === 'create') wire = ownLine(ears);
    else {
      const code = want.room;
      void ask<Taken>({ k: 'take', code }).then((t) => {
        if (over) return;
        if (t === 'mine') wire = ownLine(ears);
        else if (t === 'none') wire = friendLine(code, ears);
        // Город открыт в соседней вкладке: играем там вторым игроком
        else if (t === 'busy') wire = friendLine(code, { ...ears, open: () => ears.open(true), close: (why) => ears.close(why && 'Этот город уже открыт в другой вкладке') });
        else ears.close(t === 'broken' ? 'Этот город сохранён другой версией игры и не открывается' : NO_WORKER);
      });
    }
    return {
      send: (text) => wire?.send(text),
      close: () => {
        over = true;
        wire?.close();
      },
    };
  },

  enter(code) {
    if (S.place.value !== 'here') return history.replaceState(null, '', `#${code}`);
    open(code);
    // До основания города возвращаться некуда: такая карта не сохраняется
    if (!S.town.value) return;
    history.replaceState(null, '', `#${code}`);
    // Просим браузер не удалять города, когда на диске мало места. Спрашиваем один раз
    if (S.memory.get('persist')) return;
    S.memory.set('persist', '1');
    void navigator.storage?.persist?.();
  },

  leave() {
    shut();
    S.unsaved.value = false;
    history.replaceState(null, '', page());
  },

  own: {
    towns: cards,
    async download(code, name) {
      const text = await ask<string>({ k: 'copy', code });
      if (!text) return false;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = `${name}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      return true;
    },
    drop: async (code) => (await ask<boolean>({ k: 'drop', code })) === true,
    upload: async (file) => {
      const text = await file.text();
      const code = await ask<string>({ k: 'paste', text });
      if (!code) return false;
      // В файле лежат токены игроков: запоминаем свой, чтобы «Продолжить» вошло тем же городом
      try {
        const f = JSON.parse(text) as { code?: string; players?: { id: number; token?: string }[] };
        const me = [...(f.players ?? [])].sort((a, b) => a.id - b.id)[0];
        if (f.code === code && me?.token) {
          S.memory.set(`token:${code}`, me.token);
          S.memory.set(`token:${code}`, me.token, 'tab');
        }
      } catch {
        // Файл не разобрали — просто войдём заново
      }
      return true;
    },
  },
};
