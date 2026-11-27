// 场景入口：华科校园里的亭子和荷塘
import { createApp } from '../../engine/core.js';
import { SEASON, TOD, state } from '../../engine/season.js';
import { build, particles, GROUND_Y, X0, X1, Z0, Z1 } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm } from './spots.js';

// 默认画面是「雪中的亭子」：网址没指定季节、时段时，用冬天白天（按钮状态跟着改）
const [se, td] = (location.hash || '').slice(1).split('-');
const press = (attr, val) => document.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
if (!SEASON[se]){ state.season = 'winter'; press('data-season', 'winter'); }
if (!TOD[td]){ state.tod = 'day'; press('data-tod', 'day'); }

try {
  createApp({
  bounds: { x: [X0, X1], z: [Z0, Z1] },   // 自由视角不走出底座
    title: '漫画华科 · 亭子荷塘',
    coords: '30.5129°N 114.4106°E',
    groundY: GROUND_Y,
    home, spots, roam, roamPeriod, roamFov, roamMm,
    particles,
    build,
  });
} catch (e){
  // 没有 WebGL 时 createApp 已换成静态图（默认是秋天那张），这里换成冬天
  document.getElementById('s-winter')?.click();
  throw e;
}
