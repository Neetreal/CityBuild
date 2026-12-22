// Растущий набор одинаковых объектов со своими данными у каждого.
import * as THREE from 'three';

export interface Channel {
  name: string;
  size: number;
}

export class Instances {
  mesh!: THREE.InstancedMesh;
  private cap = 0;
  private count = 0;
  readonly data: Record<string, THREE.InstancedBufferAttribute> = {};

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly geo: THREE.BufferGeometry,
    private readonly mat: THREE.Material,
    private readonly channels: Channel[],
    private readonly opt: { cast?: boolean; receive?: boolean; depth?: THREE.Material; color?: boolean; order?: number; bounds?: THREE.Sphere } = {},
  ) {}

  /** Готовит место под n объектов. Старые данные не сохраняются. */
  begin(n: number) {
    this.count = 0;
    if (n <= this.cap) return;
    this.cap = Math.ceil(n * 1.35) + 4;
    if (this.mesh) {
      this.parent.remove(this.mesh);
      this.mesh.dispose();
    }
    // Вершины общие, данные экземпляров свои
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(this.geo.attributes)) g.setAttribute(k, a);
    g.setIndex(this.geo.index);
    g.boundingSphere = this.geo.boundingSphere;
    for (const c of this.channels) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * c.size), c.size);
      a.setUsage(THREE.DynamicDrawUsage);
      this.data[c.name] = a;
      g.setAttribute(c.name, a);
    }
    const m = new THREE.InstancedMesh(g, this.mat, this.cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (this.opt.color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3).fill(1), 3);
    m.castShadow = !!this.opt.cast;
    m.receiveShadow = !!this.opt.receive;
    if (this.opt.depth) m.customDepthMaterial = this.opt.depth;
    if (this.opt.order) m.renderOrder = this.opt.order;
    if (this.opt.bounds) m.boundingSphere = this.opt.bounds;
    else m.frustumCulled = false;
    this.mesh = m;
    this.parent.add(m);
  }

  add(m: THREE.Matrix4): number {
    this.mesh.setMatrixAt(this.count, m);
    return this.count++;
  }

  set(name: string, i: number, ...v: number[]) {
    const a = this.data[name];
    (a.array as Float32Array).set(v, i * a.itemSize);
  }

  end() {
    if (!this.mesh) return;
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const a of Object.values(this.data)) a.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

const q = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const p = new THREE.Vector3();
const s = new THREE.Vector3();

/** Матрица: место, поворот вокруг вертикали, размер. */
export function place(out: THREE.Matrix4, x: number, y: number, z: number, ry = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  return out.compose(p.set(x, y, z), q.setFromAxisAngle(up, ry), s.set(sx, sy, sz));
}

/** Повторяемое «случайное» число для клетки. */
export function rand(i: number, salt = 0): number {
  let h = Math.imul(i + 1, 374761393) ^ Math.imul(salt + 7, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
