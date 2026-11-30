# 画风模块

画风只换后期：场景照常渲染、照常算光束辉光和墨线，然后交给画风的几个全屏 pass 重新上色。
默认的三渲二（`toon`）不走这里，和原来一模一样。

切换：网址 `?style=<id>`（截图用，不记住）、键盘 `P` 轮换（记进 localStorage）。见 `engine/artstyle.js`。

## 写一个画风

`engine/styles/<id>.js`：

```js
export default {
  id: 'ink',            // 网址参数用，小写字母、数字、连字符
  label: '水墨',        // 提示条上显示
  noClouds: true,       // 可选：藏起三渲二的实心云，天由画风自己画
  passes: [             // 按顺序画；最后一个直接画到屏幕，前面的画到中间贴图
    { frag: `void main(){ ... gl_FragColor = vec4(rgb, 1.0); }`,
      uniforms: { uK: { value: 1 } },  // 可选，自己的参数
      scale: 1 },                       // 可选，中间贴图相对画布的缩小倍数（0.5 = 半分辨率），最后一个 pass 忽略
  ],
};
```

然后在 `index.js` 里 import 并加进 `STYLES`。

## 每个 pass 都能用的东西（自动加在 frag 前面）

- `uniform sampler2D tToon`
  - 三渲二底色。rgb 是光照、雾、光束、辉光都合成好的颜色，已经是 sRGB 显示值（0–1）。
  - **没有墨线、暗角和纸张颗粒**；a 是墨线强度（0–1，三渲二会按这个量把墨线压上去）。
- `uniform sampler2D tPrev`：上一个 pass 的输出，第一个 pass 时等于 tToon。
- `uniform sampler2D tDepth`：深度贴图（最近点采样），用下面的 `viewZ()` 读成米。
- 尺寸和分辨率：
  - `uniform vec2 texel`、`uniform vec2 res`：画布的 1/像素 和 像素尺寸（全分辨率）。
  - `uniform float dpr`：内部分辨率倍数（运行时自动降画质会在 2 → 1 之间变）。
  - **笔触、网点、排线的大小要按 CSS 像素算**：`gl_FragCoord.xy / dpr`，不然降画质时图案会突然变粗。
- 场景参数：
  - `uniform float night`：0 白天，1 夜里。
  - `uniform float cNear, cFar, fogNear, fogFar`。
  - `uniform vec3 ink`：场景墨色（线性）。
  - `uniform float overview`：1 全景，0 机位、漫游、自由视角，飞行途中随雾缓变。
- 镜头：`uniform mat4 invProj, camWorld`，配套 `vec3 worldDir(vec2 uv)`（这个像素的世界方向，单位向量）和 `vec3 worldPos(vec2 uv)`（世界坐标，米）。天上的图案、跟着物体走的图案用它们定位，转镜头时才不会贴在屏幕上滑。
- `uniform sampler2D tNoise`：噪声格点表，`vnoise()` 在用，一般不用直接碰。
- `varying vec2 vUv`
- 辅助函数：
  - `float viewZ(vec2 uv)`：离镜头的距离（米）。
  - `float isSky(vec2 uv)`：天空为 1。
  - `float luma(vec3 c)`：亮度。
  - `float hash12(vec2 p)`、`vec2 hash22(vec2 p)`：哈希。
  - `float vnoise(vec2 p)`：值噪声，0–1，一次贴图采样，格点每 256 个重复。
  - `float fbm(vec2 p)`：4 层值噪声。
  - `vec3 toonLine(vec3 col, float e)`：用三渲二原来的配方把墨线压到 col 上。
  - `vec3 toonFinish(vec3 c)`：三渲二原来的暗角和颗粒。
  - 两个函数都按 sRGB 显示值算。

输出写 `gl_FragColor`，按 sRGB 显示值写（不要再做颜色空间转换）。

## 规矩

- 不要用时间做动画，静帧不能闪。纸纹固定在屏幕上（纸不动）；天上的图案、大块色斑和笔触要用 `worldDir` / `worldPos` 或墨色本身定位，固定在屏幕上的话转镜头会像隔着纱窗看。
- 画面里有：
  - 白天、黄昏、夜里、雨夜，夜里有路灯和窗户辉光。
  - 雪景、近景树冠、远景楼、水面倒影。
  - 都要能看，不要只调一个白天截图。
- 性能：每个 pass 每像素的采样数控制在 ~40 次以内，大半径模糊放到 `scale: 0.5` 的 pass 里做。
