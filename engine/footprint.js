// 按真实轮廓挤出的楼：任意多边形（可以带天井、内院），立面按每条边的长度排窗。
// 用法（rings 就是 osm.json 里楼的 rings，场景局部坐标，米；第一个是外轮廓，其余是天井）：
//   import { footprintBuilding } from '../../engine/footprint.js';
//   footprintBuilding(app, { rings: feat.rings, floors: 5, floorH: 3.9, style: 'hall',
//     entrance: { at: [x, z], w: 9.5, depth: 3.6, name: '西十二楼' }, stairs: [{ at: [x, z], w: 4 }] });
// 参数：
//   rings       [[[x, z], ...], ...]：外轮廓 + 内环，顺时针逆时针都行，首尾重复的点会去掉
//   floors      层数（缺省 5）；floorH 层高（缺省 3.9 m）；height 给了而 floors 没给时，按 height / floorH 取整算层数
//   style       'hall'（缺省，和 hall.js 的新式教学楼一个样子：米黄墙、凸出的白色窗套一开间三扇、浅色壁柱、
//               每层一道深色分格线、檐口、女儿墙），也可以给一个对象覆盖其中几项，见下面的 STYLES
//   entrance    { at, w, depth, name } 或它的数组：正门（雨棚、柱子、台阶、玻璃门，雨棚正面挂楼名）。at 是门前的一点，
//               自动贴到离它最近的那条外墙上；w 门宽，depth 雨棚伸出的长度
//   stairs      [{ at, w, out, extra }]：楼梯间，凸出墙面 out 米（缺省 0.9），开通高竖向玻璃，比屋面高出 extra 层（缺省 0.6）
//   seed        随机种子（亮灯、屋顶设备）；litRate 夜里亮灯的窗户比例（缺省 0.5）
//   roofKit     缺省为真：屋面上摆几个空调机组和出屋面的楼梯间小屋
// 返回 { roofY, H, rotY, edges }：roofY 屋面高、H 女儿墙顶高；rotY 是轮廓的主方向（碰撞盒、屋顶设备按它摆）；
//   edges 是每条墙 { a, b, len, mid, n, outer }（n 朝外的单位法线），场景可以按它在立面前摆东西。
// 绘制：所有楼的窗套、腰线、檐口、女儿墙、雨棚这些部件收进两个 InstancedMesh（白色部件一个、玻璃一个，实例色区分），
//   墙体按墙色合成一个网格，屋面合成一个网格；第一次 onApply（第一帧之前）统一建。夜里玻璃按实例色亮灯，冬天朝上的面积雪。
// 自由视角：把轮廓在主方向上切成若干矩形，每块登记一个碰撞盒（engine/building.js 的 addCollider），天井里可以落下去走。
import { THREE, C, mulberry32, toon, mesh, canvasTex } from './ctx.js';
import { SNOW } from './season.js';
import { addCollider } from './building.js';

export const STYLES = {
  hall: {
    wall: '#e9d7b1',           // 墙色
    bay: 4.2,                  // 开间
    winW: 3.0, winH: 2.1, sill: 0.95,   // 窗宽、窗高、窗台离本层楼板
    fr: 0.16, frD: 0.34,       // 窗套宽、凸出墙面
    trim: '#f3eee3', pil: '#efe1c2', groove: '#b59a70', plinth: '#b8aa8f', cap: '#f2e9d4',
    roof: '#8f8b84', mull: '#d8d4cc', equip: '#b7b4ad', step: '#c9c1b2', col: '#eee7d8',
    parapet: 0.9,              // 女儿墙高出屋面
  },
};
const TEX_M = 8;
const DARK = C('#000000'), LIT = [C('#e6efff'), C('#fff0c8'), C('#ffe0a0')];

/* ---------- 积雪：世界法线朝上的面混成雪色 ---------- */
const snowU = { uSnow: { value: 0 }, uSnowC: { value: SNOW } };
function snowTop(sh){
  Object.assign(sh.uniforms, snowU);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uSnow; uniform vec3 uSnowC;')
    .replace('#include <lights_toon_fragment>', `float snowTop = smoothstep(0.55, 0.85, inverseTransformDirection(normal, viewMatrix).y) * uSnow;
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowTop);
      #include <lights_toon_fragment>`);
}

/* ---------- 贴图 ---------- */
let stainT, glassT;
function stainTex(){
  if (stainT) return stainT;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const rnd = mulberry32(21);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 50; i++){ g.fillStyle = `rgba(90,70,40,${rnd() * 0.035})`; g.fillRect(rnd() * S, rnd() * S, 8 + rnd() * 20, 10 + rnd() * 30); }
  for (let i = 0; i < 10; i++){ g.fillStyle = `rgba(90,72,50,${0.012 + rnd() * 0.02})`; g.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 4, 40 + rnd() * 100); }
  stainT = canvasTex(c); stainT.wrapS = stainT.wrapT = THREE.RepeatWrapping;
  return stainT;
}
function glassTex(){
  if (glassT) return glassT;
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, '#8fb0c4'); gr.addColorStop(1, '#58707f');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.beginPath(); g.moveTo(0, S * 0.6); g.lineTo(S * 0.45, 0); g.lineTo(S * 0.62, 0); g.lineTo(0, S * 0.9); g.closePath(); g.fill();
  return (glassT = canvasTex(c));
}

/* ---------- 共用材质（第一次用到时才建） ---------- */
let trimMat, glassMat, roofMat;
const wallMats = new Map();
function mats(){
  if (trimMat) return;
  trimMat = toon(0xffffff); trimMat.onBeforeCompile = snowTop; trimMat.customProgramCacheKey = () => 'fp-trim';
  roofMat = toon(0xffffff, { vertexColors: true }); roofMat.onBeforeCompile = snowTop; roofMat.customProgramCacheKey = () => 'fp-roof';
  glassMat = toon(0xffffff, { map: glassTex(), emissive: 0xffffff, emissiveIntensity: 0 });
  glassMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <color_fragment>', '')
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor;');
  };
  glassMat.customProgramCacheKey = () => 'fp-glass';
}
function wallMat(wall){
  const k = String(wall);
  if (!wallMats.has(k)) wallMats.set(k, toon(wall, { map: stainTex() }));
  return wallMats.get(k);
}

/* ---------- 平面几何 ---------- */
// 去掉首尾重复点和挨得太近的点
function cleanRing(r){
  const out = [];
  for (const p of r) if (!out.length || Math.hypot(p[0] - out.at(-1)[0], p[1] - out.at(-1)[1]) > 0.05) out.push([p[0], p[1]]);
  while (out.length > 2 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) <= 0.05) out.pop();
  return out;
}
// 点在不在楼里（外轮廓里、天井外）：所有环一起按奇偶规则数
export function inRings(x, z, rings){
  let c = false;
  for (const ring of rings){
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++){
      const [xi, zi] = ring[i], [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
    }
  }
  return c;
}
// 每条墙：a → b，n 朝外（朝楼外或朝天井里）
function edgesOf(rings){
  const out = [];
  rings.forEach((ring, ri) => {
    for (let i = 0; i < ring.length; i++){
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let n = [dz / len, -dx / len];
      if (inRings(mid[0] + n[0] * 0.05, mid[1] + n[1] * 0.05, rings)) n = [-n[0], -n[1]];
      out.push({ a, b, len, mid, n, outer: ri === 0 });
    }
  });
  return out;
}
// 轮廓的主方向：按边长加权，4 倍角取平均（横竖两个方向算同一个）。返回 rotY：局部 x 轴（cos rotY, -sin rotY）顺着主方向
function mainRotY(edges){
  let sc = 0, ss = 0;
  for (const e of edges){ const p = Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]) * 4; sc += Math.cos(p) * e.len; ss += Math.sin(p) * e.len; }
  return -Math.atan2(ss, sc) / 4;
}
// 世界 → 主方向局部（和 addCollider 的 rotY 约定一致）
const toLocal = (c, s, [x, z]) => [c * x - s * z, s * x + c * z];
const toWorld = (c, s, lx, lz) => [c * lx + s * lz, -s * lx + c * lz];

// 把楼（rings）在主方向上切成矩形：顶点坐标聚类做切线，切线间距超过 maxStep 再加密（斜边按台阶近似），
// 判断每格中心在不在楼里，再逐行把相同跨度的格子并成大矩形
function rectCover(rings, rotY, maxStep = 3){
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const L = rings.map(r => r.map(p => toLocal(c, s, p)));
  const cuts = (vals) => {
    vals.sort((a, b) => a - b);
    const cl = [];
    for (const v of vals){ const t = cl.at(-1); if (t && v - t.max < 0.35){ t.sum += v; t.n++; t.max = v; } else cl.push({ sum: v, n: 1, max: v }); }
    const base = cl.map(t => t.sum / t.n), out = [];
    for (let i = 0; i < base.length; i++){
      out.push(base[i]);
      if (i + 1 < base.length){ const k = Math.ceil((base[i + 1] - base[i]) / maxStep); for (let j = 1; j < k; j++) out.push(base[i] + (base[i + 1] - base[i]) * j / k); }
    }
    return out;
  };
  const xs = cuts(L.flat().map(p => p[0])), zs = cuts(L.flat().map(p => p[1]));
  const rects = [], open = new Map();
  for (let j = 0; j + 1 < zs.length; j++){
    const zc = (zs[j] + zs[j + 1]) / 2, runs = [];
    let i0 = -1;
    for (let i = 0; i + 1 <= xs.length; i++){
      const inside = i + 1 < xs.length && inRings((xs[i] + xs[i + 1]) / 2, zc, L);
      if (inside && i0 < 0) i0 = i;
      if (!inside && i0 >= 0){ runs.push(i0 + ',' + i); i0 = -1; }
    }
    const seen = new Set();
    for (const k of runs){
      seen.add(k);
      const o = open.get(k);
      if (o) o.j1 = j + 1; else open.set(k, { k, j0: j, j1: j + 1 });
    }
    for (const [k, o] of open) if (!seen.has(k)){ rects.push(o); open.delete(k); }
  }
  for (const o of open.values()) rects.push(o);
  return rects.map(o => {
    const [i0, i1] = o.k.split(',').map(Number);
    const lx = (xs[i0] + xs[i1]) / 2, lz = (zs[o.j0] + zs[o.j1]) / 2;
    const [x, z] = toWorld(c, s, lx, lz);
    return { x, z, hx: (xs[i1] - xs[i0]) / 2, hz: (zs[o.j1] - zs[o.j0]) / 2 };
  });
}

/* ---------- 实例收集 ---------- */
const _L = new THREE.Matrix4(), _M = new THREE.Matrix4();
class Buf {
  constructor(){ this.m = []; this.c = []; }
  put(M, col){ const e = M.elements; for (let i = 0; i < 16; i++) this.m.push(e[i]); this.c.push(col.r, col.g, col.b); }
  get n(){ return this.c.length / 3; }
}
// 立面坐标系 F 里放盒子：u 沿墙（面向立面时右为正），v 竖直（从地面算），n 朝外（墙面为 0）
function box(buf, F, u, w, v0, v1, n0, n1, col){
  _L.makeScale(w, v1 - v0, n1 - n0).setPosition(u, (v0 + v1) / 2, (n0 + n1) / 2);
  buf.put(_M.multiplyMatrices(F, _L), col);
}
// 一条墙的立面坐标系：原点在墙底边中点，x 沿墙（面向立面时朝右），z 朝外
function edgeFrame(e){
  const [nx, nz] = e.n;
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(nz, 0, -nx), new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx, 0, nz)).setPosition(e.mid[0], 0, e.mid[1]);
}

// 一组窗：白色窗套凸出墙面，玻璃退在里面，两根竖梃分成三扇，上面一道横梃
function windowSet(B, S, F, u, w, v0, h, lit){
  const T = B.trim, FR = S.fr, FD = S.frD;
  box(T, F, u, w + 2 * FR, v0 + h, v0 + h + FR, 0, FD, S.cTrim);
  box(T, F, u, w + 2 * FR + 0.1, v0 - FR, v0, 0, FD + 0.04, S.cTrim);
  for (const s of [-1, 1]) box(T, F, u + s * (w / 2 + FR / 2), FR, v0, v0 + h, 0, FD, S.cTrim);
  if (w > 1.8) for (const s of [-1, 1]) box(T, F, u + s * w / 6, 0.07, v0, v0 + h, 0.02, 0.12, S.cMull);
  box(T, F, u, w, v0 + h * 0.72, v0 + h * 0.72 + 0.06, 0.02, 0.12, S.cMull);
  box(B.glass, F, u, w, v0, v0 + h, 0, 0.03, lit || DARK);
}

// 一面墙：勒脚、每层分格线、檐口、女儿墙和压顶；够长的墙按开间排壁柱和窗，短墙（凹凸的侧面）正中一列窄窗
function emitFace(B, o, e, F, rnd){
  const S = o.S, T = B.trim, L = e.len, FH = o.floorH, fl = o.floors, rY = o.roofY, P = S.parapet;
  box(T, F, 0, L + 0.1, 0, 0.9, 0, 0.05, S.cPlinth);
  for (let f = 1; f < fl; f++) box(T, F, 0, L + 0.06, f * FH - 0.07, f * FH + 0.07, 0, 0.03, S.cGroove);
  box(T, F, 0, L + 0.36, rY - 0.4, rY + 0.02, 0, 0.16, S.cCap);
  box(T, F, 0, L, rY - 0.05, rY + P, -0.28, 0, o.wallC);
  box(T, F, 0, L + 0.1, rY + P - 0.1, rY + P, -0.34, 0.06, S.cCap);
  if (L < 2.4) return;
  // 跳过正门（只跳一层）和楼梯间（通高）占的地方；壁柱按 f = 99 查，只给楼梯间让位
  const skip = (u0, u1, f) => o.skips.some(k => k.e === e && f <= k.fMax && u1 > k.u0 && u0 < k.u1);
  const lit = (k) => rnd() < o.litRate * k ? LIT[Math.floor(rnd() * LIT.length)] : null;
  if (L < 6.8){
    const w = Math.min(1.2, L - 1.4);
    for (let f = 0; f < fl; f++) if (!skip(-w / 2, w / 2, f)) windowSet(B, S, F, 0, w, f * FH + S.sill + 0.3, 1.6, lit(0.6));
    return;
  }
  const nb = Math.max(2, Math.round(L / S.bay)), bay = L / nb, uOf = (k) => -L / 2 + (k + 0.5) * bay;
  for (let k = 0; k <= nb; k++){
    const u = -L / 2 + k * bay;
    if (!skip(u - 0.25, u + 0.25, 99)) box(T, F, u, 0.5, 0.9, rY - 0.4, 0, 0.12, S.cPil);
  }
  const w = Math.min(S.winW, bay - 0.9);
  for (let f = 0; f < fl; f++){
    for (let k = 0; k < nb; k++){
      if (skip(uOf(k) - w / 2 - 0.3, uOf(k) + w / 2 + 0.3, f)) continue;
      windowSet(B, S, F, uOf(k), w, f * FH + S.sill, S.winH, lit(1));
    }
  }
}

// 楼梯间：凸出墙面 out 米，比屋面高出 extra 层，正中通高竖向玻璃，每层一道横梃
function emitStair(B, o, F, t, rnd){
  const S = o.S, T = B.trim, Ht = o.roofY + t.extra * o.floorH, gw = t.w * 0.42;
  box(T, F, t.u, t.w, 0, Ht, -0.3, t.out, o.wallC);
  box(T, F, t.u, t.w + 0.1, 0, 0.9, t.out, t.out + 0.05, S.cPlinth);
  box(T, F, t.u, t.w + 0.3, Ht - 0.4, Ht, -0.45, t.out + 0.16, S.cCap);
  box(B.glass, F, t.u, gw, 1.2, Ht - 1.0, t.out, t.out + 0.03, rnd() < 0.7 ? LIT[1] : DARK);
  for (const s of [-1, 1]) box(T, F, t.u + s * (gw / 2 + 0.12), 0.24, 1.0, Ht - 0.8, t.out, t.out + 0.22, S.cTrim);
  for (let f = 1; f * o.floorH < Ht - 1.2; f++) box(T, F, t.u, gw, f * o.floorH - 0.05, f * o.floorH + 0.05, t.out, t.out + 0.1, S.cMull);
  for (let f = 1; f < o.floors; f++) for (const s of [-1, 1]) box(T, F, t.u + s * (t.w / 2 + 0.015), 0.03, f * o.floorH - 0.07, f * o.floorH + 0.07, 0, t.out, S.cGroove);
}

// 正门：雨棚、两根柱子、三级台阶、玻璃门；雨棚正面挂楼名
function emitEntrance(app, B, o, F, en){
  const S = o.S, T = B.trim, w = en.w, d = en.depth;
  box(T, F, en.u, w, 4.3, 4.75, 0, d, S.cCap);
  box(T, F, en.u, w + 0.1, 4.75, 4.95, d - 0.25, d, S.cCap);
  for (const s of [-1, 1]) box(T, F, en.u + s * (w / 2 - 0.6), 0.6, 0, 4.3, d - 0.9, d - 0.3, S.cCol);
  for (let k = 0; k < 3; k++) box(T, F, en.u, w - 0.4 - k * 0.3, 0, 0.42 - k * 0.12, 0, d + 0.2 + k * 0.45, S.cStep);
  box(B.glass, F, en.u, w - 2.4, 0.15, 3.4, 0, 0.03, LIT[2]);
  box(T, F, en.u, w - 2.2, 3.4, 3.6, 0, 0.12, S.cTrim);
  for (const u of [-1.5, 0, 1.5]) box(T, F, en.u + u * (w - 2.4) / 3, 0.08, 0.15, 3.4, 0.02, 0.1, S.cMull);
  if (en.name){
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 96;
    const tex = canvasTex(cv);
    const draw = () => {
      const g = cv.getContext('2d');
      g.clearRect(0, 0, 512, 96);
      g.fillStyle = '#9a2f22'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '700 72px "Noto Serif SC","Songti SC","SimSun",serif'; g.fillText(en.name, 256, 52);
      tex.needsUpdate = true;
    };
    draw(); document.fonts?.ready?.then(draw);
    const plate = mesh(new THREE.PlaneGeometry(4.2, 0.79), toon(0xffffff, { map: tex, transparent: true }), false, false);
    _L.makeTranslation(en.u, 4.53, d + 0.012);
    plate.applyMatrix4(_M.multiplyMatrices(F, _L));
    app.world.add(plate);
  }
}

// 离点 p 最近的外墙，和 p 在这面墙上的横坐标 u
function nearestFace(edges, p){
  let best = null, bd = Infinity;
  for (const e of edges){
    if (!e.outer) continue;
    const dx = e.b[0] - e.a[0], dz = e.b[1] - e.a[1];
    const t = THREE.MathUtils.clamp(((p[0] - e.a[0]) * dx + (p[1] - e.a[1]) * dz) / (e.len * e.len), 0, 1);
    const d = Math.hypot(p[0] - e.a[0] - dx * t, p[1] - e.a[1] - dz * t);
    if (d < bd){ bd = d; best = e; }
  }
  const [nx, nz] = best.n;
  return { e: best, u: (p[0] - best.mid[0]) * nz - (p[1] - best.mid[1]) * nx };
}

// 墙体：每条边一块竖直的四边形（贴污渍图，u 按沿墙累计长度），收进合并缓冲
function pushWalls(W, edges, roofY){
  let s0 = 0;
  for (const e of edges){
    const [ax, az] = e.a, [bx, bz] = e.b, [nx, nz] = e.n;
    // (b - a) × 上 = (-dz, 0, dx)，和 n 同向时 a0 b0 b1 是正面朝外的逆时针
    const flip = (-(bz - az) * nx + (bx - ax) * nz) < 0;
    const [p, q] = flip ? [e.b, e.a] : [e.a, e.b];
    const n0 = W.pos.length / 3, u0 = s0 / TEX_M, u1 = (s0 + e.len) / TEX_M, v1 = roofY / TEX_M;
    W.pos.push(p[0], 0, p[1], q[0], 0, q[1], q[0], roofY, q[1], p[0], roofY, p[1]);
    for (let k = 0; k < 4; k++) W.nrm.push(nx, 0, nz);
    W.uv.push(u0, 0, u1, 0, u1, v1, u0, v1);
    W.idx.push(n0, n0 + 1, n0 + 2, n0, n0 + 2, n0 + 3);
    s0 += e.len;
  }
}
// 屋面：带洞的多边形三角化，放在 roofY
function pushRoof(Rf, rings, roofY, col){
  const shape = new THREE.Shape(rings[0].map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of rings.slice(1)) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2); g.translate(0, roofY, 0);
  const p = g.attributes.position, n0 = Rf.pos.length / 3;
  for (let i = 0; i < p.count; i++){ Rf.pos.push(p.getX(i), p.getY(i), p.getZ(i)); Rf.nrm.push(0, 1, 0); Rf.col.push(col.r, col.g, col.b); }
  const ix = g.index.array;
  // ShapeGeometry 的三角形正面朝 +z，绕 x 轴转过来正面朝上，绕向不用改
  for (let i = 0; i < ix.length; i++) Rf.idx.push(n0 + ix[i]);
  g.dispose();
}

export function footprintBuilding(app, opts){
  const { floorH = 3.9, seed = 1, litRate = 0.5, roofKit = true } = opts;
  const S0 = typeof opts.style === 'object' ? { ...STYLES.hall, ...opts.style } : STYLES[opts.style || 'hall'] || STYLES.hall;
  const S = { ...S0, cTrim: C(S0.trim), cPil: C(S0.pil), cGroove: C(S0.groove), cPlinth: C(S0.plinth), cCap: C(S0.cap), cMull: C(S0.mull), cStep: C(S0.step), cCol: C(S0.col) };
  const floors = opts.floors ?? (opts.height ? Math.max(1, Math.round(opts.height / floorH)) : 5);
  const roofY = floors * floorH + 0.2, H = roofY + S.parapet;
  const rings = opts.rings.map(cleanRing).filter(r => r.length >= 3);
  const edges = edgesOf(rings), rotY = mainRotY(edges);
  const st = stateOf(app), B = st.B, rnd = mulberry32(seed);
  const o = { S, floors, floorH, roofY, litRate, wallC: C(S.wall).multiplyScalar(1.02), skips: [] };

  // 正门和楼梯间先占位，立面排窗时跳过
  const ens = (Array.isArray(opts.entrance) ? opts.entrance : opts.entrance ? [opts.entrance] : []).map(en => ({ w: 9.5, depth: 3.6, ...en, ...nearestFace(edges, en.at) }));
  const sts = (opts.stairs || []).map(t => ({ w: 4.2, out: 0.9, extra: 0.6, ...t, ...nearestFace(edges, t.at) }));
  for (const en of ens) o.skips.push({ e: en.e, u0: en.u - en.w / 2, u1: en.u + en.w / 2, fMax: 0 });
  for (const t of sts) o.skips.push({ e: t.e, u0: t.u - t.w / 2 - 0.4, u1: t.u + t.w / 2 + 0.4, fMax: 99 });

  for (const e of edges) emitFace(B, o, e, edgeFrame(e), rnd);
  for (const t of sts) emitStair(B, o, edgeFrame(t.e), t, rnd);
  for (const en of ens) emitEntrance(app, B, o, edgeFrame(en.e), en);

  // 墙体和屋面
  const W = st.walls.get(S.wall) || { pos: [], nrm: [], uv: [], idx: [] };
  st.walls.set(S.wall, W);
  pushWalls(W, edges, roofY);
  pushRoof(st.roof, rings, roofY, C(S.roof));

  // 自由视角：楼身切成矩形碰撞盒，屋面（女儿墙顶）可以站
  const rects = rectCover(rings, rotY);
  for (const r of rects) addCollider(app, { x: r.x, z: r.z, rotY, hx: r.hx, hz: r.hz, y1: H });
  const cRot = Math.cos(rotY), sRot = Math.sin(rotY);
  const onFace = (e, u, n) => [e.mid[0] + e.n[1] * u + e.n[0] * n, e.mid[1] - e.n[0] * u + e.n[1] * n];
  const faceRot = (e) => Math.atan2(e.n[0], e.n[1]);   // 让局部 +z 朝 n 的 rotY
  for (const t of sts){
    const [x, z] = onFace(t.e, t.u, t.out / 2);
    addCollider(app, { x, z, rotY: faceRot(t.e), hx: t.w / 2 + 0.15, hz: t.out / 2 + 0.1, y1: roofY + t.extra * floorH });
  }
  for (const en of ens){
    const fr = faceRot(en.e), d = en.depth;
    const [x, z] = onFace(en.e, en.u, d / 2);
    addCollider(app, { x, z, rotY: fr, hx: en.w / 2 + 0.05, hz: d / 2, y0: 4.3, y1: 4.95 });
    for (const s of [-1, 1]){
      const [cx, cz] = onFace(en.e, en.u + s * (en.w / 2 - 0.6), d - 0.6);
      addCollider(app, { x: cx, z: cz, rotY: fr, hx: 0.3, hz: 0.3, y1: 4.3, top: false });
    }
  }

  // 屋面设备：空调机组（矮）和出屋面的楼梯间小屋，摆在离墙 4 m 以外的屋面上
  if (roofKit){
    const loc = rings.map(r => r.map(p => toLocal(cRot, sRot, p)));
    const lx = loc.flat().map(p => p[0]), lz = loc.flat().map(p => p[1]);
    const bb = [Math.min(...lx), Math.max(...lx), Math.min(...lz), Math.max(...lz)];
    const ringA = (r) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    const area = rings.reduce((A, r, ri) => A + (ri ? -1 : 1) * ringA(r), 0);
    const nEq = THREE.MathUtils.clamp(Math.round(area / 900), 1, 14), nSt = THREE.MathUtils.clamp(Math.round(area / 2500), 1, 6);
    const clear = (x, z, m) => inRings(x, z, rings) && edges.every(e => {
      const dx = e.b[0] - e.a[0], dz = e.b[1] - e.a[1];
      const t = THREE.MathUtils.clamp(((x - e.a[0]) * dx + (z - e.a[1]) * dz) / (e.len * e.len), 0, 1);
      return Math.hypot(x - e.a[0] - dx * t, z - e.a[1] - dz * t) > m;
    });
    const F0 = new THREE.Matrix4();
    for (let k = 0, tries = 0; k < nEq + nSt && tries < 400; tries++){
      const isSt = k < nSt;
      const w = isSt ? 4 + rnd() * 2 : 2 + rnd() * 3, d = isSt ? 3.5 + rnd() * 1.5 : 1.4 + rnd() * 1.2, h = isSt ? 3.0 : 0.9 + rnd() * 0.8;
      const [x, z] = toWorld(cRot, sRot, bb[0] + rnd() * (bb[1] - bb[0]), bb[2] + rnd() * (bb[3] - bb[2]));
      if (!clear(x, z, Math.max(w, d) / 2 + 3.5)) continue;
      F0.makeRotationY(rotY).setPosition(x, 0, z);
      box(B.trim, F0, 0, w, roofY - 0.1, roofY + h, -d / 2, d / 2, isSt ? o.wallC : C(S.equip));
      if (isSt) box(B.trim, F0, 0, w + 0.3, roofY + h, roofY + h + 0.2, -d / 2 - 0.15, d / 2 + 0.15, S.cCap);
      addCollider(app, { x, z, rotY, hx: w / 2, hz: d / 2, y0: roofY, y1: roofY + h + (isSt ? 0.2 : 0) });
      k++;
    }
  }

  st.dirty = true;
  return { roofY, H, rotY, edges };
}

/* ---------- 第一次 onApply 时把所有楼建成网格 ---------- */
const apps = new WeakMap();
function stateOf(app){
  let st = apps.get(app);
  if (st) return st;
  mats();
  st = { B: { trim: new Buf(), glass: new Buf() }, walls: new Map(), roof: { pos: [], nrm: [], col: [], idx: [] }, dirty: false, meshes: [] };
  apps.set(app, st);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const flat = (D, uvOrCol, k) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(D.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(D.nrm, 3));
    g.setAttribute(k, new THREE.Float32BufferAttribute(uvOrCol, k === 'uv' ? 2 : 3));
    g.setIndex(D.idx); g.computeBoundingSphere();
    return g;
  };
  app.onApply((cur) => {
    if (st.dirty){
      st.dirty = false;
      for (const m of st.meshes){ m.removeFromParent(); m.geometry !== geo && m.geometry.dispose(); m.dispose?.(); }
      st.meshes = [];
      for (const [k, mat, cast] of [['trim', trimMat, true], ['glass', glassMat, false]]){
        const buf = st.B[k];
        if (!buf.n) continue;
        const im = new THREE.InstancedMesh(geo, mat, buf.n);
        im.instanceMatrix.array.set(buf.m);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(buf.c), 3);
        im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere();
        app.world.add(im); st.meshes.push(im);
      }
      for (const [wall, W] of st.walls){
        const m = mesh(flat(W, W.uv, 'uv'), wallMat(wall));
        app.world.add(m); st.meshes.push(m);
      }
      if (st.roof.idx.length){
        const m = mesh(flat(st.roof, st.roof.col, 'color'), roofMat);
        app.world.add(m); st.meshes.push(m);
      }
    }
    glassMat.emissiveIntensity = cur.night * 1.15;
    snowU.uSnow.value = cur.snow;
  });
  return st;
}
