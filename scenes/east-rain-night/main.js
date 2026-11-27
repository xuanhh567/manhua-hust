// 场景入口：华科东校区商业街（「东校区 cbd」）的雨夜
import { createApp } from '../../engine/core.js';
import { SEASON, TOD, state } from '../../engine/season.js';
import { build, particles, GROUND_Y, X0, X1, Z0, Z1 } from './layout.js';
import { home, spots, roam, roamPeriod, roamMm } from './spots.js';

// 默认画面是「秋天的雨夜」：网址没指定季节、时段时，用秋天夜晚（按钮状态跟着改）
const [se, td] = (location.hash || '').slice(1).split('-');
const press = (attr, val) => document.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
if (!SEASON[se]){ state.season = 'autumn'; press('data-season', 'autumn'); }
if (!TOD[td]){ state.tod = 'night'; press('data-tod', 'night'); }

createApp({
  bounds: { x: [X0, X1], z: [Z0, Z1] },   // 自由视角不走出底座
  title: '漫画华科 · 东校区雨夜',
  coords: '30.513°N 114.426°E',
  groundY: GROUND_Y,
  home, spots, roam, roamPeriod, roamMm,
  fog: { orbit: [90, 280], close: [22, 150] },
  particles,
  build,
});
