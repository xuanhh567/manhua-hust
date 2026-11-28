// 镜湖西塘的亭子（按 OpenStreetMap 真实布局摆）
// 场景原点和朝向见 scene.json 的 geo：rot 160°，场景 -z 朝南偏东（约 160°），+x 朝西南偏西
// 来自 osm.json（真实轮廓）：镜湖西塘的水岸、池中方亭的位置和朝向（OSM 屋顶轮廓约 6.6×7.1 m）、
//   亭子到北岸那条弯的 bridge 线（实拍是一串圆汀步）、环池小路、紫荆路、醉晚路、南一舍、东三楼、池边林地
// 按实拍补的：亭子样式、汀步、荷、北岸鹅卵石路面和路缘、岸石、每棵树的位置和种类、路灯、长椅、人
import { THREE, C, rr, mulberry32, toon, mesh, tmp, canvasTex } from '../../engine/ctx.js';
import { pavilion, snowy } from '../../engine/pavilion.js';
import { pond, bankRocks, steppingStones, lotus } from '../../engine/pond.js';
import { plantTrees } from '../../engine/ginkgo.js';
import { plantCamphors } from '../../engine/camphor.js';
import { lanternLamp, bench, photographer, person, walker, addLampPools } from '../../engine/props.js';
import { addCollider } from '../../engine/building.js';
import { prismColliders } from '../../engine/storefront.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import OSM from './osm.json';

// 草地顶面就是 y = 0（pond() 挖出来的地面），灯、长椅、人都直接立在草地上
export const GROUND_Y = 0;
export const X0 = -95, X1 = 50, Z0 = -75, Z1 = 55;
export const WATER_Y = -0.5;
const byId = (id) => OSM.features.find(f => f.id === id);
const ring = (id) => byId(id).rings[0].slice(0, -1);         // 闭合环去掉重复的末点
const near = (p, q, e = 0.5) => Math.hypot(p[0] - q[0], p[1] - q[1]) < e;

// 镜湖西塘、池中方亭、亭子到北岸的汀步线、环池小路
// 池岸直接传 OSM 的顶点：pond() 平滑前会先把每条边加密到不超过 4 m（maxSeg），岸线贴着真实水岸，不会往陆地鼓
export const POND = ring('w103495757');
const PAV_RING = ring('w103495749');
export const PAV = { x: PAV_RING.reduce((s, p) => s + p[0], 0) / 4, z: PAV_RING.reduce((s, p) => s + p[1], 0) / 4 };
export const BRIDGE = byId('w838111741').rings[0];
// 亭子朝向：入口那一面朝着汀步。方亭四个面的法线是 OSM 轮廓第 0 条边的方向和它的垂线（各带正负），
// 取和「亭子 → 汀步起点」最一致的那个
const E0 = (() => { const v = [PAV_RING[1][0] - PAV_RING[0][0], PAV_RING[1][1] - PAV_RING[0][1]], l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l]; })();
const ENTRY = (() => {
  const b = [BRIDGE[0][0] - PAV.x, BRIDGE[0][1] - PAV.z];
  const cand = [[-E0[1], E0[0]], [E0[1], -E0[0]], E0, [-E0[0], -E0[1]]];
  return cand.reduce((best, d) => (d[0] * b[0] + d[1] * b[1] > best[0] * b[0] + best[1] * b[1] ? d : best));
})();
export const PAV_ROT = Math.atan2(-ENTRY[0], -ENTRY[1]);      // pavilion() 的入口朝局部 -z，转 rotY 后是 (-sinθ, -cosθ)
const PLAT_HALF = 3.3 * Math.SQRT1_2;                          // 方台基的半边长（platR 是外接圆半径）
const RIM = byId('w1012078976').rings[0];                      // 环池小路：南岸 → 西头 → 北岸（汀步登岸处）→ 醉晚路台阶
const LAND = BRIDGE[BRIDGE.length - 1];
// 登岸处往东那段（实拍左手边的鹅卵石路）
export const NORTH_PATH = RIM.slice(RIM.findIndex(p => near(p, LAND)));

// 行人绕池一圈：北岸鹅卵石路（登岸处 → 东头）→ 台阶下到醉晚路 → 醉晚路往南 → 台阶上环池小路 → 南岸 → 西头 → 回到登岸处
// 每段记下路宽和路面顶高（台阶比路面高 4 cm）。这一圈是逆时针的，池子在前进方向的左手边
const ZW = byId('w97079457').rings[0], ST_N = byId('w1013775328').rings[0], ST_S = byId('w1013775329').rings[0];
const LOOP = (() => {
  const iA = ZW.findIndex(p => near(p, ST_N[1])), iB = ZW.findIndex(p => near(p, ST_S[0]));
  const rimHead = RIM.slice(0, RIM.findIndex(p => near(p, LAND)) + 1);
  const pts = [], seg = [];
  const add = (list, w, top) => { for (const p of list){ if (pts.length && near(p, pts[pts.length - 1], 0.05)) continue; if (pts.length) seg.push({ w, top }); pts.push(p); } };
  add(NORTH_PATH, 2.4, 0.07);
  add([ST_N[1]], 2.4, 0.11);
  add(ZW.slice(iA + 1, iB + 1), 7, 0.07);
  add([ST_S[1]], 2.4, 0.11);
  add(rimHead.slice(1), 2.4, 0.07);
  return { pts, seg };
})();
// 折线整体往前进方向左手边（正）或右手边（负）平移，每段平移量 off(seg) 可以不同，拐点取相邻两段平移线的交点
function offsetLine(pts, seg, off){
  const n = pts.length - 1, D = [], N = [];
  for (let i = 0; i < n; i++){ const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); D.push([(b[0] - a[0]) / l, (b[1] - a[1]) / l]); N.push([-(b[1] - a[1]) / l, (b[0] - a[0]) / l]); }
  const closed = near(pts[0], pts[n], 0.05), out = [];
  for (let i = 0; i <= n; i++){
    const j = i === n ? (closed ? 0 : -1) : i, k = i === 0 ? (closed ? n - 1 : -1) : i - 1;
    const p = pts[i];
    if (k < 0 || j < 0){ const s = j < 0 ? k : j, o = off(seg[s]); out.push([p[0] + N[s][0] * o, p[1] + N[s][1] * o]); continue; }
    const o1 = off(seg[k]), o2 = off(seg[j]);
    const a1 = [p[0] + N[k][0] * o1, p[1] + N[k][1] * o1], a2 = [p[0] + N[j][0] * o2, p[1] + N[j][1] * o2];
    const cr = D[k][0] * D[j][1] - D[k][1] * D[j][0];
    if (Math.abs(cr) < 0.05){ out.push(a2); continue; }
    const t = ((a2[0] - a1[0]) * D[j][1] - (a2[1] - a1[1]) * D[j][0]) / cr;
    out.push([a1[0] + D[k][0] * t, a1[1] + D[k][1] * t]);
  }
  return out;
}
// 两条行人道：都在路的靠池一侧（左手边），顺时针、逆时针各走一条，互不相撞；01 机位站在北岸路靠陆地的一边，人从它前面 1.2 m 以外走过
export const LANES = [0, 1].map(k => offsetLine(LOOP.pts, LOOP.seg, s => s.w > 3 ? [2.2, 2.9][k] : [0.3, 0.95][k]));
export const LANE_TOP = LOOP.seg.map(s => s.top);
// 漫游：从北岸东头沿鹅卵石路走到登岸处，再沿环池小路绕过池子西头。走在路靠陆地的一边（离路中线 0.6 m），和行人隔开
export const ROAM_PTS = (() => {
  const i0 = LOOP.pts.findIndex(p => near(p, [34.82, 14.46], 0.3)), i1 = NORTH_PATH.length - 1;
  const sub = [...LOOP.pts.slice(i0), ...LOOP.pts.slice(1, i1 + 1)], sseg = [...LOOP.seg.slice(i0), ...LOOP.seg.slice(0, i1)];
  return offsetLine(sub, sseg, () => -0.6).reverse();
})();

// 北岸拍亭子的人：登岸处往东 12 m，站在路和水之间的草地上（离两条行人道和漫游线都在 1 m 以上）
export const SNAPPER = (() => { const [a, b] = NORTH_PATH, l = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l; return [a[0] + dx * 12 - dz * 2.1, a[1] + dz * 12 + dx * 2.1]; })();
// 03 机位左边那棵刷白银杏：在路面外、路和水之间
const G03 = [14.2, 32.7];
// 01、03 机位的站位：两条行人道都在路靠池的一侧，镜头站在路上的话，人会贴着镜头 1 m 从画面里走过，把画面挡满。
// 01 站到路和水之间的岸沿上（离岸 0.9 m），行人从身后 1 m 走过，进不了画面；
// 03 那一段路和水之间太窄（行人道和刷白树干只隔 0.8~1.3 m），退到路靠陆地那边的草地上（离路边 1.8 m），
// 行人在镜头前 3 m 以外从两棵树干前面走过，不会挡满画面
export const CAM01 = [4.5, 27.75], CAM03 = [19.5, 40.0];

/* ---------- 几何小工具 ---------- */
function inPoly(x, z, poly){
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
    const a = poly[i], b = poly[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function segDist(x, z, a, b){
  const dx = b[0] - a[0], dz = b[1] - a[1], t = THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
const clampT = (t) => Math.min(1, Math.max(0, t));
const lineDist = (x, z, pts) => { let d = 1e9; for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(x, z, pts[i - 1], pts[i])); return d; };
// 折线上走 d 米处的点和方向
export function along(pts, d){
  for (let i = 1; i < pts.length; i++){
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d <= len) return { x: a[0] + (b[0] - a[0]) * d / len, z: a[1] + (b[1] - a[1]) * d / len, dx: (b[0] - a[0]) / len, dz: (b[1] - a[1]) / len };
    d -= len;
  }
  return null;
}
// 线段裁到底座范围里（Liang–Barsky），出界的部分不画
function clipSeg(a, b){
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dz = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - X0], [dx, X1 - a[0]], [-dz, a[1] - Z0], [dz, Z1 - a[1]]]){
    if (p === 0){ if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0){ if (r > t1) return null; t0 = Math.max(t0, r); } else { if (r < t0) return null; t1 = Math.min(t1, r); }
  }
  return [[a[0] + dx * t0, a[1] + dz * t0], [a[0] + dx * t1, a[1] + dz * t1]];
}
// 多边形裁到底座范围里（Sutherland–Hodgman）
function clipPoly(poly, pad = 0){
  const edges = [[p => p[0] >= X0 + pad, X0 + pad, 0], [p => p[0] <= X1 - pad, X1 - pad, 0], [p => p[1] >= Z0 + pad, Z0 + pad, 1], [p => p[1] <= Z1 - pad, Z1 - pad, 1]];
  let out = poly;
  for (const [inside, v, axis] of edges){
    const src = out; out = [];
    for (let i = 0; i < src.length; i++){
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      const cross = () => { const t = (v - a[axis]) / (b[axis] - a[axis]); return axis ? [a[0] + (b[0] - a[0]) * t, v] : [v, a[1] + (b[1] - a[1]) * t]; };
      if (inside(b)){ if (!inside(a)) out.push(cross()); out.push(b); } else if (inside(a)) out.push(cross());
    }
    if (!out.length) return [];
  }
  return out;
}

// 路面纹理：鹅卵石拼花 / 深灰砖 / 沥青
function pathTex(kind){
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), r = mulberry32(kind.length * 7 + 3);
  if (kind === 'pebble'){
    g.fillStyle = '#b9b1a3'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 260; i++){
      const v = 150 + Math.floor(r() * 70);
      g.fillStyle = `rgb(${v},${v - 8},${v - 18})`;
      g.beginPath(); g.ellipse(r() * 128, r() * 128, 2 + r() * 3, 1.5 + r() * 2, r() * 3, 0, 6.283); g.fill();
    }
  } else if (kind === 'brick'){
    g.fillStyle = '#5b5b5e'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++){
      const v = 92 + Math.floor(r() * 26);
      g.fillStyle = `rgb(${v},${v},${v + 4})`;
      g.fillRect(x * 32 + (y % 2) * 16 + 1, y * 16 + 1, 30, 14);
    }
  } else {
    g.fillStyle = '#6d6f73'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 400; i++){ const v = 95 + Math.floor(r() * 30); g.fillStyle = `rgb(${v},${v},${v + 3})`; g.fillRect(r() * 128, r() * 128, 2, 2); }
  }
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
// 楼的立面：一层层的窗。ExtrudeGeometry 侧面的 UV 就是米，repeat 换成每 3.6 m 一扇窗、每 3.4 m 一层
function facadeTex(wall, glass){
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = wall; g.fillRect(0, 0, 64, 64);
  g.fillStyle = glass; g.fillRect(14, 16, 36, 30);
  g.fillStyle = '#f4efe6'; g.fillRect(12, 46, 40, 4);
  // 侧面的 v 是 1 - 高度，反过来乘再平移一格，纹理坐标就成了 高度 / 3.4：层底对齐地面，窗台在窗下，楼顶落在两层之间不切窗
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 3.6, -1 / 3.4); t.offset.set(0, 1 / 3.4); return t;
}
export function build(app){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;

  /* ---------- 底座、地面、池子 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, Z1 - Z0 + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -2.9, (Z0 + Z1) / 2); world.add(base);
  const lawnMat = toon('#8fca68'), wallMat = toon('#8a857b');
  addLampPools(lawnMat);

  // 汀步：沿 OSM 的 bridge 线，从亭子台基一直铺到北岸。一块块分开（相邻两块之间留 0.1–0.2 m 的水缝）
  const sc = new THREE.CatmullRomCurve3(BRIDGE.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const N = Math.round(sc.getLength() / 1.1);
  const stoneCand = [];
  const sr = mulberry32(88);
  const fits = (s) => stoneCand.every(o => Math.hypot(o.x - s.x, o.z - s.z) > o.r + s.r + 0.08);
  for (let i = 0; i <= N; i++){
    const p = sc.getPointAt(i / N), tg = sc.getTangentAt(i / N);
    const off = (sr() - 0.5) * 0.24;
    const s = { x: p.x - tg.z * off, z: p.z + tg.x * off, r: 0.42 + sr() * 0.08, dy: (sr() - 0.5) * 0.03 };
    if (fits(s)) stoneCand.push(s);
    if (i % 5 === 2){                                   // 有几处两块并排
      const r2 = 0.38 + sr() * 0.06, o2 = off + s.r + r2 + 0.14;
      const s2 = { x: p.x - tg.z * o2, z: p.z + tg.x * o2, r: r2, dy: -0.02 };
      if (fits(s2)) stoneCand.push(s2);
    }
  }
  const pd = pond(app, {
    outline: POND, rect: [X0, X1, Z0, Z1], groundMat: lawnMat, wallMat, waterY: WATER_Y, depth: 1.3,
    iceHoles: [...stoneCand.map(s => ({ x: s.x, z: s.z, r: s.r * 0.6 })), { x: PAV.x, z: PAV.z, r: 3.2 }],
  });
  const stones = stoneCand.filter(s => pd.inside(s.x, s.z) && pd.edgeDist(s.x, s.z) > 0.35 && Math.hypot(s.x - PAV.x, s.z - PAV.z) > 2.9);
  steppingStones(app, stones, { top: WATER_Y + 0.3, bottom: -1.3 });

  /* ---------- 自由视角：水面不能站（pond() 已经把水面登记成 walk: false 的地表），沿汀步走进亭子 ----------
   * 汀步：每块石头登记成能站的圆（石面高度，比草地低 0.2 m，眼高跟着低）。石头之间留着 0.1–0.3 m 的水缝，
   *   相邻两块（缝不到 0.45 m）之间、靠岸那几块和岸之间、最里面那块和亭子台阶之间各补一条 0.5 m 宽的跨步带，一步跨过去；
   *   跨步带只在水面上算（伸到岸上的那一截不改草地的高度）
   * 亭子：台基、台阶是能站的盒子（从汀步迈上去，眼高缓动跟上），也登记成能站的地表（盖在水面上）；
   *   坐凳和柱子是只挡不站的小盒子。台基四周没有看不见的围板：走到台基边上，外面是水，就走不下去 */
  const pavLocal = (x, z) => { const dx = x - PAV.x, dz = z - PAV.z, c = Math.cos(PAV_ROT), s = Math.sin(PAV_ROT); return [c * dx - s * dz, s * dx + c * dz]; };
  {
    const STONE_Y = WATER_Y + 0.3, HW = 0.25;
    const links = [];
    const link = (a, b) => links.push({ a, b, x0: Math.min(a[0], b[0]) - HW, x1: Math.max(a[0], b[0]) + HW, z0: Math.min(a[1], b[1]) - HW, z1: Math.max(a[1], b[1]) + HW });
    for (let i = 0; i < stones.length; i++) for (let j = i + 1; j < stones.length; j++){
      const p = stones[i], q = stones[j];
      if (Math.hypot(p.x - q.x, p.z - q.z) - p.r - q.r < 0.45) link([p.x, p.z], [q.x, q.z]);
    }
    // 岸上最近的点（平滑后的岸线 pd.pts 上）
    const bankPt = (x, z) => {
      let best = null;
      for (let i = 0; i < pd.pts.length; i++){
        const a = pd.pts[i], b = pd.pts[(i + 1) % pd.pts.length], dx = b.x - a.x, dz = b.y - a.y, t = clampT(((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz));
        const q = [a.x + dx * t, a.y + dz * t], d = Math.hypot(x - q[0], z - q[1]);
        if (!best || d < best.d) best = { d, q };
      }
      return best;
    };
    for (const s of stones){ const b = bankPt(s.x, s.z); if (b.d - s.r < 0.7) link([s.x, s.z], [b.q[0] + (b.q[0] - s.x) / b.d * 0.3, b.q[1] + (b.q[1] - s.z) / b.d * 0.3]); }
    const stepMouth = [PAV.x + ENTRY[0] * (PLAT_HALF + 0.3), PAV.z + ENTRY[1] * (PLAT_HALF + 0.3)];
    const first = stones.reduce((m, s) => Math.hypot(s.x - stepMouth[0], s.z - stepMouth[1]) < Math.hypot(m.x - stepMouth[0], m.z - stepMouth[1]) ? s : m);
    link([first.x, first.z], stepMouth);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const s of stones){ x0 = Math.min(x0, s.x - s.r); x1 = Math.max(x1, s.x + s.r); z0 = Math.min(z0, s.z - s.r); z1 = Math.max(z1, s.z + s.r); }
    for (const l of links){ x0 = Math.min(x0, l.x0); x1 = Math.max(x1, l.x1); z0 = Math.min(z0, l.z0); z1 = Math.max(z1, l.z1); }
    app.addSurface({ name: 'stepping-stones', y: STONE_Y, walk: true, box: [x0, x1, z0, z1], inside: (x, z) => {
      for (const s of stones){ const dx = x - s.x, dz = z - s.z; if (dx * dx + dz * dz < s.r * s.r) return true; }
      for (const l of links){
        if (x < l.x0 || x > l.x1 || z < l.z0 || z > l.z1) continue;
        if (segDist(x, z, l.a, l.b) < HW && pd.inside(x, z)) return true;
      }
      return false;
    } });
    // 亭子台阶、台基（坐标换到亭子局部：入口朝局部 -z）
    const H = PLAT_HALF + 0.06, cx = PAV.x, cz = PAV.z, R = (PLAT_HALF + 0.4) * Math.SQRT2;   // R：转过的方台（连台阶）的外接框半宽
    app.addSurface({ name: 'pavilion-step', y: 0.225, walk: true, box: [cx - R, cx + R, cz - R, cz + R], inside: (x, z) => { const [lx, lz] = pavLocal(x, z); return Math.abs(lx) <= 1.1 && lz <= -PLAT_HALF && lz >= -(PLAT_HALF + 0.34); } });
    app.addSurface({ name: 'pavilion-platform', y: 0.45, walk: true, box: [cx - R, cx + R, cz - R, cz + R], inside: (x, z) => { const [lx, lz] = pavLocal(x, z); return Math.abs(lx) <= H && Math.abs(lz) <= H; } });
    const P0 = { x: PAV.x, z: PAV.z, rotY: PAV_ROT }, d0 = 2.45 * Math.SQRT1_2;
    addCollider(app, { ...P0, hx: H, hz: H, y1: 0.45 });                                  // 台基
    addCollider(app, { ...P0, lz: -(PLAT_HALF + 0.17), hx: 1.1, hz: 0.17, y1: 0.225 });   // 台阶（半高一级，上下不跳）
    // 三面坐凳（凳面加裙板，深 0.4 m）：挡到台基上 1.25 m，站在台基上走不过去，稍微飞起来可以跨过去
    for (const [lx, lz, hx, hz] of [[d0 - 0.02, 0, 0.2, d0], [-(d0 - 0.02), 0, 0.2, d0], [0, d0 - 0.02, d0, 0.2]]) addCollider(app, { ...P0, lx, lz, hx, hz, y1: 1.7, top: false });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addCollider(app, { ...P0, lx: sx * d0, lz: sz * d0, hx: 0.16, hz: 0.16, y1: 3.3, top: false });   // 柱子
  }

  /* ---------- 路（OSM 的路网） ---------- */
  const mats = { pebble: toon(0xffffff, { map: pathTex('pebble') }), brick: toon(0xffffff, { map: pathTex('brick') }), asphalt: toon(0xffffff, { map: pathTex('asphalt') }), stone: snowy(toon('#c4beb2'), { lo: 0.6 }) };
  for (const k of ['pebble', 'brick', 'asphalt']){ mats[k].map.repeat.set(1 / 1.6, 1 / 1.6); addLampPools(mats[k]); }
  // 路面贴图按世界坐标铺（UV 用 x、z），段与段之间接缝看不出来
  const roadGeos = { pebble: [], brick: [], asphalt: [], stone: [] };
  const KIND = { unclassified: ['asphalt', 7, 0.07], residential: ['asphalt', 5, 0.07], service: ['asphalt', 4, 0.07], footway: ['pebble', 2.4, 0.07], path: ['brick', 1.6, 0.06], steps: ['stone', 2.4, 0.11] };
  const worldUV = (g) => { const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i)); };
  const roadLines = [];
  for (const f of OSM.features){
    if (f.kind !== 'road' || f.tags.bridge) continue;
    const k = KIND[f.highway]; if (!k) continue;
    const [mk, w, top] = k;
    for (const r of f.rings){
      roadLines.push({ pts: r, w });
      for (let i = 1; i < r.length; i++){
        const seg = clipSeg(r[i - 1], r[i]); if (!seg) continue;
        const [a, b] = seg, len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.05) continue;
        // 长路段切成不到 4 m 的小段，只跳过真的落在水里的那几段（不会因为中点在水里整段丢掉）
        const n = Math.ceil(len / 4), ang = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        for (let k2 = 0; k2 < n; k2++){
          const mx = a[0] + (b[0] - a[0]) * (k2 + 0.5) / n, mz = a[1] + (b[1] - a[1]) * (k2 + 0.5) / n;
          if (pd.inside(mx, mz)) continue;
          const g = new THREE.BoxGeometry(len / n, 0.12, w);
          g.applyMatrix4(M.compose(P.set(mx, top - 0.06, mz), Q.setFromEuler(E.set(0, ang, 0)), S.set(1, 1, 1)));
          worldUV(g); roadGeos[mk].push(g);
        }
        // 拐点处补一个圆盘，路面接得上
        if (!pd.inside(b[0], b[1]) && b[0] > X0 + w / 2 && b[0] < X1 - w / 2 && b[1] > Z0 + w / 2 && b[1] < Z1 - w / 2){
          const j = new THREE.CylinderGeometry(w / 2, w / 2, 0.12, 14); j.translate(b[0], top - 0.062, b[1]); worldUV(j); roadGeos[mk].push(j);
        }
      }
    }
  }
  const paths = [];
  for (const k in roadGeos){
    if (!roadGeos[k].length) continue;
    world.add(mesh(mergeGeometries(roadGeos[k]), mats[k], false, true));
    if (k !== 'stone') paths.push(mats[k]);
  }
  // 北岸鹅卵石路靠水一侧的路缘石（实拍里路沿紧贴水面）
  const curbMat = snowy(toon('#d6d0c4'), { lo: 0.6 });
  const curbGeos = [];
  // 沿平滑后的岸线（就是水面的边）摆，往陆地一侧收 0.15 m，石条外沿正好压在岸沿上
  for (let i = 0; i < pd.pts.length; i++){
    const a = pd.pts[i], b = pd.pts[(i + 1) % pd.pts.length], mx = (a.x + b.x) / 2, mz = (a.y + b.y) / 2;
    if (lineDist(mx, mz, NORTH_PATH) > 7) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y), nx = -(b.y - a.y) / len, nz = (b.x - a.x) / len, s = pd.inside(mx + nx * 0.5, mz + nz * 0.5) ? -1 : 1;
    for (const u of [0.25, 0.75]){                     // 每段岸线摆两块，块间留一道窄缝
      const g = new THREE.BoxGeometry(len / 2 - 0.04, 0.16, 0.3);
      g.applyMatrix4(M.compose(P.set(a.x + (b.x - a.x) * u + nx * s * 0.15, 0.02, a.y + (b.y - a.y) * u + nz * s * 0.15), Q.setFromEuler(E.set(0, -Math.atan2(b.y - a.y, b.x - a.x), 0)), S.set(1, 1, 1)));
      curbGeos.push(g);
    }
  }
  if (curbGeos.length) world.add(mesh(mergeGeometries(curbGeos), curbMat, false, true));

  const WHITE = C('#ffffff'), SNOWP = C('#eef2f5');
  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    for (const m of paths) m.color.copy(WHITE).lerp(SNOWP, cur.snow * 0.55).multiplyScalar(1 + cur.snow * 0.25);
  });

  /* ---------- 楼（OSM 轮廓拉高；OSM 没有高度，层数按常见的估） ---------- */
  const FLOORS = { '南一舍': 6, '东三楼': 5, '南二舍': 6, '东二楼': 5 };
  for (const f of OSM.features){
    if (f.kind !== 'building' || !FLOORS[f.name]) continue;
    const poly = clipPoly(f.rings[0].slice(0, -1), 0.3);
    if (poly.length < 3) continue;
    const H = f.height || FLOORS[f.name] * 3.4;
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: H, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const dorm = f.tags.building === 'residential';
    const wm = toon(0xffffff, { map: facadeTex(dorm ? '#d8cdb8' : '#cfc6b4', dorm ? '#5f6f7c' : '#56677a') });
    world.add(mesh(g, [snowy(toon('#9d968a'), { lo: 0.5 }), wm], true, true));
    prismColliders(app, poly, H);   // 自由视角：墙挡人，楼顶能站（engine/storefront.js）
  }

  /* ---------- 池中方亭 ---------- */
  const pv = pavilion(app, { x: PAV.x, z: PAV.z, y: 0, rotY: PAV_ROT, n: 4, rc: 2.45, colH: 2.8, over: 1.45, platH: 0.45, platR: 3.3, base: -1.3, steps: 1, seat: 'red', tile: '#8a4c3c' });
  // 自由视角：亭顶。原来没有碰撞，飞到亭子上方往下降会穿过亭顶落进亭子里。
  // 四坡攒尖顶（檐口 yE = 3.57，宝顶 5.97，四条垂脊比瓦面高 0.3–0.5 m，檐角翘到局部 ±3.4 m）按实测瓦面、垂脊高度搭能站的盒子：
  //   四层方台（每层比上一层高 0.4–0.6 m，能一级级走上去），四条垂脊上各三段斜放的窄条（垂脊比同一圈的瓦面高，单独垫高），
  //   盒顶取那一段瓦面、垂脊最高处往下 0.25 m：蹲着（眼睛离盒顶 0.5 m）也不贴到瓦上，站着眼睛离瓦面 1.4–2 m。
  //   盒底都在 yE − 0.17（nav.js 里眼睛低于盒底 0.5 m 就从底下过）：站在台基上（眼高 2.05）、从水面上空低飞进檐下（眼高 2.1–2.9）都不受影响。
  //   宝顶葫芦是只挡不站的细柱（半宽 0.12，推出去不超过 0.6 m，不会把人卡在正中间）
  {
    const y0 = pv.yE - 0.17;
    for (const [h, dy] of [[2.9, 0.30], [2.0, 0.70], [1.25, 1.25], [0.6, 1.95]]) addCollider(app, { x: PAV.x, z: PAV.z, rotY: PAV_ROT, hx: h, hz: h, y0, y1: pv.yE + dy });
    // 垂脊：局部对角线上切比雪夫距离 d0–d1 那一段（沿对角线的长度是 d·√2），盒子转 45° 顺着垂脊放
    for (const [d0, d1, dy] of [[0.6, 1.2, 1.58], [1.2, 2.0, 0.98], [2.0, 2.9, 0.43], [2.9, 3.55, 0.93]]) for (let k = 0; k < 4; k++){
      const u = (d0 + d1) / 2 * Math.SQRT2, a = PAV_ROT + Math.PI / 4 + k * Math.PI / 2;
      addCollider(app, { x: PAV.x, z: PAV.z, rotY: a, lx: u, hx: (d1 - d0) / 2 * Math.SQRT2, hz: 0.2, y0, y1: pv.yE + dy });
    }
    addCollider(app, { x: PAV.x, z: PAV.z, hx: 0.12, hz: 0.12, y0: pv.yE + 2.05, y1: pv.yE + pv.H + 0.95, top: false });
  }

  /* ---------- 岸石：南岸、西头这些没有路缘的地方 ---------- */
  const rocks = [];
  const rr2 = mulberry32(51);
  pd.pts.forEach((p, i) => {
    if (i % 2 || lineDist(p.x, p.y, NORTH_PATH) < 7) return;
    rocks.push({ x: p.x + (rr2() - 0.5) * 0.3, y: -0.12 + rr2() * 0.1, z: p.y + (rr2() - 0.5) * 0.3, s: 0.32 + rr2() * 0.3, rot: rr2() * 6.28, tilt: (rr2() - 0.5) * 0.3 });
  });
  bankRocks(app, rocks);

  /* ---------- 荷：亭子周围 25 m 内密，远处稀一半、叶子大一点 ---------- */
  const spots = [];
  const lr = mulberry32(61);
  const stoneD = (x, z) => { let d = 1e9; for (const s of stones) d = Math.min(d, Math.hypot(x - s.x, z - s.z)); return d; };
  for (let ix = 0, x = -74; x < 34; x += 0.85, ix++) for (let iz = 0, z = -61; z < 35; z += 0.85, iz++){
    const near = Math.hypot(x - PAV.x, z - PAV.z) < 25;
    if (!near && (ix + iz) % 2) continue;          // 远处只取一半的格点，叶子画大一点补上
    const j = near ? 0.6 : 1.2;
    const px = x + (lr() - 0.5) * j, pz = z + (lr() - 0.5) * j;
    if (!pd.inside(px, pz) || pd.edgeDist(px, pz) < 0.6) continue;
    if (stoneD(px, pz) < 1.0 || Math.hypot(px - PAV.x, pz - PAV.z) < 4.0) continue;
    if (Math.hypot(px - 5.5, pz - 26.6) < 2.0) continue;     // 02 机位镜头跟前让开，不然一片叶子糊满画面
    spots.push({ x: px, z: pz, s: near ? 1 : 1.3 });
  }
  lotus(app, spots, { waterY: WATER_Y, dryRate: 0.06, reflector: pd.water });   // 倒影里的荷叶、荷花用低面数版本（见 engine/pond.js）

  /* ---------- 树 ----------
   * 北岸鹅卵石路靠陆地一侧：一排落叶大树（秋天金黄，实拍左边那排），路边一棵斜向水面的大樟树
   * 03 机位：北岸西头两棵刷白树干的树；池边林地（OSM forest）、林子（wood）里种香樟，公园草地里稀稀拉拉几棵 */
  const gk = [], cams = [];
  const treeOK = (x, z, clear = 2.2) => {
    if (x < X0 + 2 || x > X1 - 2 || z < Z0 + 2 || z > Z1 - 2) return false;
    if (pd.inside(x, z) || pd.edgeDist(x, z) < 2.0) return false;
    for (const r of roadLines) if (lineDist(x, z, r.pts) < r.w / 2 + clear) return false;
    for (const f of OSM.features) if (f.kind === 'building' && f.rings && inPoly(x, z, f.rings[0])) return false;
    return true;
  };
  // 路的哪一边是陆地：两边各探 3 m，离水更远（带符号的离岸距离更大）的那边。路离岸只有 3 m 左右，只看探点在不在水里会判反
  const sdist = (x, z) => pd.inside(x, z) ? -pd.edgeDist(x, z) : pd.edgeDist(x, z);
  const landSide = (p) => { const s = sdist(p.x - p.dz * 3, p.z + p.dx * 3) > sdist(p.x + p.dz * 3, p.z - p.dx * 3) ? 1 : -1; return [-p.dz * s, p.dx * s]; };
  const plen = NORTH_PATH.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - NORTH_PATH[i][0], p[1] - NORTH_PATH[i][1]), 0);
  // 北岸路边一排：沿路每 8 m 一棵，在路的陆地一侧 3.2 m
  for (let d = 6; d < plen; d += 8){
    const p = along(NORTH_PATH, d); if (!p) break;
    const [lx, lz] = landSide(p), x = p.x + lx * 3.2, z = p.z + lz * 3.2;
    if (Math.abs(d - 20) < 5) continue;                  // 斜樟的位置
    if (treeOK(x, z, 0.8)) gk.push({ kind: 'ginkgo', side: lx > 0 ? 1 : -1, x, y: 0, z, h: rr(13, 15.5), tilt: rr(-0.04, 0.04) });
  }
  // 03 机位两侧的刷白树干（北岸西头）
  gk.push({ kind: 'ginkgo', side: 1, x: 18.9, y: 0, z: 34.4, h: 12.5, tilt: 0.05 });
  gk.push({ kind: 'ginkgo', side: -1, x: G03[0], y: 0, z: G03[1], h: 13, tilt: -0.05 });   // 让到路面外、路和水之间（原先树干立在路中间）
  // 常绿的桂花几棵（plantTrees 里常绿树的团块网格至少要有一个实例，否则会在原点留下一个默认的球）
  for (const [x, z] of [[25, 42], [-30, 14], [36, -6], [-12, 30]]) if (treeOK(x, z, 0.5)) gk.push({ kind: 'ever', side: 1, x, y: 0, z, h: 3.2, tilt: 0 });
  if (!gk.some(t => t.kind === 'ever')) gk.push({ kind: 'ever', side: 1, x: 40, y: 0, z: 46, h: 3, tilt: 0 });
  plantTrees(app, gk);
  // 自由视角：树干挡人（银杏、桂花的树干底部半径约 0.26、0.21 m，挡到分枝以下）
  for (const t of gk) addCollider(app, { x: t.x, z: t.z, hx: t.kind === 'ginkgo' ? 0.26 : 0.22, hz: t.kind === 'ginkgo' ? 0.26 : 0.22, y1: t.kind === 'ginkgo' ? 4 : 1.6, top: false });

  // 北岸路边斜向水面的大樟树（实拍 02 机位左边那棵）：登岸处往东 20 m
  const lp = along(NORTH_PATH, 20), [llx, llz] = landSide(lp);
  cams.push({ x: lp.x + llx * 1.6, y: 0, z: lp.z + llz * 1.6, h: 11, r: 5.2, lean: [-llx * 3.4, -llz * 3.4], seed: 701 });
  // 池边林地和林子：香樟，网格 7.5 m 抖动
  const forest = byId('r13709658'), wood = byId('w1013143256');
  const parks = OSM.features.filter(f => f.kind === 'green' && f.tags.leisure === 'park');
  const gr = mulberry32(91);
  for (let x = X0 + 3; x < X1 - 2; x += 7.5) for (let z = Z0 + 3; z < Z1 - 2; z += 7.5){
    const px = x + (gr() - 0.5) * 5, pz = z + (gr() - 0.5) * 5, lucky = gr();
    const inF = inPoly(px, pz, forest.rings[0]) || (wood && inPoly(px, pz, wood.rings[0]));
    const park = parks.some(f => inPoly(px, pz, f.rings[0]));
    if (!inF && !(park && lucky < 0.3)) continue;
    if (!treeOK(px, pz)) continue;
    if (gk.some(t => Math.hypot(t.x - px, t.z - pz) < 5) || cams.some(t => Math.hypot(t.x - px, t.z - pz) < 5)) continue;
    cams.push({ x: px, y: 0, z: pz, h: 11 + gr() * 4, r: 3.8 + gr() * 1.4, lean: [(gr() - 0.5) * 1.2, (gr() - 0.5) * 1.2], seed: 800 + cams.length });
  }
  plantCamphors(app, cams);
  // 香樟树干：底部半径 h / 12 × 0.34（engine/camphor.js），直的那一截到分叉处（至少 0.26 h）
  for (const t of cams){ const r = t.h / 12 * 0.34; addCollider(app, { x: t.x, z: t.z, hx: r, hz: r, y1: t.h * 0.26 + 0.4, top: false }); }

  /* ---------- 灌木：03 机位前景、汀步登岸处两边 ---------- */
  const shrubs = [];
  const br = mulberry32(73);
  // 不压路面（所有画出来的路都让开）、不挡人站的地方、不贴着树干
  const keepOut = [CAM01, CAM03, SNAPPER, ...gk.map(t => [t.x, t.z]), ...cams.slice(0, 1).map(t => [t.x, t.z])];
  const bush = (x, z, r, f = 0.9) => {
    if (pd.inside(x, z) || pd.edgeDist(x, z) <= 0.3 + r * 0.5) return false;
    for (const l of roadLines) if (lineDist(x, z, l.pts) < l.w / 2 + r * 1.2 + 0.05) return false;
    if (lineDist(x, z, BRIDGE) < r * 1.2 + 0.5) return false;                                 // 汀步登岸的口子留出来
    for (const l of LANES) if (lineDist(x, z, l) < r * 1.2 + 0.5) return false;               // 绕池走的人身边留 0.5 m（人半宽约 0.2 m），不从灌木叶里蹭过去
    if (keepOut.some(([px, pz]) => Math.hypot(x - px, z - pz) < r * 1.2 + 0.7)) return false;
    if (shrubs.some(o => Math.hypot(x - o.x, z - o.z) < (r + o.r) * 0.9)) return false;
    shrubs.push({ x, z, r, f }); return true;
  };
  // 03 机位前景：路和水之间那一窄条；登岸处两边：路边草地上。多试几次，凑够数就停
  for (let k = 0, n = 0; k < 200 && n < 12; k++) n += bush(11 + br() * 11, 31 + br() * 4, 0.32 + br() * 0.14, 0.55) ? 1 : 0;
  for (let k = 0, n = 0; k < 200 && n < 8; k++){ const a = br() * 6.28, d = 2 + br() * 3; n += bush(LAND[0] + Math.cos(a) * d, LAND[1] + Math.sin(a) * d, 0.38 + br() * 0.18, 0.7) ? 1 : 0; }
  const shrubMat = snowy(toon(0xffffff), { lo: 0.3 });
  const shrubI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), shrubMat, Math.max(1, shrubs.length));
  const SH = ['#4e7a3c', '#45703a', '#577f40'].map(C);
  if (!shrubs.length) shrubI.setMatrixAt(0, M.makeScale(0, 0, 0));
  shrubs.forEach((b, i) => { M.compose(P.set(b.x, b.r * b.f * 0.6, b.z), Q.setFromEuler(E.set(0, br() * 6, 0)), S.set(b.r * 1.2, b.r * b.f, b.r)); shrubI.setMatrixAt(i, M); shrubI.setColorAt(i, SH[i % 3]); });
  shrubI.castShadow = true; shrubI.receiveShadow = true; world.add(shrubI);
  // 灌木（高 0.3–0.9 m）：自由视角绕着走，不从中间穿过去。
  // 盒顶不能按灌木的真实高度给：nav.js 里眼睛高过盒顶 MIN_H（0.5 m）就算从上面飞过去，站着眼高 1.6，盒顶低于 1.1 m 就挡不住人。
  // 给到 1.15 m：站着、蹲着走都绕开，稍微飞起来一点（眼高 1.65 以上）才能从灌木上面过去
  for (const b of shrubs) addCollider(app, { x: b.x, z: b.z, hx: b.r, hz: b.r, y1: Math.max(1.15, b.r * b.f * 1.6), top: false });

  /* ---------- 路灯、长椅：沿北岸鹅卵石路 ---------- */
  for (let d = 10; d < plen - 4; d += 16){
    const p = along(NORTH_PATH, d), [lx, lz] = landSide(p);
    lanternLamp(app, p.x + lx * 1.8, p.z + lz * 1.8, { lightOffset: [-lx * 1.6, -lz * 1.6] });
    addCollider(app, { x: p.x + lx * 1.8, z: p.z + lz * 1.8, hx: 0.2, hz: 0.2, y1: 4.4, top: false });   // 自由视角：灯杆
  }
  for (const d of [30, 62]){
    const p = along(NORTH_PATH, d); if (!p) continue;
    const [lx, lz] = landSide(p);
    const rot = Math.atan2(-lz, lx);
    bench(app, p.x + lx * 1.9, p.z + lz * 1.9, rot);   // 长椅默认人面朝 -x（转 rotY 后朝 (-cos, sin)），转成面朝路和水、靠背朝陆地
    addCollider(app, { x: p.x + lx * 1.9, z: p.z + lz * 1.9, rotY: rot, lx: 0.03, hx: 0.3, hz: 0.92, y1: 1.15, top: false });   // 自由视角：长椅（0.6 × 1.8 m）；盒顶 1.15 m，理由同灌木：站着走挡得住
  }

  /* ---------- 人：北岸拍亭子的、亭子里站着的、北岸路上走的 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', SNAPPER[0], SNAPPER[1], Math.atan2(PAV.x - SNAPPER[0], PAV.z - SNAPPER[1]), 'stand');
  // 亭子里站着的人：脚底高度由 person() 按登记的台基地表自动取（0.45 m）
  const VISITOR = [PAV.x + ENTRY[0] * 0.6 + ENTRY[1] * 1.2, PAV.z + ENTRY[1] * 0.6 - ENTRY[0] * 1.2];
  person(app, '#c94f45', '#2f3340', 'stand', { x: VISITOR[0], z: VISITOR[1], rotY: PAV_ROT + 2.6 });
  // 自由视角：站着不动的两个人挡路，不从身体里穿过去
  for (const [x, z] of [SNAPPER, VISITOR]) addCollider(app, { x, z, hx: 0.25, hz: 0.25, y1: 1.8, top: false });
  // 绕池走的人：lane 0 顺着 LOOP 走（池子在左手边），lane 1 反着走；同一条道上的人速度一样，不会追上前面的人
  const laneLen = LANES.map(l => { const c = [0]; for (let i = 1; i < l.length; i++) c.push(c[i - 1] + Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1])); return c; });
  const at = (k, s) => {
    const L = LANES[k], c = laneLen[k], tot = c[c.length - 1];
    s = ((s % tot) + tot) % tot;
    let i = 1; while (i < c.length - 1 && c[i] < s) i++;
    const u = (s - c[i - 1]) / (c[i] - c[i - 1] || 1);
    return { x: L[i - 1][0] + (L[i][0] - L[i - 1][0]) * u, z: L[i - 1][1] + (L[i][1] - L[i - 1][1]) * u, y: LANE_TOP[i - 1] };
  };
  const SPEED = [0.75, 0.85];
  const walkers = [
    { w: walker(app, { seed: 31, coat: '#e9e4da', pants: '#2b2b30', phase: 0 }), k: 0, s: 12 },
    { w: walker(app, { seed: 32, coat: '#3b4a6b', pants: '#2e2e33', bag: 'backpack', phase: 1.4 }), k: 1, s: 50 },
    { w: walker(app, { seed: 33, coat: '#d9b8a0', pants: '#2e2e33', phase: 2.2 }), k: 0, s: 70 },
    { w: walker(app, { seed: 34, coat: '#6f8fb8', pants: '#3a3a3f', bag: 'backpack', phase: 0.8 }), k: 1, s: 215 },
  ];
  const place = (o) => {
    const dir = o.k ? -1 : 1, p = at(o.k, o.s), a = at(o.k, o.s - 0.8 * dir), b = at(o.k, o.s + 0.8 * dir), g = o.w.group;
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);   // 朝向看前后各 0.8 m，拐弯时身子跟着慢慢转过去
  };
  walkers.forEach(place);
  app.onUpdate((dt) => {
    for (const o of walkers){
      const sp = SPEED[o.k];
      o.s += (o.k ? -1 : 1) * sp * dt;
      place(o);
      o.w.step(dt, sp);
    }
  });
}

// 飘落物的出生区域（集中在亭子和北岸一带，镜头常在这里）
export const particles = {
  petal(d, fresh){ d.p.set(rr(-30, 30), fresh ? rr(0.3, 10) : rr(9, 11), rr(-10, 45)); d.v = rr(0.3, 0.55); },
  leaf(d, fresh){ d.p.set(rr(-60, 30), fresh ? rr(0.3, 13) : rr(10, 14), rr(-5, 50)); d.v = rr(0.55, 1.0); },
  snow(d, fresh){ d.p.set(rr(-35, 40), fresh ? rr(0, 24) : rr(20, 26), rr(-25, 52)); d.v = rr(0.8, 1.4); },
  firefly(d){ d.home.set(rr(-45, 30), rr(0.2, 2.4), rr(-35, 40)); d.p.copy(d.home); },
};
