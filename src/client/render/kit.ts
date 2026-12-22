// Конструктор моделей: складывает простые формы в одну геометрию с цветами вершин.
import * as THREE from 'three';
import { Rng } from '../../shared/rng';

export type V3 = [number, number, number];

export interface Paint {
  /** Светится, когда в здании горит свет. */
  glow?: number;
  /** Красится в цвет города или одежды. */
  tint?: number;
  /** Качается на ветру (для листвы) либо номер подвижной части тела. */
  sway?: number;
  /** Разброс яркости. */
  vary?: number;
}

export interface Pose extends Paint {
  /** Без крышек: для деталей, у которых торцы не видны. */
  open?: boolean;
  rx?: number;
  ry?: number;
  rz?: number;
}

const tmp = new THREE.Vector3();
const e1 = new THREE.Vector3();
const e2 = new THREE.Vector3();

export class Kit {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private fx: number[] = [];
  private m = new THREE.Matrix4();
  readonly rng: Rng;

  constructor(seed = 1) {
    this.rng = new Rng(seed);
  }

  /** Рисует fn в сдвинутой, повёрнутой вокруг вертикали и растянутой системе координат. */
  at(x: number, y: number, z: number, fn: () => void, ry = 0, s = 1) {
    const old = this.m;
    this.m = old.clone().multiply(
      new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(s, s, s)),
    );
    fn();
    this.m = old;
  }

  private shade(color: string, vary: number): THREE.Color {
    const c = new THREE.Color(color);
    if (vary) c.multiplyScalar(1 + (this.rng.next() - 0.5) * vary);
    return c;
  }

  /** Плоский многоугольник, вершины против часовой стрелки, если смотреть снаружи. */
  face(pts: V3[], color: string | THREE.Color, p: Paint = {}, local?: THREE.Matrix4) {
    const c = typeof color === 'string' ? this.shade(color, p.vary ?? 0) : color;
    const v = pts.map((q) => {
      tmp.set(q[0], q[1], q[2]);
      if (local) tmp.applyMatrix4(local);
      return tmp.applyMatrix4(this.m).clone();
    });
    e1.subVectors(v[1], v[0]);
    e2.subVectors(v[2], v[0]);
    const n = e1.cross(e2).normalize();
    for (let k = 1; k < v.length - 1; k++) {
      for (const q of [v[0], v[k], v[k + 1]]) {
        this.pos.push(q.x, q.y, q.z);
        this.nor.push(n.x, n.y, n.z);
        this.col.push(c.r, c.g, c.b);
        this.fx.push(p.glow ?? 0, p.tint ?? 0, p.sway ?? 0);
      }
    }
  }

  private pose(x: number, y: number, z: number, p: Pose): THREE.Matrix4 {
    return new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
  }

  /** Брусок: x, z — центр, y — низ. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: string, p: Pose = {}) {
    const c = this.shade(color, p.vary ?? 0.08);
    const m = this.pose(x, y, z, p);
    const a = w / 2;
    const b = d / 2;
    const f = (pts: V3[]) => this.face(pts, c, p, m);
    f([[-a, 0, b], [a, 0, b], [a, h, b], [-a, h, b]]);
    f([[a, 0, -b], [-a, 0, -b], [-a, h, -b], [a, h, -b]]);
    f([[a, 0, b], [a, 0, -b], [a, h, -b], [a, h, b]]);
    f([[-a, 0, -b], [-a, 0, b], [-a, h, b], [-a, h, -b]]);
    f([[-a, h, b], [a, h, b], [a, h, -b], [-a, h, -b]]);
    f([[-a, 0, -b], [a, 0, -b], [a, 0, b], [-a, 0, b]]);
  }

  /** Усечённый конус (цилиндр, конус, шатёр): стоит на y, sides граней. */
  cone(r0: number, r1: number, h: number, sides: number, x: number, y: number, z: number, color: string, p: Pose = {}) {
    const c = this.shade(color, p.vary ?? 0.08);
    const m = this.pose(x, y, z, p);
    const at = (k: number, r: number, yy: number): V3 => {
      const a = ((k + 0.5) / sides) * Math.PI * 2;
      return [Math.sin(a) * r, yy, Math.cos(a) * r];
    };
    for (let k = 0; k < sides; k++) {
      if (r1 > 0) this.face([at(k, r0, 0), at(k + 1, r0, 0), at(k + 1, r1, h), at(k, r1, h)], c, p, m);
      else this.face([at(k, r0, 0), at(k + 1, r0, 0), [0, h, 0]], c, p, m);
    }
    if (p.open) return;
    const ring = (r: number, yy: number) => Array.from({ length: sides }, (_, k) => at(k, r, yy));
    if (r1 > 0) this.face(ring(r1, h), c, p, m);
    if (r0 > 0) this.face(ring(r0, 0).reverse(), c, p, m);
  }

  /** Бревно вдоль оси x или z: шестигранник с торцами посветлее. */
  log(len: number, r: number, x: number, y: number, z: number, axis: 'x' | 'z', color: string, end = '#c9a06a') {
    const c = this.shade(color, 0.16);
    const e = this.shade(end, 0.12);
    const m = this.pose(x, y, z, axis === 'x' ? { ry: Math.PI / 2 } : {});
    const at = (k: number, zz: number): V3 => {
      const a = ((k + 0.5) / 6) * Math.PI * 2;
      return [Math.cos(a) * r, Math.sin(a) * r, zz];
    };
    const l = len / 2;
    for (let k = 0; k < 6; k++) this.face([at(k, l), at(k, -l), at(k + 1, -l), at(k + 1, l)], c, {}, m);
    this.face(Array.from({ length: 6 }, (_, k) => at(k, l)), e, {}, m);
    this.face(Array.from({ length: 6 }, (_, k) => at(5 - k, -l)), e, {}, m);
  }

  /** Плита: верхняя грань по четырём точкам, толщина вниз. */
  slab(a: V3, b: V3, c: V3, d: V3, t: number, color: string, p: Paint = {}) {
    const col = this.shade(color, p.vary ?? 0.1);
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      .cross(new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2]))
      .normalize()
      .multiplyScalar(-t);
    const low = (q: V3): V3 => [q[0] + n.x, q[1] + n.y, q[2] + n.z];
    const [a1, b1, c1, d1] = [low(a), low(b), low(c), low(d)];
    this.face([a, b, c, d], col, p);
    this.face([d1, c1, b1, a1], col, p);
    this.face([a1, b1, b, a], col, p);
    this.face([b1, c1, c, b], col, p);
    this.face([c1, d1, d, c], col, p);
    this.face([d1, a1, a, d], col, p);
  }

  /** Ком: неровный многогранник для крон, камней и куч. */
  blob(rx: number, ry: number, rz: number, x: number, y: number, z: number, color: string, p: Pose & { rough?: number; detail?: number } = {}) {
    // detail −1 — восьмигранник, для мелочи вроде ягод
    const g = (p.detail ?? 0) < 0 ? new THREE.OctahedronGeometry(1) : new THREE.IcosahedronGeometry(1, p.detail ?? 0);
    const a = g.getAttribute('position') as THREE.BufferAttribute;
    const m = this.pose(x, y, z, p);
    const c = this.shade(color, p.vary ?? 0.1);
    const bump = new Map<string, number>();
    const at = (i: number): V3 => {
      const key = `${a.getX(i).toFixed(3)},${a.getY(i).toFixed(3)},${a.getZ(i).toFixed(3)}`;
      let k = bump.get(key);
      if (k === undefined) bump.set(key, (k = 1 + (this.rng.next() - 0.5) * (p.rough ?? 0.25)));
      return [a.getX(i) * rx * k, a.getY(i) * ry * k, a.getZ(i) * rz * k];
    };
    for (let i = 0; i < a.count; i += 3) this.face([at(i), at(i + 1), at(i + 2)], c, p, m);
    g.dispose();
  }

  /** Цвет темнеет к земле: дешёвая имитация затенения. */
  build(ground = 0.3): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    if (ground > 0) {
      for (let i = 0; i < this.pos.length; i += 3) {
        const y = Math.min(1, Math.max(0, this.pos[i + 1] / 0.45));
        const k = 1 - ground * (1 - y) * (1 - y);
        this.col[i] *= k;
        this.col[i + 1] *= k;
        this.col[i + 2] *= k;
      }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aFx', new THREE.Float32BufferAttribute(this.fx, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
