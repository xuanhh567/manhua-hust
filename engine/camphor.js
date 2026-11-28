// 香樟：校园路边最常见的大树，常绿。树干下段刷白，低处分叉，四到六根粗枝斜着撑开，每根再分二级枝，二级枝梢伸出小枝托着团块
// 树冠是宽阔的伞形圆顶，由很多层团块组成：
//   外壳一层（顶、侧、底都有，按树冠表面积排满，树下仰拍天空只从缝里透出来）+ 二级枝梢上的内层
// 叶子形状跟全局开关 engine/leafstyle.js 走（不随距离变化，切换只改 visible）：
//   团团（默认）：一团团圆润的云团，三渲二描边、亮暗面、逆光透光
//   叶片：细碎的小椭圆叶，只铺在团块露在外面的那部分表面上；里面垫一层缩小的暗色团块当树冠的阴影芯。第一次切到叶片时才建
// 颜色全在顶点着色器里算（季节只改几个 uniform，不逐个改实例）：
//   春天（3 月）换叶，树冠里夹着黄绿新叶和少量红叶；冬天仍是绿的，朝上的一面积雪
// 影子：团块不直接投影，用缩小到 0.7 的低面数代理，只有七成团块投影，树下留得住光斑
import { THREE, C, tmp, UP, mulberry32, toon, emissiveByInstanceColor } from './ctx.js';
import { lumpyGeo } from './leaf.js';
import { SNOW, state } from './season.js';
import { onLeafStyle } from './leafstyle.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const { clamp, smoothstep } = THREE.MathUtils;

// 季节色：dark 老叶，fresh 新叶（freshK 是新叶的比例，新叶多在树冠上半），red 换叶时的红叶（redK 比例，多在朝上朝外的梢头）
// spring（换叶）：fa 新叶混得多一点（嫩黄绿，不发灰）；rc 红叶只染团块朝上的那一面（朝上的顶盖用明亮的朱红，团块底下仍是绿的，
//   树下仰拍看不到红绿混出来的土褐色）；其他季节 fa = 1、rc = 0，和原来一样整团混
const SEASON_C = {
  spring: { dark: '#3f6e36', fresh: '#b2d44a', freshK: 0.3, red: '#c9472e', redK: 0.05, fa: 1.3, rc: 1 },
  summer: { dark: '#35662f', fresh: '#5c9440', freshK: 0.2, red: '#8f5a34', redK: 0, fa: 1, rc: 0 },
  autumn: { dark: '#3b6533', fresh: '#7f8f3c', freshK: 0.15, red: '#8f6a3a', redK: 0.015, fa: 1, rc: 0 },
  winter: { dark: '#3a5c38', fresh: '#5c7350', freshK: 0.1, red: '#6f6a40', redK: 0, fa: 1, rc: 0 },
};
// 叶片模式：每个团块按半径² 撒这么多候选叶片，藏在别的团块里面的扔掉
const LEAF_DENS = 100;

// 共享 uniform：季节色、积雪、逆光透光（uSunV 视空间里指向太阳的方向，uTrans 强度）、uDay 白天程度（叶片高光用）
const U = {
  uDark: { value: C('#3f6e36') }, uFresh: { value: C('#a6bf52') }, uRed: { value: C('#b0573a') },
  uFreshK: { value: 0.3 }, uRedK: { value: 0.1 }, uFreshA: { value: 1 }, uRedCap: { value: 0 },
  uSnow: { value: 0 }, uSnowC: { value: SNOW },
  uSunV: { value: new THREE.Vector3(0, 0, -1) }, uTrans: { value: 0 }, uDay: { value: 1 },
};

// role：lump 云团 | leaf 小叶 | core 叶片模式的暗芯（不带红叶，红叶只在叶片上一片片出现）
// instanceColor 存的不是颜色：x 新叶排名、y 亮度偏移、z 红叶排名（排名小于当季比例的换成新叶色、红叶色）
function camphorPatch(mat, role){
  const leaf = role === 'leaf';
  mat.onBeforeCompile = (sh) => {
    emissiveByInstanceColor(sh);
    Object.assign(sh.uniforms, U);
    const w0 = role === 'leaf' ? '0.75' : role === 'core' ? '0.0' : '0.6';   // 整团混红叶的比例（春天以外）
    const capT = role === 'leaf' ? '0.0' : '0.6', capW = role === 'leaf' ? '0.8' : role === 'core' ? '0.0' : '0.75';   // 春天：法线朝上超过 capT 的地方染红，浓度 capW
    sh.vertexShader = 'uniform vec3 uDark, uFresh, uRed;\nuniform float uFreshK, uRedK, uFreshA, uRedCap;\nvarying vec3 vRedC;\nvarying float vRedM, vUpN;\n' + sh.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
      vRedC = vec3(0.0); vRedM = 0.0; vUpN = 0.0;
      #ifdef USE_INSTANCING_COLOR
        // 团块只混一部分（整团换色太跳，混一半在暗面也不发灰）；叶片一片片的，可以混多一点；uFreshA 春天新叶多混一点
        //   叶片模式的暗芯反过来：春天少混（黄绿压暗成橄榄色，夹在叶片缝里像枯叶）
        vec3 cBase = mix(uDark, uFresh, min(step(instanceColor.x, uFreshK) * ${role === 'leaf' ? '0.65' : role === 'core' ? '0.4 / (uFreshA * uFreshA)' : '0.5'} * ${role === 'core' ? '1.0' : 'uFreshA'}, 1.0));
        // 红叶：uRedCap = 0 时整团混；= 1（春天）时只染朝上的一面（团块的顶盖、朝上的叶片），染得浓，是朱红不是褐色。
        //   顶盖在片元里按插值后的法线硬切（顶点色插值会在红绿之间拉出一圈褐色）
        float isRed = step(instanceColor.z, uRedK);
        cBase = mix(cBase, uRed, isRed * ${w0} * (1.0 - uRedCap));
        vColor.xyz = max(cBase * (1.0 + instanceColor.y), vec3(0.0));
        vRedC = max(uRed * (1.0 + instanceColor.y), vec3(0.0));
        vRedM = isRed * uRedCap * ${capW};
        vUpN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal).y;
      #endif`);
    // 叶片多一道硬高光（香樟叶面有光泽）：太阳的反射方向对着镜头时整片提亮
    const gloss = leaf ? `
      float glint = step(0.88, dot(reflect(-uSunV, normal), toCam));
      totalEmissiveRadiance += (diffuseColor.rgb * 0.7 + vec3(0.10, 0.12, 0.06)) * glint * uDay * 0.5;` : '';
    sh.fragmentShader = 'uniform float uSnow, uTrans, uDay;\nuniform vec3 uSnowC, uSunV;\nvarying vec3 vRedC;\nvarying float vRedM, vUpN;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      float capR = vRedM * step(${capT}, vUpN);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * vRedC, capR);
      totalEmissiveRadiance = mix(totalEmissiveRadiance, emissive * vRedC, capR);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec3 toCam = normalize(vViewPosition);
      float tBack = dot(-toCam, uSunV);
      float tAway = 1.0 - step(0.0, dot(normal, uSunV));
      totalEmissiveRadiance += diffuseColor.rgb * uTrans * ${leaf ? '0.9' : '0.7'} * (step(0.55, tBack) + step(0.85, tBack)) * 0.22 * (0.35 + 0.65 * tAway);${gloss}`)
      .replace('#include <lights_toon_fragment>', `
      float snowUp = step(${leaf ? '0.35' : '0.5'}, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow, 1.0) * ${leaf ? '0.7' : '0.85'});
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => 'camphor2-' + role;
}
// 枝条积雪：朝上的一面刷白
function branchSnow(mat){
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = 'uniform float uSnow;\nuniform vec3 uSnowC;\n' + sh.fragmentShader.replace('#include <lights_toon_fragment>', `
      float snowUp = step(0.45, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow * 1.2, 1.0));
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => 'camphor2-branch';
}
// 只进阴影 pass 的材质：主 pass 里把顶点扔到裁剪空间外（不光栅化），阴影 pass 用 three 自己的深度材质
function shadowOnlyMat(){
  return new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }',
    colorWrite: false, depthWrite: false,
  });
}
// 枝条：沿 y 轴 0..1 的锥管，顶端半径是底端的 top 倍，不封口（两头都插在别的枝条或团块里）
function branchGeo(top, seg){ const g = new THREE.CylinderGeometry(top, 1, 1, seg, 1, true); g.translate(0, 0.5, 0); return g; }
// 香樟叶：卵形、尖头，长 1 宽约 0.44，6 个三角形
function camphorLeafGeo(){
  const pts = [[0, -0.5], [0.2, -0.27], [0.22, 0.04], [0.13, 0.3], [0, 0.5], [-0.13, 0.3], [-0.22, 0.04], [-0.2, -0.27]];
  return new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
}

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// 一棵香樟的骨架和团块（用这棵树自己的随机数，不动全局 R）
// 树冠是压扁的圆顶：中心 cc（被 lean 推向一侧），水平半径 Rc，上半高 Hu（不超过 0.62 Rc，宽伞形），下半高 Hd；赤道往下垂 D（伞沿）
// 枝条 lv：0 主枝、1 二级枝；小枝单独放（细、不投影）。团块 layer：0 内层（二级枝梢）、1 外壳
function grow(t, ti, out){
  const rnd = mulberry32(t.seed ?? (ti * 131 + 7)), lr = (a, b) => a + (b - a) * rnd();
  const lean = t.lean || [0, 0], k = t.h / 12, y0 = t.y ?? 0;
  const rb = k * 0.34, fork = t.h * lr(0.26, 0.3);
  out.trunks.push({ p: V3(t.x, y0, t.z), r: rb, len: fork + 0.4 });
  const top = V3(t.x, y0 + fork, t.z);
  const cc = V3(t.x + lean[0], y0 + t.h * 0.64, t.z + lean[1]);
  const Rc = t.r * 0.95;
  // stretch：[sx, sz] 树冠在水平两个方向上各拉长多少（行道树沿行拉长，相邻树冠在路上空连起来），默认不拉
  const [sx, sz] = t.stretch || [1, 1];
  const lumpR = 1.2 * Math.pow(t.r / 4.6, 0.8);
  const Hu = Math.max(1.2, Math.min(t.h * 0.36 - lumpR * 0.8, Rc * 0.62)), Hd = t.h * 0.15, D = t.h * 0.08;
  const shellAt = (d, f) => V3(cc.x + d.x * Rc * sx * f, cc.y + ((d.y > 0 ? Hu : Hd) * d.y - D * (1 - d.y * d.y)) * f, cc.z + d.z * Rc * sz * f);
  const dirAt = (az, dy) => { const h = Math.sqrt(1 - dy * dy); return V3(Math.cos(az) * h, dy, Math.sin(az) * h); };
  const quat = () => new THREE.Quaternion().setFromEuler(new THREE.Euler(lr(-0.3, 0.3), rnd() * 6.283, lr(-0.3, 0.3)));
  const lumps = [];
  // 团块：fresh 新叶排名（偏树冠上半）、red 红叶排名（偏朝上朝外的梢头，树冠底下几乎没有：嫩叶长在受光的地方）
  const lump = (pos, rad, yk, layer, d, v) => lumps.push({ p: pos, s: V3(rad, rad * yk, rad), q: quat(), layer, o: d,
    fresh: rnd() * (d.y > 0.1 ? 0.75 : 1.4), red: rnd() * (d.y > 0.3 ? 0.7 : d.y > -0.1 ? 2.0 : 4.0), v });

  // 外壳分两级：
  //   大团：5–7 个鼓包方向上各一团 1.6–1.9 倍大的，香樟宽伞形大圆顶上分出的几簇
  //   小团：黄金角螺旋按圆顶表面积排满（重叠约 1.3 倍，缝隙小），大小随机 0.65–1.2；靠近鼓包的往外拱，两簇之间的凹进去；
  //         鼓包正中被大团盖住的不放
  //   底部（朝下的）压扁、往上收，树冠底面平一些，像伞的下沿
  const a = Rc * Math.sqrt(sx * sz), c = (Hu + Hd) / 2, p = 1.6;
  const area = 4 * Math.PI * Math.pow((2 * Math.pow(a * c, p) + Math.pow(a * a, p)) / 3, 1 / p);
  const nS = Math.max(16, Math.round(1.3 * area / (Math.PI * lumpR * lumpR)));
  const off = rnd() * 6.283;
  const bulges = [];
  for (let i = 0, nb = 5 + Math.floor(rnd() * 3); i < nb; i++) bulges.push(dirAt(rnd() * 6.283, lr(-0.15, 0.8)));
  for (const u of bulges){
    const rad = lumpR * lr(1.6, 1.9);
    lump(shellAt(u, lr(0.8, 0.86)), rad, lr(0.76, 0.86), 1, u, lr(-0.4, 0.8));
  }
  for (let j = 0; j < nS; j++){
    const yy = 1 - 2 * (j + 0.5) / nS, az = j * 2.39996 + off;
    const d = dirAt(az, yy).add(V3(lr(-0.1, 0.1), lr(-0.06, 0.06), lr(-0.1, 0.1))).normalize();
    let near = -1; for (const u of bulges) near = Math.max(near, d.dot(u));
    const r0 = lr(0.65, 1.2), f0 = lr(0.82, 0.94);
    if (near > 0.94) continue;
    const bg = smoothstep(near, 0.55, 0.9);
    const bottom = d.y < -0.45;
    const rad = lumpR * r0 * (0.82 + 0.3 * bg) * (d.y > 0.4 ? 0.94 : 1);
    const pos = shellAt(d, f0 + 0.08 * bg - 0.07 * (1 - bg));
    if (bottom) pos.y += 0.3 * lumpR;
    lump(pos, rad, bottom ? lr(0.5, 0.6) : lr(0.74, 0.88), 1, d, lr(-1, 1));
  }

  // 骨架：主枝两段（先陡后缓）→ 二级枝（肘部一根、第二段中间一根、梢上两根）；另有一两根中央主枝直上树顶
  const ends = [];
  const seg = (a0, b0, r, lv) => out.segs.push({ a: a0, b: b0, r, lv });
  const nL = 4 + Math.floor(rnd() * 3), az0 = rnd() * 6.283;
  for (let l = 0; l < nL; l++){
    const az = az0 + l * 6.283 / nL + lr(-0.3, 0.3);
    const s0 = top.clone(); s0.y += (l % 2) * lr(0.1, 0.7) * k;
    const r0 = rb * lr(0.52, 0.64);
    const hf = Rc * lr(0.35, 0.5);
    const el = V3(cc.x + Math.cos(az) * hf * sx, s0.y + (cc.y - s0.y) * lr(0.45, 0.6), cc.z + Math.sin(az) * hf * sz);
    const tip = shellAt(dirAt(az + lr(-0.25, 0.25), lr(-0.05, 0.3)), lr(0.62, 0.76));
    seg(s0, el, r0, 0); seg(el, tip, r0 * 0.62, 0);
    const mid = el.clone().lerp(tip, 0.5);
    for (const [from, rf] of [[el, r0 * 0.62], [mid, r0 * 0.5], [tip, r0 * 0.38], [tip, r0 * 0.38]]){
      const e = shellAt(dirAt(az + lr(-0.9, 0.9), lr(-0.45, 0.8)), lr(0.6, 0.74));
      seg(from, e, rf * 0.62, 1); ends.push(e);
    }
  }
  const nUp = 1 + (rnd() < 0.5 ? 1 : 0);
  for (let u = 0; u < nUp; u++){
    const az = rnd() * 6.283;
    const el = V3(cc.x + Math.cos(az) * Rc * 0.12, top.y + (cc.y - top.y) * 0.75, cc.z + Math.sin(az) * Rc * 0.12);
    const tip = shellAt(dirAt(az, lr(0.75, 0.9)), 0.62);
    seg(top, el, rb * 0.5, 0); seg(el, tip, rb * 0.31, 0);
    for (let s = 0; s < 2; s++){ const e = shellAt(dirAt(az + lr(-1.5, 1.5), lr(0.3, 0.8)), lr(0.62, 0.74)); seg(tip, e, rb * 0.12, 1); ends.push(e); }
  }
  // 小枝：每个外壳团块从最近的二级枝梢伸一根小枝进去（梢头藏在团块里）
  const tw = Math.max(0.03, 0.05 * k);
  for (const b of lumps){
    let best = ends[0], bd = Infinity;
    for (const e of ends){ const dd = e.distanceToSquared(b.p); if (dd < bd){ bd = dd; best = e; } }
    out.twigs.push({ a: best, b: best.clone().lerp(b.p, 0.85), r: tw });
  }
  // 内层：约六成二级枝梢上挂一团大一点的
  for (const e of ends){
    if (rnd() > 0.6) continue;
    const rad = lumpR * lr(1.0, 1.25), d = e.clone().sub(cc).normalize();
    lump(e.clone(), rad, lr(0.75, 0.88), 0, d, lr(-1, 1) - 0.3);
  }
  for (const b of lumps){ b.tree = ti; b.cast = (b.layer === 0 ? 0.5 : 0) + rnd(); out.lumps.push(b); }
}

// trees: [{ x, y, z, h, r, seed?, lean?: [dx, dz] }]：h 树高、r 树冠半径（米）；lean 把树冠推向一侧（比如伸向路面）
// 树干底部半径 h / 12 × 0.34，分叉处在 0.26–0.3 h（场景里的碰撞体按这个算）
export function plantCamphors(app, trees){
  const { world } = app;
  const { M, Q, P, S } = tmp;
  const out = { trunks: [], segs: [], twigs: [], lumps: [] };
  trees.forEach((t, ti) => grow(t, ti, out));
  const { trunks, segs, twigs } = out;
  // 投影的团块排在前面：阴影代理和云团共用实例矩阵，只画前七成
  const lumps = out.lumps.sort((a, b) => a.cast - b.cast);
  const nCast = Math.round(lumps.length * 0.7);
  const n1 = (a) => Math.max(1, a.length);

  // 树干（下段 1.3 m 刷白）
  const trunkGeo = new THREE.CylinderGeometry(0.7, 1, 1, 8); trunkGeo.translate(0, 0.5, 0);
  const barkMat = toon('#4c3f36'); branchSnow(barkMat);
  const trunkI = new THREE.InstancedMesh(trunkGeo, barkMat, n1(trunks));
  const bandI = new THREE.InstancedMesh(trunkGeo, toon('#f1eee6'), n1(trunks));
  trunks.forEach((b, i) => {
    M.compose(b.p, Q.identity(), S.set(b.r, b.len, b.r)); trunkI.setMatrixAt(i, M);
    M.compose(b.p, Q.identity(), S.set(b.r * 1.04, 1.3, b.r * 1.04)); bandI.setMatrixAt(i, M);
  });
  // 枝条：主枝和二级枝 7 棱，小枝 5 棱
  const segM = (mesh, list) => list.forEach((b, i) => {
    const d = P.copy(b.b).sub(b.a), len = d.length();
    M.compose(b.a, Q.setFromUnitVectors(UP, d.divideScalar(len || 1)), S.set(b.r, len, b.r)); mesh.setMatrixAt(i, M);
  });
  const limbI = new THREE.InstancedMesh(branchGeo(0.62, 7), barkMat, n1(segs)); segM(limbI, segs);
  const twigI = new THREE.InstancedMesh(branchGeo(0.6, 5), barkMat, n1(twigs)); segM(twigI, twigs);
  for (const m of [trunkI, bandI, limbI]){ m.castShadow = true; m.receiveShadow = true; world.add(m); }
  twigI.castShadow = false; twigI.receiveShadow = true; world.add(twigI);

  // 团团：云团（不投影）+ 阴影代理（80 面，半径 0.7，前七成）
  const lumpGeo = lumpyGeo(0.5, 2);
  const lumpMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.22 }); camphorPatch(lumpMat, 'lump');
  const lumpI = new THREE.InstancedMesh(lumpGeo, lumpMat, n1(lumps));
  lumps.forEach((b, i) => {
    M.compose(b.p, b.q, b.s); lumpI.setMatrixAt(i, M);
    lumpI.setColorAt(i, tmp.C.setRGB(b.fresh, b.v * 0.06, b.red));
  });
  if (!lumps.length){ lumpI.setColorAt(0, tmp.C.setRGB(1, 0, 1)); lumpI.count = 0; }
  lumpI.castShadow = false; lumpI.receiveShadow = true; world.add(lumpI);
  let proxyGeo = new THREE.IcosahedronGeometry(0.7, 1); proxyGeo.deleteAttribute('normal'); proxyGeo.deleteAttribute('uv');
  proxyGeo = mergeVertices(proxyGeo); proxyGeo.computeVertexNormals();
  const proxy = new THREE.InstancedMesh(proxyGeo, shadowOnlyMat(), n1(lumps));
  proxy.instanceMatrix = lumpI.instanceMatrix; proxy.count = lumps.length ? nCast : 0;
  proxy.castShadow = true; proxy.receiveShadow = false; proxy.frustumCulled = false; world.add(proxy);
  // 主 pass 里一个实例也不画（r160 的阴影 pass 按主相机的 layers 筛选物体，用 layers 分不开）：
  // 主 pass 画之前把实例数清零、画完恢复；阴影 pass 不调 onBeforeRender，照常投影
  const nProxy = proxy.count;
  proxy.onBeforeRender = () => { proxy.count = 0; };
  proxy.onAfterRender = () => { proxy.count = nProxy; };

  // 叶片：第一次切到叶片时才建
  const leafMat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.22 }); camphorPatch(leafMat, 'leaf');
  const coreMat = toon(0x9a9a9a, { emissive: 0xffffff, emissiveIntensity: 0.15 }); camphorPatch(coreMat, 'core');
  let leafI = null, coreI = null;
  function buildLeaves(){
    const rnd = mulberry32(5150), lr = (a, b) => a + (b - a) * rnd();
    const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    // 相邻团块（同一棵树和相邻的树都算，林子里树冠挤在一起）：按 3 m 网格找
    const grid = new Map(), cell = (x, z) => Math.floor(x / 3) + ',' + Math.floor(z / 3);
    lumps.forEach((b, i) => { const key = cell(b.p.x, b.p.z); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i); });
    const ZV = V3(0, 0, 1), V = V3(), cards = [];
    lumps.forEach((b, i) => {
      const nb = [], cx = Math.floor(b.p.x / 3), cz = Math.floor(b.p.z / 3);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++){
        for (const j of grid.get((cx + dx) + ',' + (cz + dz)) || []) if (j !== i && lumps[j].p.distanceTo(b.p) < b.s.x + lumps[j].s.x) nb.push(j);
      }
      const n = Math.round(LEAF_DENS * b.s.x * b.s.x);
      for (let k = 0; k < n; k++){
        const d = V3(g(), g(), g()).normalize().addScaledVector(b.o, 0.3).normalize();
        const shell = rnd() < 0.92;
        const pos = d.clone().multiplyScalar(shell ? lr(0.86, 1.04) : lr(0.45, 0.8)).multiply(b.s).add(b.p);
        if (!shell && rnd() < 0.5) continue;
        // 藏在别的团块里面的叶子看不见，不要
        if (nb.some(j => { const o = lumps[j]; V.copy(pos).sub(o.p); return (V.x / o.s.x) ** 2 + (V.y / o.s.y) ** 2 + (V.z / o.s.z) ** 2 < 0.9; })) continue;
        const nrm = d.clone().add(V3(g() * 0.5, g() * 0.5 + 0.3, g() * 0.5)).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(ZV, nrm).multiply(new THREE.Quaternion().setFromAxisAngle(ZV, rnd() * 6.283));
        cards.push({ b, p: pos, q, sz: lr(0.34, 0.46), v: lr(-1, 1), f: rnd(), r: rnd() });
      }
    });
    leafI = new THREE.InstancedMesh(camphorLeafGeo(), leafMat, n1(cards));
    cards.forEach((c, i) => {
      M.compose(c.p, c.q, S.setScalar(c.sz)); leafI.setMatrixAt(i, M);
      // 新叶、红叶按团块成片出现，每片叶子再抖一点；亮度抖得比团块大，叶面一片亮一片暗
      leafI.setColorAt(i, tmp.C.setRGB(c.b.fresh * 0.7 + c.f * 0.3, c.b.v * 0.05 + c.v * 0.13, c.b.red * 0.7 + c.r * 0.3));
    });
    if (!cards.length){ leafI.setColorAt(0, tmp.C.setRGB(1, 0, 1)); leafI.count = 0; }
    leafI.castShadow = false; leafI.receiveShadow = true; world.add(leafI);
    // 暗芯：团块缩到 0.8，挡住叶片之间的缝，树冠里面是暗的（藏在叶片后面，用 80 面的低模就够）
    coreI = new THREE.InstancedMesh(lumpyGeo(0.4, 1), coreMat, n1(lumps));
    lumps.forEach((b, i) => { M.compose(b.p, b.q, S.copy(b.s).multiplyScalar(0.8)); coreI.setMatrixAt(i, M); });
    coreI.instanceColor = lumpI.instanceColor; coreI.count = lumps.length;
    coreI.castShadow = false; coreI.receiveShadow = true; world.add(coreI);
  }
  onLeafStyle((s) => {
    if (s === 'leaf' && !leafI && lumps.length) buildLeaves();
    lumpI.visible = s === 'lump';
    if (leafI){ leafI.visible = coreI.visible = s === 'leaf'; }
  });

  // 季节色：uniform 自己插值（不逐个改实例）
  const td = new THREE.Color(), tf = new THREE.Color(), tr = new THREE.Color();
  let first = true;
  app.onUpdate((dt) => {
    const s = SEASON_C[state.season] || SEASON_C.spring;
    const k = first ? 1 : 1 - Math.exp(-dt * 2.6);
    first = false;
    U.uDark.value.lerp(td.set(s.dark), k); U.uFresh.value.lerp(tf.set(s.fresh), k); U.uRed.value.lerp(tr.set(s.red), k);
    U.uFreshK.value += (s.freshK - U.uFreshK.value) * k; U.uRedK.value += (s.redK - U.uRedK.value) * k;
    U.uFreshA.value += (s.fa - U.uFreshA.value) * k; U.uRedCap.value += (s.rc - U.uRedCap.value) * k;
  });
  app.onApply((cur) => {
    const glow = clamp(0.26 - cur.night * 0.3, 0.03, 0.3);
    lumpMat.emissiveIntensity = glow; leafMat.emissiveIntensity = glow; coreMat.emissiveIntensity = glow * 0.6;
    U.uSnow.value = cur.snow;
    const lowSun = 1 - smoothstep(cur.dir.y, 0.48, 0.72);
    U.uTrans.value = cur.trans ?? (1 - smoothstep(cur.night, 0.35, 0.9)) * (0.45 + 0.55 * lowSun);
    U.uDay.value = 1 - smoothstep(cur.night, 0.2, 0.7);
  });
  const sunV = new THREE.Vector3();
  app.onFrame((camera) => {
    camera.updateMatrixWorld();
    if (app.sun) sunV.copy(app.sun.position).sub(app.sun.target.position);
    if (sunV.lengthSq() < 1e-6) sunV.set(0, 1, 0);
    U.uSunV.value.copy(sunV).transformDirection(camera.matrixWorldInverse);
  });
  return { blobs: lumps };
}
