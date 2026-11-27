// 法桐道布局：照实拍做的横断面，从西到东（-x 到 +x）依次是
//   草地上的香樟林 → 砖铺自行车道（路灯）→ 蓝白隔离桩 → 树池带（法桐）→ 双车道沥青路（黄色中线）
//   → 树池带（法桐，树下停电动车）→ 人行道（路灯）→ 绿篱 → 草地 → 白色高层宿舍
// 路沿 z 方向。两排法桐的树冠朝路中间伸，在路中间上空只留一道窄窄的天缝。白天和黄昏的太阳都在 -z 一侧、略偏东，
// 树影往西、往南落：西边那排法桐的影子正好落在自行车道上，一块块光斑
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp } from '../../engine/ctx.js';
import { building } from '../../engine/building.js';
import { plantPlanes, planeLeafCarpet, planeLeafFall } from '../../engine/plane.js';
import { plantCamphors } from '../../engine/camphor.js';
import { rider } from '../../engine/rider.js';
import { lanternLamp, bench, scooter, bike, person, photographer, shuttle, addLampPools } from '../../engine/props.js';

export const GROUND_Y = 0.12;
export const X0 = -32, X1 = 32, Z0 = -46, Z1 = 46;          // 底座范围
export const ROAD = [-3.8, 3.8];                             // 双车道
export const STRIP_W = [-6.6, -3.8], STRIP_E = [3.8, 6.5];   // 两侧树池带
export const BIKE = [-9.5, -6.7];                            // 西侧自行车道
export const WALK = [6.5, 8.9];                              // 东侧人行道
export const TREE_X = 5.2;                                   // 法桐行到路中线的距离
export const TREE_DZ = 6.5;                                  // 株距
export const TREE_Z = [];                                    // 每对法桐的 z
for (let z = -42.25; z < 44; z += TREE_DZ) TREE_Z.push(z);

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
  const PAVE = C('#cfc8b9'), BRICK = C('#b9a493'), ASPH = C('#66686c'), SNOWG = C('#eef2f5'), ASPH_SNOW = C('#dfe5ea'), LEAFG = C('#c9a15a');
  const paveMat = toon('#cfc8b9'), stripMat = toon('#c3bcad'), bikeMat = toon('#b9a493'), roadMat = toon('#66686c'), curbMat = toon('#e4e0d8');
  for (const m of [roadMat, paveMat, bikeMat, stripMat]) addLampPools(m, { radius: 3.0 });
  slab(app, paveMat, WALK, [Z0, Z1], GROUND_Y);
  slab(app, stripMat, STRIP_W, [Z0, Z1], GROUND_Y);
  slab(app, stripMat, STRIP_E, [Z0, Z1], GROUND_Y);
  slab(app, bikeMat, BIKE, [Z0, Z1], GROUND_Y - 0.02);
  slab(app, roadMat, ROAD, [Z0, Z1], 0.08);
  for (const x of ROAD) slab(app, curbMat, [x - 0.12, x + 0.12], [Z0, Z1], 0.17);
  for (const x of BIKE) slab(app, curbMat, [x - 0.06, x + 0.06], [Z0, Z1], GROUND_Y + 0.02);
  // 路面标线：两侧白实线、中间黄实线
  const lineMat = toon('#f2f0ea'), yellowMat = toon('#e8b830');
  for (const x of [ROAD[0] + 0.35, ROAD[1] - 0.35]) slab(app, lineMat, [x - 0.07, x + 0.07], [Z0, Z1], 0.085, 0.01);
  slab(app, yellowMat, [-0.08, 0.08], [Z0, Z1], 0.085, 0.01);
  // 树池：每棵树脚下一块深色方土
  const pitMat = toon('#6a5a48');
  const pits = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.04, 1.5), pitMat, TREE_Z.length * 2);
  TREE_Z.forEach((z, i) => [-1, 1].forEach((s, j) => { M.compose(P.set(s * TREE_X, GROUND_Y + 0.005, z), Q.identity(), S.set(1, 1, 1)); pits.setMatrixAt(i * 2 + j, M); }));
  pits.receiveShadow = true; world.add(pits);

  /* ---------- 绿篱 ---------- */
  const hedgeMat = toon('#4f9a43');
  const hedge = mesh(new THREE.BoxGeometry(0.8, 0.8, LEN - 1), hedgeMat);
  hedge.position.set(WALK[1] + 0.5, GROUND_Y + 0.4, 0); world.add(hedge);

  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    hedgeMat.color.copy(cur.hedge);
    paveMat.color.copy(PAVE).lerp(LEAFG, cur.carpet * 0.12).lerp(SNOWG, cur.snow * 0.8);
    stripMat.color.copy(PAVE).multiplyScalar(0.94).lerp(LEAFG, cur.carpet * 0.2).lerp(SNOWG, cur.snow * 0.75);
    bikeMat.color.copy(BRICK).lerp(SNOWG, cur.snow * 0.75);
    roadMat.color.copy(ASPH).lerp(ASPH_SNOW, cur.snow * 0.55);
  });

  /* ---------- 楼：东边两栋白色高层宿舍，西北角一栋 ---------- */
  building(app, { x: 24, z: -22, len: 34, depth: 11, floors: 7, face: -1, wall: '#efeee9', seed: 401 });
  building(app, { x: 24, z: 21, len: 30, depth: 11, floors: 6, face: -1, wall: '#ebeae4', seed: 433 });
  building(app, { x: -25, z: -33, len: 22, depth: 10, floors: 6, face: 1, wall: '#ecebe5', seed: 467 });

  /* ---------- 法桐：路两边一对对种 ---------- */
  const trees = [];
  TREE_Z.forEach((z, i) => {
    for (const s of [-1, 1]) trees.push({
      x: s * (TREE_X + rr(-0.12, 0.12)), y: GROUND_Y, z: z + rr(-0.35, 0.35), h: rr(16, 19), side: s,
      r: rr(5.6, 6.4), rz: rr(4.6, 5.2), reach: rr(2.2, 2.7), clipX: 0.7, seed: 500 + i * 17 + (s > 0 ? 7 : 0),
    });
  });
  plantPlanes(app, trees);

  // 路面落叶（局部随机数，不影响别的布局）：树池带和路边厚，路中间被车压过的地方薄
  const lr = mulberry32(88), lrr = (a, b) => a + (b - a) * lr(), lg = () => { let u = 0, v = 0; while (!u) u = lr(); while (!v) v = lr(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const fallen = [];
  for (let i = 0; i < 2600; i++){
    const u = lr();
    let x, y;
    if (u < 0.45){ x = (lr() < 0.5 ? -1 : 1) * (TREE_X + lg() * 1.0); y = GROUND_Y; }
    else if (u < 0.75){ x = (lr() < 0.5 ? -1 : 1) * (ROAD[1] - 0.2 - Math.abs(lg()) * 0.9); y = 0.08; }
    else if (u < 0.9){ x = lrr(ROAD[0] + 0.2, ROAD[1] - 0.2); y = 0.08; }
    else if (u < 0.96){ x = lrr(BIKE[0] + 0.1, BIKE[1] - 0.1); y = GROUND_Y - 0.02; }
    else { x = lrr(WALK[0] + 0.1, WALK[1] - 0.1); y = GROUND_Y; }
    if (x > ROAD[0] && x < ROAD[1]) y = 0.08;
    else if (x > BIKE[0] && x < BIKE[1]) y = GROUND_Y - 0.02;
    else y = GROUND_Y;
    fallen.push({ x, y: y + 0.004 + lr() * 0.004, z: lrr(Z0 + 0.5, Z1 - 0.5) });
  }
  const carpet = planeLeafCarpet(app, fallen);
  // 飘落的法桐叶（秋冬）和飞絮（春）：从两排树冠里落下，路中间上空的天缝里少一些
  planeLeafFall(app, (d, fresh) => {
    const side = R() < 0.5 ? -1 : 1;
    d.p.set(side * (1.2 + Math.abs(gauss()) * 4.5), fresh ? rr(0.3, 15) : rr(9, 15), rr(Z0 + 2, Z1 - 2));
  });
  addLampPools(carpet.material, { radius: 3.0 });

  /* ---------- 香樟林：西边草地上，四季常绿 ---------- */
  const cams = [];
  const cr = mulberry32(19), crr = (a, b) => a + (b - a) * cr();
  for (let z = -40; z <= 40; z += 8.5) for (const x0 of [-14.5, -22.5]) {
    const x = x0 + crr(-1.5, 1.5), zz = z + crr(-2, 2) + (x0 < -20 ? 4 : 0);
    if (x0 < -20 && zz < -24) continue;     // 西北角给楼让位
    cams.push({ x, y: 0, z: zz, h: crr(10, 13), r: crr(3.8, 4.8), seed: 700 + cams.length });
  }
  for (const z of [-2, 4.5]) cams.push({ x: 14.5 + crr(-1, 1), y: 0, z, h: crr(10, 12), r: crr(3.8, 4.4), seed: 760 + cams.length });
  plantCamphors(app, cams);

  /* ---------- 隔离桩：自行车道和树池带之间，白身蓝箍 ---------- */
  const bollZ = [];
  for (let z = Z0 + 1.5; z < Z1 - 1; z += 3.2) if (!TREE_Z.some(tz => Math.abs(tz - z) < 0.9)) bollZ.push(z);
  const bollGeo = new THREE.CylinderGeometry(0.08, 0.09, 0.7, 8); bollGeo.translate(0, 0.35, 0);
  const ringGeo = new THREE.CylinderGeometry(0.092, 0.092, 0.12, 8); ringGeo.translate(0, 0.5, 0);
  const bollI = new THREE.InstancedMesh(bollGeo, toon('#f4f3ee'), bollZ.length), ringI = new THREE.InstancedMesh(ringGeo, toon('#2f63b8'), bollZ.length);
  bollZ.forEach((z, i) => { M.compose(P.set(BIKE[1] + 0.05, GROUND_Y, z), Q.identity(), S.set(1, 1, 1)); bollI.setMatrixAt(i, M); ringI.setMatrixAt(i, M); });
  for (const m of [bollI, ringI]){ m.castShadow = true; m.receiveShadow = true; world.add(m); }

  /* ---------- 路灯、长椅 ---------- */
  for (const z of [-38, -24, -10, 4, 18, 32]) lanternLamp(app, WALK[1] - 0.4, z, { lightOffset: [-1.3, 0] });
  for (const z of [-31, -17, -3, 11, 25, 39]) lanternLamp(app, BIKE[0] - 0.4, z, { lightOffset: [1.5, 0] });
  for (const z of [-20.5, 1.5]) bench(app, BIKE[0] - 1.1, z, Math.PI);

  /* ---------- 东侧树池带：树间停满电动车和单车，车头朝路 ---------- */
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#f08a24', '#3a3f4a'];
  let k = 0;
  for (let z = Z0 + 1.5; z < Z1 - 1; z += rr(0.7, 0.9)){
    if (TREE_Z.some(tz => Math.abs(tz - z) < 1.0)) continue;
    if (R() < 0.22){ z += rr(0.8, 2.5); continue; }
    const v = R() < 0.2 ? bike(['#2f2f2f', '#f2c230', '#3f7cc8'][k % 3], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(rr(5.3, 5.6), GROUND_Y, z);
    v.rotation.y = -Math.PI / 2 + rr(-0.2, 0.2);
    world.add(v); k++;
  }

  /* ---------- 人：骑车的、走路的、树下仰拍的 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', 7.6, -6.5, -2.5, 'stand');
  photographer(app, '#e9e2d4', '#2f3340', -5.9, 26.8, 2.2, 'crouch');
  // 骑车的人：自行车道两条、马路上两条；movers 统一循环
  const movers = [
    { g: rider(app, '#e9eef5', '#2f3542', '#f2c230'), x: -7.7, z: -30, dir: 1, speed: 3.6, bob: 0.01 },
    { g: rider(app, '#c94f45', '#2b2b30', '#2f2f2f'), x: -8.5, z: 6, dir: -1, speed: 3.2, bob: 0.01 },
    { g: rider(app, '#f2d4dc', '#3b4a6b', '#3f7cc8'), x: 2.9, z: 30, dir: 1, speed: 4.0, bob: 0.01, road: true },
    { g: rider(app, '#4b5563', '#2e2e33', '#f2c230'), x: -2.9, z: -12, dir: -1, speed: 3.4, bob: 0.01, road: true },
    { g: person(app, '#c9b79a', '#3b4a6b'), x: 7.4, z: -20, dir: 1, speed: 0.9, bob: 0.06 },
    { g: person(app, '#2f5d8c', '#2f3542'), x: 8.2, z: 12, dir: -1, speed: 0.8, bob: 0.06 },
    { g: person(app, '#e9e4da', '#5a4a3a'), x: 7.8, z: 30, dir: -1, speed: 0.85, bob: 0.06 },
    { g: rider(app, '#2f5d8c', '#2b2b30', '#f2c230'), x: -7.6, z: -2, dir: 1, speed: 3.9, bob: 0.01 },
    { g: person(app, '#f2c230', '#2b2b30'), x: 7.6, z: -14, dir: 1, speed: 0.95, bob: 0.06 },
  ];
  const car = shuttle(app);
  car.position.set(1.9, 0.08, 0);
  let carZ = 10;
  const ZMIN = Z0 + 2, ZMAX = Z1 - 1, ZSPAN = ZMAX - ZMIN;
  const wrapZ = (z) => ((z - ZMIN) % ZSPAN + ZSPAN) % ZSPAN + ZMIN;
  const edgeFade = (z) => THREE.MathUtils.clamp(Math.min(z - ZMIN, ZMAX - z) / 2.5, 0, 1);
  app.onUpdate((dt, T) => {
    carZ = wrapZ(carZ - dt * 2.4);
    car.position.z = carZ; car.rotation.y = Math.PI; car.scale.setScalar(Math.max(edgeFade(carZ), 0.001));
    for (const w of movers){
      w.z = wrapZ(w.z + w.dir * w.speed * dt);
      const f = Math.max(edgeFade(w.z), 0.001);
      const y = (w.road ? 0.08 : (w.x > BIKE[0] && w.x < BIKE[1] ? GROUND_Y - 0.02 : GROUND_Y)) + Math.abs(Math.sin(T * w.speed * (w.bob > 0.02 ? 5 : 2))) * w.bob;
      w.g.position.set(w.x, y, w.z); w.g.rotation.y = w.dir > 0 ? 0 : Math.PI; w.g.scale.setScalar(f);
      // 蹬车：车轮半径 0.34 m，齿比约 2.5，曲柄角速度 = 车速 / 0.34 / 2.5
      if (w.g.pedal) w.g.pedal(T * w.speed / 0.85 + w.x);
    }
  });
}

// 引擎飘落物的出生区域：引擎的飘叶是银杏叶形、花瓣是粉色，这个场景用 planeLeafFall 的法桐叶和飞絮代替，
// 引擎的叶子和花瓣都藏到底座下面（不显示）；雪和萤火虫照常
export const particles = {
  leaf(d){ d.p.set(0, -6, 0); d.v = 0; },
  petal(d){ d.p.set(0, -6, 0); d.v = 0; },
  snow(d, fresh){ d.p.set(rr(X0 + 2, X1 - 1), fresh ? rr(0, 24) : rr(20, 26), rr(Z0 + 1, Z1 - 1)); d.v = rr(0.8, 1.4); },
  firefly(d){ d.home.set(R() < 0.6 ? rr(-28, -10.5) : rr(10.5, 20), rr(0.5, 2.8), rr(-40, 40)); d.p.copy(d.home); },
};
