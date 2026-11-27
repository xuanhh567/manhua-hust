// 老式宿舍楼：墙体是一个盒子，只贴墙色和污渍；窗、阳台、空调外机、腰线、勒脚、雨水管、女儿墙压顶、单元门、
// 楼梯间和水箱都是真几何，墨线能勾出轮廓。所有楼的部件按材质收进 5 个 InstancedMesh，第一次 onApply（第一帧渲染前）统一建；
// 夜里窗户按实例色亮灯，冬天所有朝上的面（屋顶、阳台、窗台、腰线、空调顶）积雪
import { THREE, C, mulberry32, toon, mesh, canvasTex, emissiveByInstanceColor } from './ctx.js';
import { SNOW } from './season.js';

/* ---------- 尺寸（米）：照老宿舍楼的真实比例 ---------- */
const FLOOR = 3;                       // 层高
const BAY = 3.3;                       // 开间（一间宿舍宽）
const WIN_W = 1.5, WIN_H = 1.6;        // 窗洞（玻璃）宽高
const SILL_Y = 0.9;                    // 玻璃下沿离本层楼板
const FR = 0.1, FR_D = 0.12;           // 窗套宽、凸出墙面
const GLASS_N = 0.015;                 // 玻璃离墙面（窗套比玻璃凸出约 0.1 m）
const BAND_H = 0.18, BAND_D = 0.07;    // 每层腰线
const PLINTH_H = 0.7, PLINTH_D = 0.035;// 勒脚
const PARAPET = 0.4;                   // 女儿墙高出屋面
const TEX_M = 8;                       // 墙面污渍贴图一张覆盖 8 m
const LIT_RATE = 0.42, BAL_RATE = 0.22, AC_RATE = 0.38;

/* ---------- 颜色 ---------- */
const TRIM = C('#e6e1d7'), FRAME = C('#e9e6df'), PLINTH = C('#a8a39a'), ROOF = C('#8e8a85');
const PIPE = C('#9c968c'), TANK = C('#cdc6ba'), DOOR = C('#4a5550'), STEP = C('#bdb6aa'), IRON = C('#8a857c');
const AC = C('#ebe9e3'), DARK = C('#000000');
const LIT = [C('#ffc96a'), C('#ffe7b0')], DOOR_LIT = C('#ffd890');
const BALC = ['#e4ded3', '#ddd6c8', '#e9e4da'].map(C);
const CLOTH = ['#c95b4f', '#f0f0f0', '#6f8fb8', '#d9b443'].map(C);

/* ---------- 冬天积雪：世界法线朝上的面混成雪色（插在 lights_toon_fragment 之前，那里会把 diffuseColor 拷进 material） ---------- */
const snowU = { uSnow: { value: 0 }, uSnowC: { value: SNOW } };
function snowTop(sh){
  Object.assign(sh.uniforms, snowU);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uSnow; uniform vec3 uSnowC;')
    .replace('#include <lights_toon_fragment>', `float snowTop = smoothstep(0.55, 0.85, inverseTransformDirection(normal, viewMatrix).y) * uSnow;
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowTop);
      #include <lights_toon_fragment>`);
}

/* ---------- 贴图：墙面污渍（白底，乘墙色，四方连续）、玻璃反光、空调外机正面 ---------- */
let stainT, glassT, acT;
function stainTex(){
  if (stainT) return stainT;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const rnd = mulberry32(5);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  // 水泥墙面的轻微污渍
  for (let i = 0; i < 70; i++){ g.fillStyle = `rgba(60,55,50,${rnd() * 0.04})`; g.fillRect(rnd() * S, rnd() * S, 6 + rnd() * 18, 10 + rnd() * 40); }
  // 雨水冲刷的竖向淡痕
  for (let i = 0; i < 12; i++){ g.fillStyle = `rgba(70,62,55,${0.015 + rnd() * 0.025})`; g.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 5, 40 + rnd() * 110); }
  stainT = canvasTex(c); stainT.wrapS = stainT.wrapT = THREE.RepeatWrapping;
  return stainT;
}
function glassTex(){
  if (glassT) return glassT;
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#5f7784'; g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.beginPath(); g.moveTo(0, S * 0.55); g.lineTo(S * 0.42, 0); g.lineTo(S * 0.62, 0); g.lineTo(0, S * 0.88); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.12)';
  g.beginPath(); g.moveTo(S * 0.5, S); g.lineTo(S, S * 0.4); g.lineTo(S, S * 0.52); g.lineTo(S * 0.62, S); g.closePath(); g.fill();
  return (glassT = canvasTex(c));
}
// 正面只用 u∈[0, 54/64]；右边 10 px 留白给其余五个面
function acTex(){
  if (acT) return acT;
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 2; g.strokeRect(1, 1, 52, S - 2);
  g.fillStyle = 'rgba(0,0,0,0.3)'; g.beginPath(); g.arc(21, 32, 17, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1.2;
  for (const r of [6, 11, 15]){ g.beginPath(); g.arc(21, 32, r, 0, Math.PI * 2); g.stroke(); }
  g.fillStyle = 'rgba(0,0,0,0.16)'; for (let x = 41; x < 51; x += 3) g.fillRect(x, 8, 1.3, S - 16);
  return (acT = canvasTex(c));
}

/* ---------- 共用材质 ---------- */
// 窗套、腰线、阳台、压顶、门、屋面……全靠实例色区分
const trimMat = toon(0xffffff); trimMat.onBeforeCompile = snowTop;
const pipeMat = toon(0xffffff); pipeMat.onBeforeCompile = snowTop;
let acMat, glassMat;
// 玻璃：漫反射只用贴图，不乘实例色；自发光乘实例色（黑 = 不亮灯）
function getGlassMat(){
  if (glassMat) return glassMat;
  glassMat = toon(0xffffff, { map: glassTex(), emissive: 0xffffff, emissiveIntensity: 0 });
  glassMat.onBeforeCompile = (sh) => {
    emissiveByInstanceColor(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '');
  };
  return glassMat;
}
function getAcMat(){
  if (!acMat){ acMat = toon(0xffffff, { map: acTex() }); acMat.onBeforeCompile = snowTop; }
  return acMat;
}
const wallMats = new Map();
function wallMat(wall){
  const k = String(wall);
  if (!wallMats.has(k)) wallMats.set(k, toon(wall, { map: stainTex() }));
  return wallMats.get(k);
}

/* ---------- 共用几何 ---------- */
// 一组盒子合成一块几何，去掉贴墙的 -z 面（BoxGeometry 面顺序 +x −x +y −y +z −z，每面 4 个顶点 6 个索引）
function mergeBoxes(list){
  const pos = [], nor = [], idx = [];
  for (const [cx, cy, cz, sx, sy, sz] of list){
    const b = new THREE.BoxGeometry(sx, sy, sz).translate(cx, cy, cz);
    const p = b.attributes.position.array, n = b.attributes.normal.array, ix = b.index.array, base = pos.length / 3;
    for (let i = 0; i < 60; i++){ pos.push(p[i]); nor.push(n[i]); }
    for (let i = 0; i < 30; i++) idx.push(ix[i] + base);
    b.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
// 窗：原点在玻璃中心、墙面上，+z 朝外。窗套凸出 0.12，中梃和横档 0.08，窗台板凸出 0.22
function windowGeo(){
  const W = WIN_W, H = WIN_H, TR = H / 2 - 0.5;
  return mergeBoxes([
    [0, H / 2 + FR / 2, FR_D / 2, W + 2 * FR, FR, FR_D],
    [0, -H / 2 - FR / 2, FR_D / 2, W + 2 * FR, FR, FR_D],
    [-(W / 2 + FR / 2), 0, FR_D / 2, FR, H, FR_D],
    [W / 2 + FR / 2, 0, FR_D / 2, FR, H, FR_D],
    [0, (TR - H / 2) / 2, 0.04, 0.05, TR + H / 2, 0.08],     // 中梃（横档以下）
    [0, TR, 0.04, W, 0.06, 0.08],                            // 横档（上面是亮子）
    [0, -H / 2 - FR - 0.04, 0.11, W + 2 * FR + 0.2, 0.08, 0.22], // 窗台板
  ]);
}
// 空调外机：单位盒，正面 +z 贴图，其余面取贴图右边留白
function acGeo(){
  const g = new THREE.BoxGeometry(1, 1, 1), uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++){
    if (i >= 16 && i < 20) uv.setX(i, uv.getX(i) * 54 / 64);
    else uv.setXY(i, 60 / 64, 0.5);
  }
  return g;
}
let GEO;
function geos(){
  return GEO || (GEO = {
    trim: new THREE.BoxGeometry(1, 1, 1),
    win: windowGeo(),
    glass: new THREE.PlaneGeometry(1, 1),
    pipe: new THREE.CylinderGeometry(1, 1, 1, 10),
    ac: acGeo(),
  });
}
// 墙体：UV 按米计（一张贴图 TEX_M 米，四方连续），各面污渍密度一致
function bodyGeo(depth, h, len){
  const g = new THREE.BoxGeometry(depth, h, len);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++){
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, z / TEX_M, y / TEX_M);
    else if (Math.abs(n.getZ(i)) > 0.5) uv.setXY(i, x / TEX_M, y / TEX_M);
    else uv.setXY(i, x / TEX_M, z / TEX_M);
  }
  return g;
}

/* ---------- 实例收集 ---------- */
const _L = new THREE.Matrix4(), _M = new THREE.Matrix4(), _P = new THREE.Vector3(), _Q = new THREE.Vector3(), _c = new THREE.Color();
class Buf {
  constructor(){ this.m = []; this.c = []; }
  put(M, col){ const e = M.elements; for (let i = 0; i < 16; i++) this.m.push(e[i]); this.c.push(col.r, col.g, col.b); }
  get n(){ return this.c.length / 3; }
}
// 立面坐标系 F 里放一个盒子：u 沿墙，v 竖直（从地面算），n 朝外（墙面为 0）
function box(buf, F, u, w, v0, v1, n0, n1, col){
  _L.makeScale(w, v1 - v0, n1 - n0).setPosition(u, (v0 + v1) / 2, (n0 + n1) / 2);
  buf.put(_M.multiplyMatrices(F, _L), col);
}
// 楼的局部坐标系 G 里放一个盒子（中心 + 尺寸）
function boxL(buf, G, x, y, z, sx, sy, sz, col){
  _L.makeScale(sx, sy, sz).setPosition(x, y, z);
  buf.put(_M.multiplyMatrices(G, _L), col);
}
// 一圈围着墙体外轮廓的条带：a 往外挑，b 往里收
function ring(buf, G, hx, hz, y0, y1, a, b, col){
  const t = a + b, ym = (y0 + y1) / 2, hh = y1 - y0;
  for (const s of [-1, 1]){
    boxL(buf, G, s * (hx + (a - b) / 2), ym, 0, t, hh, 2 * (hz + a), col);
    boxL(buf, G, 0, ym, s * (hz + (a - b) / 2), 2 * (hx - b), hh, t, col);
  }
}

// 这一面正前方被别的楼挡住的高度：沿墙取三个点，各往外探 1–4 m，取最低的那个遮挡高度
function occlusion(F, W, self, foot){
  let occ = Infinity;
  for (const u of [-0.35 * W, 0, 0.35 * W]){
    let best = 0;
    for (const s of [1, 2.5, 4]){
      _P.set(u, 0, s).applyMatrix4(F);
      for (const o of foot){
        if (o === self) continue;
        _Q.copy(_P).applyMatrix4(o.inv);
        if (Math.abs(_Q.x) <= o.hx && Math.abs(_Q.z) <= o.hz) best = Math.max(best, o.h);
      }
    }
    occ = Math.min(occ, best);
  }
  return occ;
}

function putWindow(B, F, u, vc, lit){
  _L.makeTranslation(u, vc, 0); B.win.put(_M.multiplyMatrices(F, _L), FRAME);
  _L.makeScale(WIN_W, WIN_H, 1).setPosition(u, vc, GLASS_N); B.glass.put(_M.multiplyMatrices(F, _L), lit || DARK);
}

// 单元门：门洞用凸出 0.3 m 的门套做出内凹感，门扇贴墙；上面亮子（夜里常亮）和雨棚，底下一级台阶
function putDoor(B, F, u, bay){
  const T = B.trim, cw = Math.min(2.8, bay - 0.3);
  box(T, F, u, 2.4, 0, 0.15, 0, 0.6, STEP);
  box(T, F, u - 0.4, 0.78, 0.15, 2.25, 0.02, 0.06, DOOR);
  box(T, F, u + 0.4, 0.78, 0.15, 2.25, 0.02, 0.06, DOOR);
  box(T, F, u, 1.6, 2.25, 2.3, 0.02, 0.07, DOOR);
  _L.makeScale(1.56, 0.32, 1).setPosition(u, 2.45, 0.02); B.glass.put(_M.multiplyMatrices(F, _L), DOOR_LIT);
  for (const s of [-1, 1]) box(T, F, u + s * 0.91, 0.22, 0.15, 2.85, 0, 0.3, TRIM);
  box(T, F, u, 2.04, 2.62, 2.85, 0, 0.3, TRIM);
  box(T, F, u, cw, 2.85, 3.0, 0, 1.3, TRIM);
  box(T, F, u, cw, 2.72, 3.04, 1.2, 1.32, TRIM);
}

// 阳台：凸出楼板 + 实心栏板 + 压顶，三成晾着衣服
function putBalcony(B, F, u, y0, bay, rnd){
  const T = B.trim, bw = Math.min(2.6, bay - 0.5), bd = 1.2, col = BALC[Math.floor(rnd() * BALC.length)];
  box(T, F, u, bw, y0 - 0.14, y0 + 0.02, 0, bd, TRIM);
  box(T, F, u, bw, y0 + 0.02, y0 + 1.0, bd - 0.08, bd, col);
  for (const s of [-1, 1]) box(T, F, u + s * (bw / 2 - 0.04), 0.08, y0 + 0.02, y0 + 1.0, 0, bd - 0.08, col);
  box(T, F, u, bw + 0.04, y0 + 1.0, y0 + 1.06, bd - 0.11, bd + 0.03, TRIM);
  if (rnd() < 0.35){
    box(T, F, u, bw - 0.3, y0 + 2.3, y0 + 2.33, 0.75, 0.78, IRON);
    const k = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < k; i++){
      const w = 0.3 + rnd() * 0.2, x = u + (rnd() - 0.5) * (bw - 0.9);
      box(T, F, x, w, y0 + 2.28 - 0.45 - rnd() * 0.3, y0 + 2.28, 0.74, 0.78, CLOTH[Math.floor(rnd() * CLOTH.length)]);
    }
  }
}

// 空调外机：挂在窗下（窗台板和腰线之间），两根角钢托架
function putAC(B, F, u, y0){
  _L.makeScale(0.8, 0.55, 0.3).setPosition(u, y0 + 0.16 + 0.275, 0.06 + 0.15);
  B.ac.put(_M.multiplyMatrices(F, _L), AC);
  for (const s of [-1, 1]) box(B.trim, F, u + s * 0.3, 0.04, y0 + 0.12, y0 + 0.16, 0, 0.38, IRON);
}

function emitFace(B, b, f, F, occH, rnd){
  const T = B.trim, W = f.w, nb = Math.max(1, Math.round(W / BAY)), bay = W / nb;
  const front = f.kind === 'front', main = f.kind !== 'end';
  const withWin = f.kind !== 'back' || b.back;
  const doorBay = front ? Math.floor(nb / 2) : -1;
  const uOf = (k) => -W / 2 + (k + 0.5) * bay;
  // 勒脚（正面在门口断开）；两端多伸出一点包住墙角
  const e = W / 2 + PLINTH_D;
  if (doorBay >= 0){
    const ud = uOf(doorBay), a = ud - 1.2, c = ud + 1.2;
    if (a + e > 0.05) box(T, F, (-e + a) / 2, a + e, 0, PLINTH_H, 0, PLINTH_D, PLINTH);
    if (e - c > 0.05) box(T, F, (c + e) / 2, e - c, 0, PLINTH_H, 0, PLINTH_D, PLINTH);
  } else box(T, F, 0, 2 * e, 0, PLINTH_H, 0, PLINTH_D, PLINTH);
  for (let fl = 0; fl < b.floors; fl++){
    if ((fl + 1) * FLOOR <= occH) continue;     // 被隔壁楼挡死的楼层不出细节
    const y0 = fl * FLOOR;
    if (fl > 0) box(T, F, 0, W + 2 * BAND_D, y0 - BAND_H / 2, y0 + BAND_H / 2, 0, BAND_D, TRIM);
    if (!withWin) continue;
    for (let k = 0; k < nb; k++){
      const u = uOf(k);
      if (fl === 0 && k === doorBay){ putDoor(B, F, u, bay); continue; }
      const lit = rnd() < LIT_RATE ? LIT[rnd() < 0.75 ? 0 : 1] : null;
      putWindow(B, F, u, y0 + SILL_Y + WIN_H / 2, lit);
      if (k === doorBay || fl === 0) continue;   // 楼梯间那一列和一楼不挂阳台、空调
      if (main && rnd() < BAL_RATE) putBalcony(B, F, u, y0, bay, rnd);
      else if (rnd() < AC_RATE) putAC(B, F, u + (rnd() < 0.5 ? -0.32 : 0.32), y0);
    }
  }
  // 雨水管：正面、背面各两根，落在开间分界上，避开窗、阳台和雨棚；顶上一个雨水斗
  if (main && occH <= 0){
    const us = nb >= 3 ? [-W / 2 + bay, W / 2 - bay] : nb === 2 ? [0] : [W / 2 - 0.25];
    for (const u of us){
      const top = b.h - 0.6;
      _L.makeScale(0.055, top, 0.055).setPosition(u, top / 2, 0.14); B.pipe.put(_M.multiplyMatrices(F, _L), PIPE);
      box(T, F, u, 0.26, top, b.h - 0.3, 0.02, 0.26, PIPE);
    }
  }
}

function emitBuilding(B, b, foot){
  const rnd = mulberry32(b.seed), G = b.g.matrix, hx = b.depth / 2, hz = b.len / 2, T = B.trim;
  const faces = [
    { kind: 'front', th: b.face * Math.PI / 2, half: hx, w: b.len },
    { kind: 'end', th: 0, half: hz, w: b.depth },
    { kind: 'end', th: Math.PI, half: hz, w: b.depth },
    { kind: 'back', th: -b.face * Math.PI / 2, half: hx, w: b.len },
  ];
  const self = foot.find(o => o.b === b);
  for (const f of faces){
    _L.makeRotationY(f.th).setPosition(Math.sin(f.th) * f.half, 0, Math.cos(f.th) * f.half);
    const F = new THREE.Matrix4().multiplyMatrices(G, _L);
    emitFace(B, b, f, F, occlusion(F, f.w, self, foot), rnd);
  }
  // 屋顶：女儿墙（墙色）、压顶（挑出 0.1）、屋面、楼梯间、水箱
  const wallC = _c.set(b.wall).multiplyScalar(0.97).clone();
  ring(T, G, hx, hz, b.roofY, b.h - 0.12, 0, 0.16, wallC);
  ring(T, G, hx, hz, b.h - 0.14, b.h, 0.1, 0.22, TRIM);
  boxL(T, G, 0, b.roofY + 0.03, 0, 2 * (hx - 0.16), 0.06, 2 * (hz - 0.16), ROOF);
  const r0 = b.roofY + 0.06, sx = -b.face * 0.9, sz = b.len * 0.22;
  boxL(T, G, sx, r0 + 1.3, sz, 2.4, 2.6, 3.2, wallC);
  boxL(T, G, sx, r0 + 2.66, sz, 2.7, 0.12, 3.5, ROOF);
  const tx = b.face * 0.6, tz = -b.len * 0.26;
  for (const s of [-1, 1]) boxL(T, G, tx, r0 + 0.15, tz + s * 0.45, 1.9, 0.3, 0.25, STEP);
  _L.makeScale(0.85, 1.5, 0.85).setPosition(tx, r0 + 0.3 + 0.75, tz); B.pipe.put(_M.multiplyMatrices(G, _L), TANK);
}

// 把所有楼的部件建成 InstancedMesh（重复调用时先拆掉旧的）
function rebuild(app, st){
  st.dirty = false;
  for (const m of st.meshes){ m.removeFromParent(); m.dispose(); }
  st.meshes = [];
  const B = { trim: new Buf(), win: new Buf(), glass: new Buf(), pipe: new Buf(), ac: new Buf() };
  const foot = st.list.map((b) => { b.g.updateMatrix(); return { b, inv: b.g.matrix.clone().invert(), hx: b.depth / 2, hz: b.len / 2, h: b.h }; });
  for (const b of st.list) emitBuilding(B, b, foot);
  const G = geos();
  const spec = [
    ['trim', trimMat, true], ['win', trimMat, false], ['glass', getGlassMat(), false], ['pipe', pipeMat, true], ['ac', getAcMat(), true],
  ];
  for (const [k, mat, cast] of spec){
    const buf = B[k], n = buf.n;
    if (!n) continue;
    const im = new THREE.InstancedMesh(G[k], mat, n);
    im.instanceMatrix.array.set(buf.m);
    im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(buf.c), 3);
    im.castShadow = cast; im.receiveShadow = true;
    im.computeBoundingSphere();
    app.world.add(im); st.meshes.push(im);
  }
}

const apps = new WeakMap();
function stateOf(app){
  let st = apps.get(app);
  if (!st){
    st = { list: [], meshes: [], dirty: false };
    apps.set(app, st);
    app.onApply((cur) => {
      if (st.dirty) rebuild(app, st);
      if (glassMat) glassMat.emissiveIntensity = cur.night * 1.25;
      snowU.uSnow.value = cur.snow;
    });
  }
  return st;
}

// 立刻把已登记的楼的部件建出来（一般不用调：第一次 onApply 会自动建；只有要在第一帧之前读部件网格时才需要）
export function flushBuildings(app){
  const st = apps.get(app);
  if (st && st.dirty) rebuild(app, st);
}

// 自由视角的碰撞盒：绕 y 轴转过 rotY 的竖直盒子，登记到 app.colliders（nav.js 每帧和它们做圆柱-盒子碰撞）。
//   x, z：楼的原点（世界坐标）；lx, lz：盒子中心在楼的局部坐标里的偏移；hx, hz：局部 x、z 方向的半宽
//   y0, y1：盒子底和顶（世界 y）；y0 缺省到地下，悬空的东西（雨棚、挑檐）给 y0，人可以从底下走过
//   top：缺省为真，从上面落下来时盒顶可以站人；为假时只当墙（比如墙外一圈阳台的包络，免得站在半空）
// 返回登记的那一项 { x, z, c, s, hx, hz, y0, y1, top }（x、z 已换成盒子中心的世界坐标，c、s 是 rotY 的余弦、正弦）
export function addCollider(app, { x, z, rotY = 0, lx = 0, lz = 0, hx, hz, y0 = -Infinity, y1, top = true }){
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const o = { x: x + c * lx + s * lz, z: z - s * lx + c * lz, c, s, hx, hz, y0, y1, top };
  (app.colliders || (app.colliders = [])).push(o);
  return o;
}

// 长边沿局部 z，正面朝局部 ±x（face = 1 或 -1）；rotY 把整栋楼转到别的朝向。
// back: true 时背面也开窗（默认背面只有腰线、勒脚和雨水管，省顶点）。
// 部件按调用时（准确说是第一次 onApply 时）返回的 Group 的位置和朝向摆放，之后再移动 Group，部件不会跟着动。
export function building(app, { x, z, len, depth, floors, face, wall, seed, rotY = 0, back = false }){
  const st = stateOf(app);
  const roofY = floors * FLOOR + 0.2, h = roofY + PARAPET;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY;
  const body = mesh(bodyGeo(depth, roofY, len), wallMat(wall)); body.position.y = roofY / 2; g.add(body);
  app.world.add(g);
  st.list.push({ g, len, depth, floors, face, wall, seed, roofY, h, back });
  // 自由视角不穿楼：墙体（顶到女儿墙）、屋顶楼梯间（和 emitBuilding 里的尺寸对应）；
  // 正面（背面开窗时也算）二楼以上挑出的阳台（1.2 m）、空调和单元门雨棚包成一层只挡不站的外壳，飞着贴墙走时不会钻进阳台
  const hx = depth / 2, hz = len / 2, OUT = 1.25;
  addCollider(app, { x, z, rotY, hx, hz, y1: h });
  addCollider(app, { x, z, rotY, lx: -face * 0.9, lz: len * 0.22, hx: 1.35, hz: 1.75, y0: roofY, y1: roofY + 0.06 + 2.72 });
  if (floors > 1) addCollider(app, { x, z, rotY, lx: back ? 0 : face * OUT / 2, hx: hx + (back ? OUT : OUT / 2), hz, y0: FLOOR - 0.15, y1: roofY - 0.6, top: false });
  st.dirty = true;
  return g;
}
