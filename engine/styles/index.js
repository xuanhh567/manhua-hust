// 画风登记表：每个画风一个文件（见 README.md），在这里 import 并按顺序放进 STYLES
// 顺序就是按钮和 P 键轮换的顺序（三渲二 toon 固定排第一，不用登记）
import ink from './ink.js';
import watercolor from './watercolor.js';
import qinglv from './qinglv.js';

export const STYLES = [ink, watercolor, qinglv];
