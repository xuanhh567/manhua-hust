// 场景入口：华科西十二楼前的玉兰
import { createApp } from '../../engine/core.js';
import { SEASON, TOD, state } from '../../engine/season.js';
import { build, particles, GROUND_Y } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm, bounds } from './spots.js';

// 太阳按真实方位摆：场景 -z 指向方位 83.2°（scene.json 的 geo.rot）。引擎时段表里太阳在场景 -z 一侧，这里就会跑到东边去，
// 所以只在这个页面里改写 TOD 的太阳方向（各场景各自打包，不影响别的场景）。高度角沿用引擎原值，只改方位：
//   白天 10:30 太阳在方位约 150°（南偏东），黄昏 16:52 在方位约 240°（西南偏西）；换成场景坐标要减去 83.2°
const ROT = 83.2;
function sunDir(az, y){
  const a = (az - ROT) * Math.PI / 180, h = Math.sqrt(1 - y * y);
  return [Math.sin(a) * h, y, -Math.cos(a) * h];
}
TOD.day.dir = sunDir(150, TOD.day.dir[1]);
TOD.dusk.dir = sunDir(240, TOD.dusk.dir[1]);

// 默认画面是「玉兰盛开 + 蓝天」：网址没指定季节、时段时，用春天白天（按钮状态跟着改）
const [se, td] = (location.hash || '').slice(1).split('-');
const press = (attr, val) => document.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
if (!SEASON[se]){ state.season = 'spring'; press('data-season', 'spring'); }
if (!TOD[td]){ state.tod = 'day'; press('data-tod', 'day'); }

try {
  createApp({
    bounds,
    title: '漫画华科 · 西十二玉兰',
    coords: '30.51°N 114.40°E',
    groundY: GROUND_Y,
    home, spots, roam, roamPeriod, roamFov, roamMm,
    particles,
    build,
    // 场景 116 × 202 m，全景镜头离得远，雾推远一些
    fog: { orbit: [170, 400], close: [40, 220] },
  });
} catch (e){
  // 没有 WebGL 时 createApp 已换成静态图（默认是秋天那张），这里换成春天
  document.getElementById('s-spring')?.click();
  throw e;
}
