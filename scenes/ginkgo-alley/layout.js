// 银杏道布局：东三区宿舍楼之间那条东西向的步行小巷（用户在地图上标定的位置），两排高大银杏（树干下段刷白）在头顶合成隧道
// 场景坐标按真实位置：原点在巷子中线、南北向小横巷穿过的地方（30.5172502°N, 114.4147233°E），
//   rot = 276.06°：场景 -z 顺着巷子朝西（偏北 6°），+x 朝北（偏东 6°），+z 朝东
// 真实轮廓来自 osm.json（OpenStreetMap，tools/osm_extract.py 裁出来的）：
//   巷子两侧各一排东西向长条宿舍楼（进深 9.4 m），立面相距 15.4 m；每排在 z≈-4.3 到 -0.45 断开，中间穿过一条南北向的小路（横巷）；
//   西段楼长 62 m（z -66.6 到 -4.3），东段 82 m（z -0.45 到 81.9）；巷子西头出去是东三路（z≈-82.7），路对面是东二区的楼（山墙朝着巷子）；
//   东头出去是一条东西向的路（z≈88.3）。两侧再往外 25 m 是另外两排同样的楼，楼和楼之间是同样的小巷
// OSM 没有、按实拍和常识补的：楼的层数（OSM 没写，按 5 层）、立面（单元门开在北面，所以巷子南侧那排楼的单元门朝着巷子）、
//   每排楼分成几个单元（约 20 m 一个，各有单元门和屋顶楼梯间）、银杏行（株距 5 m）、铺装、墙脚灌木、路灯、长椅、电动车、汽车、行人
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, canvasTex, tmp } from '../../engine/ctx.js';
import { building, addCollider } from '../../engine/building.js';
import { plantTrees, leafCarpet, addLeafLitter } from '../../engine/ginkgo.js';
import { lanternLamp, bench, bike, scooter, parkedCar, stoneSign, photographer, shuttle, addLampPools, walker, zLoop, setFade } from '../../engine/props.js';
import { addLightShafts } from '../../engine/lightfx.js';
import osm from './osm.json';

export const GROUND_Y = 0.12;
export const X0 = -47, X1 = 45, Z0 = -100, Z1 = 94;   // 底座范围：南北各带上外面一排楼，西到东三路对面楼的山墙，东到巷子东头的路
export const W = X1 - X0, LEN = Z1 - Z0;
export const ALLEY = 7.0;         // 巷子铺装半宽（含树外侧停车带）；铺装外到墙脚是 0.7 m 的灌木带
export const WALL = 7.7;          // 两侧楼的立面（OSM：南 -7.69，北 7.72）
export const ROW = 4.3;           // 银杏行到中线的距离
export const ROAD_W = -82.7, ROAD_E = 88.3;   // 西头东三路、东头那条路的中线（OSM）
export const ZA0 = ROAD_W + 3.5, ZA1 = ROAD_E - 3;   // 巷子铺装的两头：接到两条路的路边
export const CROSS_Z = -2.2;      // 南北向横巷的中线（OSM 人行道）
export const GAP = [-4.3, -0.45]; // 两段楼之间的空当（OSM）
export const TREE_DZ = 5;         // 银杏株距
// 银杏的基准位置（不含随机抖动）：北侧（+x）比南侧错开半个株距，横巷处空一棵
export const TREES = [];
for (const s of [-1, 1]) for (let z = ZA0 + 0.2 + (s > 0 ? TREE_DZ / 2 : 0); z < ZA1 - 2; z += TREE_DZ){
  if (Math.abs(z - CROSS_Z) < 1.8) continue;
  TREES.push({ side: s, x: s * ROW, z });
}

const { smoothstep: sstep, clamp } = THREE.MathUtils;

// 东口停着的两辆车：[颜色, x, z, 朝向]。车头在局部 +z；北侧那辆车头朝西（π），两辆都是靠右停（北侧往西开、南侧往东开）
//   南侧那辆离银杏树干 (-4.31, 75.85) 留出 0.25 m，北侧那辆整个车身在铺装里（铺装到 x = 7）
const CARS_E = [['#ecebe6', 5.9, 81.0, Math.PI + 0.02], ['#d9d6cf', -5.75, 76.4, -0.03]];
// 两棵玉兰都在东口北侧（树冠半径约 2 m，高 1.7–4.9 m）：一棵在楼头外，一棵在楼前两棵银杏 (73.6, 78.2) 之间。
//   01 长焦从 z≈85 往西拍，水平半角 12.7°：离镜头 9 m、横向 5.2 m 在画面外（种在 z 58.6 那样的地方会被画框切掉半个树冠）
//   楼前这棵 x = 5.2：树冠外沿 7.25，碰不到墙上的空调（7.33，高 3.2–3.7）和窗套（7.47）；二楼阳台在 z 65–68，离得远
export const MAGS = [[6.3, 84.3], [5.2, 75.9]];
// 站着、蹲着、坐着的人都待在银杏行里两棵树的正中间（离树干约 2.5 m），把巷子中间让给路人、电瓶车和漫游镜头
//   [上衣, 裤子, x, z, 朝向, 姿势]
const STILL = [
  ['#2c2c30', '#3b3f4a', 4.4, 31.0, Math.PI, 'stand'],
  ['#e9e2d4', '#2f3340', 4.45, 26.0, -2.7, 'crouch'],
  ['#3a3a3f', '#25262b', -4.3, 23.5, 0.4, 'sit'],
  ['#7a5a44', '#2b2b2b', -4.35, 48.5, 2.6, 'stand'],
  ['#c95b4f', '#2f3340', 4.45, -24.0, -0.3, 'crouch'],
];
// 巷子里按 x 分道（各自沿 z 直线走，互不相穿），都靠右走：
//   电瓶车 x = -2.5（车身 -3.38..-1.62，往东）
//   南半边一条往东的人行道 x ≈ -0.9（人身 -1.2..-0.6），北半边往东 x ≈ 1.55、往西 x ≈ 2.4（推车的人车在他右手边 x≈2.9）
//   漫游镜头在 x -0.1..0.7（眼高 1.7），03 贴地机位在 x = 0.3：这一条带里不走人
//   同一条道上的人速度一样、间距不变，所以各人的 x 可以在道里稍微错开，看着不像排队
const LANE_S = -0.9, LANE_E = 1.55, LANE_W = 2.4, SPEED_S = 0.78, SPEED_E = 0.9, SPEED_W = 0.7;
export const SHUTTLE_X = -2.5;
const PROP_TOP = 1.3;   // 自由视角里矮东西（灌木、长椅、车、石碑、蹲坐的人）碰撞盒的顶，见 build 里灌木那段

function slabTex(rx, rz){
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  const rnd = mulberry32(7);
  for (let i = 0; i < 900; i++){ g.fillStyle = `rgba(90,80,70,${rnd() * 0.06})`; g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 3, 2 + rnd() * 3); }
  g.strokeStyle = 'rgba(70,60,50,0.16)'; g.lineWidth = 2;
  for (let j = 0; j <= 256; j += 128){ g.beginPath(); g.moveTo(0, j); g.lineTo(256, j); g.stroke(); }
  g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.stroke();
  g.strokeStyle = 'rgba(70,60,50,0.11)'; g.lineWidth = 1.2;
  for (let k = 0; k < 3; k++){ let x = rnd() * 256, y = rnd() * 256; g.beginPath(); g.moveTo(x, y); for (let s = 0; s < 5; s++){ x += -18 + 36 * rnd(); y += 6 + 16 * rnd(); g.lineTo(x, y); } g.stroke(); }
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, rz); return t;
}

// 平滑的值噪声（0–1），格子 1 米。用整数哈希，不消耗任何随机数
function valueNoise(seed){
  const h = (i, j) => { let a = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + seed) | 0; a = Math.imul(a ^ (a >>> 13), 1274126177); return ((a ^ (a >>> 16)) >>> 0) / 4294967296; };
  return (x, z) => {
    const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
    return (a + (b - a) * su) * (1 - sv) + (c + (d - c) * su) * sv;
  };
}

/* ---------- OSM：楼和路 ---------- */
// 楼：轮廓转好以后都顺着 z 轴（误差 0.1 m 以内），取外接矩形，裁到底座里；裁完太小的（底座边上露一角的）不要
export const BUILDINGS = osm.features.filter(f => f.kind === 'building').map(f => {
  const r = f.rings[0], xs = r.map(p => p[0]), zs = r.map(p => p[1]);
  const x0 = Math.max(Math.min(...xs), X0), x1 = Math.min(Math.max(...xs), X1);
  const z0 = Math.max(Math.min(...zs), Z0), z1 = Math.min(Math.max(...zs), Z1);
  return { id: f.id, x0, x1, z0, z1 };
}).filter(b => b.x1 - b.x0 > 6 && b.z1 - b.z0 > 6);
// 一排楼按约 20 m 分成几个单元（每个单元一个单元门、一个屋顶楼梯间），单元门都开在北面（+x）
const UNIT = 20.6;
export const DOORS = [];   // 朝着巷子的单元门（巷子南侧那排楼的北立面）的 z
function unitsOf(b){
  const len = b.z1 - b.z0, n = Math.max(1, Math.round(len / UNIT)), u = len / n, out = [];
  for (let i = 0; i < n; i++) out.push({ z: b.z0 + (i + 0.5) * u, len: u });
  return out;
}
// 和 building.js 一样算单元门的位置：正面开间数 nb，门在第 floor(nb/2) 间；face = 1 时正面的 u 轴朝 -z
function doorZ(zc, len){
  const nb = Math.max(1, Math.round(len / 3.3)), bay = len / nb;
  return zc - (-len / 2 + (Math.floor(nb / 2) + 0.5) * bay);
}
for (const b of BUILDINGS) if (Math.abs(b.x1 + WALL) < 0.5) for (const u of unitsOf(b)) DOORS.push(doorZ(u.z, u.len));
const nearDoor = (z, r = 1.8) => DOORS.some(d => Math.abs(z - d) < r);
// 有墙的地方（巷子两侧的楼）
const wallAt = (z) => BUILDINGS.some(b => Math.abs(Math.abs(b.x1 < 0 ? b.x1 : b.x0) - WALL) < 0.5 && z > b.z0 + 0.3 && z < b.z1 - 0.3);

// 折线铺成一条带子（路、小路），每段一个四边形；只保留底座里的部分（和法桐道一样的做法）
const inBox = (p) => p[0] >= X0 && p[0] <= X1 && p[1] >= Z0 && p[1] <= Z1;
function cutTo(p, q){
  let lo = 0, hi = 1;
  for (let k = 0; k < 30; k++){ const m = (lo + hi) / 2; inBox([p[0] + (q[0] - p[0]) * m, p[1] + (q[1] - p[1]) * m]) ? (lo = m) : (hi = m); }
  return [p[0] + (q[0] - p[0]) * lo, p[1] + (q[1] - p[1]) * lo];
}
// 多边形裁到底座矩形里
function clipRect(poly){
  const edges = [[0, X0, 1], [0, X1, -1], [1, Z0, 1], [1, Z1, -1]];   // [坐标轴, 边界值, 保留一侧]
  for (const [ax, v, sg] of edges){
    const out = [], inside = (p) => (p[ax] - v) * sg >= 0;
    for (let i = 0; i < poly.length; i++){
      const p = poly[i], q = poly[(i + 1) % poly.length], ip = inside(p), iq = inside(q);
      if (ip) out.push(p);
      if (ip !== iq){ const t = (v - p[ax]) / (q[ax] - p[ax]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    poly = out;
    if (poly.length < 3) return poly;
  }
  return poly;
}
function ribbonGeo(lines, w, y){
  const pos = [], idx = [];
  for (const line of lines){
    for (let i = 0; i + 1 < line.length; i++){
      let a = line[i], b = line[i + 1];
      const ia = inBox(a), ib = inBox(b);
      if (!ia && !ib) continue;
      if (!ib) b = cutTo(a, b); else if (!ia) a = cutTo(b, a);
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      if (L < 1e-3) continue;
      const ux = dx / L, uz = dz / L, e = w / 2, nx = -uz * e, nz = ux * e;
      // 折线中间的拐点两边各往外延长半个路宽，拐角不留缺口；线的两头（接到别的路中线上，或者是尽头）不延长，免得伸过对面那条路
      const ea = ia && i ? e : 0, eb = ib && i + 2 < line.length ? e : 0;
      const a2 = [a[0] - ux * ea, a[1] - uz * ea], b2 = [b[0] + ux * eb, b[1] + uz * eb];
      // 整个四边形用底座矩形裁一遍（Sutherland–Hodgman），靠着底座边的路沿着底座边切齐，不会一个角一个角地夹出台阶
      const poly = clipRect([[a2[0] + nx, a2[1] + nz], [b2[0] + nx, b2[1] + nz], [b2[0] - nx, b2[1] - nz], [a2[0] - nx, a2[1] - nz]]);
      if (poly.length < 3) continue;
      const n = pos.length / 3;
      for (const [px, pz] of poly) pos.push(px, y, pz);
      // 按多边形顶点顺序扇形三角化，绕向和原来的 (a+n, b+n, a−n) 一致（正面朝上）
      for (let k = 1; k + 1 < poly.length; k++) idx.push(n, n + k, n + k + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;   // 法线统一朝上
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}
function slab(app, mat, [x0, x1], [z0, z1], top, h = 0.3){
  const m = mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), mat, false, true);
  m.position.set((x0 + x1) / 2, top - h / 2, (z0 + z1) / 2); app.world.add(m); return m;
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S } = tmp;

  /* ---------- 底座、草地 ---------- */
  const base = mesh(new THREE.BoxGeometry(W + 0.6, 3.2, LEN + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -1.85, (Z0 + Z1) / 2); world.add(base);
  const lawnMat = toon('#b7b25a');
  slab(app, lawnMat, [X0, X1], [Z0, Z1], 0, 0.5);

  /* ---------- 路（OSM）：西头东三路、东头的路、两侧楼后面的小巷、南北向横巷 ---------- */
  // 巷子本身（OSM 的 w1528174857，GPS 线和两侧立面的中线差 0.5–1.7 m）不按线画，下面按两侧立面做铺装
  const asphMat = toon('#7a7b7e'), laneMat = toon('#cfc8b9'), footMat = toon('#d6cfbf');
  const WID = { unclassified: 7, residential: 6, service: 5, footway: 2.2 };
  const groups = new Map();
  for (const f of osm.features){
    if (f.kind !== 'road' || f.id === 'w1528174857' || !WID[f.highway]) continue;
    const k = f.highway;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(...f.rings);
  }
  const Y = { unclassified: 0.1, residential: 0.1, service: 0.09, footway: 0.08 };
  for (const [k, lines] of groups){
    const mat = k === 'footway' ? footMat : k === 'service' ? laneMat : asphMat;
    world.add(mesh(ribbonGeo(lines, WID[k], Y[k]), mat, false, true));
  }
  // 东三路对面楼前停车的水泥地
  const padMat = toon('#c9c2b4');
  slab(app, padMat, [-10, 3], [-91.6, ROAD_W - 3.5], GROUND_Y, 0.2);

  /* ---------- 巷子铺装 ---------- */
  const ROAD = C('#d8d0c0'), LEAF_GROUND = C('#e2bf6c'), ROAD_SNOW = C('#eef2f5');
  const roadMat = toon('#d8d0c0', { map: slabTex(ALLEY * 2 / 3.9, (ZA1 - ZA0) / 3.9) });
  addLampPools(roadMat, { radius: 2.4 });
  const road = mesh(new THREE.BoxGeometry(ALLEY * 2, 0.12, ZA1 - ZA0), roadMat, false, true);
  road.position.set(0, 0.06, (ZA0 + ZA1) / 2); world.add(road);
  for (const m of [asphMat, laneMat, footMat, padMat]) addLampPools(m, { radius: 2.4 });

  /* ---------- 墙脚灌木：只在有墙的地方，单元门前、东口两辆停着的车旁边留空 ---------- */
  const hedgeMat = toon('#6e8f3a');
  const shrubs = [];
  for (const s of [-1, 1]) for (let z = -66; z < 81.5; z += rr(2.2, 3.4)){
    if (R() < 0.25 || !wallAt(z)) continue;
    if (s < 0 && nearDoor(z)) continue;
    const sh = [s * rr(7.2, 7.5), rr(0.45, 0.7), z, rr(0.5, 0.85)];   // 先取完随机数再判断，后面的随机序列不变
    if (CARS_E.some(([, cx, cz]) => Math.sign(cx) === s && Math.abs(z - cz) < 2.3 + sh[3])) continue;
    shrubs.push(sh);
  }
  const shrubI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), hedgeMat, shrubs.length);
  shrubs.forEach(([x, y, z, r], i) => { M.compose(P.set(x, y, z), Q.identity(), S.set(r, r * 0.8, r)); shrubI.setMatrixAt(i, M); });
  shrubI.castShadow = true; shrubI.receiveShadow = true; world.add(shrubI);
  // 自由视角：墙脚灌木不让人穿过去。矮东西的碰撞盒都用 top: true、顶至少 PROP_TOP：
  //   nav 只在水平方向推人，竖直方向不挡，top: false 的矮盒子从上面降下来会陷进去、卡在里面走不动；top: true 时落在盒顶上。
  //   盒顶 PROP_TOP = 1.3 比走路时的眼高（1.72）低不到 MIN_H（0.5），所以走路时挡住、不会自己迈上去
  for (const [x, y, z, r] of shrubs) addCollider(app, { x, z, hx: r * 0.85, hz: r * 0.85, y1: Math.max(PROP_TOP, y + r * 0.8) });

  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn); hedgeMat.color.copy(cur.hedge);
    // 落叶交给落叶层画，露出来的水泥地只稍微偏暖
    roadMat.color.copy(ROAD).lerp(LEAF_GROUND, cur.carpet * 0.15).lerp(ROAD_SNOW, cur.snow * 0.75);
  });

  /* ---------- 楼：OSM 的轮廓，每排分单元 ---------- */
  // 五层（OSM 没写层数）；北立面开单元门，南北两面都开窗（巷子北侧那排楼对着巷子的是南立面，挂阳台和空调）
  const WALLS = ['#d9d3c6', '#cfc9bc', '#ddd5c4', '#d4cfc5'];
  BUILDINGS.forEach((b, i) => {
    const xc = (b.x0 + b.x1) / 2, depth = b.x1 - b.x0;
    unitsOf(b).forEach((u, j) => building(app, { x: xc, z: u.z, len: u.len, depth, floors: 5, face: 1, back: true, wall: WALLS[i % 4], seed: 11 + i * 29 + j * 7 }));
  });

  /* ---------- 树：两排银杏（株距 5 m，横巷处空一棵），两棵玉兰，东口南侧一棵常绿树 ---------- */
  // 常绿树的树冠半径约 3.5 m，只有东口楼外面放得下（x = -5.9 时树冠刚好不碰南侧楼的东山墙角）；巷子里贴着楼种会扎进墙和阳台，所以北侧不种
  const trees = TREES.map(t => ({ kind: 'ginkgo', side: t.side, x: t.x + rr(-0.12, 0.12), y: GROUND_Y, z: t.z + rr(-0.3, 0.3), h: rr(11.5, 13.5), tilt: t.side * rr(0.015, 0.045) }));
  for (const [x, z] of MAGS) trees.push({ kind: 'mag', side: 0, x, y: GROUND_Y, z, h: rr(2.2, 2.6), tilt: 0 });
  for (const [x, z] of [[-5.9, 84.6]]) trees.push({ kind: 'ever', side: 0, x, y: GROUND_Y, z, h: rr(3.0, 3.6), tilt: 0 });
  // 银杏树冠不插进楼上的阳台栏板（外沿 |x| = 6.46）、空调和窗套：银杏的团块（含叶片外沿 r）在 |x| + r 超过 6.4 时沿 x 往里软收
  //   （离边界 0.5 m 以内开始收，单调，收完正好贴边，只改位置、不耗随机数），约一成团块往里挪，平均 0.35 m。
  //   不用 plantTrees 的 clampX：它对所有树都收，会把东口楼外的玉兰（x 6.3）和常绿树（x -5.9，冠幅约 3.5 m）的树冠整个挤歪到一边（最多挪 2.7 m）；
  //   fit 只挪团块，不挪枝条：贴楼一侧有几根小枝的末端团块收进来以后，小枝本身没跟着收，露出一截细枝（高 12 m 左右，很细）。
  //   要让小枝跟着团块走得改 plantTrees（fit 挪了小枝末端的团块时把小枝重新指向团块），场景里拿不到小枝
  const CANOPY_X = 6.4, CANOPY_SOFT = 0.5;
  const softIn = (e) => e <= CANOPY_X - CANOPY_SOFT ? e : CANOPY_X - CANOPY_SOFT * Math.exp(-(e - (CANOPY_X - CANOPY_SOFT)) / CANOPY_SOFT);
  const { blobs: crownBlobs } = plantTrees(app, trees, { fit: (p, r, t) => { if (t.kind === 'ginkgo') p.x = Math.sign(p.x) * (softIn(Math.abs(p.x) + r) - r); } });
  // 自由视角里的树。nav 只在水平方向推人、竖直方向不挡，所以：
  //   · 能从上面降下来的盒子，顶上要能站（top: true），否则降进盒子就被横推、卡在里面；
  //   · 不用悬空的盒子（从底下升进去同样会卡住），盒子一律从地面起。
  // 银杏：树干一直通到树顶（引擎里树干是高 h 的圆柱，底半径 0.26、顶 0.13，按 tilt 往一侧歪，树顶偏出去最多约 0.6 m），
  //   所以沿树干轴线每 3 m 一节竖直盒子（盒子按这一节的轴线中点放，x 向加上这一节里轴线的偏移），最上面一节到树顶、顶上能站：
  //   在树冠里飞会被树干挡住，从上面降下来落在树顶（不会再从 7 m 处的盒子顶上被横推出去、或者正对着降进树干卡住）。
  //   下面几节 top: false：相邻两节只错开不到 0.14 m，降落时擦着树干最多被推开这么多
  // 玉兰：树冠下沿离地 1.8–2.3 m，和走路时的眼高（1.72）差不多，盒子仍按树冠内圈（1.1 m）从地面到树冠顶，人走到树冠边上停住；
  // 常绿树：树冠下沿离地 2.7 m 以上，比眼高高出 1 m，人可以走到树冠底下，盒子只包树干（底半径 0.21），一直到树冠顶、顶上能站
  //   （原来按树冠内圈 1.8 m 做，离细树干 2.2 m 就走不动了，像一堵看不见的墙）
  // 树冠顶按团块实际算（玉兰春天放大到 1.05 倍）
  const crownTop = new Map();
  for (const b of crownBlobs) if (b.kind !== 'ginkgo') crownTop.set(b.ti, Math.max(crownTop.get(b.ti) ?? -Infinity, b.p.y + b.s.y * (b.kind === 'mag' ? 1.05 : 1)));
  const SEG = 3;
  trees.forEach((t, i) => {
    if (t.kind === 'ginkgo'){
      const sn = -Math.sin(t.tilt), cs = Math.cos(t.tilt), n = Math.ceil(t.h / SEG);
      for (let k = 0; k < n; k++){
        const a = k * t.h / n, b = (k + 1) * t.h / n;
        const rad = Math.max(0.16, 0.26 - 0.13 * a / t.h + (k === 0 ? 0.02 : 0));   // 最下面一节包住刷白的那一圈（半径 0.275）
        addCollider(app, { x: t.x + sn * (a + b) / 2, z: t.z, hx: rad + Math.abs(sn) * (b - a) / 2, hz: rad, y1: t.y + cs * b, top: k === n - 1 }).tag = 'trunk';
      }
      return;
    }
    const top = crownTop.get(i) ?? t.y + t.h + 2;
    if (t.kind === 'mag') addCollider(app, { x: t.x, z: t.z, hx: 1.1, hz: 1.1, y1: top }).tag = 'mag';
    else addCollider(app, { x: t.x, z: t.z, hx: 0.22, hz: 0.22, y1: top }).tag = 'ever';
  });
  // 光柱从树冠下缘（7.5–10 m）的缝隙斜射下来；黄昏太阳在西头巷子尽头，光柱往 +z 落约 17 m，顶端 z 不超过 62，落点停在 01 机位前面
  addLightShafts(app, { area: { x: [-3.4, 3.4], y: [7.5, 10], z: [-10, 62] }, count: 22, width: [0.45, 1.3], seed: 5 });

  // 03 机位前的翘边落叶堆：中心在 (0.3, 44.8)（03 镜头正前方），往外密度按高斯衰减，01 长焦和漫游里看不出边界
  // 叶子会比 03 的镜头（离地 5 厘米）还高，要写深度，挡住后面的物体，叶子之间也按远近遮挡
  const PILE_Z = 44.8, CAM3_Z = 48, CAM3_X = 0.3;
  const rp = mulberry32(303), rpr = (a, b) => a + (b - a) * rp();
  const rg = () => { let u = 0, v = 0; while (!u) u = rp(); while (!v) v = rp(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const pile = [];
  for (let n = 0; pile.length < 520 && n < 4000; n++){
    const gx = rg(), gz = rg();
    const z = PILE_Z + gz * 1.1;
    if (z > CAM3_Z - 1) continue;                            // 叶子离镜头至少 1 米
    if (rp() > Math.exp(-0.5 * (gx * gx + gz * gz) * 0.6)) continue;
    pile.push({ x: CAM3_X + gx * 0.9, y: GROUND_Y + 0.004 + (pile.length % 5) * 0.006, z, tilt: 0.4, s: rpr(0.3, 0.46) });
  }
  // 镜头离地 5 厘米时，画面下半部分只是镜头前 0.1–1 米的地面：这里再铺一层几乎平贴的小叶子当前景
  for (let i = 0; i < 160; i++) pile.push({ x: CAM3_X + rpr(-0.9, 0.9), y: GROUND_Y + 0.003 + (i % 4) * 0.003, z: rpr(CAM3_Z - 1, CAM3_Z - 0.14), tilt: 0.12, s: rpr(0.2, 0.3) });
  const pileI = leafCarpet(app, pile, { depthWrite: true, fine: true, glow: 1 });
  addLampPools(pileI.material, { radius: 2.4 });

  /* ---------- 路灯、长椅、树间的电动车和单车、停着的车、石碑 ---------- */
  // 最近的单元门；要让开时往离门远的那一边挪
  const doorOf = (z) => DOORS.reduce((a, d) => Math.abs(z - d) < Math.abs(z - a) ? d : a, Infinity);
  const awayFrom = (z, d, r) => Math.abs(z - d) < r ? d + (z < d ? -r : r) : z;
  // 路灯约 12.8 m 一盏、两侧交替，避开单元门（门两侧雨棚各宽 1.4 m）
  // 灯在 |x| = 6.1：灯笼外沿 6.36，不碰二楼阳台的栏板（外沿 |x| = 6.46）
  const lamps = [];
  for (let k = 0; k < 13; k++){
    const s = k % 2 ? 1 : -1;
    let z = -74 + k * 12.8;
    if (s < 0) z = awayFrom(z, doorOf(z), 2.6);
    lanternLamp(app, s * 6.1, z, { lightOffset: [-s * 0.9, 0] });   // 光池中心在 ±5.2，半径 2.4，落在铺装以内
    addCollider(app, { x: s * 6.1, z, hx: 0.25, hz: 0.25, y1: 4.3 });
    lamps.push([s, z]);
  }
  // 长椅长 1.8 m：南侧的要让开单元门的台阶和雨棚（|Δz| ≥ 0.9 + 1.4 + 0.5），两侧都要离路灯 1.4 m 以上
  const benches = [];
  for (const [s, z] of [[1, 20], [1, 44.2], [1, 69.6], [-1, 32], [-1, 56], [1, -6.5], [-1, 9], [1, -30], [-1, -18], [1, -55], [-1, -42], [-1, -68]]){
    let zz = s < 0 ? awayFrom(z, doorOf(z), 2.8) : z;
    for (const [ls, lz] of lamps) if (ls === s && Math.abs(zz - lz) < 1.4) zz = lz + (zz < lz ? -1.4 : 1.4);
    bench(app, s * 6.1, zz, s > 0 ? 0 : Math.PI); benches.push([s, zz]);
    addCollider(app, { x: s * 6.1, z: zz, hx: 0.32, hz: 0.95, y1: PROP_TOP });   // 长椅 0.5 × 1.8，靠背顶约 1 m
  }
  // 东三路对面楼前、东口：停着的车
  const cars = [['#2f3e5c', -6.2, -88.9, 0.05], ['#c9c6bf', -3.4, -89.0, -0.04], ['#8c2b2b', -0.6, -88.8, 0.08], ...CARS_E];
  for (const [c, x, z, r] of cars){
    parkedCar(app, c, x, z, r);
    addCollider(app, { x, z, rotY: r, hx: 0.95, hz: 2.1, y1: 1.5 });   // 车身 1.8 × 4.1，可以落到车顶上
  }
  // 落叶堆得厚的地方：[x, z, x 向半径, z 向半径]
  const heaps = [...benches.map(([s, z]) => [s * 6.1, z, 0.6, 1.2]), ...cars.map(([, x, z]) => [x, z, 1.0, 2.0])];
  const scooterCols = ['#ece9e2', '#f08a24', '#2b2b2b', '#9cc3d9', '#e6dcc4', '#ece9e2', '#d94f45'];
  let k = 0;
  for (const t of trees.filter(t => t.kind === 'ginkgo')){
    if (R() < 0.45 || t.z > 72 || t.z < ZA0 + 2) continue;
    const z = t.z + rr(1.4, 2.6);
    if (Math.abs(z - CROSS_Z) < 2.6 || (t.side < 0 && nearDoor(z, 2.0)) || benches.some(([s, bz]) => s === t.side && Math.abs(bz - z) < 1.8)) continue;
    // 也不挨着路灯、不挤到树行里拍照的人身后、不碰南侧那棵玉兰
    if (lamps.some(([s, lz]) => s === t.side && Math.abs(lz - z) < 1.3) || STILL.some(([, , px, pz]) => Math.sign(px) === t.side && Math.abs(pz - z) < 1.8)
      || MAGS.some(([mx, mz]) => Math.sign(mx) === t.side && Math.abs(mz - z) < 1.6)) continue;
    const v = R() < 0.22 ? bike(['#2f2f2f', '#3f7cc8', '#d64541'][k % 3], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(t.side * rr(5.2, 5.8), GROUND_Y, z);
    v.rotation.y = t.side * Math.PI / 2 + rr(-0.35, 0.35);
    world.add(v); k++;
    addCollider(app, { x: v.position.x, z: v.position.z, rotY: v.rotation.y, hx: 0.3, hz: 0.78, y1: PROP_TOP });
    heaps.push([v.position.x, v.position.z, 0.9, 0.55]);
  }

  /* ---------- 满地落叶：路面落叶层 + 立体叶片 ---------- */
  // 这一段只用局部随机数和噪声，不动全局 R
  // 密度：中间人走的地方薄、露出水泥地；树根一圈、两侧停车带、墙脚、长椅和车底下厚
  const nA = valueNoise(911), nB = valueNoise(377), nC = valueNoise(5003);
  const fbm = (x, z) => (nA(x / 2.6, z / 2.6) * 0.65 + nB(x / 1.1 + 31, z / 1.1) * 0.35) * 2 - 1;   // −1–1，几米大小的斑块
  const roots = trees.filter(t => t.kind === 'ginkgo');
  const bump = (dx, dz, rx, rz = rx) => Math.exp(-0.5 * ((dx / rx) ** 2 + (dz / rz) ** 2));
  const rootAt = (x, z) => { let m = 0; for (const t of roots){ const dz = z - t.z; if (dz > -3 && dz < 3) m = Math.max(m, bump(x - t.x, dz, 0.8)); } return m; };
  const heapAt = (x, z) => { let m = 0; for (const [hx, hz, rx, rz] of heaps){ const dz = z - hz; if (dz > -6 && dz < 6) m = Math.max(m, bump(x - hx, dz, rx, rz)); } return m; };
  function litterAt(x, z){
    const ax = Math.abs(x);
    let d = 0.36;
    d += 0.26 * bump(ax - ROW, 0, 1.3);                                  // 树行一带
    d += 0.5 * sstep(ax, 5.1, 6.9);                                      // 停车带、墙脚
    d -= 0.18 * bump(x - 0.35 * Math.sin(z * 0.085 + 1.2), 0, 1.5);      // 中线踩薄的一条，随 z 稍稍蜿蜒
    d += 0.42 * rootAt(x, z) + 0.3 * heapAt(x, z);
    d += 0.3 * bump(x - CAM3_X, Math.max(0, Math.abs(z - (PILE_Z + 0.7)) - 1.5), 0.9);   // 03 机位前景，接上那堆翘边落叶
    d -= 0.12 * (1 - sstep(z, ZA0 + 1, ZA0 + 6)) + 0.12 * sstep(z, ZA1 - 4, ZA1);    // 两头接马路的地方扫得勤一些
    d += 0.18 * fbm(x, z);
    return clamp(d, 0, 1);
  }
  // 色调：路边、墙脚堆的是落了几天的旧叶，偏橙褐；树根下是新落的，偏柠檬黄；再加大斑块的随机起伏
  const toneAt = (x, z) => 0.1 * sstep(Math.abs(x), 5.8, 6.9) - 0.07 * rootAt(x, z) + 0.08 * (nC(x / 3.3, z / 3.3) * 2 - 1);
  addLeafLitter(app, roadMat, { rect: [-ALLEY, ZA0, ALLEY, ZA1], density: litterAt, tone: toneAt });
  // 草地上（墙脚灌木底下、两头和横巷的空地）零星一些，离巷子越远越少
  addLeafLitter(app, lawnMat, { rect: [-16, ZA0 - 4, 16, ZA1 + 4], res: 0.4,
    density: (x, z) => Math.abs(x) < ALLEY - 0.1 && z > ZA0 && z < ZA1 ? 0 : clamp(0.55 * Math.exp(-Math.max(Math.abs(x) - ALLEY, 0) / 2.4) + 0.15 * fbm(x, z) - 0.05, 0, 1),
    tone: (x, z) => 0.06 + 0.08 * (nC(x / 3.3, z / 3.3) * 2 - 1) });

  // 立体叶片：平贴的低模叶子，按同一张密度图撒，再在树根一圈、路边墙脚、长椅和车底下加几层（微微翘起，像堆起来的）
  // 不写深度、按 z 排序（见 leafCarpet 的说明）。东段（三个机位都在这里）撒得密，西段远，只撒一层薄的
  const rl = mulberry32(4401), rlr = (a, b) => a + (b - a) * rl();
  const rlg = () => { let u = 0, v = 0; while (!u) u = rl(); while (!v) v = rl(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const GOLD = ['#f6c83a', '#efb52a', '#f9da62', '#e6a524', '#f3c640', '#ead06a'], GREENISH = ['#cfc54c', '#bdbb4a'], BROWN = ['#d98a34', '#c7772f', '#b9692c'];
  const pick = (a) => a[Math.floor(rl() * a.length)];
  // 约 6% 带点绿，8% 橙褐（旧叶多的地方最多到 18%），其余金黄
  const leafCol = (x, z) => { const u = rl(), old = clamp(toneAt(x, z) * 3, 0, 0.5); return u < 0.06 ? pick(GREENISH) : u < 0.14 + 0.2 * old ? pick(BROWN) : pick(GOLD); };
  const flat = [];
  const put = (x, z, s, tilt = 0) => {
    x = clamp(x, -ALLEY + 0.08, ALLEY - 0.08);
    if (z < ZA0 + 0.2 || z > ZA1 - 0.2) return;
    flat.push({ x, y: GROUND_Y + 0.004 + rl() * 0.008, z, s, tilt, r: rl() * 6.283, c: leafCol(x, z) });
  };
  for (const [za, zb, want] of [[8, ZA1 - 0.3, 4200], [ZA0 + 0.3, 8, 2400]]){   // 按密度撒：密度高的地方叶子多
    for (let n = 0, m = 0; m < want && n < 80000; n++){
      const x = rlr(-ALLEY + 0.1, ALLEY - 0.1), z = rlr(za, zb);
      if (rl() < Math.pow(litterAt(x, z), 1.5)){ put(x, z, rlr(0.2, 0.34), rl() < 0.25 ? 0.3 : 0); m++; }
    }
  }
  for (const t of roots){                                                // 树根一圈（西段少一些）
    const n = t.z > 8 ? 40 : 18;
    for (let i = 0; i < n; i++){ const a = rl() * 6.283, r = 0.3 + Math.min(Math.abs(rlg()) * 0.5, 1.3); put(t.x + Math.cos(a) * r, t.z + Math.sin(a) * r, rlr(0.2, 0.32), 0.35); }
  }
  for (let i = 0; i < 1300; i++){ const s = rl() < 0.5 ? -1 : 1; put(s * (ALLEY - 0.08 - Math.abs(rlg()) * 0.4), rl() < 0.65 ? rlr(8, ZA1) : rlr(ZA0, 8), rlr(0.2, 0.32), 0.35); }   // 路边墙脚
  for (const [hx, hz, rx, rz] of heaps) for (let i = 0; i < 24; i++) put(hx + rlg() * rx, hz + rlg() * rz, rlr(0.2, 0.32), 0.3);   // 长椅、车底下
  const carpetI = leafCarpet(app, flat, { rng: rl, glow: 1 });
  addLampPools(carpetI.material, { radius: 2.4 });
  stoneSign(app, { title: '银杏道', sub: 'GINKGO AVENUE · HUST', x: -5.0, z: 83.2, rotY: 0.25 });
  addCollider(app, { x: -5.0, z: 83.2, rotY: 0.25, hx: 1.3, hz: 0.3, y1: PROP_TOP });   // 石碑 2.6 × 0.6，顶在 1.27

  /* ---------- 人：站着拍、蹲着拍、坐在落叶里，再加几位路人和推车的人 ---------- */
  for (const [coat, pants, x, z, rotY, pose] of STILL){
    photographer(app, coat, pants, x, z, rotY, pose);
    addCollider(app, { x, z, hx: 0.3, hz: 0.3, y1: pose === 'stand' ? GROUND_Y + 1.7 : PROP_TOP });
  }
  // 走路的人：骨骼动画，腿和手臂按步态摆动；推车的人手扶车把，车挂在他的 group 里。分道见文件开头的 LANE_E / LANE_W
  const walkers = [
    // 南半边往东
    { w: walker(app, { seed: 14, coat: '#e9e4da', pants: '#5a4a3a', phase: 0.7 }), x: LANE_S - 0.06, z: 51, dir: 1, speed: SPEED_S },
    { w: walker(app, { seed: 16, coat: '#6f8fb8', pants: '#2e2e33', bag: 'backpack', phase: 1.7 }), x: LANE_S + 0.05, z: 4, dir: 1, speed: SPEED_S },
    { w: walker(app, { seed: 18, coat: '#8a3b3b', pants: '#2b2b30', bag: 'backpack', phase: 2.4 }), x: LANE_S, z: -50, dir: 1, speed: SPEED_S },
    // 北半边往东
    { w: walker(app, { seed: 12, coat: '#c9b79a', pants: '#3b4a6b', bag: 'backpack', phase: 1.3 }), x: LANE_E - 0.03, z: 36, dir: 1, speed: SPEED_E },
    { w: walker(app, { seed: 17, coat: '#3a3a3f', pants: '#5a4a3a', phase: 0.4 }), x: LANE_E - 0.11, z: -42, dir: 1, speed: SPEED_E },
    // 北半边往西
    { w: walker(app, { seed: 11, coat: '#2b2b30', pants: '#2b2b2b', bike: bike('#2f2f2f', true), phase: 0 }), x: LANE_W, z: 52, dir: -1, speed: SPEED_W },
    { w: walker(app, { seed: 13, coat: '#4b5563', pants: '#2e2e33', bag: 'backpack', phase: 2.1 }), x: LANE_W + 0.07, z: 62, dir: -1, speed: SPEED_W },
    { w: walker(app, { seed: 15, coat: '#f2c230', pants: '#2f3542', bag: 'backpack', phase: 2.9 }), x: LANE_W + 0.13, z: 24, dir: -1, speed: SPEED_W },
  ];
  const car = shuttle(app);
  car.position.set(SHUTTLE_X, GROUND_Y, 0);
  let carZ = 22;
  // 巷子两头（接马路的地方）3 m 里淡出（透明度，不缩放），淡完从另一头淡入
  const loop = zLoop(ZA0 + 1.5, ZA1);
  app.onUpdate((dt, T) => {
    carZ = loop.wrap(carZ + dt * 1.6);
    car.position.z = carZ; setFade(car, loop.alpha(carZ));
    for (const w of walkers){
      w.z = loop.wrap(w.z + w.dir * w.speed * dt);
      const g = w.w.group;
      g.position.set(w.x, GROUND_Y, w.z); g.rotation.y = w.dir > 0 ? 0 : Math.PI;
      setFade(g, loop.alpha(w.z));
      w.w.step(dt, w.speed);
    }
  });
}

// 飘落物的出生区域：集中在东段（机位和漫游都在这一段），雪下满整个巷子和两侧
export const particles = {
  leaf(d, fresh){ d.p.set(rr(-5.8, 5.8), fresh ? rr(0.3, 13) : rr(10, 14), rr(-30, ZA1 - 1)); d.v = rr(0.55, 1.0); },
  // 玉兰花瓣：从两棵玉兰的树冠下飘出来，x 夹在 ±6.5 以内（particles.js 让花瓣横向漂 ±1.17 m，最远到 7.67，不进墙 7.69）
  petal(d, fresh){ const [mx, mz] = MAGS[R() < 0.5 ? 0 : 1]; d.p.set(clamp(mx + gauss() * 1.4, -6.5, 6.5), fresh ? rr(0.3, 4.5) : rr(3, 4.8), clamp(mz + gauss() * 2.6, mz - 6, Math.min(mz + 6, ZA1))); d.v = rr(0.3, 0.6); },
  snow(d, fresh){ d.p.set(rr(-20, 20), fresh ? rr(0, 22) : rr(18, 24), rr(-70, Z1)); d.v = rr(0.8, 1.4); },
  firefly(d){ const s = R() < 0.5 ? -1 : 1; d.home.set(s * (R() < 0.67 ? rr(5.0, 6.7) : rr(3.4, 5.4)), rr(0.6, 3.0), rr(-40, ZA1 - 1)); d.p.copy(d.home); },
};
