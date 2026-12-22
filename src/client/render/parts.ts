// Детали построек: срубы, крыши, окна, двери, утварь.
import type { Kit, V3 } from './kit';

export const C = {
  log: '#a47a4c', logDark: '#7b5838', logPale: '#b99364', logGrey: '#8c806c',
  plank: '#b08a5c', plankDark: '#775a3e', trim: '#d6bf94', white: '#f0ebdd',
  thatch: '#c7ad68', thatchDark: '#a68c50',
  tes: '#8f6a45', shingle: '#8a5a3d', red: '#a4513e', green: '#5d7f55', slate: '#5b6b80',
  stone: '#a09a8e', stoneDark: '#7f7a70', stonePale: '#bcb6a8',
  clay: '#b9704a', brick: '#a5573f', soil: '#6d4c33', soilPale: '#84603f',
  pane: '#3f4b55', door: '#6a4527', iron: '#50545c', cloth: '#e9dfc8', coal: '#2c2b2e', ore: '#94573a',
  blue: '#3f64ad', leaf: '#6f9a45',
} as const;

const PI = Math.PI;

export interface CabinOpt {
  w: number;
  d: number;
  h: number;
  y?: number;
  color?: string;
  base?: 'pads' | 'stone' | 'none';
  r?: number;
}

/** Сруб из венцов с выпусками на углах. */
export function cabin(k: Kit, o: CabinOpt) {
  const { w, d, h } = o;
  const y = o.y ?? 0.08;
  const r = o.r ?? 0.052;
  const color = o.color ?? C.log;
  if (o.base === 'stone') k.box(w + 0.14, y + 0.3, d + 0.14, 0, -0.3, 0, C.stone, { vary: 0.1 });
  else if (o.base !== 'none') {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.16, y + 0.32, 0.16, (sx * w) / 2, -0.3, (sz * d) / 2, C.stoneDark);
  }
  k.box(w - 0.02, h, d - 0.02, 0, y, 0, '#5d4128');
  const n = Math.max(2, Math.round(h / (r * 1.8)));
  const step = h / n;
  for (let i = 0; i < n; i++) {
    const yy = y + step * (i + 0.5);
    // Верхние венцы без выпусков, иначе торцы пробивают скаты
    const out = i >= n - 2 ? 0.02 : 0.2;
    for (const s of [-1, 1]) {
      k.log(w + out, r, 0, yy, (s * d) / 2, 'x', color);
      if (i < n - 1) k.log(d + out, r, (s * w) / 2, yy + step / 2, 0, 'z', color);
    }
  }
}

/** Дощатая стена. */
export function planks(k: Kit, w: number, h: number, d: number, x: number, y: number, z: number, color: string = C.plank) {
  k.box(w, h, d, x, y, z, color);
  const n = Math.round(w / 0.16);
  for (let i = 0; i <= n; i++) {
    const px = x - w / 2 + (w * i) / n;
    for (const s of [-1, 1]) k.box(0.025, h, 0.02, px, y, z + (s * d) / 2, C.plankDark);
  }
  const m = Math.round(d / 0.16);
  for (let i = 0; i <= m; i++) {
    const pz = z - d / 2 + (d * i) / m;
    for (const s of [-1, 1]) k.box(0.02, h, 0.025, x + (s * w) / 2, y, pz, C.plankDark);
  }
}

export type RoofStyle = 'thatch' | 'plank' | 'shingle';

export interface RoofOpt {
  w: number;
  d: number;
  h: number;
  y: number;
  over?: number;
  style?: RoofStyle;
  color?: string;
  /** Конёк вдоль z: фронтон смотрит на улицу. */
  front?: boolean;
  horse?: boolean;
  gable?: string;
  boards?: string;
}

/** Двускатная крыша с фронтонами. */
export function roof(k: Kit, o: RoofOpt) {
  if (o.front) {
    k.at(0, 0, 0, () => roof(k, { ...o, w: o.d, d: o.w, front: false }), PI / 2);
    return;
  }
  const { w, d, h, y } = o;
  const over = o.over ?? 0.16;
  const style = o.style ?? 'plank';
  const L = w / 2 + over;
  const Z = d / 2 + over;
  const top = y + h;
  const drop = (h * Z) / (d / 2);
  const color = o.color ?? { thatch: C.thatch, plank: C.tes, shingle: C.shingle }[style];
  const at = (u: number, v: number, s: number, lift = 0): V3 => [u, top - drop * v + lift, s * Z * v];

  // Фронтоны из тёса
  for (const s of [-1, 1]) {
    const x = (s * w) / 2;
    const gc = o.gable ?? C.plank;
    const rows = 3;
    for (let j = 0; j < rows; j++) {
      const a = j / rows;
      const b = (j + 1) / rows;
      const za = (d / 2) * (1 - a);
      const zb = (d / 2) * (1 - b);
      const pts: V3[] = [[x, y + h * a, s * za], [x, y + h * a, -s * za], [x, y + h * b, -s * zb], [x, y + h * b, s * zb]];
      k.face(pts, gc, { vary: 0.18 });
    }
  }

  for (const s of [-1, 1]) {
    if (style === 'plank') {
      const n = Math.max(5, Math.round((2 * L) / 0.14));
      for (let i = 0; i < n; i++) {
        const a = -L + (2 * L * i) / n;
        const b = -L + (2 * L * (i + 1)) / n;
        const e = 1 + (k.rng.next() - 0.5) * 0.07;
        const lift = (i % 2) * 0.012;
        k.slab(at(a, 0, s, lift), at(b, 0, s, lift), at(b, e, s, lift), at(a, e, s, lift), 0.035, color, { vary: 0.2 });
      }
    } else if (style === 'thatch') {
      const n = Math.max(4, Math.round((2 * L) / 0.26));
      for (let j = 0; j < 3; j++) {
        const lift = 0.035 + (2 - j) * 0.04;
        for (let i = 0; i < n; i++) {
          const a = -L + (2 * L * i) / n;
          const b = -L + (2 * L * (i + 1)) / n;
          const e = (j + 1) / 3 + (k.rng.next() - 0.5) * 0.07;
          const v0 = j ? j / 3 - 0.12 : 0;
          k.slab(at(a, v0, s, lift), at(b, v0, s, lift), at(b, e, s, lift), at(a, e, s, lift), 0.075, j % 2 ? C.thatchDark : color, { vary: 0.16 });
        }
      }
    } else {
      k.slab(at(-L, 0, s, -0.02), at(L, 0, s, -0.02), at(L, 1, s, -0.02), at(-L, 1, s, -0.02), 0.03, C.plankDark);
      const rows = Math.max(4, Math.round(Math.hypot(drop, Z) / 0.15));
      const n = Math.max(5, Math.round((2 * L) / 0.17));
      for (let j = 0; j < rows; j++) {
        const v0 = j / rows;
        const v1 = (j + 1) / rows + 0.02;
        for (let i = 0; i < n; i++) {
          const shift = j % 2 ? 0.5 : 0;
          const a = Math.max(-L, -L + (2 * L * (i - shift)) / n);
          const b = Math.min(L, -L + (2 * L * (i + 1 - shift)) / n);
          const pts: V3[] = [at(a, v0, s, 0.005), at(a, v1, s, 0.045), at(b, v1, s, 0.045), at(b, v0, s, 0.005)];
          k.face(s > 0 ? pts : pts.reverse(), color, { vary: 0.26 });
          const edge: V3[] = [at(a, v1, s, 0.045), at(a, v1, s, 0), at(b, v1, s, 0), at(b, v1, s, 0.045)];
          k.face(s > 0 ? edge : edge.reverse(), C.plankDark);
        }
      }
    }
    // Причелины по краям
    if (style !== 'thatch') {
      const bc = o.boards ?? C.trim;
      for (const e of [-1, 1]) {
        const x0 = e * L;
        const x1 = e * (L + 0.045);
        k.slab(at(x0, 0, s, 0.05), at(x1, 0, s, 0.05), at(x1, 1.03, s, 0.05), at(x0, 1.03, s, 0.05), 0.1, bc, { vary: 0.06 });
      }
    }
  }
  if (style === 'thatch') {
    k.log(2 * L + 0.06, 0.055, 0, top + 0.1, 0, 'x', C.logDark);
    for (let i = 0; i < 4; i++) {
      const x = -L + 0.2 + ((2 * L - 0.4) * i) / 3;
      for (const s of [-1, 1]) k.box(0.035, 0.34, 0.035, x, top + 0.15, 0, C.logDark, { rx: s * 2.25 });
    }
  } else {
    k.log(2 * L + 0.16, 0.05, 0, top + 0.05, 0, 'x', C.plankDark);
  }
  if (o.horse) {
    for (const e of [-1, 1]) {
      const x = e * (L + 0.1);
      k.box(0.07, 0.2, 0.06, x, top + 0.04, 0, o.boards ?? C.trim, { rz: -e * 0.35 });
      k.box(0.14, 0.07, 0.055, x + e * 0.09, top + 0.19, 0, o.boards ?? C.trim, { rz: -e * 0.3 });
    }
  }
}

/** Шатёр: многогранная островерхая крыша с карнизом. */
export function tent(k: Kit, r: number, h: number, sides: number, x: number, y: number, z: number, color: string = C.shingle) {
  const rows = Math.max(4, Math.round(h / 0.17));
  for (let j = 0; j < rows; j++) {
    const a = 1 - j / rows;
    const b = 1 - (j + 1) / rows;
    k.cone(r * a, r * b * 1.0, h / rows + 0.002, sides, x, y + (h * j) / rows, z, color, { vary: 0.22 });
    k.cone(r * a + 0.02, r * a, 0.03, sides, x, y + (h * j) / rows - 0.012, z, C.plankDark, { vary: 0.1 });
  }
}

export interface WinOpt {
  w?: number;
  h?: number;
  frame?: string;
  shutter?: string;
  crown?: boolean;
}

/** Окно с наличником. ry — куда смотрит. */
export function win(k: Kit, x: number, y: number, z: number, ry = 0, o: WinOpt = {}) {
  const w = o.w ?? 0.17;
  const h = o.h ?? 0.2;
  const f = o.frame ?? C.white;
  k.at(x, y, z, () => {
    k.box(w + 0.08, h + 0.08, 0.05, 0, -0.04, 0, f);
    k.box(w, h, 0.03, 0, 0, 0.022, C.pane, { glow: 1, vary: 0 });
    k.box(0.022, h, 0.03, 0, 0, 0.03, f, { vary: 0 });
    k.box(w, 0.022, 0.03, 0, h * 0.55, 0.03, f, { vary: 0 });
    if (o.crown) {
      k.face([[-w / 2 - 0.06, h + 0.04, 0.035], [w / 2 + 0.06, h + 0.04, 0.035], [0, h + 0.15, 0.035]], f);
      k.box(w + 0.12, 0.03, 0.07, 0, h + 0.03, 0, f);
    }
    if (o.shutter) for (const s of [-1, 1]) k.box(0.085, h + 0.03, 0.025, s * (w / 2 + 0.085), -0.015, 0.02, o.shutter, { ry: -s * 0.25 });
  }, ry);
}

export function door(k: Kit, x: number, y: number, z: number, ry = 0, o: { w?: number; h?: number; frame?: string; color?: string } = {}) {
  const w = o.w ?? 0.24;
  const h = o.h ?? 0.44;
  k.at(x, y, z, () => {
    k.box(w + 0.09, h + 0.06, 0.06, 0, 0, 0, o.frame ?? C.trim);
    k.box(w, h, 0.05, 0, 0, 0.02, o.color ?? C.door);
    for (const yy of [0.12, h - 0.1]) k.box(w * 0.8, 0.03, 0.02, 0, yy, 0.05, C.iron, { vary: 0 });
    k.box(0.03, 0.05, 0.03, w * 0.33, h * 0.48, 0.05, C.iron, { vary: 0 });
  }, ry);
}

/** Крыльцо с навесом на столбах. */
export function porch(k: Kit, x: number, z: number, o: { w?: number; d?: number; y?: number; h?: number; style?: RoofStyle; color?: string; post?: string } = {}) {
  const w = o.w ?? 0.5;
  const d = o.d ?? 0.34;
  const y = o.y ?? 0.1;
  const h = o.h ?? 0.52;
  k.at(x, 0, z, () => {
    k.box(w, y + 0.2, d, 0, -0.2, d / 2, C.plank);
    k.box(w * 0.7, y / 2 + 0.2, 0.14, 0, -0.2, d + 0.06, C.plankDark);
    for (const s of [-1, 1]) {
      k.box(0.05, h, 0.05, s * (w / 2 - 0.04), y, d - 0.05, o.post ?? C.logPale);
      k.box(0.03, 0.03, d - 0.08, s * (w / 2 - 0.04), y + 0.2, d / 2, o.post ?? C.logPale);
    }
    k.at(0, 0, d / 2, () => roof(k, { w, d: d + 0.02, h: 0.2, y: y + h, over: 0.07, style: o.style ?? 'plank', color: o.color, front: true, boards: C.trim }));
  });
}

export function chimney(k: Kit, x: number, z: number, y0: number, y1: number, color: string = C.brick, r = 0.1): V3 {
  k.box(r * 2, y1 - y0, r * 2, x, y0, z, color, { vary: 0.1 });
  k.box(r * 2 + 0.06, 0.05, r * 2 + 0.06, x, y1 - 0.04, z, C.stonePale);
  k.box(r * 1.2, 0.02, r * 1.2, x, y1 + 0.01, z, '#2a2523', { vary: 0 });
  return [x, y1 + 0.05, z];
}

export function barrel(k: Kit, x: number, z: number, y = 0, s = 1, lying = false) {
  const p = lying ? { rx: PI / 2 } : {};
  const r = 0.085 * s;
  const h = 0.21 * s;
  const yy = lying ? y + r : y;
  const zz = lying ? z - h / 2 : z;
  k.cone(r * 0.86, r, h / 2, 8, x, yy, zz, C.logPale, p);
  if (lying) k.cone(r, r * 0.86, h / 2, 8, x, yy, zz + h / 2, C.logPale, p);
  else k.cone(r, r * 0.86, h / 2, 8, x, yy + h / 2, zz, C.logPale, p);
  for (const f of [0.18, 0.76]) {
    if (lying) k.cone(r * 1.04, r * 1.04, 0.022 * s, 8, x, yy, zz + h * f, C.iron, p);
    else k.cone(r * 1.04, r * 1.04, 0.022 * s, 8, x, yy + h * f, zz, C.iron, p);
  }
}

export function crate(k: Kit, x: number, z: number, y = 0, s = 0.19, ry = 0) {
  k.box(s, s, s, x, y, z, C.plank, { ry });
  k.at(x, y, z, () => {
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.028, s + 0.01, 0.028, (a * s) / 2, 0, (b * s) / 2, C.plankDark);
    k.box(s + 0.02, 0.028, s + 0.02, 0, s - 0.02, 0, C.plankDark);
  }, ry);
}

export const sack = (k: Kit, x: number, z: number, y = 0, s = 1, color = '#cdb88b') => {
  k.blob(0.09 * s, 0.1 * s, 0.08 * s, x, y + 0.08 * s, z, color, { rough: 0.2, ry: x * 9 });
  k.cone(0.035 * s, 0.02 * s, 0.05 * s, 5, x, y + 0.15 * s, z, color);
};

/** Корзина с горкой содержимого. */
export function basket(k: Kit, x: number, z: number, fill: string, y = 0, s = 1) {
  k.cone(0.075 * s, 0.1 * s, 0.11 * s, 8, x, y, z, '#b58d4e', { vary: 0.14 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 5) * PI * 2;
    const r = i === 5 ? 0 : 0.052 * s;
    k.blob(0.034 * s, 0.034 * s, 0.034 * s, x + Math.cos(a) * r, y + (i === 5 ? 0.145 : 0.115) * s, z + Math.sin(a) * r, fill, { rough: 0.1, vary: 0.3 });
  }
}

/** Поленница: штабель брёвен вдоль оси z. */
export function logPile(k: Kit, x: number, z: number, rows: number, len: number, r = 0.06, color: string = C.log) {
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < rows - j; i++) {
      k.log(len * (0.94 + k.rng.next() * 0.1), r, x + (i - (rows - j - 1) / 2) * r * 1.9, r + j * r * 1.66, z, 'z', color);
    }
  }
}

export function stones(k: Kit, x: number, z: number, n: number, spread: number, color: string, size = 0.09) {
  for (let i = 0; i < n; i++) {
    const a = k.rng.next() * PI * 2;
    const d = Math.sqrt(k.rng.next()) * spread;
    const s = size * (0.6 + k.rng.next() * 0.8);
    k.blob(s, s * 0.75, s, x + Math.cos(a) * d, s * 0.45 + (spread - d) * 0.35, z + Math.sin(a) * d, color, { rough: 0.4, vary: 0.25, ry: a });
  }
}

/** Частокол или штакетник вдоль отрезка. */
export function fence(k: Kit, x0: number, z0: number, x1: number, z1: number, o: { h?: number; step?: number; color?: string } = {}) {
  const h = o.h ?? 0.2;
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.round(len / (o.step ?? 0.12)));
  const ry = Math.atan2(z0 - z1, x1 - x0);
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    k.box(0.045, h * (0.92 + k.rng.next() * 0.16) + 0.1, 0.025, x0 + (x1 - x0) * f, -0.1, z0 + (z1 - z0) * f, o.color ?? C.logPale, { ry, vary: 0.2 });
  }
  for (const y of [h * 0.3, h * 0.72]) k.box(len, 0.028, 0.02, (x0 + x1) / 2, y, (z0 + z1) / 2, C.plankDark, { ry });
}

/** Полотнище навеса с чередующимися полосами. tint — в цвет города. */
export function awning(k: Kit, w: number, d: number, x: number, y: number, z: number, slope: number, tint: boolean, color: string = C.cloth) {
  const n = Math.max(4, Math.round(w / 0.14));
  for (let i = 0; i < n; i++) {
    const a = x - w / 2 + (w * i) / n;
    const b = x - w / 2 + (w * (i + 1)) / n;
    const odd = i % 2 === 1;
    const c = odd ? (tint ? '#808080' : color) : C.cloth;
    k.slab([a, y, z - d / 2], [b, y, z - d / 2], [b, y - slope, z + d / 2], [a, y - slope, z + d / 2], 0.02, c, { tint: odd && tint ? 1 : 0, vary: 0.05 });
    k.box((w / n) * 0.96, 0.07, 0.015, (a + b) / 2, y - slope - 0.07, z + d / 2, c, { tint: odd && tint ? 1 : 0, vary: 0.05 });
  }
}

/** Флаг на древке в цвет города. */
export function flag(k: Kit, x: number, z: number, y: number, h: number, s = 1) {
  k.box(0.035 * s, h, 0.035 * s, x, y, z, C.logPale);
  k.cone(0.04 * s, 0, 0.09 * s, 4, x, y + h, z, '#d6a83a');
  const t = y + h - 0.03;
  const a: V3 = [x, t, z];
  k.face([[x, t - 0.22 * s, z], [x + 0.2 * s, t - 0.2 * s, z + 0.03], [x + 0.2 * s, t - 0.02 * s, z + 0.03], a], '#808080', { tint: 1 });
  k.face([a, [x + 0.2 * s, t - 0.02 * s, z + 0.03], [x + 0.2 * s, t - 0.2 * s, z + 0.03], [x, t - 0.22 * s, z]], '#707070', { tint: 1 });
  k.face([[x + 0.2 * s, t - 0.2 * s, z + 0.03], [x + 0.38 * s, t - 0.11 * s, z - 0.02], [x + 0.2 * s, t - 0.02 * s, z + 0.03]], '#8a8a8a', { tint: 1 });
  k.face([[x + 0.2 * s, t - 0.02 * s, z + 0.03], [x + 0.38 * s, t - 0.11 * s, z - 0.02], [x + 0.2 * s, t - 0.2 * s, z + 0.03]], '#707070', { tint: 1 });
}

export function bench(k: Kit, x: number, z: number, ry = 0, len = 0.42) {
  k.at(x, 0, z, () => {
    k.box(len, 0.03, 0.11, 0, 0.1, 0, C.plank);
    for (const s of [-1, 1]) k.box(0.04, 0.12, 0.09, s * (len / 2 - 0.06), -0.02, 0, C.plankDark);
  }, ry);
}

export function table(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, () => {
    k.box(0.44, 0.035, 0.22, 0, 0.18, 0, C.plank);
    for (const s of [-1, 1]) k.box(0.05, 0.2, 0.16, s * 0.15, -0.02, 0, C.plankDark);
    bench(k, 0, 0.2);
    bench(k, 0, -0.2);
    k.cone(0.026, 0.022, 0.05, 6, 0.09, 0.215, 0.03, '#d2a14d');
    k.cone(0.026, 0.022, 0.05, 6, -0.11, 0.215, -0.04, '#d2a14d');
  }, ry);
}

/** Телега с дышлом. */
export function wagon(k: Kit, x: number, z: number, ry: number, cover: boolean) {
  k.at(x, 0, z, () => {
    k.box(0.68, 0.05, 0.36, 0, 0.17, 0, C.plank);
    for (const s of [-1, 1]) {
      k.box(0.68, 0.13, 0.03, 0, 0.21, s * 0.17, C.plankDark);
      for (const a of [-1, 1]) {
        k.cone(0.13, 0.13, 0.035, 8, a * 0.21, 0.13, s * 0.21 - 0.017, C.logDark, { rx: PI / 2 });
        k.cone(0.04, 0.04, 0.05, 6, a * 0.21, 0.13, s * 0.21 - 0.025, C.iron, { rx: PI / 2 });
      }
    }
    k.box(0.5, 0.03, 0.03, 0.56, 0.16, 0, C.logDark, { rz: -0.15 });
    if (cover) {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * PI;
        const a1 = ((i + 1) / n) * PI;
        const p = (a: number, xx: number): V3 => [xx, 0.32 + Math.sin(a) * 0.24, -Math.cos(a) * 0.19];
        k.face([p(a0, -0.33), p(a1, -0.33), p(a1, 0.33), p(a0, 0.33)].reverse() as V3[], C.cloth, { vary: 0.08 });
        k.face([p(a0, -0.33), p(a1, -0.33), p(a1, 0.33), p(a0, 0.33)] as V3[], '#a89c84');
      }
    } else {
      sack(k, -0.15, 0.03, 0.2);
      sack(k, 0.06, -0.04, 0.2, 1.1);
      crate(k, 0.22, 0.05, 0.21, 0.15, 0.3);
    }
  }, ry);
}

/** Колодец с двускатным навесом. */
export function well(k: Kit, x: number, z: number) {
  k.at(x, 0, z, () => {
    k.cone(0.2, 0.19, 0.2, 8, 0, 0, 0, C.stone, { vary: 0.2 });
    k.cone(0.14, 0.14, 0.01, 8, 0, 0.2, 0, '#22363f', { vary: 0 });
    for (const s of [-1, 1]) k.box(0.045, 0.52, 0.045, s * 0.19, 0, 0, C.logPale);
    k.log(0.42, 0.028, 0, 0.42, 0, 'x', C.logDark);
    roof(k, { w: 0.42, d: 0.34, h: 0.14, y: 0.5, over: 0.05 });
    k.cone(0.04, 0.05, 0.07, 6, 0.04, 0.2, 0.12, C.logPale);
  });
}
