// Где живёт город и как до него добраться. Способов два: на сервере (serverWay.ts) или прямо в браузере
// того, кто его открыл (src/web/way.ts). Какой попадёт в сборку под именем «#way», решает vite.config.ts.
import type { BotLevel, RoomInfo } from '../shared/protocol';

export type Want =
  | { k: 'create'; seed: string; size: number; bots: number; level: BotLevel; cap: number }
  | { k: 'join'; room: string };

/** Соединение с городом. */
export interface Wire {
  send(text: string): void;
  close(): void;
}

export interface Ears {
  /** fresh — в этот город уже играет другая вкладка, поэтому входим новым игроком. */
  open(fresh?: boolean): void;
  text(text: string): void;
  /** why — почему не вышло, словами для игрока. */
  close(why?: string): void;
}

/** Что удалось узнать о городе до входа. */
export type Seen =
  /** mine — город сохранён в этом браузере. */
  | { room: RoomInfo; mine: boolean }
  /** wait — города нет на связи, но он может появиться: спросим ещё раз. */
  | { room: null; why: string; wait: boolean };

/** Город, сохранённый в этом браузере. */
export interface Card {
  code: string;
  name: string;
  year: number;
  pop: number;
  /** Когда сохранён, мс. */
  at: number;
}

export interface Way {
  /** Ссылка, которую отправляют другу. */
  link(code: string): string;
  /** Код из адреса страницы, если пришли по ссылке. */
  invited(): string;
  look(code: string): Promise<Seen>;
  dial(want: Want, ears: Ears): Wire;
  /** Мы в городе. Вызывается при каждом входе и ещё раз, когда город основан. */
  enter(code: string): void;
  leave(): void;
  /** Только когда города хранятся в самом браузере. */
  own?: {
    /** Сначала те, в которые играли недавно. */
    towns(): Promise<Card[]>;
    /** Скачать город файлом. false — не вышло. */
    download(code: string, name: string): Promise<boolean>;
    /** Добавить город из файла. false — это не город. */
    upload(file: File): Promise<boolean>;
    /** Удалить сохранение. false — не вышло, например город открыт в другой вкладке. */
    drop(code: string): Promise<boolean>;
  };
}
