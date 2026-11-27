// 骑车的人：props.js 的自行车加一个坐在车座上、手扶车把的人（一只脚踩在高处、一只在低处）。
// 人的零件按顶点色合成一个网格；同样衣服颜色的人共用几何。车身沿局部 z，车头朝 +z
import { THREE, toon, mesh } from './ctx.js';
import { bike } from './props.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const SKIN = '#f1c9a5', HAIR = '#2b2422', SHOE = '#2a2626';
const riderMat = toon(0xffffff, { vertexColors: true });
const Y = new THREE.Vector3(0, 1, 0), D = new THREE.Vector3(), Q = new THREE.Quaternion(), M = new THREE.Matrix4(), S1 = new THREE.Vector3(1, 1, 1), P = new THREE.Vector3(), CC = new THREE.Color();

function part(list, geo, color, at, q){
  const g = geo.clone();
  M.compose(P.set(...at), q || Q.identity(), S1); g.applyMatrix4(M);
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); list.push({ g: n, color }); } else list.push({ g, color });
}
function limb(list, color, a, b, r){
  D.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = D.length();
  const q = new THREE.Quaternion().setFromUnitVectors(Y, D.divideScalar(len || 1));
  part(list, new THREE.CapsuleGeometry(r, Math.max(len, 0.001), 3, 8), color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], q);
}
const cache = new Map();
function riderGeo(coat, pants){
  const key = coat + '|' + pants;
  if (cache.has(key)) return cache.get(key);
  const L = [];
  // 腿：左脚踩在前上方，右脚在后下方
  const feet = [[-0.1, 0.5, -0.06], [0.1, 0.2, -0.32]];
  const knees = [[-0.11, 0.86, 0.02], [0.11, 0.62, -0.02]];
  for (let i = 0; i < 2; i++){
    const s = i ? 1 : -1;
    limb(L, pants, [s * 0.09, 0.94, -0.3], knees[i], 0.072);
    limb(L, pants, knees[i], feet[i], 0.062);
    part(L, new THREE.BoxGeometry(0.11, 0.07, 0.24), SHOE, [feet[i][0], feet[i][1] - 0.03, feet[i][2] + 0.04]);
  }
  // 上身前倾，手扶车把
  const torso = new THREE.CapsuleGeometry(0.17, 0.34, 4, 10); torso.scale(1.2, 1, 0.78);
  part(L, torso, coat, [0, 1.17, -0.2], new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38, 0, 0)));
  part(L, new THREE.CylinderGeometry(0.05, 0.056, 0.12, 8), SKIN, [0, 1.5, -0.06], new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0, 0)));
  part(L, new THREE.SphereGeometry(0.13, 14, 10), SKIN, [0, 1.62, -0.02]);
  part(L, new THREE.SphereGeometry(0.142, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.44), HAIR, [0, 1.632, -0.036], new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.32, 0, 0)));
  for (const s of [-1, 1]){
    limb(L, coat, [s * 0.2, 1.38, -0.1], [s * 0.25, 1.16, 0.16], 0.055);
    limb(L, coat, [s * 0.25, 1.16, 0.16], [s * 0.25, 0.95, 0.38], 0.05);
    part(L, new THREE.SphereGeometry(0.05, 8, 6), SKIN, [s * 0.25, 0.93, 0.4]);
  }
  for (const p of L){
    for (const a of Object.keys(p.g.attributes)) if (a !== 'position' && a !== 'normal') p.g.deleteAttribute(a);
    const n = p.g.attributes.position.count, col = new Float32Array(n * 3);
    CC.set(p.color);
    for (let i = 0; i < n; i++){ col[i * 3] = CC.r; col[i * 3 + 1] = CC.g; col[i * 3 + 2] = CC.b; }
    p.g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const g = mergeGeometries(L.map(p => p.g), false);
  for (const p of L) p.g.dispose();
  cache.set(key, g);
  return g;
}

// 返回 Group（车加人），由调用方摆放和移动
export function rider(app, coat, pants, bikeColor = '#f2c230', basket = true){
  const g = bike(bikeColor, basket);
  g.add(mesh(riderGeo(coat, pants), riderMat, true, true));
  app.world.add(g);
  return g;
}
