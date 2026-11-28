// 玉兰：深灰色枝干一路分叉到小枝（主枝 → 二级枝 → 三级枝 → 末梢枝 → 小枝和短枝），小枝梢头开花
// 树冠形状跟着全局的叶子形状开关（leafstyle.js），不随远近变化：
//   团团：每一簇小枝是一团花云（花期）或叶团（夏秋），团块分三层：末梢枝外壳、二三级枝侧面的中层、树冠内芯
//   叶片：一朵朵杯状花（花期）、一片片倒卵形叶（夏秋）
// 四季：春天满树花、几乎没叶（一部分还是花苞）；夏天绿叶；秋天黄叶，枝头已经有花芽；冬天是细密的枯枝和毛茸茸的花芽（两种形状一样）
// 品种：pink 是二乔玉兰（外面紫粉、里面白），white 是白玉兰（奶白）。西十二楼前两种混种
// 季节变化全在显卡里按 uniform 缩放，不重算实例矩阵；影子由低模阴影代理投（两种形状共用）；另含树下的落花 petalCarpet
import { THREE, C, tmp, UP, mulberry32, toon } from './ctx.js';
import { petalGeo } from './leaf.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SNOW, state } from './season.js';
import { onLeafStyle } from './leafstyle.js';

const { clamp, smoothstep } = THREE.MathUtils;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/* ---------- 四季目标值 ----------
 * bloom 花（含花苞），leaf 叶，fuzz 冬芽（毛茸茸的花芽），leafC 叶色 */
const MSEASON = {
  spring: { bloom: 1, leaf: 0, fuzz: 0, leafC: '#9cc860' },
  summer: { bloom: 0, leaf: 1, fuzz: 0, leafC: '#4a8a3a' },
  autumn: { bloom: 0, leaf: 0.85, fuzz: 0.45, leafC: '#cfa443' },
  winter: { bloom: 0, leaf: 0, fuzz: 1, leafC: '#8a7a50' },
};
const KIND = {
  // base 是花瓣基部（外侧）的颜色，越往瓣尖越接近 uTipC；lump 是远看花云的颜色
  pink: { base: ['#b8437c', '#c65289', '#a9437c', '#d0699a', '#bd5a8f'], lump: '#e4a2c2', bud: '#a63d73' },
  white: { base: ['#efe3c6', '#f4ebd8', '#e8dbb8', '#f1e6cc'], lump: '#f4ecdc', bud: '#e2d2ac' },
};
const BRANCH = '#3f3633', FUZZ = '#8f8a6e';
const CAST = 0.7;     // 团团投影的比例：只有七成团块进阴影 pass，地上留得住光斑
const CUT = 0.15;     // 开天窗：去掉一成半的外层、中层小枝簇（连团块、小枝、花一起去，偏低、偏里的优先），树下仰拍时天从缝隙里透出来
const CUT_LUMP = 0.4; // 团团模式再多开一些天窗：排名在 CUT 和 CUT_LUMP 之间的小枝簇只去团块（叶片模式、冬天枝条不变），露天、露楼
// 团块横向、竖向的缩放（乘半径）：横向收窄一点，斜上方远看照样连成片，树下往上看投影小一些，透得出天
const LUMP_XZ = 0.85, LUMP_Y = 1.0;

/* ---------- 共享 uniform ---------- */
const MU = {
  uSunV: { value: V(0, 0, -1) }, uTrans: { value: 0 },
  uBloom: { value: 1 }, uLeaf: { value: 0 }, uFuzz: { value: 0 }, uLumpS: { value: 1 }, uLeafW: { value: 0 },
  uLeafC: { value: C('#4a8a3a') }, uTipC: { value: C('#fff3f5') },
  uSnow: { value: 0 }, uSnowC: { value: SNOW }, uTwigK: { value: 1 },
};

// 顶点：按角色和季节缩放（不随远近变化）。mh 是每个实例的随机数，季节切换时一朵朵错开出现
const VBODY = {
  flower: `float bl = smoothstep(mh * 0.5, mh * 0.5 + 0.5, uBloom);
      vTip = aTip;
      float op = aOpen * (0.45 + 0.55 * bl);              // 开花：瓣尖从收拢到张开
      transformed.xz *= mix(1.0, op, aTip);
      transformed *= bl;`,
  leaf: 'transformed *= smoothstep(mh * 0.4, mh * 0.4 + 0.6, uLeaf);',
  fuzz: 'transformed *= smoothstep(mh * 0.3, mh * 0.3 + 0.7, uFuzz) * uTwigK;',   // 小枝收起时花芽也收起，不悬空
  lump: `vPuff = aPuff;
      transformed *= uLumpS;`,
  carpet: 'transformed *= smoothstep(mh * 0.6, mh * 0.6 + 0.4, uBloom);',
};
// 片元：改颜色（在色阶光照之前），再加自发光和逆光透光
const FCOLOR = {
  // 花瓣外侧从基部的紫粉渐变到瓣尖的白；内侧（背面）整体偏白
  flower: `float tipK = gl_FrontFacing ? pow(vTip, 1.4) * 0.82 : 0.5 + 0.45 * vTip;
      diffuseColor.rgb = mix(diffuseColor.rgb, uTipC, tipK);`,
  // 花簇里每个小圆泡深浅不一：约四成偏向瓣尖的白，少数再白一档（远看像一朵朵花）
  lump: `diffuseColor.rgb = mix(diffuseColor.rgb, uLeafC * (0.9 + 0.2 * diffuseColor.g), uLeafW);
      vec3 spotC = mix(uTipC, uLeafC * 1.3, uLeafW);
      diffuseColor.rgb = mix(diffuseColor.rgb, spotC, step(0.6, vPuff) * 0.3 + step(0.88, vPuff) * 0.25);
      diffuseColor.rgb *= 1.0 - step(vPuff, 0.12) * 0.12;`,
  leaf: '', fuzz: '', carpet: '',
};
const TRANS_K = { flower: 1.3, lump: 0.8, leaf: 1.0, fuzz: 0.4, carpet: 0 };

function patch(mat, role){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, MU);
    const flower = role === 'flower';
    sh.vertexShader = 'uniform float uBloom, uLeaf, uFuzz, uLumpS, uTwigK;\n'
      + (role === 'lump' ? 'attribute float aPuff;\nvarying float vPuff;\n' : '')
      + (flower ? 'attribute float aTip;\nattribute float aOpen;\nvarying float vTip;\n' : '')
      + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float mh = 0.5;
      #ifdef USE_INSTANCING
        mh = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
        ${VBODY[role]}
      #endif`);
    sh.fragmentShader = 'uniform vec3 uSunV, uLeafC, uTipC;\nuniform float uTrans, uLeafW;\n'
      + (role === 'lump' ? 'varying float vPuff;\n' : '')
      + (flower ? 'varying float vTip;\n' : '')
      + sh.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + FCOLOR[role])
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      ${role === 'fuzz' ? `float rim = 1.0 - abs(dot(normal, normalize(vViewPosition)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.92, 0.85), smoothstep(0.3, 0.9, rim) * 0.8);` : ''}
      totalEmissiveRadiance *= diffuseColor.rgb;
      float tBack = dot(normalize(-vViewPosition), uSunV);
      totalEmissiveRadiance += diffuseColor.rgb * uTrans * ${TRANS_K[role].toFixed(2)} * (step(0.55, tBack) + step(0.85, tBack)) * 0.22;`);
  };
  mat.customProgramCacheKey = () => 'mag-' + role;
  return mat;
}
// 枝干：朝上的面冬天刷白（硬分界）。twig：小枝按 uTwigK 缩短（团团模式有花有叶时收起来，不从团块缝里戳出来）
// 枝条（非 twig）：团团模式有花有叶时按 aKeep 截短（0 整根收起），不留伸出团块的光杆和杆头
const KEEP_V = `float kk = mix(aKeep, 1.0, uTwigK);
      transformed.y *= kk; transformed.xz *= min(1.0, kk * 30.0);`;
function snowPatch(mat, twig = false){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, MU);
    sh.vertexShader = twig
      ? 'uniform float uTwigK;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n      transformed.y *= uTwigK;')
      : 'uniform float uTwigK;\nattribute float aKeep;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n      ' + KEEP_V);
    sh.fragmentShader = 'uniform float uSnow;\nuniform vec3 uSnowC;\n' + sh.fragmentShader.replace('#include <lights_toon_fragment>', `
      float snowUp = step(0.45, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow * 1.2, 1.0));
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => twig ? 'mag-twig' : 'mag-branch';
  return mat;
}
const toonM = (extra = {}) => toon(0xffffff, extra);
// 阴影代理：主 pass 里把顶点扔到裁剪空间外（不光栅化），阴影 pass 用自己的深度材质，跟花云一样按 uLumpS 缩放
function shadowOnlyMat(){
  return new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }',
    colorWrite: false, depthWrite: false,
  });
}
function proxyDepthMat(){
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLumpS = MU.uLumpS;
    sh.vertexShader = 'uniform float uLumpS;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n      transformed *= uLumpS;');
  };
  m.customProgramCacheKey = () => 'mag-proxy-depth';
  return m;
}
// 枝条的阴影深度材质：跟主 pass 一样按 aKeep 截短，收起的枝条不留影子
function keepDepthMat(){
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTwigK = MU.uTwigK;
    sh.vertexShader = 'uniform float uTwigK;\nattribute float aKeep;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n      ' + KEEP_V);
  };
  m.customProgramCacheKey = () => 'mag-branch-depth';
  return m;
}

/* ---------- 几何 ---------- */
// 一朵花：内外两轮各 3 片花瓣（外轮张得开，内轮直一些），每片瓣中间鼓、两边往里卷，像个杯子。
// 花朵轴向 +y，高约 0.85。aTip 是每个顶点在花瓣上的位置（0 瓣基、1 瓣尖）。正面（gl_FrontFacing）是花瓣外侧
function flowerGeo(){
  const pos = [], tipA = [], idx = [];
  const VS = [0, 0.55, 1], WS = [0.07, 0.42, 0.24], US = [-1, 0, 1];
  const petal = (a, len, phi0, phi1) => {
    const r = V(Math.cos(a), 0, Math.sin(a)), t = V(-Math.sin(a), 0, Math.cos(a)), base = pos.length / 3;
    for (const v of VS){
      const phi = phi0 + (phi1 - phi0) * v, s = v * len;
      const sp = V().addScaledVector(r, Math.sin(phi) * s).addScaledVector(UP, Math.cos(phi) * s + 0.02);
      const w = WS[VS.indexOf(v)] * len;
      for (const u of US){
        const p = sp.clone().addScaledVector(t, u * w).addScaledVector(r, -0.5 * u * u * w);   // 两边往里卷
        pos.push(p.x, p.y, p.z); tipA.push(v);
      }
    }
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++){
      const a0 = base + j * 3 + i, b0 = a0 + 1, c0 = a0 + 3, d0 = c0 + 1;
      idx.push(a0, c0, b0, b0, c0, d0);
    }
  };
  for (let k = 0; k < 3; k++) petal(k * 2.094 + 0.3, 0.98, 0.42, 0.78);          // 外轮
  for (let k = 0; k < 3; k++) petal(k * 2.094 + 1.347, 0.9, 0.16, 0.36);         // 内轮
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aTip', new THREE.Float32BufferAttribute(tipA, 1));
  g.setIndex(idx); g.computeVertexNormals();
  // 保证法线朝外（正面是花瓣外侧）：中心那条的中点法线应和径向同向，不同向就整体翻转绕序
  const n = g.attributes.normal, p = g.attributes.position;
  if (n.getX(4) * p.getX(4) + n.getZ(4) * p.getZ(4) < 0){
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3){ const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    g.computeVertexNormals();
  }
  return g;
}
// 花簇：一个细分球面上鼓出 N 个圆包（偏向上半球），像一团菜花；表面圆滑，只在包和包之间的凹缝出墨线。
// aPuff 记每个顶点所在圆包的「鼓起程度 × 这个包的随机数」，片元里包顶偏白（远看像一朵朵花）。单位大小，外缘约在半径 1 处
// 团块小（半径半米上下）、数量多，用 2 级细分（180 面）+ 8 个宽一点的包就够圆
function puffGeo(detail = 2, N = 8, pw = 5){
  const rnd = mulberry32(31);
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);
  const cs = [];
  for (let i = 0; i < N; i++){
    const y = 1 - 1.55 * (i + 0.5) / N, rr = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996;
    cs.push({ d: V(Math.cos(a) * rr, y, Math.sin(a) * rr).normalize(), h: rnd(), k: 0.85 + rnd() * 0.3 });
  }
  const p = g.attributes.position, puff = new Float32Array(p.count), v = V();
  for (let i = 0; i < p.count; i++){
    v.fromBufferAttribute(p, i);
    let best = 0, bh = 0;
    for (const c of cs){
      const t = Math.max(0, v.dot(c.d));
      const b = Math.pow(t, pw) * c.k;          // 包的形状：越靠近包心越鼓
      if (b > best){ best = b; bh = c.h; }
    }
    const r = 0.7 + 0.3 * best;
    v.multiplyScalar(r); v.y *= 0.88;
    p.setXYZ(i, v.x, v.y, v.z);
    puff[i] = best > 0.55 ? 0.35 + 0.65 * bh : 0.2 * bh;   // 包顶取这个包的随机数，凹缝里偏暗
  }
  g.setAttribute('aPuff', new THREE.Float32BufferAttribute(puff, 1));
  g.computeVertexNormals();
  return g;
}
// 冬芽：上尖下圆的小毛笔头，轴向 +y，高 1
function fuzzGeo(){
  const pts = [[0, 0], [0.3, 0.12], [0.36, 0.42], [0.24, 0.75], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(pts, 5);
}
// 玉兰叶：倒卵形，沿中脉折一点，叶柄在原点，长 1 沿 +y，正面 +z
function leafGeo(){
  const pts = [[0, 0], [0.16, 0.22], [0.25, 0.55], [0.2, 0.84], [0, 1], [-0.2, 0.84], [-0.25, 0.55], [-0.16, 0.22]];
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, -Math.abs(p.getX(i)) * 0.35);
  g.computeVertexNormals(); return g;
}

/* ---------- 长一棵树的骨架 ----------
 * 树干在 1.4–2.0 m 处分成 4–6 根主枝；主枝分 3 根二级枝，二级枝分 3 根三级枝，三级枝分 2–3 根末梢枝；
 * 二、三级枝中段还斜着长出带一簇小枝的侧枝。每簇 3–7 根小枝，四成小枝中段再分一根短枝，梢头开花（冬天是毛茸茸的花芽）
 * 团块分三层：外层（末梢枝那簇）、中层（侧枝那簇）各两小团，裹住小枝梢头；内芯 12 处各两团把空当填上。团块底不低于 2.4 倍 S，人钻得到树下
 * 所有枝条收在一个椭球树冠里（中心在 0.56 倍树高，横向半径 r，竖向半径 0.43 倍树高）；lean 把树冠整体推向一侧
 * 团块的大小、位置用另一个随机数（lrnd），枝条骨架的随机序列和以前一样（叶片模式、冬天的枝条不变） */
function grow(t, ti, out){
  const rnd = mulberry32(t.seed ?? (ti * 7919 + 13)), lr = (a, b) => a + (b - a) * rnd();
  const lrnd = mulberry32((t.seed ?? (ti * 7919 + 13)) + 4242), lr2 = (a, b) => a + (b - a) * lrnd();
  const S = t.h / 9;
  const base = V(t.x, t.y, t.z);
  const cc = V(t.x + (t.lean?.[0] || 0), t.y + t.h * 0.56, t.z + (t.lean?.[1] || 0));
  const ry = t.h * 0.43, rxz = t.r;
  const inside = (p) => ((p.x - cc.x) / rxz) ** 2 + ((p.y - cc.y) / ry) ** 2 + ((p.z - cc.z) / rxz) ** 2;
  const yMin = base.y + 2.4 * S;
  const clusters = [], own = [];
  const fork = lr(1.4, 2.0) * S, r0 = 0.13 * S * (t.r / 4.2);
  const tdir = V(lr(-0.08, 0.08), 1, lr(-0.08, 0.08)).normalize();
  out.segs.push({ p: base.clone(), dir: tdir, len: fork + 0.15, r: r0, keep: 1 });
  const top = base.clone().addScaledVector(tdir, fork);
  const e = V();
  // 团块大小按离树干的远近加权：外圈大（最多 1.45 倍）、贴着树干的小，远看外轮廓饱满，树下往上看中间透天
  const hk = (q) => clamp(1 + 0.65 * (2 * clamp(Math.hypot(q.x - cc.x, q.z - cc.z) / rxz, 0, 1) - 1), 0.3, 1.45);
  const lump = (p, r, layer) => ({ p, r, ti, rot: lrnd() * 6.28, tilt: lr2(-0.3, 0.3), v: lr2(-1, 1), layer });

  // par：母枝（记下这根枝条长在母枝的哪儿，团团模式截短母枝用），f：长在母枝长度的几成处
  function branch(p, d, len, r, lvl, par, f){
    let L = len;
    for (let k = 0; k < 8; k++){ e.copy(p).addScaledVector(d, L); if (inside(e) < 1 || L < 0.3) break; L *= 0.82; }
    const seg = { p: p.clone(), dir: d.clone(), len: L, r, kids: [] };
    out.segs.push(seg); own.push(seg);
    if (par) par.kids.push({ s: seg, f });
    // 末梢枝：这簇被开天窗去掉时末梢枝也一起去，树冠底下不留一把光杆
    if (lvl >= 4 || L < 0.45){ twigCluster(p, d, L, 5 + Math.floor(rnd() * 3), 0, seg); return; }
    // 侧花枝：第 2、3 级枝条中段斜着长出短枝，梢头也开花，树冠中层才不空
    if (lvl >= 2){
      const ns = lvl === 2 ? 2 : (rnd() < 0.5 ? 1 : 2);
      for (let k = 0; k < ns; k++){
        const fs = lr(0.25, 0.85), q = p.clone().addScaledVector(d, L * fs);
        const o = q.clone().sub(cc); o.y *= 0.3; o.normalize();
        const sd = d.clone().multiplyScalar(0.3).addScaledVector(o, 0.7).add(V(lr(-0.4, 0.4), lr(0.2, 0.8), lr(-0.4, 0.4))).normalize();
        const sl = lr(0.55, 1.0) * S;
        const side = { p: q, dir: sd, len: sl, r: Math.max(r * 0.42, 0.022 * S) };
        out.segs.push(side); own.push(side); seg.kids.push({ s: side, f: fs });
        twigCluster(q, sd, sl, 3 + (rnd() < 0.5 ? 1 : 0), 1, side);    // 这簇被去掉时侧枝也一起去，不留光杆
      }
    }
    const nc = lvl <= 2 ? 3 : (rnd() < 0.5 ? 2 : 3);
    for (let c = 0; c < nc; c++){
      const fc = c === 0 ? 1 : lr(0.45, 0.9), q = p.clone().addScaledVector(d, L * fc);
      const o = q.clone().sub(cc); o.y = 0;
      if (o.lengthSq() < 1e-4) o.set(rnd() - 0.5, 0, rnd() - 0.5);
      o.normalize();
      const nd = d.clone().multiplyScalar(c === 0 ? 0.8 : 0.5).add(V(lr(-0.8, 0.8), lr(-0.3, 0.35), lr(-0.8, 0.8))).addScaledVector(o, 0.4).normalize();
      branch(q, nd, len * lr(0.58, 0.72), r * 0.6, lvl + 1, seg, fc);
    }
  }
  // 末梢枝上的小枝和梢头的花；这一簇算一个小枝簇（团团模式是两小团花云）
  // layer：0 外层（末梢枝），1 中层（侧枝），2 内芯；seg 是这簇长在上面的枝条
  function twigCluster(p, d, L, nt, layer, seg){
    const pts = [], t0 = out.twigs.length, p0 = out.tips.length;
    for (let k = 0; k < nt; k++){
      const q = p.clone().addScaledVector(d, L * lr(0.3, 1.0));
      const o = q.clone().sub(cc); o.y *= 0.4; o.normalize();
      const td = d.clone().multiplyScalar(0.5).addScaledVector(o, 0.5).add(V(lr(-0.7, 0.7), lr(0.3, 0.9), lr(-0.7, 0.7))).normalize();
      const tl = lr(0.4, 0.8) * S;
      out.twigs.push({ p: q, dir: td, len: tl, r: 1 });
      const tip = q.clone().addScaledVector(td, tl);
      out.tips.push({ p: tip, dir: td, ti, side: false, h: rnd() });
      pts.push(tip);
      if (rnd() < 0.6){
        // 小枝中段侧面再开一朵（多半是花苞）
        const d2 = td.clone().add(V(lr(-0.8, 0.8), 0.6, lr(-0.8, 0.8))).normalize();
        const q2 = q.clone().addScaledVector(td, tl * lr(0.35, 0.7)).addScaledVector(d2, 0.06 * S);
        out.tips.push({ p: q2, dir: d2, ti, side: true, h: rnd() });
      }
      if (rnd() < 0.45){
        // 短枝：小枝中段再分一根，梢头也有一个花芽（冬天枝条才细密）
        const d3 = td.clone().add(V(lr(-0.9, 0.9), lr(0.1, 0.6), lr(-0.9, 0.9))).normalize();
        const q3 = q.clone().addScaledVector(td, tl * lr(0.3, 0.6));
        const l3 = lr(0.2, 0.34) * S;
        out.twigs.push({ p: q3, dir: d3, len: l3, r: 0.7 });
        const tip3 = q3.clone().addScaledVector(d3, l3);
        out.tips.push({ p: tip3, dir: d3, ti, side: false, h: rnd() });
        pts.push(tip3);
      }
    }
    // 开天窗排名、「垂得太低」还按整簇一个大团来算（和以前一样，所以叶片模式和冬天去掉的小枝不变）
    const anchor = p.clone().addScaledVector(d, L * 0.6);
    const c = pts.reduce((a, b) => a.add(b), V()).multiplyScalar(1 / pts.length);
    let rad = 0; for (const q of pts) rad = Math.max(rad, q.distanceTo(c));
    c.lerp(anchor, 0.2);
    rnd(); lr(-0.3, 0.3); lr(-1, 1);       // 以前单个大团的朝向、色差，照旧取掉，后面枝条的随机序列不变
    const cl = { p: c, layer, u: rnd(), seg, lumps: [], tw: [t0, out.twigs.length], tp: [p0, out.tips.length] };
    cl.low = c.y - Math.max(0.62 * S, rad * 1.1) * 0.6 < yMin;     // 垂得比人头还低的那簇整簇不要
    // 团块：梢头按最远点采样挑出最多三个，各自就近成一小团，颗粒细一些，看得出一簇簇花
    let a = pts[0], b = pts[1], far = -1;
    for (const x of pts) for (const y of pts){ const dd = x.distanceToSquared(y); if (dd > far){ far = dd; a = x; b = y; } }
    const sd = [a, b];
    while (sd.length < 3 && sd.length < pts.length){
      let bx = null, bd = -1;
      for (const x of pts){ const dm = Math.min(...sd.map(y => x.distanceToSquared(y))); if (dm > bd){ bd = dm; bx = x; } }
      sd.push(bx);
    }
    const gs = sd.map(() => []);
    for (const x of pts){ let bi = 0; for (let i = 1; i < sd.length; i++) if (x.distanceToSquared(sd[i]) < x.distanceToSquared(sd[bi])) bi = i; gs[bi].push(x); }
    for (const g of gs){
      if (!g.length) continue;
      const gc = g.reduce((s, x) => s.add(x), V()).multiplyScalar(1 / g.length);
      let gr = 0; for (const x of g) gr = Math.max(gr, x.distanceTo(gc));
      gc.lerp(anchor, 0.25);
      cl.lumps.push(lump(gc, Math.max(lr2(0.43, 0.51) * S * hk(gc), gr * 0.9), layer));
    }
    // 枝梢藏进团块：离最近那团太远（团块压扁过、有凹缝，按 0.68 / 0.64 倍半径的椭球算）就把那团往枝梢挪，不留伸出来的杆头
    const tipE = p.clone().addScaledVector(d, L);
    let nl = null, nk = 1e9;
    for (const l of cl.lumps){
      const k = Math.hypot((tipE.x - l.p.x) / (0.68 * LUMP_XZ), (tipE.y - l.p.y) / (0.64 * LUMP_Y), (tipE.z - l.p.z) / (0.68 * LUMP_XZ)) / l.r;
      if (k < nk){ nk = k; nl = l; }
    }
    if (nk > 0.6) nl.p.sub(tipE).multiplyScalar(0.6 / nk).add(tipE);
    for (const l of cl.lumps) l.p.y = Math.max(l.p.y, yMin + 0.6 * l.r);
    seg.cl = cl;
    clusters.push(cl);
  }

  // 树冠内芯：12 处、每处两团中等大小的团块（整体压低一点）把各簇之间的空当填上，远看连成一整片（比外层大，但不再是一整块大软糖，树下仰拍透得出天）
  for (let j = 0; j < 12; j++){
    const a = j * 2.39996 + lr(-0.3, 0.3), u = lr(0.25, 0.68);
    const p = V(cc.x + Math.cos(a) * rxz * u, cc.y + lr(-0.2, 0.5) * ry, cc.z + Math.sin(a) * rxz * u);
    const R = lr(1.3, 1.7) * S * (rxz / 4.2);
    rnd(); lr(-0.3, 0.3); lr(-1, 0.4); rnd();     // 以前单个大团的朝向、色差，照旧取掉
    const cl = { p, layer: 2, low: false, lumps: [] };
    const a1 = lrnd() * 6.283;
    for (let k = 0; k < 2; k++){
      const ak = a1 + k * 3.1416 + lr2(-0.4, 0.4);
      const o = V(Math.cos(ak), lr2(-0.4, 0.4), Math.sin(ak)).normalize().multiplyScalar(R * 0.5);
      const q = p.clone().add(o); q.y -= 0.1 * ry;
      const l = lump(q, R * lr2(0.44, 0.5) * hk(q) * (1 - 0.85 * clamp((q.y - cc.y) / ry, -1, 1)), 2);     // 内芯偏高的团小、偏低的大：树下仰拍时正上方透天
      l.v = Math.min(l.v, 0.4);
      cl.lumps.push(l);
    }
    clusters.push(cl);
  }
  const n = t.leaders ?? (4 + Math.floor(rnd() * 2.5));
  const a0 = rnd() * 6.283;
  for (let i = 0; i < n; i++){
    const a = a0 + i * 6.283 / n + lr(-0.3, 0.3), th = lr(0.3, 0.8);
    const d = V(Math.sin(th) * Math.cos(a), Math.cos(th), Math.sin(th) * Math.sin(a));
    if (t.lean) d.add(V(t.lean[0], 0, t.lean[1]).multiplyScalar(0.06)).normalize();
    branch(top, d, lr(0.34, 0.44) * t.h, r0 * 0.62, 1, null, 1);
  }
  // 开天窗：外层、中层小枝簇按「随机 + 偏低 + 靠树干」打分，分最高的 CUT 那一份整簇去掉（内芯不动）；
  // 接下来到 CUT_LUMP 的那一份只在团团模式里去掉团块
  const shell = clusters.filter(c => c.layer < 2 && !c.low);
  for (const c of shell){
    const low = 1 - clamp((c.p.y - yMin) / (2 * ry), 0, 1);
    const inner = 1 - clamp(Math.hypot(c.p.x - cc.x, c.p.z - cc.z) / rxz, 0, 1);
    c.key = c.u + 0.45 * low + 0.3 * inner;
  }
  const order = shell.slice().sort((a, b) => b.key - a.key);
  const cut = new Set(order.slice(0, Math.round(shell.length * CUT)));
  const cutL = new Set(order.slice(0, Math.round(shell.length * CUT_LUMP)));
  for (const c of clusters){
    c.gone = cut.has(c) || c.low; c.lumpGone = c.gone || cutL.has(c);
    if (!c.lumpGone) out.lumps.push(...c.lumps);
    if (!c.gone) continue;
    for (let i = c.tw[0]; i < c.tw[1]; i++) out.twigs[i].dead = true;
    for (let i = c.tp[0]; i < c.tp[1]; i++) out.tips[i].dead = true;
    if (c.seg) c.seg.dead = true;
  }
  // 团团模式（有花有叶时）枝条只画到它钻进团块的地方（按团块凹缝那么大的椭球算，杆头藏在团块表面里面）；
  // 后面还要接到露在外面的子枝、侧枝的，画到最后那根子枝为止。整根都埋在团块里的收起，团块上不留一截截黑棍、黑点
  const kept = out.lumps.filter(l => l.ti === ti);
  const inL = (x) => kept.some(l => ((x.x - l.p.x) / (0.66 * LUMP_XZ * l.r)) ** 2 + ((x.y - l.p.y) / (0.6 * LUMP_Y * l.r)) ** 2 + ((x.z - l.p.z) / (0.66 * LUMP_XZ * l.r)) ** 2 < 1);
  const entry = (s) => { for (let k = 0; k <= 20; k++) if (inL(e.copy(s.p).addScaledVector(s.dir, s.len * k / 20))) return k / 20; return 1; };
  for (let i = own.length - 1; i >= 0; i--){
    const s = own[i];
    if (s.dead || s.cl?.lumpGone){ s.keep = 0; continue; }
    let k = entry(s);
    for (const { s: c, f } of s.kids || []) if (c.keep > 0) k = Math.max(k, f);
    s.keep = k < 0.04 ? 0 : k;
  }
  return { S, rnd, lr };
}

// 把 +y 轴转到 d，再绕 d 随机转 spin
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
function orient(d, spin){ return _q.setFromUnitVectors(UP, d).multiply(_q2.setFromAxisAngle(UP, spin)); }

// trees: [{ x, y, z, h, r, kind: 'pink' | 'white', seed?, leaders?, lean?: [dx, dz] }]
//   h 树高（米，8–10 为成年玉兰），r 树冠横向半径；lean 把树冠中心往一侧推（米），比如让树冠伸向路面
// 返回 { tips, lumps }：tips 是所有花位（落花、飘花瓣可以按它定位置）
export function plantMagnolias(app, trees){
  const { world } = app;
  const { M, P, S: SC } = tmp;
  const out = { segs: [], twigs: [], tips: [], lumps: [] };
  const info = trees.map((t, i) => grow(t, i, out));
  out.segs = out.segs.filter(b => !b.dead); out.twigs = out.twigs.filter(b => !b.dead); out.tips = out.tips.filter(tp => !tp.dead);

  /* 枝干：树干、主枝、各级枝条一个网格，小枝一个网格 */
  const segGeo = new THREE.CylinderGeometry(0.64, 1, 1, 7); segGeo.translate(0, 0.5, 0);
  const twigGeo = new THREE.CylinderGeometry(0.016, 0.03, 1, 4); twigGeo.translate(0, 0.5, 0);
  const branchMat = snowPatch(toon(BRANCH));
  const segI = new THREE.InstancedMesh(segGeo, branchMat, out.segs.length);
  out.segs.forEach((b, i) => { M.compose(b.p, _q.setFromUnitVectors(UP, b.dir), SC.set(b.r, b.len, b.r)); segI.setMatrixAt(i, M); });
  segGeo.setAttribute('aKeep', new THREE.InstancedBufferAttribute(Float32Array.from(out.segs, b => b.keep ?? 1), 1));
  segI.customDepthMaterial = keepDepthMat();
  const twigI = new THREE.InstancedMesh(twigGeo, snowPatch(toon(BRANCH), true), Math.max(1, out.twigs.length));
  out.twigs.forEach((b, i) => { M.compose(b.p, _q.setFromUnitVectors(UP, b.dir), SC.set(b.r, b.len, b.r)); twigI.setMatrixAt(i, M); });
  segI.castShadow = true; segI.receiveShadow = true; twigI.castShadow = false; twigI.receiveShadow = true;
  world.add(segI, twigI);

  /* 花、花苞：同一个网格，aOpen 决定开多大（花苞 0.25–0.4，开花 0.75–1） */
  const col = new THREE.Color();
  const fGeo = flowerGeo();
  const nF = out.tips.length;
  const openA = new Float32Array(nF);
  const flowerMat = patch(toonM({ side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.4 }), 'flower');
  const flowerI = new THREE.InstancedMesh(fGeo, flowerMat, Math.max(1, nF));
  out.tips.forEach((tp, i) => {
    const t = trees[tp.ti], k = KIND[t.kind] || KIND.pink, { S, lr } = info[tp.ti];
    const bud = tp.side ? tp.h < 0.7 : tp.h < 0.22;
    openA[i] = bud ? lr(0.22, 0.4) : lr(0.72, 1.0);
    const fd = tp.dir.clone().add(V(0, 0.6, 0)).normalize();
    const s = 0.32 * S * lr(0.85, 1.15) * (bud ? 0.8 : 1);
    M.compose(tp.p, orient(fd, tp.h * 6.28), SC.setScalar(s)); flowerI.setMatrixAt(i, M);
    col.set(k.base[Math.floor(tp.h * 97) % k.base.length]);
    if (bud) col.lerp(C(k.bud), 0.5);
    flowerI.setColorAt(i, col.offsetHSL(0, 0, (tp.h - 0.5) * 0.06));
  });
  fGeo.setAttribute('aOpen', new THREE.InstancedBufferAttribute(openA, 1));
  flowerI.castShadow = false; flowerI.receiveShadow = true; flowerI.frustumCulled = false;
  world.add(flowerI);

  /* 冬芽：主梢头一个，毛茸茸的灰绿色 */
  const mainTips = out.tips.filter(tp => !tp.side);
  const fuzzI = new THREE.InstancedMesh(fuzzGeo(), patch(toon(FUZZ, { emissive: 0xffffff, emissiveIntensity: 0.15 }), 'fuzz'), Math.max(1, mainTips.length));
  mainTips.forEach((tp, i) => {
    const { S, lr } = info[tp.ti];
    const fd = tp.dir.clone().add(V(0, 0.6, 0)).normalize();
    M.compose(tp.p, orient(fd, tp.h * 6.28), SC.set(0.11 * S, 0.17 * S * lr(0.85, 1.2), 0.11 * S)); fuzzI.setMatrixAt(i, M);
  });
  fuzzI.castShadow = false; fuzzI.receiveShadow = true; fuzzI.frustumCulled = false;
  world.add(fuzzI);

  /* 叶：每个主梢头 5 片，围着梢头斜伸出去、叶面朝上 */
  const leaves = [];
  for (const tp of mainTips){
    const { lr } = info[tp.ti];
    for (let k = 0; k < 5; k++){
      const a = tp.h * 6.28 + k * 1.2566 + lr(-0.4, 0.4);
      const ld = tp.dir.clone().multiplyScalar(0.55).add(V(Math.cos(a), lr(-0.25, 0.25), Math.sin(a))).normalize();
      leaves.push({ p: tp.p.clone().addScaledVector(tp.dir, -lr(0.02, 0.18)), d: ld, s: lr(0.34, 0.46) * info[tp.ti].S, v: lr(0.82, 1.12), ti: tp.ti });
    }
  }
  const leafMat = patch(toonM({ side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }), 'leaf');
  const leafI = new THREE.InstancedMesh(leafGeo(), leafMat, Math.max(1, leaves.length));
  const bx = V(), by = V(), bz = V();
  leaves.forEach((l, i) => {
    by.copy(l.d); bz.copy(UP).addScaledVector(by, -by.y);
    if (bz.lengthSq() < 1e-4) bz.set(1, 0, 0);
    bz.normalize(); bx.crossVectors(by, bz);
    M.makeBasis(bx, by, bz).scale(SC.setScalar(l.s)).setPosition(l.p); leafI.setMatrixAt(i, M);
    leafI.setColorAt(i, col.setRGB(l.v, l.v * (0.96 + 0.08 * ((i * 0.618) % 1)), l.v));
  });
  leafI.castShadow = false; leafI.receiveShadow = true; leafI.frustumCulled = false;
  world.add(leafI);

  /* 团团：春天是花团，夏秋混成叶团；团块本身不投影，影子交给下面的阴影代理 */
  // 投影的团块排在前面（代理和团块共用实例矩阵，用 count 只让前 nCast 个投影）
  const crnd = mulberry32(5150);
  const lumps = out.lumps.map(l => ({ l, cast: crnd() < CAST }));
  lumps.sort((a, b) => (b.cast ? 1 : 0) - (a.cast ? 1 : 0));
  const nCast = lumps.filter(x => x.cast).length;
  const lumpMat = patch(toonM({ emissive: 0xffffff, emissiveIntensity: 0.3 }), 'lump');
  const lumpI = new THREE.InstancedMesh(puffGeo(), lumpMat, Math.max(1, lumps.length));
  lumps.forEach(({ l }, i) => {
    const k = KIND[trees[l.ti].kind] || KIND.pink;
    M.compose(l.p, _q.setFromEuler(tmp.E.set(l.tilt, l.rot, l.tilt * 0.7)), SC.set(l.r * LUMP_XZ, l.r * LUMP_Y, l.r * LUMP_XZ)); lumpI.setMatrixAt(i, M);
    lumpI.setColorAt(i, col.set(k.lump).offsetHSL(l.v * 0.012, 0, l.v * 0.05));
  });
  lumpI.castShadow = false; lumpI.receiveShadow = true; lumpI.frustumCulled = false;
  world.add(lumpI);
  // 阴影代理：80 面的二十面体，半径只取团块的 0.7（树冠变满以后地上还留得住光斑），两种形状都用它投影
  let proxyGeo = new THREE.IcosahedronGeometry(0.7, 1); proxyGeo.deleteAttribute('normal'); proxyGeo.deleteAttribute('uv');
  proxyGeo = mergeVertices(proxyGeo); proxyGeo.computeVertexNormals();
  const proxy = new THREE.InstancedMesh(proxyGeo, shadowOnlyMat(), Math.max(1, lumps.length));
  proxy.instanceMatrix = lumpI.instanceMatrix; proxy.count = nCast;
  proxy.customDepthMaterial = proxyDepthMat();
  proxy.castShadow = true; proxy.receiveShadow = false; proxy.frustumCulled = false;
  world.add(proxy);

  // 叶子形状开关：团团只画团块，叶片只画花、叶；冬芽和枝条两种一样。切换只改 visible（下一帧 onUpdate 里按季节一起算）
  let style = 'lump';
  onLeafStyle((s) => { style = s; });

  /* 四季：自己插值（和 season.js 一样的速度），只改 uniform */
  const m = { bloom: 0, leaf: 0, fuzz: 0, leafC: C('#4a8a3a') }, tc = new THREE.Color();
  let first = true;
  app.onUpdate((dt) => {
    const s = MSEASON[state.season] || MSEASON.spring;
    const k = first ? 1 : 1 - Math.exp(-dt * 2.6);
    first = false;
    m.bloom += (s.bloom - m.bloom) * k; m.leaf += (s.leaf - m.leaf) * k; m.fuzz += (s.fuzz - m.fuzz) * k;
    m.leafC.lerp(tc.set(s.leafC), k);
    MU.uBloom.value = m.bloom; MU.uLeaf.value = m.leaf; MU.uFuzz.value = m.fuzz;
    MU.uLumpS.value = Math.max(m.bloom * 0.95, m.leaf);
    MU.uLeafW.value = m.leaf / Math.max(m.leaf + m.bloom, 1e-3);
    MU.uLeafC.value.copy(m.leafC);
    leafMat.color.copy(m.leafC);
    const leafy = style === 'leaf', crown = MU.uLumpS.value > 0.003;
    flowerI.visible = leafy && m.bloom > 0.003; leafI.visible = leafy && m.leaf > 0.003;
    lumpI.visible = !leafy && crown; proxy.visible = crown;
    // 有花有叶时小枝藏在树冠里；冬天光秃秃的枝才投影
    twigI.castShadow = MU.uLumpS.value < 0.3;
    // 团团模式有花有叶时小枝整个收进团块（小枝底部常在团块外面，缩一半也会从缝里戳出一把黑刺）；冬天落叶时再长出来
    MU.uTwigK.value = leafy ? 1 : 1 - clamp(MU.uLumpS.value * 1.6, 0, 1);
    twigI.visible = MU.uTwigK.value > 0.01;
    fuzzI.visible = m.fuzz > 0.003 && MU.uTwigK.value > 0.01;
  });
  app.onApply((cur) => {
    const glow = clamp(0.42 - cur.night * 0.5 + (cur.dir.y < 0.6 ? 0.12 : 0), 0.04, 0.55);
    flowerMat.emissiveIntensity = glow * 1.5; lumpMat.emissiveIntensity = glow * 0.85; leafMat.emissiveIntensity = glow * 0.7;
    const lowSun = 1 - smoothstep(cur.dir.y, 0.48, 0.72);
    MU.uTrans.value = (1 - smoothstep(cur.night, 0.35, 0.9)) * (0.5 + 0.5 * lowSun);
    MU.uSnow.value = cur.snow;
  });
  const sunV = V();
  app.onFrame((camera) => {
    camera.updateMatrixWorld();
    if (app.sun) sunV.copy(app.sun.position).sub(app.sun.target.position);
    if (sunV.lengthSq() < 1e-6) sunV.set(0, 1, 0);
    MU.uSunV.value.copy(sunV).transformDirection(camera.matrixWorldInverse);
  });
  return { tips: out.tips, lumps: out.lumps };
}

// 树下的落花：spots 是 [{ x, y, z, kind? }]，春天铺开，其余季节收起。平贴地面、不写深度（不进描边）
export function petalCarpet(app, spots){
  const { M, Q, P, S, E } = tmp;
  const rnd = mulberry32(4242);
  const geo = petalGeo().rotateX(-Math.PI / 2);
  const mat = patch(toonM({ side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.25 }), 'carpet');
  mat.depthWrite = false;
  const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  inst.receiveShadow = true; inst.renderOrder = 1; inst.frustumCulled = false;
  const pinks = ['#f2c6d8', '#e9a9c6', '#fbe6ee', '#dc8fb5'].map(C), whites = ['#f8f1e2', '#fffaf2', '#efe4cc'].map(C);
  spots.forEach((p, i) => {
    M.compose(P.set(p.x, p.y, p.z), Q.setFromEuler(E.set(0, rnd() * 6.28, 0)), S.setScalar(0.16 + rnd() * 0.1));
    inst.setMatrixAt(i, M);
    const cs = p.kind === 'white' ? whites : pinks;
    inst.setColorAt(i, cs[Math.floor(rnd() * cs.length)]);
  });
  app.world.add(inst);
  return inst;
}
