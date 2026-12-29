import type { ResMap } from './resources';
import type { TechId } from './tech';

/** Что может лежать или расти на клетке. */
export const Obj = {
  none: 0,
  pine: 1,
  oak: 2,
  birch: 3,
  bush: 4,
  stone: 5,
  clay: 6,
  ore: 7,
  coal: 8,
} as const;
export type ObjType = (typeof Obj)[keyof typeof Obj];

export const isTree = (o: number) => o >= Obj.pine && o <= Obj.birch;
export const isDeposit = (o: number) => o >= Obj.stone;
/** Дерево можно рубить, когда оно выросло. */
export const MATURE = 100;

export const KINDS = [
  'townhall',
  'house',
  'warehouse',
  'garden',
  'school',
  'tavern',
  'tradepost',
  'tower',
  'gatherer',
  'fisher',
  'hunter',
  'field',
  'mill',
  'bakery',
  'coop',
  'cattle',
  'lumberjack',
  'forester',
  'quarry',
  'claypit',
  'mine',
  'charcoal',
  'potter',
  'brewery',
  'smelter',
  'smithy',
  'carpenter',
] as const;
export type Kind = (typeof KINDS)[number];

export type Category = 'town' | 'food' | 'raw' | 'craft';
export const CATEGORIES: { id: Category; name: string }[] = [
  { id: 'town', name: 'Город' },
  { id: 'food', name: 'Еда' },
  { id: 'raw', name: 'Добыча' },
  { id: 'craft', name: 'Ремёсла' },
];

/** Максимальный уровень ратуши: стартовый 1 плюс улучшение в каждую эпоху. */
export const HALL_MAX = 4;
/** Склад ратуша получает за каждый уровень выше первого. */
export const HALL_CAP_STEP = 100;
/**
 * Улучшения ратуши: индекс 0 ведёт со 1-го уровня на 2-й и требует свою эпоху.
 * Каждая эпоха — своё улучшение: сначала строительные ресурсы, потом железо,
 * потом товары.
 */
export const HALL_UPGRADES: { era: 0 | 1 | 2; gold: number; cost: ResMap }[] = [
  { era: 0, gold: 120, cost: { wood: 100, stone: 60, clay: 40 } },
  { era: 1, gold: 250, cost: { ore: 40, tools: 20, stone: 60 } },
  { era: 2, gold: 500, cost: { pottery: 60, ale: 40, tools: 30 } },
];

export interface Recipe {
  in: ResMap;
  out: ResMap;
  ticks: number;
}

export interface BuildingDef {
  name: string;
  desc: string;
  cat: Category;
  w: number;
  h: number;
  cost: ResMap;
  gold?: number;
  /** Объём строительных работ в шагах симуляции. */
  work: number;
  jobs: number;
  tech?: TechId;
  /** Прибавка к вместимости склада на каждый ресурс. */
  cap?: number;
  radius?: number;
  /** Добыча с клеток вокруг здания. */
  gather?: { objs: ObjType[]; ticks: number; amount: number };
  recipe?: Recipe;
  /** Содержание, монет за сезон. */
  upkeep?: number;
  needsWater?: boolean;
  /** Порядок набора рабочих: еда важнее ремёсел. */
  prio: number;
}

export const BUILDINGS: Record<Kind, BuildingDef> = {
  townhall: {
    name: 'Ратуша', desc: 'Сердце города: склад и место сбора. Улучшается за золото и ресурсы: +100 склада и покупка земли на провинцию дальше.',
    cat: 'town', w: 4, h: 4, cost: {}, work: 0, jobs: 0, cap: 200, prio: 0,
  },
  house: {
    name: 'Дом', desc: 'Жильё. Растёт до 2-го и 3-го уровня, если жители довольны и есть товары.',
    cat: 'town', w: 2, h: 2, cost: { wood: 20 }, work: 160, jobs: 0, prio: 0,
  },
  warehouse: {
    name: 'Склад', desc: 'Увеличивает запас каждого ресурса на 150. Ставьте ближе к работе: меньше ходить.',
    cat: 'town', w: 3, h: 3, cost: { wood: 36, stone: 8 }, work: 240, jobs: 0, cap: 150, prio: 0,
  },
  garden: {
    name: 'Сад', desc: 'Делает соседние дома приятнее.',
    cat: 'town', w: 2, h: 2, cost: { wood: 6, stone: 6 }, gold: 20, work: 120, jobs: 0, radius: 7, tech: 'gardens', prio: 0,
  },
  school: {
    name: 'Школа', desc: 'Учителя добывают очки науки.',
    cat: 'town', w: 3, h: 3, cost: { wood: 45, stone: 40 }, work: 480, jobs: 2, upkeep: 4, tech: 'writing', prio: 1,
  },
  tavern: {
    name: 'Трактир', desc: 'Жители приходят веселиться. Тратит эль.',
    cat: 'town', w: 3, h: 3, cost: { wood: 45, stone: 20 }, work: 420, jobs: 1, upkeep: 3, tech: 'brewing', prio: 1,
  },
  tradepost: {
    name: 'Торговый пост', desc: 'Продавайте излишки и покупайте недостающее. Каждый торговец проводит 60 единиц за сезон.',
    cat: 'town', w: 4, h: 3, cost: { wood: 45, stone: 20 }, gold: 60, work: 420, jobs: 2, tech: 'trade', prio: 1,
  },
  tower: {
    name: 'Сторожевая башня', desc: 'Высокая вышка. Стража защищает провинцию, где стоит башня: одна башня держит землю крепче пустой, а стражник со снаряжением втрое сильнее стражника без него. Снаряжение — инструменты: их куёт кузница из железа.',
    cat: 'town', w: 2, h: 2, cost: { wood: 30, stone: 25 }, work: 420, jobs: 3, upkeep: 5, prio: 0,
  },

  gatherer: {
    name: 'Хижина собирателя', desc: 'Собирает ягоды с кустов вокруг. Зимой ягод нет.',
    cat: 'food', w: 2, h: 2, cost: { wood: 16 }, work: 140, jobs: 2, radius: 10,
    gather: { objs: [Obj.bush], ticks: 28, amount: 5 }, prio: 5,
  },
  fisher: {
    name: 'Рыбацкая хижина', desc: 'Ловит рыбу круглый год. Ставьте на берегу.',
    cat: 'food', w: 2, h: 2, cost: { wood: 20 }, work: 160, jobs: 2, radius: 4, needsWater: true, prio: 5,
  },
  hunter: {
    name: 'Охотничья хижина', desc: 'Приносит дичь. Чем гуще лес вокруг, тем больше добыча.',
    cat: 'food', w: 2, h: 2, cost: { wood: 18 }, work: 150, jobs: 2, radius: 10, prio: 5,
  },
  field: {
    name: 'Поле', desc: 'Сеют весной, жнут осенью. Урожай зависит от плодородия земли.',
    cat: 'food', w: 5, h: 5, cost: { wood: 4 }, work: 100, jobs: 2, tech: 'farming', prio: 6,
  },
  mill: {
    name: 'Мельница', desc: 'Мелет пшеницу в муку.',
    cat: 'food', w: 2, h: 2, cost: { wood: 40, stone: 16 }, work: 360, jobs: 1, tech: 'milling',
    recipe: { in: { wheat: 8 }, out: { flour: 8 }, ticks: 110 }, prio: 4,
  },
  bakery: {
    name: 'Пекарня', desc: 'Печёт хлеб. Из одной меры муки выходит почти две буханки.',
    cat: 'food', w: 3, h: 2, cost: { wood: 30, stone: 24 }, work: 320, jobs: 2, tech: 'milling',
    recipe: { in: { flour: 8, wood: 1 }, out: { bread: 15 }, ticks: 150 }, prio: 4,
  },

  coop: {
    name: 'Птичник', desc: 'Куры клюют репу и дают мясо круглый год.',
    cat: 'food', w: 2, h: 2, cost: { wood: 16 }, work: 170, jobs: 1, tech: 'farming', prio: 5,
    recipe: { in: { turnip: 3 }, out: { meat: 2 }, ticks: 200 },
  },
  cattle: {
    name: 'Загон скота', desc: 'Скотина откармливается репой и даёт мясо круглый год.',
    cat: 'food', w: 3, h: 3, cost: { wood: 30, stone: 10 }, work: 380, jobs: 2, tech: 'rotation', prio: 4,
    recipe: { in: { turnip: 8 }, out: { meat: 5 }, ticks: 320 },
  },
  lumberjack: {
    name: 'Хижина лесоруба', desc: 'Рубит взрослые деревья вокруг.',
    cat: 'raw', w: 2, h: 2, cost: { wood: 12 }, work: 120, jobs: 2, radius: 10,
    gather: { objs: [Obj.pine, Obj.oak, Obj.birch], ticks: 40, amount: 5 }, prio: 4,
  },
  forester: {
    name: 'Дом лесника', desc: 'Сажает деревья, чтобы лес не кончался.',
    cat: 'raw', w: 2, h: 2, cost: { wood: 20 }, work: 160, jobs: 1, radius: 8, tech: 'forestry', prio: 2,
  },
  quarry: {
    name: 'Каменоломня', desc: 'Добывает камень. Ставьте рядом с залежами.',
    cat: 'raw', w: 3, h: 3, cost: { wood: 24 }, work: 220, jobs: 3, radius: 7,
    gather: { objs: [Obj.stone], ticks: 60, amount: 4 }, prio: 3,
  },
  claypit: {
    name: 'Глиняный карьер', desc: 'Копает глину. Ставьте рядом с залежами.',
    cat: 'raw', w: 3, h: 3, cost: { wood: 24 }, work: 220, jobs: 2, radius: 7, tech: 'pottery',
    gather: { objs: [Obj.clay], ticks: 45, amount: 5 }, prio: 2,
  },
  mine: {
    name: 'Шахта', desc: 'Добывает уголь и руду. Сначала то, чего на складе меньше.',
    cat: 'raw', w: 3, h: 3, cost: { wood: 50, stone: 20 }, work: 480, jobs: 3, radius: 7, tech: 'mining',
    gather: { objs: [Obj.ore, Obj.coal], ticks: 60, amount: 4 }, prio: 2,
  },
  charcoal: {
    name: 'Углежог', desc: 'Жжёт дрова в уголь. Надёжный уголь, даже если шахта стоит без угля.',
    cat: 'raw', w: 2, h: 2, cost: { wood: 14 }, work: 140, jobs: 1, tech: 'charcoal',
    recipe: { in: { wood: 5 }, out: { coal: 4 }, ticks: 150 }, prio: 2,
  },

  potter: {
    name: 'Гончарная', desc: 'Лепит посуду из глины. С ней дома растут до 2-го уровня.',
    cat: 'craft', w: 3, h: 2, cost: { wood: 30, stone: 16 }, work: 300, jobs: 2, tech: 'pottery',
    recipe: { in: { clay: 6, wood: 1 }, out: { pottery: 5 }, ticks: 170 }, prio: 1,
  },
  brewery: {
    name: 'Пивоварня', desc: 'Варит эль из пшеницы.',
    cat: 'craft', w: 3, h: 2, cost: { wood: 36, stone: 16 }, work: 320, jobs: 2, tech: 'brewing',
    recipe: { in: { wheat: 6 }, out: { ale: 5 }, ticks: 170 }, prio: 1,
  },
  smelter: {
    name: 'Плавильня', desc: 'Плавит железо из руды и угля.',
    cat: 'craft', w: 3, h: 3, cost: { wood: 40, stone: 50 }, work: 480, jobs: 2, tech: 'metallurgy',
    recipe: { in: { ore: 6, coal: 3 }, out: { iron: 4 }, ticks: 190 }, prio: 1,
  },
  smithy: {
    name: 'Кузница', desc: 'Куёт инструменты. Они нужны всем работникам.',
    cat: 'craft', w: 3, h: 2, cost: { wood: 36, stone: 36 }, work: 380, jobs: 2, tech: 'metallurgy',
    recipe: { in: { iron: 3, coal: 1 }, out: { tools: 4 }, ticks: 200 }, prio: 1,
  },
  carpenter: {
    name: 'Столярная мастерская', desc: 'Делает простые инструменты: рукоять из дерева, основа из камня. Проще кузницы, но и хуже.',
    cat: 'craft', w: 3, h: 2, cost: { wood: 28, stone: 14 }, work: 280, jobs: 2, tech: 'forestry',
    recipe: { in: { wood: 6, stone: 3 }, out: { tools: 3 }, ticks: 240 }, prio: 1,
  },
};

/** Дома: вместимость, налог с взрослого за сезон, расход топлива. */
export const HOUSE_LEVELS = [
  { cap: 5, tax: 2, comfort: 50 },
  { cap: 7, tax: 4, comfort: 75 },
  { cap: 9, tax: 7, comfort: 100 },
] as const;

export const ROAD_COST = 1;
/** Перемещение готового здания на новое место, монет. */
export const MOVE_COST = 10;
export const BRIDGE_COST = 8;

export type Rot = 0 | 1 | 2 | 3;

/** Размер следа здания с учётом поворота. */
export function footprint(kind: Kind, rot: number): [number, number] {
  const d = BUILDINGS[kind];
  return rot % 2 ? [d.h, d.w] : [d.w, d.h];
}

/** Клетка следа, где находится дверь. Поворот 0 смотрит на юг (+y). */
export function doorTile(kind: Kind, x: number, y: number, rot: number): [number, number] {
  const [w, h] = footprint(kind, rot);
  if (rot === 0) return [x + (w >> 1), y + h - 1];
  if (rot === 1) return [x + w - 1, y + ((h - 1) >> 1)];
  if (rot === 2) return [x + ((w - 1) >> 1), y];
  return [x, y + (h >> 1)];
}
