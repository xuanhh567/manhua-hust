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
import { THREE, C, reduceMotion } from './ctx.js';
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
        gl_FragColor = sRGBTransferOETF(gl_FragColor);   // 不用 colorspace_fragment：画到贴图（opts.target）时也要写 sRGB 显示值
        // 暗角和纸张颗粒放在 sRGB 编码之后：在线性空间里加，暗部会被编码曲线放大好几倍，夜景满屏噪点
        vec2 q = vUv - 0.5; gl_FragColor.rgb *= 1.0 - dot(q, q) * 0.34;
        float g = h2(floor(gl_FragCoord.xy * 0.5)) - 0.5;
        gl_FragColor.rgb += g * mix(0.014, 0.008, night);
      }`,
    depthTest: false, depthWrite: false,
  });
  // 画风用的另一份（STYLED）：参数共用一套。分成两份，换画风、泼墨转场和作画时两种都要画，不用反复重编译
  const matS = new THREE.ShaderMaterial({ uniforms: mat.uniforms, defines: { STYLED: 1 }, vertexShader: VERT, fragmentShader: mat.fragmentShader, depthTest: false, depthWrite: false });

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
    return { id, def, passes, ok: false };
  }
  function sizeKit(kit){
    freeKit(kit); kit.sized = true;
    kit.passes.forEach((p, i) => {
      if (i < kit.passes.length - 1) p.rt = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w * p.scale)), Math.max(1, Math.round(h * p.scale)), rtOpts);
    });
  }
  const freeKit = (kit) => { if (!kit) return; kit.sized = false; kit.passes.forEach((p) => { if (p.rt){ p.rt.dispose(); p.rt = null; } }); };
  // 中间贴图：正在用的画风（转场时新旧两种）才留着，其余放掉，只留材质（切回来不用重编译）
  const kitOf = (id) => id === 'toon' ? null : (styleKits[id] ||= buildKit(id));
  function syncKits(){
    let any = false;
    for (const id in styleKits){
      const kit = styleKits[id];
      if (kit && (kit === styleKit || kit === splash?.kit)){ any = true; if (!kit.sized) sizeKit(kit); } else if (kit) freeKit(kit);
    }
    if (any && !rtS) rtS = new THREE.WebGLRenderTarget(w, h, rtOpts);
    else if (!any && rtS){ rtS.dispose(); rtS = null; }
  }
  function useStyle(id){
    const from = styleId, fromKit = styleKit;
    const play = canSplash();
    if (splash && !play) endSplash();
    styleId = id; styleKit = kitOf(id);
    if (play && id !== from) startSplash(from, fromKit, id);
    syncKits();
  }
  function resizeStyle(){
    if (rtS){ rtS.dispose(); rtS = null; }
    for (const id in styleKits) if (styleKits[id]) freeKit(styleKits[id]);
    if (splash) for (const k of ['rtOld', 'rtNew']) if (splash[k]){ splash[k].dispose(); splash[k] = null; }
    syncKits();
  }
  function drawStyle(kit, cur, camera, overview, target){
    if (kit.bad){ draw(mat, target); return; }   // 查出来编译失败、还没换回三渲二（见下）
    draw(matS, rtS);
    let prev = rtS.texture;
    kit.passes.forEach((p, i) => {
      const su = p.mat.uniforms;
      su.tToon.value = rtS.texture; su.tPrev.value = prev; su.tDepth.value = rt.depthTexture;
      const pw = p.rt ? p.rt.width : w, ph = p.rt ? p.rt.height : h;
      su.res.value.set(pw, ph); su.texel.value.set(1 / pw, 1 / ph); su.dpr.value = DPR * (p.rt ? p.scale : 1);
      su.night.value = cur.night; su.overview.value = overview;
      su.invProj.value.copy(camera.projectionMatrixInverse); su.camWorld.value.copy(camera.matrixWorld);
      su.cNear.value = mat.uniforms.cNear.value; su.cFar.value = mat.uniforms.cFar.value;
      su.fogNear.value = mat.uniforms.fogNear.value; su.fogFar.value = mat.uniforms.fogFar.value;
      draw(p.mat, p.rt || target);
      if (p.rt) prev = p.rt.texture;
    });
    // 每种画风第一次画完查一次着色器有没有编译成功；没成功会是整屏黑，停用它并换回三渲二
    if (kit.ok) return;
    const gl = renderer.getContext();
    if (gl.isContextLost()) return;
    kit.ok = true;
    const linked = (m) => { const p = renderer.properties.get(m).currentProgram?.program; return !p || gl.getProgramParameter(p, gl.LINK_STATUS) !== false; };
    if (linked(matS) && kit.passes.every((p) => linked(p.mat))) return;
    kit.bad = true;
    // 玩法画到贴图时查出来的（四时同框正在拍片）：这时换画风会在玩法的拍片流程里面通知它重拍，
    //   等这一帧画完再换；这一帧和同一帧里后面几张先用三渲二
    if (target){ draw(mat, target); Promise.resolve().then(() => dropArtStyle(kit.id)); return; }
    const sp = splash;
    dropArtStyle(kit.id);
    if (!sp) draw(mat, target);   // 转场里查出来的：drawSplash 自己收场
  }
  const paint = (kit, cur, camera, overview, target) => kit ? drawStyle(kit, cur, camera, overview, target) : draw(mat, target);

  /* ---------- 泼墨转场 ---------- */
  // 换画风：先在后台编译新画风（这时一滴墨悬在画面上方），编译好、试画过一帧再落下来，在世界空间里洇开，新画风沿墨迹边缘长满全屏
  //   旧画面两种来法：live 每帧照画（桌面、高画质）；snap 只存切换前那一张，按深度反投影跟着镜头走
  //   （触屏、降过档的设备；云要重新出现的时候；连按 P 时接着眼前的混合画面往下换）
  //   三渲二换到自己画天的画风时，实心云当场就藏了，天上那块用切换前那张补（skyOnly）
  let splash = null, seen = null, splashMat = null, pickRT = null;
  const FALL = 0.24, SPREAD = 1.2;
  // 墨色和水色（sRGB）：按换到的画风
  const SPLASH_INK = { toon: ['#2b2024', '#86737c'], ink: ['#101113', '#5c5f64'], watercolor: ['#27406e', '#86abc9'], qinglv: ['#12454e', '#58a893'] };
  const srgb = (hex) => { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const canSplash = () => !!(seen && seen.n > 2 && !reduceMotion && renderer.capabilities.isWebGL2
    && typeof document !== 'undefined' && document.visibilityState === 'visible' && !renderer.getContext().isContextLost());
  function getSplashMat(){
    return splashMat ||= pass({
      uniforms: {
        tToon: { value: null }, tPrev: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, res: { value: new THREE.Vector2() },
        dpr: { value: 1 }, night: { value: 0 }, cNear: { value: 0.3 }, cFar: { value: 420 }, fogNear: { value: 110 }, fogFar: { value: 300 },
        ink: { value: mat.uniforms.ink.value }, tNoise: { value: getNoise() }, overview: { value: 1 },
        invProj: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() },
        tOld: { value: null }, tNew: { value: null }, tSnap: { value: null }, mode: { value: 0 }, vp: { value: new THREE.Matrix4() }, snapPos: { value: new THREE.Vector3() },
        cdir: { value: new THREE.Vector3() }, crt: { value: new THREE.Vector3() }, cup: { value: new THREE.Vector3() }, L: { value: 10 }, rad: { value: 0 }, age: { value: 0 }, seed: { value: 0 }, gild: { value: 0 },
        inkC: { value: new THREE.Vector3() }, washC: { value: new THREE.Vector3() }, drop: { value: new THREE.Vector4() }, hit: { value: new THREE.Vector2() },
      },
      fragmentShader: STYLE_HEAD + `
      uniform sampler2D tOld, tNew, tSnap; uniform float mode, L, rad, age, seed, gild; uniform mat4 vp; uniform vec3 snapPos, inkC, washC, cdir, crt, cup;
      uniform vec4 drop; uniform vec2 hit;   // drop：xy 墨滴在屏幕上的位置（CSS 像素）、z 半径、w 拉长；hit：落点
      vec2 turn(vec2 p){ return vec2(p.x * 0.83 - p.y * 0.56, p.x * 0.56 + p.y * 0.83); }
      float fb3(vec2 p){ return vnoise(p) * 0.55 + vnoise(turn(p) * 2.1 + 31.0) * 0.3 + vnoise(p * 4.3 + 7.0) * 0.15 - 0.5; }
      // 溅点：以落点为心的极坐标小格子里撒，大的朝外拉长成短道，轮廓被噪声咬破（不拖细丝，拖了像小虫）；夜里泥金只撒小点；返回到边的距离（CSS 像素，里面为正）
      float spots(vec2 X, float r, float cell, float dens, float lead, float sd, vec2 rag){
        float lr = log(max(r, 1.0)), an = atan(X.y, X.x), na = floor(6.2831853 * cell);
        vec2 g = vec2(an / 6.2831853 * na, lr * cell), b = floor(g - 0.5);   // 溅点不出自己那格的中间一半加一圈，查 2×2 格就够
        float best = -1e4;
        for (int i = 0; i < 4; i++){
          vec2 c = b + vec2(mod(float(i), 2.0), floor(float(i) * 0.5));
          vec2 k = vec2(mod(c.x + na, na), c.y) + sd;
          float h = hash12(k);
          if (h > dens) continue;
          vec2 o = hash22(k + 3.7), cen = c + 0.25 + o * 0.5;
          float cr = exp(cen.y / cell), q = hash12(k + 9.1), q2 = q * q;
          if (cr > rad * (1.0 + lead * (0.25 + 0.75 * o.x)) || cr < 12.0) continue;   // 墨迹走到跟前才落
          vec2 dv = (g - cen) * vec2(1.0, mix(0.95, 0.42, q)) / cell * cr;
          float R0 = cr / cell * mix(0.03, 0.24, q2 * q2) * (1.0 - 0.6 * gild);
          best = max(best, R0 * (1.0 + rag.x * 0.9 + rag.y * 0.6) - length(dv));
        }
        return best;
      }
      void main(){
        vec2 p = gl_FragCoord.xy / dpr, sz = res / dpr;
        vec3 ray = viewDir(vUv); ray = mat3(camWorld) * (ray / -ray.z);      // 深度每 1 米走的世界向量
        float z = viewZ(vUv), sky = step(cFar * 0.98, z);
        vec3 dir = normalize(ray);
        // 旧画面
        vec3 old = texture2D(tOld, vUv).rgb;
        if (mode > 0.5 && (mode < 1.5 || sky > 0.5)){
          vec4 q = vp * vec4(mix(camWorld[3].xyz + ray * z, snapPos + dir * 3000.0, sky), 1.0);
          vec2 uv = q.w > 0.0 ? q.xy / q.w * 0.5 + 0.5 : vUv;
          old = texture2D(tSnap, clamp(uv, 0.0, 1.0)).rgb;
        }
        vec3 col = old;
        if (rad > 0.0){
          // 以落点方向为心的一张平面，单位约为 CSS 像素。转镜头、走动时落点的世界位置不变，墨迹跟着走
          vec2 X = vec2(dot(dir, crt), dot(dir, cup)) / max(dot(dir, cdir), 0.12) * (sz.y * 0.5 / invProj[1][1]);
          float r = length(X); vec2 u = X / max(r, 1.0), w = X + seed * 37.0;
          // 近处的东西墨爬得慢，远处快：边缘顺着物体错开一点
          float lay = clamp(log2(min(z, 160.0) / L), -2.0, 2.0);
          float big = fb3(w / 210.0), mid = fb3(w / 62.0 + 5.0), fin = fb3(w / 17.0 + 9.0);
          // 指状的渗：按方向取噪声（绕圈连续），越往外伸得越长
          float fing = fb3(u * 1.7 + seed) * 0.7 + fb3(u * 4.6 + seed + big * 0.8) * 0.4;
          // 毛边：一绺绺朝外渗的细丝，顺着半径拉长
          vec2 fu = vec2(atan(X.y, X.x) * rad * 0.16 + mid * 3.0, r * 0.012);
          float hair = pow(1.0 - abs(vnoise(fu + seed) * 2.0 - 1.0), 3.0) * vnoise(fu * 0.3 + 60.0);
          float gk = smoothstep(20.0, 160.0, rad);
          float e = rad - r + big * 120.0 * gk + mid * mix(12.0, 52.0, gk) + fin * mix(5.0, 17.0, gk) + fing * min(rad, 620.0) * 0.42 + hair * 26.0 * gk + lay * 16.0 * gk;
          vec2 rag = vec2(fin, fb3(w / 7.0 + 21.0));
          float ed = max(spots(X, r, 5.0, 0.07, 0.35, seed, rag), spots(X, r, 12.0, 0.10, 0.6, seed + 40.0, rag));
          float spot = smoothstep(-1.5, 1.5, ed) * exp(-max(ed, 0.0) / 5.0) * exp(-max(e, 0.0) / 34.0);   // 小溅点是实墨，大的湿边深、中间透出新画风；大片墨洇过来就化开
          float em = e, e0 = max(e, 0.0);
          float damp = exp(min(max(e, ed * 4.0), 0.0) / 16.0);
          e = max(e, ed + fin * 2.0);
          float inside = smoothstep(-1.0, 1.0, e);
          // 外面一圈先受潮，颜色沉一点，毛细的墨丝往外渗
          damp *= 1.0 - inside;
          col *= mix(vec3(1.0), washC, damp * clamp(0.35 + fin * 1.6, 0.05, 0.7));
          // 里面：湿边最深，往里是一层层没干的水墨，干成新画风。墨按浓度乘上去
          vec3 nw = texture2D(tNew, vUv).rgb;
          float f = max(e0, max(ed, 0.0) * 2.4);
          float D = exp(-f / 3.2) * 0.75 + exp(-f / 13.0) * clamp(0.55 + mid * 2.2 + fin, 0.05, 1.1);
          float W = exp(-f / 70.0) * clamp(0.75 + big * 1.6 + mid * 1.5, 0.15, 1.4) + exp(-abs(f - 64.0 - mid * 90.0) / 9.0) * 0.18;   // 第二圈水痕
          float blot = (1.0 - smoothstep(0.02, 0.5, age)) * exp(-max(r - 8.0, 0.0) / (60.0 + 260.0 * age));   // 刚落下那一摊是实墨
          D = (D * 1.15 + spot * 0.6) * (1.0 - 0.4 * gild) + blot * 2.2; W *= 1.0 - 0.4 * gild;
          vec3 ab = -log(max(inkC, 0.02)), wb = -log(max(washC, 0.05));
          nw = nw * max(exp(-ab * min(D, 2.0) * 0.8 - wb * min(W, 1.6)), vec3(0.10 + 0.10 * gild));   // 实墨也透一点新画面，不是死黑
          col = mix(col, nw, inside);
          // 暗处落墨看不见：墨里掺泥金，边上一道亮沿，往里散成金屑
          if (gild > 0.0){
            float rim = exp(-abs(e - 0.6) / 1.3) * 0.85 + exp(-abs(e - 5.0 - mid * 9.0) / 1.6) * 0.30 * smoothstep(0.35, 0.6, vnoise(w * 0.12))
              + smoothstep(0.70, 0.98, vnoise(w * 0.31) * 0.6 + vnoise(turn(w) * 0.47) * 0.4) * exp(-f / 30.0) * inside * 0.9 + exp(-abs(em) / 10.0) * 0.16;
            rim *= (0.65 + 0.5 * vnoise(w * 0.03 + 7.0)) * mix(1.0, 0.6, smoothstep(0.0, 6.0, e - em));
            rim = max(rim, smoothstep(-0.8, 0.6, ed) * smoothstep(2.0, -6.0, em) * 0.8);   // 溅出去的小点是实的金
            col = 1.0 - (1.0 - col) * (1.0 - vec3(0.85, 0.70, 0.35) * clamp(rim, 0.0, 1.0) * gild);
          }
        }
        // 墨滴
        if (drop.z > 0.0){
          vec2 q = p - drop.xy; float up = max(q.y, 0.0) / (drop.z * (1.0 + drop.w));
          float rr = drop.z * (q.y > 0.0 ? sqrt(max(1.0 - up, 0.0)) * mix(1.0, 1.0 - up, 0.75) : 1.0);
          float a = q.y > 0.0 ? (up < 1.0 ? rr - abs(q.x) : -9.0) : drop.z - length(q);
          vec2 hq = (p - hit) * vec2(1.0, 2.6);
          float near = clamp(1.0 - (drop.y - hit.y) / (sz.y * 0.4), 0.0, 1.0);
          col *= 1.0 - 0.3 * near * exp(-dot(hq, hq) / (drop.z * drop.z * 2.5));   // 落点上的影子
          vec3 ic = inkC + vec3(0.5) * smoothstep(mix(0.42, 0.62, gild), 0.0, length((q - drop.z * vec2(-0.36, 0.2)) / drop.z));
          ic = mix(ic, vec3(0.85, 0.70, 0.35), gild * exp(-max(a, 0.0) / (drop.z * 0.22)) * 0.55);
          col = mix(col, ic, smoothstep(-0.7, 0.7, a) * 0.96);
          col = mix(col, vec3(0.93, 0.80, 0.47), gild * (1.0 - smoothstep(0.35, 1.25, abs(a))) * 0.95);
          float halo = length(q * vec2(1.0, q.y > 0.0 ? 1.0 / (1.0 + drop.w) : 1.0)) - drop.z;   // a 在墨滴尖以上是常数，光晕另算距离
          col += vec3(0.85, 0.70, 0.35) * gild * 0.16 * exp(-max(halo, 0.0) / (drop.z * 0.5));
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
    });
  }
  // 编译：新画风（最后一遍画到屏幕和画到贴图是两个版本，都要）和合成。一个版本一个版本来：three 只认得每份材质最后编译的那个版本好没好
  function compileFor(mats, target){
    const g = new THREE.Scene(), old = renderer.getRenderTarget();
    for (const m of mats){ const o = new THREE.Mesh(quad.geometry, m); o.frustumCulled = false; g.add(o); }
    renderer.setRenderTarget(target);
    const p = renderer.compileAsync(g, cam);
    renderer.setRenderTarget(old);
    return p;
  }
  function compileSplash(){
    const ps = styleKit ? styleKit.passes.map((p) => p.mat) : [mat], last = ps[ps.length - 1], one = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    // 中间几遍只画到贴图，最后一遍两个版本；three 的着色器对象同一段代码只编译一次，重复要不花钱
    return compileFor([...ps, ...(styleKit ? [matS] : [])], one)
      .then(() => compileFor([last, getSplashMat()], null)).then(() => one.dispose(), () => one.dispose());
  }
  // 鼠标移到「画风」按钮上（或键盘停在它上面）时，趁空把转场要用的两份合成材质编译好、真正用一次（画完马上被这一帧盖掉），
  //   第一次换画风时墨滴立刻就能出来。不在开页时自动做：一直用三渲二的人不该为用不上的转场卡一下；触屏点下去就换了，预热来不及，不做
  let warm = 0, warmRT = null, wantWarm = false;
  const styleBtn = typeof document !== 'undefined' ? document.getElementById('artstyle') : null;
  if (styleBtn){
    styleBtn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') wantWarm = true; });
    styleBtn.addEventListener('focus', () => { try { if (styleBtn.matches(':focus-visible')) wantWarm = true; } catch (e){} });
  }
  function prewarm(){
    warm = 1; warmRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    const next = () => { warm = 2; };
    try { compileFor([mat, matS], warmRT).then(() => compileFor([getSplashMat()], null)).then(() => setTimeout(next, 600), next); } catch (e){ next(); }
  }
  function warmUse(){
    warm = 3;
    draw(mat, warmRT); draw(matS, warmRT); draw(getSplashMat(), null);
    warmRT.dispose(); warmRT = null;
  }
  function waitReady(sp){
    const tag = sp.tag = {};
    sp.ready = sp.asked = false;
    const ok = () => { if (splash === sp && sp.tag === tag) sp.ready = true; };
    sp.ask = () => { sp.asked = true; try { compileSplash().then(ok, ok); } catch (e){ ok(); } };
  }
  function startSplash(from, fromKit, id){
    let sp = splash;
    if (sp && sp.phase === 'wait'){           // 墨还没落：改主意就换个目标；换回原来的就算了
      if (id === sp.from){ endSplash(); return; }
      sp.to = id; chooseMode(sp); waitReady(sp);
      return;
    }
    const snap = new THREE.WebGLRenderTarget(w, h, rtOpts), vp = seen.vp.clone(), pos = seen.pos.clone();
    const n = { phase: 'wait', hung: 0, from, to: id, kit: fromKit, snap, vp, pos, t: 0, last: performance.now(), seed: Math.random() * 60, rtOld: null, rtNew: null, chain: !!sp };
    if (sp){                                  // 正洇到一半：眼前的混合画面就是旧画面，接着落下一滴
      const u = splashMat.uniforms; u.drop.value.z = 0;
      draw(splashMat, snap);
      n.kit = null;
      for (const k of ['snap', 'rtOld', 'rtNew']) sp[k]?.dispose();
    } else paint(fromKit, seen.cur, seen.camera, seen.overview, snap);
    n.gild = darkAt(snap);
    splash = n; chooseMode(n);
    waitReady(n);
  }
  // 墨滴经过、落下的地方暗不暗（0–1）：暗就换泥金
  function darkAt(t){
    const b = new Uint8Array(8 * 8 * 4); let s = 0, n = 0;
    try {
      for (const [x, y] of [[0.5, 0.78], [0.5, 0.6], [0.5, 0.45], [0.42, 0.45], [0.58, 0.45]]){
        renderer.readRenderTargetPixels(t, Math.max(0, Math.floor(w * x) - 4), Math.max(0, Math.floor(h * y) - 4), 8, 8, b);
        for (let i = 0; i < b.length; i += 4){ s += b[i] * 0.299 + b[i + 1] * 0.587 + b[i + 2] * 0.114; n++; }
      }
    } catch (e){ return 0; }
    return n ? 1 - THREE.MathUtils.smoothstep(s / n / 255, 0.20, 0.34) : 0;
  }
  function chooseMode(sp){
    const oldNo = !!styleDef(sp.from)?.noClouds, newNo = !!styleDef(sp.to)?.noClouds;
    const low = coarse || !fx.bloom || DPR < Math.min(window.devicePixelRatio || 1, 2) - 0.01 || seen.ms > 24;
    sp.mode = sp.chain || low || (oldNo && !newNo) ? 1 : !oldNo && newNo ? 2 : 0;
    sp.kit = sp.mode === 1 ? null : kitOf(sp.from);   // 只用快照：旧画风不再画了，中间贴图可以放掉
  }
  function endSplash(){
    const sp = splash; splash = null;
    if (!sp) return;
    for (const k of ['snap', 'rtOld', 'rtNew']) sp[k]?.dispose();
    syncKits();
  }
  // 落点：画面中心偏下打到的世界点（取一小片深度的中间值，免得正好落在一根细枝上）
  function pickCenter(camera, out){
    const u = splashMat.uniforms, n = 5;
    pickRT ||= { rt: new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), buf: new Uint8Array(n * n * 4),
      mat: pass({ uniforms: { tDepth: u.tDepth }, fragmentShader: `#include <packing>
        uniform sampler2D tDepth; varying vec2 vUv; void main(){ gl_FragColor = packDepthToRGBA(texture2D(tDepth, vec2(0.5, 0.45) + (vUv - 0.5) * 0.08).x); }` }) };
    let z = 1;
    try {
      draw(pickRT.mat, pickRT.rt);
      renderer.readRenderTargetPixels(pickRT.rt, 0, 0, n, n, pickRT.buf);
      const b = pickRT.buf, a = [];
      for (let i = 0; i < n * n * 4; i += 4) a.push((255 / 256) * (b[i] / (255 * 256 ** 3) + b[i + 1] / (255 * 256 ** 2) + b[i + 2] / (255 * 256) + b[i + 3] / 255));
      z = a.sort((x, y) => x - y)[a.length >> 1];
    } catch (e){}
    out.set(0, -0.1, Math.min(z, 0.99999) * 2 - 1).unproject(camera).sub(camera.position);
    out.setLength(z > 0.99999 ? 60 : THREE.MathUtils.clamp(out.length(), 2.5, 200)).add(camera.position);
  }
  const sv = new THREE.Vector3();
  const rest = (cur, camera, overview) => { if (splash) drawSplash(cur, camera, overview); else paint(styleKit, cur, camera, overview, null); };
  function drawSplash(cur, camera, overview){
    const sp = splash, now = performance.now();
    sp.t += Math.min(now - sp.last, 50) / 1000; sp.last = now;
    if (renderer.getContext().isContextLost()){ endSplash(); paint(styleKit, cur, camera, overview, null); return; }
    const u = getSplashMat().uniforms;
    if (sp.mode !== 1){
      sp.rtOld ||= new THREE.WebGLRenderTarget(w, h, rtOpts);
      paint(sp.kit, cur, camera, overview, sp.rtOld);
    }
    u.tDepth.value = rt.depthTexture; u.cNear.value = camera.near; u.cFar.value = camera.far;
    u.texel.value.set(1 / w, 1 / h); u.res.value.set(w, h); u.dpr.value = DPR;
    u.invProj.value.copy(camera.projectionMatrixInverse); u.camWorld.value.copy(camera.matrixWorld);
    // 墨滴先画出来两帧再去编译：有的驱动编译时整个页面会顿一下，那时墨正悬着
    if (sp.phase === 'wait' && !sp.asked && ++sp.hung > 3) sp.ask();
    if (sp.phase === 'wait' && sp.t > 0.2 && (sp.ready || sp.t > 3)){
      // 先试画一帧：屏幕和贴图两个版本都真正用一次，卡顿藏在墨落下之前
      sp.rtNew ||= new THREE.WebGLRenderTarget(w, h, rtOpts);
      const to = sp.to;
      paint(styleKit, cur, camera, overview, null);
      if (splash !== sp || sp.to !== to) return rest(cur, camera, overview);   // 编译失败，已经换回三渲二
      pickCenter(camera, sp.center = new THREE.Vector3());
      sp.phase = 'run'; sp.t0 = sp.t; sp.last = performance.now();
    }
    let rad = 0, age = 0;
    const W = w / DPR, H = h / DPR;
    if (sp.phase === 'run'){
      sp.rtNew ||= new THREE.WebGLRenderTarget(w, h, rtOpts);
      paint(styleKit, cur, camera, overview, sp.rtNew);
      if (splash !== sp) return rest(cur, camera, overview);
      // 落点方向的一套坐标
      const d = u.cdir.value.copy(sp.center).sub(camera.position); u.L.value = d.length(); d.normalize();
      u.crt.value.crossVectors(d, sv.set(0, 1, 0)); if (u.crt.value.lengthSq() < 1e-4) u.crt.value.set(1, 0, 0); u.crt.value.normalize();
      u.cup.value.crossVectors(u.crt.value, d);
      const pf = H * 0.5 * camera.projectionMatrix.elements[5];
      const far = (x, y) => { sv.set(x, y, 0.5).unproject(camera).sub(camera.position).normalize(); const k = pf / Math.max(sv.dot(d), 0.12); return Math.hypot(sv.dot(u.crt.value), sv.dot(u.cup.value)) * k; };
      const rMax = Math.max(far(-1, -1), far(1, -1), far(-1, 1), far(1, 1));
      age = sp.t - sp.t0 - FALL;
      if (age > 0){
        const x = Math.min(age / SPREAD, 1), m = Math.min(W, H);
        // 落地先炸开一摊，顿一下，再一路洇满
        rad = m * 0.085 * (1 - Math.exp(-x * 22)) + (rMax * 1.5 + 260) * Math.pow(x, 2.1);
      }
      if (age >= SPREAD){ endSplash(); paint(styleKit, cur, camera, overview, null); return; }
    }
    u.tOld.value = (sp.rtOld || sp.snap).texture; u.tNew.value = (sp.rtNew || sp.snap).texture; u.tSnap.value = sp.snap.texture;
    u.mode.value = sp.mode; u.vp.value.copy(sp.vp); u.snapPos.value.copy(sp.pos);
    u.rad.value = rad; u.age.value = Math.max(age, 0); u.seed.value = sp.seed; u.gild.value = sp.gild || 0;
    const ic = SPLASH_INK[sp.to] || SPLASH_INK.ink;
    if (sp.col !== sp.to){ sp.col = sp.to; u.inkC.value.copy(srgb(ic[0])); u.washC.value.copy(srgb(ic[1])); }
    // 墨滴：先在上方凝出来，编译好了再落；落点跟着世界走
    const r = THREE.MathUtils.clamp(Math.min(W, H) * 0.017, 7, 15);
    let hx = 0, hy = -0.1;
    if (sp.center){ sv.copy(sp.center).project(camera); hx = sv.x; hy = sv.y; }
    const px = (hx * 0.5 + 0.5) * W, py = (hy * 0.5 + 0.5) * H, top = Math.min(py + H * 0.34, H * 0.9);
    u.hit.value.set(px, py);
    if (age > 0 || (sp.phase === 'run' && sp.t - sp.t0 >= FALL)) u.drop.value.z = 0;
    else {
      const k = sp.phase === 'run' ? (sp.t - sp.t0) / FALL : 0, grow = Math.min(sp.t / 0.2, 1), g2 = grow * (2 - grow);
      u.drop.value.set(px, top + (py - top) * k * k, r * g2, 0.9 + 2.6 * k);
    }
    draw(splashMat, null);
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
  styleKit = kitOf(styleId);
  resize();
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
    // opts：可选 { raysMul, overview, target }，target 画到这张贴图（尺寸要等于 post.size()，写 sRGB 显示值），缺省画到屏幕；
    //   raysMul 光束强度再乘一个系数（core 在全景时压低，免得整片天空的光把箱庭糊掉），overview 1 全景、0 机位（画风用）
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

      const target = opts?.target || null, overview = opts?.overview ?? 1;
      // 泼墨转场只在平时直接画到屏幕时播；玩法接管画面（画到贴图）时立刻换完
      seen = target ? null : seen || { vp: new THREE.Matrix4(), pos: new THREE.Vector3(), n: 0, ms: 0, at: 0 };
      if (target && splash) endSplash();
      if (warm === 2 && !target && !splash) warmUse();
      if (splash) drawSplash(cur, camera, overview);
      else if (styleKit) drawStyle(styleKit, cur, camera, overview, target);
      else draw(mat, target);
      if (seen){
        const now = performance.now(), dt = Math.min(now - seen.at, 100); seen.at = now; seen.ms += (dt - seen.ms) * 0.06;   // 平滑的帧时间：慢的机器转场只存一张旧画面
        seen.n++; seen.cur = cur; seen.camera = camera; seen.overview = overview; seen.pos.copy(camera.position);
        seen.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        if (wantWarm && seen.n >= 180 && !warm && !splash && canSplash()) prewarm();
      }
    },
    // 把刚渲染的世界按三渲二的底色画到 target（rgb 没有墨线、暗角、颗粒，a 是墨线强度），作画取线稿用。要在 render 之后调
    toonBase(target){ draw(matS, target); },
    // 正在泼墨换画风
    splashing: () => !!splash,
    style: () => styleId,
    size: () => ({ w, h, dpr: DPR }),
    depth: () => rt.depthTexture,   // 刚渲染完的世界深度
    // 全屏画一个材质到 target（null 是屏幕）。材质用 post.pass({ uniforms, fragmentShader }) 建，有 varying vUv
    pass, draw,
  };
}
