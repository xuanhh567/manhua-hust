// 水彩（透明水彩、城市写生的路子）
//
// 思路：三渲二底色先归并成色块，再按「颜料浓度」重新上色，最后叠淡钢笔线和纸。
//   1. 半分辨率：广义 Kuwahara（8 个扇区），把树叶、砖缝这类细节归并成一块块平涂，边界保持清楚；
//      远处半径收小（一扇窗只剩几个像素，归并半径不收就把整排窗抹成墨点）；夜里顺手把灯光遮罩糊一遍放进 alpha
//   2. 半分辨率：算带正负号的「积色」——比周围深的一侧为正（颜料干的时候往这里跑，深一圈），
//      比周围浅的一侧为负（留白缝），存进 alpha；夜里把灯光的大晕加到 rgb 上
//   3. 全分辨率：
//      - 按原图做联合上采样，半分辨率的色块边重新变利落（水彩的边是硬的，糊了就成了失焦照片）
//      - 色块按噪声扭一扭（手画的边不直），和墨线错开一点（钢笔线和颜色不对齐是写生水彩的标志）；
//        湿的地方扭得碎一些，边缘化开成一绺一绺，代替直接模糊
//      - 颜色当成「透射率」：成色 = 纸色 × 透射率^浓度。浓度里叠：积色、纸纹颗粒（颜料沉在凹处）、
//        一笔里水多水少、叠染的第二遍颜色（有边的色斑）。亮处透射率接近 1，乘多少次方都还是纸色——高光自然留白；
//        暗处反过来，一点点浓淡差就会花成一片霉斑，所以颗粒、色斑、浓度上限都随暗度收
//      - 天空：湿画法，一团团化开，有回水的水痕（外沿深、往里淡，菜花边）
//      - 夜里：暗部是蓝、紫、青互相渗的湿画法，不死黑；灯光晕开一圈暖色；雨丝、雪花用不透明白彩提出来
//      - 线：三渲二墨线强度抬阈值变细、按噪声断开，用褐色乘上去，比原来轻得多
//      - 四边留一点不规则白边，边缘处颜料也积一圈，有干笔扫出来的飞白
//
// 图案钉在哪：
//   - 纸纹、颗粒、白边钉在屏幕上（纸不动）
//   - 天上的云、水痕、溅点，还有手抖，钉在视线方向上（转镜头跟着天走）
//   - 色斑、浓淡、冷暖、干笔钉在世界坐标上。用三维噪声：不用三向投影，墙和地、圆的树干都没有接缝；
//     频率按「1 米在屏幕上多少像素」分档（2 的整数次方），档间连续加权——近处远处看上去一样大，
//     走近时旧的一档慢慢退、新的一档慢慢进，不跳也不闪
// 噪声全部来自两张一次烤好的小贴图（纸纹 512²、三维噪声格点 256²），一次采样顶十来次现算，集显上省一大截
import { THREE } from '../ctx.js';

/* ---------- 两张小贴图（第一次切到水彩才烤） ---------- */
function rng(seed){ let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
function makeTex(n, data){
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
// 三维噪声格点：R 和 B 是两份独立随机数，G、A 是它们错开 (37,17) 的拷贝，
// 所以第 z 层和第 z+1 层在同一个纹素里，一次双线性采样就是两份三维值噪声
let washTex = null;
function getWash(){
  if (washTex) return washTex;
  const n = 256, r = rng(20261129), a = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++){ a[i * 4] = r() * 256; a[i * 4 + 2] = r() * 256; }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++){
    const i = (y * n + x) * 4, j = (((y + 17) & 255) * n + ((x + 37) & 255)) * 4;
    a[i + 1] = a[j]; a[i + 3] = a[j + 2];
  }
  return washTex = makeTex(n, a);
}
// 纸：R 凹凸高度（冷压水彩纸，7.6、3.4、1.3 CSS 像素三层），G 左上来光的明暗，B、A 两份 6 像素的细噪声（边缘化开、线的抖动用）
let paperTex = null;
function getPaper(){
  if (paperTex) return paperTex;
  const n = 512, r = rng(7), sm = (t) => t * t * (3 - 2 * t);
  // 能无缝平铺的值噪声：一圈 c 个格子
  const layer = (c) => {
    const g = new Float32Array(c * c); for (let i = 0; i < g.length; i++) g[i] = r();
    const o = new Float32Array(n * n);
    for (let y = 0; y < n; y++){
      const v = y * c / n, y0 = v | 0, fy = sm(v - y0), a = y0 * c, b = ((y0 + 1) % c) * c;
      for (let x = 0; x < n; x++){
        const u = x * c / n, x0 = u | 0, x1 = (x0 + 1) % c, fx = sm(u - x0);
        const p = g[a + x0] + (g[a + x1] - g[a + x0]) * fx, q = g[b + x0] + (g[b + x1] - g[b + x0]) * fx;
        o[y * n + x] = p + (q - p) * fy;
      }
    }
    return o;
  };
  const l1 = layer(67), l2 = layer(149), l3 = layer(383), w1 = layer(82), w2 = layer(83);
  const h = new Float32Array(n * n); for (let i = 0; i < h.length; i++) h[i] = l1[i] * 0.5 + l2[i] * 0.3 + l3[i] * 0.2;
  const a = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++){
    const i = y * n + x, lit = h[y * n + (x + 1) % n] - h[((y + 1) % n) * n + x];
    a[i * 4] = h[i] * 255; a[i * 4 + 1] = Math.max(0, Math.min(255, 127.5 + lit * 255)); a[i * 4 + 2] = w1[i] * 255; a[i * 4 + 3] = w2[i] * 255;
  }
  return paperTex = makeTex(n, a);
}

// 雾里的对比：手机竖屏全景镜头退得远，整个箱庭落进雾里，底色只剩百分之几的明暗差，
// 三渲二靠墨线还认得清，水彩的归并、上采样会把这点差别当成噪声抹掉。所以按雾的浓度把「差多少算边」的尺度一起缩小，
// 上色前再把差别放大回来。机位里远景本来就该淡，只还一点
const FOG = /* glsl */`
  float fogK(float z){ return smoothstep(fogNear, fogFar, z) * mix(0.25, 1.0, overview); }
  float fogGain(float fk){ return 1.0 / (1.0 - 0.84 * fk); }
`;

const KUWAHARA = /* glsl */`
  // 广义 Kuwahara（Papari 2007 / Kyprianidis 2009 的多项式权重简化版）
  // 采样：中心 + 内圈 8 个 + 外圈 16 个 = 25 次；8 个扇区各覆盖 ±45°，按 cos² 衰减，相邻扇区重叠
  // 每个扇区算均值和方差，方差小的扇区权重大（1/(1+σ^q)），边缘两侧不会互相抹，平坦处又能抹平细节
  // 采样角度都是 22.5° 的倍数，权重只有 1、0.5、0 三种：
  //   正对扇区的外圈点只给自己（1），夹在两个扇区中间的内圈、外圈点两边各给 0.5。
  //   所以不用每个采样对 8 个扇区循环算 cos，扇区 k = 中心·0.5 + E[k] + H[k] + H[k-1]，权重合计固定 3.5
  uniform float uR;   // 半径，CSS 像素
  void main(){
    float z = viewZ(vUv);
    vec2 px = texel * dpr * uR * mix(1.0, 0.4, smoothstep(40.0, 110.0, z));   // 半径换成 UV（这个 pass 的 dpr 已经乘过 0.5）
    vec3 c0 = texture2D(tPrev, vUv).rgb;
    vec3 E[8]; vec3 H[8]; vec3 H2[8];
    vec2 d = vec2(1.0, 0.0);
    const mat2 R45 = mat2(0.70710678, 0.70710678, -0.70710678, 0.70710678);
    const mat2 R22 = mat2(0.92387953, 0.38268343, -0.38268343, 0.92387953);
    for (int k = 0; k < 8; k++){
      vec2 m = R22 * d;
      E[k] = texture2D(tPrev, vUv + d * px).rgb;
      vec3 a = texture2D(tPrev, vUv + m * px).rgb, b = texture2D(tPrev, vUv + m * 0.5 * px).rgb;
      H[k] = 0.5 * (a + b); H2[k] = 0.5 * (a * a + b * b);
      d = R45 * d;
    }
    float vs = fogGain(fogK(z) * (1.0 - isSky(vUv))); vs *= 60.0 * vs;
    vec3 acc = vec3(0.0), c2 = c0 * c0 * 0.5, hp = H[7], hp2 = H2[7]; float aw = 0.0;
    for (int k = 0; k < 8; k++){
      vec3 e = E[k];
      vec3 mk = (c0 * 0.5 + e + H[k] + hp) / 3.5;
      vec3 vk = abs((c2 + e * e + H2[k] + hp2) / 3.5 - mk * mk);
      hp = H[k]; hp2 = H2[k];
      float sg = (vk.r + vk.g + vk.b) * vs;   // 方差放大到 0–几十（颜色 0–1，平涂处方差约 1e-4）
      sg *= sg;
      float a = 1.0 / (1.0 + sg * sg);          // q = 8 的简化（σ² 再平方）
      acc += mk * a; aw += a;
    }
    // a：灯光遮罩先糊一遍（夜里才要），下一遍再大半径撒开，两遍叠起来才不会出现采样点的重影
    float lit = 0.0;
    if (night > 0.01){
      for (int i = 0; i < 8; i++){
        float ang = float(i) * 0.785398 + 0.2;
        vec2 o = vec2(cos(ang), sin(ang)) * (i % 2 == 0 ? 9.0 : 18.0) * texel * dpr;
        lit += smoothstep(0.42, 0.8, luma(texture2D(tPrev, vUv + o).rgb));
      }
      lit /= 8.0;
    }
    gl_FragColor = vec4(acc / aw, lit);
  }`;

const EDGE = /* glsl */`
  // 积色：内圈 12 个（半径 uR，窄而深的硬边）+ 外圈 8 个（3.5 倍半径，往色块里缓缓变浅的一截）
  // 用「邻居平均亮度 − 自己」带符号：深的一侧积色，浅的一侧留白缝。alpha = 0.5 + 符号值
  // 内圈再顺手做一次挑选平均：只平均和本像素接近的邻居，色块里残留的碎点被吃掉
  uniform float uR;
  void main(){
    vec2 px = texel * dpr * uR;
    vec3 c0 = texture2D(tPrev, vUv).rgb;
    float l0 = luma(c0), fgn = fogGain(fogK(viewZ(vUv)) * (1.0 - isSky(vUv)));   // 天不算雾：放大了星星的辉光会露出方块
    float e1 = 0.0, e2 = 0.0;
    vec3 near = c0; float nw = 1.0;
    for (int i = 0; i < 12; i++){
      float ang = float(i) * 0.523599;
      vec3 c = texture2D(tPrev, vUv + vec2(cos(ang), sin(ang)) * px).rgb;
      e1 += luma(c) - l0;
      float wn = 1.0 - smoothstep(0.03, 0.10, length(c - c0) * fgn);
      near += c * wn; nw += wn;
    }
    for (int i = 0; i < 8; i++){
      float ang = float(i) * 0.785398 + 0.3;
      e2 += luma(texture2D(tPrev, vUv + vec2(cos(ang), sin(ang)) * px * 3.5).rgb) - l0;
    }
    float e = e1 / 12.0 * 2.2 + e2 / 8.0 * 0.8;
    e *= mix(1.0, fgn, 0.6);
    vec3 col = near / nw;
    if (night > 0.01){
      // 灯光大晕：黄金角螺旋 16 点，半径到 110 CSS 像素；每点已经带 18 像素的预糊
      vec3 g = vec3(0.0); float wsum = 0.0;
      for (int i = 0; i < 16; i++){
        float fi = float(i) + 0.5;
        float r = sqrt(fi / 16.0);
        float ang = fi * 2.399963;
        vec4 c = texture2D(tPrev, vUv + vec2(cos(ang), sin(ang)) * r * 110.0 * texel * dpr);
        float wr = 1.0 - 0.75 * r;
        g += c.rgb * c.a * wr; wsum += wr;
      }
      g /= wsum;
      vec3 warm = g * vec3(1.2, 0.74, 0.46) * 0.8 * night;
      col = 1.0 - (1.0 - col) * (1.0 - min(warm, vec3(0.75)) * (1.0 - smoothstep(0.35, 0.75, l0)));
    }
    gl_FragColor = vec4(col, clamp(0.5 + e * 1.2, 0.0, 1.0));
  }`;

const FINAL = /* glsl */`
  uniform sampler2D tWash, tPaper;
  const vec3 uPaper = vec3(0.985, 0.972, 0.94);   // 纸色：偏暖的米白
  // 两份独立的三维值噪声（0–1），一次采样
  vec2 noise3(vec3 x){
    vec3 i = floor(x), f = x - i; f = f * f * (3.0 - 2.0 * f);
    vec4 t = texture2D(tWash, (i.xy + vec2(37.0, 17.0) * i.z + f.xy + 0.5) / 256.0);
    return mix(t.xz, t.yw, f.z);
  }
  // 值噪声的格子横平竖直，先转个角度，不然色斑会露出方块
  const mat3 ROT = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
  // 回水：噪声等值线的一侧是深边、往里淡下去（比两侧对称的线像水痕），d = 噪声 − 阈值
  float backrun(float d, float w){ return smoothstep(-0.2 * w, 0.2 * w, d) * exp(-max(d, 0.0) / w); }
  void main(){
    vec2 p = gl_FragCoord.xy / dpr;          // CSS 像素坐标
    vec2 cssTex = texel * dpr;               // 1 CSS 像素对应的 UV
    vec2 b2 = res / dpr;
    float ks = clamp(min(b2.x, b2.y) / 760.0, 0.55, 1.0);    // 小屏（手机）上白边、手抖、色斑一起收小
    float pxRad = b2.y * 0.5 / invProj[1][1];                // 1 弧度在屏幕上多少 CSS 像素
    vec4 paper = texture2D(tPaper, p / 512.0);
    float h = paper.r; vec2 wv2 = paper.ba - 0.5;

    // ---- 手抖：低频扭一扭（钉在视线方向上）；湿的地方再加碎的，边缘化开成一绺一绺 ----
    vec2 wv = noise3(ROT * worldDir(vUv) * pxRad * 0.027 / ks) - 0.5;
    vec2 uvW = vUv + (wv * 8.0 + wv2 * 3.2) * ks * cssTex;

    // ---- 这个像素在世界里的位置。都按扭过的 uvW 取，色块边和图案边才对得上 ----
    vec3 vd = viewDir(uvW);
    vec3 wd = mat3(camWorld) * vd;
    float sky = isSky(uvW), zc = viewZ(uvW);
    vec3 rel = wd * (zc / -vd.z);                            // 相对镜头的世界向量，长度用直线距离，转镜头不变
    float dist = length(rel);
    vec3 dir = normalize(wd);
    float fg = fogK(zc) * (1.0 - sky);                       // 这里有多少被雾盖住
    float ground = 0.0;
    if (sky < 0.5){
      // 朝上的面（地面、水面）：隔 2 CSS 像素再取两点算法线（cross(右, 上) 朝着镜头，树冠底面 y 为负，不算）
      vec2 ux = uvW + vec2(cssTex.x * 2.0, 0.0), uy = uvW + vec2(0.0, cssTex.y * 2.0);
      vec3 vx = viewDir(ux), vy = viewDir(uy);
      vec3 ex = mat3(camWorld) * (vx * (viewZ(ux) / -vx.z)) - rel, ey = mat3(camWorld) * (vy * (viewZ(uy) / -vy.z)) - rel;
      vec3 nn = cross(ex, ey);
      ground = smoothstep(0.72, 0.95, nn.y / max(length(nn), 1e-6));
    }

    // ---- 大块噪声：4 个倍频，频率取 2 的整数次方，按屏幕尺度挑档、连续加权 ----
    // 地面看过去是斜的，竖向被压扁，频率按掠射角收一收，远处才不会碎成闪烁的横纹
    float lam = mix(300.0, 210.0, overview) * ks;            // 最大一块的屏幕尺寸，CSS 像素
    float ppm = pxRad / max(dist, 0.2) * mix(1.0, clamp(sqrt(abs(dir.y)), 0.25, 1.0), ground);
    float Lv = log2(ppm / lam), j0 = floor(Lv), af = Lv - j0;
    vec3 P = ROT * (rel + camWorld[3].xyz);
    if (sky > 0.5){
      // 云的位置再被另一份噪声推一推，值噪声的格子面（一条直边）才藏得住
      P = ROT * (dir * vec3(4.0, 6.4, 4.0));
      vec2 q = noise3(P * 1.35 + 5.0) - 0.5;
      P += vec3(q, -q.x) * 0.5; j0 = 0.0; af = 0.0;
    }
    vec2 lo = vec2(0.0); vec2 hi = vec2(0.0); float lw = 0.0, hw = 0.0;
    for (int m = 0; m < 4; m++){
      float j = j0 + float(m), t = float(m) - af;            // t：这一档比「最大一块」细几个倍频
      vec2 nz = noise3(P * exp2(j) + j * vec3(11.3, 7.9, 3.1)) - 0.5;
      float w = (t < 0.0 ? 1.0 + t : exp2(mix(-1.2, -0.8, sky) * t)) * (t > 2.0 ? max(3.0 - t, sky) : 1.0);   // 大块为主
      float wh = max(0.0, 1.0 - abs(t - 1.7) / 1.3);         // 中等大小，叠染的色斑用
      lo += nz * w; lw += w * w; hi += nz * wh; hw += wh * wh;
    }
    lo /= sqrt(lw); hi /= sqrt(hw);                          // 0 上下，标准差约 0.18
    // 雾里底色的对比小，色斑照原样叠上去会盖过物体，一起收
    float calm = 1.0 - 0.75 * fg;
    vec2 loN = lo; lo *= mix(calm, 1.0, sky); hi *= calm;
    float flow = lo.x * 2.0;                                 // 一笔里水多水少
    float wet = smoothstep(-0.06, 0.16, loN.y);

    // ---- 联合上采样：3×3 个半分辨率点，按和原图的相似度加权；远处更认原图，窗户不糊 ----
    uvW += wv2 * wet * 2.6 * ks * cssTex;
    vec4 ref4 = texture2D(tToon, uvW);
    vec4 K = vec4(0.0); float kw = 0.0;
    vec2 ht = max(texel * 1.6, cssTex * 1.3);
    float sim = mix(40.0, 130.0, smoothstep(40.0, 110.0, zc) * (1.0 - sky));
    float gain = fogGain(fg); sim *= gain * gain;
    for (int i = 0; i < 9; i++){
      vec2 o = vec2(float(i % 3) - 1.0, float(i / 3) - 1.0);
      vec4 c = texture2D(tPrev, uvW + o * ht);
      vec3 d = c.rgb - ref4.rgb;
      float w1 = exp(-dot(d, d) * sim) + 0.002;
      K += c * w1; kw += w1;
    }
    K /= kw;
    vec3 T = K.rgb;
    float ed = (K.a - 0.5) * 2.0;
    if (fg > 0.02){
      // 把雾压掉的对比还回来：以周围 56 CSS 像素的平均为中心放大（雾色拿不到，大块平均就近似雾色，天也算进去，楼和天才分得开）；
      // 每一点的差封顶，旁边的窗、灯箱太亮，不封会在周围压出一道道黑影
      vec3 M = vec3(0.0);
      for (int i = 0; i < 10; i++){
        float fi = float(i) + 0.5, ang = fi * 2.399963;
        M += clamp(texture2D(tPrev, uvW + vec2(cos(ang), sin(ang)) * sqrt(fi / 10.0) * 56.0 * ks * cssTex).rgb - T, vec3(-0.07), vec3(0.07));
      }
      T -= clamp(M / 10.0 * (gain - 1.0) * mix(1.0, 1.7, night), vec3(-0.18), vec3(0.22));
    }

    // ---- 透明感：抬中间调、加饱和 ----
    T = pow(clamp(T, 0.0, 1.0), vec3(mix(mix(0.68, 0.85, night), 1.0, 0.7 * fg)));
    float l = luma(T);
    T = mix(T, vec3(1.0), 0.18 * sky * overview * (1.0 - night));   // 全景背后的天只是衬底，淡一些
    T = clamp(mix(vec3(l), T, mix(1.22 + 0.12 * fg, 1.15, night)), 0.0, 1.0);
    float dark = 1.0 - smoothstep(0.10, 0.55, l);
    // 暗部不死黑，抬起来往透明的紫褐靠（水彩的深色是叠出来的，不是黑颜料）
    T = mix(T, T * 0.72 + vec3(0.20, 0.155, 0.215), dark * (1.0 - night));
    // 灰色不用黑调：冷暖两色在一块里互相跑（群青 + 赭），灰墙、灰路才透亮
    float chroma = max(T.r, max(T.g, T.b)) - min(T.r, min(T.g, T.b));
    float grey = (1.0 - smoothstep(0.05, 0.22, chroma)) * (1.0 - smoothstep(0.82, 0.97, l)) * (1.0 - night) * (1.0 - sky);
    T *= mix(vec3(1.0), mix(vec3(0.97, 1.0, 1.10), vec3(1.05, 1.0, 0.95), smoothstep(-0.05, 0.25, lo.y)), grey * 0.8);

    // ---- 夜里：暗部是蓝、紫、青互相渗的湿画法；先把暗部的明暗差拉开，楼、天、地才分得出层 ----
    if (night > 0.01){
      float v = smoothstep(0.01, 0.34, l + 0.07 * fg);             // 雾里底子抬亮一点（夜雾），暗的树、楼和线才显得出来
      vec3 deep = mix(vec3(0.125, 0.18, 0.35), vec3(0.20, 0.16, 0.365), smoothstep(-0.18, 0.18, loN.x * mix(1.0, 0.6, fg)));
      vec3 midc = mix(vec3(0.29, 0.39, 0.58), vec3(0.40, 0.355, 0.60), smoothstep(-0.18, 0.18, loN.y * mix(1.0, 0.6, fg)));
      vec3 tint = mix(deep, midc, v);
      tint = mix(tint, vec3(0.13, 0.31, 0.43), smoothstep(0.02, 0.3, hi.y) * 0.4 * (1.0 - 0.6 * v));
      vec3 hue = T / max(l, 0.09);                            // 本来的颜色还留一点
      vec3 Tn = tint * mix(vec3(1.0), clamp(hue, 0.6, 1.5), 0.35) + T * 0.25;
      // 暖色（窗光、倒影）不进蓝紫：提饱和、往橙黄推，湿地上的倒影才是亮的
      float warm = smoothstep(0.03, 0.16, T.r - T.b);
      // 窗光本来就亮，推一半就够，推满了整面橱窗成了一块橙色
      vec3 Tw = T * vec3(1.30, 1.08, 0.80) + vec3(0.14, 0.08, 0.0);
      float midl = smoothstep(0.1, 0.3, l) * (1.0 - smoothstep(0.62, 0.85, l));
      T = mix(T, Tn, night * (1.0 - smoothstep(0.18, 0.6, l)) * (1.0 - mix(0.35, 0.85, ground) * warm * smoothstep(0.1, 0.25, l)));
      T = mix(T, clamp(Tw, 0.0, 1.0), night * warm * midl * mix(0.4, 1.0, ground));
    }

    // ---- 高光留白：亮的地方推到纸色。天空、夜里的灯箱少推，不然一片惨白 ----
    T = mix(T, vec3(1.0), smoothstep(0.80, 0.95, l) * (1.0 - 0.7 * fg) * (1.0 - 0.75 * night) * (1.0 - 0.65 * sky));

    // ---- 浓度 ----
    float dk = max(dark, 0.6 * night);
    float dens = mix(0.94, 1.0, night) + (flow * 0.42 + hi.x * 0.3) * mix(1.0, 0.5, dk) + (0.5 - h) * mix(0.72, 0.32, dk);
    // 积色 / 留白缝：深的一侧加浓（湿边少一些），浅的一侧变淡
    float pool = max(ed, 0.0), halo = max(-ed, 0.0);
    dens += min(pool * 2.2, 0.95) * mix(1.0, 0.5, wet) * (1.0 - 0.5 * night);
    dens *= 1.0 - smoothstep(0.08, 0.5, halo) * mix(0.75, 0.35, sky) * smoothstep(-0.12, 0.1, hi.x) * (1.0 - 0.5 * fg);
    if (sky > 0.5){
      // 天空：一团团化开（淡的地方像洗出来的云），加回水
      float sn = lo.x + wv2.x * 0.012;
      dens *= mix(mix(0.35, 0.72, night), mix(1.35, 1.12, overview), smoothstep(-0.24, 0.20, sn));
      dens += backrun(sn + 0.02, 0.035) * smoothstep(-0.05, 0.12, lo.y) * 0.35;
    } else {
      // 叠染：第二遍颜色，有边的色斑，边上也积一点色。只在大约一半的地方有，满屏都是就成迷彩了
      float gm = smoothstep(-0.04, 0.16, lo.y) * (1.0 - 0.65 * night) * mix(1.0, 0.3, dark) * mix(1.0, 0.6, ground);
      float gn = hi.x + wv2.x * 0.02;
      dens += (smoothstep(0.02, 0.06, gn) * 0.26 + backrun(gn - 0.02, 0.05) * 0.24 - 0.08) * gm;
    }
    dens = min(dens, mix(2.0, 1.15, dk));
    // 冷暖分离：同一块颜色里颜料互相跑，吸收率按通道分开变
    vec3 dv = vec3(max(dens, 0.2)) * (1.0 + hi.y * vec3(0.6, 0.0, -0.6) * (1.0 - 0.5 * sky) * (1.0 - 0.75 * dark) * (1.0 - 0.6 * night));

    // ---- 溅点：只在天上（钉在视线方向上），约 7° 一格，一成多的格子里有一滴 ----
    if (sky > 0.5){
      vec2 ae = vec2(atan(dir.z, dir.x), asin(clamp(dir.y, -1.0, 1.0))) * 8.0, cell = floor(ae);
      vec2 cp = hash22(cell + 3.0) * 0.7 + 0.15;
      float dd = length(ae - cell - cp) * pxRad / 8.0 + wv2.y * 1.6, rr = (1.2 + 2.4 * hash12(cell + 9.0)) * ks;
      dv += smoothstep(0.85, 0.87, hash12(cell + 1.0)) * (1.0 - smoothstep(rr - 0.6, rr + 0.4, dd)) * 0.8;
    }

    vec3 col = uPaper * pow(clamp(T, 0.02, 1.0), dv);

    // ---- 干笔飞白：只在地面和水面，少数地方笔上水少，只扫到纸的凸处，凹处露白 ----
    // 哪里干用固定世界频率的噪声（约 3 米一块）：按屏幕尺度换档的噪声一换档，走几步就从无到有冒出一片白；
    // 阈值放宽、8–30 米之间慢慢进出，漫游走过去才不会突然闪出来。只给不太深的颜色，深色上的白点像盐粒
    float dm = smoothstep(8.0, 16.0, dist) * (1.0 - smoothstep(22.0, 36.0, dist)) * ground * (1.0 - night) * (1.0 - fg)
             * smoothstep(0.35, 0.65, l) * smoothstep(0.05, 0.16, abs(dir.y));
    if (dm > 0.01){
      dm *= smoothstep(0.02, 0.40, noise3(P * 0.35).x - 0.5);
      vec3 Q = P * exp2(j0 + 3.0);
      float st = mix(noise3(Q).x, noise3(Q * 2.0).x, af) * 0.5 + (1.0 - h) * 0.5;
      col = mix(col, uPaper, dm * smoothstep(0.50, 0.78, st) * 0.4);
    }

    // ---- 钢笔线：细、淡、断续，褐色 ----
    vec2 uvL = vUv + wv2 * 1.2 * cssTex;
    vec4 t0 = texture2D(tToon, uvL);
    float dash = smoothstep(0.25, 0.55, vnoise(p * vec2(0.06, 0.07) + 2.0));
    // 墨线强度里雾已经扣掉最多 75%，远处会整条掉到阈值以下，先还回去再取阈值；
    // 扣的时候用的是五点里最近的深度，这里也取最近的，不然近处树的外轮廓按天的距离还，会变成粗黑边
    float la = t0.a, fl = 0.0;
    if (la > 0.02){
      vec2 ot = texel * max(1.0, floor(dpr + 0.5));
      float zl = min(viewZ(uvL), min(min(viewZ(uvL + vec2(ot.x, 0.0)), viewZ(uvL - vec2(ot.x, 0.0))), min(viewZ(uvL + vec2(0.0, ot.y)), viewZ(uvL - vec2(0.0, ot.y)))));
      fl = fogK(zl); la /= 1.0 - 0.75 * fl;
    }
    float L = smoothstep(0.35, 0.95, la) * mix(mix(0.25, 0.6, fl), 1.0, dash) * mix(0.62, mix(0.45, 0.85, fl), night) * mix(1.0, mix(0.75, 0.95, night), fl);
    vec3 penCol = mix(vec3(0.40, 0.27, 0.19), vec3(0.34, 0.30, 0.46), night);
    col = mix(col, col * penCol, L);

    // ---- 雨丝、雪花：比左右都亮的细东西，用不透明白彩提上去（归并色块时它们被吃掉了） ----
    // 雨雪不写深度、没有墨线，有墨线的亮条（窗框、树枝受光边）不算；湿地上的倒影本来就有亮条，收一半
    float l0 = luma(t0.rgb), ll = luma(texture2D(tToon, uvL - vec2(2.4 * cssTex.x, 0.0)).rgb), lr = luma(texture2D(tToon, uvL + vec2(2.4 * cssTex.x, 0.0)).rgb);
    float thin = min(l0 - ll, l0 - lr);
    float gouache = smoothstep(0.015, 0.08, thin) * mix(0.5, 0.7, night) * (1.0 - smoothstep(0.1, 0.4, t0.a)) * mix(1.0, 0.5, ground) * (0.75 + 0.5 * (h - 0.3));
    if (gouache > 0.01){
      // 星星、萤火虫的辉光是 1/4 分辨率的，有淡淡的方格台阶，台阶的棱也是「细亮条」，刷白了像贴图坏了。
      // 雨丝两边几像素外就是背景，光晕里两边还是亮的：外面两点只要有一点比更远处亮、或者比自己还亮，就不刷
      vec4 q = vec4(5.0, -5.0, 14.0, -14.0) * cssTex.x;
      float n1 = luma(texture2D(tToon, uvL + vec2(q.x, 0.0)).rgb), n2 = luma(texture2D(tToon, uvL + vec2(q.y, 0.0)).rgb);
      float f1 = luma(texture2D(tToon, uvL + vec2(q.z, 0.0)).rgb), f2 = luma(texture2D(tToon, uvL + vec2(q.w, 0.0)).rgb);
      float raise = max(max(n1, n2) - min(min(f1, f2), l0 - thin), max(n1, n2) - l0);
      gouache *= 1.0 - smoothstep(0.02, 0.10, raise);
    }
    col = mix(col, vec3(0.86, 0.90, 0.97), min(gouache, 0.7));

    // ---- 不规则白边：刷子收笔处左右更参差，凸处先断 ----
    float bm = min(min(p.x, b2.x - p.x), min(p.y, b2.y - p.y));
    if (bm < 48.0){
      float bx = min(p.x, b2.x - p.x) - (12.0 + 15.0 * vnoise(vec2(p.x * 0.004, p.y * 0.026))) * ks;
      float by = min(p.y, b2.y - p.y) - (12.0 + 13.0 * vnoise(vec2(p.x * 0.013, p.y * 0.004) + 50.0)) * ks;
      float bd = min(bx, by) + (vnoise(p * 0.09 + 70.0) - 0.5) * 3.5;
      float inside = smoothstep(0.0, 1.6, bd + (h - 0.5) * 6.0);
      col = mix(col, col * mix(vec3(1.0), pow(clamp(T, 0.05, 1.0), vec3(0.6)), 1.0 - smoothstep(0.0, 6.0, bd)), inside);
      col = mix(uPaper, col, inside);
    }

    // ---- 纸：凹凸的明暗（左上来光），只轻轻一点，重了像石膏 ----
    col *= 1.0 + (paper.g - 0.5) * 0.26;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }`;

export default {
  id: 'watercolor',
  label: '水彩',
  noClouds: true,
  passes: [
    { frag: FOG + KUWAHARA, uniforms: { uR: { value: 5.0 } }, scale: 0.5 },
    { frag: FOG + EDGE, uniforms: { uR: { value: 2.0 } }, scale: 0.5 },
    // 用 get 拖到真正用上水彩时才烤贴图，其他画风不花这个时间
    { frag: FOG + FINAL, get uniforms(){ return { tWash: { value: getWash() }, tPaper: { value: getPaper() } }; } },
  ],
};
