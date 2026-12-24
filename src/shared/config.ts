// Общие константы игры. Меняйте темп и размеры здесь.

/**
 * Сторона карты текущего мира в клетках. Меняется при создании и загрузке мира
 * (setSize внутри generateMap), а все входы в симуляцию — step, run, save, load —
 * выставляют размер своего мира заново. Симуляция синхронная, поэтому в одном
 * процессе могут жить миры разных размеров.
 */
export let SIZE = 144;

/** Доступные размеры карт: маленькая, средняя, большая. */
export const MAP_SIZES = [72, 144, 216] as const;

/** Только известный размер, иначе средний. */
export function mapSize(v: unknown): number {
  return (MAP_SIZES as readonly number[]).includes(Number(v)) ? Number(v) : 144;
}

export function setSize(n: number) {
  SIZE = n;
}

/** Симуляция делает 10 шагов в секунду на скорости x1. */
export const TICKS_PER_SEC = 10;
export const TICKS_PER_SEASON = 1200;
export const TICKS_PER_YEAR = TICKS_PER_SEASON * 4;

/** За один игровой год жители взрослеют на столько лет. */
export const AGE_PER_YEAR = 5;
export const ADULT_AGE = 14;

export const SEASONS = ['Весна', 'Лето', 'Осень', 'Зима'] as const;

export const SPEEDS = [0, 1, 2, 4] as const;

export const MAX_PLAYERS = 8;

/** Сколько единиц груза житель уносит за раз. */
export const CARRY = 10;

/** Уровень воды в мировых координатах. */
export const WATER_Y = -0.2;

export const PLAYER_COLORS = [
  '#c8452f',
  '#2f6fb0',
  '#e0a526',
  '#4d8f4a',
  '#8a4fa3',
  '#1f9a96',
  '#d9728f',
  '#6b4a35',
] as const;

export const seasonOf = (tick: number) => Math.floor(tick / TICKS_PER_SEASON) % 4;
export const yearOf = (tick: number) => Math.floor(tick / TICKS_PER_YEAR) + 1;
export const seasonProgress = (tick: number) => (tick % TICKS_PER_SEASON) / TICKS_PER_SEASON;

/** Температура воздуха, °C: начало и середина каждого сезона, от весны до зимы. */
const TEMP_KEYS = [1, 11, 18, 23, 17, 8, -4, -13];
export function temperature(tick: number): number {
  const p = ((tick % TICKS_PER_YEAR) / TICKS_PER_YEAR) * TEMP_KEYS.length;
  const i = Math.floor(p);
  const f = p - i;
  const s = f * f * (3 - 2 * f);
  return TEMP_KEYS[i] * (1 - s) + TEMP_KEYS[(i + 1) % TEMP_KEYS.length] * s;
}

/** Ниже этой температуры на улице холодно и дома топят. */
export const COLD_AT = 6;
