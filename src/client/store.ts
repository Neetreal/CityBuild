// Общее состояние клиента для интерфейса. Сам мир живёт в Game, здесь только то, что показывают панели.
import { computed, signal } from '@preact/signals';
import type { Kind } from '../shared/buildings';
import type { ChatLine, CitizenDetail, Crop, LogEntry, PlayerView, TownView } from '../shared/protocol';
import { PLAYER_COLORS } from '../shared/config';
import type { Game } from './game';
import { STAT_MAX, pushSample, sampleOf, statDue, type StatSample } from './stats';

/** Настройки образца для «копировать здание»: сколько работников, приоритет, культура поля. */
export interface CopySettings {
  want: number;
  prio: boolean;
  crop: Crop;
}

export type Tool =
  | { k: 'look' }
  | { k: 'found' }
  | { k: 'build'; b: Kind; copy?: CopySettings }
  | { k: 'move'; id: number }
  | { k: 'road' }
  | { k: 'mark' }
  | { k: 'land' }
  | { k: 'raze' };

export type Panel = 'science' | 'trade' | 'stock' | 'town' | 'relations' | null;

/** Настройки и имя помним между визитами. Во встроенных окнах хранилище бывает закрыто. */
export const memory = {
  get(key: string, store: 'local' | 'tab' = 'local'): string {
    try {
      return (store === 'tab' ? sessionStorage : localStorage).getItem(`cb:${key}`) ?? '';
    } catch {
      return '';
    }
  },
  set(key: string, v: string, store: 'local' | 'tab' = 'local') {
    try {
      (store === 'tab' ? sessionStorage : localStorage).setItem(`cb:${key}`, v);
    } catch {
      // Не страшно: просто спросим имя ещё раз
    }
  },
};

export const link = signal<'menu' | 'connecting' | 'playing' | 'lost'>('menu');
export const failure = signal('');
/** Где живёт город: на сервере, в этом браузере или в браузере друга. */
export const place = signal<'server' | 'here' | 'friend'>('server');
/** Могут ли друзья войти в город, открытый в этом браузере. wait — ещё выясняем. */
export const door = signal<'wait' | 'open' | 'shut'>('wait');
/** Что сейчас происходит, пока мы соединяемся с городом друга. */
export const step = signal('');
/** Почему не соединились: подробности, которые друг может переслать хозяину. Пусто — всё хорошо. */
export const report = signal('');
/** Прямого пути к хозяину нет, игра идёт через посредника. */
export const relayed = signal(false);
/** Браузер не даёт сохранить город. */
export const unsaved = signal(false);
export const room = signal('');
/** Сколько людей может быть в комнате одновременно (задаёт хозяин при создании). */
export const capPlayers = signal(8);
export const me = signal(0);
export const players = signal<PlayerView[]>([]);
export const speed = signal(1);
/** Время мира, обновляется несколько раз в секунду. */
export const tick = signal(0);
export const town = signal<TownView | null>(null);
/** Растёт, когда меняются здания или жители: панели перечитывают Game. */
export const rev = signal(0);

export const game: { now: Game | null } = { now: null };

/** Замеры истории города — для графиков в ратуше. По городам, переживают перезагрузку страницы. */
export const stats = signal<Record<number, StatSample[]>>({});
let statsKey = '';

/** Ключ истории: комната (или место игры, если код пуст) плюс номер города. */
const statsId = (townId: number) => `${room.value || place.value}:${townId}`;

/** Замер статистики, если прошло достаточно игрового времени. Вызывается из главного цикла. */
export function sampleStats() {
  const t = town.value;
  if (!t || link.value !== 'playing') return;
  const key = statsId(t.id);
  if (key !== statsKey) {
    statsKey = key;
    let saved: StatSample[] = [];
    try {
      const raw = memory.get(`stats:${key}`);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) saved = parsed.filter((s) => s && typeof s.t === 'number').slice(-STAT_MAX);
    } catch {
      saved = [];
    }
    stats.value = { ...stats.value, [t.id]: saved };
  }
  const hist = stats.value[t.id] ?? [];
  if (!statDue(hist, tick.value)) return;
  const next = pushSample(hist, sampleOf(t, tick.value));
  stats.value = { ...stats.value, [t.id]: next };
  memory.set(`stats:${key}`, JSON.stringify(next));
}

export const tool = signal<Tool>({ k: 'look' });
export const rot = signal(0);
export const shelf = signal<string | null>(null);
export const panel = signal<Panel>(null);
export const selected = signal<{ k: 'b' | 'c'; id: number } | null>(null);
export const detail = signal<CitizenDetail | null>(null);
/** Что собирать инструментом «Сбор»: биты MARK_*. */
export const markWhat = signal(1);
export const markOff = signal(false);
/** Место, выбранное под ратушу: ждём название. */
export const site = signal<{ x: number; y: number; r: number } | null>(null);
export const tip = signal<{ x: number; y: number; lines: string[]; bad: boolean } | null>(null);
export const help = signal(false);
/** Основное управление пальцем: подсказки не должны говорить про мышь и клавиши. */
export const finger = matchMedia('(pointer: coarse)').matches;
export const quality = signal<'auto' | 'high' | 'low'>((memory.get('quality') as 'auto') || 'auto');
/** Значки проблем над зданиями; выключаются в окне ратуши, выбор помним между визитами. */
export const badges = signal(memory.get('badges') !== '0');
// Громкости звука (0..1). По умолчанию НЕ максимум: общая 60%, музыка 50%, эффекты 70%.
// Итог на канале — произведение общей и канальной.
const volOf = (key: string, def: number) => {
  const raw = memory.get(key);
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : def;
};
export const volMaster = signal(volOf('volMaster', 0.6));
export const volMusic = signal(volOf('volMusic', 0.5));
export const volSfx = signal(volOf('volSfx', 0.7));
export const muted = signal(memory.get('muted') === '1');

export interface Line {
  id: number;
  at: number;
  chat?: ChatLine;
  log?: LogEntry;
}
export const feed = signal<Line[]>([]);
export const toasts = signal<{ id: number; text: string }[]>([]);
export const chatOpen = signal(false);

let seq = 1;
export function addLine(l: Omit<Line, 'id' | 'at'>, fresh = true) {
  feed.value = [...feed.value.slice(-79), { ...l, id: seq++, at: fresh ? Date.now() : 0 }];
}

export function toast(text: string) {
  const same = toasts.value.find((t) => t.text === text);
  if (same) return;
  const id = seq++;
  toasts.value = [...toasts.value.slice(-2), { id, text }];
  setTimeout(() => (toasts.value = toasts.value.filter((t) => t.id !== id)), 3200);
}

export const online = computed(() => players.value.filter((p) => p.online));
export const self = computed(() => players.value.find((p) => p.id === me.value));

export const myName = signal(memory.get('name'));
export const myColor = signal(memory.get('color') || PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)]);

export function setTool(t: Tool) {
  tool.value = t;
  tip.value = null;
  if (t.k !== 'look') selected.value = null;
  if (t.k !== 'build') shelf.value = null;
}
