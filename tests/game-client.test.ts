// Клиентский мир: сетка занятости bat следует за зданиями, в том числе переезжающими.
import { describe, expect, it } from 'vitest';
import { Game } from '../src/client/game';
import { footprint } from '../src/shared/buildings';
import { idx } from '../src/shared/placement';
import type { BuildingView } from '../src/shared/protocol';

const view = (patch: Partial<BuildingView>): BuildingView => ({
  id: 7, k: 'lumberjack', t: 1, x: 10, y: 12, r: 0, done: true, p: 1,
  got: {}, lvl: 1, want: 2, staff: 0, equip: 0, folk: 0, in: {}, out: {},
  st: 'ok', prio: false, warm: true, charm: 0, made: {}, madePrev: {},
  ...patch,
});

/** Все клетки здания по его виду. */
function batTiles(g: Game, id: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < g.bat.length; i++) if (g.bat[i] === id) out.push(i);
  return out;
}

const foot = (x: number, y: number, r: number) => {
  const [w, h] = footprint('lumberjack', r);
  const out: number[] = [];
  for (let ty = y; ty < y + h; ty++) for (let tx = x; tx < x + w; tx++) out.push(idx(tx, ty));
  return out;
};

describe('клиентская сетка занятости', () => {
  it('новое здание занимает клетки пятна', () => {
    const g = new Game('тест-сетка');
    g.delta({ k: 'delta', tick: 1, b: [view({})] });
    expect(batTiles(g, 7)).toEqual(foot(10, 12, 0));
  });

  it('переезд освобождает старое пятно и занимает новое', () => {
    const g = new Game('тест-сетка');
    g.delta({ k: 'delta', tick: 1, b: [view({})] });
    g.delta({ k: 'delta', tick: 2, b: [view({ x: 30, y: 40 })] });
    expect(batTiles(g, 7)).toEqual(foot(30, 40, 0));
    expect(g.bat[idx(10, 12)]).toBe(0);
  });

  it('поворот на месте переставляет пятно по новому габариту', () => {
    const g = new Game('тест-сетка');
    g.delta({ k: 'delta', tick: 1, b: [view({})] });
    g.delta({ k: 'delta', tick: 2, b: [view({ r: 1 })] });
    expect(batTiles(g, 7)).toEqual(foot(10, 12, 1));
  });

  it('обновление без переезда сетку не трогает', () => {
    const g = new Game('тест-сетка');
    g.delta({ k: 'delta', tick: 1, b: [view({})] });
    g.delta({ k: 'delta', tick: 2, b: [view({ staff: 2 })] });
    expect(batTiles(g, 7)).toEqual(foot(10, 12, 0));
    expect(g.buildings.get(7)?.staff).toBe(2);
  });
});
