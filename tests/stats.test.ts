// Замеры статистики города: что попадает в историю и когда делается следующий замер.
import { describe, expect, it } from 'vitest';
import { STAT_EVERY, STAT_MAX, pushSample, sampleOf, statDue, type StatSample } from '../src/client/stats';
import type { TownView } from '../src/shared/protocol';
import { emptyRes } from '../src/shared/resources';

const town = (patch: Partial<TownView>): TownView => ({
  id: 3, name: 'Тест', color: '#a00', res: emptyRes(), cap: 100, gold: 0, income: 0,
  sci: 0, sciRate: 0, techs: [], research: null, hallLvl: 1, pop: 10, adults: 7, free: 3,
  minFree: 0, beds: 12, homeless: 0, happy: 50, parts: { food: 0, home: 0, heat: 0, fun: 0 },
  variety: 0, toolCover: 1, tradeLeft: 0, provinces: 1, quest: 0, questNow: 0,
  made: emptyRes(), used: emptyRes(), madePrev: emptyRes(), usedPrev: emptyRes(),
  rel: {}, truceUntil: {}, offersIn: [], offersOut: [], rep: 0, defense: 0, armies: [], soldiers: 0,
  ...patch,
});

const at = (t: number, patch: Partial<StatSample> = {}): StatSample => ({ t, pop: 10, food: 20, gold: 300, happy: 40, ...patch });

describe('замеры статистики', () => {
  it('sampleOf берёт население, золото, настроение и сумму только продуктовой еды', () => {
    const res = emptyRes();
    res.berries = 15;
    res.meat = 5;
    res.bread = 2;
    res.wood = 999;
    const s = sampleOf(town({ res, pop: 12, gold: 250, happy: 63 }), 1234.7);
    expect(s).toEqual({ t: 1234, pop: 12, food: 22, gold: 250, happy: 63 });
  });

  it('statDue: пустая история — сразу, дальше только через STAT_EVERY тиков', () => {
    expect(statDue([], 0)).toBe(true);
    expect(statDue([at(1000)], 1000 + STAT_EVERY - 1)).toBe(false);
    expect(statDue([at(1000)], 1000 + STAT_EVERY)).toBe(true);
    expect(statDue([at(1000)], 500)).toBe(false);
  });

  it('pushSample добавляет замер, не мутируя исходный массив', () => {
    const hist = [at(0), at(STAT_EVERY)];
    const next = pushSample(hist, at(STAT_EVERY * 2));
    expect(hist).toHaveLength(2);
    expect(next.map((s) => s.t)).toEqual([0, STAT_EVERY, STAT_EVERY * 2]);
  });

  it('pushSample с тем же временем заменяет последний замер, а не дублирует', () => {
    const next = pushSample([at(0), at(200, { pop: 10 })], at(200, { pop: 11 }));
    expect(next).toHaveLength(2);
    expect(next[1].pop).toBe(11);
  });

  it('pushSample держит не больше STAT_MAX замеров, отбрасывая самые старые', () => {
    let hist: StatSample[] = [];
    for (let i = 0; i < STAT_MAX + 50; i++) hist = pushSample(hist, at(i * STAT_EVERY));
    expect(hist).toHaveLength(STAT_MAX);
    expect(hist[0].t).toBe(50 * STAT_EVERY);
    expect(hist[hist.length - 1].t).toBe((STAT_MAX + 49) * STAT_EVERY);
  });
});
