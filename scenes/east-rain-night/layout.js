// 东校区商业街布局：楼的轮廓、位置、朝向和巷子宽度都照 OpenStreetMap（osm.json，由 tools/osm_extract.py 裁出）
// 场景原点在巷子东段中线，rot = 277°：场景 -z 指向西偏北 7°，顺着巷子往里；+x 大致朝北，-x 朝南，+z 朝东
//   北侧（+x）：一长条两层的店（B，OSM 里有百盛园、7-Eleven、周麻婆、排档江湖），巷口这头的白墙上是「厚学食荟」发光字；
//              再往北贴着一栋三层的食堂主楼（A）
//   南侧（-x）：巷口是快餐店（C 的东半边，OSM 标的是汉堡王）、C 的西半边是火锅店（OSM：呷哺呷哺），再往西是两层的 D（吉野家、氧气层）
//   C 的南面是一块小广场，外摆桌椅；广场西边是三层白楼 E（实拍里写着 O. CAFE & BISTRO 的那栋）
//   巷口东边是一条人行道，一排大树和一长排电动车；巷子西头外面 25 m 是湖溪河
// 店名全是虚构的（OSM 和实拍里的真实连锁品牌一律不用）；「厚学食荟」是食堂名（校内建筑，不是连锁品牌），照实拍保留
// OSM 没有的：楼高、店面、招牌、雨棚、树、车、桌椅都是照实拍补的
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp } from '../../engine/ctx.js';
import { plantCamphors } from '../../engine/camphor.js';
import { leafCarpet } from '../../engine/ginkgo.js';
import { lanternLamp, scooter, person, addLampPools } from '../../engine/props.js';
import { createStreet, Batch, storeLights, ringEdges } from '../../engine/storefront.js';
import { wetGround, setWet, addReflector } from '../../engine/wet.js';
import { createRain, weatherButton, weather, precipOn } from '../../engine/rain.js';
import { umbrellaPerson } from '../../engine/umbrella.js';
import OSM from './osm.json';

export const GROUND_Y = 0.1;
export const X0 = -50, X1 = 46, Z0 = -66, Z1 = 36;      // 底座范围
export const ALLEY_X = 0.3;                             // 巷子中线（实测宽 3.4–4.5 m）
const ring = (id) => OSM.features.find(f => f.id === id).rings[0];
// 五栋楼的真实轮廓
export const BLD = {
  A: ring('w1228820962'),   // 食堂主楼
  B: ring('w1228820963'),   // 巷子北侧一长条店
  C: ring('w1228820964'),   // 巷口南侧：快餐店 + 火锅店
  D: ring('w1228820965'),   // 巷子南侧西段：盖饭、水果
  E: ring('w1228820967'),   // 广场西边的白楼（咖啡馆）
};
const RIVER = 'w944515200';

// 把多边形裁到底座范围里（Sutherland–Hodgman）
function clipRect(poly){
  for (const [ax, v, ge] of [[0, X0, true], [0, X1, false], [1, Z0, true], [1, Z1, false]]){
    const ins = (p) => ge ? p[ax] >= v : p[ax] <= v;
    const it = (a, b) => { const t = (v - a[ax]) / (b[ax] - a[ax]); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    const out = [];
    for (let i = 0; i < poly.length; i++){
      const a = poly[(i + poly.length - 1) % poly.length], b = poly[i];
      if (ins(b)){ if (!ins(a)) out.push(it(a, b)); out.push(b); } else if (ins(a)) out.push(it(a, b));
    }
    poly = out;
    if (!poly.length) return [];
  }
  return poly;
}
// 地面上的平面多边形（水面、草地）
function flatPoly(app, poly, mat, y){
  const s = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
  const m = mesh(g, mat, false, true); app.world.add(m); return m;
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;

  /* ---------- 底座和地面：整片深灰石砖（实拍），湿地面补丁 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, Z1 - Z0 + 0.6), toon('#5b4a40'), false, true);
  base.position.set((X0 + X1) / 2, -1.6 + GROUND_Y - 0.1, (Z0 + Z1) / 2); world.add(base);
  const STONE = C('#77797d'), STONE_DAY = C('#8d8e90');
  const groundMat = toon('#77797d');
  wetGround(groundMat, { tile: [1.2, 0.6], puddle: 0.4, stretch: 2.4 });
  addLampPools(groundMat, { strength: 0.35, radius: 3.2 });
  const ground = mesh(new THREE.BoxGeometry(X1 - X0, 0.2, Z1 - Z0), groundMat, false, true);
  ground.position.set((X0 + X1) / 2, GROUND_Y - 0.1, (Z0 + Z1) / 2); world.add(ground);
  // 西南角的草地、西边的湖溪河（OSM 轮廓）
  const lawnMat = toon('#8fca68');
  for (const f of OSM.features) if (f.kind === 'green') for (const r of f.rings){ const p = clipRect(r); if (p.length > 2) flatPoly(app, p, lawnMat, GROUND_Y + 0.015); }
  const waterMat = toon('#3f6f86');
  wetGround(waterMat, { tile: [0, 0], puddle: 1.0, stretch: 1.2 });
  const river = clipRect(OSM.features.find(f => f.id === RIVER).rings[0]);
  flatPoly(app, river, waterMat, GROUND_Y + 0.02);
  // 河岸：一道矮石栏（底座边上裁出来的边不算岸）
  const kerbMat = toon('#b9b3a6');
  for (let i = 0; i < river.length; i++){
    const a = river[i], b = river[(i + 1) % river.length];
    const onEdge = (p) => Math.abs(p[0] - X0) < 0.01 || Math.abs(p[0] - X1) < 0.01 || Math.abs(p[1] - Z0) < 0.01 || Math.abs(p[1] - Z1) < 0.01;
    if (onEdge(a) && onEdge(b)) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const kb = mesh(new THREE.BoxGeometry(len, 0.5, 0.3), kerbMat);
    kb.position.set((a[0] + b[0]) / 2, GROUND_Y + 0.25, (a[1] + b[1]) / 2); kb.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    world.add(kb);
  }

  /* ---------- 楼：照 OSM 轮廓拉起来，楼高按实拍估 ---------- */
  const st = createStreet(app);
  const W_WHITE = '#e3e1db', W_CREAM = '#e6dfd1';
  const upper = (y0, rows, extra = {}) => ({ y0, rows, rowH: 3.2, bay: 2.8, w: 1.5, h: 1.5, lit: 0.5, ...extra });
  st.prism(BLD.A, 12.6, { wall: W_WHITE, cornice: '#d6d3cb', roof: '#9a968f', windows: upper(4.8, 2, { skip: [1, 2], lit: 0.6 }) });
  st.prism(BLD.B, 8.4, { wall: W_CREAM, windows: upper(4.9, 1, { skip: [0] }) });
  st.prism(BLD.C, 5.8, { wall: '#3e4045', cornice: '#2e3034', roof: '#55575b' });
  st.prism(BLD.D, 8.0, { wall: '#ddd5c4', windows: upper(4.8, 1, { skip: [1] }) });
  st.prism(BLD.E, 11.0, { wall: '#ece8df', windows: upper(4.8, 2, { lit: 0.6, skip: [1] }) });

  const eA = ringEdges(BLD.A), eB = ringEdges(BLD.B), eC = ringEdges(BLD.C), eD = ringEdges(BLD.D), eE = ringEdges(BLD.E);
  // 在某条边上从起点量 t 米处开一间宽 w 的店
  const onEdge = (e, t, w, o) => st.shop({ at: e.at(t + w / 2), face: e.n, w, ...o });
  const out = (e, t, d) => { const p = e.at(t); return [p[0] + e.n[0] * d, p[1] + e.n[1] * d]; };   // 边上 t 米处、往外 d 米的点

  // 巷子北侧（B 的南墙，从巷口往里）：先是一段白墙和「厚学食荟」发光字，然后一串小店
  const bS = eB[2];   // (2.0, 10.6) → (2.3, -37.8)
  st.letters({ at: bS.at(3.4), face: bS.n, y: 2.7, w: 5.4, h: 1.05, text: '厚学食荟', color: '#dbe8ff', reflectK: 0.75 });
  { const [px, pz] = out(bS, 0.9, 0.5); st.box(px, 0.75, pz, 0.06, 1.3, 0.06, '#3a3c40'); st.box(px, 1.45, pz, 0.05, 0.8, 0.62, '#2b5ea8'); }   // 蓝色停车牌
  onEdge(bS, 7.0, 6.8, { kind: 'mart', glow: '#f2fbff', frame: '#e9ebea', sign: { style: 'stripe', fg: '#26476e', stripe: ['#2f7fbf', '#3fb3a3'], text: '24h 便利店', w: 6.4 } });
  onEdge(bS, 14.0, 6.6, { kind: 'tea', glow: '#ffe6b8', awning: '#e0a53a', awningLen: 0.9, sign: { style: 'box', bg: '#f2cf4a', fg: '#5a3418', text: '韵苑奶茶' } });
  onEdge(bS, 20.8, 6.8, { kind: 'noodle', glow: '#ffcf8a', awning: '#b8392d', awningLen: 0.9, sign: { style: 'box', bg: '#7d2a22', fg: '#ffe3a8', text: '东九面馆' } });
  onEdge(bS, 27.8, 6.4, { kind: 'print', glow: '#eef6ff', sign: { style: 'box', bg: '#2f6fb3', fg: '#ffffff', text: '打印复印' } });
  onEdge(bS, 34.4, 7.2, { kind: 'bbq', glow: '#ffbf7a', awning: '#a83a2c', awningLen: 1.0, shutter: 0.3, sign: { style: 'box', bg: '#b8322a', fg: '#ffe9b0', text: '东园烧烤' } });
  onEdge(bS, 41.8, 6.2, { kind: 'print', shutter: 1, sign: { style: 'box', bg: '#e7e2d6', fg: '#38506b', text: '喻园文具' } });
  // B 朝东的一头（对着人行道）：书店
  onEdge(eB[1], 0.4, 9.6, { kind: 'books', glow: '#ffe2ae', fascia: '#26332e', sign: { style: 'letters', fg: '#fff3d8', text: '喻园书店' } });

  // 巷子南侧：C 的北墙（巷口这一段是快餐店侧面的大玻璃，往里是火锅店），D 的北墙（盖饭、水果）
  const FF = { kind: 'chicken', glow: '#ffd38c', frame: '#2f3135', fascia: '#2a2c30', h: 5.6, gTop: 4.0 };
  const POT = { kind: 'noodle', glow: '#ffc890', frame: '#3a3434', fascia: '#5a5f66', h: 5.6, gTop: 3.4 };
  const cN = eC[3];   // (-2.3, 12.1) → (-1.2, -12.8)
  onEdge(cN, 0.3, 11.8, { ...FF, sign: { style: 'letters', fg: '#ffffff', text: '韵苑炸鸡', w: 4.6 } });
  onEdge(cN, 12.4, 12.2, { ...POT, sign: { style: 'letters', fg: '#ff6b5a', text: '韵苑火锅', w: 4.4 } });
  const dN = eD[0];   // (-2.5, -27.1) → (-2.2, -14.1)：从西往东
  onEdge(dN, 0.4, 6.0, { kind: 'fruit', glow: '#fff3d0', sign: { style: 'box', bg: '#3f8f45', fg: '#ffffff', text: '鲜果切' } });
  onEdge(dN, 6.6, 6.2, { kind: 'noodle', glow: '#ffd7a0', awning: '#c8643a', awningLen: 0.9, sign: { style: 'box', bg: '#e46a2e', fg: '#ffffff', text: '喻园盖饭' } });
  // 广场一侧：C 的南墙是火锅店和快餐店正门（发光字、圆形灯箱）；C 的东墙对着人行道，也是大玻璃
  const cS = eC[1];   // (-14.9, -12.4) → (-15.8, 12.6)
  onEdge(cS, 0.4, 12.0, { ...POT, sign: { style: 'letters', fg: '#ff6b5a', text: '韵苑火锅', w: 4.4 } });
  onEdge(cS, 12.6, 12.2, { ...FF, sign: { style: 'letters', fg: '#ffffff', text: '韵苑炸鸡', w: 5.4 }, logo: { bg: '#cf4a32', fg: '#fff1d6', text: '炸', side: 'right' } });
  onEdge(eC[2], 0.4, 12.6, { ...FF, sign: { style: 'letters', fg: '#ffffff', text: '韵苑炸鸡', w: 4.8 }, logo: { bg: '#cf4a32', fg: '#fff1d6', text: '炸', side: 'left' } });
  // E 朝广场的东墙：一层甜品站和咖啡馆，二楼外墙挂咖啡馆的发光字
  const eEE = eE[1];   // (-22.9, -3.6) → (-38.0, -2.6)
  onEdge(eEE, 0.6, 6.6, { kind: 'tea', glow: '#ffe0b8', awning: '#c84a4a', sign: { style: 'box', bg: '#d64545', fg: '#ffffff', text: '甜品站' } });
  onEdge(eEE, 7.6, 6.8, { kind: 'cafe', glow: '#ffcb84', frame: '#2d3a4c', fascia: '#24324a', sign: { style: 'box', bg: '#24324a', fg: '#ffffff', text: '喻园咖啡' }, logo: { bg: '#2f5f9a', fg: '#ffffff', text: '咖', side: 'left' } });
  st.letters({ at: eEE.at(7.5), face: eEE.n, y: 9.4, w: 6.4, h: 0.9, text: '喻园咖啡 · 二楼', color: '#ffffff', reflectK: 0.5 });
  // A 朝东的一层：食堂大门的玻璃，二三层窗带
  const aE = eA[2];   // (12.7, 10.9) → (39.1, 10.5)
  onEdge(aE, 1.0, 24, { kind: 'hall', glow: '#ffe0a8', frame: '#d8d4cc', fascia: '#e3e1db', h: 4.6, gTop: 3.6 });
  st.ribbon({ at: aE.mid, face: aE.n, w: 24, y0: 5.4, y1: 11.0, kind: 'hall', glow: '#ffcf80' });
  st.done();

  /* ---------- 巷口东边的人行道：一排大树、电动车、路灯 ---------- */
  const pitMat = toon('#4d3a2e');
  const trees = [];
  for (const x of [-30, -21, -12, -3, 6, 15, 24, 33, 42]){
    const pit = mesh(new THREE.BoxGeometry(1.5, 0.06, 1.5), pitMat, false, true);
    pit.position.set(x, GROUND_Y + 0.02, 22.6); world.add(pit);
    trees.push({ x: x + rr(-0.3, 0.3), y: GROUND_Y, z: 22.6 + rr(-0.2, 0.2), h: rr(8.5, 10), r: rr(3.0, 3.6), lean: [0, -0.4] });
  }
  // 河边一排
  for (const x of [-44, -32, -20, -8, 4, 16]) trees.push({ x, y: GROUND_Y, z: -40 + (x + 50) * 0.12 + rr(-1, 1), h: rr(9, 11), r: rr(3.4, 4.0), lean: [0, 0] });
  plantCamphors(app, trees);
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#3a3f4a', '#f2d8a0'];
  let k = 0;
  for (let x = -28; x < 44; x += rr(0.7, 0.9)){
    if (R() < 0.12){ x += rr(0.6, 1.6); continue; }
    if (Math.abs(x - ALLEY_X) < 3){ x = ALLEY_X + 3; continue; }   // 巷口留出来
    const v = scooter(scooterCols[k++ % scooterCols.length]);
    v.position.set(x, GROUND_Y, rr(19.4, 19.8));
    v.rotation.y = rr(-0.2, 0.2);
    world.add(v);
  }
  // 食堂墙根（停车牌旁边）两辆
  for (const [x, z] of [[3.2, 13.0], [8.2, 12.9]]){ const v = scooter(scooterCols[k++ % 9]); v.position.set(x, GROUND_Y, z); v.rotation.y = rr(-0.2, 0.2); world.add(v); }
  for (const [x, z] of [[-16.5, 20.4], [10.5, 20.4], [36, 20.4], [-30, -2]]){
    lanternLamp(app, x, z);
    addReflector({ pole: [x, z], y0: 3.6, y1: 4.1, r: 0.2, color: C('#ffd49a').multiplyScalar(0.6), kind: 'lamp' });
  }

  /* ---------- 广场外摆：圆桌、椅子、收起的遮阳伞（合成一个网格） ---------- */
  const fb = new Batch();
  const IRON = '#2c2d30', CLOTH = '#3b3430';
  const cyl = (rt, rb, h, seg = 10) => new THREE.CylinderGeometry(rt, rb, h, seg);
  const put = (geo, col, x, y, z, ry = 0, rx = 0) => { Q.setFromEuler(E.set(rx, ry, 0)); fb.add(geo, M.compose(P.set(x, y, z), Q, S.set(1, 1, 1)), col); };
  const tableTop = cyl(0.45, 0.45, 0.04, 14), tableLeg = cyl(0.03, 0.03, 0.72, 6), tableFoot = cyl(0.28, 0.3, 0.04, 10);
  const seat = new THREE.BoxGeometry(0.42, 0.04, 0.42), back = new THREE.BoxGeometry(0.42, 0.42, 0.03), leg = new THREE.BoxGeometry(0.03, 0.45, 0.03);
  const pole = cyl(0.03, 0.03, 2.6, 6), furl = new THREE.ConeGeometry(0.17, 1.5, 8), umbBase = cyl(0.3, 0.34, 0.12, 12);
  const sets = [[-34.5, 1.5], [-30.5, 3.2], [-26.5, 1.8], [-34, 6.4], [-29.8, 8.2], [-25.6, 6.8], [-33.2, 11.4], [-28.6, 12.6]];
  for (const [tx, tz] of sets){
    put(tableTop, IRON, tx, 0.82, tz); put(tableLeg, IRON, tx, 0.45, tz); put(tableFoot, IRON, tx, 0.11, tz);
    const n = 3 + (R() < 0.5 ? 1 : 0), a0 = R() * 6.28;
    for (let i = 0; i < n; i++){
      const a = a0 + (i / n) * 6.283 + rr(-0.2, 0.2), cx = tx + Math.cos(a) * 0.78, cz = tz + Math.sin(a) * 0.78;
      const ry = -a + Math.PI / 2;   // 椅背朝外
      put(seat, IRON, cx, 0.47, cz, ry);
      put(back, IRON, cx + Math.cos(a) * 0.2, 0.72, cz + Math.sin(a) * 0.2, ry, 0);
      for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) put(leg, IRON, cx + dx, 0.24, cz + dz);
    }
    put(pole, IRON, tx + 0.02, 1.8, tz); put(furl, CLOTH, tx + 0.02, 2.45, tz, 0, Math.PI); put(umbBase, IRON, tx + 0.02, 0.16, tz);
  }
  const furn = new THREE.Mesh(fb.build(), toon(0xffffff, { vertexColors: true }));
  furn.castShadow = true; furn.receiveShadow = true; world.add(furn);

  /* ---------- 落叶：秋天人行道和广场上零星几片（实拍地上就有） ---------- */
  const lr = mulberry32(404), lrr = (a, b) => a + (b - a) * lr();
  const fallen = [];
  for (let i = 0; i < 260; i++){
    const x = lrr(-40, 44), z = lr() < 0.7 ? 22.6 + gauss() * 2.6 : lrr(-2, 30);
    if (z > 18.8 && z < 20.3) continue;
    fallen.push({ x, y: GROUND_Y + 0.004, z, s: lrr(0.16, 0.26) });
  }
  for (let i = 0; i < 40; i++) fallen.push({ x: ALLEY_X + lrr(-1.4, 1.4), y: GROUND_Y + 0.004, z: lrr(-37, 12), s: lrr(0.15, 0.24) });
  leafCarpet(app, fallen);

  /* ---------- 人：沿真实的路走，撑伞；不下雨时换成不撑伞的 ---------- */
  const COATS = [['#2b2b30', '#2b2b2b'], ['#c9b79a', '#3b4a6b'], ['#4b5563', '#2e2e33'], ['#e9e4da', '#2b2b30'], ['#7a2f2f', '#2f3542'], ['#2f5d8c', '#2f3542'], ['#d9c8b0', '#4a3f38'], ['#1f2a3a', '#2b2b2b']];
  const CANOPY = ['#24252b', '#1f3552', '#dfe8ee', '#b8322a', '#24252b', '#e8c23a', '#2f4f4f', '#5a2e4f'];
  const BAG = [null, '#2b2b30', null, '#3b4a6b', null, '#6b4a33', null, '#2b2b30'];
  // 路线（折线，照 OSM 里的小路）：巷子；巷口外的人行道和更外面的人行道；广场边那条路拐进 C、D 之间的小道再进巷子
  const PATHS = {
    alley: [[ALLEY_X + 0.2, 16], [ALLEY_X, -37.5]],
    walk: [[-46, 15.8], [44, 15.4]],
    side: [[-46, 27], [44, 27]],
    cut: [[-46, 18], [-19.2, 14.6], [-19.0, -12.8], [ALLEY_X, -13.4], [ALLEY_X, -37.5]],
  };
  const walkDefs = [
    ['alley', 0.1, 1, 0.9], ['alley', 0.45, -1, 0.85], ['alley', 0.75, 1, 0.8], ['alley', 0.3, -1, 0.95],
    ['walk', 0.2, 1, 0.9], ['walk', 0.65, -1, 0.85], ['side', 0.4, 1, 0.9], ['cut', 0.15, 1, 0.8], ['cut', 0.6, -1, 0.85],
  ];
  const plen = {};
  for (const [key, p] of Object.entries(PATHS)){ let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); plen[key] = L; }
  function along(p, d, o){
    for (let i = 1; i < p.length; i++){
      const a = p[i - 1], b = p[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d <= l || i === p.length - 1){ const t = Math.min(1, d / l); o.x = a[0] + (b[0] - a[0]) * t; o.z = a[1] + (b[1] - a[1]) * t; o.dx = (b[0] - a[0]) / l; o.dz = (b[1] - a[1]) / l; return o; }
      d -= l;
    }
    return o;
  }
  const walkers = walkDefs.map(([path, u, dir, speed], i) => {
    const [coat, pants] = COATS[i % COATS.length];
    const wet = umbrellaPerson(app, { coat, pants, canopy: CANOPY[i % CANOPY.length], bag: BAG[i % BAG.length], stride: 0.12 + (i % 3) * 0.03 });
    const dry = person(app, coat, pants);
    return { wet, dry, path, d: u * plen[path], dir, speed, ph: i * 0.9, side: ((i * 7) % 5 - 2) * 0.25 };
  });
  // 站着的：便利店门口等人的（撑伞）、食堂墙根的（撑伞）、火锅店门口躲雨的（不撑伞）
  const standers = [];
  { const g = umbrellaPerson(app, { coat: '#e9e2d4', pants: '#2f3340', canopy: '#dfe8ee', stride: 0 }); g.position.set(1.1, GROUND_Y, 3.2); g.rotation.y = -1.2; standers.push(g); }
  { const g = umbrellaPerson(app, { coat: '#3a3f4a', pants: '#25262b', canopy: '#24252b', stride: 0 }); g.position.set(6.5, GROUND_Y, 12.2); g.rotation.y = 2.8; standers.push(g); }
  { const g = person(app, '#c6d7e8', '#2b2b30'); g.position.set(-0.8, GROUND_Y, -6); g.rotation.y = -1.6; }

  const pos = {};
  app.onUpdate((dt, T) => {
    const useUmb = weather.amt > 0.5;
    for (const w of walkers){
      const L = plen[w.path];
      w.d = ((w.d + w.dir * w.speed * dt) % L + L) % L;
      along(PATHS[w.path], w.d, pos);
      const f = Math.max(THREE.MathUtils.clamp(Math.min(w.d, L - w.d) / 2.0, 0, 1), 0.001);
      const bob = Math.abs(Math.sin(T * w.speed * 5 + w.ph)) * 0.05;
      // 往路的一侧偏一点，免得都踩在同一条线上（巷子窄，偏得少）
      const off = w.path === 'alley' || w.path === 'cut' ? w.side * 0.6 : w.side * 2;
      const yaw = Math.atan2(pos.dx * w.dir, pos.dz * w.dir);
      for (const g of [w.wet, w.dry]){
        g.visible = (g === w.wet) === useUmb;
        g.position.set(pos.x - pos.dz * off, GROUND_Y + bob, pos.z + pos.dx * off);
        g.rotation.set(0, yaw, Math.sin(T * w.speed * 5 + w.ph) * 0.025);
        g.scale.setScalar(f);
      }
    }
    for (const g of standers) g.visible = useUmb;
  });

  /* ---------- 雨、开关、湿地面 ---------- */
  createRain(app, { focus: [-4, 0, -6], sceneBox: [70, 22, 80] });
  weatherButton(app);
  let t = 0;
  app.onUpdate((dt) => { t += dt; });
  const SHEEN_NIGHT = C('#3a3f66'), SHEEN_DAY = C('#9aa6b4'), tc = new THREE.Color(), WATER = C('#3f6f86'), WATER_NIGHT = C('#1c2c3c');
  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    groundMat.color.copy(STONE_DAY).lerp(STONE, cur.night);
    waterMat.color.copy(WATER).lerp(WATER_NIGHT, cur.night);
    // 下雨的黄昏天暗得早，店里提早开灯
    storeLights.min = weather.amt * 0.85 * THREE.MathUtils.smoothstep(cur.night, 0.05, 0.25);
    const lights = Math.max(THREE.MathUtils.smoothstep(cur.night, 0.15, 0.9), storeLights.min);
    tc.copy(SHEEN_DAY).lerp(SHEEN_NIGHT, cur.night);
    setWet({ wet: Math.max(weather.wet, weather.snow * 0.2), rain: weather.rain, lights, sheen: tc, snow: cur.snow * 0.85, t });
  });
}

// 飘落物：下雪只在开关打开时下（关掉后雪花落地就不再生成）；落叶从人行道的树上掉；没有花瓣和萤火虫（商业街）
const HIDE = (d) => { d.p.set(0, -2, 0); d.home.set(0, -2, 0); d.v = 0.5; };
export const particles = {
  petal: HIDE,
  leaf(d, fresh){ d.p.set(rr(-32, 44), fresh ? rr(0.3, 10) : rr(7, 11), 22.6 + gauss() * 2.4); d.v = rr(0.8, 1.4); },
  snow(d, fresh){ if (!precipOn()) return HIDE(d); d.p.set(rr(-40, 40), fresh ? rr(0, 16) : rr(13, 17), rr(-40, 32)); d.v = rr(0.8, 1.4); },
  firefly: HIDE,
};
