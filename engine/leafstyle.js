// 树冠叶子形状开关（全局，所有树共用）：'lump' 团团（默认）| 'leaf' 叶片
//   团团：树冠是一团团圆润的云团（三渲二描边），不管远近都是这个样子
//   叶片：树冠全部换成一片片细叶，也不随距离变化
// 取值顺序：网址参数 ?leaf=lump|leaf（截图、分享用，不写进 localStorage）> localStorage 里用户上次点按钮的选择 > 默认 'lump'
// 界面：底部按钮栏的「团团/叶片」按钮、键盘 L（engine/ui.js）；纯净模式下跟着 dock 一起藏
//
// 树模块怎么接：
//   import { getLeafStyle, onLeafStyle } from './leafstyle.js';
//   onLeafStyle((style) => { lumpMesh.visible = style === 'lump'; leafMesh.visible = style === 'leaf'; });
//     onLeafStyle 注册时立即按当前值回调一次（不想要就传 { now: false }），以后每次切换回调一次，返回取消注册的函数
//   切换时 setLeafStyle 还会调 markDirty()：下一帧 app.onApply(cur, dirty) 的 dirty 为真，
//     平时只更新当前形状网格的实例矩阵和颜色就行，切过去的那一帧会补算
//   不要每帧重建几何：两套都在建场景时建好（或者第一次切到叶片时懒建一次），切换只改 visible
import { markDirty } from './season.js';

export const LEAF_STYLES = ['lump', 'leaf'];
export const LEAF_STYLE_LABEL = { lump: '团团', leaf: '叶片' };
const KEY = 'manhua-hust:leaf-style';
const ok = (s) => LEAF_STYLES.includes(s);

let style = 'lump';
try {
  const m = /[?&]leaf=([a-z]+)/.exec(location.search);
  if (m && ok(m[1])) style = m[1];
  else { const v = localStorage.getItem(KEY); if (ok(v)) style = v; }
} catch (e){}

const subs = new Set();
export function getLeafStyle(){ return style; }
export function onLeafStyle(cb, { now = true } = {}){
  subs.add(cb);
  if (now) cb(style);
  return () => subs.delete(cb);
}
// save：是否记进 localStorage（按钮和快捷键是 true）
export function setLeafStyle(s, { save = true } = {}){
  if (!ok(s)) return style;
  if (save){ try { localStorage.setItem(KEY, s); } catch (e){} }
  if (s === style) return style;
  style = s;
  markDirty();
  for (const cb of subs) cb(style);
  return style;
}
export function toggleLeafStyle(){ return setLeafStyle(style === 'lump' ? 'leaf' : 'lump'); }
