// Всё, что ходит по сети между сервером и клиентом.
import type { Kind } from './buildings';
import type { Res, ResMap } from './resources';
import type { TechId } from './tech';

export type Crop = 'turnip' | 'wheat';

/** Точка пути: x, y и момент прибытия в шагах симуляции. */
export type Way = [x: number, y: number, t: number];

export type Act =
  | 'idle' | 'walk' | 'cut' | 'pick' | 'dig' | 'fish' | 'hunt' | 'plant' | 'sow' | 'reap'
  | 'haul' | 'build' | 'craft' | 'teach' | 'serve' | 'trade' | 'guard' | 'march' | 'eat' | 'rest' | 'warm' | 'fun' | 'arrive';

/** Почему здание не работает. */
export type Status = 'ok' | 'nostaff' | 'noinput' | 'full' | 'notarget' | 'season' | 'noale';

export interface BuildingView {
  id: number;
  k: Kind;
  t: number;
  x: number;
  y: number;
  r: number;
  done: boolean;
  /** Готовность стройки, 0..1. */
  p: number;
  got: ResMap;
  lvl: number;
  want: number;
  staff: number;
  /** Стражников со снаряжением (инструментами) — только у сторожевой башни. */
  equip: number;
  folk: number;
  in: ResMap;
  out: ResMap;
  st: Status;
  prio: boolean;
  /** Дом натоплен. */
  warm: boolean;
  charm: number;
  crop?: Crop;
  /** Рост каждой грядки, символы 0..5: пусто … созрело. */
  plots?: string;
  /** Произведено за этот и прошлый год. */
  made: ResMap;
  madePrev: ResMap;
}

export interface CitizenView {
  id: number;
  t: number;
  n: string;
  f: boolean;
  born: number;
  h: number;
  w: number;
}

export interface MoveView {
  id: number;
  /** Момент, с которого действует это состояние. */
  t: number;
  x: number;
  y: number;
  p?: Way[];
  /** Внутри какого здания (0 — на улице). */
  in: number;
  c?: Res;
  a: Act;
}

export interface HappyParts {
  food: number;
  home: number;
  heat: number;
  fun: number;
}

/** Отношения между городами: нейтралитет, дружба, союз, перемирие. */
export type RelState = 'neutral' | 'friend' | 'ally' | 'truce' | 'war';

/** Что можно предложить другому городу. */
export type OfferKind = 'friend' | 'ally' | 'truce' | 'province' | 'demand' | 'aid' | 'peace';

/** Дипломатическое предложение: живёт на городе-адресате до решения или истечения. */
export interface DiploOffer {
  id: number;
  /** Город, который предложил. */
  from: number;
  /** Город, которому предложили. */
  to: number;
  kind: OfferKind;
  /** Провинция в предложении о выкупе, если kind — 'province'. */
  prov?: number;
  /** Цена выкупа в предложении о провинции. */
  price?: number;
  /** Ресурс или золото в просьбе о помощи. */
  res?: Res | 'gold';
  /** Количество в просьбе о помощи. */
  amount?: number;
  /** Тик, до которого предложение живёт. */
  until: number;
}

export interface TownView {
  id: number;
  name: string;
  color: string;
  res: Record<Res, number>;
  cap: number;
  gold: number;
  income: number;
  sci: number;
  sciRate: number;
  hallLvl: number;
  techs: TechId[];
  research: TechId | null;
  pop: number;
  adults: number;
  free: number;
  minFree: number;
  beds: number;
  homeless: number;
  happy: number;
  parts: HappyParts;
  variety: number;
  toolCover: number;
  tradeLeft: number;
  provinces: number;
  quest: number;
  questNow: number;
  made: ResMap;
  used: ResMap;
  madePrev: ResMap;
  usedPrev: ResMap;
  /** Отношения этого города с другими: номер города → состояние. */
  rel: Partial<Record<number, RelState>>;
  /** До какого тика действует перемирие с городом. */
  truceUntil: Partial<Record<number, number>>;
  /** Входящие предложения этому городу. */
  offersIn: DiploOffer[];
  /** Исходящие предложения этого города другим. */
  offersOut: DiploOffer[];
  /** Репутация города: разрывы договоров её роняют, помощь — поднимает. */
  rep: number;
  /** Оборона: суммарная сила всех сторожевых башен города. */
  defense: number;
  /** Дружины города: живые воины, снаряженные и цель-поход. */
  armies: ArmyView[];
  /** Сколько жителей сейчас в дружинах города. */
  soldiers: number;
}

/** Одна дружина глазами клиента. */
export interface ArmyView {
  id: number;
  /** Живых воинов. */
  n: number;
  /** Воинов со снаряжением (инструментами). */
  equip: number;
  /** Провинция-цель; −1 — стойбище, дружина дома. */
  target: number;
}

export interface LogEntry {
  town: number;
  kind: 'info' | 'good' | 'bad' | 'build';
  text: string;
  x?: number;
  y?: number;
}

export type BotLevel = 'easy' | 'medium' | 'hard';

export interface PlayerView {
  id: number;
  name: string;
  color: string;
  /** Городом управляет бот, а не человек. */
  bot?: boolean;
  /** Сложность бота, если это бот. */
  level?: BotLevel;
  /** В каком городе игрок сейчас строит. 0 — ещё не выбрал. */
  town: number;
  /** Городы, которые этот игрок основал. */
  towns: number[];
  online: boolean;
}

export interface CitizenDetail {
  id: number;
  sat: number;
  heat: number;
  rest: number;
  fun: number;
  hp: number;
  happy: number;
}

// --- Команды игрока ---

export type Command =
  | { k: 'found'; x: number; y: number; r: number; name: string }
  | { k: 'build'; b: Kind; x: number; y: number; r: number; want?: number; prio?: boolean; crop?: Crop }
  | { k: 'move'; id: number; x: number; y: number; r: number }
  | { k: 'road'; tiles: number[] }
  | { k: 'raze'; id: number }
  | { k: 'unroad'; tiles: number[] }
  | { k: 'mark'; x0: number; y0: number; x1: number; y1: number; what: number; on: boolean }
  | { k: 'claim'; p: number }
  | { k: 'upgrade' }
  | { k: 'staff'; id: number; n: number }
  | { k: 'prio'; id: number; on: boolean }
  | { k: 'crop'; id: number; c: Crop }
  | { k: 'research'; id: TechId }
  | { k: 'trade'; r: Res; n: number }
  | { k: 'minfree'; n: number }
  | { k: 'rename'; name: string }
  /** Политика между городами: предложить, принять, отклонить, отозвать, разорвать отношения или подарить помощь городу to. */
  | { k: 'diplo'; to: number; act: 'propose' | 'accept' | 'reject' | 'cancel' | 'break' | 'gift' | 'war'; kind?: OfferKind; offer?: number; prov?: number; price?: number; res?: Res | 'gold'; n?: number }
  | { k: 'army'; act: 'form' | 'disband' | 'target'; n?: number; id?: number; prov?: number };

/** Биты для команды mark. */
export const MARK_TREES = 1;
export const MARK_STONE = 2;
export const MARK_BERRIES = 4;

/** Растёт, когда старая страница перестаёт понимать новый город и наоборот. */
export const PROTOCOL = 4;

/** Кто подключается. Ключ (token) возвращает игрока на его место после обрыва связи. */
export interface Hello {
  /** PROTOCOL страницы, с которой пришёл игрок. */
  v: number;
  name: string;
  color: string;
  token: string;
  /** Ключ принадлежит именно этой вкладке, старое соединение можно вытеснить. */
  own: boolean;
}

/** Что известно о комнате до входа. */
export interface RoomInfo {
  code: string;
  town: string | null;
  year: number;
  players: string[];
  /** Сколько городов ведут боты. */
  bots?: number;
  /** Сложность ботов, если они есть. */
  level?: BotLevel;
}

export type ClientMsg =
  | ({ k: 'create'; seed?: string; size?: number; bots?: number; level?: BotLevel; cap?: number } & Hello)
  | ({ k: 'join'; room: string } & Hello)
  /** Посмотреть на комнату, не входя. */
  | { k: 'look'; room: string }
  | { k: 'cmd'; c: Command }
  /** Переключиться в другой город: свой или чужой. */
  | { k: 'switch'; id: number }
  | { k: 'speed'; v: number }
  | { k: 'chat'; text: string }
  | { k: 'ping'; x: number; y: number }
  | { k: 'cursor'; x: number; y: number; tool: string | null; r: number }
  | { k: 'inspect'; id: number };

export interface Snapshot {
  tick: number;
  obj: string;
  amt: string;
  road: string;
  mark: string;
  prov: number[];
  buildings: BuildingView[];
  citizens: CitizenView[];
  moves: MoveView[];
  towns: TownView[];
  market: Record<Res, number>;
}

export type ServerMsg =
  | { k: 'welcome'; you: number; token: string; room: string; seed: string; size?: number; provS: number; speed: number; cap?: number; players: PlayerView[]; snap: Snapshot; chat: ChatLine[] }
  | {
      k: 'delta';
      tick: number;
      /** Подряд: клетка, объект, количество, дорога, пометка. */
      tiles?: number[];
      b?: BuildingView[];
      bx?: number[];
      c?: CitizenView[];
      cx?: number[];
      m?: MoveView[];
      towns?: TownView[];
      prov?: number[];
      market?: Record<Res, number>;
      log?: LogEntry[];
    }
  | { k: 'speed'; v: number; by: string }
  | { k: 'players'; list: PlayerView[] }
  | ({ k: 'chat' } & ChatLine)
  | { k: 'ping'; id: number; x: number; y: number }
  | { k: 'cursor'; id: number; x: number; y: number; tool: string | null; r: number }
  | { k: 'look'; room: RoomInfo | null }
  | { k: 'reject'; text: string }
  /** Войти не удалось или соединение вытеснено: переподключаться не нужно. */
  | { k: 'fail'; text: string }
  | { k: 'detail'; d: CitizenDetail };

export interface ChatLine {
  from: string;
  color: string;
  text: string;
}
