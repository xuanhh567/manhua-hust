// 四季和时段：目标值、当前插值、切换
import { THREE, C } from './ctx.js';

export const SEASON = {
  spring: { label: '春', month: '3月', canopy: '#a6d873', cScale: 0.82, mag: '#fbe6ee', mScale: 1.05, lawn: '#8fca68', hedge: '#62a84b', carpet: 0, snow: 0, part: 'petal' },
  summer: { label: '夏', month: '7月', canopy: '#4f9c40', cScale: 1.06, mag: '#4f8f3f', mScale: 1, lawn: '#62ae4a', hedge: '#3f8a3a', carpet: 0, snow: 0, part: 'none' },
  autumn: { label: '秋', month: '11月', canopy: '#f2c23a', cScale: 1, mag: '#c99a3c', mScale: 0.9, lawn: '#b9b35c', hedge: '#6e8f3a', carpet: 1, snow: 0, part: 'leaf' },
  winter: { label: '冬', month: '1月', canopy: '#c9a44a', cScale: 0, mag: '#9b8b74', mScale: 0, lawn: '#edf1f5', hedge: '#dfe7ea', carpet: 0, snow: 1, part: 'snow' },
};
export const TOD = {
  day:   { label: '白天', clock: '10:30', k: '5600K', dir: [0.15, 0.92, -0.36], sun: '#fff1dc', sunI: 2.7, hs: '#cfe8ff', hg: '#a89276', hI: 1.15, top: '#5aa9e6', hor: '#d4ecf8', bot: '#b9c7b0', fog: '#d3e6f0', glow: '#fff1d0', night: 0 },
  dusk:  { label: '黄昏', clock: '16:52', k: '3600K', dir: [0.04, 0.48, -0.88], sun: '#ffb066', sunI: 3.0, hs: '#ffd3aa', hg: '#6e5263', hI: 0.85, top: '#6f7fc9', hor: '#ffc08a', bot: '#8f7f8a', fog: '#f3c39e', glow: '#ffb36b', night: 0.28 },
  night: { label: '夜晚', clock: '21:10', k: '2700K', dir: [0.3, 0.82, 0.2], sun: '#9fb3ff', sunI: 0.5, hs: '#34477c', hg: '#1c1a26', hI: 0.6, top: '#0a1230', hor: '#27315f', bot: '#141a2c', fog: '#1e2748', glow: '#cdd8ff', night: 1 },
};
export const SNOW = C('#eef3f7');

// mode: orbit | spot | fly-home | roam
export const state = { season: 'autumn', tod: 'dusk', mode: 'orbit', spot: null };
export const cur = {
  canopy: C('#f2c23a'), cScale: 1, mag: C('#c99a3c'), mScale: 0.9, lawn: C('#b9b35c'), hedge: C('#6e8f3a'), carpet: 1, snow: 0,
  dir: new THREE.Vector3(0.04, 0.48, -0.88), sun: C('#ffb066'), sunI: 3, hs: C('#ffd3aa'), hg: C('#6e5263'), hI: 0.85,
  top: C('#6f7fc9'), hor: C('#ffc08a'), bot: C('#8f7f8a'), fog: C('#f3c39e'), glow: C('#ffb36b'), night: 0.28,
};
const tc = { canopy: new THREE.Color(), mag: new THREE.Color(), lawn: new THREE.Color(), hedge: new THREE.Color(), sun: new THREE.Color(), hs: new THREE.Color(), hg: new THREE.Color(), top: new THREE.Color(), hor: new THREE.Color(), bot: new THREE.Color(), fog: new THREE.Color(), glow: new THREE.Color(), dir: new THREE.Vector3() };
const GREY_SKY = C('#9fb0c0'), GREY_HOR = C('#e2e7ea'), WHITE = C('#ffffff');

// dirty > 0 时，各模块重算实例矩阵和颜色这类重活
export const flags = { dirty: 2, snapNext: true };
export function markDirty(){ flags.dirty = 2; }

function computeTargets(){
  const s = SEASON[state.season], t = TOD[state.tod];
  tc.canopy.set(s.canopy); tc.mag.set(s.mag); tc.lawn.set(s.lawn); tc.hedge.set(s.hedge);
  tc.sun.set(t.sun); tc.hs.set(t.hs); tc.hg.set(t.hg); tc.top.set(t.top); tc.hor.set(t.hor); tc.bot.set(t.bot); tc.fog.set(t.fog); tc.glow.set(t.glow);
  tc.dir.set(...t.dir).normalize();
  if (state.season === 'winter' && state.tod !== 'night'){ tc.top.lerp(GREY_SKY, 0.45); tc.hor.lerp(GREY_HOR, 0.4); tc.fog.lerp(GREY_HOR, 0.4); tc.sun.lerp(WHITE, 0.4); }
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
  const after = cur.cScale + cur.mScale + cur.carpet + cur.snow + cur.canopy.r + cur.canopy.g + cur.mag.r + cur.mag.g;
  if (Math.abs(after - before) > 1e-5) flags.dirty = 2;
}
