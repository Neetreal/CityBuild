// Большие окна: наука, торговля, склад, город, управление.
import { way } from '#way';
import { useSignal } from '@preact/signals';
import { Fragment, type ComponentChildren, type Ref } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { BUILDINGS, footprint } from '../../shared/buildings';
import { SPEEDS, TICKS_PER_SEASON, TICKS_PER_YEAR, seasonOf } from '../../shared/config';
import { claimCost } from '../../shared/placement';
import { buyPrice, deal, sellPrice } from '../../shared/market';
import type { ArmyView, DiploOffer, RelState, TownView } from '../../shared/protocol';
import { FOODS, RES, RESOURCES, RES_GROUPS, type Res } from '../../shared/resources';
import { BRANCHES, ERAS, HALL_FOR_ERA, TECH, TECHS, canResearch, eraOf, type TechId } from '../../shared/tech';
import { plural } from '../../shared/text';
import { command, leaveRoom } from '../net';
import { playSfx, toggleMuted } from '../sound';
import * as S from '../store';
import { scene } from './Hud';
import { Icon, ResPic, type IconName } from './icons';

const num = (n: number) => (Math.round(n * 10) / 10).toString().replace('.', ',');

export function Window({ title, icon, wide, full, cls, bodyRef, onClose, children }: { title: string; icon: IconName; wide?: boolean; full?: boolean; cls?: string; bodyRef?: Ref<HTMLDivElement>; onClose: () => void; children: ComponentChildren }) {
  return (
    <section class={[full ? 'window full' : wide ? 'window wide' : 'window', cls].filter(Boolean).join(' ')} role="dialog" aria-label={title}>
      <header>
        <Icon n={icon} size={24} />
        <h2>{title}</h2>
        <button class="square" title="Закрыть (Esc)" onClick={onClose}><Icon n="close" /></button>
      </header>
      <div class="window-body" ref={bodyRef}>{children}</div>
    </section>
  );
}

export function Meter({ v, bad }: { v: number; bad?: boolean }) {
  return <i class={bad ? 'bar bad' : 'bar'}><i style={`width:${Math.max(0, Math.min(100, v))}%`} /></i>;
}

/** Мини-график истории: золотая линия и мягкая заливка под ней. */
function Spark({ vals, max }: { vals: number[]; max?: number }) {
  const W = 120;
  const H = 34;
  const pad = 2;
  const hi = Math.max(max ?? 0, ...vals, 1);
  const lo = Math.min(0, ...vals);
  const span = hi - lo || 1;
  const x = (i: number) => pad + (i * (W - pad * 2)) / Math.max(1, vals.length - 1);
  const y = (v: number) => H - pad - ((v - lo) / span) * (H - pad * 2);
  const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg class="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`${pad},${H - pad} ${pts} ${W - pad},${H - pad}`} />
      <polyline points={pts} />
    </svg>
  );
}

/** Строка статистики: подпись, график истории, текущее значение. */
function StatRow({ label, vals, now, suffix = '', max }: { label: string; vals: number[]; now: number; suffix?: string; max?: number }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <Spark vals={vals} max={max} />
        <b>{now}{suffix}</b>
      </dd>
    </div>
  );
}

const close = () => (S.panel.value = null);

export function Panel() {
  const t = S.town.value;
  if (!t || !S.panel.value) return null;
  switch (S.panel.value) {
    case 'science': return <Science t={t} />;
    case 'trade': return <Trade t={t} />;
    case 'stock': return <StockList t={t} />;
    case 'town': return <TownSheet t={t} />;
    case 'relations': return <Relations t={t} />;
  }
}

// --- Наука ---

/** Иконки веток дерева: направления читаются и без слов. */
const BRANCH_ICONS: Record<string, IconName> = { 'Пища': 'spring', 'Добыча': 'raze', 'Дом': 'town', 'Город': 'trade' };

/** Панорамирование содержимого окна: если дерево не влезает в масштаб — тащим мышкой/пальцем. */
function usePan(ref: { current: HTMLDivElement | null }) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let pid = -1, sx = 0, sy = 0, sl = 0, st = 0, moved = false, ghost = false;
    const fits = () => el.scrollWidth <= el.clientWidth + 4 && el.scrollHeight <= el.clientHeight + 4;
    const sync = () => el.classList.toggle('pannable', !fits());
    sync();
    const down = (e: PointerEvent) => {
      if (pid !== -1 || (e.pointerType === 'mouse' && e.button !== 0) || fits()) return;
      pid = e.pointerId; sx = e.clientX; sy = e.clientY; sl = el.scrollLeft; st = el.scrollTop; moved = false;
    };
    const move = (e: PointerEvent) => {
      if (pid !== e.pointerId) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!moved) {
        if (Math.abs(dx) + Math.abs(dy) < 7) return;
        moved = true; el.classList.add('panning');
        try { el.setPointerCapture(pid); } catch { /* без захвата тоже работает */ }
      }
      if (el.scrollWidth > el.clientWidth + 4) el.scrollLeft = sl - dx;
      if (el.scrollHeight > el.clientHeight + 4) el.scrollTop = st - dy;
      e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      if (pid !== e.pointerId) return;
      try { el.releasePointerCapture(pid); } catch { /* уже отпущен */ }
      pid = -1; el.classList.remove('panning');
      // Клик, завершивший перетаскивание, — не клик: гасим его в фазе захвата.
      if (moved) { ghost = true; setTimeout(() => (ghost = false), 0); moved = false; }
    };
    const click = (e: Event) => {
      if (ghost) { e.stopPropagation(); e.preventDefault(); ghost = false; }
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', click, true);
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('click', click, true);
    };
  }, []);
}

function Science({ t }: { t: TownView }) {
  const era = eraOf(t.techs);
  const left = t.research ? Math.max(0, TECH[t.research].cost - t.sci) : 0;
  const all = TECHS.every((id) => t.techs.includes(id));
  const body = useRef<HTMLDivElement>(null);
  usePan(body);
  return (
    <Window title="Наука" icon="science" full cls="tree" bodyRef={body} onClose={close}>
      {all ? <p class="lead">Изучено всё, что известно мастерам. Учителей можно отпустить на другую работу.</p> : <p class="lead">
        Накоплено очков: <b>{t.sci}</b>. За сезон прибывает около <b>{t.sciRate}</b>: по два от каждого взрослого и больше от учителей.
        {t.research && t.sciRate > 0 && <> До открытия примерно {num(left / t.sciRate)} сезона.</>}
      </p>}
      {/* Ветки-строки слева направо, эпохи — колонки сверху (в духе ONI research tree) */}
      <div class="tree-grid">
        <span class="corner" />
        {ERAS.map((e, i) => {
          const done = TECHS.filter((id) => TECH[id].era === i - 1 && t.techs.includes(id)).length;
          return (
            <h3 class={i > era || t.hallLvl < HALL_FOR_ERA[i] ? 'era-title far' : 'era-title'} key={e.name}>
              {e.name}
              {(i > era || t.hallLvl < HALL_FOR_ERA[i]) && <small>
                {i > era && <>Нужно ещё {e.need - done} {plural(e.need - done, 'открытие', 'открытия', 'открытий')} из эпохи «{ERAS[i - 1].name}». </>}
                {t.hallLvl < HALL_FOR_ERA[i] && <>Нужна ратуша {HALL_FOR_ERA[i]}-го уровня.</>}
              </small>}
            </h3>
          );
        })}
        {BRANCHES.map((b) => (
          <Fragment key={b.name}>
            <span class="branch-label"><Icon n={BRANCH_ICONS[b.name]} size={17} />{b.name}</span>
            {ERAS.map((e, i) => (
              <div class="branch-cell" data-b={b.name} data-e={i} key={e.name}>
                {b.techs.filter((id) => TECH[id].era === i).map((id) => <Tech id={id} t={t} key={id} />)}
              </div>
            ))}
          </Fragment>
        ))}
      </div>
    </Window>
  );
}

function Tech({ id, t }: { id: TechId; t: TownView }) {
  const d = TECH[id];
  const done = t.techs.includes(id);
  const now = t.research === id;
  const can = canResearch(id, t.techs, t.hallLvl);
  const lack = d.needs.filter((n) => !t.techs.includes(n));
  const hallNeed = HALL_FOR_ERA[d.era];
  const hallLow = t.hallLvl < hallNeed;
  return (
    <button class={`tech${done ? ' done' : now ? ' now' : can ? '' : ' shut'}`} disabled={done || now || !can} onClick={() => command({ k: 'research', id })}>
      <b>{d.name}</b>
      <span>{d.desc}</span>
      {done ? <small class="ok"><Icon n="check" size={16} />Изучено</small>
        : now ? <><Meter v={(t.sci / d.cost) * 100} /><small>{Math.min(t.sci, d.cost)} из {d.cost}</small></>
          : <small>{(lack.length > 0 || hallLow) && <><Icon n="lock" size={14} />{[...lack.map((n) => TECH[n].name), ...(hallLow ? [`ратуша ${hallNeed}-го уровня`] : [])].join(', ')} · </>}{d.cost} {plural(d.cost, 'очко', 'очка', 'очков')}</small>}
    </button>
  );
}

// --- Торговля ---

function Trade({ t }: { t: TownView }) {
  void S.rev.value;
  const lot = useSignal(10);
  const g = S.game.now!;
  const posts = [...g.buildings.values()].filter((b) => b.k === 'tradepost' && b.t === t.id);
  const ready = posts.some((b) => b.done);
  const traders = posts.reduce((n, b) => n + b.staff, 0);
  const n = lot.value;
  if (!ready) {
    const known = t.techs.includes('trade');
    return (
      <Window title="Торговля" icon="trade" onClose={close}>
        <p class="lead">
          {posts.length ? 'Торговый пост ещё строится. Как только он откроется, здесь появятся цены.'
            : known ? 'Чтобы торговать, постройте торговый пост. Торговцы продают излишки и привозят то, чего не хватает.'
              : 'Сначала изучите торговые пути, потом постройте торговый пост.'}
        </p>
        {!posts.length && (
          <button class="btn main" onClick={() => {
            if (known) {
              close();
              S.setTool({ k: 'build', b: 'tradepost' });
            } else S.panel.value = 'science';
          }}>{known ? 'Построить торговый пост' : 'Открыть науку'}</button>
        )}
      </Window>
    );
  }
  return (
    <Window title="Торговля" icon="trade" wide onClose={close}>
      <div class="trade-head">
        {!traders ? <p class="warn">На торговом посту нет торговцев. Назначьте туда работников: каждый проводит 60 единиц за сезон.</p>
          : !t.tradeLeft ? <p>Торговцы заняты до следующего сезона.</p>
            : <p>В этом сезоне торговцы проведут ещё <b>{t.tradeLeft}</b> {plural(t.tradeLeft, 'единицу', 'единицы', 'единиц')}. Крупные сделки двигают цену, за сезон она успокаивается.</p>}
        <div class="lots" role="group" aria-label="Размер сделки">
          {[10, 25, 50].map((v) => <button class="chip" aria-pressed={n === v} onClick={() => (lot.value = v)}>по {v}</button>)}
        </div>
      </div>
      <table class="ledger">
        <thead><tr><th>Товар</th><th>На складе</th><th>Цена</th><th>Продать {n}</th><th>Купить {n}</th></tr></thead>
        <tbody>
          {RES.map((r) => {
            const mult = g.market[r];
            const sell = deal(r, mult, -n).gold;
            const buy = -deal(r, mult, n).gold;
            const cap = t.tradeLeft < n;
            return (
              <tr>
                <th scope="row"><span><ResPic r={r} size={26} />{RESOURCES[r].name}</span></th>
                <td>{t.res[r]}</td>
                <td title={`Продажа ${num(sellPrice(r, mult))}, покупка ${num(buyPrice(r, mult))}`}>
                  {num(RESOURCES[r].price * mult)}<i class={mult > 1.08 ? 'trend up' : mult < 0.92 ? 'trend down' : 'trend'} />
                </td>
                <td><button class="btn thin" disabled={cap || t.res[r] < n} onClick={() => { playSfx('coin'); command({ k: 'trade', r, n: -n }); }}>+{sell}<ResPic r="gold" size={18} /></button></td>
                <td><button class="btn thin" disabled={cap || t.gold < buy || t.res[r] + n > t.cap} onClick={() => { playSfx('coin'); command({ k: 'trade', r, n }); }}>−{buy}<ResPic r="gold" size={18} /></button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Window>
  );
}

// --- Склад ---

function StockList({ t }: { t: TownView }) {
  const last = useSignal(false);
  const made = last.value ? t.madePrev : t.made;
  const used = last.value ? t.usedPrev : t.used;
  return (
    <Window title="Склад" icon="stock" wide onClose={close}>
      <div class="trade-head">
        <p>Каждого товара помещается по <b>{t.cap}</b>. Новый склад добавит ещё по 150.</p>
        <div class="lots" role="group" aria-label="За какой год показать">
          <button class="chip" aria-pressed={!last.value} onClick={() => (last.value = false)}>Этот год</button>
          <button class="chip" aria-pressed={last.value} onClick={() => (last.value = true)}>Прошлый год</button>
        </div>
      </div>
      <div class="stock-cols">
        {RES_GROUPS.map((g) => (
          <section>
            <h3>{g.name}</h3>
            <table class="ledger">
              <thead><tr><th>Товар</th><th>Есть</th><th>Добыто</th><th>Ушло</th></tr></thead>
              <tbody>
                {RES.filter((r) => RESOURCES[r].group === g.id).map((r) => (
                  <tr title={RESOURCES[r].from}>
                    <th scope="row"><span><ResPic r={r} size={26} />{RESOURCES[r].name}</span></th>
                    <td class={t.res[r] >= t.cap ? 'warn' : ''}>{t.res[r]}<Meter v={(t.res[r] / t.cap) * 100} /></td>
                    <td>{made[r] ? `+${Math.round(made[r])}` : '·'}</td>
                    <td>{used[r] ? `−${Math.round(used[r])}` : '·'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </Window>
  );
}

// --- Город ---

interface Problem {
  icon: IconName;
  title: string;
  text: string;
  bad?: boolean;
  act?: string;
  go?: () => void;
  spots?: { id: number; name: string; x: number; y: number }[];
}

/** Что в городе не так прямо сейчас: считается из сводки города и его зданий. */
function problemsOf(t: TownView): Problem[] {
  const out: Problem[] = [];
  const g = S.game.now;
  const mine = g ? [...g.buildings.values()].filter((b) => b.t === t.id) : [];
  const food = FOODS.reduce((s, r) => s + t.res[r], 0);
  const seasons = food / Math.max(1, t.pop * 4.2);
  const shelf = (cat: string) => () => {
    close();
    S.setTool({ k: 'look' });
    S.shelf.value = cat;
  };

  if (seasons < 1) {
    out.push({
      icon: 'sad',
      title: food === 0 ? 'Еды нет совсем' : 'Мало еды',
      bad: seasons < 0.6,
      text: `Запасов хватит примерно на ${seasons < 1 ? seasons.toFixed(1).replace('.', ',') : 0} ${plural(Math.round(seasons), 'сезон', 'сезона', 'сезонов')}. Поля, хижины собирателя и рыбацкие хижины дадут еду, а ягоды и грибы собирают пометкой.`,
      act: 'Построить еду',
      go: shelf('food'),
    });
  }

  const noStaff = mine.filter((b) => b.done && b.want > b.staff);
  if (noStaff.length) {
    out.push({
      icon: 'people',
      title: `${noStaff.length} ${plural(noStaff.length, 'здание', 'здания', 'зданий')} без работников`,
      bad: t.free === 0,
      text: 'Сюда люди не идут: освободите жителей от другой работы или постройте дома — подрастут новые взрослые.',
      spots: noStaff.slice(0, 5).map((b) => ({ id: b.id, name: `${BUILDINGS[b.k].name} (−${b.want - b.staff})`, x: b.x, y: b.y })),
    });
  }

  const stored = RES.reduce((s, r) => s + t.res[r], 0);
  if (t.cap > 0 && stored >= t.cap * 0.98) {
    out.push({
      icon: 'stock',
      title: 'Склад полон',
      text: `${stored} из ${t.cap}: новое уже не увезти. Постройте ещё склад или продайте излишки торговцам.`,
      act: 'Открыть торговлю',
      go: () => {
        close();
        S.panel.value = 'trade';
      },
    });
  }

  const winter = seasonOf(S.tick.value) === 3;
  const cold = mine.filter((b) => b.done && b.k === 'house' && !b.warm).length;
  const fuel = t.res.wood + t.res.coal;
  if (winter && (cold > 0 || fuel < t.pop * 2)) {
    out.push({
      icon: 'winter',
      title: cold > 0 ? 'В домах холодно' : 'Мало дров на зиму',
      bad: cold > 0,
      text: cold > 0
        ? `${cold} ${plural(cold, 'дом ещё не натоплен', 'дома ещё не натоплены', 'домов ещё не натоплены')}. Дровосеки запасают древесину, углежог делает уголь — жителям будет теплее.`
        : `Древесины и угля осталось ${fuel}, а зима только началась. Дровосеки и углежог помогут пережить холода.`,
      act: 'Добыча',
      go: shelf('raw'),
    });
  }

  if (t.homeless > 0) {
    out.push({
      icon: 'town',
      title: `${t.homeless} ${plural(t.homeless, 'житель без дома', 'жителя без дома', 'жителей без дома')}`,
      text: 'Им негде спать и греться. Постройте дома — места хватит и им, и новым переселенцам.',
      act: 'Построить дома',
      go: shelf('town'),
    });
  }
  return out;
}

/** Переименование города — в окне ратуши, над списком проблем. */
function RenameRow({ name }: { name: string }) {
  const draft = useSignal(name);
  useEffect(() => {
    draft.value = name;
  }, [name]);
  const trimmed = draft.value.trim();
  const dead = !trimmed || trimmed === name;
  return (
    <form
      class="rename-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (!dead) command({ k: 'rename', name: trimmed });
      }}
    >
      <input
        value={draft.value}
        maxLength={24}
        placeholder="Название города"
        aria-label="Название города"
        onInput={(e) => (draft.value = e.currentTarget.value)}
      />
      <button class="btn thin" type="submit" disabled={dead}>Переименовать</button>
    </form>
  );
}

function TownSheet({ t }: { t: TownView }) {
  const kids = t.pop - t.adults;
  const problems = problemsOf(t);
  const food = FOODS.reduce((s, r) => s + t.res[r], 0);
  const hist = S.stats.value[t.id] ?? [];
  const spanYears = hist.length > 1 ? (hist[hist.length - 1].t - hist[0].t) / TICKS_PER_YEAR : 0;
  const parts: [string, number, string][] = [
    ['Еда', t.parts.food, t.variety < 3 ? `На столе ${t.variety || 'ни одного'} ${plural(t.variety, 'вид', 'вида', 'видов')} еды. Чем разнообразнее, тем лучше` : 'Стол сытный и разнообразный'],
    ['Жильё', t.parts.home, t.homeless ? `Без дома: ${t.homeless}. Постройте ещё дома` : t.parts.home < 70 ? 'Керамика поднимет дома до 2-го уровня, сады сделают их приятнее' : 'Дома уютные'],
    ['Тепло', t.parts.heat, t.parts.heat < 60 ? 'Нужны дома и запас дров или угля' : 'Никто не мёрзнет'],
    ['Веселье', t.parts.fun, t.parts.fun < 50 ? 'Поможет трактир с запасом эля' : 'Жители отдыхают с удовольствием'],
  ];
  const settlers = t.beds <= t.pop ? 'Переселенцам негде жить: нужны новые дома.'
    : food < t.pop * 3 ? `Переселенцы ждут, когда еды станет больше: нужно хотя бы ${t.pop * 3}.`
      : t.happy < 45 ? 'Переселенцы придут, когда настроение поднимется до 45%.'
        : 'С новым сезоном придут переселенцы (кроме зимы).';
  return (
    <Window title={t.name} icon="town" onClose={close}>
      <RenameRow name={t.name} />
      <h3>Проблемы{problems.length ? ` · ${problems.length}` : ''}</h3>
      {problems.length ? (
        <ul class="problems">
          {problems.map((pr) => (
            <li class={pr.bad ? 'problem bad' : 'problem'}>
              <Icon n={pr.icon} size={21} />
              <div>
                <b>{pr.title}</b>
                <p>{pr.text}</p>
                {pr.spots && (
                  <div class="row">
                    {pr.spots.map((sp) => (
                      <button class="chip" key={sp.id} onClick={() => { close(); S.selected.value = { k: 'b', id: sp.id }; scene.look(sp.x + 1, sp.y + 1); }}>{sp.name}</button>
                    ))}
                  </div>
                )}
                {pr.act && pr.go && <button class="btn thin" onClick={pr.go}>{pr.act}</button>}
              </div>
            </li>
          ))}
        </ul>
      ) : <p class="dim ok">Город справляется: голода, нехватки рук и прочих бед не видно.</p>}
      <h3>Настроение {t.happy}%</h3>
      <dl class="moods">
        {parts.map(([name, v, why]) => (
          <div><dt>{name}</dt><dd><Meter v={v} bad={v < 40} /><b>{v}</b><small>{why}</small></dd></div>
        ))}
      </dl>
      <h3>Статистика</h3>
      {hist.length < 2 ? (
        <p class="dim">Графики появятся через несколько сезонов: замеры идут каждые полмесяца игры.</p>
      ) : (
        <>
          <dl class="stats">
            <StatRow label="Население" vals={hist.map((h) => h.pop)} now={t.pop} />
            <StatRow label="Еда" vals={hist.map((h) => h.food)} now={food} />
            <StatRow label="Золото" vals={hist.map((h) => h.gold)} now={t.gold} />
            <StatRow label="Настроение" vals={hist.map((h) => h.happy)} now={t.happy} suffix="%" max={100} />
          </dl>
          <p class="dim small">История за {spanYears < 1 ? 'первый год' : `${Math.round(spanYears)} ${plural(Math.round(spanYears), 'год', 'года', 'лет')}`}; замеры каждые полмесяца игры.</p>
        </>
      )}
      <h3>Жители</h3>
      <p>{settlers}</p>
      <dl class="facts">
        <div><dt>Взрослых</dt><dd>{t.adults}</dd></div>
        <div><dt>Детей</dt><dd>{kids}</dd></div>
        <div><dt>Мест в домах</dt><dd>{t.beds}</dd></div>
        <div><dt>Провинций</dt><dd>{t.provinces}</dd></div>
        <div><dt>Инструментов хватает</dt><dd class={t.toolCover < 1 ? 'warn' : ''}>{Math.round(t.toolCover * 100)}%</dd></div>
        <div><dt>Доход за сезон</dt><dd>{t.income}</dd></div>
      </dl>
      <h3>Свободные руки</h3>
      <div class="stepper-row">
        <p>Сейчас свободно: <b>{t.free}</b>. Они строят, носят, убирают урожай и собирают помеченное. Сколько людей не ставить на работу:</p>
        <Stepper v={t.minFree} max={30} set={(n) => command({ k: 'minfree', n })} label="Держать свободными" />
      </div>
      <div class="stepper-row">
        <p>Значки проблем над зданиями: нет работников, сырья или места на складе.</p>
        <button class="btn thin" onClick={() => (S.badges.value = !S.badges.value)}>{S.badges.value ? 'Включены' : 'Выключены'}</button>
      </div>
    </Window>
  );
}

/** Человеческие названия отношений между городами. */
const REL_NAMES: Record<RelState, string> = { neutral: 'Нейтралитет', friend: 'Дружба', ally: 'Союз', truce: 'Перемирие', war: 'Война' };

/** Земля одной строкой для выкупа: размер и плодородие. */
function provLabel(id: number) {
  const p = S.game.now?.map.provinces[id];
  if (!p) return 'землю';
  const soil = p.fertility >= 0.72 ? 'плодородная' : p.fertility >= 0.55 ? 'хорошая' : p.fertility >= 0.4 ? 'средняя' : 'бедная';
  return `землю (${p.land} клеток, ${soil})`;
}

function offerText(o: DiploOffer, towns: Map<number, TownView>) {
  const other = towns.get(o.kind === 'province' ? o.to : o.from)?.name;
  if (o.kind === 'province') return `Выкуп: ${o.price} монет за ${provLabel(o.prov ?? -1)}`;
  if (o.kind === 'demand') return `Притязание на ${provLabel(o.prov ?? -1)}`;
  if (o.kind === 'aid') return `Просьба: ${o.amount ?? 0} ${o.res === 'gold' ? 'монет' : o.res ? RESOURCES[o.res].name : ''}`;
  if (o.kind === 'peace') return `Мир городу ${other ?? ''}`;
  return o.kind === 'friend' ? `Предложение дружбы городу ${other ?? ''}` : o.kind === 'ally' ? `Предложение союза городу ${other ?? ''}` : `Предложение перемирия городу ${other ?? ''}`;
}

/** Окно «Отношения»: свои предложения, входящие и список городов с договорами. */
function Relations({ t }: { t: TownView }) {
  const g = S.game.now;
  const towns = g ? new Map(g.towns) : new Map<number, TownView>();
  const others = [...towns.values()].filter((o) => o.id !== t.id);
  return (
    <Window title="Отношения" icon="link" onClose={close}>
      <p class="lead">Друзья и союзники пускают ваши дороги через свою землю и ведут караваны через свои торговые посты. Предложение живёт один сезон; перемирие — год.</p>
      <p class="dim">Ваша репутация: <b>{t.rep > 0 ? `+${t.rep}` : t.rep}</b>{t.rep >= 10 ? ' — добрая слава' : t.rep <= -10 ? ' — дурная слава: соседи неохотно идут на союз' : ''}. Дары и помощь друзьям её поднимают, разрывы договоров и отказы в помощи — роняют.</p>
      {t.defense > 0 && <p class="dim">Оборона ваших башен: <b>{t.defense}</b>. Башня защищает провинцию, где стоит; снаряжённый стражник держит её втрое крепче голого. Соседи эту силу видят.</p>}
      {t.offersIn.length > 0 && (
        <>
          <h3>Входящие предложения</h3>
          {t.offersIn.map((o) => (
            <div class="rel-row" key={o.id}>
              <p>
                <b>{towns.get(o.from)?.name ?? 'Город'}</b>{' '}
                {o.kind === 'province' ? `хочет выкупить вашу ${provLabel(o.prov ?? -1)} за ${o.price} монет` : o.kind === 'demand' ? `требует ${provLabel(o.prov ?? -1)} (отказ испортит отношения)` : o.kind === 'aid' ? `просит ${o.amount ?? 0} ${o.res === 'gold' ? 'монет' : o.res ? RESOURCES[o.res].name : ''} помощи` : o.kind === 'peace' ? 'предлагает заключить мир' : o.kind === 'friend' ? 'предлагает дружбу' : o.kind === 'ally' ? 'предлагает союз' : 'предлагает перемирие на год'}
              </p>
              <div class="rel-actions">
                <button class="btn main thin" onClick={() => command({ k: 'diplo', to: o.from, act: 'accept', offer: o.id })}>Принять</button>
                <button class="btn thin" onClick={() => command({ k: 'diplo', to: o.from, act: 'reject', offer: o.id })}>Отклонить</button>
              </div>
            </div>
          ))}
        </>
      )}
      {t.offersOut.length > 0 && (
        <>
          <h3>Ваши предложения</h3>
          {t.offersOut.map((o) => (
            <div class="rel-row" key={o.id}>
              <p>{offerText(o, towns)}</p>
              <div class="rel-actions">
                <button class="btn thin" onClick={() => command({ k: 'diplo', to: o.to, act: 'cancel', offer: o.id })}>Отозвать</button>
              </div>
            </div>
          ))}
        </>
      )}
      <h3>Ваши дружины</h3>
      <Squads t={t} towns={towns} />
      <h3>Города</h3>
      {others.length ? others.map((o) => <RelRow key={o.id} t={t} o={o} />) : <p class="dim">Пока вы здесь единственный город. Соседи появятся, когда кто-то ещё обоснуется на карте.</p>}
    </Window>
  );
}

/** Дружины своего города: сформировать, отдать приказ, распустить. */
function Squads({ t, towns }: { t: TownView; towns: Map<number, TownView> }) {
  const g = S.game.now;
  const n = useSignal(5);
  // Цели приказа: свои провинции и провинции воюющих городов (столицу тоже можно).
  // Без мемоизации: отношения меняются прямо в открытой панели при том же объекте игры.
  const targets: { prov: number; label: string }[] = [];
  if (g) {
    for (const p of g.map.provinces) {
      const owner = g.provOwner[p.id];
      if (owner === t.id) {
        targets.push({ prov: p.id, label: `${provLabel(p.id)} (ваша)` });
        continue;
      }
      if (owner <= 0) continue;
      if ((t.rel[owner] ?? 'neutral') !== 'war') continue;
      const hall = [...g.buildings.values()].find((b) => b.k === 'townhall' && b.t === owner);
      const hallProv = hall ? g.map.province[g.map.size * (hall.y + 2) + (hall.x + 2)] : -1;
      targets.push({ prov: p.id, label: `${provLabel(p.id)} · ${towns.get(owner)?.name ?? 'Город'}${p.id === hallProv ? ' — столица!' : ''}` });
    }
  }
  return (
    <>
      <div class="rel-actions">
        <input class="rel-price" type="number" min={1} max={30} value={n.value} aria-label="Число дружинников" onInput={(e) => (n.value = Math.max(0, Math.min(30, Math.floor(Number(e.currentTarget.value) || 0))))} />
        <button class="btn main thin" disabled={n.value < 1} onClick={() => command({ k: 'army', act: 'form', n: n.value })}>Сформировать дружину</button>
      </div>
      <p class="dim">Дружина живёт лагерем: ест из запасов города и получает жалованье каждый сезон, голодная — разбегается. Снаряжение — инструменты со склада: вооружённый воин вдвое сильнее. Своя провинция в приказе — оборона, вражеская (город воюет с вами) — штурм, столицу врага тоже можно: беззащитный захватят через три раунда боя, а павшая столица уносит весь город.</p>
      {t.armies.map((a) => <SquadRow key={a.id} a={a} targets={targets} />)}
      {t.armies.length === 0 && <p class="dim">Дружин пока нет. Для похода нужны взрослые жители и ноги: дружина дойдёт только по своей земле, через воду без мостов не переправится.</p>}
    </>
  );
}

/** Строка одной дружины: состав, цель и приказы. */
function SquadRow({ a, targets }: { a: ArmyView; targets: { prov: number; label: string }[] }) {
  const sel = useSignal(a.target);
  const opts = a.target >= 0 && !targets.some((x) => x.prov === a.target)
    ? [...targets, { prov: a.target, label: 'Текущая цель' }]
    : targets;
  const chosen = sel.value === -1 ? -1 : opts.some((x) => x.prov === sel.value) ? sel.value : a.target;
  const goalText = a.target < 0 ? 'дома, в стойбище' : (opts.find((x) => x.prov === a.target)?.label ?? 'в походе');
  return (
    <div class="rel-row">
      <p>Дружина: <b>{a.n}</b> воинов · снаряжено {a.equip} · сейчас: {goalText}</p>
      <div class="rel-actions">
        <select class="rel-prov" aria-label="Куда отправить дружину" value={chosen} onChange={(e) => (sel.value = Number(e.currentTarget.value))}>
          <option value={-1}>Домой (стойбище)</option>
          {opts.map((x) => <option key={x.prov} value={x.prov}>{x.label}</option>)}
        </select>
        <button class="btn thin" onClick={() => command({ k: 'army', act: 'target', id: a.id, prov: chosen })}>Приказ</button>
        <button class="btn danger thin" onClick={() => command({ k: 'army', act: 'disband', id: a.id })}>Расформировать</button>
      </div>
    </div>
  );
}

/** Строка одного города: состояние отношений, действия и выкуп граничащей земли. */
function RelRow({ t, o }: { t: TownView; o: TownView }) {
  const rel: RelState = t.rel[o.id] ?? 'neutral';
  const g = S.game.now;
  const owners = S.players.value.filter((p) => p.towns.includes(o.id)).map((p) => `${p.name}${p.bot ? ' (бот)' : ''}`).join(', ');
  // Кандидаты на выкуп: чужая свободная земля, граничащая с нашей
  const candidates = useMemo(() => {
    if (!g) return [];
    const hall = [...g.buildings.values()].find((b) => b.k === 'townhall' && b.t === o.id);
    const hallProv = hall ? g.map.province[g.map.size * (hall.y + 2) + (hall.x + 2)] : -1;
    const built = new Set<number>();
    for (const b of g.buildings.values()) {
      const [bw, bh] = footprint(b.k, b.r);
      for (let y = b.y; y < b.y + bh; y++) for (let x = b.x; x < b.x + bw; x++) built.add(g.map.province[y * g.map.size + x]);
    }
    return g.map.provinces.filter((p) => g.provOwner[p.id] === o.id && p.id !== hallProv && !built.has(p.id) && p.near.some((n) => g.provOwner[n] === t.id));
  }, [g, o.id, t.id]);
  const prov = useSignal(-1);
  const price = useSignal(claimCost(t.provinces) + 200);
  const giftN = useSignal(100);
  const giftRes = useSignal<Res | 'gold'>('gold');
  const askN = useSignal(100);
  const askRes = useSignal<Res | 'gold'>('gold');
  const chosen = candidates.some((p) => p.id === prov.value) ? prov.value : (candidates[0]?.id ?? -1);
  const truceLeft = Math.ceil(((t.truceUntil[o.id] ?? 0) - S.tick.value) / TICKS_PER_SEASON);
  const propose = (kind: 'friend' | 'ally' | 'truce' | 'peace') => command({ k: 'diplo', to: o.id, act: 'propose', kind });
  return (
    <div class="rel-row">
      <div class="rel-head">
        <i class="flag" style={`--c:${o.color}`} />
        <b>{o.name}</b>
        <span class={`rel-badge rel-${rel}`}>{REL_NAMES[rel]}{rel === 'truce' && truceLeft > 0 ? ` · ~${truceLeft} ${plural(truceLeft, 'сезон', 'сезона', 'сезонов')}` : ''}</span>
      </div>
      <p class="dim">{o.pop} {plural(o.pop, 'житель', 'жителя', 'жителей')} · {o.provinces} {plural(o.provinces, 'провинция', 'провинции', 'провинций')}{o.defense > 0 ? ` · оборона ${o.defense}` : ''}{o.soldiers > 0 ? ` · в дружинах ${o.soldiers} чел.` : ''}{owners ? ` · ${owners}` : ''}</p>
      <div class="rel-actions">
        {rel === 'neutral' && (
          <>
            <button class="btn thin" onClick={() => propose('friend')}>Предложить дружбу</button>
            <button class="btn thin" onClick={() => propose('ally')}>Предложить союз</button>
            <button class="btn thin" onClick={() => propose('truce')}>Перемирие на год</button>
            <button class="btn danger thin" onClick={() => command({ k: 'diplo', to: o.id, act: 'war' })}>Объявить войну</button>
          </>
        )}
        {rel === 'friend' && (
          <>
            <button class="btn thin" onClick={() => propose('ally')}>Предложить союз</button>
            <button class="btn danger thin" onClick={() => command({ k: 'diplo', to: o.id, act: 'break' })}>Разорвать дружбу</button>
            <button class="btn danger thin" onClick={() => command({ k: 'diplo', to: o.id, act: 'war' })}>Объявить войну</button>
          </>
        )}
        {rel === 'ally' && (
          <>
            <button class="btn danger thin" onClick={() => command({ k: 'diplo', to: o.id, act: 'break' })}>Разорвать союз</button>
            <button class="btn danger thin" onClick={() => command({ k: 'diplo', to: o.id, act: 'war' })}>Объявить войну</button>
          </>
        )}
        {rel === 'war' && <button class="btn main thin" onClick={() => propose('peace')}>Предложить мир</button>}
        {rel !== 'truce' && rel !== 'war' && candidates.length > 0 && (
          <>
            <select class="rel-prov" aria-label={`Земля города ${o.name}`} value={chosen} onChange={(e) => (prov.value = Number(e.currentTarget.value))}>
              {candidates.map((p) => <option key={p.id} value={p.id}>{provLabel(p.id)}</option>)}
            </select>
            {rel === 'neutral' && (
              <>
                <input class="rel-price" type="number" min={1} value={price.value} aria-label="Цена выкупа, монет" onInput={(e) => (price.value = Math.max(0, Math.floor(Number(e.currentTarget.value) || 0)))} />
                <button class="btn thin" disabled={chosen < 0 || price.value < 1} onClick={() => command({ k: 'diplo', to: o.id, act: 'propose', kind: 'province', prov: chosen, price: price.value })}>Купить землю</button>
              </>
            )}
            <button class="btn danger thin" disabled={chosen < 0} onClick={() => command({ k: 'diplo', to: o.id, act: 'propose', kind: 'demand', prov: chosen })}>Потребовать землю</button>
          </>
        )}
      </div>
      <div class="rel-actions">
        <select class="rel-prov" aria-label="Ресурс подарка" value={giftRes.value} onChange={(e) => (giftRes.value = e.currentTarget.value as Res | 'gold')}>
          <option value="gold">Монеты</option>
          {FOODS.map((r) => <option key={r} value={r}>{RESOURCES[r].name}</option>)}
        </select>
        <input class="rel-price" type="number" min={1} value={giftN.value} aria-label="Количество подарка" onInput={(e) => (giftN.value = Math.max(0, Math.floor(Number(e.currentTarget.value) || 0)))} />
        <button class="btn thin" disabled={giftN.value < 1} onClick={() => command({ k: 'diplo', to: o.id, act: 'gift', res: giftRes.value, n: giftN.value })}>Подарить</button>
        <select class="rel-prov" aria-label="Ресурс просьбы" value={askRes.value} onChange={(e) => (askRes.value = e.currentTarget.value as Res | 'gold')}>
          <option value="gold">Монеты</option>
          {FOODS.map((r) => <option key={r} value={r}>{RESOURCES[r].name}</option>)}
        </select>
        <input class="rel-price" type="number" min={1} value={askN.value} aria-label="Количество просьбы" onInput={(e) => (askN.value = Math.max(0, Math.floor(Number(e.currentTarget.value) || 0)))} />
        <button class="btn thin" disabled={askN.value < 1} onClick={() => command({ k: 'diplo', to: o.id, act: 'propose', kind: 'aid', res: askRes.value, n: askN.value })}>Попросить помощи</button>
      </div>
    </div>
  );
}

export function Stepper({ v, max, set, label }: { v: number; max: number; set: (n: number) => void; label: string }) {
  return (
    <div class="stepper" role="group" aria-label={label}>
      <button class="square" disabled={v <= 0} aria-label="Меньше" onClick={() => set(v - 1)}><Icon n="minus" size={18} /></button>
      <b>{v}</b>
      <button class="square" disabled={v >= max} aria-label="Больше" onClick={() => set(v + 1)}><Icon n="plus" size={18} /></button>
    </div>
  );
}

// --- Управление ---

const KEYS: [string, string][] = [
  ['Левая кнопка', 'двигать карту, выбирать, строить'],
  ['Правая кнопка', 'вращать камеру, коротко: отменить'],
  ['Колесо', 'приблизить или отдалить'],
  ['W A S D', 'двигать карту'],
  ['Q E', 'вращать камеру'],
  ['R', 'повернуть здание'],
  ['Shift', 'ставить несколько одинаковых зданий'],
  ['Alt + клик', 'показать место друзьям'],
  ['Ctrl + клик', 'копировать здание со всеми настройками'],
  ['Ctrl + C', 'копировать выбранное здание'],
  ['Пробел', 'пауза'],
  [`1 2 3`, `скорость ×${SPEEDS.slice(1).join(', ×')}`],
  ['F G L X', 'дорога, сбор, земли, снос'],
  ['B N T', 'стройка, наука, торговля'],
  ['Enter', 'написать друзьям'],
];

/** Одна строка громкости: подпись, ползунок 0–100 и проценты. Общая дополнительно снимает mute. */
function Volume({ label, sig, master, test }: { label: string; sig: { value: number }; master?: boolean; test?: () => void }) {
  const pct = Math.round(sig.value * 100);
  return (
    <div class="vol-row">
      <span>{label}</span>
      <input
        type="range" min="0" max="100" step="1" value={pct} style={`--fill:${pct}%`}
        aria-label={label}
        onInput={(e) => {
          sig.value = Number(e.currentTarget.value) / 100;
          if (master) S.muted.value = false;
        }}
        onChange={() => test?.()}
      />
      <b>{pct}%</b>
    </div>
  );
}

export function Help() {
  if (!S.help.value) return null;
  const q = S.quality.value;
  return (
    <Window title="Управление" icon="menu" wide onClose={() => (S.help.value = false)}>
      <div class="help-cols">
      {!S.finger && <dl class="keys">{KEYS.map(([k, v]) => <div><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <div>
      <h3>Графика</h3>
      <div class="lots" role="group" aria-label="Качество графики">
        {([['auto', 'Сама подстроится'], ['high', 'Красиво'], ['low', 'Быстро']] as const).map(([id, name]) => (
          <button class="chip" aria-pressed={q === id} onClick={() => (S.quality.value = id)}>{name}</button>
        ))}
      </div>
      <h3>Звук</h3>
      <div class="vols">
        <Volume label="Общая громкость" sig={S.volMaster} master />
        <Volume label="Музыка" sig={S.volMusic} />
        <Volume label="Звуки" sig={S.volSfx} test={() => playSfx('click')} />
      </div>
      <div class="row">
        <button class="btn thin" aria-pressed={S.muted.value} onClick={() => toggleMuted()}>
          <Icon n={S.muted.value ? 'mute' : 'sound'} size={18} />{S.muted.value ? 'Включить звук' : 'Выключить звук'}
        </button>
      </div>
      <p class="dim">Пока вкладка не видна, звук сам приглушается почти до тишины.</p>
      <h3>Комната {S.room.value}</h3>
      {S.place.value === 'server' && <p>Город сохраняется сам. Вернуться можно по той же ссылке или коду.</p>}
      {S.place.value === 'here' && <p>Город сам сохраняется в этом браузере. Если удалить данные сайта, он пропадёт, поэтому иногда скачивайте копию.</p>}
      {S.place.value === 'friend' && <p>Город хранится у хозяина. Вернуться можно по той же ссылке, пока он в игре.</p>}
      <p class="dim">На телефоне один палец двигает карту, два приближают и вращают.</p>
      <div class="row">
        {S.place.value === 'here' && S.town.value && <button class="btn" onClick={() => void way.own?.download(S.room.value, S.town.value!.name)}>Скачать копию</button>}
        <button class="btn" onClick={() => {
          S.help.value = false;
          leaveRoom();
        }}>Выйти в меню</button>
      </div>
      </div>
      </div>
    </Window>
  );
}
