// 银杏道布局：照实拍做的浅色水泥步行小巷，两排高大银杏（树干下段刷白），两侧和尽头是灰米色老楼
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, canvasTex, tmp } from '../../engine/ctx.js';
import { SNOW } from '../../engine/season.js';
import { building } from '../../engine/building.js';
import { plantTrees, leafCarpet } from '../../engine/ginkgo.js';
import { lanternLamp, bench, bike, scooter, parkedCar, stoneSign, person, photographer, shuttle, addLampPools } from '../../engine/props.js';

export const LEN = 86, W = 34;
export const ALLEY = 7.8;        // 铺装半宽（含树外侧停车带）
export const ROW = 4.3;          // 银杏行到中线的距离
export const Z_END = -35.5;      // 巷子尽头楼的前沿
export const GROUND_Y = 0.12;

function slabTex(){
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  const rnd = mulberry32(7);
  for (let i = 0; i < 900; i++){ g.fillStyle = `rgba(90,80,70,${rnd() * 0.06})`; g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 3, 2 + rnd() * 3); }
  g.strokeStyle = 'rgba(70,60,50,0.16)'; g.lineWidth = 2;
  for (let j = 0; j <= 256; j += 128){ g.beginPath(); g.moveTo(0, j); g.lineTo(256, j); g.stroke(); }
  g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.stroke();
  g.strokeStyle = 'rgba(70,60,50,0.11)'; g.lineWidth = 1.2;
  for (let k = 0; k < 3; k++){ let x = rnd() * 256, y = rnd() * 256; g.beginPath(); g.moveTo(x, y); for (let s = 0; s < 5; s++){ x += -18 + 36 * rnd(); y += 6 + 16 * rnd(); g.lineTo(x, y); } g.stroke(); }
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 22); return t;
}

export function build(app){
  const { world } = app;
  const { M, Q, P, S } = tmp;

  /* ---------- 底座、草地、铺装、灌木 ---------- */
  const base = mesh(new THREE.BoxGeometry(W + 0.6, 3.2, LEN + 0.6), toon('#8d5d3d'), false, true);
  base.position.y = -1.85; world.add(base);
  const lawnMat = toon('#b7b25a');
  const lawn = mesh(new THREE.BoxGeometry(W, 0.5, LEN), lawnMat, false, true);
  lawn.position.y = -0.25; world.add(lawn);
  const ROAD = C('#d8d0c0'), LEAF_GROUND = C('#e2bf6c'), ROAD_SNOW = C('#eef2f5');
  const roadMat = toon('#d8d0c0', { map: slabTex() });
  addLampPools(roadMat, { radius: 2.4 });
  const road = mesh(new THREE.BoxGeometry(ALLEY * 2, 0.12, LEN), roadMat, false, true);
  road.position.y = 0.06; world.add(road);

  const hedgeMat = toon('#6e8f3a');
  const DOOR_Z = [-26, -8.5, 8.5, 26];   // 两侧楼的单元门都在正面中间
  const shrubs = [];
  for (const s of [-1, 1]) for (let z = -33; z < 41; z += rr(2.2, 3.4)){
    if (R() < 0.25) continue;
    if (DOOR_Z.some(dz => Math.abs(z - dz) < 1.8)) continue;   // 单元门前留空
    shrubs.push([s * rr(8.0, 8.6), rr(0.45, 0.7), z, rr(0.55, 0.95)]);
  }
  const shrubI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), hedgeMat, shrubs.length);
  shrubs.forEach(([x, y, z, r], i) => { M.compose(P.set(x, y, z), Q.identity(), S.set(r, r * 0.8, r)); shrubI.setMatrixAt(i, M); });
  shrubI.castShadow = true; shrubI.receiveShadow = true; world.add(shrubI);

  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn); hedgeMat.color.copy(cur.hedge);
    roadMat.color.copy(ROAD).lerp(LEAF_GROUND, cur.carpet * 0.4).lerp(ROAD_SNOW, cur.snow * 0.75);
  });

  /* ---------- 楼：两侧各 4 栋，尽头 1 栋 ---------- */
  const WALLS = ['#d9d3c6', '#cfc9bc', '#ddd5c4', '#d4cfc5'];
  [[-26, 16, 5], [-8.5, 15, 6], [8.5, 15, 5], [26, 16, 6]].forEach(([z, len, fl], i) => building(app, { x: -11.8, z, len, depth: 7, floors: fl, face: 1, wall: WALLS[i % 4], seed: 11 + i * 13 }));
  [[-26, 16, 6], [-8.5, 15, 5], [8.5, 15, 6], [26, 16, 5]].forEach(([z, len, fl], i) => building(app, { x: 11.8, z, len, depth: 7, floors: fl, face: -1, wall: WALLS[(i + 2) % 4], seed: 71 + i * 13 }));
  building(app, { x: 0, z: -39.2, len: 30, depth: 6.6, floors: 3, face: -1, wall: '#d6d0c4', seed: 131, rotY: Math.PI / 2 });

  /* ---------- 树：两排银杏，巷口两棵玉兰、两棵常绿树 ---------- */
  const trees = [];
  for (const s of [-1, 1]) for (let z = -33 + (s > 0 ? 2.1 : 0); z < 41; z += 4.2){
    trees.push({ kind: 'ginkgo', side: s, x: s * ROW + rr(-0.12, 0.12), y: GROUND_Y, z: z + rr(-0.3, 0.3), h: rr(11.5, 13.5), tilt: s * rr(0.015, 0.045) });
  }
  for (const [x, z] of [[6.7, 39.8], [-6.9, 33.2]]) trees.push({ kind: 'mag', side: 0, x, y: GROUND_Y, z, h: rr(2.2, 2.6), tilt: 0 });
  for (const [x, z] of [[-6.6, 39.6], [6.9, 30.5]]) trees.push({ kind: 'ever', side: 0, x, y: GROUND_Y, z, h: rr(3.0, 3.6), tilt: 0 });
  plantTrees(app, trees);

  // 满地落叶：铺满整条巷子，树下更厚
  const carpet = [];
  for (let i = 0; i < 4200; i++){
    let x = R() < 0.5 ? rr(-ALLEY + 0.2, ALLEY - 0.2) : (R() < 0.5 ? -1 : 1) * ROW + gauss() * 1.3;
    x = THREE.MathUtils.clamp(x, -ALLEY + 0.1, ALLEY - 0.1);
    carpet.push({ x, y: GROUND_Y + 0.004 + R() * 0.006, z: rr(Z_END + 0.5, 42.6) });
  }
  const carpetI = leafCarpet(app, carpet);
  addLampPools(carpetI.material, { radius: 2.4 });

  // 03 机位前的翘边落叶堆：中心在 (-1, 2.8)，往外密度按高斯衰减，01 长焦和漫游里看不出边界
  // 叶子会比 03 的镜头（离地 5 厘米）还高，要写深度，挡住后面的物体，叶子之间也按远近遮挡
  // 用局部随机数，不影响后面车和行人的位置
  const rp = mulberry32(303), rpr = (a, b) => a + (b - a) * rp();
  const rg = () => { let u = 0, v = 0; while (!u) u = rp(); while (!v) v = rp(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const pile = [];
  for (let n = 0; pile.length < 520 && n < 4000; n++){
    const gx = rg(), gz = rg();
    const z = 2.8 + gz * 1.1;
    if (z > 5.0) continue;                                   // 03 镜头在 z=6，叶子离镜头至少 1 米
    if (rp() > Math.exp(-0.5 * (gx * gx + gz * gz) * 0.6)) continue;
    pile.push({ x: -1 + gx * 0.9, y: GROUND_Y + 0.004 + (pile.length % 5) * 0.006, z, tilt: 0.4, s: rpr(0.3, 0.46) });
  }
  // 镜头离地 5 厘米时，画面下半部分只是镜头前 0.1–1 米的地面：这里再铺一层几乎平贴的小叶子当前景
  for (let i = 0; i < 160; i++) pile.push({ x: rpr(-1.9, -0.1), y: GROUND_Y + 0.003 + (i % 4) * 0.003, z: rpr(5.0, 5.86), tilt: 0.12, s: rpr(0.2, 0.3) });
  const pileI = leafCarpet(app, pile, { depthWrite: true, fine: true });
  addLampPools(pileI.material, { radius: 2.4 });

  /* ---------- 路灯、长椅、树间的电动车和单车、停着的车、石碑 ---------- */
  for (const [s, z] of [[-1, -28], [1, -16], [-1, -4], [1, 8], [-1, 20], [1, 32]]) lanternLamp(app, s * 6.5, z, { lightOffset: [-s * 1.1, 0] });   // 光池中心在 ±5.4，半径 2.4，落在铺装以内
  bench(app, 6.4, -22, 0); bench(app, 6.4, 2.2, 0); bench(app, 6.4, 26.2, 0); bench(app, -6.4, -10, Math.PI); bench(app, -6.4, 14, Math.PI);
  const scooterCols = ['#ece9e2', '#f08a24', '#2b2b2b', '#9cc3d9', '#e6dcc4', '#ece9e2', '#d94f45'];
  let k = 0;
  for (const t of trees.filter(t => t.kind === 'ginkgo')){
    if (R() < 0.45 || t.z > 36 || t.z < -31) continue;
    const v = R() < 0.22 ? bike(['#2f2f2f', '#3f7cc8', '#d64541'][k % 3], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(t.side * rr(5.4, 6.0), GROUND_Y, t.z + rr(1.4, 2.6));
    v.rotation.y = t.side * Math.PI / 2 + rr(-0.35, 0.35);
    world.add(v); k++;
  }
  parkedCar(app, '#2f3e5c', -4.2, -32.6, 0.05); parkedCar(app, '#c9c6bf', -0.4, -32.9, -0.04); parkedCar(app, '#8c2b2b', 3.6, -32.5, 0.08);
  parkedCar(app, '#ecebe6', 6.2, 38.6, 0.02);
  stoneSign(app, { title: '银杏道', sub: 'GINKGO AVENUE · HUST', x: -5.6, z: 41.6, rotY: 0.25 });

  /* ---------- 人：站着拍、蹲着拍、坐在落叶里，再加几位路人和推车的人 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', 0.7, -13.5, Math.PI, 'stand');
  photographer(app, '#e9e2d4', '#2f3340', 1.9, -15.8, -2.3, 'crouch');
  photographer(app, '#3a3a3f', '#25262b', -1.3, -17.6, 0.4, 'sit');
  photographer(app, '#7a5a44', '#2b2b2b', -2.6, 6.5, 2.6, 'stand');
  const walkers = [
    { g: person(app, '#2b2b30', '#2b2b2b'), bike: bike('#2f2f2f', true), x: 2.2, z: 10, dir: -1, speed: 0.55, ph: 0 },
    { g: person(app, '#c9b79a', '#3b4a6b'), x: -0.5, z: -6, dir: 1, speed: 0.9, ph: 1.3 },
    { g: person(app, '#4b5563', '#2e2e33'), x: 0.9, z: 22, dir: -1, speed: 0.85, ph: 2.1 },
    { g: person(app, '#e9e4da', '#5a4a3a'), x: 3.0, z: -24, dir: 1, speed: 0.75, ph: 0.7 },
    { g: person(app, '#f2c230', '#2f3542'), x: -3.0, z: 30, dir: -1, speed: 1.0, ph: 2.9 },
  ];
  world.add(walkers[0].bike);
  const car = shuttle(app);
  car.position.set(-2.5, GROUND_Y, 0);
  let carZ = -20;
  const ZMIN = Z_END + 3.5, ZMAX = 43, ZSPAN = ZMAX - ZMIN;
  const wrapZ = (z) => ((z - ZMIN) % ZSPAN + ZSPAN) % ZSPAN + ZMIN;
  const edgeFade = (z) => THREE.MathUtils.clamp(Math.min(z - ZMIN, ZMAX - z) / 2.5, 0, 1);
  app.onUpdate((dt, T) => {
    carZ = wrapZ(carZ + dt * 1.6);
    car.position.z = carZ; car.scale.setScalar(Math.max(edgeFade(carZ), 0.001));
    for (const w of walkers){
      w.z = wrapZ(w.z + w.dir * w.speed * dt);
      const f = Math.max(edgeFade(w.z), 0.001);
      const bob = Math.abs(Math.sin(T * w.speed * 5 + w.ph)) * 0.06;
      w.g.position.set(w.x, GROUND_Y + bob, w.z); w.g.rotation.y = w.dir > 0 ? 0 : Math.PI; w.g.scale.setScalar(f);
      if (w.bike){ w.bike.position.set(w.x - 0.55, GROUND_Y, w.z + w.dir * 0.35); w.bike.rotation.y = w.dir > 0 ? 0 : Math.PI; w.bike.scale.setScalar(f); }
    }
  });
}

// 飘落物的出生区域
export const particles = {
  leaf(d, fresh){ d.p.set(rr(-5.8, 5.8), fresh ? rr(0.3, 13) : rr(10, 14), rr(Z_END + 1, 42)); d.v = rr(0.55, 1.0); },
  petal(d, fresh){ const s = R() < 0.5 ? -1 : 1; d.p.set(s * 6.8 + gauss() * 1.4, fresh ? rr(0.3, 4.5) : rr(3, 4.8), rr(30, 42)); d.v = rr(0.3, 0.6); },
  snow(d, fresh){ d.p.set(rr(-17, 17), fresh ? rr(0, 22) : rr(18, 24), rr(-43, 43)); d.v = rr(0.8, 1.4); },
  firefly(d){ const s = R() < 0.5 ? -1 : 1; d.home.set(s * (R() < 0.67 ? rr(5.0, 7.6) : rr(3.4, 5.4)), rr(0.6, 3.0), rr(Z_END + 1, 41)); d.p.copy(d.home); },
};
