// Мышь, клавиатура, касания и инструменты игрока.
import { BRIDGE_COST, BUILDINGS, KINDS, MOVE_COST, Obj, ROAD_COST, footprint, isTree, type Kind } from '../shared/buildings';
import { SIZE } from '../shared/config';
import { claimCost, claimError, countTargets, idx, inside, ownerAt, placementError, roadError, roadLine } from '../shared/placement';
import { MARK_BERRIES, MARK_STONE, MARK_TREES, type Status } from '../shared/protocol';
import { RESOURCES, type Res } from '../shared/resources';
import { plural } from '../shared/text';
import { Terrain, isLand, isWater } from '../shared/worldgen';
import type { Game } from './game';
import { command, cursors, send } from './net';
import { Plan } from './render/ground';
import type { View } from './render/view';
import { playSfx } from './sound';
import * as S from './store';

const DRAG = 5;

const STATUS: Record<Status, string> = {
  ok: 'Работает',
  nostaff: 'Нет работников',
  noinput: 'Не хватает сырья',
  full: 'На складе нет места',
  notarget: 'Рядом нечего добывать',
  season: 'Ждёт сезона',
  noale: 'Нет эля',
};

/** Что происходит в здании, словами. */
export function statusOf(b: { k: Kind; st: Status }): string {
  if (b.st === 'notarget') {
    if (b.k === 'gatherer') return 'Ягоды ещё не выросли';
    if (b.k === 'lumberjack') return 'Рядом нет взрослых деревьев';
    if (b.k === 'forester') return 'Вокруг всё засажено';
  }
  return STATUS[b.st];
}

const DEPOSIT: Partial<Record<number, [string, Res]>> = {
  [Obj.stone]: ['Залежи камня', 'stone'],
  [Obj.clay]: ['Залежи глины', 'clay'],
  [Obj.ore]: ['Железная руда', 'ore'],
  [Obj.coal]: ['Уголь', 'coal'],
};

const TARGET: Partial<Record<Kind, [string, string, string]>> = {
  gatherer: ['куст', 'куста', 'кустов'],
  lumberjack: ['дерево', 'дерева', 'деревьев'],
  hunter: ['дерево', 'дерева', 'деревьев'],
  quarry: ['глыба', 'глыбы', 'глыб'],
  claypit: ['пласт', 'пласта', 'пластов'],
  mine: ['жила', 'жилы', 'жил'],
};

const share = (v: number) => `${Math.round(v * 100)}%`;
export const soil = (f: number) => (f >= 0.72 ? 'плодородная' : f >= 0.55 ? 'хорошая' : f >= 0.4 ? 'средняя' : 'бедная');

type Cell = { x: number; y: number };

export class Control {
  private mouse = { x: innerWidth / 2, y: innerHeight / 2, over: false };
  private readonly keys = new Set<string>();
  private readonly touches = new Map<number, { x: number; y: number }>();
  private drag: { id: number; button: number; x: number; y: number; moved: boolean; from: Cell | null; alt: boolean; ctrl: boolean } | null = null;
  private pinch: { d: number; a: number; x: number; y: number } | null = null;
  private lastCursor = { t: 0, key: '' };
  private planKey = '';
  private looked = 0;
  /** Чертёж, оставленный первым касанием: второе касание по нему подтверждает стройку. */
  private pending: Cell | null = null;
  /** То же для покупки земли и сноса: что показано первым касанием. */
  private armed = '';
  /** Последний раз карту трогали пальцем, а не мышью. */
  private finger = false;
  /** Идём камерой за жителем. */
  follow = 0;

  constructor(private readonly view: View) {
    const c = view.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.cancel(e));
    c.addEventListener('pointerleave', (e) => {
      // Палец «уходит» с карты сразу после касания, а чертёж под ним должен остаться
      if (e.pointerType === 'touch') return;
      this.mouse.over = false;
      S.tip.value = null;
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  private get game(): Game | null {
    return S.link.value === 'playing' || S.link.value === 'lost' ? S.game.now : null;
  }

  // --- Указатель ---

  private down(e: PointerEvent) {
    if (!this.game) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.view.canvas.setPointerCapture(e.pointerId);
    this.mouse = { x: e.clientX, y: e.clientY, over: true };
    this.finger = e.pointerType === 'touch';
    if (this.finger) {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size === 2) {
        this.drag = null;
        this.armed = '';
        this.pinch = this.grip();
        return;
      }
      if (this.touches.size > 2) return;
    }
    this.drag = { id: e.pointerId, button: e.button, x: e.clientX, y: e.clientY, moved: false, from: this.cell(e.clientX, e.clientY), alt: e.altKey, ctrl: e.ctrlKey };
    if (e.button === 1) e.preventDefault();
  }

  private grip() {
    const [a, b] = [...this.touches.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private move(e: PointerEvent) {
    const px = this.mouse.x;
    const py = this.mouse.y;
    this.mouse = { x: e.clientX, y: e.clientY, over: true };
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && this.touches.size === 2) {
        const g = this.grip();
        const p = this.pinch;
        this.panBy(p.x, p.y, g.x, g.y);
        this.view.zoom(p.d / Math.max(20, g.d), this.view.planePoint(g.x, g.y));
        let turn = g.a - p.a;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        this.view.turn(turn);
        this.pinch = g;
        return;
      }
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG) return;
    if (!d.moved) {
      d.moved = true;
      this.armed = '';
      if (d.button === 0 && this.paints()) return;
      this.panBy(d.x, d.y, e.clientX, e.clientY, d.button === 2);
      return;
    }
    if (d.button === 0 && this.paints()) return;
    this.panBy(px, py, e.clientX, e.clientY, d.button === 2);
  }

  /** Инструмент рисует протягиванием, а не двигает карту. */
  private paints() {
    const { k } = S.tool.value;
    return k === 'road' || k === 'mark' || k === 'raze';
  }

  private panBy(x0: number, y0: number, x1: number, y1: number, turn = false) {
    if (turn) return this.view.turn((x0 - x1) * 0.005, (y1 - y0) * 0.12);
    const a = this.view.planePoint(x0, y0);
    const b = this.view.planePoint(x1, y1);
    if (!a || !b) return;
    const dx = a.x - b.x;
    const dz = a.z - b.z;
    // У горизонта точка улетает далеко: не даём карте прыгнуть
    if (Math.hypot(dx, dz) > this.view.rig.dist) return;
    this.follow = 0;
    this.view.pan(dx, dz, true);
  }

  private up(e: PointerEvent) {
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinch = null;
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    const t = S.tool.value;
    if (d.button === 2) {
      if (!d.moved) this.back();
    } else if (d.button === 0) {
      if (d.alt && !d.moved) this.ping(e.clientX, e.clientY);
      else if (!d.moved && t.k === 'look' && d.ctrl && this.copyAt(e.clientX, e.clientY)) {}
      else if (!d.moved && this.finger && (t.k === 'land' || t.k === 'raze') && this.arm(t.k, e.clientX, e.clientY)) this.planKey = '';
      else if (this.paints()) this.stroke(d.from, this.cell(e.clientX, e.clientY), d.moved);
      else if (!d.moved && this.finger && (t.k === 'build' || t.k === 'found' || (t.k === 'move' && this.game?.buildings.has(t.id)))) {
        const bk = t.k === 'move' ? this.game!.buildings.get(t.id)!.k : t.k === 'build' ? t.b : 'townhall';
        this.tap(bk, e.clientX, e.clientY);
      }
      else if (!d.moved) this.click(e.clientX, e.clientY, e.shiftKey);
    }
    if (this.finger) {
      this.mouse.over = !!this.pending || !!this.armed;
      if (!this.mouse.over) S.tip.value = null;
    }
    this.planKey = '';
  }

  private cancel(e: PointerEvent) {
    this.touches.delete(e.pointerId);
    this.pinch = null;
    this.drag = null;
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    if (!this.game) return;
    const d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    const f = Math.exp(Math.max(-1, Math.min(1, (d / 100) * (e.ctrlKey ? 1.2 : 0.18))));
    this.view.zoom(f, this.follow ? null : this.view.groundPoint(e.clientX, e.clientY));
  }

  private cell(px: number, py: number): Cell | null {
    const p = this.view.groundPoint(px, py);
    if (!p) return null;
    const x = Math.floor(p.x);
    const y = Math.floor(p.z);
    return inside(x, y) ? { x, y } : null;
  }

  // --- Клавиши ---

  private key(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      if (!typing && this.copySelected()) e.preventDefault();
      return;
    }
    if (!this.game || e.ctrlKey || e.metaKey) return;
    const el = e.target as HTMLElement;
    const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
    if (typing) {
      if (e.code === 'Escape') el.blur();
      return;
    }
    if (e.code === 'Escape') return this.back();
    if (e.code === 'Enter') {
      if (el.tagName === 'BUTTON') return;
      S.chatOpen.value = true;
      return e.preventDefault();
    }
    if (e.code === 'Space') {
      if (el.tagName === 'BUTTON') el.blur();
      e.preventDefault();
      if (!e.repeat) this.pause();
      return;
    }
    this.keys.add(e.code);
    if (e.repeat) return;
    const v = { Digit1: 1, Digit2: 2, Digit3: 4 }[e.code];
    if (v) return send({ k: 'speed', v });
    if (!S.town.value) {
      if (e.code === 'KeyR') this.turnGhost();
      return;
    }
    switch (e.code) {
      case 'KeyR': return this.turnGhost();
      case 'KeyF': return S.setTool({ k: 'road' });
      case 'KeyG': return S.setTool({ k: 'mark' });
      case 'KeyL': return S.setTool({ k: 'land' });
      case 'KeyX': return S.setTool({ k: 'raze' });
      case 'KeyN': return void (S.panel.value = S.panel.value === 'science' ? null : 'science');
      case 'KeyT': return void (S.panel.value = S.panel.value === 'trade' ? null : 'trade');
      case 'KeyV': return void (S.panel.value = S.panel.value === 'relations' ? null : 'relations');
      case 'KeyB': {
        S.setTool({ k: 'look' });
        S.shelf.value = S.shelf.value ? null : 'town';
      }
    }
  }

  /** Ctrl+C по выбранному зданию: то же, что кнопка «Копировать». */
  private copySelected(): boolean {
    const sel = S.selected.value;
    const town = S.town.value;
    if (!sel || sel.k !== 'b' || !town) return false;
    const b = this.game?.buildings.get(sel.id);
    if (!b || b.k === 'townhall' || b.t !== town.id) return false;
    S.setTool({ k: 'build', b: b.k, copy: { want: b.want, prio: b.prio, crop: b.crop ?? 'turnip' } });
    playSfx('click');
    return true;
  }

  private lastSpeed = 1;
  pause() {
    const v = S.speed.value;
    if (v) this.lastSpeed = v;
    send({ k: 'speed', v: v ? 0 : this.lastSpeed });
  }

  private turnGhost() {
    S.rot.value = (S.rot.value + 1) % 4;
  }

  /** Esc и правая кнопка: шаг назад. */
  private back() {
    if (S.site.value) return void (S.site.value = null);
    if (S.panel.value) return void (S.panel.value = null);
    if (S.help.value) return void (S.help.value = false);
    if (!S.town.value) return;
    if (S.tool.value.k !== 'look') return S.setTool({ k: 'look' });
    if (S.selected.value) return void (S.selected.value = null);
    S.shelf.value = null;
  }

  // --- Действия ---

  private ping(px: number, py: number) {
    const p = this.view.groundPoint(px, py);
    if (p) send({ k: 'ping', x: Math.round(p.x * 10) / 10, y: Math.round(p.z * 10) / 10 });
  }

  /** Первое касание только показывает цену или что снесут. Возвращает false, когда пора действовать. */
  private arm(k: 'land' | 'raze', px: number, py: number): boolean {
    const p = this.view.groundPoint(px, py);
    const id = k === 'land' ? (p ? this.view.ground.provinceAt(p.x, p.z) : -1) : (this.view.buildingAt(px, py)?.id ?? -1);
    const key = id < 0 ? '' : `${k}${id}`;
    const again = !key || key === this.armed;
    this.armed = again ? '' : key;
    return !again;
  }

  private tap(kind: Kind, px: number, py: number) {
    const at = this.cell(px, py);
    const p = this.pending;
    const [w, h] = footprint(kind, S.rot.value);
    if (p && at && at.x >= p.x - 1 && at.y >= p.y - 1 && at.x <= p.x + w && at.y <= p.y + h) {
      this.click(px, py, false);
      this.pending = null;
      return;
    }
    this.pending = null;
    this.pending = this.anchor(kind, px, py);
  }

  /** Ctrl+клик по зданию: то же здание, с теми же настройками. Вернуть false — обычный выбор. */
  private copyAt(px: number, py: number): boolean {
    const town = S.town.value;
    const b = town ? this.view.buildingAt(px, py) : undefined;
    if (!b || b.k === 'townhall' || b.t !== town!.id) return false;
    S.setTool({ k: 'build', b: b.k, copy: { want: b.want, prio: b.prio, crop: b.crop ?? 'turnip' } });
    playSfx('click');
    return true;
  }

  private click(px: number, py: number, more: boolean) {
    const g = this.game!;
    const t = S.tool.value;
    if (t.k === 'look') {
      const p = this.view.personAt(px, py);
      const b = p ? undefined : this.view.buildingAt(px, py);
      this.follow = 0;
      S.detail.value = null;
      S.selected.value = p ? { k: 'c', id: p.id } : b ? { k: 'b', id: b.id } : null;
      return;
    }
    if (t.k === 'move') {
      const b = g.buildings.get(t.id);
      if (!b) { S.setTool({ k: 'look' }); return; }
      const at = this.anchor(b.k, px, py);
      if (!at) return;
      if (at.x === b.x && at.y === b.y && S.rot.value === b.r) { playSfx('error'); return S.toast('Здание уже на этом месте'); }
      const err = this.placement(g, b.k, at.x, at.y, b.id);
      if (err) { playSfx('error'); return S.toast(err); }
      if ((S.town.value?.gold ?? 0) < MOVE_COST) { playSfx('error'); return S.toast(`Нужно ${MOVE_COST} монет`); }
      playSfx('build');
      command({ k: 'move', id: b.id, x: at.x, y: at.y, r: S.rot.value });
      S.setTool({ k: 'look' });
      return;
    }
    if (t.k === 'build' || t.k === 'found') {
      const kind = t.k === 'found' ? 'townhall' : t.b;
      const at = this.anchor(kind, px, py);
      if (!at) return;
      const err = this.placement(g, kind, at.x, at.y);
      if (err) { playSfx('error'); return S.toast(err); }
      if (t.k === 'found') S.site.value = { ...at, r: S.rot.value };
      else {
        playSfx('build');
        command({ k: 'build', b: t.b, x: at.x, y: at.y, r: S.rot.value, ...(t.copy ? { want: t.copy.want, prio: t.copy.prio, crop: t.copy.crop } : {}) });
        // Дома ставят по несколько, остальное обычно по одному
        if (!more && t.b !== 'house' && t.b !== 'field') S.setTool({ k: 'look' });
      }
      return;
    }
    if (t.k === 'land') {
      const p = this.view.groundPoint(px, py);
      const id = p ? this.view.ground.provinceAt(p.x, p.z) : -1;
      if (id < 0) return;
      const err = claimError(g, id, S.town.value?.id ?? 0);
      if (err) return S.toast(err);
      command({ k: 'claim', p: id });
    }
  }

  private stroke(from: Cell | null, to: Cell | null, moved: boolean) {
    const t = S.tool.value;
    if (t.k === 'raze' && !moved) {
      const b = this.view.buildingAt(this.mouse.x, this.mouse.y);
      if (b) {
        if (b.k === 'townhall') return S.toast('Ратушу снести нельзя');
        return command({ k: 'raze', id: b.id });
      }
    }
    if (!from || !to) return;
    if (t.k === 'road') {
      const tiles = roadLine(from.x, from.y, to.x, to.y).filter((i) => !this.game!.road[i]);
      if (tiles.length) command({ k: 'road', tiles });
    } else if (t.k === 'mark') {
      command({ k: 'mark', x0: from.x, y0: from.y, x1: to.x, y1: to.y, what: S.markWhat.value, on: !S.markOff.value });
    } else if (t.k === 'raze') {
      const tiles = this.rect(from, to).filter((i) => this.game!.road[i]);
      if (tiles.length) command({ k: 'unroad', tiles });
    }
  }

  private rect(a: Cell, b: Cell): number[] {
    const out: number[] = [];
    for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) out.push(idx(x, y));
    return out;
  }

  /** Левый верхний угол здания, если его центр под курсором. */
  anchorAt(kind: Kind, x: number, z: number, r: number): Cell {
    const [w, h] = footprint(kind, r);
    return { x: Math.round(x - w / 2), y: Math.round(z - h / 2) };
  }

  private anchor(kind: Kind, px: number, py: number): Cell | null {
    if (this.pending) return this.pending;
    const p = this.view.groundPoint(px, py);
    return p && this.anchorAt(kind, p.x, p.z, S.rot.value);
  }

  private placement(g: Game, kind: Kind, x: number, y: number, ignore = 0): string | null {
    const town = S.town.value;
    const hall = town && [...g.buildings.values()].find((b) => b.k === 'townhall' && b.t === town.id);
    let home = 0;
    if (hall) {
      const [w, h] = footprint(hall.k, hall.r);
      // Область вокруг ратуши одна, берём любую её клетку
      home = g.region[idx(hall.x + (w >> 1), hall.y + (h >> 1))];
    }
    return placementError(g, kind, x, y, S.rot.value, town?.id ?? 0, home, kind === 'townhall' ? S.self.value?.towns : undefined, ignore);
  }

  // --- Каждый кадр ---

  update(dt: number) {
    const g = this.game;
    if (!g) return;
    this.steer(dt);
    this.others();
    if (S.selected.value?.k === 'c' && this.follow) {
      const p = g.people.get(this.follow);
      if (p) this.view.lookAt(p.sx + 0.5, p.sy + 0.5);
      else this.follow = 0;
    }
    const t = S.tool.value;
    if (t.k !== 'build' && t.k !== 'found' && t.k !== 'move') this.pending = null;
    if (!this.armed.startsWith(t.k)) this.armed = '';
    this.view.setLandMode(t.k === 'land');
    this.view.ground.u.uFert.value = t.k === 'build' && t.b === 'field' ? 1 : 0;
    this.hover(g);
    this.tell(t);
  }

  private steer(dt: number) {
    const k = this.keys;
    const right = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const forward = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    if (right || forward) {
      this.follow = 0;
      const v = (this.view.rig.dist * 0.85 + 5) * dt;
      this.view.panScreen(right * v, forward * v);
    }
    const turn = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
    if (turn) this.view.turn(turn * dt * 1.7);
  }

  private hover(g: Game) {
    const t = S.tool.value;
    let { x, y } = this.mouse;
    const site = S.site.value;
    const again = (what: string) => (this.finger ? [`Коснитесь ещё раз, чтобы ${what}`] : []);
    const plan = new Map<number, number>();
    const show = (lines: string[], bad = false) => {
      const old = S.tip.value;
      if (!lines.length) {
        if (old) S.tip.value = null;
      } else if (!old || old.x !== x || old.y !== y || old.bad !== bad || old.lines.join() !== lines.join()) S.tip.value = { x, y, lines, bad };
    };
    const { view } = this;
    let ghost = false;
    let circle = false;

    if (site) {
      view.setGhost('me', { k: 'townhall', ...site, ok: true });
      ghost = true;
      show([]);
    } else if ((t.k === 'build' || t.k === 'found' || t.k === 'move') && this.mouse.over && !(this.drag?.moved)) {
      const mb = t.k === 'move' ? g.buildings.get(t.id) : undefined;
      const kind = t.k === 'found' ? 'townhall' : t.k === 'move' ? mb?.k : t.b;
      const at = kind ? this.anchor(kind, x, y) : null;
      if (kind && at) {
        const r = S.rot.value;
        const err = this.placement(g, kind, at.x, at.y, t.k === 'move' ? t.id : 0);
        const [w, h] = footprint(kind, r);
        view.setGhost('me', { k: kind, ...at, r, ok: !err });
        ghost = true;
        for (let yy = at.y; yy < at.y + h; yy++) for (let xx = at.x; xx < at.x + w; xx++) if (inside(xx, yy)) plan.set(idx(xx, yy), err ? Plan.bad : Plan.ok);
        const def = BUILDINGS[kind];
        if (this.pending) {
          // Карту могли сдвинуть пальцем: подсказка держится у чертежа
          const s = view.project(at.x + w / 2, view.ground.heightAt(at.x + w / 2, at.y + h / 2), at.y + h / 2);
          if (s) [x, y] = s;
        }
        if (def.radius) {
          view.setCircle(at.x + w / 2, at.y + h / 2, def.radius);
          circle = true;
          for (const i of this.targets(g, kind, at.x, at.y, r)) if (!plan.has(i)) plan.set(i, Plan.target);
        }
        const noGold = t.k === 'move' && (S.town.value?.gold ?? 0) < MOVE_COST;
        show(err ? [err] : noGold ? [`Нужно ${MOVE_COST} монет`] : t.k === 'move' ? [`Переместить: ${MOVE_COST} монет`, ...again('переместить')] : t.k === 'found' ? [...this.judge(g, at.x + 2, at.y + 2), ...again('выбрать место')] : [...this.advise(g, kind, at.x, at.y, r), ...(t.copy ? ['С настройками исходного здания'] : []), ...again('построить')], !!err || noGold);
      } else show([]);
    } else if (t.k === 'road' && this.mouse.over) {
      const to = this.cell(x, y);
      const from = this.drag?.button === 0 ? this.drag.from : to;
      if (from && to) {
        let cost = 0;
        let ok = 0;
        let why = '';
        const allow = new Set(Object.entries(S.town.value?.rel ?? {}).filter(([, r]) => r === 'friend' || r === 'ally').map(([id]) => Number(id)));
        for (const i of roadLine(from.x, from.y, to.x, to.y)) {
          if (g.road[i]) continue;
          const err = roadError(g, i, S.town.value?.id ?? 0, allow);
          plan.set(i, err ? Plan.bad : Plan.ok);
          if (err) why = err;
          else {
            ok++;
            cost += isWater(g.map.terrain[i]) ? BRIDGE_COST : ROAD_COST;
          }
        }
        const lines = why ? [why] : [];
        if (ok) lines.unshift(`${cost} ${plural(cost, 'монета', 'монеты', 'монет')}`);
        show(lines, !ok && !!why);
      } else show([]);
    } else if (t.k === 'mark' && this.mouse.over) {
      const to = this.cell(x, y);
      const from = this.drag?.button === 0 ? this.drag.from : to;
      if (from && to) {
        const what = S.markWhat.value;
        const off = S.markOff.value;
        let n = 0;
        for (const i of this.rect(from, to)) {
          const o = g.obj[i];
          const mine = ownerAt(g, i) === S.town.value?.id;
          const fits = off
            ? g.mark[i] > 0
            : !g.mark[i] && ((what & MARK_TREES && isTree(o)) || (what & MARK_STONE && o === Obj.stone) || (what & MARK_BERRIES && o === Obj.bush && g.amt[i] >= 100));
          if (mine && fits) n++;
          plan.set(i, !mine ? Plan.bad : fits ? Plan.target : Plan.ok);
        }
        show([this.drag ? `${off ? 'Снять пометки' : 'Пометить'}: ${n}` : off ? 'Протяните по пометкам' : 'Протяните по участку']);
      } else show([]);
    } else if (t.k === 'raze' && this.mouse.over) {
      const b = this.drag?.moved ? undefined : view.buildingAt(x, y);
      if (b) {
        const [w, h] = footprint(b.k, b.r);
        for (let yy = b.y; yy < b.y + h; yy++) for (let xx = b.x; xx < b.x + w; xx++) plan.set(idx(xx, yy), Plan.bad);
        const back = b.done
          ? Object.entries(BUILDINGS[b.k].cost).map(([r, n]) => `${RESOURCES[r as Res].name.toLowerCase()} ${Math.floor(n / 2)}`)
          : Object.entries(b.got).map(([r, n]) => `${RESOURCES[r as Res].name.toLowerCase()} ${n}`);
        show(b.k === 'townhall' ? ['Ратушу снести нельзя'] : [`Снести: ${BUILDINGS[b.k].name.toLowerCase()}`, ...(back.length ? [`Вернётся: ${back.join(', ')}`] : []), ...again('снести')], true);
      } else {
        const to = this.cell(x, y);
        const from = this.drag?.button === 0 ? this.drag.from : to;
        let n = 0;
        if (from && to) {
          for (const i of this.rect(from, to)) {
            if (g.road[i]) n++;
            if (this.drag || g.road[i]) plan.set(i, g.road[i] ? Plan.bad : Plan.ok);
          }
        }
        show(n ? [`Убрать дорогу: ${n}`] : [], true);
      }
    } else if (t.k === 'land') {
      const p = this.mouse.over ? view.groundPoint(x, y) : null;
      const id = p ? view.ground.provinceAt(p.x, p.z) : -1;
      view.ground.u.uHoverProv.value = id;
      if (id >= 0) {
        const prov = g.map.provinces[id];
        const err = claimError(g, id, S.town.value?.id ?? 0);
        const names = [...new Set(prov.deposits)].map((o) => RESOURCES[DEPOSIT[o]![1]].name.toLowerCase());
        const about = [`Земля ${soil(prov.fertility)}`, ...(names.length ? [`Залежи: ${names.join(', ')}`] : [])];
        const cost = claimCost(S.town.value?.provinces ?? 0);
        show(err ? [err, ...about] : [`${cost} ${plural(cost, 'монета', 'монеты', 'монет')}`, ...about, ...again('купить')], !!err || cost > (S.town.value?.gold ?? 0));
      } else show([]);
    } else if (t.k === 'look' && this.mouse.over && !this.drag) {
      // Точный поиск под курсором не бесплатный, десяти раз в секунду достаточно
      if (performance.now() - this.looked < 90) return;
      this.looked = performance.now();
      const who = view.personAt(x, y);
      const b = who ? undefined : view.buildingAt(x, y);
      view.canvas.style.cursor = who || b ? 'pointer' : '';
      if (who) show([who.n]);
      else if (b) show([BUILDINGS[b.k].name, ...(b.done ? (b.st === 'ok' || !BUILDINGS[b.k].jobs ? [] : [statusOf(b)]) : [`Стройка: ${share(b.p)}`])]);
      else {
        const c = this.cell(x, y);
        const i = c ? idx(c.x, c.y) : -1;
        const d = i >= 0 ? DEPOSIT[g.obj[i]] : undefined;
        if (d) show([`${d[0]}: ${g.amt[i]}`]);
        else if (i >= 0 && g.obj[i] === Obj.bush) show([g.amt[i] >= 100 ? 'Ягоды созрели' : 'Куст обобран, ягоды ещё растут']);
        else show([]);
      }
    } else show([]);

    if (t.k !== 'look') view.canvas.style.cursor = t.k === 'land' ? 'pointer' : 'crosshair';
    if (!ghost) view.setGhost('me', null);

    // Выбранное здание обводим всегда, круг радиуса — если есть
    const s = S.selected.value;
    const b = s?.k === 'b' ? g.buildings.get(s.id) : undefined;
    if (circle) view.ground.u.uSelectOn.value = 0;
    else view.setSelection(b, b ? BUILDINGS[b.k].radius : 0);

    const key = `${t.k}${[...plan].map(([i, v]) => i * 256 + v).join()}`;
    if (key !== this.planKey) {
      this.planKey = key;
      view.ground.setPlan(plan);
    }
  }

  /** Что именно будет добывать здание на этом месте. */
  private targets(g: Game, kind: Kind, x: number, y: number, rot: number): number[] {
    const def = BUILDINGS[kind];
    if (!def.gather || !def.radius) return [];
    const [w, h] = footprint(kind, rot);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const out: number[] = [];
    for (let ty = Math.floor(cy - def.radius); ty <= cy + def.radius; ty++) {
      for (let tx = Math.floor(cx - def.radius); tx <= cx + def.radius; tx++) {
        if (!inside(tx, ty) || (tx + 0.5 - cx) ** 2 + (ty + 0.5 - cy) ** 2 > def.radius ** 2) continue;
        // Деревьев слишком много, чтобы обводить каждое
        if ((def.gather.objs as number[]).includes(g.obj[idx(tx, ty)]) && !isTree(g.obj[idx(tx, ty)])) out.push(idx(tx, ty));
      }
    }
    return out;
  }

  private advise(g: Game, kind: Kind, x: number, y: number, r: number): string[] {
    const def = BUILDINGS[kind];
    const lines: string[] = [];
    const words = TARGET[kind];
    if (words) {
      const n = countTargets(g, kind, x, y, r);
      lines.push(`Рядом ${n} ${plural(n, ...words)}`);
      if (kind === 'hunter') lines.push(n >= 90 ? 'Дичи будет много' : n >= 45 ? 'Дичи будет мало' : 'Лес слишком редкий');
    }
    if (kind === 'fisher') {
      const n = countTargets(g, kind, x, y, r);
      lines.push(n >= 25 ? 'Рыбы много' : 'Воды мало, улов небольшой');
    }
    if (kind === 'field') {
      const [w, h] = footprint(kind, r);
      let f = 0;
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) f += g.map.fertility[idx(xx, yy)] / (w * h);
      lines.push(`Земля ${soil(f)}: ${share(f)}`);
    }
    if (kind === 'garden') {
      const n = [...g.buildings.values()].filter((b) => b.k === 'house' && Math.hypot(b.x - x, b.y - y) <= def.radius!).length;
      lines.push(n ? `Домов рядом: ${n}` : 'Рядом нет домов');
    }
    const town = S.town.value;
    if (town) {
      if (def.gold && town.gold < def.gold) lines.push(`Нужно ${def.gold} монет`);
      const lack = Object.entries(def.cost).filter(([res, n]) => town.res[res as Res] < n);
      if (lack.length) lines.push(`Не хватает: ${lack.map(([res, n]) => `${RESOURCES[res as Res].name.toLowerCase()} ${n - town.res[res as Res]}`).join(', ')}`);
    }
    return lines.length ? lines : [def.name];
  }

  /** Оценка места для ратуши. */
  private judge(g: Game, cx: number, cy: number): string[] {
    let trees = 0;
    let bushes = 0;
    let stone = 0;
    let water = 0;
    let fert = 0;
    let land = 0;
    const R = 15;
    for (let y = cy - R; y <= cy + R; y++) {
      for (let x = cx - R; x <= cx + R; x++) {
        if (!inside(x, y) || (x - cx) ** 2 + (y - cy) ** 2 > R * R) continue;
        const i = idx(x, y);
        const o = g.obj[i];
        if (isTree(o)) trees++;
        else if (o === Obj.bush) bushes++;
        else if (o === Obj.stone) stone++;
        if (isWater(g.map.terrain[i])) water++;
        if (isLand(g.map.terrain[i]) && g.map.terrain[i] === Terrain.grass) {
          land++;
          fert += g.map.fertility[i];
        }
      }
    }
    const f = land ? fert / land : 0;
    return [
      `Лес: ${trees > 180 ? 'много' : trees > 70 ? 'есть' : 'мало'}`,
      `Ягоды: ${bushes > 9 ? 'много' : bushes > 3 ? 'есть' : 'мало'}`,
      `Рыба: ${water > 60 ? 'есть' : 'нет'}`,
      `Камень: ${stone > 3 ? 'есть' : 'нет'}`,
      `Земля: ${soil(f)}`,
    ];
  }

  // --- Другие игроки ---

  private tell(t: S.Tool) {
    const now = performance.now();
    if (now - this.lastCursor.t < 120 || !this.mouse.over || S.online.value.length < 2) return;
    const p = this.view.groundPoint(this.mouse.x, this.mouse.y);
    if (!p) return;
    const what = t.k === 'build' ? t.b : t.k === 'found' ? 'townhall' : t.k === 'look' ? null : t.k;
    const m = { k: 'cursor' as const, x: Math.round(p.x * 10) / 10, y: Math.round(p.z * 10) / 10, tool: what, r: S.rot.value };
    const key = JSON.stringify(m);
    if (key === this.lastCursor.key) return;
    this.lastCursor = { t: now, key };
    send(m);
  }

  private others() {
    for (const p of S.players.value) {
      if (p.id === S.me.value) continue;
      const c = p.online ? cursors.get(p.id) : undefined;
      const kind = c?.tool && (KINDS as readonly string[]).includes(c.tool) && performance.now() - c.at < 20_000 ? (c.tool as Kind) : null;
      if (!c || !kind) {
        this.view.setGhost(`p${p.id}`, null);
        continue;
      }
      const at = this.anchorAt(kind, c.x, c.y, c.r);
      const fits = at.x > 0 && at.y > 0 && at.x < SIZE - 6 && at.y < SIZE - 6;
      this.view.setGhost(`p${p.id}`, fits ? { k: kind, ...at, r: c.r, ok: true, color: p.color } : null);
    }
  }
}
