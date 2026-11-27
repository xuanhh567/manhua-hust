// 银杏道布局：照实拍做的浅色水泥步行小巷，两排高大银杏（树干下段刷白），两侧和尽头是灰米色老楼
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, canvasTex, tmp } from '../../engine/ctx.js';
import { SNOW } from '../../engine/season.js';
import { building } from '../../engine/building.js';
import { plantTrees, leafCarpet, addLeafLitter } from '../../engine/ginkgo.js';
import { lanternLamp, bench, bike, scooter, parkedCar, stoneSign, person, photographer, shuttle, addLampPools, walker } from '../../engine/props.js';
import { addLightShafts } from '../../engine/lightfx.js';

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

// 平滑的值噪声（0–1），格子 1 米。用整数哈希，不消耗任何随机数
function valueNoise(seed){
  const h = (i, j) => { let a = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + seed) | 0; a = Math.imul(a ^ (a >>> 13), 1274126177); return ((a ^ (a >>> 16)) >>> 0) / 4294967296; };
  return (x, z) => {
    const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
    return (a + (b - a) * su) * (1 - sv) + (c + (d - c) * su) * sv;
  };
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
    // 落叶交给落叶层画，露出来的水泥地只稍微偏暖（原来整片往落叶色拉 0.4，现在露地的地方应该是浅灰米色）
    roadMat.color.copy(ROAD).lerp(LEAF_GROUND, cur.carpet * 0.15).lerp(ROAD_SNOW, cur.snow * 0.75);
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
  // 光柱从树冠下缘（7.5–10 m）的缝隙斜射下来；黄昏太阳在巷子尽头，光柱往 +z 落约 17 m，顶端 z 不超过 18，落点停在 01 机位前面
  addLightShafts(app, { area: { x: [-3.4, 3.4], y: [7.5, 10], z: [-30, 18] }, count: 14, width: [0.45, 1.3], seed: 5 });

  // 满地落叶在后面（要用到长椅和电动车的位置）。原来这里先用全局 R 撒 4200 个点，再交给 leafCarpet（每片又用 2 次）；
  // 现在改用局部随机数，这里照原样把那些全局随机数消耗掉：03 叶堆的朝向、车和行人的位置都保持不变
  for (let i = 0; i < 4200; i++){ if (R() < 0.5) R(); else { R(); gauss(); } R(); R(); }
  for (let i = 0; i < 4200 * 2; i++) R();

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
  const pileI = leafCarpet(app, pile, { depthWrite: true, fine: true, glow: 1 });
  addLampPools(pileI.material, { radius: 2.4 });

  /* ---------- 路灯、长椅、树间的电动车和单车、停着的车、石碑 ---------- */
  for (const [s, z] of [[-1, -28], [1, -16], [-1, -4], [1, 8], [-1, 20], [1, 32]]) lanternLamp(app, s * 6.5, z, { lightOffset: [-s * 1.1, 0] });   // 光池中心在 ±5.4，半径 2.4，落在铺装以内
  bench(app, 6.4, -22, 0); bench(app, 6.4, 2.2, 0); bench(app, 6.4, 26.2, 0); bench(app, -6.4, -10, Math.PI); bench(app, -6.4, 14, Math.PI);
  // 落叶堆得厚的地方：[x, z, x 向半径, z 向半径]。长椅、停着的汽车顺着 z 摆，电动车和单车横着摆（下面循环里加）
  const heaps = [[6.4, -22, 0.6, 1.2], [6.4, 2.2, 0.6, 1.2], [6.4, 26.2, 0.6, 1.2], [-6.4, -10, 0.6, 1.2], [-6.4, 14, 0.6, 1.2],
    [-4.2, -32.6, 1.0, 2.0], [-0.4, -32.9, 1.0, 2.0], [3.6, -32.5, 1.0, 2.0], [6.2, 38.6, 1.0, 2.0]];
  const scooterCols = ['#ece9e2', '#f08a24', '#2b2b2b', '#9cc3d9', '#e6dcc4', '#ece9e2', '#d94f45'];
  let k = 0;
  for (const t of trees.filter(t => t.kind === 'ginkgo')){
    if (R() < 0.45 || t.z > 36 || t.z < -31) continue;
    const v = R() < 0.22 ? bike(['#2f2f2f', '#3f7cc8', '#d64541'][k % 3], true) : scooter(scooterCols[k % scooterCols.length]);
    v.position.set(t.side * rr(5.4, 6.0), GROUND_Y, t.z + rr(1.4, 2.6));
    v.rotation.y = t.side * Math.PI / 2 + rr(-0.35, 0.35);
    world.add(v); k++;
    heaps.push([v.position.x, v.position.z, 0.9, 0.55]);
  }

  /* ---------- 满地落叶：路面落叶层 + 立体叶片 ---------- */
  // 这一段只用局部随机数和噪声，不动全局 R
  // 密度：中间人走的地方薄、露出水泥地；树根一圈、两侧停车带、墙脚、尽头楼脚、长椅和车底下厚
  const { smoothstep: sstep, clamp } = THREE.MathUtils;
  const nA = valueNoise(911), nB = valueNoise(377), nC = valueNoise(5003);
  const fbm = (x, z) => (nA(x / 2.6, z / 2.6) * 0.65 + nB(x / 1.1 + 31, z / 1.1) * 0.35) * 2 - 1;   // −1–1，几米大小的斑块
  const roots = trees.filter(t => t.kind === 'ginkgo');
  const bump = (dx, dz, rx, rz = rx) => Math.exp(-0.5 * ((dx / rx) ** 2 + (dz / rz) ** 2));
  const rootAt = (x, z) => { let m = 0; for (const t of roots){ const dz = z - t.z; if (dz > -3 && dz < 3) m = Math.max(m, bump(x - t.x, dz, 0.8)); } return m; };
  const heapAt = (x, z) => { let m = 0; for (const [hx, hz, rx, rz] of heaps){ const dz = z - hz; if (dz > -6 && dz < 6) m = Math.max(m, bump(x - hx, dz, rx, rz)); } return m; };
  const endWall = (z) => 1 - sstep(z, Z_END + 0.6, Z_END + 4);
  function litterAt(x, z){
    const ax = Math.abs(x);
    let d = 0.36;
    d += 0.26 * bump(ax - ROW, 0, 1.3);                                  // 树行一带
    d += 0.5 * sstep(ax, 5.3, 7.7);                                      // 停车带、墙脚
    d -= 0.18 * bump(x - 0.35 * Math.sin(z * 0.085 + 1.2), 0, 1.5);      // 中线踩薄的一条，随 z 稍稍蜿蜒
    d += 0.5 * endWall(z);                                               // 尽头楼脚
    d += 0.42 * rootAt(x, z) + 0.3 * heapAt(x, z);
    d += 0.3 * bump(x + 1, Math.max(0, Math.abs(z - 3.5) - 1.5), 0.9);  // 03 机位前景，接上那堆翘边落叶
    d += 0.18 * fbm(x, z);
    return clamp(d, 0, 1);
  }
  // 色调：路边、墙脚、楼脚堆的是落了几天的旧叶，偏橙褐；树根下是新落的，偏柠檬黄；再加大斑块的随机起伏
  const toneAt = (x, z) => 0.1 * sstep(Math.abs(x), 6, 7.7) + 0.08 * endWall(z) - 0.07 * rootAt(x, z) + 0.08 * (nC(x / 3.3, z / 3.3) * 2 - 1);
  addLeafLitter(app, roadMat, { rect: [-ALLEY, -LEN / 2, ALLEY, LEN / 2], density: litterAt, tone: toneAt });
  // 草地上（路边灌木底下、楼间空地）零星一些，离路越远越少
  addLeafLitter(app, lawnMat, { rect: [-W / 2, -LEN / 2, W / 2, LEN / 2], res: 0.4,
    density: (x, z) => Math.abs(x) < ALLEY - 0.1 ? 0 : clamp(0.1 + 0.45 * Math.exp(-(Math.abs(x) - ALLEY) / 2.4) + 0.15 * fbm(x, z), 0, 1),
    tone: (x, z) => 0.06 + 0.08 * (nC(x / 3.3, z / 3.3) * 2 - 1) });

  // 立体叶片：平贴的低模叶子，按同一张密度图撒，再在树根一圈、路边墙脚、长椅和车底下加几层（微微翘起，像堆起来的）
  // 不写深度、按 z 排序（见 leafCarpet 的说明）。约 7500 片 × 11 面 ≈ 8.3 万面，不投影
  const rl = mulberry32(4401), rlr = (a, b) => a + (b - a) * rl();
  const rlg = () => { let u = 0, v = 0; while (!u) u = rl(); while (!v) v = rl(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const GOLD = ['#f6c83a', '#efb52a', '#f9da62', '#e6a524', '#f3c640', '#ead06a'], GREENISH = ['#cfc54c', '#bdbb4a'], BROWN = ['#d98a34', '#c7772f', '#b9692c'];
  const pick = (a) => a[Math.floor(rl() * a.length)];
  // 约 6% 带点绿，8% 橙褐（旧叶多的地方最多到 18%），其余金黄
  const leafCol = (x, z) => { const u = rl(), old = clamp(toneAt(x, z) * 3, 0, 0.5); return u < 0.06 ? pick(GREENISH) : u < 0.14 + 0.2 * old ? pick(BROWN) : pick(GOLD); };
  const flat = [];
  const put = (x, z, s, tilt = 0) => {
    x = clamp(x, -ALLEY + 0.08, ALLEY - 0.08);
    if (z < Z_END + 0.2 || z > 42.9) return;
    flat.push({ x, y: GROUND_Y + 0.004 + rl() * 0.008, z, s, tilt, r: rl() * 6.283, c: leafCol(x, z) });
  };
  for (let n = 0, m = 0; m < 4600 && n < 80000; n++){                   // 按密度撒：密度高的地方叶子多
    const x = rlr(-ALLEY + 0.1, ALLEY - 0.1), z = rlr(Z_END + 0.3, 42.8);
    if (rl() < Math.pow(litterAt(x, z), 1.5)){ put(x, z, rlr(0.2, 0.34), rl() < 0.25 ? 0.3 : 0); m++; }
  }
  for (const t of roots){                                                // 树根一圈
    if (t.z < Z_END + 0.5 || t.z > 42.5) continue;
    for (let i = 0; i < 40; i++){ const a = rl() * 6.283, r = 0.3 + Math.min(Math.abs(rlg()) * 0.5, 1.3); put(t.x + Math.cos(a) * r, t.z + Math.sin(a) * r, rlr(0.2, 0.32), 0.35); }
  }
  for (let i = 0; i < 800; i++){ const s = rl() < 0.5 ? -1 : 1; put(s * (ALLEY - 0.08 - Math.abs(rlg()) * 0.4), rlr(Z_END + 0.3, 42.8), rlr(0.2, 0.32), 0.35); }   // 路边墙脚
  for (let i = 0; i < 160; i++) put(rlr(-ALLEY, ALLEY), Z_END + 0.25 + Math.abs(rlg()) * 0.5, rlr(0.2, 0.32), 0.35);   // 尽头楼脚
  for (const [hx, hz, rx, rz] of heaps) for (let i = 0; i < 24; i++) put(hx + rlg() * rx, hz + rlg() * rz, rlr(0.2, 0.32), 0.3);   // 长椅、车底下
  const carpetI = leafCarpet(app, flat, { rng: rl, glow: 1 });
  addLampPools(carpetI.material, { radius: 2.4 });
  parkedCar(app, '#2f3e5c', -4.2, -32.6, 0.05); parkedCar(app, '#c9c6bf', -0.4, -32.9, -0.04); parkedCar(app, '#8c2b2b', 3.6, -32.5, 0.08);
  parkedCar(app, '#ecebe6', 6.2, 38.6, 0.02);
  stoneSign(app, { title: '银杏道', sub: 'GINKGO AVENUE · HUST', x: -5.6, z: 41.6, rotY: 0.25 });

  /* ---------- 人：站着拍、蹲着拍、坐在落叶里，再加几位路人和推车的人 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', 0.7, -13.5, Math.PI, 'stand');
  photographer(app, '#e9e2d4', '#2f3340', 1.9, -15.8, -2.3, 'crouch');
  photographer(app, '#3a3a3f', '#25262b', -1.3, -17.6, 0.4, 'sit');
  photographer(app, '#7a5a44', '#2b2b2b', -2.6, 6.5, 2.6, 'stand');
  // 走路的人：骨骼动画，腿和手臂按步态摆动；推车的人手扶车把，车挂在他的 group 里
  const walkers = [
    { w: walker(app, { seed: 11, coat: '#2b2b30', pants: '#2b2b2b', bike: bike('#2f2f2f', true), phase: 0 }), x: 2.2, z: 10, dir: -1, speed: 0.55 },
    { w: walker(app, { seed: 12, coat: '#c9b79a', pants: '#3b4a6b', bag: 'backpack', phase: 1.3 }), x: -0.5, z: -6, dir: 1, speed: 0.9 },
    { w: walker(app, { seed: 13, coat: '#4b5563', pants: '#2e2e33', bag: 'backpack', phase: 2.1 }), x: 0.9, z: 22, dir: -1, speed: 0.85 },
    { w: walker(app, { seed: 14, coat: '#e9e4da', pants: '#5a4a3a', phase: 0.7 }), x: 3.0, z: -24, dir: 1, speed: 0.75 },
    { w: walker(app, { seed: 15, coat: '#f2c230', pants: '#2f3542', bag: 'backpack', phase: 2.9 }), x: -3.0, z: 30, dir: -1, speed: 1.0 },
  ];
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
      const g = w.w.group;
      g.position.set(w.x, GROUND_Y, w.z); g.rotation.y = w.dir > 0 ? 0 : Math.PI;
      g.scale.setScalar(Math.max(edgeFade(w.z), 0.001));
      w.w.step(dt, w.speed);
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
