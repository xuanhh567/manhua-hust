// 亭子荷塘布局（照用户实拍复刻）：
//   池塘在中间。对岸（南，+z）是四角攒尖的红柱亭，台基一半伸进水里，一串圆形汀步从亭子弯过荷塘到北岸
//   东岸（+x）是鹅卵石小路，岸边一棵大树斜着伸向水面，路外一排高大的落叶树（秋天金黄）
//   西岸（-x）是石砌驳岸和一排香樟；北岸（-z，看亭子的这一侧）是砖路、积雪的灌木和两棵刷白树干的树
//   亭子后面是林子，林子里还有一座六角亭
// 白天的太阳在 -z 一侧，所以全景和机位都从北岸往南看，亭子是顺光的；云挪到了南边的天上
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp, canvasTex } from '../../engine/ctx.js';
import { pavilion, snowy } from '../../engine/pavilion.js';
import { pond, bankRocks, steppingStones, lotus } from '../../engine/pond.js';
import { plantTrees } from '../../engine/ginkgo.js';
import { plantCamphors } from '../../engine/camphor.js';
import { lanternLamp, bench, photographer, person, addLampPools } from '../../engine/props.js';

export const GROUND_Y = 0.05;
export const X0 = -36, X1 = 36, Z0 = -26, Z1 = 44;
export const WATER_Y = -0.5;
export const PAV = { x: -6, z: 11 };          // 池塘亭子
export const HEX = { x: 8, z: 23 };           // 林中六角亭
export const EAST = [17.2, 19.4];             // 东岸鹅卵石路（x 范围）
export const NORTH = [-16.6, -14.6];          // 北岸砖路（z 范围）
export const WEST = [-23.6, -21.8];           // 西岸砖路

// 池岸
const OUTLINE = [[-18, -2], [-16.5, -7.5], [-11, -10.5], [-4, -11.2], [4, -10.6], [11, -9.4], [14.6, -5], [13.6, 1.5], [12.3, 6.5], [7, 9.6], [0, 10.4], [-3, 11.0], [-9, 11.3], [-14, 8.5], [-17.5, 4]];
// 汀步路线（从亭子台阶到北岸）
const STONE_PATH = [[-6, 8.0], [-4.8, 5.6], [-4.7, 2.9], [-6.2, 0.4], [-7.8, -2.4], [-7.7, -5.4], [-6.4, -8.1], [-5.8, -10.7]];

// 一块铺装：x 范围、z 范围、顶面高度
function slab(app, mat, [x0, x1], [z0, z1], top, h = 0.12){
  const m = mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), mat, false, true);
  m.position.set((x0 + x1) / 2, top - h / 2, (z0 + z1) / 2); app.world.add(m); return m;
}
// 路面纹理：鹅卵石拼花 / 深灰砖
function pathTex(kind){
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), r = mulberry32(kind === 'pebble' ? 31 : 32);
  if (kind === 'pebble'){
    g.fillStyle = '#b9b1a3'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 260; i++){
      const v = 150 + Math.floor(r() * 70);
      g.fillStyle = `rgb(${v},${v - 8},${v - 18})`;
      g.beginPath(); g.ellipse(r() * 128, r() * 128, 2 + r() * 3, 1.5 + r() * 2, r() * 3, 0, 6.283); g.fill();
    }
  } else {
    g.fillStyle = '#5b5b5e'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++){
      const v = 92 + Math.floor(r() * 26);
      g.fillStyle = `rgb(${v},${v},${v + 4})`;
      g.fillRect(x * 32 + (y % 2) * 16 + 1, y * 16 + 1, 30, 14);
    }
  }
  const t = canvasTex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

export function build(app){
  const { world, scene } = app;
  const { M, Q, P, S, E } = tmp;

  // 天上的云原来在北边（-z），镜头朝南看时看不到：整体挪到南边
  for (const c of scene.children) if (c.isGroup && c.userData.v !== undefined) c.position.z = -c.position.z + 30;

  /* ---------- 底座、地面、池子 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, Z1 - Z0 + 0.6), toon('#8d5d3d'), false, true);
  base.position.set((X0 + X1) / 2, -2.9, (Z0 + Z1) / 2); world.add(base);
  const lawnMat = toon('#8fca68'), wallMat = toon('#8a857b');
  addLampPools(lawnMat);

  // 汀步
  const sc = new THREE.CatmullRomCurve3(STONE_PATH.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const N = Math.round(sc.getLength() / 0.82);
  const stones = [];
  const sr = mulberry32(88);
  for (let i = 0; i <= N; i++){
    const p = sc.getPointAt(i / N), tg = sc.getTangentAt(i / N);
    const off = (sr() - 0.5) * 0.35;
    stones.push({ x: p.x - tg.z * off, z: p.z + tg.x * off, r: 0.42 + sr() * 0.1, dy: (sr() - 0.5) * 0.04 });
    // 有几处两块并排
    if (i % 5 === 2) stones.push({ x: p.x - tg.z * 0.95, z: p.z + tg.x * 0.95, r: 0.4 + sr() * 0.08, dy: -0.02 });
  }
  const pd = pond(app, {
    outline: OUTLINE, rect: [X0, X1, Z0, Z1], groundMat: lawnMat, wallMat, waterY: WATER_Y, depth: 1.3,
    iceHoles: [...stones.map(s => ({ x: s.x, z: s.z, r: s.r * 0.6 })), { x: PAV.x, z: PAV.z, r: 3.0 }],
  });
  steppingStones(app, stones, { top: WATER_Y + 0.3, bottom: -1.3 });

  /* ---------- 路 ---------- */
  const pebbleMat = toon(0xffffff, { map: pathTex('pebble') }), brickMat = toon(0xffffff, { map: pathTex('brick') }), curbMat = toon('#d9d4c8');
  for (const m of [pebbleMat, brickMat]) addLampPools(m);
  const tiled = (mat, w, l, rep = 1.6) => { const m2 = mat.clone(); m2.map = mat.map.clone(); m2.map.needsUpdate = true; m2.map.repeat.set(w / rep, l / rep); addLampPools(m2); return m2; };
  const paths = [];
  const addPath = (mat, xr, zr, top = GROUND_Y) => {
    const m2 = tiled(mat, xr[1] - xr[0], zr[1] - zr[0]);
    paths.push(m2); return slab(app, m2, xr, zr, top);
  };
  addPath(pebbleMat, EAST, [Z0, 40]);
  for (const x of EAST) slab(app, curbMat, [x - 0.08, x + 0.08], [Z0, 40], GROUND_Y + 0.06, 0.2);
  addPath(brickMat, [X0, EAST[0]], NORTH);
  addPath(brickMat, WEST, [NORTH[1], 40]);
  addPath(brickMat, [-7.0, -4.6], [-12.6, NORTH[0]]);                  // 北岸到汀步的小路
  addPath(brickMat, [HEX.x - 0.9, HEX.x + 0.9], [12.6, HEX.z - 3.8]);   // 六角亭台阶往北
  addPath(brickMat, [HEX.x - 0.9, EAST[0]], [12.6, 14.4]);
  // 北岸汀步登岸处的石板
  const landMat = snowy(toon('#bdb7aa'), { lo: 0.6 });
  slab(app, landMat, [-7.2, -4.4], [-12.4, -10.9], GROUND_Y + 0.04, 0.3);

  const PEB = C('#ffffff'), SNOWP = C('#eef2f5');
  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    for (const m of paths) m.color.copy(PEB).lerp(SNOWP, cur.snow * 0.55).multiplyScalar(1 + cur.snow * 0.25);
  });

  /* ---------- 亭子 ---------- */
  pavilion(app, { x: PAV.x, z: PAV.z, y: 0, n: 4, rc: 2.3, colH: 2.8, platH: 0.45, base: -1.3, steps: 1, seat: 'red', tile: '#8a4c3c' });
  pavilion(app, { x: HEX.x, z: HEX.z, y: 0, n: 6, rc: 2.0, colH: 2.75, over: 1.1, platH: 0.9, platR: 2.75, steps: 4, seat: 'stone', tile: '#6e3c30' });

  /* ---------- 岸石：沿池岸一圈，亭子台基和汀步登岸处让开 ---------- */
  const rocks = [];
  const rr2 = mulberry32(51);
  pd.pts.forEach((p, i) => {
    if (i % 2) return;
    if (Math.hypot(p.x - PAV.x, p.y - PAV.z) < 3.4) return;
    if (Math.hypot(p.x + 5.8, p.y + 11.2) < 1.6) return;
    rocks.push({ x: p.x + (rr2() - 0.5) * 0.3, y: -0.12 + rr2() * 0.1, z: p.y + (rr2() - 0.5) * 0.3, s: 0.32 + rr2() * 0.28, rot: rr2() * 6.28, tilt: (rr2() - 0.5) * 0.3 });
  });
  bankRocks(app, rocks);

  /* ---------- 荷 ---------- */
  const spots = [];
  const lr = mulberry32(61);
  const stoneD = (x, z) => Math.min(...stones.map(s => Math.hypot(x - s.x, z - s.z)));
  const OPEN = [[5, 1.5, 4.2], [-12.5, -3.5, 2.6]];     // 留几片开阔水面，夏天也看得到倒影
  for (let x = -18; x < 15; x += 0.6) for (let z = -11.5; z < 11.5; z += 0.6){
    const px = x + (lr() - 0.5) * 0.5, pz = z + (lr() - 0.5) * 0.5;
    if (!pd.inside(px, pz) || pd.edgeDist(px, pz) < 0.6) continue;
    if (stoneD(px, pz) < 1.0 || Math.hypot(px - PAV.x, pz - PAV.z) < 3.5) continue;
    if (OPEN.some(([ox, oz, r]) => Math.hypot(px - ox, pz - oz) < r + (lr() - 0.5) * 1.2)) continue;
    spots.push({ x: px, z: pz });
  }
  lotus(app, spots, { waterY: WATER_Y });

  /* ---------- 树 ---------- */
  // 东岸那棵斜伸到水面上的大树（树干刷白）
  plantCamphors(app, [{ x: 15.6, y: 0, z: 3.5, h: 11, r: 5.2, lean: [-3.6, 0.6], seed: 701 }]);
  // 东岸路外一排高大的落叶树（秋天金黄）；北岸两棵刷白树干的树（03 机位从两棵树之间看亭子）；亭子后面几棵
  const gk = [];
  for (const z of [-21, -13, -5, 3, 11, 19, 27, 35]) gk.push({ kind: 'ginkgo', side: 1, x: 22.6 + rr(-0.4, 0.4), y: 0, z: z + rr(-1, 1), h: rr(14, 16), tilt: rr(-0.05, 0.05) });
  gk.push({ kind: 'ginkgo', side: -1, x: -15.95, y: 0, z: -10.9, h: 12.5, tilt: 0.06 });
  gk.push({ kind: 'ginkgo', side: 1, x: -12.44, y: 0, z: -11.8, h: 13, tilt: -0.05 });
  gk.push({ kind: 'ginkgo', side: 1, x: 7.5, y: 0, z: -12.6, h: 13, tilt: 0 });
  for (const [x, z, s] of [[-1.5, 17.5, -1], [-13, 16, 1], [2.5, 30, -1], [-20, 26, 1]]) gk.push({ kind: 'ginkgo', side: s, x, y: 0, z, h: rr(14, 16.5), tilt: rr(-0.05, 0.05) });
  // 两棵常绿的桂花：六角亭边和西岸（plantTrees 里常绿树的团块网格至少要有一个实例，否则会在原点留下一个默认的球）
  gk.push({ kind: 'ever', side: 1, x: HEX.x - 4.6, y: 0, z: HEX.z + 1.5, h: 3.2, tilt: 0 });
  gk.push({ kind: 'ever', side: 1, x: -20.5, y: 0, z: 12.5, h: 3.0, tilt: 0 });
  plantTrees(app, gk);
  // 香樟：西岸一排，南边林子里一片（六角亭四周）
  const cams = [];
  for (let z = -18; z <= 40; z += 8.5) cams.push({ x: -27 + rr(-0.8, 0.8), y: 0, z: z + rr(-1, 1), h: rr(12, 14), r: rr(4.2, 5.2), lean: [1.2, 0] });
  const grove = [[-24, 14], [-9, 21], [0, 23], [-17, 33], [-6, 32], [4, 35], [15, 32], [17, 24], [26, 38], [-2, 40], [12, 40], [-25, 39], [27, 6]];
  for (const [x, z] of grove) cams.push({ x: x + rr(-0.8, 0.8), y: 0, z: z + rr(-0.8, 0.8), h: rr(13, 16), r: rr(4.0, 5.0), lean: [rr(-0.6, 0.6), rr(-0.6, 0.6)] });
  plantCamphors(app, cams);

  /* ---------- 灌木：北岸（03 机位前景）、六角亭四周、西岸 ---------- */
  const shrubs = [];
  const br = mulberry32(73);
  const bush = (x, z, r, f = 0.9) => shrubs.push({ x, z, r, f });   // f：高度和宽度的比，越小越扁
  for (let x = -18.5; x < -8.5; x += 0.75){
    const z = -13.4 + (br() - 0.5) * 0.6;
    if (Math.hypot(x + 15.95, z + 10.9) < 0.9 || Math.hypot(x + 12.44, z + 11.8) < 0.9) continue;
    bush(x, z, 0.5 + br() * 0.25);
    if (br() < 0.6) bush(x + 0.3, z + 0.9 + br() * 0.4, 0.42 + br() * 0.2);
  }
  // 两棵刷白树干和池岸之间再压一排（03 机位的前景）
  for (let x = -17.6; x < -10.6; x += 0.7){
    const z = -10.4 - (x + 14) * 0.18 + (br() - 0.5) * 0.4;
    if (Math.hypot(x + 15.95, z + 10.9) < 0.8 || Math.hypot(x + 12.44, z + 11.8) < 0.8) continue;
    bush(x, z, 0.36 + br() * 0.14, 0.55);
  }
  for (let a = 0; a < 6.28; a += 0.42){
    if (Math.abs(a - 4.71) < 0.75) continue;           // 台阶那一面让开
    bush(HEX.x + Math.cos(a) * 3.6, HEX.z + Math.sin(a) * 3.6, 0.5 + br() * 0.25);
  }
  for (let z = -10; z < 8; z += 1.6) bush(-20.2 + (br() - 0.5) * 0.6, z, 0.42 + br() * 0.2, 0.7);
  const shrubMat = snowy(toon(0xffffff), { lo: 0.3 });
  const shrubI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), shrubMat, shrubs.length);
  const SH = ['#4e7a3c', '#45703a', '#577f40'].map(C);
  shrubs.forEach((b, i) => { M.compose(P.set(b.x, b.r * b.f * 0.6, b.z), Q.setFromEuler(E.set(0, br() * 6, 0)), S.set(b.r * 1.2, b.r * b.f, b.r)); shrubI.setMatrixAt(i, M); shrubI.setColorAt(i, SH[i % 3]); });
  shrubI.castShadow = true; shrubI.receiveShadow = true; world.add(shrubI);

  /* ---------- 路灯、长椅 ---------- */
  lanternLamp(app, PAV.x + 4.2, PAV.z + 1.8, { lightOffset: [-0.8, -0.6] });     // 亭子东边岸上一盏
  for (const x of [-26, -14, -1, 11]) lanternLamp(app, x, NORTH[0] - 0.6, { lightOffset: [0, 1.4] });
  for (const z of [-6, 8, 22, 34]) lanternLamp(app, EAST[1] + 0.6, z, { lightOffset: [-1.4, 0] });
  for (const z of [-1, 15]) bench(app, EAST[1] + 0.7, z, 0);
  for (const x of [-20, 4]) bench(app, x, NORTH[0] - 0.7, Math.PI / 2);

  /* ---------- 人：北岸拍亭子的、亭子里坐着的、东岸路上走的 ---------- */
  photographer(app, '#2c2c30', '#3b3f4a', -3.4, -12.3, 0.15, 'stand');
  const sitter = person(app, '#c94f45', '#2f3340', 'stand'); sitter.position.set(-4.6, 0.45, 11.8); sitter.rotation.y = Math.PI + 0.6;
  const walkers = [
    { g: person(app, '#e9e4da', '#2b2b30'), x: 18.0, z: 10, dir: -1, speed: 0.7, ph: 0 },
    { g: person(app, '#3b4a6b', '#2e2e33'), x: 18.7, z: -8, dir: 1, speed: 0.85, ph: 1.4 },
    { g: person(app, '#d9b8a0', '#2e2e33'), x: -10, z: -15.2, dir: 1, speed: 0.6, ph: 2.2, alongX: true },
  ];
  const ZMIN = Z0 + 2, ZMAX = 38, XMIN = X0 + 2, XMAX = EAST[0] - 0.8;
  const wrap = (v, a, b) => ((v - a) % (b - a) + (b - a)) % (b - a) + a;
  const fade = (v, a, b) => THREE.MathUtils.clamp(Math.min(v - a, b - v) / 2.5, 0.001, 1);
  app.onUpdate((dt, T) => {
    for (const w of walkers){
      const bob = Math.abs(Math.sin(T * w.speed * 5 + w.ph)) * 0.06;
      if (w.alongX){
        w.x = wrap(w.x + w.dir * w.speed * dt, XMIN, XMAX);
        w.g.position.set(w.x, GROUND_Y + bob, w.z); w.g.rotation.y = w.dir > 0 ? Math.PI / 2 : -Math.PI / 2; w.g.scale.setScalar(fade(w.x, XMIN, XMAX));
      } else {
        w.z = wrap(w.z + w.dir * w.speed * dt, ZMIN, ZMAX);
        w.g.position.set(w.x, GROUND_Y + bob, w.z); w.g.rotation.y = w.dir > 0 ? 0 : Math.PI; w.g.scale.setScalar(fade(w.z, ZMIN, ZMAX));
      }
    }
  });
}

// 飘落物的出生区域
export const particles = {
  petal(d, fresh){ d.p.set(rr(-20, 20), fresh ? rr(0.3, 10) : rr(9, 11), rr(12, 30)); d.v = rr(0.3, 0.55); },
  leaf(d, fresh){ const e = R() < 0.55; d.p.set(e ? 22.6 + gauss() * 3 : rr(-20, 4), fresh ? rr(0.3, 13) : rr(10, 14), e ? rr(-22, 36) : rr(14, 32)); d.v = rr(0.55, 1.0); },
  snow(d, fresh){ d.p.set(rr(-30, 30), fresh ? rr(0, 24) : rr(20, 26), rr(-24, 36)); d.v = rr(0.8, 1.4); },
  firefly(d){ const p = R() < 0.6; d.home.set(p ? rr(-16, 13) : rr(-30, 30), rr(0.2, 2.4), p ? rr(-9, 9) : rr(14, 34)); d.p.copy(d.home); },
};
