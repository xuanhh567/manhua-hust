// 画风「青绿」：绢本设色，大青绿的路子
//
// 思路：不透明的矿物颜料一层层堆在陈年的绢上。三渲二底色只拿来认「这是什么、受光多少」，颜色全部换成颜料：
//   绿的归石绿（暗面石青、亮面石绿里调粉），黄叶归雌黄藤黄，花归胭脂蛤粉，砖木归朱砂赭石，
//   灰墙灰路归蛤粉、赭石，暗面一律石青。远处的楼和树当远山画：顶上青、腰里绿、脚下化进绢色。
// 天：绢色留空；地平线上三重青绿远山（按世界方向定位，转镜头跟着转），山头一道泥金，
//   高处几朵泥金勾的祥云；全景里箱庭浮在云海上。太阳画成朱砂，月亮、星星用泥金。
// 线：墨青铁线，受光一侧再复一道泥金；树冠只勾金。
// 夜里换成磁青底（近黑的群青），线、灯、窗、倒影全用泥金：金碧。
//
// 四个 pass（和水墨一样）：
//   A  （半分辨率）：r 受光、g 待模糊（黄昏：光束罩了多少；夜里：灯）、b 墨线疏密（待模糊）、a 树叶
//      分染也在这里算：前后两块叠着的地方，后面那块贴着前面的轮廓压深，往外化开
//   B1 / B2（半分辨率）：g、b 横竖各模糊一遍，r、a 原样带下去
//   C  （全分辨率）：成画
//
// 图案钉在哪：绢纹、陈年的斑、裂纹是绢上的东西，固定在屏幕上；颜料的颗粒、浓淡、点叶钉在世界坐标上（分档换算，同水墨）；
//   山、云、线的手抖钉在视线方向上。
import { THREE } from '../ctx.js';

/* ---------- 绢（第一次切到青绿才烤） ---------- */
// 512²，一个纹素 1 CSS 像素，能无缝平铺：
//   R 经纬线的明暗，G 颜料颗粒（石青粗、有亮有暗的碎粒），B 陈年的大块斑，A 断纹和磨损
let silkTex = null;
function getSilk(){
  if (silkTex) return silkTex;
  const n = 512; let s = 20261201;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const sm = (t) => t * t * (3 - 2 * t);
  const layer = (cx, cy = cx) => {
    const g = new Float32Array(cx * cy); for (let i = 0; i < g.length; i++) g[i] = r();
    const o = new Float32Array(n * n);
    for (let y = 0; y < n; y++){
      const v = y * cy / n, y0 = v | 0, fy = sm(v - y0), a = y0 * cx, b = ((y0 + 1) % cy) * cx;
      for (let x = 0; x < n; x++){
        const u = x * cx / n, x0 = u | 0, x1 = (x0 + 1) % cx, fx = sm(u - x0);
        const p = g[a + x0] + (g[a + x1] - g[a + x0]) * fx, q = g[b + x0] + (g[b + x1] - g[b + x0]) * fx;
        o[y * n + x] = p + (q - p) * fy;
      }
    }
    return o;
  };
  // 经线、纬线各自粗细不匀：每根线一个固定明暗，再顺着线慢慢起伏（双丝绢：经线两根一组）
  const wx = Float32Array.from({ length: n }, r), wy = Float32Array.from({ length: n }, r);
  const longV = layer(256, 9), longH = layer(9, 256);
  const g1 = layer(256), g2 = layer(128), g3 = layer(57), b1 = layer(5), b2 = layer(11), b3 = layer(23), c1 = layer(7), c2 = layer(16);
  const a = new Uint8Array(n * n * 4), c8 = (v) => Math.max(0, Math.min(255, v * 255));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++){
    const i = y * n + x;
    const warp = (x % 2 ? 0.07 : -0.07) + (wx[x] - 0.5) * 0.10 + (longV[i] - 0.5) * 0.34;
    const weft = (y % 2 ? 0.05 : -0.05) + (wy[y] - 0.5) * 0.12 + (longH[i] - 0.5) * 0.34;
    a[i * 4] = c8(0.5 + (warp + weft) * 0.5);
    const gr = g1[i] * 0.5 + g2[i] * 0.3 + g3[i] * 0.2;
    a[i * 4 + 1] = c8(0.5 + (gr - 0.5) * 1.9);
    a[i * 4 + 2] = c8(0.5 + (b1[i] * 0.5 + b2[i] * 0.32 + b3[i] * 0.18 - 0.5) * 1.5);
    // 断纹：横向为主的细裂，只在一部分地方有
    const cr = Math.max(0, 1 - Math.abs((c2[i] * 0.6 + longH[i] * 0.4) * 2 - 1) * 26) * (c1[i] > 0.52 ? 1 : 0);
    a[i * 4 + 3] = c8(cr);
  }
  silkTex = new THREE.DataTexture(a, n, n, THREE.RGBAFormat);
  silkTex.wrapS = silkTex.wrapT = THREE.RepeatWrapping; silkTex.minFilter = silkTex.magFilter = THREE.LinearFilter;
  silkTex.generateMipmaps = false; silkTex.needsUpdate = true;
  return silkTex;
}

const COMMON = `
  #define CAM camWorld[3].xyz
  // 镜头离地的高度、视线落地的距离、远近的虚实：同水墨（engine/styles/ink.js 有说明）
  float camH(){ return max(camWorld[3].y - 4.0, 0.0); }
  float aimL(){ return camH() / max(camWorld[2].y, 0.2); }
  float hazeK(){ return overview * smoothstep(0.25, 0.75, smoothstep(fogNear, fogFar, aimL())) * smoothstep(0.22, 0.4, camWorld[2].y); }
  float farFade(float z){
    float h = camH();
    float t = max(z - 14.0 - clamp(aimL() * 0.8, h * 1.15, h * 2.2), 0.0) / (min(95.0, fogFar * 0.7) + h * 2.6);
    return (1.0 - exp(-t)) * 0.93 * (1.0 - 0.3 * hazeK());
  }
  float ovK(){ float h = camH(); return max(overview * smoothstep(5.0, 35.0, h), smoothstep(22.0, 46.0, h)); }
  float rainK(){ return clamp((1.0 - fogFar / (150.0 + 130.0 * overview)) / 0.28, 0.0, 1.0); }
  // 把雾盖掉的颜色还回来（颜料靠颜色认，比水墨还得多），远近另由 farFade 管；机位里少还一点，夜里的机位不动
  float fogUp(){ return smoothstep(6.0, 22.0, camH()); }
  float fogEx(float z){ return (1.0 - 0.12 * overview * (1.0 - hazeK())) * mix(0.84 * (1.0 - smoothstep(0.35, 0.7, night)), 1.0, fogUp()) * smoothstep(fogNear, fogFar, z); }
  vec3 defogK(vec3 c, float f, float keep){
    float g = (1.0 - f * keep) / (1.0 - f);
    vec3 F = night < 0.28 ? mix(vec3(0.83, 0.915, 0.955), vec3(0.96, 0.735, 0.62), night / 0.28)
      : mix(vec3(0.96, 0.735, 0.62), vec3(0.135, 0.17, 0.325), (night - 0.28) / 0.72);
    F = mix(F, night < 0.28 ? mix(vec3(0.78, 0.81, 0.84), vec3(0.683, 0.627, 0.633), night / 0.28)
      : mix(vec3(0.683, 0.627, 0.633), vec3(0.162, 0.178, 0.279), (night - 0.28) / 0.72), rainK() * smoothstep(0.35, 0.7, f));
    // 描线、遮蔽是罩在雾上面的，按全量还会还成黑的、没了颜色：还到最暗的那一路快见底就停
    g = mix(g, 1.0, smoothstep(-0.02, 0.10, luma(c) - luma(F)) * night / 0.28 * step(night, 0.4));
    vec3 dd = max(F * F - c * c, vec3(1e-4)), lm = 0.96 * F * F / dd;
    g = min(g, max(min(lm.r, min(lm.g, lm.b)), 1.0));
    return sqrt(clamp(F * F + (c * c - F * F) * g, 0.0, 1.0));
  }
  vec3 defog(vec3 c, float z){ return defogK(c, min(fogEx(z), 0.935), 0.25); }
  // 认颜料用的：还得干净些，浓淡不算数。雾太厚（trust 为 0）就认不出了
  float trust(float z){ float f = smoothstep(fogNear, fogFar, z); return 1.0 - smoothstep(0.82, 0.93, f); }
  vec3 dehue(vec3 c, float z){
    vec3 o = defogK(c, min(0.97 * mix(0.9 * (1.0 - 0.7 * rainK()) * (1.0 - smoothstep(0.35, 0.7, night)), 1.0, fogUp()) * smoothstep(fogNear, fogFar, z), 0.92), 0.04);
    // 雪天的雾没那么蓝，按晴天还会还出橙来：本来偏冷的还完偏暖，是还错了，当没颜色
    return mix(o, vec3(luma(o)), smoothstep(-0.03, 0.05, o.r - o.g) * smoothstep(0.0, 0.03, c.b - c.r) * (1.0 - smoothstep(0.0, 0.2, night)));
  }
  float delineFog(float z){ float f = (1.0 - 0.12 * overview * (1.0 - hazeK())) * fogUp() * smoothstep(fogNear, fogFar, z); return (1.0 - 0.19 * f) / (1.0 - 0.75 * f); }
  vec2 focusC(){ vec3 f = -camWorld[2].xyz; return CAM.xz + f.xz * (camWorld[3].y / max(-f.y, 0.2)); }
  float pxRad(float sh){ return 2.0 * invProj[1][1] / sh; }
  // 三维点 → 噪声坐标：顺着两条体对角线投影，朝哪根轴的面都只压扁一点（水墨那两个方向在朝 x 的墙上会拉成斜纹，颗粒细了看得出来）
  vec2 pa(vec3 v){ return vec2(dot(v, vec3(0.739, -0.071, -0.669)), dot(v, vec3(-0.345, 0.813, -0.468))); }
  vec2 pb(vec3 v){ return vec2(dot(v, vec3(-0.525, 0.279, -0.804)), dot(v, vec3(-0.625, -0.767, 0.142))); }
  // 跟着物体走的值噪声（同水墨）：m 是 1 CSS 像素合多少米，W 是屏幕上一格约多少 CSS 像素
  float wn(vec3 P, float m, float W){
    float l = log2(m * W), k = floor(l), f = l - k;
    float odd = mod(k, 2.0), ev = k + odd, we = mix(1.0 - f, f, odd);
    float n = mix(vnoise(pb(P) * exp2(-(k + 1.0 - odd)) + 37.0), vnoise(pa(P) * exp2(-ev)), we);
    return (n - 0.5) * inversesqrt(f * f + (1.0 - f) * (1.0 - f)) + 0.5;
  }
  vec3 dirQ(vec3 dir, float r){ return dir * exp2(floor(0.5 - log2(r))); }
  float mist(vec3 dq, float fade){
    vec2 q = vec2(dot(dq.xz, vec2(0.8, 0.6)), dq.y);
    float m = vnoise(q * vec2(0.0035, 0.014) + 3.0) * 0.7 + vnoise(vec2(dot(dq.xz, vec2(-0.7, 0.72)), dq.y) * vec2(0.011, 0.04) + 8.0) * 0.3;
    return smoothstep(0.42, 0.75, m) * smoothstep(0.25, 0.6, fade) * 0.75;
  }
  float duskK(){ return smoothstep(0.0, 0.2, night) * (1.0 - smoothstep(0.35, 0.7, night)); }
  float nightK(){ return smoothstep(0.35, 0.9, night); }
  float pinkMask(vec3 c){
    float mx = max(c.r, max(c.g, c.b));
    return mix(smoothstep(0.02, 0.08, c.b - c.g) * smoothstep(0.02, 0.08, c.r - c.b) * smoothstep(0.55, 0.7, mx),
      smoothstep(0.02, 0.06, c.b - c.g) * smoothstep(0.015, 0.05, c.r - c.g) * smoothstep(0.1, 0.18, mx), night);
  }
  float leafMask(vec3 c){
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    float sat = (mx - mn) / max(mx, 1e-3);
    float hi = mix(1.2 + 0.14 * night, mix(1.75, 1.52, smoothstep(0.3, 0.5, night)), smoothstep(0.62, 0.76 - 0.02 * night, sat) * (1.0 - ovK()));
    float hueOk = (1.0 - smoothstep(hi, hi + 0.16, c.r / max(c.g, 1e-3))) * (1.0 - smoothstep(0.7, 0.85, c.b / max(c.g, 1e-3)));
    float leaf = smoothstep(0.2, 0.4, sat) * hueOk * (1.0 - night * smoothstep(0.38, 0.5, mx));
    leaf *= 1.0 - smoothstep(0.4, 0.6, night) * smoothstep(1.06, 1.16, c.r / max(c.g, 1e-3)) * smoothstep(0.54, 0.62, c.b / max(c.g, 1e-3));
    return max(leaf, smoothstep(0.06, 0.16, sat) * pinkMask(c)) * smoothstep(mix(0.06, 0.025, night), mix(0.14, 0.07, night), mx);
  }
`;

// 宽模糊（只模糊 g、b）：7 抽头，σ 约 10 CSS 像素。只拿来算灯晕、墨线疏密，比水墨的糙一点
const wideBlur = (dx, dy) => `
  void main(){
    vec4 o = texture2D(tPrev, vUv);
    vec2 s = vec2(0.0); float ws = 0.0;
    for (int i = -3; i <= 3; i++){
      float f = float(i), wt = exp(-f * f * 0.115);
      s += texture2D(tPrev, vUv + vec2(${dx}, ${dy}) * f * 4.6 * texel * dpr).gb * wt;
      ws += wt;
    }
    gl_FragColor = vec4(o.r, s / ws, o.a);
  }`;

const FIELD = `
  // 竖直平面（车身、窗框）不点叶：判断办法同水墨
  vec3 at(vec2 uv, float z){ vec3 d = worldDir(uv); return CAM + d * (z / dot(d, -camWorld[2].xyz)); }
  vec2 straight(vec2 uv, vec2 st, float z){
    float z1 = viewZ(uv + st), z2 = viewZ(uv + st * 2.0);
    return vec2(abs(2.0 / z1 - 1.0 / z - 1.0 / z2) * z * z, z2);
  }
  float uprightPlane(vec2 uv0, float z, float m){
    vec2 uv = (floor(uv0 * res) + 0.5) * texel, st = floor(max(vec2(0.08 / m), vec2(2.0)) * dpr + 0.5) * texel;
    z = viewZ(uv);
    vec2 r_ = straight(uv, vec2(st.x, 0.0), z), l_ = straight(uv, vec2(-st.x, 0.0), z),
      u_ = straight(uv, vec2(0.0, st.y), z), d_ = straight(uv, vec2(0.0, -st.y), z);
    float sh = r_.x < l_.x ? 1.0 : -1.0, sv = u_.x < d_.x ? 1.0 : -1.0;
    vec2 H = sh > 0.0 ? r_ : l_, V = sv > 0.0 ? u_ : d_;
    vec3 P0 = at(uv, z);
    vec3 n = cross(at(uv + vec2(st.x * 2.0 * sh, 0.0), H.y) - P0, at(uv + vec2(0.0, st.y * 2.0 * sv), V.y) - P0);
    return (1.0 - smoothstep(0.002, 0.004, max(H.x, V.x))) * (1.0 - smoothstep(0.02, 0.05, abs(n.y) / max(length(n), 1e-9)));
  }
  void main(){
    vec2 px = texel * dpr;
    float r1 = pxRad(res.y / dpr);
    vec3 dir = worldDir(vUv), dq = dirQ(dir, r1);
    // 手抖：色块的边微微弯，比水墨收着（工笔勾线，颜色填得准）
    vec2 w = vec2(vnoise(pa(dq) * 0.04), vnoise(pb(dq) * 0.04 + 31.7)) - 0.5;
    vec2 uv = vUv + w * 4.0 * px;
    vec3 c = 0.25 * (texture2D(tToon, uv + px * vec2(0.5, 0.5)).rgb + texture2D(tToon, uv + px * vec2(-0.5, 0.5)).rgb
      + texture2D(tToon, uv + px * vec2(0.5, -0.5)).rgb + texture2D(tToon, uv - px * 0.5).rgb);
    float z = viewZ(uv), sky = step(cFar * 0.98, z);
    vec3 hc = mix(dehue(c, z), c, sky);
    c = mix(defog(c, z), c, sky);
    float v = luma(c);
    c = hc;
    float leaf = leafMask(c) * mix(trust(z), 1.0, night);
    float rg = c.r / max(c.g, 1e-3);
    // 砖红、朱漆不算红叶（红叶更艳）
    leaf *= 1.0 - 0.9 * (1.0 - smoothstep(0.3, 0.5, night)) * smoothstep(1.6, 1.72, rg) * (1.0 - smoothstep(0.70, 0.78, 1.0 - min(c.g, c.b) / max(c.r, 1e-3)));
    if (leaf > 0.05 && z < 50.0 && rg < 1.0) leaf *= 1.0 - 0.9 * uprightPlane(uv, z, r1 * z) * (1.0 - smoothstep(0.62, 0.8, rg - 0.2 * smoothstep(0.0, 0.2, night)));
    // 分染：四对相反方向，1/z 在平面上是直线，平均值比中间大就是贴着前面的东西（或墙根、凹角）
    float occ = 0.0;
    if (sky < 0.5){
      float iz = 1.0 / z;
      for (int i = 0; i < 4; i++){
        float a = float(i) * 0.785398 + 0.3, rr = mod(float(i), 2.0) < 0.5 ? 7.0 : 12.0;
        vec2 o = vec2(cos(a), sin(a)) * rr * px;
        float k = (1.0 / viewZ(uv + o) + 1.0 / viewZ(uv - o)) * 0.5 * z - 1.0;
        occ += smoothstep(0.003, 0.03, k) * (1.0 - 0.7 * smoothstep(0.2, 0.8, k));
      }
      occ *= 0.25;
    }
    float e = 0.25 * (texture2D(tToon, vUv + px * vec2(0.6, 0.6)).a + texture2D(tToon, vUv + px * vec2(-0.6, 0.6)).a
      + texture2D(tToon, vUv + px * vec2(0.6, -0.6)).a + texture2D(tToon, vUv - px * 0.6).a);
    e *= mix(delineFog(z), 1.0, sky);
    // 摊平的面（荷叶、草坪）不点叶，同水墨
    float zu = viewZ(uv + vec2(0.0, 2.0) * px), zd = viewZ(uv - vec2(0.0, 2.0) * px);
    float flat_ = smoothstep(0.7, 1.5, z * (1.0 / zd - 1.0 / zu) / (4.0 * px.y));
    // 白玉兰：亮、近中性、附近差不多远的地方有粉花，记 0.6（同水墨）
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    float white = smoothstep(mix(0.55, 0.1, night), mix(0.7, 0.16, night), mn) * (1.0 - smoothstep(0.2, 0.3, (mx - mn) / max(mx, 1e-3) - 0.12 * night))
      * (1.0 - night * smoothstep(0.45, 0.6, mx)) * (1.0 - sky);
    white *= mix(trust(z), 1.0, night);
    if (white > 0.01){
      float near = 0.0;
      for (int i = 0; i < 8; i++){
        float a = float(i) * 0.785398 + 0.2;
        vec2 u2 = uv + vec2(cos(a), sin(a)) * (mod(float(i), 2.0) < 0.5 ? 40.0 : 120.0) * px;
        near += pinkMask(texture2D(tToon, u2).rgb) * (1.0 - smoothstep(0.35, 0.6, abs(1.0 - z / viewZ(u2))));
      }
      leaf = max(leaf, white * smoothstep(0.2, 1.6, near) * 0.6);
    }
    float lampK = smoothstep(0.40, 0.75, v) * smoothstep(0.0, 0.15, c.r - c.b + 0.06) * (1.0 - sky);
    float shade = v * (1.0 - 0.45 * occ);
    // 黄昏逆光的光束把整片景染成一个橙黄，认不出颜料。附近最暗的那点还剩多少橙，大致就是罩上去的光（再经宽模糊），成画时减掉
    float ray = 0.0;
    if (duskK() > 0.01){
      ray = 0.5;
      for (int i = 0; i < 7; i++){
        float a = float(i) * 2.399963, rr = mix(60.0, 150.0, sky) * sqrt(float(i) / 6.5);
        vec2 u2 = vUv + vec2(cos(a), sin(a)) * rr * px;
        vec3 q = texture2D(tToon, u2).rgb; q *= q;
        float z2 = viewZ(u2);
        if (z2 < cFar * 0.98 && (sky > 0.5 || abs(1.0 - z / z2) < 0.5)) ray = min(ray, max(q.r - q.b, 0.0) * 1.17);
      }
      if (ray > 0.499) ray = 0.0;
    }
    // 天：这个像素四周（上方多、两侧次之）被雾里的东西围了多少，远山按这个褪色，不然楼缝里的山比前面的楼还浓
    if (sky > 0.5){
      float jt = hash12(floor(gl_FragCoord.xy)), s1 = 0.0, s2 = 0.0;
      for (int i = 0; i < 12; i++){
        float k = (float(i) + jt) / 12.0, a = 1.5708 + (fract(float(i) * 0.618 + jt * 0.618) - 0.5) * 4.0;
        vec2 u2 = vUv + vec2(cos(a), sin(a)) * mix(14.0, 190.0, k) * px;
        float z2 = u2.y < 1.0 ? viewZ(u2) : cFar;
        float fg = z2 < cFar * 0.98 ? smoothstep(fogNear, fogFar, z2) : 0.0;
        s1 += fg; s2 += step(z2, cFar * 0.98);
      }
      shade = smoothstep(0.04, 0.20, s1 / max(s2, 3.0)) * smoothstep(0.22, 0.72, s2 / 12.0);
    }
    gl_FragColor = vec4(shade, mix(ray, lampK, nightK()), e, leaf * (1.0 - sky) * (1.0 - flat_));
  }`;

const FINAL = `
  uniform sampler2D tSilk;
  const vec3 GOLD_L = vec3(0.97, 0.84, 0.50), GOLD_D = vec3(0.70, 0.50, 0.20);
  const vec3 AZ_D = vec3(0.055, 0.145, 0.315), AZ = vec3(0.115, 0.325, 0.565), AZ_L = vec3(0.40, 0.60, 0.695);
  const vec3 MA_D = vec3(0.075, 0.27, 0.30), MA = vec3(0.145, 0.475, 0.405), MA_L = vec3(0.43, 0.665, 0.50), MA_H = vec3(0.70, 0.80, 0.60);
  const vec3 OCHRE = vec3(0.66, 0.42, 0.24), CLAM = vec3(0.955, 0.915, 0.825), CINN = vec3(0.79, 0.235, 0.155);

  vec3 ramp(vec3 d, vec3 m, vec3 l, vec3 h, float t){
    return mix(mix(mix(d, m, smoothstep(0.0, 0.36, t)), l, smoothstep(0.30, 0.68, t)), h, smoothstep(0.68, 1.0, t));
  }

  // 颜料：按底色的色相挑一套「暗、中、亮、最亮」四色和受光的起止，成画时按受光取（点叶再取一次，不用重挑）
  struct Pig { vec3 d; vec3 m; vec3 l; vec3 h; vec2 r; };
  void lay(inout Pig k, vec3 d, vec3 m, vec3 l, vec3 h, vec2 r, float w){
    k.d = mix(k.d, d, w); k.m = mix(k.m, m, w); k.l = mix(k.l, l, w); k.h = mix(k.h, h, w); k.r = mix(k.r, r, w);
  }
  vec3 tone(Pig k, float v, float dt){ return ramp(k.d, k.m, k.l, k.h, clamp((v - k.r.x) / (k.r.y - k.r.x) + dt, 0.0, 1.0)); }
  // c 底色，az 石青的量（大块噪声、高度），leaf 树叶，gnd 地面，up 朝上的面，petal_ 白花，nk 夜，hi 比人高
  Pig mineral(vec3 c, float az, float leaf, float gnd, float up, float petal_, float nk, float hi){
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), df = mx - mn;
    float sat = df / max(mx, 1e-3), h = 0.0;
    if (df > 1e-4){
      if (mx == c.r) h = mod((c.g - c.b) / df, 6.0);
      else if (mx == c.g) h = (c.b - c.r) / df + 2.0;
      else h = (c.r - c.g) / df + 4.0;
    }
    // 有颜色的：朱砂、赭石 → 雌黄 → 石绿 → 石青 → 胭脂 → 朱砂。淡淡发红的（树干、石头）归赭石
    float redK = smoothstep(0.38, 0.6, sat) * smoothstep(mix(0.16, 0.03, nk), mix(0.32, 0.09, nk), mx) * max(1.0 - smoothstep(0.20, 0.43, h), smoothstep(5.5, 5.85, h)) * (1.0 - leaf * smoothstep(0.7, 0.85, sat));
    redK *= 1.0 - 0.85 * duskK() * (1.0 - hi) * smoothstep(0.30, 0.38, mx) * (1.0 - smoothstep(0.56, 0.70, sat));      // 黄昏的脸不是朱砂
    // 受光洗淡了的朱漆、红瓦也还是朱砂（树干色相偏黄也暗，脸更淡更亮、也不会比人还高）
    redK = max(redK, smoothstep(0.24, 0.34, sat) * (h < 3.0 ? 1.0 - smoothstep(0.355, 0.40, h) : smoothstep(5.85, 5.95, h)) * smoothstep(0.34, 0.39, mx) * (1.0 - smoothstep(mix(0.43, 0.70, hi), mix(0.49, 0.80, hi), mx) * (1.0 - smoothstep(0.40, 0.47, sat))) * (1.0 - gnd) * (1.0 - leaf) * (1.0 - nk) * (1.0 - duskK()));
    Pig k = Pig(vec3(0.155, 0.11, 0.115), vec3(0.38, 0.225, 0.145), OCHRE, vec3(0.86, 0.70, 0.48), vec2(0.07, 0.60));
    float yk = max(smoothstep(0.68, 0.9, h), leaf * smoothstep(0.4, 0.6, h)), ol = leaf * (1.0 - smoothstep(0.62, 0.84, h));
    if (yk > 0.004) lay(k, mix(vec3(0.10, 0.20, 0.31), vec3(0.13, 0.17, 0.27), ol), mix(vec3(0.50, 0.38, 0.15), vec3(0.52, 0.27, 0.13), ol),
      mix(vec3(0.89, 0.645, 0.135), vec3(0.83, 0.48, 0.16), ol), mix(vec3(0.985, 0.85, 0.36), vec3(0.95, 0.74, 0.36), ol), vec2(0.20, 0.80), yk);
    float gk = smoothstep(1.08, 1.42, h), bk = smoothstep(2.55, 3.1, h) * (1.0 - leaf);
    if (gk > 0.004) lay(k, AZ_D, mix(MA_D, AZ, 0.15 + 0.75 * az), mix(MA, mix(AZ, AZ_L, 0.2), az * 0.8), mix(mix(MA_L, AZ_L, az * 0.75), MA_H, 0.4), vec2(0.06, 0.55), gk);
    // 蓝的：天映在水里、玻璃上
    if (bk > 0.004) lay(k, AZ_D, AZ, AZ_L, vec3(0.80, 0.84, 0.76), vec2(0.13, 0.81), bk);
    float pk = smoothstep(4.3, 4.8, h), pf = max(leaf, smoothstep(0.4, 0.55, mx));   // 暗的紫灰是背光的树干，归赭石
    if (pk > 0.004) lay(k, mix(vec3(0.155, 0.11, 0.115), vec3(0.27, 0.24, 0.42), pf), mix(vec3(0.38, 0.225, 0.145), vec3(0.74, 0.40, 0.46), pf),
      mix(OCHRE, vec3(0.94, 0.69, 0.66), pf), mix(vec3(0.86, 0.70, 0.48), vec3(0.975, 0.90, 0.84), pf), mix(vec2(0.07, 0.60), vec2(0.22, 0.92), pf), pk);
    if (redK > 0.004) lay(k, vec3(0.25, 0.07, 0.075), vec3(0.58, 0.15, 0.11), CINN, vec3(0.93, 0.56, 0.40), vec2(0.07, 0.60), redK);
    // 没什么颜色的：蛤粉、赭石铺地，暗面石青。暗处的颜色不可靠（暗档偏蓝），门槛放高；路面的一点暖色是光，不是红砖；蓝的只算半份
    float chroma = smoothstep(0.10, 0.30, sat) * smoothstep(0.03, 0.14, mx);
    chroma *= 1.0 - 0.85 * up * (1.0 - smoothstep(0.42, 0.7, sat)) * (1.0 - smoothstep(0.9, 1.2, h));
    chroma *= 1.0 - 0.45 * smoothstep(2.6, 3.0, h) * (1.0 - smoothstep(4.2, 4.5, h));
    float nt = 1.0 - chroma;
    if (nt > 0.004) lay(k, mix(AZ_D, mix(vec3(0.185, 0.195, 0.215), vec3(0.10, 0.225, 0.225), az), gnd), mix(mix(vec3(0.27, 0.40, 0.49), AZ, az * 0.5), mix(vec3(0.585, 0.44, 0.285), vec3(0.40, 0.515, 0.415), az), gnd),
      mix(mix(vec3(0.72, 0.665, 0.545), AZ_L, az * 0.5), mix(vec3(0.815, 0.65, 0.43), vec3(0.67, 0.72, 0.55), az * 0.8), gnd), CLAM, mix(vec2(0.14, 0.84), vec2(0.14, 0.70), gnd), nt);
    // 白玉兰：暗面胭脂，亮面蛤粉
    float w1 = petal_ * (1.0 - smoothstep(0.3, 0.45, sat)), w2 = smoothstep(0.25, 0.5, leaf) * (1.0 - smoothstep(0.22, 0.34, sat)) * smoothstep(mix(0.4, 0.1, nk), mix(0.6, 0.2, nk), mn);
    if (w1 > 0.004) lay(k, vec3(0.37, 0.365, 0.46), vec3(0.75, 0.645, 0.605), vec3(0.91, 0.825, 0.755), CLAM, vec2(0.10, 0.80), w1);
    if (w2 > 0.004) lay(k, vec3(0.27, 0.24, 0.42), vec3(0.74, 0.40, 0.46), vec3(0.94, 0.69, 0.66), vec3(0.975, 0.90, 0.84), vec2(0.22, 0.92), w2);
    return k;
  }

  // 泥金：颗粒闪亮，g 是颗粒噪声（0–1），k 是亮度
  vec3 gold(float g, float k){ return mix(GOLD_D, GOLD_L, clamp(k + (g - 0.5) * 0.9, 0.0, 1.0)); }

  // 一重远山：返回 x 山在不在，y 离山头多深（0 山头 – 1 山脚），z 离山头多少 CSS 像素，w 这座山的随机数。fold 给皴
  // 圆周分 N 格，一格一座峰，看最近的两格，越靠前（脚越低的）越在上面
  vec4 peaks(float az, float el, float N, float H, float seed, float r1, out vec2 fold){
    float u = az * N, c0 = floor(u - 0.5);
    vec4 o = vec4(0.0); fold = vec2(0.0); float foot = 9.0; vec3 w = vec3(0.0);
    for (int i = 0; i < 2; i++){
      float c = c0 + float(i), cm = mod(c, N);
      vec2 h = hash22(vec2(cm, seed)), h2 = hash22(vec2(cm + 31.0, seed + 7.0));
      float wd = mix(0.5, 0.8, h.y), x = (u - c - 0.5 - (h.x - 0.5) * 0.4) / wd;   // ±1 到山脚
      float ft = h2.y * 0.5 + h.x;
      // 主峰居中偏一边，肩上再起一个小峰
      float sx = x - (h2.y - 0.5) * 0.4, ax = abs(sx);
      float pr = max(1.0 - pow(ax, 1.2), 0.62 - 1.5 * pow(abs(sx - 0.42 * sign(h.x - 0.5)), 1.3));
      // 整圈有高有低，一段一段的
      float hh = H * mix(0.5, 1.15, h2.x) * (0.45 + 0.75 * vnoise(vec2(cm * 0.37 + seed * 3.0, seed)));
      if (ft >= foot || hh * (pr + 0.15) < el) continue;
      pr -= (vnoise(vec2(u * 6.0 + seed, cm)) - 0.5) * 0.20 + (vnoise(vec2(u * 19.0 + seed, cm)) - 0.5) * 0.07;
      float d = hh * pr - el;
      if (d > 0.0 && pr > 0.0){
        foot = ft; w = vec3(sx, hh, cm);
        float sl = hh * 1.3 / wd * N * 0.159;                             // 山坡的陡度，金线按垂直于山坡的距离算粗细
        o = vec4(1.0, clamp(d / max(hh, 1e-4), 0.0, 1.0), d / r1 * inversesqrt(1.0 + sl * sl), h.x * 0.6 + h2.x * 0.4);
      }
    }
    if (o.x > 0.5){
      // 皴：从山头往下散开的沟，左亮右暗
      float ang = w.x / (0.25 + (1.0 - el / max(w.y, 1e-4)) * 0.9), y = el / H;
      float f1 = vnoise(vec2(ang * 7.0 + w.z * 5.0, y * 2.2 + seed)), f2 = vnoise(vec2(ang * 19.0 + w.z * 3.0, y * 5.0));
      fold = vec2(f1 * 0.6 + f2 * 0.4 - 0.5 - clamp(w.x, -0.6, 0.6) * 0.35,
        max((1.0 - smoothstep(0.02, 0.10, abs(f1 - 0.5))) * 0.8, 1.0 - smoothstep(0.02, 0.12, abs(f2 - 0.45))) * smoothstep(0.35, 0.6, vnoise(vec2(ang * 4.0 + w.z, y * 9.0))));
    }
    return o;
  }

  // 如意云头：上沿五个圆头叠成弧背，心里卷一个涡，下沿虚。q 单位是云的大小，x 大约 ±1.5，y 0 是云脚。返回 x 云身，y 金线
  vec2 ruyi(vec2 p, float pp, float rnd){
    if (abs(p.x) > 1.6 || p.y < -0.45 || p.y > 1.0) return vec2(0.0);
    float d = 9.0, ln = 0.0, md = (rnd - 0.5) * 0.7; vec2 bc = vec2(0.0); float br = 0.0;
    for (int j = 0; j < 5; j++){
      float t = (float(j) - 2.0) / 2.0, en = max(0.0, 1.0 - pow(abs(t - md * (1.0 - abs(t))), 1.6)), w = fract(rnd * 13.0 + float(j) * 0.618);
      float rr = (0.17 + 0.33 * en) * (0.82 + 0.3 * w);
      vec2 cc = vec2(t * 0.96 + (w - 0.5) * 0.10, rr * mix(0.0, 0.62, en) * (0.8 + 0.4 * w));
      d = min(d, length(p - cc) - rr);
      if (rr > br){ br = rr; bc = cc; }
    }
    float lw = 1.0 + 0.5 * smoothstep(0.02, 0.004, pp);
    float lj = clamp(floor((-d - 0.012) / 0.062 + 0.5), 0.0, 3.0);
    ln = (1.0 - smoothstep(0.45 * lw, 1.25 * lw, abs(d + 0.012 + lj * 0.062) / pp)) * (1.0 - 0.21 * lj);
    // 卷芯
    vec2 sp = p - bc; float q = length(sp), th = atan(sp.y, sp.x * (md > 0.0 ? 1.0 : -1.0));
    float u = q / br - 0.10 - fract(th / 6.2831853 + 0.31) * 0.27;
    float inr = 1.0 - smoothstep(0.36, 0.44, q / br);
    ln = max(ln * (1.0 - inr), (1.0 - smoothstep(0.45 * lw, 1.25 * lw, abs(u) * br / pp)) * inr * 0.9);
    float fade = smoothstep(-0.40, 0.02, p.y);
    ln *= smoothstep(-0.16, 0.06, p.y) * (1.0 - smoothstep(0.026, 0.07, pp));
    return vec2((1.0 - smoothstep(-pp, pp, d)) * fade, ln);
  }

  // 天上：一格一朵
  vec2 cloud(vec2 q, float pxq, float nCell, float seed){
    float c = floor(q.x - 0.5); vec2 o = vec2(0.0);      // 一朵最宽一格，只看左右最近的两格
    for (int i = 0; i < 2; i++){
      vec2 h = hash22(vec2(mod(c + float(i), nCell) + seed, seed * 3.0));
      float S = mix(0.24, 0.38, h.y);
      if (h.x >= 0.2) o = max(o, ruyi((q - vec2(c + float(i) + 0.5 + (h.y - 0.5) * 0.4, 0.5 + (h.x - 0.68) * 0.9)) / S, pxq / S, fract(h.y * 7.0 + h.x * 3.0)));
    }
    return o;
  }

  // 点叶：同水墨，世界里的立方格，每格一笔。返回 x 盖住多少，y 这一笔的深浅（-0.5..0.5）
  vec2 dabs(vec3 P, float m, float S, float sc, float n2, float grp, vec2 px){
    vec2 o = vec2(0.0); float best = -1.0;
    S *= 0.84;
    vec3 g = P / S, b = floor(g - 0.5);
    for (int k = 0; k < 8; k++){
      vec3 c = b + vec3(mod(float(k), 2.0), mod(floor(float(k) * 0.5), 2.0), floor(float(k) * 0.25));
      vec3 h = fract(c * vec3(0.1031, 0.1030, 0.0973) + 0.17);
      h += dot(h, h.yzx + 33.33);
      vec4 r = fract(vec4(h.x + h.y, h.y + h.z, h.z + h.x, h.x + h.z * 1.7) * h.zxyy);
      vec3 dv = (c + 0.08 + r.xyz * 0.84 - g) * S;
      vec2 off = vec2(dot(dv, camWorld[0].xyz), dot(dv, camWorld[1].xyz));
      if (r.z < best || r.z * 0.9 > grp + 0.55 || dot(off, off) > S * S * 0.55) continue;
      float dz = dot(dv, camWorld[2].xyz);
      float rr = S * mix(0.46, 0.70, r.w) * mix(0.8, 1.1, grp) * sc;
      float a = (r.x - 0.5) * 2.2, ca = cos(a), sa = sin(a);
      vec2 e = vec2(ca * off.x - sa * off.y, sa * off.x + ca * off.y);
      float mm = length(vec3(e.x, e.y * 1.55, dz * 0.36)) / rr + n2 * 0.5;
      if (mm >= 1.0) continue;
      float s = texture2D(tPrev, vUv + off / m * px).a;
      float dab = (1.0 - smoothstep(0.72, 1.0, mm)) * smoothstep(0.35, 0.65, s);
      if (dab < 0.02) continue;
      best = r.z; o = vec2(dab, r.y - 0.5);
    }
    return o;
  }

  void main(){
    vec2 p = gl_FragCoord.xy / dpr, px = texel * dpr, sz = res / dpr;
    float ks = clamp(min(sz.x, sz.y) / 760.0, 0.6, 1.0);
    vec4 wet = texture2D(tPrev, vUv);
    vec4 silk = texture2D(tSilk, p / 512.0);
    float stain = texture2D(tSilk, p / 2300.0 + 0.3).b * 0.65 + silk.b * 0.35 - 0.5;   // 陈年的大块斑
    float nk = nightK(), dk = duskK(), rn = rainK();

    /* ---- 定位（同水墨） ---- */
    float r1 = pxRad(sz.y), ov = ovK();
    vec3 vd = viewDir(vUv);
    vec3 ray = mat3(camWorld) * (vd / -vd.z);
    vec3 dir = normalize(ray), dq = dirQ(dir, r1);
    float zc = viewZ(vUv), sky = step(cFar * 0.98, zc);
    vec3 P = mix(CAM + ray * zc, dir * 250.0, sky);
    float m = r1 * mix(zc, 250.0, sky);
    vec3 gn = abs(cross(dFdx(P), dFdy(P)));
    gn /= max(length(gn), 1e-9);
    float up = smoothstep(0.72, 0.92, gn.y) * (1.0 - sky);
    float gnd = up * (1.0 - smoothstep(0.6, 1.2, P.y));
    float mg = m * mix(1.0, 1.0 / clamp(sqrt(abs(dir.y)), 0.35, 1.0), gnd);

    float na = 0.5, nb = 0.5, nc = 0.5, gr = silk.g;
    if (sky < 0.5 || dir.y < 0.32){
      nb = wn(P + 51.0, mg, 48.0); nc = wn(P + 11.0, mg, 17.0);
      // 颜料颗粒：细的跟着物体走，绢的经纬留在屏幕上
      gr = wn(P + 23.0, mg, 4.0) * 0.75 + silk.g * 0.25;
    }
    if (sky < 0.5) na = vnoise(pa(P) * 0.10 + 4.0);   // 十米一块，世界里固定大小
    float leaf = wet.a;
    float still_ = max(max(gnd, max(leaf, sky)), smoothstep(10.0, 22.0, zc));   // 近处会动的东西（人、车）图案收起来
    float n1 = (na * 0.6 + nb * 0.4 - 0.5) * mix(0.35, 1.0, still_);
    float grain = mix(silk.g, gr, mix(0.35, 0.75, still_)) - 0.5;

    /* ---- 绢 ---- */
    float hz = exp(-max(dir.y, 0.0) * 5.0);                       // 靠近地平线
    vec3 base = mix(mix(vec3(0.805, 0.715, 0.535), vec3(0.815, 0.605, 0.345), dk), vec3(0.052, 0.088, 0.185), nk);
    base = mix(base, mix(mix(vec3(0.785, 0.715, 0.555), vec3(0.765, 0.605, 0.405), dk), vec3(0.032, 0.052, 0.125), nk), sky * smoothstep(0.08, 0.6, dir.y));
    base = mix(base, mix(mix(vec3(0.885, 0.805, 0.63), vec3(0.93, 0.70, 0.40), dk), vec3(0.088, 0.145, 0.275), nk), hz * 0.75 * sky);
    vec3 ground_ = base;
    vec3 silkC = base * (1.0 + (silk.r - 0.5) * mix(0.22, 0.36, nk) + stain * mix(0.17, 0.32, nk));

    /* ---- 颜色 ---- */
    vec2 wv = vec2(vnoise(pa(dq) * 0.04), vnoise(pb(dq) * 0.04 + 31.7)) - 0.5;
    vec2 cuv = vUv + wv * 4.0 * px;
    vec3 cs = texture2D(tToon, cuv).rgb;
    float l00 = luma(cs);
    vec3 col;
    float fz = farFade(zc), lineA = 0.0;

    if (sky > 0.5){
      col = silkC;
      float az = atan(dir.z, dir.x) / 6.2831853 + 0.5, el = asin(clamp(dir.y, -1.0, 1.0));
      float L = luma(cs);
      // 日、月：底色里有一个圆盘。黄昏朱砂，白天淡金，夜里泥金
      float disc = smoothstep(0.965, 0.995, cs.r) * smoothstep(0.93, 0.97, cs.g) * smoothstep(-0.05, 0.05, dir.y);
      // 云：两层，疏疏几朵
      float ce = el * 57.2958;
      vec2 cA = vec2(0.0), cB = cA;
      if (el > 0.02 && el < 0.8){
      cA = cloud(vec2(az * 17.0, (ce - 12.0) / 14.0), r1 * 57.2958 / 14.0, 17.0, 3.0);
      cB = cloud(vec2(az * 23.0 + 0.4, (ce - 26.0) / 11.0), r1 * 57.2958 / 11.0, 23.0, 8.0);
      }
      vec2 cl = max(cA, cB) * smoothstep(0.02, 0.09, el) * (1.0 - smoothstep(0.55, 0.8, el)) * (1.0 - 0.75 * rn);
      col = mix(col, mix(mix(vec3(0.93, 0.87, 0.74), vec3(0.97, 0.80, 0.56), dk), vec3(0.085, 0.135, 0.255), nk), cl.x * 0.6);
      disc *= 1.0 - wet.r * (1.0 - ov) * smoothstep(0.35, 0.0, dir.y);
      col = mix(col, mix(CINN, gold(silk.g, 0.8), max(nk, 1.0 - smoothstep(0.0, 0.2, night) )), disc * 0.92 * (1.0 - cl.x * 0.7));
      col = mix(col, gold(gr, mix(0.15, 0.62, nk)), cl.y * mix(0.8, 0.6, nk));
      // 星：底色里比天亮的小点
      col = mix(col, gold(0.5, 0.9), nk * smoothstep(0.30, 0.55, L) * (1.0 - disc));
      // 远山三重：远的淡、高，近的浓、低。山脚三四度以内化进绢里；夹在雾里的楼和树中间的，淡成石青的影子
      if (el > -0.02 && el < 0.32){
        float enc = wet.r * (1.0 - ov);
        // 树叶缝里一两个像素的天不画山
        float hole = step(viewZ(vUv + vec2(2.0, 1.0) * px), cFar * 0.98) + step(viewZ(vUv - vec2(2.0, 1.0) * px), cFar * 0.98)
          + step(viewZ(vUv + vec2(-1.5, 2.0) * px), cFar * 0.98);
        float keep = (1.0 - smoothstep(1.4, 2.8, hole)) * smoothstep(0.012, 0.075, el + (nb - 0.5) * 0.02);
        vec3 col0 = col;
        for (int i = 0; i < 3; i++){
          float fi = float(i); vec2 fo = vec2(0.0);
          if (el > (i == 0 ? 0.28 : i == 1 ? 0.19 : 0.11)) continue;
          float ew = el + (vnoise(pa(dq) * 0.05 + fi * 9.0) - 0.5) * 3.0 * r1;
          vec4 k = peaks(az, ew, i == 0 ? 21.0 : i == 1 ? 30.0 : 47.0, i == 0 ? 0.20 : i == 1 ? 0.135 : 0.078, fi * 3.0 + 1.0, r1, fo); float fold = fo.x;
          if (k.x < 0.5) continue;
          float t = k.y + fold * 0.30 + (nb - 0.5) * 0.10 + (nc - 0.5) * 0.10;
          // 头青、腰绿、脚赭，再往下化进绢里
          float far_ = 1.0 - fi * 0.36;                           // 1 最远
          vec3 a1 = mix(AZ_D * 1.25, mix(AZ, AZ_L, 0.25), smoothstep(-0.12, 0.16, fold + 0.06));
          vec3 a2 = mix(MA_D * 1.2, mix(MA, MA_L, 0.35), smoothstep(-0.14, 0.16, fold));
          vec3 mc = mix(a1, a2, smoothstep(mix(0.06, 0.34, k.w), mix(0.2, 0.48, k.w), t));
          mc = mix(mc, mix(OCHRE, base, 0.35), smoothstep(0.48, 0.74, t));
          mc *= 1.0 - 0.42 * fo.y * (1.0 - smoothstep(0.3, 0.75, k.y)) * (1.0 - 0.5 * far_);
          vec3 nc_ = mix(mix(vec3(0.02, 0.042, 0.115), vec3(0.05, 0.115, 0.22), smoothstep(-0.2, 0.3, fold)), base, 0.25 * far_);
          mc = mix(mix(mc, mc * vec3(0.92, 0.76, 0.62) + vec3(0.05, 0.015, 0.0), dk * 0.55), nc_, nk);
          mc = mix(mc, mix(MA_D, AZ_D, k.w) * 0.8, smoothstep(0.60, 0.68, nc) * exp(-k.z / 26.0) * 0.75 * (1.0 - nk) * (1.0 - far_ * 0.6));   // 苔点
          mc *= 1.0 + grain * 0.5;
          float cov = (1.0 - smoothstep(0.42, 0.98, t)) * mix(0.95, 0.5, far_ * mix(1.0, 0.75, nk));
          cov *= (1.0 - 0.7 * rn) * smoothstep(-0.02, 0.012, el) * (1.0 - 0.10 * silk.a);
          col = mix(col, mc, clamp(cov, 0.0, 1.0));
          // 山头：里面一道墨青，外面一道泥金
          float rim = 1.0 - smoothstep(0.7, 1.7, abs(k.z - 0.9)), rim2 = 1.0 - smoothstep(0.5, 2.6, abs(k.z - 3.2));
          col = mix(col, gold(gr, mix(0.5, 0.75, max(nk, dk))), rim * mix(0.9, 0.5, far_) * (1.0 - 0.6 * rn));
          col = mix(col, mix(AZ_D, vec3(0.02, 0.035, 0.09), nk), rim2 * 0.35 * (1.0 - far_ * 0.6));
        }
        // 褪：先往淡石青里压，再往绢里化
        vec3 pale = mix(col0, mix(mix(AZ_L, vec3(0.80, 0.56, 0.36), dk), vec3(0.06, 0.12, 0.22), nk), 0.30 + 0.25 * (1.0 - smoothstep(0.25, 0.7, luma(col))));
        col = mix(col0, mix(col, mix(pale, col, 0.30), enc), keep * mix(1.0, smoothstep(0.02, 0.09, el), enc * 0.6));
        col = mix(col, mix(base, mix(AZ_L, vec3(0.93, 0.68, 0.42), dk), 0.42) * (1.0 + (nb - 0.5) * 0.10), enc * 0.62 * (1.0 - nk) * (1.0 - smoothstep(0.05, 0.16, el)));
      }
      // 全景：箱庭四周是云海。地面那个高度上一圈圈如意云头，只勾金线，越远越淡
      if (ov > 0.01 && dir.y < -0.05){
        vec3 G = CAM - dir * ((CAM.y + 2.4) / dir.y);
        float mm = r1 * length(G - CAM);
        float gf = exp(-0.7 * pow(length(G.xz - focusC()) / (camH() * 2.2 + 25.0), 2.0));
        // 一格一朵，朝着镜头立起来：x 往右，y 往上（地面上往远处走，按视线压扁）。前面的压后面的
        vec2 R2 = normalize(camWorld[0].xz), F2 = vec2(R2.y, -R2.x);
        if (dot(F2, dir.xz) < 0.0) F2 = -F2;
        float C = 15.0; vec2 q = G.xz / C, q0 = floor(q), cb = vec2(0.0); float best = 1e9, pp = mm / C;
        for (int j = 0; j < 9; j++){
          vec2 c = q0 + vec2(mod(float(j), 3.0), floor(float(j) / 3.0)) - 1.0, h = hash22(c + 7.0);
          float grp = vnoise(c * 0.37 + 3.0) + (h.x - 0.5) * 0.35;                 // 成组成片
          if (grp < 0.36) continue;
          float S = mix(0.34, 0.62, smoothstep(0.36, 0.75, grp)) * mix(0.8, 1.15, h.y);
          vec2 d = q - c - 0.5 - (h - 0.5) * 0.55;
          vec2 e = vec2(dot(d, R2), dot(d, F2) * -dir.y / length(dir)) / S;
          float od = dot(c + 0.5 + (h - 0.5) * 0.55, F2);
          if (od > best) continue;
          vec2 cl_ = ruyi(e, pp / S, fract(h.x * 7.3 + h.y * 3.1));
          if (cl_.x > 0.02){ if (cl_.x > 0.5) best = od; cb = mix(cb, cl_, step(0.5, cl_.x) + (1.0 - step(0.5, cl_.x)) * step(cb.x, cl_.x)); }
        }
        if (cb.x > 0.0 || cb.y > 0.0){
          float k = gf * ov * (1.0 - 0.6 * rn) * smoothstep(-0.05, -0.2, dir.y);
          col = mix(col, mix(mix(vec3(0.945, 0.895, 0.78), vec3(0.97, 0.80, 0.54), dk), vec3(0.075, 0.125, 0.245), nk) * (1.0 + grain * 0.10), cb.x * 0.85 * k);
          col = mix(col, gold(gr, mix(0.16, 0.6, nk)), cb.y * mix(0.85, 0.6, nk) * k);
        }
      }
    } else {
      /* ---- 点叶（先算好，免得后面一堆颜料跟着占寄存器） ---- */
      vec2 dsv = vec2(0.0);
      float dabK = leaf * (1.0 - smoothstep(0.10, 0.28, smoothstep(fogNear, fogFar, zc) * (1.0 - 0.7 * ov)));      // 雾里的远树不点叶
      if (dabK > 0.1){
        float grp = smoothstep(-0.16, 0.14, (nb - 0.5) * 0.65 + (nc - 0.5) * 0.4);
        float l = log2(m * 11.0), k = floor(l + 0.5), f = l - k;
        float t = smoothstep(0.40, 0.5, abs(f)) * 0.5;
        vec2 ds = dabs(P, m, exp2(k), 1.0 - t * 0.6, nc - 0.5, grp, px) * vec2(1.0 - t * 0.4, 1.0);
        if (t > 0.01){ vec2 d2 = dabs(P, m, exp2(k + sign(f)), t * 1.4, nc - 0.5, grp, px) * vec2(smoothstep(0.0, 0.35, t), 1.0); if (d2.x > ds.x) ds = d2; }
        dsv = ds * vec2(smoothstep(0.1, 0.45, dabK), 1.0);
      }

      vec3 hue = cs;
      if (zc > fogNear){ hue = dehue(cs, zc); cs = defog(cs, zc); }
      // 黄昏满屏橙光、夜里满屏蓝光，认颜料前先把光的颜色除掉
      float rayG = 0.0;
      if (dk > 0.01){
        rayG = max(wet.g - 0.015, 0.0) * dk * (1.0 - 0.8 * gnd) * (1.0 - leaf) * smoothstep(0.0, 0.08, cs.r - cs.b) * mix(1.0, 0.3, smoothstep(8.0, 20.0, zc));
        vec3 q = 1.0 - (1.0 - cs * cs) / (1.0 - min(rayG, 0.45) * vec3(1.0, 0.47, 0.16));
        q.b = min(q.b, max(q.r, cs.b * cs.b - cs.r * cs.r + q.r));      // 减过头会发青，暖的减完还是暖的
        cs = mix(cs, sqrt(max(q, 0.0)), 0.95);
      }
      float unray = luma(cs) / max(l00, 1e-3);
      // 颜料按还得干净的颜色认，亮度还按雾里的
      hue *= luma(cs) / max(luma(hue), 1e-2);
      cs = mix(cs, hue, smoothstep(0.05, 0.3, smoothstep(fogNear, fogFar, zc)) * (1.0 - nk));
      cs.b = mix(cs.b, min(cs.b, cs.r), dk * smoothstep(0.2, 0.5, smoothstep(fogNear, fogFar, zc)) * (1.0 - ov));
      vec3 raw = cs;
      float lit = smoothstep(0.14, 0.46, luma(cs));
      vec3 wb = cs / mix(mix(vec3(0.94, 0.98, 1.18), vec3(1.0), lit), mix(vec3(1.06, 0.86, 1.40), vec3(1.20, 0.92, 0.80), lit), dk);
      wb = mix(wb, cs / mix(vec3(1.0), vec3(1.04, 0.95, 0.90), dk), leaf * lit * (1.0 - nk));   // 黄叶本来就暖，少除一点，不然发绿
      wb = mix(wb, cs / vec3(0.80, 0.90, 1.22), nk);
      float v = mix(wet.r * unray, luma(cs), 0.35);
      // 黄昏中景、远景的主体（亭子）逆光里洗成一片浅橙，压下来当朱砂赭石画，不褪色
      float back = dk * smoothstep(8.0, 20.0, zc) * smoothstep(0.08, 0.28, raw.r - raw.b) * smoothstep(0.30, 0.48, 1.0 - raw.b / max(raw.r, 1e-3)) * (1.0 - gnd) * (1.0 - ov);
      v *= 1.0 - back * mix(0.5, 0.15, smoothstep(0.12, 0.45, leaf));
      if (nk > 0.0) v = mix(v, pow(clamp(v, 0.0, 1.0), 0.55), nk);
      // 石青的量：大块地换（一棵青、一棵绿），高处、远处的楼多些
      float azk = smoothstep(0.46, 0.64, na * 0.82 + nb * 0.18);
      float wallH = smoothstep(2.0, 20.0, P.y) * smoothstep(16.0, 60.0, zc) * (1.0 - up);
      float azm = max(azk * 0.85, wallH * (1.0 - leaf));
      azm = mix(azm, smoothstep(0.44, 0.66, vnoise(pa(P) * 0.16 + 21.0) * 0.7 + nb * 0.3) * 0.7 * (1.0 - ov), gnd * (1.0 - smoothstep(0.16, 0.28, 1.0 - min(wb.r, min(wb.g, wb.b)) / max(max(wb.r, max(wb.g, wb.b)), 1e-3))));      // 路面：赭石里分染一点石绿
      // 逆光里洗淡了的暖色，别认成石青
      azm *= 1.0 - dk * smoothstep(0.02, 0.15, raw.r - raw.b) * (1.0 - leaf);
      // 白花（不平不立的亮面，又不发蓝，发蓝的是雪）
      float petal_ = smoothstep(0.012, 0.05, gn.y) * (1.0 - smoothstep(0.92, 0.985, gn.y)) * (1.0 - smoothstep(0.0, 0.07, raw.b - raw.r))
        * smoothstep(0.32, 0.5, min(wb.r, min(wb.g, wb.b))) * (1.0 - nk) * smoothstep(1.5, 2.5, P.y) * mix(1.0, smoothstep(0.08, 0.3, wet.a), ov);   // 全景里楼的窗沿、屋檐也又亮又斜，只认粉花旁边的
      float dt = n1 * mix(0.16, 0.06, gnd) + (nc - 0.5) * 0.08 * still_;
      // 全景：楼的墙面窗线太碎，一块墙按周围平均的颜色归朱砂赭石（楼顶还是石青），暗面不归石青
      float wall = ov * (1.0 - leaf) * (1.0 - up) * (1.0 - nk) * (1.0 - smoothstep(0.15, 0.35, gn.y)) * smoothstep(0.3, 1.5, P.y) * (1.0 - smoothstep(0.35, 0.6, petal_)) * (1.0 - smoothstep(0.1, 0.3, wet.a));
      float pane = 0.0;
      if (wall > 0.02){
        vec3 av = cs; float aw = 1.0; vec4 zs = vec4(zc);
        for (int i = 0; i < 4; i++){
          vec2 u2 = cuv + (i == 0 ? vec2(5.0, 0.0) : i == 1 ? vec2(0.0, 5.0) : i == 2 ? vec2(-5.0, 0.0) : vec2(0.0, -5.0)) * px;
          float z2 = viewZ(u2), w2 = 1.0 - smoothstep(0.01, 0.03, abs(1.0 - z2 / zc));
          if (i == 0) zs.x = z2; else if (i == 1) zs.y = z2; else if (i == 2) zs.z = z2; else if (i == 3) zs.w = z2;
          av += defog(texture2D(tToon, u2).rgb, z2) * w2; aw += w2;
        }
        // 要是一面直立的平墙，不是树冠（雪压的树也没有叶子颜色）
        vec2 sag = abs(vec2(1.0 / zs.x + 1.0 / zs.z, 1.0 / zs.y + 1.0 / zs.w) * 0.5 - 1.0 / zc) * zc * zc;
        vec3 d5 = normalize(worldDir(cuv + vec2(5.0, 0.0) * px)), d6 = normalize(worldDir(cuv + vec2(0.0, 5.0) * px)), fw = -camWorld[2].xyz;
        vec3 wn_ = cross(d5 * (zs.x / dot(d5, fw)) - ray * zc, d6 * (zs.y / dot(d6, fw)) - ray * zc);
        wall *= (1.0 - smoothstep(0.35, 0.8, min(sag.x, sag.y))) * (1.0 - 0.8 * smoothstep(0.25, 0.5, abs(wn_.y) / max(length(wn_), 1e-6)) * step(max(sag.x, sag.y), 0.6));
        av /= aw;
        float al = luma(av), wk = smoothstep(0.08, 0.22, m) * smoothstep(1.5, 3.5, aw), avx = max(av.r, max(av.g, av.b));
        wall *= smoothstep(-0.10, 0.02, av.r - av.b) * (1.0 - smoothstep(0.02, 0.12, av.g - av.r));
        wall *= mix(1.0 - smoothstep(0.22, 0.34, (avx - min(av.r, min(av.g, av.b))) / max(avx, 1e-3)), 1.0, dk);
        float win = smoothstep(0.03, 0.14, al - luma(cs)) * wall * wk;
        v = mix(v, al, 0.75 * wk * wall);
        azm *= 1.0 - wall;
        pane = win;
      }
      Pig pk = mineral(wb, azm, leaf, gnd, up, petal_, nk, smoothstep(2.2, 2.8, P.y));
      if (wall > 0.02) lay(pk, vec3(0.27, 0.105, 0.09), mix(vec3(0.62, 0.27, 0.17), vec3(0.64, 0.21, 0.13), dk), mix(vec3(0.80, 0.55, 0.35), vec3(0.84, 0.40, 0.23), dk), mix(vec3(0.93, 0.83, 0.64), vec3(0.95, 0.72, 0.46), dk), mix(vec2(0.05, 1.0), vec2(0.04, 0.74), dk), wall * 0.85);
      vec3 pg = tone(pk, v, dt);
      pg = mix(pg, mix(mix(AZ_D, AZ, 0.55), AZ_L, smoothstep(0.35, 0.7, v) * 0.45), pane * 0.8 * (1.0 - nk));
      pg *= mix(vec3(1.0), vec3(1.18, 0.76, 0.60), back * (1.0 - smoothstep(0.12, 0.45, leaf)) * 0.75);

      if (dsv.x > 0.01) pg = mix(pg, tone(pk, v, dt + dsv.y * 0.42 + 0.06), dsv.x * 0.85);
      float dabT = dsv.x * dsv.y * 0.5;

      /* ---- 夜里：磁青底 ---- */
      if (nk > 0.0){
        float wx = max(wb.r, max(wb.g, wb.b)), ws = (wx - min(wb.r, min(wb.g, wb.b))) / max(wx, 1e-3);
        float ylw = smoothstep(0.44, 0.58, ws) * smoothstep(0.02, 0.10, wb.r - wb.b) * leaf * smoothstep(0.86, 1.0, wb.r / max(wb.g, 1e-3));
        float tt = clamp(smoothstep(0.10, 0.62, v) + dt * 1.2 + dabT, 0.0, 1.0);
        vec3 pn = pg * mix(mix(vec3(0.21, 0.31, 0.43), vec3(0.62, 0.30, 0.28), smoothstep(0.35, 0.6, (pg.r - pg.g) / max(pg.r, 1e-3)) * (1.0 - smoothstep(0.5, 0.62, pg.g / max(pg.r, 1e-3)))), vec3(0.17, 0.39, 0.40), leaf) + vec3(0.014, 0.022, 0.052);
        pn = mix(pn, mix(vec3(0.125, 0.115, 0.10), mix(vec3(0.56, 0.39, 0.13), vec3(0.93, 0.73, 0.31), smoothstep(0.45, 1.0, tt)), smoothstep(0.12, 0.55, tt)), ylw);
        pn = mix(pn, mix(vec3(0.11, 0.115, 0.215), vec3(0.70, 0.585, 0.585), smoothstep(0.1, 1.0, tt)), leaf * (1.0 - smoothstep(0.38, 0.52, ws)) * (1.0 - smoothstep(0.0, 0.08, wb.b - wb.r)));   // 白花：月下的蛤粉
        pg = mix(pg, pn, nk);
      }

      /* ---- 远：当远山画 ---- */
      float hgt = smoothstep(-1.0, 13.0, P.y);
      float warmF = smoothstep(0.03, 0.14, min(wb.r, wb.g) - wb.b) * smoothstep(0.86, 0.98, wb.r / max(wb.g, 1e-3)) * leaf;
      vec3 farC = mix(base, mix(mix(AZ_L, AZ, 0.3), MA_L, leaf * 0.7), 0.30 + 0.5 * hgt);
      // 认得出的颜色远了只变淡、不变灰：树是淡石绿淡石青，黄叶是淡雌黄，红的还是朱砂
      float wmx = max(wb.r, max(wb.g, wb.b)), wst = (wmx - min(wb.r, min(wb.g, wb.b))) / max(wmx, 1e-3);
      float redF = smoothstep(0.22, 0.42, wst) * smoothstep(1.25, 1.6, wb.r / max(wb.g, 1e-3)) * smoothstep(0.0, 0.08, wb.r - wb.b) * (1.0 - leaf) * (1.0 - up);
      farC = mix(farC, mix(base, mix(mix(MA, MA_L, 0.62), mix(AZ, AZ_L, 0.62), clamp(azk * 0.9, 0.0, 1.0)), 0.80), leaf * (1.0 - warmF) * 0.95 * (1.0 - dk * smoothstep(-0.03, 0.04, raw.r - raw.g)));
      farC = mix(farC, vec3(0.90, 0.74, 0.36), warmF * 0.7 * (1.0 - gnd)) * (0.86 + 0.24 * smoothstep(0.2, 0.9, v));
      farC = mix(farC, mix(base, CINN, 0.72), redF * 0.9);
      farC = mix(farC, mix(base, mix(vec3(0.72, 0.46, 0.32), vec3(0.74, 0.30, 0.18), dk), 0.62), wall * (1.0 - nk) * 0.8);
      farC = mix(farC, mix(base, vec3(0.045, 0.10, 0.20), 0.35 + 0.5 * hgt), nk);
      // 雾太厚认不出的：高处的当树，淡石绿里带点石青
      // 黄昏光束里的远处一片亮，画成淡金
      float blz = dk * (1.0 - ov) * smoothstep(0.52, 0.72, l00) * smoothstep(0.15, 0.5, smoothstep(fogNear, fogFar, zc)) * (1.0 - gnd);
      farC = mix(farC, vec3(0.93, 0.75, 0.43), blz * 0.75);
      float tr = mix(trust(zc), 1.0, nk);
      farC = mix(mix(base, mix(mix(MA, MA_L, 0.6), mix(AZ, AZ_L, 0.55), max(azk * 0.8, (1.0 - smoothstep(0.03, 0.15, gn.y)) * (1.0 - nk))), mix(0.28, 0.80, smoothstep(0.5, 2.5, P.y) * (1.0 - up))) * (0.9 + 0.16 * smoothstep(0.2, 0.9, v)), farC, tr);
      float mst = fz < 0.25 ? 0.0 : mist(dq, fz) * (1.0 - hgt * 0.6) * (1.0 - ov * 0.8);
      float fogA = smoothstep(fogNear, fogFar, zc) * (1.0 - ov * mix(0.72, 1.0, up)) * (1.0 - 0.45 * max(redF, leaf));
      fogA = max(fogA, blz * 0.5);   // 底色已经被雾洗白，认不出颜料的，直接换成远山的颜色
      pg = mix(pg, farC, max(max(smoothstep(0.0, 0.8, fz) * 0.92, smoothstep(0.12, 0.5, fogA) * 0.9), (1.0 - tr) * 0.9));
      // 全景里满塘荷叶缩成碎点：罩一层石绿石青，合成一池水
      float clut = smoothstep(0.1, 0.3, wet.b) * ov * (1.0 - smoothstep(0.8, 1.8, P.y));
      if (clut > 0.01){      // 周围得有绿叶子（雪地上的枯枝、灌木也碎）
        float lf_ = leaf;
        for (int i = 0; i < 3; i++){
          vec2 u2 = vUv + (i == 0 ? vec2(5.0, 2.0) : i == 1 ? vec2(-7.0, 5.0) : vec2(2.0, -9.0)) * px;
          vec3 q = dehue(texture2D(tToon, u2).rgb, zc);
          lf_ += texture2D(tPrev, u2).a + smoothstep(0.05, 0.14, q.g - q.r) * step(q.b, q.g * 1.02);
        }
        clut *= smoothstep(0.01, 0.16, lf_);
      }
      vec3 pond = mix(mix(mix(MA, MA_L, 0.42), mix(AZ, AZ_L, 0.45), smoothstep(0.42, 0.66, na * 0.6 + nb * 0.4)), vec3(0.06, 0.16, 0.24), nk);
      pg = mix(pg, pond * (0.82 + 0.5 * smoothstep(0.1, 0.7, v)), clut * 0.72 * (1.0 - 0.5 * smoothstep(0.1, 0.3, max(wb.r, wb.g) - wb.b)));

      // 全景：箱庭底座的侧面画成赭石坡脚，往下化进云里
      float side = ov * (1.0 - smoothstep(-0.9, -0.05, P.y)) * (1.0 - up);
      pg = mix(pg, mix(OCHRE, vec3(0.10, 0.13, 0.22), nk) * (0.85 + 0.3 * nc), side * 0.9);

      /* ---- 盖在绢上 ---- */
      float lum = luma(pg);
      float cov = 0.97 - 0.22 * gnd * smoothstep(0.25, 0.6, lum) * (1.0 - nk);
      cov -= smoothstep(0.60, 0.82, nb * 0.6 + nc * 0.4 + stain * 0.3) * 0.16 * still_;      // 斑驳
      cov -= (0.5 - silk.r) * 0.22 + silk.a * 0.10;                                            // 经纬、断纹处颜料薄
      cov *= (1.0 - mst) * (1.0 - side * smoothstep(-1.2, -2.6, P.y) * 0.8);
      // 颗粒：暗的石青里颗粒粗，亮处细
      pg *= 1.0 + grain * mix(0.55, 0.26, smoothstep(0.15, 0.6, lum)) * mix(1.0, 0.8, nk);
      pg *= 1.0 + (silk.r - 0.5) * 0.10;
      col = mix(silkC, pg, clamp(cov, 0.0, 1.0));

      /* ---- 灯：泥金 ---- */
      float ll = luma(cs);
      float lamp = nk * smoothstep(mix(0.24, 0.10, gnd), mix(0.5, 0.32, gnd), ll) * smoothstep(0.0, 0.10, cs.r - cs.b + 0.04 * smoothstep(0.5, 0.8, ll)) * (1.0 - leaf);
      float lk = clamp(smoothstep(0.12, mix(1.12, 0.66, gnd), ll) + n1 * 0.35 + (gr - 0.5) * 0.3, 0.0, 1.0);
      vec3 gc = mix(mix(vec3(0.36, 0.235, 0.085), vec3(0.79, 0.575, 0.23), smoothstep(0.0, 0.55, lk)), vec3(0.975, 0.87, 0.58), smoothstep(0.55, 1.0, lk));
      // 有颜色的招牌、灯箱留着本来的颜色
      gc = mix(gc, pow(cs, vec3(0.9)), smoothstep(0.55, 0.8, 1.0 - min(cs.r, min(cs.g, cs.b)) / max(ll, 0.05)) * (1.0 - smoothstep(0.9, 1.3, cs.g / max(cs.r, 1e-3))) * mix(0.35, 0.85, 1.0 - smoothstep(0.35, 0.6, cs.g / max(cs.r, 1e-3))));
      col = mix(col, gc, lamp * 0.95);
      lineA = 1.0;
    }
    // 灯晕：夜里模糊过的灯，洒在磁青底上的金
    float glow = nk * wet.g;
    col += vec3(0.62, 0.42, 0.15) * glow * glow * 0.9 * (0.75 + 0.5 * silk.g) * (1.0 - smoothstep(0.5, 0.9, luma(col)));

    /* ---- 线 ---- */
    if (wet.b > 0.01){
      vec2 luv = vUv + wv * 3.0 * px;
      float e = texture2D(tToon, luv).a * 0.30, g2 = 0.0;
      const vec2 sd = vec2(-0.6823, 0.7311);
      float lr = mix(1.15, 0.75, clamp(dpr - 1.0, 0.0, 1.0));   // 高分屏墨线本身就有两个像素宽，圈收小，线不发胖
      vec2 q1 = vec2(0.9664, 0.2571) * lr * px, q2 = vec2(0.2605, 0.9655) * lr * px, q3 = vec2(-0.7059, 0.7083) * lr * px;
      e += (texture2D(tToon, luv + q1).a + texture2D(tToon, luv - q1).a) * 0.1167;
      // 复勾：受光那侧（左上）再来一道金
      g2 = (texture2D(tToon, luv - sd * 2.4 * px + vec2(0.7, 0.5) * px).a + texture2D(tToon, luv - sd * 2.4 * px - vec2(0.7, 0.5) * px).a) * 0.5;
      if (e + g2 > 0.01){      // 附近没有墨线的地方到此为止
      e += (texture2D(tToon, luv + q2).a + texture2D(tToon, luv - q2).a + texture2D(tToon, luv + q3).a + texture2D(tToon, luv - q3).a) * 0.1167;
      float zl = min(viewZ(luv + px * 1.2), viewZ(luv - px * 1.2));
      float df = delineFog(min(zl, 300.0)), lf = farFade(min(zl, 300.0));
      e *= df; g2 *= df;
      float press = vnoise(pb(dq) * 0.014 + 7.0) * 0.65 + vnoise(pa(dq) * 0.05 + 19.0) * 0.35;
      float clutter = smoothstep(0.1, 0.32, wet.b);
      float thr = mix(0.42, 0.2, press) + 0.1 * clutter + 0.05 * nk + 0.12 * clamp(dpr - 1.0, 0.0, 1.0);
      float lfog = smoothstep(fogNear, fogFar, min(zl, 300.0)) * (1.0 - nk);
      float line = smoothstep(thr - 0.16, thr + 0.26, e * (1.0 - 0.35 * lfog));
      float gl = smoothstep(0.35, 0.7, g2) * (1.0 - line);
      if (line + gl > 0.01){
      float leafL = smoothstep(0.15, 0.5, max(leaf, max(texture2D(tPrev, vUv + px * vec2(3.0, 2.0)).a, texture2D(tPrev, vUv + px * vec2(-2.0, -3.0)).a)));
      // 墨青线；树叶上换成金
      vec3 gcol = gold(gr, mix(0.35 + 0.35 * dk + wet.g * dk * 2.0, 0.68, nk) + 0.5 * smoothstep(0.35, 0.8, l00) * (1.0 - nk));
      float inkA = line * (1.0 - leafL) * (1.0 - nk) * (1.0 - 0.75 * lf) * mix(0.9, 0.32, clutter) * (1.0 - 0.5 * clutter * smoothstep(8.0, 25.0, zc));
      col = mix(col, mix(vec3(0.075, 0.085, 0.12), mix(AZ_D, AZ, 0.45), smoothstep(0.05, 0.55, lfog)), inkA * 0.86 * (1.0 - 0.62 * smoothstep(0.1, 0.8, lfog)));
      float goldA = max(line * mix(leafL, 1.0, nk), gl * (1.0 - leafL) * 0.8 * (1.0 - clutter)) * (1.0 - 0.8 * lf) * mix(1.0, 0.65, clutter);
      // 夜里离灯近的线亮，远的暗下去
      goldA *= mix(1.0, mix(0.82, 1.0, smoothstep(0.0, 0.12, wet.g + 0.05 * press)), nk);
      col = mix(col, gcol, goldA * mix(0.62, 0.80, nk));
      }
      }
    }

    /* ---- 绢边：颜料磨掉一点，四边发暗 ---- */
    vec2 eb = min(p, sz - p);
    float ed = min(eb.x, eb.y);
    float vig = smoothstep(0.0, 90.0 * ks, ed + (stain * 40.0));
    col *= mix(0.80, 1.0, vig);
    col *= 1.0 - silk.a * 0.07;
    vec3 c0 = silkC * mix(0.82, 0.9, vig);
    float wear = smoothstep(0.0, 1.0, (ed - 2.0 - (vnoise(p * 0.035) * 7.0 + vnoise(p * 0.22 + 9.0) * 3.0) * ks) / (2.2 * ks));
    col = mix(c0, col, mix(0.08, 1.0, wear));

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }`;

export default {
  id: 'qinglv',
  label: '青绿',
  noClouds: true,
  passes: [
    { frag: COMMON + FIELD, scale: 0.5 },
    { frag: wideBlur('1.0', '0.0'), scale: 0.5 },
    { frag: wideBlur('0.0', '1.0'), scale: 0.5 },
    // 用 get 拖到真正用上青绿时才烤贴图
    { frag: COMMON + FINAL, get uniforms(){ return { tSilk: { value: getSilk() } }; } },
  ],
};
