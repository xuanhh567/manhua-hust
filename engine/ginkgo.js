// 银杏（以及玉兰、常绿树）：树干、白漆、枝条、树冠；树冠远处是云团，镜头靠近时云团收成内芯、表面长出银杏叶
// 另含满地落叶 leafCarpet
import { THREE, C, R, rr, toon, tmp, UP, mulberry32, emissiveByInstanceColor } from './ctx.js';
import { ginkgoGeo, ginkgoLowGeo, lumpyGeo } from './leaf.js';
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

// trees: [{ kind: 'ginkgo' | 'mag' | 'ever', side, x, y, z, h, tilt }]，side 是树在巷子哪一侧（-1/1），枝条多数伸向另一侧
export function plantTrees(app, trees){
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
      for (let j = 0; j < 11; j++){
        const a = j * 2.39996, d = j === 0 ? 0 : rr(0.8, 1.9);
        const rad = rr(1.1, 1.6);
        blobs.push({ kind: 'ever', p: new THREE.Vector3(t.x + Math.cos(a) * d, t.y + t.h + 0.8 + rr(-0.6, 1.6), t.z + Math.sin(a) * d), s: new THREE.Vector3(rad, rad * 0.85, rad), v: rr(-1, 1), rot: R() * 6 });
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

// 满地落叶：spots 是 [{ x, y, z, tilt?, r?, s? }]，秋天铺开，其余季节收起
// tilt（弧度，可选）：叶片按随机方向翘起最多这么多，用来在贴地机位前堆翘边的落叶；也可以给 [绕 x, 绕 z] 两个角
// r（可选）是朝向，s（可选）是大小；不给就随机
// opts.depthWrite：默认 false，平贴路面的落叶不写深度，不进描边，不会被画成深色短划（深度测试照常，仍会被人和车挡住）；
//   这时叶子之间没有深度遮挡，按实例顺序先后画，所以按 z 从小到大排好（镜头都朝 -z 看，相当于从远到近）
//   翘边叶堆要传 true：叶子比镜头还高时会盖住后面的物体，必须写深度，否则后面物体的墨线会透到叶子上
// opts.fine：用带叶柄的细轮廓叶形（49 面）；默认用 11 面的低模，满地几千片时省很多
export function leafCarpet(app, spots, { depthWrite = false, fine = false } = {}){
  const { M, Q, P, S, E } = tmp;
  if (!depthWrite) spots = [...spots].sort((a, b) => a.z - b.z);
  const geo = (fine ? ginkgoGeo() : ginkgoLowGeo()).rotateX(-Math.PI / 2);
  const inst = new THREE.InstancedMesh(geo, toon(0xffffff, { side: THREE.DoubleSide }), spots.length);
  inst.receiveShadow = true;
  if (!depthWrite){ inst.material.depthWrite = false; inst.renderOrder = 1; }
  const cols = ['#f6c83a', '#efb52a', '#f9da62', '#e6a524', '#f3c640', '#ead06a'].map(C);
  const tr = mulberry32(5150);
  const yaw = new THREE.Quaternion();
  const items = spots.map((p, i) => {
    inst.setColorAt(i, cols[i % cols.length]);
    const r = R() * 6.283, s = rr(0.24, 0.4);       // 照旧消耗全局随机数，保持其他布局不变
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
