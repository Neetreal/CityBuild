// Карточка выбранного здания или жителя.
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { BUILDINGS, HALL_MAX, HALL_UPGRADES, HOUSE_LEVELS, MOVE_COST } from '../../shared/buildings';
import { ADULT_AGE, AGE_PER_YEAR, TICKS_PER_YEAR } from '../../shared/config';
import type { Act, BuildingView, TownView } from '../../shared/protocol';
import { RESOURCES, RES_GEN, type Res, type ResMap } from '../../shared/resources';
import { ERAS, eraOf } from '../../shared/tech';
import { plural } from '../../shared/text';
import { statusOf } from '../control';
import type { Person } from '../game';
import { command, send } from '../net';
import * as S from '../store';
import { scene } from './Hud';
import { BuildPic, Icon, ResPic } from './icons';
import { Meter, Stepper } from './Panels';

const list = (m: ResMap) => (Object.entries(m) as [Res, number][]).filter(([, n]) => n > 0);

function Goods({ m, need }: { m: ResMap; need?: ResMap }) {
  const all = need ? (Object.entries(need) as [Res, number][]).map(([r, n]) => [r, m[r] ?? 0, n] as const) : list(m).map(([r, n]) => [r, n, 0] as const);
  return (
    <span class="goods">
      {all.map(([r, n, of]) => (
        <span class={of && n < of ? 'short' : ''} title={RESOURCES[r].name}><ResPic r={r} size={24} />{Math.floor(n)}{of ? `/${of}` : ''}</span>
      ))}
    </span>
  );
}

const age = (p: Person) => Math.floor(((S.tick.value - p.born) / TICKS_PER_YEAR) * AGE_PER_YEAR);
const years = (n: number) => `${n} ${plural(n, 'год', 'года', 'лет')}`;

const ACTS: Record<Act, string> = {
  idle: 'Свободен', walk: 'Идёт', cut: 'Рубит дерево', pick: 'Собирает ягоды', dig: 'Копает', fish: 'Рыбачит', hunt: 'Охотится',
  plant: 'Сажает дерево', sow: 'Сеет', reap: 'Жнёт', haul: 'Несёт груз', build: 'Строит', craft: 'Мастерит', teach: 'Учит', serve: 'Разливает эль',
  trade: 'Торгует', guard: 'Стоит на страже', march: 'Идёт в поход', eat: 'Обедает', rest: 'Отдыхает', warm: 'Греется', fun: 'Веселится', arrive: 'Прибывает в город',
};

/** Что с этим делать. */
function advice(b: BuildingView): string | null {
  switch (b.st) {
    case 'nostaff': return b.want ? 'Все взрослые заняты. Освободите кого-нибудь или постройте дома для новых жителей.' : 'Вы никого сюда не ставите.';
    case 'full': return 'Продайте излишки или постройте ещё один склад.';
    case 'noale': return 'Эль варят в пивоварне из пшеницы.';
    case 'season': return b.k === 'field' ? 'Сеять начнут весной.' : 'Работа вернётся с весной.';
    case 'notarget':
      if (b.k === 'gatherer') return 'Кусты обобраны, скоро на них появятся новые.';
      if (b.k === 'lumberjack') return 'Поставьте хижину в другом лесу или постройте рядом дом лесника.';
      if (b.k === 'forester') return 'Когда деревья срубят, лесник посадит новые.';
      return 'Залежи кончились. Здание можно снести и поставить у новых.';
    default: return null;
  }
}

export function Inspector() {
  // Читаем счётчик, чтобы карточка обновлялась вместе с миром
  void S.rev.value;
  const s = S.selected.value;
  const g = S.game.now;
  const t = S.town.value;
  if (!s || !g || !t) return null;
  if (s.k === 'b') {
    const b = g.buildings.get(s.id);
    return b ? <BuildingCard key={b.id} b={b} t={t} /> : null;
  }
  const p = g.people.get(s.id);
  return p ? <CitizenCard key={p.id} p={p} /> : null;
}

const shut = () => (S.selected.value = null);

function BuildingCard({ b, t }: { b: BuildingView; t: TownView }) {
  const d = BUILDINGS[b.k];
  const sure = useSignal(false);
  const people = [...S.game.now!.people.values()];
  const inside = b.k === 'house' ? people.filter((p) => p.h === b.id) : people.filter((p) => p.w === b.id);
  const made = list(b.made);
  const prev = list(b.madePrev);
  return (
    <aside class="card-info">
      <header>
        <BuildPic k={b.k} lvl={b.lvl} size={58} />
        <div>
          <h2>{d.name}{(b.k === 'house' || b.k === 'townhall') && b.done && <small> {b.lvl}-й уровень</small>}</h2>
          {b.done ? d.jobs > 0 && <p class={b.st === 'ok' ? 'ok' : 'warn'}>{statusOf(b)}</p> : <p class="dim">Строится: {Math.round(b.p * 100)}%</p>}
        </div>
        <button class="square" title="Закрыть (Esc)" onClick={shut}><Icon n="close" /></button>
      </header>

      {!b.done && (
        <>
          <Meter v={b.p * 100} />
          <p>Материалы: <Goods m={b.got} need={d.cost} /></p>
        </>
      )}

      {b.done && d.jobs > 0 && advice(b) && <p class="dim">{advice(b)}</p>}
      {b.done && d.jobs > 0 && (
        <div class="stepper-row">
          <p>Работники: <b>{b.staff}</b> из {b.want}</p>
          <Stepper v={b.want} max={d.jobs} set={(n) => command({ k: 'staff', id: b.id, n })} label="Сколько нужно работников" />
        </div>
      )}
      {b.done && d.jobs > 0 && (
        <button class="chip" aria-pressed={b.prio} onClick={() => command({ k: 'prio', id: b.id, on: !b.prio })} title="Сюда работников поставят раньше, чем в другие места">
          <Icon n="star" size={18} fill={b.prio} />Набирать в первую очередь
        </button>
      )}

      {b.done && b.k === 'field' && <Field b={b} />}
      {b.done && d.recipe && <p>Сырьё: <Goods m={b.in} need={d.recipe.in} /></p>}
      {b.done && list(b.out).length > 0 && <p>Готово к вывозу: <Goods m={b.out} /></p>}
      {b.done && b.k === 'house' && <House b={b} t={t} n={inside.length} />}
      {b.done && b.k === 'tradepost' && <button class="btn main" onClick={() => (S.panel.value = 'trade')}>Открыть торговлю</button>}
      {b.done && b.k === 'school' && <button class="btn" onClick={() => (S.panel.value = 'science')}>Открыть науку</button>}
      {b.done && b.k === 'tower' && <Tower b={b} t={t} />}
      {b.done && !!d.cap && <button class="btn" onClick={() => (S.panel.value = 'stock')}>Посмотреть запасы</button>}
      {b.done && b.k === 'townhall' && <Hall b={b} t={t} />}
      {(made.length > 0 || prev.length > 0) && (
        <p class="dim">За год: {made.length ? <Goods m={b.made} /> : 'пока ничего'}{prev.length > 0 && <>, за прошлый: <Goods m={b.madePrev} /></>}</p>
      )}

      {inside.length > 0 && (
        <ul class="folk">
          {inside.map((p) => <li><button onClick={() => (S.selected.value = { k: 'c', id: p.id })}>{p.n}<small>{years(age(p))}</small></button></li>)}
        </ul>
      )}

      {b.k !== 'townhall' && (
        <div class="row">
          <button
            class="btn thin" title="Поставить такое же здание с теми же настройками (или Ctrl+клик по зданию)"
            onClick={() => S.setTool({ k: 'build', b: b.k, copy: { want: b.want, prio: b.prio, crop: b.crop ?? 'turnip' } })}
          ><Icon n="copy" size={18} />Копировать</button>
          <button
            class="btn thin" disabled={t.gold < MOVE_COST} title={t.gold < MOVE_COST ? `Нужно ${MOVE_COST} монет` : 'Поднять здание и поставить на новом месте'}
            onClick={() => S.setTool({ k: 'move', id: b.id })}
          ><Icon n="move" size={18} />Переместить · {MOVE_COST} монет</button>
        </div>
      )}
      {b.k !== 'townhall' && (
        <footer>
          {sure.value ? (
            <>
              <button class="btn danger" onClick={() => {
                command({ k: 'raze', id: b.id });
                shut();
              }}>Да, снести</button>
              <button class="btn" onClick={() => (sure.value = false)}>Оставить</button>
            </>
          ) : <button class="btn thin" onClick={() => (sure.value = true)}><Icon n="raze" size={18} />{b.done ? 'Снести' : 'Отменить стройку'}</button>}
        </footer>
      )}
    </aside>
  );
}

/** Сторожевая башня: стража, снаряжение и оборона провинции. */
function Tower({ b, t }: { b: BuildingView; t: TownView }) {
  const eq = Math.min(b.equip, b.staff);
  const def = 2 + eq * 3 + (b.staff - eq);
  return (
    <>
      <p>Снаряжение стражи: <b>{eq}</b> из {b.staff} — каждому стражнику нужен инструмент; без него стражник втрое слабее.</p>
      {b.staff > eq && t.res.tools <= 0 && <p class="warn">На складе нет инструментов: их куёт кузница из железа.</p>}
      <p>Оборона провинции с башней: <b>+{def}</b>. Соседи видят силу ваших башен в «Отношениях».</p>
    </>
  );
}

function Field({ b }: { b: BuildingView }) {
  const p = b.plots ?? '';
  const sown = [...p].filter((c) => c !== '0').length;
  const ripe = [...p].filter((c) => c === '5').length;
  return (
    <>
      <div class="row">
        {(['turnip', 'wheat'] as const).map((c) => (
          <button class="chip" aria-pressed={b.crop === c} onClick={() => command({ k: 'crop', id: b.id, c })} title={sown ? 'Смена культуры уничтожит посевы' : undefined}>
            <ResPic r={c} size={24} />{RESOURCES[c].name}
          </button>
        ))}
      </div>
      <p class="dim">{b.crop === 'wheat' ? 'Пшеница идёт на муку и эль.' : 'Репу едят сразу.'} Засеяно {sown} из 25{ripe > 0 && `, созрело ${ripe}`}.</p>
    </>
  );
}

function Hall({ b, t }: { b: BuildingView; t: TownView }) {
  const up = b.lvl < HALL_MAX ? HALL_UPGRADES[b.lvl - 1] : null;
  const era = eraOf(t.techs);
  const lack = up ? (Object.entries(up.cost) as [Res, number][]).filter(([r, n]) => (t.res[r] ?? 0) < n) : [];
  const noEra = up ? era < up.era : false;
  const noGold = up ? t.gold < up.gold : false;
  const next: string[] = [];
  if (up) {
    if (noEra) next.push(`эпоха «${ERAS[up.era].name}»`);
    if (noGold) next.push(`${up.gold} монет`);
    for (const [r, n] of lack) next.push(`${n} ${RES_GEN[r]}`);
  }
  return (
    <>
      <p>Покупка земли: до {b.lvl} {plural(b.lvl, 'провинции', 'провинций', 'провинций')} от ратуши. Склад ратуши: {200 + 100 * (b.lvl - 1)}.</p>
      {up ? (
        <>
          <p class="dim">До {b.lvl + 1}-го уровня: {up.gold} монет и <Goods m={t.res} need={up.cost} />.</p>
          <button class="btn main" disabled={next.length > 0} onClick={() => command({ k: 'upgrade' })}>Улучшить ратушу</button>
          {next.length > 0 && <p class="warn">Не хватает: {next.join(', ')}.</p>}
        </>
      ) : (
        <p class="dim">Максимальный уровень: склад 500, покупка земли до 4 провинций.</p>
      )}
    </>
  );
}

function House({ b, t, n }: { b: BuildingView; t: TownView; n: number }) {
  const lvl = HOUSE_LEVELS[b.lvl - 1];
  const next: string[] = [];
  if (b.lvl === 1) {
    if (!t.techs.includes('pottery')) next.push('изучить гончарное дело');
    if (n < 3) next.push('не меньше 3 жильцов');
    if (t.happy < 48) next.push('настроение от 48%');
    if (t.res.pottery < 2) next.push('2 керамики на складе');
  } else if (b.lvl === 2) {
    if (!t.techs.includes('architecture')) next.push('изучить зодчество');
    if (t.happy < 55) next.push('настроение от 55%');
    if (t.res.ale < 2) next.push('2 эля на складе');
  }
  return (
    <>
      <p>Жильцов {n} из {lvl.cap}. Налог {lvl.tax} {plural(lvl.tax, 'монета', 'монеты', 'монет')} со взрослого за сезон.</p>
      {!b.warm && <p class="warn">Дом не топится: нет дров или угля</p>}
      {b.lvl < 3 && <p class="dim">{next.length ? `До ${b.lvl + 1}-го уровня: ${next.join(', ')}.` : `Всё готово к ${b.lvl + 1}-му уровню, дом вырастет с новым сезоном.`}</p>}
      {b.lvl > 1 && <p class="dim">Тратит за сезон: {b.lvl === 3 ? 'керамику и эль' : 'керамику'}.</p>}
    </>
  );
}

function CitizenCard({ p }: { p: Person }) {
  const g = S.game.now!;
  useEffect(() => {
    const ask = () => send({ k: 'inspect', id: p.id });
    ask();
    const i = setInterval(ask, 1000);
    return () => clearInterval(i);
  }, [p.id]);
  const years0 = age(p);
  const child = years0 < ADULT_AGE;
  const home = g.buildings.get(p.h);
  const work = g.buildings.get(p.w);
  const d = S.detail.value?.id === p.id ? S.detail.value : null;
  const act = p.now.a !== 'idle' ? ACTS[p.now.a] : child ? 'Играет' : work ? 'Ждёт, когда появится работа' : p.f ? 'Свободна' : 'Свободен';
  const at = p.now.in && !p.moving ? g.buildings.get(p.now.in) : undefined;
  const go = (b: BuildingView) => () => {
    scene.look(b.x + 1, b.y + 1);
    S.selected.value = { k: 'b', id: b.id };
  };
  const rows: [string, number][] = d ? [['Сытость', d.sat], ['Тепло', d.heat], ['Бодрость', d.rest], ['Веселье', d.fun], ['Здоровье', d.hp]] : [];
  return (
    <aside class="card-info">
      <header>
        <span class="avatar"><Icon n="people" size={30} /></span>
        <div>
          <h2>{p.n}</h2>
          <p class="dim">{years(years0)}{child ? ', ребёнок' : ''}</p>
        </div>
        <button class="square" title="Закрыть (Esc)" onClick={shut}><Icon n="close" /></button>
      </header>
      <p>{act}{p.now.c && p.now.a === 'haul' ? `: ${RESOURCES[p.now.c].name.toLowerCase()}` : ''}{at ? `. ${BUILDINGS[at.k].name}` : ''}</p>
      <p class="links">
        {home ? <button onClick={go(home)}><Icon n="town" size={18} />Дом {home.lvl}-го уровня</button> : <span class="warn">Нет дома</span>}
        {work ? <button onClick={go(work)}><Icon n="pin" size={18} />{BUILDINGS[work.k].name}</button> : !child && <span class="dim">Помогает по городу</span>}
      </p>
      <dl class="moods tight">{rows.map(([n, v]) => <div><dt>{n}</dt><dd><Meter v={v} bad={v < 25} /></dd></div>)}</dl>
      <footer><button class="btn thin" onClick={() => scene.follow(p.id)}><Icon n="eye" size={18} />Следить камерой</button></footer>
    </aside>
  );
}
