// 银杏（以及玉兰、常绿树）：树干、白漆、多级枝条（主枝 → 二级枝 → 小枝 → 短枝）、树冠
// 树冠有两种形状，由全局开关 engine/leafstyle.js 决定（不随距离变化）：
//   团团（默认）：一团团圆润的云团，沿整个树冠的外壳、中层、内层分层挂在小枝、二级枝、主枝上
//   叶片：同样的位置换成一片片细叶（银杏是扇形小叶，常绿树和玉兰是椭圆叶）
// 另含满地落叶：立体叶片 leafCarpet、贴在地面材质上的落叶层 addLeafLitter
import { THREE, C, R, rr, toon, tmp, UP, mulberry32, emissiveByInstanceColor } from './ctx.js';
import { ginkgoGeo, ginkgoLowGeo, lumpyGeo, leafPoints, petalGeo } from './leaf.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SNOW } from './season.js';
import { onLeafStyle } from './leafstyle.js';

const EVER = C('#3f6e3c');
const { clamp, smoothstep, degToRad } = THREE.MathUtils;

// 树冠的共享 uniform
// 逆光透光：uSunV 是视空间里指向太阳的方向，uTrans 是透光强度（夜里 0，黄昏最强）
// 叶片（只给银杏的细叶用）：颜色和季节缩放都在显卡里算，切季节时不用每帧改十几万个实例
//   uLeafS：树冠缩放（cur.cScale），每片叶子绕所属团块的中心缩放；uLeafHSL：基色的 HSL（线性色彩空间）；uGold：秋天金黄的程度
const CAN_U = {
  uSunV: { value: new THREE.Vector3(0, 0, -1) }, uTrans: { value: 0 },
  uLeafS: { value: 1 }, uLeafHSL: { value: new THREE.Vector3() }, uGold: { value: 0 },
};
// 两档硬分的透光：视线和太阳方向夹角小于约 57° 一档，小于约 32° 再一档；背光那一面（叶子透光的一面）更亮
// role：lump 是云团，leaf 是银杏细叶（颜色和缩放在顶点着色器里算），leafCpu 是常绿树、玉兰的叶片（颜色在 CPU 上算）
function canopyPatch(mat, role){
  const transK = role === 'lump' ? '0.75' : '1.0';
  mat.onBeforeCompile = (sh) => {
    emissiveByInstanceColor(sh);
    Object.assign(sh.uniforms, CAN_U);
    if (role === 'leaf'){
      // instanceColor 里存的不是颜色，是这片叶子的色相、亮度偏移：x 秋天的色相偏移，y 春夏的色相偏移，z 亮度偏移
      // aOff：团块中心在这片叶子局部坐标里的位置，缩放时叶子朝它收（等于整簇叶子绕团块中心缩放）
      sh.vertexShader = `uniform float uLeafS, uGold;
uniform vec3 uLeafHSL;
attribute vec3 aOff;
float leafHue(float p, float q, float t){
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 leafHsl2rgb(vec3 c){
  if (c.y <= 0.0) return vec3(c.z);
  float q = c.z <= 0.5 ? c.z * (1.0 + c.y) : c.z + c.y - c.z * c.y, p = 2.0 * c.z - q;
  return vec3(leafHue(p, q, c.x + 1.0 / 3.0), leafHue(p, q, c.x), leafHue(p, q, c.x - 1.0 / 3.0));
}
` + sh.vertexShader
        .replace('#include <color_vertex>', `#include <color_vertex>
        #ifdef USE_INSTANCING_COLOR
          vColor.xyz = leafHsl2rgb(vec3(uLeafHSL.x + mix(instanceColor.y, instanceColor.x, uGold), uLeafHSL.y, clamp(uLeafHSL.z + instanceColor.z, 0.0, 1.0)));
        #endif`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = transformed * uLeafS + aOff * (1.0 - uLeafS);`);
    }
    sh.fragmentShader = 'uniform vec3 uSunV;\nuniform float uTrans;\n' + sh.fragmentShader
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float tBack = dot(normalize(-vViewPosition), uSunV);
      float tAway = 1.0 - step(0.0, dot(normal, uSunV));
      totalEmissiveRadiance += diffuseColor.rgb * uTrans * ${transK} * (step(0.55, tBack) + step(0.85, tBack)) * 0.22 * (0.35 + 0.65 * tAway);`);
  };
  mat.customProgramCacheKey = () => 'canopy2-' + role;
}

// 树冠里的银杏小叶：扇形，中间一道缺口，6 个三角形（满冠十几万片，用不起 ginkgoLowGeo 的 11 面）
function ginkgoTinyGeo(){
  const P = (d, r) => [Math.cos(d * Math.PI / 180) * r, Math.sin(d * Math.PI / 180) * r];
  const pts = [[0, 0], P(150, 0.9), P(124, 0.96), P(101, 0.92), [0, 0.64], P(79, 0.92), P(56, 0.96), P(30, 0.9)];
  return new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * 0.6, (y - 0.2) * 0.6))));
}

// 树枝积雪：朝上的那一面在片元里刷白（硬分界，不用渐变；细枝主要靠这个，粗枝另有积雪条）
const SNOW_U = { uSnow: { value: 0 }, uSnowC: { value: SNOW } };
function snowPatch(mat){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, SNOW_U);
    sh.fragmentShader = 'uniform float uSnow;\nuniform vec3 uSnowC;\n' + sh.fragmentShader.replace('#include <lights_toon_fragment>', `
      float snowUp = step(0.45, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow * 1.2, 1.0));
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => 'branch-snow';
}
// 枝条上沿的积雪条：和枝条同样的锥度，截面压扁、往上偏，只在上沿露出一道白棱，两侧最多比枝条宽约一成
// 局部坐标：y 是枝条轴向（0..1），z 是垂直于枝条、尽量朝上的方向
function snowRidgeGeo(rTop, rBot, seg = 8){
  const g = new THREE.CylinderGeometry(rTop, rBot, 1, seg, 1, true); g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++){
    const y = p.getY(i), rad = rBot + (rTop - rBot) * y;
    p.setXYZ(i, p.getX(i) * 0.92, y, p.getZ(i) * 0.65 + rad * 0.55);
  }
  g.computeVertexNormals(); return g;
}

// 一棵银杏的骨架和团块（在树自己的随机数里生成，调一棵树不影响别的树）
// 主枝沿树干螺旋排开，约六成伸向巷子中间（-side 一侧），朝楼的一侧短而陡；每根主枝两段（先陡后缓，像银杏斜向上的弧）
// 主枝 → 二级枝（两根侧枝 + 一根顶枝）→ 小枝（每根二级枝 2 根挂团块 + 1 根光枝）→ 短枝（每根小枝 2–3 根，冬天枝条才细密）
// 团块分三层：外层挂在小枝梢（小），中层在二级枝上，内层在主枝上（大）；树顶再加两团
// 枝条 lv：0 主枝、1 二级枝、2 小枝、3 短枝；团块 layer：0 内、1 中、2 外、3 顶
function ginkgoCrown(t, rand){
  const r2 = (a, b) => a + (b - a) * rand();
  const s = t.side || 1, h = t.h;
  const axisAt = (y) => new THREE.Vector3(t.x - Math.sin(t.tilt) * y, t.y + Math.cos(t.tilt) * y, t.z);
  const br = [], blobs = [];
  const dirOf = (az, el) => new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  const push = (p, d, len, r, lv) => { const b = { p, dir: d.clone().normalize(), len, r, lv }; br.push(b); return b; };
  const tip = (b, u = 1) => b.p.clone().addScaledVector(b.dir, b.len * u);
  // 从 d 偏开 ang 弧度（绕 d 的方位随机），再往上抬 up，避免朝下长
  const fork = (d, ang, up) => {
    const a = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.95 ? UP : new THREE.Vector3(1, 0, 0)).normalize();
    const b = new THREE.Vector3().crossVectors(d, a);
    const psi = rand() * 6.283;
    const n = d.clone().multiplyScalar(Math.cos(ang)).addScaledVector(a, Math.sin(ang) * Math.cos(psi)).addScaledVector(b, Math.sin(ang) * Math.sin(psi));
    n.y += up; if (n.y < -0.15) n.y = -0.15 - (n.y + 0.15) * 0.3;
    return n.normalize();
  };
  const blob = (p, rad, layer) => {
    blobs.push({ kind: 'ginkgo', p, s: new THREE.Vector3(rad, rad * r2(0.66, 0.76), rad * r2(0.85, 1.1)), v: r2(-1, 1), rot: rand() * 6.283, tilt: r2(-0.4, 0.4), layer });
  };

  const yb = Math.max(4.6, 0.38 * h), yTop = h - 2.2;
  const nL = Math.round(clamp(8 + (h - 10) * 0.8, 8, 13));
  const aIn = s > 0 ? Math.PI : 0;               // 朝巷子中间的方位角（x 轴负向是 π）
  const ph = rand();
  for (let j = 0; j < nL; j++){
    const u = clamp((j + 0.5 + r2(-0.25, 0.25)) / nL, 0, 1);
    const y0 = yb + u * (yTop - yb);
    // 方位：黄金角螺旋，再往「朝里」压（|x|^1.5），约六成落在朝里的半边
    const x = ((j * 0.618034 + ph) % 1) * 2 - 1;
    const off = Math.sign(x) * Math.PI * Math.pow(Math.abs(x), 1.5);
    const az = aIn + off;
    const kIn = Math.cos(off), kZ = Math.abs(Math.sin(off));
    // 横向伸展：朝里约 4.9 m（伸过巷子中线和对面的树冠交汇），朝楼约 1.8 m，顺巷子约 2.9 m（和前后的树叠上）；上面的主枝短
    const A = kIn > 0 ? 4.9 : 1.8;
    const reach = (1 / Math.hypot(kIn / A, kZ / 2.9)) * (1 - 0.5 * Math.pow(u, 1.6)) * r2(0.85, 1.05);
    const wIn = (kIn + 1) / 2;
    const el = degToRad(THREE.MathUtils.lerp(THREE.MathUtils.lerp(55, 70, u), THREE.MathUtils.lerp(26, 52, u), wIn) + r2(-6, 6));
    const L = 0.78 * reach / Math.cos(el);
    const p0 = axisAt(y0);
    const l1 = push(p0, dirOf(az, el + degToRad(14)), L * 0.45, 1, 0);
    const l2 = push(tip(l1), dirOf(az + r2(-0.15, 0.15), el - degToRad(10)), L * 0.55, 0.62, 0);
    blob(tip(l2, 0.55), r2(0.8, 1.0) * (0.75 + 0.25 * (1 - u)), 0);
    // 二级枝：两根侧枝（在两段主枝上）+ 一根顶枝（接着主枝往前、略抬）
    const secs = [];
    for (const [seg, v] of [[l1, r2(0.55, 0.85)], [l2, r2(0.35, 0.7)]]) secs.push(push(tip(seg, v), fork(seg.dir, r2(0.6, 0.95), 0.25), r2(1.2, 2.0) * (0.6 + 0.4 * (1 - u)), 0.42, 1));
    secs.push(push(tip(l2), fork(l2.dir, r2(0.15, 0.35), 0.12), r2(1.3, 2.0) * (0.65 + 0.35 * (1 - u)), 0.42, 1));
    for (const sc of secs){
      blob(tip(sc, 0.6), r2(0.62, 0.82), 1);
      for (const v of [r2(0.45, 0.65), r2(0.85, 1.0)]){
        const tw = push(tip(sc, v), fork(sc.dir, r2(0.55, 0.95), 0.3), r2(0.6, 1.1), 0.8, 2);
        blob(tip(tw).addScaledVector(tw.dir, 0.12), r2(0.5, 0.68), 2);
        for (const w of [r2(0.3, 0.5), r2(0.6, 0.8), 1]) push(tip(tw, w), fork(tw.dir, r2(0.6, 1.1), 0.2), r2(0.25, 0.45), 0.5, 3);
      }
      // 再加一根不挂团块的小枝（藏在团块之间），冬天树冠更细密
      const bare = push(tip(sc, r2(0.25, 0.4)), fork(sc.dir, r2(0.6, 1.0), 0.3), r2(0.5, 0.9), 0.7, 2);
      for (const w of [0.6, 1]) push(tip(bare, w), fork(bare.dir, r2(0.6, 1.1), 0.2), r2(0.2, 0.4), 0.5, 3);
    }
  }
  // 树顶：顶梢两团
  for (let k = 0; k < 2; k++) blob(axisAt(h - 0.3 + k * 0.8).add(new THREE.Vector3(r2(-0.5, 0.5), 0, r2(-0.5, 0.5))), r2(0.7, 0.9), 3);
  return { br, blobs };
}

// trees: [{ kind: 'ginkgo' | 'mag' | 'ever', side, x, y, z, h, tilt, crown? }]，side 是树在巷子哪一侧（-1/1），枝条多数伸向另一侧
//   crown：常绿树树冠的缩放（团块离树干的距离、团块半径、树冠离树顶的高度一起乘），缺省 1（冠幅约 3.5 m）
// opts（都可选）：
//   clampX：数字 c 表示树冠限制在 |x| ≤ c 以内，或 [xmin, xmax]。团块（连同叶片）外沿超出时把团块沿 x 往里收，
//     离边界 clampSoft 米（缺省 0.5）以内开始软收（单调、不会叠成一个平面），枝条的两端也按同样的规则收回；只改位置，不调用随机数
//   fit(p, r, t)：每个团块再调一次，p 是团块中心（THREE.Vector3，可以直接改），r 是团块含叶片的外沿半径，t 是所属的树。
//     比如只在某段高度、某段 z 里避开阳台：(p, r) => { if (p.y > 9 && p.z > 60) p.x = Math.min(p.x, 6.3 - r); }
//     银杏的枝条两端也会各调一次（r = 0.08），枝条跟着团块一起收，不会从团块里戳出去
//   everRefH：给了以后，没写 crown 的常绿树按 h / everRefH 缩放树冠（矮的树冠小）
// 全局随机数 R 的消耗和改版前一样（银杏的枝条和团块改用每棵树自己的随机数），场景里后面布局的随机位置不变
export function plantTrees(app, trees, { clampX = null, clampSoft = 0.5, fit = null, everRefH = 0 } = {}){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;
  const trunkGeo = new THREE.CylinderGeometry(0.13, 0.26, 1, 8); trunkGeo.translate(0, 0.5, 0);
  const bandGeo = new THREE.CylinderGeometry(0.255, 0.275, 1, 8); bandGeo.translate(0, 0.5, 0);
  // 枝条不封口（根部插在母枝里，梢头很细，封口看不见），省一半三角形
  const limbGeo = new THREE.CylinderGeometry(0.045, 0.12, 1, 6, 1, true); limbGeo.translate(0, 0.5, 0);
  const twigGeo = new THREE.CylinderGeometry(0.018, 0.05, 1, 4, 1, true); twigGeo.translate(0, 0.5, 0);

  const trunkI = new THREE.InstancedMesh(trunkGeo, toon('#5a4436'), trees.length);
  const bandI = new THREE.InstancedMesh(bandGeo, toon('#f3f0e8'), Math.max(1, trees.filter(t => t.kind === 'ginkgo').length));
  const limbs = [], twigs = [], blobs = [];
  let bi = 0, nGinkgoTrees = 0;
  trees.forEach((t, i) => {
    const b0 = blobs.length;
    const r = t.kind === 'ginkgo' ? 1 : t.kind === 'ever' ? 0.8 : 0.55;
    Q.setFromEuler(E.set(0, 0, t.tilt));
    M.compose(P.set(t.x, t.y, t.z), Q, S.set(r, t.h, r)); trunkI.setMatrixAt(i, M);
    if (t.kind === 'ginkgo'){ M.compose(P.set(t.x, t.y, t.z), Q, S.set(1, 1.5, 1)); bandI.setMatrixAt(bi++, M); }
    if (t.kind === 'ginkgo'){
      nGinkgoTrees++;
      for (let k = 0; k < 458; k++) R();                  // 改版前每棵银杏在这里用掉 458 个全局随机数
      const crown = ginkgoCrown(t, mulberry32(20261128 + i * 977));
      for (const b of crown.br){ b.ti = i; (b.lv <= 1 ? limbs : twigs).push(b); }
      blobs.push(...crown.blobs);
    } else if (t.kind === 'ever'){
      const k = t.crown ?? (everRefH > 0 ? t.h / everRefH : 1);
      for (let j = 0; j < 11; j++){
        const a = j * 2.39996, d = (j === 0 ? 0 : rr(0.8, 1.9)) * k;
        const rad = rr(1.1, 1.6) * k;
        blobs.push({ kind: 'ever', p: new THREE.Vector3(t.x + Math.cos(a) * d, t.y + t.h + (0.8 + rr(-0.6, 1.6)) * k, t.z + Math.sin(a) * d), s: new THREE.Vector3(rad, rad * 0.85, rad), v: rr(-1, 1), rot: R() * 6 });
      }
    } else {
      for (let j = 0; j < 5; j++){
        const a = j * 1.2566 + R() * 0.4, dir = new THREE.Vector3(Math.cos(a), 1.0, Math.sin(a)).normalize();
        limbs.push({ p: new THREE.Vector3(t.x, t.y + 1.5, t.z), dir, len: 1.6, r: 0.5, lv: 0 });
      }
      for (let j = 0; j < 8; j++){
        const a = j * 2.39996, d = j === 0 ? 0 : rr(0.6, 1.1);
        const rad = rr(0.65, 0.9);
        blobs.push({ kind: 'mag', p: new THREE.Vector3(t.x + Math.cos(a) * d, t.y + t.h + 0.6 + rr(-0.3, 0.6), t.z + Math.sin(a) * d), s: new THREE.Vector3(rad, rad, rad), v: rr(-1, 1), rot: R() * 6 });
      }
    }
    for (let k = b0; k < blobs.length; k++) blobs[k].ti = i;
  });
  // 改版前银杏叶片用的是全局 R（每棵 51 簇 × 168 次），这里照样消耗掉，后面布局（车、落叶）的随机位置保持不变
  for (let k = 0; k < nGinkgoTrees * 51 * 168; k++) R();
  const rnd = mulberry32(20261129);
  const lr = (a, b) => a + (b - a) * rnd();
  const lgauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

  // 银杏：开天窗。每棵去掉约 18% 的团块，优先去靠近树干、树冠下缘、朝巷子外侧的内层团块，地上留得住光斑；
  // 外层和朝巷子中线的一侧保持密。同时给每簇记下「朝外」方向（叶片多长在这一侧）和色相
  const CUT = 0.18;
  trees.forEach((t, i) => {
    if (t.kind !== 'ginkgo') return;
    const own = blobs.filter(b => b.ti === i);
    for (const b of own){
      const y = b.p.y - t.y;
      const dx = b.p.x - (t.x - Math.sin(t.tilt) * y), dz = b.p.z - t.z, hd = Math.hypot(dx, dz);
      const near = 1 - clamp(hd / 3, 0, 1);
      const low = 1 - clamp((y / t.h - 0.45) / 0.45, 0, 1);
      const out = hd > 0.3 ? (1 + dx * (t.side || 1) / hd) / 2 : 0.5;     // 1 是朝巷子外侧，0 是朝中线
      b.cutScore = 0.8 * near + 1.0 * low + 0.5 * out + (b.layer === 0 ? 0.4 : 0) + 0.6 * rnd();
      const k = Math.min(hd, 1) / Math.max(hd, 1e-3);
      b.o = new THREE.Vector3(dx * k, 0.7, dz * k).normalize();
      // 色相偏移是在线性色彩空间里算的：加上基色的 +0.006，屏幕上约从 45° 的金黄到 55° 的柠檬黄，+0.09 约 65° 的黄绿
      b.hue = rnd() < 0.1 ? lr(0.05, 0.065) : lr(0, 0.035);        // 金黄到柠檬黄，约一成带点黄绿
    }
    own.sort((a, b) => b.cutScore - a.cutScore);
    for (let k = 0; k < Math.round(own.length * CUT); k++) own[k].cut = true;
  });

  // 外侧限制：软收。点 x（含外沿半径 r）离边界不到 SOFT 时开始往里收，最远收到正好贴着边界
  const [cx0, cx1] = clampX == null ? [-Infinity, Infinity] : Array.isArray(clampX) ? clampX : [-clampX, clampX];
  const SOFT = Math.max(0.01, clampSoft);
  const softHi = (e) => e <= cx1 - SOFT ? e : cx1 - SOFT * Math.exp(-(e - (cx1 - SOFT)) / SOFT);
  const softLo = (e) => e >= cx0 + SOFT ? e : cx0 + SOFT * Math.exp((e - (cx0 + SOFT)) / SOFT);
  const fitX = (x, r) => { let y = softHi(x + r) - r; y = softLo(y - r) + r; return y; };
  const fitP = (p, r, t) => { if (clampX != null) p.x = fitX(p.x, r); if (fit) fit(p, r, t); };
  if (clampX != null || fit){
    // 枝条：两端各收一次，长度和方向跟着变（玉兰的枝条只按 clampX 收，和原来一样）
    for (const b of [...limbs, ...twigs]){
      const end = b.p.clone().addScaledVector(b.dir, b.len);
      if (b.ti != null){ fitP(b.p, 0.08, trees[b.ti]); fitP(end, 0.08, trees[b.ti]); }
      else if (clampX != null){ b.p.x = fitX(b.p.x, 0.08); end.x = fitX(end.x, 0.08); }
      else continue;
      const d = end.sub(b.p); b.len = Math.max(d.length(), 1e-3); b.dir = d.divideScalar(b.len);
    }
    // 团块：开天窗按原来的位置算完以后再收（哪些团块被去掉不变，只是挪位置）
    for (const b of blobs){
      // 外沿半径：银杏云团起伏约 +12%、夏天放大到 1.06 倍，叶片模式下叶子伸出团块约 0.25 m；玉兰、常绿树是普通团块
      const r = b.kind === 'ginkgo' ? Math.max(b.s.x, b.s.z) * 1.2 + 0.25 : Math.max(b.s.x, b.s.z) * 1.12;
      fitP(b.p, r, trees[b.ti]);
    }
  }
  for (const b of [...limbs, ...twigs]) b.q = new THREE.Quaternion().setFromUnitVectors(UP, b.dir);

  const branchMat = toon('#4e3b2f'); snowPatch(branchMat);
  const limbI = new THREE.InstancedMesh(limbGeo, branchMat, Math.max(1, limbs.length));
  limbs.forEach((b, i) => { M.compose(b.p, b.q, S.set(b.r, b.len, b.r)); limbI.setMatrixAt(i, M); });
  const twigI = new THREE.InstancedMesh(twigGeo, branchMat, Math.max(1, twigs.length));
  twigs.forEach((b, i) => { M.compose(b.p, b.q, S.set(b.r, b.len, b.r)); twigI.setMatrixAt(i, M); });
  for (const m of [trunkI, bandI, limbI, twigI]){ m.castShadow = true; m.receiveShadow = true; world.add(m); }

  // 枝条上沿的积雪条：冬天按 cur.snow 从枝条里长出来，接近竖直的枝条和短枝不积雪
  const snowMat = toon(SNOW, { emissive: 0x8090a8, emissiveIntensity: 0.12 });
  const snowSets = [];
  for (const [list, geo] of [[limbs, snowRidgeGeo(0.045, 0.12, 6)], [twigs.filter(b => b.lv < 3), snowRidgeGeo(0.018, 0.05, 4)]]){
    const frames = [];
    for (const b of list){
      const zA = UP.clone().addScaledVector(b.dir, -b.dir.y);
      if (zA.length() < 0.3) continue;                    // 和竖直夹角小于约 17°，雪挂不住
      zA.normalize();
      const xA = new THREE.Vector3().crossVectors(b.dir, zA);
      frames.push({ p: b.p, x: xA, y: b.dir, z: zA, len: b.len, r: b.r });
    }
    if (!frames.length) continue;
    const m = new THREE.InstancedMesh(geo, snowMat, frames.length);
    m.castShadow = false; m.receiveShadow = true; m.visible = false; world.add(m);
    snowSets.push({ mesh: m, frames });
  }
  let lastSnow = -1;

  /* ---------- 树冠 ---------- */
  const kept = blobs.filter(b => !b.cut);
  const others = kept.filter(b => b.kind !== 'ginkgo');
  // 银杏团块里约三成不投影（优先内层和偏低的），排在后面：阴影代理和云团共用实例矩阵，只画前 nCast 个
  const gBlobs = kept.filter(b => b.kind === 'ginkgo');
  for (const b of gBlobs) b.castScore = (b.layer === 0 ? 0.6 : 0) + 0.5 * (b.cutScore ?? 0) + rnd();
  gBlobs.sort((a, b) => a.castScore - b.castScore);
  const nCast = Math.round(gBlobs.length * 0.7);
  const ZV = new THREE.Vector3(0, 0, 1);
  let style = 'lump';
  // 按形状分组，切换时只改 visible。g 是银杏（冬天整批藏），o 是常绿树、玉兰（常绿，玉兰冬天缩到 0）
  const meshes = { lump: [], leaf: [], oLump: [], oLeaf: [] };

  // 玉兰、常绿树：团团是带起伏的云团，叶片是椭圆叶（颜色在 CPU 上算，数量少）
  const blobMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }); canopyPatch(blobMat, 'lump');
  const otherI = new THREE.InstancedMesh(lumpyGeo(0.45, 2), blobMat, Math.max(1, others.length));
  otherI.instanceMatrix.setUsage(THREE.DynamicDrawUsage); otherI.castShadow = true; otherI.receiveShadow = true;
  otherI.setColorAt(0, C('#ffffff')); world.add(otherI);
  if (!others.length) otherI.count = 0;
  meshes.oLump.push(otherI);
  const oLeafCards = [];
  others.forEach((b, i) => {
    const n = Math.round(46 * Math.pow(Math.max(b.s.x, b.s.z) / 1.3, 2));
    for (let k = 0; k < n; k++){
      const d = new THREE.Vector3(lgauss(), lgauss(), lgauss()).normalize();
      const nrm = d.clone().add(new THREE.Vector3(lgauss() * 0.5, lgauss() * 0.5 + 0.3, lgauss() * 0.5)).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(ZV, nrm).multiply(new THREE.Quaternion().setFromAxisAngle(ZV, rnd() * 6.283));
      oLeafCards.push({ i, off: d.multiplyScalar(rnd() < 0.75 ? lr(0.78, 1.05) : lr(0.35, 0.78)), q, sz: lr(0.42, 0.6) * (b.kind === 'ever' ? 0.8 : 1), v: lr(-1, 1) });
    }
  });
  const oLeafMat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }); canopyPatch(oLeafMat, 'leafCpu');
  const oLeafI = new THREE.InstancedMesh(petalGeo(), oLeafMat, Math.max(1, oLeafCards.length));
  oLeafI.castShadow = false; oLeafI.receiveShadow = true; oLeafI.frustumCulled = false; oLeafI.setColorAt(0, C('#ffffff'));
  if (!oLeafCards.length) oLeafI.count = 0;
  world.add(oLeafI); meshes.oLeaf.push(oLeafI);
  // 叶片模式下常绿树、玉兰的影子：和团块同样的实例矩阵，只进阴影 pass
  const oProxy = new THREE.InstancedMesh(otherI.geometry, shadowOnlyMat(), Math.max(1, others.length));
  oProxy.instanceMatrix = otherI.instanceMatrix; oProxy.count = otherI.count; oProxy.castShadow = true; oProxy.receiveShadow = false; oProxy.frustumCulled = false;
  world.add(oProxy); meshes.oLeaf.push(oProxy);

  // 银杏：团团（云团 + 阴影代理）和叶片（细叶 + 同一个阴影代理）
  const lumpMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }); canopyPatch(lumpMat, 'lump');
  const leafMat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }); canopyPatch(leafMat, 'leaf');
  let lumpI = null, leafI = null, proxy = null;
  if (gBlobs.length){
    lumpI = new THREE.InstancedMesh(lumpyGeo(0.5, 2), lumpMat, gBlobs.length);
    lumpI.instanceMatrix.setUsage(THREE.DynamicDrawUsage); lumpI.castShadow = false; lumpI.receiveShadow = true; lumpI.frustumCulled = false;
    lumpI.setColorAt(0, C('#ffffff')); world.add(lumpI); meshes.lump.push(lumpI);
    gBlobs.forEach(b => { b.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(b.tilt || 0, b.rot, (b.tilt || 0) * 0.7)); });
    // 阴影代理：和云团共用实例矩阵，只用 80 面的二十面体进阴影 pass；主 pass 里顶点全扔到裁剪空间外，不光栅化
    //   树冠变满以后，影子照原样会把地面整片盖黑：代理半径只取云团的 0.7，而且只有前七成团块投影，地上留得住光斑
    let proxyGeo = new THREE.IcosahedronGeometry(0.7, 1); proxyGeo.deleteAttribute('normal'); proxyGeo.deleteAttribute('uv');
    proxyGeo = mergeVertices(proxyGeo); proxyGeo.computeVertexNormals();
    proxy = new THREE.InstancedMesh(proxyGeo, shadowOnlyMat(), gBlobs.length);
    proxy.instanceMatrix = lumpI.instanceMatrix; proxy.count = nCast;
    proxy.castShadow = true; proxy.receiveShadow = false; proxy.frustumCulled = false;
    world.add(proxy);

    // 细叶：每团按表面积分配（半径 0.65 的团约 34 片），四分之三贴在团块外壳上，其余在里面；
    // 实例矩阵按满冠一次算好，季节缩放（uLeafS）和颜色（uLeafHSL、uGold）都在着色器里
    const cards = [];
    gBlobs.forEach((b) => {
      const rad = Math.max(b.s.x, b.s.z);
      const n = Math.max(12, Math.round(34 * Math.pow(rad / 0.65, 2)));
      for (let k = 0; k < n; k++){
        const d = new THREE.Vector3(lgauss(), lgauss(), lgauss()).normalize().addScaledVector(b.o, 0.35).normalize();
        const nrm = d.clone().add(new THREE.Vector3(lgauss() * 0.55, lgauss() * 0.55 + 0.25, lgauss() * 0.55)).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(ZV, nrm).multiply(new THREE.Quaternion().setFromAxisAngle(ZV, rnd() * 6.283));
        const t = rnd() < 0.75 ? lr(0.8, 1.08) : lr(0.3, 0.8);
        cards.push({ b, off: d.multiplyScalar(t), q, sz: lr(0.42, 0.6), v: lr(-1, 1) });
      }
    });
    leafI = new THREE.InstancedMesh(ginkgoTinyGeo(), leafMat, cards.length);
    leafI.castShadow = false; leafI.receiveShadow = true; leafI.frustumCulled = false;
    const aOff = new Float32Array(cards.length * 3), Qi = new THREE.Quaternion(), V = new THREE.Vector3();
    cards.forEach((c, i) => {
      const b = c.b;
      P.copy(c.off).multiply(b.s).add(b.p);
      M.compose(P, c.q, S.setScalar(c.sz)); leafI.setMatrixAt(i, M);
      // 团块中心在叶片局部坐标里的位置：q⁻¹ (中心 − 叶片位置) / 大小
      V.copy(b.p).sub(P).applyQuaternion(Qi.copy(c.q).invert()).divideScalar(c.sz);
      aOff.set([V.x, V.y, V.z], i * 3);
      // 颜色偏移：x 秋天的色相（这一簇的金黄到柠檬黄 + 每片一点），y 春夏的色相（很轻），z 亮度
      leafI.setColorAt(i, tmp.C.setRGB(b.hue + c.v * 0.004, b.v * 0.012 + c.v * 0.004, b.v * 0.03 + c.v * 0.07));
    });
    leafI.geometry.setAttribute('aOff', new THREE.InstancedBufferAttribute(aOff, 3));
    world.add(leafI); meshes.leaf.push(leafI);
  }
  // 冬天树冠缩到 0：整批不画（主 pass 和阴影 pass 都省掉）
  let canopyOn = true;
  const showCanopy = () => {
    for (const m of meshes.lump) m.visible = canopyOn && style === 'lump';
    for (const m of meshes.leaf) m.visible = canopyOn && style === 'leaf';
    if (proxy) proxy.visible = canopyOn;
    for (const m of meshes.oLump) m.visible = style === 'lump';
    for (const m of meshes.oLeaf) m.visible = style === 'leaf';
  };
  onLeafStyle((s) => { style = s; showCanopy(); });

  const base = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 };
  app.onApply((cur, dirty) => {
    // 有叶子时枝条藏在树冠里，不必投影；冬天光秃秃的枝条才投影
    limbI.castShadow = twigI.castShadow = cur.cScale < 0.3;
    const glow = clamp(0.42 - cur.night * 0.5 + (cur.dir.y < 0.6 ? 0.12 : 0), 0.04, 0.55);
    blobMat.emissiveIntensity = glow; oLeafMat.emissiveIntensity = glow;
    // 银杏树冠的底光压低一点，把亮部留给逆光透光
    const glowC = clamp(0.34 - cur.night * 0.4 + (cur.dir.y < 0.6 ? 0.06 : 0), 0.04, 0.4);
    lumpMat.emissiveIntensity = glowC; leafMat.emissiveIntensity = glowC;
    // 透光强度：太阳越低越强（黄昏 1，白天约 0.45），夜里为 0；以后 season.js 若给出 cur.trans 就直接用
    const lowSun = 1 - smoothstep(cur.dir.y, 0.48, 0.72);
    CAN_U.uTrans.value = cur.trans ?? (1 - smoothstep(cur.night, 0.35, 0.9)) * (0.45 + 0.55 * lowSun);
    SNOW_U.uSnow.value = cur.snow;
    if (!dirty) return;
    const col = tmp.C;
    // 玉兰、常绿树：团块矩阵两种形状都要（叶片模式下它是阴影代理）；叶片只在叶片模式下更新
    others.forEach((b, i) => {
      const sc = b.kind === 'mag' ? cur.mScale : 1;
      S.copy(b.s).multiplyScalar(Math.max(sc, 0.0001));
      Q.setFromEuler(E.set(b.tilt || 0, b.rot, (b.tilt || 0) * 0.7));
      M.compose(b.p, Q, S); otherI.setMatrixAt(i, M);
      if (b.kind === 'ever') col.copy(EVER).lerp(SNOW, cur.snow * 0.35).offsetHSL(b.v * 0.02, 0, b.v * 0.04);
      else col.copy(cur.mag).offsetHSL(b.v * 0.01, 0, b.v * 0.06);
      otherI.setColorAt(i, col);
      b.col = b.col || new THREE.Color(); b.col.copy(col); b.sc = sc;
    });
    otherI.instanceMatrix.needsUpdate = true; otherI.instanceColor.needsUpdate = true;
    if (style === 'leaf' && oLeafCards.length){
      oLeafCards.forEach((c, i) => {
        const b = others[c.i];
        P.copy(c.off).multiply(b.s).multiplyScalar(Math.max(b.sc, 0.0001)).add(b.p);
        M.compose(P, c.q, S.setScalar(c.sz * Math.max(b.sc, 0.0001))); oLeafI.setMatrixAt(i, M);
        oLeafI.setColorAt(i, col.copy(b.col).offsetHSL(c.v * 0.01, 0, c.v * 0.05));
      });
      oLeafI.instanceMatrix.needsUpdate = true; oLeafI.instanceColor.needsUpdate = true;
    }

    // 积雪条
    if (Math.abs(cur.snow - lastSnow) > 1e-4){
      lastSnow = cur.snow;
      const s = clamp(cur.snow, 0, 1);
      for (const set of snowSets){
        set.mesh.visible = s > 0.02;
        if (!set.mesh.visible) continue;
        set.frames.forEach((f, i) => {
          M.makeBasis(f.x, f.y, f.z).scale(S.set(f.r * s, f.len, f.r * s)).setPosition(f.p);
          set.mesh.setMatrixAt(i, M);
        });
        set.mesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 秋天的金黄往柠檬金推一点，每簇再加色相随机；春夏的绿叶只做轻微抖动
    cur.canopy.getHSL(hsl);
    const gold = 1 - smoothstep(hsl.h, 0.15, 0.22);
    base.copy(cur.canopy).offsetHSL(0.006 * gold, 0.03 * gold, 0.02 * gold);
    base.getHSL(hsl);
    CAN_U.uLeafHSL.value.set(hsl.h, hsl.s, hsl.l); CAN_U.uGold.value = gold;
    const sc = Math.max(cur.cScale, 0.0001);
    CAN_U.uLeafS.value = sc;
    const on = cur.cScale > 0.002;
    if (on !== canopyOn){ canopyOn = on; showCanopy(); }
    if (!canopyOn || !lumpI) return;
    // 云团：两种形状都要更新（叶片模式下它的矩阵给阴影代理用）
    gBlobs.forEach((b, i) => {
      M.compose(b.p, b.q, S.copy(b.s).multiplyScalar(sc)); lumpI.setMatrixAt(i, M);
      const hue = gold * b.hue + (1 - gold) * b.v * 0.012;
      lumpI.setColorAt(i, col.copy(base).offsetHSL(hue, 0, b.v * 0.04));
    });
    lumpI.instanceMatrix.needsUpdate = true; lumpI.instanceColor.needsUpdate = true;
  });
  const sunV = new THREE.Vector3();
  app.onFrame((camera) => {
    // 太阳方向转到视空间（镜头刚被 nav 挪过，先更新矩阵）
    camera.updateMatrixWorld();
    if (app.sun) sunV.copy(app.sun.position).sub(app.sun.target.position);
    if (sunV.lengthSq() < 1e-6) sunV.set(0, 1, 0);
    CAN_U.uSunV.value.copy(sunV).transformDirection(camera.matrixWorldInverse);
  });
  return { trees, blobs: kept };
}

// 只进阴影 pass 的材质：主 pass 里把顶点扔到裁剪空间外（不光栅化、不写颜色和深度），阴影 pass 用 three 自己的深度材质
function shadowOnlyMat(){
  return new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }',
    colorWrite: false, depthWrite: false,
  });
}

// 落叶的底光（自发光）强度：阴影里的落叶仍然是饱和的金黄（实拍里树影下的叶子也不发灰）；夜里收掉，交给路灯光池
// 立体叶片（leafCarpet 的 glow）和落叶层（addLeafLitter）共用，两者在阴影里亮度一致
function leafGlow(cur){ return clamp(0.12 + (cur.dir.y < 0.6 ? 0.04 : 0) - cur.night * 0.17, 0.02, 0.18); }

// 满地落叶：spots 是 [{ x, y, z, tilt?, r?, s?, c? }]，秋天铺开，其余季节收起
// tilt（弧度，可选）：叶片按随机方向翘起最多这么多，用来在贴地机位前堆翘边的落叶；也可以给 [绕 x, 绕 z] 两个角
// r（可选）是朝向，s（可选）是大小，c（可选）是这片叶子的颜色（'#rrggbb' 或 Color）；不给就随机、按 opts.colors 轮流取色
// opts.depthWrite：默认 false，平贴路面的落叶不写深度，不进描边，不会被画成深色短划（深度测试照常，仍会被人和车挡住）；
//   这时叶子之间没有深度遮挡，按实例顺序先后画，所以按 z 从小到大排好（镜头都朝 -z 看，相当于从远到近）
//   翘边叶堆要传 true：叶子比镜头还高时会盖住后面的物体，必须写深度，否则后面物体的墨线会透到叶子上
// opts.fine：用带叶柄的细轮廓叶形（49 面）；默认用 11 面的低模，满地几千片时省很多
// opts.rng：可选的随机数函数（如 mulberry32(seed)），替代全局 R 来取默认的朝向和大小；不给时照旧消耗全局 R（每片 2 次）
// opts.colors：可选的调色板（颜色数组），替代默认的六种金黄
// opts.glow：可选，底光倍数（1 是和 addLeafLitter 的落叶层一样亮）；默认 0，不加底光
export function leafCarpet(app, spots, { depthWrite = false, fine = false, rng = null, colors = null, glow = 0 } = {}){
  const { M, Q, P, S, E } = tmp;
  if (!depthWrite) spots = [...spots].sort((a, b) => a.z - b.z);
  const geo = (fine ? ginkgoGeo() : ginkgoLowGeo()).rotateX(-Math.PI / 2);
  const mat = toon(0xffffff, glow > 0 ? { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0 } : { side: THREE.DoubleSide });
  if (glow > 0) mat.onBeforeCompile = emissiveByInstanceColor;
  const inst = new THREE.InstancedMesh(geo, mat, spots.length);
  inst.receiveShadow = true;
  if (!depthWrite){ inst.material.depthWrite = false; inst.renderOrder = 1; }
  const cols = (colors || ['#f6c83a', '#efb52a', '#f9da62', '#e6a524', '#f3c640', '#ead06a']).map(C);
  const rand = rng || R;
  const tr = mulberry32(5150);
  const yaw = new THREE.Quaternion();
  const items = spots.map((p, i) => {
    inst.setColorAt(i, p.c != null ? C(p.c) : cols[i % cols.length]);
    const r = rand() * 6.283, s = 0.24 + (0.4 - 0.24) * rand();   // 不给 rng 时照旧消耗全局随机数（和原来的 rr(0.24, 0.4) 逐位相同），保持其他布局不变
    const d = { p: new THREE.Vector3(p.x, p.y, p.z), r: p.r ?? r, s: p.s ?? s, q: null, lift: 0 };
    if (p.tilt){
      const [ax, az] = Array.isArray(p.tilt) ? p.tilt : [(tr() * 2 - 1) * p.tilt, (tr() * 2 - 1) * p.tilt * 0.7];
      d.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(ax, 0, az)).multiply(yaw.setFromAxisAngle(UP, d.r));
      d.lift = 0.45 * d.s * Math.sin(Math.max(Math.abs(ax), Math.abs(az)));   // 抬起一点，翘起的一侧不插进地面
    }
    return d;
  });
  app.world.add(inst);
  let last = -1;
  app.onApply((cur) => {
    if (glow > 0) mat.emissiveIntensity = leafGlow(cur) * glow;
    if (Math.abs(cur.carpet - last) < 1e-4) return;
    last = cur.carpet;
    inst.visible = cur.carpet > 0.01;
    if (!inst.visible) return;
    items.forEach((d, i) => {
      if (d.q) Q.copy(d.q); else Q.setFromEuler(E.set(0, d.r, 0));
      S.setScalar(d.s * cur.carpet); P.copy(d.p); P.y += d.lift * cur.carpet;
      M.compose(P, Q, S); inst.setMatrixAt(i, M);
    });
    inst.instanceMatrix.needsUpdate = true;
  });
  return inst;
}

/* ---------- 落叶层：贴在地面材质上的一层手绘落叶 ----------
 * 立体叶片撑不起「满地都是」：要铺满一条巷子得几十万片。这里在路面（或草地）材质的片元里叠一层落叶贴图，
 * 不加三角形、不加 draw call，只多 3 次纹理采样。秋天按 cur.carpet 铺开，其余季节为 0，整段跳过。
 *
 * 落叶贴图存的不是颜色而是数据（512² 可平铺，程序画 1800 片银杏叶剪影）：
 *   R：叶子的「秩」0.03–0.95（空地为 1）    G：色调 0–1（青黄 → 柠檬黄 → 金黄 → 橙褐，空地 0.5）
 *   B：叶片遮罩（叶面 1、叶脉 0.85、墨线 0.6、空地 0）
 * 秩大的先画、秩小的盖在上面，所以每个像素露出来的是盖住它的叶子里秩最小的那片。
 * 着色器里只显示秩 < 密度 d 的叶子，就等于「从满地的叶子里挑出 d 这么多」：d 从 0 到 1 叶子一片片多起来，
 * 叶形边缘始终清楚，不会半透明；季节过渡时 d 跟着 cur.carpet 涨，看上去是叶子一片片落满。
 * 远处 mipmap 把秩平均掉了，阈值不再成立：这时改用 B 的平均（这一小块的叶面覆盖率 C）按统计算，
 * 只留秩 < d 的叶子时覆盖率约是 1 - (1 - C)^d（叶子位置和秩都是随机的）。远近两种算法按每个像素在地上的
 * 投影大小（米）混合，过渡处两边的覆盖率一致，看不出接缝。
 * 贴图采样两次：两套不同大小、不同转角的平铺取并集（秩小的在上），重复周期错开，近看也找不到规律的格子。
 * 密度和色调偏移由场景给的函数在建场景时算成一张低分辨率的密度图（每格 opts.res 米），树根、路边、墙脚这些
 * 场景专用的位置都留在场景里。 */
const LIT_PIX = { value: 0.0005 };          // 每个像素对应的视角（弧度），每帧按镜头和画布高度更新，所有落叶层共用
const litApps = new WeakSet();
const litTexCache = new Map();

// 画落叶贴图。size 像素见方，count 片叶子，leafPx 是叶片的平均宽度（像素）
function litterTex(size, count, leafPx, seed){
  const key = [size, count, leafPx, seed].join('|');
  if (litTexCache.has(key)) return litTexCache.get(key);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.fillStyle = 'rgb(255,128,0)'; g.fillRect(0, 0, size, size);
  const rnd = mulberry32(seed);
  const blade = leafPoints(false);          // 叶片基部在 (−0.018, −0.12)，宽约 0.94，高约 0.57
  const leaves = [];
  for (let i = 0; i < count; i++){
    // 色调：约 6% 带点绿，40% 柠檬黄，44% 金黄，10% 橙褐
    const u = rnd();
    const tone = u < 0.06 ? rnd() * 0.12 : u < 0.46 ? 0.18 + rnd() * 0.27 : u < 0.9 ? 0.45 + rnd() * 0.33 : 0.84 + rnd() * 0.16;
    // sq：叶片卷曲或斜躺时看上去变窄
    leaves.push({ x: rnd() * size, y: rnd() * size, a: rnd() * 6.283, w: leafPx * (0.72 + 0.56 * rnd()), sq: 0.5 + 0.5 * rnd(), rank: 0.03 + rnd() * 0.92, tone });
  }
  leaves.sort((a, b) => b.rank - a.rank);   // 秩大的先画，秩小的盖在上面
  g.lineJoin = g.lineCap = 'round';
  const path = () => { g.beginPath(); blade.forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); };
  for (const L of leaves){
    const r8 = Math.round(L.rank * 255), g8 = Math.round(L.tone * 255), ext = L.w * 0.8;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]){
      const x = L.x + ox, y = L.y + oy;
      if (x < -ext || x > size + ext || y < -ext || y > size + ext) continue;   // 贴着边的叶子在对边再画一份，平铺无缝
      g.save(); g.translate(x, y); g.rotate(L.a); g.scale(L.w, L.w * L.sq);
      g.strokeStyle = `rgb(${r8},${g8},200)`; g.lineWidth = 1.6 / L.w;            // 叶柄
      g.beginPath(); g.moveTo(0, -0.1); g.quadraticCurveTo(0.03, -0.26, 0.07, -0.4); g.stroke();
      path(); g.fillStyle = `rgb(${r8},${g8},255)`; g.fill();
      g.strokeStyle = `rgb(${r8},${g8},218)`; g.lineWidth = 0.8 / L.w;            // 扇形叶脉，很淡
      g.beginPath();
      for (const deg of [42, 66, 114, 138]){ const t = deg * Math.PI / 180; g.moveTo(0, -0.11); g.lineTo(Math.cos(t) * 0.4, -0.11 + Math.sin(t) * 0.4); }
      g.stroke();
      path(); g.strokeStyle = `rgb(${r8},${g8},150)`; g.lineWidth = 1.1 / L.w; g.stroke();   // 墨线：只压暗两成多，不脏
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(cv);    // 数据贴图：不设 sRGB，原样上传
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  litTexCache.set(key, t);
  return t;
}

// 密度图：R 是密度 0–1，G 是色调偏移（0.5 为 0）。在每个纹素中心取样场景给的函数
function litterDensityTex([x0, z0, x1, z1], res, density, tone){
  const W = Math.max(2, Math.ceil((x1 - x0) / res)), H = Math.max(2, Math.ceil((z1 - z0) / res));
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++){
    const x = x0 + (i + 0.5) / W * (x1 - x0), z = z0 + (j + 0.5) / H * (z1 - z0), k = (j * W + i) * 4;
    data[k] = Math.round(clamp(density(x, z), 0, 1) * 255);
    data[k + 1] = Math.round((0.5 + clamp(tone ? tone(x, z) : 0, -0.5, 0.5)) * 255);
    data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}

// 落叶层。material：用 three 自带着色器的地面材质（toon、lambert、phong 等，要有 vViewPosition 和 emissivemap_fragment）
// opts：
//   rect：[x0, z0, x1, z1]，密度图覆盖的世界范围（米），范围外没有落叶
//   density(x, z)：0–1，这里落叶有多厚（0 露出地面，约 0.3 稀稀拉拉，1 铺满）；res：密度图每格多少米，默认 0.25
//   tone(x, z)：可选，色调偏移 −0.5–0.5（正值偏橙褐、像落了几天的旧叶，负值偏柠檬黄和青黄）
//   tile：落叶贴图一格多少米，默认 2.6（叶片宽约 0.09–0.17 米；第二套平铺放大 1.37 倍，叶片约 0.13–0.23 米）
//   colors：四个色调，从青黄、柠檬黄、金黄到橙褐，默认 ['#c4c04c', '#f6da4a', '#efb12c', '#c8752e']
//   amount：整体倍数，默认 1；glow：底光倍数，默认 1
//   far：[开始, 结束]，像素在地上的投影（米）在这一段里从「逐片叶子」过渡到「统计覆盖率」，默认 [0.012, 0.04]
// 可以和别的 onBeforeCompile 补丁（比如 props.js 的 addLampPools）串联，先挂后挂都行；落叶改的是 diffuseColor，
// 所以挂在它后面的光池照样照亮落叶
export function addLeafLitter(app, material, opts){
  const { rect, density, tone = null, res = 0.25, tile = 2.6, amount = 1, glow = 1, far = [0.012, 0.04] } = opts;
  const colors = (opts.colors || ['#c4c04c', '#f6da4a', '#efb12c', '#c8752e']).map(C);
  const U = {
    uLitTex: { value: litterTex(512, 1800, 27, 9091) },   // 单层叶面覆盖率约 0.67，两层叠起来约 0.89
    uLitDen: { value: litterDensityTex(rect, res, density, tone) },
    uLitRect: { value: new THREE.Vector4(rect[0], rect[1], 1 / (rect[2] - rect[0]), 1 / (rect[3] - rect[1])) },
    uLitFar: { value: new THREE.Vector3(far[0], far[1], 0.5) },   // z：1 / 各向异性倍数（按 2 算，手机上不一定开满 4 倍）
    uLitScale: { value: 1 / tile }, uLitAmt: { value: 0 }, uLitGlow: { value: 0 },
    uLitC0: { value: colors[0] }, uLitC1: { value: colors[1] }, uLitC2: { value: colors[2] }, uLitC3: { value: colors[3] },
    uLitPix: LIT_PIX,
  };
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey
    ? ((src) => () => src)(prev.toString())
    : material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function(sh, renderer){
    prev.call(this, sh, renderer);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLitW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 litW = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    litW = instanceMatrix * litW;
  #endif
  vLitW = (modelMatrix * litW).xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uLitTex, uLitDen;
uniform vec4 uLitRect;
uniform vec3 uLitFar, uLitC0, uLitC1, uLitC2, uLitC3;
uniform float uLitScale, uLitAmt, uLitGlow, uLitPix;
varying vec2 vLitW;
vec3 litTone(float t){
  vec3 c = mix(uLitC0, uLitC1, smoothstep(0.0, 0.3, t));
  c = mix(c, uLitC2, smoothstep(0.3, 0.65, t));
  return mix(c, uLitC3, smoothstep(0.72, 1.0, t));
}`)
      .replace('#include <emissivemap_fragment>', `float litA = 0.0; vec3 litC = vec3(0.0);
  if (uLitAmt > 0.001){
    vec2 litUv = (vLitW - uLitRect.xy) * uLitRect.zw;
    vec4 litDen = texture2D(uLitDen, litUv);
    float litIn = step(0.0, litUv.x) * step(litUv.x, 1.0) * step(0.0, litUv.y) * step(litUv.y, 1.0);
    float litUp = step(0.5, inverseTransformDirection(normal, viewMatrix).y);   // 只铺朝上的面
    float litD = min(litDen.r * uLitAmt * litIn * litUp, 0.97);
    // 贴图采样放在分支外：密度逐像素变化，分支里用隐式导数选 mipmap 在分支边界上不可靠
    // 两套平铺：转 0.41 弧度；放大 1.37 倍、转 -0.83 弧度再错开
    vec2 lp = vLitW * uLitScale;
    vec4 la = texture2D(uLitTex, vec2(0.9171 * lp.x - 0.3986 * lp.y, 0.3986 * lp.x + 0.9171 * lp.y));
    vec2 lq = lp * 0.73 + vec2(0.37, 0.61);
    vec4 lb = texture2D(uLitTex, vec2(0.6749 * lq.x + 0.7379 * lq.y, -0.7379 * lq.x + 0.6749 * lq.y));
    if (litD > 0.003){
      // 近处：逐片叶子。秩 < 密度的才露出来，两套里秩小的盖在上面
      float va = 1.0 - smoothstep(litD - 0.012, litD + 0.012, la.r);
      float vb = 1.0 - smoothstep(litD - 0.012, litD + 0.012, lb.r);
      float selA = va * (1.0 - vb * step(lb.r, la.r));
      vec2 litN = mix(lb.gb, la.gb, selA);
      float aNear = max(va, vb);
      // 远处：按覆盖率统计
      float ca = min(la.b, 0.995), cb = min(lb.b, 0.995);
      float aFar = 1.0 - pow(1.0 - ca, litD) * pow(1.0 - cb, litD);
      float toneFar = mix(lb.g, la.g, ca / (ca + cb + 0.001));
      // 像素在地上的投影（米）：横向是 距离 × 每像素视角，纵向再除以掠射角的余弦（各向异性过滤能抵掉一部分）
      float litPx = length(vViewPosition) * uLitPix;
      float litCos = abs(dot(normal, normalize(vViewPosition)));
      float wFar = smoothstep(uLitFar.x, uLitFar.y, max(litPx, litPx / max(litCos, 0.03) * uLitFar.z));
      litA = mix(aNear, aFar, wFar);
      float litT = clamp(mix(litN.x, toneFar, wFar) + litDen.g - 0.5, 0.0, 1.0);
      float litS = mix(mix(0.76, 1.0, smoothstep(0.62, 0.95, litN.y)), 0.95, wFar);   // 墨线和叶脉压暗；远处平均掉
      litC = litTone(litT) * litS;
      diffuseColor.rgb = mix(diffuseColor.rgb, litC, litA);
    }
  }
  totalEmissiveRadiance += litC * litA * uLitGlow;
  #include <emissivemap_fragment>`);
  };
  material.customProgramCacheKey = function(){ return prevKey() + '|leafLitter1'; };
  material.needsUpdate = true;

  app.onApply((cur) => {
    U.uLitAmt.value = cur.carpet * amount;
    U.uLitGlow.value = leafGlow(cur) * glow;
  });
  if (!litApps.has(app)){
    litApps.add(app);
    app.onFrame((camera) => { LIT_PIX.value = THREE.MathUtils.degToRad(camera.fov) / Math.max(1, app.renderer.domElement.height); });
  }
  return material;
}
