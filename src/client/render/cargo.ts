// Модели ресурсов: их носят жители, складывают на стройках, из них же сделаны значки.
import type * as THREE from 'three';
import type { Res } from '../../shared/resources';
import { Kit, type V3 } from './kit';
import { C, barrel, stones } from './parts';

const PI = Math.PI;

const MAKE: Record<Res, (k: Kit) => void> = {
  wood: (k) => {
    k.log(0.4, 0.062, -0.07, 0.062, 0, 'z', C.log, '#e0bd86');
    k.log(0.4, 0.062, 0.07, 0.062, 0.015, 'z', C.logDark, '#e0bd86');
    k.log(0.4, 0.062, 0, 0.172, -0.01, 'z', C.log, '#e0bd86');
  },
  stone: (k) => {
    k.box(0.2, 0.14, 0.18, -0.09, 0, 0.02, '#a8a396', { ry: 0.2 });
    k.box(0.17, 0.13, 0.17, 0.11, 0, -0.03, '#8f8a7e', { ry: -0.3 });
    k.box(0.17, 0.12, 0.16, 0, 0.14, 0, '#bdb8aa', { ry: 0.5 });
  },
  clay: (k) => {
    k.blob(0.2, 0.13, 0.17, 0, 0.08, 0, '#bd6f45', { rough: 0.2, detail: 1, vary: 0 });
    k.blob(0.11, 0.09, 0.1, 0.08, 0.17, -0.02, '#cc7f52', { rough: 0.2 });
    k.blob(0.08, 0.06, 0.08, -0.15, 0.05, 0.12, '#a85e38', { rough: 0.2 });
  },
  coal: (k) => {
    stones(k, 0, 0, 10, 0.15, '#34333a', 0.095);
    k.blob(0.09, 0.08, 0.09, 0.02, 0.15, 0.02, '#484753', { rough: 0.5 });
  },
  ore: (k) => {
    k.blob(0.15, 0.14, 0.14, -0.05, 0.1, 0, '#8d7a70', { rough: 0.4 });
    k.blob(0.12, 0.11, 0.11, 0.12, 0.07, 0.05, '#a3512b', { rough: 0.45 });
    for (let i = 0; i < 5; i++) k.blob(0.05, 0.05, 0.05, -0.05 + Math.cos(i * 1.3) * 0.12, 0.14 + (i % 2) * 0.05, Math.sin(i * 1.3) * 0.11, '#c0652f', { rough: 0.4 });
  },
  iron: (k) => {
    const bar = (x: number, y: number, ry: number) => k.at(x, y, 0, () => {
      const a = 0.17;
      const top: V3[] = [[-a, 0.075, 0.03], [a, 0.075, 0.03], [a, 0.075, -0.03], [-a, 0.075, -0.03]];
      const low: V3[] = [[-a - 0.03, 0, 0.055], [a + 0.03, 0, 0.055], [a + 0.03, 0, -0.055], [-a - 0.03, 0, -0.055]];
      k.face(top, '#a9b6c6');
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        k.face([low[i], low[j], top[j], top[i]], '#7f8c9e', { vary: 0.1 });
      }
    }, ry);
    bar(0, 0, 0.1);
    k.at(0, 0, 0.12, () => bar(0, 0, -0.05));
    k.at(0, 0, 0.05, () => bar(0.01, 0.08, 0.35));
  },
  tools: (k) => {
    // Топор и молоток крест-накрест
    k.at(0, 0.02, 0, () => {
      k.box(0.035, 0.42, 0.035, -0.13, 0, 0, '#9a6d40', { rz: -0.62 });
      k.box(0.035, 0.42, 0.035, 0.13, 0, 0.05, '#b98a55', { rz: 0.62 });
      k.box(0.15, 0.1, 0.045, 0.155, 0.27, 0, '#8995a5', { rz: -0.62 });
      k.box(0.08, 0.17, 0.02, 0.2, 0.21, 0, '#c3ccd6', { rz: -0.62 });
      k.box(0.21, 0.09, 0.085, -0.115, 0.31, 0.05, '#69727f', { rz: 0.62 });
    });
  },
  pottery: (k) => {
    k.cone(0.07, 0.15, 0.12, 9, 0, 0, 0, '#c8764a');
    k.cone(0.15, 0.13, 0.07, 9, 0, 0.12, 0, '#f1ece0', { vary: 0 });
    k.cone(0.153, 0.142, 0.025, 9, 0, 0.14, 0, '#2f57a8', { vary: 0 });
    k.cone(0.13, 0.06, 0.09, 9, 0, 0.19, 0, '#c8764a');
    k.cone(0.06, 0.085, 0.07, 9, 0, 0.28, 0, '#d3855a');
    k.box(0.03, 0.14, 0.03, 0.15, 0.17, 0, '#b9663d', { rz: 0.35 });
    k.box(0.03, 0.14, 0.03, -0.15, 0.17, 0, '#b9663d', { rz: -0.35 });
  },
  berries: (k) => {
    k.cone(0.13, 0.17, 0.14, 9, 0, 0, 0, '#b58d4e', { vary: 0.1 });
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const r = i < 1 ? 0 : i < 5 ? 0.07 : 0.125;
      k.blob(0.05, 0.05, 0.05, Math.cos(a) * r, 0.19 - r * 0.35, Math.sin(a) * r, i % 4 === 3 ? '#8e2350' : '#d2323a', { rough: 0.05, vary: 0.12 });
    }
  },
  fish: (k) => {
    k.at(0, 0.08, 0, () => {
      k.blob(0.23, 0.095, 0.05, -0.02, 0.03, 0, '#7fa3b8', { rough: 0.02, detail: 1, vary: 0 });
      k.blob(0.19, 0.06, 0.054, -0.03, 0.0, 0, '#dfe7ea', { rough: 0.02, detail: 1, vary: 0 });
      for (const s of [1, -1]) {
        const p: V3[] = [[0.17, 0.03, 0.005 * s], [0.31, 0.14, 0.005 * s], [0.28, 0.03, 0.005 * s], [0.31, -0.07, 0.005 * s]];
        k.face(s > 0 ? p.reverse() : p, '#5f8399');
        const f: V3[] = [[-0.06, 0.11, 0.005 * s], [0.08, 0.17, 0.005 * s], [0.09, 0.09, 0.005 * s]];
        k.face(s > 0 ? f.reverse() : f, '#5f8399');
        k.blob(0.017, 0.017, 0.012, -0.17, 0.05, 0.036 * s, '#1d2a33', { rough: 0 });
      }
    });
  },
  meat: (k) => {
    k.at(0, 0.1, 0, () => {
      k.blob(0.17, 0.13, 0.12, -0.05, 0.03, 0, '#b5563c', { rough: 0.08, detail: 1, vary: 0, rz: 0.4 });
      k.blob(0.09, 0.09, 0.09, 0.08, 0.1, 0, '#c96a4b', { rough: 0.08 });
      k.box(0.16, 0.05, 0.05, 0.18, 0.14, 0, '#f2ead8', { rz: 0.6 });
      k.blob(0.045, 0.045, 0.045, 0.23, 0.24, 0, '#f2ead8', { rough: 0.1 });
      k.blob(0.045, 0.045, 0.045, 0.28, 0.18, 0, '#f2ead8', { rough: 0.1 });
    });
  },
  turnip: (k) => {
    k.blob(0.16, 0.135, 0.16, 0, 0.13, 0, '#ecc75a', { rough: 0.04, detail: 1, vary: 0 });
    k.cone(0.03, 0, 0.09, 5, 0, 0.01, 0, '#ecc75a', { rx: PI });
    k.cone(0.13, 0.06, 0.05, 9, 0, 0.21, 0, '#a8568a', { vary: 0 });
    for (let i = 0; i < 5; i++) k.box(0.07, 0.19, 0.02, Math.sin(i * 1.26) * 0.02, 0.24, Math.cos(i * 1.26) * 0.02, i % 2 ? '#6d9a3f' : '#82b04c', { ry: i * 1.26, rx: 0.45 });
  },
  wheat: (k) => {
    for (let i = 0; i < 15; i++) {
      const a = i * 2.4;
      const r = 0.035 * Math.sqrt(i);
      const lean = r * 1.6;
      k.box(0.016, 0.25, 0.016, Math.cos(a) * r * 0.75, 0, Math.sin(a) * r * 0.75, '#c79a3c', { rx: Math.sin(a) * lean, rz: -Math.cos(a) * lean });
      k.blob(0.026, 0.062, 0.026, Math.cos(a) * r * 1.55, 0.3 - r * 0.2, Math.sin(a) * r * 1.55, '#e9bf4f', { rough: 0.15, vary: 0.2, rx: Math.sin(a) * lean, rz: -Math.cos(a) * lean });
    }
    k.cone(0.115, 0.105, 0.05, 8, 0, 0.11, 0, '#a8443a');
  },
  flour: (k) => {
    k.blob(0.16, 0.15, 0.14, 0, 0.13, 0, '#dccfae', { rough: 0.1, detail: 1, vary: 0 });
    k.cone(0.13, 0.15, 0.07, 9, 0, 0.21, 0, '#cbbb93');
    k.blob(0.12, 0.07, 0.12, 0, 0.27, 0, '#ffffff', { rough: 0.12, detail: 1, vary: 0 });
  },
  bread: (k) => {
    k.blob(0.2, 0.13, 0.15, 0, 0.1, 0, '#c4803a', { rough: 0.04, detail: 1, vary: 0 });
    for (let i = -1; i <= 1; i++) k.box(0.028, 0.03, 0.17, i * 0.09, 0.205 - Math.abs(i) * 0.022, 0, '#f0d49b', { ry: 0.4 });
  },
  ale: (k) => {
    k.cone(0.125, 0.135, 0.25, 10, 0, 0, 0, '#b07b45', { vary: 0 });
    k.cone(0.138, 0.138, 0.028, 10, 0, 0.04, 0, '#6b7079', { vary: 0 });
    k.cone(0.143, 0.143, 0.028, 10, 0, 0.18, 0, '#6b7079', { vary: 0 });
    k.box(0.04, 0.17, 0.045, 0.2, 0.05, 0, '#8d5f34');
    k.box(0.1, 0.035, 0.045, 0.16, 0.2, 0, '#8d5f34');
    k.box(0.1, 0.035, 0.045, 0.16, 0.04, 0, '#8d5f34');
    for (let i = 0; i < 6; i++) k.blob(0.07, 0.055, 0.07, Math.cos(i * 1.05) * 0.075, 0.27, Math.sin(i * 1.05) * 0.075, '#fff8e6', { rough: 0.1, vary: 0 });
    k.blob(0.075, 0.06, 0.075, 0, 0.3, 0, '#fff8e6', { rough: 0.1, vary: 0 });
  },
};

const cache = new Map<string, THREE.BufferGeometry>();

export function cargoGeometry(r: Res): THREE.BufferGeometry {
  let g = cache.get(r);
  if (!g) {
    const k = new Kit(r.length * 31 + r.charCodeAt(0));
    MAKE[r](k);
    cache.set(r, (g = k.build(0.15)));
  }
  return g;
}

/** Стопка монет: значок казны. */
export function coinGeometry(): THREE.BufferGeometry {
  const k = new Kit(77);
  for (let i = 0; i < 4; i++) k.cone(0.12, 0.12, 0.045, 12, -0.07 + (i % 2) * 0.015, i * 0.048, 0, i % 2 ? '#e0ab35' : '#f0c04a', { vary: 0 });
  for (let i = 0; i < 2; i++) k.cone(0.12, 0.12, 0.045, 12, 0.14, i * 0.048, 0.08, i % 2 ? '#f0c04a' : '#e0ab35', { vary: 0 });
  k.cone(0.12, 0.12, 0.04, 12, 0.1, 0.13, -0.02, '#f6cd5e', { rx: 1.25, vary: 0 });
  return k.build(0.1);
}

export { barrel };
