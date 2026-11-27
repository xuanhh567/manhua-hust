// 湿地面：给路面材质（MeshToonMaterial）加石砖缝、积水、雨后变暗、天光反光、涟漪，
// 以及招牌和橱窗在地上的竖向拉长倒影、橱窗洒到地上的暖光。
// 全在片元着色器里按解析式算，不用反射相机和额外渲染：
//   倒影：从片元沿「镜面反射后的视线」射出去，和登记过的竖直发光矩形（招牌、橱窗所在的立面）求交；
//         命中矩形就加上它的颜色。命中点的高度允许超出矩形上沿一大截，倒影就朝镜头方向拉长，像湿路面上的光柱；
//         再用横向的碎纹把光柱切成一段一段（三渲二常见的画法），颜色分两档硬边，不做平滑渐变。
//         竖杆（路灯）不切段：灯头的倒影是一道连续的光柱，从灯杆脚连到灯头的镜像，再往镜头方向拉长、渐淡，
//         边缘柔和、沿长度只有低频的轻微摆动（切成一段段的短竖块远看像地上站着的小人）。
//   洒光：立面前方一定深度内的地面加两档硬边暖光（和 props.js 的路灯光池同一个思路）。
// 和材质已有的 onBeforeCompile 串联；props.js 的 addLampPools 也是串联写法，两者谁先谁后都行（建议先 wetGround 再 addLampPools）。
import { THREE, C } from './ctx.js';
import { SNOW } from './season.js';

const MAX_SRC = 48;
// 光源表（世界坐标）：
//   A = (类型, 平面坐标, u0, u1)：类型 0 是 x = 常数的立面（u 是 z），1 是 z = 常数的立面（u 是 x），2 是竖杆（路灯，u0/u1 是杆的 x、z）
//   B = (y0, y1, 洒光深度或竖杆半径, 立面朝向 ±1)
//   Cc = 颜色（已乘亮度）
const A = Array.from({ length: MAX_SRC }, () => new THREE.Vector4(0, 1e5, 0, 0));
const B = Array.from({ length: MAX_SRC }, () => new THREE.Vector4(0, 0, 0, 1));
const Cc = Array.from({ length: MAX_SRC }, () => new THREE.Color(0, 0, 0));
const base = Cc.map(() => new THREE.Color(0, 0, 0));   // 登记时的颜色；Cc 每帧按开灯程度缩放
const kind = [];                                        // 'sign' | 'window' | 'lamp'，夜里亮的程度不同
let n = 0;

export const wetU = {
  uSrcA: { value: A }, uSrcB: { value: B }, uSrcC: { value: Cc }, uSrcN: { value: 0 },
  uWet: { value: 0 },        // 湿的程度 0–1（下雨时 1）
  uRainT: { value: 0 },      // 涟漪动画时间
  uRipple: { value: 0 },     // 涟漪强度（正在下雨才有）
  uSheen: { value: C('#000000') },   // 天光反光色（掠射角）
  uSnowCover: { value: 0 }, uSnowCol: { value: SNOW },
};

// 登记一个会在湿地上映出倒影的发光矩形。
//   立面：{ axis: 'x' | 'z', plane, u0, u1, y0, y1, color, spill = 0, facing = ±1, kind = 'sign' }
//     axis 'x'：矩形在 x = plane 的竖直面上，u 是 z 范围；axis 'z'：矩形在 z = plane 上，u 是 x 范围
//     spill > 0 时，立面前方（facing 一侧）spill 米内的地面有暖光
//   竖杆：{ pole: [x, z], y0, y1, r, color, kind = 'lamp' }
export function addReflector(o){
  if (n >= MAX_SRC){ console.warn(`湿地面倒影最多 ${MAX_SRC} 个光源，多出的不画`); return; }
  if (o.pole){
    A[n].set(2, 0, o.pole[0], o.pole[1]);
    B[n].set(o.y0, o.y1, o.r || 0.25, 1);
  } else {
    A[n].set(o.axis === 'x' ? 0 : 1, o.plane, Math.min(o.u0, o.u1), Math.max(o.u0, o.u1));
    B[n].set(o.y0, o.y1, o.spill || 0, o.facing || 1);
  }
  base[n].set(o.color);
  kind[n] = o.kind || (o.pole ? 'lamp' : 'sign');
  n++;
  wetU.uSrcN.value = n;
}

// 每帧由场景调用：wet 湿度、rain 雨势（涟漪）、lights 店铺开灯程度（0–1）、sheen 天光反光色、snow 积雪覆盖
export function setWet({ wet, rain, lights, sheen, snow, t }){
  wetU.uWet.value = wet;
  wetU.uRipple.value = rain;
  wetU.uRainT.value = t;
  wetU.uSnowCover.value = snow;
  if (sheen) wetU.uSheen.value.copy(sheen);
  for (let i = 0; i < n; i++){
    // 白天招牌不亮，倒影也没有；路灯黄昏才开
    const k = kind[i] === 'window' ? lights * 0.9 + 0.1 * Math.min(1, lights * 4) : lights;
    Cc[i].copy(base[i]).multiplyScalar(k);
  }
}

// 给地面材质打补丁。opts：
//   tile: [长, 宽]（米），石砖尺寸，长边沿 x，隔行错开半块；0 表示不画砖缝
//   puddle：积水斑的比例（0–1），refl：倒影强度，stretch：倒影往镜头方向拉长的倍数
//   snow：冬天按 setWet({ snow }) 混积雪色；水面（河、池）传 false，冬天不会变成雪地
export function wetGround(mat, { tile = [1.2, 0.6], puddle = 0.35, refl = 1, stretch = 2.2, snow = true } = {}){
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey
    ? ((src) => () => src)(prev.toString())
    : mat.customProgramCacheKey.bind(mat);
  const f = (x) => Number(x).toFixed(3);
  const key = `|wet${f(tile[0])},${f(tile[1])},${f(puddle)},${f(refl)},${f(stretch)}${snow ? '' : ',nosnow'}`;
  mat.onBeforeCompile = function(sh, renderer){
    prev.call(this, sh, renderer);
    Object.assign(sh.uniforms, wetU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 wetW = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wetW = instanceMatrix * wetW;
  #endif
  vWetW = (modelMatrix * wetW).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec4 uSrcA[${MAX_SRC}];
uniform vec4 uSrcB[${MAX_SRC}];
uniform vec3 uSrcC[${MAX_SRC}];
uniform int uSrcN;
uniform float uWet, uRainT, uRipple, uSnowCover;
uniform vec3 uSheen, uSnowCol;
varying vec3 vWetW;
float wetHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wetNoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wetHash(i), wetHash(i + vec2(1.0, 0.0)), f.x), mix(wetHash(i + vec2(0.0, 1.0)), wetHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
      // 砖缝、每块砖的深浅、积水斑、变暗、积雪：插在 color_fragment 之后（diffuseColor 已经有材质色）
      .replace('#include <color_fragment>', `#include <color_fragment>
  float wetPud = 0.0;
  {
    ${tile[0] > 0 ? `vec2 tp = vWetW.xz / vec2(${f(tile[0])}, ${f(tile[1])});
    tp.x += mod(floor(tp.y), 2.0) * 0.5;
    vec2 tc = floor(tp), tf = fract(tp);
    vec2 gw = 0.022 / vec2(${f(tile[0])}, ${f(tile[1])});
    float grout = 1.0 - step(gw.x, tf.x) * step(tf.x, 1.0 - gw.x) * step(gw.y, tf.y) * step(tf.y, 1.0 - gw.y);
    diffuseColor.rgb *= (0.92 + 0.12 * wetHash(tc)) * (1.0 - 0.35 * grout);` : ''}
    // 积水斑：低频噪声取阈值，硬边
    float pn = wetNoise(vWetW.xz * 0.32) * 0.65 + wetNoise(vWetW.xz * 1.1 + 7.0) * 0.35;
    wetPud = step(${f(1 - puddle)}, pn) * uWet;
    diffuseColor.rgb *= mix(1.0, 0.56 - 0.14 * wetPud, uWet);
    ${snow ? 'diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCol, uSnowCover * (1.0 - 0.5 * wetPud));' : '// 水面：不积雪'}
  }`)
      // 倒影、洒光、天光、涟漪：加在自发光上，不受光照影响
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (uWet > 0.001 || uSrcN > 0){
    vec3 Vd = normalize(vWetW - cameraPosition);
    vec3 Rd = vec3(Vd.x, -Vd.y, Vd.z);
    float camD = length(vWetW.xz - cameraPosition.xz);
    // 涟漪：每 0.45 m 一格，格里一圈往外扩的细环
    float ring = 0.0;
    // 涟漪只画在近处（远了细环会闪成噪点）
    if (uRipple > 0.001 && camD < 22.0){
      vec2 rp = vWetW.xz / 0.45, rc = floor(rp), rf = fract(rp) - 0.5;
      float h = wetHash(rc), ph = fract(uRainT * (0.9 + 0.5 * h) + h * 7.0);
      vec2 ctr = vec2(wetHash(rc + 3.1), wetHash(rc + 5.7)) * 0.5 - 0.25;
      ring = step(abs(length(rf - ctr) - ph * 0.42), 0.035) * (1.0 - ph) * step(0.55, h) * uRipple * (1.0 - smoothstep(12.0, 22.0, camD));
    }
    // 倒影被涟漪和风吹的水面揉皱：横向偏一点；离得越远偏得越多
    float wob = (wetNoise(vec2(vWetW.x * 2.3, vWetW.z * 2.3) + uRainT * 0.8) - 0.5) * 0.22;
    float wetK = uWet * (0.6 + 0.4 * wetPud);
    vec3 refl = vec3(0.0), reflP = vec3(0.0), spill = vec3(0.0);
    for (int i = 0; i < ${MAX_SRC}; i++){
      if (i >= uSrcN) break;
      vec4 a = uSrcA[i], b = uSrcB[i]; vec3 c = uSrcC[i];
      if (c.r + c.g + c.b < 0.002) continue;
      if (a.x < 1.5){
        bool ax = a.x < 0.5;
        float pc = ax ? vWetW.x : vWetW.z, pu = ax ? vWetW.z : vWetW.x;
        float rc = ax ? Rd.x : Rd.z, ru = ax ? Rd.z : Rd.x;
        float side = (pc - a.y) * b.w;   // 片元在立面前方为正
        if (b.z > 0.0 && side > 0.0 && side < b.z){
          float inU = step(a.z + 0.15, pu) * step(pu, a.w - 0.15);
          spill += c * inU * (0.2 + 0.18 * step(side, b.z * 0.45));
        }
        if (side > 0.0 && abs(rc) > 1e-4){
          float t = (a.y - pc) / rc;
          if (t > 0.0){
            float hy = vWetW.y + Rd.y * t;
            // 积水里几乎是镜面（只被涟漪揉一点）；积水外的湿砖面倒影糊成竖向光柱
            float hu = pu + ru * t + wob * mix(0.4 + t * 0.12, 0.15 + t * 0.03, wetPud);
            float inU = step(a.z, hu) * step(hu, a.w);
            float inR = step(b.x, hy) * step(hy, b.y);
            float y1 = b.y + (b.y - b.x + 1.2) * ${f(stretch)};
            float inS = step(b.x - 0.25, hy) * step(hy, y1);
            // 竖向条纹 + 横向碎纹：光柱被切成一段一段
            float streak = step(0.38, wetNoise(vec2(hu * 5.0, hy * 0.35)));
            float dash = step(0.32, wetNoise(vec2(hu * 1.7, camD * 4.5 + floor(hy * 0.6))));
            float dry = (inR * 0.55 + inS * 0.4) * streak * mix(0.35, 1.0, dash);
            refl += c * inU * mix(dry, inR * 0.95 + inS * 0.25 * dash, wetPud) / (1.0 + t * 0.05);
          }
        }
      } else {
        // 竖杆（路灯灯头）：反射视线在水平面上离灯杆最近的地方，看那里的高度 hy 落在光柱的哪一段：
        //   [y0, y1] 是灯头的镜像（最亮）；往上（地面上更靠近镜头）拉长到 yS 渐淡；往下一直连到灯杆脚（hy = 地面），较暗
        //   宽度方向是柔和的两档（亮芯 + 外晕），沿长度只做低频的轻微左右摆动，不切段
        vec2 d2 = a.zw - vWetW.xz, r2 = Rd.xz;
        float rl2 = dot(r2, r2);
        if (rl2 > 1e-6){
          float t = dot(d2, r2) / rl2;
          if (t > 0.0){
            vec2 e2 = d2 - r2 * t;
            float side = dot(e2, vec2(-r2.y, r2.x)) * inversesqrt(rl2);   // 带符号的横向偏移
            float hy = vWetW.y + Rd.y * t;
            float yS = b.y + (b.y - b.x + 1.0) * ${f(stretch)};
            float up = 1.0 - smoothstep(b.y, yS, hy);                       // 往镜头方向渐淡
            float down = mix(0.28, 1.0, smoothstep(b.x - 0.6, b.x, hy)) * smoothstep(vWetW.y - 0.05, vWetW.y + 0.25, hy);   // 往灯杆脚：暗一档，连到杆脚
            float prof = hy > b.y ? up : down;
            if (prof > 0.001){
              float sway = (wetNoise(vec2(hy * 0.9 + a.z * 3.1, uRainT * 0.5 + a.w)) - 0.5) * 0.7 + wob * 0.25;
              float w = b.z * (1.0 + t * 0.02) * mix(0.6, 1.0, prof);
              float ao = abs(side + sway * b.z);
              float halo = 1.0 - smoothstep(w * 0.5, w, ao);
              float core = 1.0 - smoothstep(w * 0.18, w * 0.38, ao);
              reflP += c * prof * (0.4 * halo + 0.6 * core);
            }
          }
        }
      }
    }
    // 天光：掠射角时地面映出天色，两档硬分
    float graze = 1.0 + Vd.y;
    vec3 sheen = uSheen * (step(0.9, graze) * 0.5 + step(0.965, graze) * 0.5);
    totalEmissiveRadiance += (refl * ${f(refl)} * (1.0 - 0.45 * ring) + sheen + uSheen * ring * 1.6) * wetK;
    // 路灯光柱不跟积水斑的硬边一起明暗跳变（否则又被切成一块块）
    totalEmissiveRadiance += reflP * ${f(refl)} * (1.0 - 0.3 * ring) * uWet * 0.85;
    totalEmissiveRadiance += spill * diffuseColor.rgb * 1.3 * (1.0 + 0.5 * wetK);
  }`);
  };
  mat.customProgramCacheKey = function(){ return prevKey() + key; };
  mat.needsUpdate = true;
  return mat;
}
