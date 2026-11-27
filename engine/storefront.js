// 一层商铺和沿街小楼：橱窗、招牌灯箱或发光字、遮阳棚、卷帘门、楼上的窗，夜里按 cur.night 亮灯。
// 一条街上所有店铺按材质合并成 6 个网格（6 个 draw call）：
//   墙体和框架（toon，顶点色，冬天朝上的面积雪）、橱窗（店内画面拼成一张图集）、招牌（另一张图集）、
//   楼上的窗（顶点色，按 aLit 决定夜里亮不亮）、招牌和橱窗的辉光（加色混合，不写深度）。
// 每家店的橱窗和招牌都登记到 wet.js，湿地面上会映出它们的倒影，橱窗前的地面有暖光。
import { THREE, C, mulberry32, toon, canvasTex, glowTex } from './ctx.js';
import { SNOW } from './season.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addReflector } from './wet.js';
import { addCollider } from './building.js';

/* ---------- 合并：零件变换后写顶点色（和额外属性），最后合成一个几何 ---------- */
const _M = new THREE.Matrix4(), _L = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _E = new THREE.Euler(), _P = new THREE.Vector3(), _S = new THREE.Vector3(), _C = new THREE.Color();
export class Batch {
  // attrs：额外的单值属性名和缺省值，如 { aLit: 0 }
  constructor(attrs = {}){ this.geos = []; this.attrs = attrs; }
  // geo 不会被改动；M 是世界矩阵；color 可以是 null（白）；extra 给额外属性赋值
  add(geo, M, color, extra = {}){
    // 有索引和没索引的几何混在一起合不了，统一转成无索引
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(M);
    const n = g.attributes.position.count;
    _C.set(color ?? 0xffffff);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++){ col[i * 3] = _C.r; col[i * 3 + 1] = _C.g; col[i * 3 + 2] = _C.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const k in this.attrs) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n).fill(extra[k] ?? this.attrs[k]), 1));
    this.geos.push(g);
    return this;
  }
  build(){
    if (!this.geos.length) return null;
    const geo = mergeGeometries(this.geos, false);
    for (const g of this.geos) g.dispose();
    this.geos = [];
    return geo;
  }
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const PLANE = new THREE.PlaneGeometry(1, 1);
// F：街面坐标系（原点在立面底边正中，局部 +z 朝外，x 沿立面）；在其中放一个盒子
function boxAt(batch, F, cx, cy, cz, sx, sy, sz, color, rx = 0){
  _Q.setFromEuler(_E.set(rx, 0, 0));
  _L.compose(_P.set(cx, cy, cz), _Q, _S.set(sx, sy, sz));
  batch.add(BOX, _M.multiplyMatrices(F, _L), color);
}
// 平面（朝局部 +z），uv 映射到图集里的矩形 r = [u0, v0, u1, v1]
function planeAt(batch, F, cx, cy, cz, w, h, r, color = null, extra){
  const g = PLANE.clone();
  if (r){
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) ? r[2] : r[0], uv.getY(i) ? r[3] : r[1]);
  }
  _L.compose(_P.set(cx, cy, cz), _Q.identity(), _S.set(w, h, 1));
  batch.add(g, _M.multiplyMatrices(F, _L), color, extra);
  g.dispose();
}

/* ---------- 图集：店内画面和招牌都画在 canvas 上，按行装箱 ---------- */
function atlas(W, H){
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  let x = 0, y = 0, rowH = 0;
  return {
    c, g,
    // 分一块 w×h 像素，返回像素矩形和 uv 矩形（留 2 像素边，免得 mipmap 串色）
    alloc(w, h){
      if (x + w > W){ x = 0; y += rowH; rowH = 0; }
      if (y + h > H){ console.warn('商铺图集满了'); return { px: [0, 0, w, h], uv: [0, 0, 0.01, 0.01] }; }
      const px = [x, y, w, h];
      x += w; rowH = Math.max(rowH, h);
      return { px, uv: [(px[0] + 2) / W, 1 - (px[1] + h - 2) / H, (px[0] + w - 2) / W, 1 - (px[1] + 2) / H] };
    },
  };
}
const FONT = '"Noto Sans SC","Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif';
function fitText(g, text, maxW, size, weight = 900){
  let s = size;
  do { g.font = `${weight} ${s}px ${FONT}`; s -= 2; } while (g.measureText(text).width > maxW && s > 10);
}

// 店内画面：天花板灯带、货架或桌子、人影、菜单牌。kind 决定色调和陈设
const INTERIOR = {
  noodle: { wall: '#f3c98a', floor: '#a8643c', light: '#fff2cf', accent: '#c8402f' },
  books: { wall: '#f2dcae', floor: '#7a5233', light: '#fff4d8', accent: '#3d6b8f' },
  print: { wall: '#e8f0f4', floor: '#9aa3a8', light: '#ffffff', accent: '#3f7fbf' },
  tea: { wall: '#fbe6c4', floor: '#b07a52', light: '#fffaf0', accent: '#d9773a' },
  mart: { wall: '#eef6f6', floor: '#b8c0c2', light: '#ffffff', accent: '#2f8f83' },
  cafe: { wall: '#e9b979', floor: '#6b4630', light: '#ffe2a8', accent: '#3b5f86' },
  chicken: { wall: '#f6cf8c', floor: '#9b5a35', light: '#fff0c4', accent: '#c94632' },
  bbq: { wall: '#f0a865', floor: '#7d4a2e', light: '#ffd8a0', accent: '#b53a2a' },
  fruit: { wall: '#f6ecd0', floor: '#a7855c', light: '#fffbe8', accent: '#e0752f' },
  hall: { wall: '#f4d39a', floor: '#a57a50', light: '#fff1c8', accent: '#9a6a3c' },
};
function drawInterior(g, [x0, y0, w, h], kind, seed){
  const k = INTERIOR[kind] || INTERIOR.noodle, rnd = mulberry32(seed), r = (a, b) => a + (b - a) * rnd();
  g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  const gr = g.createLinearGradient(0, y0, 0, y0 + h);
  gr.addColorStop(0, k.light); gr.addColorStop(0.22, k.wall); gr.addColorStop(0.72, k.wall); gr.addColorStop(1, k.floor);
  g.fillStyle = gr; g.fillRect(x0, y0, w, h);
  // 天花板灯带
  g.fillStyle = k.light;
  for (let i = 0; i < 4; i++) g.fillRect(x0 + w * (0.08 + i * 0.24), y0 + h * 0.05, w * 0.14, h * 0.035);
  const fy = y0 + h * 0.78;   // 地面线
  g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x0, fy, w, h - (fy - y0));
  if (kind === 'books' || kind === 'mart' || kind === 'fruit'){
    // 货架：一层层彩色小块
    const cols = kind === 'books' ? ['#3d6b8f', '#c8402f', '#e8b04a', '#4f8a5b', '#7b4f8f', '#f2efe6'] : kind === 'fruit' ? ['#e0752f', '#f2c230', '#c8402f', '#7fb04a', '#f0e070'] : ['#2f8f83', '#e8b04a', '#d9534f', '#f2efe6', '#4a78b8', '#e98ab0'];
    for (let s = 0; s < 3; s++){
      const sx = x0 + w * (0.06 + s * 0.32), sw = w * 0.26, top = y0 + h * (kind === 'fruit' ? 0.5 : 0.22);
      g.fillStyle = 'rgba(80,60,40,0.55)'; g.fillRect(sx - 2, top, sw + 4, fy - top);
      for (let yy = top + 4; yy < fy - 8; yy += h * 0.12){
        for (let xx = sx; xx < sx + sw - 3;){ const bw = r(3, 9); g.fillStyle = cols[Math.floor(rnd() * cols.length)]; g.fillRect(xx, yy, bw, h * 0.1); xx += bw + 1; }
      }
    }
  } else if (kind === 'print'){
    for (let s = 0; s < 3; s++){ const sx = x0 + w * (0.1 + s * 0.3); g.fillStyle = '#d8dde0'; g.fillRect(sx, fy - h * 0.26, w * 0.18, h * 0.26); g.fillStyle = '#5c666c'; g.fillRect(sx, fy - h * 0.27, w * 0.18, h * 0.04); }
    g.fillStyle = k.accent; g.fillRect(x0 + w * 0.6, y0 + h * 0.2, w * 0.3, h * 0.1);
  } else {
    // 餐饮：背墙菜单灯箱、柜台或桌子
    g.fillStyle = k.accent; g.fillRect(x0 + w * 0.12, y0 + h * 0.16, w * 0.76, h * 0.14);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    for (let i = 0; i < 6; i++) g.fillRect(x0 + w * (0.15 + i * 0.12), y0 + h * 0.19, w * 0.08, h * 0.08);
    g.fillStyle = 'rgba(70,40,25,0.75)';
    if (kind === 'tea' || kind === 'chicken') g.fillRect(x0 + w * 0.05, fy - h * 0.2, w * 0.9, h * 0.2);
    else for (let s = 0; s < 3; s++){ const tx = x0 + w * (0.08 + s * 0.31); g.fillRect(tx, fy - h * 0.17, w * 0.22, h * 0.035); g.fillRect(tx + w * 0.1, fy - h * 0.17, w * 0.025, h * 0.17); }
  }
  // 人影：深色的头和肩
  const nP = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < nP; i++){
    const px = x0 + w * r(0.12, 0.88), ph = h * r(0.24, 0.34), py = fy - ph * (kind === 'noodle' || kind === 'cafe' || kind === 'hall' ? 0.72 : 1);
    g.fillStyle = ['#3b3430', '#4a4f5c', '#5c3f3a', '#2f3a4a'][i % 4];
    g.beginPath(); g.ellipse(px, py + ph * 0.55, h * 0.07, ph * 0.45, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2b2422'; g.beginPath(); g.arc(px, py + ph * 0.06, h * 0.045, 0, Math.PI * 2); g.fill();
  }
  g.restore();
}
// 招牌。style：box 灯箱（底色 + 字）、letters 发光字（透明底）、stripe 白底彩条灯带、round 圆形灯箱
function drawSign(g, [x0, y0, w, h], { style = 'box', bg = '#c8402f', fg = '#ffffff', stripe = ['#2f7fbf', '#45b0a0'], text = '', sub = '' }){
  g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  g.clearRect(x0, y0, w, h);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const cx = x0 + w / 2, cy = y0 + h / 2;
  if (style === 'round'){
    g.fillStyle = fg; g.beginPath(); g.arc(cx, cy, h * 0.48, 0, Math.PI * 2); g.fill();
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, h * 0.42, 0, Math.PI * 2); g.fill();
    g.fillStyle = fg; fitText(g, text, h * 0.6, h * 0.5); g.fillText(text, cx, cy + h * 0.02);
  } else if (style === 'letters'){
    g.fillStyle = fg; fitText(g, text, w * 0.94, h * 0.78, 900); g.fillText(text, cx, cy + h * 0.03);
  } else {
    if (style === 'stripe'){
      g.fillStyle = '#f7f7f2'; g.fillRect(x0, y0, w, h);
      g.fillStyle = stripe[0]; g.fillRect(x0, y0 + h * 0.72, w, h * 0.12);
      g.fillStyle = stripe[1]; g.fillRect(x0, y0 + h * 0.86, w, h * 0.14);
    } else {
      g.fillStyle = bg; g.fillRect(x0, y0, w, h);
      g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 4; g.strokeRect(x0 + 6, y0 + 6, w - 12, h - 12);
    }
    g.fillStyle = fg;
    const tw = sub ? w * 0.62 : w * 0.9;
    fitText(g, text, tw, h * 0.62); g.fillText(text, sub ? x0 + w * 0.36 : cx, style === 'stripe' ? cy - h * 0.1 : cy + h * 0.02);
    if (sub){ fitText(g, sub, w * 0.28, h * 0.3, 700); g.fillText(sub, x0 + w * 0.82, cy); }
  }
  g.restore();
}
// 招牌辉光用的软边矩形（中间实、四边渐隐）
let softT = null;
function softRectTex(){
  if (softT) return softT;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const d = g.createImageData(64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++){
    // 四边往里 32 像素渐变（smoothstep），中心一点最亮，没有大块的实心矩形
    const sm = (v) => v * v * (3 - 2 * v);
    const a = sm(Math.min(x, 63 - x) / 31.5) * sm(Math.min(y, 63 - y) / 31.5);
    const i = (y * 64 + x) * 4; d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; d.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(d, 0, 0);
  softT = canvasTex(c);
  return softT;
}

// 店铺开灯程度的下限（0–1），由场景按需要设置：比如下雨的黄昏天色暗，店里提早开灯
export const storeLights = { min: 0 };

/* ---------- 材质 ---------- */
const snowU = { uSnow: { value: 0 }, uSnowC: { value: SNOW } };
function snowTop(mat){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, snowU);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow; uniform vec3 uSnowC;')
      .replace('#include <lights_toon_fragment>', `diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, smoothstep(0.55, 0.85, inverseTransformDirection(normal, viewMatrix).y) * uSnow);
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => 'storefront-snow';
  return mat;
}
// 橱窗：白天店里暗、玻璃映一点天色；夜里店内画面提亮（超过 1 的部分在屏幕上就是「亮得发白」）
const glassU = { uMul: { value: new THREE.Color(0.4, 0.4, 0.4) }, uAdd: { value: new THREE.Color(0.1, 0.12, 0.15) } };
function glassPatch(mat){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, glassU);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uMul, uAdd;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = diffuseColor.rgb * uMul + uAdd;');
  };
  mat.customProgramCacheKey = () => 'storefront-glass';
  return mat;
}
// 楼上的窗：顶点色是亮灯时的颜色，aLit 为 1 的窗夜里亮；白天统一是映着天色的玻璃
const upU = { uNight: { value: 0 }, uDay: { value: C('#6f8a9c') }, uDark: { value: C('#1d2333') } };
function upperPatch(mat){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, upU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLit;\nvarying float vLit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLit = aLit;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight; uniform vec3 uDay, uDark;\nvarying float vLit;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = mix(uDay, mix(uDark, diffuseColor.rgb * 1.15, vLit), uNight);');
  };
  mat.customProgramCacheKey = () => 'storefront-upper';
  return mat;
}

// 立面朝向 face：'x+' | 'x-' | 'z+' | 'z-'（立面外法线方向）
// 立面朝向 face：'x+' | 'x-' | 'z+' | 'z-'，或者外法线向量 [nx, nz]（照真实地图摆的楼，立面不一定和坐标轴平行）
const FACES = { 'x+': [1, 0], 'x-': [-1, 0], 'z+': [0, 1], 'z-': [0, -1] };
function faceVec(face){
  const v = typeof face === 'string' ? FACES[face] : face;
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}
function frameOf(x, z, face, y = 0){
  const [nx, nz] = faceVec(face);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(nx, nz)), new THREE.Vector3(1, 1, 1));
}
// 湿地面的倒影只认和坐标轴平行的立面：斜的立面按离它最近的轴算（场景按主街方向转过，偏差只有一两度）
function reflect(x, z, face, a, b, y0, y1, color, spill, kind){
  const [nx, nz] = faceVec(face);
  // 局部 +x 在世界里是 (nz, 0, -nx)
  const ax = Math.abs(nx) >= Math.abs(nz);
  const s = ax ? Math.sign(nx) : Math.sign(nz);
  const u0 = ax ? z - nx * a : x + nz * a, u1 = ax ? z - nx * b : x + nz * b;
  addReflector({ axis: ax ? 'x' : 'z', plane: ax ? x + s * 0.05 : z + s * 0.05, u0, u1, y0, y1, color, spill, facing: s, kind });
}

// 多边形（[[x, z], ...]，首尾可以重复）的每条边：起点、终点、长度、中点、朝外的法线
export function ringEdges(ring){
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  let area = 0;
  for (let i = 0; i < pts.length; i++){ const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length]; area += x0 * z1 - x1 * z0; }
  // 鞋带公式在 (x, z) 里算出的面积为正时，(dz, -dx) 指向外面
  const sgn = area > 0 ? 1 : -1;
  return pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    return { a, b, len, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dir: [dx / len, dz / len], n: [sgn * dz / len, -sgn * dx / len],
      // 沿这条边从起点量 t 米的点
      at(t){ return [a[0] + dx / len * t, a[1] + dz / len * t]; } };
  });
}

// 自由视角：按楼的轮廓登记碰撞（building.js 的 addCollider）和能站的楼顶（app.addSurface）。ring 首尾可以重复
//   墙：每条边沿墙内侧一块 2T 厚、和楼一样高的盒子，外表面正好在轮廓上，斜边、斜端也贴得上；凹角处两头各多伸 T，把角补严
//   楼顶：轮廓在主方向（最长边）上切成 cell 米的格子，整个落在轮廓里的格子逐行并成矩形，登记成能站的盒子（只会往里收，不会伸出轮廓）；
//     斜着的端头切不满的三角，再用一块 walk: true 的楼顶地表（y = h，按轮廓精确判断）补上：从楼顶往下降不会掉进楼里，雪也落在楼顶上
//   返回 { walls, roofs, surface }
export function prismColliders(app, ring, h, { T = 0.15, cell = 1 } = {}){
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  const E = ringEdges(pts).filter(e => e.len > 0.05);
  if (E.length < 3) return { walls: 0, roofs: 0, surface: null };
  const inPoly = (x, z, P) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++){ const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; }
    return c;
  };
  // 墙。顶点凹不凹：下一条边朝楼里拐是凸角（e1.dir · 朝里的法线 > 0），朝外拐是凹角
  const reflex = (e0, e1) => -(e1.dir[0] * e0.n[0] + e1.dir[1] * e0.n[1]) < -1e-3;
  E.forEach((e, i) => {
    const ext0 = reflex(E[(i + E.length - 1) % E.length], e) ? T : 0, ext1 = reflex(e, E[(i + 1) % E.length]) ? T : 0;
    const u = (ext1 - ext0) / 2;   // 两头伸出去的不一样长：中心沿边挪一点
    addCollider(app, { x: e.mid[0] - e.n[0] * T + e.dir[0] * u, z: e.mid[1] - e.n[1] * T + e.dir[1] * u, rotY: Math.atan2(e.dir[0], e.dir[1]), hx: T, hz: e.len / 2 + (ext0 + ext1) / 2, y1: h });
  });
  // 楼顶的矩形：局部 z 顺着最长边
  const L = E.reduce((a, b) => b.len > a.len ? b : a);
  const rotY = Math.atan2(L.dir[0], L.dir[1]), c = Math.cos(rotY), s = Math.sin(rotY);
  const loc = pts.map(([x, z]) => [c * x - s * z, s * x + c * z]);   // 世界 → 局部（和 addCollider 的 rotY 约定一致）
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of loc){ x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const nx = Math.max(1, Math.floor((x1 - x0) / cell)), nz = Math.max(1, Math.floor((z1 - z0) / cell));
  const cx = (x1 - x0) / nx, cz = (z1 - z0) / nz;
  const full = (i, j) => {   // 格子 3×3 个采样点都在轮廓里、格子里没有轮廓的顶点
    const ax = x0 + i * cx, az = z0 + j * cz;
    for (let a = 0; a <= 2; a++) for (let b = 0; b <= 2; b++) if (!inPoly(ax + cx * a / 2, az + cz * b / 2, loc)) return false;
    return !loc.some(([x, z]) => x > ax + 1e-6 && x < ax + cx - 1e-6 && z > az + 1e-6 && z < az + cz - 1e-6);
  };
  const rects = [], open = new Map();
  for (let j = 0; j < nz; j++){
    const seen = new Set();
    for (let i = 0; i < nx;){
      if (!full(i, j)){ i++; continue; }
      let k = i; while (k < nx && full(k, j)) k++;
      const key = i + ',' + k; seen.add(key);
      const o = open.get(key); if (o) o.j1 = j + 1; else open.set(key, { i0: i, i1: k, j0: j, j1: j + 1 });
      i = k;
    }
    for (const [key, o] of open) if (!seen.has(key)){ rects.push(o); open.delete(key); }
  }
  rects.push(...open.values());
  for (const r of rects){
    const lx = x0 + (r.i0 + r.i1) / 2 * cx, lz = z0 + (r.j0 + r.j1) / 2 * cz;
    addCollider(app, { x: c * lx + s * lz, z: -s * lx + c * lz, rotY, hx: (r.i1 - r.i0) * cx / 2, hz: (r.j1 - r.j0) * cz / 2, y1: h });
  }
  // 楼顶地表
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
  for (const [x, z] of pts){ bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); }
  const surface = app.addSurface ? app.addSurface({ name: 'roof', y: h, walk: true, box: [bx0, bx1, bz0, bz1], inside: (x, z) => inPoly(x, z, pts) }) : null;
  return { walls: E.length, roofs: rects.length, surface };
}

export function createStreet(app){
  const body = new Batch(), glass = new Batch(), signs = new Batch(), upper = new Batch({ aLit: 0 });
  // 店内画面每米约 40–52 像素；照真实轮廓摆的街店多、窗带长，图集给高一点
  const IA = atlas(1024, 1536), SA = atlas(1024, 1024);
  const glows = [];   // { M, color, k }：k 是夜里的亮度
  let seed = 11;

  const street = {
    // 一间一层商铺。at: [x, z] 是立面底边正中（立面在墙面上），face 是朝向；w 宽、h 一层层高
    // gTop 橱窗上沿高度；awningLen 遮阳棚伸出的长度（窄巷里短一点）；sign: { style, bg, fg, text, sub, w }；glow 店内灯色；kind 店内陈设；awning 遮阳棚颜色；shutter 卷帘门放下的比例
    shop({ at: [x, z], face, w, h = 4.2, gTop = 2.85, kind = 'noodle', sign = {}, glow = '#ffd9a0', awning = null, awningLen = 1.5, shutter = 0, frame = '#3a3c40', fascia = null, logo = null }){
      const F = frameOf(x, z, face);
      const hw = w / 2;
      // 框架：两侧壁柱、踢脚、橱窗上横梁、招牌板
      boxAt(body, F, -hw + 0.15, h / 2, 0.15, 0.3, h, 0.3, frame);
      boxAt(body, F, hw - 0.15, h / 2, 0.15, 0.3, h, 0.3, frame);
      boxAt(body, F, 0, 0.17, 0.1, w - 0.3, 0.34, 0.2, frame);
      boxAt(body, F, 0, gTop + 0.08, 0.13, w - 0.3, 0.16, 0.26, frame);
      const fH = h - gTop - 0.16;
      boxAt(body, F, 0, gTop + 0.16 + fH / 2, 0.11, w - 0.3, fH, 0.22, fascia || frame);
      // 橱窗（店内画面）和竖梃
      const gw = w - 0.3, gh = gTop - 0.34;
      const cell = IA.alloc(Math.min(256, Math.round(gw * 52)), Math.round(gh * 44));
      drawInterior(IA.g, cell.px, kind, seed++);
      planeAt(glass, F, 0, 0.34 + gh / 2, 0.04, gw, gh, cell.uv);
      const nM = Math.max(1, Math.round(gw / 1.5));
      for (let i = 1; i < nM; i++) boxAt(body, F, -gw / 2 + (gw * i) / nM, 0.34 + gh / 2, 0.07, 0.07, gh, 0.07, frame);
      boxAt(body, F, 0, gTop - 0.5, 0.07, gw, 0.06, 0.07, frame);
      // 卷帘门：放下一部分（打烊的店整面放下）
      if (shutter > 0){
        const sh = gh * shutter;
        boxAt(body, F, 0, gTop - 0.02 - sh / 2, 0.1, gw - 0.04, sh, 0.05, '#9ea4a6');
        for (let yy = gTop - 0.2; yy > gTop - sh; yy -= 0.24) boxAt(body, F, 0, yy, 0.13, gw - 0.06, 0.035, 0.02, '#858b8e');
      }
      boxAt(body, F, 0, gTop - 0.04, 0.16, gw, 0.2, 0.18, '#7d8285');   // 卷帘盒
      const lit = shutter < 0.95;
      if (lit) reflect(x, z, face, -gw / 2, gw / 2, 0.34, gTop - gh * shutter, C(glow).multiplyScalar(0.36), 2.2, 'window');
      if (lit) glows.push({ M: new THREE.Matrix4().multiplyMatrices(F, new THREE.Matrix4().compose(new THREE.Vector3(0, 0.34 + gh / 2, 0.3), new THREE.Quaternion(), new THREE.Vector3(gw + 0.9, gh + 0.8, 1))), color: C(glow), k: 0.22 * (1 - shutter) });
      // 招牌
      const sw = Math.min(sign.w || w - 0.6, w - 0.4), shH = Math.min(0.78, fH - 0.14), sy = gTop + 0.16 + fH / 2;
      if (sign.text){
        const sc = SA.alloc(512, Math.round(512 * shH / sw / 2) * 2 || 64);
        drawSign(SA.g, sc.px, sign);
        let zf = 0.225;
        if (sign.style !== 'letters'){ boxAt(body, F, 0, sy, 0.32, sw + 0.08, shH + 0.08, 0.2, '#2a2b2e'); zf = 0.425; }
        planeAt(signs, F, 0, sy, zf, sw, shH, sc.uv);
        const sCol = C(sign.style === 'letters' || sign.style === 'stripe' ? sign.fg : sign.bg);
        if (sign.style === 'stripe') sCol.set('#eef4f6');
        reflect(x, z, face, -sw / 2, sw / 2, sy - shH / 2, sy + shH / 2, sCol.clone().multiplyScalar(0.85), 0, 'sign');
        glows.push({ M: new THREE.Matrix4().multiplyMatrices(F, new THREE.Matrix4().compose(new THREE.Vector3(0, sy, zf + 0.05), new THREE.Quaternion(), new THREE.Vector3(sw + 1.4, shH + 1.2, 1))), color: sCol, k: sign.style === 'letters' ? 0.16 : 0.32 });
      }
      // 圆形灯箱 logo：挂在招牌一侧
      if (logo){
        const lc = SA.alloc(128, 128);
        drawSign(SA.g, lc.px, { style: 'round', ...logo });
        const lx = logo.side === 'left' ? -hw - 0.2 : hw + 0.2, ly = logo.y ?? sy;
        boxAt(body, F, lx, ly, 0.3, 0.12, 0.12, 0.6, '#2a2b2e');
        planeAt(signs, F, lx, ly, 0.62, 0.95, 0.95, lc.uv);
        glows.push({ M: new THREE.Matrix4().multiplyMatrices(F, new THREE.Matrix4().compose(new THREE.Vector3(lx, ly, 0.66), new THREE.Quaternion(), new THREE.Vector3(1.9, 1.9, 1))), color: C(logo.bg), k: 0.4 });
      }
      // 遮阳棚：一条条白色和彩色相间的布，斜着伸出去，前沿垂一道短帘
      if (awning){
        const L = awningLen, ang = 0.42, nS = Math.max(2, Math.round((w - 0.4) / 0.55)), sW = (w - 0.4) / nS;
        for (let i = 0; i < nS; i++){
          const col = i % 2 ? '#f2ede2' : awning, cx = -w / 2 + 0.2 + sW * (i + 0.5);
          boxAt(body, F, cx, gTop + 0.2 - Math.sin(ang) * L / 2, 0.28 + Math.cos(ang) * L / 2, sW, 0.04, L, col, ang);
          boxAt(body, F, cx, gTop + 0.2 - Math.sin(ang) * L - 0.11, 0.28 + Math.cos(ang) * L, sW, 0.22, 0.03, col);
        }
      }
      return F;
    },
    // 沿街小楼的墙体：x0..x1 × z0..z1，高 h；windows：[{ face, y0, rows, rowH, bay, w, h, lit }] 楼上的窗
    block({ x0, x1, z0, z1, h, wall = '#e8e2d6', roof = '#8e8a85', cornice = '#d9d3c6', windows = [] }){
      street.prism([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], h, { wall, roof, cornice });
      for (const wd of windows){
        const [nx, nz] = faceVec(wd.face);
        const len = nx !== 0 ? z1 - z0 : x1 - x0;
        const fx = nx > 0 ? x1 : nx < 0 ? x0 : (x0 + x1) / 2, fz = nz > 0 ? z1 : nz < 0 ? z0 : (z0 + z1) / 2;
        street.windows({ at: [fx, fz], face: wd.face, len, ...wd });
      }
    },
    // 按真实轮廓拉起一栋楼：ring 是地面轮廓 [[x, z], ...]，h 是高度；顶上一圈压顶、一层屋面
    // windows：给了就在每条长于 minLen 米的边上开窗（{ y0, rows, rowH, bay, w, h, lit, minLen, skip: [边的序号] }）
    // collide：缺省为真，自由视角穿不过墙、楼顶能站（见 prismColliders）；场景自己登记碰撞时传 false
    prism(ring, h, { wall = '#e8e2d6', roof = '#8e8a85', cornice = '#d9d3c6', windows = null, collide = true } = {}){
      if (collide) prismColliders(app, ring, h);
      const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      body.add(g, _M.identity(), wall);
      g.dispose();
      for (const e of ringEdges(ring)){
        // 压顶：每条边一根略宽的条
        const F = frameOf(e.mid[0], e.mid[1], e.n);
        boxAt(body, F, 0, h + 0.12, 0, e.len + 0.3, 0.24, 0.3, cornice);
      }
      const r = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
      const rg = new THREE.ShapeGeometry(r); rg.rotateX(-Math.PI / 2); rg.translate(0, h + 0.03, 0);
      body.add(rg, _M.identity(), roof); rg.dispose();
      if (windows){
        ringEdges(ring).forEach((e, i) => {
          if (e.len < (windows.minLen ?? 4) || windows.skip?.includes(i)) return;
          street.windows({ at: e.mid, face: e.n, len: e.len, ...windows });
        });
      }
    },
    // 一面墙上的一排排窗：at 是这面墙底边中点，face 朝向，len 墙长；span 只在局部横坐标这一段里开窗
    windows({ at: [fx, fz], face, len, y0 = 4.6, rows = 1, rowH = 3.3, bay = 2.6, w = 1.4, h: wh = 1.5, lit = 0.45, span, frame = '#f1ede4' }){
      const F = frameOf(fx, fz, face);
      const rnd = mulberry32(seed++);
      const nB = Math.max(1, Math.floor((len - 0.8) / bay));
      const sp = span || [-len / 2, len / 2];
      for (let r = 0; r < rows; r++){
        const yc = y0 + r * rowH + wh / 2;
        for (let i = 0; i < nB; i++){
          const u = -((nB - 1) * bay) / 2 + i * bay;
          if (u < sp[0] + 0.8 || u > sp[1] - 0.8) continue;
          const on = rnd() < lit ? 1 : 0;
          const warm = rnd() < 0.75 ? '#ffd48a' : '#eaf2ff';
          planeAt(upper, F, u, yc, 0.03, w, wh, null, warm, { aLit: on });
          boxAt(body, F, u, yc - wh / 2 - 0.05, 0.08, w + 0.2, 0.1, 0.16, frame);
          boxAt(body, F, u, yc + wh / 2 + 0.04, 0.05, w + 0.2, 0.08, 0.1, frame);
        }
      }
    },
    // 一条通长的玻璃窗带（食堂二层那种），店内画面用 kind
    ribbon({ at: [x, z], face, w, y0, y1, kind = 'hall', glow = '#ffd48a', mullion = 1.2, frame = '#d8d4cc' }){
      const F = frameOf(x, z, face);
      const gh = y1 - y0;
      const parts = Math.ceil(w / 5);
      for (let p = 0; p < parts; p++){
        const pw = w / parts, cx = -w / 2 + pw * (p + 0.5);
        const cell = IA.alloc(Math.min(256, Math.round(pw * 40)), Math.round(gh * 40));
        drawInterior(IA.g, cell.px, kind, seed++);
        planeAt(glass, F, cx, y0 + gh / 2, 0.03, pw, gh, cell.uv);
      }
      for (let u = -w / 2; u <= w / 2 + 0.01; u += mullion) boxAt(body, F, u, y0 + gh / 2, 0.07, 0.08, gh, 0.08, frame);
      boxAt(body, F, 0, y0 - 0.06, 0.08, w + 0.1, 0.12, 0.16, frame);
      boxAt(body, F, 0, y1 + 0.06, 0.08, w + 0.1, 0.12, 0.16, frame);
      reflect(x, z, face, -w / 2, w / 2, y0, y1, C(glow).multiplyScalar(0.4), 0, 'window');
      glows.push({ M: new THREE.Matrix4().multiplyMatrices(F, new THREE.Matrix4().compose(new THREE.Vector3(0, y0 + gh / 2, 0.25), new THREE.Quaternion(), new THREE.Vector3(w + 1, gh + 1, 1))), color: C(glow), k: 0.16 });
    },
    // 直接装在墙上的发光字（食堂名那种）；at 是字中心在墙面上的位置
    letters({ at: [x, z], face, y, w, h, text, color = '#e8f1ff', reflectK = 0.7 }){
      const F = frameOf(x, z, face);
      const sc = SA.alloc(512, Math.max(32, Math.round(512 * h / w / 2) * 2));
      drawSign(SA.g, sc.px, { style: 'letters', fg: color, text });
      planeAt(signs, F, 0, y, 0.05, w, h, sc.uv);
      reflect(x, z, face, -w / 2, w / 2, y - h / 2, y + h / 2, C(color).multiplyScalar(reflectK), 0, 'sign');
      glows.push({ M: new THREE.Matrix4().multiplyMatrices(F, new THREE.Matrix4().compose(new THREE.Vector3(0, y, 0.1), new THREE.Quaternion(), new THREE.Vector3(w + 1.2, h + 1.0, 1))), color: C(color), k: 0.22 });
    },
    // 自由摆放的盒子（台阶、挑檐、花箱之类），世界坐标
    box(cx, cy, cz, sx, sy, sz, color, rotY = 0){
      _M.compose(_P.set(cx, cy, cz), _Q.setFromEuler(_E.set(0, rotY, 0)), _S.set(sx, sy, sz));
      body.add(BOX, _M, color);
    },
    // 把登记的所有东西建成网格。只能调一次
    done(){
      const { world } = app;
      const bodyMat = snowTop(toon(0xffffff, { vertexColors: true }));
      const bg = body.build();
      if (bg){ const m = new THREE.Mesh(bg, bodyMat); m.name = '商铺·墙体'; m.castShadow = m.receiveShadow = true; world.add(m); }
      const iTex = canvasTex(IA.c), sTex = canvasTex(SA.c);
      const glassMat = glassPatch(new THREE.MeshBasicMaterial({ map: iTex }));
      const gg = glass.build();
      if (gg){ const m = new THREE.Mesh(gg, glassMat); m.name = '商铺·橱窗'; world.add(m); }
      const signMat = new THREE.MeshBasicMaterial({ map: sTex, alphaTest: 0.5, depthWrite: false });
      const sg = signs.build();
      let signMesh = null;
      if (sg){ signMesh = new THREE.Mesh(sg, signMat); signMesh.name = '商铺·招牌'; signMesh.renderOrder = 1; world.add(signMesh); }
      const upMat = upperPatch(new THREE.MeshBasicMaterial({ vertexColors: true }));
      const ug = upper.build();
      if (ug){ const m = new THREE.Mesh(ug, upMat); m.name = '商铺·楼上窗'; world.add(m); }
      // 辉光：加色混合，不写深度，不进描边
      const glowMat = new THREE.MeshBasicMaterial({ map: softRectTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
      const gI = new THREE.InstancedMesh(PLANE, glowMat, Math.max(1, glows.length));
      glows.forEach((g, i) => { gI.setMatrixAt(i, g.M); gI.setColorAt(i, g.color.clone().multiplyScalar(g.k)); });
      gI.name = '商铺·辉光'; gI.count = glows.length; gI.renderOrder = 3; gI.frustumCulled = false; gI.visible = false;
      if (glows.length) world.add(gI);
      const DAY_MUL = new THREE.Color(0.42, 0.4, 0.38), NIGHT_MUL = new THREE.Color(1.3, 1.22, 1.12);
      const DAY_ADD = new THREE.Color(0.1, 0.13, 0.17), ZERO = new THREE.Color(0, 0, 0), UP_DAY = C('#566a78');
      app.onApply((cur) => {
        const on = Math.max(THREE.MathUtils.smoothstep(cur.night, 0.1, 0.9), storeLights.min);
        glassU.uMul.value.copy(DAY_MUL).lerp(NIGHT_MUL, on);
        glassU.uAdd.value.copy(DAY_ADD).lerp(ZERO, on);
        upU.uNight.value = on;
        upU.uDay.value.copy(cur.hor).lerp(UP_DAY, 0.6);
        signMat.color.setScalar(0.85 + 0.45 * on);
        glowMat.opacity = on;
        gI.visible = on > 0.02;
        snowU.uSnow.value = cur.snow;
      });
      return { signMesh };
    },
  };
  return street;
}
