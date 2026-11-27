// 撑伞的行人：和 props.js 的人物同样的身材比例（约 1.73 m，头身比约 1:6.6），右手举到胸前握着伞柄，伞面罩在头顶。
// 不改 props.js：人和伞在这里另外组装，零件按顶点色合成一个几何（一个人一个 draw call）；同样配色的人共用几何。
// 伞面是八角的浅锥（真伞是八根伞骨），双面材质，从低机位往上看能看到伞里面。
import { THREE, toon } from './ctx.js';
import { Batch } from './storefront.js';

const SKIN = '#f1c9a5', HAIR = '#2b2422', SHOE = '#2a2626', SHAFT = '#2d2d30';
const headGeo = new THREE.SphereGeometry(0.13, 14, 10);
const hairGeo = new THREE.SphereGeometry(0.142, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.44);
const handGeo = new THREE.SphereGeometry(0.05, 8, 6);
const neckGeo = new THREE.CylinderGeometry(0.05, 0.056, 0.12, 8);
const shoeGeo = new THREE.BoxGeometry(0.11, 0.07, 0.25);
const torsoGeo = new THREE.CapsuleGeometry(0.17, 0.36, 4, 10);
const canopyGeo = new THREE.ConeGeometry(0.56, 0.26, 8, 1, true);
const tipGeo = new THREE.ConeGeometry(0.018, 0.1, 6);
const shaftGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 6);
const bagGeo = new THREE.BoxGeometry(0.3, 0.4, 0.16);

const mat = toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide });
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _E = new THREE.Euler(), _P = new THREE.Vector3(), _S = new THREE.Vector3(), _D = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);
function put(b, geo, color, x, y, z, rot = [0, 0, 0], scale = [1, 1, 1]){
  _Q.setFromEuler(_E.set(...rot));
  b.add(geo, _M.compose(_P.set(x, y, z), _Q, _S.set(...scale)), color);
}
// 两个关节之间的胶囊
function limb(b, color, a, c, r){
  _D.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const len = _D.length();
  _Q.setFromUnitVectors(_Y, _D.divideScalar(len || 1));
  const g = new THREE.CapsuleGeometry(r, Math.max(len, 0.001), 3, 8);
  b.add(g, _M.compose(_P.set((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2), _Q, _S.set(1, 1, 1)), color);
  g.dispose();
}
function stick(b, color, a, c){
  _D.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const len = _D.length();
  _Q.setFromUnitVectors(_Y, _D.clone().divideScalar(len));
  b.add(shaftGeo, _M.compose(_P.set((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2), _Q, _S.set(1, len, 1)), color);
}

const cache = new Map();
function figureGeo(coat, pants, canopy, bag, stride){
  const key = [coat, pants, canopy, bag, stride].join('|');
  if (cache.has(key)) return cache.get(key);
  const b = new Batch();
  // 腿：迈步，一前一后
  for (const s of [-1, 1]){
    const fz = s * stride;
    limb(b, pants, [s * 0.085, 0.84, 0], [s * 0.085, 0.08, fz], 0.07);
    put(b, shoeGeo, SHOE, s * 0.085, 0.035, fz + 0.03);
  }
  put(b, torsoGeo, coat, 0, 1.15, 0, [0, 0, 0], [1.2, 1, 0.78]);
  put(b, neckGeo, SKIN, 0, 1.52, 0);
  put(b, headGeo, SKIN, 0, 1.62, 0);
  put(b, hairGeo, HAIR, 0, 1.632, -0.014, [-0.32, 0, 0]);
  // 左手自然垂下，右手举到胸前握伞柄
  limb(b, coat, [-0.215, 1.43, 0], [-0.245, 0.87, 0.04], 0.055);
  put(b, handGeo, SKIN, -0.245, 0.82, 0.05);
  limb(b, coat, [0.2, 1.42, 0], [0.25, 1.14, 0.12], 0.055);
  limb(b, coat, [0.25, 1.14, 0.12], [0.1, 1.28, 0.25], 0.05);
  put(b, handGeo, SKIN, 0.09, 1.29, 0.26);
  if (bag) put(b, bagGeo, bag, 0, 1.18, -0.24);
  // 伞：伞柄从手里往上斜到头顶，伞面略往前倾（挡迎面的雨）
  const top = [0.03, 2.13, 0.05];
  stick(b, SHAFT, [0.09, 1.18, 0.27], top);
  put(b, canopyGeo, canopy, 0.03, 2.02, 0.05, [0.1, Math.PI / 8, 0]);
  put(b, tipGeo, SHAFT, 0.03, 2.19, 0.05);
  const geo = b.build();
  cache.set(key, geo);
  return geo;
}

// 撑伞的人，面朝 +z；返回 Group（调用方摆放和做走路动画）
// o：{ coat, pants, canopy 伞色, bag 书包色（可选）, stride 步幅（米） }
export function umbrellaPerson(app, { coat = '#3a3f4a', pants = '#2b2b30', canopy = '#24252b', bag = null, stride = 0.14 } = {}){
  const m = new THREE.Mesh(figureGeo(coat, pants, canopy, bag, stride), mat);
  m.name = '撑伞的人'; m.castShadow = true; m.receiveShadow = true;
  const g = new THREE.Group(); g.add(m);
  app.world.add(g);
  return g;
}
