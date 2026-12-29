// Модели зданий. Деревянный город: срубы, тёс, шатры. Дверь смотрит на +z.
import type * as THREE from 'three';
import { BUILDINGS, type Kind } from '../../shared/buildings';
import { Kit, type V3 } from './kit';
import {
  C, awning, barrel, basket, bench, cabin, chimney, crate, door, fence, flag, logPile, planks, porch, roof, sack, stones,
  table, tent, wagon, well, win,
} from './parts';

export interface Model {
  geo: THREE.BufferGeometry;
  /** Высота: до неё растёт стройка. */
  height: number;
  smoke: V3[];
  /** Крылья мельницы: отдельная вращающаяся деталь. */
  sails?: V3;
}

interface Meta {
  smoke?: V3[];
  sails?: V3;
}
type Make = (k: Kit, v: number) => Meta | void;

const PI = Math.PI;
const SHUTTERS = [C.blue, '#a8443a', '#4d7d5a'];

const house1: Make = (k, v) => {
  const warm = [C.log, C.logPale, C.logGrey][v];
  const w = 1.28;
  const d = 1.18;
  k.at(-0.12, 0, -0.14, () => {
    cabin(k, { w, d, h: 0.5, color: warm });
    roof(k, { w, d, h: 0.62, y: 0.58, style: 'thatch', front: true, over: 0.17 });
    door(k, 0.36, 0.08, d / 2 + 0.05, 0, { w: 0.23, h: 0.4 });
    win(k, -0.26, 0.26, d / 2 + 0.05, 0, { w: 0.15, h: 0.15, frame: C.trim });
    win(k, 0, 0.66, d / 2 + 0.03, 0, { w: 0.11, h: 0.11, frame: C.trim });
    win(k, -w / 2 - 0.05, 0.26, 0, -PI / 2, { w: 0.15, h: 0.15, frame: C.trim });
    k.box(0.34, 0.09, 0.2, 0.36, 0, d / 2 + 0.17, C.stoneDark);
  });
  logPile(k, 0.78, -0.38, 3, 0.5, 0.05);
  if (v === 1) bench(k, -0.42, 0.72, 0.1);
  if (v === 2) barrel(k, -0.78, 0.62);
  if (v === 0) fence(k, -0.88, 0.86, -0.1, 0.86);
  return { smoke: [chimney(k, -0.34, -0.42, 0.75, 1.32, C.stoneDark, 0.075)] };
};

const house2: Make = (k, v) => {
  const sh = SHUTTERS[v];
  const roofC = [C.tes, '#97694a', '#7d6a55'][v];
  k.at(-0.28, 0, -0.1, () => {
    cabin(k, { w: 1.1, d: 1.4, h: 0.66, y: 0.16, base: 'stone', color: v === 1 ? C.logPale : C.log });
    roof(k, { w: 1.1, d: 1.4, h: 0.62, y: 0.82, style: 'plank', front: true, horse: true, color: roofC, boards: C.white });
    for (const x of [-0.26, 0.26]) win(k, x, 0.36, 0.75, 0, { w: 0.18, h: 0.22, shutter: sh, crown: true });
    win(k, 0, 0.92, 0.73, 0, { w: 0.13, h: 0.14, crown: true });
    for (const z of [-0.32, 0.28]) win(k, -0.6, 0.36, z, -PI / 2, { w: 0.18, h: 0.22, crown: true });
  });
  // Сени с крыльцом
  k.at(0.55, 0, -0.18, () => {
    planks(k, 0.52, 0.56, 0.92, 0, 0.08, 0, C.plank);
    k.slab([-0.3, 0.92, -0.56], [-0.3, 0.92, 0.56], [0.36, 0.62, 0.56], [0.36, 0.62, -0.56], 0.05, roofC);
    door(k, -0.02, 0.1, 0.48, 0, { h: 0.42, frame: C.white });
  });
  porch(k, 0.53, 0.3, { w: 0.46, d: 0.3, h: 0.46, color: roofC });
  fence(k, -0.9, 0.9, 0.14, 0.9, { color: v === 2 ? C.white : C.logPale });
  for (let i = 0; i < 4; i++) k.blob(0.06, 0.05, 0.06, -0.72 + i * 0.2, 0.05, 0.78, ['#d9614c', '#e6b93d', '#f0ebdd', '#7b6cc0'][i], { rough: 0.3 });
  return { smoke: [chimney(k, -0.42, -0.36, 1.05, 1.66, C.brick, 0.095)] };
};

const house3: Make = (k, v) => {
  const sh = SHUTTERS[v];
  const roofC = [C.red, C.green, C.slate][v];
  k.at(-0.24, 0, -0.12, () => {
    // Каменный подклет и бревенчатый верх
    k.box(1.3, 0.8, 1.36, 0, -0.3, 0, C.stonePale, { vary: 0.05 });
    k.box(1.36, 0.06, 1.42, 0, 0.5, 0, C.trim);
    for (let i = 0; i < 5; i++) k.box(0.2, 0.1, 0.02, -0.52 + i * 0.26, 0.08 + (i % 2) * 0.2, 0.69, C.stone);
    k.at(0, 0.56, 0, () => {
      cabin(k, { w: 1.24, d: 1.3, h: 0.62, y: 0, base: 'none', color: C.logPale });
      roof(k, { w: 1.24, d: 1.3, h: 0.7, y: 0.62, style: 'shingle', front: true, horse: true, color: roofC, boards: C.white, gable: C.trim, over: 0.18 });
      for (const x of [-0.4, 0, 0.4]) win(k, x, 0.2, 0.7, 0, { w: 0.16, h: 0.24, shutter: sh, crown: true });
      win(k, 0, 0.74, 0.68, 0, { w: 0.15, h: 0.18, crown: true });
      for (const z of [-0.36, 0.06, 0.42]) win(k, -0.67, 0.2, z, -PI / 2, { w: 0.16, h: 0.24, crown: true });
    });
    win(k, -0.36, 0.16, 0.69, 0, { w: 0.13, h: 0.15 });
    win(k, 0.06, 0.16, 0.69, 0, { w: 0.13, h: 0.15 });
  });
  // Терем с лестницей справа
  k.at(0.66, 0, -0.26, () => {
    k.box(0.46, 0.86, 0.72, 0, -0.3, 0, C.stonePale);
    planks(k, 0.46, 0.46, 0.72, 0, 0.56, 0, C.trim);
    roof(k, { w: 0.46, d: 0.72, h: 0.42, y: 1.02, style: 'shingle', front: true, color: roofC, boards: C.white, over: 0.1 });
    win(k, 0, 0.66, 0.38, 0, { w: 0.15, h: 0.18, crown: true });
    win(k, 0.25, 0.66, 0, PI / 2, { w: 0.15, h: 0.18, crown: true });
  });
  door(k, 0.62, 0.02, 0.13, 0, { w: 0.25, h: 0.42, frame: C.white, color: sh });
  porch(k, 0.62, 0.12, { w: 0.5, d: 0.36, h: 0.5, y: 0.06, style: 'shingle', color: roofC, post: C.white });
  fence(k, -0.92, 0.92, 0.2, 0.92, { color: C.white, h: 0.18 });
  k.blob(0.13, 0.13, 0.13, -0.78, 0.13, 0.76, C.leaf, { rough: 0.35 });
  k.blob(0.1, 0.1, 0.1, -0.5, 0.1, 0.78, '#cf5f6e', { rough: 0.35 });
  k.blob(0.09, 0.09, 0.09, 0.02, 0.09, 0.78, '#e0b23c', { rough: 0.35 });
  return { smoke: [chimney(k, -0.42, -0.34, 1.5, 2.12, C.brick, 0.1)] };
};

// Ратуша: своя модель на каждый уровень — hall1…hall4 (в MAKE по порядку уровней).
const hall1: Make = (k) => {
  k.box(3.7, 0.36, 3.6, 0, -0.32, 0.02, C.stone, { vary: 0.04 });
  for (let i = 0; i < 16; i++) k.box(0.34, 0.02, 0.26, -1.5 + (i % 8) * 0.43, 0.035, 1.2 + Math.floor(i / 8) * 0.36, i % 3 ? C.stonePale : C.stoneDark, { vary: 0.16 });
  // Башня под шатром
  k.at(-0.85, 0.04, -0.5, () => {
    cabin(k, { w: 1.36, d: 1.36, h: 1.7, y: 0.1, base: 'stone', r: 0.062 });
    k.box(1.62, 0.07, 1.62, 0, 1.78, 0, C.trim);
    planks(k, 1.42, 0.42, 1.42, 0, 1.85, 0, C.logPale);
    for (let i = 0; i < 4; i++) {
      k.at(0, 0, 0, () => {
        for (const x of [-0.36, 0, 0.36]) win(k, x, 1.94, 0.73, 0, { w: 0.15, h: 0.2, crown: false });
        win(k, 0, 1.18, 0.75, 0, { w: 0.2, h: 0.26, crown: true });
      }, (i * PI) / 2);
    }
    tent(k, 1.12, 1.5, 8, 0, 2.27, 0, C.red);
    k.cone(0.1, 0.1, 0.2, 8, 0, 3.72, 0, C.trim);
    flag(k, 0, 0, 3.86, 0.62, 1.5);
  });
  // Палаты
  k.at(0.55, 0.04, 0.02, () => {
    cabin(k, { w: 2.0, d: 1.5, h: 0.95, y: 0.12, base: 'stone', color: C.logPale, r: 0.058 });
    roof(k, { w: 2.0, d: 1.5, h: 0.86, y: 1.07, style: 'shingle', color: C.red, boards: C.white, horse: true, over: 0.2, gable: C.trim });
    for (const x of [-0.72, 0.66]) win(k, x, 0.48, 0.81, 0, { w: 0.22, h: 0.28, shutter: C.blue, crown: true });
    for (const z of [-0.34, 0.34]) win(k, 1.06, 0.48, z, PI / 2, { w: 0.22, h: 0.28, shutter: C.blue, crown: true });
    for (const x of [-0.5, 0.5]) win(k, x, 0.48, -0.81, PI, { w: 0.22, h: 0.28, crown: true });
  });
  k.at(-0.5, 0.04, -1.22, () => {
    cabin(k, { w: 1.3, d: 0.8, h: 0.6, y: 0.08 });
    roof(k, { w: 1.3, d: 0.8, h: 0.5, y: 0.68, style: 'plank', boards: C.white });
  });
  // Красное крыльцо
  door(k, 0.5, 0.16, 0.86, 0, { w: 0.42, h: 0.56, frame: C.white, color: C.blue });
  k.at(0.5, 0, 0, () => {
    porch(k, 0, 0.8, { w: 0.96, d: 0.62, y: 0.16, h: 0.72, style: 'shingle', color: C.red, post: C.white });
    for (const s of [-1, 1]) {
      const x = s * 0.66;
      k.box(0.24, 0.5, 0.02, x, 0.52, 0.83, '#808080', { tint: 1 });
      k.face([[x - 0.12, 0.52, 0.842], [x, 0.4, 0.842], [x + 0.12, 0.52, 0.842]], '#808080', { tint: 1 });
    }
  });
  well(k, -1.22, 1.32);
  bench(k, 1.42, 1.5, 0);
  barrel(k, 1.66, 0.96);
  crate(k, 1.62, 0.7, 0.03, 0.2, 0.3);
  return { smoke: [chimney(k, 1.12, -0.36, 1.5, 2.3, C.brick, 0.12)] };
};

/** Уровень 2: башня выше с гульбищем-балконом, знамёна и фонари у крыльца. */
const hall2: Make = (k) => {
  k.box(3.7, 0.36, 3.6, 0, -0.32, 0.02, C.stone, { vary: 0.04 });
  for (let i = 0; i < 16; i++) k.box(0.34, 0.02, 0.26, -1.5 + (i % 8) * 0.43, 0.035, 1.2 + Math.floor(i / 8) * 0.36, i % 3 ? C.stonePale : C.stoneDark, { vary: 0.16 });
  // Башня: на полъяруса выше, пояс с перилами гульбища
  k.at(-0.85, 0.04, -0.5, () => {
    cabin(k, { w: 1.36, d: 1.36, h: 1.95, y: 0.1, base: 'stone', r: 0.062 });
    k.box(1.62, 0.07, 1.62, 0, 2.03, 0, C.trim);
    planks(k, 1.46, 0.42, 1.46, 0, 2.1, 0, C.logPale);
    for (const s of [-1, 1]) {
      k.box(1.56, 0.045, 0.045, 0, 2.57, s * 0.75, C.plank);
      k.box(0.045, 0.045, 1.56, s * 0.75, 2.57, 0, C.plank);
      for (const t of [-1, 1]) k.box(0.05, 0.24, 0.05, t * 0.73, 2.45, s * 0.73, C.plankDark);
    }
    for (let i = 0; i < 4; i++) {
      k.at(0, 0, 0, () => {
        for (const x of [-0.36, 0, 0.36]) win(k, x, 2.2, 0.73, 0, { w: 0.15, h: 0.2, crown: false });
        win(k, 0, 1.3, 0.75, 0, { w: 0.2, h: 0.26, crown: true });
      }, (i * PI) / 2);
    }
    tent(k, 1.12, 1.5, 8, 0, 2.68, 0, C.red);
    k.cone(0.1, 0.1, 0.2, 8, 0, 4.13, 0, C.trim);
    flag(k, 0, 0, 4.27, 0.62, 1.5);
  });
  // Палаты выше, с фризом под карнизом
  k.at(0.55, 0.04, 0.02, () => {
    cabin(k, { w: 2.0, d: 1.5, h: 1.15, y: 0.12, base: 'stone', color: C.logPale, r: 0.058 });
    k.box(2.08, 0.08, 1.58, 0, 1.24, 0, C.trim);
    roof(k, { w: 2.0, d: 1.5, h: 0.86, y: 1.27, style: 'shingle', color: C.red, boards: C.white, horse: true, over: 0.2, gable: C.trim });
    for (const x of [-0.72, 0.66]) win(k, x, 0.6, 0.81, 0, { w: 0.22, h: 0.28, shutter: C.blue, crown: true });
    for (const z of [-0.34, 0.34]) win(k, 1.06, 0.6, z, PI / 2, { w: 0.22, h: 0.28, shutter: C.blue, crown: true });
    for (const x of [-0.5, 0.5]) win(k, x, 0.6, -0.81, PI, { w: 0.22, h: 0.28, crown: true });
  });
  k.at(-0.5, 0.04, -1.22, () => {
    cabin(k, { w: 1.3, d: 0.8, h: 0.6, y: 0.08 });
    roof(k, { w: 1.3, d: 0.8, h: 0.5, y: 0.68, style: 'plank', boards: C.white });
  });
  // Красное крыльцо
  door(k, 0.5, 0.24, 0.86, 0, { w: 0.42, h: 0.56, frame: C.white, color: C.blue });
  k.at(0.5, 0, 0, () => {
    porch(k, 0, 0.8, { w: 0.96, d: 0.62, y: 0.24, h: 0.72, style: 'shingle', color: C.red, post: C.white });
    for (const s of [-1, 1]) {
      const x = s * 0.66;
      k.box(0.24, 0.5, 0.02, x, 0.6, 0.83, '#808080', { tint: 1 });
      k.face([[x - 0.12, 0.6, 0.842], [x, 0.48, 0.842], [x + 0.12, 0.6, 0.842]], '#808080', { tint: 1 });
    }
  });
  // Фонари у ступеней
  for (const x of [-0.12, 1.12]) {
    k.box(0.05, 0.6, 0.05, x, 0.3, 1.5, C.logDark);
    k.blob(0.06, 0.07, 0.06, x, 0.68, 1.5, '#ffd76a', { glow: 1, rough: 0.3 });
  }
  // Знамёна по углам
  flag(k, -1.62, 1.4, 0.04, 1.05, 0.8);
  flag(k, 1.66, 1.34, 0.04, 1.05, 0.8);
  well(k, -1.22, 1.32);
  bench(k, 1.42, 1.5, 0);
  barrel(k, 1.66, 0.96);
  crate(k, 1.62, 0.7, 0.03, 0.2, 0.3);
  k.blob(0.1, 0.08, 0.1, -1.52, 0.1, 1.06, C.leaf, { rough: 0.35 });
  k.blob(0.07, 0.06, 0.07, -1.4, 0.09, 1.18, '#cf5f6e', { rough: 0.35 });
  k.blob(0.06, 0.05, 0.06, -1.3, 0.08, 1.04, '#e0b23c', { rough: 0.35 });
  return { smoke: [chimney(k, 1.12, -0.36, 1.65, 2.5, C.brick, 0.12)] };
};

/** Уровень 3: терем — ярус над шатром, часы на башне, каменные колонны крыльца. */
const hall3: Make = (k) => {
  k.box(3.7, 0.36, 3.6, 0, -0.32, 0.02, C.stone, { vary: 0.04 });
  for (let i = 0; i < 16; i++) k.box(0.34, 0.02, 0.26, -1.5 + (i % 8) * 0.43, 0.035, 1.2 + Math.floor(i / 8) * 0.36, i % 3 ? C.stonePale : C.stoneDark, { vary: 0.16 });
  // Башня: каменный низ, гульбище и ярус терема под шатром
  k.at(-0.85, 0.04, -0.5, () => {
    cabin(k, { w: 1.36, d: 1.36, h: 1.95, y: 0.1, base: 'stone', r: 0.062 });
    k.box(1.62, 0.07, 1.62, 0, 2.03, 0, C.trim);
    planks(k, 1.46, 0.42, 1.46, 0, 2.1, 0, C.logPale);
    // Часы-розетка на юбке с улицы
    k.at(0, 2.31, 0.77, () => {
      k.cone(0.17, 0.17, 0.05, 12, 0, 0, 0, C.white, { rx: PI / 2 });
      k.box(0.03, 0.21, 0.03, 0, 0, 0.04, C.iron, { vary: 0 });
      k.box(0.17, 0.03, 0.03, 0.03, 0.05, 0.04, C.iron, { vary: 0 });
      k.cone(0.03, 0.03, 0.04, 6, 0, 0, 0.05, '#d6a83a', { rx: PI / 2 });
    });
    for (const s of [-1, 1]) {
      k.box(1.56, 0.045, 0.045, 0, 2.57, s * 0.75, C.plank);
      k.box(0.045, 0.045, 1.56, s * 0.75, 2.57, 0, C.plank);
      for (const t of [-1, 1]) k.box(0.05, 0.24, 0.05, t * 0.73, 2.45, s * 0.73, C.plankDark);
    }
    for (let i = 0; i < 4; i++) {
      k.at(0, 0, 0, () => {
        for (const x of [-0.36, 0, 0.36]) win(k, x, 2.2, 0.73, 0, { w: 0.15, h: 0.2, crown: false });
        win(k, 0, 1.3, 0.75, 0, { w: 0.2, h: 0.26, crown: true });
      }, (i * PI) / 2);
    }
    // Ярус терема над гульбищем
    k.at(0, 2.68, 0, () => {
      cabin(k, { w: 1.14, d: 1.14, h: 0.8, y: 0.04, base: 'none', color: C.logPale, r: 0.055 });
      k.box(1.34, 0.07, 1.34, 0, 0.87, 0, C.trim);
      for (let i = 0; i < 4; i++) {
        k.at(0, 0, 0, () => {
          for (const x of [-0.3, 0.3]) win(k, x, 0.5, 0.6, 0, { w: 0.17, h: 0.24, crown: true });
        }, (i * PI) / 2);
      }
      tent(k, 1.0, 1.4, 8, 0, 0.94, 0, C.red);
      k.cone(0.11, 0.11, 0.24, 8, 0, 2.42, 0, C.trim);
      flag(k, 0, 0, 2.58, 0.7, 1.6);
    });
  });
  // Палаты выше, с резным фризом
  k.at(0.55, 0.04, 0.02, () => {
    cabin(k, { w: 2.0, d: 1.5, h: 1.25, y: 0.12, base: 'stone', color: C.logPale, r: 0.058 });
    k.box(2.1, 0.1, 1.6, 0, 1.34, 0, C.trim);
    for (let i = 0; i < 7; i++) k.box(0.14, 0.09, 0.05, -0.84 + i * 0.28, 1.44, 0.79, C.trim);
    roof(k, { w: 2.0, d: 1.5, h: 0.9, y: 1.37, style: 'shingle', color: C.red, boards: C.white, horse: true, over: 0.2, gable: C.trim });
    for (const x of [-0.72, 0.66]) win(k, x, 0.64, 0.81, 0, { w: 0.22, h: 0.28, shutter: C.blue, crown: true });
    for (const z of [-0.34, 0.34]) win(k, 1.06, 0.64, z, PI / 2, { w: 0.22, h: 0.28, shutter: C.blue, crown: true });
    for (const x of [-0.5, 0.5]) win(k, x, 0.64, -0.81, PI, { w: 0.22, h: 0.28, crown: true });
  });
  k.at(-0.5, 0.04, -1.22, () => {
    cabin(k, { w: 1.3, d: 0.8, h: 0.6, y: 0.08 });
    roof(k, { w: 1.3, d: 0.8, h: 0.5, y: 0.68, style: 'plank', boards: C.white });
  });
  // Крыльцо с каменными колоннами и ступенями
  door(k, 0.5, 0.3, 0.86, 0, { w: 0.44, h: 0.58, frame: C.white, color: C.blue });
  k.at(0.5, 0, 0, () => {
    porch(k, 0, 0.8, { w: 0.96, d: 0.62, y: 0.3, h: 0.72, style: 'shingle', color: C.red, post: C.white });
    for (const s of [-1, 1]) {
      const x = s * 0.66;
      k.box(0.24, 0.5, 0.02, x, 0.66, 0.83, '#808080', { tint: 1 });
      k.face([[x - 0.12, 0.66, 0.842], [x, 0.54, 0.842], [x + 0.12, 0.66, 0.842]], '#808080', { tint: 1 });
    }
  });
  for (const x of [-0.08, 1.08]) {
    k.box(0.2, 0.1, 0.2, x, 0.05, 1.2, C.stonePale, { vary: 0.08 });
    k.cone(0.07, 0.06, 0.78, 8, x, 0.49, 1.2, C.stonePale, { vary: 0.05 });
    k.box(0.18, 0.08, 0.18, x, 0.92, 1.2, C.trim);
    k.box(0.05, 0.62, 0.05, x, 0.31, 1.56, C.logDark);
    k.blob(0.06, 0.07, 0.06, x, 0.7, 1.56, '#ffd76a', { glow: 1, rough: 0.3 });
  }
  k.box(1.2, 0.14, 0.34, 0.5, -0.05, 1.6, C.stonePale, { vary: 0.08 });
  k.box(1.34, 0.14, 0.3, 0.5, -0.12, 1.86, C.stonePale, { vary: 0.08 });
  // Знамёна по трем углам
  flag(k, -1.62, 1.4, 0.04, 1.05, 0.8);
  flag(k, 1.66, 1.34, 0.04, 1.05, 0.8);
  flag(k, 1.66, -1.4, 0.04, 1.05, 0.8);
  well(k, -1.22, 1.32);
  bench(k, 1.42, 1.5, 0);
  bench(k, -1.36, 0.4, PI / 2);
  barrel(k, 1.66, 0.96);
  crate(k, 1.62, 0.7, 0.03, 0.2, 0.3);
  k.blob(0.1, 0.08, 0.1, -1.52, 0.1, 1.06, C.leaf, { rough: 0.35 });
  k.blob(0.07, 0.06, 0.07, -1.4, 0.09, 1.18, '#cf5f6e', { rough: 0.35 });
  k.blob(0.06, 0.05, 0.06, -1.3, 0.08, 1.04, '#e0b23c', { rough: 0.35 });
  return { smoke: [chimney(k, 1.12, -0.36, 1.8, 2.7, C.brick, 0.12)] };
};

/** Уровень 4: белокаменная ратуша Расцвета — каменный ярус, крупные часы, золотой шпиль. */
const hall4: Make = (k) => {
  k.box(3.74, 0.4, 3.64, 0, -0.3, 0.02, C.stonePale, { vary: 0.05 });
  for (let i = 0; i < 16; i++) k.box(0.34, 0.02, 0.26, -1.5 + (i % 8) * 0.43, 0.035, 1.2 + Math.floor(i / 8) * 0.36, i % 3 ? C.stonePale : C.stoneDark, { vary: 0.16 });
  // Каменная башня с кокошниками, гульбищем и ярусом терема
  k.at(-0.85, 0.04, -0.5, () => {
    k.box(1.5, 1.75, 1.5, 0, 0.975, 0, C.stonePale, { vary: 0.05 });
    for (const s of [-1, 1]) for (const z of [-0.54, 0, 0.54]) k.box(0.18, 0.16, 0.16, s * 0.72, 0.5 + Math.abs(z), z, C.stone, { vary: 0.1 });
    k.box(1.72, 0.08, 1.72, 0, 1.9, 0, C.trim);
    for (let i = 0; i < 6; i++) {
      const u = -0.6 + i * 0.24;
      for (const s of [-1, 1]) {
        k.box(0.12, 0.1, 0.07, u, 1.99, s * 0.8, C.trim);
        k.box(0.07, 0.1, 0.12, s * 0.8, 1.99, u, C.trim);
      }
    }
    planks(k, 1.46, 0.42, 1.46, 0, 2.1, 0, C.logPale);
    // Крупные часы-розетка
    k.at(0, 2.31, 0.77, () => {
      k.cone(0.24, 0.24, 0.06, 12, 0, 0, 0, C.white, { rx: PI / 2 });
      k.cone(0.19, 0.19, 0.065, 12, 0, 0, 0, C.trim, { rx: PI / 2 });
      k.box(0.035, 0.29, 0.035, 0, 0, 0.05, C.iron, { vary: 0 });
      k.box(0.23, 0.035, 0.035, 0.04, 0.07, 0.05, C.iron, { vary: 0 });
      k.box(0.05, 0.05, 0.04, 0, 0, 0.055, '#d6a83a');
    });
    for (const s of [-1, 1]) {
      k.box(1.56, 0.045, 0.045, 0, 2.57, s * 0.75, C.plank);
      k.box(0.045, 0.045, 1.56, s * 0.75, 2.57, 0, C.plank);
      for (const t of [-1, 1]) {
        k.box(0.05, 0.24, 0.05, t * 0.73, 2.45, s * 0.73, C.plankDark);
        k.blob(0.055, 0.065, 0.055, t * 0.73, 2.68, s * 0.73, '#ffd76a', { glow: 1, rough: 0.3 });
      }
    }
    for (let i = 0; i < 4; i++) {
      k.at(0, 0, 0, () => {
        for (const x of [-0.36, 0, 0.36]) win(k, x, 2.2, 0.73, 0, { w: 0.15, h: 0.2, crown: false });
        win(k, 0, 1.3, 0.79, 0, { w: 0.2, h: 0.26, crown: true });
      }, (i * PI) / 2);
    }
    // Ярус терема и золотой шпиль
    k.at(0, 2.68, 0, () => {
      cabin(k, { w: 1.14, d: 1.14, h: 0.85, y: 0.04, base: 'none', color: C.logPale, r: 0.055 });
      k.box(1.36, 0.08, 1.36, 0, 0.92, 0, C.trim);
      for (let i = 0; i < 6; i++) {
        const u = -0.42 + i * 0.17;
        for (const s of [-1, 1]) k.box(0.09, 0.08, 0.06, u, 1.0, s * 0.55, C.trim);
      }
      for (let i = 0; i < 4; i++) {
        k.at(0, 0, 0, () => {
          for (const x of [-0.3, 0.3]) win(k, x, 0.52, 0.6, 0, { w: 0.17, h: 0.24, crown: true });
        }, (i * PI) / 2);
      }
      tent(k, 1.02, 1.55, 8, 0, 1.0, 0, C.red);
      k.cone(0.13, 0.13, 0.3, 8, 0, 2.63, 0, '#d6a83a');
      k.cone(0.1, 0, 0.26, 8, 0, 2.91, 0, '#d6a83a');
      flag(k, 0, 0, 3.1, 0.7, 1.7);
    });
  });
  // Палаты: два яруса высоты, резной фриз, аттик на торце
  k.at(0.55, 0.04, 0.02, () => {
    cabin(k, { w: 2.0, d: 1.5, h: 1.4, y: 0.12, base: 'stone', color: C.logPale, r: 0.058 });
    k.box(2.12, 0.1, 1.62, 0, 1.48, 0, C.trim);
    for (let i = 0; i < 7; i++) k.box(0.14, 0.1, 0.05, -0.84 + i * 0.28, 1.59, 0.8, C.trim);
    roof(k, { w: 2.0, d: 1.5, h: 0.95, y: 1.62, style: 'shingle', color: C.red, boards: C.white, horse: true, over: 0.2, gable: C.trim });
    for (const x of [-0.72, 0, 0.66]) win(k, x, 0.72, 0.81, 0, { w: 0.22, h: 0.3, shutter: C.blue, crown: true });
    for (const z of [-0.34, 0.34]) win(k, 1.06, 0.72, z, PI / 2, { w: 0.22, h: 0.3, shutter: C.blue, crown: true });
    for (const x of [-0.5, 0.5]) win(k, x, 0.72, -0.81, PI, { w: 0.22, h: 0.3, crown: true });
    win(k, 1.02, 2.06, 0, PI / 2, { w: 0.17, h: 0.2, crown: true });
  });
  k.at(-0.5, 0.04, -1.22, () => {
    cabin(k, { w: 1.3, d: 0.8, h: 0.6, y: 0.08 });
    roof(k, { w: 1.3, d: 0.8, h: 0.5, y: 0.68, style: 'plank', boards: C.white });
  });
  // Широкое крыльцо с колоннами и двумя маршами ступеней
  door(k, 0.5, 0.34, 0.86, 0, { w: 0.48, h: 0.62, frame: C.white, color: C.blue });
  k.at(0.5, 0, 0, () => {
    porch(k, 0, 0.8, { w: 1.2, d: 0.7, y: 0.34, h: 0.78, style: 'shingle', color: C.red, post: C.white });
    for (const s of [-1, 1]) {
      const x = s * 0.78;
      k.box(0.24, 0.5, 0.02, x, 0.7, 0.9, '#808080', { tint: 1 });
      k.face([[x - 0.12, 0.7, 0.912], [x, 0.58, 0.912], [x + 0.12, 0.7, 0.912]], '#808080', { tint: 1 });
    }
  });
  for (const x of [-0.14, 1.14]) {
    k.box(0.22, 0.1, 0.22, x, 0.05, 1.18, C.stone, { vary: 0.08 });
    k.cone(0.075, 0.065, 0.84, 8, x, 0.52, 1.18, C.stonePale, { vary: 0.05 });
    k.box(0.2, 0.09, 0.2, x, 0.98, 1.18, C.trim);
    k.box(0.06, 1.0, 0.06, x, 0.5, 1.6, C.logDark);
    k.blob(0.07, 0.08, 0.07, x, 1.08, 1.6, '#ffd76a', { glow: 1, rough: 0.3 });
  }
  k.box(1.3, 0.14, 0.34, 0.5, -0.05, 1.58, C.stonePale, { vary: 0.08 });
  k.box(1.46, 0.14, 0.3, 0.5, -0.12, 1.85, C.stonePale, { vary: 0.08 });
  // Четыре знамени по углам белокаменного основания
  flag(k, -1.64, 1.44, 0.04, 1.15, 0.85);
  flag(k, 1.68, 1.4, 0.04, 1.15, 0.85);
  flag(k, -1.64, -1.46, 0.04, 1.15, 0.85);
  flag(k, 1.68, -1.42, 0.04, 1.15, 0.85);
  well(k, -1.22, 1.32);
  bench(k, 1.42, 1.5, 0);
  bench(k, -1.38, 0.4, PI / 2);
  barrel(k, 1.66, 0.96);
  crate(k, 1.62, 0.7, 0.03, 0.2, 0.3);
  k.blob(0.1, 0.08, 0.1, -1.52, 0.1, 1.06, C.leaf, { rough: 0.35 });
  k.blob(0.07, 0.06, 0.07, -1.4, 0.09, 1.18, '#cf5f6e', { rough: 0.35 });
  k.blob(0.06, 0.05, 0.06, -1.3, 0.08, 1.04, '#e0b23c', { rough: 0.35 });
  k.blob(0.09, 0.07, 0.09, 1.44, 0.1, 1.42, C.leaf, { rough: 0.35 });
  k.blob(0.06, 0.05, 0.06, 1.3, 0.08, 1.5, '#e0b23c', { rough: 0.35 });
  return { smoke: [chimney(k, 1.12, -0.36, 2.1, 3.1, C.brick, 0.12)] };
};

const warehouse: Make = (k) => {
  k.at(0, 0, -0.22, () => {
    for (const x of [-1, 0, 1]) for (const z of [-0.8, 0, 0.8]) k.box(0.22, 0.5, 0.22, x, -0.3, z, C.stoneDark);
    k.box(2.44, 0.07, 1.96, 0, 0.16, 0, C.plankDark);
    k.at(0, 0.2, 0, () => cabin(k, { w: 2.24, d: 1.74, h: 0.86, y: 0.02, base: 'none', r: 0.062 }));
    roof(k, { w: 2.24, d: 1.74, h: 0.88, y: 1.08, style: 'plank', over: 0.22, boards: C.trim, color: '#86684a' });
    door(k, 0, 0.23, 0.94, 0, { w: 0.68, h: 0.64 });
    k.box(0.03, 0.64, 0.02, 0, 0.23, 1.0, C.plankDark);
    // Подъёмная балка над входом
    k.box(0.07, 0.07, 0.5, 0, 1.32, 1.02, C.logDark);
    k.box(0.02, 0.3, 0.02, 0, 1.04, 1.22, '#c9b68b');
    win(k, -0.74, 0.62, 0.95, 0, { w: 0.2, h: 0.12, frame: C.trim });
    win(k, 0.74, 0.62, 0.95, 0, { w: 0.2, h: 0.12, frame: C.trim });
  });
  k.slab([-0.42, 0.24, 0.72], [0.42, 0.24, 0.72], [0.42, 0.02, 1.26], [-0.42, 0.02, 1.26], 0.06, C.plank);
  crate(k, -0.9, 1.04, 0, 0.26);
  crate(k, -1.16, 0.98, 0, 0.22, 0.4);
  crate(k, -0.98, 1.0, 0.26, 0.2, 0.7);
  barrel(k, 0.82, 1.02, 0, 1.25);
  barrel(k, 1.05, 1.04, 0, 1.25);
  sack(k, 1.24, 0.9, 0, 1.3);
  sack(k, 0.62, 1.18, 0, 1.2);
};

const garden: Make = (k) => {
  k.box(1.72, 0.3, 1.72, 0, -0.27, 0, '#7e9a4e', { vary: 0 });
  k.box(0.3, 0.02, 1.72, 0.44, 0.025, 0, C.stonePale);
  k.box(1.72, 0.02, 0.28, 0, 0.027, 0.02, C.stonePale);
  for (const [a, b, c, d] of [[-0.88, -0.88, 0.88, -0.88], [-0.88, -0.88, -0.88, 0.88], [0.88, -0.88, 0.88, 0.88], [-0.88, 0.88, 0.22, 0.88], [0.66, 0.88, 0.88, 0.88]]) {
    fence(k, a, b, c, d, { h: 0.17, color: C.white, step: 0.14 });
  }
  const beds: [number, number, string][] = [[-0.45, 0.48, '#d9574a'], [-0.45, -0.5, '#e7bd46'], [0.76, 0.5, '#8c78cf'], [0.76, -0.46, '#e88aa0']];
  for (const [x, z, c] of beds) {
    const wide = x < 0 ? 0.62 : 0.2;
    k.box(wide + 0.08, 0.05, 0.6, x, 0.02, z, C.soil);
    for (let i = 0; i < (x < 0 ? 9 : 4); i++) {
      const px = x + (k.rng.next() - 0.5) * wide;
      const pz = z + (k.rng.next() - 0.5) * 0.5;
      k.blob(0.055, 0.05, 0.055, px, 0.09, pz, i % 3 ? c : C.leaf, { rough: 0.3, vary: 0.2 });
    }
  }
  // Яблоня
  k.cone(0.05, 0.035, 0.34, 6, -0.45, 0.02, 0, C.logDark);
  k.blob(0.32, 0.28, 0.32, -0.45, 0.52, 0, '#7fa650', { rough: 0.3 });
  k.blob(0.2, 0.18, 0.2, -0.28, 0.62, 0.12, '#8db25a', { rough: 0.3 });
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    k.blob(0.035, 0.035, 0.035, -0.45 + Math.cos(a) * 0.3, 0.44 + (i % 4) * 0.07, Math.sin(a) * 0.3, '#c8402f', { rough: 0.05 });
  }
  bench(k, 0.1, -0.24, 0, 0.36);
};

const school: Make = (k) => {
  k.at(0, 0, -0.3, () => {
    cabin(k, { w: 2.3, d: 1.24, h: 0.76, y: 0.16, base: 'stone', color: C.logPale });
    roof(k, { w: 2.3, d: 1.24, h: 0.66, y: 0.92, style: 'shingle', color: C.slate, boards: C.white, horse: true });
    for (const x of [-0.86, -0.52, 0.52, 0.86]) win(k, x, 0.4, 0.67, 0, { w: 0.18, h: 0.28, crown: true });
    for (const s of [-1, 1]) win(k, s * 1.2, 0.4, 0, (s * PI) / 2, { w: 0.18, h: 0.28, crown: true });
  });
  // Башенка с колоколом
  k.at(0, 0, 0.5, () => {
    cabin(k, { w: 0.62, d: 0.5, h: 1.12, y: 0.12, base: 'stone', color: C.log });
    k.box(0.84, 0.06, 0.72, 0, 1.24, 0, C.white);
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.07, 0.36, 0.07, x * 0.3, 1.3, z * 0.24, C.white);
    k.cone(0.13, 0.05, 0.17, 8, 0, 1.38, 0, '#d1a03a');
    k.box(0.03, 0.12, 0.03, 0, 1.54, 0, C.logDark);
    tent(k, 0.58, 0.66, 4, 0, 1.66, 0, C.slate);
    door(k, 0, 0.14, 0.29, 0, { w: 0.3, h: 0.46, frame: C.white, color: C.blue });
    win(k, 0, 0.8, 0.28, 0, { w: 0.15, h: 0.18, crown: true });
  });
  k.box(0.5, 0.12, 0.2, 0, -0.02, 0.88, C.stonePale);
  bench(k, -0.86, 0.94);
  bench(k, 0.88, 0.94);
  for (const x of [-1.2, 1.22]) k.blob(0.15, 0.17, 0.15, x, 0.15, 0.84, C.leaf, { rough: 0.35 });
  return { smoke: [chimney(k, 0.78, -0.44, 1.3, 1.86)] };
};

const tavern: Make = (k) => {
  k.at(-0.42, 0, -0.38, () => {
    cabin(k, { w: 1.5, d: 1.3, h: 0.62, y: 0.12, base: 'stone' });
    k.at(0, 0.74, 0, () => {
      k.box(1.72, 0.06, 1.52, 0, -0.03, 0, C.trim);
      planks(k, 1.54, 0.5, 1.34, 0, 0.03, 0, C.logPale);
    });
    roof(k, { w: 1.54, d: 1.34, h: 0.72, y: 1.27, style: 'shingle', color: C.red, front: true, horse: true, boards: C.white, over: 0.2 });
    for (const x of [-0.44, 0, 0.44]) win(k, x, 0.86, 0.69, 0, { w: 0.18, h: 0.24, shutter: '#4d7d5a', crown: true });
    win(k, 0, 1.42, 0.7, 0, { w: 0.16, h: 0.18, crown: true });
    for (const x of [-0.46, 0.02]) win(k, x, 0.3, 0.7, 0, { w: 0.18, h: 0.22 });
    win(k, -0.8, 0.3, 0, -PI / 2, { w: 0.2, h: 0.22 });
    win(k, -0.8, 0.86, 0, -PI / 2, { w: 0.2, h: 0.24, crown: true });
  });
  k.at(0.82, 0, -0.5, () => {
    cabin(k, { w: 0.84, d: 1.02, h: 0.56, y: 0.1 });
    roof(k, { w: 0.84, d: 1.02, h: 0.46, y: 0.66, style: 'shingle', color: C.red, boards: C.white });
    win(k, 0.47, 0.26, 0, PI / 2, { w: 0.18, h: 0.2 });
  });
  door(k, 0.04, 0.1, 0.33, 0, { w: 0.32, h: 0.48, frame: C.white, color: '#4d7d5a' });
  porch(k, 0.04, 0.32, { w: 0.62, d: 0.34, h: 0.56, style: 'shingle', color: C.red, post: C.white });
  // Вывеска с кружкой
  k.box(0.06, 0.86, 0.06, 0.62, 0, 0.98, C.logDark);
  k.box(0.4, 0.05, 0.05, 0.76, 0.78, 0.98, C.logDark);
  k.box(0.26, 0.24, 0.03, 0.82, 0.5, 0.98, C.blue);
  k.cone(0.06, 0.055, 0.12, 6, 0.8, 0.55, 1.0, '#e3b34a');
  k.box(0.07, 0.035, 0.03, 0.8, 0.67, 1.0, C.white);
  k.box(0.09, 0.12, 0.09, 0.52, 0.62, 0.98, '#e8b04a', { glow: 1 });
  table(k, -0.86, 0.9, 0.1);
  table(k, 1.12, 0.5, PI / 2 - 0.1);
  barrel(k, 0.4, 1.12, 0, 1.2);
  barrel(k, -1.3, 0.5, 0, 1.2);
  return { smoke: [chimney(k, -0.86, -0.7, 1.4, 2.24)] };
};

const tradepost: Make = (k) => {
  k.at(-0.7, 0, -0.75, () => {
    cabin(k, { w: 2.1, d: 0.86, h: 0.68, y: 0.12 });
    roof(k, { w: 2.1, d: 0.86, h: 0.5, y: 0.8, style: 'plank', boards: C.white, color: '#8d6a4c' });
    win(k, -0.6, 0.38, 0.48, 0, { w: 0.2, h: 0.18, shutter: C.blue });
    win(k, 0.6, 0.38, 0.48, 0, { w: 0.2, h: 0.18, shutter: C.blue });
  });
  const stall = (x: number, z: number, tint: boolean, color: string, goods: () => void) =>
    k.at(x, 0, z, () => {
      for (const a of [-1, 1]) {
        k.box(0.05, 0.7, 0.05, a * 0.42, 0, -0.24, C.logPale);
        k.box(0.05, 0.56, 0.05, a * 0.42, 0, 0.26, C.logPale);
      }
      k.box(0.86, 0.26, 0.24, 0, 0, 0.1, C.plank);
      k.box(0.92, 0.03, 0.3, 0, 0.26, 0.1, C.trim);
      awning(k, 1.0, 0.72, 0, 0.72, 0.02, 0.17, tint, color);
      goods();
    });
  stall(-1.22, 0.55, true, '', () => {
    for (let i = 0; i < 4; i++) basket(k, -0.3 + i * 0.2, 0.1, ['#c0392f', '#e0a83a', '#8c4d8a', '#6f9a45'][i], 0.29, 0.75);
  });
  stall(-0.06, 0.55, false, C.blue, () => {
    for (let i = 0; i < 4; i++) {
      const x = -0.3 + i * 0.2;
      k.cone(0.045, 0.07, 0.07, 7, x, 0.29, 0.1, C.clay);
      k.cone(0.07, 0.035, 0.06, 7, x, 0.36, 0.1, C.clay);
    }
  });
  stall(1.1, 0.42, true, '', () => {
    for (let i = 0; i < 3; i++) k.log(0.24, 0.05, -0.24 + i * 0.24, 0.34, 0.1, 'z', ['#a8443a', C.blue, '#d9b04a'][i], C.white);
  });
  wagon(k, 1.08, -0.6, 0.25, true);
  crate(k, 0.5, 1.12, 0, 0.22, 0.2);
  crate(k, -0.64, 1.14, 0, 0.2, -0.2);
  sack(k, -1.76, 0.98, 0, 1.2);
  barrel(k, 1.72, 0.96, 0, 1.2);
  flag(k, -1.74, -0.2, 0, 1.5, 1.2);
};

const gatherer: Make = (k) => {
  k.at(-0.22, 0, -0.3, () => {
    cabin(k, { w: 1.02, d: 0.9, h: 0.44, color: C.logGrey });
    roof(k, { w: 1.02, d: 0.9, h: 0.52, y: 0.52, style: 'thatch', over: 0.14 });
    door(k, 0.22, 0.08, 0.5, 0, { w: 0.22, h: 0.36 });
    win(k, -0.24, 0.24, 0.5, 0, { w: 0.13, h: 0.12, frame: C.trim });
  });
  // Сушилка для ягод
  k.at(0.66, 0, -0.26, () => {
    for (const z of [-0.3, 0.3]) k.box(0.05, 0.5, 0.05, 0, 0, z, C.logPale);
    for (const y of [0.24, 0.42]) {
      k.box(0.22, 0.025, 0.62, 0, y, 0, C.plank);
      for (let i = 0; i < 7; i++) k.blob(0.03, 0.025, 0.03, (i % 2) * 0.1 - 0.05, y + 0.04, -0.25 + i * 0.08, i % 3 ? '#b7322d' : '#5a3f86', { rough: 0.1, vary: 0.2 });
    }
  });
  basket(k, -0.6, 0.62, '#b7322d', 0, 1.25);
  basket(k, -0.32, 0.74, '#5a3f86', 0, 1.1);
  basket(k, 0.76, 0.5, '#b7322d', 0, 1.2);
  k.blob(0.15, 0.14, 0.15, -0.82, 0.12, 0.3, '#5f8a42', { rough: 0.4 });
};

const fisher: Make = (k) => {
  k.at(-0.24, 0, -0.34, () => {
    cabin(k, { w: 1.02, d: 0.88, h: 0.46, y: 0.16, color: C.logGrey });
    k.box(1.26, 0.06, 1.12, 0, 0.1, 0.04, C.plankDark);
    roof(k, { w: 1.02, d: 0.88, h: 0.48, y: 0.62, style: 'plank', color: '#84807a', boards: C.trim });
    door(k, 0.24, 0.16, 0.48, 0, { w: 0.22, h: 0.36 });
    win(k, -0.22, 0.32, 0.48, 0, { w: 0.14, h: 0.13, frame: C.trim });
  });
  // Сеть на шестах
  k.at(0.7, 0, -0.2, () => {
    for (const z of [-0.44, 0.02, 0.46]) k.box(0.045, 0.62, 0.045, 0, 0, z, C.logPale);
    k.log(1.0, 0.025, 0, 0.58, 0.01, 'z', C.logDark);
    for (let i = 0; i < 9; i++) k.box(0.012, 0.42 - Math.abs(i - 4) * 0.03, 0.014, 0.02, 0.14 + Math.abs(i - 4) * 0.02, -0.38 + i * 0.1, '#d8d2bd', { vary: 0 });
    for (let j = 0; j < 4; j++) k.box(0.012, 0.012, 0.84, 0.02, 0.2 + j * 0.11, 0.01, '#d8d2bd', { vary: 0 });
  });
  // Перевёрнутая лодка
  k.at(-0.3, 0, 0.62, () => {
    const L = 0.5;
    const rib = (t: number): V3[] => {
      const w = 0.17 * Math.sqrt(Math.max(0, 1 - t * t));
      const h = 0.2 * (1 - t * t * 0.35);
      return [[t * L, 0.03, w], [t * L, h * 0.75, w * 0.72], [t * L, h, 0], [t * L, h * 0.75, -w * 0.72], [t * L, 0.03, -w]];
    };
    for (let i = 0; i < 6; i++) {
      const a = rib(-1 + i / 3);
      const b = rib(-1 + (i + 1) / 3);
      for (let j = 0; j < 4; j++) k.face([a[j], b[j], b[j + 1], a[j + 1]], j === 0 || j === 3 ? C.blue : '#8a5f3b', { vary: 0.12 });
    }
  }, 0.12);
  barrel(k, 0.5, 0.72, 0, 1.15);
  for (let i = 0; i < 3; i++) k.blob(0.07, 0.03, 0.03, 0.5, 0.26 + i * 0.012, 0.68 + i * 0.03, '#9db4bf', { rough: 0.1, ry: i });
};

const hunter: Make = (k) => {
  k.at(-0.2, 0, -0.32, () => {
    cabin(k, { w: 1.06, d: 0.9, h: 0.48, color: C.logDark });
    roof(k, { w: 1.06, d: 0.9, h: 0.54, y: 0.56, style: 'plank', color: '#5e6d4a', boards: C.trim, front: true });
    door(k, 0.24, 0.08, 0.5, 0, { w: 0.23, h: 0.38 });
    win(k, -0.26, 0.24, 0.5, 0, { w: 0.14, h: 0.14, frame: C.trim });
    // Рога над входом
    for (const s of [-1, 1]) {
      k.box(0.03, 0.2, 0.03, s * 0.05, 0.68, 0.54, C.white, { rz: -s * 0.7 });
      k.box(0.025, 0.12, 0.025, s * 0.15, 0.8, 0.54, C.white, { rz: s * 0.3 });
    }
  });
  // Шкуры на рамах
  const hide = (x: number, z: number, ry: number, c: string) => k.at(x, 0, z, () => {
    for (const s of [-1, 1]) k.box(0.045, 0.58, 0.045, s * 0.21, 0, 0, C.logPale);
    k.log(0.5, 0.024, 0, 0.55, 0, 'x', C.logDark);
    const p: V3[] = [[-0.12, 0.12, 0.02], [0.12, 0.12, 0.02], [0.18, 0.24, 0.02], [0.12, 0.34, 0.02], [0.17, 0.48, 0.02], [-0.17, 0.48, 0.02], [-0.12, 0.34, 0.02], [-0.18, 0.24, 0.02]];
    k.face(p, c);
    k.face([...p].reverse(), c);
  }, ry);
  hide(0.66, -0.34, PI / 2, '#8a5b39');
  hide(-0.6, 0.62, 0.15, '#a8794d');
  // Костёр с котелком
  k.at(0.5, 0, 0.56, () => {
    for (let i = 0; i < 6; i++) k.blob(0.045, 0.035, 0.045, Math.cos(i * 1.05) * 0.16, 0.02, Math.sin(i * 1.05) * 0.16, C.stoneDark);
    k.cone(0.08, 0, 0.13, 5, 0, 0.02, 0, '#e8812e', { glow: 1 });
    for (const s of [-1, 1]) k.box(0.03, 0.36, 0.03, s * 0.2, 0, 0, C.logDark, { rz: s * 0.12 });
    k.log(0.44, 0.018, 0, 0.35, 0, 'x', C.logDark);
    k.cone(0.06, 0.075, 0.09, 7, 0, 0.2, 0, C.iron);
  });
  return { smoke: [[0.5, 0.35, 0.56]] };
};

const field: Make = (k) => {
  for (let i = 0; i < 15; i++) {
    const z = -2.33 + i * 0.333;
    const c = i % 2 ? C.soil : C.soilPale;
    k.face([[-2.42, 0.005, z + 0.15], [2.42, 0.005, z + 0.15], [2.42, 0.085, z], [-2.42, 0.085, z]], c, { vary: 0.1 });
    k.face([[2.42, 0.005, z - 0.15], [-2.42, 0.005, z - 0.15], [-2.42, 0.085, z], [2.42, 0.085, z]], c, { vary: 0.1 });
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) k.box(0.06, 0.42, 0.06, -2.45 + i * 0.98, -0.12, s * 2.46, C.logGrey);
    for (const y of [0.13, 0.24]) k.box(4.9, 0.035, 0.03, 0, y, s * 2.46, C.logPale, { vary: 0.1 });
  }
  // Пугало
  k.at(1.9, 0.05, -1.9, () => {
    k.box(0.05, 0.62, 0.05, 0, 0, 0, C.logDark);
    k.box(0.5, 0.04, 0.04, 0, 0.42, 0, C.logDark);
    k.box(0.24, 0.24, 0.1, 0, 0.26, 0, '#8d4a3c');
    k.blob(0.08, 0.09, 0.08, 0, 0.62, 0, '#d9c08a');
    k.cone(0.14, 0.12, 0.02, 7, 0, 0.67, 0, C.thatchDark);
    k.cone(0.08, 0.05, 0.09, 7, 0, 0.68, 0, C.thatchDark);
  }, 0.4);
};

const mill: Make = (k) => {
  k.cone(0.78, 0.74, 0.5, 8, 0, -0.3, 0, C.stone, { vary: 0.12 });
  for (let i = 0; i < 4; i++) k.cone(0.7 - i * 0.03, 0.67 - i * 0.03, 0.13, 8, 0, 0.2 + i * 0.125, 0, i % 2 ? C.log : C.logPale, { vary: 0.08 });
  for (let j = 0; j < 7; j++) {
    const r0 = 0.6 - j * 0.032;
    k.cone(r0, r0 - 0.028, 0.15, 8, 0, 0.7 + j * 0.145, 0, j % 2 ? '#9c7550' : '#ab845c', { vary: 0.1 });
  }
  k.cone(0.72, 0.68, 0.06, 8, 0, 0.68, 0, C.trim);
  // Поворотный шатёр с валом
  k.at(0, 1.7, 0, () => {
    k.box(0.72, 0.3, 0.78, 0, 0, 0, C.plank);
    roof(k, { w: 0.72, d: 0.78, h: 0.36, y: 0.3, style: 'shingle', color: C.red, front: true, over: 0.1, boards: C.white });
    k.log(0.34, 0.05, 0, 0.2, 0.5, 'z', C.logDark);
    win(k, 0, 0.36, 0.41, 0, { w: 0.09, h: 0.09 });
  });
  door(k, 0.02, 0.1, 0.72, 0, { w: 0.26, h: 0.42 });
  win(k, 0, 1.06, 0.55, 0, { w: 0.14, h: 0.16 });
  win(k, 0.56, 1.0, 0, PI / 2, { w: 0.14, h: 0.16 });
  sack(k, 0.72, 0.7, 0, 1.3);
  sack(k, 0.86, 0.54, 0, 1.2);
  sack(k, 0.76, 0.6, 0.15, 1.1);
  return { sails: [0, 1.9, 0.7] };
};

const bakery: Make = (k) => {
  k.at(-0.42, 0, -0.14, () => {
    cabin(k, { w: 1.62, d: 1.14, h: 0.6, y: 0.12, base: 'stone', color: C.logPale });
    roof(k, { w: 1.62, d: 1.14, h: 0.58, y: 0.72, style: 'shingle', color: '#a96a42', boards: C.white, horse: true });
    door(k, 0.42, 0.12, 0.62, 0, { h: 0.42, frame: C.white });
    win(k, -0.4, 0.34, 0.62, 0, { w: 0.34, h: 0.22, shutter: '#a8443a' });
    k.box(0.5, 0.035, 0.16, -0.4, 0.3, 0.7, C.trim);
    for (let i = 0; i < 4; i++) k.blob(0.055, 0.04, 0.04, -0.56 + i * 0.11, 0.37, 0.71, '#c98a3f', { rough: 0.1 });
  });
  // Большая глиняная печь
  k.at(0.92, 0, -0.16, () => {
    k.box(0.86, 0.5, 0.92, 0, -0.28, 0, C.stone);
    k.blob(0.42, 0.42, 0.45, 0, 0.28, 0, '#d3a883', { rough: 0.08, detail: 1 });
    k.box(0.3, 0.24, 0.12, 0, 0.22, 0.42, C.brick);
    k.box(0.18, 0.15, 0.05, 0, 0.24, 0.47, '#ff9a3c', { glow: 1, vary: 0 });
  });
  sack(k, 0.5, 0.74, 0, 1.2, '#e8dfc9');
  sack(k, 0.66, 0.68, 0, 1.1, '#e8dfc9');
  basket(k, -1.26, 0.76, '#c98a3f', 0, 1.2);
  return { smoke: [chimney(k, 0.92, -0.34, 0.5, 1.42, C.clay, 0.1)] };
};

const chicken = (k: Kit, x: number, z: number, ry: number, color: string) =>
  k.at(x, 0, z, () => {
    k.blob(0.1, 0.085, 0.12, 0, 0.1, 0, color, { rough: 0.3 });
    k.blob(0.055, 0.055, 0.055, 0, 0.19, 0.09, color, { rough: 0.3 });
    k.cone(0.02, 0.004, 0.05, 6, 0, 0.185, 0.16, '#e08a3e', { rx: PI / 2 });
    k.blob(0.03, 0.035, 0.03, 0, 0.255, 0.08, '#c2433a', { detail: -1 });
    k.cone(0.07, 0.02, 0.12, 7, 0, 0.15, -0.11, color, { rx: -0.7 });
  }, ry, 1.35);

const coop: Make = (k) => {
  // Курятник на сваях: трап к лазу, дворик с оградкой и кормушкой
  k.at(-0.35, 0, -0.35, () => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.08, 0.4, 0.08, x * 0.34, 0.02, z * 0.3, C.logDark);
    k.box(0.85, 0.42, 0.72, 0, 0.42, 0, C.plank, { vary: 0.08 });
    roof(k, { w: 0.95, d: 0.82, h: 0.34, y: 0.84, style: 'plank', over: 0.1, color: C.tes });
    k.box(0.3, 0.3, 0.04, 0.15, 0.36, 0.37, C.plankDark);
    k.box(0.34, 0.04, 0.7, 0.15, 0.18, 0.66, C.plank, { rx: 0.55 });
  });
  fence(k, -0.95, 0.4, -0.05, 0.4, { h: 0.16, color: C.logDark });
  fence(k, 0.35, 0.4, 0.95, 0.4, { h: 0.16, color: C.logDark });
  fence(k, -0.95, 0.4, -0.95, 0.98, { h: 0.16, color: C.logDark });
  fence(k, 0.95, 0.4, 0.95, 0.98, { h: 0.16, color: C.logDark });
  k.at(0.3, 0, 0.72, () => {
    k.box(0.55, 0.12, 0.22, 0, 0.06, 0, C.plankDark);
    for (let i = 0; i < 3; i++) k.blob(0.07, 0.06, 0.07, -0.16 + i * 0.16, 0.2, 0, '#e08a3e', { detail: -1, rough: 0.3 });
  });
  chicken(k, 0.02, 0.6, 0.6, '#f2ede2');
  chicken(k, 0.62, 0.85, -1.9, '#b07a4a');
  chicken(k, -0.55, 0.8, 2.4, '#cbb9a0');
  stones(k, 0.15, 0.75, 6, 0.4, C.thatch, 0.03);
};

const cow = (k: Kit, x: number, z: number, ry: number, body: string, patch?: string) =>
  k.at(x, 0, z, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.09, 0.34, 0.09, sx * 0.2, 0, sz * 0.3, '#5d4a38');
    k.blob(0.34, 0.3, 0.62, 0, 0.52, 0, body, { rough: 0.12 });
    if (patch) k.blob(0.2, 0.16, 0.3, 0.24, 0.58, -0.08, patch, { rough: 0.35 });
    k.at(0, 0.62, 0.62, () => {
      k.box(0.3, 0.3, 0.34, 0, -0.05, 0, body, { vary: 0.06 });
      k.box(0.24, 0.18, 0.14, 0, -0.14, 0.2, '#caa08e');
      for (const s of [-1, 1]) {
        k.cone(0.035, 0.008, 0.16, 6, s * 0.14, 0.12, 0.02, '#e3d7bd', { rz: -s * 0.7 });
        k.box(0.12, 0.05, 0.07, s * 0.21, 0.02, 0.02, body);
        k.box(0.06, 0.05, 0.03, s * 0.08, 0.03, 0.18, '#2c2320', { vary: 0 });
      }
    });
    k.box(0.05, 0.42, 0.05, 0.16, 0.3, -0.58, body, { rx: 0.3 });
    k.blob(0.06, 0.09, 0.06, 0.22, 0.24, -0.66, '#4a3826', { rough: 0.4 });
  }, ry);

const cattle: Make = (k) => {
  // Выгул: грязная подстилка, две коровы, кормушка с репой, стог сена и бочка
  k.box(2.3, 0.05, 2.3, 0, 0, 0, C.soil, { vary: 0.15 });
  const F = 1.18;
  fence(k, -F, -F, F, -F, { h: 0.4, color: C.logDark });
  fence(k, -F, -F, -F, F, { h: 0.4, color: C.logDark });
  fence(k, F, -F, F, F, { h: 0.4, color: C.logDark });
  fence(k, -F, F, -0.3, F, { h: 0.4, color: C.logDark });
  fence(k, 0.42, F, F, F, { h: 0.4, color: C.logDark });
  cow(k, -0.45, 0.35, 0.5, '#96684a');
  cow(k, 0.55, -0.45, -0.7, '#d8cfc0', '#a5714b');
  k.at(-0.5, 0, -0.82, () => {
    k.box(0.85, 0.2, 0.3, 0, 0.08, 0, C.plankDark);
    for (let i = 0; i < 4; i++) k.blob(0.09, 0.08, 0.09, -0.28 + i * 0.19, 0.3, 0.02, '#e08a3e', { detail: -1, rough: 0.3 });
    for (let i = 0; i < 3; i++) k.blob(0.07, 0.05, 0.07, -0.2 + i * 0.2, 0.36, -0.03, C.leaf, { detail: -1 });
  });
  k.cone(0.36, 0.04, 0.6, 9, 0.88, 0, -0.78, C.thatch, { vary: 0.12 });
  barrel(k, 0.92, 0.88);
};

const lumberjack: Make = (k) => {
  k.at(-0.32, 0, -0.36, () => {
    cabin(k, { w: 0.92, d: 0.82, h: 0.46, color: C.log });
    roof(k, { w: 0.92, d: 0.82, h: 0.46, y: 0.54, style: 'plank', boards: C.trim });
    door(k, 0.18, 0.08, 0.46, 0, { w: 0.22, h: 0.36 });
    win(k, -0.24, 0.24, 0.46, 0, { w: 0.13, h: 0.13, frame: C.trim });
  });
  logPile(k, 0.6, -0.38, 4, 0.8, 0.068);
  // Козлы с бревном
  k.at(0.46, 0, 0.6, () => {
    for (const x of [-0.2, 0.2]) for (const s of [-1, 1]) k.box(0.035, 0.36, 0.035, x, -0.02, s * 0.07, C.logPale, { rx: s * 0.45 });
    k.log(0.66, 0.062, 0, 0.27, 0, 'x', C.log);
  }, -0.2);
  // Колода с топором
  k.cone(0.13, 0.12, 0.16, 8, -0.48, 0, 0.58, C.logDark);
  k.cone(0.115, 0.115, 0.01, 8, -0.48, 0.16, 0.58, '#d6b27c');
  k.box(0.025, 0.24, 0.025, -0.44, 0.18, 0.58, C.logPale, { rz: -0.8 });
  k.box(0.09, 0.07, 0.022, -0.5, 0.16, 0.58, '#9aa1ab', { rz: -0.8 });
  for (let i = 0; i < 6; i++) k.box(0.13, 0.03, 0.045, -0.7 + k.rng.next() * 0.45, 0, 0.72 + k.rng.next() * 0.18, '#d6b27c', { ry: k.rng.next() * 3 });
};

const forester: Make = (k) => {
  k.at(0.26, 0, -0.36, () => {
    cabin(k, { w: 0.96, d: 0.82, h: 0.46, color: C.logDark });
    roof(k, { w: 0.96, d: 0.82, h: 0.5, y: 0.54, style: 'shingle', color: C.green, boards: C.trim, front: true });
    door(k, 0.18, 0.08, 0.46, 0, { w: 0.22, h: 0.36 });
    win(k, -0.22, 0.24, 0.46, 0, { w: 0.13, h: 0.13, frame: C.trim, shutter: '#4d7d5a' });
  });
  // Питомник
  for (let j = 0; j < 2; j++) {
    k.box(0.9, 0.06, 0.24, -0.32, 0, 0.44 + j * 0.32, C.soil);
    for (let i = 0; i < 5; i++) {
      const x = -0.68 + i * 0.18;
      const s = 0.8 + k.rng.next() * 0.5;
      k.cone(0.07 * s, 0, 0.18 * s, 6, x, 0.05, 0.44 + j * 0.32, j ? '#7ba24c' : '#477a4c', { vary: 0.2 });
    }
  }
  barrel(k, -0.62, -0.3, 0, 1.25);
  k.box(0.03, 0.5, 0.03, -0.42, 0, -0.5, C.logPale, { rx: 0.2 });
  k.box(0.1, 0.13, 0.02, -0.42, 0, -0.5, '#9aa1ab', { rx: 0.2 });
};

const quarry: Make = (k) => {
  k.cone(1.42, 1.34, 0.03, 9, 0, 0, 0, '#a7a194', { vary: 0 });
  // Уступы
  for (let i = 0; i < 9; i++) {
    const a = PI * (0.98 + (i / 8) * 1.04);
    const r = 1.06;
    k.box(0.5, 0.34 + k.rng.next() * 0.42, 0.42, Math.cos(a) * r, -0.05, Math.sin(a) * r * 0.86 - 0.1, i % 2 ? C.stone : C.stonePale, { ry: -a, vary: 0.2 });
  }
  for (let i = 0; i < 5; i++) {
    const a = PI * (1.12 + i * 0.19);
    k.box(0.36, 0.24, 0.3, Math.cos(a) * 0.68, 0, Math.sin(a) * 0.6, i % 2 ? C.stonePale : C.stoneDark, { ry: -a + 0.2, vary: 0.2 });
  }
  // Журавль с блоком
  k.at(0.5, 0, 0.25, () => {
    for (const s of [-1, 1]) k.box(0.07, 1.36, 0.07, s * 0.16, 0, 0, C.logPale, { rz: s * 0.11 });
    k.box(0.07, 1.3, 0.07, 0, 0, -0.22, C.logDark, { rx: 0.17 });
    k.box(1.44, 0.07, 0.07, -0.24, 1.2, 0, C.log, { rz: 0.28 });
    k.box(0.018, 0.74, 0.018, -0.86, 0.42, 0, '#c9b68b');
    k.box(0.24, 0.17, 0.2, -0.86, 0.27, 0, C.stonePale, { ry: 0.4 });
  });
  for (const [x, y, z] of [[-0.9, 0, 0.92], [-0.6, 0, 0.98], [-0.76, 0.17, 0.95], [0.96, 0, 1.02]]) k.box(0.27, 0.16, 0.2, x, y, z, C.stonePale, { ry: x, vary: 0.16 });
  stones(k, 0.1, 0.96, 7, 0.24, C.stone, 0.06);
  k.at(1.02, 0, -0.42, () => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.06, 0.62, 0.06, x * 0.28, 0, z * 0.28, C.logPale);
    roof(k, { w: 0.62, d: 0.62, h: 0.26, y: 0.6, over: 0.1 });
    k.box(0.4, 0.2, 0.2, 0, 0, 0, C.plank);
  });
};

const claypit: Make = (k) => {
  k.cone(1.38, 1.26, 0.035, 10, 0, 0, 0.02, '#b9774c', { vary: 0 });
  k.cone(0.92, 0.84, 0.05, 9, -0.3, 0.02, -0.2, '#a5623c', { vary: 0 });
  k.cone(0.52, 0.5, 0.05, 8, -0.36, 0.05, -0.22, '#8f5233', { vary: 0 });
  for (let i = 0; i < 9; i++) {
    const a = PI * (0.9 + (i / 8) * 1.2);
    k.blob(0.26, 0.17, 0.2, Math.cos(a) * 1.1 - 0.1, 0.08, Math.sin(a) * 1.02 - 0.08, i % 2 ? '#c2814f' : '#ad6a42', { rough: 0.35, ry: -a, vary: 0.15 });
  }
  // Навес с сохнущими кирпичами
  k.at(0.84, 0, -0.36, () => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.06, 0.64, 0.06, x * 0.36, 0, z * 0.5, C.logPale);
    roof(k, { w: 0.8, d: 1.08, h: 0.3, y: 0.62, style: 'thatch', over: 0.1, front: true });
    for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) k.box(0.14, 0.06, 0.1, -0.16 + (j % 2) * 0.05 + (i % 2) * 0.24, j * 0.065, -0.34 + i * 0.16, C.clay, { vary: 0.16 });
  });
  k.at(0.3, 0, 0.86, () => {
    k.box(0.34, 0.03, 0.24, 0, 0.13, 0, C.plank);
    for (const s of [-1, 1]) k.box(0.36, 0.1, 0.02, 0, 0.15, s * 0.12, C.plankDark);
    k.box(0.44, 0.025, 0.025, 0.3, 0.13, 0.1, C.logPale);
    k.box(0.44, 0.025, 0.025, 0.3, 0.13, -0.1, C.logPale);
    k.cone(0.09, 0.09, 0.03, 8, -0.22, 0.09, -0.015, C.logDark, { rx: PI / 2 });
    k.blob(0.14, 0.09, 0.1, 0, 0.2, 0, '#c2814f', { rough: 0.3 });
  }, 0.5);
  k.blob(0.24, 0.19, 0.22, -0.96, 0.1, 0.86, '#c2814f', { rough: 0.3 });
  k.box(0.03, 0.5, 0.03, -0.74, 0.02, 0.76, C.logPale, { rz: 0.35 });
};

const mine: Make = (k) => {
  k.cone(1.4, 1.32, 0.03, 9, 0, 0, 0.05, '#978b7c', { vary: 0 });
  const rocks: [number, number, number, number, number][] = [
    [0, 0.42, -0.86, 0.86, 0.66], [-0.76, 0.26, -0.6, 0.56, 0.5], [0.78, 0.28, -0.62, 0.56, 0.54], [-0.4, 0.66, -0.96, 0.5, 0.44], [0.42, 0.62, -0.92, 0.46, 0.46], [-1.12, 0.14, -0.14, 0.32, 0.3], [1.14, 0.14, -0.16, 0.32, 0.32],
  ];
  for (const [x, y, z, r, h] of rocks) k.blob(r, h, r * 0.8, x, y, z, y > 0.5 ? C.stonePale : C.stone, { rough: 0.3, detail: 1, vary: 0.1 });
  // Портал
  k.box(0.66, 0.72, 0.5, 0, 0, -0.12, '#1d1a1a', { vary: 0 });
  for (const s of [-1, 1]) k.box(0.13, 0.78, 0.14, s * 0.38, 0, 0.16, C.log);
  k.box(1.02, 0.14, 0.18, 0, 0.76, 0.16, C.log);
  k.box(0.9, 0.08, 0.5, 0, 0.88, -0.02, C.plankDark);
  k.box(0.09, 0.12, 0.09, 0.5, 0.58, 0.26, '#e8b04a', { glow: 1 });
  // Рельсы и вагонетка
  for (const s of [-1, 1]) k.box(0.03, 0.03, 1.3, s * 0.13, 0.05, 0.7, C.iron);
  for (let i = 0; i < 6; i++) k.box(0.42, 0.03, 0.07, 0, 0.025, 0.2 + i * 0.22, C.logDark);
  k.at(0, 0.08, 0.78, () => {
    k.box(0.36, 0.2, 0.42, 0, 0.06, 0, C.plankDark);
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.cone(0.06, 0.06, 0.03, 8, x * 0.15, 0.03, z * 0.13, C.iron, { rz: PI / 2 });
    stones(k, 0, 0, 8, 0.12, C.ore, 0.07);
  });
  k.at(0, 0.18, 0.78, () => stones(k, 0, 0, 7, 0.12, C.ore, 0.07));
  stones(k, -0.86, 0.72, 14, 0.3, C.coal, 0.1);
  stones(k, 0.86, 0.72, 14, 0.3, C.ore, 0.1);
};

const potter: Make = (k) => {
  k.at(-0.46, 0, -0.16, () => {
    cabin(k, { w: 1.52, d: 1.12, h: 0.56, y: 0.1, color: C.logPale });
    roof(k, { w: 1.52, d: 1.12, h: 0.54, y: 0.66, style: 'thatch', over: 0.15 });
    door(k, 0.46, 0.1, 0.61, 0, { h: 0.4 });
    win(k, -0.02, 0.3, 0.61, 0, { w: 0.18, h: 0.18, frame: C.trim, shutter: C.blue });
    win(k, -0.48, 0.3, 0.61, 0, { w: 0.18, h: 0.18, frame: C.trim, shutter: C.blue });
  });
  // Горн
  k.at(0.94, 0, -0.2, () => {
    k.cone(0.5, 0.46, 0.46, 9, 0, -0.26, 0, C.stone);
    for (let i = 0; i < 6; i++) k.cone(0.44 - i * 0.052, 0.4 - i * 0.052, 0.13, 9, 0, 0.2 + i * 0.128, 0, i % 2 ? C.clay : '#a8623f', { vary: 0.1 });
    k.box(0.22, 0.2, 0.1, 0, 0.06, 0.43, C.brick);
    k.box(0.13, 0.12, 0.04, 0, 0.08, 0.48, '#ff9a3c', { glow: 1, vary: 0 });
  });
  // Полка с посудой
  k.at(-0.8, 0, 0.78, () => {
    k.box(0.9, 0.035, 0.18, 0, 0.14, 0, C.plank);
    for (const s of [-1, 1]) k.box(0.04, 0.16, 0.16, s * 0.38, -0.01, 0, C.plankDark);
    for (let i = 0; i < 5; i++) {
      const c = i % 2 ? C.white : C.clay;
      k.cone(0.04, 0.066, 0.07, 7, -0.34 + i * 0.17, 0.175, 0, c);
      k.cone(0.066, 0.034, 0.055, 7, -0.34 + i * 0.17, 0.245, 0, c);
      if (i % 2) k.cone(0.068, 0.068, 0.018, 7, -0.34 + i * 0.17, 0.236, 0, C.blue, { vary: 0 });
    }
  });
  k.blob(0.16, 0.12, 0.14, 0.5, 0.08, 0.74, '#b9774c', { rough: 0.3 });
  return { smoke: [[0.94, 1.02, -0.2]] };
};

const brewery: Make = (k) => {
  k.at(-0.38, 0, -0.14, () => {
    cabin(k, { w: 1.68, d: 1.16, h: 0.64, y: 0.14, base: 'stone' });
    roof(k, { w: 1.68, d: 1.16, h: 0.56, y: 0.78, style: 'plank', boards: C.white, color: '#7f7350', horse: true });
    door(k, 0.38, 0.14, 0.63, 0, { w: 0.34, h: 0.46, frame: C.white });
    win(k, -0.36, 0.38, 0.63, 0, { w: 0.18, h: 0.2, shutter: '#4d7d5a' });
  });
  // Медный чан под навесом
  k.at(1.0, 0, -0.22, () => {
    k.cone(0.34, 0.36, 0.3, 10, 0, -0.1, 0, C.stoneDark);
    k.cone(0.32, 0.34, 0.34, 10, 0, 0.2, 0, '#c07a45', { vary: 0.05 });
    k.cone(0.34, 0.12, 0.16, 10, 0, 0.54, 0, '#cf8a52', { vary: 0.05 });
    k.cone(0.07, 0.06, 0.3, 8, 0, 0.7, 0, '#c07a45');
    k.cone(0.35, 0.35, 0.03, 10, 0, 0.36, 0, C.iron);
  });
  for (let i = 0; i < 3; i++) barrel(k, -1.0 + i * 0.24, 0.78, 0, 1.3, true);
  for (let i = 0; i < 2; i++) barrel(k, -0.88 + i * 0.24, 0.78, 0.2, 1.3, true);
  barrel(k, 0.62, 0.76, 0, 1.35);
  sack(k, 0.92, 0.7, 0, 1.2, '#d9b860');
  sack(k, 1.12, 0.66, 0, 1.2, '#d9b860');
  return { smoke: [[1.0, 1.04, -0.22]] };
};

const smelter: Make = (k) => {
  k.cone(1.4, 1.36, 0.03, 8, 0, 0, 0, '#8d8578', { vary: 0 });
  k.at(-0.42, 0, -0.42, () => {
    for (let i = 0; i < 5; i++) {
      const s = 1.24 - i * 0.07;
      k.box(s, 0.21, s, 0, -0.05 + i * 0.2, 0, i % 2 ? C.stone : C.stoneDark, { vary: 0.12 });
    }
    for (let i = 0; i < 6; i++) {
      const s = 0.66 - i * 0.05;
      k.box(s, 0.22, s, 0, 0.93 + i * 0.21, 0, i % 2 ? C.brick : '#934a37', { vary: 0.1 });
    }
    k.box(0.5, 0.05, 0.5, 0, 2.18, 0, C.stonePale);
    k.box(0.46, 0.44, 0.1, 0, 0.1, 0.6, C.stonePale);
    k.box(0.3, 0.32, 0.06, 0, 0.12, 0.64, '#ff7a24', { glow: 1, vary: 0 });
    k.box(0.18, 0.04, 0.5, 0, 0.06, 0.84, '#ff9a3c', { glow: 0.8, vary: 0 });
  });
  // Мехи и навес
  k.at(0.86, 0, -0.44, () => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.07, 0.78, 0.07, x * 0.4, 0, z * 0.52, C.logDark);
    roof(k, { w: 0.92, d: 1.16, h: 0.32, y: 0.76, over: 0.12, style: 'plank' });
    k.box(0.5, 0.28, 0.36, -0.12, 0.12, 0, '#7d4c34');
    k.box(0.52, 0.04, 0.38, -0.12, 0.4, 0, C.plank);
    k.box(0.05, 0.05, 0.5, 0.2, 0.46, 0, C.logPale);
  });
  stones(k, 0.86, 0.82, 14, 0.28, C.coal, 0.1);
  stones(k, -1.0, 0.8, 12, 0.24, C.ore, 0.09);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 3 - j; i++) k.box(0.2, 0.07, 0.09, 0.02 + i * 0.03, j * 0.07, 1.0 + i * 0.11 + j * 0.05, '#8d96a3');
  return { smoke: [[-0.42, 2.26, -0.42]] };
};

const smithy: Make = (k) => {
  k.at(-0.5, 0, -0.18, () => {
    k.box(1.44, 0.98, 0.94, 0, -0.28, -0.05, C.stone, { vary: 0.05 });
    for (let i = 0; i < 12; i++) k.box(0.22, 0.1, 0.02, -0.56 + (i % 4) * 0.36 + (Math.floor(i / 4) % 2) * 0.1, 0.06 + Math.floor(i / 4) * 0.2, 0.42, i % 2 ? C.stonePale : C.stoneDark);
    roof(k, { w: 1.5, d: 1.08, h: 0.52, y: 0.7, style: 'shingle', color: '#6d5a50', boards: C.trim });
    win(k, -0.36, 0.3, 0.43, 0, { w: 0.18, h: 0.18, frame: C.trim });
  });
  door(k, -0.12, 0, 0.28, 0, { w: 0.28, h: 0.46 });
  // Открытая кузня
  k.at(0.82, 0, -0.12, () => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.08, 0.74, 0.08, x * 0.48, 0, z * 0.5, C.logDark);
    roof(k, { w: 1.06, d: 1.12, h: 0.34, y: 0.72, over: 0.12, style: 'shingle', color: '#6d5a50', front: true, boards: C.trim });
    k.box(0.56, 0.36, 0.42, 0, -0.04, -0.22, C.brick);
    k.box(0.36, 0.05, 0.26, 0, 0.32, -0.22, '#ff7a24', { glow: 1, vary: 0 });
    stones(k, 0, -0.22, 5, 0.12, C.coal, 0.05);
    k.cone(0.12, 0.11, 0.17, 8, 0.02, 0, 0.36, C.logDark);
    k.box(0.12, 0.08, 0.1, 0.02, 0.17, 0.36, C.iron);
    k.box(0.28, 0.06, 0.12, 0.02, 0.25, 0.36, C.iron);
  });
  barrel(k, 0.12, 0.72, 0, 1.2);
  k.cone(0.2, 0.2, 0.04, 9, -1.28, 0.2, 0.42, C.logDark, { rx: PI / 2 - 0.25 });
  k.box(0.6, 0.03, 0.12, -0.72, 0.16, 0.74, C.plank);
  for (const s of [-1, 1]) k.box(0.04, 0.18, 0.1, -0.72 + s * 0.24, -0.02, 0.74, C.plankDark);
  for (let i = 0; i < 4; i++) k.box(0.025, 0.14, 0.025, -0.92 + i * 0.13, 0.19, 0.74, '#9aa1ab', { rz: 0.4 });
  return { smoke: [chimney(k, 0.82, -0.52, 0.8, 1.66, C.brick, 0.12)] };
};

const charcoal: Make = (k) => {
  // Насыпь угля: книзу графит, кверху сереет зола, у основания — выжженная земля
  k.at(0.14, 0, -0.16, () => {
    k.box(1.24, 0.05, 1.24, 0, 0.02, 0, C.soil, { vary: 0.12 });
    const tones = ['#4c453f', '#5d564f', '#6f675e', '#857c72'];
    for (let i = 0; i < 4; i++) {
      const s = 1.02 - i * 0.2;
      k.box(s, 0.13, s, 0, 0.065 + i * 0.12, 0, tones[i], { vary: 0.1 });
    }
    k.cone(0.3, 0.04, 0.42, 9, 0, 0.5, 0, '#857c72', { vary: 0.08 });
    k.box(0.26, 0.05, 0.26, 0.3, 0.03, 0.3, '#ff7a24', { glow: 1, vary: 0 });
    k.box(0.16, 0.05, 0.16, -0.34, 0.03, 0.22, '#ff9a3d', { glow: 1, vary: 0 });
  });
  logPile(k, -0.74, 0.48, 3, 0.6, 0.06);
  stones(k, 0.8, 0.7, 7, 0.2, C.stoneDark, 0.08);
  fence(k, -0.98, -0.66, -0.98, 0.42, { color: C.logDark });
  return { smoke: [[0.14, 1.0, -0.16]] };
};

const carpenter: Make = (k) => {
  // Избушка-мастерская
  k.at(-0.55, 0, -0.2, () => {
    cabin(k, { w: 1.5, d: 1.1, h: 0.56, y: 0.1, color: C.logPale });
    roof(k, { w: 1.5, d: 1.1, h: 0.52, y: 0.66, style: 'thatch', over: 0.15 });
    door(k, 0.4, 0.1, 0.6, 0, { h: 0.4 });
    win(k, -0.25, 0.32, 0.6, 0, { w: 0.18, h: 0.18, frame: C.trim, shutter: C.blue });
  });
  // Открытый навес с верстаком: рукоять из дерева, головка из камня
  k.at(0.95, 0, -0.15, () => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.07, 0.72, 0.07, x * 0.45, 0, z * 0.48, C.logDark);
    roof(k, { w: 1.0, d: 1.08, h: 0.3, y: 0.7, over: 0.14, style: 'plank' });
    k.box(0.78, 0.07, 0.34, 0, 0.3, 0.05, C.plank);
    for (const s of [-1, 1]) k.box(0.06, 0.3, 0.28, s * 0.32, 0.12, 0.05, C.plankDark);
    k.cone(0.05, 0.045, 0.42, 7, -0.18, 0.37, 0.05, C.logPale, { rz: PI / 2 });
    k.box(0.1, 0.07, 0.05, 0.08, 0.38, 0.05, '#8d96a3');
    k.box(0.04, 0.22, 0.04, 0.24, 0.42, 0.16, C.logPale, { rz: 0.5 });
    k.box(0.09, 0.06, 0.04, 0.3, 0.5, 0.16, '#8d96a3', { rz: 0.5 });
  });
  // Козлы с бревном перед навесом
  k.at(-0.1, 0, 0.62, () => {
    for (const s of [-1, 1]) {
      k.box(0.05, 0.34, 0.05, s * 0.3, 0.1, -0.09, C.logDark, { rx: 0.4 });
      k.box(0.05, 0.34, 0.05, s * 0.3, 0.1, 0.09, C.logDark, { rx: -0.4 });
    }
    k.cone(0.07, 0.07, 0.85, 8, 0, 0.3, 0, C.logPale, { rz: PI / 2 });
  });
  logPile(k, -1.05, 0.55, 3, 0.55, 0.06);
  stones(k, 1.15, 0.62, 10, 0.24, C.stone, 0.09);
  return { smoke: [chimney(k, -1.05, -0.62, 0.95, 1.65, C.stone, 0.12)] };
};

const tower: Make = (k) => {
  // Сторожевая вышка: четыре сваи с обвязкой, лестница, изба на площадке, флаг
  for (const x of [-0.55, 0.55]) for (const z of [-0.55, 0.55]) k.box(0.15, 1.5, 0.15, x, 0.75, z, C.logDark);
  for (const y of [0.45, 0.95]) {
    k.box(1.25, 0.08, 0.08, 0, y, 0.55, C.logDark);
    k.box(1.25, 0.08, 0.08, 0, y, -0.55, C.logDark);
    k.box(0.08, 0.08, 1.25, 0.55, y, 0, C.logDark);
    k.box(0.08, 0.08, 1.25, -0.55, y, 0, C.logDark);
  }
  for (let i = 0; i < 6; i++) k.box(0.52, 0.05, 0.17, 0, 0.3 + i * 0.24, 0.82 - i * 0.12, C.plank);
  k.box(1.72, 0.09, 1.72, 0, 1.52, 0, C.plankDark);
  // Ограждение площадки, спереди разрыв под лестницу
  k.at(0, 1.56, 0, () => {
    fence(k, -0.82, 0.82, -0.3, 0.82, { h: 0.34, color: C.logPale, step: 0.18 });
    fence(k, 0.3, 0.82, 0.82, 0.82, { h: 0.34, color: C.logPale, step: 0.18 });
    fence(k, -0.82, 0.82, -0.82, -0.82, { h: 0.34, color: C.logPale, step: 0.18 });
    fence(k, 0.82, 0.82, 0.82, -0.82, { h: 0.34, color: C.logPale, step: 0.18 });
    fence(k, -0.82, -0.82, 0.82, -0.82, { h: 0.34, color: C.logPale, step: 0.18 });
  });
  // Избушка стражи на площадке
  k.at(0, 1.56, -0.28, () => {
    cabin(k, { w: 1.3, d: 0.95, h: 0.6, y: 0.02, color: C.logPale });
    roof(k, { w: 1.3, d: 0.95, h: 0.48, y: 0.64, over: 0.16, style: 'plank' });
    door(k, 0.3, 0.03, 0.52, 0, { h: 0.4, w: 0.36 });
    win(k, -0.32, 0.28, 0.52, 0, { w: 0.18, h: 0.18, frame: C.trim });
  });
  // Шест с флагом, бочка и поленница у основания
  k.box(0.05, 0.95, 0.05, 0.68, 2.05, -0.68, C.logDark);
  k.box(0.44, 0.25, 0.02, 0.92, 2.38, -0.68, '#c8402f', { vary: 0.05 });
  barrel(k, -0.78, 0.66);
  logPile(k, 0.8, 0.62, 3, 0.5, 0.06);
  return {};
};

const MAKE: Record<Kind, Make[]> = {
  townhall: [hall1, hall2, hall3, hall4], house: [house1, house2, house3], warehouse: [warehouse], garden: [garden], school: [school],
  tavern: [tavern], tradepost: [tradepost], gatherer: [gatherer], fisher: [fisher], hunter: [hunter], field: [field],
  mill: [mill], bakery: [bakery], coop: [coop], cattle: [cattle], lumberjack: [lumberjack], forester: [forester], quarry: [quarry], claypit: [claypit],
  mine: [mine], charcoal: [charcoal], potter: [potter], brewery: [brewery], smelter: [smelter], smithy: [smithy], carpenter: [carpenter], tower: [tower],
};

export const HOUSE_VARIANTS = 3;

const cache = new Map<string, Model>();

/** У домов — уровень и вариант отделки, у ратуши — своя модель на каждый уровень. */
export const modelKey = (kind: Kind, lvl = 1, variant = 0) =>
  kind === 'house' ? `house${lvl}${variant}` : kind === 'townhall' ? `townhall${lvl}` : kind;

/** Модель здания; дома отличаются уровнем и вариантом отделки. */
export function buildingModel(kind: Kind, lvl = 1, variant = 0): Model {
  const key = modelKey(kind, lvl, variant);
  let m = cache.get(key);
  if (!m) {
    const k = new Kit(kind.length * 97 + lvl * 13 + variant * 7 + 5);
    const list = MAKE[kind];
    const meta = list[Math.min(lvl, list.length) - 1](k, variant) ?? {};
    const geo = k.build();
    m = { geo, height: geo.boundingBox!.max.y, smoke: meta.smoke ?? [], sails: meta.sails };
    cache.set(key, m);
  }
  return m;
}

/** Крылья мельницы вокруг оси z. */
export function sailsGeometry(): THREE.BufferGeometry {
  const k = new Kit(3);
  k.cone(0.09, 0.07, 0.12, 8, 0, 0, -0.04, C.logDark, { rx: PI / 2 });
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2 + 0.3;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const p = (r: number, o: number, z = 0): V3 => [c * r - s * o, s * r + c * o, z];
    const bar = (r0: number, r1: number, o0: number, o1: number, color: string, z = 0) => {
      const q = [p(r0, o0, z), p(r1, o0, z), p(r1, o1, z), p(r0, o1, z)];
      k.face(q, color);
      k.face([...q].reverse(), color);
    };
    bar(0, 1.12, -0.022, 0.022, C.logDark, 0.02);
    bar(0.3, 1.08, 0.03, 0.27, C.cloth, 0.0);
    for (let j = 0; j < 5; j++) bar(0.3 + j * 0.19, 0.325 + j * 0.19, 0, 0.28, C.logPale, 0.012);
    bar(0.3, 1.09, 0.255, 0.28, C.logPale, 0.012);
  }
  return k.build(0);
}

/** Леса вокруг стройки высотой 1; по вертикали растягиваются под здание. */
export function scaffoldGeometry(w: number, h: number): THREE.BufferGeometry {
  const k = new Kit(w * 10 + h);
  const X = w / 2 - 0.1;
  const Z = h / 2 - 0.1;
  const nx = Math.max(1, Math.round(w / 1.1));
  const nz = Math.max(1, Math.round(h / 1.1));
  for (let i = 0; i <= nx; i++) for (const s of [-1, 1]) k.box(0.05, 1.04, 0.05, -X + (2 * X * i) / nx, -0.02, s * Z, C.logPale);
  for (let i = 1; i < nz; i++) for (const s of [-1, 1]) k.box(0.05, 1.04, 0.05, s * X, -0.02, -Z + (2 * Z * i) / nz, C.logPale);
  for (const y of [0.42, 0.84]) {
    for (const s of [-1, 1]) {
      k.box(2 * X + 0.1, 0.028, 0.16, 0, y, s * Z, C.plank);
      k.box(0.16, 0.028, 2 * Z + 0.1, s * X, y, 0, C.plank);
    }
  }
  return k.build(0);
}

export const footprintOf = (kind: Kind) => [BUILDINGS[kind].w, BUILDINGS[kind].h] as const;
