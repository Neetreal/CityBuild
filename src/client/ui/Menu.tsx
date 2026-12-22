// Начальный экран: имя, цвет, новый город или вход к друзьям.
import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { MAX_PLAYERS, PLAYER_COLORS } from '../../shared/config';
import { command, createRoom, joinRoom } from '../net';
import * as S from '../store';
import { Icon } from './icons';

interface RoomInfo {
  code: string;
  town: string | null;
  year: number;
  players: string[];
}

const codeFromUrl = () => /^\/([A-Za-z2-9]{5})\/?$/.exec(location.pathname)?.[1].toUpperCase() ?? '';

async function ask(code: string): Promise<RoomInfo | null> {
  try {
    const r = await fetch(`/api/room/${code}`);
    return r.ok ? ((await r.json()) as RoomInfo) : null;
  } catch {
    return null;
  }
}

function about(r: RoomInfo) {
  const n = r.players.length;
  const where = r.town ? `${r.town}, год ${r.year}` : 'Город ещё не основан';
  return `${where}. ${n ? `Сейчас строят: ${r.players.join(', ')}` : 'Сейчас никого нет'}`;
}

export function Menu() {
  const invite = useSignal(codeFromUrl());
  const info = useSignal<RoomInfo | null | 'wait'>(invite.value ? 'wait' : null);
  const last = useSignal<RoomInfo | null>(null);
  const seed = useSignal('');
  const code = useSignal('');
  const needName = useSignal(false);
  const name = useRef<HTMLInputElement>(null);
  const busy = S.link.value === 'connecting';

  useEffect(() => {
    if (invite.value) void ask(invite.value).then((r) => (info.value = r));
    const l = S.memory.get('last');
    if (l && l !== invite.value) void ask(l).then((r) => (last.value = r?.town ? r : null));
    name.current?.focus();
  }, []);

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

  const room = info.value;
  const invited = room && room !== 'wait' ? room : null;

  return (
    <main class="menu">
      <div class="menu-roof">
        <h1>CityBuild</h1>
        <p>Стройте город вместе с друзьями</p>
      </div>
      <form
        class="menu-body"
        onSubmit={(e) => {
          e.preventDefault();
          go(() => (invited ? joinRoom(invited.code) : createRoom(seed.value)));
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

        {S.failure.value && <p class="menu-error">{S.failure.value}</p>}
        {invite.value && room === null && !S.failure.value && <p class="menu-error">Комнаты {invite.value} нет. Проверьте ссылку или начните новый город</p>}

        {invited && (
          <div class="menu-invite">
            <p>{about(invited)}</p>
            <button class="btn main big" disabled={busy}>{busy ? 'Подключаемся…' : 'Войти к друзьям'}</button>
          </div>
        )}
        {!invited && last.value && (
          <div class="menu-invite">
            <p>{about(last.value)}</p>
            <button type="button" class="btn main big" disabled={busy} onClick={() => go(() => joinRoom(last.value!.code))}>Продолжить</button>
          </div>
        )}

        <div class="menu-cols">
          <section>
            <h2>Новый город</h2>
            <label class="field" title="Одно и то же слово всегда даёт одну и ту же карту">
              <span>Слово для карты</span>
              <input value={seed.value} maxLength={32} placeholder="случайное" onInput={(e) => (seed.value = e.currentTarget.value)} />
            </label>
            <button type="button" class={invited || last.value ? 'btn big' : 'btn main big'} disabled={busy} onClick={() => go(() => createRoom(seed.value))}>
              {busy && !invited ? 'Подключаемся…' : 'Основать'}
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
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (code.value.length === 5) go(() => joinRoom(code.value));
                }}
              />
            </label>
            <button type="button" class="btn big" disabled={busy || code.value.length !== 5} onClick={() => go(() => joinRoom(code.value))}>Войти</button>
          </section>
        </div>
      </form>
    </main>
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

/** Ссылка-приглашение. */
export function Invite() {
  const copied = useSignal(false);
  const box = useRef<HTMLInputElement>(null);
  const url = `${location.origin}/${S.room.value}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      copied.value = true;
    } catch {
      // Во встроенном окне буфер бывает закрыт: выделяем, чтобы скопировали сами
      box.current?.select();
      copied.value = document.execCommand('copy');
    }
    setTimeout(() => (copied.value = false), 2500);
  };
  return (
    <div class="invite">
      <p>Отправьте ссылку другу: он сразу попадёт в этот город</p>
      <div class="row">
        <input ref={box} readOnly value={url} aria-label="Ссылка на город" onFocus={(e) => e.currentTarget.select()} />
        <button class="btn main" onClick={copy}><Icon n={copied.value ? 'check' : 'link'} />{copied.value ? 'Скопировано' : 'Копировать'}</button>
      </div>
      <p class="dim">Код комнаты: <b>{S.room.value}</b>. Играть могут до {MAX_PLAYERS} человек</p>
    </div>
  );
}
