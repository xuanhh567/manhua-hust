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
import { lanternLamp, scooter, person, addLampPools, setFade } from '../../engine/props.js';
import { walker } from '../../engine/people.js';
import { createStreet, Batch, storeLights, ringEdges } from '../../engine/storefront.js';
import { wetGround, setWet, addReflector } from '../../engine/wet.js';
import { createRain, weatherButton, weather, precipOn } from '../../engine/rain.js';
import { umbrellaPerson } from '../../engine/umbrella.js';
import { addCollider } from '../../engine/building.js';
import { WALKERS, STANDERS, walkerAt } from './walkers.js';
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
// 和 engine/umbrella.js 里同一个字符串散列：不撑伞的人和撑伞时长得一样
const seedOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) % 100000; };
// 点在不在多边形里（奇偶规则）
function inPoly(x, z, poly){
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){ const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; }
  return c;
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
  // 河面不积雪（武汉冬天河不结冰）：snow:false 时 wetGround 不混积雪色
  wetGround(waterMat, { tile: [0, 0], puddle: 1.0, stretch: 1.2, snow: false });
  const river = clipRect(OSM.features.find(f => f.id === RIVER).rings[0]);
  flatPoly(app, river, waterMat, GROUND_Y + 0.02);
  // 河岸：一道矮石栏（底座边上裁出来的边不算岸）；自由视角走不进河面
  const kerbMat = toon('#b9b3a6');
  // 两个端点落在同一条底座边上的才是裁出来的边（南岸那条斜边两头分别在西边和南边上，它是真的河岸）
  const clipped = (a, b) => { const same = (i, v) => Math.abs(a[i] - v) < 0.01 && Math.abs(b[i] - v) < 0.01; return same(0, X0) || same(0, X1) || same(1, Z0) || same(1, Z1); };
  for (let i = 0; i < river.length; i++){
    const a = river[i], b = river[(i + 1) % river.length];
    if (clipped(a, b)) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const kb = mesh(new THREE.BoxGeometry(len, 0.5, 0.3), kerbMat);
    kb.position.set((a[0] + b[0]) / 2, GROUND_Y + 0.25, (a[1] + b[1]) / 2); kb.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    world.add(kb);
  }
  // 河面登记成不能站的地表（engine/core.js 的 addSurface）：自由视角走到岸边就沿岸滑开，飞过去可以，但降不到水面上；
  // 飘落物落到水面就漂着化掉
  { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of river){ x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    app.addSurface({ name: 'river', y: GROUND_Y + 0.02, walk: false, box: [x0, x1, z0, z1], inside: (x, z) => inPoly(x, z, river) }); }

  /* ---------- 楼：照 OSM 轮廓拉起来，楼高按实拍估 ---------- */
  const st = createStreet(app);
  const W_WHITE = '#e3e1db', W_CREAM = '#e6dfd1';
  const upper = (y0, rows, extra = {}) => ({ y0, rows, rowH: 3.2, bay: 2.8, w: 1.5, h: 1.5, lit: 0.5, ...extra });
  st.prism(BLD.A, 12.6, { wall: W_WHITE, cornice: '#d6d3cb', roof: '#9a968f', windows: upper(4.8, 2, { skip: [1, 2], lit: 0.6 }) });
  st.prism(BLD.B, 8.4, { wall: W_CREAM, windows: upper(4.9, 1, { skip: [0] }) });
  st.prism(BLD.C, 5.8, { wall: '#3e4045', cornice: '#2e3034', roof: '#55575b' });
  st.prism(BLD.D, 8.0, { wall: '#ddd5c4', windows: upper(4.8, 1, { skip: [1] }) });
  st.prism(BLD.E, 11.0, { wall: '#ece8df', windows: upper(4.8, 2, { lit: 0.6, skip: [1] }) });
  // 自由视角不穿楼、楼顶能站：prism 自己按轮廓登记（engine/storefront.js 的 prismColliders）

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
    trees.push({ x: x + rr(-0.3, 0.3), y: GROUND_Y, z: 22.6 + rr(-0.2, 0.2), h: rr(8.5, 10), r: rr(3.0, 3.6) * 1.3, stretch: [1.3, 1], lean: [0, -0.4] });   // 冠幅放大 1.3 倍、沿人行道再拉长 1.3 倍：相邻树冠在人行道上空连起来（不多取随机数）
  }
  // 河边一排：种在北岸岸线往岸上退 3 m 的地方（岸是斜的，按 x 处的岸线算），都在 B 楼南头和楼后服务道的外面
  const bankZ = (x) => { let z = -Infinity; for (let i = 0; i < river.length; i++){ const a = river[i], b = river[(i + 1) % river.length]; if (a[0] === b[0] || (a[0] - x) * (b[0] - x) > 0) continue; z = Math.max(z, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } return z; };
  for (const x of [-44, -32, -20, -8, 4, 16]) trees.push({ x, y: GROUND_Y, z: bankZ(x) + 3.0 + rr(-0.4, 0.4), h: rr(9, 11), r: rr(3.4, 4.0), lean: [0, 0] });
  plantCamphors(app, trees);
  // 自由视角不穿树干（树干根部半径 0.24–0.31 m）：盒子半宽 0.19 m 加上人的半径 0.4 m，眼睛离树干还有近 0.3 m；
  //   盒子细，从树冠上方降下来正好落在树干上时推到旁边不到 0.6 m（盒子再粗就推不出去，会卡在树干里）
  for (const t of trees) addCollider(app, { x: t.x, z: t.z, hx: 0.19, hz: 0.19, y1: 3.5, top: false });
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#3a3f4a', '#f2d8a0'];
  const LAMPS = [[-16.5, 20.4], [10.5, 20.4], [36, 20.4], [-30, -2]];
  let k = 0;
  const parked = [];
  for (let x = -28; x < 44; x += rr(0.7, 0.9)){
    if (R() < 0.12){ x += rr(0.6, 1.6); continue; }
    if (Math.abs(x - ALLEY_X) < 3){ x = ALLEY_X + 3; continue; }   // 巷口留出来
    if (LAMPS.some(([lx, lz]) => lz > 19 && Math.abs(x - lx) < 0.9)) continue;   // 灯杆两边各让 0.9 m
    const v = scooter(scooterCols[k++ % scooterCols.length]);
    v.position.set(x, GROUND_Y, rr(19.4, 19.8));
    v.rotation.y = rr(-0.2, 0.2);
    world.add(v);
    parked.push({ x, z: v.position.z, rotY: v.rotation.y });
  }
  // 食堂墙根（停车牌旁边）两辆
  for (const [x, z] of [[3.2, 13.0], [8.2, 12.9]]){ const v = scooter(scooterCols[k++ % 9]); v.position.set(x, GROUND_Y, z); v.rotation.y = rr(-0.2, 0.2); world.add(v); parked.push({ x, z, rotY: v.rotation.y }); }
  // 自由视角不穿车：每辆车一个跟着车身转的盒子（车轮前后 -0.72–0.74 m，车把左右 0.29 m），高过车把一点。
  //   盒顶能站：从上面降下来就停在车顶上方 0.5 m（只挡不站的大盒子从上面降进去会卡在里面走不出来）；走路时眼睛在 1.7 m，比盒顶 + 0.5 m 低，照样当墙。
  //   车挨着停，间隔不到人的直径（0.8 m），走不进车缝；一辆一个盒子，四角不会多出看不见的边
  for (const v of parked) addCollider(app, { x: v.x, z: v.z, rotY: v.rotY, lz: 0.01, hx: 0.3, hz: 0.74, y1: 1.3 });
  for (const [x, z] of LAMPS){
    lanternLamp(app, x, z);
    addCollider(app, { x, z, hx: 0.15, hz: 0.15, y1: 4.2, top: false });
    // 湿地上的倒影：灯头在 3.6–4.1 m，wet.js 把它画成从灯杆脚连到灯头镜像、再往镜头方向拉长渐淡的一道连续光柱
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
  // 从 02 机位看过去，收起的伞都不挡发光字：(-28.9, 9.1)、(-32.4, 12.2) 避开「韵苑火锅」，(-28.6, 12.0) 在「韵苑炸鸡」左边让开（伞尖不顶着字的下沿）
  const sets = [[-34.5, 1.5], [-30.5, 3.2], [-26.5, 1.8], [-34, 6.4], [-28.9, 9.1], [-25.6, 6.8], [-32.4, 12.2], [-28.6, 12.0]];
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
    // 自由视角：桌椅一圈（椅子外沿离桌子中心约 1 m）用正八边形挡住（四根转 0°、45° 的长条拼成，边心距 1.0 m，四角不多出看不见的边），
    //   盒顶能站（从上面降下来停在桌椅上方，不会卡进去）；伞杆和收起的伞只挡不站，挡到 3.3 m，盒子细（推出去不到 0.6 m），从上面降下来会被推到旁边
    for (let q = 0; q < 4; q++) addCollider(app, { x: tx, z: tz, rotY: (q >> 1) * Math.PI / 4, hx: q & 1 ? 0.414 : 1.0, hz: q & 1 ? 1.0 : 0.414, y1: 1.3 });
    addCollider(app, { x: tx + 0.02, z: tz, hx: 0.15, hz: 0.15, y1: 3.3, top: false });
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
  // 路线、分道、相位都在 walkers.js 里（巷子里对向的人各走一道，端点藏在底座边上，相位按总周期挑过，不会互相穿过）
  // 撑伞的（umbrellaPerson）和不撑伞的（people.js 的 walker）是同一个人（外观种子和 umbrella.js 一样，也不戴帽子），都是骨骼步态：
  //   撑伞的按 group 每帧实际走的距离自己迈步；不撑伞的在下面的 onUpdate 里按路线速度 step
  const walkers = WALKERS.map((wd, i) => {
    const [coat, pants] = COATS[i % COATS.length], canopy = CANOPY[i % CANOPY.length], bag = BAG[i % BAG.length];
    const wet = umbrellaPerson(app, { coat, pants, canopy, bag, stride: 0.12 + (i % 3) * 0.03 });
    const dry = walker(app, { seed: seedOf(`${coat}|${pants}|${canopy}|umb`), coat, pants, hat: null, bag: bag ? 'backpack' : null, ...(bag ? { bagCol: bag } : {}), phase: i * 0.9 });
    return { ...wd, wet, dry, groups: [wet, dry.group] };
  });
  // 站着的：奶茶店雨棚下躲雨的、食堂墙根撑伞等人的、盖饭店雨棚下躲雨的（位置见 walkers.js 的 STANDERS，都离行人道 0.9 m 以上）
  const standers = [];
  const SCOL = [['#e9e2d4', '#2f3340', '#dfe8ee'], ['#3a3f4a', '#25262b', '#24252b'], ['#c6d7e8', '#2b2b30', null]];
  STANDERS.forEach((st, i) => {
    const [coat, pants, canopy] = SCOL[i];
    const g = st.umb ? umbrellaPerson(app, { coat, pants, canopy, stride: 0 }) : person(app, coat, pants);
    g.position.set(st.x, GROUND_Y, st.z); g.rotation.y = st.rot;
    // 自由视角不穿过站着的人；撑伞的只在下雨时出来，他的盒子跟着显隐（不下雨时 y1 放到地下，那里没有看不见的墙）
    const box = addCollider(app, { x: st.x, z: st.z, hx: 0.19, hz: 0.19, y1: 1.8, top: false });
    if (st.umb) standers.push({ g, box });   // 雨棚下的一直在
  });

  const pos = {};
  let tw = 0;
  app.onUpdate((dt) => {
    tw += dt;
    const useUmb = weather.amt > 0.5;
    for (const w of walkers){
      walkerAt(w, tw, pos);
      const a = pos.f * pos.f * (3 - 2 * pos.f);   // 路线两头 2 m 里淡出（端点都在底座边上），不再缩放
      for (const g of w.groups){
        if ((g === w.wet) !== useUmb){ g.visible = false; continue; }
        g.position.set(pos.x, GROUND_Y, pos.z);
        g.rotation.set(0, pos.yaw, 0);
        setFade(g, a);
      }
      if (!useUmb) w.dry.step(dt, pos.speed);
    }
    for (const { g, box } of standers){ g.visible = useUmb; box.y1 = useUmb ? 1.8 : -100; }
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
