// Подписи поверх карты: курсоры друзей, беды зданий, имя выбранного жителя.
import { BUILDINGS, footprint } from '../shared/buildings';
import type { BuildingView } from '../shared/protocol';
import type { Res } from '../shared/resources';
import type { Game } from './game';
import { cursors } from './net';
import { pics } from './render/thumbs';
import { buildingModel } from './render/models';
import type { View } from './render/view';
import * as S from './store';

class Pool {
  private readonly nodes = new Map<string, HTMLElement>();
  private readonly seen = new Set<string>();

  constructor(private readonly root: HTMLElement, private readonly cls: string) {}

  put(key: string, x: number, y: number, look: string, fill: (el: HTMLElement) => void) {
    let el = this.nodes.get(key);
    if (!el) {
      el = document.createElement('div');
      el.className = this.cls;
      this.root.append(el);
      this.nodes.set(key, el);
    }
    if (el.dataset.look !== look) {
      el.dataset.look = look;
      el.replaceChildren();
      fill(el);
    }
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    this.seen.add(key);
  }

  /** Убирает подписи, которые в этом кадре не понадобились. */
  sweep() {
    for (const [k, el] of this.nodes) {
      if (this.seen.has(k)) continue;
      el.remove();
      this.nodes.delete(k);
    }
    this.seen.clear();
  }
}

const img = (src: string) => {
  const i = document.createElement('img');
  i.src = src;
  i.alt = '';
  return i;
};

/** Чего не хватает зданию: значок и пояснение, либо null. */
function trouble(b: BuildingView, g: Game): { pic: string; cls: string } | null {
  const def = BUILDINGS[b.k];
  if (!b.done) {
    const t = g.towns.get(b.t);
    const lack = (Object.entries(def.cost) as [Res, number][]).find(([r, n]) => (b.got[r] ?? 0) < n && (t?.res[r] ?? 0) < 1);
    return lack ? { pic: pics.res[lack[0]], cls: 'lack' } : null;
  }
  if (!def.jobs || !b.want) return null;
  if (b.st === 'noinput') {
    const lack = (Object.entries(def.recipe?.in ?? {}) as [Res, number][]).find(([r, n]) => (b.in[r] ?? 0) < n);
    return lack ? { pic: pics.res[lack[0]], cls: 'lack' } : null;
  }
  if (b.st === 'noale') return { pic: pics.res.ale, cls: 'lack' };
  if (b.st === 'full') return { pic: pics.building.warehouse, cls: 'lack' };
  if (b.st === 'notarget') return { pic: '', cls: 'stop' };
  if (b.st === 'nostaff') return { pic: '', cls: 'who' };
  return null;
}

export class Labels {
  private readonly people: Pool;
  private readonly marks: Pool;
  private readonly names: Pool;
  private readonly levels: Pool;

  constructor(private readonly view: View, root: HTMLElement) {
    this.marks = new Pool(root, 'mark');
    this.names = new Pool(root, 'nametag');
    this.people = new Pool(root, 'cursor');
    this.levels = new Pool(root, 'halllvl');
  }

  update() {
    const g = S.game.now;
    const { view } = this;
    if (g && S.link.value !== 'menu') {
      if (view.rig.dist < 62 && S.badges.value) {
        for (const b of g.buildings.values()) {
          const t = trouble(b, g);
          if (!t) continue;
          const [w, h] = footprint(b.k, b.r);
          const y = view.ground.buildingLevel(b.k, b.x, b.y, b.r) + (b.done ? 1.7 : 1.2);
          const p = view.project(b.x + w / 2, y, b.y + h / 2);
          if (p) this.marks.put(`b${b.id}`, p[0], p[1], t.cls + t.pic.length, (el) => {
            el.className = `mark ${t.cls}`;
            // Повёрнутая «булавка» — отдельный внутренний слой: rotate на самом .mark
            // вращал бы уже сдвинутый transform вокруг угла экрана, и значки улетали
            const pin = document.createElement('div');
            pin.className = 'pin';
            if (t.pic) pin.append(img(t.pic));
            el.append(pin);
          });
        }
      }
      // Уровень ратуши — постоянная подпись над шпилем, видна всегда
      for (const b of g.buildings.values()) {
        if (b.k !== 'townhall' || !b.done) continue;
        // Над верхом модели текущего уровня: башни выше — подпись поднимается вместе с ними
        const top = Math.max(5.7, buildingModel('townhall', b.lvl, 0).height + 0.9);
        const y = view.ground.buildingLevel('townhall', b.x, b.y, b.r) + top;
        const p = view.project(b.x + 2, y, b.y + 2);
        if (p) this.levels.put(`l${b.id}`, p[0], p[1], String(b.lvl), (el) => (el.textContent = `ур. ${b.lvl}`));
      }
      const s = S.selected.value;
      const who = s?.k === 'c' ? g.people.get(s.id) : undefined;
      if (who && !(who.now.in && !who.moving)) {
        const p = view.project(who.sx + 0.5, view.ground.walkAt(who.sx + 0.5, who.sy + 0.5) + 0.62, who.sy + 0.5);
        if (p) this.names.put('me', p[0], p[1], who.n, (el) => (el.textContent = who.n));
      }
      for (const pl of S.players.value) {
        const c = cursors.get(pl.id);
        if (!c || !pl.online || pl.id === S.me.value) continue;
        // Движение чужого курсора сглаживаем: сообщения приходят раз в 120 мс
        const show = this.smooth(pl.id, c.x, c.y);
        const p = view.project(show[0], Math.max(-0.2, view.ground.heightAt(show[0], show[1])), show[1]);
        if (p) this.people.put(`p${pl.id}`, p[0], p[1], pl.name + pl.color, (el) => {
          el.style.setProperty('--c', pl.color);
          const n = document.createElement('span');
          n.textContent = pl.name;
          el.append(n);
        });
      }
    }
    this.marks.sweep();
    this.names.sweep();
    this.people.sweep();
    this.levels.sweep();
  }

  private readonly at = new Map<number, [number, number]>();
  private smooth(id: number, x: number, y: number): [number, number] {
    const a = this.at.get(id);
    if (!a || Math.hypot(a[0] - x, a[1] - y) > 40) {
      this.at.set(id, [x, y]);
      return [x, y];
    }
    a[0] += (x - a[0]) * 0.22;
    a[1] += (y - a[1]) * 0.22;
    return a;
  }
}
