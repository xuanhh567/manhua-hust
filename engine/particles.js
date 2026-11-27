// 飘落物：秋叶、春花瓣、冬雪、夏夜萤火虫。出生区域由场景提供
// 飘落物走透明队列、不写深度：仍然会被树和楼挡住，但不进深度图，后处理不会把它们描成黑点
// 萤火虫单独一个加色混合的光点实例网格
import { THREE, C, R, rr, toon, tmp, emissiveByInstanceColor, glowTex } from './ctx.js';
import { ginkgoGeo, petalGeo } from './leaf.js';
import { SEASON, state, cur } from './season.js';

const GEO = { leaf: ginkgoGeo(), petal: petalGeo(), snow: new THREE.CircleGeometry(0.5, 7) };
// glow：按实例色自发光的强度，逆光下也是亮的
const PART = {
  leaf: { size: 0.40, glow: 0.3, cols: ['#f6c83a', '#efb52a', '#f9da62', '#e6a524'] },
  petal: { size: 0.30, glow: 0.45, cols: ['#fbe3ea', '#fff7f8', '#f6c4d3'] },
  snow: { size: 0.22, glow: 0.6, cols: ['#ffffff', '#f2f6fb'] },
};
const FF_N = 160;   // 萤火虫个数

// zones: { leaf(d, fresh), petal(d, fresh), snow(d, fresh), firefly(d) }，函数给 d.p（以及萤火虫的 d.home）和 d.v 赋值
export function createParticles(app, zones, count = 520){
  const { world, camera } = app;
  const groundY = app.groundY;
  const mat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.35, transparent: true, depthWrite: false, forceSinglePass: true });
  mat.onBeforeCompile = emissiveByInstanceColor;
  mat.customProgramCacheKey = () => 'part-emissive';
  const inst = new THREE.InstancedMesh(GEO.leaf, mat, count);
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  inst.frustumCulled = false;
  inst.renderOrder = 2;   // 透明物体按原点排序，粒子原点都在世界原点，靠 renderOrder 定先后
  world.add(inst);
  const parts = [];
  for (let i = 0; i < count; i++){ parts.push({ p: new THREE.Vector3(), v: 1, ph: R() * 6.283, spin: rr(0.6, 2.2), s: rr(0.8, 1.2), home: new THREE.Vector3() }); inst.setColorAt(i, C('#ffffff')); }

  // 萤火虫：面向镜头的径向渐变光点，加色混合，颜色越暗越淡；不受雾影响，夜里远处也看得见
  const nFF = Math.min(FF_N, count);
  const ffMat = new THREE.MeshBasicMaterial({ map: glowTex(), color: '#fff3a0', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  const ffI = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), ffMat, nFF);
  ffI.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ffI.frustumCulled = false; ffI.renderOrder = 3; ffI.visible = false;
  for (let i = 0; i < nFF; i++) ffI.setColorAt(i, C('#000000'));
  world.add(ffI);

  let mode = '', amp0 = 0;
  const spawn = (d, m, fresh) => zones[m](d, fresh);

  function setMode(m){
    if (m === mode) return;
    mode = m; amp0 = 0;
    inst.visible = m !== 'none' && m !== 'firefly';
    ffI.visible = m === 'firefly';
    if (m === 'none') return;
    if (m === 'firefly'){ for (let i = 0; i < nFF; i++) spawn(parts[i], m, true); return; }
    inst.geometry = GEO[m];
    const cols = PART[m].cols.map(C);
    parts.forEach((d, i) => { spawn(d, m, true); inst.setColorAt(i, cols[i % cols.length]); });
    inst.instanceColor.needsUpdate = true;
  }

  return {
    update(dt, T){
      const sp = SEASON[state.season].part;
      const m = sp === 'none' ? (state.tod === 'night' ? 'firefly' : 'none') : sp;
      setMode(m);
      if (m === 'none') return;
      amp0 = Math.min(1, amp0 + dt * 0.8);
      const { M, Q, S, E, C: col } = tmp;
      if (m === 'firefly'){
        const amp = amp0 * Math.min(1, cur.night * 1.4);
        Q.copy(camera.quaternion);
        for (let i = 0; i < nFF; i++){
          const d = parts[i];
          d.p.set(d.home.x + Math.sin(T * 0.5 + d.ph) * 0.9, d.home.y + Math.sin(T * 0.8 + d.ph * 2) * 0.4, d.home.z + Math.cos(T * 0.45 + d.ph) * 0.9);
          const blink = 0.55 + 0.45 * Math.sin(T * 2.2 + d.ph * 3);
          // 远处放大一点，保证至少几个像素；亮度走实例色
          S.setScalar(0.3 * d.s * THREE.MathUtils.clamp(camera.position.distanceTo(d.p) / 40, 1, 2.5));
          M.compose(d.p, Q, S); ffI.setMatrixAt(i, M);
          ffI.setColorAt(i, col.setScalar(amp * blink));
        }
        ffI.instanceMatrix.needsUpdate = true; ffI.instanceColor.needsUpdate = true;
        return;
      }
      const P = PART[m];
      mat.emissiveIntensity = P.glow * (1 - 0.5 * cur.night);   // 夜里自发光减半，免得落叶像在发光
      for (let i = 0; i < count; i++){
        const d = parts[i];
        const sway = m === 'snow' ? 0.35 : 0.7;
        d.p.y -= d.v * dt;
        d.p.x += Math.sin(T * 1.2 + d.ph) * sway * dt;
        d.p.z += Math.cos(T * 0.8 + d.ph) * sway * 0.5 * dt;
        if (d.p.y < groundY + 0.05) spawn(d, m, false);
        Q.setFromEuler(E.set(T * d.spin + d.ph, T * d.spin * 0.7, d.ph));
        S.setScalar(P.size * d.s * amp0);
        M.compose(d.p, Q, S); inst.setMatrixAt(i, M);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
  };
}
