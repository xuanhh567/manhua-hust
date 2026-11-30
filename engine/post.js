// 墨线后处理：场景先画到离屏贴图，再对 1/深度 做二阶差分出线（平面上为 0，轮廓和折角处出线），加纸张颗粒和暗角
// 远近分工：近处（3 m 内）抬高阈值，只压掉细折痕、外轮廓照样出线；远处阈值慢慢抬高，墨线随雾淡出，远景交给色块
//
// 光效（都在 1/4 分辨率上算，最后在墨线 pass 里一起合成）：
//   光束（丁达尔）：深度图里天空和极远处当光源（云、楼、树冠自然挡住），按和太阳的夹角衰减，
//     再朝太阳的屏幕位置做两遍径向模糊（每遍 taps 次采样，第二遍步长是第一遍的 1/taps，等效 taps² 次）。
//     太阳在画面外时照样朝它的方向拉，只是拉的长度封顶；背对太阳时按夹角淡出。
//   辉光：亮度阈值提取（4 次双线性采样正好是 4×4 块平均）+ 横竖两遍高斯，阈值高、范围小。
//   合成放在墨线之前：光加到底色上，墨线颜色从加光后的底色算，强光处再把墨线吃掉一部分（逆光轮廓发亮），
//     暗角和颗粒仍在 sRGB 编码之后。放在墨线之后的话，墨线会被整片光盖成橙色、发灰，三渲二的线条就软了。
//   叠加用滤色（screen）：1-(1-底)(1-光)，亮处不会冲成死白。
import { THREE, C } from './ctx.js';
import { ART_STYLES, getArtStyle, onArtStyle, styleDef, dropArtStyle } from './artstyle.js';

// 光效质量档。div 是光效贴图相对画布的缩小倍数，taps 是光束每遍的采样数
export const FX_LEVELS = {
  off:  { rays: false, bloom: false, taps: 8, div: 4 },
  low:  { rays: true, bloom: false, taps: 8, div: 4 },
  high: { rays: true, bloom: true, taps: 12, div: 4 },
};
// 选质量档：want 可以是 'high' | 'low' | 'off'、{ rays, bloom, taps, div } 或空（自动）
// 自动：触屏并且 CPU 核数不超过 4（多半是低端机）用 low，其余 high
export function pickFx(want){
  if (want && typeof want === 'object') return { ...FX_LEVELS.high, ...want };
  if (FX_LEVELS[want]) return { ...FX_LEVELS[want] };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 8;
  return { ...FX_LEVELS[coarse && cores <= 4 ? 'low' : 'high'] };
}

// 墨线采样步长（纹素）：深度图是最近点采样，实际只会落到整数个纹素上；DPR 1.5 时偏 1.5 个纹素正好压在两个纹素的分界上，
// 一会儿取到隔壁、一会儿取到隔两格，楼面上出一片横竖条纹。所以取整（1.5 → 2，1.25、0.85 → 1；DPR 1 和 2 不变）
const inkThick = (d) => Math.max(1, Math.round(d));

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const pass = (o) => new THREE.ShaderMaterial({ vertexShader: VERT, depthTest: false, depthWrite: false, ...o });

// fx：可选，见 FX_LEVELS；不传时等于 pickFx()
// 运行时降画质（core.js 的 createQuality）会调 setDPR 换内部分辨率、setFx 关辉光或减光束采样
export function createPost(renderer, DPR, fx){
  fx = { ...(fx || pickFx()) };
  let rt, rtA, rtB, rtC, rtD;
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // 光效关掉时绑这张 1×1 黑图，合成 pass 不用分支编译
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, cNear: { value: 0.3 }, cFar: { value: 420 },
      thick: { value: inkThick(DPR) }, pixAng: { value: 0.0005 }, ink: { value: C('#2b211d') }, night: { value: 0 },
      fogNear: { value: 110 }, fogFar: { value: 300 },
      // 光效合成：rayK 光束强度（0 关），rayCol 光束颜色，rayBand 色阶化程度（0 柔光，1 三档硬边），bloomK 辉光强度
      tRays: { value: black }, tBloom: { value: black }, rayK: { value: 0 }, rayCol: { value: C('#ffb36b') }, rayBand: { value: 0.5 }, bloomK: { value: 0 },
    },
    vertexShader: VERT,
    fragmentShader: `
      #include <packing>
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel;
      uniform float cNear, cFar, thick, pixAng, night, fogNear, fogFar; uniform vec3 ink; varying vec2 vUv;
      uniform sampler2D tRays, tBloom; uniform float rayK, rayBand, bloomK; uniform vec3 rayCol;
      float iz(vec2 uv){ float d = texture2D(tDepth, uv).x; return 1.0 / (-perspectiveDepthToViewZ(d, cNear, cFar)); }
      float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec2 o = texel * thick;
        float c = iz(vUv);
        float l = iz(vUv - vec2(o.x, 0.0)), r = iz(vUv + vec2(o.x, 0.0));
        float u = iz(vUv + vec2(0.0, o.y)), d = iz(vUv - vec2(0.0, o.y));
        float lap = abs(l + r - 2.0 * c) + abs(u + d - 2.0 * c);
        float e = lap / (c * thick * pixAng);
        // 取五个采样里最近的深度：轮廓两侧（物体和它后面的天空或远景）按物体的距离算，线不会只剩一半
        float z = 1.0 / max(max(max(l, r), max(u, d)), c);
        // 阈值倍数：3 m 内抬到 2.2 倍（只压细折痕，轮廓处深度跳变大，e 远大于阈值，照样出线）；
        // 40–140 m 慢慢抬到 1.4 倍，远处树冠内部的碎线变少，楼的折角线（e 约 2）还留着大半
        float k = mix(2.2, 1.0, smoothstep(3.0, 10.0, z)) * (1.0 + 0.4 * smoothstep(40.0, 140.0, z));
        float edge = smoothstep(0.9 * k, 2.2 * k, e);
        // 墨线随雾淡出（大气透视），最多淡掉 75%
        edge *= 1.0 - 0.75 * smoothstep(fogNear, fogFar, z);
        vec4 col = texture2D(tColor, vUv);
        // 光效：光束先压成曲线（1-e^-x，强处不过曝），再按 rayBand 往三档硬边靠（三渲二的光带）；
        // 离镜头 2 m 内的东西少挂一点光（近景人物不被糊成一片），天空本身亮，也只挂一半
        vec3 glow = vec3(0.0);
        if (rayK > 0.0){
          float rs = 1.0 - exp(-texture2D(tRays, vUv).r * 3.0);
          float rq = rs * 3.0;
          rq = (floor(rq) + smoothstep(0.35, 0.65, fract(rq))) / 3.0;
          rs = mix(rs, rq, rayBand);
          rs *= mix(0.35, 1.0, smoothstep(1.0, 8.0, z)) * mix(1.0, 0.5, step(cFar * 0.98, z));
          glow += rayCol * rs * rayK;
        }
        if (bloomK > 0.0) glow += texture2D(tBloom, vUv).rgb * bloomK;
        glow = min(glow, vec3(1.0));
        col.rgb = 1.0 - (1.0 - col.rgb) * (1.0 - glow);
        // 强光处墨线被吃掉一部分（最多 55%），逆光的树冠和窗户轮廓发亮
        edge *= 1.0 - min(max(glow.r, max(glow.g, glow.b)) * 1.2, 0.55);
        #ifdef STYLED
        // 画布最外两圈采样出界，二阶差分会多出一条假墨线，画风会把它放大成黑边，这里归零
        vec2 eb = min(vUv, 1.0 - vUv) / texel; edge *= smoothstep(thick + 0.5, thick + 1.5, min(eb.x, eb.y));
        // 画风模式：不压墨线、不加暗角颗粒，rgb 写 sRGB 显示值，a 写墨线强度，交给画风 pass 自己画（engine/styles/README.md）
        gl_FragColor = vec4(sRGBTransferOETF(vec4(clamp(col.rgb, 0.0, 1.0), 1.0)).rgb, edge * 0.92);
        return;
        #endif
        vec3 lineCol = mix(col.rgb * 0.28, ink * mix(1.0, 0.55, night), 0.55);
        col.rgb = mix(col.rgb, lineCol, edge * 0.92);
        gl_FragColor = vec4(col.rgb, 1.0);
        #include <colorspace_fragment>
        // 暗角和纸张颗粒放在 sRGB 编码之后：在线性空间里加，暗部会被编码曲线放大好几倍，夜景满屏噪点
        vec2 q = vUv - 0.5; gl_FragColor.rgb *= 1.0 - dot(q, q) * 0.34;
        float g = h2(floor(gl_FragCoord.xy * 0.5)) - 0.5;
        gl_FragColor.rgb += g * mix(0.014, 0.008, night);
      }`,
    depthTest: false, depthWrite: false,
  });

  /* ---------- 光束 ---------- */
  // 光源：每个低分辨率像素取 2×2 个深度（覆盖它那 4×4 块），天空（深度为 1）和雾远端的东西算亮；
  // 再加一点本身很亮的像素（逆光透光的树冠），乘上和太阳夹角的衰减 e^((cosA-1)·sunK)：25° 约 0.57，45° 约 0.17
  const srcMat = pass({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, cNear: { value: 0.3 }, cFar: { value: 420 },
      invProj: { value: new THREE.Matrix4() }, sunV: { value: new THREE.Vector3(0, 0, -1) }, sunK: { value: 6 },
      farA: { value: 200 }, farB: { value: 300 }, brTh: { value: 0.8 }, brK: { value: 0.3 },
    },
    fragmentShader: `
      #include <packing>
      uniform sampler2D tColor, tDepth; uniform vec2 texel; uniform mat4 invProj; uniform vec3 sunV;
      uniform float cNear, cFar, sunK, farA, farB, brTh, brK; varying vec2 vUv;
      float sky(vec2 uv){ float d = texture2D(tDepth, uv).x; return smoothstep(farA, farB, -perspectiveDepthToViewZ(d, cNear, cFar)); }
      void main(){
        float m = 0.25 * (sky(vUv + texel * vec2(-1.0, -1.0)) + sky(vUv + texel * vec2(1.0, -1.0)) + sky(vUv + texel * vec2(-1.0, 1.0)) + sky(vUv + texel * vec2(1.0, 1.0)));
        vec3 c = texture2D(tColor, vUv).rgb;
        float b = smoothstep(brTh, brTh + 0.2, dot(c, vec3(0.2126, 0.7152, 0.0722))) * (1.0 - m) * brK;
        vec4 p = invProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
        float cosA = dot(normalize(p.xyz / p.w), sunV);
        gl_FragColor = vec4((m + b) * exp((cosA - 1.0) * sunK), 0.0, 0.0, 1.0);
      }`,
  });
  // 径向模糊：从本像素朝太阳的屏幕位置采样，近处权重大（decay 逐次衰减），光从缝里出来越远越淡
  // 画面外的采样记 0。len 是拉伸长度上限（以画面高为 1），太阳在画面外很远时光束也只拉这么长
  const blurRays = (taps) => pass({
    defines: { TAPS: taps },
    uniforms: { tSrc: { value: null }, sunUV: { value: new THREE.Vector2(0.5, 1.5) }, aspect: { value: 1 }, len: { value: 0.5 }, stepDiv: { value: 1 }, jitter: { value: 1 }, decay: { value: 0.93 } },
    fragmentShader: `
      uniform sampler2D tSrc; uniform vec2 sunUV; uniform float aspect, len, stepDiv, jitter, decay; varying vec2 vUv;
      void main(){
        vec2 dv = (sunUV - vUv) * vec2(aspect, 1.0);
        float dist = length(dv);
        vec2 dir = dv / max(dist, 1e-4) / vec2(aspect, 1.0);
        float st = min(dist, len) / (float(TAPS) * stepDiv);
        // 起点按像素错开（交错梯度噪声），把采样的台阶打散；第二遍不用
        float j = jitter * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float sum = 0.0, wsum = 0.0, w = 1.0;
        for (int i = 0; i < TAPS; i++){
          vec2 p = vUv + dir * st * (float(i) + j);
          float inside = step(0.0, p.x) * step(p.x, 1.0) * step(0.0, p.y) * step(p.y, 1.0);
          sum += texture2D(tSrc, p).r * w * inside;
          wsum += w; w *= decay;
        }
        gl_FragColor = vec4(sum / wsum, 0.0, 0.0, 1.0);
      }`,
  });
  // TAPS 是编译期常量，采样数变了要换材质（第一次用时编译一次）
  let ray1, ray2;
  function makeRays(){
    if (ray1){ ray1.dispose(); ray2.dispose(); }
    ray1 = blurRays(fx.taps); ray2 = blurRays(fx.taps);
    ray2.uniforms.jitter.value = 0; ray2.uniforms.stepDiv.value = fx.taps;
  }
  makeRays();

  /* ---------- 辉光 ---------- */
  // 提取：4 次双线性采样（各偏 1 个全分辨率纹素）正好平均一个 4×4 块，小窗户、灯头不会闪
  const brightMat = pass({
    uniforms: { tColor: { value: null }, texel: { value: new THREE.Vector2() }, th: { value: 0.8 }, knee: { value: 0.18 } },
    fragmentShader: `
      uniform sampler2D tColor; uniform vec2 texel; uniform float th, knee; varying vec2 vUv;
      void main(){
        vec3 c = 0.25 * (texture2D(tColor, vUv + texel * vec2(-1.0, -1.0)).rgb + texture2D(tColor, vUv + texel * vec2(1.0, -1.0)).rgb
          + texture2D(tColor, vUv + texel * vec2(-1.0, 1.0)).rgb + texture2D(tColor, vUv + texel * vec2(1.0, 1.0)).rgb);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor = vec4(c * smoothstep(th, th + knee, l), 1.0);
      }`,
  });
  // 9 抽头高斯用 5 次线性采样；spread 放大步长（1 为标准，低分辨率上半径约 4 像素）
  const gaussMat = (dx, dy) => pass({
    uniforms: { tSrc: { value: null }, dir: { value: new THREE.Vector2(dx, dy) }, spread: { value: 1.25 } },
    fragmentShader: `
      uniform sampler2D tSrc; uniform vec2 dir; uniform float spread; varying vec2 vUv;
      void main(){
        vec2 o1 = dir * 1.3846153846 * spread, o2 = dir * 3.2307692308 * spread;
        vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270
          + (texture2D(tSrc, vUv + o1).rgb + texture2D(tSrc, vUv - o1).rgb) * 0.3162162162
          + (texture2D(tSrc, vUv + o2).rgb + texture2D(tSrc, vUv - o2).rgb) * 0.0702702703;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const gaussH = gaussMat(1, 0), gaussV = gaussMat(0, 1);

  /* ---------- 画风（engine/artstyle.js、engine/styles/） ---------- */
  // 三渲二以外的画风：墨线 pass 改画到 rtS（rgb = 无墨线的底色，a = 墨线强度），再依次画画风的 pass
  const STYLE_HEAD = `
    #include <packing>
    uniform sampler2D tToon, tPrev, tDepth; uniform vec2 texel, res; uniform float dpr, night, cNear, cFar, fogNear, fogFar, overview; uniform vec3 ink;
    uniform sampler2D tNoise; uniform mat4 invProj, camWorld;
    varying vec2 vUv;
    float viewZ(vec2 uv){ return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cNear, cFar); }
    float isSky(vec2 uv){ return step(0.99999, texture2D(tDepth, uv).x); }
    float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
    float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return texture2D(tNoise, (i + f + 0.5) / 256.0).r; }
    vec3 viewDir(vec2 uv){ vec4 v = invProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); return v.xyz / v.w; }
    vec3 worldDir(vec2 uv){ return normalize(mat3(camWorld) * viewDir(uv)); }
    vec3 worldPos(vec2 uv){ vec3 v = viewDir(uv); return (camWorld * vec4(v * (viewZ(uv) / -v.z), 1.0)).xyz; }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    vec3 toonLine(vec3 col, float e){
      vec3 inkS = pow(clamp(ink * mix(1.0, 0.55, night), 0.0, 1.0), vec3(1.0 / 2.2));
      vec3 lineCol = mix(col * 0.5, inkS, 0.55);
      return mix(col, lineCol, e);
    }
    vec3 toonFinish(vec3 c){
      vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.34;
      return c + (hash12(floor(gl_FragCoord.xy * 0.5)) - 0.5) * mix(0.014, 0.008, night);
    }
  `;
  // 值噪声的格点表（256×256 随机灰度，双线性插值）：vnoise 一次贴图采样代替四次哈希，画风里噪声用得多，集显上快不少
  let noiseTex = null;
  function getNoise(){
    if (noiseTex) return noiseTex;
    const a = new Uint8Array(256 * 256); let s = 20261129;
    for (let i = 0; i < a.length; i++){ s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s >>> 24; }
    noiseTex = new THREE.DataTexture(a, 256, 256, THREE.RedFormat);
    noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping; noiseTex.minFilter = noiseTex.magFilter = THREE.LinearFilter;
    noiseTex.unpackAlignment = 1; noiseTex.needsUpdate = true;
    return noiseTex;
  }
  const rtOpts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
  // 画风的着色器用了 WebGL2 才有的写法（整数取余、dFdx、R8 贴图）：只有 WebGL1 就全部停用，只留三渲二
  if (!renderer.capabilities.isWebGL2) for (const id of ART_STYLES.slice(1)) dropArtStyle(id);
  let rtS = null, styleId = getArtStyle(), styleKit = null;
  const styleKits = {};
  function buildKit(id){
    const def = styleDef(id);
    if (!def) return null;
    const passes = def.passes.map((p) => ({
      scale: p.scale || 1, rt: null,
      mat: pass({
        uniforms: {
          tToon: { value: null }, tPrev: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, res: { value: new THREE.Vector2() },
          dpr: { value: DPR }, night: { value: 0 }, cNear: { value: 0.3 }, cFar: { value: 420 }, fogNear: { value: 110 }, fogFar: { value: 300 },
          ink: { value: mat.uniforms.ink.value }, tNoise: { value: getNoise() }, overview: { value: 1 },
          invProj: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() },
          ...(p.uniforms || {}),
        },
        fragmentShader: STYLE_HEAD + p.frag,
      }),
    }));
    return { def, passes, ok: false };
  }
  function sizeKit(kit){
    if (!kit) return;
    freeKit(kit);
    kit.passes.forEach((p, i) => {
      if (i < kit.passes.length - 1) p.rt = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w * p.scale)), Math.max(1, Math.round(h * p.scale)), rtOpts);
    });
  }
  const freeKit = (kit) => kit?.passes.forEach((p) => { if (p.rt){ p.rt.dispose(); p.rt = null; } });
  function useStyle(id){
    const old = styleKit;
    styleId = id;
    styleKit = id === 'toon' ? null : (styleKits[id] ||= buildKit(id));
    const want = !!styleKit;
    if (old !== styleKit) freeKit(old);   // 换走的画风只留材质（切回来不用重编译），中间贴图放掉
    if (!want && rtS){ rtS.dispose(); rtS = null; }
    if (!!mat.defines?.STYLED !== want){
      mat.defines = want ? { STYLED: 1 } : {};
      mat.needsUpdate = true;
    }
    if (want && !rtS) resizeStyle();
    else if (want) sizeKit(styleKit);
  }
  function resizeStyle(){
    if (rtS){ rtS.dispose(); rtS = null; }
    if (!styleKit) return;
    rtS = new THREE.WebGLRenderTarget(w, h, rtOpts);
    sizeKit(styleKit);
  }
  function drawStyle(cur, camera, overview){
    draw(mat, rtS);
    let prev = rtS.texture;
    styleKit.passes.forEach((p, i) => {
      const su = p.mat.uniforms;
      su.tToon.value = rtS.texture; su.tPrev.value = prev; su.tDepth.value = rt.depthTexture;
      const pw = p.rt ? p.rt.width : w, ph = p.rt ? p.rt.height : h;
      su.res.value.set(pw, ph); su.texel.value.set(1 / pw, 1 / ph); su.dpr.value = DPR * (p.rt ? p.scale : 1);
      su.night.value = cur.night; su.overview.value = overview;
      su.invProj.value.copy(camera.projectionMatrixInverse); su.camWorld.value.copy(camera.matrixWorld);
      su.cNear.value = mat.uniforms.cNear.value; su.cFar.value = mat.uniforms.cFar.value;
      su.fogNear.value = mat.uniforms.fogNear.value; su.fogFar.value = mat.uniforms.fogFar.value;
      draw(p.mat, p.rt || null);
      if (p.rt) prev = p.rt.texture;
    });
    // 每种画风第一次画完查一次着色器有没有编译成功；没成功会是整屏黑，停用它并换回三渲二
    const kit = styleKit;
    if (kit.ok) return;
    const gl = renderer.getContext();
    if (gl.isContextLost()) return;
    kit.ok = true;
    const linked = (m) => { const p = renderer.properties.get(m).currentProgram?.program; return !p || gl.getProgramParameter(p, gl.LINK_STATUS) !== false; };
    if (linked(mat) && kit.passes.every((p) => linked(p.mat))) return;
    dropArtStyle(styleId);
    draw(mat, null);
  }

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);
  function draw(m, target){ quad.material = m; renderer.setRenderTarget(target); renderer.render(scene, cam); }

  // 低分辨率光效贴图：能渲染半浮点就用半浮点（暗处的光束不出色带），不行退回 8 位
  // WebGL2 里渲染到 RGBA16F 要 EXT_color_buffer_float（three 初始化时已经 getExtension）或 EXT_color_buffer_half_float；
  // RGBA16F 在 WebGL2 里本来就能线性过滤
  // （WebGL1 另外要 OES_texture_half_float）
  const ext = renderer.extensions;
  const half = renderer.capabilities.isWebGL2 ? (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'))
    : (ext.has('OES_texture_half_float') && ext.has('EXT_color_buffer_half_float'));
  const fxType = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const lowRT = (w, h) => new THREE.WebGLRenderTarget(w, h, { type: fxType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });

  // 主贴图跟画布的绘制缓冲一样大（CSS 尺寸 × DPR）；光效贴图再缩小 fx.div 倍
  let w = 1, h = 1;
  function resize(){
    w = Math.max(1, Math.floor(innerWidth * DPR)); h = Math.max(1, Math.floor(innerHeight * DPR));
    if (rt) rt.dispose();
    rt = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h) });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    rt.depthTexture.type = THREE.UnsignedIntType;
    mat.uniforms.tColor.value = rt.texture;
    mat.uniforms.tDepth.value = rt.depthTexture;
    mat.uniforms.texel.value.set(1 / w, 1 / h);
    const su = srcMat.uniforms;
    su.tColor.value = rt.texture; su.tDepth.value = rt.depthTexture; su.texel.value.set(1 / w, 1 / h);
    brightMat.uniforms.tColor.value = rt.texture; brightMat.uniforms.texel.value.set(1 / w, 1 / h);
    resizeLow();
    resizeStyle();
  }
  function resizeLow(){
    const lw = Math.max(1, Math.ceil(w / fx.div)), lh = Math.max(1, Math.ceil(h / fx.div));
    for (const t of [rtA, rtB, rtC, rtD]) if (t) t.dispose();
    rtA = rtB = rtC = rtD = null;
    mat.uniforms.tRays.value = mat.uniforms.tBloom.value = black;   // 旧贴图已释放，下一帧用到时再指过去
    if (fx.rays){ rtA = lowRT(lw, lh); rtB = lowRT(lw, lh); }
    if (fx.bloom){ rtC = lowRT(lw, lh); rtD = lowRT(lw, lh); }
    gaussH.uniforms.dir.value.set(1 / lw, 0); gaussV.uniforms.dir.value.set(0, 1 / lh);
    ray1.uniforms.aspect.value = ray2.uniforms.aspect.value = w / h;
  }
  resize();
  useStyle(styleId);
  onArtStyle(useStyle, { now: false });

  // 可调参数（主会话看截图调）：
  //   rayGain 光束总强度，rayLen 光束拉伸上限（画面高为 1），sunK 光源随夹角收窄的速度，brK 亮像素当光源的份量，
  //   rayBand 光带色阶化，bloomGain 辉光强度，bloomSpread 辉光半径
  const tune = { rayGain: 0.62, rayLen: 0.5, sunK: 6, brK: 0.3, rayBand: 0.5, bloomGain: 1.6, bloomSpread: 1.25 };
  const fwd = new THREE.Vector3(), sp = new THREE.Vector3(), tc = new THREE.Color();
  const { smoothstep } = THREE.MathUtils;

  return {
    uniforms: mat.uniforms,
    resize,
    fx, tune,
    // 换内部分辨率：画布 CSS 尺寸不变（调用方先 renderer.setPixelRatio），墨线粗细按设备像素跟着变，屏幕上看还是一样粗
    setDPR(d){
      if (d === DPR) return;
      DPR = d; mat.uniforms.thick.value = inkThick(d);
      resize();
    },
    // 改光效质量：o 是 { rays, bloom, taps } 的一部分。只重建光效贴图，主贴图不动
    setFx(o){
      const taps = fx.taps;
      Object.assign(fx, o);
      if (fx.taps !== taps) makeRays();
      resizeLow();
    },
    // opts：可选 { raysMul, overview }，raysMul 光束强度再乘一个系数（core 在全景时压低，免得整片天空的光把箱庭糊掉），overview 1 全景、0 机位（画风用）
    render(world, camera, cur, opts){
      const u = mat.uniforms;
      u.cNear.value = camera.near; u.cFar.value = camera.far;
      u.pixAng.value = THREE.MathUtils.degToRad(camera.fov) / rt.height;
      u.night.value = cur.night;
      if (world.fog){ u.fogNear.value = world.fog.near; u.fogFar.value = world.fog.far; }
      renderer.setRenderTarget(rt); renderer.render(world, camera);

      // 光束：按镜头朝向和太阳的夹角淡入（夹角 40° 以内满强度，75° 以外为 0）
      let rk = 0;
      if (fx.rays && (cur.rays || 0) > 0.003){
        camera.getWorldDirection(fwd);
        const facing = smoothstep(fwd.dot(cur.dir), 0.26, 0.77);
        rk = cur.rays * facing * (opts?.raysMul ?? 1) * tune.rayGain;
      }
      if (rk > 0.003){
        const su = srcMat.uniforms;
        su.cNear.value = camera.near; su.cFar.value = camera.far;
        su.invProj.value.copy(camera.projectionMatrixInverse);
        su.sunV.value.copy(cur.dir).transformDirection(camera.matrixWorldInverse);
        su.sunK.value = tune.sunK; su.brK.value = tune.brK; su.brTh.value = cur.bloomTh ?? 0.8;
        // 雾远端 35% 以外的东西算半个天空（远处的楼化在雾里）
        const fn = world.fog ? world.fog.near : 110, ff = world.fog ? world.fog.far : 300;
        su.farA.value = Math.min(fn + (ff - fn) * 0.65, camera.far * 0.9); su.farB.value = Math.min(ff, camera.far * 0.95);
        // 太阳的屏幕位置（uv），离得太远时夹住，只要方向
        sp.copy(cur.dir).multiplyScalar(100).add(camera.position).project(camera);
        const sx = THREE.MathUtils.clamp(sp.x * 0.5 + 0.5, -20, 21), sy = THREE.MathUtils.clamp(sp.y * 0.5 + 0.5, -20, 21);
        ray1.uniforms.sunUV.value.set(sx, sy); ray2.uniforms.sunUV.value.set(sx, sy);
        ray1.uniforms.len.value = ray2.uniforms.len.value = tune.rayLen;
        draw(srcMat, rtA);
        ray1.uniforms.tSrc.value = rtA.texture; draw(ray1, rtB);
        ray2.uniforms.tSrc.value = rtB.texture; draw(ray2, rtA);
        u.tRays.value = rtA.texture;
        // 光束颜色：太阳光晕色往太阳光色靠一点
        u.rayCol.value.copy(cur.glow).lerp(tc.copy(cur.sun), 0.3);
        u.rayBand.value = tune.rayBand;
      } else rk = 0;
      u.rayK.value = rk;

      // 辉光
      const bk = fx.bloom ? (cur.bloom || 0) * tune.bloomGain : 0;
      if (bk > 0.003){
        brightMat.uniforms.th.value = cur.bloomTh ?? 0.8;
        draw(brightMat, rtC);
        gaussH.uniforms.tSrc.value = rtC.texture; gaussH.uniforms.spread.value = tune.bloomSpread; draw(gaussH, rtD);
        gaussV.uniforms.tSrc.value = rtD.texture; gaussV.uniforms.spread.value = tune.bloomSpread; draw(gaussV, rtC);
        u.tBloom.value = rtC.texture;
      }
      u.bloomK.value = bk > 0.003 ? bk : 0;

      if (styleKit) drawStyle(cur, camera, opts?.overview ?? 1); else draw(mat, null);
    },
    style: () => styleId,
  };
}
