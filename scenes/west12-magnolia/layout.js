// 西十二玉兰布局：照实拍做的横断面，从西到东（-x 到 +x）依次是
//   西十二楼（米黄色教学楼，正面朝东）→ 楼前铺装 → 草地上一排玉兰（二乔玉兰和白玉兰混种）→ 修剪绿篱和球形灌木
//   → 停满电动车和单车的停车带 → 沥青路 → 人行道上一排大香樟（树干刷白，树冠伸到路面上）→ 草地
// 路沿 z 方向。白天和黄昏的太阳都在 -z 一侧，站在路南头往北拍就是逆光
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp } from '../../engine/ctx.js';
import { hall } from '../../engine/hall.js';
import { plantMagnolias, petalCarpet } from '../../engine/magnolia.js';
import { plantCamphors } from '../../engine/camphor.js';
import { lanternLamp, bench, bike, scooter, photographer, person, shuttle, addLampPools } from '../../engine/props.js';

export const GROUND_Y = 0.12;
export const X0 = -30, X1 = 24, Z0 = -44, Z1 = 44;          // 底座范围
export const FRONT = -12;                                     // 西十二楼正面
export const LAWN = [-8.5, 0];                                // 玉兰草地
export const HEDGE = [0, 1.1];
export const PARK = [1.1, 3.6];                               // 停车带
export const ROAD = [3.6, 12.4];
export const WALK = [12.4, 15.4];                             // 东侧人行道
export const MAG_X = -4.2;                                    // 玉兰行
export const PATH_Z = 1.6;                                    // 正门前横穿草地的小路半宽

// 一块铺装：x 范围、z 范围、顶面高度
function slab(app, mat, [x0, x1], [z0, z1], top, h = 0.3){
  const m = mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), mat, false, true);
  m.position.set((x0 + x1) / 2, top - h / 2, (z0 + z1) / 2); app.world.add(m); return m;
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S } = tmp;
  const LEN = Z1 - Z0;

  /* ---------- 底座、草地、铺装、路 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, LEN + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -1.85, 0); world.add(base);
  const lawnMat = toon('#8fca68');
  slab(app, lawnMat, [X0, X1], [Z0, Z1], 0, 0.5);
  const magLawn = slab(app, lawnMat, LAWN, [Z0, Z1], 0.16);
  const PAVE = C('#d9d2c4'), PAVE_SNOW = C('#eef2f5'), ASPH = C('#6a6c70'), ASPH_SNOW = C('#dfe5ea');
  const paveMat = toon('#d9d2c4'), parkMat = toon('#c9c2b4'), roadMat = toon('#6a6c70'), curbMat = toon('#e4e0d8');
  addLampPools(roadMat); addLampPools(parkMat); addLampPools(paveMat);
  slab(app, paveMat, [FRONT - 0.5, LAWN[0]], [Z0, Z1], GROUND_Y);
  slab(app, paveMat, [LAWN[0], HEDGE[0]], [-PATH_Z, PATH_Z], GROUND_Y + 0.05);      // 正门前横穿草地的小路
  slab(app, parkMat, [HEDGE[0], PARK[1]], [Z0, Z1], GROUND_Y);
  slab(app, roadMat, ROAD, [Z0, Z1], 0.08);
  slab(app, paveMat, WALK, [Z0, Z1], GROUND_Y);
  for (const x of [ROAD[0], ROAD[1]]) slab(app, curbMat, [x - 0.12, x + 0.12], [Z0, Z1], 0.17);
  for (const x of LAWN) slab(app, curbMat, [x - 0.08, x + 0.08], [Z0, Z1], 0.22);
  // 路面标线：两侧白实线、中间白虚线
  const lineMat = toon('#f2f0ea');
  for (const x of [ROAD[0] + 0.45, ROAD[1] - 0.45]) slab(app, lineMat, [x - 0.08, x + 0.08], [Z0, Z1], 0.085, 0.01);
  for (let z = Z0 + 1; z < Z1 - 2; z += 6) slab(app, lineMat, [7.92, 8.08], [z, z + 2.5], 0.085, 0.01);

  /* ---------- 西十二楼 ---------- */
  hall(app, {
    x: FRONT - 9, z: 0, len: 76, depth: 18, floors: 5, seed: 1212,
    towers: [{ u: -17, w: 5.2 }, { u: 17, w: 5.2 }],
    entrance: { u: 0, w: 9.5, depth: 3.6, name: '西十二楼' },
  });

  /* ---------- 绿篱和球形灌木 ---------- */
  const hedgeMat = toon('#62a84b'), ballMat = toon('#4f8f3f');
  const GOLD = C('#c9b43c');
  for (const [z0, z1] of [[Z0 + 0.5, -PATH_Z - 0.3], [PATH_Z + 0.3, Z1 - 0.5]]){
    const h = mesh(new THREE.BoxGeometry(HEDGE[1] - HEDGE[0], 0.85, z1 - z0), hedgeMat);
    h.position.set((HEDGE[0] + HEDGE[1]) / 2, GROUND_Y + 0.425, (z0 + z1) / 2); world.add(h);
  }
  const balls = [];
  for (let z = Z0 + 2; z < Z1 - 1; z += rr(6.0, 8.0)){
    if (Math.abs(z) < PATH_Z + 1) continue;
    balls.push([-0.8 + rr(-0.1, 0.1), z, rr(0.6, 0.8)]);
  }
  const ballI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), ballMat, balls.length);
  balls.forEach(([x, z, r], i) => { M.compose(P.set(x, 0.16 + r * 0.8, z), Q.identity(), S.set(r, r * 0.92, r)); ballI.setMatrixAt(i, M); });
  ballI.castShadow = true; ballI.receiveShadow = true; world.add(ballI);

  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    hedgeMat.color.copy(cur.hedge).lerp(GOLD, 0.25 * (1 - cur.snow));     // 金叶女贞，顶上偏金黄
    ballMat.color.copy(cur.hedge).multiplyScalar(0.92);
    paveMat.color.copy(PAVE).lerp(PAVE_SNOW, cur.snow * 0.8);
    parkMat.color.copy(PAVE).multiplyScalar(0.93).lerp(PAVE_SNOW, cur.snow * 0.75);
    roadMat.color.copy(ASPH).lerp(ASPH_SNOW, cur.snow * 0.55);
  });

  /* ---------- 玉兰：一排 12 棵，正门小路两边各一棵小的白玉兰 ---------- */
  const mags = [];
  const MZ = [-36.5, -30.8, -25.2, -19.6, -14, -8.4, 8.4, 14, 19.6, 25.2, 30.8, 36.5];
  MZ.forEach((z, i) => mags.push({
    x: MAG_X + rr(-0.5, 0.5), y: 0.16, z: z + rr(-0.5, 0.5), h: rr(8.4, 9.8), r: rr(3.8, 4.5),
    kind: i % 3 === 1 ? 'white' : 'pink', seed: 900 + i * 37, lean: [0.7, 0],
  }));
  for (const s of [-1, 1]) mags.push({ x: -6.4, y: 0.16, z: s * 4.4, h: 7.2, r: 3.0, kind: 'white', seed: 1300 + s * 11, lean: [0.4, s * 0.5] });
  plantMagnolias(app, mags);

  // 树下落花（局部随机数，不影响别的布局）
  const pr = mulberry32(77), prr = (a, b) => a + (b - a) * pr(), pg = () => { let u = 0, v = 0; while (!u) u = pr(); while (!v) v = pr(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const fallen = [];
  for (const t of mags){
    for (let k = 0; k < 150; k++){
      const x = t.x + 0.5 + pg() * t.r * 0.55, z = t.z + pg() * t.r * 0.6;
      if (x < LAWN[0] + 0.2 || x > LAWN[1] - 0.2) continue;
      fallen.push({ x, y: 0.165 + pr() * 0.004, z, kind: t.kind });
    }
    // 少数落在绿篱外的停车带上
    for (let k = 0; k < 14; k++) fallen.push({ x: prr(HEDGE[1] + 0.1, PARK[1] - 0.1), y: GROUND_Y + 0.004, z: t.z + pg() * 2.5, kind: t.kind });
  }
  petalCarpet(app, fallen);

  /* ---------- 香樟：东侧人行道一排，树冠伸到路面上 ---------- */
  const cams = [];
  for (let z = -38; z <= 38; z += 9.5) cams.push({ x: 14 + rr(-0.3, 0.3), y: GROUND_Y, z: z + rr(-0.8, 0.8), h: rr(12, 14), r: rr(4.6, 5.4), lean: [-1.4, 0] });
  plantCamphors(app, cams);

  /* ---------- 路灯、长椅 ---------- */
  for (const z of [-33, -21, -9, 3, 15, 27, 39]) lanternLamp(app, WALK[0] + 0.5, z, { lightOffset: [-1.2, 0] });
  for (const z of [-20, 20]) bench(app, LAWN[0] - 0.9, z, Math.PI);

  /* ---------- 停车带：一排排电动车和单车，车头朝路 ---------- */
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#ece9e2', '#3a3f4a'];
  let k = 0;
  for (let z = Z0 + 1.2; z < Z1 - 1; z += rr(0.68, 0.85)){
    if (Math.abs(z) < PATH_Z + 0.6) { z = PATH_Z + 0.6; continue; }
    if (R() < 0.16){ z += rr(0.6, 2.0); continue; }
    const v = R() < 0.24 ? bike(['#2f2f2f', '#f2c230', '#3f7cc8', '#f2c230'][k % 4], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(rr(2.15, 2.5), GROUND_Y, z);
    v.rotation.y = Math.PI / 2 + rr(-0.22, 0.22);
    world.add(v); k++;
  }

  /* ---------- 人：树下拍花的、在花下站着的、路上走的、骑车的 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', -1.7, 10.6, -2.2, 'stand');
  photographer(app, '#e9e2d4', '#2f3340', -1.4, -12.4, -1.9, 'crouch');
  photographer(app, '#3a3f4a', '#25262b', -1.9, -22.0, -2.5, 'stand');
  photographer(app, '#c6d7e8', '#2b2b30', -2.3, 22.6, -0.9, 'stand');
  const posers = [['#f3c9d4', '#e9e4da', -3.2, 12.2, 1.2], ['#ffffff', '#3b4a6b', -3.0, -20.2, 1.4], ['#d9b8a0', '#2e2e33', -2.8, 24.4, 2.2], ['#e9e4da', '#5a4a3a', -3.4, -31.0, 1.5]];
  for (const [c, p, x, z, r] of posers){ const g = person(app, c, p); g.position.set(x, 0.16, z); g.rotation.y = r; }
  const walkers = [
    { g: person(app, '#2b2b30', '#2b2b2b'), bike: bike('#2f2f2f', true), x: 5.4, z: 10, dir: -1, speed: 0.6, ph: 0 },
    { g: person(app, '#c9b79a', '#3b4a6b'), x: 4.5, z: -6, dir: 1, speed: 0.9, ph: 1.3 },
    { g: person(app, '#4b5563', '#2e2e33'), x: 13.4, z: 22, dir: -1, speed: 0.85, ph: 2.1 },
    { g: person(app, '#f2d4dc', '#5a4a3a'), x: 4.9, z: -24, dir: 1, speed: 0.75, ph: 0.7 },
    { g: person(app, '#2f5d8c', '#2f3542'), bike: bike('#f2c230', true), x: 11.0, z: 30, dir: 1, speed: 0.7, ph: 2.9 },
    { g: person(app, '#e9e4da', '#2b2b30'), x: -10.0, z: 6, dir: -1, speed: 0.8, ph: 1.9 },
  ];
  for (const w of walkers) if (w.bike) world.add(w.bike);
  const car = shuttle(app);
  car.position.set(10.2, 0.08, 0);   // 往北（-z）开，走东侧车道
  let carZ = 20;
  const ZMIN = Z0 + 3, ZMAX = Z1 - 1, ZSPAN = ZMAX - ZMIN;
  const wrapZ = (z) => ((z - ZMIN) % ZSPAN + ZSPAN) % ZSPAN + ZMIN;
  const edgeFade = (z) => THREE.MathUtils.clamp(Math.min(z - ZMIN, ZMAX - z) / 2.5, 0, 1);
  app.onUpdate((dt, T) => {
    carZ = wrapZ(carZ - dt * 2.2);
    car.position.z = carZ; car.rotation.y = Math.PI; car.scale.setScalar(Math.max(edgeFade(carZ), 0.001));
    for (const w of walkers){
      w.z = wrapZ(w.z + w.dir * w.speed * dt);
      const f = Math.max(edgeFade(w.z), 0.001);
      const bob = Math.abs(Math.sin(T * w.speed * 5 + w.ph)) * 0.06;
      const y = w.x > ROAD[0] && w.x < ROAD[1] ? 0.08 : GROUND_Y;
      w.g.position.set(w.x, y + bob, w.z); w.g.rotation.y = w.dir > 0 ? 0 : Math.PI; w.g.scale.setScalar(f);
      // 推着单车走
      if (w.bike){ w.bike.position.set(w.x + 0.55, y, w.z + w.dir * 0.35); w.bike.rotation.y = w.dir > 0 ? 0 : Math.PI; w.bike.scale.setScalar(f); }
    }
  });
}

// 飘落物的出生区域：花瓣从玉兰树冠飘下，叶子从香樟和玉兰落下
export const particles = {
  petal(d, fresh){ d.p.set(MAG_X + 0.6 + gauss() * 2.2, fresh ? rr(0.3, 9) : rr(7, 9.5), rr(-38, 38)); d.v = rr(0.3, 0.6); },
  leaf(d, fresh){ const s = R() < 0.5; d.p.set(s ? MAG_X + gauss() * 2.4 : 12.5 + gauss() * 2.5, fresh ? rr(0.3, 11) : rr(8, 12), rr(-38, 38)); d.v = rr(0.55, 1.0); },
  snow(d, fresh){ d.p.set(rr(X0 + 2, X1 - 1), fresh ? rr(0, 24) : rr(20, 26), rr(Z0 + 1, Z1 - 1)); d.v = rr(0.8, 1.4); },
  firefly(d){ d.home.set(R() < 0.6 ? rr(LAWN[0] + 0.5, LAWN[1] - 0.5) : rr(15.5, 23), rr(0.5, 2.8), rr(-40, 40)); d.p.copy(d.home); },
};
