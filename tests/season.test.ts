// Сезонный вид: кривые осени/зимы и формула инея.
import { describe, expect, it } from 'vitest';
import { frostOf, seasonLook } from '../src/client/render/view';

describe('сезонный вид', () => {
  it('листопад: ноль летом, пик в середине осени, затихает к зиме', () => {
    expect(seasonLook(0.35).fall).toBe(0);
    expect(seasonLook(0.62).fall).toBeGreaterThan(0.9);
    expect(seasonLook(0.85).fall).toBeLessThan(0.05);
    expect(seasonLook(0.62).autumn).toBeGreaterThan(0.9);
  });

  it('лето: ливни возможны в середине года, когда гроза уместна', () => {
    expect(seasonLook(0.1).summer).toBe(0);
    expect(seasonLook(0.4).summer).toBeGreaterThan(0.9);
    expect(seasonLook(0.8).summer).toBe(0);
  });

  it('снег: нет в начале года, глубокий к концу', () => {
    expect(seasonLook(0.1).snow).toBe(0);
    expect(seasonLook(0.85).snow).toBeGreaterThan(0.8);
  });
});

describe('иней', () => {
  it('серебрится при лёгком морозе без снега, тает в тепле и прячется под снегом', () => {
    expect(frostOf(15, 0)).toBe(0);
    expect(frostOf(6, 0)).toBe(0);
    expect(frostOf(0, 0)).toBe(0.5);
    expect(frostOf(-3, 0)).toBe(1);
    expect(frostOf(-3, 1)).toBeLessThan(0.2);
  });
});
