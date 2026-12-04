// 玩法「作画」：从一张空白的纸开始，把眼前这一幕画出来，约 12 秒，画完活过来，接回正常画面
//
// 分幕：展纸 → 起稿（笔尖领着线走）→ 铺色（水色一片片洇开，碰到物体边缘停一停）→ 压重色 → 细部 → 点睛（灯、高光、落款、钤印）→ 活过来
//
// 开始前：镜头在飞、雾和画面偏移还在滑、季节正在换，就先把纸铺开，在纸底下把场景快进到走稳，再抓成画
// 做法：定住镜头和动画，抓一帧成画（当前画风）和一帧三渲二底色（带墨线强度、深度），之后全是对这几张图的合成，不再渲染场景：
//   线稿：墨线强度读回 CPU，细化成一像素宽的骨架，顺着骨架走成一笔一笔的折线，排好先后，画成会生长的笔触带
//   铺色：把成画压成大块的底色（Kuwahara），读回一张小格子图，多个水头同时往外漫（Dijkstra）：同一块颜色里漫得快，
//     碰到颜色、深度的边漫得慢，远处的先动、近处的后动，得到每个格子的「湿到的时间」
//   重活（描线、漫色、编译）都放在展完纸、满屏白纸不动的那一帧里做，看不出卡
// 收尾：画好以后世界重新动起来，活的画面从主体往外替掉静止的画；最后交还给正常渲染，画面一模一样
import { THREE, reduceMotion } from '../ctx.js';
import { SEASON, TOD, state, cur, flags } from '../season.js';
import { getArtStyle, styleDef } from '../artstyle.js';

const { clamp, smoothstep, lerp } = THREE.MathUtils;
// 时间表（秒，从展完纸算起）
const UNROLL = 0.95;
const TL = { line: [0.25, 3.7], wash: [2.7, 6.1], dark: [5.2, 7.5], fine: [6.8, 9.0], spark: [8.7, 9.6], sign: [8.9, 10.0], stamp: 10.15, hold: 11.1, wake: 12.9 };

// 各画风的纸、线和笔意
//   op 颜料盖不盖得住底（0 透明水色、1 不透明），soft 水色边缘化开的时间，ring 湿边积色，gray 先墨后色，margin 留多宽的纸边（短边的比例；水墨、水彩的成画自己有纸边）
const LOOK = {
  toon: { paper: [0.968, 0.944, 0.892], line: [0.36, 0.31, 0.30], lineW: 1.5, pencil: 1, op: 0.85, soft: 0.05, ring: 0.10, gray: 0, margin: 0.042, grain: 0, first: 0.62 },
  ink: { paper: [0.957, 0.937, 0.888], line: [0.10, 0.10, 0.11], lineW: 2.3, pencil: 0, op: 0, soft: 0.24, ring: 0.42, gray: 1, margin: 0, grain: 1, first: 0.5, ownSeal: 1 },   // ownSeal：成画自带朱印，落款不再另盖
  watercolor: { paper: [0.985, 0.972, 0.94], line: [0.42, 0.39, 0.40], lineW: 1.35, pencil: 1, op: 0, soft: 0.16, ring: 0.42, gray: 0, margin: 0, grain: 2, first: 0.5 },
  qinglv: { paper: [0.80, 0.69, 0.51], line: [0.16, 0.17, 0.20], lineW: 1.7, pencil: 0, op: 0.8, soft: 0.12, ring: 0.18, gray: 0, margin: 0.03, grain: 3, first: 0.6,
    night: { paper: [0.058, 0.098, 0.20], line: [0.80, 0.66, 0.36] } },
};

// 作画时收起标题、读数、画风按钮；「结束」两秒后也隐去，点一下画面再出来，画面干净好录屏
// 画完隔一会儿才把界面淡回来，只留「再画一遍」「退出」
const CSS = `.paint-busy .title,.paint-busy .readout,.paint-busy #artstyle,.paint-busy .toast{display:none!important}
.paint-busy #extras{opacity:.4;transition:opacity .4s}.paint-busy.paint-quiet #extras{opacity:0;pointer-events:none}
.paint-busy #extras:hover,.paint-busy #extras:focus-visible{opacity:1}
[data-play=painting]:not(.paint-busy) #extras{display:none!important}
[data-play=painting] .play-bar{bottom:calc(env(safe-area-inset-bottom,0px) + 18px)}
.paint-end .title,.paint-end .readout,.paint-end #artstyle,.paint-end .play-bar{animation:paint-in .8s 1.5s both}
@keyframes paint-in{from{opacity:0}}`;

/* ---------- 着色器 ---------- */
const HEAD = `
  varying vec2 vUv; uniform sampler2D tNoise; uniform vec2 res; uniform float dpr;
  float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return texture2D(tNoise, (i + f + 0.5) / 256.0).r; }
  vec2 turn(vec2 p){ return vec2(p.x * 0.83 - p.y * 0.56, p.x * 0.56 + p.y * 0.83); }
  float fb3(vec2 p){ return vnoise(p) * 0.55 + vnoise(turn(p) * 2.1 + 31.0) * 0.3 + vnoise(p * 4.3 + 7.0) * 0.15 - 0.5; }
  float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }`;
// 描线、漫色用的小图：r 墨线强度（取这一小块里最强的），g 离镜头的距离（对数），b 亮度
const SCAN = HEAD + `
  #include <packing>
  uniform sampler2D tBase, tDepth; uniform vec2 px; uniform float cNear, cFar;
  void main(){
    float e = 0.0;
    for (int i = 0; i < 4; i++){ vec2 o = (vec2(mod(float(i), 2.0), floor(float(i) * 0.5)) - 0.5) * px; e = max(e, texture2D(tBase, vUv + o).a); }
    float z = -perspectiveDepthToViewZ(texture2D(tDepth, vUv).x, cNear, cFar);
    gl_FragColor = vec4(e, clamp(log2(max(z, 1.0)) / 9.0, 0.0, 1.0), luma(texture2D(tBase, vUv).rgb), 1.0);
  }`;
// 大笔铺色的底图：Kuwahara，把叶片、窗格这些细部抹成一块块平的颜色
const BLOCK = HEAD + `
  uniform sampler2D tSrc; uniform vec2 px;
  void main(){
    vec3 best = vec3(0.0); float bv = 1e9;
    for (int q = 0; q < 4; q++){
      vec2 sg = vec2(q == 0 || q == 2 ? -1.0 : 1.0, q < 2 ? -1.0 : 1.0);
      vec3 m = vec3(0.0), s = vec3(0.0);
      for (int y = 0; y < 5; y++) for (int x = 0; x < 5; x++){
        vec3 c = texture2D(tSrc, vUv + sg * vec2(float(x), float(y)) * px).rgb; m += c; s += c * c;
      }
      m /= 25.0; s = abs(s / 25.0 - m * m);
      float v = s.r + s.g + s.b;
      if (v < bv){ bv = v; best = m; }
    }
    gl_FragColor = vec4(best, 1.0);
  }`;
// 笔毛：顺着色块边缘的方向拉长的噪声
const BRISTLE = HEAD + `
  uniform sampler2D tSrc; uniform vec2 px;
  void main(){
    vec2 p = gl_FragCoord.xy, g = vec2(0.0);
    for (int i = 0; i < 8; i++){
      float a = float(i) * 0.785398; vec2 d = vec2(cos(a), sin(a));
      g += d * (luma(texture2D(tSrc, vUv + d * px * 5.0).rgb) + luma(texture2D(tSrc, vUv + d * px * 11.0).rgb));
    }
    float fa = (vnoise(p / 150.0) - 0.5) * 2.4 + 0.35;
    vec2 t = normalize(vec2(-g.y, g.x) * 6.0 * sign(g.x + g.y * 0.31 + 1e-4) * vec2(1.0) + vec2(cos(fa), sin(fa)) * 0.12);
    float s = 0.0;
    for (int i = -9; i <= 9; i++) s += vnoise((p + t * float(i) * 2.2) * 0.42);
    s /= 19.0;
    gl_FragColor = vec4(clamp((s - 0.5) * 3.2 + 0.5, 0.0, 1.0), vnoise(p / 23.0), 0.0, 1.0);
  }`;
// 水墨的成画左下角自带一方朱印：抹掉它，留到最后再钤。盖住的只有印那么大，拿上下的画面镜像接过来，边上用噪声打散
const CLEAN = HEAD + `
  uniform sampler2D tSrc; uniform vec2 at;
  void main(){
    vec3 col = texture2D(tSrc, vUv).rgb;
    vec2 p = gl_FragCoord.xy / dpr, sz = res / dpr, d = p - at, q = mat2(0.9986, -0.0523, 0.0523, 0.9986) * d;
    float bx = max(abs(q.x), abs(q.y));
    if (bx < 26.0){
      float m = 1.0 - smoothstep(14.5, 17.5, bx + (vnoise(p * 0.22) - 0.5) * 5.0);
      vec2 j = vec2(vnoise(p * 0.11 + 5.0) - 0.5, 0.0) * 5.0;
      vec3 a = texture2D(tSrc, (vec2(p.x, at.y + 38.0 - d.y * 1.0) + j) / sz).rgb, b = texture2D(tSrc, (vec2(p.x, max(at.y - 38.0 - d.y, 4.0)) - j) / sz).rgb;
      col = mix(col, mix(b, a, smoothstep(-13.0, 9.0, d.y + (vnoise(p * 0.16 + 31.0) - 0.5) * 14.0)), m);
    }
    gl_FragColor = vec4(col, 1.0);
  }`;
const COPY = `uniform sampler2D tS; uniform float alpha; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tS, vUv).rgb, alpha); }`;
// 笔触带
const STROKE_V = `
  attribute vec4 a; attribute vec4 b;   // a：位置、朝外的方向（已带左右）；b：画到这里的时间、半宽、笔画里的长度、随机数
  uniform vec2 size; varying float vT, vW, vS, vR, vX;
  void main(){
    float w = b.y + 1.2; vT = b.x; vW = b.y; vS = b.z; vR = abs(b.w); vX = sign(b.w) * w;
    gl_Position = vec4((a.xy + a.zw * w) / size * 2.0 - 1.0, 0.0, 1.0);
  }`;
const STROKE_F = `
  uniform sampler2D tNoise; uniform float now, pencil, dpr; varying float vT, vW, vS, vR, vX;
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return texture2D(tNoise, (i + f + 0.5) / 256.0).r; }
  void main(){
    if (vT > now) discard;
    float x = abs(vX), a = 1.0 - smoothstep(vW - 0.45, vW + 0.55, x + (vnoise(vec2(vS * 0.5, vR * 91.0 + sign(vX) * 4.0)) - 0.5) * mix(1.2, 0.6, pencil) * min(vW, 1.0));
    vec2 p = gl_FragCoord.xy / dpr;
    // 铅笔：石墨只沾在纸的凸处；毛笔：行笔快的地方飞白
    float g = vnoise(p * 1.15) * 0.6 + vnoise(p * 2.3 + 9.0) * 0.4;
    float pen = smoothstep(0.18, 0.62, g + 0.26) * (0.62 + 0.38 * vnoise(vec2(vS * 0.05, vR * 50.0)));
    float dry = smoothstep(0.50, 0.86, vnoise(vec2(vS * 0.028, vR * 77.0)));
    float bru = mix(1.0, smoothstep(0.35, 0.6, vnoise(vec2(vS * 0.05, vX * 1.7 + vR * 31.0))), dry * 0.85) * (0.72 + 0.28 * vnoise(vec2(vS * 0.04 + 5.0, vR * 13.0)));
    a *= mix(bru, pen, pencil);
    gl_FragColor = vec4(a, a, a, 1.0);
  }`;
// 成画
const MAIN = HEAD + `
  uniform sampler2D tFinal, tSealed, tBlock, tLine, tField, tAux, tBris, tText, tLive, tGrain;
  uniform float now, unroll, night, wake, pencil, op, soft, ring, gray, margin, grain, first, stamp, handA, handLift, handK, spark, haveText, dark, slip, penL;
  uniform vec2 tWash, tDark, tFine, focus, hand, handV; uniform vec3 paperC, lineC, textC, sealC; uniform vec4 box, seal, sealF;

  /* 纸：和各画风成画里的纸一个样子 */
  float inkPaper(vec2 p){
    vec2 q = vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8);
    float t = (vnoise(q * 0.012) * 0.6 + vnoise(q * 0.031 + 17.0) * 0.4 - 0.5) * 0.05, pa = vnoise(q * 0.025 + 5.0);
    for (int i = 0; i < 2; i++){
      float a = float(i) * 2.1 + 0.4; vec2 r = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
      float n = vnoise(vec2(r.x * 0.04, r.y * 0.8) + float(i) * 13.0);
      t += smoothstep(0.93, 1.0, 1.0 - abs(n * 2.0 - 1.0)) * smoothstep(0.5, 0.75, i == 0 ? pa : 1.0 - pa) * 0.035;
    }
    t += sin(p.y * 2.1 + pa * 2.0) * 0.006;
    t -= smoothstep(0.95, 1.0, cos((p.x + pa * 6.0) * 0.09)) * 0.006;
    return t + (hash12(floor(p)) - 0.5) * 0.018;
  }
  vec3 paper(vec2 p, out float h){
    h = vnoise(p * 0.13) * 0.5 + vnoise(turn(p) * 0.29) * 0.3 + vnoise(p * 0.75) * 0.2;      // 纸的凹凸，颜料沉在凹处
    if (grain > 2.5){
      vec4 g = texture2D(tGrain, p / 512.0); h = g.g;
      float stain = texture2D(tGrain, p / 2300.0 + 0.3).b * 0.65 + g.b * 0.35 - 0.5;
      return paperC * (1.0 + (g.r - 0.5) * mix(0.22, 0.36, dark) + stain * mix(0.17, 0.32, dark));
    }
    if (grain > 1.5){ vec4 g = texture2D(tGrain, p / 512.0); h = g.r; return paperC * (1.0 + (g.g - 0.5) * 0.26); }
    if (grain > 0.5) return paperC * (1.0 + inkPaper(p));
    float l = vnoise(p * 0.5 + vec2(0.5, -0.5)) - vnoise(p * 0.5);
    return paperC * (1.0 + l * 0.05 + (hash12(floor(p)) - 0.5) * 0.02 + (vnoise(p * 0.012) - 0.5) * 0.025);
  }
  // 宽出来的圆头胶囊，笔的各段都用它
  float seg(vec2 p, float a, float b, float ra, float rb){ float t = clamp((p.y - a) / (b - a), 0.0, 1.0); return abs(p.x) - mix(ra, rb, t) + max(max(a - p.y, p.y - b), 0.0); }

  void main(){
    vec2 p = gl_FragCoord.xy / dpr, sz = res / dpr, uv = vUv;
    float ms = min(sz.x, sz.y), h;
    vec3 pap = paper(p, h);
    vec3 F = texture2D(tFinal, uv).rgb;
    // 水墨的朱印：钤印之前用抹掉印的那张
    if (gray > 0.5){
      vec2 sq0 = p - (sz.x < 760.0 ? vec2(32.0, 134.0) : vec2(44.0, 46.0));
      if (dot(sq0, sq0) < 1400.0) F = mix(F, texture2D(tSealed, uv).rgb, unroll < 1.0 ? 1.0 : smoothstep(0.0, 0.1, seal.w));
    }

    /* 时间场：格子图双线性取，坐标先被噪声推一推，边就毛了 */
    vec2 warp = vec2(fb3(p / 46.0), fb3(p / 46.0 + 40.0)) * 22.0 + vec2(fb3(p / 11.0 + 9.0), fb3(p / 11.0 + 70.0)) * mix(7.0, 2.0, op);
    vec4 T = texture2D(tField, uv + warp / sz);
    vec4 bs = texture2D(tBris, uv);
    float nz = fb3(p / 120.0 + 3.0), n2 = fb3(p / 30.0 + 13.0);

    /* 颜色都当成「透过率」：成色 = 纸 × 透过率的浓度次方 */
    vec3 K = texture2D(tBlock, uv + warp * mix(0.30, 0.10, op) / sz).rgb;
    vec3 Fm, pc = max(paperC, 0.02);
    // 点睛：白天是比周围亮出一截的小高光，夜里是亮着的灯和窗。先按没点亮的画，最后从主体往外一处处点亮
    float inner = smoothstep(0.045, 0.085, min(min(p.x, sz.x - p.x), min(p.y, sz.y - p.y)) / ms);   // 成画自己留的纸边不算灯
    // 灯的范围从大块底色上取，再抹匀一点：没有碎锯齿，金线、细高光也不会被当成灯熄掉
    vec3 Kb = (K + texture2D(tBlock, uv + vec2(5.0, 2.0) / sz).rgb + texture2D(tBlock, uv + vec2(-2.0, 5.0) / sz).rgb + texture2D(tBlock, uv + vec2(-5.0, -2.0) / sz).rgb + texture2D(tBlock, uv + vec2(2.0, -5.0) / sz).rgb
      + texture2D(tBlock, uv + vec2(9.0, -8.0) / sz).rgb + texture2D(tBlock, uv + vec2(-9.0, 8.0) / sz).rgb) / 7.0;
    float gild = dark * step(2.5, grain);                                                         // 磁青底上的金线
    float lk0 = luma(K), lkb = luma(Kb), nk = smoothstep(0.4, 0.8, night);
    float warm = mix(1.0, smoothstep(0.07, 0.18, Kb.r - Kb.b) * smoothstep(0.50, 0.70, lkb), gray);
    float glow = inner * warm * nk * smoothstep(0.36, 0.60, gray > 0.5 || gild > 0.5 ? lkb : lk0) * mix(0.45, 1.0, smoothstep(0.02, 0.16, Kb.r - Kb.b));
    float lit = inner * warm * max(smoothstep(0.06, 0.24, luma(F) - lk0) * mix(0.55 * (1.0 - gray), 1.0 - gray, nk), nk * smoothstep(0.42, 0.66, mix(luma(F), lkb, gray)));
    lit = mix(lit, inner * nk * smoothstep(0.34, 0.56, lkb) * smoothstep(0.02, 0.14, Kb.r - Kb.b), gild);
    float when = vnoise(p / (ms * 0.10) + 5.0) * 0.50 + T.b * 0.38, on = smoothstep(when, when + 0.14, spark);
    vec3 dimC = mix(vec3(1.0), vec3(0.40, 0.44, 0.58), nk);
    vec3 off0 = min(F, K) * mix(vec3(1.0), dimC, max(glow, nk * smoothstep(0.30, 0.5, lk0)));
    // 水墨没点亮的窗是淡墨，不带颜色
    vec3 tint = paperC / luma(paperC);
    off0 = mix(off0, tint * luma(F) * 0.86, gray);
    vec3 F0 = mix(F, off0, lit * (1.0 - on));
    Fm = F0 + F * max(lit, glow) * on * (1.0 - smoothstep(when + 0.10, when + 0.6, spark)) * mix(0.12, 0.36, op) * step(spark, 0.999);
    K = mix(K, mix(K * dimC, tint * lkb * 0.90, gray), glow * (1.0 - on));

    float gk = 1.0 - smoothstep(0.0, 0.24, (now - tFine.x - 0.75) / 1.75 - T.b * 0.72 + nz * 0.22 + n2 * 0.10);   // 水墨：先墨后色
    vec3 Kt = clamp(K / pc, 0.015, 1.0), Ft = clamp(F / pc, 0.015, 1.0);
    float skyK = 1.0 - texture2D(tAux, uv + warp * 0.2 / sz).r * mix(0.94, 0.25, nk);             // 白天的天留到设色一次染成
    if (gray > 0.5){
      // 淡淡的天色先不画，留到设色；墨只压看得出深浅的地方
      float dl = -log(max(luma(Kt), 0.02)); dl *= smoothstep(0.03, 0.2, dl) * 1.15 * skyK;
      Kt = mix(Kt, vec3(exp(-dl)), gk); Fm = mix(Fm, pc * pow(luma(Ft), 1.0), gk * 0.96);
    }

    /* 第一遍：大块水色 */
    float w1 = tWash.y - tWash.x, a1 = now - tWash.x - T.r * w1 * 0.86 + (bs.r - 0.5) * 0.16 * op + (h - 0.5) * 0.10;
    float m1 = smoothstep(0.0, soft, a1);
    float wet = exp(-max(a1, 0.0) / 0.75);                                                        // 刚上的水色又湿又浓，干了变浅
    float front = exp(-pow(max(a1 - soft * 0.5, 0.0) / 0.16, 2.0)) * step(0.0, a1);
    float den = first * mix(1.0, skyK, gray) * (1.0 + mix(0.28, 0.75, gray) * wet) * (1.0 + nz * 0.5 + n2 * 0.28) + (h - 0.5) * 0.35 * (1.0 - op);
    den += ring * (front * 1.3 + T.a * 0.55 * (1.0 - op));                                       // 湿边、干后停在边上的水痕
    vec3 c1 = mix(pap * pow(Kt, vec3(max(den, 0.05))), mix(pap, K, first + 0.16) * (1.0 + (bs.r - 0.5) * 0.10), op);
    c1 *= 1.0 - front * 0.05 * mix(1.0, skyK, gray);
    // 色头前面的水先把纸打湿
    float damp = smoothstep(-0.34, 0.0, a1) * (1.0 - m1) * (1.0 - op) * mix(1.0, skyK, gray);

    /* 第二遍：重色和阴影，暗的先压 */
    float dk = 1.0 - luma(Kt), w2 = tDark.y - tDark.x;
    float a2 = now - tDark.x - (T.g * 0.62 + (1.0 - smoothstep(0.1, 0.75, dk)) * 0.22) * w2 + (bs.r - 0.5) * 0.34 + n2 * 0.18;
    float m2 = smoothstep(0.0, 0.10 + soft * 0.5, a2), f2 = exp(-pow(max(a2, 0.0) / 0.12, 2.0)) * step(0.0, a2);
    vec3 mid = mix(K, F0, 0.4); if (gray > 0.5){ float dm = -log(max(luma(clamp(mid / pc, 0.0, 1.0)), 0.02)); dm *= smoothstep(0.02, 0.16, dm) * skyK; mid = mix(mid, pc * exp(-dm), gk); }
    vec3 c2 = mix(pap * pow(clamp(mid / pc, 0.015, 1.0), vec3(0.94 + n2 * 0.25 + f2 * ring * 1.4)), mid * (1.0 + (bs.r - 0.5) * 0.07), op);

    /* 第三遍：细部，一笔笔扫成成画 */
    float w3 = tFine.y - tFine.x;
    float a3 = now - tFine.x - T.b * w3 * 0.66 + (bs.r - 0.5) * 0.46 + (bs.g - 0.5) * 0.3;
    float m3 = smoothstep(0.0, 0.16, a3 - 0.06);

    vec3 col = pap * (1.0 - damp * 0.045);
    col = mix(col, c1, m1 * mix(1.0, smoothstep(-0.25, 0.25, bs.r - 0.28 + a1 * 1.4), op));
    col = mix(col, c2, m2);
    // 线稿：颜料盖上去就淡下去，到细部换成成画自己的线
    float L = texture2D(tLine, uv).r;
    float lk = mix(mix(0.92, mix(0.62, 0.86, gild), m1), mix(0.45, 0.80, gild), m2);
    col = mix(col, mix(col * lineC, lineC, mix(0.75, 0.55, penL)), L * lk);
    col = mix(col, Fm, m3);

    /* 题签：画面太花、字压不住时，从纸边伸进来一条旧笺，跟着纸边一起撕毛 */
    if (haveText > 0.5 && slip > 0.0){
      vec4 bb = vec4(box.x - 9.0, seal.y - seal.z * step(0.5, sealC.r) - 11.0, box.x + box.z + 8.0, box.y + box.w + 9.0);
      if (box.x > sz.x * 0.5) bb.z = sz.x + 9.0; else bb.x = -9.0;
      bb.y = mix(bb.w - 2.0, bb.y, smoothstep(0.0, 1.0, slip));
      vec2 c = (bb.xy + bb.zw) * 0.5, hf = (bb.zw - bb.xy) * 0.5, q = abs(p - c) - hf, q2 = abs(p - c - vec2(1.5, -2.5)) - hf;
      float d = max(q.x, q.y) + (vnoise(p * 0.35) - 0.5) * 2.0 + (vnoise(p * 0.09 + 3.0) - 0.5) * 3.0;
      col *= 1.0 - 0.15 * (1.0 - wake) * (1.0 - smoothstep(-2.0, 6.0, max(q2.x, q2.y)));
      vec3 sl = vec3(0.905, 0.855, 0.745) * (1.0 + (vnoise(p * 0.8) - 0.5) * 0.05 + (vnoise(vec2(p.x * 0.05, p.y * 1.1)) - 0.5) * 0.04) * (1.0 - 0.14 * smoothstep(3.0, 0.0, abs(d + 1.0)));
      col = mix(col, mix(sl, sl * mix(vec3(1.0), col, 0.5), 0.28), (1.0 - smoothstep(-0.8, 0.8, d)) * 0.93 * (1.0 - wake));
    }

    /* 纸边 */
    if (margin > 0.0){
      vec2 eb = min(p, sz - p);
      float lim = margin * ms * (1.0 + 0.5 * fb3(p / 90.0 + 21.0)) + fb3(vec2(p.x, p.y) / 26.0 + 2.0) * 9.0 + (bs.r - 0.5) * 7.0 * op;
      float mb = min(eb.x, eb.y) - lim + wake * 1.9 * (margin * ms + 24.0);
      float ins = smoothstep(-1.0, 1.5, mb);
      float edgeRing = exp(-max(mb, 0.0) / 4.0) * (1.0 - wake) * m1 * 0.14;
      col = mix(pap, col * (1.0 - edgeRing), ins);
    }

    /* 落款、钤印 */
    if (haveText > 0.5){
      vec2 t = (p - box.xy) / box.zw;
      if (t.x > 0.0 && t.x < 1.0 && t.y > 0.0 && t.y < 1.0){
        vec4 tx = texture2D(tText, t);
        float a = tx.r * smoothstep(0.0, 0.06, stamp - tx.b) * (0.80 + 0.20 * vnoise(p * 0.9));
        col = mix(col, textC, a * (1.0 - wake));
      }
      vec2 sq = p - seal.xy; sq = mat2(0.9986, -0.0523, 0.0523, 0.9986) * sq;
      float hit = seal.w, sc = seal.z * mix(1.22, 1.0, smoothstep(0.0, 0.10, hit));
      vec2 st = sq / sc * 0.5 + 0.5;
      if (hit > 0.0 && sealC.r > 0.5 && st.x > -0.2 && st.x < 1.2 && st.y > -0.2 && st.y < 1.2){
        float bx = max(abs(sq.x), abs(sq.y)) - sc + (vnoise(p * 0.5) - 0.5) * 1.6;
        float a = 1.0 - smoothstep(-0.7, 0.7, bx);
        float zi = (st.x > 0.0 && st.x < 1.0 && st.y > 0.0 && st.y < 1.0) ? texture2D(tText, vec2(mix(sealF.x, sealF.z, st.x), mix(sealF.y, sealF.w, st.y))).a : 0.0;
        a *= (1.0 - zi) * smoothstep(0.16, 0.36, fb3(p * 0.35 + 9.0) + 0.5) * smoothstep(0.0, 0.08, hit);
        col = mix(col, sealC, a * 0.92 * (1.0 - wake));
      }
    }

    /* 活过来：活的画面从主体往外替掉静止的画 */
    if (wake > 0.0){
      vec3 live = texture2D(tLive, uv).rgb;
      float d = length((p - focus) / sz.y) / 1.3;
      float wm = smoothstep(0.0, 0.16, wake * 1.45 - d + n2 * 0.10 + nz * 0.16);
      if (margin > 0.0){
        vec2 eb = min(p, sz - p);
        float lim = margin * ms * (1.0 + 0.5 * fb3(p / 90.0 + 21.0)) + fb3(p / 26.0 + 2.0) * 9.0 + (bs.r - 0.5) * 7.0 * op;
        wm *= smoothstep(-1.0, 1.5, min(eb.x, eb.y) - lim + wake * 1.9 * (margin * ms + 24.0));
      }
      wm = max(wm, smoothstep(0.9, 1.0, wake));
      col = mix(col, live, wm);
      // 一圈水光跟着漫出去
      col += exp(-pow((wake * 1.45 - d + n2 * 0.10 + nz * 0.16 - 0.10) / 0.06, 2.0)) * 0.05 * (1.0 - wake);
    }

    /* 展纸：一张纸从上往下铺开，底下还是刚才的画面 */
    if (unroll < 1.0){
      float R = ms * 0.052, y = sz.y + R * 2.4 - (sz.y + R * 4.6) * unroll;       // 纸卷轴心的高度
      float d = p.y - y;
      vec3 under = F * (1.0 - 0.34 * exp(min(d + R, 0.0) / (R * 0.9)) * step(d, 0.0));
      vec3 sheet = pap * (1.0 - 0.10 * exp(-max(d - R, 0.0) / (R * 0.8)));
      float s = clamp(d / R, -1.0, 1.0);
      vec3 roll = paperC * mix(0.64, 1.02, sqrt(max(1.0 - (s - 0.3) * (s - 0.3) / 1.69, 0.0))) * (0.985 + 0.03 * vnoise(vec2(p.x * 0.02, s * 9.0)));
      col = d > R ? sheet : d > -R ? mix(roll, under, smoothstep(R - 1.0, R, -d)) : under;
    }

    /* 手里的笔 */
    if (handA > 0.001){
      vec2 ax = normalize(vec2(0.40, 0.92)), pr = p - hand - vec2(0.2, 0.75) * handLift * 16.0;
      for (int k = 0; k < 2; k++){
        vec2 q = k == 0 ? pr - vec2(9.0, -7.0) * handK * (0.7 + handLift * 1.6) : pr;
        vec2 l = vec2(q.x * ax.y - q.y * ax.x, dot(q, ax)) / handK;
        // 笔头被纸带着弯：越靠尖弯得越多
        float b = clamp(1.0 - l.y / 34.0, 0.0, 1.0);
        l.x += dot(handV, vec2(ax.y, -ax.x)) * b * b * 9.0 * (1.0 - pencil) * (1.0 - handLift);
        float d; vec3 c;
        if (pencil > 0.5){
          float tip = seg(l, 0.0, 20.0, 0.4, 4.3), rod = seg(l, 20.0, 190.0, 4.3, 4.3);
          d = min(tip, rod);
          float x = l.x / 4.3;
          c = l.y < 5.0 ? vec3(0.22, 0.21, 0.22) : l.y < 20.0 + 1.6 * cos(x * 6.0) ? vec3(0.90, 0.76, 0.56) : x < -0.33 ? vec3(0.78, 0.42, 0.22) : x < 0.4 ? vec3(0.92, 0.58, 0.28) : vec3(0.66, 0.33, 0.19);
          if (l.y > 178.0) c = vec3(0.35, 0.30, 0.30);
        } else {
          float hb = clamp(l.y / 36.0, 0.0, 1.0);
          float hair = max(abs(l.x) - 6.4 * pow(hb, 0.62) * mix(1.0, 0.80, smoothstep(0.55, 1.0, hb)), max(-l.y, l.y - 37.0)), rod = seg(l, 36.0, 230.0, 5.0, 4.4);
          d = min(hair, rod);
          float sh = sqrt(max(1.0 - pow(l.x / 6.4, 2.0), 0.0)), st = vnoise(vec2(l.x * 1.9, l.y * 0.05));
          c = l.y < 37.0 ? mix(vec3(0.09, 0.09, 0.10), vec3(0.62, 0.54, 0.45), smoothstep(16.0, 34.0, l.y + st * 8.0)) * (0.72 + 0.28 * sh + 0.16 * st)
            : l.y < 42.0 ? vec3(0.20, 0.13, 0.10) : vec3(0.70, 0.54, 0.32) * (0.62 + 0.42 * sh) * (1.0 - 0.28 * smoothstep(1.4, 0.2, abs(mod(l.y, 62.0) - 50.0)));
        }
        if (k == 0) col *= 1.0 - 0.20 * handA * (1.0 - smoothstep(-4.0, 5.0 + handLift * 6.0, d * handK)) * smoothstep(250.0, 60.0, l.y);
        else col = mix(col, c, (1.0 - smoothstep(-0.6, 0.6, d * handK)) * handA * mix(0.94, 0.0, smoothstep(90.0, pencil > 0.5 ? 190.0 : 228.0, l.y)));
      }
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

/* ---------- 描线 ---------- */
// Zhang–Suen 细化：只过一遍还活着的像素，原地改
function thin(m, W, H){
  let list = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (m[y * W + x]) list.push(y * W + x);
  for (let it = 0; it < 14; it++){
    let changed = 0;
    for (let ph = 0; ph < 2; ph++){
      const del = [];
      for (const i of list){
        if (!m[i]) continue;
        const p2 = m[i - W], p3 = m[i - W + 1], p4 = m[i + 1], p5 = m[i + W + 1], p6 = m[i + W], p7 = m[i + W - 1], p8 = m[i - 1], p9 = m[i - W - 1];
        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (b < 2 || b > 6) continue;
        const a = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
        if (a !== 1) continue;
        if (ph ? (p2 && p4 && p8) || (p2 && p6 && p8) : (p2 && p4 && p6) || (p4 && p6 && p8)) continue;
        del.push(i);
      }
      for (const i of del) m[i] = 0;
      changed += del.length;
    }
    if (!changed) break;
    list = list.filter(i => m[i]);
  }
  return list;
}
// 顺着骨架走成折线：岔路口挑最顺的那条，拐得太急就收笔
function trace(m, W, H, list){
  const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1], off = DX.map((d, k) => d + DY[k] * W);
  const deg = (i) => { let n = 0; for (const o of off) n += m[i + o]; return n; };
  const starts = list.filter(i => deg(i) === 1).concat(list);
  const out = [];
  for (const s of starts){
    if (!m[s]) continue;
    const pts = [s]; m[s] = 0;
    for (;;){
      const i = pts[pts.length - 1], j = pts[Math.max(0, pts.length - 7)];
      const vx = i % W - j % W, vy = (i / W | 0) - (j / W | 0), vl = Math.hypot(vx, vy);
      let best = -1, bc = -2, n = 0;
      for (let k = 0; k < 8; k++){
        const q = i + off[k];
        if (!m[q]) continue;
        n++;
        const c = vl ? (DX[k] * vx + DY[k] * vy) / (vl * Math.hypot(DX[k], DY[k])) : (k % 2 ? 0 : 0.1);
        if (c > bc){ bc = c; best = q; }
      }
      if (best < 0 || (vl > 3 && bc < (n > 1 ? 0.25 : -0.2))) break;
      pts.push(best); m[best] = 0;
    }
    if (pts.length > 5) out.push(pts);
  }
  return out;
}

export default {
  id: 'painting', label: '作画', key: 'B', note: '从一张白纸开始，线稿、上色，画出眼前这一幕',
  create(app, tools){
    const { renderer, camera } = app, { post } = tools;
    if (!renderer.capabilities.isWebGL2) throw new Error('webgl2');
    let phase = '', t = 0, R = null;
    const css = document.createElement('style'); css.textContent = CSS; document.head.append(css);
    const busy = (on) => document.body.classList.toggle('paint-busy', on);
    const rtOpt = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    const RT = (w, h) => new THREE.WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), rtOpt);
    // 值噪声格点表（和 post.js 一个做法）
    let noise = null;
    function getNoise(){
      if (noise) return noise;
      const a = new Uint8Array(65536); let s = 20261129;
      for (let i = 0; i < a.length; i++){ s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s >>> 24; }
      noise = new THREE.DataTexture(a, 256, 256, THREE.RedFormat);
      noise.wrapS = noise.wrapT = THREE.RepeatWrapping; noise.minFilter = noise.magFilter = THREE.LinearFilter; noise.unpackAlignment = 1; noise.needsUpdate = true;
      return noise;
    }
    const U = (o) => ({ tNoise: { value: getNoise() }, res: { value: new THREE.Vector2() }, dpr: { value: 1 }, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }])) });
    const V2 = () => new THREE.Vector2();
    let mats = null;
    function getMats(){
      if (mats) return mats;
      const main = post.pass({ uniforms: U({ tFinal: null, tSealed: null, tBlock: null, tLine: null, tField: null, tAux: null, tBris: null, tText: null, tLive: null, tGrain: null,
        now: -9, unroll: 0, night: 0, wake: 0, pencil: 0, op: 0, soft: 0.1, ring: 0, gray: 0, margin: 0, grain: 0, first: 0.5, stamp: 0, handA: 0, handLift: 0, handK: 1, spark: 0, haveText: 0, dark: 0, slip: 0, penL: 0,
        tWash: V2(), tDark: V2(), tFine: V2(), focus: V2(), hand: V2(), handV: V2(), paperC: new THREE.Vector3(), lineC: new THREE.Vector3(), textC: new THREE.Vector3(), sealC: new THREE.Vector3(),
        box: new THREE.Vector4(), seal: new THREE.Vector4(), sealF: new THREE.Vector4() }), fragmentShader: MAIN });
      return mats = {
        main,
        scan: post.pass({ uniforms: U({ tBase: null, tDepth: null, px: V2(), cNear: 0.3, cFar: 420 }), fragmentShader: SCAN }),
        block: post.pass({ uniforms: U({ tSrc: null, px: V2() }), fragmentShader: BLOCK }),
        clean: post.pass({ uniforms: U({ tSrc: null, at: V2() }), fragmentShader: CLEAN }),
        copy: Object.assign(post.pass({ uniforms: { tS: { value: null }, alpha: { value: 1 } }, fragmentShader: COPY }), { transparent: true }),
        bris: post.pass({ uniforms: U({ tSrc: null, px: V2() }), fragmentShader: BRISTLE }),
        stroke: new THREE.ShaderMaterial({ uniforms: U({ now: 0, size: V2(), pencil: 0 }), vertexShader: STROKE_V, fragmentShader: STROKE_F, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
          blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }),
      };
    }
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
    const late = new THREE.DataTexture(new Uint8Array([255, 255, 255, 0]), 1, 1); late.needsUpdate = true;

    function free(){
      if (!R) return;
      for (const k of ['final', 'sealed', 'base', 'block', 'line', 'bris', 'live']) R[k]?.dispose();
      R.field?.dispose(); R.aux?.dispose(); R.text?.dispose(); R.mesh?.geometry.dispose();
      R = null;
    }

    /* ---------- 抓画 ---------- */
    // 铺纸要用的先摆好（这时成画还没抓）
    function setup(){
      free();
      const { w, h, dpr } = post.size(), id = getArtStyle(), night = TOD[state.tod]?.night ?? cur.night;
      let look = LOOK[id] || LOOK.toon;
      if (id === 'qinglv' && night > 0.1) look = { ...look, paper: [0.815, 0.615, 0.365] };   // 黄昏的绢更黄
      if (look.night && night > 0.6) look = { ...look, ...look.night, dark: 1 };
      R = { w, h, dpr, W: w / dpr, H: h / dpr, id, look };
      const u = getMats().main.uniforms;
      u.res.value.set(w, h); u.dpr.value = dpr; u.night.value = night;
      u.tFinal.value = u.tSealed.value = u.tBlock.value = u.tLine.value = u.tAux.value = u.tBris.value = u.tText.value = u.tLive.value = u.tGrain.value = black; u.tField.value = late;
      for (const k of ['pencil', 'op', 'soft', 'ring', 'gray', 'margin', 'grain', 'first']) u[k].value = look[k];
      u.dark.value = look.dark ? 1 : 0; u.penL.value = look.pencil;
      u.paperC.value.set(...look.paper); u.lineC.value.set(...look.line);
      u.tWash.value.set(...TL.wash); u.tDark.value.set(...TL.dark); u.tFine.value.set(...TL.fine);
      u.now.value = -9; u.unroll.value = 0; u.wake.value = 0; u.haveText.value = 0; u.handA.value = 0; u.spark.value = 0; u.stamp.value = 0; u.slip.value = 0; u.seal.value.w = 0;
      u.focus.value.set(R.W * 0.5, R.H * 0.45);
      // 水彩的纸、青绿的绢直接用它们自己那张纹理
      if (look.grain >= 2){ const g = styleDef(id)?.passes.map(p => { const o = p.uniforms; return o?.tPaper?.value || o?.tSilk?.value; }).find(Boolean); if (g) u.tGrain.value = g; else u.grain.value = 0; }
    }
    function capture(){
      const M = getMats(), u = M.main.uniforms, { w, h, look } = R;
      app.stepWorld(0); app.advance(0); app.stepCamera();      // 有的场景每帧在动画里摆阴影相机
      renderer.shadowMap.needsUpdate = true;
      R.final = RT(w, h); R.base = RT(w, h);
      app.draw({ target: R.final });
      post.toonBase(R.base);
      app.frozen = true;
      if (look.ownSeal){
        R.sealed = R.final; R.final = RT(w, h);
        const c = M.clean.uniforms;
        c.res.value.set(w, h); c.dpr.value = R.dpr; c.tSrc.value = R.sealed.texture; c.at.value.set(...(R.W < 760 ? [32, 134] : [44, 46]));
        post.draw(M.clean, R.final);
      }
      u.tFinal.value = R.final.texture; u.tSealed.value = (R.sealed || R.final).texture;
      u.night.value = cur.night;
    }
    const readBack = (rt) => { const b = new Uint8Array(rt.width * rt.height * 4); renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, b); return b; };

    /* ---------- 备料：满屏白纸不动的那一帧里做完 ---------- */
    function prepare(){
      const M = getMats(), u = M.main.uniforms, { w, h, W, H, dpr } = R, aspect = W / H;
      const set = (m, rt) => { m.uniforms.res.value.set(rt.width, rt.height); m.uniforms.dpr.value = rt.width / W; };
      // 大块底色（半分辨率，两遍）
      const hw = Math.round(W / 1.5), hh = Math.round(H / 1.5);
      const b1 = RT(hw, hh); R.block = RT(hw, hh); R.bris = RT(W, H);
      M.block.uniforms.px.value.set(1.5 / hw, 1.5 / hh);
      const src = R.look.op > 0.82 ? R.base : R.final;                    // 三渲二用没有墨线的底色
      M.block.uniforms.tSrc.value = src.texture; post.draw(M.block, b1);
      M.block.uniforms.px.value.set(2.2 / hw, 2.2 / hh);
      M.block.uniforms.tSrc.value = b1.texture; post.draw(M.block, R.block);
      set(M.bris, R.bris); M.bris.uniforms.px.value.set(1 / W, 1 / H); M.bris.uniforms.tSrc.value = R.block.texture; post.draw(M.bris, R.bris);
      // 描线用的小图
      const gw = Math.round(Math.sqrt(480000 * aspect)), gh = Math.round(gw / aspect);
      const sc = RT(gw, gh), s = M.scan.uniforms;
      s.tBase.value = R.base.texture; s.tDepth.value = post.depth(); s.cNear.value = camera.near; s.cFar.value = camera.far; s.px.value.set(0.5 / gw, 0.5 / gh);
      post.draw(M.scan, sc);
      const A = readBack(sc);
      // 漫色用的格子：颜色取底色，深度取小图
      const fw = Math.round(Math.sqrt(46000 * aspect)), fh = Math.round(fw / aspect), fc = RT(fw, fh);
      M.block.uniforms.tSrc.value = R.block.texture; M.block.uniforms.px.value.set(0.0, 0.0); post.draw(M.block, fc);
      const C = readBack(fc);
      b1.dispose(); sc.dispose(); fc.dispose();
      // 成画的小图（看线在成画里看不看得见、挑落款的地方），没有墨线的大块底色（找地上光影、倒影的边）
      const sm = RT(gw, gh), k1 = RT(hw, hh), k2 = RT(hw, hh), bl = M.block.uniforms;
      M.copy.uniforms.tS.value = R.final.texture; M.copy.uniforms.alpha.value = 1; M.copy.transparent = false; post.draw(M.copy, sm); M.copy.transparent = true;
      const D = readBack(sm);
      bl.px.value.set(1.5 / hw, 1.5 / hh); bl.tSrc.value = R.base.texture; post.draw(M.block, k1);
      bl.px.value.set(2.4 / hw, 2.4 / hh); bl.tSrc.value = k1.texture; post.draw(M.block, k2);
      bl.px.value.set(0, 0); bl.tSrc.value = k2.texture; post.draw(M.block, sm);
      const E = readBack(sm);
      sm.dispose(); k1.dispose(); k2.dispose();
      R.base.dispose(); R.base = null;
      const focus = findFocus(A, gw, gh);
      u.focus.value.set(focus[0] * W, focus[1] * H); R.focus = focus;
      R.line = RT(w, h);
      const drawn = strokes(A, D, E, gw, gh, focus);
      fields(C, A, fw, fh, gw, gh, focus, drawn);
      inscription(D, gw, gh);
      M.stroke.uniforms.size.value.set(W, H); M.stroke.uniforms.pencil.value = R.look.pencil; M.stroke.uniforms.dpr.value = dpr;
      u.tBlock.value = R.block.texture; u.tBris.value = R.bris.texture; u.tField.value = R.field; u.tAux.value = R.aux; u.tLine.value = R.line.texture;
      u.tText.value = R.text; u.haveText.value = 1;
      u.handK.value = clamp(Math.min(W, H) / 520, 0.8, 1.9);
    }
    // 主体：墨线密、离画面中间近的地方
    function findFocus(A, gw, gh){
      const n = 24, acc = new Float32Array(n * n); let best = 0, at = [0.5, 0.45];
      for (let y = 0; y < gh; y += 2) for (let x = 0; x < gw; x += 2) acc[(y / gh * n | 0) * n + (x / gw * n | 0)] += A[(y * gw + x) * 4] > 90 ? 1 : 0;
      for (let y = 2; y < n - 2; y++) for (let x = 2; x < n - 2; x++){
        let s = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) s += acc[(y + j) * n + x + i] / (1 + i * i + j * j);
        const u = (x + 0.5) / n, v = (y + 0.5) / n;
        s *= Math.exp(-((u - 0.5) ** 2 + (v - 0.46) ** 2) * 9);
        if (s > best){ best = s; at = [u, v]; }
      }
      return at;
    }
    const rnd = (() => { let s = 1; const f = () => { s = (Math.imul(s, 48271) >>> 0) % 2147483647; return s / 2147483647; }; f.seed = (n) => { s = n; }; return f; })();

    // 漫色：r 第一遍水色湿到的时间，g 第二遍，b 离主体多远（0–1），a 停在边上的水痕
    // 另存一张小图 aux：r 是不是天。drawn：起稿画到线的地方；没有线的近处（路面、水面）提前上色，免得下半张纸一直空着
    function fields(C, A, fw, fh, gw, gh, focus, drawn){
      const N = fw * fh, dep = new Float32Array(N), edge = new Float32Array(N);
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++){
        const i = ((y + 0.5) / fh * gh | 0) * gw + ((x + 0.5) / fw * gw | 0); dep[y * fw + x] = A[i * 4 + 1] / 255;
      }
      const diff = (i, j) => { const a = i * 4, b = j * 4; return Math.min(1, (Math.abs(C[a] - C[b]) + Math.abs(C[a + 1] - C[b + 1]) + Math.abs(C[a + 2] - C[b + 2])) / 110) + Math.min(1, Math.abs(dep[i] - dep[j]) * 14); };
      for (let y = 1; y < fh - 1; y++) for (let x = 1; x < fw - 1; x++){ const i = y * fw + x; edge[i] = Math.min(1, diff(i, i + 1) + diff(i, i + fw)); }
      rnd.seed(7 + fw);
      // 随机格子值噪声，水走得一块快一块慢
      const gn = 64, ng = new Float32Array(gn * gn); for (let i = 0; i < ng.length; i++) ng[i] = rnd();
      const noise = (x, y) => { const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, g = (a, b) => ng[(b & 63) * gn + (a & 63)]; const p = g(xi, yi) + (g(xi + 1, yi) - g(xi, yi)) * fx, q = g(xi, yi + 1) + (g(xi + 1, yi + 1) - g(xi, yi + 1)) * fx; return p + (q - p) * fy; };
      const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], LEN = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414];
      // 桶队列的 Dijkstra。gate(i) 是这一格最早能湿的时间
      function flood(seeds, ek, gate){
        const T = new Float32Array(N).fill(1e9), Q = 0.35, B = [];
        const push = (i, t) => { if (t >= T[i]) return; T[i] = t; (B[t / Q | 0] ||= []).push(i); };
        for (const [i, t0] of seeds) push(i, t0);
        for (let b = 0; b < B.length; b++){
          const l = B[b]; if (!l) continue;
          for (let k = 0; k < l.length; k++){
            const i = l[k]; if ((T[i] / Q | 0) < b) continue;
            const x = i % fw, y = i / fw | 0, sp = 0.45 + 1.3 * noise(x * 0.16, y * 0.16) + 0.5 * noise(x * 0.5 + 9, y * 0.5);
            for (let d = 0; d < 8; d++){
              const nx = x + DX[d], ny = y + DY[d]; if (nx < 0 || ny < 0 || nx >= fw || ny >= fh) continue;
              const j = ny * fw + nx;
              push(j, Math.max(T[i] + LEN[d] * sp * (1 + ek * diff(i, j)), gate ? gate(j) : 0));
            }
          }
        }
        return T;
      }
      const ext = Math.hypot(fw, fh), far = (x, y) => Math.hypot((x / fw - focus[0]) * fw, (y / fh - focus[1]) * fh) / ext;
      // 水头：撒在离边远的平处，天和远处先落，近处后落
      const span = ext * 0.62, seeds = [];
      for (let k = 0; k < 110; k++){
        let bi = 0, bs = -1;
        for (let c = 0; c < 7; c++){ const x = 2 + (rnd() * (fw - 4) | 0), y = 2 + (rnd() * (fh - 4) | 0), i = y * fw + x, s = 1 - edge[i] + rnd() * 0.4; if (s > bs){ bs = s; bi = i; } }
        seeds.push([bi, span * ((1 - dep[bi]) * 0.75 + far(bi % fw, bi / fw | 0) * 0.15 + rnd() * 0.32)]);
      }
      const T1 = flood(seeds, 10, (i) => span * Math.max(0, (1 - dep[i]) * 0.66 - 0.12));
      // 一半按名次排开：整张纸湿得均匀，不会最后剩几块半天不动
      const rank = (T) => {
        const idx = Uint32Array.from({ length: N }, (_, i) => i).sort((a, b) => T[a] - T[b]), o = new Float32Array(N), mx = T[idx[N * 0.985 | 0]];
        idx.forEach((i, k) => { o[i] = k / N * 0.6 + Math.min(1, T[i] / mx) * 0.4; });
        return o;
      };
      const r1 = rank(T1);
      const s2 = []; for (let k = 0; k < 14; k++){ const a = rnd() * 6.283, d = Math.sqrt(rnd()) * 0.5; const x = clamp((focus[0] + Math.cos(a) * d) * fw | 0, 0, fw - 1), y = clamp((focus[1] + Math.sin(a) * d) * fh | 0, 0, fh - 1); s2.push([y * fw + x, ext * d * 0.9]); }
      const r2 = rank(flood(s2, 3)), r3 = rank(flood([[clamp(focus[1] * fh | 0, 0, fh - 1) * fw + clamp(focus[0] * fw | 0, 0, fw - 1), 0]], 1.2));
      const sky = new Uint8Array(N * 4), cnt = new Float32Array((fw + 1) * (fh + 1));
      for (let i = 0; i < N; i++){ sky[i * 4] = dep[i] > 0.958 ? 255 : 0; sky[i * 4 + 3] = 255; }
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++){
        const i = ((y + 0.5) / fh * gh | 0) * gw + ((x + 0.5) / fw * gw | 0); let n = 0;
        for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) n |= drawn[clamp(i + j * gw + k, 0, gw * gh - 1)];
        cnt[(y + 1) * (fw + 1) + x + 1] = n + cnt[y * (fw + 1) + x + 1] + cnt[(y + 1) * (fw + 1) + x] - cnt[y * (fw + 1) + x];
      }
      const rad = Math.round(Math.min(fw, fh) * 0.11);
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++){
        const x0 = Math.max(0, x - rad), x1 = Math.min(fw, x + rad + 1), y0 = Math.max(0, y - rad), y1 = Math.min(fh, y + rad + 1), W1 = fw + 1;
        const den = (cnt[y1 * W1 + x1] - cnt[y0 * W1 + x1] - cnt[y1 * W1 + x0] + cnt[y0 * W1 + x0]) / ((x1 - x0) * (y1 - y0));
        const i = y * fw + x;
        r1[i] = Math.max(0, r1[i] - 0.34 * (1 - smoothstep(den, 0.03, 0.16)) * (1 - smoothstep(dep[i], 0.6, 0.8)));
      }
      const H = THREE.DataUtils.toHalfFloat, out = new Uint16Array(N * 4);
      for (let i = 0; i < N; i++){ out[i * 4] = H(r1[i]); out[i * 4 + 1] = H(r2[i]); out[i * 4 + 2] = H(r3[i]); out[i * 4 + 3] = H(edge[i]); }
      const tex = new THREE.DataTexture(out, fw, fh, THREE.RGBAFormat, THREE.HalfFloatType);
      tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
      R.field = tex;
      R.aux = new THREE.DataTexture(sky, fw, fh); R.aux.minFilter = R.aux.magFilter = THREE.LinearFilter; R.aux.needsUpdate = true;
    }

    // 起稿的笔画：几条大轮廓一笔接一笔（笔尖跟着走），其余的从主体往外陆续补上
    // 墨线之外再补一层颜色边：地上的光斑、落叶堆、水里的倒影，只取长而顺的，线更细更淡
    function strokes(A, D, E, gw, gh, focus){
      const { W, H, look } = R, m = new Uint8Array(gw * gh), kx = W / gw, ms = Math.min(W, H);
      for (let y = 2; y < gh - 2; y++) for (let x = 2; x < gw - 2; x++) if (A[(y * gw + x) * 4] > 84) m[y * gw + x] = 1;
      // 成画里这一点附近有没有明暗的起伏：被雾吃掉的远楼在成画里看不见，起稿也不画
      const seen = (i) => {
        let lo = 255, hi = 0;
        for (let y = -2; y <= 2; y += 2) for (let x = -2; x <= 2; x += 2){ const o = clamp(i + y * gw + x, 0, gw * gh - 1) * 4, L = D[o] * 0.3 + D[o + 1] * 0.59 + D[o + 2] * 0.11; if (L < lo) lo = L; if (L > hi) hi = L; }
        return hi - lo;
      };
      const split = (pts) => {
        const out = []; let run = [];
        const v = pts.map(seen);
        for (let k = 0; k < pts.length; k++){
          let s = 0, n = 0; for (let j = Math.max(0, k - 4); j <= Math.min(pts.length - 1, k + 4); j++){ s += v[j]; n++; }
          if (s / n > 11) run.push(pts[k]); else { if (run.length > 5) out.push(run); run = []; }
        }
        if (run.length > 5) out.push(run);
        return out;
      };
      const toLine = (pts) => {
        // 平滑几遍，去掉锯齿；再隔几个点取一个
        let P = pts.map(i => [(i % gw + 0.5) * kx, ((i / gw | 0) + 0.5) * kx]);
        for (let it = 0; it < 3; it++) P = P.map((p, i) => i && i < P.length - 1 ? [(P[i - 1][0] + p[0] * 2 + P[i + 1][0]) / 4, (P[i - 1][1] + p[1] * 2 + P[i + 1][1]) / 4] : p);
        const O = [P[0]]; for (let i = 1; i < P.length; i++){ const q = O[O.length - 1]; if (i === P.length - 1 || Math.hypot(P[i][0] - q[0], P[i][1] - q[1]) > 3.4) O.push(P[i]); }
        let len = 0, z = 0, st = 0, vis = 0; for (let i = 1; i < O.length; i++) len += Math.hypot(O[i][0] - O[i - 1][0], O[i][1] - O[i - 1][1]);
        for (const i of pts){ z += A[i * 4 + 1]; st += A[i * 4]; vis += seen(i); }
        z = z / pts.length / 255; st = st / pts.length / 255;
        vis = smoothstep(vis / pts.length, 8, 28);
        const c = O[O.length >> 1];
        const bd = O.every(p => p[0] < 14 || p[1] < 14 || p[0] > W - 14 || p[1] > H - 14);
        return { P: O, len, z, st, vis, d: Math.hypot((c[0] / W - focus[0]) * W, (c[1] / H - focus[1]) * H) / ms, bd, soft: 0 };
      };
      const drawn = new Uint8Array(gw * gh), list0 = thin(m, gw, gh); for (const i of list0) drawn[i] = 1;
      const lines = trace(m, gw, gh, list0).flatMap(split).map(toLine).filter(l => l.len > 7 && !l.bd && l.P.length > 1);
      lines.sort((a, b) => b.len * (0.5 + b.st) - a.len * (0.5 + a.st));
      lines.length = Math.min(lines.length, 2600);
      // 颜色边：离墨线几个像素以外、不在天上
      const near = new Uint8Array(gw * gh), nr = 4;
      for (const i of list0) for (let y = -nr; y <= nr; y++) for (let x = -nr; x <= nr; x++){ const q = i + y * gw + x; if (q >= 0 && q < near.length) near[q] = 1; }
      const cm = new Uint8Array(gw * gh);
      for (let y = 3; y < gh - 3; y++) for (let x = 3; x < gw - 3; x++){
        const i = y * gw + x; if (near[i] || A[i * 4 + 1] > 238) continue;
        let g = 0; for (let c = 0; c < 3; c++){ const o = i * 4 + c, gx = E[o + 4] - E[o - 4], gy = E[o + gw * 4] - E[o - gw * 4]; g = Math.max(g, gx * gx + gy * gy); }
        if (g > 220) cm[i] = 1;
      }
      const cl = thin(cm, gw, gh), soft = trace(cm, gw, gh, cl).map(pts => pts.length * kx > ms * 0.05 ? toLine(pts) : null).filter(l => {
        if (!l || l.bd || l.P.length < 4 || l.len < ms * 0.055 || l.vis < 0.25) return false;
        const a = l.P[0], b = l.P[l.P.length - 1]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > l.len * 0.32;
      });
      soft.sort((a, b) => b.len - a.len); soft.length = Math.min(soft.length, 360);
      for (const l of soft){ l.soft = 1; l.st = 0.3; for (const p of l.P){ const q = clamp((p[1] / kx | 0) * gw + (p[0] / kx | 0), 0, gw * gh - 1); drawn[q] = 1; } }
      rnd.seed(99);
      // 大轮廓：长的里头挑，一笔接最近的下一笔；越画越快
      const pool = lines.filter(l => l.len > ms * 0.10).slice(0, 60).sort((a, b) => (Math.min(b.len / ms, 0.8) - b.d * 0.6) - (Math.min(a.len / ms, 0.8) - a.d * 0.6)).slice(0, 15), hero = [];
      let at = [focus[0] * W, focus[1] * H];
      while (pool.length){
        let bi = 0, bs = -1e9;
        pool.forEach((l, i) => { const a = l.P[0], b = l.P[l.P.length - 1], d = Math.min(Math.hypot(a[0] - at[0], a[1] - at[1]), Math.hypot(b[0] - at[0], b[1] - at[1])); const s = l.len * 0.5 - d; if (s > bs){ bs = s; bi = i; } });
        const l = pool.splice(bi, 1)[0], a = l.P[0], b = l.P[l.P.length - 1];
        if (Math.hypot(b[0] - at[0], b[1] - at[1]) < Math.hypot(a[0] - at[0], a[1] - at[1])) l.P.reverse();
        else if (l.P.length && Math.abs(Math.hypot(b[0] - at[0], b[1] - at[1]) - Math.hypot(a[0] - at[0], a[1] - at[1])) < 8 && l.P[0][1] < b[1]) l.P.reverse();
        hero.push(l); at = l.P[l.P.length - 1];
      }
      const [t0, t1] = TL.line, heroEnd = t0 + (t1 - t0) * 0.80;
      let sum = 0; hero.forEach((l, i) => { l.cost = Math.pow(l.len / ms, 0.62) * (i === 0 ? 1.5 : 1.25 - 0.55 * i / hero.length); l.hop = 0.10; sum += l.cost + l.hop; });
      let tt = t0; const kk = (heroEnd - t0) / Math.max(sum, 1e-3);
      lines.push(...soft);
      const path = [];
      for (const l of hero){
        l.t0 = tt; l.dur = l.cost * kk; tt += (l.cost + l.hop) * kk; l.hero = true;
        const st = Math.max(1, l.P.length >> 4); for (let i = 0; i < l.P.length; i += st) path.push([l.P[i][0], l.P[i][1], l.t0 + l.dur * i / l.P.length]);
      }
      // 细处：从主体往外，近处粗的先、远处细的后，有快有慢
      for (const l of lines){
        if (l.hero) continue;
        // 笔尖走到哪，附近的线跟着补出来
        const c = l.P[l.P.length >> 1]; let near = 1e9;
        for (const [x, y, t] of path) near = Math.min(near, t + Math.hypot(c[0] - x, c[1] - y) / ms * 4.2);
        const k = clamp(l.d * 0.5 + l.z * 0.3 - Math.min(l.len / ms, 0.4) * 0.4 + 0.15, 0, 1);
        l.dur = 0.10 + 0.5 * Math.pow(l.len / ms, 0.7) * (0.7 + rnd() * 0.8);
        l.t0 = clamp(Math.min(near + 0.18, lerp(t0 + 0.9, t1 - 0.1, k)) + (rnd() - 0.35) * 0.55, t0 + 0.35, t1 - 0.1); l.dur = Math.min(l.dur, t1 + 0.35 - l.t0);
        if (l.soft){ l.t0 = clamp(lerp(t0 + 0.7, t1 - 0.4, l.d * 0.5) + (rnd() - 0.5) * 0.7, t0 + 0.5, t1 - 0.3); l.dur = 0.25 + 0.6 * Math.pow(l.len / ms, 0.7); }
        if (rnd() < 0.5) l.P.reverse();
      }
      R.hero = hero;
      // 笔触带：两侧各一个点
      let nv = 0, ni = 0; for (const l of lines){ nv += l.P.length * 2; ni += (l.P.length - 1) * 6; }
      const a = new Float32Array(nv * 4), b = new Float32Array(nv * 4), ix = new Uint32Array(ni);
      let v = 0, q = 0;
      for (const l of lines){
        const n = l.P.length, seed = 0.05 + rnd() * 0.9, wob = rnd() * 9; let s = 0;
        l.T = new Float32Array(n);
        const wBase = look.lineW * (l.hero ? 1.35 : 1) * lerp(1.15, 0.5, smoothstep(l.z, 0.3, 0.85)) * lerp(0.7, 1.1, Math.min(l.len / ms * 4, 1)) * clamp(ms / 760, 0.8, 1.15) * (l.soft ? 0.5 : 1) * lerp(0.8, 1, l.vis);
        const ov = l.hero ? 3 : 1.2;
        for (let i = 0; i < n; i++){
          const p = l.P[i], o = l.P[Math.max(0, i - 1)], e = l.P[Math.min(n - 1, i + 1)];
          if (i) s += Math.hypot(p[0] - o[0], p[1] - o[1]);
          let dx = e[0] - o[0], dy = e[1] - o[1]; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
          const u = l.len ? Math.min(s / l.len, 1) : 0;
          // 起笔收笔慢、中间快；提按：两头细，中间随弯变化；手有一点抖
          const tu = u + (u - smoothstep(u, 0, 1)) * 0.55;
          l.T[i] = l.t0 + l.dur * tu;
          const pr = Math.pow(Math.sin(Math.min(0.06 + u * 0.94, 1) * Math.PI), look.pencil ? 0.35 : 0.5) * (0.75 + 0.35 * Math.sin(s * 0.045 + wob)) + 0.08;
          const jx = Math.sin(s * 0.06 + wob) * 0.5 + Math.sin(s * 0.021 + wob * 2) * 0.8, ex = i === 0 ? -ov : i === n - 1 ? ov : 0;
          for (let k = -1; k <= 1; k += 2){
            a.set([p[0] - dy * jx + dx * ex, p[1] + dx * jx + dy * ex, -dy * k, dx * k], v * 4);
            b.set([l.T[i], Math.max(wBase * pr, 0.3), s, seed * k], v * 4);
            v++;
          }
          if (i){ const c = v - 4; ix.set([c, c + 1, c + 2, c + 2, c + 1, c + 3], q); q += 6; }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      g.setAttribute('a', new THREE.BufferAttribute(a, 4)); g.setAttribute('b', new THREE.BufferAttribute(b, 4)); g.setIndex(new THREE.BufferAttribute(ix, 1));
      R.mesh = new THREE.Mesh(g, getMats().stroke); R.mesh.frustumCulled = false;
      R.lineScene = new THREE.Scene(); R.lineScene.add(R.mesh);
      R.lineEnd = t1 + 0.5; R.lineDone = false;
      return drawn;
    }
    const orth = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    function drawLines(now){
      if (R.lineDone) return;
      const M = getMats(); M.stroke.uniforms.now.value = now;
      const ac = renderer.autoClear, cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
      renderer.setRenderTarget(R.line); renderer.setClearColor(0x000000, 1); renderer.clear();
      renderer.autoClear = false; renderer.render(R.lineScene, orth); renderer.autoClear = ac;
      renderer.setClearColor(cc, ca);
      if (now > R.lineEnd) R.lineDone = true;
    }

    // 落款：场景名竖写，旁边一行季节时段，底下一枚「入画」印。挑画面边上最空的地方
    function inscription(D, gw, gh){
      const { W, H } = R, ms = Math.min(W, H), fs = clamp(ms * 0.044, 17, 34);
      const name = (app.def.title || '').split(/[·・]/).pop().trim().slice(0, 8) || '校园一角';
      const s = SEASON[state.season]?.label || '', sub = `${s}${s ? '日' : ''}${({ day: '午前', dusk: '向晚', night: '夜色' })[state.tod] || TOD[state.tod]?.label || ''}`;
      const lh = fs * 1.16, f2 = fs * 0.62, bw = Math.ceil(fs * 2.1), bh = Math.ceil(lh * name.length + fs * 0.4);
      const tw = bw, th = bh + (R.look.ownSeal ? 0 : fs * 1.7), mg = Math.max(ms * 0.06, 22) + R.look.margin * ms;
      const top = Math.max(H * 0.09, W < 640 ? 118 : 60), low = Math.max(H * 0.13, 96);
      // 左右两边各六个高度；框里最硬的那条边也算进去，字不压在线上。偏爱靠上，底下常有界面
      const cand = [], n6 = 6, span = Math.max(0, H - low - th - top);
      for (let i = 0; i < n6; i++) for (let r = 1; r >= 0; r--) cand.push([r ? W - mg - tw : mg, top + span * i / (n6 - 1), i * 0.01 + (r ? 0 : 0.015)]);
      const lum = (x, y) => { const o = (clamp(y, 0, gh - 1) * gw + clamp(x, 0, gw - 1)) * 4; return (D[o] * 0.3 + D[o + 1] * 0.59 + D[o + 2] * 0.11) / 255; };
      let best = 1e9, at = cand[0];
      for (const [x, y, bias] of cand){
        const pd = fs * 0.35, X0 = (x - pd) / W * gw | 0, X1 = (x + tw + pd) / W * gw | 0, Y0 = (1 - (y + th + pd) / H) * gh | 0, Y1 = (1 - (y - pd) / H) * gh | 0;
        const G = [], Ls = []; let l1 = 0, l2 = 0;
        for (let j = Y0; j < Y1; j += 1) for (let i = X0; i < X1; i += 1){
          const L = lum(i, j); Ls.push(L); G.push(Math.abs(L - lum(i + 2, j)) + Math.abs(L - lum(i, j + 2))); l1 += L; l2 += L * L;
        }
        G.sort((a, b) => a - b);
        const n = G.length || 1; l1 /= n;
        const sd = Math.sqrt(Math.max(l2 / n - l1 * l1, 0)), g95 = G[n * 0.95 | 0] || 0, g99 = G[n * 0.99 | 0] || 0, g70 = G[n * 0.7 | 0] || 0;
        const mid = 0.30 * Math.max(0, 1 - Math.abs(l1 - 0.46) / 0.2);          // 不亮不暗的地方，深字浅字都不清楚
        const Lt = l1 < 0.46 ? 0.9 : 0.11; let bad = 0; for (const L of Ls) if (Math.abs(L - Lt) < 0.36) bad++;   // 和字一样深浅的地方占多少
        const busy = sd * 1.3 + g95 * 1.2 + g99 * 0.8 + g70 * 1.2 + mid + bad / n * 3, sc = busy + bias;
        if (sc < best){ best = sc; at = [x, y, l1, busy]; }
      }
      const k = Math.min(3, R.dpr * 1.5), sealR = fs * 0.62, cw = Math.ceil(tw * k), chh = Math.ceil(bh * k);
      // 贴图：r 字形，b 写到这里的先后（0–1）；a 通道另存印文（放在同一张图右半）
      const cv = document.createElement('canvas'); cv.width = cw * 2; cv.height = chh;
      const g = cv.getContext('2d', { willReadFrequently: true });
      const font = '"STKaiti","KaiTi","Kaiti SC","AR PL UKai CN","BiauKai","STFangsong","FangSong","Noto Serif CJK SC","Songti SC",serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      g.font = `${fs * k}px ${font}`;
      [...name].forEach((c, i) => g.fillText(c, (tw - fs * 0.62) * k, (lh * (i + 0.55)) * k));
      g.font = `${f2 * k}px ${font}`;
      const subY = bh - f2 * 1.2 * sub.length - fs * 0.1;
      [...sub].forEach((c, i) => g.fillText(c, fs * 0.5 * k, (subY + f2 * 1.2 * (i + 0.5)) * k));
      g.font = `700 ${sealR * 0.94 * k}px ${font}`;
      const sr = sealR * k, sx = cw + sr, sy = sr + 1;
      g.fillText('入', sx, sy - sr * 0.45); g.fillText('画', sx, sy + sr * 0.47);
      const id = g.getImageData(0, 0, cv.width, cv.height).data, tex = new Uint8Array(cw * chh * 4);
      const total = bh + f2 * 1.2 * sub.length;
      for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++){
        const o = ((chh - 1 - y) * cw + x) * 4, p = (y * cv.width + x) * 4, right = x > cw * 0.46;
        tex[o] = id[p + 3]; tex[o + 1] = 255; tex[o + 2] = clamp((right ? y / k : bh + (y / k - subY)) / total, 0, 1) * 255;
        tex[o + 3] = id[(y * cv.width + x + cw) * 4 + 3];
      }
      R.text = new THREE.DataTexture(tex, cw, chh); R.text.minFilter = R.text.magFilter = THREE.LinearFilter; R.text.needsUpdate = true;
      const u = getMats().main.uniforms, y0 = H - at[1] - bh;
      u.box.value.set(at[0], y0, tw, bh);
      u.seal.value.set(at[0] + tw - fs * 0.62, y0 - sealR * 1.25, sealR, 0);
      const u1 = sr * 2 / cw, v1 = 1 - (sr * 2 + 1) / chh;
      u.sealF.value.set(0, v1, u1, 1 - 1 / chh);
      // 字的颜色：画面那一块暗就用浅的
      R.slip = at[3] > 0.7;
      u.sealC.value.set(...(R.look.ownSeal ? [0, 0, 0] : !R.slip && at[2] < 0.4 ? [0.85, 0.22, 0.16] : [0.76, 0.17, 0.13]));
      u.textC.value.set(...(!R.slip && at[2] < 0.46 ? [0.95, 0.90, 0.78] : [0.11, 0.10, 0.11]));
      R.sign = { x: at[0] + tw - fs * 0.62, x2: at[0] + fs * 0.5, top: y0 + bh, bh, subY, f2, n2: sub.length, total, fs };
    }

    /* ---------- 笔 ---------- */
    const hand = { x: 0, y: 0, vx: 0, vy: 0, lift: 1, a: 0 };
    function moveHand(now, dt){
      let tx = hand.x, ty = hand.y, lift = 1, want = 0;
      const hs = R.hero, S = R.sign;
      if (hs.length && now > hs[0].t0 - 0.25 && now < hs[hs.length - 1].t0 + hs[hs.length - 1].dur + 0.2){
        want = 1;
        let l = null, next = hs[0], prev = null;
        for (const x of hs){ if (now >= x.t0 && now <= x.t0 + x.dur){ l = x; break; } if (x.t0 > now){ next = x; break; } prev = x; next = null; }
        if (l){
          let i = 1; while (i < l.T.length - 1 && l.T[i] < now) i++;
          const k = clamp((now - l.T[i - 1]) / Math.max(l.T[i] - l.T[i - 1], 1e-4), 0, 1);
          tx = lerp(l.P[i - 1][0], l.P[i][0], k); ty = lerp(l.P[i - 1][1], l.P[i][1], k); lift = 0;
        } else {
          const a = prev ? prev.P[prev.P.length - 1] : null, b = next ? next.P[0] : null;
          if (a && b){ const k = smoothstep((now - prev.t0 - prev.dur) / Math.max(next.t0 - prev.t0 - prev.dur, 1e-3), 0, 1); tx = lerp(a[0], b[0], k); ty = lerp(a[1], b[1], k); lift = Math.sin(k * Math.PI); }
          else if (b){ tx = b[0]; ty = b[1]; lift = clamp((next.t0 - now) / 0.25, 0, 1) * 2; }
          else if (a){ const k = (now - prev.t0 - prev.dur) / 0.2; tx = a[0]; ty = a[1]; lift = k * 2; want = 1 - k; }
        }
      } else if (S && now > TL.sign[0] - 0.2 && now < TL.sign[1] + 0.2){
        want = 1;
        const k = clamp((now - TL.sign[0]) / (TL.sign[1] - TL.sign[0]), 0, 1), y = k * S.total, w = Math.sin(now * 34) * S.fs * 0.30, v = Math.cos(now * 27) * S.fs * 0.16;
        if (y < S.bh){ tx = S.x + w; ty = S.top - y + v; } else { tx = S.x2 + w * 0.6; ty = S.top - S.subY - (y - S.bh) + v * 0.6; }
        lift = now < TL.sign[0] ? (TL.sign[0] - now) / 0.2 * 2 : now > TL.sign[1] ? (now - TL.sign[1]) / 0.2 * 2 : 0.12 + 0.12 * Math.sin(now * 41);
      }
      const vx = (tx - hand.x) / Math.max(dt, 1e-3), vy = (ty - hand.y) / Math.max(dt, 1e-3), f = Math.min(1, dt * 14);
      if (hand.a < 0.02){ hand.vx = hand.vy = 0; } else { hand.vx += (clamp(vx / 900, -1, 1) - hand.vx) * f; hand.vy += (clamp(vy / 900, -1, 1) - hand.vy) * f; }
      hand.x = tx; hand.y = ty; hand.lift = lift;
      hand.a += (clamp(want, 0, 1) - hand.a) * Math.min(1, dt * 12);
      const u = getMats().main.uniforms;
      u.pencil.value = now > TL.sign[0] - 0.5 ? 0 : R.look.pencil;   // 落款都用毛笔
      u.hand.value.set(tx, ty); u.handV.value.set(hand.vx, hand.vy); u.handLift.value = lift; u.handA.value = hand.a < 0.01 ? 0 : hand.a;
    }

    /* ---------- 一帧 ---------- */
    // 场景走稳了没有
    let fog0 = 0, off0 = 0, sim = 0;
    const offX = () => camera.view?.enabled ? camera.view.offsetX : 0;
    function calm(){
      const s = SEASON[state.season], n = TOD[state.tod]?.night ?? cur.night;
      const far = Math.abs(cur.cScale - s.cScale) + Math.abs(cur.mScale - s.mScale) + Math.abs(cur.carpet - s.carpet) + Math.abs(cur.snow - s.snow) + Math.abs(cur.night - n);
      const df = Math.abs(app.scene.fog.near - fog0), dx = Math.abs(offX() - off0);
      fog0 = app.scene.fog.near; off0 = offX();
      return !app.nav.tween && flags.dirty <= 0 && far < 0.02 && df < 0.05 && dx < 0.5;
    }
    // 在满屏白纸底下快进：季节过渡、树叶和飘落物、雾、飞行中的镜头都走到位。漫游和自由视角的镜头不推
    function settle(T){
      const t0 = performance.now(), cam = state.mode !== 'roam' && state.mode !== 'free';
      for (let n = 0; n < 12 && performance.now() - t0 < 12; n++){
        app.stepWorld(0.05); app.advance(0.05);
        if (cam) app.nav.update(0.05, T);
        app.stepCamera();
        sim += 0.05;
        if ((calm() && sim >= 2.6) || sim > 7) return true;
      }
      return false;
    }
    function director(dt, T){
      const u = getMats().main.uniforms, s = post.size();
      if (phase !== 'start' && (s.w !== R.w || s.h !== R.h || getArtStyle() !== R.id)) begin();   // 转屏、换画风：重新画
      t += dt;
      if (phase === 'start'){
        const ok = calm();
        if (++frames < 3){ app.draw(); return; }      // 头两帧只看雾、画面偏移还动不动
        setup(); t = 0; sim = 0;
        phase = 'unroll'; moving = !ok || T < 2.6;
        if (!moving) capture();
      }
      if (phase === 'unroll'){
        if (moving){
          R.live ||= RT(R.w, R.h);
          app.draw({ target: R.live });
          u.tFinal.value = u.tSealed.value = R.live.texture;
        }
        const k = Math.min(t / UNROLL, 1);
        u.unroll.value = k * k * (3 - 2 * k);
        post.draw(getMats().main, null);
        if (k >= 1){ phase = moving ? 'settle' : 'prep'; t = 0; frames = 0; }
        return;
      }
      if (phase === 'settle'){
        u.unroll.value = 1;
        if (frames === 0 ? settle(T) : true) frames++;
        if (frames > 0) renderer.shadowMap.needsUpdate = true;
        // 走稳以后再照常走两帧，水面倒影、阴影跟上
        if (frames > 2){ capture(); phase = 'prep'; } else if (frames > 0) app.draw({ target: R.live });
        post.draw(getMats().main, null);
        return;
      }
      if (phase === 'prep'){
        u.unroll.value = 1;
        try { prepare(); } catch (e){ console.warn(e); tools.done(); return; }
        drawLines(-1);
        post.draw(getMats().main, null);
        phase = 'paint'; t = 0; hand.a = 0;
        return;
      }
      const now = t;
      u.now.value = now;
      drawLines(now);
      if (now < TL.hold) moveHand(now, dt);
      u.spark.value = clamp((now - TL.spark[0]) / (TL.spark[1] - TL.spark[0]), 0, 1);
      u.stamp.value = (now - TL.sign[0]) / (TL.sign[1] - TL.sign[0]);
      u.seal.value.w = Math.max(now - TL.stamp, 0);
      u.slip.value = R.slip ? clamp((now - TL.sign[0] + 0.45) / 0.35, 0, 1) : 0;
      if (phase === 'paint' && now >= TL.hold){ phase = 'wake'; app.frozen = false; }
      if (phase === 'wake'){
        R.live ||= RT(R.w, R.h);
        app.draw({ target: R.live });
        u.tLive.value = R.live.texture; u.handA.value = 0;
        const k = clamp((now - TL.hold) / (TL.wake - TL.hold), 0, 1);
        u.wake.value = k * k * (3 - 2 * k);
        if (k >= 1){ finish(); app.draw(); return; }
      }
      post.draw(getMats().main, null);
    }
    function lock(on){ renderer.domElement.style.pointerEvents = on ? 'none' : ''; }
    // 「结束」按钮：两秒后隐去，点一下画面再出来两秒半
    let frames = 0, moving = false, quietT = 0;
    const quiet = (ms) => { clearTimeout(quietT); document.body.classList.remove('paint-quiet'); if (ms) quietT = setTimeout(() => document.body.classList.add('paint-quiet'), ms); };
    const onDown = () => quiet(2500);
    // 画到一半 WebGL 上下文丢了（手机切后台、显存被收回）：抓好的成画、线稿这些贴图恢复后都是空的，接着放会是黑的，直接收场
    const onLost = () => { if (phase && phase !== 'rest') tools.done(); };
    function shut(){ removeEventListener('pointerdown', onDown); renderer.domElement.removeEventListener('webglcontextlost', onLost); quiet(0); lock(false); busy(false); }
    function begin(){
      outro?.();
      // 自由视角锁着鼠标：放开，不然看不见光标、点不到「结束」，画的时候移动鼠标还会攒下一大截转角，活过来那一下镜头一跳
      if (document.pointerLockElement) document.exitPointerLock?.();
      renderer.domElement.addEventListener('webglcontextlost', onLost);
      phase = 'start'; t = 0; frames = 0; app.frozen = false; app.director = director; lock(true); busy(true);
      document.body.classList.remove('paint-end');
      addEventListener('pointerdown', onDown); quiet(2000);
      const b = document.getElementById('play-bar'); if (b){ b.hidden = true; b.innerHTML = ''; }
    }
    function finish(){
      app.director = null; app.frozen = false; phase = 'rest'; free(); shut();
      document.body.classList.add('paint-end');
      const b = tools.bar('<button type="button" class="solo" data-a="again">再画一遍</button><button type="button" class="solo" data-a="quit">退出</button>');
      b.querySelector('[data-a=again]').onclick = begin;
      b.querySelector('[data-a=quit]').onclick = () => tools.done();
    }
    // 半途退出：眼前的画盖在活的场景上，很快淡掉
    let outro = null;
    function fadeOut(){
      const { w, h } = post.size(), last = RT(w, h), m = getMats().copy;
      post.draw(getMats().main, last);
      let k = 0, timer = 0;
      const end = () => { clearTimeout(timer); if (app.director === fade) app.director = null; last.dispose(); m.uniforms.tS.value = null; outro = null; };
      const fade = (dt) => {
        k += dt / 0.3; app.draw();
        if (k >= 1 || post.size().w !== w || post.size().h !== h){ end(); return; }
        m.uniforms.tS.value = last.texture; m.uniforms.alpha.value = 1 - k * k * (3 - 2 * k);
        const ac = renderer.autoClear; renderer.autoClear = false; post.draw(m, null); renderer.autoClear = ac;
      };
      app.director = fade; outro = end; timer = setTimeout(end, 1200);
    }
    return {
      start(){ begin(); },
      stop(){
        const mid = R && /^(unroll|settle|prep|paint|wake)$/.test(phase) && !reduceMotion && !renderer.getContext().isContextLost() && post.size().w === R.w && post.size().h === R.h && getArtStyle() === R.id;
        app.director = null; app.frozen = false; phase = '';
        if (mid) fadeOut();
        free(); shut(); document.body.classList.remove('paint-end');
      },
      // 作画时别的快捷键都先不管（换季节、换机位会打断），画完就放开；键盘操作「结束」按钮要用的键放行
      key(e){ return phase !== 'rest' && phase !== '' && !/^(escape|h|b|f5|f11|f12|tab|enter| )$/i.test(e.key); },
    };
  },
};
