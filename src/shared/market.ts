// Цены общего рынка. Крупная сделка двигает цену, со временем она возвращается.
import { RESOURCES, type Res } from './resources';

const SELL = 0.75;
const BUY = 1.3;
const SLIDE = 0.0022;

export const sellPrice = (r: Res, mult: number) => RESOURCES[r].price * mult * SELL;
export const buyPrice = (r: Res, mult: number) => RESOURCES[r].price * mult * BUY;

/** Сделка на n единиц (n > 0 — покупка, n < 0 — продажа): монеты и новый множитель цены. */
export function deal(r: Res, mult: number, n: number): { gold: number; mult: number } {
  const after = Math.min(3, Math.max(0.3, mult * Math.exp(n * SLIDE)));
  const avg = (mult + after) / 2;
  const gold = n > 0 ? -Math.ceil(buyPrice(r, avg) * n) : Math.floor(sellPrice(r, avg) * -n);
  return { gold, mult: after };
}
