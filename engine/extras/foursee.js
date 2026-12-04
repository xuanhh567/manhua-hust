// 玩法「四时同框」：同一个机位，把不同的时间拼在一张画面里（摄影里的时间切片）
//
// 做法：定住镜头，把季节、时段依次拨到每一片的值，各画一张贴图；再按一条条弯曲的金线拼起来
//   每一片都是引擎照常画的（画风、倒影、雪、雨、落叶都对）：拨完季节快进 2 秒多，让飘落物、荷塘、树叶、地面湿度都走到位
//   拼好以后场景已经拨回进来时的样子，平时只画几个全屏面片
// 接缝：每条接缝是一根 M 个节点的弹性绳，位置按帧写进浮点贴图。推开、回弹、进场、展开都只动这些节点
//   画法是从左到右一片盖一片，每片只管自己左边那条缝：缝右边是这一片，缝上是金线，缝左边投一点影子
// 交互：拖动像一阵风把缝推歪，松手荡回去；点一片就展开成整屏，真的切到那个季节、时段
import { THREE, reduceMotion } from '../ctx.js';
import { SEASON, TOD, state, cur, flags } from '../season.js';
import { weather, precipOn } from '../rain.js';
import { onArtStyle, getArtStyle } from '../artstyle.js';
import { onLeafStyle } from '../leafstyle.js';

const SE = ['spring', 'summer', 'autumn', 'winter'], TD = ['day', 'dusk', 'night'];
const M = 81;              // 每条接缝的节点数
const ROWS = 12;           // 最多几片
const OFF_L = -0.32, OFF_R = 1.32;   // 停在画面外的位置
const { clamp, lerp } = THREE.MathUtils;
const inOut = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const outBack = (x) => 1 + 2.1 * Math.pow(x - 1, 3) + 1.1 * Math.pow(x - 1, 2);

const CSS = `
[data-play=foursee] .readout,[data-play=foursee] .title,[data-play=foursee] #extras{display:none!important}
[data-play=foursee] .play-bar{bottom:calc(env(safe-area-inset-bottom,0px) + 16px);flex-wrap:nowrap}
.fs-pad{position:fixed;inset:0;z-index:1;touch-action:none;cursor:grab;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.fs-pad.on{cursor:grabbing}
.play-bar .fs-b{white-space:nowrap}
@media (max-width:640px){.play-bar .seg button,.play-bar .solo{font-size:13px;padding:8px 9px}[data-play=foursee] .play-bar{gap:6px}}
@media (max-width:350px){.play-bar .seg button,.play-bar .solo{padding:8px 6px}}`;

/* ---------- 着色器 ---------- */
// 沿切分方向的坐标 q.x（竖切从左到右，横切从上到下），接缝方向的坐标 q.y
const COMMON = `
  uniform sampler2D tSeam; uniform vec2 len; uniform float dir, row, rows, time, pxr; varying vec2 vUv;
  float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float n1(float x, float s){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h12(vec2(i, s)), h12(vec2(i + 1.0, s)), f); }
  float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), f.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), f.x), f.y); }
  // 第 r 条缝在 y 处的位置和斜率
  vec2 seam(float r, float y){
    float t = clamp(y, 0.0, 1.0) * ${(M - 1).toFixed(1)}, i = min(floor(t), ${(M - 2).toFixed(1)}), v = (r + 0.5) / ${ROWS.toFixed(1)};
    float a = texture2D(tSeam, vec2((i + 0.5) / ${M.toFixed(1)}, v)).r, b = texture2D(tSeam, vec2((i + 1.5) / ${M.toFixed(1)}, v)).r;
    return vec2(mix(a, b, t - i), (b - a) * ${(M - 1).toFixed(1)});
  }`;
const SLICE = COMMON + `
  uniform sampler2D tS; uniform float lineW, shade, bleed, dim, alpha, flat0; uniform vec3 edgeCol;
  void main(){
    vec2 q = dir > 0.5 ? vec2(vUv.x, 1.0 - vUv.y) : vec2(1.0 - vUv.y, vUv.x);
    // 这一片右边那条缝再往右的，后面的片会盖住，不画
    if (row < rows - 1.5){ vec2 r = seam(row + 1.0, q.y); if ((q.x - r.x) * len.x > 60.0) discard; }
    vec2 sm = seam(row, q.y);
    float y = q.y * len.y;                                   // CSS 像素
    float d = (q.x - sm.x) * len.x / sqrt(1.0 + sm.y * sm.y * len.x * len.x / (len.y * len.y));
    if (d < -60.0) discard;
    vec3 col = texture2D(tS, vUv).rgb * (1.0 - dim);
    float s = row * 7.31, aa = 0.8 / pxr;
    // 边缘：手裁的小毛刺，加一点慢起伏
    float big = (n1(y / 64.0, s + 3.0) - 0.5) * 2.6, jag = (n1(y / 7.0, s) - 0.5) * 0.6 + big;
    float e = d + jag;
    // 金线粗细有顿挫
    float w = lineW * mix(0.4, 0.65, flat0) + lineW * mix(1.05, 0.65, flat0) * n1(y / 110.0, s + 5.0) * (0.85 + 0.3 * n1(y / 27.0, s + 9.0));
    float eL = d + jag + w, eR = d + (n1(y / 9.0, s + 11.0) - 0.5) * 0.6 + big - w;
    // 影子：这一片像压在前一片上的纸
    float sh = eL < 0.0 ? shade * exp(eL / 9.0) : 0.0;
    // 晕染（水墨、水彩）：缝右边先露一点宣纸，再洇进画面
    if (bleed > 0.0){
      float b = eR + (n2(vec2(d, y) / 26.0 + s) - 0.35) * bleed * 1.4 + (n2(vec2(d, y) / 7.0 + s) - 0.5) * bleed * 0.35;
      col = mix(mix(edgeCol, col, 0.25), col, smoothstep(-bleed * 0.15, bleed, b));
    }
    // 金线本身：颜色沿线慢慢变，受光一侧亮，有一道光慢慢走
    float g = n1(y / 38.0 - time * 0.12, s + 21.0) * 0.6 + n1(y / 9.0, s + 25.0) * 0.4;
    vec3 gold = mix(vec3(0.66, 0.42, 0.10), vec3(0.96, 0.76, 0.28), g);
    float ac = clamp(d / max(w, 0.5), -1.0, 1.0);
    gold += (vec3(0.16, 0.13, 0.07) * smoothstep(0.1, -0.7, ac) - vec3(0.12, 0.10, 0.06) * smoothstep(0.1, 0.9, ac)) * (1.0 - flat0);
    // 画风里是一笔泥金：扁的，有飞白
    gold = mix(gold, mix(vec3(0.62, 0.45, 0.17), vec3(0.87, 0.71, 0.36), g) * (0.92 + 0.16 * h12(floor(vec2(d, y) * 1.4))), flat0);
    float dry = mix(1.0, smoothstep(0.12, 0.42, n1(y / 21.0, s + 33.0) * 0.55 + n2(vec2(d * 1.1, y / 6.0) + s) * 0.45 + 0.1), flat0);
    float gl = fract(q.y * 0.8 - time * 0.07 + s * 0.17);
    gold = mix(gold, vec3(1.0, 0.95, 0.76), exp(-pow((gl - 0.5) * 16.0, 2.0)) * mix(0.85, 0.35, flat0));
    vec3 inkc = vec3(0.17, 0.13, 0.11);
    float ow = 0.9;                                          // 金线两边的细墨线
    vec3 c = col;
    c = mix(c, inkc, (1.0 - smoothstep(ow - aa, ow + aa, eR)) * mix(0.85, 0.12, flat0));
    c = mix(c, gold, (1.0 - smoothstep(-aa, aa, eR)) * mix(1.0, 0.25 + 0.75 * dry, flat0));
    float inL = smoothstep(-aa, aa, eL), inO = smoothstep(-ow - aa, -ow + aa, eL);
    vec3 outc = mix(inkc, c, inL);
    float a = max(inO * mix(mix(0.85, 0.10, flat0), 1.0, inL), sh);
    outc = inO > 0.001 ? outc : vec3(0.06, 0.04, 0.05);
    gl_FragColor = vec4(outc, a * alpha);
  }`;
const COPY = `uniform sampler2D tS; uniform float alpha; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tS, vUv).rgb, alpha); }`;

/* ---------- 顺着接缝飘的小东西：花瓣、绿叶、银杏叶、雪、萤火 ---------- */
const FLY = 110;
function makeFly(){
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(FLY * 3), a = new Float32Array(FLY * 4), col = new Float32Array(FLY * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aA', new THREE.BufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage));   // 大小、角度、形状、透明度
  geo.setAttribute('aC', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { pxr: { value: 1 }, flip: { value: 1 } },
    vertexShader: `attribute vec4 aA; attribute vec3 aC; uniform float pxr; varying vec4 vA; varying vec3 vC;
      void main(){ vA = aA; vC = aC; gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0); gl_PointSize = aA.x * pxr; }`,
    fragmentShader: `varying vec4 vA; varying vec3 vC;
      void main(){
        vec2 p = gl_PointCoord * 2.0 - 1.0; float c = cos(vA.y), s = sin(vA.y); p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
        float f; vec3 col = vC; float al = vA.w;
        if (vA.z < 0.5){ p.y *= 1.75; p.x *= 1.1; f = length(p) - 0.8 + 0.22 * smoothstep(0.35, 0.0, abs(p.y)) * step(0.0, p.x) * smoothstep(0.3, 0.8, p.x); }               // 花瓣，尖上一个小缺口
        else if (vA.z < 1.5){ p.x *= 1.15; float k = abs(p.y) * 2.3; f = k - 0.8 * (1.0 - p.x * p.x); }                                  // 叶
        else if (vA.z < 2.5){ p.y += 0.55; float r = length(p), an = atan(p.x, p.y); f = max(r - 1.3 + 0.08 * cos(an * 9.0) + 0.2 * smoothstep(0.16, 0.0, abs(an)), abs(an) - 0.95); f = min(f, max(abs(p.x) - 0.06, abs(p.y + 0.2) - 0.25)); f *= 0.8; }   // 银杏扇
        else if (vA.z < 3.5){ f = length(p) - 0.72; }                                                                                     // 雪
        else { float r = length(p); gl_FragColor = vec4(col, al * exp(-r * r * 5.0)); return; }                                          // 萤火、光点
        float w = fwidth(f);
        float o = 1.0 - smoothstep(-w, w, f);
        float ink = smoothstep(-0.30, -0.12, f) * (vA.z > 2.5 ? 0.0 : 0.62);
        gl_FragColor = vec4(mix(col, col * 0.28 + vec3(0.04, 0.02, 0.02), ink), al * o);
      }`,
    transparent: true, depthTest: false, depthWrite: false,
    extensions: { derivatives: true },     // fwidth：WebGL1 要开 OES_standard_derivatives
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false;
  const list = Array.from({ length: FLY }, () => ({ on: false, x: 0, y: 0, vx: 0, vy: 0, r: 0, vr: 0, s: 10, t: 0, life: 1, ph: 0, kind: 0, c: [1, 1, 1] }));
  return { geo, mat, pts, list, pos, a, col };
}
// 每个季节、时段飘什么：[形状, 颜色…]
const FLY_OF = {
  spring: [0, [0.98, 0.83, 0.89], [1, 0.95, 0.97], [0.95, 0.70, 0.80]],
  summer: [1, [0.45, 0.68, 0.30], [0.33, 0.56, 0.26], [0.60, 0.78, 0.38]],
  autumn: [2, [0.97, 0.78, 0.22], [0.95, 0.69, 0.16], [0.98, 0.86, 0.38]],
  winter: [3, [1, 1, 1], [0.95, 0.97, 1]],
};
const GLOW = [4, [1, 0.95, 0.62], [1, 0.86, 0.5]];

function create(app, tools){
  const { renderer, camera, nav, def } = app, { post, toast } = tools;
  if (!document.getElementById('fs-css')){
    const st = document.createElement('style'); st.id = 'fs-css'; st.textContent = CSS; document.head.append(st);
  }
  const hasRain = !!document.getElementById('wx');
  const phone = typeof matchMedia === 'function' ? matchMedia('(max-width:640px)') : { matches: false };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  /* ---------- 快进：把场景往前推几步（不画） ----------
   * 树叶、荷塘、雨、飘落物的季节过渡都在引擎每帧的动画里，定格时不走，用 app.advance 推 */
  const STEP = 0.05;
  function forward(){ app.stepWorld(STEP); app.advance(STEP); app.stepCamera(); }
  let at = null;       // 场景现在拨到的季节、时段
  const same = (a, b) => a && b && a.se === b.se && a.td === b.td;
  function* go(to){
    if (same(at, to)) return;
    const n = to.se !== at.se ? 50 : to.se === 'summer' || hasRain ? 30 : 6;
    state.season = to.se; state.tod = to.td; flags.snapNext = true; at = { ...to };
    if (hasRain) weather.amt = precipOn() ? 1 : 0;
    let ok = false;
    try { for (let i = 0; i < n; i++){ forward(); if (i < n - 1) yield; } ok = true; }
    finally { if (!ok) at = { se: '', td: '' }; }   // 半途被打断：下次从头拨
    settle();
  }
  // 地面湿得快、干得慢：各片直接取到位的湿度
  function settle(){
    if (hasRain){ weather.wet = weather.rain; app.stepWorld(0); app.stepCamera(); }
    renderer.shadowMap.needsUpdate = true;
  }
  // 季节、时段的过渡走完了没有（刚点过季节马上打开时还在半路）
  function arrived(to){
    const s = SEASON[to.se], n = TOD[to.td]?.night;
    if (!s || n === undefined) return true;
    return Math.abs(cur.cScale - s.cScale) + Math.abs(cur.mScale - s.mScale) + Math.abs(cur.carpet - s.carpet) + Math.abs(cur.snow - s.snow) + Math.abs(cur.night - n) < 0.02;
  }
  function* goBack(){
    yield* go(home);
    // 雨夜场景：把「干得慢」的那份滞后也还回去，退出时地面不会忽然变样
    if (hasRain) for (let i = 0; i < 300; i++){ forward(); if (Math.abs(weather.wet - wet0) < 0.02) break; if (i % 4 === 3) yield; }
    worldDirty = false;
  }

  /* ---------- 贴图和画法 ---------- */
  const rtOpts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
  let slices = [];       // { se, td, rt, ready }
  let base = null;       // 换一组时垫在底下的旧画面
  let full = null;       // 片存成缩小版时，先画满幅再缩
  let seamTex = null, data = null;
  const common = { tSeam: { value: null }, len: { value: new THREE.Vector2() }, dir: { value: 1 }, time: { value: 0 }, pxr: { value: 1 } };
  const mSlice = post.pass({ uniforms: { ...common, tS: { value: null }, row: { value: 0 }, rows: { value: 4 }, flat0: { value: 0 }, lineW: { value: 2 }, shade: { value: 0.4 }, bleed: { value: 0 }, dim: { value: 0 }, alpha: { value: 1 }, edgeCol: { value: new THREE.Vector3(0.95, 0.93, 0.87) } }, fragmentShader: SLICE });
  mSlice.transparent = true;
  const mCopy = post.pass({ uniforms: { tS: { value: null }, alpha: { value: 1 } }, fragmentShader: COPY });
  mCopy.transparent = true;
  const fly = makeFly(), flyScene = new THREE.Scene(), flyCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  flyScene.add(fly.pts);
  const newRT = (w, h) => new THREE.WebGLRenderTarget(w, h, rtOpts);
  function over(mat, target){
    const ac = renderer.autoClear; renderer.autoClear = false;
    post.draw(mat, target);
    renderer.autoClear = ac;
  }
  function copy(tex, target, alpha = 1){ mCopy.uniforms.tS.value = tex; mCopy.uniforms.alpha.value = alpha; over(mCopy, target); }
  // 快进时人和车也走了一段：画之前摆回定格那一刻，各片里是同一群人，过接缝也接得上。
  // 不用再还原：引擎每帧都从自己的状态重摆一遍。雨夜场景撑伞、不撑伞是两套人轮换，位置只有当班的准，不摆
  let poses = null;
  function keepPoses(){
    poses = [];
    if (!hasRain) app.world.traverse(o => { if (!o.isInstancedMesh && o.matrixAutoUpdate) poses.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); });
  }
  function pose(){ for (const [o, p, q, s] of poses){ o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); } }
  // 把眼前这一刻画进一片
  function shoot(s){
    app.stepWorld(0); app.advance(0); app.stepCamera();      // 定格时引擎每帧只走 stepWorld，西十二的阴影相机在动画里摆，画之前补一次
    pose();
    const { w, h } = post.size();
    const k = Math.min(1, Math.sqrt((coarse ? 24e6 : 44e6) / (w * h * set.length)));
    const sw = Math.round(w * k), sh = Math.round(h * k);
    if (s.rt && (s.rt.width !== sw || s.rt.height !== sh)){ s.rt.dispose(); s.rt = null; }
    s.rt ||= newRT(sw, sh);
    if (k < 1){
      if (full && (full.width !== w || full.height !== h)){ full.dispose(); full = null; }
      full ||= newRT(w, h);
      app.draw({ target: full }); copy(full.texture, s.rt);
    } else app.draw({ target: s.rt });
    s.ready = true;
  }
  const SOFT = { ink: 26, watercolor: 22 };
  function composite(target, scale, opt = {}){
    const n = slices.length, u = mSlice.uniforms, st = getArtStyle();
    if (base) copy(base.texture, target);
    u.rows.value = n;
    u.pxr.value = fly.mat.uniforms.pxr.value = scale;
    // 三渲二是一根有体积的金线；水墨、水彩、青绿是一笔扁的泥金
    u.flat0.value = st === 'toon' ? 0 : 1;
    u.lineW.value = (st === 'toon' ? (n > 6 ? 1.5 : 2.3) : n > 6 ? 0.65 : 0.85) * (phone.matches ? 0.7 : 1);
    u.bleed.value = (SOFT[st] || 0) * (n > 6 ? 0.5 : 1);
    u.shade.value = st === 'toon' ? (phone.matches ? 0.3 : 0.42) : 0.08;
    u.alpha.value = 1;
    for (let k = 0; k < n; k++){
      const s = slices[k];
      if (!s.ready) continue;
      u.tS.value = s.rt.texture; u.row.value = k; u.dim.value = s.dim * 0.11;
      over(mSlice, target);
    }
    if (!opt.noFly){
      const ac = renderer.autoClear; renderer.autoClear = false;
      renderer.setRenderTarget(target); renderer.render(flyScene, flyCam);
      renderer.autoClear = ac;
    }
  }

  /* ---------- 接缝 ---------- */
  // 每行是一片左边的缝；第 0 行平时停在画面外
  const rows = Array.from({ length: ROWS }, () => ({ o: new Float32Array(M), v: new Float32Array(M), x: new Float32Array(M).fill(OFF_R), src: new Float32Array(M).fill(OFF_R), to: OFF_R, t0: 0, dur: 1, py: 0, kind: 'set' }));
  const Y = Float32Array.from({ length: M }, (_, j) => j / (M - 1));
  let cuts = null;      // 各片左边的位置（0–1）；不给就等分
  const homeX = (k) => k === 0 ? OFF_L : cuts ? cuts[k] : k / slices.length;
  // 缝的走势：同一阵风吹出来的几条长 S，彼此大致平行；呼吸只是把它极慢地推来推去
  function shape(k, y, t){
    const n = slices.length, b = reduceMotion ? 0 : t, c = k ? homeX(k) : 0;
    const wide = common.len.value.x / common.len.value.y, A = clamp(0.05 / Math.sqrt(wide), 0.034, 0.06);
    return A * (Math.sin(6.283 * (0.62 * y + 0.22 * c + 0.1) + Math.sin(b * 0.11 + c * 3) * 0.3) + 0.36 * Math.sin(6.283 * (1.5 * y - 0.5 * c + 0.35) + b * 0.16))
      + (0.5 - y) * 1.5 * A + (Math.sin(6.283 * (1.1 * y + 0.37 * k)) * 0.05 + Math.sin(b * 0.23 + k * 1.7) * 0.02) / n;
  }
  function move(k, to, delay, dur, py, kind){
    const r = rows[k];
    r.src.set(r.x); for (let j = 0; j < M; j++) r.src[j] -= r.o[j];
    Object.assign(r, { to, t0: time + delay, dur: reduceMotion ? 0.01 : dur, py, kind });
  }
  function put(k, x){ const r = rows[k]; r.x.fill(x); r.o.fill(0); r.v.fill(0); r.src.fill(x); r.to = x; r.t0 = -1e9; r.dur = 1; r.kind = 'set'; }
  const drag = { on: false, dx: 0, px: 0, py: 0, vx: 0 };
  function stepSeams(dt){
    const n = slices.length, sub = Math.max(1, Math.ceil(dt * 120)), h = dt / sub;
    for (let k = 1; k < n; k++){
      const { o, v } = rows[k], hx = homeX(k);
      const K = drag.on ? 110 : 46, D = drag.on ? 13 : 5.2;
      const far = 0.5 + 0.5 * Math.exp(-Math.abs(hx - drag.px) * 2.2);
      // 每一小步先更新速度、再用这一小步的时长走位置（半隐式欧拉）。位置要是整帧才走一次，分步等于没分，帧率低于约 38 fps 就发散
      for (let s = 0; s < sub; s++){
        for (let j = 0; j < M; j++){
          const g = (Y[j] - drag.py) / 0.34;
          const want = drag.on ? drag.dx * far * (0.5 + 0.5 * Math.exp(-g * g)) : 0;
          const lap = (o[j > 0 ? j - 1 : 1] + o[j < M - 1 ? j + 1 : M - 2] - 2 * o[j]);
          v[j] += (K * (want - o[j]) + 1500 * lap - D * v[j]) * h;
        }
        for (let j = 0; j < M; j++) o[j] += v[j] * h;
      }
      for (let j = 0; j < M; j++) if (!Number.isFinite(o[j]) || !Number.isFinite(v[j])){ o.fill(0); v.fill(0); break; }
    }
    let moving = false;
    for (let k = 0; k < n; k++){
      const r = rows[k];
      for (let j = 0; j < M; j++){
        const lag = r.kind === 'open' ? Math.hypot(Y[j] - r.py, 0.12) * 0.24 : r.kind === 'in' ? Y[j] * 0.3 : 0;
        const p = clamp((time - r.t0 - lag) / r.dur, 0, 1);
        if (p < 1) moving = true;
        const e = r.kind === 'in' ? outBack(p) : inOut(p);
        const dst = r.to === 'home' ? homeX(k) + shape(k, Y[j], time) : r.to;
        let x = lerp(r.src[j], dst, e) + (k ? r.o[j] : 0);
        if (k && x < rows[k - 1].x[j] + 0.002) x = rows[k - 1].x[j] + 0.002;
        r.x[j] = x; data[(k * M + j) * 4] = x;
      }
    }
    seamTex.needsUpdate = true;
    return moving;
  }
  // 画面上一点在第几片
  function pick(cx, cy){
    const vert = common.dir.value > 0.5;
    const x = vert ? cx / innerWidth : cy / innerHeight, y = vert ? cy / innerHeight : cx / innerWidth;
    const f = y * (M - 1), i = Math.min(M - 2, Math.floor(f));
    let k = 0;
    for (let r = 1; r < slices.length; r++) if (lerp(rows[r].x[i], rows[r].x[i + 1], f - i) < x) k = r;
    return k;
  }

  /* ---------- 飘的小东西 ---------- */
  let wind = 0;
  function spawnFly(d){
    const n = slices.length, k = 1 + Math.floor(Math.random() * (n - 1)), r = rows[k];
    if (r.to !== 'home' || !slices[k].ready) return;
    const j = Math.floor(Math.random() * M), side = Math.random() < 0.5 ? k - 1 : k, s = slices[side];
    const set = (s.td === 'night' && (s.se === 'summer' || s.se === 'autumn' && Math.random() < 0.3)) || (mode === 'day' && s.se === 'summer') ? GLOW : FLY_OF[s.se];
    d.on = true; d.x = r.x[j] + (Math.random() - 0.5) * 0.03; d.y = Y[j];
    d.kind = set[0]; d.c = set[1 + Math.floor(Math.random() * (set.length - 1))];
    const L = common.len.value.x;
    d.s = (d.kind === 4 ? 13 : d.kind === 3 ? 5 : 10) * (0.7 + Math.random() * 0.8) * (phone.matches ? 0.85 : 1);
    d.vx = (12 + Math.random() * 22) / L; d.vy = (14 + Math.random() * 20) / common.len.value.y;
    d.r = Math.random() * 6.28; d.vr = (Math.random() - 0.5) * 2.4; d.t = 0; d.life = 3.5 + Math.random() * 3; d.ph = Math.random() * 6.28;
    d.night = s.td === 'night';
  }
  function stepFly(dt){
    const n = slices.length, vert = common.dir.value > 0.5;
    const want = reduceMotion || n < 2 ? 0 : Math.min(FLY, Math.round((n > 6 ? 44 : 11 * (n - 1) + 8) * (phone.matches ? 0.7 : 1) * (1 + Math.min(1.2, Math.abs(wind) * 1.5))));
    let live = 0;
    fly.list.forEach((d, i) => {
      if (!d.on && i < want && Math.random() < dt * 1.2) spawnFly(d);
      if (d.on){
        d.t += dt;
        const sw = Math.sin(d.t * 1.7 + d.ph);
        d.x += (d.vx * (0.5 + 0.8 * sw) + wind * 0.9) * dt; d.y += (vert ? d.vy * (0.8 + 0.5 * Math.cos(d.t * 1.1 + d.ph)) : d.vy * 0.8 * sw) * dt;
        if (!vert) d.x += 0.02 * dt;
        d.r += d.vr * dt * (1 + Math.abs(wind) * 4);
        if (d.t > d.life) d.on = false;
      }
      const al = d.on ? Math.min(1, d.t / 0.6, (d.life - d.t) / 0.9) : 0;
      if (d.on) live++;
      fly.pos[i * 3] = vert ? d.x : d.y; fly.pos[i * 3 + 1] = vert ? 1 - d.y : 1 - d.x;
      const dk = d.night && d.kind < 3 ? 0.72 : 1;
      fly.a.set([d.on ? d.s + 2 : 0, d.r, d.kind, al * (d.kind === 4 ? 0.9 : 0.96)], i * 4);
      fly.col.set([d.c[0] * dk, d.c[1] * dk, d.c[2] * dk], i * 3);
    });
    for (const k of ['position', 'aA', 'aC']) fly.geo.attributes[k].needsUpdate = true;
  }

  /* ---------- 流程 ---------- */
  let on = false, time = 0, job = null, mode = 'year', home = null, wet0 = 0, worldDirty = false, set = [], vertical = true;
  let navUpdate = null, pad = null, bar = null, unsub = [], resizeT = 0, opening = -1, openDone = false, outro = null, hover = -1, off0 = 0, prepT = 0, phase = '', dpr0 = 0, blobURL = '';
  // 每季最合适的光（数越小越好）。冬天要看雪，不放夜里；有雨的商业街靠灯，夜里好看
  const PREF = hasRain
    ? { spring: { day: 0.8, dusk: 0, night: 0.9 }, summer: { day: 0, dusk: 0.8, night: 0.9 }, autumn: { day: 1, dusk: 0.6, night: 0 }, winter: { day: 0.5, dusk: 0, night: 0.6 } }
    : { spring: { day: 0, dusk: 0.8, night: 3 }, summer: { day: 0, dusk: 1, night: 1.4 }, autumn: { day: 0.6, dusk: 0, night: 1.6 }, winter: { day: 0, dusk: 0.8, night: 4 } };
  // 四片各用哪个时段：眼前这一季用眼前的光，其余挑合适的，挨着的两片尽量不同光（同是黄昏、同是夜里几乎看不出季节）
  function lights(order){
    let best = null, bs = 1e9;
    for (let i = 0; i < 81; i++){
      const t = [0, 1, 2, 3].map(k => TD[Math.floor(i / 3 ** k) % 3]);
      let s = 0, ok = true;
      order.forEach((se, k) => {
        if (se === home.se){ if (t[k] !== home.td) ok = false; } else s += PREF[se][t[k]] ?? 1;
        if (k && t[k] === t[k - 1]) s += t[k] === 'day' ? 0.7 : 4;
      });
      if (ok && s < bs){ bs = s; best = t; }
    }
    return best;
  }
  // 每个场景的招牌季：排到画面主体那里，加宽
  const STAR = { 西十二玉兰: 'spring', 银杏道: 'autumn', 亭子荷塘: 'summer', 法桐道: 'summer' };
  const WIDE = 0.34;
  function subjectX(){
    if (state.mode !== 'orbit' && state.mode !== 'fly-home') return 0.5;
    const xs = (def.spots || []).filter(s => s.at).map(s => new THREE.Vector3(...s.at).project(camera)).filter(v => v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1).map(v => v.x * 0.5 + 0.5);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0.5;
  }
  function yearOrder(){
    const star = STAR[sceneName()], at0 = SE.indexOf(star);
    if (at0 < 0){ cuts = null; return SE; }
    const u = subjectX(), w = (1 - WIDE) / 3;
    let bi = 0, bs = 1e9;
    for (let i = 0; i < 4; i++){ const s = Math.max(0, Math.abs(w * i + WIDE / 2 - u) - 0.03) + 0.02 * Math.min((i - at0 + 4) % 4, (at0 - i + 4) % 4); if (s < bs - 1e-6){ bs = s; bi = i; } }
    cuts = [0, 1, 2, 3].map(k => k <= bi ? w * k : w * (k - 1) + WIDE);
    return [0, 1, 2, 3].map(k => SE[(at0 - bi + k + 4) % 4]);
  }
  let mix = true;
  const MODES = { year: '四季', day: '一日', dozen: '十二时' };
  function makeSet(){
    const { se, td } = home;
    cuts = null;
    if (mode === 'day') return TD.map(t => ({ se, td: t }));
    // 十二时：白天四季、黄昏四季、夜里四季，黄昏那一组倒着排，接得上
    if (mode === 'dozen') return TD.flatMap((t, i) => (i === 1 ? [...SE].reverse() : SE).map(s => ({ se: s, td: t })));
    // 四季各有各的光，眼前这一季保持眼前的时段；再点一次「四季」换成四片同一个时段
    const order = yearOrder(), t = mix ? lights(order) : null;
    return order.map((s, k) => ({ se: s, td: t ? t[k] : td }));
  }
  // 缩略图：看挨着的两片分不分得清
  const TH = 32;
  let thumbRT = null;
  function thumb(s){
    thumbRT ||= newRT(TH, TH);
    copy(s.rt.texture, thumbRT);
    const b = new Uint8Array(TH * TH * 4);
    renderer.readRenderTargetPixels(thumbRT, 0, 0, TH, TH, b);
    return b;
  }
  const apart = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (TH * TH * 3); };
  const gapOf = (k) => Math.min(...[k - 1, k + 1].map(j => slices[j]?.ready && slices[j].th ? apart(slices[k].th, slices[j].th) : 999));
  const NEAR = 10;      // 平均每通道差不到这么多（0–255），就算分不清
  // 拍一片；和旁边的太像就换个时段重拍，留最分得清的那张
  function* take(k){
    const s = slices[k];
    yield* go(s); shoot(s);
    if (mode !== 'year') return;
    s.th = thumb(s);
    if (!mix || gapOf(k) >= NEAR || s.se === home.se) return;
    const first = s.td;
    let bt = s.td, bg = gapOf(k);
    for (const t of TD.filter(t => t !== first && (PREF[s.se][t] ?? 1) < 2).sort((a, b) => PREF[s.se][a] - PREF[s.se][b])){
      yield 'draw';
      s.td = t; yield* go(s); shoot(s); s.th = thumb(s);
      const g = gapOf(k);
      if (g > bg){ bg = g; bt = t; }
      if (g >= NEAR) break;
    }
    if (s.td !== bt){ s.td = bt; yield* go(s); shoot(s); s.th = thumb(s); }
  }
  function setLen(){
    common.len.value.set(vertical ? innerWidth : innerHeight, vertical ? innerHeight : innerWidth);
    common.dir.value = vertical ? 1 : 0;
  }
  const free = (s) => { if (s.rt){ s.rt.dispose(); s.rt = null; } s.ready = false; };
  // 拍一组。first：从眼前这一片往两边推开；否则旧画面垫底，新的一片片从右边扫过来
  function build(first){
    const old = slices;
    set = makeSet();
    if (!first){
      const { w, h } = post.size(), b = newRT(w, h);
      composite(b, post.size().dpr);
      if (base) base.dispose();
      base = b;
    }
    old.forEach(free);
    slices = set.map(s => ({ ...s, rt: null, ready: false, dim: 0 }));
    fly.list.forEach(d => { d.on = false; });
    opening = -1; hover = -1;
    const c = slices.findIndex(s => same(s, home)), n = slices.length;
    for (let k = 0; k < n; k++) put(k, first ? (k <= c ? OFF_L - 0.01 * (n - k) : OFF_R + 0.01 * k) : OFF_R + 0.01 * k);
    if (first) put(0, OFF_L);
    setLen();
    const order = first ? slices.map((_, k) => k).sort((a, b) => Math.abs(a - c) - Math.abs(b - c) || b - a) : slices.map((_, k) => k);
    // 眼前这一片不经过 go()：过渡还在半路就先一口气拨到位、快进，和别的片一样（不然「冬」那片拍成半路上的绿树）
    if (first && !arrived(home)){ at = { se: '', td: '' }; for (const _ of go(home)); }
    if (first){ keepPoses(); shoot(slices[c]); slices[c].th = thumb(slices[c]); app.frozen = true; order.shift(); }
    job = (function* (){
      let t = time + (first ? 0.15 : 0);
      for (const k of order){
        worldDirty = true;
        yield* take(k); yield 'draw';
        t = Math.max(t, time);
        const row = first && k < c ? k + 1 : k;
        move(row, row === 0 ? OFF_L : 'home', t - time, n > 6 ? 0.95 : 1.25, 0, 'in');
        t += n > 6 ? 0.12 : 0.26;
      }
      yield* goBack();
      if (base){ while (time < t + 1.7) yield 'draw'; base.dispose(); base = null; }
    })();
    syncBar();
  }
  let running = false;
  function runJob(){
    if (!job) return;
    const t0 = performance.now();
    running = true;
    try {
      while (job && performance.now() - t0 < 11){
        const r = job.next();
        if (r.done){ job = null; break; }
        if (r.value === 'draw') break;
      }
    } finally { running = false; }
  }
  function director(dt, T){
    time += dt; common.time.value = time;
    if (phase === 'prep'){
      // 刚打开页面（?play=foursee）：等雾和镜头到位；机位里画面被卡片推偏了，先滑回正中
      if (T < 2.6){ app.draw(); return; }
      if (!held) hold();
      prepT += dt;
      const k = off0 && !reduceMotion ? Math.min(1, prepT / 0.45) : 1;
      if (off0) shift(off0 * (1 - inOut(k)));
      if (k < 1){ app.draw(); return; }
      phase = 'run';
      build(true);
    }
    runJob();
    if (!on) return;                       // 展开完在 runJob 里退出了
    wind += (drag.vx - wind) * Math.min(1, dt * 6); drag.vx *= Math.exp(-dt * 5);
    const moving = stepSeams(dt);
    stepFly(dt);
    slices.forEach((s, k) => { const w = hover >= 0 && hover !== k && opening < 0 ? 1 : 0; s.dim += (w - s.dim) * Math.min(1, dt * 8); });
    composite(null, renderer.getPixelRatio());
    if (opening >= 0 && !moving && openDone) finishOpen();
  }
  // 定住镜头
  let held = false;
  function hold(){
    held = true;
    off0 = camera.view?.enabled ? camera.view.offsetX : 0;
    navUpdate = nav.update; nav.update = () => {};
  }
  function shift(x){
    if (Math.abs(x) > 0.5) camera.setViewOffset(innerWidth, innerHeight, x, 0, innerWidth, innerHeight);
    else if (camera.view?.enabled) camera.clearViewOffset();
  }

  /* ---------- 点一片：展开 ---------- */
  function openSlice(i, py){
    if (opening >= 0 || saving) return;
    // 拍完前点开：等这一片拍好就行，其余的不拍了
    const s = slices[i];
    if (!s.ready) return;
    opening = i; openDone = false; hover = -1; drag.on = false;
    for (let k = 0; k < slices.length; k++) move(k, k <= i ? OFF_L : OFF_R, 0, 0.95, py, 'open');
    cancelJob();
    job = (function* (){
      yield* go(s);
      if (hasRain) for (let i = 0; i < 300; i++){ forward(); if (Math.abs(weather.wet - weather.rain) < 0.03) break; if (i % 4 === 3) yield; }
      openDone = true;
    })();
  }
  function finishOpen(){
    const s = slices[opening];
    home = { se: s.se, td: s.td }; worldDirty = false;
    document.getElementById('s-' + s.se)?.click();
    document.getElementById('t-' + s.td)?.click();
    flags.snapNext = true;
    tools.done();
  }

  /* ---------- 存图 ---------- */
  let saving = false;
  const spotName = () => state.mode === 'spot' && state.spot ? `${state.spot.id} ${state.spot.name.replace(/\s*·\s*/g, ' ')}` : state.mode === 'roam' ? '漫游' : state.mode === 'free' ? '自由视角' : '全景';
  const sceneName = () => def.title.split('·').pop().trim();
  function* saveJob(){
    const d1 = post.size().dpr, long = Math.max(innerWidth, innerHeight);
    const d2 = Math.max(d1, Math.min(d1 * 2, (coarse ? 2800 : 4096) / long, renderer.capabilities.maxTextureSize / long));
    const keepSeam = data.slice();
    let shot = null, acc = null;
    const stars = [], mirrors = [];
    try {
      dpr0 = d1; if (d2 !== d1) post.setDPR(d2);
      app.scene.traverse(m => { if (m.isPoints && m.material?.sizeAttenuation === false){ stars.push([m.material, m.material.size]); m.material.size *= d2 / d1; } });
      // 水面倒影按同样的倍数放大
      app.scene.traverse(m => { const t = m.getRenderTarget?.(); if (t && d2 > d1){ mirrors.push([t, t.width, t.height]); t.setSize(Math.round(t.width * d2 / d1), Math.round(t.height * d2 / d1)); } });
      const { w, h } = post.size();
      shot = newRT(w, h); acc = newRT(w, h);
      const u = mSlice.uniforms;
      for (let k = 0; k < slices.length; k++){
        worldDirty = true;
        yield* go(slices[k]);
        app.stepWorld(0); app.advance(0); app.stepCamera();
        pose(); app.draw({ target: shot });
        const live = data.slice(); data.set(keepSeam); seamTex.needsUpdate = true;
        const keepT = slices.map(s => [s.rt, s.ready, s.dim]);
        slices.forEach((s, j) => { s.ready = j === k; s.dim = 0; if (j === k) s.rt = shot; });
        const b = base; base = null;
        composite(acc, d2, { noFly: k < slices.length - 1 });
        base = b; slices.forEach((s, j) => { [s.rt, s.ready, s.dim] = keepT[j]; });
        data.set(live); seamTex.needsUpdate = true;
        yield 'draw';
      }
      const buf = new Uint8Array(w * h * 4);
      renderer.readRenderTargetPixels(acc, 0, 0, w, h, buf);
      const cv = document.createElement('canvas'), g = cv.getContext('2d');
      const tall = h > w, bh = Math.round(tall ? w * 0.065 : clamp(h * 0.045, 22 * d1, 46 * d2));
      cv.width = w; cv.height = h + bh;
      const img = g.createImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
      g.putImageData(img, 0, 0);
      caption(g, w, h, bh, tall);
      const blob = await_(cv);
      yield* blob;
    } finally {
      stars.forEach(([m, s]) => { m.size = s; });
      mirrors.forEach(([t, w, h]) => t.setSize(w, h));
      if (post.size().dpr !== d1) post.setDPR(d1);
      dpr0 = 0; shot?.dispose(); acc?.dispose(); saving = false; syncBar();
    }
    yield* goBack();
  }
  function caption(g, w, h, bh, tall){
    g.fillStyle = '#fbf5e6'; g.fillRect(0, h, w, bh);
    const f = Math.round(tall ? w * 0.028 : bh * 0.4), pad = Math.round(bh * (tall ? 0.45 : 0.6)), cy = h + bh / 2 + f * 0.04;
    const sans = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
    g.textBaseline = 'middle'; g.fillStyle = '#2b211d'; g.textAlign = 'left';
    g.font = `600 ${f}px ${sans}`;
    const left = `${sceneName()} · ${spotName()}`;
    g.fillText(left, pad, cy);
    const lw = g.measureText(left).width;
    g.fillStyle = '#6f5f52'; g.textAlign = 'right';
    g.font = `${Math.round(f * 0.9)}px ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace`;
    g.fillText(def.coords, w - pad, cy);
    const rw = g.measureText(def.coords).width;
    // 中间写上各片：四季、一日按画面里的先后
    const LAB = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
    const mid = mode === 'day' ? slices.map(s => TOD[s.td].label).join(' ') : mode === 'dozen' ? MODES.dozen : slices.map(s => LAB[s.se]).join(' ');
    g.font = `${Math.round(f * 0.92)}px ${sans}`; g.textAlign = 'center';
    const mw = g.measureText(mid).width, x0 = pad + lw + f, x1 = w - pad - rw - f;
    let cx = w / 2;
    if (x1 - x0 > mw){ cx = clamp(cx, x0 + mw / 2, x1 - mw / 2); g.fillText(mid, cx, cy); }
  }
  // 微信、抖音、QQ、微博等应用内置的浏览器：a[download] 不管用（有的还会跳到图片页、把场景顶掉），长按保存只认 data: 地址
  const inApp = typeof navigator !== 'undefined' && /MicroMessenger|aweme|BytedanceWebview|NewsArticle|Toutiao|Weibo|\bQQ\/|DingTalk|AlipayClient|Lark|Feishu/i.test(navigator.userAgent || '');
  function* await_(cv){
    let done = false, blob = null;
    // 手机上存 JPEG：长按保存要把整张图转成 data: 地址，PNG 太大
    const jpg = coarse || inApp;
    cv.toBlob((b) => { blob = b; done = true; }, jpg ? 'image/jpeg' : 'image/png', 0.92);
    while (!done) yield 'draw';
    cv.width = cv.height = 0;            // 大画布马上放掉
    if (!blob){ toast('这台设备存不了这么大的图'); return; }
    if (blobURL) URL.revokeObjectURL(blobURL);
    blobURL = '';
    if (!inApp){
      blobURL = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobURL; a.download = `漫画华科-${sceneName()}-${MODES[mode]}.${jpg ? 'jpg' : 'png'}`;
      document.body.append(a); a.click(); a.remove();
    }
    // 手机上 a[download] 常常没反应：把图摊开，长按保存。应用内置浏览器的长按菜单在 App 里重新取图，认不出 blob: 地址，给 data: 地址
    const lb = document.getElementById('lightbox');
    if ((coarse || inApp) && lb){
      let url = '', ok = false;
      try {
        const fr = new FileReader();
        fr.onload = () => { url = typeof fr.result === 'string' ? fr.result : ''; ok = true; };
        fr.onerror = () => { ok = true; };
        fr.readAsDataURL(blob);
      } catch (e){ ok = true; }
      while (!ok) yield 'draw';
      if (!url && !blobURL) blobURL = URL.createObjectURL(blob);
      const im = document.getElementById('lbImg');
      im.src = url || blobURL; im.alt = '四时同框'; document.getElementById('lbNote').textContent = '长按图片保存';
      lb.hidden = false;
    } else toast('图存好了');
  }
  function save(){
    if (saving || job || opening >= 0){ if (!saving) toast('还在拼，等一下'); return; }
    saving = true; syncBar(); toast('正在重画一张大的…');
    job = saveJob();
  }

  /* ---------- 操作条 ---------- */
  function makeBar(){
    bar = tools.bar(`<div class="seg panel" role="group" aria-label="怎么切">${Object.entries(MODES).map(([k, v]) => `<button type="button" class="fs-b" data-m="${k}">${v}</button>`).join('')}</div>`
      + '<button type="button" class="solo fs-b" data-a="dir"></button><button type="button" class="solo fs-b" data-a="save">存图</button><button type="button" class="solo fs-b" data-a="quit">退出</button>');
    bar.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.m) setMode(b.dataset.m);
      else if (b.dataset.a === 'dir') flip();
      else if (b.dataset.a === 'save') save();
      else if (b.dataset.a === 'quit') tools.done();
    };
    syncBar();
  }
  function syncBar(){
    if (!bar) return;
    bar.querySelectorAll('[data-m]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === mode)));
    const d = bar.querySelector('[data-a=dir]');
    if (d){ d.textContent = vertical ? '竖切' : '横切'; d.setAttribute('aria-label', vertical ? '现在竖着切，点一下横着切' : '现在横着切，点一下竖着切'); }
    const s = bar.querySelector('[data-a=save]');
    if (s){ s.disabled = saving; s.textContent = saving ? '重画中' : '存图'; }
  }
  function setMode(m){
    if (saving || opening >= 0 || phase !== 'run' || (m === mode && m !== 'year')) return;
    if (m === mode){ mix = !mix; toast(mix ? '四季各有各的光' : `四季都是${TOD[home.td].label}`); }
    // 竖屏切十二条竖片太窄，默认横切；自己切过方向的以自己的为准
    cancelJob(); mode = m; vertical = dirOf[m] ?? !(m === 'dozen' && innerWidth < innerHeight * 0.8); build(false);
  }
  // 横竖切：片不用重拍，旧画面垫底，接缝换个方向重新推一遍
  function flip(){
    if (saving || opening >= 0 || phase !== 'run' || slices.some(s => !s.ready)) return;
    const { w, h, dpr } = post.size(), b = newRT(w, h);
    composite(b, dpr);
    if (base) base.dispose();
    base = b; vertical = dirOf[mode] = !vertical; setLen(); fly.list.forEach(d => { d.on = false; });
    slices.forEach((_, k) => { put(k, OFF_R + 0.01 * k); move(k, k === 0 ? OFF_L : 'home', 0.05 + k * (slices.length > 6 ? 0.07 : 0.16), 1.15, 0, 'in'); });
    const t = time + 2.8, prev = job;
    job = (function* (){ if (prev) yield* prev; while (time < t) yield 'draw'; if (base === b){ b.dispose(); base = null; } })();
    syncBar();
  }

  /* ---------- 指针 ---------- */
  function makePad(){
    pad = document.createElement('div'); pad.className = 'fs-pad';
    let id = null, x0 = 0, y0 = 0, lx = 0, lt = 0, moved = 0, t0 = 0, hold = 0;
    const ax = (e) => vertical ? e.clientX / innerWidth : e.clientY / innerHeight, ay = (e) => vertical ? e.clientY / innerHeight : e.clientX / innerWidth;
    pad.addEventListener('pointerdown', (e) => {
      if (id !== null || e.button > 0) return;
      id = e.pointerId; x0 = lx = ax(e); y0 = ay(e); lt = t0 = performance.now(); moved = 0;
      try { pad.setPointerCapture(id); } catch (err){}
      drag.px = x0; drag.py = y0; drag.dx = 0; pad.classList.add('on');
      // 长按：和平时一样收起界面，录屏用
      clearTimeout(hold);
      if (e.pointerType !== 'mouse') hold = setTimeout(() => { hold = 0; if (moved < 8){ id = null; drag.on = false; pad.classList.remove('on'); const c = document.body.classList.toggle('clean'); toast(c ? '长按画面恢复界面' : ''); } }, 600);
    });
    pad.addEventListener('pointermove', (e) => {
      if (id === null){ if (e.pointerType === 'mouse' && phase === 'run') hover = pick(e.clientX, e.clientY); return; }
      if (e.pointerId !== id) return;
      const x = ax(e), now = performance.now(), L = common.len.value.x;
      moved = Math.max(moved, Math.abs(x - x0) * L);
      if (moved > 8){ clearTimeout(hold); hold = 0; hover = -1; if (opening < 0) drag.on = true; }
      const dx = x - x0;
      drag.dx = 0.7 * Math.tanh(dx / 0.7);
      drag.py = ay(e);
      drag.vx = clamp((x - lx) / Math.max(0.008, (now - lt) / 1000), -2, 2) * 0.35 + drag.vx * 0.65;
      lx = x; lt = now;
    });
    const up = (e) => {
      if (e.pointerId !== id) return;
      id = null; clearTimeout(hold); drag.on = false; pad.classList.remove('on');
      if (e.type === 'pointerup' && moved <= 8 && performance.now() - t0 < 500 && phase === 'run') openSlice(pick(e.clientX, e.clientY), ay(e));
    };
    pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
    pad.addEventListener('pointerleave', () => { hover = -1; });
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(pad);
  }
  function remake(){
    if (running){ Promise.resolve().then(remake); return; }   // 拍片流程里面通知过来的（画风、叶片换了）：等它这一步走完再重拍
    if (on && phase === 'run' && opening < 0){ cancelJob(); build(false); }
  }
  // 半途换一件事做：存图画到一半的要先还原分辨率
  function cancelJob(){ const j = job; job = null; j?.return(); }
  const onResize = () => {
    clearTimeout(resizeT);
    setLen();
    resizeT = setTimeout(() => {
      if (!on || phase !== 'run') return;
      navUpdate.call(nav, 0, 0);       // 镜头视角按新比例重算
      off0 = 0; shift(0);
      remake();
    }, 220);
  };
  // 改网址（后退）：ui 先按 hash 点了季节、时段按钮（hash 里有的才点）。没写的那一半还是进来时的，
  //   state 里这时可能是正在拍的那一片，不能当成新的；收场时 stop() 按 at ≠ home 拨回去
  const onHash = () => {
    if (!on) return;
    cancelJob();
    const [se, td] = (location.hash || '').slice(1).split('-');
    home = { se: Object.prototype.hasOwnProperty.call(SEASON, se) ? se : home.se, td: Object.prototype.hasOwnProperty.call(TOD, td) ? td : home.td };
    state.season = home.se; state.tod = home.td; flags.snapNext = true;
    tools.done();
  };
  const onLost = () => { if (on) tools.done(); };

  /* ---------- 开始、结束 ---------- */
  function start(){
    outro?.();                        // 上一次的淡出还没放完
    on = true; time = 0; prepT = 0; phase = 'prep'; opening = -1; saving = false; job = null; drag.on = false; wind = 0; hover = -1;
    home = { se: state.season, td: state.tod }; at = { ...home }; wet0 = weather.wet; worldDirty = false;
    mode = 'year'; vertical = true; mix = true; dirOf = {};
    data = new Float32Array(M * ROWS * 4);
    seamTex = new THREE.DataTexture(data, M, ROWS, THREE.RGBAFormat, THREE.FloatType);
    seamTex.minFilter = seamTex.magFilter = THREE.NearestFilter; seamTex.generateMipmaps = false; seamTex.needsUpdate = true;
    common.tSeam.value = seamTex;
    if (document.pointerLockElement) document.exitPointerLock?.();
    off0 = 0; held = false;
    app.director = director;
    setLen(); makePad(); makeBar();
    unsub = [onArtStyle(remake, { now: false }), onLeafStyle(() => { if (leafReady) remake(); })];
    leafReady = true;
    addEventListener('resize', onResize); addEventListener('hashchange', onHash);
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    toast('拖动推开季节 · 点一片走进去');
  }
  let leafReady = false, dirOf = {};
  function stop(){
    if (!on) return;
    on = false; leafReady = false;
    clearTimeout(resizeT);
    removeEventListener('resize', onResize); removeEventListener('hashchange', onHash);
    renderer.domElement.removeEventListener('webglcontextlost', onLost);
    unsub.forEach(f => f?.()); unsub = [];
    pad.remove(); pad = null; if (bar){ bar.onclick = null; bar = null; }
    cancelJob();
    // 场景还停在别的季节（没拼完就退出）：一口气拨回去
    if (worldDirty || !same(at, home)){ for (const _ of goBack()); }
    worldDirty = false;
    if (blobURL && document.getElementById('lightbox')?.hidden !== false){ URL.revokeObjectURL(blobURL); blobURL = ''; }
    // 镜头交还；画面偏移慢慢滑回去（机位卡片又出来了）
    if (held) nav.update = navUpdate;
    if (held && off0 && state.mode === 'spot' && !reduceMotion){
      let t = 0;
      const own = navUpdate;
      const ease = (dt, T) => {
        own.call(nav, dt, T); t += dt;
        const k = inOut(Math.min(1, t / 0.5));
        if (k >= 1 || state.mode !== 'spot'){ if (nav.update === ease) nav.update = own; return; }
        if (camera.view?.enabled) shift(camera.view.offsetX * k);
      };
      nav.update = ease;
    }
    app.frozen = false; app.director = null;
    // 淡出：拼好的画面盖在活的场景上慢慢消失，然后释放贴图
    const { w, h, dpr } = post.size();
    let last = null, live = null;
    const end = () => {
      if (!last) { release(); outro = null; return; }
      clearTimeout(timer);
      if (app.director === fade) app.director = null;
      last.dispose(); live?.dispose(); last = null; outro = null;
    };
    let timer = 0, ft = 0;
    const fade = (dt) => {
      ft += dt / 0.5;
      if (ft >= 1 || post.size().w !== w || post.size().h !== h){ end(); app.draw(); return; }
      app.draw();
      copy(last.texture, null, 1 - inOut(ft));
    };
    if (phase === 'run' && !reduceMotion && !renderer.getContext().isContextLost() && slices.some(s => s.ready)){
      last = newRT(w, h);
      composite(last, dpr);
      release();
      app.director = fade; outro = end; timer = setTimeout(end, 1500);
    } else end();
    phase = '';
  }
  function release(){
    slices.forEach(free); slices = []; poses = null;
    base?.dispose(); base = null; full?.dispose(); full = null; thumbRT?.dispose(); thumbRT = null;
    seamTex?.dispose(); seamTex = null; common.tSeam.value = null; data = null;
    mSlice.uniforms.tS.value = mCopy.uniforms.tS.value = null;
  }
  return {
    start, stop,
    key(e){
      const i = ['1', '2', '3'].indexOf(e.key);
      if (i >= 0){ setMode(Object.keys(MODES)[i]); return true; }
      return false;
    },
  };
}

export default { id: 'foursee', label: '四时同框', key: 'T', note: '同一个机位，春夏秋冬或一天的光，拼在一张画面里', create };
