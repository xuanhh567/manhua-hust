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
import { lanternLamp, bench, photographer, person, addLampPools } from '../../engine/props.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import OSM from './osm.json';

export const GROUND_Y = 0.05;
export const X0 = -95, X1 = 50, Z0 = -75, Z1 = 55;
export const WATER_Y = -0.5;
const byId = (id) => OSM.features.find(f => f.id === id);
const ring = (id) => byId(id).rings[0].slice(0, -1);         // 闭合环去掉重复的末点

// 镜湖西塘、池中方亭、亭子到北岸的汀步线、环池小路
export const POND = ring('w103495757');
const PAV_RING = ring('w103495749');
export const PAV = { x: PAV_RING.reduce((s, p) => s + p[0], 0) / 4, z: PAV_RING.reduce((s, p) => s + p[1], 0) / 4 };
export const BRIDGE = byId('w838111741').rings[0];
// 亭子朝向：入口那一面朝着汀步（由 OSM 轮廓的边和 bridge 线的起点算出来）
const E0 = [PAV_RING[1][0] - PAV_RING[0][0], PAV_RING[1][1] - PAV_RING[0][1]];
const ENTRY = (() => {
  const a = Math.atan2(E0[1], E0[0]) + Math.PI / 2, d = [Math.cos(a), Math.sin(a)], b = BRIDGE[0];
  return d[0] * (b[0] - PAV.x) + d[1] * (b[1] - PAV.z) > 0 ? d : [-d[0], -d[1]];
})();
export const PAV_ROT = Math.atan2(-ENTRY[0], -ENTRY[1]);      // pavilion() 的入口朝局部 -z，转 rotY 后是 (-sinθ, -cosθ)
const RIM = byId('w1012078976').rings[0];                      // 环池小路：南岸 → 西头 → 北岸（汀步登岸处）→ 醉晚路台阶
const LAND = BRIDGE[BRIDGE.length - 1];
// 登岸处往东那段（实拍左手边的鹅卵石路）
export const NORTH_PATH = RIM.slice(RIM.findIndex(p => Math.hypot(p[0] - LAND[0], p[1] - LAND[1]) < 0.5));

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
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 3.6, 1 / 3.4); return t;
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;

  /* ---------- 底座、地面、池子 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, Z1 - Z0 + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -2.9, (Z0 + Z1) / 2); world.add(base);
  const lawnMat = toon('#8fca68'), wallMat = toon('#8a857b');
  addLampPools(lawnMat);

  // 汀步：沿 OSM 的 bridge 线，从亭子台基一直铺到北岸
  const sc = new THREE.CatmullRomCurve3(BRIDGE.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const N = Math.round(sc.getLength() / 0.8);
  const stoneCand = [];
  const sr = mulberry32(88);
  for (let i = 0; i <= N; i++){
    const p = sc.getPointAt(i / N), tg = sc.getTangentAt(i / N);
    const off = (sr() - 0.5) * 0.3;
    stoneCand.push({ x: p.x - tg.z * off, z: p.z + tg.x * off, r: 0.44 + sr() * 0.09, dy: (sr() - 0.5) * 0.04 });
    if (i % 5 === 2) stoneCand.push({ x: p.x - tg.z * 0.98, z: p.z + tg.x * 0.98, r: 0.42 + sr() * 0.08, dy: -0.02 });   // 有几处两块并排
  }
  const pd = pond(app, {
    outline: POND, rect: [X0, X1, Z0, Z1], groundMat: lawnMat, wallMat, waterY: WATER_Y, depth: 1.3,
    iceHoles: [...stoneCand.map(s => ({ x: s.x, z: s.z, r: s.r * 0.6 })), { x: PAV.x, z: PAV.z, r: 3.2 }],
  });
  const stones = stoneCand.filter(s => pd.inside(s.x, s.z) && pd.edgeDist(s.x, s.z) > 0.35 && Math.hypot(s.x - PAV.x, s.z - PAV.z) > 2.9);
  steppingStones(app, stones, { top: WATER_Y + 0.3, bottom: -1.3 });

  /* ---------- 路（OSM 的路网） ---------- */
  const mats = { pebble: toon(0xffffff, { map: pathTex('pebble') }), brick: toon(0xffffff, { map: pathTex('brick') }), asphalt: toon(0xffffff, { map: pathTex('asphalt') }), stone: snowy(toon('#c4beb2'), { lo: 0.6 }) };
  for (const k of ['pebble', 'brick', 'asphalt']){ mats[k].map.repeat.set(1 / 1.6, 1 / 1.6); addLampPools(mats[k]); }
  // 路面贴图按世界坐标铺（UV 用 x、z），段与段之间接缝看不出来
  const roadGeos = { pebble: [], brick: [], asphalt: [], stone: [] };
  const KIND = { unclassified: ['asphalt', 7, 0.07], residential: ['asphalt', 5, 0.07], service: ['asphalt', 4, 0.07], footway: ['pebble', 2.4, GROUND_Y + 0.02], path: ['brick', 1.6, GROUND_Y + 0.01], steps: ['stone', 2.4, GROUND_Y + 0.06] };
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
        const [a, b] = seg, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
        if (pd.inside(mx, mz)) continue;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.05) continue;
        const g = new THREE.BoxGeometry(len, 0.12, w);
        g.applyMatrix4(M.compose(P.set(mx, top - 0.06, mz), Q.setFromEuler(E.set(0, -Math.atan2(b[1] - a[1], b[0] - a[0]), 0)), S.set(1, 1, 1)));
        worldUV(g); roadGeos[mk].push(g);
        // 拐点处补一个圆盘，路面接得上
        if (b[0] > X0 + w / 2 && b[0] < X1 - w / 2 && b[1] > Z0 + w / 2 && b[1] < Z1 - w / 2){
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
  for (let i = 0; i < POND.length; i++){
    const a = POND[i], b = POND[(i + 1) % POND.length];
    if (lineDist((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, NORTH_PATH) > 8) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 0.6; t < len; t += 1.2){
      const u = t / len, x = a[0] + (b[0] - a[0]) * u, z = a[1] + (b[1] - a[1]) * u;
      const g = new THREE.BoxGeometry(1.15, 0.16, 0.3);
      g.applyMatrix4(M.compose(P.set(x, 0.02, z), Q.setFromEuler(E.set(0, -Math.atan2(b[1] - a[1], b[0] - a[0]), 0)), S.set(1, 1, 1)));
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
  }

  /* ---------- 池中方亭 ---------- */
  pavilion(app, { x: PAV.x, z: PAV.z, y: 0, rotY: PAV_ROT, n: 4, rc: 2.45, colH: 2.8, over: 1.45, platH: 0.45, platR: 3.3, base: -1.3, steps: 1, seat: 'red', tile: '#8a4c3c' });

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
  lotus(app, spots, { waterY: WATER_Y, dryRate: 0.06 });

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
  const landSide = (p) => { const s = pd.inside(p.x - p.dz * 3, p.z + p.dx * 3) ? -1 : 1; return [-p.dz * s, p.dx * s]; };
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
  gk.push({ kind: 'ginkgo', side: -1, x: 15.3, y: 0, z: 34.6, h: 13, tilt: -0.05 });
  // 常绿的桂花几棵（plantTrees 里常绿树的团块网格至少要有一个实例，否则会在原点留下一个默认的球）
  for (const [x, z] of [[25, 42], [-30, 14], [36, -6], [-12, 30]]) if (treeOK(x, z, 0.5)) gk.push({ kind: 'ever', side: 1, x, y: 0, z, h: 3.2, tilt: 0 });
  if (!gk.some(t => t.kind === 'ever')) gk.push({ kind: 'ever', side: 1, x: 40, y: 0, z: 46, h: 3, tilt: 0 });
  plantTrees(app, gk);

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

  /* ---------- 灌木：03 机位前景、汀步登岸处两边 ---------- */
  const shrubs = [];
  const br = mulberry32(73);
  const bush = (x, z, r, f = 0.9) => { if (!pd.inside(x, z) && pd.edgeDist(x, z) > 0.4 && lineDist(x, z, NORTH_PATH) > 1.6) shrubs.push({ x, z, r, f }); };
  for (let k = 0; k < 18; k++) bush(13 + br() * 9, 31.8 + br() * 2.2, 0.36 + br() * 0.16, 0.55);
  for (let k = 0; k < 12; k++){ const a = br() * 6.28; bush(LAND[0] + Math.cos(a) * (2.4 + br() * 1.5), LAND[1] + Math.sin(a) * (2.4 + br() * 1.5), 0.4 + br() * 0.2, 0.7); }
  const shrubMat = snowy(toon(0xffffff), { lo: 0.3 });
  const shrubI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), shrubMat, Math.max(1, shrubs.length));
  const SH = ['#4e7a3c', '#45703a', '#577f40'].map(C);
  if (!shrubs.length) shrubI.setMatrixAt(0, M.makeScale(0, 0, 0));
  shrubs.forEach((b, i) => { M.compose(P.set(b.x, b.r * b.f * 0.6, b.z), Q.setFromEuler(E.set(0, br() * 6, 0)), S.set(b.r * 1.2, b.r * b.f, b.r)); shrubI.setMatrixAt(i, M); shrubI.setColorAt(i, SH[i % 3]); });
  shrubI.castShadow = true; shrubI.receiveShadow = true; world.add(shrubI);

  /* ---------- 路灯、长椅：沿北岸鹅卵石路 ---------- */
  for (let d = 10; d < plen - 4; d += 16){
    const p = along(NORTH_PATH, d), [lx, lz] = landSide(p);
    lanternLamp(app, p.x + lx * 1.8, p.z + lz * 1.8, { lightOffset: [-lx * 1.6, -lz * 1.6] });
  }
  for (const d of [30, 62]){
    const p = along(NORTH_PATH, d); if (!p) continue;
    const [lx, lz] = landSide(p);
    bench(app, p.x + lx * 1.9, p.z + lz * 1.9, Math.atan2(lz, -lx));   // 长椅默认人面朝 -x，转成面朝水
  }

  /* ---------- 人：北岸拍亭子的、亭子里站着的、北岸路上走的 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', LAND[0] - 1.8, LAND[1] - 0.6, Math.atan2(PAV.x - LAND[0], PAV.z - LAND[1]), 'stand');
  const sitter = person(app, '#c94f45', '#2f3340', 'stand');
  sitter.position.set(PAV.x + ENTRY[0] * 0.6 + ENTRY[1] * 1.2, 0.45, PAV.z + ENTRY[1] * 0.6 - ENTRY[0] * 1.2); sitter.rotation.y = PAV_ROT + 2.6;
  const walkers = [
    { g: person(app, '#e9e4da', '#2b2b30'), d: 12, dir: 1, speed: 0.7, ph: 0, off: 0.4 },
    { g: person(app, '#3b4a6b', '#2e2e33'), d: 50, dir: -1, speed: 0.85, ph: 1.4, off: -0.4 },
    { g: person(app, '#d9b8a0', '#2e2e33'), d: 70, dir: 1, speed: 0.6, ph: 2.2, off: 0.3 },
  ];
  app.onUpdate((dt, T) => {
    for (const w of walkers){
      w.d = ((w.d + w.dir * w.speed * dt) % plen + plen) % plen;
      const p = along(NORTH_PATH, w.d); if (!p) continue;
      const bob = Math.abs(Math.sin(T * w.speed * 5 + w.ph)) * 0.06;
      w.g.position.set(p.x - p.dz * w.off, GROUND_Y + bob, p.z + p.dx * w.off);
      w.g.rotation.y = Math.atan2(p.dx * w.dir, p.dz * w.dir);
      w.g.scale.setScalar(THREE.MathUtils.clamp(Math.min(w.d, plen - w.d) / 3, 0.001, 1));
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
