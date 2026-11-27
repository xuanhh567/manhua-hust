// 飘落物：秋叶、春花瓣、冬雪、夏夜萤火虫。出生区域由场景提供
// 飘落物走透明队列、不写深度：仍然会被树和楼挡住，但不进深度图，后处理不会把它们描成黑点
// 萤火虫单独一个加色混合的光点实例网格
// 落地：默认落到 groundY 就重生；场景用 app.addSurface 登记过的特殊地表（水面、汀步、台阶）按它的高度算，
//   落在水面（walk: false）上的叶子、花瓣贴着水面漂几秒再淡出，雪碰到水面很快化掉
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
  for (let i = 0; i < count; i++){ parts.push({ p: new THREE.Vector3(), v: 1, ph: R() * 6.283, spin: rr(0.6, 2.2), s: rr(0.8, 1.2), home: new THREE.Vector3(), fl: 0, fl0: 0 }); inst.setColorAt(i, C('#ffffff')); }

  // 萤火虫：面向镜头的径向渐变光点，加色混合，颜色越暗越淡；不受雾影响，夜里远处也看得见
  const nFF = Math.min(FF_N, count);
  const ffMat = new THREE.MeshBasicMaterial({ map: glowTex(), color: '#fff3a0', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  const ffI = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), ffMat, nFF);
  ffI.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ffI.frustumCulled = false; ffI.renderOrder = 3; ffI.visible = false;
  for (let i = 0; i < nFF; i++) ffI.setColorAt(i, C('#000000'));
  world.add(ffI);

  let mode = '', amp0 = 0;
  const spawn = (d, m, fresh) => { d.fl = 0; zones[m](d, fresh); };

  // 落点高度：只在粒子降到「所有地表里最高的那个」附近时才查，结果按 0.25 m 的格子缓存：
  // 新格子查四角和中心共 5 次 surfaceAt，都落在同一个地表上就记下来，以后这一格不再做多边形测试；
  // 跨地表边界的格子（岸线）记成 MIXED，落在里面的粒子按自己的位置精确查一次
  // （地表在 build 里登记完就不再变；登记数变了就清缓存）
  const CELL = 0.25;
  const cells = new Map();
  let nSurf = -1, topY = groundY;
  const GROUND = { y: groundY, water: false }, MIXED = {};
  const pf = new WeakMap();
  const floorOf = (s) => { if (!s) return GROUND; let f = pf.get(s); if (!f) pf.set(s, f = { y: s.y ?? groundY, water: s.walk === false }); return f; };
  function floorAt(x, z){
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    const k = ix * 1048576 + iz;
    let f = cells.get(k);
    if (f === undefined){
      const x0 = ix * CELL, z0 = iz * CELL;
      const s0 = app.surfaceAt(x0 + CELL / 2, z0 + CELL / 2);
      f = floorOf(s0);
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (app.surfaceAt(x0 + u * CELL, z0 + v * CELL) !== s0){ f = MIXED; break; }
      cells.set(k, f);
    }
    return f === MIXED ? floorOf(app.surfaceAt(x, z)) : f;
  }
  function syncSurfaces(){
    const list = app.surfaces;
    const nn = list && typeof app.surfaceAt === 'function' ? list.length : 0;
    if (nn === nSurf) return;
    nSurf = nn; cells.clear(); topY = groundY;
    for (let i = 0; i < nn; i++) topY = Math.max(topY, list[i].y ?? groundY);
  }
  const Q2 = new THREE.Quaternion(), E2 = new THREE.Euler();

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
      syncSurfaces();
      const sway = m === 'snow' ? 0.35 : 0.7;
      for (let i = 0; i < count; i++){
        const d = parts[i];
        let fade = 1;
        Q.setFromEuler(E.set(T * d.spin + d.ph, T * d.spin * 0.7, d.ph));
        if (d.fl > 0){
          // 漂在水面上：不再下落，随水慢慢挪一点，叶面转平，最后 0.6 s 缩小消失
          d.fl -= dt;
          d.p.x += Math.sin(T * 0.4 + d.ph) * 0.06 * dt;
          d.p.z += Math.cos(T * 0.3 + d.ph) * 0.04 * dt;
          Q2.setFromEuler(E2.set(-Math.PI / 2, 0, d.ph * 3 + T * 0.05));
          Q.slerp(Q2, Math.min(1, (d.fl0 - d.fl) / 0.35));
          fade = Math.min(1, Math.max(0, d.fl) / (m === 'snow' ? 0.3 : 0.6));
          if (d.fl <= 0){ spawn(d, m, false); fade = 1; Q.setFromEuler(E.set(T * d.spin + d.ph, T * d.spin * 0.7, d.ph)); }
        } else {
          d.p.y -= d.v * dt;
          d.p.x += Math.sin(T * 1.2 + d.ph) * sway * dt;
          d.p.z += Math.cos(T * 0.8 + d.ph) * sway * 0.5 * dt;
          if (d.p.y < topY + 0.05){
            const f = nSurf > 0 ? floorAt(d.p.x, d.p.z) : GROUND;
            if (d.p.y < f.y + 0.05){
              if (f.water){
                // 落到水面：叶子、花瓣漂 1.6–3.4 s，雪 0.3 s 就化了（时长取自 d.ph，不消耗随机数）
                d.p.y = f.y + 0.015;
                d.fl0 = d.fl = m === 'snow' ? 0.3 : 1.6 + (d.ph / 6.283) * 1.8;
              } else spawn(d, m, false);
            }
          }
        }
        S.setScalar(P.size * d.s * amp0 * fade);
        M.compose(d.p, Q, S); inst.setMatrixAt(i, M);
      }
      inst.instanceMatrix.needsUpdate = true;
    },
  };
}
