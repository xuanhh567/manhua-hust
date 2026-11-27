// 骑车的人：props.js 的自行车加一个坐在车座上、手扶车把、在蹬车的人。
// 人的零件按顶点色合成一个网格（同样衣服颜色的人共用几何）；腿在顶点着色器里按曲柄角度现算（两段骨骼的 IK），
// 每帧只改一个 uniform，不重算几何，也不多占 draw call。车身沿局部 z，车头朝 +z
import { THREE, toon, mesh } from './ctx.js';
import { bike, BIKE_LIFT } from './props.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const SKIN = '#f1c9a5', HAIR = '#2b2422', SHOE = '#2a2626';
const THIGH = 0.47, SHIN = 0.47;          // 大腿、小腿长（米）
const Y = new THREE.Vector3(0, 1, 0), D = new THREE.Vector3(), M = new THREE.Matrix4(), S1 = new THREE.Vector3(1, 1, 1), P = new THREE.Vector3(), CC = new THREE.Color();

// leg：0 身体，1 大腿，2 小腿，3 鞋；side：-1 左、1 右。腿的零件按「沿 +y、起点在原点」的姿势建，着色器里再转到位
function part(list, geo, color, at, q, leg = 0, side = 0){
  const g = geo.clone();
  M.compose(P.set(...at), q || new THREE.Quaternion(), S1); g.applyMatrix4(M);
  list.push({ g: g.index ? g.toNonIndexed() : g, color, leg, side });
}
function limb(list, color, a, b, r){
  D.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = D.length();
  const q = new THREE.Quaternion().setFromUnitVectors(Y, D.divideScalar(len || 1));
  part(list, new THREE.CapsuleGeometry(r, Math.max(len, 0.001), 3, 8), color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], q);
}
const cache = new Map();
function riderGeo(coat, pants){
  const key = coat + '|' + pants;
  if (cache.has(key)) return cache.get(key);
  const L = [];
  for (const s of [-1, 1]){
    part(L, new THREE.CapsuleGeometry(0.072, THIGH, 3, 8), pants, [s * 0.09, THIGH / 2, 0], null, 1, s);
    part(L, new THREE.CapsuleGeometry(0.062, SHIN, 3, 8), pants, [s * 0.1, SHIN / 2, 0], null, 2, s);
    part(L, new THREE.BoxGeometry(0.11, 0.07, 0.24), SHOE, [s * 0.1, -0.03, 0.04], null, 3, s);
  }
  // 上身前倾，手扶车把
  const torso = new THREE.CapsuleGeometry(0.17, 0.34, 4, 10); torso.scale(1.2, 1, 0.78);
  part(L, torso, coat, [0, 1.17, -0.2], new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38, 0, 0)));
  part(L, new THREE.CylinderGeometry(0.05, 0.056, 0.12, 8), SKIN, [0, 1.5, -0.06], new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0, 0)));
  part(L, new THREE.SphereGeometry(0.13, 14, 10), SKIN, [0, 1.62, -0.02]);
  part(L, new THREE.SphereGeometry(0.142, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.44), HAIR, [0, 1.632, -0.036], new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.32, 0, 0)));
  for (const s of [-1, 1]){
    limb(L, coat, [s * 0.2, 1.38, -0.1], [s * 0.25, 1.16, 0.16], 0.055);
    limb(L, coat, [s * 0.25, 1.16, 0.16], [s * 0.25, 0.95, 0.38], 0.05);
    part(L, new THREE.SphereGeometry(0.05, 8, 6), SKIN, [s * 0.25, 0.93, 0.4]);
  }
  for (const p of L){
    for (const a of Object.keys(p.g.attributes)) if (a !== 'position' && a !== 'normal') p.g.deleteAttribute(a);
    const n = p.g.attributes.position.count, col = new Float32Array(n * 3);
    CC.set(p.color);
    for (let i = 0; i < n; i++){ col[i * 3] = CC.r; col[i * 3 + 1] = CC.g; col[i * 3 + 2] = CC.b; }
    p.g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    p.g.setAttribute('aLeg', new THREE.BufferAttribute(new Float32Array(n).fill(p.leg), 1));
    p.g.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(n).fill(p.side), 1));
  }
  const g = mergeGeometries(L.map(p => p.g), false);
  for (const p of L) p.g.dispose();
  cache.set(key, g);
  return g;
}

// 腿的 IK：髋 H、曲柄中心 B 都在车身的 yz 平面里（x 只是左右偏移）。脚在曲柄圆上，两只脚相差半圈；膝盖朝前（+z）
// legFrame 给出这一段的起点 A 和方向 dir（都是 (y, z)），把「沿 +y」的零件转过去
const LEG_GLSL = `
attribute float aLeg, aSide;
uniform float uCrank;
void legFrame(out vec2 A, out vec2 dir){
  float th = uCrank + (aSide > 0.0 ? 3.14159 : 0.0);
  vec2 H = vec2(0.94, -0.32), B = vec2(0.34, -0.2);
  vec2 F = B + 0.17 * vec2(cos(th), sin(th));
  vec2 d = F - H; float dl = length(d); vec2 u = d / dl;
  float a = (${(THIGH * THIGH).toFixed(4)} - ${(SHIN * SHIN).toFixed(4)} + dl * dl) / (2.0 * dl);
  float h = sqrt(max(${(THIGH * THIGH).toFixed(4)} - a * a, 0.0));
  vec2 perp = vec2(-u.y, u.x); if (perp.y < 0.0) perp = -perp;
  vec2 K = H + u * a + perp * h;
  if (aLeg < 1.5){ A = H; dir = normalize(K - H); }
  else if (aLeg < 2.5){ A = K; dir = normalize(F - K); }
  else { A = F; dir = vec2(1.0, 0.0); }
}
vec2 legRot(vec2 yz, vec2 dir){ return vec2(yz.x * dir.x - yz.y * dir.y, yz.x * dir.y + yz.y * dir.x); }
`;
function riderMat(U){
  const m = toon(0xffffff, { vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCrank = U;
    sh.vertexShader = LEG_GLSL + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec2 legA = vec2(0.0), legD = vec2(1.0, 0.0);
        if (aLeg > 0.5){ legFrame(legA, legD); objectNormal.yz = legRot(objectNormal.yz, legD); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (aLeg > 0.5){ transformed.yz = legA + legRot(transformed.yz, legD); }`);
  };
  m.customProgramCacheKey = () => 'rider-legs';
  return m;
}
// 阴影 pass 用同样的腿（不然影子里的腿是竖直的一根）
function riderDepth(U){
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCrank = U;
    sh.vertexShader = LEG_GLSL + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      if (aLeg > 0.5){ vec2 legA, legD; legFrame(legA, legD); transformed.yz = legA + legRot(transformed.yz, legD); }`);
  };
  m.customProgramCacheKey = () => 'rider-legs-depth';
  return m;
}

// 返回 Group（车加人），车轮最低点在 y = 0（放在地面高度上即可，不用再抬），由调用方摆放和移动；g.pedal(角度) 设曲柄角（弧度），每帧调用
export function rider(app, coat, pants, bikeColor = '#f2c230', basket = true){
  const g = bike(bikeColor, basket);
  const U = { value: 0 };
  const body = mesh(riderGeo(coat, pants), riderMat(U), true, true);
  body.customDepthMaterial = riderDepth(U);
  body.position.y = BIKE_LIFT;   // bike() 整车抬了 BIKE_LIFT（车轮最低点贴地），人跟着车座、车把一起抬
  g.add(body);
  g.pedal = (a) => { U.value = a; };
  app.world.add(g);
  return g;
}
