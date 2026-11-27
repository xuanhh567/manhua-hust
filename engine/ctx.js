// 引擎公共工具：随机数、颜色、三渲二材质、临时对象
import * as THREE from 'three';
export { THREE };

export function mulberry32(a){ return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const R = mulberry32(20261127);
export const rr = (a, b) => a + (b - a) * R();
export const gauss = () => { let u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
export const C = (h) => new THREE.Color(h);
export const UP = new THREE.Vector3(0, 1, 0);
export const tmp = { M: new THREE.Matrix4(), Q: new THREE.Quaternion(), P: new THREE.Vector3(), S: new THREE.Vector3(), E: new THREE.Euler(), V: new THREE.Vector3(), C: new THREE.Color() };
export const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- 三渲二光照：阴影并进色阶 ----------
 * three 默认把投影乘到太阳光强上，PCF 软边糊、背光面还会自阴影出条纹。这里改两个 ShaderChunk（核对过 three 0.160.0 原文）：
 *   1) 太阳光的投影不再乘光强，而是写进 toonSh；getGradientIrradiance 里在投影中的片元把色阶坐标压到 0，落到最暗档。
 *      背光面（dotNL < 0）本来就在最暗档，所以背光面和投影是同一个颜色，掠射角的自阴影条纹自然消失；step(0.5) 把 PCF 软边变成硬边。
 *   2) 色阶贴图从单通道改成 RGB，暗档可以偏冷、亮档偏暖，按时段由 setRamp 改写。
 * toonSh 只在 MeshToonMaterial（#define TOON）里声明和使用；别的材质走原来的代码。
 * 场景里只有一盏投影的平行光（太阳），点光源在平行光之前处理，toonSh 为 1，不受影响。
 * 必须在第一次渲染（编译着色器）之前执行，所以放在 ctx.js 模块顶层：任何材质都要先 import 这里。 */
{
  const SC = THREE.ShaderChunk;
  const g0 = SC.gradientmap_pars_fragment, l0 = SC.lights_fragment_begin;
  SC.gradientmap_pars_fragment = g0
    .replace('vec3 getGradientIrradiance', 'float toonSh = 1.0;\nvec3 getGradientIrradiance')
    .replace('vec2 coord = vec2( dotNL * 0.5 + 0.5, 0.0 );', 'vec2 coord = vec2( min( dotNL * 0.5 + 0.5, step( 0.5, toonSh ) ), 0.0 );')
    .replace('return vec3( texture2D( gradientMap, coord ).r );', 'return texture2D( gradientMap, coord ).rgb;');
  SC.lights_fragment_begin = l0
    .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\t#ifdef TOON\n\t\ttoonSh = 1.0;\n\t\t#endif')
    .replace(/directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \][^;]*;)/,
      (m, rhs) => `\n\t\t#ifdef TOON\n\t\ttoonSh = ${rhs}\n\t\t#else\n\t\t${m}\n\t\t#endif\n`);
  const ok = SC.gradientmap_pars_fragment.split('toonSh').length === 3 && SC.gradientmap_pars_fragment.includes('.rgb;') && SC.lights_fragment_begin.split('toonSh').length === 3;
  if (!ok) console.warn('漫画华科：toon 阴影补丁没有命中，three 版本变了？阴影会退回默认画法');
}

// 色阶：6 个纹素，dotNL < 0 和投影里取暗档 r0，0–0.33 取中档，> 0.33 取亮档
// cols 是 [[r,g,b], ...]（0–255）
function toonRamp(cols){
  const data = new Uint8Array(cols.length * 4);
  cols.forEach((c, i) => data.set([c[0], c[1], c[2], 255], i * 4));
  const t = new THREE.DataTexture(data, cols.length, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
const RAMP_SLOTS = [0, 0, 0, 1, 2, 2];   // 纹素 → r0 / mid / hi
export const RAMP = toonRamp(RAMP_SLOTS.map(k => [[62, 48, 96], [210, 160, 150], [255, 238, 214]][k]));
// 按时段改写色阶。v 是 9 个数：r0、mid、hi 各 RGB（0–255）。和上次相差不到 0.5 时不上传
const rampLast = new Float32Array(9).fill(-1);
export function setRamp(v){
  let diff = 0;
  for (let i = 0; i < 9; i++) diff = Math.max(diff, Math.abs(v[i] - rampLast[i]));
  if (diff < 0.5) return;
  rampLast.set(v);
  const d = RAMP.image.data;
  RAMP_SLOTS.forEach((k, i) => { for (let c = 0; c < 3; c++) d[i * 4 + c] = Math.round(THREE.MathUtils.clamp(v[k * 3 + c], 0, 255)); });
  RAMP.needsUpdate = true;
}
export const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: RAMP, ...extra });
export function mesh(geo, mat, cast = true, receive = true){ const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; return m; }
export function canvasTex(c){ const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }

// 实例化网格专用：自发光乘以每个实例的颜色（只能用在设置了 instanceColor 的 InstancedMesh 上）
export function emissiveByInstanceColor(sh){
  sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor;');
}

// 径向渐变光点贴图（中心白、边缘透明），萤火虫、路灯光晕共用。第一次调用时才画
let glowCache = null;
export function glowTex(){
  if (glowCache) return glowCache;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowCache = canvasTex(c);
  return glowCache;
}
