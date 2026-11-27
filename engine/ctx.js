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

function toonRamp(steps){
  const data = new Uint8Array(steps);
  const t = new THREE.DataTexture(data, steps.length, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
// 三档明暗
export const RAMP = toonRamp([95, 175, 255]);
export const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: RAMP, ...extra });
export function mesh(geo, mat, cast = true, receive = true){ const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; return m; }
export function canvasTex(c){ const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }

// 实例化网格专用：自发光乘以每个实例的颜色（只能用在设置了 instanceColor 的 InstancedMesh 上）
export function emissiveByInstanceColor(sh){
  sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor;');
}
