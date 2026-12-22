// Жители: одна сетка на всех, шаг и работа оживают в шейдере.
import * as THREE from 'three';
import { ADULT_AGE, AGE_PER_YEAR, TICKS_PER_YEAR } from '../../shared/config';
import type { Act } from '../../shared/protocol';
import { RES, type Res } from '../../shared/resources';
import type { Game, Person } from '../game';
import { cargoGeometry } from './cargo';
import type { Ground } from './ground';
import { Instances, place, rand } from './instances';
import { Kit } from './kit';
import { makeDepth, makeMaterial } from './materials';

const SKIN = '#e2b48c';

function body(): THREE.BufferGeometry {
  const k = new Kit(50);
  const P = (n: number) => ({ sway: n, vary: 0 });
  // Туловище, голова
  k.cone(0.058, 0.07, 0.15, 6, 0, 0.165, 0, '#808080', { ...P(0), tint: 1 });
  k.cone(0.063, 0.063, 0.022, 6, 0, 0.175, 0, '#6b4527', P(0));
  k.blob(0.048, 0.054, 0.048, 0, 0.365, 0, SKIN, { ...P(0), rough: 0.05, detail: 1 });
  // Ноги
  for (const [s, n] of [[-1, 1], [1, 2]] as const) {
    k.box(0.044, 0.13, 0.05, s * 0.031, 0.045, 0, '#606060', { ...P(n), tint: 2 });
    k.box(0.05, 0.045, 0.08, s * 0.031, 0, 0.01, '#4a3526', P(n));
  }
  // Руки
  for (const [s, n] of [[-1, 3], [1, 4]] as const) {
    k.box(0.036, 0.1, 0.042, s * 0.083, 0.205, 0, '#909090', { ...P(n), tint: 1 });
    k.box(0.03, 0.045, 0.034, s * 0.083, 0.165, 0, SKIN, P(n));
  }
  // Инструмент в правой руке
  k.box(0.018, 0.018, 0.24, 0.083, 0.165, 0.09, '#8a6238', P(5));
  k.box(0.026, 0.09, 0.05, 0.083, 0.12, 0.2, '#a9b2bd', P(5));
  // Сарафан, шапка, платок
  k.cone(0.115, 0.058, 0.2, 8, 0, 0.012, 0, '#808080', { ...P(6), tint: 2 });
  k.cone(0.118, 0.112, 0.022, 8, 0, 0.018, 0, '#f0e6d2', P(6));
  k.cone(0.056, 0.046, 0.045, 7, 0, 0.392, -0.004, '#707070', { ...P(7), tint: 2 });
  k.cone(0.062, 0.062, 0.02, 7, 0, 0.385, -0.004, '#5b4330', P(7));
  k.blob(0.058, 0.06, 0.054, 0, 0.376, -0.012, '#909090', { ...P(8), tint: 1, rough: 0.05, detail: 1 });
  k.cone(0.03, 0.012, 0.05, 5, 0, 0.3, -0.05, '#909090', { ...P(8), tint: 1 });
  return k.build(0);
}

const SHIRTS = ['#e8e0cc', '#c9563f', '#d8a640', '#6f8fb8', '#8aa05a', '#e8e0cc', '#a8683f', '#7c6a9c'];
const LOWER = ['#5a4a3c', '#4a5568', '#6b5a42', '#3f4a3c', '#54423a'];
const SARAFAN = ['#b8402f', '#2f57a8', '#c98a2e', '#5c7f4a', '#8c3f5f', '#35707a'];
const SCARF = ['#f0e6d2', '#d9574a', '#e3b84f', '#8fb0d8', '#f0e6d2'];

const linear = (list: string[]) => list.map((c) => new THREE.Color(c));
const [shirts, lower, sarafan, scarf] = [SHIRTS, LOWER, SARAFAN, SCARF].map(linear);

/** Вид движения рук: 1 — машет инструментом, 2 — работает внаклонку, 0 — стоит. */
const JOB: Partial<Record<Act, number>> = {
  cut: 1, dig: 1, build: 1, pick: 2, plant: 2, sow: 2, reap: 2, fish: 0, hunt: 0,
};

const m4 = new THREE.Matrix4();

export class People {
  readonly group = new THREE.Group();
  private readonly crowd: Instances;
  private readonly cargo = new Map<Res, Instances>();
  private readonly loads = new Map<Res, [number, number, number, number][]>();

  constructor(private readonly game: Game, private readonly ground: Ground) {
    this.crowd = new Instances(this.group, body(), makeMaterial('person'), [
      { name: 'aInst', size: 4 }, { name: 'aCloth', size: 3 }, { name: 'aCloth2', size: 3 },
    ], { cast: true, receive: false, depth: makeDepth('person') });
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const r of RES) this.cargo.set(r, new Instances(this.group, cargoGeometry(r), mat, [], { cast: true }));
  }

  /** Рост ребёнка и взрослого. */
  static size(p: Person, tick: number): number {
    const age = ((tick - p.born) / TICKS_PER_YEAR) * AGE_PER_YEAR;
    return age >= ADULT_AGE ? 1 : 0.55 + (0.35 * Math.max(0, age)) / ADULT_AGE;
  }

  /** piles — материалы, сложенные на стройках: [x, y, z, поворот]. */
  update(piles: Map<Res, [number, number, number, number][]>) {
    const { game } = this;
    this.crowd.begin(game.people.size);
    for (const l of this.loads.values()) l.length = 0;
    for (const p of game.people.values()) {
      const m = p.now;
      if (m.in && !p.moving) continue;
      const x = p.sx + 0.5;
      const z = p.sy + 0.5;
      const y = this.ground.walkAt(x, z);
      const s = People.size(p, game.time) * 1.06;
      const job = p.moving ? 0 : (JOB[m.a] ?? 0);
      const carry = p.moving && m.c ? 2 : 0;
      const i = this.crowd.add(place(m4, x, y, z, p.heading, s));
      this.crowd.set('aInst', i, p.phase % 628.318, p.moving ? 1 : 0, job, (p.f ? 1 : 0) + carry);
      const a = p.f ? scarf[Math.floor(rand(p.id, 1) * scarf.length)] : shirts[Math.floor(rand(p.id, 1) * shirts.length)];
      const b = p.f ? sarafan[Math.floor(rand(p.id, 2) * sarafan.length)] : lower[Math.floor(rand(p.id, 2) * lower.length)];
      this.crowd.set('aCloth', i, a.r, a.g, a.b);
      this.crowd.set('aCloth2', i, b.r, b.g, b.b);
      if (carry && m.c) {
        const list = this.loads.get(m.c);
        const at: [number, number, number, number] = [x + Math.sin(p.heading) * 0.15, y + 0.2, z + Math.cos(p.heading) * 0.15, p.heading + Math.PI / 2];
        if (list) list.push(at);
        else this.loads.set(m.c, [at]);
      }
    }
    this.crowd.end();
    for (const [r, set] of this.cargo) {
      const hands = this.loads.get(r) ?? [];
      const heap = piles.get(r) ?? [];
      if (!hands.length && !heap.length && !set.mesh) continue;
      set.begin(hands.length + heap.length);
      for (const [x, y, z, ry] of hands) set.add(place(m4, x, y, z, ry, 0.62));
      for (const [x, y, z, ry] of heap) set.add(place(m4, x, y, z, ry, 0.95));
      set.end();
    }
  }
}
