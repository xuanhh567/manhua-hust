// 场景入口：华科西十二楼前的玉兰
import { createApp } from '../../engine/core.js';
import { SEASON, TOD, state } from '../../engine/season.js';
import { build, particles, GROUND_Y } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm, bounds } from './spots.js';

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
  });
} catch (e){
  // 没有 WebGL 时 createApp 已换成静态图（默认是秋天那张），这里换成春天
  document.getElementById('s-spring')?.click();
  throw e;
}
