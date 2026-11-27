// 场景入口：华科银杏道
import { createApp } from '../../engine/core.js';
import { build, particles, GROUND_Y } from './layout.js';
import { home, spots, roam, roamPeriod, roamFov, roamMm, bounds } from './spots.js';

createApp({
  bounds,
  title: '漫画华科 · 银杏道',
  coords: '30.51°N 114.41°E',
  groundY: GROUND_Y,
  home, spots, roam, roamPeriod, roamFov, roamMm,
  particles,
  build,
});
