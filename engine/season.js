// 四季和时段：目标值、当前插值、切换
import { THREE, C } from './ctx.js';

export const SEASON = {
  spring: { label: '春', month: '3月', canopy: '#a6d873', cScale: 0.82, mag: '#fbe6ee', mScale: 1.05, lawn: '#8fca68', hedge: '#62a84b', carpet: 0, snow: 0, part: 'petal' },
  summer: { label: '夏', month: '7月', canopy: '#4f9c40', cScale: 1.06, mag: '#4f8f3f', mScale: 1, lawn: '#62ae4a', hedge: '#3f8a3a', carpet: 0, snow: 0, part: 'none' },
  autumn: { label: '秋', month: '11月', canopy: '#f2c23a', cScale: 1, mag: '#c99a3c', mScale: 0.9, lawn: '#b9b35c', hedge: '#6e8f3a', carpet: 1, snow: 0, part: 'leaf' },
  winter: { label: '冬', month: '1月', canopy: '#c9a44a', cScale: 0, mag: '#9b8b74', mScale: 0, lawn: '#edf1f5', hedge: '#dfe7ea', carpet: 0, snow: 1, part: 'snow' },
};
// dir 是指向太阳的方向。白天的太阳从 +x、-z 来，仰角约 50°：
//   两侧楼高 15.6–18.6 m，内侧立面在 x = ±8.3。楼影横过巷子的宽度 = 楼高 × dir.x / dir.y ≈ 0.3 × 楼高 ≈ 4.7–5.6 m，
//   右侧楼的影子只盖到 x ≈ 2.7–3.6；按楼的包围盒逐点算过，z ∈ [-30, 34] 的铺装（±7.8）约 67% 在阳光里（不算树影）。
//   树影的水平方向 (-dir.x, -dir.z) 和巷子成约 21°，是斜的。对比：评审建议的 [0.55, 0.62, -0.56] 只剩 9% 有阳光。
//   左侧楼朝 +x 的立面 dotNL ≈ 0.23，落在中档；右侧楼朝 -x 的立面落在暗档，一侧亮一侧暗。
// ramp：toon 色阶三档（r0 暗档兼投影色、mid 中档、hi 亮档），RGB 0–255，暗档偏冷、亮档偏暖
//   白天和黄昏的亮档比原来再暖一点、暗档再冷一点（地上的光斑偏暖、树影偏蓝紫），中档不动
// fx：光效强度（post.js 和 lightfx.js 用）。rays 屏幕空间光束，bloom 辉光，bloomTh 辉光的亮度阈值（线性亮度），
//   shafts 场景里手绘光柱。黄昏逆光最强；白天只留一点；夜里没有光束，阈值放低让亮灯的窗户和路灯发光
export const TOD = {
  day:   { label: '白天', clock: '10:30', k: '5600K', dir: [0.23, 0.766, -0.6], sun: '#fff1dc', sunI: 2.7, hs: '#b8d4f5', hg: '#a89276', hI: 1.15, top: '#5aa9e6', hor: '#d4ecf8', bot: '#cfe0ee', fog: '#d3e6f0', glow: '#fff1d0', night: 0,
    ramp: { r0: [47, 56, 97], mid: [190, 182, 176], hi: [255, 248, 234] },
    fx: { rays: 0.3, bloom: 0.25, bloomTh: 0.9, shafts: 0.35 } },
  dusk:  { label: '黄昏', clock: '16:52', k: '3600K', dir: [0.04, 0.48, -0.88], sun: '#ffb066', sunI: 3.0, hs: '#a59bd8', hg: '#54405e', hI: 0.95, top: '#6f7fc9', hor: '#ffc08a', bot: '#8f7f8a', fog: '#efb8a8', glow: '#ffb36b', night: 0.28,
    ramp: { r0: [58, 46, 101], mid: [210, 160, 150], hi: [255, 234, 204] },
    fx: { rays: 1.0, bloom: 0.55, bloomTh: 0.66, shafts: 1.0 } },
  night: { label: '夜晚', clock: '21:10', k: '2700K', dir: [0.3, 0.82, 0.2], sun: '#9fb3ff', sunI: 0.5, hs: '#34477c', hg: '#1c1a26', hI: 0.7, top: '#0a1230', hor: '#27315f', bot: '#141a2c', fog: '#1e2748', glow: '#cdd8ff', night: 1,
    ramp: { r0: [40, 44, 72], mid: [130, 138, 170], hi: [200, 208, 236] },
    fx: { rays: 0, bloom: 0.9, bloomTh: 0.55, shafts: 0 } },
};
export const SNOW = C('#eef3f7');

// mode: orbit | spot | fly-home | roam
export const state = { season: 'autumn', tod: 'dusk', mode: 'orbit', spot: null };
const rampArr = (r) => [...r.r0, ...r.mid, ...r.hi];
export const cur = {
  canopy: C('#f2c23a'), cScale: 1, mag: C('#c99a3c'), mScale: 0.9, lawn: C('#b9b35c'), hedge: C('#6e8f3a'), carpet: 1, snow: 0,
  dir: new THREE.Vector3(0.04, 0.48, -0.88), sun: C('#ffb066'), sunI: 3, hs: C('#a59bd8'), hg: C('#54405e'), hI: 0.95,
  top: C('#6f7fc9'), hor: C('#ffc08a'), bot: C('#8f7f8a'), fog: C('#efb8a8'), glow: C('#ffb36b'), night: 0.28,
  ramp: Float32Array.from(rampArr(TOD.dusk.ramp)),   // toon 色阶：r0、mid、hi 各 RGB（0–255），core 每帧写进 RAMP
  rays: TOD.dusk.fx.rays, bloom: TOD.dusk.fx.bloom, bloomTh: TOD.dusk.fx.bloomTh, shafts: TOD.dusk.fx.shafts,   // 光效强度，见 TOD 的 fx
};
const tc = { canopy: new THREE.Color(), mag: new THREE.Color(), lawn: new THREE.Color(), hedge: new THREE.Color(), sun: new THREE.Color(), hs: new THREE.Color(), hg: new THREE.Color(), top: new THREE.Color(), hor: new THREE.Color(), bot: new THREE.Color(), fog: new THREE.Color(), glow: new THREE.Color(), dir: new THREE.Vector3(), ramp: new Float32Array(9), fx: { rays: 0, bloom: 0, bloomTh: 0.8, shafts: 0 } };
const FX0 = { rays: 0, bloom: 0.25, bloomTh: 0.85, shafts: 0 };
const GREY_SKY = C('#9fb0c0'), GREY_HOR = C('#e2e7ea'), WHITE = C('#ffffff');
// 冬天：雪地朝上，暗部颜色主要来自半球光的天空色 hs，所以压的是 hs；暗档 r0 也往蓝里偏
const WINTER_HS = C('#a9c2ec'), WINTER_R0 = [44, 58, 104];

// dirty > 0 时，各模块重算实例矩阵和颜色这类重活
export const flags = { dirty: 2, snapNext: true };
export function markDirty(){ flags.dirty = 2; }

function computeTargets(){
  const s = SEASON[state.season], t = TOD[state.tod];
  tc.canopy.set(s.canopy); tc.mag.set(s.mag); tc.lawn.set(s.lawn); tc.hedge.set(s.hedge);
  tc.sun.set(t.sun); tc.hs.set(t.hs); tc.hg.set(t.hg); tc.top.set(t.top); tc.hor.set(t.hor); tc.bot.set(t.bot); tc.fog.set(t.fog); tc.glow.set(t.glow);
  tc.dir.set(...t.dir).normalize();
  tc.ramp.set(rampArr(t.ramp));
  Object.assign(tc.fx, FX0, t.fx);   // 没写 fx 的时段（别的场景自己加的）按 FX0：不出光束，辉光很弱
  if (state.season === 'winter'){
    if (state.tod !== 'night'){ tc.top.lerp(GREY_SKY, 0.25); tc.hor.lerp(GREY_HOR, 0.4); tc.fog.lerp(GREY_HOR, 0.4); tc.sun.lerp(WHITE, 0.4); tc.hs.lerp(WINTER_HS, 0.5); }
    // 冬天天色发灰，光束和光柱减弱；白天雪地整片都亮，辉光阈值抬高，免得满地发光
    if (state.tod !== 'night'){ tc.fx.rays *= 0.6; tc.fx.shafts *= 0.5; tc.fx.bloomTh = Math.min(0.97, tc.fx.bloomTh + 0.07); }
    for (let i = 0; i < 3; i++) tc.ramp[i] += (WINTER_R0[i] - tc.ramp[i]) * 0.5;
  }
  return { s, t };
}

export function stepSeason(dt, reduceMotion){
  const { s, t } = computeTargets();
  const k = (reduceMotion || flags.snapNext) ? 1 : 1 - Math.exp(-dt * 2.6);
  if (flags.snapNext){ flags.snapNext = false; flags.dirty = 2; }
  const before = cur.cScale + cur.mScale + cur.carpet + cur.snow + cur.canopy.r + cur.canopy.g + cur.mag.r + cur.mag.g;
  cur.canopy.lerp(tc.canopy, k); cur.mag.lerp(tc.mag, k); cur.lawn.lerp(tc.lawn, k); cur.hedge.lerp(tc.hedge, k);
  cur.cScale += (s.cScale - cur.cScale) * k; cur.mScale += (s.mScale - cur.mScale) * k;
  cur.carpet += (s.carpet - cur.carpet) * k; cur.snow += (s.snow - cur.snow) * k;
  cur.dir.lerp(tc.dir, k).normalize(); cur.sun.lerp(tc.sun, k); cur.sunI += (t.sunI - cur.sunI) * k;
  cur.hs.lerp(tc.hs, k); cur.hg.lerp(tc.hg, k); cur.hI += (t.hI - cur.hI) * k;
  cur.top.lerp(tc.top, k); cur.hor.lerp(tc.hor, k); cur.bot.lerp(tc.bot, k); cur.fog.lerp(tc.fog, k); cur.glow.lerp(tc.glow, k);
  cur.night += (t.night - cur.night) * k;
  cur.rays += (tc.fx.rays - cur.rays) * k; cur.bloom += (tc.fx.bloom - cur.bloom) * k;
  cur.bloomTh += (tc.fx.bloomTh - cur.bloomTh) * k; cur.shafts += (tc.fx.shafts - cur.shafts) * k;
  for (let i = 0; i < 9; i++) cur.ramp[i] += (tc.ramp[i] - cur.ramp[i]) * k;
  // 剩下的差很小时直接对齐目标，再做最后一次重算：季节过渡约 2 秒收尾，不会拖着每帧重算几万个实例
  const rest = Math.max(Math.abs(s.cScale - cur.cScale), Math.abs(s.mScale - cur.mScale), Math.abs(s.carpet - cur.carpet), Math.abs(s.snow - cur.snow),
    Math.abs(tc.canopy.r - cur.canopy.r), Math.abs(tc.canopy.g - cur.canopy.g), Math.abs(tc.canopy.b - cur.canopy.b),
    Math.abs(tc.mag.r - cur.mag.r), Math.abs(tc.mag.g - cur.mag.g), Math.abs(tc.mag.b - cur.mag.b));
  if (rest > 0 && rest < 0.003){
    cur.cScale = s.cScale; cur.mScale = s.mScale; cur.carpet = s.carpet; cur.snow = s.snow;
    cur.canopy.copy(tc.canopy); cur.mag.copy(tc.mag);
    flags.dirty = 2;
    return;
  }
  const after = cur.cScale + cur.mScale + cur.carpet + cur.snow + cur.canopy.r + cur.canopy.g + cur.mag.r + cur.mag.g;
  if (Math.abs(after - before) > 1e-5) flags.dirty = 2;
}
