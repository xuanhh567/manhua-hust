// 法桐道布局：推测是东区的启明路（东操场和韵苑之间那一段，依据见 README 和 scene.json）。
// 场景坐标按真实位置：原点在启明路中线 (30.5152°N, 114.42675°E)，-z 轴顺着启明路朝北（偏东 6°），+x 大致朝东。
// 真实轮廓来自 osm.json（OpenStreetMap，tools/osm_extract.py 裁出来的）：东操场的跑道和球场、韵苑四栋、篮球场和网球场、
//   路西的绿化带（南半是树林）和林间小路、韵苑路和两边的人行道、横穿绿化带的小路、东操场外的小路。
// OSM 里没有、按实拍补的：法桐行（株距 7 m）、路的横断面（双车道 7 m、黄色中线、两边带树池的人行道）、
//   东操场东侧的绿色铁栅栏、树林里的树（香樟）、树下停的电动车、路灯、行人和骑车的人
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp } from '../../engine/ctx.js';
import { building, addCollider } from '../../engine/building.js';
import { plantPlanes, planeLeafCarpet, planeLeafFall } from '../../engine/plane.js';
import { plantCamphors } from '../../engine/camphor.js';
import { rider } from '../../engine/rider.js';
import { lanternLamp, scooter, bike, photographer, shuttle, addLampPools, zLoop, setFade } from '../../engine/props.js';
import { walker } from '../../engine/people.js';
import osm from './osm.json';

export const GROUND_Y = 0.12;
export const X0 = -72, X1 = 92, Z0 = -56, Z1 = 54;           // 底座范围：西到东操场的跑道和一角球场，东到韵苑四栋的东头
export const ROAD = [-3.5, 3.5];                              // 启明路：双车道
export const WALK_W = [-7.5, -3.6], WALK_E = [3.6, 7.5];      // 两侧人行道（树池在中间）
export const TREE_X = 5.2;                                    // 法桐行到路中线的距离
export const TREE_DZ = 7;                                     // 株距
export const YUNYUAN_Z = 44.8, YUNYUAN_HW = 3.5;              // 韵苑路路口（路东）：OSM w1228689194 中线 z 44.8，宽 7 m
export const FENCE_X = -47.97;                                // 东操场东边界（OSM），沿它立铁栅栏
// 接到启明路两侧人行道上的小路和服务路（OSM）：[哪一侧, z, 半宽]。法桐只避开 |z - cz| < 2.2 的（树池在人行道中间，小路口两边照样种），
//   路东的电动车把每个路口都让出来（车停在人行道外沿，正好挡在小路进人行道的地方）
const CROSS = [[-1, 7.5, 1], [-1, -43.2, 1], [1, -44.5, 1], [1, 7.9, 2], [1, 18.0, 2], [1, 38.9, 1], [1, 49.9, 1]];
const TREE_CROSS = [[-1, 7.5], [-1, -43.2], [1, -44.2], [1, 7.9], [1, 18.0]];
export const TREE_Z = [];
for (let z = Z0 + 3; z < Z1 - 1; z += TREE_DZ) TREE_Z.push(z);

const feat = (id) => osm.features.find(f => f.id === id);

/* ---------- 平面几何小工具 ---------- */
// 多边形裁到底座矩形里（Sutherland–Hodgman）
function clipPoly(ring){
  const closed = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
  let pts = closed ? ring.slice(0, -1) : ring.slice();
  for (const [ax, v, s] of [[0, X0, 1], [0, X1, -1], [1, Z0, 1], [1, Z1, -1]]){
    const out = [];
    for (let i = 0; i < pts.length; i++){
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ina = (a[ax] - v) * s >= 0, inb = (b[ax] - v) * s >= 0;
      if (ina) out.push(a);
      if (ina !== inb){ const t = (v - a[ax]) / (b[ax] - a[ax]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    pts = out;
    if (!pts.length) break;
  }
  return pts;
}
// 平铺在地上的多边形（顶面朝上），y 是高度
function flatGeo(rings, y){
  const geos = [];
  for (const ring of rings){
    const p = clipPoly(ring);
    if (p.length < 3) continue;
    const g = new THREE.ShapeGeometry(new THREE.Shape(p.map(([x, z]) => new THREE.Vector2(x, -z))));
    g.rotateX(-Math.PI / 2); g.translate(0, y, 0); geos.push(g);
  }
  return geos;
}
// 折线铺成一条带子（路、小路），每段一个四边形；只保留底座里的部分
const inBox = (p) => p[0] >= X0 && p[0] <= X1 && p[1] >= Z0 && p[1] <= Z1;
function cutTo(p, q){   // p 在里、q 在外：沿 p→q 截到底座边上
  let lo = 0, hi = 1;
  for (let k = 0; k < 30; k++){ const m = (lo + hi) / 2; inBox([p[0] + (q[0] - p[0]) * m, p[1] + (q[1] - p[1]) * m]) ? (lo = m) : (hi = m); }
  return [p[0] + (q[0] - p[0]) * lo, p[1] + (q[1] - p[1]) * lo];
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
      // 两头各往外延长半个路宽，拐角处不留缺口；整块再裁到底座里（截到底座边上的那头、斜着穿出边界的带子都不会伸到底座外面悬空）
      const ux = dx / L, uz = dz / L, e = w / 2, nx = -uz * e, nz = ux * e;
      const a2 = [a[0] - ux * e * (i ? 1 : 0), a[1] - uz * e * (i ? 1 : 0)], b2 = [b[0] + ux * e, b[1] + uz * e];
      const q = clipPoly([[a2[0] + nx, a2[1] + nz], [b2[0] + nx, b2[1] + nz], [b2[0] - nx, b2[1] - nz], [a2[0] - nx, a2[1] - nz]]);
      if (q.length < 3) continue;
      // 凸多边形扇形三角化，三角形统一朝上（俯视逆时针）
      let area = 0;
      for (let j = 0; j < q.length; j++){ const p0 = q[j], p1 = q[(j + 1) % q.length]; area += p0[0] * p1[1] - p1[0] * p0[1]; }
      const n = pos.length / 3;
      for (const [x, z] of q) pos.push(x, y, z);
      for (let j = 1; j + 1 < q.length; j++) area < 0 ? idx.push(n, n + j, n + j + 1) : idx.push(n, n + j + 1, n + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  // 带子可能是逆时针也可能是顺时针，法线统一朝上
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}
function addFlat(app, geos, mat){
  for (const g of geos) app.world.add(mesh(g, mat, false, true));
}
function inPoly(x, z, ring){
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++){
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function segDist(x, z, a, b){
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
  const t = THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / L2, 0, 1);
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
// 一块铺装：x 范围、z 范围、顶面高度
function slab(app, mat, [x0, x1], [z0, z1], top, h = 0.3){
  const m = mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), mat, false, true);
  m.position.set((x0 + x1) / 2, top - h / 2, (z0 + z1) / 2); app.world.add(m); return m;
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S } = tmp;
  const LEN = Z1 - Z0;
  // 自由视角里的实心小物件（树干、路灯、停着的车、拍照的人）：盒顶能站（top 缺省为真）。
  // 只挡不站（top: false）的话，从上面按 Q 降下来会沉进盒子里：圆心在盒子里时要推出 0.6 m 以上才出得去，引擎算「走不过去」，
  // 人就卡在树干里、电动车堆里（眼睛在 0.62 m，四面都走不动，只能再飞上去）。能站时落在盒顶上，走下来眼高缓动回到地面。
  // 盒顶至少比人行道高 1.19 m（盒顶 + 0.5 = 1.81，比人眼 1.72 高），走路时迈不上去，只会被挡住；
  // 又比 1.2 m 低一点：从车顶上走下来算「迈下台阶」，眼高缓动落回地面，不会悬在半空（引擎台阶差 ≥ 1.2 m 时不缓动）
  const solid = (o) => addCollider(app, { ...o, y1: Math.max(o.y1, GROUND_Y + 1.19) });

  /* ---------- 底座和草地 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, LEN + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -1.85, (Z0 + Z1) / 2); world.add(base);
  const lawnMat = toon('#8fca68');
  slab(app, lawnMat, [X0, X1], [Z0, Z1], 0, 0.5);

  /* ---------- OSM 的真实地块 ---------- */
  const PAVE = C('#cfc8b9'), HARD = C('#bdb7aa'), TRACK = C('#b9574a'), FIELD = C('#6fae55'), COURT = C('#4f8a78'), SNOWG = C('#eef2f5'), LEAFG = C('#c9a15a');
  const plazaMat = toon('#cfc8b9'), courtMat = toon('#bdb7aa'), trackMat = toon('#b9574a'), fieldMat = toon('#6fae55'), courtTopMat = toon('#4f8a78');
  // 韵苑宿舍区的地面（铺装）、篮球场所在的整块硬地、里面的四块球场
  addFlat(app, flatGeo(feat('w98832173').rings, 0.015), plazaMat);
  addFlat(app, flatGeo(feat('w98867870').rings, 0.02), courtMat);
  for (const id of ['w1528957947', 'w1528957948', 'w1528957950', 'w1528957951']) addFlat(app, flatGeo(feat(id).rings, 0.03), courtTopMat);
  // 东操场：外圈红色跑道（含田赛区），里面是足球场草地
  addFlat(app, flatGeo([feat('r13708564').rings[0]], 0.03), trackMat);
  addFlat(app, flatGeo([feat('w1023821177').rings[0]], 0.04), fieldMat);
  // 跑道分道线：东直道（x 约 -49 到 -58.7）上画几条白线
  const laneMat = toon('#f2eee6');
  for (let k = 1; k < 8; k++){ const x = -49.4 - k * 1.2; slab(app, laneMat, [x - 0.04, x + 0.04], [Z0, Z1], 0.036, 0.01); }

  // 路和小路：韵苑路、两边人行道、林间小路、横穿绿化带的小路、东操场外的小路（启明路本身下面单独做）
  const pathMat = toon('#d6cfbf'), asphMat = toon('#66686c');
  const W = { unclassified: 7, residential: 6, service: 4, footway: 2, path: 1.6, cycleway: 2.5, pedestrian: 4 };
  const roadLines = {}, footLines = [];
  for (const f of osm.features){
    if (f.kind !== 'road' || f.id === 'w98831423') continue;
    const w = W[f.highway] || 2;
    if (w >= 4) (roadLines[w] ||= []).push(...f.rings); else footLines.push(...f.rings);
  }
  for (const [w, lines] of Object.entries(roadLines)) world.add(mesh(ribbonGeo(lines, +w, +w >= 6 ? 0.072 : 0.065), +w >= 6 ? asphMat : pathMat, false, true));
  world.add(mesh(ribbonGeo(footLines, 2, 0.06), pathMat, false, true));

  /* ---------- 启明路：双车道、黄色中线、两侧带树池的人行道 ---------- */
  const paveMat = toon('#cfc8b9'), roadMat = toon('#66686c'), curbMat = toon('#e4e0d8'), pitMat = toon('#6a5a48');
  const lineMat = toon('#f2f0ea'), yellowMat = toon('#e8b830');
  for (const m of [roadMat, paveMat, asphMat, pathMat, plazaMat]) addLampPools(m, { radius: 3.0 });
  slab(app, paveMat, WALK_W, [Z0, Z1], GROUND_Y);
  const YS = YUNYUAN_Z - YUNYUAN_HW, YN = YUNYUAN_Z + YUNYUAN_HW;   // 路口南北两边
  slab(app, paveMat, WALK_E, [Z0, YS], GROUND_Y);
  slab(app, paveMat, WALK_E, [YN, Z1], GROUND_Y);
  slab(app, roadMat, ROAD, [Z0, Z1], 0.08);
  slab(app, roadMat, [ROAD[1], WALK_E[1] + 0.6], [YS, YN], 0.078);   // 韵苑路路口
  // 路缘石和白色边线：路东的在韵苑路路口断开
  for (const [x, zs] of [[ROAD[0], [[Z0, Z1]]], [ROAD[1], [[Z0, YS], [YN, Z1]]]]){
    for (const zz of zs){
      slab(app, curbMat, [x - 0.12, x + 0.12], zz, 0.17);
      const lx = x - Math.sign(x) * 0.3;
      slab(app, lineMat, [lx - 0.07, lx + 0.07], zz, 0.085, 0.01);
    }
  }
  slab(app, yellowMat, [-0.08, 0.08], [Z0, Z1], 0.085, 0.01);
  // 脚下的地面高度：路面 0.08，韵苑路路口 0.078，人行道 0.12
  const groundAt = (x, z) => Math.abs(x) < ROAD[1] ? 0.08 : (x > 0 && Math.abs(z - YUNYUAN_Z) < YUNYUAN_HW ? 0.078 : GROUND_Y);

  const ASPH = C('#66686c'), ASPH_SNOW = C('#dfe5ea');
  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    fieldMat.color.copy(FIELD).lerp(SNOWG, cur.snow * 0.85);
    trackMat.color.copy(TRACK).lerp(SNOWG, cur.snow * 0.7);
    courtMat.color.copy(HARD).lerp(SNOWG, cur.snow * 0.75);
    courtTopMat.color.copy(COURT).lerp(SNOWG, cur.snow * 0.7);
    plazaMat.color.copy(PAVE).lerp(SNOWG, cur.snow * 0.8);
    pathMat.color.copy(PAVE).multiplyScalar(1.03).lerp(SNOWG, cur.snow * 0.8);
    paveMat.color.copy(PAVE).lerp(LEAFG, cur.carpet * 0.15).lerp(SNOWG, cur.snow * 0.8);
    roadMat.color.copy(ASPH).lerp(ASPH_SNOW, cur.snow * 0.55);
    asphMat.color.copy(roadMat.color);
  });

  /* ---------- 东操场东侧的绿色铁栅栏（立在 OSM 边界上，高 2.4 m，按实拍补） ---------- */
  {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'); g.strokeStyle = '#2f6b45'; g.lineWidth = 5;
    for (let i = 0; i <= 64; i += 32){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 64); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(64, i); g.stroke(); }
    const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(LEN / 0.3, 2.4 / 0.3); tex.colorSpace = THREE.SRGBColorSpace;
    const net = mesh(new THREE.PlaneGeometry(LEN, 2.4), toon(0xffffff, { map: tex, alphaTest: 0.5, side: THREE.DoubleSide }), true, false);
    net.rotation.y = Math.PI / 2; net.position.set(FENCE_X, 1.2, (Z0 + Z1) / 2); world.add(net);
    const postGeo = new THREE.BoxGeometry(0.08, 2.5, 0.08); postGeo.translate(0, 1.25, 0);
    const posts = [];
    for (let z = Z0 + 0.5; z < Z1; z += 2.5) posts.push(z);
    const postI = new THREE.InstancedMesh(postGeo, toon('#2f6b45'), posts.length);
    posts.forEach((z, i) => { M.compose(P.set(FENCE_X, 0, z), Q.identity(), S.set(1, 1, 1)); postI.setMatrixAt(i, M); });
    postI.castShadow = true; world.add(postI);
    slab(app, toon('#2f6b45'), [FENCE_X - 0.04, FENCE_X + 0.04], [Z0, Z1], 2.46, 0.08);
    addCollider(app, { x: FENCE_X, z: (Z0 + Z1) / 2, hx: 0.05, hz: LEN / 2, y1: 2.5, top: false });   // 自由视角穿不过栅栏
  }

  /* ---------- 楼：韵苑四栋（OSM 轮廓约 76 m × 14 m，6 层），长边东西向，正面朝南 ---------- */
  {
    const r = feat('w103487623').rings[0];
    const xs = r.map(p => p[0]), zs = r.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const n0 = app.colliders ? app.colliders.length : 0;
    building(app, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, len: x1 - x0, depth: z1 - z0, floors: 6, face: -1, wall: '#efeee9', seed: 401, rotY: Math.PI / 2, back: true });
    // 自由视角：building() 把南北两面挑出的阳台、空调包成一层只挡不站的外壳（二楼起，外伸 1.25 m）。人站在外壳底下按 E 升起来时，
    // 引擎只退回水平位移、竖直照样升，会钻进外壳里四面都走不出去；从楼顶上方按 Q 降进外壳也一样。
    // 这里在外壳同样的平面范围里从地面立一个能站的盒子，顶和外壳顶齐平：地面上走到离墙 1.25 m 就被挡住，钻不到阳台底下，
    // 也就不会从下面升进去；从上面降下来落在外壳顶上，不会沉进去
    const shell = app.colliders.slice(n0).find(o => o.top === false && o.hx > 5);
    if (shell) app.colliders.push({ ...shell, y0: -Infinity, top: true });
  }

  /* ---------- 法桐：启明路两边一对对种（株距 7 m 按实拍估）；路口和小路口不种 ---------- */
  const trees = [], pits = [];
  TREE_Z.forEach((z, i) => {
    for (const s of [-1, 1]){
      if (s > 0 && Math.abs(z - YUNYUAN_Z) < 5.5) continue;
      if (TREE_CROSS.some(([cs, cz]) => cs === s && Math.abs(z - cz) < 2.2)) continue;
      const t = { x: s * (TREE_X + rr(-0.12, 0.12)), y: GROUND_Y, z: z + rr(-0.35, 0.35), h: rr(16, 19), side: s,
        r: rr(5.6, 6.4), rz: rr(4.8, 5.4), reach: rr(2.2, 2.7), clipX: 1.9, seed: 500 + i * 17 + (s > 0 ? 7 : 0) };
      trees.push(t); pits.push([t.x, t.z]);
    }
  });
  // 路东 z≈10、17 两棵正好落在 7.9 和 18 两个服务路口上不种，两口中间补一棵，免得树行断出 21 m 的空档
  // （参数写死、不取全局随机数，后面的布局不跟着变；离两个路口的边各 ≥1.7 m）
  { const t = { x: TREE_X + 0.04, y: GROUND_Y, z: 13.5, h: 17.4, side: 1, r: 6.0, rz: 5.1, reach: 2.45, clipX: 1.9, seed: 693 };
    trees.push(t); pits.push([t.x, t.z]); }
  const wood = plantPlanes(app, trees);
  // 自由视角：树干的碰撞盒。分叉处（约 3–4 m）往上还有几根近乎竖直的主枝一直长到 6–8 m，盒顶只到分叉的话，
  // 降落在盒顶上时镜头会在主枝里面，在 4–7 m 高度平飞也会穿过去。所以盒顶取「人站上盒顶时身子会碰到的那一圈（离树干中心
  // 0.4 + 0.4 + 0.15 m 以内）里木头的最高点」：落下来眼睛在所有枝干之上，平飞时被挡住
  const reachW = 0.95;
  for (const t of trees){
    let top = GROUND_Y + 4;
    for (const s of (wood && wood.segs) || []){
      if (Math.abs(s.p.x - t.x) > 12 || Math.abs(s.p.z - t.z) > 12) continue;
      for (let u = 0; u <= 1.0001; u += 0.05){
        const L = s.len * u, x = s.p.x + s.dir.x * L, z = s.p.z + s.dir.z * L, y = s.p.y + s.dir.y * L + s.r;
        if (y > top && Math.abs(x - t.x) < reachW + s.r && Math.abs(z - t.z) < reachW + s.r) top = y;
      }
    }
    solid({ x: t.x, z: t.z, hx: 0.4, hz: 0.4, y1: top });
  }
  const pitI = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.04, 1.5), pitMat, pits.length);
  pits.forEach(([x, z], i) => { M.compose(P.set(x, GROUND_Y + 0.005, z), Q.identity(), S.set(1, 1, 1)); pitI.setMatrixAt(i, M); });
  pitI.receiveShadow = true; world.add(pitI);

  // 路面落叶（局部随机数，不影响别的布局）：人行道和路边厚，路中间被车压过的地方薄
  const lr = mulberry32(88), lrr = (a, b) => a + (b - a) * lr(), lg = () => { let u = 0, v = 0; while (!u) u = lr(); while (!v) v = lr(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const fallen = [];
  for (let i = 0; i < 2600; i++){
    const u = lr(), s = lr() < 0.5 ? -1 : 1;
    let x;
    if (u < 0.5) x = s * (TREE_X + lg() * 1.1);
    else if (u < 0.8) x = s * (ROAD[1] - 0.2 - Math.abs(lg()) * 0.9);
    else x = lrr(ROAD[0] + 0.2, ROAD[1] - 0.2);
    const z = lrr(Z0 + 0.5, Z1 - 0.5);
    const onRoad = x > ROAD[0] && x < ROAD[1];
    if (!onRoad && Math.abs(x) > WALK_E[1]) continue;
    if (!onRoad && x > 0 && Math.abs(z - YUNYUAN_Z) < YUNYUAN_HW) continue;
    fallen.push({ x, y: (onRoad ? 0.08 : GROUND_Y) + 0.004 + lr() * 0.004, z });
  }
  const carpet = planeLeafCarpet(app, fallen);
  addLampPools(carpet.material, { radius: 3.0 });
  // 飘落的法桐叶（秋冬）和飞絮（春）：从两排树冠里落下，路中间上空的天缝里少一些
  planeLeafFall(app, (d, fresh) => {
    const side = R() < 0.5 ? -1 : 1;
    d.p.set(side * (1.2 + Math.abs(gauss()) * 4.5), fresh ? rr(0.3, 15) : rr(9, 15), rr(Z0 + 2, Z1 - 2));
  });

  /* ---------- 路西绿化带南半的树林（OSM 标的 forest，树种按实拍推测是香樟），北半草地和路东草地上零星几棵 ---------- */
  const forest = feat('w1528957940').rings[0];
  const foot = feat('w1483567165').rings[0];
  const nearFoot = (x, z) => foot.some((p, i) => i && segDist(x, z, foot[i - 1], p) < 2.8);
  const cams = [];
  const cr = mulberry32(19), crr = (a, b) => a + (b - a) * cr();
  for (let z = 12; z < Z1 - 1; z += 7.5) for (let x = -35; x < -9; x += 7.5){
    const px = x + crr(-1.8, 1.8), pz = z + crr(-2, 2);
    if (!inPoly(px, pz, forest) || px > -10.5 || nearFoot(px, pz)) continue;
    cams.push({ x: px, y: 0, z: pz, h: crr(10, 13), r: crr(3.6, 4.6), seed: 700 + cams.length });
  }
  for (const [x, z] of [[-30, -20], [-24, -36], [-33, -50], [17, -30], [20, -12]]) cams.push({ x: x + crr(-1, 1), y: 0, z: z + crr(-1, 1), h: crr(9, 11), r: crr(3.4, 4.2), seed: 760 + cams.length });
  plantCamphors(app, cams);
  for (const t of cams) solid({ x: t.x, z: t.z, hx: 0.4, hz: 0.4, y1: 3 });

  /* ---------- 路灯、树下的电动车和单车（按实拍补） ---------- */
  // 路东 10、路西 19 两盏避开 02 机位的视线：原来放在 13、23 时，从 02 看过去灯头正好藏在 24、31 那两棵法桐分叉处往路中间伸的
  // 主枝后面，夜里只剩一圈光晕浮在树干边上
  const LAMP_E = [-50, -29, -8, 10, 34], LAMP_W = [-40, -19, 2, 19, 47];
  const lamps = [...LAMP_E.map(z => [WALK_E[1] - 0.35, z, -1.6]), ...LAMP_W.map(z => [WALK_W[0] + 0.35, z, 1.6])];
  for (const [x, z, o] of lamps){
    lanternLamp(app, x, z, { lightOffset: [o, 0] });
    solid({ x, z, hx: 0.25, hz: 0.25, y1: 4.4 });
  }
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#f08a24', '#3a3f4a'];
  let k = 0;
  const vbox = new THREE.Box3();
  for (let z = Z0 + 1.5; z < Z1 - 1; z += rr(0.8, 1.0)){   // 间距 ≥ 0.8 m：车把宽 0.58，车身各转 ±0.2 时车把才不会互相插进去
    // 车横着停，占 z 约 ±0.55：让开树池、路灯、韵苑路路口和每个小路口
    if (pits.some(([px, pz]) => px > 0 && Math.abs(pz - z) < 1.2)) continue;
    if (LAMP_E.some(lz => Math.abs(lz - z) < 0.7)) continue;
    if (Math.abs(z - YUNYUAN_Z) < YUNYUAN_HW + 0.6) continue;
    if (CROSS.some(([cs, cz, hw]) => cs > 0 && Math.abs(z - cz) < hw + 0.6)) continue;
    if (R() < 0.2){ z += rr(0.8, 2.5); continue; }
    const isBike = R() < 0.2;
    const v = isBike ? bike(['#2f2f2f', '#f2c230', '#3f7cc8'][k % 3], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(rr(6.4, 6.8), GROUND_Y, z);
    v.rotation.y = -Math.PI / 2 + rr(-0.2, 0.2);
    world.add(v); k++;
    // 碰撞盒跟着车转（车身坐标里的包围盒），不用转过以后的轴对齐包围盒（那样四角各多出一块），盒顶就是车顶
    const ry = v.rotation.y;
    v.rotation.y = 0; v.updateMatrixWorld(true); vbox.setFromObject(v); v.rotation.y = ry;
    solid({ x: v.position.x, z: v.position.z, rotY: ry, lx: (vbox.min.x + vbox.max.x) / 2 - v.position.x, lz: (vbox.min.z + vbox.max.z) / 2 - v.position.z,
      hx: (vbox.max.x - vbox.min.x) / 2, hz: (vbox.max.z - vbox.min.z) / 2, y1: vbox.max.y });
  }

  /* ---------- 人：骑车的、走路的、树下拍照的 ---------- */
  // 拍照的两个人都在法桐线上、两个树池中间：不挡行人走的那条带，离树干、电动车都有空
  const ph1 = photographer(app, '#2c2c30', '#3b3f4a', -5.2, -14.5, 0.6, 'stand');
  const ph2 = photographer(app, '#e9e2d4', '#2f3340', 5.0, 27.8, -2.6, 'crouch');
  for (const p of [ph1, ph2]){ p.updateMatrixWorld(true); solid({ x: p.position.x, z: p.position.z, hx: 0.3, hz: 0.3, y1: vbox.setFromObject(p).max.y }); }
  // 分道走，谁也不穿过谁：
  //   路东半幅（往北，-z）：两个骑车人贴着路缘骑（x 2.9），车速一样，永远追不上；漫游镜头在他们左边（x≈1.2），只会被从旁边超过
  //   路西半幅（往南，+z）：电瓶车靠路缘开（x -2.0，车身 -2.88 到 -1.12），两个骑车人也贴路缘（x -2.9），和电瓶车同速，
  //     一个在车前 11 m、一个在车后 27 m，永远追不上、不会并排。车身离路中线 1.1 m：01 机位（x 0.3，眼高 1.5）仰拍时
  //     车顶（2.36 m）在 13mm 画面的视角之外，02 机位（x 0）车擦身过去时也早出了画面，不会在淡出区里变半透明
  //   行人：路东走路缘和树池之间那条 0.7 m 宽的人行带（x 3.98），路西走树池和路灯之间的外侧（x -6.5）；同一条带上同向同速
  const RIDE_Y = 0.08;   // 路面高度（自行车车轮最低点就在车身 y = 0）
  const riders = [
    { g: rider(app, '#e9eef5', '#2f3542', '#f2c230'), x: 2.9, z: 20, dir: -1, speed: 3.8, ph: 0 },
    { g: rider(app, '#f2d4dc', '#3b4a6b', '#3f7cc8'), x: 2.9, z: -40, dir: -1, speed: 3.8, ph: 2.1 },
    { g: rider(app, '#c94f45', '#2b2b30', '#2f2f2f'), x: -2.9, z: -30, dir: 1, speed: 3.5, ph: 4.0 },
    { g: rider(app, '#2f5d8c', '#2b2b30', '#f2c230'), x: -2.9, z: 8, dir: 1, speed: 3.5, ph: 5.3 },
  ];
  const walkers = [
    { w: walker(app, { seed: 31, coat: '#c9b79a', pants: '#3b4a6b', phase: 0.3 }), x: 3.98, z: -20, dir: 1, speed: 0.9 },
    { w: walker(app, { seed: 32, coat: '#f2c230', pants: '#2b2b30', bag: 'backpack', phase: 1.9 }), x: 3.98, z: 33.5, dir: 1, speed: 0.9 },
    { w: walker(app, { seed: 33, coat: '#e9e4da', pants: '#5a4a3a', phase: 1.1 }), x: -6.5, z: 30, dir: -1, speed: 0.85 },
    { w: walker(app, { seed: 34, coat: '#2f5d8c', pants: '#2f3542', bag: 'backpack', phase: 2.6 }), x: -6.5, z: -23.5, dir: -1, speed: 0.85 },
  ];
  const car = shuttle(app);   // 引擎的电瓶车自带握方向盘的司机（前排左座）
  car.position.set(-2.0, 0.08, 0);
  const CAR_V = 3.5;   // 和路西骑车的人同速
  // 起点在 01 机位（z -7.5）南边、往南开：02 和漫游开场时车在前方 35–50 m 的隧道里
  let carZ = -3;
  // 人和车走到底座南北两头 3 m 里淡出（透明度，不缩放），淡完从另一头淡入
  const loop = zLoop(Z0 + 2, Z1 - 1);
  app.onUpdate((dt, T) => {
    carZ = loop.wrap(carZ + dt * CAR_V);
    car.position.z = carZ; car.rotation.y = 0; setFade(car, loop.alpha(carZ));
    for (const w of riders){
      w.z = loop.wrap(w.z + w.dir * w.speed * dt);
      w.g.position.set(w.x, RIDE_Y, w.z); w.g.rotation.y = w.dir > 0 ? 0 : Math.PI; setFade(w.g, loop.alpha(w.z));
      // 蹬车：车轮半径 0.34 m，齿比约 2.5，曲柄角速度 = 车速 / 0.34 / 2.5
      w.g.pedal(T * w.speed / 0.85 + w.ph);
    }
    for (const w of walkers){
      w.z = loop.wrap(w.z + w.dir * w.speed * dt);
      const g = w.w.group;
      g.position.set(w.x, groundAt(w.x, w.z), w.z); g.rotation.y = w.dir > 0 ? 0 : Math.PI;
      setFade(g, loop.alpha(w.z));
      w.w.step(dt, w.speed);
    }
  });
}

// 引擎飘落物的出生区域：引擎的飘叶是银杏叶形、花瓣是粉色，这个场景用 planeLeafFall 的法桐叶和飞絮代替，
// 引擎的叶子和花瓣都藏到底座下面（不显示）；雪和萤火虫照常
export const particles = {
  leaf(d){ d.p.set(0, -6, 0); d.v = 0; },
  petal(d){ d.p.set(0, -6, 0); d.v = 0; },
  snow(d, fresh){ d.p.set(rr(-40, 40), fresh ? rr(0, 24) : rr(20, 26), rr(Z0 + 1, Z1 - 1)); d.v = rr(0.8, 1.4); },
  firefly(d){ d.home.set(rr(-36, -10), rr(0.5, 2.8), rr(10, 52)); d.p.copy(d.home); },
};
