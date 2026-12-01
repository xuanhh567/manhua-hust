// 主页地图页面：把精简地图数据、场景摘要和前端脚本（map/client.js，esbuild 打包）拼成一个单文件 HTML
//   build.mjs 用它写 docs/index.html；tools/calibrate.mjs 用它现场生成标定页面（多一个 __CALIB__ 接口前缀）
import { build } from 'esbuild';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { buildMapData } from './data.mjs';

/* ---------- 场景摘要 ---------- */
// 缩略图压到 480×300 左右再内嵌（原图 1280×800 每张 200 KB，五六个场景就超出页面预算）
// 用 python3 + Pillow 压，没有就用 ffmpeg，都没有就原样内嵌
const thumbCache = new Map();
function thumbData(file){
  const key = file + ':' + statSync(file).mtimeMs;
  if (thumbCache.has(key)) return thumbCache.get(key);
  let buf = null;
  try {
    buf = execFileSync('python3', ['-c', 'import sys,io\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGB")\nim.thumbnail((480,300),Image.LANCZOS)\nb=io.BytesIO()\nim.save(b,"JPEG",quality=74,optimize=True,progressive=True)\nsys.stdout.buffer.write(b.getvalue())', file], { maxBuffer: 8 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {}
  if (!buf || !buf.length) try {
    buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=480:-2', '-q:v', '5', '-f', 'mjpeg', '-'], { maxBuffer: 8 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {}
  if (!buf || !buf.length) buf = readFileSync(file);
  const url = 'data:image/jpeg;base64,' + buf.toString('base64');
  thumbCache.set(key, url);
  return url;
}

// 读 scenes/<id>/scene.json：名字、简介、geo、extent、landmarks、缩略图
export function loadScenes(root = '.'){
  const dir = join(root, 'scenes');
  return readdirSync(dir).filter(d => existsSync(join(dir, d, 'scene.json'))).sort().map(d => {
    const m = JSON.parse(readFileSync(join(dir, d, 'scene.json'), 'utf8'));
    const tf = join(dir, d, 'stills', `${m.thumb || 'autumn-dusk'}.jpg`);
    return {
      id: m.id || d,
      name: m.name || String(m.title || d).replace(/^漫画华科\s*[·・]\s*/, ''),
      title: m.title || d, description: m.description || '',
      geo: m.geo || null, extent: m.extent || null, landmarks: m.landmarks || [],
      thumb: existsSync(tf) ? thumbData(tf) : '',
    };
  });
}

let dataCache = null;
export function mapData(root = '.'){
  const src = join(root, 'map', 'osm', 'hust.geojson');
  const t = statSync(src).mtimeMs;
  if (!dataCache || dataCache.t !== t) dataCache = { t, data: buildMapData(src) };
  return dataCache.data;
}

async function bundle(root){
  const r = await build({ entryPoints: [join(root, 'map', 'client.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none' });
  return r.outputFiles[0].text;
}
const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// 生成整页 HTML。api：标定服务的接口前缀（只有 calibrate.mjs 传）
export async function renderMapPage({ root = '.', api = null, scenes = loadScenes(root), data = mapData(root) } = {}){
  const js = (await bundle(root)).replace(/<\/script/gi, '<\\/script');
  return PAGE
    .replace('/*__DATA__*/', () => `window.__MAP__=${json(data)};window.__SCENES__=${json(scenes)};${api ? `window.__CALIB__=${json(api)};` : ''}`)
    .replace('/*__BUNDLE__*/', () => js);
}

const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>漫画华科</title>
<meta name="description" content="真实华科校园的漫画地图：点图钉进入用代码复刻的三渲二校园场景">
<!-- 标题手写体异步加载（写法同 engine/template.html）：连不上 Google Fonts 就一直用系统字体 -->
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=ZCOOL+KuaiLe&display=swap" media="print" onload="this.media='all';window.__fontCss=true;window.dispatchEvent(new Event('fontcssload'))">
<style>
/* 漫画纸片：米色纸、深棕墨线、偏移阴影、金黄高亮。单一画风，不分深浅主题 */
:root{
  --paper:#fbf5e6; --ink:#2b211d; --gold:#f0b429; --gold-soft:#fde7b0; --muted:#6f5f52; --ground:#efe4cc;
  --font-display:"ZCOOL KuaiLe","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
  --font-body:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif;
  --font-data:ui-monospace,"SFMono-Regular",Menlo,Consolas,"Liberation Mono",monospace;
  --sat:env(safe-area-inset-top,0px); --sab:env(safe-area-inset-bottom,0px); --sal:env(safe-area-inset-left,0px); --sar:env(safe-area-inset-right,0px);
  color-scheme:light;
}
[hidden]{display:none!important}
html,body{height:100%}
body{margin:0;background:var(--ground);color:var(--ink);font-family:var(--font-body);overflow:hidden;-webkit-font-smoothing:antialiased;overscroll-behavior:none}
#map{position:fixed;inset:0;display:block;touch-action:none;outline:none;-webkit-user-select:none;user-select:none;cursor:grab}
#map:active{cursor:grabbing}
.panel{background:var(--paper);border:2px solid var(--ink);border-radius:10px;box-shadow:3px 3px 0 var(--ink)}
button{font:inherit;color:var(--ink)}
button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #3b7bd6;outline-offset:2px}
.solo,a.solo:visited{color:var(--ink)}
.solo{font-size:14px;font-weight:700;background:var(--paper);border:2px solid var(--ink);border-radius:10px;box-shadow:3px 3px 0 var(--ink);padding:7px 12px;cursor:pointer;line-height:1.15;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px}
.solo:hover{background:var(--gold-soft)}
.solo.gold,.solo.hot{background:var(--gold)}
.solo:disabled{opacity:.45;cursor:default;box-shadow:1px 1px 0 var(--ink)}
.solo:active:not(:disabled){transform:translate(2px,2px);box-shadow:1px 1px 0 var(--ink)}

.title{position:fixed;z-index:3;top:calc(var(--sat) + 14px);left:calc(var(--sal) + 16px);padding:8px 14px 9px;transform:rotate(-1.2deg);max-width:calc(100% - 140px)}
.title h1{margin:0;font-family:var(--font-display);font-weight:400;font-size:30px;line-height:1.05;letter-spacing:.06em}
.title p{margin:3px 0 0;font-size:13px;color:var(--muted);letter-spacing:.04em}
.editing .title{background:var(--gold-soft)}

/* 场景列表 */
#sideBtn{display:none}
#side{position:fixed;z-index:2;left:calc(var(--sal) + 16px);top:calc(var(--sat) + 96px);width:236px;max-height:calc(100% - var(--sat) - var(--sab) - 170px);overflow:auto;padding:10px 10px 12px}
#side h2{margin:6px 4px 6px;font-size:13px;font-weight:700;color:var(--muted);letter-spacing:.06em}
#side ul{list-style:none;margin:0 0 6px;padding:0;display:flex;flex-direction:column;gap:6px}
#side .item{display:flex;align-items:center;gap:9px;width:100%;padding:5px 8px 5px 5px;background:#fff;border:2px solid var(--ink);border-radius:8px;cursor:pointer;text-align:left;font-size:14px;font-weight:700;touch-action:none}
#side .item:hover{background:#fff8e2}
#side .item.on{background:var(--gold-soft)}
#side .item img,#side .item .ph{width:48px;height:30px;object-fit:cover;border-radius:4px;border:1.5px solid var(--ink);flex:none;background:repeating-linear-gradient(45deg,#eadfc8 0 4px,#f6eedb 4px 8px)}
#side .item .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#side .item.drag{cursor:grab;border-style:dashed}
#side .dot{width:9px;height:9px;border-radius:50%;background:#d94f45;border:1.5px solid var(--ink);flex:none}
#side .empty{font-size:13px;color:var(--muted);padding:2px 4px}
#side .foot{margin:8px 4px 0;font-size:12px;color:var(--muted);line-height:1.5}
#side .foot a{color:var(--ink)}

/* 场景图钉：金色水滴头，尖端对准场景范围的中心（client.js 把按钮放在尖端上方 32px）；名字贴在右边 */
#pins{position:fixed;inset:0;z-index:1;pointer-events:none}
.mpin{position:absolute;left:0;top:0;pointer-events:auto;display:flex;align-items:flex-end;gap:0;padding:0;background:none;border:0;cursor:pointer;will-change:transform}
.mpin .head{position:relative;flex:none;width:26px;height:26px;margin:0 0 0 -13px}
.mpin .head::before{content:'';position:absolute;inset:0;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:var(--gold);border:2px solid var(--ink);box-shadow:2px 2px 0 var(--ink)}
.mpin .head::after{content:'';position:absolute;left:8px;top:7px;width:7px;height:7px;border-radius:50%;background:var(--paper);border:2px solid var(--ink)}
.mpin .nm{transform:translate(4px,-3px);font-size:13px;font-weight:700;background:var(--paper);border:2px solid var(--ink);border-radius:999px;box-shadow:2px 2px 0 var(--ink);padding:2px 9px;white-space:nowrap}
.mpin:hover .nm,.mpin.on .nm{background:var(--gold)}
.editing .mpin{pointer-events:none;opacity:.9}

/* 场景卡片 */
#card{position:fixed;z-index:4;top:calc(var(--sat) + 16px);right:calc(var(--sar) + 16px);width:300px;max-width:calc(100% - 32px);padding:12px 14px 14px;display:flex;flex-direction:column;gap:10px}
#card img{display:block;width:100%;aspect-ratio:16/10;object-fit:cover;border:2px solid var(--ink);border-radius:8px}
#card h2{margin:0;font-family:var(--font-display);font-weight:400;font-size:23px;letter-spacing:.04em}
#card p{margin:0;font-size:14px;line-height:1.65}
#card .txt{display:flex;flex-direction:column;gap:6px}
#card .note{font-size:13px;color:var(--muted)}
#card .row{display:flex;gap:10px;align-items:center}
#cClose{position:absolute;top:-12px;right:-12px;width:32px;height:32px;padding:0;border-radius:50%;font-size:18px}

/* 地图控件 */
.ctl{position:fixed;z-index:2;right:calc(var(--sar) + 16px);bottom:calc(var(--sab) + 40px);display:flex;flex-direction:column;gap:10px;align-items:flex-end}
.ctl .zoom{display:flex;flex-direction:column;overflow:hidden;padding:0}
.ctl .zoom button{width:40px;height:38px;border:0;background:transparent;font-size:22px;font-weight:700;cursor:pointer;line-height:1}
.ctl .zoom button+button{border-top:2px solid var(--ink)}
.ctl .zoom button:hover{background:var(--gold-soft)}
.foot-l{position:fixed;z-index:2;left:calc(var(--sal) + 16px);bottom:calc(var(--sab) + 10px);display:flex;flex-direction:column;align-items:flex-start;gap:6px;pointer-events:none}
.scale{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;background:rgba(251,245,230,.8);padding:2px 6px;border-radius:6px}
#scaleBar{height:6px;border:2px solid var(--ink);border-top:0;min-width:20px}
#cursor{font-family:var(--font-data);font-size:12px;background:var(--paper);border:2px solid var(--ink);border-radius:8px;box-shadow:2px 2px 0 var(--ink);padding:3px 8px;font-variant-numeric:tabular-nums;white-space:nowrap}
.attr{margin:0;font-size:11px;color:var(--muted);background:rgba(251,245,230,.85);padding:2px 6px;border-radius:6px;pointer-events:auto}
.attr a{color:var(--ink)}
.toast{position:fixed;z-index:6;left:50%;transform:translateX(-50%);bottom:calc(var(--sab) + 56px);margin:0;font-size:13px;font-weight:700;background:var(--paper);border:2px solid var(--ink);border-radius:999px;box-shadow:2px 2px 0 var(--ink);padding:6px 14px;pointer-events:none;max-width:calc(100% - 32px);text-align:center}
.ghost{position:fixed;left:0;top:0;z-index:9;pointer-events:none;margin:-14px 0 0 -14px;padding:4px 10px;font-size:13px;font-weight:700;background:var(--gold);border:2px solid var(--ink);border-radius:999px;box-shadow:2px 2px 0 var(--ink);white-space:nowrap}

/* 标定面板 */
#edit{position:fixed;z-index:4;top:calc(var(--sat) + 16px);right:calc(var(--sar) + 16px);width:300px;max-width:calc(100% - 32px);max-height:calc(100% - var(--sat) - var(--sab) - 200px);overflow:auto;padding:12px 14px 14px;display:flex;flex-direction:column;gap:10px}
#eHead{display:flex;align-items:center;gap:8px}
#eHead .tag{font-size:12px;font-weight:700;background:var(--gold);border:2px solid var(--ink);border-radius:999px;padding:1px 8px}
#eName{margin:0;font-family:var(--font-display);font-weight:400;font-size:21px;letter-spacing:.04em;flex:1;min-width:0}
#eHead .fold{display:none}
#edit .grid{display:grid;grid-template-columns:auto 1fr auto;gap:6px 8px;align-items:center;font-size:13px;font-weight:700}
#edit input[type=number]{font:inherit;font-family:var(--font-data);font-size:13px;font-weight:400;width:100%;min-width:0;box-sizing:border-box;padding:5px 7px;border:2px solid var(--ink);border-radius:6px;background:#fff;color:var(--ink)}
#edit .unit{color:var(--muted);font-weight:400}
#edit .small{margin:0;font-size:12px;color:var(--muted);line-height:1.6}
#edit .keys{margin:0;padding-left:16px;font-size:12px;line-height:1.7;color:var(--ink)}
#edit kbd{font-family:var(--font-data);font-size:11px;border:1.5px solid var(--ink);border-bottom-width:2.5px;border-radius:4px;padding:0 4px;background:#fff}
#edit .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#edit label.ck{display:flex;align-items:center;gap:6px;font-size:13px}
#eDirty{font-size:12px;font-weight:700;color:#a3452a;min-height:1em}
#eCopy{width:100%;box-sizing:border-box;height:110px;font-family:var(--font-data);font-size:11px;border:2px solid var(--ink);border-radius:6px}

@media (max-width:640px){
  .title{padding:6px 10px 7px;max-width:calc(100% - 130px)}
  .title h1{font-size:22px}
  .title p{font-size:11px}
  #sideBtn{display:block;position:fixed;z-index:3;top:calc(var(--sat) + 16px);right:calc(var(--sar) + 16px)}
  #side{display:none;top:calc(var(--sat) + 66px);left:auto;right:calc(var(--sar) + 16px);width:min(280px,calc(100% - 32px));max-height:calc(100% - var(--sat) - var(--sab) - 140px)}
  #side.open{display:block;z-index:5}
  #card{top:auto;bottom:calc(var(--sab) + 34px);left:calc(var(--sal) + 12px);right:calc(var(--sar) + 12px);width:auto;max-width:none;flex-direction:row;flex-wrap:wrap;gap:8px 12px;padding:10px 12px 12px}
  #card img{width:118px;flex:none;aspect-ratio:16/10}
  #card .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
  #card h2{font-size:19px}
  #card p{font-size:13px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  #card .row{width:100%}
  .ctl{bottom:auto;top:calc(var(--sat) + 74px);right:calc(var(--sar) + 16px)}
  .ctl .solo{font-size:12px;padding:6px 8px}
  #edit{top:auto;bottom:calc(var(--sab) + 30px);left:calc(var(--sal) + 12px);right:calc(var(--sar) + 12px);width:auto;max-width:none;max-height:58%;padding:10px 12px}
  #eHead{cursor:pointer}
  #eHead .fold{display:block;width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:8px solid var(--ink);transition:transform .2s}
  #edit.open #eHead .fold{transform:rotate(180deg)}
  #edit:not(.open) > :not(#eHead):not(.must){display:none}
  .foot-l{bottom:calc(var(--sab) + 6px)}
  .editing .foot-l .scale,.editing #cursor{display:none}
  .toast{bottom:auto;top:calc(var(--sat) + 70px)}
}
</style>
</head>
<body>
<canvas id="map" tabindex="0" aria-label="华中科技大学校园地图：可以拖动和缩放，图钉是可以进入的三渲二场景"></canvas>
<div id="pins"></div>

<header class="title panel">
  <h1>漫画华科</h1>
  <p id="subtitle">真实华科地图 · 点图钉进入场景</p>
</header>

<button type="button" class="solo" id="sideBtn" aria-controls="side">场景</button>
<nav class="panel" id="side" aria-label="场景列表">
  <h2 id="placedHead">地图上</h2>
  <ul id="placed"></ul>
  <h2 id="todoHead">待标定</h2>
  <ul id="todo"></ul>
  <p class="foot">待标定的场景还没在地图上放好位置，点它照样能进去看。<a href="?edit">标定位置</a></p>
</nav>

<aside class="panel" id="card" hidden aria-live="polite">
  <button type="button" class="solo" id="cClose" aria-label="关闭">×</button>
  <img id="cImg" alt="">
  <div class="txt">
    <h2 id="cName">场景</h2>
    <p id="cDesc"></p>
    <p class="note" id="cNote" hidden>这个场景还没在地图上标定位置。</p>
  </div>
  <div class="row"><a class="solo gold" id="cGo" href="#">进入场景 →</a></div>
</aside>

<aside class="panel" id="edit" hidden aria-label="标定">
  <div id="eHead"><span class="tag">标定</span><h2 id="eName">选一个场景</h2><span class="fold" aria-hidden="true"></span></div>
  <p class="small must" id="eDirty"></p>
  <p class="small" id="eEmpty">在地图上点一个场景框选中它；左边「待标定」里的场景可以拖到地图上，或点一下放到地图中心。</p>
  <div id="eFields" hidden>
    <div class="grid">
      <label for="eLat">纬度</label><input type="number" id="eLat" step="0.0000001"><span class="unit">°N</span>
      <label for="eLon">经度</label><input type="number" id="eLon" step="0.0000001"><span class="unit">°E</span>
      <label for="eRot">朝向</label><input type="number" id="eRot" step="0.1"><span class="unit">°</span>
    </div>
    <p class="small" id="eExt"></p>
  </div>
  <p class="small">经纬度是场景原点（十字）的位置；朝向是场景 -z 轴（金色箭头）从正北顺时针转过的角度。</p>
  <ul class="keys">
    <li>拖框或十字：移动（按住的那一点跟着光标走）</li>
    <li>拖框角上的圆圈：绕框中心旋转，按住 <kbd>Shift</kbd> 按 1° 走</li>
    <li><kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd><kbd>↓</kbd> 移动 0.5 米，加 <kbd>Shift</kbd> 5 米</li>
    <li><kbd>[</kbd> <kbd>]</kbd> 转 0.1°，加 <kbd>Shift</kbd> 1° · <kbd>Ctrl</kbd>+<kbd>Z</kbd> 撤销</li>
  </ul>
  <div class="row">
    <label class="ck"><input type="checkbox" id="eNames" checked>显示地名</label>
    <label class="ck" id="eRebuildWrap"><input type="checkbox" id="eRebuild" checked>保存后重建主页</label>
  </div>
  <div class="row must">
    <button type="button" class="solo" id="eSave">保存</button>
    <button type="button" class="solo" id="eRevert">还原</button>
    <button type="button" class="solo" id="eRemove">移出地图</button>
  </div>
  <textarea id="eCopy" hidden readonly aria-label="标定数据"></textarea>
</aside>

<div class="ctl">
  <a class="solo" href="scroll.html">长卷</a>
  <div class="zoom panel"><button type="button" id="zin" aria-label="放大">+</button><button type="button" id="zout" aria-label="缩小">−</button></div>
  <button type="button" class="solo" id="home">回到全校</button>
</div>
<div class="foot-l">
  <div id="cursor" hidden></div>
  <div class="scale"><span id="scaleBar"></span><span id="scaleTxt"></span></div>
  <p class="attr">地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors（ODbL）</a></p>
</div>
<p class="toast" id="toast" role="status" aria-live="polite" hidden></p>

<script>/*__DATA__*/</script>
<script>/*__BUNDLE__*/</script>
</body>
</html>
`;
