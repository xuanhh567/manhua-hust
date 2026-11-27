// 飘落物：秋叶、春花瓣、冬雪、夏夜萤火虫。出生区域由场景提供
import { THREE, C, R, rr, toon, tmp } from './ctx.js';
import { ginkgoGeo, petalGeo } from './leaf.js';
import { SEASON, state, cur } from './season.js';

const GEO = { leaf: ginkgoGeo(), petal: petalGeo(), snow: new THREE.CircleGeometry(0.5, 7), firefly: new THREE.CircleGeometry(0.5, 7) };
const PART = {
  leaf: { size: 0.34, cols: ['#f6c83a', '#efb52a', '#f9da62', '#e6a524'] },
  petal: { size: 0.22, cols: ['#fbe3ea', '#fff7f8', '#f6c4d3'] },
  snow: { size: 0.13, cols: ['#ffffff', '#f2f6fb'] },
  firefly: { size: 0.14, cols: ['#fff3a0'] },
};

// zones: { leaf(d, fresh), petal(d, fresh), snow(d, fresh), firefly(d) }，函数给 d.p（以及萤火虫的 d.home）和 d.v 赋值
export function createParticles(app, zones, count = 520){
  const { world, camera } = app;
  const groundY = app.groundY;
  const mat = toon(0xffffff, { side: THREE.DoubleSide, emissive: 0x000000 });
  const inst = new THREE.InstancedMesh(GEO.leaf, mat, count);
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  inst.frustumCulled = false;
  world.add(inst);
  const parts = [];
  for (let i = 0; i < count; i++){ parts.push({ p: new THREE.Vector3(), v: 1, ph: R() * 6.283, spin: rr(0.6, 2.2), s: rr(0.8, 1.2), home: new THREE.Vector3() }); inst.setColorAt(i, C('#ffffff')); }
  let mode = '', amp0 = 0;
  const spawn = (d, m, fresh) => zones[m](d, fresh);

  function setMode(m){
    if (m === mode) return;
    mode = m; amp0 = 0;
    if (m === 'none') return;
    inst.geometry = GEO[m];
    const cols = PART[m].cols.map(C);
    parts.forEach((d, i) => { spawn(d, m, true); inst.setColorAt(i, cols[i % cols.length]); });
    inst.instanceColor.needsUpdate = true;
    mat.emissive.set(m === 'firefly' ? '#fff0a0' : '#000000');
    mat.emissiveIntensity = m === 'firefly' ? 1.6 : 0;
  }

  return {
    update(dt, T){
      const sp = SEASON[state.season].part;
      const m = sp === 'none' ? (state.tod === 'night' ? 'firefly' : 'none') : sp;
      setMode(m);
      inst.visible = m !== 'none';
      if (m === 'none') return;
      amp0 = Math.min(1, amp0 + dt * 0.8);
      const P = PART[m];
      const amp = m === 'firefly' ? amp0 * Math.min(1, cur.night * 1.4) : amp0;
      const { M, Q, S, E } = tmp;
      for (let i = 0; i < count; i++){
        const d = parts[i];
        if (m === 'firefly'){
          d.p.set(d.home.x + Math.sin(T * 0.5 + d.ph) * 0.9, d.home.y + Math.sin(T * 0.8 + d.ph * 2) * 0.4, d.home.z + Math.cos(T * 0.45 + d.ph) * 0.9);
          const blink = 0.55 + 0.45 * Math.sin(T * 2.2 + d.ph * 3);
          S.setScalar(P.size * d.s * amp * blink);
          Q.copy(camera.quaternion);
        } else {
          const sway = m === 'snow' ? 0.35 : 0.7;
          d.p.y -= d.v * dt;
          d.p.x += Math.sin(T * 1.2 + d.ph) * sway * dt;
          d.p.z += Math.cos(T * 0.8 + d.ph) * sway * 0.5 * dt;
          if (d.p.y < groundY + 0.05) spawn(d, m, false);
          Q.setFromEuler(E.set(T * d.spin + d.ph, T * d.spin * 0.7, d.ph));
          S.setScalar(P.size * d.s * amp);
        }
        M.compose(d.p, Q, S); inst.setMatrixAt(i, M);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
  };
}
