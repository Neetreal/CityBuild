// Детерминированные случайные числа и шум.
// Только + - * / и Math.floor/sqrt: результат одинаков в любом браузере и в Node.

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Генератор mulberry32. Состояние — одно число, поэтому легко сохраняется. */
export class Rng {
  state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** Целое от 0 до n-1. */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  range(a: number, b: number): number {
    return a + this.next() * (b - a);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(a: readonly T[]): T {
    return a[this.int(a.length)];
  }
}

const G = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
];

/** Градиентный шум, значения примерно от -1 до 1. */
export class Noise {
  private p = new Uint8Array(512);
  constructor(seed: number) {
    const r = new Rng(seed);
    const a = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = r.int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    for (let i = 0; i < 512; i++) this.p[i] = a[i & 255];
  }
  at(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const g = (h: number, dx: number, dy: number) => G[h & 7][0] * dx + G[h & 7][1] * dy;
    const { p } = this;
    const a = g(p[p[X] + Y], xf, yf);
    const b = g(p[p[X + 1] + Y], xf - 1, yf);
    const c = g(p[p[X] + Y + 1], xf, yf - 1);
    const d = g(p[p[X + 1] + Y + 1], xf - 1, yf - 1);
    const top = a + (b - a) * u;
    const bot = c + (d - c) * u;
    return (top + (bot - top) * v) * 1.5;
  }
  fbm(x: number, y: number, oct: number): number {
    let s = 0;
    let amp = 1;
    let f = 1;
    let n = 0;
    for (let i = 0; i < oct; i++) {
      s += this.at(x * f + i * 17.3, y * f - i * 9.7) * amp;
      n += amp;
      amp *= 0.5;
      f *= 2;
    }
    return s / n;
  }
}
