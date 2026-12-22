// Значки зданий и ресурсов: снимки тех же моделей, что стоят на карте.
import * as THREE from 'three';
import { KINDS, type Kind } from '../../shared/buildings';
import { RES, type Res } from '../../shared/resources';
import { cargoGeometry, coinGeometry } from './cargo';
import { makeMaterial } from './materials';
import { buildingModel, sailsGeometry } from './models';

export const pics = {
  res: {} as Record<Res | 'gold', string>,
  house: ['', '', ''],
  building: {} as Record<Kind, string>,
};

const SIZE = 176;

export function makeThumbs() {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setSize(SIZE, SIZE, false);
  r.setClearColor(0, 0);
  r.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight('#fff0d8', 2.9);
  sun.position.set(-3, 5, 4);
  const rim = new THREE.DirectionalLight('#bcd4ff', 0.9);
  rim.position.set(4, 2, -3);
  scene.add(sun, rim, new THREE.HemisphereLight('#dcebf7', '#9a8a62', 1.7));
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
  const wood = makeMaterial('building');
  const plain = new THREE.MeshLambertMaterial({ vertexColors: true });

  const shot = (parts: THREE.Mesh[], yaw: number, pitch: number, exposure = 1): string => {
    r.toneMappingExposure = exposure;
    for (const p of parts) scene.add(p);
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    // Рамка точно по силуэту
    const lo = [Infinity, Infinity];
    const hi = [-Infinity, -Infinity];
    const v = new THREE.Vector3();
    for (const p of parts) {
      p.updateMatrixWorld();
      const a = p.geometry.getAttribute('position');
      for (let i = 0; i < a.count; i++) {
        v.fromBufferAttribute(a, i).applyMatrix4(p.matrixWorld);
        const s = [v.dot(right), v.dot(up)];
        for (const k of [0, 1]) {
          lo[k] = Math.min(lo[k], s[k]);
          hi[k] = Math.max(hi[k], s[k]);
        }
      }
    }
    const half = (Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2) * 1.03;
    const mid = right.clone().multiplyScalar((lo[0] + hi[0]) / 2).addScaledVector(up, (lo[1] + hi[1]) / 2);
    cam.left = cam.bottom = -half;
    cam.right = cam.top = half;
    cam.position.copy(mid).addScaledVector(dir, 20);
    cam.up.set(0, 1, 0);
    cam.lookAt(mid);
    cam.updateProjectionMatrix();
    r.render(scene, cam);
    for (const p of parts) scene.remove(p);
    return r.domElement.toDataURL();
  };

  const house = (geo: THREE.BufferGeometry, at: [number, number, number] = [0, 0, 0]) => {
    const g = geo.clone();
    g.setAttribute('aInst', new THREE.InstancedBufferAttribute(new Float32Array([1, 0, 99, 0]), 4));
    g.setAttribute('aTown', new THREE.InstancedBufferAttribute(new Float32Array([0.58, 0.06, 0.028]), 3));
    const m = new THREE.InstancedMesh(g, wood, 1);
    m.setMatrixAt(0, new THREE.Matrix4());
    m.position.set(...at);
    m.frustumCulled = false;
    return m;
  };

  for (const k of KINDS) {
    const m = buildingModel(k, 1, 0);
    const parts = [house(m.geo)];
    if (m.sails) parts.push(house(sailsGeometry(), m.sails));
    pics.building[k] = shot(parts, 0.62, 0.5);
  }
  for (const l of [1, 2, 3]) pics.house[l - 1] = shot([house(buildingModel('house', l, 0).geo)], 0.62, 0.5);
  for (const res of RES) pics.res[res] = shot([new THREE.Mesh(cargoGeometry(res), plain)], 0.55, 0.45, res === 'coal' ? 3 : 1); // чёрный уголь на тёмной доске терялся
  pics.res.gold = shot([new THREE.Mesh(coinGeometry(), plain)], 0.5, 0.5);

  wood.dispose();
  plain.dispose();
  r.dispose();
  r.forceContextLoss();
}
