// 银杏（以及玉兰、常绿树）：树干、白漆、枝条、树冠；树冠远处是云团，镜头靠近时云团收成内芯、表面长出银杏叶
// 另含满地落叶：立体叶片 leafCarpet、贴在地面材质上的落叶层 addLeafLitter
import { THREE, C, R, rr, toon, tmp, UP, mulberry32, emissiveByInstanceColor } from './ctx.js';
import { ginkgoGeo, ginkgoLowGeo, lumpyGeo, leafPoints } from './leaf.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SNOW } from './season.js';

const EVER = C('#3f6e3c');
const { clamp, smoothstep } = THREE.MathUtils;

// 树冠专用的随机数：和全局 R 分开，调叶片和天窗时不会挪动场景里其他东西的位置
const rnd = mulberry32(20261128);
const lr = (a, b) => a + (b - a) * rnd();
const lgauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// 树冠的共享 uniform
// 远近渐变（LOD）：按实例到镜头的距离在显卡里缩放；长焦会按比例缩短距离
// 逆光透光：uSunV 是视空间里指向太阳的方向，uTrans 是透光强度（夜里 0，黄昏最强）
const CAN_U = {
  uCamPos: { value: new THREE.Vector3() }, uNear: { value: 10 }, uFar: { value: 28 }, uZoom: { value: 1 },
  uSunV: { value: new THREE.Vector3(0, 0, -1) }, uTrans: { value: 0 },
};
// 两档硬分的透光：视线和太阳方向夹角小于约 57° 一档，小于约 32° 再一档；背光那一面（叶子透光的一面）更亮
// role：lump 是云团（近处收成内芯，变暗、略偏橙），leaf 是叶片（近处长出来，远处收成 0）
function canopyPatch(mat, role){
  const transK = role === 'leaf' ? '1.0' : '0.75';
  mat.onBeforeCompile = (sh) => {
    emissiveByInstanceColor(sh);
    Object.assign(sh.uniforms, CAN_U);
    sh.vertexShader = 'uniform vec3 uCamPos;\nuniform float uNear, uFar, uZoom;\nvarying float vLod;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vLod = 0.0;
      #ifdef USE_INSTANCING
        vec3 lodC = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float lodH = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
        float lodT = 1.0 - smoothstep(uNear, uFar, distance(lodC, uCamPos) * uZoom * (0.82 + 0.36 * lodH));
        vLod = lodT;
        ${role === 'leaf'
          // 叶片在一段较窄的距离里长出来，不留一大段米粒大小的叶子（远看会变成墨线噪点）
          ? 'transformed *= smoothstep(0.0, 0.4, lodT);'
          : 'transformed *= mix(1.0, 0.62, lodT);'}
      #endif`);
    sh.fragmentShader = 'uniform vec3 uSunV;\nuniform float uTrans;\nvarying float vLod;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      ${role === 'leaf' ? '' : `vec3 lodTint = mix(vec3(1.0), vec3(0.86, 0.78, 0.68), vLod);
      diffuseColor.rgb *= lodTint; totalEmissiveRadiance *= lodTint;`}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float tBack = dot(normalize(-vViewPosition), uSunV);
      float tAway = 1.0 - step(0.0, dot(normal, uSunV));
      totalEmissiveRadiance += diffuseColor.rgb * uTrans * ${transK} * (step(0.55, tBack) + step(0.85, tBack)) * 0.22 * (0.35 + 0.65 * tAway);`);
  };
  mat.customProgramCacheKey = () => 'canopy-' + role;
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
  const g = new THREE.CylinderGeometry(rTop, rBot, 1, seg, 1); g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++){
    const y = p.getY(i), rad = rBot + (rTop - rBot) * y;
    p.setXYZ(i, p.getX(i) * 0.92, y, p.getZ(i) * 0.65 + rad * 0.55);
  }
  g.computeVertexNormals(); return g;
}

// trees: [{ kind: 'ginkgo' | 'mag' | 'ever', side, x, y, z, h, tilt, crown? }]，side 是树在巷子哪一侧（-1/1），枝条多数伸向另一侧
//   crown：常绿树树冠的缩放（团块离树干的距离、团块半径、树冠离树顶的高度一起乘），缺省 1（冠幅约 3.5 m）
// opts（都可选，不传时和原来完全一样，随机数的消耗也不变）：
//   clampX：数字 c 表示树冠限制在 |x| ≤ c 以内，或 [xmin, xmax]。团块（连同叶片）外沿超出时把团块沿 x 往里收，
//     离边界 clampSoft 米（缺省 0.5）以内开始软收（单调、不会叠成一个平面），枝条和小枝的末端也按同样的规则收回；只改位置，不调用随机数
//   fit(p, r, t)：每个团块再调一次，p 是团块中心（THREE.Vector3，可以直接改），r 是团块含叶片的外沿半径，t 是所属的树。
//     比如只在某段高度、某段 z 里避开阳台：(p, r) => { if (p.y > 9 && p.z > 60) p.x = Math.min(p.x, 6.3 - r); }
//   everRefH：给了以后，没写 crown 的常绿树按 h / everRefH 缩放树冠（矮的树冠小）
export function plantTrees(app, trees, { clampX = null, clampSoft = 0.5, fit = null, everRefH = 0 } = {}){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;
  const trunkGeo = new THREE.CylinderGeometry(0.13, 0.26, 1, 8); trunkGeo.translate(0, 0.5, 0);
  const bandGeo = new THREE.CylinderGeometry(0.255, 0.275, 1, 8); bandGeo.translate(0, 0.5, 0);
  const limbGeo = new THREE.CylinderGeometry(0.045, 0.12, 1, 6); limbGeo.translate(0, 0.5, 0);
  const twigGeo = new THREE.CylinderGeometry(0.018, 0.05, 1, 4); twigGeo.translate(0, 0.5, 0);

  const trunkI = new THREE.InstancedMesh(trunkGeo, toon('#5a4436'), trees.length);
  const bandI = new THREE.InstancedMesh(bandGeo, toon('#f3f0e8'), Math.max(1, trees.filter(t => t.kind === 'ginkgo').length));
  const limbs = [], twigs = [], blobs = [];
  let bi = 0;
  const axisAt = (t, y) => new THREE.Vector3(t.x - Math.sin(t.tilt) * y, t.y + Math.cos(t.tilt) * y, t.z);
  trees.forEach((t, i) => {
    const b0 = blobs.length;
    const r = t.kind === 'ginkgo' ? 1 : t.kind === 'ever' ? 0.8 : 0.55;
    Q.setFromEuler(E.set(0, 0, t.tilt));
    M.compose(P.set(t.x, t.y, t.z), Q, S.set(r, t.h, r)); trunkI.setMatrixAt(i, M);
    if (t.kind === 'ginkgo'){ M.compose(P.set(t.x, t.y, t.z), Q, S.set(1, 1.5, 1)); bandI.setMatrixAt(bi++, M); }
    if (t.kind === 'ginkgo'){
      const nL = 7;
      for (let j = 0; j < nL; j++){
        const inward = j % 5 !== 2 && j % 5 !== 4;          // 约 6 成枝条伸向巷子中间
        const phi = rr(-1.1, 1.1);
        const hx = inward ? -t.side * Math.cos(phi) : t.side * Math.cos(phi) * 0.8;
        const up = inward ? rr(0.6, 1.15) : rr(1.0, 1.7);
        const dir = new THREE.Vector3(hx, up, Math.sin(phi)).normalize();
        const y0 = 5.2 + (j / (nL - 1)) * (t.h - 7.0) + rr(-0.4, 0.4);
        const L = inward ? rr(4.2, 6.0) : rr(2.6, 3.8);
        const p0 = axisAt(t, y0);
        limbs.push({ p: p0, q: new THREE.Quaternion().setFromUnitVectors(UP, dir), dir, len: L, r: inward ? 1 : 0.8 });
        for (const tt of [0.42, 0.6, 0.76, 0.9, 1.02]){
          const c = p0.clone().addScaledVector(dir, L * tt).add(new THREE.Vector3(rr(-0.45, 0.45), rr(-0.25, 0.35), rr(-0.45, 0.45)));
          const rad = rr(0.5, 0.82) * (tt > 1 ? 1.1 : 1);
          blobs.push({ kind: 'ginkgo', p: c, s: new THREE.Vector3(rad, rad * 0.66, rad * rr(0.8, 1.1)), v: rr(-1, 1), rot: R() * 6, tilt: rr(-0.4, 0.4) });
        }
        for (let k = 0; k < 2; k++){
          const tp = p0.clone().addScaledVector(dir, L * rr(0.55, 0.9));
          const td = dir.clone().add(new THREE.Vector3(rr(-0.6, 0.6), rr(0.2, 0.8), rr(-0.6, 0.6))).normalize();
          const tl = rr(1.2, 2.0);
          twigs.push({ p: tp, q: new THREE.Quaternion().setFromUnitVectors(UP, td), dir: td, len: tl });
          const tip = tp.clone().addScaledVector(td, tl);
          const rad = rr(0.42, 0.62);
          blobs.push({ kind: 'ginkgo', p: tip, s: new THREE.Vector3(rad, rad * 0.7, rad), v: rr(-1, 1), rot: R() * 6, tilt: rr(-0.4, 0.4) });
        }
      }
      for (let k = 0; k < 2; k++){
        const c = axisAt(t, t.h - 0.4 + k * 0.9).add(new THREE.Vector3(rr(-0.5, 0.5), 0, rr(-0.5, 0.5)));
        const rad = rr(0.6, 0.85);
        blobs.push({ kind: 'ginkgo', p: c, s: new THREE.Vector3(rad, rad * 0.8, rad), v: rr(-1, 1), rot: R() * 6 });
      }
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
        limbs.push({ p: new THREE.Vector3(t.x, t.y + 1.5, t.z), q: new THREE.Quaternion().setFromUnitVectors(UP, dir), dir, len: 1.6, r: 0.5 });
      }
      for (let j = 0; j < 8; j++){
        const a = j * 2.39996, d = j === 0 ? 0 : rr(0.6, 1.1);
        const rad = rr(0.65, 0.9);
        blobs.push({ kind: 'mag', p: new THREE.Vector3(t.x + Math.cos(a) * d, t.y + t.h + 0.6 + rr(-0.3, 0.6), t.z + Math.sin(a) * d), s: new THREE.Vector3(rad, rad, rad), v: rr(-1, 1), rot: R() * 6 });
      }
    }
    for (let k = b0; k < blobs.length; k++) blobs[k].ti = i;
  });

  // 外侧限制：软收。点 x（含外沿半径 r）离边界不到 SOFT 时开始往里收，最远收到正好贴着边界
  const [cx0, cx1] = clampX == null ? [-Infinity, Infinity] : Array.isArray(clampX) ? clampX : [-clampX, clampX];
  const SOFT = Math.max(0.01, clampSoft);
  const softHi = (e) => e <= cx1 - SOFT ? e : cx1 - SOFT * Math.exp(-(e - (cx1 - SOFT)) / SOFT);
  const softLo = (e) => e >= cx0 + SOFT ? e : cx0 + SOFT * Math.exp((e - (cx0 + SOFT)) / SOFT);
  const fitX = (x, r) => { let y = softHi(x + r) - r; y = softLo(y - r) + r; return y; };
  if (clampX != null){
    // 枝条、小枝：起点在树干或枝条上，末端收回来，长度和方向跟着变
    for (const b of [...limbs, ...twigs]){
      const r0 = b.p.x, r1 = fitX(r0, 0.08);
      const end = b.p.clone().addScaledVector(b.dir, b.len);
      const e1 = fitX(end.x, 0.08);
      if (r1 === r0 && e1 === end.x) continue;
      b.p.x = r1; end.x = e1;
      const d = end.sub(b.p); b.len = d.length(); b.dir = d.divideScalar(b.len);
      b.q = new THREE.Quaternion().setFromUnitVectors(UP, b.dir);
    }
  }
  const branchMat = toon('#4e3b2f'); snowPatch(branchMat);
  const limbI = new THREE.InstancedMesh(limbGeo, branchMat, limbs.length);
  limbs.forEach((b, i) => { M.compose(b.p, b.q, S.set(b.r, b.len, b.r)); limbI.setMatrixAt(i, M); });
  const twigI = new THREE.InstancedMesh(twigGeo, branchMat, Math.max(1, twigs.length));
  twigs.forEach((b, i) => { M.compose(b.p, b.q, S.set(1, b.len, 1)); twigI.setMatrixAt(i, M); });
  for (const m of [trunkI, bandI, limbI, twigI]){ m.castShadow = true; m.receiveShadow = true; world.add(m); }

  // 枝条上沿的积雪条：冬天按 cur.snow 从枝条里长出来，接近竖直的枝条不积雪
  const snowMat = toon(SNOW, { emissive: 0x8090a8, emissiveIntensity: 0.12 });
  const snowSets = [];
  for (const [list, geo, rs] of [[limbs, snowRidgeGeo(0.045, 0.12), (b) => b.r], [twigs, snowRidgeGeo(0.018, 0.05, 6), () => 1]]){
    const frames = [];
    for (const b of list){
      const zA = UP.clone().addScaledVector(b.dir, -b.dir.y);
      if (zA.length() < 0.3) continue;                    // 和竖直夹角小于约 17°，雪挂不住
      zA.normalize();
      const xA = new THREE.Vector3().crossVectors(b.dir, zA);
      frames.push({ p: b.p, x: xA, y: b.dir, z: zA, len: b.len, r: rs(b) });
    }
    if (!frames.length) continue;
    const m = new THREE.InstancedMesh(geo, snowMat, frames.length);
    m.castShadow = false; m.receiveShadow = true; m.visible = false; world.add(m);
    snowSets.push({ mesh: m, frames });
  }
  let lastSnow = -1;

  // 玉兰、常绿树：普通团块
  const blobMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 });
  blobMat.onBeforeCompile = emissiveByInstanceColor;
  const others = blobs.filter(b => b.kind !== 'ginkgo');
  const otherI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), blobMat, Math.max(1, others.length));
  otherI.instanceMatrix.setUsage(THREE.DynamicDrawUsage); otherI.castShadow = true; otherI.receiveShadow = true;
  otherI.setColorAt(0, C('#ffffff')); world.add(otherI);

  // 银杏：开天窗。每棵去掉约 25% 的团块，优先去靠近树干、树冠下缘、朝巷子外侧的；树冠上部和朝巷子中线的一侧保持密
  // 同时给每簇记下「朝外」方向（叶片多长在这一侧）和色相
  const CUT = 0.25;
  trees.forEach((t, i) => {
    if (t.kind !== 'ginkgo') return;
    const own = blobs.filter(b => b.ti === i);
    for (const b of own){
      const y = b.p.y - t.y;
      const dx = b.p.x - (t.x - Math.sin(t.tilt) * y), dz = b.p.z - t.z, hd = Math.hypot(dx, dz);
      const near = 1 - clamp(hd / 3, 0, 1);
      const low = 1 - clamp((y / t.h - 0.5) / 0.45, 0, 1);
      const out = hd > 0.3 ? (1 + dx * t.side / hd) / 2 : 0.5;     // 1 是朝巷子外侧，0 是朝中线
      b.cutScore = 0.8 * near + 1.2 * low + 0.6 * out + 0.5 * rnd();
      const k = Math.min(hd, 1) / Math.max(hd, 1e-3);
      b.o = new THREE.Vector3(dx * k, 0.7, dz * k).normalize();
      // 色相偏移是在线性色彩空间里算的：加上基色的 +0.006，屏幕上约从 45° 的金黄到 55° 的柠檬黄，+0.09 约 65° 的黄绿
      b.hue = rnd() < 0.1 ? lr(0.05, 0.065) : lr(0, 0.035);        // 金黄到柠檬黄，约一成带点黄绿
    }
    own.sort((a, b) => b.cutScore - a.cutScore);
    for (let k = 0; k < Math.round(own.length * CUT); k++) own[k].cut = true;
  });

  // 外侧限制：开天窗按原来的位置算完以后再收团块（哪些团块被去掉不变，只是挪位置）
  if (clampX != null || fit){
    for (const b of blobs){
      // 外沿半径：银杏云团起伏约 +12%、夏天放大到 1.06 倍，外面还贴一层叶片（约 0.27 m）；玉兰、常绿树是普通二十面体
      const r = b.kind === 'ginkgo' ? Math.max(b.s.x, b.s.z) * 1.2 + 0.27 : Math.max(b.s.x, b.s.z) * 1.06;
      if (clampX != null) b.p.x = fitX(b.p.x, r);
      if (fit) fit(b.p, r, trees[b.ti]);
    }
  }

  // 银杏：云团 + 叶片两层
  const ZV = new THREE.Vector3(0, 0, 1);
  const LEAVES = 14;
  const lumpCards = [], leafCards = [];
  let nGinkgo = 0;
  blobs.forEach((b, bi) => {
    if (b.kind !== 'ginkgo') return;
    nGinkgo++;
    if (b.cut) return;
    lumpCards.push({ bi, off: new THREE.Vector3(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(b.tilt || 0, b.rot, (b.tilt || 0) * 0.7)), sz: 1, v: b.v, rel: true });
    for (let k = 0; k < LEAVES; k++){
      // 叶片偏向朝外、朝上的一侧（贴树干那一面看不见，不浪费叶片）
      const d = new THREE.Vector3(lgauss(), lgauss(), lgauss()).normalize().addScaledVector(b.o, 0.85).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(ZV, d).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(lr(-0.5, 0.5), lr(-0.5, 0.5), rnd() * 6.28)));
      leafCards.push({ bi, off: d.multiplyScalar(lr(0.8, 1.05)), q, sz: lr(0.3, 0.44), v: lr(-1, 1) });
    }
  });
  // 原来叶片用的是全局 R（每簇 14 片 × 12 次），这里照样消耗掉，后面布局（车、落叶）的随机位置保持不变
  for (let k = 0; k < nGinkgo * 168; k++) R();

  // 树冠三角形预算：二十面体 detail 2（180 面）× 约 1380 团，含阴影 pass 约 50 万；叶片约 11 面 × 1.9 万片、不投影，约 21 万
  const lumpMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }); canopyPatch(lumpMat, 'lump');
  const leafMat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }); canopyPatch(leafMat, 'leaf');
  const lodSets = [];
  const canopyMeshes = {};
  if (lumpCards.length){
    const lumpI = new THREE.InstancedMesh(lumpyGeo(0.5, 2), lumpMat, lumpCards.length);
    const leafI = new THREE.InstancedMesh(ginkgoLowGeo(), leafMat, leafCards.length);
    for (const [m, cs] of [[lumpI, lumpCards], [leafI, leafCards]]){
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false;
      m.setColorAt(0, C('#ffffff')); world.add(m); lodSets.push({ mesh: m, cards: cs });
    }
    // 阴影代理：和云团共用实例矩阵，只用 80 面的二十面体进阴影 pass；主 pass 里不写颜色也不写深度
    // （云团本身 180 面，再画一遍阴影太贵）
    let proxyGeo = new THREE.IcosahedronGeometry(1, 1); proxyGeo.deleteAttribute('normal'); proxyGeo.deleteAttribute('uv');
    proxyGeo = mergeVertices(proxyGeo); proxyGeo.computeVertexNormals();
    const proxy = new THREE.InstancedMesh(proxyGeo, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), lumpCards.length);
    proxy.instanceMatrix = lumpI.instanceMatrix;
    proxy.castShadow = true; proxy.receiveShadow = false; proxy.frustumCulled = false;
    world.add(proxy);
    canopyMeshes.lump = lumpI; canopyMeshes.leaf = leafI; canopyMeshes.proxy = proxy;
  }
  // 叶片的包围盒（满冠时），全景离得远时整批叶片不画
  const leafBox = new THREE.Box3();
  for (const c of leafCards) leafBox.expandByPoint(blobs[c.bi].p);
  leafBox.expandByScalar(2.5);
  let canopyOn = true;

  const base = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 };
  app.onApply((cur, dirty) => {
    // 有叶子时枝条藏在树冠里，不必投影；冬天光秃秃的枝条才投影
    limbI.castShadow = twigI.castShadow = cur.cScale < 0.3;
    const glow = clamp(0.42 - cur.night * 0.5 + (cur.dir.y < 0.6 ? 0.12 : 0), 0.04, 0.55);
    blobMat.emissiveIntensity = glow;
    // 银杏树冠的底光压低一点，把亮部留给逆光透光
    const glowC = clamp(0.34 - cur.night * 0.4 + (cur.dir.y < 0.6 ? 0.06 : 0), 0.04, 0.4);
    lumpMat.emissiveIntensity = glowC; leafMat.emissiveIntensity = glowC;
    // 透光强度：太阳越低越强（黄昏 1，白天约 0.45），夜里为 0；以后 season.js 若给出 cur.trans 就直接用
    const lowSun = 1 - smoothstep(cur.dir.y, 0.48, 0.72);
    CAN_U.uTrans.value = cur.trans ?? (1 - smoothstep(cur.night, 0.35, 0.9)) * (0.45 + 0.55 * lowSun);
    SNOW_U.uSnow.value = cur.snow;
    if (!dirty) return;
    const col = tmp.C;
    others.forEach((b, i) => {
      const sc = b.kind === 'mag' ? cur.mScale : 1;
      S.copy(b.s).multiplyScalar(Math.max(sc, 0.0001));
      Q.setFromEuler(E.set(b.tilt || 0, b.rot, (b.tilt || 0) * 0.7));
      M.compose(b.p, Q, S); otherI.setMatrixAt(i, M);
      if (b.kind === 'ever') col.copy(EVER).lerp(SNOW, cur.snow * 0.35).offsetHSL(b.v * 0.02, 0, b.v * 0.04);
      else col.copy(cur.mag).offsetHSL(b.v * 0.01, 0, b.v * 0.06);
      otherI.setColorAt(i, col);
    });
    otherI.instanceMatrix.needsUpdate = true; otherI.instanceColor.needsUpdate = true;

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
    const sc = Math.max(cur.cScale, 0.0001);
    // 冬天树冠缩到 0：整批不画（主 pass 和阴影 pass 都省掉）
    canopyOn = cur.cScale > 0.002;
    if (canopyMeshes.lump){ canopyMeshes.lump.visible = canopyMeshes.proxy.visible = canopyOn; }
    if (!canopyOn) return;
    for (const set of lodSets){
      set.cards.forEach((c, i) => {
        const b = blobs[c.bi];
        P.copy(c.off).multiply(b.s).multiplyScalar(sc).add(b.p);
        if (c.rel) S.copy(b.s).multiplyScalar(c.sz * sc); else S.setScalar(c.sz * sc);
        M.compose(P, c.q, S); set.mesh.setMatrixAt(i, M);
        const hue = gold * b.hue + (1 - gold) * b.v * 0.012;
        if (c.rel) col.copy(base).offsetHSL(hue, 0, b.v * 0.04);
        else col.copy(base).offsetHSL(hue + c.v * 0.004, 0, c.v * 0.07);
        set.mesh.setColorAt(i, col);
      });
      set.mesh.instanceMatrix.needsUpdate = true; set.mesh.instanceColor.needsUpdate = true;
    }
  });
  const sunV = new THREE.Vector3();
  app.onFrame((camera) => {
    CAN_U.uCamPos.value.copy(camera.position);
    CAN_U.uZoom.value = clamp(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(17)), 0.35, 1.6);
    // 叶片只在镜头够近时才长出来；全景离所有叶片都远，整批跳过（省掉约 25 万顶点的顶点着色器）
    if (canopyMeshes.leaf) canopyMeshes.leaf.visible = canopyOn && leafBox.distanceToPoint(camera.position) * CAN_U.uZoom.value * 0.82 < CAN_U.uFar.value;
    // 太阳方向转到视空间（镜头刚被 nav 挪过，先更新矩阵）
    camera.updateMatrixWorld();
    if (app.sun) sunV.copy(app.sun.position).sub(app.sun.target.position);
    if (sunV.lengthSq() < 1e-6) sunV.set(0, 1, 0);
    CAN_U.uSunV.value.copy(sunV).transformDirection(camera.matrixWorldInverse);
  });
  return { trees, blobs: blobs.filter(b => !b.cut) };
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
