// Постоянная часть интерфейса: верхняя доска, запасы, цели, разговоры, полка со зданиями.
import { useComputed, useSignal, useSignalEffect } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { BUILDINGS, CATEGORIES, KINDS, type Kind } from '../../shared/buildings';
import { SEASONS, SPEEDS, seasonOf, seasonProgress, temperature, yearOf } from '../../shared/config';
import { MARK_BERRIES, MARK_STONE, MARK_TREES, type TownView } from '../../shared/protocol';
import { QUESTS, titleOf } from '../../shared/quests';
import { FOODS, RES, RESOURCES, type Res } from '../../shared/resources';
import { TECH, TECHS, canResearch } from '../../shared/tech';
import { plural } from '../../shared/text';
import { send } from '../net';
import { toggleMuted } from '../sound';
import * as S from '../store';
import { BuildPic, Icon, ResPic, type IconName } from './icons';
import { Invite } from './Menu';

/** Действия, которые интерфейс просит у сцены. */
export const scene: { look: (x: number, y: number, dist?: number) => void; hint: () => void; follow: (id: number) => void } = {
  look: () => {}, hint: () => {}, follow: () => {},
};

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`.replace('-', '−'));

/** Подпись сложности бота для списков: у лёгкой — уточнение, средняя — как раньше. */
const botLevel = (level?: string) => (level === 'easy' ? ', лёгкая' : level === 'hard' ? ', сложная' : '');

// --- Верхняя доска ---

function Stat({ icon, pic, value, sub, title, bad, onClick }: { icon?: IconName; pic?: Res | 'gold'; value: ComponentChildren; sub?: ComponentChildren; title: string; bad?: boolean; onClick?: () => void }) {
  return (
    <button class={bad ? 'stat bad' : 'stat'} title={title} onClick={onClick}>
      {icon && <Icon n={icon} size={21} />}
      {pic && <ResPic r={pic} size={26} />}
      <b>{value}</b>
      {sub != null && <small>{sub}</small>}
    </button>
  );
}

/** На телефоне вместо четырёх кнопок две: пауза и смена скорости по кругу. */
const NEXT_SPEED: Record<number, number> = { 0: 1, 1: 2, 2: 4, 4: 1 };

export function TopBar() {
  const t = S.town.value;
  const tick = S.tick.value;
  const s = seasonOf(tick);
  const deg = Math.round(temperature(tick));
  const open = (p: S.Panel) => () => (S.panel.value = S.panel.value === p ? null : p);
  const tech = t?.research ? TECH[t.research] : null;
  const learned = !!t && TECHS.every((id) => t.techs.includes(id));
  const pick = useSignal(false);
  const g = S.game.now;
  const mine = S.self.value?.towns ?? [];
  return (
    <header class="top">
      <div class="board">
        {t && (
          <>
            <button class="town" onClick={open('town')} title="О городе">
              <i class="flag" style={`--c:${t.color}`} />
              <span><b>{t.name}</b><small>{titleOf(t.pop)}</small></span>
            </button>
            {g && (
              <span class="townpick">
                <button
                  class={pick.value ? 'pick on' : 'pick'}
                  aria-expanded={pick.value}
                  aria-haspopup="true"
                  title="Сменить город"
                  onClick={() => (pick.value = !pick.value)}
                >
                  <i class="caret" />
                </button>
                {pick.value && <div class="popback" onClick={() => (pick.value = false)} />}
                {pick.value && (
                  <div class="pop towns">
                    {[...g.towns.values()].map((o) => (
                      <button
                        key={o.id}
                        class={o.id === t.id ? 'rowbtn here' : 'rowbtn'}
                        onClick={() => {
                          pick.value = false;
                          if (o.id !== t.id) send({ k: 'switch', id: o.id });
                        }}
                      >
                        <i class="flag" style={`--c:${o.color}`} />
                        <b>{o.name}</b>
                        <small>{plural(o.pop, 'житель', 'жителя', 'жителей')}</small>
                        {o.id === t.id ? <em>сейчас</em> : mine.includes(o.id) ? null : <em class="dimmed">чужой</em>}
                      </button>
                    ))}
                    <button
                      class="rowbtn new"
                      onClick={() => {
                        pick.value = false;
                        S.setTool({ k: 'found' });
                      }}
                    >
                      <Icon n="pin" size={16} />
                      <b>Основать новый город</b>
                      {mine.length > 0 && (
                        <span class="cost">
                          <ResPic r="gold" size={15} />
                          100
                        </span>
                      )}
                    </button>
                  </div>
                )}
              </span>
            )}
            <Stat icon="people" value={t.pop} sub={`из ${t.beds}`} bad={t.homeless > 0 && t.beds < t.pop} title={`Жителей ${t.pop}, мест в домах ${t.beds}`} onClick={open('town')} />
            <Stat icon={t.happy < 45 ? 'sad' : 'mood'} value={`${t.happy}%`} bad={t.happy < 40} title="Настроение города" onClick={open('town')} />
            <Stat pic="gold" value={t.gold} sub={t.income ? signed(t.income) : undefined} title={`Казна. Прошлый сезон принёс ${signed(t.income)}`} onClick={open('trade')} />
            <button class={tech || learned ? 'stat study' : 'stat study idle'} title="Наука" onClick={open('science')}>
              <Icon n="flask" size={21} />
              {tech ? (
                <span><small>{tech.name}</small><i class="bar"><i style={`width:${Math.min(100, (t.sci / tech.cost) * 100)}%`} /></i></span>
              ) : learned ? <small>Всё изучено</small> : <b>Выбрать науку</b>}
            </button>
          </>
        )}
        <span class="grow" />
        <div class="date" title={`${SEASONS[s]}, год ${yearOf(tick)}`}>
          <Icon n={(['spring', 'summer', 'autumn', 'winter'] as const)[s]} size={22} />
          <span>
            <b>{SEASONS[s]}</b><small>год {yearOf(tick)}</small>
            <i class="bar"><i style={`width:${seasonProgress(tick) * 100}%`} /></i>
          </span>
          <em class={deg < 6 ? 'cold' : ''}>{deg > 0 ? `+${deg}` : `${deg}`.replace('-', '−')}°</em>
        </div>
        <div class="speeds" role="group" aria-label="Скорость времени">
          {SPEEDS.map((v) => (
            <button aria-pressed={S.speed.value === v} title={v ? `Скорость ${v} (клавиша ${v === 4 ? 3 : v})` : 'Пауза (пробел)'} onClick={() => send({ k: 'speed', v })}>
              {v ? <>{Array.from({ length: v === 4 ? 3 : v }, () => <Icon n="play" size={13} fill />)}</> : <Icon n="pause" size={16} />}
            </button>
          ))}
        </div>
        <div class="speeds mini" role="group" aria-label="Скорость времени">
          <button aria-pressed={!S.speed.value} aria-label={S.speed.value ? 'Пауза' : 'Продолжить'} onClick={() => send({ k: 'speed', v: S.speed.value ? 0 : 1 })}><Icon n="pause" size={16} /></button>
          <button aria-label={`Скорость ${S.speed.value}, переключить`} onClick={() => send({ k: 'speed', v: NEXT_SPEED[S.speed.value] ?? 1 })}>
            {Array.from({ length: S.speed.value === 4 ? 3 : S.speed.value || 1 }, () => <Icon n="play" size={13} fill />)}
          </button>
        </div>
        <button
          class="square"
          title={S.muted.value || S.volMaster.value === 0 ? 'Включить звук' : 'Выключить звук (тонкая настройка — в «Управление»)'} aria-pressed={S.muted.value}
          onClick={() => toggleMuted()}
        ><Icon n={S.muted.value || S.volMaster.value === 0 ? 'mute' : 'sound'} /></button>
        <button class="square" title="Управление и настройки" aria-pressed={S.help.value} onClick={() => (S.help.value = !S.help.value)}><Icon n="menu" /></button>
      </div>
    </header>
  );
}

// --- Запасы ---

const RAW: Res[] = RES.filter((r) => !FOODS.includes(r) && !['wood', 'stone', 'tools'].includes(r));

function Stock({ r, t }: { r: Res; t: TownView }) {
  const n = t.res[r];
  return (
    <li class={n >= t.cap ? 'full' : n === 0 ? 'none' : ''} title={`${RESOURCES[r].name}: ${n} из ${t.cap}. ${RESOURCES[r].from}`}>
      <ResPic r={r} size={27} /><b>{n}</b>
    </li>
  );
}

export function Stores() {
  const t = S.town.value;
  const more = useSignal(false);
  if (!t) return null;
  const food = FOODS.reduce((s, r) => s + t.res[r], 0);
  // Житель съедает в среднем 4,2 единицы за сезон (измерено на симуляции)
  const seasons = food / Math.max(1, t.pop * 4.2);
  const known = RAW.filter((r) => t.res[r] || t.made[r] || t.madePrev[r]);
  return (
    <aside class="stores" aria-label="Запасы">
      <ul onClick={() => (S.panel.value = 'stock')}>
        {(['wood', 'stone', 'tools'] as const).map((r) => <Stock r={r} t={t} />)}
      </ul>
      <button class={seasons < 0.6 ? 'food low' : 'food'} aria-expanded={more.value} onClick={() => (more.value = !more.value)} title="Вся еда на складе">
        <ResPic r={FOODS.reduce((a, b) => (t.res[b] > t.res[a] ? b : a))} size={27} />
        <span><b>{food}</b><small>{seasons >= 8 ? 'надолго' : `на ${seasons < 1 ? seasons.toFixed(1).replace('.', ',') : Math.round(seasons)} ${seasons < 1 ? 'сезона' : plural(Math.round(seasons), 'сезон', 'сезона', 'сезонов')}`}</small></span>
      </button>
      <ul onClick={() => (S.panel.value = 'stock')}>
        {FOODS.filter((r) => more.value || t.res[r]).map((r) => <Stock r={r} t={t} />)}
      </ul>
      {!!known.length && <ul class="rest" onClick={() => (S.panel.value = 'stock')}>{known.map((r) => <Stock r={r} t={t} />)}</ul>}
    </aside>
  );
}

// --- Цель ---

export function Quest() {
  const t = S.town.value;
  const small = useSignal(false);
  if (!t) return null;
  const q = QUESTS[t.quest];
  if (!q) return null;
  const now = Math.min(q.goal, t.questNow);
  return (
    <section class={small.value ? 'quest small' : 'quest'}>
      <button onClick={() => (small.value = !small.value)} aria-expanded={!small.value}>
        <span>{q.title}</span>
        {q.goal > 1 && <b>{now}/{q.goal}</b>}
      </button>
      <i class="bar"><i style={`width:${(now / q.goal) * 100}%`} /></i>
      {!small.value && <p>{q.hint} <span class="gold"><ResPic r="gold" size={18} />+{q.gold}</span></p>}
    </section>
  );
}

// --- Основание города ---

export function Founding() {
  if (S.site.value) return null;
  // Города ещё нет — или игрок явно выбрал «основать новый»
  if (S.town.value && S.tool.value.k !== 'found') return null;
  // rev растёт при каждом обновлении мира: так список городов узнаёт о чужом основании
  const towns = S.rev.value >= 0 && S.game.now ? [...S.game.now.towns.values()] : [];
  const mine = S.self.value?.towns ?? [];
  const botTowns = new Set(S.players.value.filter((p) => p.bot).flatMap((p) => p.towns));
  const go = (id: number) => {
    if (id === S.town.value?.id) S.setTool({ k: 'look' });
    else send({ k: 'switch', id });
  };
  return (
    <section class="founding">
      <h2>Где быть городу?</h2>
      <p>{S.finger ? 'Коснитесь карты, чтобы примерить ратушу: рядом видно, что есть вокруг.' : 'Наведите ратушу на карту: рядом с курсором видно, что есть вокруг.'} Для начала важнее всего лес, ягоды и рыба.</p>
      {towns.length > 0 && (
        <>
          <p class="dim">Или войти в город, который уже стоит:</p>
          <div class="row">
            {towns.map((o) => (
              <button class="btn" key={o.id} onClick={() => go(o.id)}>
                <i class="flag" style={`--c:${o.color}`} />
                {o.name}
                {botTowns.has(o.id) && <small> · бот{botLevel(S.players.value.find((p) => p.bot && p.towns.includes(o.id))?.level)}</small>}
              </button>
            ))}
          </div>
        </>
      )}
      <div class="row">
        <button class="btn main" onClick={() => scene.hint()}><Icon n="pin" />Показать хорошее место</button>
        <button class="btn" onClick={() => (S.rot.value = (S.rot.value + 1) % 4)}><Icon n="turn" />Повернуть</button>
      </div>
      {mine.length > 0 && <p class="dim">Новый город стоит <b>100</b> золота — заплатит казна текущего города.</p>}
      <p class="dim">{S.finger ? 'Карту двигайте пальцем, двумя пальцами приближайте и вращайте.' : 'Карту двигайте мышью, приближайте колесом, вращайте правой кнопкой.'}</p>
    </section>
  );
}

// --- Разговоры и события ---

export function Feed() {
  const now = useSignal(Date.now());
  const all = useSignal(false);
  const inviting = useSignal(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const i = setInterval(() => (now.value = Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  useSignalEffect(() => {
    if (S.chatOpen.value) input.current?.focus();
  });
  const wide = all.value || S.chatOpen.value;
  const lines = wide ? S.feed.value : S.feed.value.filter((l) => now.value - l.at < 14_000).slice(-5);
  useEffect(() => {
    list.current?.scrollTo(0, 1e6);
  }, [S.feed.value.length, wide]);
  const say = (e: Event) => {
    e.preventDefault();
    const text = input.current!.value.trim();
    if (text) send({ k: 'chat', text });
    input.current!.value = '';
    if (!text) input.current!.blur();
  };
  const friends = [...S.online.value, ...S.players.value.filter((p) => p.bot)];
  return (
    <section class={wide ? 'feed wide' : 'feed'} aria-label="Разговоры и события">
      {inviting.value && <div class="pop"><Invite /></div>}
      <ol ref={list} aria-live="polite">
        {lines.map((l) => l.chat ? (
          <li class="chat" key={l.id}><b style={`--c:${l.chat.color}`}>{l.chat.from}</b> {l.chat.text}</li>
        ) : (
          <li class={`log ${l.log!.kind}`} key={l.id}>
            {l.log!.x != null ? <button onClick={() => scene.look(l.log!.x!, l.log!.y!)}>{l.log!.text}</button> : l.log!.text}
          </li>
        ))}
      </ol>
      <div class="people">
        {friends.map((p) => {
          const town = p.town ? S.game.now?.towns.get(p.town) : undefined;
          const who = `${p.name}${p.bot ? ` (бот${botLevel(p.level)})` : p.id === S.me.value ? ' (вы)' : ''}`;
          return (
            <i class="face" style={`--c:${p.color}`} title={town ? `${who} — в городе ${town.name}, жителей ${town.pop}` : who}>
              {p.name.slice(0, 1).toUpperCase()}
              {town && <em>{town.pop}</em>}
            </i>
          );
        })}
        <button class={S.online.value.length < 2 ? 'btn main thin' : 'btn thin'} aria-expanded={inviting.value} onClick={() => (inviting.value = !inviting.value)}><Icon n="link" size={17} />Позвать друга</button>
        <button class="btn thin only" title="Все события" aria-label="Все события" aria-pressed={all.value} onClick={() => (all.value = !all.value)}><Icon n="menu" size={17} /></button>
      </div>
      <form onSubmit={say}>
        <input
          ref={input}
          placeholder={S.finger ? 'Сообщение' : 'Сообщение (Enter)'}
          maxLength={200}
          aria-label="Сообщение"
          onFocus={() => (S.chatOpen.value = true)}
          onBlur={() => (S.chatOpen.value = false)}
        />
        <button class="square" title="Отправить" onMouseDown={(e) => e.preventDefault()}><Icon n="send" size={18} /></button>
      </form>
    </section>
  );
}

// --- Полка ---

const COST_ORDER: Res[] = ['wood', 'stone'];

function Card({ k, t, show }: { k: Kind; t: TownView; show: (k: Kind | null) => void }) {
  const d = BUILDINGS[k];
  const locked = !!d.tech && !t.techs.includes(d.tech);
  const active = S.tool.value.k === 'build' && S.tool.value.b === k;
  return (
    <button
      class={`card${locked ? ' locked' : ''}`}
      aria-pressed={active}
      onMouseEnter={() => show(k)}
      onFocus={() => show(k)}
      onClick={() => {
        if (locked) {
          S.panel.value = 'science';
          S.setTool({ k: 'look' });
        } else {
          const cat = S.shelf.value;
          S.setTool(active ? { k: 'look' } : { k: 'build', b: k });
          S.shelf.value = cat;
        }
      }}
    >
      <BuildPic k={k} size={78} />
      <b>{d.name}</b>
      {locked ? <small class="lock"><Icon n="lock" size={14} />{TECH[d.tech!].name}</small> : (
        <small class="cost">
          {COST_ORDER.filter((r) => d.cost[r]).map((r) => <span class={t.res[r] < d.cost[r]! ? 'short' : ''}><ResPic r={r} size={18} />{d.cost[r]}</span>)}
          {!!d.gold && <span class={t.gold < d.gold ? 'short' : ''}><ResPic r="gold" size={18} />{d.gold}</span>}
        </small>
      )}
    </button>
  );
}

function About({ k }: { k: Kind }) {
  const d = BUILDINGS[k];
  return (
    <div class="about">
      <h3>{d.name}</h3>
      <p>{d.desc}</p>
      {d.recipe && (
        <p class="recipe">
          {Object.entries(d.recipe.in).map(([r, n]) => <span><ResPic r={r as Res} size={22} />{n}</span>)}
          <i>→</i>
          {Object.entries(d.recipe.out).map(([r, n]) => <span><ResPic r={r as Res} size={22} />{n}</span>)}
        </p>
      )}
      <p class="dim">
        {[d.jobs && `Работников: ${d.jobs}`, d.cap && `Вместимость +${d.cap}`, d.upkeep && `Содержание: ${d.upkeep} в сезон`, `Размер ${d.w}×${d.h}`].filter(Boolean).join(' · ')}
      </p>
    </div>
  );
}

function ToolButton({ n, name, k, on, onClick, note }: { n: IconName; name: string; k?: string; on: boolean; onClick: () => void; note?: ComponentChildren }) {
  return (
    <button class="tool" aria-pressed={on} title={k ? `${name} (${k})` : name} onClick={onClick}>
      <Icon n={n} size={24} /><span>{name}</span>{note}
    </button>
  );
}

function MarkOptions() {
  const bits: [number, string, Res][] = [[MARK_TREES, 'Деревья', 'wood'], [MARK_STONE, 'Камень', 'stone'], [MARK_BERRIES, 'Ягоды', 'berries']];
  return (
    <div class="options">
      <p>Протяните по карте. Свободные жители срубят и принесут помеченное.</p>
      <div class="row">
        {bits.map(([b, name, r]) => (
          <button class="chip" aria-pressed={!S.markOff.value && (S.markWhat.value & b) > 0} onClick={() => {
            if (S.markOff.value) {
              S.markOff.value = false;
              S.markWhat.value = b;
            } else S.markWhat.value = S.markWhat.value ^ b || b;
          }}><ResPic r={r} size={24} />{name}</button>
        ))}
        <button class="chip" aria-pressed={S.markOff.value} onClick={() => (S.markOff.value = !S.markOff.value)}><Icon n="close" size={18} />Снять пометки</button>
      </div>
    </div>
  );
}

const TOOL_HELP: Partial<Record<S.Tool['k'], string>> = {
  road: 'Протяните от точки к точке. По дороге ходят быстрее. По мелководью ляжет мост.',
  land: 'Нажмите на соседнюю провинцию, чтобы купить её для города.',
  raze: 'Нажмите на здание, чтобы снести его. Протяните по дороге, чтобы убрать её.',
};

export function Shelf() {
  const t = S.town.value;
  const hover = useSignal<Kind | null>(null);
  const tool = S.tool.value;
  const kinds = useComputed(() => KINDS.filter((k) => k !== 'townhall' && BUILDINGS[k].cat === S.shelf.value));
  // Города ещё нет — строить нечего; а пока основывается новый, полка мешает и путает
  if (!t || tool.k === 'found') return null;
  const pick = (k: 'look' | 'road' | 'mark' | 'land' | 'raze') => () => S.setTool(tool.k === k ? { k: 'look' } : { k });
  const open = (p: S.Panel) => () => (S.panel.value = S.panel.value === p ? null : p);
  const about = hover.value ?? (tool.k === 'build' ? tool.b : null);
  const idle = !t.research && TECHS.some((id) => canResearch(id, t.techs, t.hallLvl));
  return (
    <footer class="shelf">
      {S.shelf.value && (
        <div class="cards" onMouseLeave={() => (hover.value = null)}>
          {about && BUILDINGS[about].cat === S.shelf.value && <About k={about} />}
          <div class="cards-row">{kinds.value.map((k) => <Card k={k} t={t} show={(v) => (hover.value = v)} />)}</div>
        </div>
      )}
      {tool.k === 'mark' && <MarkOptions />}
      {TOOL_HELP[tool.k] && <div class="options"><p>{TOOL_HELP[tool.k]}</p></div>}
      {tool.k === 'build' && !S.shelf.value && (
        <div class="options row">
          <BuildPic k={tool.b} size={44} /><b>{BUILDINGS[tool.b].name}</b>
          <button class="btn thin" onClick={() => (S.rot.value = (S.rot.value + 1) % 4)}><Icon n="turn" size={18} />{S.finger ? 'Повернуть' : 'Повернуть (R)'}</button>
          <button class="btn thin" onClick={() => S.setTool({ k: 'look' })}>Готово</button>
        </div>
      )}
      <nav class="tools">
        <div>
          {CATEGORIES.map((c) => (
            <button class="cat" aria-pressed={S.shelf.value === c.id} onClick={() => {
              const next = S.shelf.value === c.id ? null : c.id;
              S.setTool({ k: 'look' });
              hover.value = null;
              S.shelf.value = next;
            }}>
              <BuildPic k={({ town: 'house', food: 'mill', raw: 'quarry', craft: 'potter' } as const)[c.id]} size={40} />
              <span>{c.name}</span>
            </button>
          ))}
        </div>
        <div>
          <ToolButton n="road" name="Дорога" k="F" on={tool.k === 'road'} onClick={pick('road')} />
          <ToolButton n="mark" name="Сбор" k="G" on={tool.k === 'mark'} onClick={pick('mark')} />
          <ToolButton n="land" name="Земли" k="L" on={tool.k === 'land'} onClick={pick('land')} />
          <ToolButton n="raze" name="Снос" k="X" on={tool.k === 'raze'} onClick={pick('raze')} />
        </div>
        <div>
          <ToolButton n="science" name="Наука" k="N" on={S.panel.value === 'science'} onClick={open('science')} note={idle ? <i class="dot" /> : null} />
          <ToolButton n="trade" name="Торговля" k="T" on={S.panel.value === 'trade'} onClick={open('trade')} />
          <ToolButton n="stock" name="Склад" on={S.panel.value === 'stock'} onClick={open('stock')} />
          <ToolButton n="people" name="Жители" on={S.panel.value === 'town'} onClick={open('town')} />
          <ToolButton n="link" name="Союзы" k="V" on={S.panel.value === 'relations'} onClick={open('relations')} note={t.offersIn.length ? <i class="dot" /> : null} />
        </div>
      </nav>
    </footer>
  );
}

// --- Подсказка у курсора и сообщения ---

export function Tip() {
  const t = S.tip.value;
  if (!t) return null;
  const left = t.x > innerWidth - 260;
  const top = t.y > innerHeight - 200;
  return (
    <div class={t.bad ? 'tip bad' : 'tip'} style={`${left ? `right:${innerWidth - t.x + 14}px` : `left:${t.x + 18}px`};${top ? `bottom:${innerHeight - t.y + 12}px` : `top:${t.y + 16}px`}`}>
      {t.lines.map((l, i) => (i ? <span>{l}</span> : <b>{l}</b>))}
    </div>
  );
}

export function Toasts() {
  return <div class="toasts" role="status">{S.toasts.value.map((t) => <p key={t.id}>{t.text}</p>)}</div>;
}
