// 场景入口：华科法桐道
import { createApp } from '../../engine/core.js';
import { SEASON, TOD, state } from '../../engine/season.js';
import { build, particles, GROUND_Y } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm } from './spots.js';

// 默认画面是「秋天金黄的法桐 + 蓝天」：网址没指定季节、时段时，用秋天白天（按钮状态跟着改）
const [se, td] = (location.hash || '').slice(1).split('-');
const press = (attr, val) => document.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
if (!SEASON[se]){ state.season = 'autumn'; press('data-season', 'autumn'); }
if (!TOD[td]){ state.tod = 'day'; press('data-tod', 'day'); }

createApp({
  title: '漫画华科 · 法桐道',
  coords: '30.51°N 114.41°E',
  groundY: GROUND_Y,
  home, spots, roam, roamPeriod, roamFov, roamMm,
  particles,
  build,
  fog: { orbit: [120, 320], close: [40, 210] },
});
