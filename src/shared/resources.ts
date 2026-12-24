export const RES = [
  'wood',
  'stone',
  'clay',
  'coal',
  'ore',
  'iron',
  'tools',
  'pottery',
  'berries',
  'fish',
  'meat',
  'turnip',
  'wheat',
  'flour',
  'bread',
  'ale',
] as const;

export type Res = (typeof RES)[number];
export type ResMap = Partial<Record<Res, number>>;

export interface ResDef {
  name: string;
  group: 'build' | 'food' | 'raw' | 'goods';
  /** Базовая цена на рынке, монет за единицу. */
  price: number;
  /** Подсказка: откуда берётся. */
  from: string;
}

export const RESOURCES: Record<Res, ResDef> = {
  wood: { name: 'Древесина', group: 'build', price: 2, from: 'Рубят лесорубы. Ею строят и топят дома' },
  stone: { name: 'Камень', group: 'build', price: 3, from: 'Добывают в каменоломне' },
  tools: { name: 'Инструменты', group: 'build', price: 16, from: 'Куют в кузнице. Без них работа идёт медленнее' },
  berries: { name: 'Ягоды', group: 'food', price: 2, from: 'Приносят собиратели, кроме зимы' },
  fish: { name: 'Рыба', group: 'food', price: 2.5, from: 'Ловят рыбаки у воды' },
  meat: { name: 'Дичь', group: 'food', price: 3, from: 'Приносят охотники из густого леса' },
  turnip: { name: 'Репа', group: 'food', price: 1.5, from: 'Растёт на полях, едят сразу' },
  bread: { name: 'Хлеб', group: 'food', price: 4, from: 'Пекут в пекарне из муки' },
  wheat: { name: 'Пшеница', group: 'raw', price: 2, from: 'Растёт на полях. Идёт на муку и эль' },
  flour: { name: 'Мука', group: 'raw', price: 2.5, from: 'Мелют на мельнице из пшеницы' },
  clay: { name: 'Глина', group: 'raw', price: 2, from: 'Копают в глиняном карьере' },
  coal: { name: 'Уголь', group: 'raw', price: 4, from: 'Добывают в шахте. Греет вдвое дольше дров' },
  ore: { name: 'Железная руда', group: 'raw', price: 4, from: 'Добывают в шахте' },
  iron: { name: 'Железо', group: 'raw', price: 10, from: 'Плавят из руды и угля' },
  pottery: { name: 'Керамика', group: 'goods', price: 7, from: 'Лепит гончар. Нужна домам 2-го уровня' },
  ale: { name: 'Эль', group: 'goods', price: 7, from: 'Варят из пшеницы. Нужен трактиру и домам 3-го уровня' },
};

export const FOODS: Res[] = ['berries', 'fish', 'meat', 'turnip', 'bread'];

export const RES_GROUPS: { id: ResDef['group']; name: string }[] = [
  { id: 'build', name: 'Стройка' },
  { id: 'food', name: 'Еда' },
  { id: 'raw', name: 'Сырьё' },
  { id: 'goods', name: 'Товары' },
];

/** Родительный падеж после числительного: «60 камня», «40 глины». */
export const RES_GEN: Record<Res, string> = {
  wood: 'древесины', stone: 'камня', tools: 'инструментов', berries: 'ягод', fish: 'рыбы', meat: 'дичи',
  turnip: 'репы', bread: 'хлеба', wheat: 'пшеницы', flour: 'муки', clay: 'глины', coal: 'угля',
  ore: 'железной руды', iron: 'железа', pottery: 'керамики', ale: 'эля',
};

export const emptyRes = (): Record<Res, number> =>
  Object.fromEntries(RES.map((r) => [r, 0])) as Record<Res, number>;
