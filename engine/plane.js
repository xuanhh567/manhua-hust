// 法桐（二球悬铃木）：华科老路两边最常见的行道树，高 15–20 m。
// 树形照实拍：迷彩一样斑驳的浅色树皮（米白、灰绿、橄榄褐一块块），下段 1.5 m 刷白；离地三米多分成三四根主枝，
// 斜着往外撑开成杯状，朝路中间的主枝更长更斜，两排树在路中间上空几乎合拢成隧道。树下仰拍时主枝从四周往天上放射。
// 远处每簇小枝是一团叶云，镜头靠近时叶云收小、小枝梢头长出一片片掌状叶，叶子之间露出天空，逆光时叶子透亮。
// 四季：3 月新叶刚冒出来，黄绿、稀；7 月浓绿；11 月金黄到橙褐，夹着少量黄绿；1 月落光，只剩挂在枝头的一串串果球。
// 季节变化全在显卡里按 uniform 缩放，不重算实例矩阵。另含路面落叶 planeLeafCarpet、飘落的法桐叶和春天的飞絮 planeLeafFall
import { THREE, C, tmp, UP, mulberry32, toon, emissiveByInstanceColor, reduceMotion } from './ctx.js';
import { lumpyGeo } from './leaf.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SNOW, state } from './season.js';

const { clamp, smoothstep } = THREE.MathUtils;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/* ---------- 四季目标值 ----------
 * leaf 叶量（0 落光、1 满冠），size 叶片大小（春天新叶小），ball 果球
 * a、b、c 三种叶色：每片叶按自己的随机数取一种（约 55% a、30% b、15% c）；ballC 果球颜色；carpet 路面落叶 */
const PSEASON = {
  spring: { leaf: 0.5, size: 0.68, ball: 0.75, a: '#c3da6a', b: '#a6cc5c', c: '#dfe48a', ballC: '#7b6444', carpet: 0 },
  summer: { leaf: 1, size: 1, ball: 0.5, a: '#4e8e3e', b: '#3f7c37', c: '#67a347', ballC: '#6e8a40', carpet: 0 },
  autumn: { leaf: 0.92, size: 1, ball: 1, a: '#e7b046', b: '#c8752f', c: '#a9ad4a', ballC: '#7a5634', carpet: 1 },
  winter: { leaf: 0, size: 0.85, ball: 1, a: '#b48a52', b: '#8f6a40', c: '#9a8250', ballC: '#6a5036', carpet: 0.3 },
};
const NEAR = 16, FAR = 40;            // 叶片、果球的远近渐变（米），长焦按比例缩短，超广角按比例拉长
const LUMP_NEAR = 11, LUMP_FAR = 34;  // 叶云的远近渐变：钻到树下时叶云收没，只剩叶片和叶缝里的天空（仰拍不会看到一个个圆饼）

/* ---------- 共享 uniform ---------- */
const PU = {
  uCamPos: { value: V() }, uZoom: { value: 1 },
  uSunV: { value: V(0, 0, -1) }, uTrans: { value: 0 },
  uLeaf: { value: 1 }, uSize: { value: 1 }, uLump: { value: 1 }, uBall: { value: 1 }, uCoreN: { value: 0 },
  uA: { value: C('#4e8e3e') }, uB: { value: C('#3f7c37') }, uC: { value: C('#67a347') }, uBallC: { value: C('#7a5634') },
  uSnow: { value: 0 }, uSnowC: { value: SNOW }, uPaintY: { value: 1.6 },
  uBark0: { value: C('#7d775c') }, uBark1: { value: C('#b3b294') }, uBark2: { value: C('#e2ddc6') }, uPaint: { value: C('#f2f0ea') },
};

// 顶点：vLod（0 远 1 近）、mh（每个实例的随机数，季节切换时一片片错开，也决定叶色）
const VBODY = {
  leaf: 'transformed *= smoothstep(0.0, 0.35, vLod) * smoothstep(mh * 0.6, mh * 0.6 + 0.4, uLeaf) * uSize;',
  // 树冠内芯（实例号小于 uCoreN）周围没有叶片，按 0.6 倍距离算：离得更远就收没，中距离不会剩下孤零零的圆饼
  lump: `float lodR = 1.0 - smoothstep(${LUMP_NEAR.toFixed(1)}, ${LUMP_FAR.toFixed(1)}, distance(lodC, uCamPos) * sqrt(uZoom) * (0.85 + 0.3 * mh) * (float(gl_InstanceID) < uCoreN ? 0.6 : 1.0));
      transformed *= (1.0 - lodR) * (1.0 - lodR) * uLump;`,
  ball: 'transformed *= smoothstep(0.0, 0.4, vLod) * smoothstep(mh * 0.5, mh * 0.5 + 0.5, uBall);',
  carpet: '',
};
// 片元：三种叶色按随机数取；叶云比叶片暗一档，叶片浮在叶云表面才分得出层次
const PICK = 'vec3 lc = vVar < 0.55 ? uA : (vVar < 0.85 ? uB : uC);';
const FCOLOR = {
  leaf: `${PICK} diffuseColor.rgb *= lc;`,
  // 叶云大多取主色，少数混一点副色，远看不会是一块块拼色
  lump: `vec3 lc = mix(uA, vVar < 0.8 ? uB : uC, step(0.6, vVar) * 0.45); diffuseColor.rgb *= lc * 0.86;`,
  ball: 'diffuseColor.rgb *= uBallC;',
  carpet: '',
};
const TRANS_K = { leaf: 1.15, lump: 0.7, ball: 0.2, carpet: 0 };
// 叶背透光：从叶子背光的一面看（树下仰拍时多半是这样），叶子整体亮一档，像阳光透过叶片

function patch(mat, role){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, PU);
    sh.vertexShader = 'uniform vec3 uCamPos;\nuniform float uZoom, uLeaf, uSize, uLump, uBall, uCoreN;\nvarying float vLod, vVar;\n'
      + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vLod = 0.0; vVar = 0.5; float mh = 0.5;
      #ifdef USE_INSTANCING
        vec3 lodC = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        mh = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
        vVar = fract(mh * 7.31 + 0.17);
        vLod = 1.0 - smoothstep(${NEAR.toFixed(1)}, ${FAR.toFixed(1)}, distance(lodC, uCamPos) * uZoom * (0.82 + 0.36 * mh));
        ${VBODY[role]}
      #endif`);
    sh.fragmentShader = 'uniform vec3 uSunV, uA, uB, uC, uBallC;\nuniform float uTrans;\nvarying float vLod, vVar;\n'
      + sh.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + FCOLOR[role])
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance *= diffuseColor.rgb;
      float tBack = dot(normalize(-vViewPosition), uSunV);
      totalEmissiveRadiance += diffuseColor.rgb * uTrans * ${TRANS_K[role].toFixed(2)} * (step(0.55, tBack) + step(0.85, tBack)) * 0.24;
      ${role === 'leaf' ? 'totalEmissiveRadiance += diffuseColor.rgb * uTrans * 0.32 * (1.0 - step(0.0, dot(normal, uSunV)));' : ''}`);
  };
  mat.customProgramCacheKey = () => 'plane-' + role;
  return mat;
}

// 树皮：按世界坐标的两层值噪声分三档（橄榄褐、灰绿、米白），硬分界，像法桐剥落的迷彩树皮；
// uPaintY 以下刷白；冬天朝上的面积雪。plain 为真时（细枝）不画斑块，只用材质本色
const NOISE = `
  float pHash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float pNoise(vec3 p){
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(pHash(i), pHash(i + vec3(1, 0, 0)), f.x), mix(pHash(i + vec3(0, 1, 0)), pHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(pHash(i + vec3(0, 0, 1)), pHash(i + vec3(1, 0, 1)), f.x), mix(pHash(i + vec3(0, 1, 1)), pHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }`;
function barkPatch(mat, plain){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, PU);
    sh.vertexShader = 'varying vec3 vBarkP;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vBarkP = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #ifdef USE_INSTANCING
        vBarkP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #endif`);
    sh.fragmentShader = 'uniform float uSnow, uPaintY;\nuniform vec3 uSnowC, uBark0, uBark1, uBark2, uPaint;\nvarying vec3 vBarkP;\n' + NOISE + '\n'
      + sh.fragmentShader.replace('#include <lights_toon_fragment>', `
      ${plain ? '' : `float bn = pNoise(vBarkP * vec3(1.6, 0.9, 1.6)) * 0.62 + pNoise(vBarkP * vec3(4.2, 2.4, 4.2) + 7.1) * 0.38;
      vec3 bc = bn < 0.44 ? uBark0 : (bn < 0.6 ? uBark1 : uBark2);
      diffuseColor.rgb *= bc;
      diffuseColor.rgb = mix(diffuseColor.rgb, uPaint, step(vBarkP.y, uPaintY));`}
      float snowUp = step(0.45, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow * 1.2, 1.0));
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => 'plane-bark' + (plain ? '-plain' : '');
  return mat;
}

/* ---------- 几何 ---------- */
// 法桐叶：掌状 5 裂（中裂片最长，两侧两对裂片，最下一对小），叶柄在原点，长 1 沿 +y，正面 +z；沿中脉微折。10 个三角形
export function planeLeafGeo(){
  const pts = [[0, 0], [0.17, 0.07], [0.5, 0.2], [0.3, 0.36], [0.44, 0.7], [0.13, 0.6], [0, 0.98], [-0.13, 0.6], [-0.44, 0.7], [-0.3, 0.36], [-0.5, 0.2], [-0.17, 0.07]];
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, -Math.abs(p.getX(i)) * 0.25);
  g.computeVertexNormals(); return g;
}
// 果球：一根细柄往下垂，挂两个毛球（二球悬铃木），原点在柄的上端
function ballGeo(){
  const stalk = new THREE.CylinderGeometry(0.008, 0.008, 0.62, 3, 1); stalk.translate(0, -0.31, 0);
  const b1 = new THREE.IcosahedronGeometry(0.085, 0); b1.translate(0.01, -0.34, 0);
  const b2 = new THREE.IcosahedronGeometry(0.085, 0); b2.translate(-0.01, -0.6, 0.01);
  for (const g of [stalk, b1, b2]){ g.deleteAttribute('uv'); }
  return mergeGeometries([stalk, b1, b2].map(g => g.index ? g.toNonIndexed() : g));
}

/* ---------- 长一棵树的骨架 ----------
 * 树干离地约 0.19 倍树高分成 3–4 根主枝（杯状），每根主枝两段、越往上越往外弯，之后每级分 2–3 枝，第 4 级是末梢枝；
 * 末梢枝上长 3–5 根小枝，小枝梢头一簇叶。所有枝条收在一个扁椭球树冠里，树冠中心朝路中间推 reach 米；
 * clipX 给出时，树冠不越过路中线外侧 clipX 米（两排树冠之间留一道天缝） */
function grow(t, ti, out){
  const rnd = mulberry32(t.seed ?? (ti * 7919 + 101)), lr = (a, b) => a + (b - a) * rnd();
  const S = t.h / 17;
  const side = t.side || 0;
  const inward = V(-side, 0, 0);
  const base = V(t.x, t.y, t.z);
  const reach = t.reach ?? 2.4 * S;
  const cc = V(t.x, t.y + t.h * 0.62, t.z).addScaledVector(inward, reach);
  const rx = t.r ?? 6 * S, rz = t.rz ?? rx * 0.82, ry = t.h * 0.3;
  const clipX = t.clipX;
  const inside = (p) => {
    let k = ((p.x - cc.x) / rx) ** 2 + ((p.y - cc.y) / ry) ** 2 + ((p.z - cc.z) / rz) ** 2;
    if (clipX !== undefined && side && side * p.x < clipX) k += 2;   // 越过天缝的不要
    return k;
  };
  const e = V();
  const F = lr(0.17, 0.21) * t.h, r0 = 0.3 * S;
  const tdir = V(lr(-0.05, 0.05), 1, lr(-0.05, 0.05)).addScaledVector(inward, 0.05).normalize();
  out.segs.push({ p: base.clone(), dir: tdir, len: F + 0.3, r: r0, k: 0 });
  const top = base.clone().addScaledVector(tdir, F);

  function clip(p, d, L){
    for (let k = 0; k < 8; k++){ e.copy(p).addScaledVector(d, L); if (inside(e) < 1 || L < 0.3) break; L *= 0.82; }
    return L;
  }
  function outward(q){ const o = q.clone().sub(cc); o.y = 0; if (o.lengthSq() < 1e-4) o.set(rnd() - 0.5, 0, rnd() - 0.5); return o.normalize(); }

  function branch(p, d, len, r, lvl){
    const L = clip(p, d, len);
    out.segs.push({ p: p.clone(), dir: d.clone(), len: L, r, k: lvl });
    if (lvl >= 4 || L < 0.5 * S){ twigCluster(p, d, L, 3 + Math.floor(rnd() * 3)); return; }
    // 侧枝：第 3、4 级枝条中段斜着长出短枝，梢头也有叶簇，树冠里面才不空
    if (lvl >= 3 && rnd() < 0.7){
      const q = p.clone().addScaledVector(d, L * lr(0.35, 0.8));
      const sd = d.clone().multiplyScalar(0.35).addScaledVector(outward(q), 0.65).add(V(lr(-0.3, 0.3), lr(-0.1, 0.5), lr(-0.3, 0.3))).normalize();
      const sl = clip(q, sd, lr(0.7, 1.2) * S);
      out.segs.push({ p: q, dir: sd, len: sl, r: Math.max(r * 0.4, 0.025 * S), k: lvl + 1 });
      twigCluster(q, sd, sl, 3 + (rnd() < 0.5 ? 1 : 0));
    }
    const nc = lvl <= 2 ? 3 : (rnd() < 0.4 ? 3 : 2);
    for (let c = 0; c < nc; c++){
      const q = p.clone().addScaledVector(d, L * (c === 0 ? 1 : lr(0.5, 0.9)));
      // 越往外越平：高级别的枝条往水平方向摊开，梢头略下垂
      const nd = d.clone().multiplyScalar(c === 0 ? 0.75 : 0.45)
        .add(V(lr(-0.7, 0.7), lr(-0.25, 0.3) - lvl * 0.04, lr(-0.7, 0.7))).addScaledVector(outward(q), 0.45).normalize();
      branch(q, nd, len * lr(0.6, 0.72), r * 0.62, lvl + 1);
    }
  }
  // 末梢枝上的小枝和梢头的叶；这一簇算一团叶云
  function twigCluster(p, d, L, nt){
    const pts = [];
    for (let k = 0; k < nt; k++){
      const q = p.clone().addScaledVector(d, L * lr(0.3, 1.0));
      const td = d.clone().multiplyScalar(0.5).addScaledVector(outward(q), 0.5).add(V(lr(-0.7, 0.7), lr(-0.1, 0.7), lr(-0.7, 0.7))).normalize();
      const tl = lr(0.5, 0.95) * S;
      out.twigs.push({ p: q, dir: td, len: tl });
      const tip = q.clone().addScaledVector(td, tl);
      pts.push(tip);
      // 一根小枝梢头 5 片叶，朝外、朝上散开
      for (let j = 0; j < 5; j++){
        const ld = td.clone().multiplyScalar(0.6).add(V(lr(-1, 1), lr(-0.3, 0.9), lr(-1, 1))).normalize();
        out.leaves.push({ p: tip.clone().addScaledVector(ld, lr(0.05, 0.42) * S).add(V(0, lr(-0.15, 0.1), 0)), d: ld, s: lr(0.62, 0.86) * S, spin: rnd() * 6.28, v: lr(0.86, 1.1) });
      }
      // 果球：约两成小枝挂一串
      if (rnd() < 0.2) out.balls.push({ p: q.clone().addScaledVector(td, tl * lr(0.4, 0.9)), s: S * lr(0.9, 1.15), sway: lr(-0.25, 0.25), spin: rnd() * 6.28 });
    }
    const c = pts.reduce((a, b) => a.add(b), V()).multiplyScalar(1 / pts.length);
    let rad = 0; for (const q of pts) rad = Math.max(rad, q.distanceTo(c));
    c.lerp(p.clone().addScaledVector(d, L * 0.6), 0.25);
    out.lumps.push({ p: c, r: Math.max(0.75 * S, rad * 0.95), rot: rnd() * 6.28, tilt: lr(-0.3, 0.3), v: lr(-1, 1) });
  }

  // 树冠内芯：几团大叶云把各簇之间的空当填上，远看连成一整片（近处同样收小）
  for (let j = 0; j < 5; j++){
    const a = j * 2.39996 + lr(-0.3, 0.3), u = lr(0.25, 0.6);
    const p = V(cc.x + Math.cos(a) * rx * u, cc.y + lr(-0.05, 0.45) * ry, cc.z + Math.sin(a) * rz * u);
    if (inside(p) > 1) continue;
    out.cores.push({ p, r: lr(1.5, 2.0) * S, rot: rnd() * 6.28, tilt: lr(-0.3, 0.3), v: lr(-1, 0.4) });
  }
  // 主枝：方位角均匀分开，第一根朝路中间；朝路中间的更斜、更长
  const n = t.leaders ?? (rnd() < 0.55 ? 3 : 4);
  const a0 = Math.atan2(inward.z, inward.x || 1e-4) + lr(-0.35, 0.35);
  for (let i = 0; i < n; i++){
    const a = a0 + i * 6.283 / n + lr(-0.25, 0.25);
    const dirH = V(Math.cos(a), 0, Math.sin(a));
    const inw = Math.max(0, dirH.dot(inward));
    const th = lr(0.36, 0.52) + inw * 0.16;
    const d1 = V(dirH.x * Math.sin(th), Math.cos(th), dirH.z * Math.sin(th));
    const L1 = lr(0.2, 0.25) * t.h * (1 + inw * 0.15);
    out.segs.push({ p: top.clone(), dir: d1.clone(), len: L1, r: r0 * 0.66, k: 1 });
    const p2 = top.clone().addScaledVector(d1, L1);
    // 主枝上段再往外弯一点
    const th2 = th + lr(0.08, 0.2);
    const d2 = V(dirH.x * Math.sin(th2), Math.cos(th2), dirH.z * Math.sin(th2)).add(V(lr(-0.1, 0.1), 0, lr(-0.1, 0.1))).normalize();
    // 下段中途分出一根副枝
    const q = top.clone().addScaledVector(d1, L1 * lr(0.55, 0.8));
    const sd = d1.clone().add(V(lr(-0.6, 0.6), lr(0.1, 0.4), lr(-0.6, 0.6))).addScaledVector(outward(q), 0.3).normalize();
    branch(q, sd, lr(0.14, 0.18) * t.h, r0 * 0.4, 2);
    branch(p2, d2, lr(0.17, 0.21) * t.h, r0 * 0.5, 2);
  }
  return { S };
}

// 把 +y 轴转到 d
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

// trees: [{ x, y, z, h, side, r?, rz?, reach?, clipX?, seed?, leaders? }]
//   h 树高（米，15–20 为成年行道法桐），side 是树在路的哪一侧（-1 在 -x、1 在 +x），树冠朝另一侧（路中间）推 reach 米
//   r、rz 树冠横向半径（x、z）；clipX 给出时树冠不越过路中线外侧 clipX 米
// opts.paintH：树干刷白的高度（米，默认 1.5）
// 返回 { leaves, lumps, balls, segs }，方便场景算落叶和飘叶的位置
export function plantPlanes(app, trees, { paintH = 1.5 } = {}){
  const { world } = app;
  const { M, S: SC } = tmp;
  const out = { segs: [], twigs: [], leaves: [], lumps: [], cores: [], balls: [] };
  trees.forEach((t, i) => grow(t, i, out));
  // 内芯排在叶云最前面，着色器按实例号认出来
  PU.uCoreN.value = out.cores.length;
  out.lumps = [...out.cores, ...out.lumps];
  PU.uPaintY.value = (app.groundY ?? 0) + paintH;

  /* 枝干：树干、主枝、各级枝条一个网格（斑驳树皮），小枝一个网格（灰褐） */
  const segGeo = new THREE.CylinderGeometry(0.66, 1, 1, 8); segGeo.translate(0, 0.5, 0);
  const twigGeo = new THREE.CylinderGeometry(0.018, 0.034, 1, 4); twigGeo.translate(0, 0.5, 0);
  const segMat = barkPatch(toon(0xffffff), false), twigMat = barkPatch(toon('#7a705c'), true);
  const segI = new THREE.InstancedMesh(segGeo, segMat, out.segs.length);
  out.segs.forEach((b, i) => { M.compose(b.p, _q.setFromUnitVectors(UP, b.dir), SC.set(b.r, b.len, b.r)); segI.setMatrixAt(i, M); });
  const twigI = new THREE.InstancedMesh(twigGeo, twigMat, Math.max(1, out.twigs.length));
  out.twigs.forEach((b, i) => { M.compose(b.p, _q.setFromUnitVectors(UP, b.dir), SC.set(1, b.len, 1)); twigI.setMatrixAt(i, M); });
  segI.castShadow = true; segI.receiveShadow = true; twigI.castShadow = false; twigI.receiveShadow = true;
  world.add(segI, twigI);

  /* 叶：叶面法线大致是叶簇朝外的方向，绕法线随机转 */
  const col = new THREE.Color();
  const leafMat = patch(toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }), 'leaf');
  const leafGeo = planeLeafGeo(); leafGeo.translate(0, -0.45, 0);   // 叶心放在原点，缩放时不往一边偏
  const leafI = new THREE.InstancedMesh(leafGeo, leafMat, Math.max(1, out.leaves.length));
  const ZV = V(0, 0, 1);
  out.leaves.forEach((l, i) => {
    _q.setFromUnitVectors(ZV, l.d).multiply(_q2.setFromAxisAngle(ZV, l.spin));
    M.compose(l.p, _q, SC.setScalar(l.s)); leafI.setMatrixAt(i, M);
    leafI.setColorAt(i, col.setScalar(l.v));
  });
  leafI.castShadow = false; leafI.receiveShadow = true; leafI.frustumCulled = false;
  world.add(leafI);

  /* 果球 */
  const ballMat = patch(toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.15 }), 'ball');
  const ballI = new THREE.InstancedMesh(ballGeo(), ballMat, Math.max(1, out.balls.length));
  out.balls.forEach((b, i) => {
    _q.setFromAxisAngle(UP, b.spin).multiply(_q2.setFromAxisAngle(V(1, 0, 0), b.sway));
    M.compose(b.p, _q, SC.setScalar(b.s)); ballI.setMatrixAt(i, M);
    ballI.setColorAt(i, col.setScalar(1));
  });
  ballI.castShadow = false; ballI.receiveShadow = true; ballI.frustumCulled = false;
  world.add(ballI);

  /* 叶云（远看）：80 面的起伏球，远处才看得见，近处收没。自己投影：阴影 pass 用下面的深度材质，
   * 按季节缩放，并缩到叶云的 0.68 倍（不跟镜头远近变，地上的光斑不会随镜头跳），团和团之间漏光，路面上才是一块块光斑 */
  const lumpMat = patch(toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }), 'lump');
  const lumpI = new THREE.InstancedMesh(lumpyGeo(0.55, 1), lumpMat, Math.max(1, out.lumps.length));
  out.lumps.forEach((l, i) => {
    M.compose(l.p, _q.setFromEuler(tmp.E.set(l.tilt, l.rot, l.tilt * 0.7)), SC.set(l.r, l.r * 0.62, l.r)); lumpI.setMatrixAt(i, M);
    lumpI.setColorAt(i, col.setScalar(1 + l.v * 0.06));
  });
  const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depthMat.onBeforeCompile = (sh) => {
    sh.uniforms.uLump = PU.uLump;
    sh.vertexShader = 'uniform float uLump;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed *= uLump * 0.68;');
  };
  depthMat.customProgramCacheKey = () => 'plane-shadow';
  lumpI.customDepthMaterial = depthMat;
  lumpI.castShadow = true; lumpI.receiveShadow = true; lumpI.frustumCulled = false;
  world.add(lumpI);

  // 叶片的包围盒，全景离得远时整批叶片不画
  const leafBox = new THREE.Box3();
  for (const l of out.leaves) leafBox.expandByPoint(l.p);
  leafBox.expandByScalar(1);

  /* 四季：自己插值（和 season.js 一样的速度），只改 uniform */
  const m = { leaf: 1, size: 1, ball: 1, a: C('#4e8e3e'), b: C('#3f7c37'), c: C('#67a347'), ballC: C('#7a5634') }, tc = new THREE.Color();
  let first = true;
  app.onUpdate((dt) => {
    const s = PSEASON[state.season] || PSEASON.summer;
    const k = first ? 1 : 1 - Math.exp(-dt * 2.6);
    first = false;
    m.leaf += (s.leaf - m.leaf) * k; m.size += (s.size - m.size) * k; m.ball += (s.ball - m.ball) * k;
    m.a.lerp(tc.set(s.a), k); m.b.lerp(tc.set(s.b), k); m.c.lerp(tc.set(s.c), k); m.ballC.lerp(tc.set(s.ballC), k);
    PU.uLeaf.value = m.leaf; PU.uSize.value = m.size; PU.uBall.value = m.ball;
    // 叶云跟着叶量走：春天新叶稀，叶云小一圈；落光时为 0
    PU.uLump.value = clamp(m.leaf * (0.2 + 0.8 * m.size) * (0.6 + 0.4 * m.leaf), 0, 1);
    PU.uA.value.copy(m.a); PU.uB.value.copy(m.b); PU.uC.value.copy(m.c); PU.uBallC.value.copy(m.ballC);
    lumpI.visible = PU.uLump.value > 0.003;
    ballI.visible = m.ball > 0.003;
    // 有叶时小枝藏在叶云里；冬天光秃秃的小枝才投影
    twigI.castShadow = PU.uLump.value < 0.3;
  });
  app.onApply((cur) => {
    const glow = clamp(0.4 - cur.night * 0.5 + (cur.dir.y < 0.6 ? 0.1 : 0), 0.04, 0.5);
    leafMat.emissiveIntensity = glow * 0.8; lumpMat.emissiveIntensity = glow * 0.75; ballMat.emissiveIntensity = glow * 0.4;
    const lowSun = 1 - smoothstep(cur.dir.y, 0.48, 0.72);
    PU.uTrans.value = (1 - smoothstep(cur.night, 0.35, 0.9)) * (0.5 + 0.5 * lowSun);
    PU.uSnow.value = cur.snow;
  });
  const sunV = V();
  app.onFrame((camera) => {
    PU.uCamPos.value.copy(camera.position);
    PU.uZoom.value = clamp(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(17)), 0.35, 1.6);
    leafI.visible = PU.uLeaf.value > 0.003 && leafBox.distanceToPoint(camera.position) * PU.uZoom.value * 0.82 < FAR;
    camera.updateMatrixWorld();
    if (app.sun) sunV.copy(app.sun.position).sub(app.sun.target.position);
    if (sunV.lengthSq() < 1e-6) sunV.set(0, 1, 0);
    PU.uSunV.value.copy(sunV).transformDirection(camera.matrixWorldInverse);
  });
  console.info(`法桐 ${trees.length} 棵：枝 ${out.segs.length}、小枝 ${out.twigs.length}、叶 ${out.leaves.length}、叶云 ${out.lumps.length}、果球 ${out.balls.length}`);
  return out;
}

// 路面落叶：spots 是 [{ x, y, z }]，秋天铺开、冬天剩一点，春夏收起。平贴地面、不写深度（不进描边），按 z 排序从远到近画
export function planeLeafCarpet(app, spots){
  const { M, Q, P, S, E } = tmp;
  spots = [...spots].sort((a, b) => a.z - b.z);
  const rnd = mulberry32(5151);
  const geo = planeLeafGeo(); geo.translate(0, -0.45, 0); geo.rotateX(-Math.PI / 2);
  const mat = toon(0xffffff, { side: THREE.DoubleSide });
  mat.depthWrite = false;
  const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  inst.receiveShadow = true; inst.renderOrder = 1;
  const cols = ['#d39a3e', '#c07a35', '#e0b04e', '#a9683a', '#cf8f3a', '#b8a04a'].map(C);
  const items = spots.map((p, i) => {
    inst.setColorAt(i, cols[Math.floor(rnd() * cols.length)]);
    return { p: V(p.x, p.y, p.z), r: rnd() * 6.283, s: 0.3 + rnd() * 0.18, h: rnd() };
  });
  app.world.add(inst);
  let amt = -1, first = true;
  app.onUpdate((dt) => {
    const want = (PSEASON[state.season] || PSEASON.summer).carpet;
    const next = first ? want : amt + (want - amt) * (1 - Math.exp(-dt * 2.6));
    first = false;
    if (Math.abs(next - amt) < 1e-4) return;
    amt = Math.abs(next - want) < 0.003 ? want : next;
    inst.visible = amt > 0.01;
    if (!inst.visible) return;
    // 叶量少时按每片叶的随机数先收掉一部分，不是整片一起缩小
    items.forEach((d, i) => {
      const k = clamp((amt - d.h * 0.7) / 0.3, 0, 1);
      Q.setFromEuler(E.set(0, d.r, 0)); S.setScalar(Math.max(d.s * k, 1e-4)); P.copy(d.p);
      M.compose(P, Q, S); inst.setMatrixAt(i, M);
    });
    inst.instanceMatrix.needsUpdate = true;
  });
  return inst;
}

/* ---------- 飘落物：秋天的法桐叶、冬天零星的枯叶、春天果球散开的飞絮 ----------
 * 引擎自带的飘叶是银杏叶形，这里换成掌状的法桐叶（场景里把引擎的 leaf、petal 出生区域藏到底座下面）。
 * spawn(d, fresh) 给 d.p 赋出生位置（fresh 为真时在整个高度范围里随机，否则在树冠高度）
 * 走透明队列、不写深度：会被树和楼挡住，但不进深度图，不会被描成黑点 */
const FALL = {
  autumn: { kind: 'leaf', share: 1, cols: ['#e3a843', '#cc7f33', '#eec05a', '#b9673a', '#d79a3c'] },
  winter: { kind: 'leaf', share: 0.22, cols: ['#9a7046', '#86603c', '#b08a58'] },
  spring: { kind: 'fluff', share: 1, cols: ['#f6f2e6', '#ffffff', '#ebe4cf'] },
  summer: { kind: 'none', share: 0, cols: ['#ffffff'] },
};
export function planeLeafFall(app, spawn, count = 300){
  const { M, Q, S, E } = tmp;
  const groundY = app.groundY ?? 0;
  const mat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3, transparent: true, depthWrite: false, forceSinglePass: true });
  mat.onBeforeCompile = emissiveByInstanceColor;
  mat.customProgramCacheKey = () => 'plane-fall';
  const leafG = planeLeafGeo(); leafG.translate(0, -0.45, 0);
  const fluffG = new THREE.IcosahedronGeometry(0.5, 0);
  const inst = new THREE.InstancedMesh(leafG, mat, count);
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  inst.frustumCulled = false; inst.renderOrder = 2; inst.visible = false;
  app.world.add(inst);
  const rnd = mulberry32(6161);
  const parts = [];
  for (let i = 0; i < count; i++){ parts.push({ p: V(), v: 1, ph: rnd() * 6.283, spin: 0.6 + rnd() * 1.6, s: 0.8 + rnd() * 0.4, on: rnd() }); inst.setColorAt(i, C('#ffffff')); }
  let mode = '', amp = 0;
  const reset = (d, fresh) => {
    spawn(d, fresh);
    d.v = FALL[mode].kind === 'fluff' ? 0.12 + rnd() * 0.18 : 0.6 + rnd() * 0.5;
  };
  app.onUpdate((dt, T) => {
    if (mode !== state.season){
      mode = state.season; amp = 0;
      const f = FALL[mode] || FALL.summer;
      inst.visible = f.kind !== 'none';
      if (!inst.visible) return;
      inst.geometry = f.kind === 'fluff' ? fluffG : leafG;
      const cols = f.cols.map(C);
      parts.forEach((d, i) => { reset(d, true); inst.setColorAt(i, cols[i % cols.length]); });
      inst.instanceColor.needsUpdate = true;
    }
    if (!inst.visible) return;
    const f = FALL[mode];
    const fluff = f.kind === 'fluff';
    amp = Math.min(1, amp + dt * 0.8);
    if (reduceMotion) dt = 0;
    parts.forEach((d, i) => {
      const live = d.on < f.share;
      if (live){
        d.p.y -= d.v * dt;
        const sw = fluff ? 0.45 : 0.8;
        d.p.x += Math.sin(T * (fluff ? 0.5 : 1.3) + d.ph) * sw * dt;
        d.p.z += Math.cos(T * (fluff ? 0.4 : 0.9) + d.ph) * sw * 0.6 * dt;
        if (d.p.y < groundY + 0.05) reset(d, false);
      }
      // 叶子翻着落：绕两个轴转；飞絮只是慢慢转
      Q.setFromEuler(E.set(T * d.spin * (fluff ? 0.3 : 1) + d.ph, T * d.spin * 0.7, d.ph + Math.sin(T * 2 + d.ph) * 0.6));
      S.setScalar(live ? (fluff ? 0.075 : 0.42) * d.s * amp : 0);
      M.compose(d.p, Q, S); inst.setMatrixAt(i, M);
    });
    inst.instanceMatrix.needsUpdate = true;
  });
  app.onApply((cur) => { mat.emissiveIntensity = (FALL[mode]?.kind === 'fluff' ? 0.55 : 0.3) * (1 - 0.6 * cur.night); });
  return inst;
}
