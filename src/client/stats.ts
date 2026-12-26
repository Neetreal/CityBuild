// История города для графиков в ратуше. Чистые функции поверх TownView — тестируются без браузера.
import type { TownView } from '../shared/protocol';
import { FOODS } from '../shared/resources';

/** Один замер состояния города в момент игрового времени t (в тиках). */
export interface StatSample {
  t: number;
  pop: number;
  /** Суммарная еда на складе — те же продукты, что в строке еды HUD. */
  food: number;
  gold: number;
  happy: number;
}

/** Замер каждые 200 тиков: шестая часть сезона, 24 замера в год — гладкие линии. */
export const STAT_EVERY = 200;
/** Держим не больше ~30 лет истории. */
export const STAT_MAX = 720;

export const sampleOf = (t: TownView, tick: number): StatSample => ({
  t: Math.floor(tick),
  pop: t.pop,
  food: FOODS.reduce((s, r) => s + t.res[r], 0),
  gold: t.gold,
  happy: t.happy,
});

/**
 * Добавить замер в историю. Массив не мутируем — сигнал предпочитает новые ссылки.
 * Замер с тем же или меньшим временем заменяет последний (защита от дублей).
 */
export const pushSample = (hist: readonly StatSample[], s: StatSample): StatSample[] => {
  const next = hist.length && hist[hist.length - 1].t >= s.t ? hist.slice(0, -1) : hist.slice();
  next.push(s);
  return next.length > STAT_MAX ? next.slice(next.length - STAT_MAX) : next;
};

/** Пора ли делать следующий замер. */
export const statDue = (hist: readonly StatSample[], tick: number): boolean =>
  !hist.length || tick - hist[hist.length - 1].t >= STAT_EVERY;
