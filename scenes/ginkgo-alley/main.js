// 场景入口：华科银杏道（东三区宿舍楼之间的东西向小巷）
import { createApp } from '../../engine/core.js';
import { TOD } from '../../engine/season.js';
import { build, particles, GROUND_Y } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm, bounds } from './spots.js';

// 太阳方位：场景 -z 是巷子朝西（偏北 6°），+x 朝北。引擎时段表的黄昏太阳在场景 -z 一侧，正好落在巷子西头（方位约 279°），照旧；
// 白天的太阳原来在 +x 一侧，在这里就跑到北边去了，所以只在这个页面里把它改成真实方位（10:30 约 150°，南偏东），高度角沿用引擎原值
const ROT = 276.06;
function sunDir(az, y){
  const a = (az - ROT) * Math.PI / 180, h = Math.sqrt(1 - y * y);
  return [Math.sin(a) * h, y, -Math.cos(a) * h];
}
TOD.day.dir = sunDir(150, TOD.day.dir[1]);

createApp({
  bounds,
  title: '漫画华科 · 银杏道',
  coords: '30.5173°N 114.4147°E',
  groundY: GROUND_Y,
  home, spots, roam, roamPeriod, roamFov, roamMm,
  particles,
  build,
  fog: { orbit: [200, 420], close: [40, 240] },
});
