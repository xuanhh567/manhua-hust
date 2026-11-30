// 画风开关（全局）：'toon' 三渲二（默认，原来的样子）| engine/styles/ 里登记的其他画风（水墨、水彩）
// 取值顺序：网址参数 ?style=<id>（截图、分享用，不写进 localStorage）> localStorage 里上次的选择 > 'toon'
// 画风只换后期（engine/post.js 的画风通道），场景、树、光照都不动；切换不用重建场景
//
// 画风模块怎么写见 engine/styles/README.md；登记在 engine/styles/index.js
import { STYLES } from './styles/index.js';

export const ART_STYLES = ['toon', ...STYLES.map(s => s.id)];
export const ART_STYLE_LABEL = { toon: '三渲二', ...Object.fromEntries(STYLES.map(s => [s.id, s.label])) };
export const styleDef = (id) => STYLES.find(s => s.id === id) || null;
const KEY = 'manhua-hust:art-style';
const ok = (s) => ART_STYLES.includes(s);

let style = 'toon';
try {
  const m = /[?&]style=([a-z0-9-]+)/.exec(location.search);
  if (m && ok(m[1])) style = m[1];
  else { const v = localStorage.getItem(KEY); if (ok(v)) style = v; }
} catch (e){}

const subs = new Set();
export function getArtStyle(){ return style; }
export function onArtStyle(cb, { now = true } = {}){
  subs.add(cb);
  if (now) cb(style);
  return () => subs.delete(cb);
}
export function setArtStyle(s, { save = true } = {}){
  if (!ok(s)) return style;
  if (save){ try { localStorage.setItem(KEY, s); } catch (e){} }
  if (s === style) return style;
  style = s;
  for (const cb of subs) cb(style);
  return style;
}
// 这台设备画不了的画风：从可选列表里去掉；正用着就换回三渲二（存下的选择一起改掉，免得重开又是它）
const failSubs = new Set();
export function onArtStyleFail(cb){ failSubs.add(cb); }
export function dropArtStyle(id){
  const i = ART_STYLES.indexOf(id);
  if (i < 1) return;
  ART_STYLES.splice(i, 1);
  if (style === id) setArtStyle('toon');
  for (const cb of failSubs) cb(id);
}
// 按登记顺序轮换（dir = 1 下一个，-1 上一个）
export function cycleArtStyle(dir = 1){
  const i = ART_STYLES.indexOf(style);
  return setArtStyle(ART_STYLES[(i + dir + ART_STYLES.length) % ART_STYLES.length]);
}
