// 「华科四时」长卷：把底图切片（scroll/img/，tools/scroll-paint.py 画的）和前端脚本拼成单文件 docs/scroll.html
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 五段：主层坐标（x 从左往右，卷首在最右）。x0–x1 是点了能进场景的范围，tx、ty 是题句的位置（字块右上角），ink 字色
export const PARTS = [
  { id: 'spring', seal: '春', name: '西十二玉兰', go: 'west12-magnolia.html?style=qinglv#spring-day-home', x0: 17050, x1: 20050, tx: 21060, ty: 54, lines: ['玉兰先叶白', '一路到楼前'], at: 18550,
    alt: '春天，西十二楼前一排白玉兰和粉玉兰，路边停着电动车，楼的上半截化在云里' },
  { id: 'summer', seal: '夏', name: '亭子荷塘', go: 'pavilion.html?style=qinglv#summer-day-home', x0: 13100, x1: 16000, tx: 15640, ty: 60, lines: ['亭小能留客', '荷多不见塘'], at: 14350,
    alt: '夏天，满塘荷叶中间一座红亭子，岸边一条小路，两边是树' },
  { id: 'autumn', seal: '秋', name: '银杏道', go: 'ginkgo-alley.html?style=qinglv#autumn-dusk-home', x0: 9350, x1: 12250, tx: 12940, ty: 44, lines: ['一巷金如水', '归人踏有声'], at: 10800,
    alt: '秋天的黄昏，红砖宿舍楼前两排金黄的银杏，窗里亮着灯' },
  { id: 'winter', seal: '冬', name: '法桐道', go: 'forest-road.html?style=qinglv#winter-day-home', x0: 5600, x1: 8500, tx: 6740, ty: 60, lines: ['雪后枝如墨', '铃悬不肯飞'], at: 7000,
    alt: '冬天下过雪，路两边的法桐只剩枝条，挂着悬铃，矮树顶着雪' },
  { id: 'night', seal: '夜', name: '东校区雨夜', go: 'east-rain-night.html?style=qinglv#autumn-night-home', x0: 1600, x1: 4600, tx: 700, ty: 52, lines: ['雨是城中墨', '灯为纸上金'], at: 3200, gold: true,
    alt: '下雨的夜里，东校区一片小店亮着灯，灯光映在湿地上' },
];

const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
export async function renderScrollPage({ root = '.' } = {}){
  const dir = join(root, 'scroll', 'img'), meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  for (const k of ['far', 'main', 'near']) meta[k] = meta[k].map(({ f, ...o }) => ({ ...o, u: 'data:image/webp;base64,' + readFileSync(join(dir, f)).toString('base64') }));
  const r = await build({ entryPoints: [join(root, 'scroll', 'client.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none' });
  return PAGE
    .replace('<!--PARTS-->', () => PARTS.map(p => `<a class="poem${p.gold ? ' gold' : ''}" id="poem-${p.id}" href="${p.go}" aria-label="${p.lines.join('，')}。进入${p.name}"><span class="ln">${p.lines.map(l => `<span>${l}</span>`).join('')}</span><span class="sig"><i class="seal">${p.seal}</i><em>${p.name}</em></span></a>`).join('\n'))
    .replace('<!--MARKS-->', () => PARTS.map(p => `<button type="button" data-go="${p.id}" aria-label="看${p.name}">${p.seal}</button>`).join(''))
    .replace('<!--ALT-->', () => PARTS.map(p => `<li><a tabindex="-1" href="${p.go}">${p.name}</a>：${p.alt}。</li>`).join(''))
    .replace('/*__DATA__*/', () => `window.__SCROLL__=${json({ ...meta, parts: PARTS.map(({ alt, lines, ...p }) => p) })};`)
    .replace('/*__BUNDLE__*/', () => r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
}

const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>华科四时 · 漫画华科长卷</title>
<meta name="description" content="一幅从右往左展开的青绿长卷：春玉兰、夏荷塘、秋银杏、冬法桐、雨夜灯火">
<style>
:root{--kai:"STKaiti","Kaiti SC","KaiTi","楷体","BiauKai","AR PL UKai CN","AR PL KaitiM GB","Noto Serif CJK SC","Songti SC",serif;--ink:#2a2420;--red:#b3352a;--sab:env(safe-area-inset-bottom,0px);color-scheme:dark}
[hidden]{display:none!important}
html,body{height:100%}
body{margin:0;overflow:hidden;background:#17130f radial-gradient(120% 90% at 50% 42%,#3a3027 0,#241d17 46%,#120e0b 100%);color:#e9dcc0;font-family:var(--kai);overscroll-behavior:none;-webkit-font-smoothing:antialiased}
#stage{position:fixed;left:0;right:0;top:0;bottom:0;touch-action:none;-webkit-user-select:none;user-select:none;cursor:grab;outline:none}
#stage.drag{cursor:grabbing}
#stage.hot{cursor:pointer}
#paper{position:absolute;left:0;right:0;overflow:hidden;filter:drop-shadow(0 16px 26px rgba(0,0,0,.5))}
#cv{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
.sh{position:absolute;top:0;bottom:0;width:min(7vw,80px);pointer-events:none}
.sh.l{background:linear-gradient(90deg,rgba(20,12,6,.55),rgba(20,12,6,.16) 40%,transparent)}
.sh.r{background:linear-gradient(270deg,rgba(20,12,6,.55),rgba(20,12,6,.16) 40%,transparent)}
/* 轴：卷起来的画、两头紫檀轴头 */
.rod{position:absolute;pointer-events:none;will-change:transform}
.rod i{position:absolute;left:0;right:0;top:0;bottom:0;border-radius:3px;background:linear-gradient(90deg,#3e372c 0,#a99b7d 14%,#e7dcc0 34%,#c9bb99 52%,#8d7f62 78%,#3a3226 100%);box-shadow:0 10px 26px rgba(0,0,0,.55)}
.rod i::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(90deg,rgba(60,40,20,.13) 0 1px,transparent 1px 5px);opacity:.8}
.rod i::before{content:"";position:absolute;left:0;right:0;top:0;bottom:0;border-top:var(--bd) solid #7d917f;border-bottom:var(--bd) solid #7d917f;mix-blend-mode:multiply;opacity:.8}
.rod b{position:absolute;left:-12%;right:-12%;height:var(--cap);background:linear-gradient(90deg,#1c0d08 0,#5b2c1c 22%,#a1603f 36%,#6a3522 54%,#2a130c 86%,#140805 100%);border-radius:4px}
.rod b.t{bottom:100%;border-radius:7px 7px 2px 2px}.rod b.d{top:100%;border-radius:2px 2px 7px 7px}
#rl{z-index:1}#tag,#bar,#hint,#tip{z-index:2}
/* 题签：合拢时贴在卷外 */
#tag{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:.7em .42em .6em;background:#efe4c6;color:#241d18;writing-mode:vertical-rl;font-size:min(5.4vh,40px);letter-spacing:.24em;line-height:1;border:1px solid #bda873;outline:1px solid rgba(120,92,40,.55);outline-offset:-5px;box-shadow:0 1px 4px rgba(0,0,0,.35);transition:opacity .6s}
/* 题句 */
#over{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.poem,.hand{position:absolute;left:0;top:0;transform-origin:0 0;writing-mode:vertical-rl;color:var(--ink);text-decoration:none;white-space:nowrap}
.poem{pointer-events:auto;font-size:60px;line-height:1.42;letter-spacing:.09em;-webkit-user-drag:none}
.poem .ln span{display:block}
.poem .ln span+span{margin-top:.75em}
.poem .sig{display:block;margin-top:.3em;font-size:26px;letter-spacing:.1em;line-height:1.5}
.poem em{font-style:normal;margin-top:.5em;opacity:.8}
.poem.gold{color:#e9c77a;text-shadow:0 0 14px rgba(8,14,34,.9)}
.poem:hover .seal,.poem:focus-visible .seal{background:#cf3f30}
.poem:focus-visible{outline:2px solid #b3352a;outline-offset:8px}
.seal{display:inline-block;writing-mode:vertical-rl;background:var(--red);color:#f6ead0;font-style:normal;font-size:30px;line-height:1;padding:.22em .2em;border-radius:5px;letter-spacing:0;box-shadow:inset 0 0 0 2px var(--red),inset 0 0 0 3.5px rgba(246,234,208,.85);filter:url(#rough)}
.hand h1{margin:0;font-weight:400;font-size:268px;line-height:1.1;letter-spacing:.06em;color:#211a16}
.hand .sub{font-size:44px;letter-spacing:.2em;line-height:1.9;margin:0}
.hand .seal{font-size:58px;line-height:1.06}
.hand p{margin:0}
#back{font-size:50px;line-height:1.86;letter-spacing:.07em;color:#2c251f}
#back .geo{font-size:30px;line-height:1.75;letter-spacing:.04em;color:#6b5846;margin-right:.9em}
#back .geo span{display:block}
#back .geo,#back .geo *{font-variant-numeric:lining-nums}
/* 操作 */
#bar{position:absolute;left:50%;bottom:calc(var(--sab) + 2.2vh);transform:translateX(-50%);display:flex;align-items:center;gap:14px;transition:opacity .5s}
#bar button,#bar a{font:inherit;font-size:16px;color:#e3d4b2;background:none;border:0;padding:8px 8px;cursor:pointer;text-decoration:none;letter-spacing:.1em;line-height:1;white-space:nowrap}
#bar button:hover,#bar a:hover{color:#fff6dd}
#bar :focus-visible{outline:2px solid #e0b45a;outline-offset:1px;border-radius:4px}
#marks{display:flex;flex-direction:row-reverse;position:relative;gap:4px}
#marks::before{content:"";position:absolute;left:14px;right:14px;top:50%;height:1px;background:rgba(227,212,178,.28)}
#marks button{position:relative;width:34px;height:34px;padding:0;background:#241d17;border-radius:50%;letter-spacing:0;opacity:.75;font-size:17px}
#marks button[aria-current=true]{background:var(--red);color:#fbeed2;opacity:1}
body.auto #bar.idle{opacity:0}
#hint{position:absolute;left:50%;bottom:calc(var(--sab) + 8.4vh);transform:translateX(-50%);margin:0;font-size:15px;letter-spacing:.14em;color:#d7c69f;white-space:nowrap;transition:opacity .8s;pointer-events:none}
#tip{position:absolute;left:0;top:0;pointer-events:none;background:var(--red);color:#fbeed2;font-size:15px;letter-spacing:.1em;padding:7px 11px;border-radius:4px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.35)}
#veil{position:fixed;inset:0;background:#efe4c8;opacity:0;pointer-events:none;transition:opacity .55s}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (max-width:760px){
  #bar{gap:4px;bottom:calc(var(--sab) + 8px);padding:2px 8px;background:rgba(24,18,13,.72);border-radius:24px}
  #bar button,#bar a{font-size:15px;padding:9px 7px}
  #marks button{width:32px;height:32px;background:transparent}
  #marks::before{display:none}
  #hint{bottom:calc(var(--sab) + 66px);padding:5px 12px;border-radius:14px;background:rgba(24,18,13,.66)}
}
@media (max-height:480px){#hint{bottom:calc(var(--sab) + 52px)}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="3.2"/></filter></svg>
<main id="stage" tabindex="0" aria-label="华科四时长卷，从右往左展开。左右方向键移动，空格自动展卷">
  <div id="paper">
    <canvas id="cv" role="img" aria-label="青绿长卷：春天的玉兰、夏天的荷塘、秋天的银杏、冬天的法桐、雨夜的灯火，中间用青山、云和水连着"></canvas>
    <div id="over">
      <div class="hand" id="front"><h1>华科四时</h1><p class="sub">春玉兰　夏荷塘　秋银杏　冬法桐　雨夜灯</p><i class="seal">漫画<br>华科</i></div>
<!--PARTS-->
      <div class="hand" id="back"><p>校园里走一圈，春看西十二楼前的玉兰，</p><p>夏看荷塘里的亭子，秋看东三区的银杏，</p><p>冬看东区路上的法桐，雨夜看东校区的灯。</p><p>五处拼成一卷。楼、路和树照真实位置摆，</p><p>青山、云水是添上去的。</p><p>丙午年冬　漫画华科</p><p class="geo"><span>西十二玉兰　北纬三〇·五一〇八　东经一一四·四〇二一</span><span>亭子荷塘　　北纬三〇·五一二九　东经一一四·四一〇六</span><span>银杏道　　　北纬三〇·五一七三　东经一一四·四一四七</span><span>法桐道　　　北纬三〇·五一五二　东经一一四·四二六八</span><span>东校区雨夜　北纬三〇·五一三〇　东经一一四·四二六二</span></p><i class="seal">喻家<br>山下</i></div>
    </div>
    <div class="sh l"></div><div class="sh r"></div>
  </div>
  <div class="rod" id="rl" aria-hidden="true"><b class="t"></b><i></i><b class="d"></b></div>
  <div class="rod" id="rr" aria-hidden="true"><b class="t"></b><i></i><b class="d"></b></div>
  <div id="tag" aria-hidden="true">华科四时</div>
  <p id="hint" hidden>往右拖，画往左展</p>
  <div id="tip" hidden></div>
  <nav id="bar" aria-label="长卷"><a href="index.html">地图</a><span id="marks"><!--MARKS--></span><button type="button" id="play" aria-pressed="false">展卷</button></nav>
</main>
<ul class="vh" aria-label="画里有什么"><!--ALT--></ul>
<div id="veil"></div>
<noscript><p style="position:fixed;inset:40% 0 auto;text-align:center">这幅长卷要开着 JavaScript 看。</p></noscript>
<script>/*__DATA__*/</script>
<script>/*__BUNDLE__*/</script>
</body>
</html>
`;
