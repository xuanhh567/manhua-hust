// 画风「水墨」：宣纸上的写意水墨，淡设色
//
// 思路：把三渲二底色读成「墨的浓淡」而不是颜色——亮度越低墨越重，分焦、浓、重、淡、清五阶，阶之间是湿笔晕开的软边；
// 越远墨越淡，天空留白，画到纸边自己散掉，露出一圈不规则的生纸。
// 轮廓用 tToon.a 的墨线位置画毛笔线：粗细按提按变化，顺着笔画方向有飞白，碎线密的地方自动收细收淡。
// 树叶（团团）不勾边，改成一笔一笔的点叶；颜色归到国画颜料上（花青、草绿、藤黄、赭石、胭脂），薄薄罩一层。
// 墨和颜料都按「透过率」叠在纸上（纸色 × e^-浓度），淡墨是透亮的灰，不会发脏。
//
// 四个 pass：
//   A  （半分辨率）：r 墨量、g 墨量（待模糊）、b 墨线（待模糊）、a 树叶
//   B1 / B2（半分辨率）：只把 g、b 横竖各模糊一遍（约 ±18 CSS 像素），r、a 原样带下去
//   C  （全分辨率）：分阶、点叶、毛笔线、设色、留白边、朱印，直接画到屏幕
//
// 哪些图案贴在屏幕上、哪些跟着景物走：
//   纸纹、留白边、朱印是纸上的东西，固定在屏幕上；
//   点叶、皴、浓淡色斑、水迹是画在东西上的，用世界坐标定位（wn、dabs），镜头动它们跟着物体动，不会像隔着纱窗；
//   水洇的抖动、线的提按在轮廓两边要连续（不然线会断），用视线方向定位（dirQ），转镜头时跟着景走。
//   离得越远一格在屏幕上越小，所以格子按距离取 2 的整数次幂，相邻两档交叉过渡，屏幕上看大小差不多。
//
// 各 pass 里 texel * dpr 都等于 1 个 CSS 像素对应的 uv，所有半径按它算。

const INK_COMMON = `
  #define CAM camWorld[3].xyz
  // 镜头离地的高度（米，4 米以下算 0）。淡墨的起点和范围跟它走，不跟雾：机位约 1–3 米，全景 46–118 米。
  // 飞行途中高度和剩下的路一起降，墨色一路连续；雾先收近了镜头还在半空，跟雾走会整张褪成白纸
  float camH(){ return max(camWorld[3].y - 4.0, 0.0); }
  // 画面中心的视线走多远落到地面（米）；平视时没有落点，按高度的 5 倍封顶
  float aimL(){ return camH() / max(camWorld[2].y, 0.2); }
  // 焦点陷在雾里多深：只有手机竖屏的全景会到（镜头退到近 200 米），雨天最重，雾盖掉九成多明暗，整张灰成一片。
  // 桌面全景焦点上的雾不到两成，机位、漫游 overview = 0，自由视角平着看（没有落点）也不算，都是 0
  float hazeK(){ return overview * smoothstep(0.25, 0.75, smoothstep(fogNear, fogFar, aimL())) * smoothstep(0.22, 0.4, camWorld[2].y); }
  // 墨随距离变淡：按 1-e^-x 化进纸里，最多淡掉 93%。机位里 8 米内不淡，30 米约两成半，60 米一半，100 米七成；雨雪把雾收得很近时跟着收
  float farFade(float z){
    float h = camH();
    // 竖屏的全景退得更远、看得更平，起点按画面中心落地的距离再放远些，焦点上的亭子才压得住墨
    float t = max(z - 8.0 - clamp(aimL() * 0.8, h * 1.15, h * 2.2), 0.0) / (min(75.0, fogFar * 0.6) + h * 2.6);
    return (1.0 - exp(-t)) * 0.93 * (1.0 - 0.3 * hazeK());
  }
  // 全景的画法（有焦点、墨压得重）占多少：接口的 overview，镜头压低了也退掉。
  // 起飞时 overview 一两秒就降到 0、镜头还在百米高空，这时按高度撑住，飞低了才交给机位的画法；站在楼顶（二十来米）不算
  float ovK(){ float h = camH(); return max(overview * smoothstep(5.0, 35.0, h), smoothstep(22.0, 46.0, h)); }
  // 下雨（雪）占多少：rain.js 把雾的尽头收到七成，登记过的场景里晴天的雾最近也有 150（机位）到 280（全景）米
  float rainK(){ return clamp((1.0 - fogFar / (150.0 + 130.0 * overview)) / 0.28, 0.0, 1.0); }
  // 起飞后雾先收到机位的远近，百米外的景在底色里已经被雾洗白了。镜头在高处时按全景的雾把底色还原回去：
  // 底色 = 雾色 + (原色 - 雾色)(1 - 雾量)，所以绕着雾色放大差值就行（平方近似线性空间）。机位里 h = 0，不动
  // 全景里也还原一半：竖屏的全景退得远，焦点上的东西已经在雾里了，远近的虚实另由 farFade 管
  float fogEx(float z){ return (1.0 - 0.45 * overview * (1.0 - hazeK())) * smoothstep(6.0, 22.0, camH()) * smoothstep(fogNear, fogFar, z); }
  vec3 defog(vec3 c, float z){
    float f = min(fogEx(z), 0.85 + 0.05 * hazeK()), g = (1.0 - f * 0.25) / (1.0 - f);
    vec3 F = night < 0.28 ? mix(vec3(0.83, 0.915, 0.955), vec3(0.96, 0.735, 0.62), night / 0.28)
      : mix(vec3(0.96, 0.735, 0.62), vec3(0.135, 0.17, 0.325), (night - 0.28) / 0.72);
    // 阴雨天的雾是灰的，没有黄昏的橙，夜里也没那么蓝。雾薄的地方差一点看不出来，仍按晴天的扣：多扣一点蓝，夜里的树冠才认得出是绿的
    F = mix(F, night < 0.28 ? mix(vec3(0.78, 0.81, 0.84), vec3(0.683, 0.627, 0.633), night / 0.28)
      : mix(vec3(0.683, 0.627, 0.633), vec3(0.162, 0.178, 0.279), (night - 0.28) / 0.72), rainK() * smoothstep(0.35, 0.7, f));
    return sqrt(clamp(F * F + (c * c - F * F) * g, 0.0, 1.0));
  }
  // 墨线在底色里也跟雾淡过一遍（最多 75%），同样还原
  float delineFog(float z){ float f = fogEx(z); return (1.0 - 0.19 * f) / (1.0 - 0.75 * f); }
  // 全景的焦点：画面中心视线落到地面的那一点，周围 R 米墨最足，往外一路淡出去
  vec2 focusC(){ vec3 f = -camWorld[2].xyz; return CAM.xz + f.xz * (camWorld[3].y / max(-f.y, 0.2)); }
  float focusK(vec3 P){
    vec2 o = P.xz - focusC();
    float R = clamp(aimL() * 0.4, 30.0, 95.0);
    return exp(-dot(o, o) / (R * R));
  }
  // 1 CSS 像素在 1 米外是多少米（sh：画面高，CSS 像素）
  float pxRad(float sh){ return 2.0 * invProj[1][1] / sh; }
  // 三维点 → 噪声坐标：两个歪着的方向，任何朝向的面都不会刚好沿着格子线
  vec2 pa(vec3 v){ return vec2(dot(v, vec3(0.80, 0.31, 0.21)), dot(v, vec3(-0.24, 0.55, 0.79))); }
  vec2 pb(vec3 v){ return vec2(dot(v, vec3(0.22, -0.61, 0.74)), dot(v, vec3(0.77, 0.47, -0.33))); }
  // 跟着物体走的值噪声，0–1。m：这里 1 CSS 像素合多少米；W：屏幕上一格大约多少 CSS 像素
  float wn(vec3 P, float m, float W){
    float l = log2(m * W), k = floor(l), f = l - k;
    // 偶数档用一个投影、奇数档用另一个，过渡到头正好接上下一档
    float odd = mod(k, 2.0), ev = k + odd, we = mix(1.0 - f, f, odd);
    float n = mix(vnoise(pb(P) * exp2(-(k + 1.0 - odd)) + 37.0), vnoise(pa(P) * exp2(-ev)), we);
    return (n - 0.5) * inversesqrt(f * f + (1.0 - f) * (1.0 - f)) + 0.5;
  }
  // 视线方向当坐标（单位约等于 CSS 像素，换焦距时按 2 的整数次幂取整，免得飞行中一路缩放）
  vec3 dirQ(vec3 dir, float r){ return dir * exp2(floor(0.5 - log2(r))); }
  // 云雾：横向拉长的噪声，中远处才有，把树脚、楼脚化掉
  float mist(vec3 dq, float fade){
    vec2 q = vec2(dot(dq.xz, vec2(0.8, 0.6)), dq.y);
    float m = vnoise(q * vec2(0.0035, 0.014) + 3.0) * 0.7 + vnoise(vec2(dot(dq.xz, vec2(-0.7, 0.72)), dq.y) * vec2(0.011, 0.04) + 8.0) * 0.3;
    return smoothstep(0.42, 0.75, m) * smoothstep(0.25, 0.6, fade) * 0.75;
  }
  // 噪声的取样方向歪 37°：值噪声的格子是横平竖直的，直接放大用会看出方块
  vec2 skew(vec2 p){ return mat2(0.7986, 0.6018, -0.6018, 0.7986) * p; }

  // 黄昏占多少（night 0.28 是黄昏）
  float duskK(){ return smoothstep(0.0, 0.2, night) * (1.0 - smoothstep(0.35, 0.7, night)); }
  // 玉兰的粉：红、蓝都高过绿。夜里月光偏蓝，粉变成藕荷色：只看红比绿高多少
  float pinkMask(vec3 c){
    float mx = max(c.r, max(c.g, c.b));
    return mix(smoothstep(0.02, 0.08, c.b - c.g) * smoothstep(0.02, 0.08, c.r - c.b) * smoothstep(0.55, 0.7, mx),
      smoothstep(0.02, 0.06, c.b - c.g) * smoothstep(0.015, 0.05, c.r - c.g) * smoothstep(0.1, 0.18, mx), night);
  }
  // 树叶、草地、银杏：颜色偏绿偏黄、够饱和。夜里又亮又黄的是灯和窗，不是叶子
  float leafMask(vec3 c){
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    float sat = (mx - mn) / max(mx, 1e-3);
    // 秋天法桐的橙叶 r/g 到 1.5–1.8，靠「极饱和」和砖墙、木头、肤色分开；夜里少放宽一些（灯箱、橱窗另有亮度那道关）
    float hi = mix(1.2 + 0.14 * night, mix(1.75, 1.52, smoothstep(0.3, 0.5, night)), smoothstep(0.62, 0.76 - 0.02 * night, sat) * (1.0 - ovK()));   // 全景不放宽：秋天的草地也是这个颜色，会满地点子
    float hueOk = (1.0 - smoothstep(hi, hi + 0.16, c.r / max(c.g, 1e-3))) * (1.0 - smoothstep(0.7, 0.85, c.b / max(c.g, 1e-3)));
    float leaf = smoothstep(0.2, 0.4, sat) * hueOk * (1.0 - night * smoothstep(0.38, 0.5, mx));
    // 夜里被店面灯照着的棕色窗框：偏红又不够黄
    leaf *= 1.0 - smoothstep(0.4, 0.6, night) * smoothstep(1.06, 1.16, c.r / max(c.g, 1e-3)) * smoothstep(0.54, 0.62, c.b / max(c.g, 1e-3));
    return max(leaf, smoothstep(0.06, 0.16, sat) * pinkMask(c)) * smoothstep(mix(0.06, 0.025, night), mix(0.14, 0.07, night), mx);
  }
`;

// 宽模糊（只模糊 g、b）：13 抽头，σ 约 10 CSS 像素。步长取 3：dpr 1 时是 1.5 个纹素，奇偶纹素都采得到；取 4 会隔一个漏一个，留下梳子印
const wideBlur = (dx, dy) => `
  void main(){
    vec4 o = texture2D(tPrev, vUv);
    vec2 s = vec2(0.0); float ws = 0.0;
    for (int i = -6; i <= 6; i++){
      float f = float(i), wt = exp(-f * f * 0.05);
      s += texture2D(tPrev, vUv + vec2(${dx}, ${dy}) * f * 3.0 * texel * dpr).gb * wt;
      ws += wt;
    }
    gl_FragColor = vec4(o.r, s / ws, o.a);
  }`;

export default {
  id: 'ink',
  label: '水墨',
  noClouds: true,
  passes: [
    /* ---------- A：墨量场（半分辨率） ---------- */
    {
      scale: 0.5,
      frag: INK_COMMON + `
      // 竖直平面（车身、窗框、柱子）：绿的、棕的会被当成树叶点上一身墨点，车一开点子还从车身上滑过去。
      // 树冠团块是曲面，沿屏幕走几步 1/z 不成直线；方的东西成直线，而且法线正好水平。步子按世界 8 厘米算，
      // 横竖两向各挑更直的一侧（靠着边的像素往里看），柱子细到十几厘米也认得出
      vec3 at(vec2 uv, float z){ vec3 d = worldDir(uv); return CAM + d * (z / dot(d, -camWorld[2].xyz)); }
      // 往一边走两步：x 偏离直线多少（米），y 第二步的深度
      vec2 straight(vec2 uv, vec2 st, float z){
        float z1 = viewZ(uv + st), z2 = viewZ(uv + st * 2.0);
        return vec2(abs(2.0 / z1 - 1.0 / z - 1.0 / z2) * z * z, z2);
      }
      float uprightPlane(vec2 uv0, float z, float m){
        // 深度是最近点采样，取样点得压在纹素中心，位置才和深度对得上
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
        float ov = ovK(), r1 = pxRad(res.y / dpr);
        // 水洇：取样位置按噪声偏 ±4 CSS 像素，色块的直边变成弯弯曲曲的水迹边
        vec3 dir = worldDir(vUv), dq = dirQ(dir, r1);
        vec2 qa = pa(dq), qb = pb(dq);
        vec2 w = vec2(vnoise(qa * 0.035), vnoise(qb * 0.035 + 31.7)) * 0.6 + vec2(vnoise(qb * 0.09 + 7.0), vnoise(qa * 0.09 + 57.0)) * 0.4 - 0.5;
        vec2 uv = vUv + w * 11.0 * px;
        // 4 次采样平均，半分辨率不闪
        vec3 c = 0.25 * (texture2D(tToon, uv + px * vec2(0.5, 0.5)).rgb + texture2D(tToon, uv + px * vec2(-0.5, 0.5)).rgb
          + texture2D(tToon, uv + px * vec2(0.5, -0.5)).rgb + texture2D(tToon, uv - px * 0.5).rgb);
        float z = viewZ(uv), sky = step(cFar * 0.98, z);
        vec3 P = CAM + dir * (z / dot(dir, -camWorld[2].xyz));
        c = mix(defog(c, z), c, sky);

        float v = luma(c);
        // 夜里整体太暗：先提亮再算墨（γ 0.5），暗墙落在「重、浓」，灯光和倒影照样留白
        v = mix(v, pow(max(v, 0.0), 0.5), night);
        // 亮的一侧直接归零（大面积留白），暗的一侧压到焦墨
        float d = smoothstep(0.22, 1.0, 1.0 - v);
        d = mix(d, smoothstep(0.1, 0.95, 1.0 - v), night);
        float leaf = leafMask(c);
        // 只管鲜绿的（车身）；橄榄色的方绿篱照样点叶，不然像木箱
        float rg = c.r / max(c.g, 1e-3);
        if (leaf > 0.05 && z < 50.0 && rg < 1.0) leaf *= 1.0 - 0.9 * uprightPlane(uv, z, r1 * z) * (1.0 - smoothstep(0.62, 0.8, rg - 0.2 * smoothstep(0.0, 0.2, night)));
        // 黄昏的中景、远景：满屏暖光，瓦、柱、远树都是中间调，照白天的曲线全成了淡墨，亭子和天一个调子。
        // 把中间调抬到「重」这一阶、再往暗处走平，主体成一个剪影，树行的深浅还在。
        // 近处本来就有暗面，不动（再压荷叶就糊成黑块了）；树叶少压，黄叶不发灰
        float dusk_ = duskK();
        float dd = 0.66 * smoothstep(0.2, 0.48, 1.0 - v) + 0.3 * smoothstep(0.5, 0.95, 1.0 - v);
        d = mix(d, max(d, dd), dusk_ * smoothstep(8.0, 22.0, z) * (1.0 - 0.75 * leaf) * (1.0 - ov));
        // 全景：物件小、亮面多，照机位的曲线算满纸都是清墨，像没画完。把中间调拉开，焦点周围再压重一层
        float foc = focusK(P);
        d = mix(d, smoothstep(0.1, 0.82, 1.0 - v) * mix(0.6, 1.2, foc), ov * (1.0 - night));
        d = mix(d, d * mix(0.88, 1.12, foc), ov * night);
        float fz = farFade(z) * (1.0 - 0.35 * dusk_);
        d *= (1.0 - fz * mix(1.0, 0.55, night)) * (1.0 - mist(dq, fz) * (1.0 - night * 0.5) * (1.0 - ov * foc));
        // 箱庭底座的侧面不画：一条硬边的黑带子会把画框成沙盘，淡进纸里
        float side = ov * (1.0 - smoothstep(-2.4, -1.0, P.y)) * (1.0 - sky);
        d *= 1.0 - side * 0.85;
        // 天空：白天留白；夜里大笔刷一层不匀的淡墨，上浓下淡
        vec3 sd = dq * vec3(1.0, 2.4, 1.0);
        float skyD = night * (0.32 + 0.3 * smoothstep(0.35, 1.0, vUv.y) + 0.3 * (vnoise(pa(sd) * 0.004) * 0.65 + vnoise(pb(sd) * 0.012) * 0.35 - 0.5));
        // 雨夜的手机全景：楼和树已经压重了，天从上往地平线一路化开，露出屋顶和树梢的剪影，不跟楼搅成一个灰
        skyD *= 1.0 - hazeK() * night * mix(0.58, 0.0, smoothstep(0.66, 0.98, vUv.y));
        // 全景的底座四周空着一大片纸，像沙盘没画完：顺着地面那个高度晕一片淡墨，近处实、往外散进纸里，跟着地面转，不贴屏幕
        if (ov * sky > 0.01 && dir.y < -0.05){
          vec3 G = CAM - dir * ((CAM.y + 2.0) / dir.y);
          float m = r1 * length(G - CAM), gn = wn(G, m, 130.0) * 0.6 + wn(G + 23.0, m, 46.0) * 0.4;
          float gf = exp(-1.4 * pow(length(G.xz - focusC()) / (camH() * 1.5 + 20.0), 2.0));
          skyD = max(skyD, (1.0 - night) * ov * 0.41 * smoothstep(0.3, 0.75, gn * 0.75 + gf * 0.45 - 0.1) * gf * smoothstep(-0.05, -0.25, dir.y));
        }
        d = mix(d, skyD, sky);

        float e = 0.25 * (texture2D(tToon, vUv + px * vec2(0.6, 0.6)).a + texture2D(tToon, vUv + px * vec2(-0.6, 0.6)).a
          + texture2D(tToon, vUv + px * vec2(0.6, -0.6)).a + texture2D(tToon, vUv - px * 0.6).a);
        e *= (1.0 - side * 0.9) * mix(delineFog(z), 1.0, sky);

        // 摊平的面（荷叶、草坪、倒影）不点叶，留给大片的泼墨：贴地的面越往屏幕下方越近，
        // 1/z 沿屏幕竖向的相对变化很大；迎着镜头的树冠变化小，从底下仰看的树冠符号相反。全景俯看，地面和树冠差不多陡，阈值放低、看得更准些
        float zu = viewZ(uv + vec2(0.0, 2.0) * px), zd = viewZ(uv - vec2(0.0, 2.0) * px);
        float rel = z * (1.0 / zd - 1.0 / zu) / (4.0 * px.y);
        float flat_ = smoothstep(0.7, 1.5, rel);
        d = clamp(d, 0.0, 1.0);
        // 白玉兰：亮、近中性、四周差不多远的地方有粉花。八个方向近远交错地找（40 / 120 CSS 像素），
        // 找到的多少当权重，范围是软的；记 0.6，C pass 里点叶、少勾边、罩一点胭脂
        float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
        // 夜里白花是灰蓝的一团，比墙灰
        float white = smoothstep(mix(0.55, 0.1, night), mix(0.7, 0.16, night), mn) * (1.0 - smoothstep(0.2, 0.3, (mx - mn) / max(mx, 1e-3) - 0.12 * night))
          * (1.0 - night * smoothstep(0.45, 0.6, mx)) * (1.0 - sky);
        if (white > 0.01){
          float near = 0.0;
          for (int i = 0; i < 8; i++){
            float a = float(i) * 0.785398 + 0.2;
            vec2 u2 = uv + vec2(cos(a), sin(a)) * (mod(float(i), 2.0) < 0.5 ? 40.0 : 120.0) * px;
            near += pinkMask(texture2D(tToon, u2).rgb)
              * (1.0 - smoothstep(0.35, 0.6, abs(1.0 - z / viewZ(u2))));
          }
          leaf = max(leaf, white * smoothstep(0.2, 1.6, near) * 0.6);
        }
        gl_FragColor = vec4(d, d, e, leaf * (1.0 - sky) * (1.0 - flat_));
      }`,
    },
    /* ---------- B1、B2：宽模糊 ---------- */
    { scale: 0.5, frag: wideBlur('1.0', '0.0') },
    { scale: 0.5, frag: wideBlur('0.0', '1.0') },
    /* ---------- C：成画（全分辨率） ---------- */
    {
      frag: INK_COMMON + `
      // 宣纸：暖白；墨的吸收率三个通道略有差别（淡墨微微偏冷）
      const vec3 PAPER = vec3(0.957, 0.937, 0.888);
      const vec3 ABSORB = vec3(1.04, 1.0, 0.93);

      // 纸纹（±0.04 左右）：纸浆厚薄 + 纤维 + 帘纹 + 细颗粒
      float paperTex(vec2 p){
        float t = (vnoise(skew(p) * 0.012) * 0.6 + vnoise(skew(p) * 0.031 + 17.0) * 0.4 - 0.5) * 0.05;
        // 纤维：两个方向的细长噪声取山脊，变成零散的细丝
        float patch_ = vnoise(skew(p) * 0.025 + 5.0);
        for (int i = 0; i < 2; i++){
          float a = float(i) * 2.1 + 0.4;
          vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
          float n = vnoise(vec2(q.x * 0.04, q.y * 0.8) + float(i) * 13.0);
          t += smoothstep(0.93, 1.0, 1.0 - abs(n * 2.0 - 1.0)) * smoothstep(0.5, 0.75, i == 0 ? patch_ : 1.0 - patch_) * 0.035;
        }
        // 帘纹：横向竹帘印约 3 像素一条，竖向编线约 70 像素一条
        t += sin(p.y * 2.1 + patch_ * 2.0) * 0.006;
        t -= smoothstep(0.95, 1.0, cos((p.x + patch_ * 6.0) * 0.09)) * 0.006;
        t += (hash12(floor(p)) - 0.5) * 0.018;
        return t;
      }

      // 顺着笔画方向的细丝噪声（飞白、皴）。方向分四档混合：直接用连续变化的角度旋转坐标，丝会断成碎点
      float bristle(vec2 p, vec2 tg){
        float s = 0.0, ws = 0.0;
        for (int i = 0; i < 4; i++){
          float a = float(i) * 0.785398;
          vec2 dir = vec2(cos(a), sin(a));
          float w = pow(abs(dot(tg, dir)), 6.0);
          if (w < 0.02) continue;
          s += vnoise(vec2(dot(p, dir) * 0.035, dot(p, vec2(-dir.y, dir.x)) * 0.55) + float(i) * 37.0) * w;
          ws += w;
        }
        return s / max(ws, 1e-3);
      }

      // 色相归到国画颜料上：赭石、藤黄、草绿、花青、胭脂。返回颜料的透过色，amt 是设色的量
      vec3 pigment(vec3 c, out float amt){
        float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), df = mx - mn;
        float h = 0.0;
        if (df > 1e-4){
          if (mx == c.r) h = mod((c.g - c.b) / df, 6.0);
          else if (mx == c.g) h = (c.b - c.r) / df + 2.0;
          else h = (c.r - c.g) / df + 4.0;
        }
        const vec3 OCHRE = vec3(0.86, 0.60, 0.44), GAMB = vec3(0.97, 0.83, 0.42), GRASS = vec3(0.62, 0.72, 0.50),
          INDIGO = vec3(0.55, 0.66, 0.74), CARMINE = vec3(0.93, 0.60, 0.66);
        vec4 k = vec4(OCHRE, 0.28);
        k = mix(k, vec4(GAMB, 0.8), smoothstep(0.35, 0.85, h));
        k = mix(k, vec4(GRASS, 0.62), smoothstep(1.05, 1.6, h));
        k = mix(k, vec4(INDIGO, 0.3), smoothstep(2.5, 3.1, h));
        k = mix(k, vec4(CARMINE, 1.0), smoothstep(4.5 - 0.5 * night, 5.0 - 0.6 * night, h));
        k = mix(k, vec4(OCHRE, 0.28), smoothstep(5.65, 5.95, h));
        amt = smoothstep(0.1, 0.55, df / max(mx, 1e-3)) * smoothstep(0.06, 0.35, mx) * k.a;
        return k.rgb;
      }

      // 点叶：世界里每个立方格两笔椭圆墨点，墨点总是正对镜头，跟着树走；树冠边上的墨点会伸出团块的轮廓，所以边是毛的。
      // P：这里的世界坐标（轮廓外几像素处按旁边树冠的深度算），m：1 CSS 像素合多少米，S：格子大小（米，2 的整数次幂），sc：这一档的大小（过渡用）
      // 返回 x 墨量、y 颜料
      vec2 dabs(vec3 P, float m, float S, float sc, float n2, float grp, vec2 px){
        vec2 o = vec2(0.0);
        vec3 g = P / S, b = floor(g - 0.5);
        for (int k = 0; k < 8; k++){
          vec3 c = b + vec3(mod(float(k), 2.0), mod(floor(float(k) * 0.5), 2.0), floor(float(k) * 0.25));
          vec3 h = fract(c * vec3(0.1031, 0.1030, 0.0973) + 0.17);
          h += dot(h, h.yzx + 33.33);
          vec4 r0 = fract(vec4(h.x + h.y, h.y + h.z, h.z + h.x, h.x + h.z * 1.7) * h.zxyy);
          for (int t = 0; t < 2; t++){
            vec4 r = t == 0 ? r0 : fract(r0.wxyz * 13.37 + 0.31);
            vec3 cen = c + 0.08 + r.xyz * 0.84;
            vec3 dv = (cen - g) * S;
            vec2 off = vec2(dot(dv, camWorld[0].xyz), dot(dv, camWorld[1].xyz));
            float dz = dot(dv, camWorld[2].xyz);
            float rr = S * mix(0.34, 0.66, r.w * r.w) * mix(0.8, 1.1, grp) * sc;
            float a = (r.x - 0.5) * 1.6, ca = cos(a), sa = sin(a);          // 大致横点，左右歪 45°
            vec2 e = vec2(ca * off.x - sa * off.y, sa * off.x + ca * off.y);
            float mm = length(vec3(e.x, e.y * 1.7, dz * 0.36)) / rr + n2 * 0.9;
            if (mm >= 1.0) continue;
            vec4 s = texture2D(tPrev, vUv + off / m * px);
            // 有的笔湿（边软）有的笔干（边利）；成组的密，组外大半不点
            float dab = (1.0 - smoothstep(mix(0.25, 0.75, r.y), 1.0, mm)) * step(r.z * 0.9, grp + 0.55) * smoothstep(0.35, 0.65, s.a);
            // 浓淡跟着那里的墨量走：亮面淡点稀疏，暗面浓点；少数几笔特别重，提精神
            float dk = s.r * s.r * mix(1.6, 1.3, night) * mix(0.2, 1.3, r.x * r.x) + s.r * mix(0.55, 0.25, night) * step(0.9, r.z);
            o = max(o, dab * vec2(dk, mix(0.4, 1.0, r.x)));
          }
        }
        return o;
      }

      // 线的这一侧是不是盖着雪的圆树冠：夜里发蓝的亮面、斜着朝上（屋顶是平的、墙是直的都不算）、离地 2 米以上（雪地不算）
      vec3 at(vec2 uv){ vec3 d = worldDir(uv); return CAM + d * (viewZ(uv) / dot(d, -camWorld[2].xyz)); }
      float snowSide(vec2 uv, vec2 n){
        vec2 a = uv + n * 4.0;
        vec3 A = at(a), N = cross(at(a + n * 3.0) - A, at(a + vec2(-n.y, n.x) * 3.0) - A), c = texture2D(tToon, a).rgb;
        float up = abs(N.y) / max(length(N), 1e-9);
        return smoothstep(0.2, 0.3, luma(c)) * smoothstep(0.06, 0.12, c.b - c.r) * smoothstep(0.15, 0.35, up) * (1.0 - smoothstep(0.94, 0.985, up))
          * smoothstep(1.5, 2.5, A.y);
      }

      void main(){
        vec2 p = gl_FragCoord.xy / dpr, px = texel * dpr, sz = res / dpr;
        vec2 q = skew(p);
        float pt = paperTex(p);
        vec4 wet = texture2D(tPrev, vUv);

        /* ---- 定位 ---- */
        float r1 = pxRad(sz.y), ov = ovK();
        vec3 vd = viewDir(vUv);
        vec3 ray = mat3(camWorld) * (vd / -vd.z);      // 深度每 1 米走的世界向量
        vec3 dir = normalize(ray), dq = dirQ(dir, r1);
        float zc = viewZ(vUv), sky = step(cFar * 0.98, zc);
        vec3 P = mix(CAM + ray * zc, dir * 250.0, sky);
        float m = r1 * mix(zc, 250.0, sky);
        // 贴地的面斜着看，一格在竖向被压扁，噪声会挤成闪的细纹，格子放大些。按朝上的面认地：只按高度切，
        // 树干、裤腿、墙脚在那个高度上会有一道横缝；天不算，不然地平线上下格子大小不同，夜里天上划一条线
        vec3 gn = abs(cross(dFdx(P), dFdy(P)));
        gn /= max(length(gn), 1e-9);
        float gnd = smoothstep(0.7, 0.9, gn.y) * (1.0 - sky) * (1.0 - smoothstep(0.6, 1.2, P.y));
        float mg = m * mix(1.0, 1.0 / clamp(sqrt(abs(dir.y)), 0.35, 1.0), gnd);
        float foc = mix(1.0, focusK(P), ov);

        // 大片的浓淡起伏（只用两层，层数多了像霉斑），-0.5..0.5；水迹尺度的起伏：大的跟物体走，细的留在纸上（吸墨不匀）
        float na = wn(P, mg, 154.0), nb = wn(P + 51.0, mg, 53.0);
        float n1 = na * 0.65 + nb * 0.35 - 0.5;
        float nc = wn(P + 11.0, mg, 22.0);
        float n2 = (nc * 0.6 + vnoise(q * 0.12 + 11.0) * 0.25 + vnoise(q * 0.31 + 5.0) * 0.15 - 0.5) * 0.9;

        /* ---- 留白边：画到纸边散掉 ---- */
        vec2 eb = min(p, sz - p) / min(sz.x, sz.y);   // 离左右、上下边的距离（短边为 1）
        float margin = min(eb.x, eb.y);
        float inFrame = 1.0, inLine = 1.0;
        if (margin < 0.13){
          // 边界用大噪声咬得参差，再叠一层顺着笔势扫出去的丝（左右边横扫，上下边竖扫）：不是雾化的相框，是笔扫到头没墨了
          float sw = smoothstep(-0.04, 0.04, eb.y - eb.x);      // 1 = 靠左右边
          float sweep = mix(vnoise(vec2(p.x * 0.10, p.y * 0.016) + 70.0) * 0.6 + vnoise(vec2(p.x * 0.33, p.y * 0.02) + 75.0) * 0.4,
                            vnoise(vec2(p.x * 0.016, p.y * 0.10) + 90.0) * 0.6 + vnoise(vec2(p.x * 0.02, p.y * 0.33) + 95.0) * 0.4, sw);
          float n3 = vnoise(q * 0.05 + 11.0) * 0.6 + vnoise(q * 0.12 + 11.0) * 0.4 - 0.5;   // 留白边是纸上的，用屏幕噪声
          float lim = 0.008 + 0.055 * (vnoise(q * 0.008 + 40.0) - 0.3) + 0.02 * (sweep - 0.5) * (0.4 + 1.2 * vnoise(q * 0.02 + 44.0)) + 0.03 * n3;
          inFrame = smoothstep(0.0, 0.03, margin - lim) * smoothstep(0.0, 0.016, margin);
          inLine = smoothstep(-0.006, 0.02, margin - lim * 0.9) * smoothstep(0.002, 0.016, margin);   // 线和墨一起收，只多走一点点
        }

        /* ---- 墨的浓淡 ---- */
        // 主体取 5 次做小模糊（湿边）；同样四次顺便看 5 像素以内有没有树叶
        vec4 w0 = texture2D(tPrev, vUv + px * vec2(5.0, 1.5)), w1 = texture2D(tPrev, vUv + px * vec2(-5.0, -1.5)),
          w2 = texture2D(tPrev, vUv + px * vec2(-1.5, 5.0)), w3 = texture2D(tPrev, vUv + px * vec2(1.5, -5.0));
        float d = wet.r * 0.72 + (w0.r + w1.r + w2.r + w3.r) * 0.07;
        // 近处的小件堆（车、栏杆）：碎线密、不是树叶、在画面下部。黑白方块压到一片淡灰里，不抢主景
        float busy = smoothstep(0.2, 0.32, wet.b) * (1.0 - smoothstep(0.1, 0.4, wet.a)) * (1.0 - smoothstep(45.0, 65.0, zc)) * (1.0 - smoothstep(0.17, 0.27, vUv.y));
        // 笔触中间淡、边上积墨：减掉大范围平均，再把局部差加回来；大块暗面不会糊死，边缘反而更重
        d = clamp(d * 0.82 + (d - wet.g) * 0.5, 0.0, 1.0);
        d = mix(d, wet.g * 0.65, busy * 0.8);
        float clutter = smoothstep(0.1, 0.32, wet.b);         // 碎线多的地方：线收细、收淡
        // 全景里满塘荷叶缩成一片黑白碎点：并成大块的墨
        float pond = ov * clutter * (1.0 - smoothstep(1.2, 2.5, P.y));
        d = mix(d, wet.g * 0.95, pond * 0.7);
        d *= 1.0 + pond * hazeK() * mix(0.6 * (1.0 - foc), -0.2, night);   // 手机全景：白天远处的塘压重一点，夜里让一点，亭子才立得住
        // 墨色不匀、吸墨不匀
        float leaf = wet.a;
        // 色斑钉在世界里，走动的人、开过的车会一块块穿过去，忽明忽暗。近处不是地、不是树、不是天的东西收到三分之一
        float nk = mix(0.33, 1.0, max(max(gnd, max(leaf, sky)), smoothstep(10.0, 22.0, zc)));
        d *= 1.0 + n1 * 0.9 * nk * (1.0 - 0.5 * night * leaf) + n2 * 0.22 + pt * 2.0;
        // 树冠不照着团块的明暗一颗颗塑形，大半交给泼墨：浓淡看一大片的平均，再用大块的水痕破开
        d = mix(d, wet.g * mix(0.82 + (na - 0.5) * 0.9 + (nb - 0.5) * 0.8, 0.95 + n1 * 0.5, night), leaf * mix(0.16, 0.85, night));
        // 叶簇：一团一团的湿墨，大小、边界和场景里的球团无关，把一颗颗球打散。白天轻，夜里重（夜里底色暗，球的圆边最抢眼）
        float mass = smoothstep(0.3, 0.7, nc * 0.6 + nb * 0.4 + n2 * 0.3) - 0.5;
        d *= 1.0 + mass * leaf * mix(0.12, 0.26, night);

        // 墨分五阶：阶线被噪声推得弯曲，台阶过渡占六成宽（湿笔晕开），不是硬色带
        float qz = clamp(d, 0.0, 1.0) * 5.0 + n2 * 0.4;
        float fr = fract(qz);
        float lv = clamp((floor(qz) + smoothstep(0.2, 0.8, fr)) / 5.0, 0.0, 1.0);
        lv *= 1.0 - 0.22 * night * leaf;   // 夜里的树冠压不到焦墨，点叶和花青才看得见
        // 阶 → 浓度：清 0.06、淡 0.28、重 0.7、浓 1.4、焦 2.4（e^-2.4 ≈ 9% 透过）
        float D = 2.4 * pow(lv, 2.2);
        // 阶的收边处墨水沉积的一道水渍线
        D += 0.1 * lv * smoothstep(0.18, 0.3, fr) * (1.0 - smoothstep(0.3, 0.55, fr));

        // 皴：暗面上竖着扫的干笔，丝很长、只擦掉一部分墨。跟着墙面走：横向用世界坐标（朝哪边的墙就用哪个水平轴），竖向用高度；
        // 地面和天没有「竖」，不皴
        if (lv > 0.45 && sky < 0.5){
          float wall = 1.0 - smoothstep(0.5, 0.8, gn.y);
          float hz = gn.x > gn.z ? P.z : P.x;
          float l = log2(m * 5.0), k = floor(l), f = l - k;
          vec2 bp = vec2(hz + P.y * 0.1, P.y * 0.045) * exp2(-k);
          float br = mix(vnoise(bp) * 0.6 + vnoise(bp * 2.2 + 20.0) * 0.4, vnoise(bp * 0.5) * 0.6 + vnoise(bp * 1.1 + 20.0) * 0.4, f);
          D *= 1.0 - 0.4 * wall * smoothstep(0.5, 0.75, br) * smoothstep(0.45, 0.8, lv) * smoothstep(0.5, 0.62, 1.0 - na) * (1.0 - leaf);
        }

        /* ---- 点叶 ---- */
        float dabD = 0.0, dabC = 0.0;
        if (max(max(wet.a, w0.a), max(w1.a, max(w2.a, w3.a))) > 0.1){
          // 深度取附近最近的树叶：树冠外几个像素按树冠的深度算，墨点才伸得出去
          float zn = leaf > 0.35 ? zc : 1e4;
          if (w0.a > 0.35) zn = min(zn, viewZ(vUv + px * vec2(5.0, 1.5)));
          if (w1.a > 0.35) zn = min(zn, viewZ(vUv + px * vec2(-5.0, -1.5)));
          if (w2.a > 0.35) zn = min(zn, viewZ(vUv + px * vec2(-1.5, 5.0)));
          if (w3.a > 0.35) zn = min(zn, viewZ(vUv + px * vec2(1.5, -5.0)));
          if (zn < cFar * 0.9){
            float mz = r1 * zn;
            vec3 Pn = CAM + ray * zn;
            float grp = smoothstep(-0.16, 0.14, (nb - 0.5) * 0.65 + n2 * 0.4);   // 点子成组：有的地方密，有的地方只留底色
            // 格子约 11.5 CSS 像素，取 2 的整数次幂；两档交界附近两套都画，一套缩小一套长大
            float l = log2(mz * 11.5), k = floor(l + 0.5), f = l - k;
            float t = smoothstep(0.36, 0.5, abs(f)) * 0.5;
            vec2 ds = dabs(Pn, mz, exp2(k), 1.0 - t * 0.6, n2, grp, px) * (1.0 - t * 0.4);
            if (t > 0.01) ds = max(ds, dabs(Pn, mz, exp2(k + sign(f)), t * 1.4, n2, grp, px) * smoothstep(0.0, 0.35, t));
            dabD = ds.x; dabC = ds.y;
          }
        }
        // 树叶处底子的墨退一半，让位给点叶
        D *= 1.0 - mix(0.45, 0.25, night) * leaf;
        D = max(D, dabD) + min(D, dabD) * 0.5;

        /* ---- 毛笔线 ---- */
        float lineD = 0.0;
        // 附近没有墨线的地方、孤零零的碎点不画，整段跳过
        if (wet.b > 0.012){
          // 线的取样位置也扰一下（±2.5 像素、低频），和底下的墨色错开一点，直线变成手腕的弧
          vec2 qa = pa(dq), qb = pb(dq);
          vec2 lw = vec2(vnoise(qa * 0.022 + 60.0), vnoise(qb * 0.022 + 77.0)) - 0.5;
          vec2 luv = vUv + lw * 5.0 * px;
          float zl = min(viewZ(luv + px * 1.3), viewZ(luv - px * 1.3));
          float lf = farFade(zl);
          float press = vnoise(qb * 0.014 + 7.0) * 0.65 + vnoise(qa * 0.05 + 19.0) * 0.35;   // 提按
          // 旁边有墨（暗面）的线按得重，亮处（白墙、白花、雪）用细淡的白描
          float heavy = smoothstep(0.04, 0.4, wet.g);
          // 模糊半径（CSS 像素）：不能太小，场景墨线有的是隔四五个像素一点的虚线，圈里要总能罩住一点；碎线密处收小，免得并成一团
          float r = mix(2.8, 1.2, clutter);
          // 把墨线糊成一道软脊，粗细由阈值定（阈值低 → 粗）。不能直接取最大：墨线没有抗锯齿，还有虚线，
          // 取最大会扩成一排小圆点（针脚）；加权求和时单独一个采样点不够过线，边是顺的
          float e = 0.0, lmin = 1.0;
          for (int i = 0; i < 4; i++){
            vec2 dd = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(0.0, 1.0) : i == 2 ? vec2(-1.0, 0.0) : vec2(0.0, -1.0);
            e += texture2D(tToon, luv + vec2(dd.x - dd.y, dd.x + dd.y) * 0.21 * r * px).a;
            e += texture2D(tToon, luv + dd * 0.62 * r * px).a * 0.8;
          }
          vec2 g = vec2(0.0);
          for (int i = 0; i < 8; i++){
            float a = float(i) * 0.785398 + 0.39;
            vec2 dd = vec2(cos(a), sin(a));
            vec4 s = texture2D(tToon, luv + dd * r * px);
            e += s.a * 0.45;
            g += dd * s.a;
            lmin = min(lmin, luma(s.rgb));
          }
          e *= delineFog(min(zl, 300.0)) / mix(6.0, 8.2, clutter);      // 归一：一条实线正中约为 1
          float wide = smoothstep(0.3, 0.8, press) * mix(0.55, 1.0, heavy) * (1.0 - 0.5 * clutter) * (1.0 - 0.5 * lf);
          float thr = mix(0.6, 0.2, wide);
          float line = smoothstep(thr - 0.1, thr + 0.18, e);
          // 机位里天边两边都亮的线不画（白墙、积雪的远树），只留一片没骨的淡色
          line *= 1.0 - smoothstep(0.5, 0.58, lmin) * smoothstep(60.0, 80.0, zl - camH() * 2.0) * (1.0 - night);
          if (line > 0.01){
            // 飞白：提笔、收笔处干，笔毛分叉露纸
            vec2 nrm = normalize(g + vec2(1e-4, 2e-4));
            float bl = bristle(p + 400.0, vec2(-nrm.y, nrm.x));
            float dry = smoothstep(0.5, 0.75, vnoise(qa * 0.018 + 33.0)) * 0.9 + (1.0 - smoothstep(0.3, 0.8, e)) * 0.35;
            line *= 1.0 - clamp(dry, 0.0, 1.0) * smoothstep(0.42, 0.6, bl);
            // 线的浓度：提处淡、按处浓；远处淡；全景里焦点外淡
            lineD = line * mix(0.55, 2.3, smoothstep(0.25, 0.7, press)) * mix(1.0, mix(0.5, 0.25, busy), clutter) * (1.0 - lf * 0.9)
              * mix(0.5, 1.0, heavy) * (1.0 - 0.45 * pond) * smoothstep(0.012, 0.035, wet.b) * (1.0 - mist(dq, lf) * (1.0 - ov * foc)) * mix(0.55, 1.0, foc);
            // 树叶上几乎不勾边，夜里一点不勾：圈一道黑边就成了鹅卵石
            lineD *= 1.0 - mix(0.9, 0.96, night) * smoothstep(0.2, 0.6, leaf);
          }
          // 夜里全景压雪的树冠：雪的亮面上勾线收一半，不然一团一圈黑边，像一串棉球；枝干、屋檐照旧
          if (lineD > 0.01 && ov * night > 0.01){
            vec2 sn = normalize(g + vec2(1e-4, 2e-4)) * px;
            lineD *= 1.0 - 0.55 * ov * night * max(snowSide(luv, sn), snowSide(luv, -sn));
          }
          // 墨线外洇开的一圈淡晕
          lineD += wet.b * 0.35 * (1.0 - lf) * (1.0 - leaf) * (1.0 - clutter * 0.5);
        }

        D = D * inFrame;
        lineD *= inLine;
        D = D + lineD * (1.0 - 0.5 * smoothstep(0.8, 2.2, D));

        /* ---- 设色 ---- */
        vec2 cw = vec2(n2, n1) * 10.0 * px;
        vec3 cs = (texture2D(tToon, vUv + cw + px * vec2(3.6, 2.0)).rgb + texture2D(tToon, vUv + cw + px * vec2(-3.6, 2.0)).rgb
          + texture2D(tToon, vUv + cw - px * vec2(0.0, 4.0)).rgb) / 3.0;
        cs = mix(defog(cs, zc), cs, sky);
        float amt;
        vec3 pig = pigment(cs, amt);
        amt *= (1.0 - sky * 0.85) * (1.0 - farFade(zc) * 0.55 * (1.0 - sky));
        // 全景：焦点外的颜色收掉一半，颜色也有主次
        amt *= mix(0.5, 1.0, foc);
        // 罩色不匀：有的地方漏白
        amt *= clamp(0.85 + n1 * 1.4 * nk + n2 * 0.8, 0.25, 1.1);
        // 夜里的绿树冠几乎全黑，颜料跟着底色走就没了，剩一堆石头：至少罩一层花青草绿。秋天的黄叶照旧
        float ng = night * leaf * smoothstep(1.0, 1.2, cs.g / max(cs.r, 1e-3));
        pig = mix(pig, vec3(0.56, 0.71, 0.56), ng);
        amt = mix(amt, max(amt, 0.42), ng);
        // 秋天的橙叶：赭石罩得薄就成了米色的卵石，换成藤黄调赭
        float cx = max(cs.r, max(cs.g, cs.b)), cn = min(cs.r, min(cs.g, cs.b));
        float ol = leaf * (1.0 - smoothstep(0.3, 0.5, night)) * smoothstep(1.35, 1.55, cs.r / max(cs.g, 1e-3)) * smoothstep(0.6, 0.72, (cx - cn) / max(cx, 1e-3));
        pig = mix(pig, vec3(0.94, 0.68, 0.38), ol);
        amt = mix(amt, max(amt, 0.5 + n1 * 0.3), ol);
        // 树叶：底色罩得薄，点叶的地方颜料叠第二遍
        amt *= 1.0 - leaf * (0.3 - mass * 0.35);
        // 白花罩一点胭脂，纸白上才看得出是一团花
        float petal = smoothstep(0.25, 0.5, leaf) * smoothstep(0.5, 0.65, cn) * (1.0 - smoothstep(0.2, 0.32, (cx - cn) / max(cx, 1e-3))) * (1.0 - night);
        pig = mix(pig, vec3(0.93, 0.60, 0.66), petal);
        amt = mix(amt, 0.09 + 0.3 * wet.r + n1 * 0.12, petal);
        // 夜里：亮而暖的地方是灯——墨退开，纸白上染藤黄
        float lamp = night * smoothstep(mix(0.32, 0.2, hazeK()), mix(0.75, 0.5, hazeK()), luma(cs)) * smoothstep(0.02, 0.18, cs.r - cs.b) * (1.0 - leaf);
        pig = mix(pig, vec3(0.99, 0.84, 0.48), lamp);
        amt = max(amt * mix(1.0, mix(0.6, 1.0, leaf), night), lamp * (0.55 + n1 * 0.6));
        D *= 1.0 - lamp * 0.45;
        float lay = 1.0 + dabC * 1.3;   // 颜料的层数

        /* ---- 合到纸上 ---- */
        amt *= inFrame;
        vec3 paper = PAPER * (1.0 + pt);
        vec3 col = paper * pow(mix(vec3(1.0), pig, clamp(amt, 0.0, 0.95)), vec3(lay)) * exp(-D * ABSORB * (1.0 + pt * 2.0));
        // 墨压到底也不是纯黑
        col = max(col, vec3(0.075, 0.072, 0.074));

        /* ---- 朱印：左下角一枚小方印 ---- */
        // 右下角在网页里是机位卡片，放左边；窄屏（手机）左下是读数和按钮（离底 105 CSS 像素以内），抬到它们上面
        vec2 sq = p - (sz.x < 760.0 ? vec2(32.0, 134.0) : vec2(44.0, 46.0));
        if (dot(sq, sq) < 500.0){
          sq = mat2(0.9986, -0.0523, 0.0523, 0.9986) * sq;    // 歪 3°
          float box = max(abs(sq.x), abs(sq.y)) - 12.0 + (vnoise(p * 0.5) - 0.5) * 2.0;
          float seal = 1.0 - smoothstep(-0.6, 0.6, box);
          seal *= smoothstep(0.2, 0.36, fbm(q * 0.3 + 9.0));  // 印泥不匀，零星露白
          col = mix(col, vec3(0.75, 0.18, 0.13) * (1.0 + pt), seal * 0.9);
        }

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
    },
  ],
};
