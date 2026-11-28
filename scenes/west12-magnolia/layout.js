// 西十二玉兰布局：楼、路、绿地照 OpenStreetMap 摆（osm.json，tools/osm_extract.py 按 scene.json 的 geo 裁出）
// 场景原点是在地图上标定的那一点（楼南边那条路上），rot = 83.2°：场景 -z 指向东偏北 7°，顺着路往紫菘路方向；+x 朝南，-x 朝北
// 真实布局（从北到南，即 -x 到 +x）：
//   西十二楼（OSM 轮廓约 175 × 65 m，中间一个大天井，东西两头各有一个朝外开口的凹院，南立面正中凸出 5 m）
//   → 楼前铺装（约 5.7 m）→ 楼前绿地（OSM，宽约 8.7 m，从楼东头到凸出部分为止，约 61 m 长；玉兰就种在这条绿地上）
//   → 路（OSM 两块绿地之间的路面宽约 13.4 m）→ 路南大片草地（OSM）
//   楼东头外面绿地变宽成一片小园子，再往东（场景外 20 m）是紫菘路；楼东北角的铺装上有老子像（OSM）
// OSM 没有、按实拍和常识补的（见 README 和回报）：
//   路的横断面：绿地边上的绿篱（1.1 m，在 OSM 绿地里）→ 电动车停车带 2.4 m → 沥青路 7.6 m → 人行道 3.4 m（一排香樟）
//   玉兰行（11 棵，二乔和白玉兰混种，株距 5.4 m）、香樟、路灯、长椅、车、人；楼 5 层（层高 3.9 m）、正门位置、楼梯间、
//   东段中间穿过绿地的小路和侧门、天井里的草地和树、楼西段门前的草地
// 楼和绿地的边都比场景 z 轴斜 1.4–1.7°（标定的朝向顺着路），路和树行都按绿地东沿的斜率摆，不是直接顺着 z
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp } from '../../engine/ctx.js';
import { state, cur } from '../../engine/season.js';
import { footprintBuilding } from '../../engine/footprint.js';
import { addCollider } from '../../engine/building.js';
import { plantMagnolias, petalCarpet } from '../../engine/magnolia.js';
import { plantCamphors } from '../../engine/camphor.js';
import { lanternLamp, bench, bike, scooter, photographer, person, shuttle, addLampPools, walker, zLoop, setFade } from '../../engine/props.js';
import { staticBatch } from '../../engine/batch.js';
import OSM from './osm.json';

export const GROUND_Y = 0.12;
export const X0 = -86, X1 = 30, Z0 = -66, Z1 = 136;          // 底座范围：北到楼后 9 m，南到路南草地，东到楼东头的园子，西到楼西头
const feat = (id) => OSM.features.find(f => f.id === id);
export const BLDG = feat('r13699933').rings;                 // 西十二楼：外轮廓 + 天井
const STRIP = feat('w104635022').rings[0];                   // 楼前绿地（玉兰），东头变宽成小园子
const LAWN_S = feat('w1035574506').rings[0];                 // 路南大片草地
const NORTH = ['w110400075', 'w1013143296'];                 // 楼北边的两块绿地（只露出一条边）

// 街道横断面坐标：off 从楼前绿地东沿（OSM）量起，往路那边为正。绿地东沿是 x = -3.67 + 0.0293 z
const K = 0.0293, E0 = -3.67;
export const sx = (off, z) => E0 + K * z + off;
export const stripW = (z) => -12.33 + 0.0282 * z;            // 楼前绿地西沿（OSM）
export const HEDGE = [-1.1, 0], PARK = [0, 2.4], ROAD = [2.4, 10.0], WALK = [10.0, 13.4];
export const MAG_OFF = -4.9, CAM_OFF = 11.7, LAMP_OFF = 10.45;
export const STRIP_Z = [-47.5, 12.8];                        // 楼前绿地（玉兰段）的 z 范围
export const PATH_Z = -20.3;                                 // 侧门前穿过绿地的小路
export const ENTRY = [-11.5, 41];                            // 正门（南立面凸出部分的正中）
export const STRIP_END = 13.0;                               // OSM 绿地北头（(-11.96, 13.09)→(-3.28, 13.29)），再往北是正门前的铺装
export const MAG_Z = Array.from({ length: 11 }, (_, i) => -44.6 + i * 5.4);

// 树、灯的位置（局部随机数，spots.js 也按它摆机位）
export const PLAN = (() => {
  const rnd = mulberry32(1212), r = (a, b) => a + (b - a) * rnd();
  const mags = MAG_Z.map((z0, i) => {
    const z = z0 + r(-0.4, 0.4);
    return { x: sx(MAG_OFF, z) + r(-0.4, 0.4), y: 0.16, z, h: r(8.4, 9.8), r: r(3.8, 4.5), kind: i % 3 === 1 ? 'white' : 'pink', seed: 900 + i * 37, lean: [0.7, 0] };
  });
  const cams = [];   // 横向只抖 ±0.15 m：人行道外侧要留一条走人的道（off 12.8），树干外沿不过 12.3
  for (let z = Z0 + 4; z < Z1 - 2; z += 9.7){ const zz = z + r(-0.8, 0.8); cams.push({ x: sx(CAM_OFF, zz) + r(-0.3, 0.3) * 0.5, y: GROUND_Y, z: zz, h: r(12, 14), r: r(4.6, 5.4), lean: [-1.4, 0] }); }
  // 楼东头园子里和天井里的树（推测）
  const more = [[-25, -57, 11, 4.4], [-13, -61, 10, 4.0], [-30, -52.5, 9, 3.6], [-50, 30, 9, 3.6], [-38, 30, 9.5, 3.8], [-50, 54, 9.5, 3.8], [-38, 54, 9, 3.6]]
    .map(([x, z, h, rr0], i) => ({ x, y: 0.16, z, h, r: rr0, seed: 70 + i }));
  const lamps = [];
  for (let k = 0; k < 16; k++){ const z = -59 + k * 12.9; lamps.push([sx(LAMP_OFF, z), z]); }
  return { mags, cams, more, lamps };
})();

/* ---------- 平面几何 ---------- */
// 多边形裁到底座矩形里（Sutherland–Hodgman）
function clipPoly(ring){
  let pts = ring.slice();
  if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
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
// 平地上的一块棱柱（铺装、草地、路面）：顶面在 top，厚 h；轮廓先裁到底座里
function prism(app, ring, mat, top, h = 0.3, clip = true){
  const p = clip ? clipPoly(ring) : ring;
  if (p.length < 3) return null;
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(p.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); g.translate(0, top - h, 0);
  const m = mesh(g, mat, false, true); app.world.add(m); return m;
}
// 顺着街道的一条：横断面 off0–off1，z0–z1
const band = (off0, off1, z0, z1) => [[sx(off0, z0), z0], [sx(off1, z0), z0], [sx(off1, z1), z1], [sx(off0, z1), z1]];
// 顺着街道的长方块（绿篱）
function streetBox(app, mat, off0, off1, z0, z1, y0, y1, cast = true){
  const g = new THREE.BoxGeometry(off1 - off0, y1 - y0, z1 - z0);
  g.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, 0, 0, K, 0));
  const m = mesh(g, mat, cast, true);
  const zc = (z0 + z1) / 2; m.position.set(sx((off0 + off1) / 2, zc), (y0 + y1) / 2, zc);
  app.world.add(m); return m;
}

// 顺着街道的竖直碰撞盒（自由视角）：横断面 off0–off1、z0–z1，盒子转到街道方向（局部 z 沿 (K, 1)）
const ROT_K = Math.atan(K), COS_K = Math.cos(ROT_K);
function streetCollider(app, off0, off1, z0, z1, y1, top = false){
  const zc = (z0 + z1) / 2;
  return addCollider(app, { x: sx((off0 + off1) / 2, zc), z: zc, rotY: ROT_K, hx: (off1 - off0) / 2 * COS_K, hz: (z1 - z0) / 2 / COS_K, y1, top });
}
// 正门、侧门门口的三级台阶（footprint.js 的 emitEntrance 画的：第 k 级宽 w-0.4-0.3k，顶面 0.42-0.12k，伸出墙 d+0.2+0.45k）
// 登记成能站的地表，自由视角走上台阶、站到雨棚下时眼高跟着台阶走。后登记的优先，所以从最外一级（最低）往里登记
function entranceSteps(app, edges, list){
  for (const en of list){
    let e = null, bd = Infinity;   // 离门口最近的外墙（和 footprint.js 的 nearestFace 一样）
    for (const f of edges){
      if (!f.outer) continue;
      const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1];
      const t = THREE.MathUtils.clamp(((en.at[0] - f.a[0]) * dx + (en.at[1] - f.a[1]) * dz) / (f.len * f.len), 0, 1);
      const d = Math.hypot(en.at[0] - f.a[0] - dx * t, en.at[1] - f.a[1] - dz * t);
      if (d < bd){ bd = d; e = f; }
    }
    const [nx, nz] = e.n, [mx, mz] = e.mid;
    const u0 = (en.at[0] - mx) * nz - (en.at[1] - mz) * nx;
    for (let k = 2; k >= 0; k--){
      const hw = (en.w - 0.4 - k * 0.3) / 2, out = en.depth + 0.2 + k * 0.45;
      // 外接框：台阶四个角
      const cs = [[-hw, 0], [hw, 0], [-hw, out], [hw, out]].map(([u, n]) => [mx + nz * (u0 + u) + nx * n, mz - nx * (u0 + u) + nz * n]);
      const box = [Math.min(...cs.map(c => c[0])), Math.max(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1])), Math.max(...cs.map(c => c[1]))];
      app.addSurface({ name: `entrance-step-${k}`, y: 0.42 - k * 0.12, walk: true, box, inside: (x, z) => {
        const dx = x - mx, dz = z - mz, u = dx * nz - dz * nx - u0, n = dx * nx + dz * nz;
        return n >= 0 && n <= out && u >= -hw && u <= hw;
      } });
    }
  }
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S } = tmp;

  /* ---------- 底座、铺装、路 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, Z1 - Z0 + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -1.85, (Z0 + Z1) / 2); world.add(base);
  const PAVE = C('#d9d2c4'), PAVE_SNOW = C('#eef2f5'), ASPH = C('#6a6c70'), ASPH_SNOW = C('#dfe5ea');
  const paveMat = toon('#d9d2c4'), parkMat = toon('#c9c2b4'), roadMat = toon('#6a6c70'), curbMat = toon('#e4e0d8'), lawnMat = toon('#8fca68');
  for (const m of [roadMat, parkMat, paveMat]) addLampPools(m);
  // 路北、路南两块铺装，中间是沥青路（比两边低 4 cm）
  prism(app, [[X0, Z0], [sx(ROAD[0], Z0), Z0], [sx(ROAD[0], Z1), Z1], [X0, Z1]], paveMat, GROUND_Y, 0.4);
  prism(app, [[sx(ROAD[1], Z0), Z0], [X1, Z0], [X1, Z1], [sx(ROAD[1], Z1), Z1]], paveMat, GROUND_Y, 0.4);
  prism(app, band(ROAD[0], ROAD[1], Z0, Z1), roadMat, 0.08, 0.36);
  for (const o of ROAD) streetBox(app, curbMat, o - 0.12, o + 0.12, Z0, Z1, 0.02, 0.17, false);
  // 停车带（正门前一段不停车）
  for (const [z0, z1] of [[Z0, 30], [52, Z1]]) prism(app, band(PARK[0], PARK[1] - 0.12, z0, z1), parkMat, GROUND_Y + 0.006, 0.1);
  // 路面标线：两侧白实线、中间白虚线（三十几段合成一个网格）
  const lineMat = toon('#f2f0ea'), lines = [];
  for (const o of [ROAD[0] + 0.45, ROAD[1] - 0.45]) lines.push(prism(app, band(o - 0.08, o + 0.08, Z0, Z1), lineMat, 0.086, 0.02));
  const mid = (ROAD[0] + ROAD[1]) / 2;
  for (let z = Z0 + 1; z < Z1 - 3; z += 6) lines.push(prism(app, band(mid - 0.08, mid + 0.08, z, z + 2.5), lineMat, 0.086, 0.02));
  staticBatch(world, lines);

  /* ---------- 草地：OSM 的绿地 + 推测的几块 ---------- */
  const lawns = [];
  lawns.push(prism(app, STRIP, lawnMat, 0.16, 0.3));
  lawns.push(prism(app, LAWN_S, lawnMat, 0.16, 0.3));
  for (const id of NORTH) lawns.push(prism(app, feat(id).rings[0], lawnMat, 0.16, 0.3));
  // 推测：楼西段门前也有一条绿地（OSM 没画），宽度和玉兰那条一样
  lawns.push(prism(app, [[stripW(70), 70], [sx(0, 70), 70], [sx(0, Z1), Z1], [stripW(Z1), Z1]], lawnMat, 0.16, 0.3));
  // 推测：天井里是草地
  lawns.push(prism(app, BLDG[1], lawnMat, 0.16, 0.3));
  // 侧门前穿过绿地的小路
  prism(app, [[stripW(PATH_Z - 1.2) - 6.2, PATH_Z - 1.2], [sx(0.1, PATH_Z - 1.2), PATH_Z - 1.2], [sx(0.1, PATH_Z + 1.2), PATH_Z + 1.2], [stripW(PATH_Z + 1.2) - 6.2, PATH_Z + 1.2]], paveMat, 0.175, 0.2);

  /* ---------- 西十二楼：OSM 真实轮廓 ---------- */
  const hall = footprintBuilding(app, {
    rings: BLDG, floors: 5, floorH: 3.9, seed: 1212, style: 'hall',
    entrance: [{ at: ENTRY, w: 9.5, depth: 3.6, name: '西十二楼' }, { at: [-18.0, PATH_Z], w: 5, depth: 2.4 }],   // 和下面 ENTRANCES 一致
    stairs: [{ at: [-12.3, 24], w: 5.2, out: 1.2, extra: 1 }, { at: [-11.5, 58], w: 5.2, out: 1.2, extra: 1 }],
  });

  const ENTRANCES = [{ at: ENTRY, w: 9.5, depth: 3.6 }, { at: [-18.0, PATH_Z], w: 5, depth: 2.4 }];
  entranceSteps(app, hall.edges, ENTRANCES);

  /* ---------- 绿篱和球形灌木 ---------- */
  const hedgeMat = toon('#62a84b'), ballMat = toon('#4f8f3f');
  const GOLD = C('#c9b43c');
  const HEDGES = [[STRIP_Z[0], PATH_Z - 1.6], [PATH_Z + 1.6, STRIP_Z[1]], [70.5, Z1 - 0.3]];
  for (const [z0, z1] of HEDGES) streetBox(app, hedgeMat, HEDGE[0], HEDGE[1], z0, z1, 0.16, 0.16 + 0.85);
  const balls = [], brnd = mulberry32(31), br = (a, b) => a + (b - a) * brnd();
  for (const [z0, z1] of [[STRIP_Z[0] + 1, STRIP_Z[1]], [71, Z1 - 1]]){
    for (let z = z0; z < z1; z += br(6.0, 8.0)){
      if (Math.abs(z - PATH_Z) < 2.6) continue;
      balls.push([sx(-1.9, z) + br(-0.1, 0.1), z, br(0.6, 0.8)]);
    }
  }
  // 推测：西段草地上一排桂花似的大灌木球
  for (let z = 74; z < Z1 - 2; z += br(8, 10)) balls.push([sx(-5.2, z), z, br(1.3, 1.6)]);
  const ballI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), ballMat, balls.length);
  balls.forEach(([x, z, r], i) => { M.compose(P.set(x, 0.16 + r * 0.8, z), Q.identity(), S.set(r, r * 0.92, r)); ballI.setMatrixAt(i, M); });
  ballI.castShadow = true; ballI.receiveShadow = true; world.add(ballI);

  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    hedgeMat.color.copy(cur.hedge).lerp(GOLD, 0.25 * (1 - cur.snow));     // 金叶女贞，顶上偏金黄
    ballMat.color.copy(cur.hedge).multiplyScalar(0.92);
    paveMat.color.copy(PAVE).lerp(PAVE_SNOW, cur.snow * 0.8);
    parkMat.color.copy(PAVE).multiplyScalar(0.93).lerp(PAVE_SNOW, cur.snow * 0.75);
    roadMat.color.copy(ASPH).lerp(ASPH_SNOW, cur.snow * 0.55);
  });

  /* ---------- 玉兰：楼前绿地上一排 11 棵 ---------- */
  const mags = PLAN.mags;
  plantMagnolias(app, mags);

  // 树下落花（局部随机数，不影响别的布局）
  const pr = mulberry32(77), prr = (a, b) => a + (b - a) * pr(), pg = () => { let u = 0, v = 0; while (!u) u = pr(); while (!v) v = pr(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const fallen = [];
  for (const t of mags){
    for (let k = 0; k < 150; k++){
      const z = t.z + pg() * t.r * 0.6, x = t.x + 0.5 + pg() * t.r * 0.55;
      if (x < stripW(z) + 0.2 || x > sx(HEDGE[0], z) - 0.1 || Math.abs(z - PATH_Z) < 1.3) continue;
      if (z > STRIP_END - 0.15){ pr(); continue; }   // 绿地北头以外是铺装，不撒（照样消耗一个随机数，别的落花位置不变）
      fallen.push({ x, y: 0.165 + pr() * 0.004, z, kind: t.kind });
    }
    // 少数落在绿篱外的停车带上
    for (let k = 0; k < 14; k++){ const z = t.z + pg() * 2.5; fallen.push({ x: sx(prr(PARK[0] + 0.1, PARK[1] - 0.2), z), y: GROUND_Y + 0.01, z, kind: t.kind }); }
  }
  petalCarpet(app, fallen);

  /* ---------- 香樟：路南人行道一排，树冠伸到路面上；楼东园子和天井里几棵（推测） ---------- */
  plantCamphors(app, [...PLAN.cams, ...PLAN.more]);

  /* ---------- 路灯、长椅 ---------- */
  // 16 盏灯、2 张椅子合批（灯杆椅子一个网格、灯笼一个网格；夜里的光晕是精灵，留在各自的灯上）
  staticBatch(world, [...PLAN.lamps.map(([x, z]) => lanternLamp(app, x, z, { lightOffset: [-1.2, 0] })),
    ...[-38, -3].map(z => bench(app, stripW(z) - 0.9, z, Math.PI))], { cell: 30 });

  /* ---------- 老子像（OSM 有位置）：石基座上一尊长袍立像，双手拢在袖里拱在胸前，长须、发髻，造型是示意 ---------- */
  {
    const [lx, lz] = feat('n13360719876').point;
    const stone = toon('#b9b2a6'), stoneD = toon('#8f887c'), bronze = toon('#6f6a5f'), bronzeD = toon('#5c574d');
    const g = new THREE.Group(); g.position.set(lx, GROUND_Y, lz); g.rotation.y = Math.PI / 2;   // 局部 +z 是正面，转到 +x（南）
    const add = (geo, mat, x, y, z) => { const m = mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
    // 两点之间的一段圆柱（袖子、手臂）
    const limb = (a, b, r0, r1, mat) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
      const m = add(new THREE.CylinderGeometry(r1, r0, d.length(), 10), mat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      return m;
    };
    add(new THREE.BoxGeometry(3.2, 0.3, 3.2), stone, 0, 0.15, 0);
    add(new THREE.BoxGeometry(1.7, 1.5, 1.7), stone, 0, 1.05, 0);
    add(new THREE.BoxGeometry(1.9, 0.12, 1.9), stone, 0, 1.86, 0);
    add(new THREE.BoxGeometry(0.95, 0.42, 0.04), stoneD, 0, 1.12, 0.86);                     // 基座正面的刻字牌
    add(new THREE.CylinderGeometry(0.44, 0.78, 2.0, 12), bronze, 0, 2.92, 0);                 // 长袍
    add(new THREE.CylinderGeometry(0.8, 0.82, 0.12, 12), bronzeD, 0, 1.98, 0);                // 袍摆
    add(new THREE.SphereGeometry(0.5, 12, 8), bronze, 0, 3.86, -0.02).scale.set(1, 0.42, 0.72);   // 肩
    for (const s of [-1, 1]){
      limb([s * 0.46, 3.84, 0], [s * 0.3, 3.3, 0.3], 0.14, 0.2, bronze);                    // 上臂
      limb([s * 0.3, 3.3, 0.3], [s * 0.02, 3.28, 0.5], 0.2, 0.27, bronze);                   // 宽袖口拢到身前
      limb([s * 0.34, 3.32, 0.32], [s * 0.36, 2.72, 0.36], 0.24, 0.12, bronzeD);             // 垂下的袖摆
    }
    add(new THREE.CylinderGeometry(0.13, 0.15, 0.22, 8), bronze, 0, 4.02, 0);                 // 颈
    add(new THREE.SphereGeometry(0.27, 12, 10), bronze, 0, 4.3, 0.02);                         // 头
    add(new THREE.SphereGeometry(0.12, 10, 8), bronze, 0, 4.6, -0.06);                         // 发髻
    add(new THREE.ConeGeometry(0.14, 0.5, 8), bronzeD, 0, 3.915, 0.35).rotation.x = Math.PI - 0.45;   // 长须：从下巴垂到胸口，贴着袍子
    world.add(g);
    staticBatch(world, [g]);   // 二十来个零件按材质合成 4 个网格
  }

  /* ---------- 停车带：一排排电动车和单车，车头朝路 ---------- */
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#ece9e2', '#3a3f4a'];
  let k = 0;
  const parked = [], vehicles = [];   // 停着的车的 z（自由视角碰撞用，见下面）；车本身最后合批
  for (let z = Z0 + 1.2; z < Z1 - 1; z += rr(0.68, 0.85)){
    if (z > 29 && z < 53) { z = 53; continue; }                            // 正门前不停车
    if (Math.abs(z - PATH_Z) < 2.0) { z = PATH_Z + 2.0; continue; }
    const busy = z > STRIP_Z[0] - 6 && z < STRIP_Z[1] + 3;                  // 玉兰那段停得满，别处稀一点
    if (R() < (busy ? 0.16 : 0.62)){ z += rr(0.6, 2.0); continue; }
    const v = R() < 0.24 ? bike(['#2f2f2f', '#f2c230', '#3f7cc8', '#f2c230'][k % 4], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(sx(rr(1.05, 1.4), z), GROUND_Y + 0.006, z);   // 停车带铺装顶面比 GROUND_Y 高 6 mm，车轮贴在它上面
    v.rotation.y = Math.PI / 2 + rr(-0.22, 0.22);
    world.add(v); k++; parked.push(z); vehicles.push(v);
  }
  // 八十来辆车原来每辆一两个网格（车身、车灯），加上阴影 pass 每帧两百多次绘制调用。
  // 合批成按 30 m 一格的网格（每格车身一个、车灯一个）：样子不变，全景少了将近两百次；
  // 格子不分太大，漫游、近景时画面外的格子照样被剔除，多画的三角形很少
  staticBatch(world, vehicles, { cell: 30 });

  /* ---------- 人：树下拍花的、在花下站着的、路上走的、骑车的 ---------- */
  // 站在绿地上的人都放在草地顶面（0.16）上；拍照的人朝着对面摆姿势的人，摆姿势的人大致朝着镜头
  const at = (off, z) => [sx(off, z), z];
  const faceTo = (a, b) => Math.atan2(sx(b[0], b[1]) - sx(a[0], a[1]), b[1] - a[1]);   // 朝向 (sin r, cos r) 从 a 指向 b（off, z）
  const standing = [];   // 站着不动的人（自由视角碰撞用）
  const PH1 = [-2.2, 6.8], PO1 = [-5.7, 8.4], PH3 = [-2.9, -26.0], PO3 = [-5.5, -23.6];
  for (const [c, p, [off, z], r, pose] of [['#2c2c30', '#3b3f4a', PH1, faceTo(PH1, PO1), 'stand'], ['#e9e2d4', '#2f3340', [-1.9, -15.6], -1.9, 'crouch'],
    ['#3a3f4a', '#25262b', PH3, faceTo(PH3, PO3), 'stand'], ['#c6d7e8', '#2b2b30', [-2.8, 1.0], -0.9, 'stand']]){
    const [x, zz] = at(off, z); photographer(app, c, p, x, zz, r, pose, { y: 0.16 }); standing.push([x, zz]);
  }
  for (const [c, p, off, z, r] of [['#f3c9d4', '#e9e4da', ...PO1, faceTo(PO1, PH1) - 0.35], ['#ffffff', '#3b4a6b', ...PO3, faceTo(PO3, PH3) - 0.3], ['#d9b8a0', '#2e2e33', -5.3, 3.0, 2.2], ['#e9e4da', '#5a4a3a', -5.9, -34.6, 1.5]]){
    const [x, zz] = at(off, z); person(app, c, p, 'stand', { x, z: zz, y: 0.16, rotY: r }); standing.push([x, zz]);
  }
  // 走路的人：骨骼步态（people.js 的 walker），推车的人手扶车把，车挂在他的 group 里。各条道互不相交，同一条道上的人同向同速：
  //   路北半边（off 4.8）：两个推车的，往东（-z）走，车在路中线一侧（5.28）——停车带外的路边（off 2.9–3.7）留给漫游镜头和 01、03 机位
  //   路南半边贴路缘（off 9.25）：两个往西（+z）走的，电瓶车在 off 7.5 往东开，车身 6.64–8.36，和两边的人都隔开 0.6 m 以上
  //   人行道外侧（off 12.8）：两个往东走的，在香樟树干（外沿 ≤ 12.3）和路南草地之间
  const seedOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) % 100000; };
  const mk = (coat, pants, ph, o = {}) => walker(app, { seed: seedOf(`${coat}|${pants}|stand`), coat, pants, phase: ph, ...o });
  const W_N = 4.8, W_S = 9.25, W_WALK = 12.8;
  const walkers = [
    { w: mk('#2b2b30', '#2b2b2b', 0, { bike: bike('#2f2f2f', true) }), off: W_N, z: 10, dir: -1, speed: 0.6 },
    { w: mk('#c9b79a', '#3b4a6b', 1.3), off: W_S, z: -6, dir: 1, speed: 0.8 },
    { w: mk('#4b5563', '#2e2e33', 2.1), off: W_WALK, z: 22, dir: -1, speed: 0.85 },
    { w: mk('#f2d4dc', '#5a4a3a', 0.7), off: W_S, z: -24, dir: 1, speed: 0.8 },
    { w: mk('#2f5d8c', '#2f3542', 2.9, { bike: bike('#f2c230', true) }), off: W_N, z: 30, dir: -1, speed: 0.6 },
    { w: mk('#7a5c48', '#2e2e33', 0.4), off: W_WALK, z: 80, dir: -1, speed: 0.85 },
  ];
  // 楼前铺装上来回走的一个人：只走东段楼和玉兰绿地之间，两头绕一个小圈折返（灯泡形掉头：先往绿地一侧拐 90°，再反向绕 270° 回到原路上），
  // 掉头时也在按步速往前走，脚不打滑。走到 z -43.1 / 9.1 开始掉头，圈往外伸 3R = 1.35 m，人走到的范围仍是 z -44.45 到 10.45（和原来一样）。
  // 平时离绿地西沿 2.6 m（离楼约 3 m），掉头圈往绿地一侧鼓出 2R = 0.9 m（离绿地还有 1.7 m）；
  // 侧门台阶伸出墙 3.5 m，走到那里贴着绿地一侧（离绿地 1.5 m）绕过去；侧门小路上踩在路面（0.175）上
  const FZ = [-43.1, 9.1], TR = 0.45;
  const ss = (a, b, v) => THREE.MathUtils.smoothstep(v, a, b);
  const frontD = (z) => 2.6 - 1.1 * ss(-27, -24, z) * (1 - ss(-16.6, -13.6, z));
  const frontX = (z) => stripW(z) - frontD(z);
  const frontY = (z) => Math.abs(z - PATH_Z) < 1.2 ? 0.175 : GROUND_Y;
  const frontYaw = (z, dir) => Math.atan2(dir * (frontX(z + 0.05) - frontX(z - 0.05)) / 0.1, dir);
  const fw = { w: mk('#e9e4da', '#2b2b30', 1.9), z: 6, dir: -1, speed: 0.8, turn: -1, P: null, T: null, N: null, R: TR };
  // 掉头圈：P 是起点，T 是原来的行进方向，N 指向绿地（+x 一侧）；s 是圈上走过的弧长。返回 [x, z, 朝向]
  const turnAt = (s) => {
    const { P, T, N, R } = fw;
    let u, v, du, dv;
    if (s < Math.PI * R / 2){ const a = s / R; u = R * Math.sin(a); v = R - R * Math.cos(a); du = Math.cos(a); dv = Math.sin(a); }
    else { const b = (s - Math.PI * R / 2) / R; u = 2 * R - R * Math.cos(b); v = R + R * Math.sin(b); du = Math.sin(b); dv = Math.cos(b); }
    const x = P[0] + u * T[0] + v * N[0], z = P[1] + u * T[1] + v * N[1];
    return [x, z, Math.atan2(du * T[0] + dv * N[0], du * T[1] + dv * N[1])];
  };
  const car = shuttle(app);
  let carZ = 20;
  // 路上、人行道上的人和车从底座一头走出去、另一头走进来：在两头 3 m 里淡出（透明度，不缩放；东头在 01 机位身后）
  const loop = zLoop(Z0 + 1.5, Z1 - 1);
  const carYaw = Math.PI + Math.atan(K);
  app.onUpdate((dt) => {
    carZ = loop.wrap(carZ - dt * 2.2);   // 往东（-z）开，走南侧车道
    car.position.set(sx(7.5, carZ), 0.08, carZ); car.rotation.y = carYaw; setFade(car, loop.alpha(carZ));
    for (const w of walkers){
      w.z = loop.wrap(w.z + w.dir * w.speed * dt);
      const g = w.w.group;
      const y = w.off > ROAD[0] && w.off < ROAD[1] ? 0.08 : GROUND_Y;
      g.position.set(sx(w.off, w.z), y, w.z);
      g.rotation.y = (w.dir > 0 ? 0 : Math.PI) + Math.atan(K);
      setFade(g, loop.alpha(w.z));
      w.w.step(dt, w.speed);
    }
    // 楼前铺装上的人：走到头绕小圈掉头，再往回走。掉头和直走都按 fw.speed 前进、按同一速度迈步
    const g = fw.w.group;
    if (fw.turn >= 0){
      fw.turn += fw.speed * dt;
      if (fw.turn >= 2 * Math.PI * fw.R){ fw.turn = -1; fw.dir = -fw.dir; fw.z = fw.Q; }
      else {
        const [x, z, yaw] = turnAt(fw.turn);
        g.position.set(x, GROUND_Y, z); g.rotation.y = yaw;
      }
    } else {
      fw.z += fw.dir * fw.speed * dt;
      if ((fw.dir < 0 && fw.z < FZ[0]) || (fw.dir > 0 && fw.z > FZ[1])){   // 掉头后落在 FZ 外 2R 处，往里走时不再触发
        // 起点 P 在原路上，终点 Q 是原路上往前 2R 的点；两端都是直线段，T 取 P→Q，圈的半径取 |PQ|/2，掉头后正好落回原路
        const z0 = THREE.MathUtils.clamp(fw.z, FZ[0], FZ[1]), z1 = z0 + fw.dir * 2 * TR;
        const P = [frontX(z0), z0], dx = frontX(z1) - P[0], dz = z1 - z0, L = Math.hypot(dx, dz);
        fw.P = P; fw.T = [dx / L, dz / L]; fw.N = fw.T[1] > 0 ? [fw.T[1], -fw.T[0]] : [-fw.T[1], fw.T[0]]; fw.R = L / 2; fw.Q = z1;
        fw.turn = 0; fw.z = z0;
        g.position.set(P[0], GROUND_Y, z0);
      }
    }
    if (fw.turn < 0){
      g.rotation.y = frontYaw(fw.z, fw.dir);
      g.position.set(frontX(fw.z), frontY(fw.z), fw.z);
    }
    fw.w.step(dt, fw.speed);
  });

  /* ---------- 自由视角碰撞（楼、楼梯间、雨棚由 footprintBuilding 登记）----------
   * 自由视角的人是半径 0.4 m 的圆柱。盒顶比人眼低 0.5 m 以上时会被当成能踩上去的台阶，所以矮东西（绿篱、灌木球、长椅、停着的车）
   * 的盒子都拉到 1.3 m、top: false：站着走过不去，也踩不上去。
   * 宽的 top: false 盒子从正上方降下来会卡在里面（往哪边推都超过 0.6 m），两个挨得很近的盒子之间的窄缝也会，所以绿篱、绿篱边的灌木球、
   * 停车带另外登记成不能站的地表（walk: false，范围比盒子再宽出人的半径 0.4 m，盖住窄缝）：飞过去可以，但最低只能降到 groundY + 2.1 m，
   * 降不进去。细的东西（树干、灯杆、人、长椅）盒子窄，不会卡；西段草地上的大灌木球孤零零的，盒顶 top: true（落上去站在球顶，不卡）
   * 地表的 y 都是 groundY 附近：飘落的花瓣落进这些范围时贴着地面（或藏在绿篱里）停一会再消失，不会悬在半空 */
  for (const t of PLAN.mags) addCollider(app, { x: t.x, z: t.z, hx: 0.25, hz: 0.25, y1: t.y + 1.5 * t.h / 9, top: false });     // 玉兰树干（1.4–2 m 处分枝）
  for (const t of [...PLAN.cams, ...PLAN.more]) addCollider(app, { x: t.x, z: t.z, hx: 0.3, hz: 0.3, y1: t.y + t.h * 0.26, top: false });   // 香樟树干（半径 0.34–0.4）
  for (const [x, z] of PLAN.lamps) addCollider(app, { x, z, hx: 0.25, hz: 0.25, y1: 4.4, top: false });
  for (const z of [-38, -3]) addCollider(app, { x: stripW(z) - 0.9, z, hx: 0.3, hz: 0.95, y1: 1.3, top: false });
  for (const [x, z] of standing) addCollider(app, { x, z, hx: 0.3, hz: 0.3, y1: 1.9, top: false });
  const PAD = 0.4;
  // 绿篱
  for (const [z0, z1] of HEDGES) streetCollider(app, HEDGE[0], HEDGE[1], z0, z1, 1.3);
  const hz0 = Math.min(...HEDGES.flat()) - PAD, hz1 = Math.max(...HEDGES.flat()) + PAD;
  app.addSurface({ name: 'hedge', y: GROUND_Y, walk: false, box: [sx(HEDGE[0] - PAD, hz0), sx(HEDGE[1] + PAD, hz1), hz0, hz1],
    inside: (x, z) => { const o = x - sx(0, z); return o > HEDGE[0] - PAD && o < HEDGE[1] + PAD && HEDGES.some(([a, b]) => z > a - PAD && z < b + PAD); } });
  // 灌木球
  const small = [];
  for (const [x, z, r] of balls){
    if (r > 1) addCollider(app, { x, z, hx: r * 0.8, hz: r * 0.8, y1: 0.16 + r * 1.72 });
    else { addCollider(app, { x, z, hx: r * 0.8, hz: r * 0.8, y1: 1.3, top: false }); small.push([x, z, r * 0.8 + PAD]); }
  }
  if (small.length) app.addSurface({ name: 'shrub', y: GROUND_Y, walk: false,
    box: [Math.min(...small.map(b => b[0] - b[2])), Math.max(...small.map(b => b[0] + b[2])), Math.min(...small.map(b => b[1] - b[2])), Math.max(...small.map(b => b[1] + b[2]))],
    inside: (x, z) => small.some(([bx, bz, h]) => Math.abs(x - bx) < h && Math.abs(z - bz) < h) });
  // 停车带上的车：挨着停（间隔不到 1.3 m）的并成一段，每段一个盒子（车身横在 off 0.3–2.0）
  const rows = [];
  for (let i = 0; i < parked.length;){
    let j = i;
    while (j + 1 < parked.length && parked[j + 1] - parked[j] < 1.3) j++;
    streetCollider(app, 0.3, 2.0, parked[i] - 0.45, parked[j] + 0.45, 1.3);
    rows.push([parked[i] - 0.45 - PAD, parked[j] + 0.45 + PAD]);
    i = j + 1;
  }
  if (rows.length) app.addSurface({ name: 'parked', y: GROUND_Y + 0.006, walk: false, box: [sx(0.3 - PAD, rows[0][0]), sx(2.0 + PAD, rows.at(-1)[1]), rows[0][0], rows.at(-1)[1]],
    inside: (x, z) => {
      const o = x - sx(0, z);
      if (o < 0.3 - PAD || o > 2.0 + PAD) return false;
      let lo = 0, hi = rows.length - 1;   // rows 按 z 排好了：二分找最后一段起点不超过 z 的
      while (lo < hi){ const m = (lo + hi + 1) >> 1; if (rows[m][0] <= z) lo = m; else hi = m - 1; }
      return z >= rows[lo][0] && z <= rows[lo][1];
    } });
  { // 老子像：石基座（0.3 m 高）和须弥座（顶面 1.92 m）都能踩上去，立像本身挡人（盒子收在袍子里，从正上方降下来也卡不住）
    const [lx, lz] = feat('n13360719876').point;
    addCollider(app, { x: lx, z: lz, hx: 1.6, hz: 1.6, y1: GROUND_Y + 0.3 });
    addCollider(app, { x: lx, z: lz, hx: 0.95, hz: 0.95, y1: GROUND_Y + 1.92 });
    addCollider(app, { x: lx, z: lz, hx: 0.5, hz: 0.5, y1: GROUND_Y + 4.75, top: false });
  }

  /* ---------- 阴影相机 ----------
   * 引擎的阴影相机罩住原点周围 ±58 m，这个场景有 116 × 202 m（整栋楼都在里面）。全景时把阴影相机挪到场景中心、放大到罩住整个底座；
   * 机位、漫游和自由视角时跟着镜头前方 30 m 的地面点（按 20 m 取整，换格子时才挪，免得阴影边一直抖），范围 ±62 m。
   * 带 shadow 的机位（树下仰拍）照引擎原来的做法收紧，这里不管 */
  const CX = (X0 + X1) / 2, CZ = (Z0 + Z1) / 2, R_ALL = 116, R_NEAR = 62;
  const fwd = new THREE.Vector3();
  app.onUpdate(() => {
    if (state.mode === 'spot' && state.spot?.shadow) return;
    const sun = app.sun, cam = sun.shadow.camera;
    let cx = CX, cz = CZ, want = R_ALL;
    if (state.mode !== 'orbit' && state.mode !== 'fly-home'){
      app.camera.getWorldDirection(fwd); fwd.y = 0;
      if (fwd.lengthSq() > 1e-6) fwd.normalize();
      cx = Math.round((app.camera.position.x + fwd.x * 30) / 20) * 20;
      cz = Math.round((app.camera.position.z + fwd.z * 30) / 20) * 20;
      want = R_NEAR;
    }
    sun.target.position.set(cx, 0, cz);
    sun.position.copy(sun.target.position).addScaledVector(cur.dir, 150);
    if (cam.right !== want || cam.far !== 330){
      Object.assign(cam, { left: -want, right: want, top: want, bottom: -want, far: 330 });
      cam.updateProjectionMatrix();
    }
  });
}

// 飘落物的出生区域：花瓣从玉兰树冠飘下，叶子从香樟和玉兰落下
const magZ = () => rr(STRIP_Z[0], STRIP_Z[1]);
export const particles = {
  petal(d, fresh){ const z = magZ(); d.p.set(sx(MAG_OFF + 0.6, z) + gauss() * 2.2, fresh ? rr(0.3, 9) : rr(7, 9.5), z); d.v = rr(0.3, 0.6); },
  leaf(d, fresh){ const s = R() < 0.5, z = s ? magZ() : rr(-60, 60); d.p.set(s ? sx(MAG_OFF, z) + gauss() * 2.4 : sx(CAM_OFF - 1.2, z) + gauss() * 2.5, fresh ? rr(0.3, 11) : rr(8, 12), z); d.v = rr(0.55, 1.0); },
  snow(d, fresh){ d.p.set(rr(X0 + 2, X1 - 1), fresh ? rr(0, 30) : rr(26, 32), rr(Z0 + 1, Z1 - 1)); d.v = rr(0.8, 1.4); },
  // 萤火虫：六成在玉兰绿地的草丛里（只在绿地那段 z 里，绿地北头以外是正门前的铺装），四成在路南草地上
  firefly(d){ const s = R() < 0.6, z = s ? magZ() : rr(-60, 60); d.home.set(s ? rr(stripW(z) + 0.5, sx(-1.6, z)) : sx(rr(14, 26), z), rr(0.5, 2.8), z); d.p.copy(d.home); },
};
