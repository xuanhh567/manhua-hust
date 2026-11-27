// 场景入口：华科法桐道
import { createApp } from '../../engine/core.js';
import { SEASON, TOD, state } from '../../engine/season.js';
import { build, particles, GROUND_Y, X0, X1, Z0, Z1 } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm } from './spots.js';

// 太阳按真实方位摆：场景 -z 是启明路往北（偏东 6°）。引擎的时段表里太阳在场景 -z 一侧，在这里就跑到北边去了，
// 所以只在这个页面里改写 TOD 的太阳方向（各场景是各自打包的，不影响别的场景）。高度角沿用引擎原值，只改方位：
//   白天 10:30 太阳在方位约 150°（南偏东），黄昏 16:52 在方位约 240°（西南偏西）；方位换成场景坐标要减去路的 6°
const ROT = 6;
function sunDir(az, y){
  const a = (az - ROT) * Math.PI / 180, h = Math.sqrt(1 - y * y);
  return [Math.sin(a) * h, y, -Math.cos(a) * h];
}
TOD.day.dir = sunDir(150, TOD.day.dir[1]);
TOD.dusk.dir = sunDir(240, TOD.dusk.dir[1]);

// 默认画面是「秋天金黄的法桐 + 蓝天」：网址没指定季节、时段时，用秋天白天（按钮状态跟着改）
const [se, td] = (location.hash || '').slice(1).split('-');
const press = (attr, val) => document.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
if (!SEASON[se]){ state.season = 'autumn'; press('data-season', 'autumn'); }
if (!TOD[td]){ state.tod = 'day'; press('data-tod', 'day'); }

createApp({
  bounds: { x: [X0, X1], z: [Z0, Z1] },   // 自由视角不走出底座
  title: '漫画华科 · 法桐道',
  coords: '30.5152°N 114.4268°E',
  groundY: GROUND_Y,
  home, spots, roam, roamPeriod, roamFov, roamMm,
  particles,
  build,
  fog: { orbit: [120, 320], close: [40, 210] },
});
