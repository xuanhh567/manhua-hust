// 香樟：校园路边最常见的大树。树干下段刷白，三四根粗枝斜着撑开，树冠是一大片圆顶云团，常绿。
// 春天（3 月）新叶冒出来，树冠里夹着黄绿色；冬天朝上的一面积雪
import { THREE, C, tmp, UP, mulberry32, toon, emissiveByInstanceColor } from './ctx.js';
import { lumpyGeo } from './leaf.js';
import { SNOW, state } from './season.js';

const SEASON_C = {
  spring: { dark: '#3f6e36', fresh: '#a6bf52', freshK: 0.28 },
  summer: { dark: '#35662f', fresh: '#5c9440', freshK: 0.2 },
  autumn: { dark: '#3b6533', fresh: '#7f8f3c', freshK: 0.15 },
  winter: { dark: '#3a5c38', fresh: '#5c7350', freshK: 0.1 },
};

// trees: [{ x, y, z, h, r, seed?, lean?: [dx, dz] }]：h 树高、r 树冠半径（米）；lean 把树冠推向一侧（比如伸向路面）
export function plantCamphors(app, trees){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;
  const trunks = [], limbs = [], blobs = [];
  trees.forEach((t, ti) => {
    const rnd = mulberry32(t.seed ?? (ti * 131 + 7)), lr = (a, b) => a + (b - a) * rnd();
    const lean = t.lean || [0, 0];
    const fork = t.h * lr(0.26, 0.32);
    trunks.push({ p: new THREE.Vector3(t.x, t.y, t.z), r: t.h / 12 * 0.34, len: fork + 0.4 });
    const top = new THREE.Vector3(t.x, t.y + fork, t.z);
    const cc = new THREE.Vector3(t.x + lean[0], t.y + t.h * 0.68, t.z + lean[1]);
    const nL = 4;
    for (let i = 0; i < nL; i++){
      const a = i * 1.571 + lr(-0.4, 0.4);
      const tip = new THREE.Vector3(cc.x + Math.cos(a) * t.r * 0.55, cc.y + lr(-0.5, 1.2), cc.z + Math.sin(a) * t.r * 0.55);
      const d = tip.clone().sub(top);
      limbs.push({ p: top.clone(), dir: d.clone().normalize(), len: d.length(), r: t.h / 12 * 0.22 });
    }
    // 树冠：圆顶，底面略平；外圈的团块大一些、低一些
    const n = Math.round(14 + t.r * 3.2);
    for (let j = 0; j < n; j++){
      const a = j * 2.39996 + lr(-0.2, 0.2), u = Math.sqrt((j + 0.5) / n);
      const rr = u * t.r * 0.82, hy = Math.sqrt(Math.max(0, 1 - u * u)) * t.h * 0.22;
      const rad = lr(1.5, 2.2) * (t.r / 6) * (0.85 + 0.3 * u);
      blobs.push({ p: new THREE.Vector3(cc.x + Math.cos(a) * rr, cc.y + hy + lr(-0.4, 0.4) - u * 0.8, cc.z + Math.sin(a) * rr),
        s: new THREE.Vector3(rad, rad * 0.72, rad), rot: rnd() * 6.28, fresh: rnd(), v: lr(-1, 1) });
    }
  });

  const trunkGeo = new THREE.CylinderGeometry(0.7, 1, 1, 8); trunkGeo.translate(0, 0.5, 0);
  const trunkI = new THREE.InstancedMesh(trunkGeo, toon('#4c3f36'), Math.max(1, trunks.length));
  const bandI = new THREE.InstancedMesh(trunkGeo, toon('#f1eee6'), Math.max(1, trunks.length));
  trunks.forEach((b, i) => {
    M.compose(b.p, Q.identity(), S.set(b.r, b.len, b.r)); trunkI.setMatrixAt(i, M);
    M.compose(b.p, Q.identity(), S.set(b.r * 1.04, 1.3, b.r * 1.04)); bandI.setMatrixAt(i, M);   // 下段 1.3 m 刷白
  });
  const limbI = new THREE.InstancedMesh(trunkGeo, trunkI.material, Math.max(1, limbs.length));
  limbs.forEach((b, i) => { M.compose(b.p, Q.setFromUnitVectors(UP, b.dir), S.set(b.r, b.len, b.r)); limbI.setMatrixAt(i, M); });

  const blobMat = toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.22 });
  const snowU = { uSnow: { value: 0 }, uSnowC: { value: SNOW } };
  blobMat.onBeforeCompile = (sh) => {
    emissiveByInstanceColor(sh);
    Object.assign(sh.uniforms, snowU);
    sh.fragmentShader = 'uniform float uSnow;\nuniform vec3 uSnowC;\n' + sh.fragmentShader.replace('#include <lights_toon_fragment>', `
      float snowUp = step(0.5, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow, 1.0) * 0.85);
      #include <lights_toon_fragment>`);
  };
  blobMat.customProgramCacheKey = () => 'camphor';
  const blobI = new THREE.InstancedMesh(lumpyGeo(0.6, 2), blobMat, Math.max(1, blobs.length));
  blobs.forEach((b, i) => { M.compose(b.p, Q.setFromEuler(E.set(0, b.rot, 0)), b.s); blobI.setMatrixAt(i, M); blobI.setColorAt(i, C('#3f6e36')); });
  for (const m of [trunkI, bandI, limbI, blobI]){ m.castShadow = true; m.receiveShadow = true; world.add(m); }

  // 季节色：自己插值，变化时重写实例色
  const dark = C('#3f6e36'), fresh = C('#b2c94e'), td = new THREE.Color(), tf = new THREE.Color(), col = new THREE.Color();
  let freshK = 0.4, first = true, last = '';
  app.onUpdate((dt) => {
    const s = SEASON_C[state.season] || SEASON_C.spring;
    const k = first ? 1 : 1 - Math.exp(-dt * 2.6);
    first = false;
    dark.lerp(td.set(s.dark), k); fresh.lerp(tf.set(s.fresh), k); freshK += (s.freshK - freshK) * k;
    const key = dark.getHexString() + fresh.getHexString() + freshK.toFixed(3);
    if (key === last) return;
    last = key;
    blobs.forEach((b, i) => {
      col.copy(dark).lerp(fresh, b.fresh < freshK ? 0.75 : 0).offsetHSL(b.v * 0.015, 0, b.v * 0.04);
      blobI.setColorAt(i, col);
    });
    blobI.instanceColor.needsUpdate = true;
  });
  app.onApply((cur) => {
    blobMat.emissiveIntensity = THREE.MathUtils.clamp(0.26 - cur.night * 0.3, 0.03, 0.3);
    snowU.uSnow.value = cur.snow;
  });
  return { blobs };
}
