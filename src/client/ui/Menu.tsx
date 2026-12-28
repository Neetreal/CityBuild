// Начальный экран: имя, цвет, новый город или вход к друзьям.
import { way } from '#way';
import { useSignal, useSignalEffect } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { MAP_SIZES, MAX_PLAYERS, PLAYER_COLORS } from '../../shared/config';
import type { BotLevel, RoomInfo } from '../../shared/protocol';
import { PROV_S } from '../../shared/worldgen';
import { plural } from '../../shared/text';
import { command, createRoom, joinRoom } from '../net';
import { playSfx, toggleMuted } from '../sound';
import * as S from '../store';
import type { Card, Seen } from '../way';
import { Icon } from './icons';

function about(r: RoomInfo, mine: boolean) {
  const n = r.players.length;
  const where = r.town ? `${r.town}, год ${r.year}` : 'Город ещё не основан';
  return mine ? where : `${where}. ${n ? `Сейчас строят: ${r.players.join(', ')}` : 'Сейчас никого нет'}${r.bots ? ` · бот-городов: ${r.bots} (${r.level === 'easy' ? 'лёгкая' : r.level === 'hard' ? 'сложная' : 'средняя'})` : ''}`;
}

const SIZE_NAMES: Record<number, string> = { 72: 'Маленькая', 144: 'Средняя', 216: 'Большая' };

const enterOn = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  fn();
};

export function Menu() {
  const invite = useRef(way.invited()).current;
  /** Город по ссылке. null — ещё ищем. */
  const seen = useSignal<Seen | null>(null);
  /** Город на сервере или у друга, в котором играли в прошлый раз. */
  const last = useSignal<Seen | null>(null);
  const towns = useSignal<Card[]>([]);
  const seed = useSignal('');
  /** Размер карты нового города: 72 — маленькая, 144 — средняя, 216 — большая. */
  const mapSize = useSignal<number>(144);
  /** Сколько бот-городов основано сразу и сколько людей может подключиться; вместе не больше 8 мест. */
  const bots = useSignal(2);
  const level = useSignal<BotLevel>('medium');
  const seats = useSignal(6);
  /** Расширенные настройки создания мира открываются отдельным окном справа. */
  const worldOpen = useSignal(false);
  const setBots = (n: number) => {
    bots.value = n;
    if (n + seats.value > MAX_PLAYERS) seats.value = Math.max(1, MAX_PLAYERS - n);
  };
  const setSeats = (n: number) => {
    seats.value = n;
    if (bots.value + n > MAX_PLAYERS) bots.value = MAX_PLAYERS - n;
  };
  const code = useSignal('');
  const needName = useSignal(false);
  /** Сохранение, которое армируют под удаление: второе нажатие — удалить. */
  const del = useSignal('');
  const name = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const disarm = useRef(0);
  const busy = S.link.value === 'connecting';

  const reread = async () => (towns.value = (await way.own?.towns()) ?? []);

  /** Первое нажатие — «точно?», второе — удалить; через 10 секунд подсветка гаснет. */
  const drop = async (code: string) => {
    if (!way.own || busy) return;
    if (del.value !== code) {
      del.value = code;
      clearTimeout(disarm.current);
      disarm.current = window.setTimeout(() => {
        if (del.value === code) del.value = '';
      }, 10_000);
      return;
    }
    clearTimeout(disarm.current);
    del.value = '';
    if (!(await way.own.drop(code))) {
      S.failure.value = 'Не вышло удалить: город, похоже, открыт в другой вкладке';
      return;
    }
    if (last.value?.room?.code === code) last.value = null;
    await reread();
  };

  // Город по ссылке ищем, пока не найдётся: хозяин мог ещё не войти в игру.
  // Чем дольше его нет, тем реже спрашиваем: забытая вкладка не должна нагружать чужую службу
  const search = useRef({ turn: 0, timer: 0, tries: 0 }).current;
  const find = async () => {
    const turn = ++search.turn;
    clearTimeout(search.timer);
    const r = await way.look(invite);
    if (turn !== search.turn) return;
    seen.value = r;
    if (!r.room && r.wait) search.timer = window.setTimeout(find, Math.min(20_000, 4000 + 1000 * search.tries++));
  };
  // Войти не вышло: возможно, хозяин только что ушёл
  useSignalEffect(() => {
    if (S.failure.value && invite && seen.peek()) void find();
  });

  useEffect(() => {
    if (invite) void find();
    void reread().then((own) => {
      const l = S.memory.get('last');
      if (l && l !== invite && !own.some((t) => t.code === l)) void way.look(l).then((r) => (last.value = r));
    });
    name.current?.focus();
    return () => {
      search.turn++;
      clearTimeout(search.timer);
    };
  }, []);
  useEffect(() => () => clearTimeout(disarm.current), []);

  const go = (fn: () => void) => {
    if (!S.myName.value.trim()) {
      needName.value = true;
      name.current?.focus();
      return;
    }
    S.memory.set('name', S.myName.value.trim());
    S.memory.set('color', S.myColor.value);
    fn();
  };

  const upload = async (input: HTMLInputElement) => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    S.failure.value = '';
    if (!(await way.own!.upload(f))) {
      S.failure.value = `«${f.name}» не похож на сохранённый город`;
      return;
    }
    await reread();
  };

  // Куда можно войти сразу: город по ссылке, иначе свой последний и тот, где играли у друга
  const boxes: { room: RoomInfo; mine: boolean }[] = [];
  const here = towns.value[0];
  if (invite) {
    if (seen.value?.room) boxes.push(seen.value);
  } else {
    if (here) boxes.push({ room: { code: here.code, town: here.name, year: here.year, players: [] }, mine: true });
    if (last.value?.room?.town) boxes.push(last.value);
  }
  const missing = invite && seen.value && !seen.value.room ? seen.value : null;
  const waiting = invite && !boxes.length && (!missing || missing.wait);
  const others = towns.value.filter((t) => boxes.every((b) => b.room.code !== t.code));
  const create = () => go(() => createRoom(seed.value, mapSize.value, { bots: bots.value, level: level.value, cap: seats.value }));
  /** Одной строкой под «Новым городом»: выбранные параметры видны и без открытого окна. */
  const worldSummary = `${SIZE_NAMES[mapSize.value]} карта · ${bots.value ? `${bots.value} ${plural(bots.value, 'бот', 'бота', 'ботов')}` : 'без ботов'} · сложность: ${level.value === 'easy' ? 'лёгкая' : level.value === 'hard' ? 'сложная' : 'средняя'} · мест для игроков: ${seats.value}${seed.value.trim() ? ` · слово «${seed.value.trim()}»` : ''}`;
  /** Главная кнопка экрана — «Основать». Главная срабатывает и по Enter в поле имени. */
  const fresh = !invite && !boxes.length;

  return (
    <>
    <main class="menu">
      <div class="menu-roof">
        <h1>CityBuild</h1>
      </div>
      <form
        class="menu-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          if (boxes.length) go(() => joinRoom(boxes[0].room.code));
          else if (fresh) create();
        }}
      >
        <label class="field">
          <span>Как вас зовут</span>
          <input
            ref={name}
            value={S.myName.value}
            maxLength={20}
            autocomplete="nickname"
            aria-invalid={needName.value}
            onInput={(e) => {
              S.myName.value = e.currentTarget.value;
              needName.value = false;
            }}
          />
          {needName.value && <em>Напишите имя, чтобы друзья вас узнали</em>}
        </label>
        <div class="field">
          <span id="color-label">Ваш цвет</span>
          <div class="swatches" role="radiogroup" aria-labelledby="color-label">
            {PLAYER_COLORS.map((c, i) => (
              <button type="button" role="radio" aria-checked={S.myColor.value === c} aria-label={`Цвет ${i + 1}`} style={`--c:${c}`} onClick={() => (S.myColor.value = c)} />
            ))}
          </div>
        </div>

        {S.failure.value && <p class="menu-error" role="alert">{S.failure.value}</p>}

        {missing && !missing.wait && !S.failure.value && <p class="menu-error">{missing.why}</p>}
        {waiting && (
          <div class="menu-invite" aria-live="polite">
            <p>{S.step.value || (missing?.why ?? `Ищем город ${invite}…`)}</p>
            <button type="button" class="btn big" disabled>Войти к друзьям</button>
          </div>
        )}
        {S.report.value && (S.failure.value || missing) && <Report />}
        {boxes.map(({ room, mine }, i) => (
          <div class="menu-invite" key={room.code}>
            <p>{about(room, mine)}</p>
            <button type={i ? 'button' : 'submit'} class={i ? 'btn big' : 'btn main big'} disabled={busy} onClick={i ? () => go(() => joinRoom(room.code)) : undefined}>
              {busy && !i ? 'Подключаемся…' : mine || !way.own && !invite ? 'Продолжить' : 'Войти к друзьям'}
            </button>
            {i === 0 && mine && way.own && !invite && (
              <button type="button" class={`drop${del.value === room.code ? ' armed' : ''}`} disabled={busy} onClick={() => void drop(room.code)}>
                {del.value === room.code ? 'Нажмите ещё раз — удалить' : 'Удалить сохранение'}
              </button>
            )}
          </div>
        ))}
        {others.length > 0 && (
          <details class="menu-towns">
            <summary>{others.length < towns.value.length ? 'Другие ваши города' : 'Ваши города'}: {others.length}</summary>
            <ul>
              {others.map((t) => (
                <li key={t.code}>
                  <button type="button" disabled={busy} onClick={() => go(() => joinRoom(t.code))}>
                    <b>{t.name}</b><small>год {t.year}, {t.pop} {plural(t.pop, 'житель', 'жителя', 'жителей')}</small>
                  </button>
                  <button
                    type="button"
                    class={`del${del.value === t.code ? ' armed' : ''}`}
                    title="Удалить сохранение"
                    aria-label={`Удалить сохранение ${t.name}`}
                    disabled={busy}
                    onClick={() => void drop(t.code)}
                  >
                    <Icon n="close" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        <div class="menu-cols">
          <section>
            <h2>Новый город</h2>
            <p class="dim world-summary">{worldSummary}</p>
            <button
              type="button"
              class="btn"
              aria-expanded={worldOpen.value}
              aria-controls="world-settings"
              disabled={busy}
              onClick={() => (worldOpen.value = !worldOpen.value)}
            >
              Расширенные настройки мира
            </button>
            <button type={fresh ? 'submit' : 'button'} class={fresh ? 'btn main big' : 'btn big'} disabled={busy} onClick={fresh ? undefined : create}>
              {busy && !boxes.length ? 'Подключаемся…' : 'Основать'}
            </button>
          </section>
          <section>
            <h2>К друзьям</h2>
            <label class="field">
              <span>Код комнаты</span>
              <input
                class="code"
                value={code.value}
                maxLength={5}
                autocapitalize="characters"
                autocomplete="off"
                spellcheck={false}
                onInput={(e) => (code.value = e.currentTarget.value.toUpperCase().replace(/[^A-Z2-9]/g, ''))}
                onKeyDown={enterOn(() => !busy && code.value.length === 5 && go(() => joinRoom(code.value)))}
              />
            </label>
            <button type="button" class="btn big" disabled={busy || code.value.length !== 5} onClick={() => go(() => joinRoom(code.value))}>Войти</button>
          </section>
        </div>
        <p class="menu-sound">
          <button type="button" class="btn thin" aria-pressed={S.muted.value} onClick={() => toggleMuted()}>
            <Icon n={S.muted.value ? 'mute' : 'sound'} size={18} />{S.muted.value ? 'Звук выключен' : 'Звук включён'}
          </button>
        </p>
        {way.own && (
          <p class="menu-file">
            <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => void upload(e.currentTarget)} />
            <button type="button" disabled={busy} onClick={() => file.current!.click()}>Открыть город из файла</button>
          </p>
        )}
      </form>
    </main>
    {worldOpen.value && (
      <aside
        class="world-settings"
        id="world-settings"
        aria-labelledby="world-settings-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') worldOpen.value = false;
        }}
      >
        <div class="world-settings-head">
          <h2 id="world-settings-title">Создание мира</h2>
          <button type="button" class="square" aria-label="Закрыть расширенные настройки мира" onClick={() => (worldOpen.value = false)}>
            <Icon n="close" size={18} />
          </button>
        </div>
        <p class="dim">Размер карты, боты-соседи и другие параметры нового города.</p>
        <div class="field">
          <span>Размер карты</span>
          <div class="sizes">
            {MAP_SIZES.map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={mapSize.value === n}
                title={`${n}×${n} клеток, провинции ${PROV_S}×${PROV_S}, около ${Math.ceil(n / PROV_S) ** 2} провинций`}
                disabled={busy}
                onClick={() => (mapSize.value = n)}
              >
                {SIZE_NAMES[n]}
              </button>
            ))}
          </div>
        </div>
        <div class="field" title="Боты сразу основывают свои города на хороших местах карты">
          <span>Боты-соседи</span>
          <div class="sizes">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
              <button type="button" key={n} aria-pressed={bots.value === n} disabled={busy} onClick={() => setBots(n)}>
                {n === 0 ? 'Нет' : n}
              </button>
            ))}
          </div>
        </div>
        <div class="field" title="Лёгкие боты думают реже, строят медленнее и не уходят дальше второй эпохи">
          <span>Сложность ботов</span>
          <div class="sizes">
            <button type="button" aria-pressed={level.value === 'easy'} disabled={busy} title="Боты играют спокойно: думают реже, строят по одному зданию и не поднимают ратушу выше второго уровня" onClick={() => (level.value = 'easy')}>Лёгкая</button>
            <button type="button" aria-pressed={level.value === 'medium'} disabled={busy} title="Боты играют размеренно: строят, торгуют, исследуют" onClick={() => (level.value = 'medium')}>Средняя</button>
            <button type="button" aria-pressed={level.value === 'hard'} disabled={busy} title="Боты играют жёстко: думают вдвое чаще, строят шире, рано улучшают ратушу и захватывают землю" onClick={() => (level.value = 'hard')}>Сложная</button>
          </div>
        </div>
        <div class="field" title="Сколько людей может одновременно играть в этой комнате; боты места людей не занимают">
          <span>Игроков может подключиться</span>
          <div class="sizes">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <button type="button" key={n} aria-pressed={seats.value === n} disabled={busy} onClick={() => setSeats(n)}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <label class="field" title="Одно и то же слово всегда даёт одну и ту же карту">
          <span>Слово для карты</span>
          <input value={seed.value} maxLength={32} placeholder="случайное" onInput={(e) => (seed.value = e.currentTarget.value)} onKeyDown={enterOn(() => !busy && create())} />
        </label>
      </aside>
    )}
    </>
  );
}

const NAMES = ['Дубрава', 'Белозёрск', 'Лукоморье', 'Медовый Яр', 'Заречье', 'Ясный Бор', 'Журавлиха', 'Светлогорье', 'Рябиновка', 'Тихая Заводь', 'Соколья Гора', 'Липовец'];

/** Название города перед основанием. */
export function Naming() {
  const name = useSignal(NAMES[Math.floor(Math.random() * NAMES.length)]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const site = S.site.value;
  if (!site) return null;
  return (
    <form
      class="naming"
      onSubmit={(e) => {
        e.preventDefault();
        playSfx('found');
        command({ k: 'found', ...site, name: name.value.trim() || 'Новый город' });
      }}
    >
      <label class="field">
        <span>Как назовём город?</span>
        <input ref={input} value={name.value} maxLength={24} onInput={(e) => (name.value = e.currentTarget.value)} />
      </label>
      <div class="row">
        <button class="btn main">Основать город</button>
        <button type="button" class="btn" onClick={() => (S.site.value = null)}>Другое место</button>
      </div>
    </form>
  );
}

/** Кнопка «Копировать»: копирует текст и ненадолго сообщает об этом. */
function useCopy(text: string) {
  const copied = useSignal(false);
  const box = useRef<HTMLElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      copied.value = true;
    } catch {
      // Во встроенном окне буфер бывает закрыт: выделяем, чтобы скопировали сами
      const el = box.current;
      if (el instanceof HTMLInputElement) el.select();
      else if (el) getSelection()?.selectAllChildren(el);
      copied.value = document.execCommand('copy');
    }
    setTimeout(() => (copied.value = false), 2500);
  };
  return { copied: copied.value, box, copy };
}

/** Почему не вышло соединиться. Друг пересылает это хозяину: сам он причину вряд ли поймёт. */
function Report() {
  const { copied, box, copy } = useCopy(S.report.value);
  return (
    <details class="menu-report">
      <summary>Подробности о связи</summary>
      <p ref={box as RefObject<HTMLParagraphElement>}>{S.report.value}</p>
      <button type="button" onClick={copy}>{copied ? 'Скопировано' : 'Скопировать'}</button>
    </details>
  );
}

/** Ссылка-приглашение. */
export function Invite() {
  const url = way.link(S.room.value);
  const { copied, box, copy } = useCopy(url);
  return (
    <div class="invite">
      <p>Отправьте ссылку другу: он сразу попадёт в этот город</p>
      <div class="row">
        <input ref={box as RefObject<HTMLInputElement>} readOnly value={url} aria-label="Ссылка на город" onFocus={(e) => e.currentTarget.select()} />
        <button class="btn main" onClick={copy}><Icon n={copied ? 'check' : 'link'} />{copied ? 'Скопировано' : 'Копировать'}</button>
      </div>
      {S.place.value === 'here' && (S.door.value === 'shut' ? <p class="warn">Сейчас друзья не войдут: не отвечает ни одна из служб, через которые игроки находят друг друга. Пробуем снова…</p>
        : <p>{S.door.value === 'open' ? 'Город открыт для друзей, пока вы в игре' : 'Открываем город для друзей…'}</p>)}
      {S.place.value === 'friend' && <p>Войти можно, пока в игре хозяин города</p>}
      {S.place.value === 'friend' && S.relayed.value && <p>Прямого пути к хозяину нет, игра идёт через посредника: ответы чуть запаздывают</p>}
      <p class="dim">Код комнаты: <b>{S.room.value}</b>. Места для {S.capPlayers.value} {plural(S.capPlayers.value, 'игрока', 'игрока', 'игроков')}</p>
    </div>
  );
}
