// Город, который живёт в браузере: без сервера, но с теми же правилами.
import { afterEach, describe, expect, it } from 'vitest';
import { PLAYER_COLORS } from '../src/shared/config';
import { hallSite } from '../src/shared/placement';
import type { Card } from '../src/client/way';
import { PROTOCOL, type ClientMsg, type ServerMsg } from '../src/shared/protocol';
import { World } from '../src/sim/world';
import { Host, type FromHost, type Taken, type ToHost } from '../src/web/host';
import { cut, join } from '../src/web/pieces';
import type { Lock, Shelf } from '../src/web/shelf';

type Of<K extends ServerMsg['k']> = Extract<ServerMsg, { k: K }>;

/** Память браузера: одна на все вкладки. */
class Browser implements Shelf {
  readonly files = new Map<string, string>();
  readonly list = new Map<string, Card>();
  readonly held = new Set<string>();
  full = false;
  read = async (code: string) => this.files.get(code) ?? null;
  cards = async () => [...this.list.values()].sort((a, b) => b.at - a.at);
  write = async (card: Card, file: string) => {
    if (this.full) throw new Error('Нет места');
    this.files.set(card.code, file);
    this.list.set(card.code, card);
  };
  drop = async (code: string) => {
    this.files.delete(code);
    this.list.delete(code);
  };
  lock: Lock = async (code) => {
    if (this.held.has(code)) return null;
    this.held.add(code);
    return () => this.held.delete(code);
  };
}

/** Вкладка: поток с городом и подключения к нему. */
class Tab {
  readonly host: Host;
  readonly out: FromHost[] = [];
  private seq = 0;
  constructor(readonly browser: Browser) {
    this.host = new Host(browser, browser.lock, (m) => this.out.push(m));
    tabs.push(this);
  }
  async line(guest = false) {
    const id = ++this.seq;
    await this.host.handle({ k: 'open', id, guest });
    return new Line(this, id);
  }
  async ask<T>(m: { k: 'take' | 'copy' | 'drop'; code: string } | { k: 'cards' } | { k: 'paste'; text: string }): Promise<T> {
    const ask = ++this.seq;
    await this.host.handle({ ...m, ask } as ToHost);
    return this.out.find((o) => o.k === 'answer' && o.ask === ask) as { v: T } extends infer A ? (A extends { v: T } ? T : never) : never;
  }
  async answer<T>(m: Parameters<Tab['ask']>[0]): Promise<T> {
    return ((await this.ask(m)) as { v: T }).v;
  }
}

class Line {
  constructor(readonly tab: Tab, readonly id: number) {}
  send(m: ClientMsg) {
    return this.tab.host.handle({ k: 'msg', id: this.id, text: JSON.stringify(m) });
  }
  close() {
    return this.tab.host.handle({ k: 'close', id: this.id });
  }
  get got(): ServerMsg[] {
    return this.tab.out.flatMap((o) => (o.k === 'msg' && o.id === this.id ? [JSON.parse(o.text) as ServerMsg] : []));
  }
  get closed() {
    return this.tab.out.some((o) => o.k === 'close' && o.id === this.id);
  }
  first<K extends ServerMsg['k']>(k: K) {
    return this.got.find((m) => m.k === k) as Of<K> | undefined;
  }
  async wait<K extends ServerMsg['k']>(k: K, fits: (m: Of<K>) => boolean = () => true): Promise<Of<K>> {
    for (let t = 0; t < 60; t++) {
      const m = this.got.find((q) => q.k === k && fits(q as Of<K>));
      if (m) return m as Of<K>;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Не дождались «${k}»`);
  }
}

const tabs: Tab[] = [];
afterEach(async () => {
  // Останавливаем часы городов, иначе они идут и после теста
  for (const t of tabs.splice(0)) for (let id = 1; id < 20; id++) await t.host.handle({ k: 'close', id });
});

const hello = (name: string, token = '') => ({ v: PROTOCOL, name, color: PLAYER_COLORS[0], token, own: false });

/** Хозяин основал город. */
async function founded(browser: Browser) {
  const tab = new Tab(browser);
  const me = await tab.line();
  await me.send({ k: 'create', seed: 'долина', ...hello('Аня') });
  const { room, token } = me.first('welcome')!;
  const w = new World('долина');
  const at = hallSite(w, w.map.starts[0])!;
  await me.send({ k: 'cmd', c: { k: 'found', x: at.x, y: at.y, r: 0, name: 'Берёзовый Яр' } });
  await me.wait('delta', (d) => !!d.towns?.length);
  return { tab, me, room, token };
}

describe('город в браузере', () => {
  it('сохраняется и открывается снова на том же месте', async () => {
    const browser = new Browser();
    const { tab, me, room, token } = await founded(browser);
    await me.close();
    expect(browser.held.size).toBe(0);
    expect(await tab.answer<Card[]>({ k: 'cards' })).toMatchObject([{ code: room, name: 'Берёзовый Яр', year: 1, pop: 10 }]);

    const later = new Tab(browser);
    expect(await later.answer<Taken>({ k: 'take', code: room })).toBe('mine');
    const again = await later.line();
    await again.send({ k: 'join', room, ...hello('Аня', token) });
    const back = again.first('welcome')!;
    expect(back.you).toBe(1);
    expect(back.snap.towns[0].name).toBe('Берёзовый Яр');
  });

  it('действие игрока сохраняется само, даже если вкладку просто закрыли', async () => {
    const browser = new Browser();
    const { room } = await founded(browser);
    for (let t = 0; t < 40 && !browser.files.has(room); t++) await new Promise((r) => setTimeout(r, 50));
    expect(browser.list.get(room)?.name).toBe('Берёзовый Яр');
  });

  it('карта без города не остаётся в списке', async () => {
    const browser = new Browser();
    const tab = new Tab(browser);
    const me = await tab.line();
    await me.send({ k: 'create', seed: '', ...hello('Аня') });
    await me.close();
    expect(browser.files.size).toBe(0);
  });

  it('друг попадает только в открытый город и не хозяйничает в чужом браузере', async () => {
    const browser = new Browser();
    const old = await founded(browser);
    await old.me.close();
    const { tab, me, room } = await founded(browser);

    const thief = await tab.line(true);
    await thief.send({ k: 'create', seed: 'x', ...hello('Чужой') });
    expect(thief.first('fail')).toBeTruthy();
    const nosy = await tab.line(true);
    await nosy.send({ k: 'look', room: old.room });
    expect(nosy.first('look')!.room).toBeNull();
    await nosy.send({ k: 'join', room: old.room, ...hello('Чужой') });
    expect(nosy.first('fail')).toBeTruthy();

    const boris = await tab.line(true);
    await boris.send({ k: 'look', room });
    expect(boris.first('look')!.room).toMatchObject({ town: 'Берёзовый Яр', players: ['Аня'] });
    await boris.send({ k: 'join', room, ...hello('Боря') });
    expect(boris.first('welcome')!.players.map((p) => p.name)).toEqual(['Аня', 'Боря']);
    await me.send({ k: 'chat', text: 'Привет!' });
    expect((await boris.wait('chat')).text).toBe('Привет!');
    await boris.send({ k: 'speed', v: 0 });
    expect((await me.wait('speed')).v).toBe(0);

    // Хозяин вышел: город сохранён, соединение друга закрыто, и вход снова закрыт
    await me.close();
    expect(boris.closed).toBe(true);
    expect(browser.files.has(room)).toBe(true);
    const late = await tab.line(true);
    await late.send({ k: 'look', room });
    expect(late.first('look')!.room).toBeNull();
  });

  it('вторая вкладка не открывает тот же город второй раз', async () => {
    const browser = new Browser();
    const { me, tab, room } = await founded(browser);
    await tab.host.save();
    const second = new Tab(browser);
    expect(await second.answer<Taken>({ k: 'take', code: room })).toBe('busy');
    await me.close();
    expect(await second.answer<Taken>({ k: 'take', code: room })).toBe('mine');
    expect(await second.answer<Taken>({ k: 'take', code: 'ZZZZZ' })).toBe('none');
  });

  it('копия из файла не затирает город, который уже есть', async () => {
    const browser = new Browser();
    const { tab, me, room } = await founded(browser);
    const file = await tab.answer<string>({ k: 'copy', code: room });
    await me.close();
    const twin = await tab.answer<string>({ k: 'paste', text: file });
    expect(twin).not.toBe(room);
    expect(await tab.answer<Taken>({ k: 'take', code: twin })).toBe('mine');

    const other = new Tab(new Browser());
    expect(await other.answer<string>({ k: 'paste', text: file })).toBe(room);
    for (const bad of ['', '{}', 'не файл', '{"code":"ABCDE","world":{"v":99}}']) expect(await other.answer({ k: 'paste', text: bad })).toBeNull();
  });

  it('сохранение удаляют: пока город открыт — нельзя, после выхода — можно', async () => {
    const browser = new Browser();
    // Открытый город удалить нельзя
    const first = await founded(browser);
    expect(await first.tab.answer<boolean>({ k: 'drop', code: first.room })).toBe(false);
    expect(await first.tab.answer<Taken>({ k: 'take', code: first.room })).toBe('mine');
    // Вышли — удаляется целиком
    await first.me.close();
    expect(await first.tab.answer<boolean>({ k: 'drop', code: first.room })).toBe(true);
    expect((await first.tab.answer<Card[]>({ k: 'cards' })).map((c) => c.code)).not.toContain(first.room);
    expect(await first.tab.answer<Taken>({ k: 'take', code: first.room })).toBe('none');
    // Нет своей карты — удалять нечего
    expect(await first.tab.answer<boolean>({ k: 'drop', code: 'ZZZZZ' })).toBe(false);
  });

  it('город другой версии не открывается, а страница другой версии не входит', async () => {
    const browser = new Browser();
    const { tab, me, room } = await founded(browser);
    const boris = await tab.line(true);
    await boris.send({ k: 'join', room, ...hello('Боря'), v: PROTOCOL + 1 });
    expect(boris.first('fail')!.text).toContain('хозяин обновит');
    expect(boris.closed).toBe(true);
    const old = await tab.line(true);
    await old.send({ k: 'join', room, ...hello('Старый'), v: PROTOCOL - 1 });
    expect(old.first('fail')!.text).toContain('Обновите страницу');
    await me.close();
    browser.files.set(room, browser.files.get(room)!.replace(/"world":\{"v":\d+/, '"world":{"v":99'));
    expect(await tab.answer<Taken>({ k: 'take', code: room })).toBe('broken');
    expect(browser.held.size).toBe(0);
  });

  it('если браузер не даёт сохранять, об этом говорят один раз и продолжают пробовать', async () => {
    const browser = new Browser();
    const { tab, room } = await founded(browser);
    browser.full = true;
    await tab.host.save();
    await tab.host.save();
    browser.full = false;
    await tab.host.save();
    expect(tab.out.filter((o) => o.k === 'unsaved')).toEqual([{ k: 'unsaved', on: true }, { k: 'unsaved', on: false }]);
    expect(browser.files.has(room)).toBe(true);
  });
});

describe('длинные сообщения между браузерами', () => {
  const pass = (text: string) => {
    const got: string[] = [];
    const take = join((t) => got.push(t), 1e7, () => got.push('слишком много'));
    for (const p of cut(text)) {
      // По сети каждый кусок идёт отдельно: разорванный знак здесь бы испортился
      take(new TextDecoder().decode(new TextEncoder().encode(p)));
      expect(new TextEncoder().encode(p).length).toBeLessThan(64 * 1024);
    }
    return got;
  };
  it('собираются без потерь, даже если эмодзи попал на стык', () => {
    for (const text of ['', 'привет', 'я'.repeat(16_000), 'я'.repeat(15_999) + '🏠'.repeat(9000), '🌲'.repeat(20_000)]) expect(pass(text)).toEqual([text]);
  });
  it('бесконечное сообщение обрывается', () => {
    let over = 0;
    const take = join(() => {}, 50_000, () => over++);
    for (let k = 0; k < 4; k++) take('+' + 'x'.repeat(16_000));
    expect(over).toBe(1);
  });
});
