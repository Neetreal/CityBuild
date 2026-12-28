// Дерево технологий: ветки по направлениям, цепочки внутри веток, пороги эпох 3/3.
import { describe, expect, it } from 'vitest';
import { HALL_UPGRADES } from '../src/shared/buildings';
import { BRANCHES, ERAS, HALL_FOR_ERA, TECH, TECHS, canResearch, eraOf } from '../src/shared/tech';

describe('дерево технологий', () => {
  it('ветки покрывают все 16 технологий ровно по одному разу', () => {
    const flat = BRANCHES.flatMap((b) => b.techs);
    expect(flat).toHaveLength(TECHS.length);
    expect(new Set(flat).size).toBe(TECHS.length);
    expect([...flat].sort()).toEqual([...TECHS].sort());
  });

  it('ветки непустые, у каждой есть иконка-имя из списка направлений', () => {
    const names = BRANCHES.map((b) => b.name);
    expect(new Set(names).size).toBe(names.length);
    for (const b of BRANCHES) expect(b.techs.length, b.name).toBeGreaterThan(0);
  });

  it('состав прежний: 16 техов, 3 эпохи, в них 5 / 6 / 5; эпохи открываются с трёх технологий', () => {
    expect(TECHS).toHaveLength(16);
    expect(ERAS).toHaveLength(3);
    expect([0, 1, 2].map((e) => TECHS.filter((id) => TECH[id].era === e).length)).toEqual([5, 6, 5]);
    expect(ERAS.map((e) => e.need)).toEqual([0, 3, 3]);
  });

  it('цены по эпохам не пересекаются: фундамент дешевле надстройки', () => {
    const band = (e: number) => TECHS.filter((id) => TECH[id].era === e).map((id) => TECH[id].cost);
    expect(Math.max(...band(0))).toBeLessThan(Math.min(...band(1)));
    expect(Math.max(...band(1))).toBeLessThan(Math.min(...band(2)));
  });

  it('каждая зависимость — ровно из предыдущей эпохи и той же ветки: цепочки не петляют', () => {
    const branchOf = (id: string) => BRANCHES.find((b) => b.techs.includes(id as never))!.name;
    for (const id of TECHS) {
      for (const n of TECH[id].needs) {
        expect(TECH[n].era, `${id} ← ${n}`).toBe(TECH[id].era - 1);
        expect(branchOf(n), `${id} ← ${n}`).toBe(branchOf(id));
      }
    }
  });

  it('цепочки веток: шахта требует углежога, загон — пивоварения, пилы и металлургия — шахты', () => {
    const dark = ['farming', 'forestry', 'charcoal'] as const; // эпоха Средневековья открыта
    expect(canResearch('mining', dark, 2)).toBe(true);
    expect(canResearch('mining', ['farming', 'forestry', 'pottery'], 2)).toBe(false); // нет углежога
    expect(canResearch('gardens', ['farming', 'forestry', 'charcoal'], 2)).toBe(false); // нет гончарного дела
    expect(canResearch('writing', ['farming', 'forestry', 'charcoal'], 2)).toBe(false); // нет торговых путей
    expect(canResearch('brewing', dark, 2)).toBe(true); // пивоварня — родная ветка земледелия
    const medieval = [...dark, 'milling', 'mining', 'brewing'] as const; // эпоха Расцвета открыта (3 теха)
    expect(eraOf(medieval)).toBe(2);
    expect(canResearch('rotation', medieval, 3)).toBe(true); // загон скота — на Севообороте
    expect(canResearch('rotation', [...dark, 'milling', 'mining', 'gardens'], 3)).toBe(false); // нет пивоварения
    expect(canResearch('saws', medieval, 3)).toBe(true);
    expect(canResearch('metallurgy', medieval, 3)).toBe(true);
    expect(canResearch('architecture', medieval, 3)).toBe(false); // сначала Сады
    expect(canResearch('guilds', medieval, 3)).toBe(false); // сначала Тачки
  });

  it('всё дерево достижимо: изучаются по порядку эпох без тупиков', () => {
    const done: string[] = [];
    for (let guard = 0; guard < 40 && done.length < TECHS.length; guard++) {
      const next = TECHS.find((id) => canResearch(id, done as never, HALL_FOR_ERA[TECH[id].era]));
      if (!next) break;
      done.push(next);
    }
    expect(done).toHaveLength(TECHS.length);
  });

  it('ратуша 3-го уровня не требует железа (железо даёт эпоха Расцвета — была петля)', () => {
    const up3 = HALL_UPGRADES[1].cost;
    expect(up3).not.toHaveProperty('iron');
    expect(up3.ore).toBeGreaterThan(0); // руду уже добывает шахта эпохи Средневековья
  });

  it('canResearch учитывает и эпоху, и предыдущие техи', () => {
    expect(canResearch('farming', [])).toBe(true);
    expect(eraOf(['farming'])).toBe(0);
    // Три техи Тёмных веков открывают Средневековье (ратуша уже 2-го уровня)
    expect(canResearch('milling', ['farming', 'forestry', 'trade'], 2)).toBe(true);
    expect(canResearch('milling', ['farming'])).toBe(false);
    expect(canResearch('farming', ['farming'])).toBe(false);
  });

  it('технологии эпохи требуют улучшения ратуши до уровня эпохи', () => {
    const medieval = ['farming', 'forestry', 'trade'] as const; // эпоха открыта по числу техов
    expect(canResearch('milling', medieval, 1)).toBe(false);
    expect(canResearch('milling', medieval, 2)).toBe(true);
    const renaissance = [...medieval, 'milling', 'mining', 'brewing', 'gardens'] as const; // эпоха Расцвета открыта
    expect(canResearch('rotation', renaissance, 2)).toBe(false);
    expect(canResearch('rotation', renaissance, 3)).toBe(true);
    // Технологии Тёмных веков доступны сразу
    expect(canResearch('charcoal', [], 1)).toBe(true);
  });
});
