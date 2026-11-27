// 人物：三渲二小人。身高约 1.71 m，头高 0.252 m，头身比约 6.8；有脸（眼睛、眉毛、腮红、嘴）、四种发型、
// 几种外套（立领夹克、卫衣、敞怀外套、羽绒服、长大衣，带领口和衣襟）、裤子或长裙、鞋，学生多背双肩包
// 零件都挂在 13 根骨头上：
//   站着、蹲着、坐着的人按姿势在 CPU 上把零件摆好，合成一个静态网格（一个 draw call，阴影再一个）；
//   走路的人用骨骼蒙皮（SkinnedMesh），整个人还是一个网格，每帧只改 13 根骨头的旋转。
// 零件颜色写进顶点色，所有人共用一个材质；围巾按 cur.snow 显示（冬天才有），不另占 draw call
import { THREE, mulberry32, toon } from './ctx.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/* ---------- 材质：白底 toon，颜色来自顶点色；围巾零件（aScarf = 1）不下雪时缩成一点 ---------- */
const scarfU = { uScarf: { value: 0 } };
export const personMat = toon(0xffffff, { vertexColors: true });
personMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, scarfU);
  // 蒙皮在 begin_vertex 之后，缩成的点再随骨头移动，三角形仍是退化的，不出片元
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aScarf;\nuniform float uScarf;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n  if (aScarf > uScarf) transformed = vec3(0.0, 1.3, 0.0);');
};
const hooked = new WeakSet();
function hook(app){
  if (hooked.has(app)) return;
  hooked.add(app);
  app.onApply((cur) => { scarfU.uScarf.value = cur.snow > 0.5 ? 1 : 0; });
}

/* ---------- 配色 ---------- */
const SKINS = ['#f3cfae', '#f1c9a5', '#eec19c', '#e9b993'];
const HAIRS = ['#231d1c', '#2b2422', '#33261f', '#4a3326', '#1d1b20'];
const SHOES = ['#2a2626', '#ece8df', '#5a4334', '#3a3d44', '#d9d2c4', '#2a2626'];
const BAGS = ['#2b2d33', '#3d4a5c', '#6b4f3a', '#8a3a33', '#d8cdb8', '#2f4a3a', '#4a4f57'];
const SCARVES = ['#b8433a', '#e6d8bd', '#33405a', '#c8902f', '#7d8f6a', '#9a3f5a'];
const HATS = ['#2b2d33', '#d8cdb8', '#8a3a33', '#3d4a5c', '#c8902f'];
const INNERS = ['#f1ede4', '#d9d4ca', '#3a3d44', '#c7b9a2'];
const EYE = '#2a201e', BLUSH = '#f2a593', MOUTH = '#b9675c', CAM = '#1f1f22', LENS = '#3a3a3f', GLASS = '#2a2a2e', TIGHTS = '#2c2a2e';
const shade = (hex, k) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();

// 外观：颜色、发型、衣服、包。o 里给了的字段直接用，没给的按 seed 随机挑。
// 每个字段都先抽一次随机数再看覆盖，改一个字段不会让别的字段跟着变
// o: { seed, female, hair: short|side|pony|bob, hat: null|beanie|cap, glasses, coat, coatType: jacket|hoodie|open|puffer|long,
//      pants, legs: slim|wide|skirt, shoe, bag: null|backpack|cross, scarf, height }
export function makeLook(o = {}){
  const r = mulberry32((o.seed ?? 1) * 7919 + 13);
  const pick = (a) => a[Math.floor(r() * a.length) % a.length];
  const fem = r() < 0.5;
  const v = {
    fem, skin: pick(SKINS), hairCol: pick(HAIRS),
    hairM: pick(['short', 'side', 'short']), hairF: pick(['pony', 'bob', 'pony']),
    hatR: r(), hat: pick(['beanie', 'cap']), hatCol: pick(HATS),
    glasses: r() < 0.3,
    coatType: pick(['jacket', 'jacket', 'hoodie', 'open', 'puffer', 'long']),
    inner: pick(INNERS),
    legsR: r(), shoe: pick(SHOES), soleR: r(),
    bagR: r(), bagCol: pick(BAGS),
    scarf: r() < 0.65, scarfCol: pick(SCARVES),
    hR: r(),
  };
  const female = o.female ?? v.fem;
  const coatType = o.coatType ?? (v.coatType === 'long' && !female ? 'jacket' : v.coatType);
  const shoe = o.shoe ?? v.shoe;
  const L = {
    fem: female,
    skin: o.skin ?? v.skin,
    hair: o.hair ?? (female ? v.hairF : v.hairM),
    hairCol: o.hairCol ?? v.hairCol,
    hat: o.hat !== undefined ? o.hat : (v.hatR < 0.18 ? v.hat : null),
    hatCol: v.hatCol,
    glasses: o.glasses ?? v.glasses,
    coat: o.coat ?? '#3a3a3f',
    coatType,
    inner: v.inner,
    pants: o.pants ?? '#2b2b30',
    legs: o.legs ?? (female && v.legsR < 0.35 ? 'skirt' : (v.legsR > 0.72 ? 'wide' : 'slim')),
    shoe,
    sole: new THREE.Color(shoe).getHSL({}).l < 0.4 && v.soleR < 0.6 ? '#ebe7de' : shade(shoe, 0.82),
    bag: o.bag !== undefined ? o.bag : (v.bagR < 0.55 ? 'backpack' : (v.bagR < 0.72 ? 'cross' : null)),
    bagCol: o.bagCol ?? v.bagCol,
    scarf: o.scarf ?? v.scarf,
    scarfCol: o.scarfCol ?? v.scarfCol,
    height: o.height ?? (female ? 0.93 + 0.04 * v.hR : 0.98 + 0.05 * v.hR),
  };
  L.bulk = L.coatType === 'puffer' ? 0.02 : L.coatType === 'hoodie' ? 0.006 : 0;
  return L;
}
const lookKey = (L) => JSON.stringify(L);

/* ---------- 几何缓存和小工具 ---------- */
const GC = new Map();
const memo = (k, f) => { let g = GC.get(k); if (!g){ g = f(); GC.set(k, g); } return g; };
const ball = (w = 10, h = 7) => memo(`ball${w}|${h}`, () => new THREE.SphereGeometry(1, w, h));
const box = (x, y, z) => memo(`box${x}|${y}|${z}`, () => new THREE.BoxGeometry(x, y, z));
const cyl = (seg, open = false) => memo(`cyl${seg}|${open}`, () => new THREE.CylinderGeometry(1, 1, 1, seg, 1, open));
// 两头圆的锥管：底端球心在原点、半径 r1，顶端球心在 (0, len, 0)、半径 r2。四肢、马尾、围巾垂下的一头
function tube(r1, r2, len, seg = 8){
  return memo(`tube${r1.toFixed(4)}|${r2.toFixed(4)}|${len.toFixed(4)}|${seg}`, () => {
    const pts = [];
    for (let i = 0; i <= 2; i++){ const a = -Math.PI / 2 + i * Math.PI / 4; pts.push(new THREE.Vector2(Math.max(0, r1 * Math.cos(a)), r1 * Math.sin(a))); }
    for (let i = 0; i <= 2; i++){ const a = i * Math.PI / 4; pts.push(new THREE.Vector2(Math.max(0, r2 * Math.cos(a)), len + r2 * Math.sin(a))); }
    return new THREE.LatheGeometry(pts, seg);
  });
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// rows: [[y, 半宽 A, 半厚 B], ...]，自下而上；返回 y 处的 [A, B]
function prof(rows, y){
  if (y <= rows[0][0]) return [rows[0][1], rows[0][2]];
  for (let i = 1; i < rows.length; i++){
    if (y <= rows[i][0]){
      const [y0, a0, b0] = rows[i - 1], [y1, a1, b1] = rows[i], t = (y - y0) / (y1 - y0);
      return [a0 + (a1 - a0) * t, b0 + (b1 - b0) * t];
    }
  }
  const l = rows[rows.length - 1]; return [l[1], l[2]];
}
// 椭圆截面上 x 处的表面 z（前表面为正）
function surfZ(rows, x, y){ const [a, b] = prof(rows, y); return b * Math.sqrt(Math.max(0, 1 - (x / a) ** 2)); }
// 截面为椭圆的车削体（外套、长裙），上下封口。法线按压扁比例解析地改，接缝处不会有明暗断层
function shellGeo(rows, seg = 16){
  return memo('shell' + rows.map(r => r.map(v => v.toFixed(4)).join(',')).join(';'), () => {
    const top = rows[rows.length - 1][0] + 0.007;
    const pts = [new THREE.Vector2(0, rows[0][0]), ...rows.map(([y, a]) => new THREE.Vector2(a, y)), new THREE.Vector2(0, top)];
    const g = new THREE.LatheGeometry(pts, seg);
    const p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++){
      const [a, b] = prof(rows, Math.min(p.getY(i), rows[rows.length - 1][0])), k = b / a;
      p.setZ(i, p.getZ(i) * k);
      v.set(n.getX(i), n.getY(i), n.getZ(i) / k).normalize(); n.setXYZ(i, v.x, v.y, v.z);
    }
    return g;
  });
}

/* ---------- 头：下半部收窄成瓜子脸，下巴略收 ---------- */
const HC = [0, 1.578, 0.004], HR = [0.104, 0.126, 0.112];   // 头心、头的三个半径
const jawX = (dy) => 1 - 0.22 * Math.max(0, -dy) ** 1.5, jawZ = (dy) => 1 - 0.12 * Math.max(0, -dy) ** 1.5;
function headGeo(){
  return memo('head', () => {
    const g = new THREE.SphereGeometry(1, 16, 12);
    const p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++){
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), fx = jawX(y), fz = z > 0 ? jawZ(y) : 1;
      p.setXYZ(i, HR[0] * x * fx, HR[1] * y, HR[2] * z * fz);
      v.set(x / (HR[0] * fx), y / HR[1], z / (HR[2] * fz)).normalize(); n.setXYZ(i, v.x, v.y, v.z);
    }
    return g;
  });
}
// 脸上 (x, y)（相对头心）处的表面 z（相对头心）
function faceZ(x, y){
  const dy = y / HR[1], dx = x / (HR[0] * jawX(dy));
  return HR[2] * Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy)) * jawZ(dy);
}

/* ---------- 骨架 ----------
 * 13 根骨头：0 骨盆 1 腰 2 颈根（头） 3/4 左上臂/左前臂 5/6 右上臂/右前臂 7/8/9 左大腿/小腿/脚 10/11/12 右大腿/小腿/脚
 * 人面朝 +z，左手在 +x；绑定姿势是立正、手臂自然下垂，骨头都不带旋转（所以骨头局部坐标 = 骨架坐标减关节位置） */
const PARENT = [-1, 0, 1, 1, 3, 1, 5, 0, 7, 8, 0, 10, 11];
const ROOT = 0, SPINE = 1, HEAD = 2, ARM = [3, 5], FORE = [4, 6], THIGH = [7, 10], SHIN = [8, 11], FOOT = [9, 12];
const V3 = (a) => new THREE.Vector3(...a);
function makeRig(L){
  const sx = (L.fem ? 0.168 : 0.182) + L.bulk * 0.5, ex = sx + 0.021, hx = L.fem ? 0.084 : 0.088;
  const J = [[0, 0.94, 0], [0, 1.04, 0], [0, 1.455, 0]];
  for (const s of [1, -1]) J.push([s * sx, 1.385, -0.01], [s * ex, 1.1, -0.01]);
  for (const s of [1, -1]) J.push([s * hx, 0.88, 0], [s * (hx + 0.004), 0.47, 0.005], [s * (hx + 0.006), 0.075, -0.005]);
  const rig = { L, J: J.map(V3), bones: [], d0: [], len: [] };
  rig.wrist = [1, -1].map(s => V3([s * (ex + 0.012), 0.855, 0.005]));
  rig.hand = [1, -1].map(s => V3([s * (ex + 0.015), 0.81, 0.008]));
  rig.bones = rig.J.map(() => new THREE.Bone());
  rig.bones.forEach((b, i) => { const p = PARENT[i]; b.position.copy(rig.J[i]); if (p >= 0){ b.position.sub(rig.J[p]); rig.bones[p].add(b); } });
  // 肢体在绑定姿势下的指向和长度（IK 用）
  const seg = (i, to) => { const d = to.clone().sub(rig.J[i]); rig.len[i] = d.length(); rig.d0[i] = d.normalize(); };
  for (let k = 0; k < 2; k++){
    seg(ARM[k], rig.J[FORE[k]]); seg(FORE[k], rig.hand[k]);
    seg(THIGH[k], rig.J[SHIN[k]]); seg(SHIN[k], rig.J[FOOT[k]]);
  }
  rig.leg = rig.J[THIGH[0]].y - rig.J[FOOT[0]].y;
  return rig;
}

// 骨头在骨架空间（网格局部坐标）里的矩阵：沿父链乘到第一根不是骨头的祖先为止。要求链上的 .matrix 是新的
const _M = new THREE.Matrix4(), _Mb = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _Qb = new THREE.Quaternion();
const _P = new THREE.Vector3(), _S = new THREE.Vector3(), _D = new THREE.Vector3(), _E = new THREE.Vector3(), _A = new THREE.Vector3(), _N = new THREE.Vector3();
function rigM(b, out){
  out.copy(b.matrix);
  for (let p = b.parent; p && p.isBone; p = p.parent) out.premultiply(p.matrix);
  return out;
}
// 让骨头在骨架空间里朝向 q（绑定姿势下骨头不带旋转，所以要的局部旋转 = 父骨头的骨架旋转的逆 × q）
function orient(b, q){
  if (b.parent && b.parent.isBone){ rigM(b.parent, _Mb).decompose(_P, _Qb, _S); b.quaternion.copy(_Qb.invert().multiply(q)); }
  else b.quaternion.copy(q);
  b.updateMatrix();
}
// 让骨头 i 的绑定指向 d0 在骨架空间里指向 dir
function aim(rig, i, dir){ orient(rig.bones[i], _Q.setFromUnitVectors(rig.d0[i], _N.copy(dir).normalize())); }
// 两节 IK：上节 i、下节 j，末端够向骨架空间的 target，pole 是肘（膝）弯出去的方向
function ik(rig, i, j, target, pole){
  const b = rig.bones[i];
  b.updateMatrix();
  const S = _A.setFromMatrixPosition(rigM(b, _M));
  const a = rig.len[i], c = rig.len[j];
  _D.subVectors(target, S);
  const d = THREE.MathUtils.clamp(_D.length(), Math.abs(a - c) + 1e-3, a + c - 1e-4);
  _D.normalize();
  const cosA = (a * a + d * d - c * c) / (2 * a * d), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _E.copy(pole).addScaledVector(_D, -pole.dot(_D)).normalize();   // pole 去掉沿伸展方向的分量
  _E.multiplyScalar(a * sinA).addScaledVector(_D, a * cosA).add(S);   // 肘（膝）
  _P.subVectors(_E, S); aim(rig, i, _P);
  _P.subVectors(target, _E); aim(rig, j, _P);
}

/* ---------- 零件：在绑定姿势里摆好，记下挂在哪根骨头 ---------- */
// o.rot 欧拉角 / o.q 四元数，o.scale 缩放，o.scarf 围巾；
// o.soft 给了时按顶点位置软绑定（见 softW）：外套、贴在外套上的条带、长裙。soft 的值是下摆跟大腿走的最大比例
function parts(){
  const list = [];
  const k = {
    list,
    add(geo, color, bone, pos, o = {}){
      const q = o.q || new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.rot || [0, 0, 0])));
      list.push({ geo, color, bone, m: new THREE.Matrix4().compose(V3(pos), q, V3(o.scale || [1, 1, 1])), soft: o.soft ?? null, scarf: o.scarf ? 1 : 0 });
      return k;
    },
    // 椭球：c 为中心，r 为三个半径
    ell(color, bone, c, r, o = {}, w = 9, h = 6){ return k.add(ball(w, h), color, bone, c, { ...o, scale: r }); },
    // 锥管：从 a（半径 ra）到 b（半径 rb）。竖着的肢体从下往上给，避免 setFromUnitVectors 遇到正好反向
    limb(color, bone, a, b, ra, rb, o = {}){
      _D.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const len = _D.length();
      return k.add(tube(ra, rb, len, o.seg || 8), color, bone, a, { ...o, q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), _D.divideScalar(len || 1)) });
    },
    // 两点之间的扁条（背包带、拉链、翻领），w 宽、t 厚，宽度方向尽量保持在 x 上
    strip(color, bone, a, b, w, t, o = {}){
      _D.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const len = _D.length();
      return k.add(box(w, 1, t), color, bone, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
        { ...o, scale: [1, len + t, 1], q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), _D.divideScalar(len || 1)) });
    },
  };
  return k;
}
const H = (x, y, z) => [HC[0] + x, HC[1] + y, HC[2] + z];   // 相对头心的点

// 外套轮廓：[y, 半宽, 半厚]，自下而上。男款肩宽、腰直；女款肩窄、收腰
const COAT_M = [[0.76, 0.165, 0.122], [0.8, 0.168, 0.126], [0.9, 0.162, 0.12], [1.02, 0.15, 0.11], [1.14, 0.153, 0.115], [1.26, 0.158, 0.12], [1.34, 0.16, 0.114], [1.4, 0.148, 0.1], [1.44, 0.112, 0.08], [1.468, 0.068, 0.06]];
const COAT_F = [[0.76, 0.168, 0.125], [0.8, 0.17, 0.128], [0.9, 0.16, 0.118], [1.02, 0.138, 0.102], [1.14, 0.142, 0.11], [1.26, 0.148, 0.118], [1.33, 0.147, 0.108], [1.39, 0.134, 0.094], [1.43, 0.1, 0.074], [1.462, 0.062, 0.056]];
function coatRows(L){
  const base = L.fem ? COAT_F : COAT_M, t = L.coatType, top = base.slice(-3);
  const bulk = (rows, b) => rows.map(([y, a, c]) => [y, a + b, c + b]);
  if (t === 'puffer'){
    // 羽绒服：整体胖一圈，每 10 厘米一道绗线（凹进去的地方出墨线）
    const rows = [];
    for (let i = 0, y = 0.74; y < 1.385; y = 0.74 + ++i * 0.1 / 3){   // 每道绗线三个采样，凹处正好落在采样点上
      const [a, c] = prof(base, y), dip = 0.011 * (1 - Math.sqrt(Math.abs(Math.sin(Math.PI * (y - 0.74) / 0.1))));
      rows.push([y, a + 0.02 - dip, c + 0.02 - dip]);
    }
    return rows.concat(bulk(top, 0.014));
  }
  if (t === 'hoodie') return [[0.77, (L.fem ? 0.155 : 0.152), 0.115], [0.8, 0.168, 0.128]].concat(bulk(base.slice(2, -3), 0.006), top);
  if (t === 'long') return [[0.46, 0.215, 0.19], [0.56, 0.2, 0.172], [0.66, 0.186, 0.156]].concat(bulk(base.slice(1, -3), 0.004), top);
  return base;
}

// 整个人的零件表。hold: null | 'camera'（相机挂在头上，双手由姿势里的 IK 去扶）
function body(L, rig, hold){
  const k = parts(), J = rig.J.map(v => v.toArray());
  const rows = coatRows(L), coat = L.coat, dark = shade(coat, 0.72), b = L.bulk;
  const zF = (x, y) => surfZ(rows, x, y);
  const hem = rows[0][0];

  /* 头和脸 */
  k.add(headGeo(), L.skin, HEAD, HC);
  k.limb(L.skin, HEAD, [0, 1.405, 0], [0, 1.5, 0.002], L.fem ? 0.04 : 0.045, L.fem ? 0.039 : 0.043, { seg: 10 });
  for (const s of [1, -1]){
    const ex = s * 0.041, ey = -0.016, ez = faceZ(ex, ey);
    // 眼睛：竖着的深色小块，只凸出脸 4 毫米，远处不会描出碎线
    k.ell(EYE, HEAD, H(ex, ey, ez - 0.004), [0.0135, 0.021, 0.008], { rot: [0, s * 0.38, 0] }, 7, 5);
    k.ell(shade(L.hairCol, 0.9), HEAD, H(s * 0.043, 0.024, faceZ(s * 0.043, 0.024) - 0.002), [0.02, 0.0045, 0.005], { rot: [0, s * 0.4, -s * 0.1] }, 6, 3);
    k.ell(BLUSH, HEAD, H(s * 0.058, -0.047, faceZ(s * 0.058, -0.047) - 0.0025), [0.017, 0.009, 0.004], { rot: [0, s * 0.55, 0] }, 6, 3);
    k.ell(L.skin, HEAD, H(s * 0.1, -0.02, -0.008), [0.016, 0.028, 0.022], { rot: [0, s * 0.3, 0] }, 6, 4);
  }
  k.ell(MOUTH, HEAD, H(0, -0.079, faceZ(0, -0.079) - 0.0015), [0.011, 0.0028, 0.003], {}, 6, 3);
  if (L.glasses){
    for (const s of [1, -1]){
      const ex = s * 0.041, ez = faceZ(ex, -0.014);
      k.add(memo('rim', () => new THREE.TorusGeometry(1, 0.14, 3, 10)), GLASS, HEAD, H(ex, -0.014, ez + 0.009), { scale: [0.025, 0.022, 0.025], rot: [0, s * 0.3, 0] });
      k.strip(GLASS, HEAD, H(s * 0.068, -0.01, faceZ(s * 0.068, -0.01) + 0.004), H(s * 0.104, -0.008, -0.01), 0.004, 0.004);
    }
    k.strip(GLASS, HEAD, H(-0.016, -0.008, faceZ(0, -0.008) + 0.008), H(0.016, -0.008, faceZ(0, -0.008) + 0.008), 0.004, 0.004);
  }

  /* 头发：几块变形的椭球拼。都离开眼睛和腮红（单元测试里用射线核对过），戴帽子时不画刘海和头顶 */
  const hc = L.hairCol, hat = L.hat;
  k.ell(hc, HEAD, H(0, 0.03, -0.012), [0.111, 0.112, 0.12], {}, 12, 9);   // 发顶和后脑
  if (L.hair === 'short' || L.hair === 'side'){
    k.ell(hc, HEAD, H(0, -0.035, -0.06), [0.09, 0.07, 0.07]);   // 后脑勺下沿
    for (const s of [1, -1]) k.ell(hc, HEAD, H(s * 0.099, 0.0, 0.014), [0.012, 0.03, 0.02], {}, 6, 5);   // 鬓角
    if (!hat){
      if (L.hair === 'short'){
        k.ell(hc, HEAD, H(0.012, 0.072, 0.072), [0.098, 0.038, 0.05], { rot: [-0.55, 0.12, 0] });
        k.ell(hc, HEAD, H(0.03, 0.112, 0.02), [0.05, 0.03, 0.07], { rot: [0.3, 0.3, 0.2] }, 8, 6);
        k.ell(hc, HEAD, H(-0.035, 0.108, -0.01), [0.05, 0.03, 0.07], { rot: [0.2, -0.4, -0.2] }, 8, 6);
      } else {
        k.ell(hc, HEAD, H(0.028, 0.07, 0.07), [0.105, 0.042, 0.052], { rot: [-0.5, 0.25, -0.22] });
        k.ell(hc, HEAD, H(-0.01, 0.085, 0.0), [0.108, 0.068, 0.114]);
      }
    }
  } else if (L.hair === 'pony'){
    if (!hat) for (const s of [1, -1]) k.ell(hc, HEAD, H(s * 0.04, 0.07, 0.074), [0.062, 0.034, 0.045], { rot: [-0.55, s * 0.25, -s * 0.35] }, 8, 6);
    for (const s of [1, -1]) k.ell(hc, HEAD, H(s * 0.091, -0.035, 0.035), [0.016, 0.065, 0.022], { rot: [0, 0, s * 0.08] }, 8, 6);   // 鬓边垂下的两缕
    k.ell(L.scarfCol, HEAD, H(0, 0.02, -0.123), [0.024, 0.024, 0.018], {}, 8, 6);   // 发圈
    k.limb(hc, HEAD, H(0, -0.19, -0.165), H(0, 0.015, -0.135), 0.02, 0.042);
    k.ell(hc, HEAD, H(0, -0.04, -0.158), [0.046, 0.075, 0.042], {}, 8, 6);
  } else {   // bob 齐肩短发
    if (!hat) k.ell(hc, HEAD, H(0, 0.062, 0.075), [0.1, 0.038, 0.05], { rot: [-0.45, 0, 0] });
    for (const s of [1, -1]) k.ell(hc, HEAD, H(s * 0.097, -0.06, -0.012), [0.034, 0.1, 0.088], { rot: [0, 0, s * 0.1] });
    k.ell(hc, HEAD, H(0, -0.06, -0.06), [0.112, 0.105, 0.075]);
  }
  if (hat === 'beanie'){
    k.ell(L.hatCol, HEAD, H(0, 0.05, -0.006), [0.12, 0.112, 0.126], {}, 12, 8);
    k.add(cyl(16), shade(L.hatCol, 0.86), HEAD, H(0, 0.036, -0.004), { scale: [0.123, 0.038, 0.129], rot: [-0.15, 0, 0] });
    k.ell(L.hatCol, HEAD, H(0, 0.16, -0.02), [0.032, 0.03, 0.032], {}, 8, 6);
  } else if (hat === 'cap'){
    k.ell(L.hatCol, HEAD, H(0, 0.05, -0.006), [0.116, 0.09, 0.122], {}, 12, 8);
    k.add(cyl(14), shade(L.hatCol, 0.86), HEAD, H(0, 0.031, 0.118), { scale: [0.078, 0.008, 0.07], rot: [-0.12, 0, 0] });
  }

  /* 外套：躯干一整块（骨盆到腰渐变，弯腰时不裂开），加领口、衣襟 */
  const soft = L.coatType === 'long' ? 0.7 : 0;   // 长大衣的下摆跟着腿摆
  k.add(shellGeo(rows, L.coatType === 'puffer' ? 12 : 16), coat, ROOT, [0, 0, 0], { soft });
  // 贴着前胸的一条（拉链、里衣、翻领）：x(y) 给出每个高度的横向位置，分 n 段贴着外套表面
  const front = (x, off, w, t, col, y0, y1, n = 6) => {
    for (let i = 0; i < n; i++){
      const ya = y0 + (y1 - y0) * i / n, yb = y0 + (y1 - y0) * (i + 1) / n, xa = x(ya), xb = x(yb);
      k.strip(col, ROOT, [xa, ya, zF(xa, ya) + off], [xb, yb, zF(xb, yb) + off], w, t, { soft });
    }
  };
  const off = L.coatType === 'puffer' ? 0.006 : 0.003;
  // 领口：上细下粗的一圈（不封口），下沿藏进外套里
  const collar = (r0, r1, h, col) => k.add(memo(`collar${r0}|${r1}|${h}`, () => new THREE.CylinderGeometry(r1, r0, h, 14, 1, true)), col, SPINE, [0, 1.47, -0.004], { scale: [1, 1, 0.92] });
  if (L.coatType === 'jacket' || L.coatType === 'puffer'){
    front(() => 0, off, 0.014, 0.006, dark, hem + 0.01, 1.43);   // 拉链
    if (L.coatType === 'puffer') collar(0.08, 0.07, 0.075, shade(coat, 0.9));
    else collar(0.068, 0.06, 0.055, shade(coat, 0.9));
  } else if (L.coatType === 'hoodie'){
    k.ell(coat, SPINE, [0, 1.448, -0.088], [0.112, 0.058, 0.068], { rot: [0.35, 0, 0] }, 10, 6);   // 帽子堆在脖子后面
    for (const s of [1, -1]) k.limb('#eeeae2', SPINE, [s * 0.032, 1.3, zF(0.032, 1.3) + 0.006], [s * 0.03, 1.42, zF(0.03, 1.42) + 0.006], 0.005, 0.005, { seg: 4 });
    collar(0.062, 0.056, 0.04, shade(coat, 0.9));
  } else {   // open / long：敞怀，露出里面的衣服，两片翻领
    front(() => 0, off, 0.07, 0.006, L.inner, hem + 0.02, 1.44);
    for (const s of [1, -1]) front((y) => s * (0.02 + (y - 1.22) * 0.26), off + 0.004, 0.034, 0.008, shade(coat, 0.86), 1.22, 1.445, 3);
    collar(0.07, 0.064, 0.05, shade(coat, 0.86));
  }

  /* 包 */
  if (L.bag === 'backpack'){
    const y = 1.16, zb = -(zF(0, y) + 0.062), bc = L.bagCol;
    k.add(memo('pack', () => new THREE.CapsuleGeometry(0.1, 0.16, 2, 8)), bc, SPINE, [0, y, zb], { scale: [1.35, 1, 0.6] });
    k.add(memo('pocket', () => new THREE.CapsuleGeometry(0.07, 0.05, 2, 6)), shade(bc, 0.85), SPINE, [0, y - 0.08, zb - 0.052], { scale: [1.3, 1, 0.5] });
    const sx = (L.fem ? 0.08 : 0.088) + b * 0.3, st = shade(bc, 0.8);
    for (const s of [1, -1]){
      const x = s * sx, pts = [1.12, 1.24, 1.35, 1.43].map(yy => [x, yy, zF(x, yy) + off + 0.003]);
      pts.push([x, 1.462 + b * 0.5, -0.004], [x, 1.42, -zF(x, 1.42) - 0.006], [x * 0.9, 1.33, zb + 0.03]);
      for (let i = 0; i < pts.length - 1; i++) k.strip(st, SPINE, pts[i], pts[i + 1], 0.034, 0.01);
    }
  } else if (L.bag === 'cross'){
    // 斜挎包：带子从左肩斜到右胯，包挂在右胯前
    const st = shade(L.bagCol, 0.8), n = 6;
    for (const side of [1, -1]){
      for (let i = 0; i < n; i++){
        const t0 = i / n, t1 = (i + 1) / n, p = (t) => { const x = 0.09 - 0.24 * t, y = 1.44 - 0.5 * t; return [x, y, side * (surfZ(rows, x, y) + off + 0.003)]; };
        k.strip(st, ROOT, p(t0), p(t1), 0.028, 0.008, { soft: 0 });
      }
    }
    k.strip(st, SPINE, [0.09, 1.44, zF(0.09, 1.44) + 0.006], [0.09, 1.462 + b * 0.5, -0.004], 0.028, 0.008);
    k.strip(st, SPINE, [0.09, 1.462 + b * 0.5, -0.004], [0.09, 1.44, -zF(0.09, 1.44) - 0.006], 0.028, 0.008);
    const bx = -0.09, by = 0.88;
    k.add(box(0.16, 0.12, 0.05), L.bagCol, ROOT, [bx, by, zF(bx, by) + 0.03], { rot: [0, -0.35, 0] });
    k.add(box(0.162, 0.05, 0.054), shade(L.bagCol, 0.85), ROOT, [bx, by + 0.04, zF(bx, by) + 0.031], { rot: [0, -0.35, 0] });
  }

  /* 围巾（冬天才显示）：绕颈一圈，前面垂下一头 */
  if (L.scarf){
    const sc = L.scarfCol;
    k.add(memo('scarf', () => new THREE.TorusGeometry(1, 0.42, 5, 12)), sc, SPINE, [0, 1.447, -0.005], { scale: [0.075 * 1.15, 0.075 * 0.98, 0.075 * 1.1], rot: [Math.PI / 2, 0, 0], scarf: 1 });
    k.limb(sc, SPINE, [0.058, 1.22, zF(0.058, 1.22) + 0.022 + b], [0.045, 1.42, zF(0.045, 1.42) + 0.03 + b], 0.02, 0.022, { scale: [1.6, 1, 0.6], scarf: 1 });
  }

  /* 手臂：袖子两节、手 */
  for (let s = 0; s < 2; s++){
    const sg = s ? -1 : 1, A = J[ARM[s]], E = J[FORE[s]], W = rig.wrist[s].toArray(), Hd = rig.hand[s].toArray();
    k.limb(coat, ARM[s], E, A, 0.047 + b * 0.5, 0.054 + b * 0.6);
    k.limb(coat, FORE[s], W, E, 0.041 + b * 0.4, 0.047 + b * 0.5);
    if (L.coatType === 'puffer' || L.coatType === 'hoodie') k.limb(dark, FORE[s], [W[0], W[1] - 0.004, W[2]], [W[0], W[1] + 0.018, W[2]], 0.044 + b * 0.45, 0.044 + b * 0.45);   // 袖口
    k.ell(L.skin, FORE[s], Hd, [0.036, 0.05, 0.027], { rot: [0, 0, sg * 0.1] }, 8, 6);
  }

  /* 腿：裤子（或长裙 + 深色袜裤）、鞋 */
  const skirt = L.legs === 'skirt', legCol = skirt ? TIGHTS : L.pants;
  const R = L.legs === 'wide' ? [0.084, 0.076, 0.074, 0.078] : skirt ? [0.07, 0.056, 0.052, 0.044] : [0.078, 0.062, 0.058, 0.049];
  k.ell(legCol, ROOT, [0, 0.86, -0.005], [L.fem ? 0.15 : 0.158, 0.118, 0.118], {}, 10, 6);   // 胯
  for (let s = 0; s < 2; s++){
    const Hp = J[THIGH[s]], Kn = J[SHIN[s]], An = J[FOOT[s]];
    k.limb(legCol, THIGH[s], Kn, Hp, R[1], R[0]);
    k.limb(legCol, SHIN[s], An, Kn, R[3], R[2]);
    k.ell(L.shoe, FOOT[s], [An[0], 0.045, An[2] + 0.045], [0.048, 0.04, 0.112], {}, 10, 6);
    k.add(box(0.094, 0.016, 0.225), L.sole, FOOT[s], [An[0], 0.009, An[2] + 0.045]);
  }
  if (skirt && L.coatType !== 'long'){
    // 长裙：上沿藏在外套下摆里，往下张开到小腿
    const [ha, hb] = prof(rows, hem), [ta, tb] = prof(rows, 1.0);
    k.add(shellGeo([[0.4, 0.25, 0.24], [0.5, 0.225, 0.212], [0.62, 0.194, 0.172], [hem, ha - 0.007, hb - 0.007], [1.0, ta - 0.012, tb - 0.012]]), L.pants, ROOT, [0, 0, 0], { soft: 0.75 });
  }

  /* 举到眼前的相机：挂在头上，镜头朝前（+z） */
  if (hold === 'camera'){
    const ey = -0.012, ez = faceZ(0.041, -0.016) + 0.004;
    k.add(box(0.13, 0.085, 0.066), CAM, HEAD, H(-0.028, ey, ez + 0.048))
      .add(box(0.045, 0.026, 0.05), CAM, HEAD, H(-0.028, ey + 0.05, ez + 0.046))
      .add(cyl(12), LENS, HEAD, H(-0.012, ey - 0.004, ez + 0.112), { scale: [0.031, 0.065, 0.031], rot: [Math.PI / 2, 0, 0] })
      .add(cyl(12), CAM, HEAD, H(-0.012, ey - 0.004, ez + 0.148), { scale: [0.034, 0.012, 0.034], rot: [Math.PI / 2, 0, 0] });
    // 两只手扶的位置（头骨局部 → 姿势里换算到骨架空间）：右手握机身右端，左手托镜头
    rig.grip = [V3(H(-0.002, ey - 0.05, ez + 0.1)), V3(H(-0.1, ey - 0.012, ez + 0.044))];
  }
  return k.list;
}

/* ---------- 姿势 ---------- */
const _T = new THREE.Vector3(), _pole = new THREE.Vector3(), _I = new THREE.Quaternion();
function syncAll(rig){ for (const b of rig.bones) b.updateMatrix(); }
// 头骨上的点（绑定坐标）在当前姿势下的骨架坐标
function onHead(rig, p, out){ return out.copy(p).sub(rig.J[HEAD]).applyMatrix4(rigM(rig.bones[HEAD], _M)); }
function holdCamera(rig){
  syncAll(rig);
  for (let s = 0; s < 2; s++){
    const sg = s ? -1 : 1;
    ik(rig, ARM[s], FORE[s], onHead(rig, rig.grip[s], _T), _pole.set(sg * 0.5, -1, 0));
  }
}
function flatFeet(rig){ for (const f of FOOT){ syncAll(rig); orient(rig.bones[f], _I.identity()); } }
// 撑伞：左手（+x 一侧）举在胸前握伞柄的点，单位是米、在人的 group 坐标里（不随身高缩放，伞的大小、位置对谁都一样；umbrella.js 照这个点装伞）。
// 伞柄从这里斜到头顶正上方，在脸颊外侧前面约 15 cm 经过
export const UMBRELLA_GRIP = [0.15, 1.17, 0.28];
function holdUmbrella(rig){
  syncAll(rig);
  ik(rig, ARM[0], FORE[0], _T.set(...UMBRELLA_GRIP).divideScalar(rig.L.height), _pole.set(0.6, -0.35, -0.6));
}
// 坐椅子（chair）：髋关节高 CHAIR.hip（= 小腿长 + 脚踝高，大腿水平、小腿垂直、脚平放在 y = 0），屁股落在座面 CHAIR.seat 上（骨架坐标，乘身高是米）。
// hold 'wheel' 时双手握身前的方向盘：轮心 CHAIR.wheel，半径 0.16，轮面法线朝前下方（转向柱沿法线往前下方伸 0.45 插进仪表台）
const CHAIR_HIP = 0.075 + 0.395, WHEEL_B = 0.75, WHEEL_R = 0.16;
export const CHAIR = {
  hip: CHAIR_HIP,
  seat: [0, CHAIR_HIP - 0.11, -0.02],
  wheel: [0, CHAIR_HIP + 0.3, 0.4], wheelR: WHEEL_R, wheelTilt: WHEEL_B,
  column: [0, -Math.sin(WHEEL_B), Math.cos(WHEEL_B)], columnLen: 0.45,
};
const POSES = {
  // 站着：手臂自然下垂、略向外，肘微弯；拿相机时双手举到眼前
  stand(rig, hold){
    const B = rig.bones;
    B[ROOT].rotation.set(0, 0, 0.015);
    B[SPINE].rotation.set(0.02, 0, -0.012);
    for (let s = 0; s < 2; s++){
      const sg = s ? -1 : 1;
      B[ARM[s]].rotation.set(-0.03, 0, sg * (0.02 + rig.L.bulk * 0.8));
      B[FORE[s]].rotation.set(-0.16, 0, 0);
    }
    if (hold === 'camera') holdCamera(rig);
    else if (hold === 'umbrella') holdUmbrella(rig);
  },
  // 蹲着拍：脚掌着地，膝盖顶到胸前，上身前倾，头抬平，相机举到眼前
  crouch(rig, hold){
    const B = rig.bones;
    B[ROOT].position.set(0, 0.5, -0.12);
    B[ROOT].rotation.set(0.35, 0, 0);
    B[SPINE].rotation.set(0.28, 0, 0);
    B[HEAD].rotation.set(-0.55, 0, 0);
    syncAll(rig);
    for (let s = 0; s < 2; s++){ const sg = s ? -1 : 1; ik(rig, THIGH[s], SHIN[s], _T.set(sg * 0.115, 0.075, 0.07), _pole.set(sg * 0.15, 0.4, 1)); }
    flatFeet(rig);
    if (hold === 'camera') holdCamera(rig);
    else for (let s = 0; s < 2; s++){ syncAll(rig); const sg = s ? -1 : 1; ik(rig, ARM[s], FORE[s], _T.set(sg * 0.13, 0.6, 0.28), _pole.set(sg, -0.6, -0.3)); }
  },
  // 坐在落叶里：屁股着地、身体略后仰，膝盖弓起，双手搭在膝上。hold 'wheel'（开车）时改用 chair 姿势：坐在座椅高度上握方向盘
  sit(rig, hold){
    if (hold === 'wheel') return POSES.chair(rig, hold);
    const B = rig.bones;
    B[ROOT].position.set(0, 0.215, -0.12);
    B[ROOT].rotation.set(-0.3, 0, 0);
    B[SPINE].rotation.set(0.24, 0, 0);
    B[HEAD].rotation.set(0.08, 0, 0.04);
    syncAll(rig);
    for (let s = 0; s < 2; s++){ const sg = s ? -1 : 1; ik(rig, THIGH[s], SHIN[s], _T.set(sg * 0.12, 0.075, 0.5), _pole.set(0, 1, 0.3)); }
    flatFeet(rig);
    if (hold === 'camera') holdCamera(rig);
    else for (let s = 0; s < 2; s++){
      syncAll(rig);
      const sg = s ? -1 : 1, kn = _P.setFromMatrixPosition(rigM(B[SHIN[s]], _M));
      ik(rig, ARM[s], FORE[s], _T.set(kn.x + sg * 0.01, kn.y + 0.065, kn.z + 0.02), _pole.set(sg, -0.3, -0.6));
    }
  },
  // 坐在椅子（长椅、车座）上：大腿水平、小腿垂直、脚平放在地上，上身坐直；双手放在大腿上，hold 'wheel' 时握方向盘（上身略前倾）
  chair(rig, hold){
    const B = rig.bones, J = rig.J, drive = hold === 'wheel';
    B[ROOT].position.set(0, CHAIR_HIP + (J[ROOT].y - J[THIGH[0]].y), 0);
    B[ROOT].rotation.set(-0.05, 0, 0);
    B[SPINE].rotation.set(drive ? 0.1 : 0.03, 0, 0);
    B[HEAD].rotation.set(drive ? -0.08 : 0.02, 0, 0);
    syncAll(rig);
    for (let s = 0; s < 2; s++){
      const sg = s ? -1 : 1, hp = _P.setFromMatrixPosition(rigM(B[THIGH[s]], _M));
      ik(rig, THIGH[s], SHIN[s], _T.set(hp.x + sg * 0.012, J[FOOT[s]].y, hp.z + rig.len[THIGH[s]] * 0.97), _pole.set(0, 1, 1));
    }
    flatFeet(rig);
    for (let s = 0; s < 2; s++){
      syncAll(rig);
      const sg = s ? -1 : 1;
      if (drive){
        // 握在方向盘的十点和两点位置
        const c = CHAIR.wheel, b = WHEEL_B, ux = WHEEL_R * 0.866, uy = WHEEL_R * 0.5;
        ik(rig, ARM[s], FORE[s], _T.set(c[0] + sg * ux, c[1] + uy * Math.cos(b), c[2] + uy * Math.sin(b)), _pole.set(sg, -0.8, -0.2));
      } else {
        const kn = _P.setFromMatrixPosition(rigM(B[SHIN[s]], _M));
        ik(rig, ARM[s], FORE[s], _T.set(kn.x * 0.9, kn.y + 0.075, kn.z - 0.12), _pole.set(sg, -0.3, -0.6));
      }
    }
  },
};

/* ---------- 烘焙：零件 → 一个几何 ---------- */
// 软绑定的四根骨头和权重：腰以上跟腰骨，以下跟骨盆（弯腰时外套不裂开）；
// legs > 0 时（长大衣、长裙）膝盖附近的下摆越往下越多地跟同侧大腿走，走路时被腿带起来，不穿模
const WB = [ROOT, SPINE, THIGH[0], THIGH[1]], W4 = new Float32Array(4);
function softW(x, y, legs, out){
  const sp = smooth(0.97, 1.12, y), tw = legs * smooth(0.86, 0.45, y), fl = smooth(-0.07, 0.07, x);
  out[0] = (1 - sp) * (1 - tw); out[1] = sp; out[2] = (1 - sp) * tw * fl; out[3] = (1 - sp) * tw * (1 - fl);
  return out;
}
// S 给了时在 CPU 上按姿势摆好（静态人）；S 为 null 时写蒙皮属性（走路的人）
function bake(list, S){
  const geos = [], col = new THREE.Color(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  for (const p of list){
    const g = p.geo.clone();
    g.deleteAttribute('uv');
    g.applyMatrix4(p.m);
    const pos = g.attributes.position, nor = g.attributes.normal, n = pos.count;
    if (S){
      if (p.soft === null) g.applyMatrix4(S[p.bone]);
      else {
        const e = m.elements;
        for (let i = 0; i < n; i++){
          softW(pos.getX(i), pos.getY(i), p.soft, W4);
          e.fill(0);
          for (let b = 0; b < 4; b++){ if (W4[b] > 0){ const a = S[WB[b]].elements; for (let j = 0; j < 16; j++) e[j] += a[j] * W4[b]; } }
          v.fromBufferAttribute(pos, i).applyMatrix4(m); pos.setXYZ(i, v.x, v.y, v.z);
          v.fromBufferAttribute(nor, i).transformDirection(m); nor.setXYZ(i, v.x, v.y, v.z);
        }
      }
    } else {
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++){
        if (p.soft !== null){ softW(pos.getX(i), pos.getY(i), p.soft, W4); for (let b = 0; b < 4; b++){ si[i * 4 + b] = WB[b]; sw[i * 4 + b] = W4[b]; } }
        else { si[i * 4] = p.bone; sw[i * 4] = 1; }
      }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    }
    col.set(p.color);
    const ca = new Float32Array(n * 3);
    for (let i = 0; i < n; i++){ ca[i * 3] = col.r; ca[i * 3 + 1] = col.g; ca[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(ca, 3));
    g.setAttribute('aScarf', new THREE.BufferAttribute(new Float32Array(n).fill(p.scarf), 1));
    geos.push(g);
  }
  const out = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return out;
}
// 每根骨头的蒙皮矩阵：当前姿势的骨架矩阵 × 绑定矩阵的逆（绑定时骨头只有平移）
function skinMats(rig){
  syncAll(rig);
  return rig.bones.map((b, i) => rigM(b, new THREE.Matrix4()).multiply(_M.makeTranslation(-rig.J[i].x, -rig.J[i].y, -rig.J[i].z)));
}

// 只要几何（不进场景）：pose 为 stand | crouch | sit | chair，hold 为 null | 'camera' | 'umbrella'（只配 stand）| 'wheel'（配 chair 或 sit）。
// 同样的外观和姿势共用一份
export function figureGeometry(look, pose = 'stand', hold = null){
  const L = { ...look };
  if (pose !== 'stand'){ if (L.legs === 'skirt') L.legs = 'slim'; if (L.coatType === 'long') L.coatType = 'jacket'; }   // 蹲、坐时长裙和长大衣会穿模
  return memo(`fig|${lookKey(L)}|${pose}|${hold}`, () => {
    const rig = makeRig(L), list = body(L, rig, hold);
    (POSES[pose] || POSES.stand)(rig, hold);
    return bake(list, skinMats(rig));
  });
}

// 静态的人：返回 Group（面朝 +z，脚底在 y = 0），由调用方摆放；不自动加进场景
// opts 同 makeLook（seed、coat、pants、hair……）
// chair 姿势：g.userData.seat 是屁股落在座面上的点（group 坐标，米），调用方把它对到椅面上；
//   hold 'wheel' 时方向盘和转向柱也在这个 Group 里（g.userData.wheel = { center, end }：轮心和转向柱末端，group 坐标）
const wheelMat = toon('#26292a');
const wheelGeo = new THREE.TorusGeometry(WHEEL_R, 0.022, 6, 18), hubGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.05, 8), columnGeo = new THREE.CylinderGeometry(0.022, 0.026, 1, 6);
export function figure(app, opts = {}, pose = 'stand', hold = null){
  hook(app);
  const L = makeLook(opts);
  const m = new THREE.Mesh(figureGeometry(L, pose, hold), personMat);
  m.castShadow = true; m.receiveShadow = true;
  m.scale.setScalar(L.height);
  const g = new THREE.Group(); g.add(m);
  g.userData.look = L;
  const seated = pose === 'chair' || (pose === 'sit' && hold === 'wheel');
  if (seated) g.userData.seat = V3(CHAIR.seat).multiplyScalar(L.height);
  if (seated && hold === 'wheel'){
    const c = V3(CHAIR.wheel), n = V3(CHAIR.column), e = c.clone().addScaledVector(n, CHAIR.columnLen);
    const w = new THREE.Mesh(wheelGeo, wheelMat); w.position.copy(c); w.rotation.x = WHEEL_B;
    const hub = new THREE.Mesh(hubGeo, wheelMat); hub.position.copy(c); hub.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    const col = new THREE.Mesh(columnGeo, wheelMat); col.position.copy(c).add(e).multiplyScalar(0.5);
    col.quaternion.copy(hub.quaternion); col.scale.set(1, CHAIR.columnLen, 1);
    for (const o of [w, hub, col]){ o.castShadow = true; o.receiveShadow = true; m.add(o); }
    g.userData.wheel = { center: c.multiplyScalar(L.height), end: e.multiplyScalar(L.height) };
  }
  return g;
}

/* ---------- 走路 ---------- */
const stepLen = (sp) => THREE.MathUtils.clamp(0.3 + 0.28 * sp, 0.36, 0.7);   // 一步的长度（米）随速度变
// 步态：ph 是步态相位（2π 一个完整周期，左右各迈一步；左腿在 [0, π) 着地），sp 是速度（米/秒），
// push 为推车的手（0 左 1 右，-1 不推），grip 是那只手要扶的点（骨架坐标）
// 着地的半个周期里身体匀速前进一步，大腿角按「脚踝不动」反算，脚不打滑；骨盆高度跟着支撑腿走（倒立摆：并腿时最高，叉开时最低）
// 另外半个周期是摆动：屈膝抬脚，大腿从后往前缓动
const KS = 0.06, RP = 0.03;   // 支撑腿的膝盖微屈；骨盆前倾（大腿角要扣掉它，否则支撑脚会随相位上下漂）
// st 是步幅比例（1 正常走，越小步子越短，0 时双脚并拢），mh 是原地踏步的抬腿幅度（原地转身用，0–1）。st = 1、mh = 0 时就是正常走路
function gait(rig, ph, sp, push, grip, st = 1, mh = 0){
  const B = rig.bones, J = rig.J, a = rig.len[THIGH[0]], b = rig.len[SHIN[0]], l = a + b;
  const sA = Math.min(0.5, stepLen(sp) / (2 * l)) * st, A = Math.asin(sA), off = KS * b / l;
  const kmax = (0.65 + 0.3 * Math.min(sp, 1.2)) * st + 0.8 * mh, sway = Math.max(st, mh);
  let rootY = J[ROOT].y;
  for (let k = 0; k < 2; k++){
    const p = (ph + k * Math.PI) % (Math.PI * 2);
    let th, kn, fw = 0;
    if (p < Math.PI){
      const u = p / Math.PI;
      th = Math.asin(sA * (1 - 2 * u)) + off; kn = KS;   // 髋到脚踝的水平距离随时间线性变小
      rootY = J[ROOT].y - (l - a * Math.cos(th) - b * Math.cos(th - kn));
    } else {
      const u = (p - Math.PI) / Math.PI;
      th = -A + A * (1 - Math.cos(Math.PI * u)) + off + 0.45 * mh * Math.sin(Math.PI * u);   // 原地踏步时大腿往前抬
      kn = KS + kmax * Math.sin(Math.PI * Math.pow(u, 0.7));   // 屈膝在摆动前段最大
      fw = Math.sin(Math.PI * u) * (0.22 * (1 - u) - 0.12 * u) * sway;   // 脚尖先朝下、落地前略翘
    }
    B[THIGH[k]].rotation.set(-th - RP, 0, 0);   // 大腿向前摆是绕 x 负转
    B[SHIN[k]].rotation.set(kn, 0, 0);
    B[FOOT[k]].rotation.set(th - kn + fw, 0, 0);   // 抵消骨盆、大腿和小腿的转角，脚掌放平
  }
  const s = Math.sin(ph) * sway, c = Math.cos(ph) * st;
  B[ROOT].position.set(J[ROOT].x + 0.013 * s, rootY, J[ROOT].z);   // 重心移向支撑腿
  B[ROOT].rotation.set(RP, -0.09 * c, 0.025 * s);   // 迈出那侧的胯往前，摆动侧的胯略沉
  B[SPINE].rotation.set(0.02 + 0.02 * sp, 0.13 * c * (push >= 0 ? 0.4 : 1), -0.025 * s);   // 肩和胯反着扭
  B[HEAD].rotation.set(-0.03 - 0.02 * sp, -0.04 * c, 0);
  const sw0 = (0.2 + 0.18 * sp) * (push >= 0 ? 0.6 : 1);
  for (let k = 0; k < 2; k++){
    if (k === push) continue;
    const sg = k ? -1 : 1, sw = -sg * sw0 * c;   // 手臂和同侧的腿反着摆，向前为正
    B[ARM[k]].rotation.set(-sw, 0, sg * (0.035 + rig.L.bulk * 0.8));
    B[FORE[k]].rotation.set(-(0.2 + 0.5 * Math.max(0, sw)), 0, 0);
  }
  if (push >= 0){
    B[ROOT].updateMatrix(); B[SPINE].updateMatrix();
    ik(rig, ARM[push], FORE[push], grip, _pole.set((push ? -1 : 1) * 0.6, -0.35, -0.6));
  }
}

// 走路的人：一个蒙皮网格。返回 { group, mesh, look, step(dt, speed, turn) }，group 已加进 app.world
//   group 由调用方摆放（面朝 +z，脚底在 y = 0；淡入淡出用 props.js 的 setFade）；每帧调用 step(dt, speed, turn) 推进步态：
//     speed 是这一帧 group 实际前进的速度（米/秒，按 group 的缩放折算前）。
//       speed ≥ 0.35 时和原来一样（步长随速度变）；更慢时步频不再降、步子按比例缩短，起步、停步时速度渐变，脚都不打滑。
//     停步：speed 给 0（group 不再前进），迈到一半的腿约 0.2 秒内收拢放下，双脚并拢站定（之后相位不再走）。
//     原地转身：speed 给 0、turn 给这一帧的转身角速度（弧度/秒，group.rotation.y 由调用方转），腿原地踏小步，不前后滑；转完 turn 给 0 就站定
//   opts 同 makeLook，另加：phase 初始相位；speed 初始速度（0 时一开始就站着）；
//   bike：一辆 bike() 返回的车，挂进 group，人在车左侧（bikeSide = -1，车在人的右手边）或右侧（bikeSide = 1），
//     靠车一侧的手扶车把，另一只手照常摆；
//   hold：'umbrella' 时左手举在胸前握伞柄（握的点见 UMBRELLA_GRIP，伞由 umbrella.js 挂进 group），右手照常摆
export function walker(app, opts = {}){
  hook(app);
  const L = makeLook(opts);
  const geo = memo(`walk|${lookKey(L)}`, () => {
    const rig = makeRig(L);
    return bake(body(L, rig, null), null);
  });
  const rig = makeRig(L);
  const mesh = new THREE.SkinnedMesh(geo, personMat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.add(rig.bones[ROOT]);
  mesh.bind(new THREE.Skeleton(rig.bones));   // 此时网格在原点、没有缩放，绑定矩阵是单位阵
  // 视锥裁剪用的包围球：默认第一次裁剪时按当前骨骼算，那时骨骼矩阵还没更新，会算成一个点；这里直接给一个罩住各种步态的球
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.2);
  mesh.scale.setScalar(L.height);
  const group = new THREE.Group();
  group.add(mesh);
  let push = -1;
  const grip = new THREE.Vector3();
  if (opts.bike){
    const side = opts.bikeSide ?? -1;
    // bike()：车把横杆在车身局部 (0, 0.935, 0.4)，长 0.52。车放在人侧面 0.48 m、略靠后，近侧把手离人约 0.24 m
    opts.bike.position.set(side * 0.48, 0, -0.06);
    opts.bike.rotation.set(0, 0, 0);
    group.add(opts.bike);
    push = side > 0 ? 0 : 1;
    grip.set(side * 0.245, 0.96, 0.335).divideScalar(L.height);   // 手心落在近侧把手上（换到骨架坐标）
  } else if (opts.hold === 'umbrella'){
    push = 0;
    grip.set(...UMBRELLA_GRIP).divideScalar(L.height);
  }
  let ph = opts.phase ?? 0;
  const V0 = 0.35;   // 比这慢时步频不再降，步子按比例缩短
  const strideOf = (v) => Math.min(1, Math.max(0, v) / V0);
  let st = strideOf(opts.speed ?? 1), mh = 0, still = st === 0;
  gait(rig, ph, Math.max(opts.speed ?? 1, V0), push, grip, st, mh);
  app.world.add(group);
  return {
    group, mesh, look: L,
    step(dt, speed = 1, turn = 0){
      const v = Math.max(0, speed), turning = v < 0.05 && Math.abs(turn) > 0.1;
      // 步幅跟着速度走（速度突变时 0.1 秒左右缓过去）；原地转身时抬腿踏步
      const k = Math.min(1, dt * 12);
      st += (strideOf(v) - st) * k;
      mh += ((turning ? 1 : 0) - mh) * Math.min(1, dt * 8);
      if (v < 0.02 && !turning && st < 0.004 && mh < 0.004){
        // 站定：腿已经并拢，相位停住
        if (!still){ st = 0; mh = 0; still = true; gait(rig, ph, V0, push, grip, 0, 0); }
        return;
      }
      still = false;
      const vs = Math.max(v, V0);
      const rate = turning ? Math.PI * 1.6 : Math.PI * vs / stepLen(vs);   // 原地踏步每秒 1.6 步
      ph = (ph + rate * dt) % (Math.PI * 2);
      gait(rig, ph, vs, push, grip, st, mh);
    },
  };
}
