import { describe, expect, it } from 'vitest';
import { Obj } from '../src/shared/buildings';
import { placementError, roadError } from '../src/shared/placement';
import { Terrain, generateMap, isLand } from '../src/shared/worldgen';
import { load, save } from '../src/sim/save';
import { World, settle } from './bot';

describe('генерация карты', () => {
  it('одинаковый сид даёт одинаковую карту, разный — разную', () => {
    const a = generateMap('дубрава');
    const b = generateMap('дубрава');
    const c = generateMap('пустошь');
    expect(a.height).toEqual(b.height);
    expect(a.obj).toEqual(b.obj);
    expect(a.province).toEqual(b.province);
    expect(a.height).not.toEqual(c.height);
  });

  it('на любой карте есть место для города и все залежи', () => {
    for (let k = 0; k < 25; k++) {
      const w = new World(`сид-${k}`);
      expect(w.map.starts.length, `сид-${k}`).toBeGreaterThanOrEqual(2);
      const land = w.map.terrain.filter(isLand).length / w.map.terrain.length;
      expect(land, `суша сид-${k}`).toBeGreaterThan(0.3);
      for (const o of [Obj.stone, Obj.clay, Obj.ore, Obj.coal, Obj.bush]) {
        expect(w.map.obj.includes(o), `залежь ${o}, сид-${k}`).toBe(true);
      }
      expect(() => settle(w)).not.toThrow();
    }
  });

  it('край карты — всегда вода', () => {
    const m = generateMap('берег');
    for (let i = 0; i < m.size; i++) {
      for (const t of [i, (m.size - 1) * m.size + i, i * m.size, i * m.size + m.size - 1]) {
        expect(m.terrain[t]).toBeLessThanOrEqual(Terrain.shallow);
      }
    }
  });
});

describe('размещение', () => {
  it('нельзя строить на воде, в горах, на чужой земле и поверх зданий', () => {
    const w = new World('правила');
    const t = settle(w);
    const at = (type: number) => w.map.terrain.indexOf(type);
    const xy = (i: number): [number, number] => [i % w.map.size, Math.floor(i / w.map.size)];
    expect(placementError(w, 'house', ...xy(w.map.terrain.lastIndexOf(Terrain.shallow) - 5), 0, t.id)).toBeTruthy();
    expect(placementError(w, 'house', ...xy(at(Terrain.rock)), 0, t.id)).toBeTruthy();
    const hall = w.buildings.get(t.hall)!;
    expect(placementError(w, 'house', hall.x, hall.y, 0, t.id)).toBe('Место занято');
    const foreign = w.map.provinces.find((p) => w.provOwner[p.id] === 0 && isLand(w.map.terrain[p.y * w.map.size + p.x]))!;
    expect(roadError(w, foreign.y * w.map.size + foreign.x, t.id)).toBeTruthy();
  });
});

describe('карты разного размера', () => {
  it('маленькая и большая: свой размер, провинции и вода по краю', () => {
    for (const n of [72, 216]) {
      const m = generateMap(`размер-${n}`, n);
      expect(m.size).toBe(n);
      expect(m.height).toHaveLength((n + 1) * (n + 1));
      expect(m.provinces.length).toBeGreaterThan(4);
      expect(m.provinces.length).toBeLessThanOrEqual((n / 24) * (n / 24));
      expect(m.starts.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < n; i++) {
        expect(m.terrain[i], `край ${n}`).toBeLessThanOrEqual(Terrain.shallow);
      }
    }
  });

  it('на маленькой карте симуляция живёт, а за краем не строят', () => {
    const w = new World('малая', { size: 72 });
    expect(w.map.size).toBe(72);
    expect(w.map.provS).toBe(24);
    expect(() => settle(w)).not.toThrow();
    expect(placementError(w, 'townhall', 72, 4, 0, 0)).toBe('За краем карты');
    expect(placementError(w, 'townhall', 4, 4, 0, 0)).not.toBe('За краем карты');
  });

  it('сохранение помнит размер карты и клетку провинций', () => {
    const w = new World('большая', { size: 216 });
    const d = save(w);
    expect(d.size).toBe(216);
    expect(d.provS).toBe(24);
    const back = load(d);
    expect(back.map.size).toBe(216);
    expect(back.map.provS).toBe(24);
    expect(back.map.provinces.length).toBe(w.map.provinces.length);
    expect(back.tick).toBe(w.tick);
  });

  it('старое сохранение без полей размера грузится как средняя карта со старыми провинциями', () => {
    const w = new World('обычная');
    expect(w.map.size).toBe(144);
    const old = { ...save(w), v: 1, size: undefined, provS: undefined };
    const back = load(old);
    expect(back.map.size).toBe(144);
    expect(back.map.provS).toBe(12);
    // Старая клетка 12 даёт больше провинций, чем новая 24
    expect(back.map.provinces.length).toBeGreaterThan(w.map.provinces.length);
  });
});
