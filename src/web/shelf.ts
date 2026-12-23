// Города, сохранённые в этом браузере.
import type { Card } from '../client/way';

export interface Shelf {
  read(code: string): Promise<string | null>;
  write(card: Card, file: string): Promise<void>;
  /** Удалить сохранение целиком. */
  drop(code: string): Promise<void>;
  /** Сначала те, в которые играли недавно. */
  cards(): Promise<Card[]>;
}

/** Не даёт открыть один город в двух вкладках сразу. Возвращает функцию, которая отпускает город. */
export type Lock = (code: string) => Promise<(() => void) | null>;

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

export function browserShelf(): Shelf {
  let db: Promise<IDBDatabase> | null = null;
  const base = () => {
    db ??= new Promise<IDBDatabase>((ok, no) => {
      const r = indexedDB.open('citybuild', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('cards', { keyPath: 'code' });
        r.result.createObjectStore('files');
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    }).catch((e) => {
      db = null;
      throw e;
    });
    return db;
  };
  return {
    async read(code) {
      return (await done((await base()).transaction('files').objectStore('files').get(code) as IDBRequest<string>)) ?? null;
    },
    async write(card, file) {
      const t = (await base()).transaction(['cards', 'files'], 'readwrite');
      t.objectStore('cards').put(card);
      t.objectStore('files').put(file, card.code);
      await new Promise<void>((ok, no) => {
        t.oncomplete = () => ok();
        t.onabort = t.onerror = () => no(t.error);
      });
    },
    async drop(code) {
      const t = (await base()).transaction(['cards', 'files'], 'readwrite');
      t.objectStore('cards').delete(code);
      t.objectStore('files').delete(code);
      await new Promise<void>((ok, no) => {
        t.oncomplete = () => ok();
        t.onabort = t.onerror = () => no(t.error);
      });
    },
    async cards() {
      const all = await done((await base()).transaction('cards').objectStore('cards').getAll() as IDBRequest<Card[]>);
      return all.sort((a, b) => b.at - a.at);
    },
  };
}

/** Замок ждём недолго: после перезагрузки страницы старый поток отпускает его не сразу. */
export const lockTown: Lock = (code) =>
  new Promise((ok) => {
    if (!navigator.locks) return ok(() => {});
    const patience = new AbortController();
    const timer = setTimeout(() => patience.abort(), 1500);
    const held = () => {
      clearTimeout(timer);
      return new Promise<void>((free) => ok(free));
    };
    navigator.locks.request(`citybuild:${code}`, { signal: patience.signal }, held).catch(() => ok(null));
  });
