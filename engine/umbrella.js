// 撑伞的行人：身体用 people.js 的人物（和不撑伞的路人同一套三渲二小人），左手举到胸前握着伞柄，伞面罩在头顶。
// 走路的人是 people.js 的 walker（骨骼步态，迈腿），伞挂在它的 group 上；调用方照旧只管摆放 group（位置、朝向、缩放），
// 这里每帧按 group 实际走过的距离推进步态：走得快迈得快，停下来就并腿站定，脚不在地上滑。
// 伞面是八角的浅锥（真伞是八根伞骨），双面材质，从低机位往上看能看到伞里面；伞的大小和位置不随人的身高变（伞径 0.56 m）。
import { THREE, toon } from './ctx.js';
import { Batch } from './storefront.js';
import { walker, figure, UMBRELLA_GRIP } from './people.js';

const SHAFT = '#2d2d30', HANDLE = '#3a2c24';
const canopyGeo = new THREE.ConeGeometry(0.56, 0.26, 8, 1, true);
const tipGeo = new THREE.ConeGeometry(0.018, 0.1, 6);
const shaftGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 6);
const handleGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 6);

const mat = toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide });
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _E = new THREE.Euler(), _P = new THREE.Vector3(), _S = new THREE.Vector3(), _D = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);
function put(b, geo, color, x, y, z, rot = [0, 0, 0], scale = [1, 1, 1]){
  _Q.setFromEuler(_E.set(...rot));
  b.add(geo, _M.compose(_P.set(x, y, z), _Q, _S.set(...scale)), color);
}
function stick(b, geo, color, a, c){
  _D.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const len = _D.length();
  _Q.setFromUnitVectors(_Y, _D.clone().divideScalar(len));
  b.add(geo, _M.compose(_P.set((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2), _Q, _S.set(1, len, 1)), color);
}

// 伞：伞柄从手里（UMBRELLA_GRIP）往上斜到头顶，伞面略往前倾（挡迎面的雨）；手下面露出一截伞把
const TOP = [0.03, 2.13, 0.05];   // 伞面中心和原来一样在 (0.03, 2.02, 0.05)，伞径 0.56，场景里按伞径分的道不用改
const cache = new Map();
function umbrellaGeo(canopy){
  if (cache.has(canopy)) return cache.get(canopy);
  const b = new Batch(), G = UMBRELLA_GRIP;
  const d = [TOP[0] - G[0], TOP[1] - G[1], TOP[2] - G[2]], n = Math.hypot(...d);
  stick(b, handleGeo, HANDLE, [G[0] - d[0] / n * 0.1, G[1] - d[1] / n * 0.1, G[2] - d[2] / n * 0.1], [G[0] + d[0] / n * 0.04, G[1] + d[1] / n * 0.04, G[2] + d[2] / n * 0.04]);
  stick(b, shaftGeo, SHAFT, G, TOP);
  put(b, canopyGeo, canopy, TOP[0], TOP[1] - 0.11, TOP[2], [0.1, Math.PI / 8, 0]);
  put(b, tipGeo, SHAFT, TOP[0], TOP[1] + 0.06, TOP[2]);
  const geo = b.build();
  cache.set(canopy, geo);
  return geo;
}

const seedOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) % 100000; };
let count = 0;

// 撑伞的人，面朝 +z，脚底在 y = 0；返回 Group（已加进 app.world），调用方摆放和移动
// o：{ coat, pants, canopy 伞色, bag 书包色（可选，有就背双肩包）, stride }
//   stride 为 0 时是站着不动的人（静态网格）；其他值（原来是固定的步幅）现在只表示「会走」：步子按 group 每帧实际走的距离自动迈
export function umbrellaPerson(app, { coat = '#3a3f4a', pants = '#2b2b30', canopy = '#24252b', bag = null, stride = 0.14 } = {}){
  const look = { seed: seedOf(`${coat}|${pants}|${canopy}|umb`), coat, pants, hat: null, bag: bag ? 'backpack' : null, ...(bag ? { bagCol: bag } : {}) };
  const umb = new THREE.Mesh(umbrellaGeo(canopy), mat);
  umb.name = '撑伞的人·伞'; umb.castShadow = true; umb.receiveShadow = true;
  if (!stride){
    const g = figure(app, look, 'stand', 'umbrella');
    g.children[0].name = '撑伞的人';
    g.add(umb); app.world.add(g);
    return g;
  }
  const w = walker(app, { ...look, hold: 'umbrella', speed: 0, phase: (count++ * 1.7) % 6.283 });
  const g = w.group;
  w.mesh.name = '撑伞的人';
  g.add(umb);
  // 按 group 实际的位移推进步态（onFrame 在所有 onUpdate 之后，这一帧的位置已经摆好）
  let dt = 0, lastV = 0, inited = false;
  const last = new THREE.Vector3();
  let lastYaw = 0;
  app.onUpdate((d) => { dt = d; });
  app.onFrame(() => {
    const p = g.position;
    if (!inited){ inited = true; last.copy(p); lastYaw = g.rotation.y; return; }
    if (dt <= 0) return;
    const dist = Math.hypot(p.x - last.x, p.z - last.z);
    // 一帧里挪了 1 米以上是调用方瞬移（循环回到起点），这一帧沿用上一帧的速度
    let v = dist > 1 ? lastV : dist / dt / Math.max(g.scale.x, 0.05);
    let dy = g.rotation.y - lastYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    lastV = v;
    w.step(dt, v, dy / dt);
    last.copy(p); lastYaw = g.rotation.y;
  });
  return g;
}
