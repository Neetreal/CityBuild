// Тестовый помощник: основать город для бота и сам класс бота (он живёт в src/sim/bot.ts).
import { hallSite } from '../src/shared/placement';
import { foundTown } from '../src/sim/towns';
import type { Town, World } from '../src/sim/world';

export { Bot } from '../src/sim/bot';
export { foodTotal, World } from '../src/sim/world';

export function settle(w: World, k = 0, name = 'Ботоград'): Town {
  const at = hallSite(w, w.map.starts[k]);
  const t = at && foundTown(w, name, '#c8452f', at.x, at.y, 0);
  if (!t || typeof t === 'string') throw new Error('Негде основать город');
  return t;
}
