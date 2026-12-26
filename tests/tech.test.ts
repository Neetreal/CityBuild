// Дерево технологий: ветки по направлениям, счётчики эпох и техов не меняются.
import { describe, expect, it } from 'vitest';
import { BRANCHES, ERAS, TECH, TECHS, canResearch, eraOf } from '../src/shared/tech';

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

  it('счётчики не изменились: 16 техов, 3 эпохи, в них 5 / 6 / 5', () => {
    expect(TECHS).toHaveLength(16);
    expect(ERAS).toHaveLength(3);
    expect([0, 1, 2].map((e) => TECHS.filter((id) => TECH[id].era === e).length)).toEqual([5, 6, 5]);
    expect(ERAS.map((e) => e.need)).toEqual([0, 3, 4]);
  });

  it('зависимости tech.needs всегда из прошлых эпох — дерево не петляет', () => {
    for (const id of TECHS) {
      for (const n of TECH[id].needs) expect(TECH[n].era, `${id} ← ${n}`).toBeLessThan(TECH[id].era);
    }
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
