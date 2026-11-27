// 东校区商业街布局：照抖音实拍（「华科东校区cbd下雨加夜景」）推测的平面，-z 是巷子深处
//   南边是一块小广场（深灰石砖，外摆桌椅和收起的遮阳伞）；广场北面左边是快餐店（深灰石材、通高橱窗、白色发光字），
//   右边是白色石材的食堂楼（一层实墙上是冷白发光字，二层一条暖黄窗带）；两楼之间往北是一条窄巷，两侧一层是小店、楼上住人或办公；
//   广场西边是两层白楼（咖啡馆、甜品店），东边一排大树、一长排电动车和路灯；巷子尽头是一家超市，再后面是老宿舍楼
// 店名全是虚构的；「厚学食荟」是食堂楼的名字（校内建筑，不是连锁品牌），照实拍保留
import { THREE, C, R, rr, gauss, mulberry32, toon, mesh, tmp } from '../../engine/ctx.js';
import { building } from '../../engine/building.js';
import { plantCamphors } from '../../engine/camphor.js';
import { leafCarpet } from '../../engine/ginkgo.js';
import { lanternLamp, scooter, person, addLampPools } from '../../engine/props.js';
import { createStreet, Batch, storeLights } from '../../engine/storefront.js';
import { wetGround, setWet, addReflector } from '../../engine/wet.js';
import { createRain, weatherButton, weather, precipOn } from '../../engine/rain.js';
import { umbrellaPerson } from '../../engine/umbrella.js';

export const GROUND_Y = 0.1;
export const X0 = -25, X1 = 23, Z0 = -64, Z1 = 31;     // 底座范围
export const LANE = [-3, 3];                            // 窄巷（实拍约 4–5 m，这里放宽到 6 m，给机位留地方）
export const PLAZA_Z = 6;                               // 广场北沿（快餐店和食堂的正面）
export const LANE_END = -40;                            // 巷子尽头超市的正面
export const TREE_X = 15.6;                             // 广场东边那排树

export function build(app){
  const { world } = app;
  const { M, Q, P, S, E } = tmp;

  /* ---------- 底座和地面：整片深灰石砖，湿地面补丁 ---------- */
  const base = mesh(new THREE.BoxGeometry(X1 - X0 + 0.6, 3.2, Z1 - Z0 + 0.6), toon('#5b4a40'), false, true);
  base.position.set((X0 + X1) / 2, -1.6 + GROUND_Y - 0.1, (Z0 + Z1) / 2); world.add(base);
  const STONE = C('#77797d'), STONE_DAY = C('#8d8e90');
  const groundMat = toon('#77797d');
  wetGround(groundMat, { tile: [1.2, 0.6], puddle: 0.4, stretch: 2.4 });
  addLampPools(groundMat, { strength: 0.35, radius: 3.2 });
  const ground = mesh(new THREE.BoxGeometry(X1 - X0, 0.2, Z1 - Z0), groundMat, false, true);
  ground.position.set((X0 + X1) / 2, GROUND_Y - 0.1, (Z0 + Z1) / 2); world.add(ground);
  // 宿舍楼那边的草地
  const lawnMat = toon('#8fca68');
  const lawn = mesh(new THREE.BoxGeometry(X1 - X0, 0.2, 12), lawnMat, false, true);
  lawn.position.set((X0 + X1) / 2, GROUND_Y - 0.08, Z0 + 6); world.add(lawn);

  /* ---------- 街：楼体、店铺、招牌 ---------- */
  const st = createStreet(app);
  const W_HOUSE = '#e6dfd1', W_HOUSE2 = '#ddd5c4';
  const upperWin = (face, extra = {}) => ({ face, y0: 5.1, rows: 2, rowH: 3.0, bay: 2.8, w: 1.5, h: 1.5, lit: 0.5, ...extra });

  // 快餐店：深灰石材，一整层高的通高橱窗，正面朝广场、侧面朝巷子
  st.block({ x0: -15, x1: LANE[0], z0: -8, z1: PLAZA_Z, h: 5.8, wall: '#3e4045', cornice: '#2e3034', roof: '#55575b' });
  const FF_SIGN = { style: 'letters', fg: '#ffffff', text: '韵苑炸鸡' };
  const FF_LOGO = { bg: '#cf4a32', fg: '#fff1d6', text: '炸' };
  st.shop({ at: [-8.6, PLAZA_Z], face: 'z+', w: 11.6, h: 5.6, gTop: 4.0, kind: 'chicken', glow: '#ffd38c', frame: '#2f3135', fascia: '#2a2c30', sign: { ...FF_SIGN, w: 5.6 }, logo: { ...FF_LOGO, side: 'left' } });
  st.shop({ at: [LANE[0], -1], face: 'x+', w: 13.4, h: 5.6, gTop: 4.0, kind: 'chicken', glow: '#ffd38c', frame: '#2f3135', fascia: '#2a2c30', sign: { ...FF_SIGN, w: 4.6 }, logo: { ...FF_LOGO, side: 'right' } });

  // 食堂「厚学食荟」：白色石材两层，一层朝广场是实墙和发光字，二层一条暖黄窗带，顶上一道挑檐
  st.block({ x0: LANE[1], x1: 19, z0: -10, z1: PLAZA_Z, h: 9.4, wall: '#e3e1db', cornice: '#d6d3cb', roof: '#9a968f' });
  st.box(11, 9.65, PLAZA_Z + 0.3, 16.6, 0.45, 1.4, '#efede8');           // 挑檐
  st.box(11, 4.55, PLAZA_Z + 0.12, 16, 0.2, 0.3, '#cfccc4');             // 一二层之间的线脚
  st.letters({ at: [10.6, PLAZA_Z], face: 'z+', y: 2.55, w: 5.4, h: 1.05, text: '厚学食荟', color: '#dbe8ff', reflectK: 0.75 });
  st.ribbon({ at: [11, PLAZA_Z], face: 'z+', w: 15, y0: 5.3, y1: 8.0, kind: 'hall', glow: '#ffcf80' });
  st.ribbon({ at: [LANE[1], -2], face: 'x-', w: 11, y0: 5.3, y1: 8.0, kind: 'hall', glow: '#ffcf80' });
  // 食堂门口的蓝色停车牌
  st.box(6.6, 0.75, PLAZA_Z + 0.9, 0.06, 1.3, 0.06, '#3a3c40');
  st.box(6.6, 1.45, PLAZA_Z + 0.9, 0.62, 0.8, 0.05, '#2b5ea8');

  // 巷子西侧：面馆、书店、水果店、一家打烊的文具店
  st.block({ x0: -13, x1: LANE[0], z0: LANE_END, z1: -9, h: 10.6, wall: W_HOUSE, windows: [upperWin('x+')] });
  st.shop({ at: [LANE[0], -13.2], face: 'x+', w: 6.6, kind: 'noodle', glow: '#ffcf8a', awning: '#b8392d', sign: { style: 'box', bg: '#7d2a22', fg: '#ffe3a8', text: '东九面馆' } });
  st.shop({ at: [LANE[0], -20.4], face: 'x+', w: 6.8, kind: 'books', glow: '#ffe2ae', awning: '#2f5d50', fascia: '#26332e', sign: { style: 'letters', fg: '#fff3d8', text: '喻园书店' } });
  st.shop({ at: [LANE[0], -27.6], face: 'x+', w: 6.6, kind: 'fruit', glow: '#fff3d0', sign: { style: 'box', bg: '#3f8f45', fg: '#ffffff', text: '鲜果切' } });
  st.shop({ at: [LANE[0], -34.6], face: 'x+', w: 6.6, kind: 'print', shutter: 1, sign: { style: 'box', bg: '#e7e2d6', fg: '#38506b', text: '喻园文具' } });
  // 巷子东侧：便利店、奶茶、打印、烧烤
  st.block({ x0: LANE[1], x1: 13, z0: LANE_END, z1: -10.6, h: 10.6, wall: W_HOUSE2, windows: [upperWin('x-')] });
  st.shop({ at: [LANE[1], -14.4], face: 'x-', w: 7.0, kind: 'mart', glow: '#f2fbff', frame: '#e9ebea', sign: { style: 'stripe', fg: '#26476e', stripe: ['#2f7fbf', '#3fb3a3'], text: '24h 便利店', w: 6.6 } });
  st.shop({ at: [LANE[1], -21.6], face: 'x-', w: 6.4, kind: 'tea', glow: '#ffe6b8', awning: '#e0a53a', sign: { style: 'box', bg: '#f2cf4a', fg: '#5a3418', text: '韵苑奶茶' } });
  st.shop({ at: [LANE[1], -28.2], face: 'x-', w: 6.0, kind: 'print', glow: '#eef6ff', sign: { style: 'box', bg: '#2f6fb3', fg: '#ffffff', text: '打印复印' } });
  st.shop({ at: [LANE[1], -34.8], face: 'x-', w: 6.6, kind: 'bbq', glow: '#ffbf7a', awning: '#a83a2c', shutter: 0.35, sign: { style: 'box', bg: '#b8322a', fg: '#ffe9b0', text: '东园烧烤' } });
  // 巷子尽头：超市
  st.block({ x0: -13, x1: 13, z0: LANE_END - 7, z1: LANE_END, h: 7.4, wall: '#e9e5dc', windows: [{ face: 'z+', y0: 4.9, rows: 1, bay: 3, w: 1.6, h: 1.4, lit: 0.6, span: [-13, 13] }] });
  st.shop({ at: [0, LANE_END], face: 'z+', w: 8, kind: 'mart', glow: '#f2fbff', sign: { style: 'box', bg: '#1f5fa8', fg: '#ffffff', text: '东园超市' } });
  st.shop({ at: [-8.4, LANE_END], face: 'z+', w: 6, kind: 'cafe', shutter: 1, sign: { style: 'box', bg: '#d8d2c4', fg: '#6a4a33', text: '修车配钥匙' } });
  st.shop({ at: [8.4, LANE_END], face: 'z+', w: 6, kind: 'tea', glow: '#ffe2c0', sign: { style: 'box', bg: '#e86a8a', fg: '#ffffff', text: '甜品' } });

  // 广场西边的两层白楼：咖啡馆、甜品站
  st.block({ x0: -23, x1: -16, z0: -8, z1: 24, h: 7.6, wall: '#ece8df', windows: [{ face: 'x+', y0: 4.8, rows: 1, bay: 2.6, w: 1.5, h: 1.6, lit: 0.7, span: [-16, 1.5] }, { face: 'z+', y0: 4.8, rows: 1, bay: 2.4, w: 1.4, h: 1.6, lit: 0.7 }] });
  st.shop({ at: [-16, 19.6], face: 'x+', w: 7.6, kind: 'cafe', glow: '#ffcb84', frame: '#2d3a4c', fascia: '#24324a', sign: { style: 'letters', fg: '#ffffff', text: '喻园咖啡' }, logo: { bg: '#2f5f9a', fg: '#ffffff', text: '咖', side: 'left' } });
  st.shop({ at: [-16, 11.8], face: 'x+', w: 6.4, kind: 'tea', glow: '#ffe0b8', awning: '#c84a4a', sign: { style: 'box', bg: '#d64545', fg: '#ffffff', text: '甜品站' } });
  st.shop({ at: [-19.5, 24], face: 'z+', w: 6.4, kind: 'noodle', shutter: 0.75, sign: { style: 'box', bg: '#e7e2d6', fg: '#8a3a2a', text: '韵苑小炒' } });
  st.done();

  // 巷子后面的老宿舍楼
  building(app, { x: -8, z: Z0 + 7, len: 30, depth: 11, floors: 6, face: 1, wall: '#ddd3c2', seed: 51, rotY: -Math.PI / 2 });
  building(app, { x: 15, z: Z0 + 9, len: 18, depth: 11, floors: 5, face: 1, wall: '#d9cdb8', seed: 77, rotY: -Math.PI / 2 });

  /* ---------- 广场东边：树池、一排香樟、电动车、路灯 ---------- */
  const pitMat = toon('#4d3a2e');
  const trees = [];
  for (const z of [9.5, 17, 24.5]){
    const pit = mesh(new THREE.BoxGeometry(1.6, 0.06, 1.6), pitMat, false, true);
    pit.position.set(TREE_X, GROUND_Y + 0.02, z); world.add(pit);
    trees.push({ x: TREE_X + rr(-0.15, 0.15), y: GROUND_Y, z: z + rr(-0.3, 0.3), h: rr(8.5, 9.5), r: rr(3.0, 3.4), lean: [-0.6, 0] });
  }
  trees.push({ x: 20.8, y: GROUND_Y, z: 2, h: 9.5, r: 3.4, lean: [0, 0] });
  plantCamphors(app, trees);
  const scooterCols = ['#ece9e2', '#2b2b2b', '#9cc3d9', '#ece9e2', '#e8a3b5', '#8a8f96', '#d94f45', '#3a3f4a', '#f2d8a0'];
  let k = 0;
  for (let z = 7.4; z < 29.5; z += rr(0.7, 0.9)){
    if (R() < 0.12){ z += rr(0.5, 1.5); continue; }
    const v = scooter(scooterCols[k++ % scooterCols.length]);
    v.position.set(rr(12.8, 13.2), GROUND_Y, z);
    v.rotation.y = -Math.PI / 2 + rr(-0.2, 0.2);
    world.add(v);
  }
  // 食堂墙根两辆
  for (const [x, z] of [[8.6, 6.9], [13.6, 6.9]]){ const v = scooter(scooterCols[k++ % 9]); v.position.set(x, GROUND_Y, z); v.rotation.y = Math.PI + rr(-0.2, 0.2); world.add(v); }
  for (const [x, z] of [[9.6, 9.4], [9.6, 21.4], [-3.4, 27.5], [2.5, -31.3]]){
    lanternLamp(app, x, z);
    addReflector({ pole: [x, z], y0: 3.6, y1: 4.1, r: 0.2, color: C('#ffd49a').multiplyScalar(0.6), kind: 'lamp' });
  }

  /* ---------- 外摆：圆桌、椅子、收起的遮阳伞（合成一个网格） ---------- */
  const fb = new Batch();
  const IRON = '#2c2d30', CLOTH = '#3b3430';
  const cyl = (rt, rb, h, seg = 10) => new THREE.CylinderGeometry(rt, rb, h, seg);
  const put = (geo, col, x, y, z, ry = 0, rx = 0) => { Q.setFromEuler(E.set(rx, ry, 0)); fb.add(geo, M.compose(P.set(x, y, z), Q, S.set(1, 1, 1)), col); };
  const tableTop = cyl(0.45, 0.45, 0.04, 14), tableLeg = cyl(0.03, 0.03, 0.72, 6), tableFoot = cyl(0.28, 0.3, 0.04, 10);
  const seat = new THREE.BoxGeometry(0.42, 0.04, 0.42), back = new THREE.BoxGeometry(0.42, 0.42, 0.03), leg = new THREE.BoxGeometry(0.03, 0.45, 0.03);
  const pole = cyl(0.03, 0.03, 2.6, 6), furl = new THREE.ConeGeometry(0.17, 1.5, 8), umbBase = cyl(0.3, 0.34, 0.12, 12);
  const sets = [[-12.6, 10.5], [-8.6, 12.2], [-12.2, 15.6], [-7.8, 17.4], [-11.4, 20.6], [-6.6, 22.4]];
  for (const [tx, tz] of sets){
    put(tableTop, IRON, tx, 0.82, tz); put(tableLeg, IRON, tx, 0.45, tz); put(tableFoot, IRON, tx, 0.11, tz);
    const n = 3 + (R() < 0.5 ? 1 : 0), a0 = R() * 6.28;
    for (let i = 0; i < n; i++){
      const a = a0 + (i / n) * 6.283 + rr(-0.2, 0.2), cx = tx + Math.cos(a) * 0.78, cz = tz + Math.sin(a) * 0.78;
      const ry = -a + Math.PI / 2;   // 椅背朝外
      put(seat, IRON, cx, 0.47, cz, ry);
      const bx = cx + Math.cos(a) * 0.2, bz = cz + Math.sin(a) * 0.2;
      put(back, IRON, bx, 0.72, bz, ry, 0);
      for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) put(leg, IRON, cx + dx, 0.24, cz + dz);
    }
    // 收起的遮阳伞：竖杆、裹起来的伞布、压重底座
    put(pole, IRON, tx + 0.02, 1.8, tz); put(furl, CLOTH, tx + 0.02, 2.45, tz, 0, Math.PI); put(umbBase, IRON, tx + 0.02, 0.16, tz);
  }
  const furn = new THREE.Mesh(fb.build(), toon(0xffffff, { vertexColors: true }));
  furn.castShadow = true; furn.receiveShadow = true; world.add(furn);

  /* ---------- 落叶：秋天广场上零星几片 ---------- */
  const lr = mulberry32(404), lrr = (a, b) => a + (b - a) * lr();
  const fallen = [];
  for (let i = 0; i < 260; i++){
    const nearTree = lr() < 0.7;
    const x = nearTree ? TREE_X - 1.5 + gauss() * 3.2 : lrr(-14, 10), z = nearTree ? lrr(6, 30) : lrr(6.5, 30);
    if (x > 12.4 && x < 13.8) continue;
    fallen.push({ x, y: GROUND_Y + 0.004, z, s: lrr(0.16, 0.26) });
  }
  for (let i = 0; i < 40; i++) fallen.push({ x: lrr(-2.6, 2.6), y: GROUND_Y + 0.004, z: lrr(-38, 6), s: lrr(0.15, 0.24) });
  leafCarpet(app, fallen);

  /* ---------- 人：撑伞走路的；不下雨时换成不撑伞的 ---------- */
  const COATS = [['#2b2b30', '#2b2b2b'], ['#c9b79a', '#3b4a6b'], ['#4b5563', '#2e2e33'], ['#e9e4da', '#2b2b30'], ['#7a2f2f', '#2f3542'], ['#2f5d8c', '#2f3542'], ['#d9c8b0', '#4a3f38'], ['#1f2a3a', '#2b2b2b']];
  const CANOPY = ['#24252b', '#1f3552', '#dfe8ee', '#b8322a', '#24252b', '#e8c23a', '#2f4f4f', '#5a2e4f'];
  const BAG = [null, '#2b2b30', null, '#3b4a6b', null, '#6b4a33', null, '#2b2b30'];
  // x、z 起点、方向、速度、z 范围
  const walkDefs = [
    [-1.4, -6, 1, 0.95, -38, 29], [1.3, -18, -1, 0.85, -38, 29], [0.2, 8, -1, 1.0, -38, 29], [-0.6, -30, 1, 0.8, -38, 29],
    [1.9, 20, -1, 0.9, -38, 29], [-1.9, 14, 1, 0.75, -38, 29], [5.6, 12, 1, 0.9, 7.5, 29.5], [7.6, 25, -1, 0.85, 7.5, 29.5],
    [0.8, -34, 1, 0.9, -38, 29],
  ];
  const walkers = walkDefs.map(([x, z, dir, speed, zmin, zmax], i) => {
    const [coat, pants] = COATS[i % COATS.length];
    const wet = umbrellaPerson(app, { coat, pants, canopy: CANOPY[i % CANOPY.length], bag: BAG[i % BAG.length], stride: 0.12 + (i % 3) * 0.03 });
    const dry = person(app, coat, pants);
    return { wet, dry, x, z, dir, speed, zmin, zmax, ph: i * 0.9 };
  });
  // 站着的：便利店门口等人的（撑伞）、书店屋檐下躲雨的（不撑伞）、食堂门口看手机的（撑伞）
  const standers = [];
  { const g = umbrellaPerson(app, { coat: '#e9e2d4', pants: '#2f3340', canopy: '#dfe8ee', stride: 0 }); g.position.set(2.0, GROUND_Y, -12.2); g.rotation.y = -1.9; standers.push(g); }
  { const g = umbrellaPerson(app, { coat: '#3a3f4a', pants: '#25262b', canopy: '#24252b', stride: 0 }); g.position.set(9.2, GROUND_Y, 7.6); g.rotation.y = 2.6; standers.push(g); }
  { const g = person(app, '#c6d7e8', '#2b2b30'); g.position.set(-2.5, GROUND_Y, -22.8); g.rotation.y = 1.3; }
  { const g = person(app, '#f2d4dc', '#5a4a3a'); g.position.set(-2.3, GROUND_Y, -12.0); g.rotation.y = 1.7; }

  const edgeFade = (z, a, b) => THREE.MathUtils.clamp(Math.min(z - a, b - z) / 2.0, 0, 1);
  app.onUpdate((dt, T) => {
    const useUmb = weather.amt > 0.5;
    for (const w of walkers){
      const span = w.zmax - w.zmin;
      w.z = ((w.z + w.dir * w.speed * dt - w.zmin) % span + span) % span + w.zmin;
      const f = Math.max(edgeFade(w.z, w.zmin, w.zmax), 0.001);
      const bob = Math.abs(Math.sin(T * w.speed * 5 + w.ph)) * 0.05;
      for (const g of [w.wet, w.dry]){
        g.visible = (g === w.wet) === useUmb;
        g.position.set(w.x + Math.sin(T * 0.4 + w.ph) * 0.15, GROUND_Y + bob, w.z);
        g.rotation.set(0, w.dir > 0 ? 0 : Math.PI, Math.sin(T * w.speed * 5 + w.ph) * 0.025);
        g.scale.setScalar(f);
      }
    }
    for (const g of standers) g.visible = useUmb;
  });

  /* ---------- 雨、开关、湿地面 ---------- */
  createRain(app, { focus: [-1, 0, -6], sceneBox: [48, 22, 76] });
  weatherButton(app);
  let t = 0;
  app.onUpdate((dt) => { t += dt; });
  const SHEEN_NIGHT = C('#3a3f66'), SHEEN_DAY = C('#9aa6b4'), tc = new THREE.Color();
  app.onApply((cur) => {
    lawnMat.color.copy(cur.lawn);
    groundMat.color.copy(STONE_DAY).lerp(STONE, cur.night);
    // 下雨的黄昏天暗得早，店里提早开灯
    storeLights.min = weather.amt * 0.85 * THREE.MathUtils.smoothstep(cur.night, 0.05, 0.25);
    const lights = Math.max(THREE.MathUtils.smoothstep(cur.night, 0.15, 0.9), storeLights.min);
    tc.copy(SHEEN_DAY).lerp(SHEEN_NIGHT, cur.night);
    setWet({ wet: Math.max(weather.wet, weather.snow * 0.2), rain: weather.rain, lights, sheen: tc, snow: cur.snow * 0.85, t });
  });
}

// 飘落物：下雪只在开关打开时下（关掉后雪花落地就不再生成）；落叶从广场东边的树上掉；没有花瓣和萤火虫（商业街）
const HIDE = (d) => { d.p.set(0, -2, 0); d.home.set(0, -2, 0); d.v = 0.5; };
export const particles = {
  petal: HIDE,
  leaf(d, fresh){ d.p.set(TREE_X - 1 + gauss() * 2.6, fresh ? rr(0.3, 10) : rr(7, 11), rr(6, 30)); d.v = rr(0.8, 1.4); },
  snow(d, fresh){ if (!precipOn()) return HIDE(d); d.p.set(rr(-15, 16), fresh ? rr(0, 16) : rr(13, 17), rr(LANE_END, Z1 - 1)); d.v = rr(0.8, 1.4); },
  firefly: HIDE,
};
