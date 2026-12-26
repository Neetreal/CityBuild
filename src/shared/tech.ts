export const TECHS = [
  'farming',
  'forestry',
  'trade',
  'pottery',
  'charcoal',
  'milling',
  'mining',
  'writing',
  'carts',
  'brewing',
  'gardens',
  'metallurgy',
  'rotation',
  'saws',
  'architecture',
  'guilds',
] as const;

export type TechId = (typeof TECHS)[number];

export interface TechDef {
  name: string;
  desc: string;
  era: 0 | 1 | 2;
  cost: number;
  needs: TechId[];
}

/** Технологии эпохи доступны, только когда ратуша улучшена до этого уровня. */
export const HALL_FOR_ERA = [1, 2, 3] as const;

/** Эпоха открывается, когда изучено нужное число технологий предыдущей. */
export const ERAS = [
  { name: 'Тёмные века', need: 0 },
  { name: 'Средневековье', need: 3 },
  { name: 'Расцвет', need: 4 },
] as const;

export const TECH: Record<TechId, TechDef> = {
  farming: { name: 'Земледелие', desc: 'Поля с репой и пшеницей', era: 0, cost: 25, needs: [] },
  forestry: { name: 'Лесничество', desc: 'Лесники сажают новые деревья', era: 0, cost: 25, needs: [] },
  trade: { name: 'Торговые пути', desc: 'Торговый пост: покупка и продажа товаров', era: 0, cost: 35, needs: [] },
  pottery: { name: 'Гончарное дело', desc: 'Глина и керамика. Дома растут до 2-го уровня', era: 0, cost: 40, needs: [] },
  charcoal: { name: 'Углежжение', desc: 'Углежог: дрова дают уголь для печей', era: 0, cost: 25, needs: [] },

  milling: { name: 'Помол зерна', desc: 'Мельница и пекарня: из пшеницы получается хлеб', era: 1, cost: 90, needs: ['farming'] },
  mining: { name: 'Горное дело', desc: 'Шахты с углём и железной рудой', era: 1, cost: 90, needs: [] },
  writing: { name: 'Грамота', desc: 'Школа заметно ускоряет науку', era: 1, cost: 100, needs: [] },
  carts: { name: 'Тачки', desc: 'Жители носят в полтора раза больше', era: 1, cost: 95, needs: [] },
  brewing: { name: 'Пивоварение', desc: 'Пивоварня и трактир: эль и веселье', era: 1, cost: 115, needs: ['farming'] },
  gardens: { name: 'Сады', desc: 'Сады радуют жителей соседних домов', era: 1, cost: 75, needs: [] },

  metallurgy: { name: 'Металлургия', desc: 'Плавильня и кузница: свои инструменты', era: 2, cost: 230, needs: ['mining'] },
  rotation: { name: 'Севооборот', desc: 'Урожай с полей больше на 30%', era: 2, cost: 220, needs: ['farming'] },
  saws: { name: 'Двуручные пилы', desc: 'Древесины и камня добывают на 30% больше', era: 2, cost: 220, needs: [] },
  architecture: { name: 'Зодчество', desc: 'Стройка идёт в полтора раза быстрее. Дома растут до 3-го уровня', era: 2, cost: 300, needs: ['pottery', 'brewing'] },
  guilds: { name: 'Гильдии', desc: 'Мастерские работают на 25% быстрее', era: 2, cost: 340, needs: ['carts'] },
};

/**
 * Ветки дерева технологий по направлениям (образец Oxygen Not Included):
 * колонки дерева, внутри — ряды эпох. Состав техов и эпох не меняет — только раскладка.
 */
export interface BranchDef {
  name: string;
  techs: TechId[];
}

export const BRANCHES: BranchDef[] = [
  { name: 'Пища', techs: ['farming', 'milling', 'brewing', 'rotation'] },
  { name: 'Добыча', techs: ['forestry', 'charcoal', 'mining', 'metallurgy', 'saws'] },
  { name: 'Дом', techs: ['pottery', 'gardens', 'architecture'] },
  { name: 'Город', techs: ['trade', 'writing', 'carts', 'guilds'] },
];

export function eraOf(done: readonly TechId[]): number {
  let era = 0;
  for (let e = 1; e < ERAS.length; e++) {
    const n = done.filter((t) => TECH[t].era === e - 1).length;
    if (n >= ERAS[e].need) era = e;
    else break;
  }
  return era;
}

export function canResearch(id: TechId, done: readonly TechId[], hallLvl = 1): boolean {
  if (done.includes(id)) return false;
  return hallLvl >= HALL_FOR_ERA[TECH[id].era] && TECH[id].era <= eraOf(done) && TECH[id].needs.every((n) => done.includes(n));
}
