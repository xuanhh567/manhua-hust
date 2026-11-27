// 新式教学楼（照西十二楼的实拍）：米黄色墙面，每层一道深色分格线，窗是凸出墙面的白色窗套（一开间三扇一组），
// 开间之间是浅色壁柱；凸出的楼梯间通高开竖向玻璃，比主楼高一层；正门有雨棚、柱子和台阶。
// 部件都是单位盒，按材质收进两个 InstancedMesh（实例色区分）；冬天朝上的面积雪，夜里教室亮灯
import { THREE, C, mulberry32, toon, mesh, canvasTex } from './ctx.js';
import { SNOW } from './season.js';
import { addCollider } from './building.js';

const BAY = 4.2;                       // 开间
const WIN_W = 3.0, WIN_H = 2.1, SILL = 0.95;
const FR = 0.16, FR_D = 0.34;          // 窗套宽、凸出墙面
const TEX_M = 8;

const TRIM = C('#f3eee3'), PIL = C('#efe1c2'), GROOVE = C('#b59a70'), PLINTH = C('#b8aa8f'), CAP = C('#f2e9d4');
const ROOF = C('#8f8b84'), STEP = C('#c9c1b2'), COL = C('#eee7d8'), MULL = C('#d8d4cc'), EQUIP = C('#b7b4ad');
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
  const rnd = mulberry32(12);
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

/* ---------- 共用材质 ---------- */
const trimMat = toon(0xffffff); trimMat.onBeforeCompile = snowTop; trimMat.customProgramCacheKey = () => 'hall-trim';
let glassMat;
function getGlassMat(){
  if (glassMat) return glassMat;
  glassMat = toon(0xffffff, { map: glassTex(), emissive: 0xffffff, emissiveIntensity: 0 });
  glassMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <color_fragment>', '')
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor;');
  };
  glassMat.customProgramCacheKey = () => 'hall-glass';
  return glassMat;
}
const wallMats = new Map();
function wallMat(wall){
  const k = String(wall);
  if (!wallMats.has(k)) wallMats.set(k, toon(wall, { map: stainTex() }));
  return wallMats.get(k);
}
function bodyGeo(sx, sy, sz){
  const g = new THREE.BoxGeometry(sx, sy, sz);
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
function faceFrame(G, th, half){
  _L.makeRotationY(th).setPosition(Math.sin(th) * half, 0, Math.cos(th) * half);
  return new THREE.Matrix4().multiplyMatrices(G, _L);
}

// 一组窗：白色窗套凸出墙面，玻璃退在里面，两根竖梃分成三扇
function windowSet(B, F, u, w, v0, h, lit){
  const T = B.trim;
  box(T, F, u, w + 2 * FR, v0 + h, v0 + h + FR, 0, FR_D, TRIM);
  box(T, F, u, w + 2 * FR + 0.1, v0 - FR, v0, 0, FR_D + 0.04, TRIM);
  for (const s of [-1, 1]) box(T, F, u + s * (w / 2 + FR / 2), FR, v0, v0 + h, 0, FR_D, TRIM);
  for (const s of [-1, 1]) box(T, F, u + s * w / 6, 0.07, v0, v0 + h, 0.02, 0.12, MULL);
  box(T, F, u, w, v0 + h * 0.72, v0 + h * 0.72 + 0.06, 0.02, 0.12, MULL);
  box(B.glass, F, u, w, v0, v0 + h, 0, 0.03, lit || DARK);
}

function emitFace(B, o, F, w, kind, rnd){
  const T = B.trim, H = o.H, fl = o.floors, FH = o.floorH;
  const nb = Math.max(1, Math.round(w / BAY)), bay = w / nb, uOf = (k) => -w / 2 + (k + 0.5) * bay;
  const e = w / 2 + 0.05;
  box(T, F, 0, 2 * e, 0, 0.9, 0, 0.05, PLINTH);
  for (let f = 1; f < fl; f++) box(T, F, 0, 2 * e, f * FH - 0.07, f * FH + 0.07, 0, 0.03, GROOVE);
  box(T, F, 0, 2 * e + 0.3, H - 0.4, H, 0, 0.16, CAP);
  if (kind === 'end'){
    // 山墙：正中一列窄窗（楼梯间）
    for (let f = 0; f < fl; f++) windowSet(B, F, 0, 1.2, f * FH + SILL + 0.3, 1.6, rnd() < o.litRate * 0.6 ? LIT[0] : null);
    return;
  }
  if (kind === 'back' && !o.back) return;
  // 壁柱：开间分界处通高
  for (let k = 0; k <= nb; k++) box(T, F, -w / 2 + k * bay, 0.5, 0.9, H - 0.4, 0, 0.12, PIL);
  // 教室常常整间亮灯：按「层 × 开间」随机亮
  const skip = (k, f) => kind === 'front' && o.skip.some(([u0, u1, fMax]) => f <= fMax && uOf(k) + bay / 2 > u0 && uOf(k) - bay / 2 < u1);
  for (let f = 0; f < fl; f++){
    for (let k = 0; k < nb; k++){
      if (skip(k, f)) continue;
      const lit = rnd() < o.litRate ? LIT[Math.floor(rnd() * LIT.length)] : null;
      windowSet(B, F, uOf(k), Math.min(WIN_W, bay - 0.9), f * FH + SILL, WIN_H, lit);
    }
  }
}

// 楼梯间：凸出正面 out 米，比主楼高 extra 层，正中通高竖向玻璃，每层一道横梃
function emitTower(B, o, F, t, rnd){
  const T = B.trim, Ht = o.H + t.extra * o.floorH, gw = t.w * 0.42;
  box(T, F, t.u, t.w, 0, Ht, 0, t.out, o.wallC);
  box(T, F, t.u, t.w + 0.1, 0, 0.9, t.out, t.out + 0.05, PLINTH);
  box(T, F, t.u, t.w + 0.3, Ht - 0.4, Ht, -0.15, t.out + 0.16, CAP);
  box(B.glass, F, t.u, gw, 1.2, Ht - 1.0, t.out, t.out + 0.03, rnd() < 0.7 ? LIT[1] : DARK);
  for (const s of [-1, 1]) box(T, F, t.u + s * (gw / 2 + 0.12), 0.24, 1.0, Ht - 0.8, t.out, t.out + 0.22, TRIM);
  for (let f = 1; f * o.floorH < Ht - 1.2; f++) box(T, F, t.u, gw, f * o.floorH - 0.05, f * o.floorH + 0.05, t.out, t.out + 0.1, MULL);
  // 楼梯间两侧的分格线接上主楼的
  for (let f = 1; f < o.floors; f++) for (const s of [-1, 1]) box(T, F, t.u + s * (t.w / 2 + 0.015), 0.03, f * o.floorH - 0.07, f * o.floorH + 0.07, 0, t.out, GROOVE);
}

// 正门：雨棚、两根柱子、三级台阶、玻璃门；雨棚正面挂楼名
function emitEntrance(app, B, o, F, en){
  const T = B.trim, w = en.w, d = en.depth || 4;
  box(T, F, en.u, w, 4.3, 4.75, 0, d, CAP);
  box(T, F, en.u, w + 0.1, 4.75, 4.95, d - 0.25, d, CAP);
  for (const s of [-1, 1]) box(T, F, en.u + s * (w / 2 - 0.6), 0.6, 0, 4.3, d - 0.9, d - 0.3, COL);
  for (let k = 0; k < 3; k++) box(T, F, en.u, w - 0.4 - k * 0.3, 0, 0.42 - k * 0.12, 0, d + 0.2 + k * 0.45, STEP);
  box(B.glass, F, en.u, w - 2.4, 0.15, 3.4, 0, 0.03, LIT[2]);
  box(T, F, en.u, w - 2.2, 3.4, 3.6, 0, 0.12, TRIM);
  for (const u of [-1.5, 0, 1.5]) box(T, F, en.u + u * (w - 2.4) / 3, 0.08, 0.15, 3.4, 0.02, 0.1, MULL);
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

// 长边沿局部 z，正面朝局部 +x；rotY 转到别的朝向。
// towers: [{ u, w, out, extra }]，entrance: { u, w, depth?, name? }：u 是面向正面时的横坐标（米，右为正，0 在正中）
// back: true 时背面也开窗；litRate 夜里亮灯的比例
export function hall(app, { x, z, len, depth, floors, floorH = 3.9, rotY = 0, wall = '#e9d7b1', seed = 1, towers = [], entrance = null, back = false, litRate = 0.5 }){
  const st = stateOf(app);
  const H = floors * floorH + 0.5;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY;
  const body = mesh(bodyGeo(depth, H, len), wallMat(wall)); body.position.y = H / 2; g.add(body);
  app.world.add(g); g.updateMatrixWorld(true);
  const G = g.matrix, rnd = mulberry32(seed), B = st.B;
  const o = { H, floors, floorH, back, litRate, wallC: C(wall).multiplyScalar(1.02), skip: [] };
  for (const t of towers) o.skip.push([t.u - t.w / 2 - 0.4, t.u + t.w / 2 + 0.4, 99]);
  if (entrance) o.skip.push([entrance.u - entrance.w / 2, entrance.u + entrance.w / 2, 0]);
  const hx = depth / 2, hz = len / 2;
  // 自由视角不穿楼（nav.js）：主楼、凸出的楼梯间、正门雨棚和两根柱子
  addCollider(app, { x, z, rotY, hx, hz, y1: H });
  for (const t of towers){
    const out = (t.out ?? 1.2) + 0.16;
    addCollider(app, { x, z, rotY, lx: hx + out / 2, lz: -t.u, hx: out / 2, hz: t.w / 2 + 0.15, y1: H + (t.extra ?? 1) * floorH });
  }
  if (entrance){
    const d = entrance.depth || 4, w = entrance.w;
    addCollider(app, { x, z, rotY, lx: hx + d / 2, lz: -entrance.u, hx: d / 2, hz: w / 2 + 0.05, y0: 4.3, y1: 4.95 });
    for (const s of [-1, 1]) addCollider(app, { x, z, rotY, lx: hx + d - 0.6, lz: -(entrance.u + s * (w / 2 - 0.6)), hx: 0.3, hz: 0.3, y1: 4.3, top: false });
  }
  emitFace(B, o, faceFrame(G, Math.PI / 2, hx), len, 'front', rnd);
  emitFace(B, o, faceFrame(G, -Math.PI / 2, hx), len, 'back', rnd);
  emitFace(B, o, faceFrame(G, 0, hz), depth, 'end', rnd);
  emitFace(B, o, faceFrame(G, Math.PI, hz), depth, 'end', rnd);
  const FF = faceFrame(G, Math.PI / 2, hx);
  for (const t of towers) emitTower(B, o, FF, { extra: 1, out: 1.2, ...t }, rnd);
  if (entrance) emitEntrance(app, B, o, FF, entrance);
  // 屋面和屋顶设备
  const RF = faceFrame(G, Math.PI / 2, 0);
  box(B.trim, RF, 0, len - 0.4, H - 0.45, H - 0.35, -hx + 0.2, hx - 0.2, ROOF);
  for (let k = 0; k < 3; k++) box(B.trim, RF, (rnd() - 0.5) * len * 0.6, 2 + rnd() * 3, H - 0.35, H + 0.9 + rnd() * 0.8, -hx * 0.5 - rnd(), -hx * 0.5 + 1.6, EQUIP);
  st.dirty = true;
  return g;
}

/* ---------- 第一次 onApply 时把所有楼的部件建成网格 ---------- */
const apps = new WeakMap();
function stateOf(app){
  let st = apps.get(app);
  if (st) return st;
  st = { B: { trim: new Buf(), glass: new Buf() }, dirty: false, meshes: [] };
  apps.set(app, st);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  app.onApply((cur) => {
    if (st.dirty){
      st.dirty = false;
      for (const m of st.meshes){ m.removeFromParent(); m.dispose(); }
      st.meshes = [];
      for (const [k, mat, cast] of [['trim', trimMat, true], ['glass', getGlassMat(), false]]){
        const buf = st.B[k];
        if (!buf.n) continue;
        const im = new THREE.InstancedMesh(geo, mat, buf.n);
        im.instanceMatrix.array.set(buf.m);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(buf.c), 3);
        im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere();
        app.world.add(im); st.meshes.push(im);
      }
    }
    if (glassMat) glassMat.emissiveIntensity = cur.night * 1.15;
    snowU.uSnow.value = cur.snow;
  });
  return st;
}
