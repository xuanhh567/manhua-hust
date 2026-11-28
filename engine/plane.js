// 法桐（二球悬铃木）：华科老路两边最常见的行道树，高 15–20 m。
// 树形照实拍：迷彩一样斑驳的浅色树皮（米白、灰绿、橄榄褐一块块），下段 1.5 m 刷白；离地三米多分成三四根主枝，
// 斜着往外撑开成杯状，朝路中间的主枝更长更斜，两排树在路中间上空几乎合拢成隧道。树下仰拍时主枝从四周往天上放射。
// 树冠有两种形状，由全局开关（leafstyle.js，底部按钮或 L 键）切换，不随镜头远近变化：
//   团团（默认）：一团团圆润的叶云，挂在小枝簇、二级枝和主枝上，再沿树冠外壳补满，分外、中、内几层
//   叶片：同样的位置换成一片片掌状叶（四分之三贴在叶云外壳上，其余在里面），逆光时叶子透亮
// 四季：3 月新叶刚冒出来，黄绿、稀；7 月浓绿；11 月金黄到橙褐，夹着少量黄绿；1 月落光，只剩满树细枝和挂在枝头的一串串果球
// （各级枝条沿途还冒出短枝和更细的小枝，只在叶子稀时显示，冬天整个树冠是一层密密的细枝）。
// 季节变化全在显卡里按 uniform 缩放，不重算实例矩阵。另含路面落叶 planeLeafCarpet、飘落的法桐叶和春天的飞絮 planeLeafFall
import { THREE, C, tmp, UP, mulberry32, toon, emissiveByInstanceColor, reduceMotion } from './ctx.js';
import { lumpyGeo } from './leaf.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SNOW, state } from './season.js';
import { onLeafStyle } from './leafstyle.js';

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
/* ---------- 共享 uniform ---------- */
const PU = {
  uSunV: { value: V(0, 0, -1) }, uTrans: { value: 0 },
  uLeaf: { value: 1 }, uSize: { value: 1 }, uLump: { value: 1 }, uBall: { value: 1 },
  uA: { value: C('#4e8e3e') }, uB: { value: C('#3f7c37') }, uC: { value: C('#67a347') }, uBallC: { value: C('#7a5634') },
  uSnow: { value: 0 }, uSnowC: { value: SNOW }, uPaintY: { value: 1.6 },
  uTwigG: { value: 1 }, uSpurG: { value: 1 },   // 小枝、短枝按叶量长短（叶子多时缩回芽点）
  uBark0: { value: C('#7d775c') }, uBark1: { value: C('#b3b294') }, uBark2: { value: C('#e2ddc6') }, uPaint: { value: C('#f2f0ea') },
};

// 顶点：mh 是每个实例的随机数（季节切换时一片片、一团团错开，也决定叶色）。不随镜头远近缩放
// 叶云：叶量少时（春天、落叶中）按随机数先收掉一部分，剩下的再按 uLump 缩小，春天是稀稀拉拉的一小团一小团
// mg = max(随机数, aLate)：搭过天缝的、外壳补的叶云 aLate 大，春天晚长、落叶时先掉，春天天缝里不会飘着一串小绿球
// 春天约四成满大小、四成半大、其余不长
const LUMP_K = 'smoothstep(mg * 0.6, mg * 0.6 + 0.25, uLeaf) * uLump';
const CAST = 0.62;      // 投影的叶云比例
const SHADOW_K = 0.66;  // 投影的叶云缩到这么大（相对叶云半径）
const LEAF_K = 30;      // 叶片模式：半径 1 m 的叶云分多少片叶（按半径平方）
const BRIDGE = 0.3;   // 碰到天缝的树冠中下层叶云里搭过缝去的比例（漫游时头顶和顺着路看过去，两排树冠在上空连成隧道）
const ARCH_LVL = 3;   // 这一级及以下的枝条可以拱过天缝

// 只进阴影 pass 的材质：主 pass 里把顶点扔到裁剪空间外（不光栅化、不写颜色和深度），阴影 pass 用 customDepthMaterial
function shadowOnlyMat(){
  return new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }',
    colorWrite: false, depthWrite: false,
  });
}
const VBODY = {
  leaf: 'float mg = max(mh, aLate); transformed *= smoothstep(mg * 0.6, mg * 0.6 + 0.4, uLeaf) * uSize;',
  lump: `float mg = max(mh, aLate); transformed *= ${LUMP_K};`,
  ball: 'transformed *= smoothstep(mh * 0.5, mh * 0.5 + 0.5, uBall);',
  carpet: '',
};
// 片元：三种叶色按随机数取
const PICK = 'vec3 lc = vVar < 0.55 ? uA : (vVar < 0.85 ? uB : uC);';
const FCOLOR = {
  leaf: `${PICK} diffuseColor.rgb *= lc;`,
  // 叶云大多取主色，少数混一点副色，远看不会是一块块拼色
  lump: `vec3 lc = mix(uA, vVar < 0.8 ? uB : uC, step(0.6, vVar) * 0.5); diffuseColor.rgb *= lc * 0.93;`,
  ball: 'diffuseColor.rgb *= uBallC;',
  carpet: '',
};
const TRANS_K = { leaf: 1.15, lump: 0.8, ball: 0.2, carpet: 0 };
// 叶背透光：从叶子背光的一面看（树下仰拍时多半是这样），叶子整体亮一档，像阳光透过叶片

function patch(mat, role){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, PU);
    sh.vertexShader = 'uniform float uLeaf, uSize, uLump, uBall;\nvarying float vVar;\n' + (role === 'lump' || role === 'leaf' ? 'attribute float aLate;\n' : '')
      + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vVar = 0.5; float mh = 0.5;
      #ifdef USE_INSTANCING
        mh = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
        vVar = fract(mh * 7.31 + 0.17);
        ${VBODY[role]}
      #endif`);
    sh.fragmentShader = 'uniform vec3 uSunV, uA, uB, uC, uBallC;\nuniform float uTrans;\nvarying float vVar;\n'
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
function barkPatch(mat, plain, grow){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, PU);
    sh.vertexShader = (grow ? `uniform float ${grow};\n` : '') + 'varying vec3 vBarkP;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      ${grow ? `transformed *= ${grow};` : ''}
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
  mat.customProgramCacheKey = () => 'plane-bark' + (plain ? '-plain' : '') + (grow || '');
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
  const stalk = new THREE.CylinderGeometry(0.008, 0.008, 0.95, 3, 1, true); stalk.translate(0, -0.475, 0);
  const b1 = new THREE.IcosahedronGeometry(0.085, 0); b1.translate(0.01, -0.62, 0);
  const b2 = new THREE.IcosahedronGeometry(0.085, 0); b2.translate(-0.01, -0.93, 0.01);
  for (const g of [stalk, b1, b2]){ g.deleteAttribute('uv'); }
  return mergeGeometries([stalk, b1, b2].map(g => g.index ? g.toNonIndexed() : g));
}

/* ---------- 长一棵树的骨架 ----------
 * 树干粗短，离地约 0.19 倍树高分成 3–4 根粗主枝，斜着往外上方撑开成 V 形（杯状），每根主枝两段、越往上越往外弯；
 * 主枝 → 二级枝 → 三级枝 → 四级枝 → 末梢枝，每级分 2–3 枝；末梢枝上长 2–5 根小枝（冬天落光后是满树细密的枝条）。
 * 叶云分层：外层每根四级枝一团（包住它下面小枝的梢头），中层挂在三级枝上，内层挂在二级枝上，最后沿树冠外壳把空当补满。
 * 所有枝条收在一个扁椭球树冠里，树冠中心朝路中间推 reach 米；
 * clipX 给出时，枝条不越过路中线外侧 clipX 米；叶云中心也退到天缝外，但半径大小不一、伸出去的长短不一，
 * 两排树冠中间留一道边缘参差的窄天缝（树冠羞避） */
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
  // 天缝只管叶云和细枝：主枝、二三级枝（lvl ≤ ARCH_LVL）可以像实拍那样拱过路面上空，越过路中线不超过 0.5 m，
  // 两排的粗枝在路中上空交叉成拱；四级以下的细枝不进天缝
  const inside = (p, lvl = 9) => {
    let k = ((p.x - cc.x) / rx) ** 2 + ((p.y - cc.y) / ry) ** 2 + ((p.z - cc.z) / rz) ** 2;
    if (clipX !== undefined && side && side * p.x < (lvl <= ARCH_LVL ? -0.5 : clipX)) k += 2;
    return k;
  };
  const e = V();
  const F = lr(0.17, 0.21) * t.h, r0 = 0.34 * S;
  const tdir = V(lr(-0.05, 0.05), 1, lr(-0.05, 0.05)).addScaledVector(inward, 0.05).normalize();
  out.segs.push({ p: base.clone(), dir: tdir, len: F + 0.3, r: r0, k: 0 });
  const top = base.clone().addScaledVector(tdir, F);

  function clip(p, d, L, lvl){
    for (let k = 0; k < 8; k++){ e.copy(p).addScaledVector(d, L); if (inside(e, lvl) < 1 || L < 0.3) break; L *= 0.82; }
    return L;
  }
  // 起点已经在天缝里的细枝（长在拱过去的粗枝上）掉头朝自己这一侧，不在缝里截成一截截短桩
  const homeward = (q, d, len) => {
    if (clipX !== undefined && side && side * (q.x + d.x * len) < clipX){ d.x = side * Math.max(Math.abs(d.x), 0.5); d.normalize(); }
    return d;
  };
  function outward(q){ const o = q.clone().sub(cc); o.y = 0; if (o.lengthSq() < 1e-4) o.set(rnd() - 0.5, 0, rnd() - 0.5); return o.normalize(); }

  // 短枝（只在没叶子或叶子稀的时候显示）：主枝、二三级枝沿途冒出的短侧枝，每根再叉出几根细小枝，冬天满树才是密密的一层细枝。
  // 用自己的随机数，不影响叶云和主要枝条的位置
  const srnd = mulberry32((t.seed ?? (ti * 7919 + 101)) * 3 + 17), sr = (a, b) => a + (b - a) * srnd();
  const _s = V();
  // 侧向分量：和 d 垂直的随机单位向量，略偏上
  const perp = (d) => { _s.set(sr(-1, 1), sr(-0.3, 1), sr(-1, 1)); _s.addScaledVector(d, -_s.dot(d)); if (_s.lengthSq() < 1e-4) _s.set(1, 0, 0); return _s.normalize(); };
  function spurs(p, d, L, n, w){
    for (let k = 0; k < n; k++){
      const q = p.clone().addScaledVector(d, L * sr(0.3, 0.97));
      // 和母枝成 30–45° 朝前长（不是垂直戳出来），略朝外
      const sd = d.clone().multiplyScalar(0.8).addScaledVector(perp(d), sr(0.45, 0.8));
      const o = q.clone().sub(cc); o.y = 0; if (o.lengthSq() > 1e-4) sd.addScaledVector(o.normalize(), 0.15);
      sd.normalize();
      if (clipX !== undefined && side && side * sd.x < 0 && side * q.x < clipX + 1.2 * S) sd.x = -sd.x;
      const sl = clip(q, sd, sr(0.8, 1.5) * S);
      out.spurs.push({ p: q, dir: sd.clone(), len: sl, w: w });
      // 每根短枝梢头一带再叉出 2–3 根更细的小枝，也是顺着往前斜
      const nt = 2 + (srnd() < 0.4 ? 1 : 0);
      for (let j = 0; j < nt; j++){
        const q2 = q.clone().addScaledVector(sd, sl * sr(0.45, 0.95));
        const td = sd.clone().multiplyScalar(0.85).addScaledVector(perp(sd), sr(0.4, 0.75)).normalize();
        if (clipX !== undefined && side && side * (q2.x + td.x) < clipX + 0.3 * S){ td.x = side * Math.abs(td.x); td.normalize(); }
        const tl = sr(0.4, 0.75) * S;
        out.spurs.push({ p: q2, dir: td, len: tl, w: w * 0.6 });
        if (srnd() < 0.03) out.balls.push({ p: q2.clone().addScaledVector(td, tl * sr(0.6, 1)), s: S * sr(0.85, 1.1), sway: sr(-0.25, 0.25), spin: srnd() * 6.28 });
      }
    }
  }

  // 这棵树的叶云。layer：0 内层（二级枝）、1 中层（三级枝）、2 外层（四级枝的小枝簇）、3 外壳补的
  const lumps = [];
  const addLump = (p, r, layer) => {
    let late = 0;
    // 天缝：叶云中心退到路中线外侧 clipX + 半径的 0.3–0.9 倍，伸进天缝的长短不一，缝的边缘才参差
    if (clipX !== undefined && side){
      const minC = clipX + r * (rnd() < 0.25 ? lr(-0.3, 0.2) : lr(0.2, 1.0));
      if (side * p.x < minC){
        // 偶尔有一团搭过天缝（树冠中下层），顺着路看过去远处一座座「桥」叠起来，两排树冠合成隧道；从正下方看只是天缝里零星几处断开
        // （中间再垫一团，和这一侧的树冠连着，不会悬在天缝里）
        // 只在树冠中下层搭：漫游时透视下先挡住头顶；01 仰拍时离天顶远，只是天缝两头零星的断点
        if (layer >= 1 && p.y < cc.y - 0.1 * ry && rnd() < BRIDGE){
          p.x = side * lr(-0.3, 0.4);
          lumps.push({ p: V(side * (clipX * 0.5 + 0.6 * S), p.y + lr(-0.2, 0.3) * S, p.z + lr(-0.4, 0.4) * S), r: r * 0.95, S, layer, flat: lr(0.6, 0.74), rot: rnd() * 6.28, tilt: lr(-0.3, 0.3), v: lr(-1, 1), late: 1 });
          late = 1;
        } else p.x = side * (minC + lr(0, 0.9) * S);   // 推回来的也错开一点，不在缝边排成一条直线
      }
    }
    lumps.push({ p, r, S, layer, flat: lr(0.6, 0.74), rot: rnd() * 6.28, tilt: lr(-0.3, 0.3), v: lr(-1, 1), late: Math.max(late, layer === 3 ? 0.85 : 0) });
  };
  // 一簇小枝梢头外面包一团叶云
  function lumpOver(tips, p, d, L){
    if (!tips.length) return;
    const c = tips.reduce((a, b) => a.add(b), V()).multiplyScalar(1 / tips.length);
    let rad = 0; for (const q of tips) rad = Math.max(rad, q.distanceTo(c));
    c.lerp(p.clone().addScaledVector(d, L * 0.6), 0.25);
    addLump(c, clamp(rad * 0.78, 0.78 * S, 1.45 * S), 2);
  }

  // 枝条：第 1–3 级进斑驳树皮网格（segs），第 4 级以下是细枝（fine），返回这根枝上所有小枝梢头
  function branch(p, d, len, r, lvl){
    if (lvl > ARCH_LVL) homeward(p, d, len);
    const L = clip(p, d, len, lvl);
    (lvl >= 4 ? out.fine : out.segs).push({ p: p.clone(), dir: d.clone(), len: L, r, k: lvl });
    if (lvl <= 4) spurs(p, d, L, lvl === 4 ? 2 : 3, lvl <= 3 ? 1.0 : 0.85);
    if (lvl >= 5 || L < 0.45 * S){
      const tips = twigCluster(p, d, L, 3 + Math.floor(rnd() * 3));
      if (lvl < 5) lumpOver(tips, p, d, L);
      return tips;
    }
    const tips = [];
    // 侧枝：第 3、4 级枝条中段斜着长出短枝，梢头也有小枝，树冠里面才不空
    if (lvl >= 3 && rnd() < 0.6){
      const q = p.clone().addScaledVector(d, L * lr(0.35, 0.8));
      const sd = d.clone().multiplyScalar(0.35).addScaledVector(outward(q), 0.65).add(V(lr(-0.3, 0.3), lr(-0.1, 0.5), lr(-0.3, 0.3))).normalize();
      homeward(q, sd, 1.0 * S);
      const sl = clip(q, sd, lr(0.7, 1.2) * S);
      out.fine.push({ p: q, dir: sd, len: sl, r: Math.max(r * 0.4, 0.022 * S), k: lvl + 1 });
      const tt = twigCluster(q, sd, sl, 2 + (rnd() < 0.5 ? 1 : 0));
      tips.push(...tt);
      if (lvl === 3) lumpOver(tt, q, sd, sl);
    }
    const nc = lvl <= 2 ? 3 : (lvl === 3 ? (rnd() < 0.5 ? 3 : 2) : 2);
    for (let c = 0; c < nc; c++){
      const q = p.clone().addScaledVector(d, L * (c === 0 ? 1 : lr(0.5, 0.9)));
      // 越往外越平：高级别的枝条往水平方向摊开，梢头略下垂
      const nd = d.clone().multiplyScalar(c === 0 ? 0.75 : 0.45)
        .add(V(lr(-0.7, 0.7), lr(-0.25, 0.3) - lvl * 0.04, lr(-0.7, 0.7))).addScaledVector(outward(q), 0.45).normalize();
      tips.push(...branch(q, nd, len * lr(0.62, 0.72), r * 0.62, lvl + 1));
    }
    if (lvl === 4) lumpOver(tips, p, d, L);                                   // 外层
    else if (lvl === 3 && rnd() < 0.75){                                      // 中层
      const q = p.clone().addScaledVector(d, L * lr(0.55, 0.95)); q.y += lr(0.1, 0.5) * S;
      addLump(q, lr(0.95, 1.25) * S, 1);
    } else if (lvl === 2){                                                    // 内层
      const q = p.clone().addScaledVector(d, L * lr(0.6, 1.0)); q.y += lr(0.2, 0.7) * S;
      addLump(q, lr(1.2, 1.55) * S, 0);
    }
    return tips;
  }
  // 末梢枝上的小枝（冬天看得见的细密枝条），约四分之一挂果球；返回小枝梢头
  function twigCluster(p, d, L, nt){
    const pts = [];
    for (let k = 0; k < nt; k++){
      const q = p.clone().addScaledVector(d, L * lr(0.3, 1.0));
      const td = d.clone().multiplyScalar(0.5).addScaledVector(outward(q), 0.5).add(V(lr(-0.7, 0.7), lr(-0.1, 0.7), lr(-0.7, 0.7))).normalize();
      const tl = lr(0.5, 0.95) * S;
      // 伸进天缝的小枝掉头朝自己这一侧，天缝里不会横着一根根黑刺
      if (clipX !== undefined && side && side * (q.x + td.x * tl) < clipX + 0.3 * S){ td.x = side * Math.abs(td.x); td.normalize(); }
      out.twigs.push({ p: q, dir: td, len: tl });
      pts.push(q.clone().addScaledVector(td, tl));
      // 冬天：小枝中段再叉出一两根更细的（短枝网格，有叶时不显示）
      for (let j = srnd() < 0.6 ? 2 : 1; j > 0; j--){
        const q2 = q.clone().addScaledVector(td, tl * sr(0.35, 0.8));
        const d2 = td.clone().multiplyScalar(0.85).addScaledVector(perp(td), sr(0.45, 0.75)).normalize();
        if (clipX !== undefined && side && side * (q2.x + d2.x * 0.5) < clipX + 0.3 * S){ d2.x = side * Math.abs(d2.x); d2.normalize(); }
        out.spurs.push({ p: q2, dir: d2, len: tl * sr(0.4, 0.7), w: 0.6 });
      }
      if (rnd() < 0.24 && srnd() < 0.6) out.balls.push({ p: q.clone().addScaledVector(td, tl * lr(0.4, 0.9)), s: S * lr(0.9, 1.15), sway: lr(-0.25, 0.25), spin: rnd() * 6.28 });
    }
    return pts;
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
    out.segs.push({ p: top.clone(), dir: d1.clone(), len: L1, r: r0 * 0.68, k: 1 });
    spurs(top, d1, L1, srnd() < 0.5 ? 1 : 0, 1.0);   // 主枝上很少（细枝集中在树冠外壳）
    const p2 = top.clone().addScaledVector(d1, L1);
    // 主枝上段再往外弯一点
    const th2 = th + lr(0.08, 0.2);
    const d2 = V(dirH.x * Math.sin(th2), Math.cos(th2), dirH.z * Math.sin(th2)).add(V(lr(-0.1, 0.1), 0, lr(-0.1, 0.1))).normalize();
    // 下段中途分出一根副枝
    const q = top.clone().addScaledVector(d1, L1 * lr(0.55, 0.8));
    const sd = d1.clone().add(V(lr(-0.6, 0.6), lr(0.1, 0.4), lr(-0.6, 0.6))).addScaledVector(outward(q), 0.3).normalize();
    branch(q, sd, lr(0.14, 0.18) * t.h, r0 * 0.4, 2);
    branch(p2, d2, lr(0.17, 0.21) * t.h, r0 * 0.5, 2);
    // 上段梢头再叉出一根，往侧面摊开
    const d3 = d2.clone().add(V(lr(-0.7, 0.7), lr(-0.1, 0.2), lr(-0.7, 0.7))).addScaledVector(outward(p2), 0.35).normalize();
    branch(p2.clone(), d3, lr(0.13, 0.17) * t.h, r0 * 0.4, 2);
  }

  // 外壳补满：在树冠椭球外壳（偏上半，也有一圈底面）上撒点，附近没有叶云的地方补一团，仰拍时天只从团和团的缝里透出来
  for (let j = 0; j < 56; j++){
    const yy = lr(-0.45, 0.95), rh = Math.sqrt(1 - yy * yy), a = rnd() * 6.283, f = lr(0.78, 0.95);
    const p = V(cc.x + Math.cos(a) * rh * rx * f, cc.y + yy * ry * f, cc.z + Math.sin(a) * rh * rz * f);
    const r = lr(0.9, 1.2) * S;
    if (inside(p) > 1 || p.y < top.y + 2 * S) continue;
    if (lumps.some(l => l.p.distanceTo(p) < (l.r + r) * 0.62)) continue;
    addLump(p, r, 3);
  }
  for (const l of lumps) out.lumps.push(l);
  return { S };
}

// 把 +y 轴转到 d
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

// trees: [{ x, y, z, h, side, r?, rz?, reach?, clipX?, seed?, leaders? }]
//   h 树高（米，15–20 为成年行道法桐），side 是树在路的哪一侧（-1 在 -x、1 在 +x），树冠朝另一侧（路中间）推 reach 米
//   r、rz 树冠横向半径（x、z）；clipX 给出时枝条不越过路中线外侧 clipX 米，叶云退到缝外（少数搭过去），两排树冠中间留一道参差的天缝
// opts.paintH：树干刷白的高度（米，默认 1.5）
// 返回 { leaves, lumps, balls, segs }，方便场景算落叶和飘叶的位置
export function plantPlanes(app, trees, { paintH = 1.5 } = {}){
  const { world } = app;
  const { M, S: SC } = tmp;
  const out = { segs: [], fine: [], twigs: [], spurs: [], leaves: [], lumps: [], balls: [] };
  trees.forEach((t, i) => grow(t, i, out));
  PU.uPaintY.value = (app.groundY ?? 0) + paintH;

  /* 枝干：树干、主枝、二三级枝一个网格（斑驳树皮）；四级以下的细枝一个网格（5 棱不封口，灰褐）；小枝一个网格（4 棱不封口） */
  // 不封口：分叉处不会露出浅色的平切口；每根枝（树干除外）的起点退进母枝里半个半径，接缝藏在母枝里
  const segGeo = new THREE.CylinderGeometry(0.66, 1, 1, 8, 1, true); segGeo.translate(0, 0.5, 0);
  const fineGeo = new THREE.CylinderGeometry(0.66, 1, 1, 5, 1, true); fineGeo.translate(0, 0.5, 0);
  const twigGeo = new THREE.CylinderGeometry(0.008, 0.03, 1, 4, 1, true); twigGeo.translate(0, 0.5, 0);
  const segMat = barkPatch(toon(0xffffff), false), twigMat = barkPatch(toon('#7a705c'), true);
  const twigMatT = barkPatch(toon('#7a705c'), true, 'uTwigG'), spurMat = barkPatch(toon('#7a705c'), true, 'uSpurG');
  const _b = V();
  const sunk = (b) => b.k ? _b.copy(b.p).addScaledVector(b.dir, -0.5 * b.r) : _b.copy(b.p);
  const segI = new THREE.InstancedMesh(segGeo, segMat, out.segs.length);
  out.segs.forEach((b, i) => { M.compose(sunk(b), _q.setFromUnitVectors(UP, b.dir), SC.set(b.r, b.len + (b.k ? 0.5 * b.r : 0), b.r)); segI.setMatrixAt(i, M); });
  const fineI = new THREE.InstancedMesh(fineGeo, twigMat, Math.max(1, out.fine.length));
  out.fine.forEach((b, i) => { M.compose(sunk(b), _q.setFromUnitVectors(UP, b.dir), SC.set(b.r, b.len + 0.5 * b.r, b.r)); fineI.setMatrixAt(i, M); });
  const twigI = new THREE.InstancedMesh(twigGeo, twigMatT, Math.max(1, out.twigs.length));
  out.twigs.forEach((b, i) => { M.compose(b.p, _q.setFromUnitVectors(UP, b.dir), SC.set(1, b.len, 1)); twigI.setMatrixAt(i, M); });
  segI.castShadow = true; segI.receiveShadow = true;
  // 短枝：根部和小枝一样粗、梢头收尖，按 w 加粗；三棱不封口（6 个三角形，数量多，省一点）；只在叶子稀（落叶后）时长出来，不投影
  const spurGeo = new THREE.CylinderGeometry(0.006, 0.03, 1, 3, 1, true); spurGeo.translate(0, 0.5, 0);
  const spurI = new THREE.InstancedMesh(spurGeo, spurMat, Math.max(1, out.spurs.length));
  out.spurs.forEach((b, i) => { M.compose(b.p, _q.setFromUnitVectors(UP, b.dir), SC.set(b.w, b.len, b.w)); spurI.setMatrixAt(i, M); });
  for (const m of [fineI, twigI, spurI]){ m.castShadow = false; m.receiveShadow = true; }
  world.add(segI, fineI, twigI, spurI);

  /* 叶云排序：投影的排在前面（阴影代理只画前 nCast 个）；内层、中层的大团多半不投影，树冠变满以后地上还留得住光斑 */
  const col = new THREE.Color();
  const crnd = mulberry32(4243);
  for (const l of out.lumps) l.cs = (l.layer <= 1 ? 0.5 : 0) + crnd();
  out.lumps.sort((a, b) => a.cs - b.cs);
  const nCast = Math.round(out.lumps.length * CAST);

  /* 叶片（叶片模式）：每团叶云按大小分一把掌状叶，四分之三贴在叶云外壳上，其余在里面；叶面朝外略朝上，绕法线随机转 */
  const lrnd = mulberry32(7373), llr = (a, b) => a + (b - a) * lrnd();
  const lg = () => { let u = 0, v = 0; while (!u) u = lrnd(); while (!v) v = lrnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  for (const l of out.lumps){
    const n = Math.max(10, Math.round(LEAF_K * l.r * l.r));
    for (let k = 0; k < n; k++){
      const d = V(lg(), lg(), lg()).normalize();
      const tt = lrnd() < 0.75 ? llr(0.82, 1.06) : llr(0.35, 0.82);
      const p = V(d.x * l.r * tt, d.y * l.r * l.flat * tt, d.z * l.r * tt).add(l.p);
      const nd = d.clone().add(V(lg() * 0.5, lg() * 0.5 + 0.25, lg() * 0.5)).normalize();
      out.leaves.push({ p, d: nd, s: llr(0.55, 0.78) * l.S, spin: lrnd() * 6.28, v: llr(0.86, 1.1), late: l.late });
    }
  }
  const leafMat = patch(toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }), 'leaf');
  const leafGeo = planeLeafGeo(); leafGeo.translate(0, -0.45, 0);   // 叶心放在原点，缩放时不往一边偏
  const leafLate = new Float32Array(Math.max(1, out.leaves.length));
  out.leaves.forEach((l, i) => { leafLate[i] = l.late; });
  leafGeo.setAttribute('aLate', new THREE.InstancedBufferAttribute(leafLate, 1));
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

  /* 叶云（团团模式）：180 面的起伏球，不管远近都是全尺寸 */
  const lumpMat = patch(toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }), 'lump');
  const lateA = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, out.lumps.length)), 1);
  out.lumps.forEach((l, i) => { lateA.array[i] = l.late; });
  const lumpGeo = lumpyGeo(0.55, 2); lumpGeo.setAttribute('aLate', lateA);
  const lumpI = new THREE.InstancedMesh(lumpGeo, lumpMat, Math.max(1, out.lumps.length));
  out.lumps.forEach((l, i) => {
    M.compose(l.p, _q.setFromEuler(tmp.E.set(l.tilt, l.rot, l.tilt * 0.7)), SC.set(l.r, l.r * l.flat, l.r)); lumpI.setMatrixAt(i, M);
    lumpI.setColorAt(i, col.setScalar(1 + l.v * 0.06));
  });
  lumpI.castShadow = false; lumpI.receiveShadow = true; lumpI.frustumCulled = false;
  world.add(lumpI);
  /* 树冠的影子（两种形状共用）：和叶云共用实例矩阵的 80 面代理，只进阴影 pass（主 pass 里不光栅化），只画前 nCast 个；
   * 深度材质按季节缩放（和叶云同一套随机数），再缩到叶云的 SHADOW_K 倍：团和团之间漏光，路面上才是一块块光斑 */
  const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depthMat.onBeforeCompile = (sh) => {
    sh.uniforms.uLump = PU.uLump; sh.uniforms.uLeaf = PU.uLeaf;
    sh.vertexShader = 'uniform float uLump, uLeaf;\nattribute float aLate;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float mh = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453), mg = max(mh, aLate);
        transformed *= ${LUMP_K} * ${SHADOW_K.toFixed(2)};
      #endif`);
  };
  depthMat.customProgramCacheKey = () => 'plane-shadow2';
  const proxyGeo = new THREE.IcosahedronGeometry(1, 1); proxyGeo.setAttribute('aLate', lateA);
  const proxy = new THREE.InstancedMesh(proxyGeo, shadowOnlyMat(), Math.max(1, out.lumps.length));
  proxy.instanceMatrix = lumpI.instanceMatrix; proxy.count = nCast;
  proxy.customDepthMaterial = depthMat;
  proxy.castShadow = true; proxy.receiveShadow = false; proxy.frustumCulled = false;
  world.add(proxy);

  /* 叶子形状开关：两套都建好，切换只改 visible */
  let style = 'lump';
  const showCanopy = () => {
    const on = PU.uLeaf.value > 0.003;
    lumpI.visible = on && style === 'lump';
    leafI.visible = on && style === 'leaf';
    proxy.visible = on;
  };
  onLeafStyle((s) => { style = s; showCanopy(); });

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
    // 叶云跟着叶量走：春天新叶稀，叶云小一圈（叶量少时着色器还会按随机数先收掉一部分）；落光时整批不画
    PU.uLump.value = clamp((0.35 + 0.65 * m.size) * (0.6 + 0.4 * m.leaf), 0, 1);
    PU.uA.value.copy(m.a); PU.uB.value.copy(m.b); PU.uC.value.copy(m.c); PU.uBallC.value.copy(m.ballC);
    showCanopy();
    // 团团模式下满冠时小枝收起来（叶云边上不会冒出一撮撮黑刺）；叶片模式下叶缝里看得见小枝，留着
    // 团团模式下小枝、短枝随叶量缩回芽点（春天叶团上不会插满黑刺），落叶后才长全；叶片模式下叶缝里看得见小枝，短枝叶稀时才长
    PU.uTwigG.value = style === 'leaf' ? 1 : 1 - smoothstep(m.leaf, 0.15, 0.45);
    PU.uSpurG.value = style === 'leaf' ? 1 - smoothstep(m.leaf, 0.3, 0.7) : 1 - smoothstep(m.leaf, 0.15, 0.45);
    twigI.visible = PU.uTwigG.value > 0.02;
    spurI.visible = PU.uSpurG.value > 0.02;
    ballI.visible = m.ball > 0.003;
    // 有叶时细枝、小枝藏在叶云里；冬天光秃秃的才投影（短枝太多，不投影，地上的枝影由细枝和小枝给）
    fineI.castShadow = twigI.castShadow = m.leaf < 0.3;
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
    camera.updateMatrixWorld();
    if (app.sun) sunV.copy(app.sun.position).sub(app.sun.target.position);
    if (sunV.lengthSq() < 1e-6) sunV.set(0, 1, 0);
    PU.uSunV.value.copy(sunV).transformDirection(camera.matrixWorldInverse);
  });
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
