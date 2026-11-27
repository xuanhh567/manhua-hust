// 银杏（以及玉兰、常绿树）：树干、白漆、枝条、树冠；树冠远处是云团，镜头靠近时云团收成内芯、表面长出银杏叶
// 另含满地落叶 leafCarpet
import { THREE, C, R, rr, gauss, toon, tmp, UP, emissiveByInstanceColor } from './ctx.js';
import { ginkgoGeo, ginkgoLowGeo, lumpyGeo } from './leaf.js';
import { SNOW } from './season.js';

const EVER = C('#3f6e3c');

// 远近渐变（LOD）：按实例到镜头的距离在显卡里缩放；长焦会按比例缩短距离
const LOD_U = { uCamPos: { value: new THREE.Vector3() }, uNear: { value: 8 }, uFar: { value: 26 }, uZoom: { value: 1 } };
function lodPatch(mat, role){
  mat.onBeforeCompile = (sh) => {
    emissiveByInstanceColor(sh);
    Object.assign(sh.uniforms, LOD_U);
    sh.vertexShader = 'uniform vec3 uCamPos;\nuniform float uNear, uFar, uZoom;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 lodC = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float lodH = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
        float lodT = smoothstep(uFar, uNear, distance(lodC, uCamPos) * uZoom * (0.82 + 0.36 * lodH));
        ${role === 'leaf' ? 'transformed *= lodT;' : 'transformed *= mix(1.0, 0.62, lodT);'}
      #endif`);
  };
  mat.customProgramCacheKey = () => 'lod-' + role;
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
        limbs.push({ p: p0, q: new THREE.Quaternion().setFromUnitVectors(UP, dir), len: L, r: inward ? 1 : 0.8 });
        for (const tt of [0.42, 0.6, 0.76, 0.9, 1.02]){
          const c = p0.clone().addScaledVector(dir, L * tt).add(new THREE.Vector3(rr(-0.45, 0.45), rr(-0.25, 0.35), rr(-0.45, 0.45)));
          const rad = rr(0.5, 0.82) * (tt > 1 ? 1.1 : 1);
          blobs.push({ kind: 'ginkgo', p: c, s: new THREE.Vector3(rad, rad * 0.66, rad * rr(0.8, 1.1)), v: rr(-1, 1), rot: R() * 6, tilt: rr(-0.4, 0.4) });
        }
        for (let k = 0; k < 2; k++){
          const tp = p0.clone().addScaledVector(dir, L * rr(0.55, 0.9));
          const td = dir.clone().add(new THREE.Vector3(rr(-0.6, 0.6), rr(0.2, 0.8), rr(-0.6, 0.6))).normalize();
          const tl = rr(1.2, 2.0);
          twigs.push({ p: tp, q: new THREE.Quaternion().setFromUnitVectors(UP, td), len: tl });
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
        limbs.push({ p: new THREE.Vector3(t.x, t.y + 1.5, t.z), q: new THREE.Quaternion().setFromUnitVectors(UP, dir), len: 1.6, r: 0.5 });
      }
      for (let j = 0; j < 8; j++){
        const a = j * 2.39996, d = j === 0 ? 0 : rr(0.6, 1.1);
        const rad = rr(0.65, 0.9);
        blobs.push({ kind: 'mag', p: new THREE.Vector3(t.x + Math.cos(a) * d, t.y + t.h + 0.6 + rr(-0.3, 0.6), t.z + Math.sin(a) * d), s: new THREE.Vector3(rad, rad, rad), v: rr(-1, 1), rot: R() * 6 });
      }
    }
  });
  const branchMat = toon('#4e3b2f');
  const limbI = new THREE.InstancedMesh(limbGeo, branchMat, limbs.length);
  limbs.forEach((b, i) => { M.compose(b.p, b.q, S.set(b.r, b.len, b.r)); limbI.setMatrixAt(i, M); });
  const twigI = new THREE.InstancedMesh(twigGeo, branchMat, Math.max(1, twigs.length));
  twigs.forEach((b, i) => { M.compose(b.p, b.q, S.set(1, b.len, 1)); twigI.setMatrixAt(i, M); });
  for (const m of [trunkI, bandI, limbI, twigI]){ m.castShadow = true; m.receiveShadow = true; world.add(m); }

  // 玉兰、常绿树：普通团块
  const blobMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 });
  blobMat.onBeforeCompile = emissiveByInstanceColor;
  const others = blobs.filter(b => b.kind !== 'ginkgo');
  const otherI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), blobMat, Math.max(1, others.length));
  otherI.instanceMatrix.setUsage(THREE.DynamicDrawUsage); otherI.castShadow = true; otherI.receiveShadow = true;
  otherI.setColorAt(0, C('#ffffff')); world.add(otherI);

  // 银杏：云团 + 叶片两层
  const ZV = new THREE.Vector3(0, 0, 1);
  const lumpCards = [], leafCards = [];
  blobs.forEach((b, bi) => {
    if (b.kind !== 'ginkgo') return;
    lumpCards.push({ bi, off: new THREE.Vector3(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(b.tilt || 0, b.rot, (b.tilt || 0) * 0.7)), sz: 1, v: b.v, rel: true });
    for (let k = 0; k < 14; k++){
      const d = new THREE.Vector3(gauss(), gauss(), gauss()).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(ZV, d).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(-0.5, 0.5), rr(-0.5, 0.5), R() * 6.28)));
      leafCards.push({ bi, off: d.multiplyScalar(rr(0.78, 1.04)), q, sz: rr(0.32, 0.46), v: rr(-1, 1) });
    }
  });
  const lumpMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.3 }); lodPatch(lumpMat, 'lump');
  const leafMat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.3 }); lodPatch(leafMat, 'leaf');
  const lodSets = [];
  if (lumpCards.length){
    const lumpI = new THREE.InstancedMesh(lumpyGeo(), lumpMat, lumpCards.length);
    const leafI = new THREE.InstancedMesh(ginkgoLowGeo(), leafMat, leafCards.length);
    for (const [m, cs, cast] of [[lumpI, lumpCards, true], [leafI, leafCards, false]]){
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false;
      m.setColorAt(0, C('#ffffff')); world.add(m); lodSets.push({ mesh: m, cards: cs });
    }
  }

  app.onApply((cur, dirty) => {
    const glow = THREE.MathUtils.clamp(0.42 - cur.night * 0.5 + (cur.dir.y < 0.6 ? 0.12 : 0), 0.04, 0.55);
    blobMat.emissiveIntensity = glow; lumpMat.emissiveIntensity = glow; leafMat.emissiveIntensity = glow;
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
    const sc = Math.max(cur.cScale, 0.0001);
    for (const set of lodSets){
      set.cards.forEach((c, i) => {
        const b = blobs[c.bi];
        P.copy(c.off).multiply(b.s).multiplyScalar(sc).add(b.p);
        if (c.rel) S.copy(b.s).multiplyScalar(c.sz * sc); else S.setScalar(c.sz * sc);
        M.compose(P, c.q, S); set.mesh.setMatrixAt(i, M);
        col.copy(cur.canopy).offsetHSL(c.v * 0.012, 0, c.v * (c.rel ? 0.05 : 0.08)); set.mesh.setColorAt(i, col);
      });
      set.mesh.instanceMatrix.needsUpdate = true; set.mesh.instanceColor.needsUpdate = true;
    }
  });
  app.onFrame((camera) => {
    LOD_U.uCamPos.value.copy(camera.position);
    LOD_U.uZoom.value = THREE.MathUtils.clamp(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(17)), 0.35, 1.6);
  });
  return { trees, blobs };
}

// 满地落叶：spots 是 [{ x, y, z }]，秋天铺开，其余季节收起
export function leafCarpet(app, spots){
  const { M, Q, S, E } = tmp;
  const geo = ginkgoGeo().rotateX(-Math.PI / 2);
  const inst = new THREE.InstancedMesh(geo, toon(0xffffff, { side: THREE.DoubleSide }), spots.length);
  inst.receiveShadow = true;
  const cols = ['#f6c83a', '#efb52a', '#f9da62', '#e6a524', '#f3c640', '#ead06a'].map(C);
  const items = spots.map((p, i) => { inst.setColorAt(i, cols[i % cols.length]); return { p: new THREE.Vector3(p.x, p.y, p.z), r: R() * 6.283, s: rr(0.24, 0.4) }; });
  app.world.add(inst);
  let last = -1;
  app.onApply((cur) => {
    if (Math.abs(cur.carpet - last) < 1e-4) return;
    last = cur.carpet;
    inst.visible = cur.carpet > 0.01;
    if (!inst.visible) return;
    items.forEach((d, i) => { Q.setFromEuler(E.set(0, d.r, 0)); S.setScalar(d.s * cur.carpet); M.compose(d.p, Q, S); inst.setMatrixAt(i, M); });
    inst.instanceMatrix.needsUpdate = true;
  });
  return inst;
}
