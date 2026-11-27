// 场景里的手绘光柱：沿太阳方向从树冠缝隙斜射到地面的半透明加色长条（三渲二动画背景里常见的「透過光」）
// 每道光柱是一个绕自身轴线转向镜头的面片（轴向公告板），全部光柱一个 InstancedBufferGeometry、一次 draw call。
// 不写深度：不进墨线（墨线只看深度），也不挡后面的东西；做深度测试，被树干、人、楼挡住的部分不画。
// 强度：cur.shafts（按时段，黄昏最强、夜里 0）× 树冠多少（冬天没叶子减弱）× 看光的角度（迎着太阳看最亮，顺光看几乎没有）。
import { THREE, mulberry32 } from './ctx.js';

const VERT = `
  attribute vec4 aShaft;   // xyz：光柱顶端（树冠缝隙处），w：宽度（米）
  attribute float aPhase;
  uniform vec3 uDir; uniform float uGround, uTime, uK, uFogFar, uSpread;
  varying vec2 vUv; varying float vFade;
  void main(){
    vec3 dir = normalize(uDir);
    // 顶端固定，长度按太阳高度算，底端总是落在地面上；太阳很低时夹住，光柱不会拉到无限长
    float len = max(aShaft.y - uGround, 0.1) / max(dir.y, 0.15);
    float s = 1.0 - uv.y;   // 0 在顶端，1 在地面
    vec3 top = aShaft.xyz;
    vec3 mid = top - dir * len * 0.5;
    vec3 toCam = normalize(cameraPosition - mid);
    vec3 side = cross(dir, toCam); float sl = length(side);
    side = sl > 1e-3 ? side / sl : vec3(1.0, 0.0, 0.0);
    // 往下越来越宽：光从缝里漏出来以后散开
    float w = aShaft.w * mix(0.7, 0.7 + uSpread, s);
    vec3 p = top - dir * len * s + side * position.x * w;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vec3 vd = normalize(p - cameraPosition);
    // 前向散射：视线越接近太阳方向越亮；顺光看只剩 12%
    float phase = mix(0.12, 1.0, smoothstep(-0.2, 0.85, dot(vd, dir)));
    // 视线和光柱平行时面片退化成一条线，淡掉
    float edgeOn = smoothstep(0.12, 0.4, sl);
    float dist = -mv.z;
    float nearF = smoothstep(1.5, 7.0, dist);
    float farF = 1.0 - smoothstep(uFogFar * 0.45, uFogFar, dist);
    float tw = 0.82 + 0.18 * sin(uTime * 0.5 + aPhase);
    vFade = uK * phase * edgeOn * nearF * farF * tw;
    vUv = vec2(position.x * 2.0, s);
  }`;
const FRAG = `
  uniform vec3 uCol; varying vec2 vUv; varying float vFade;
  void main(){
    // 横向两档：外层淡、芯亮，边缘用很窄的 smoothstep 收成硬边（不是高斯那种软雾）
    float a = abs(vUv.x);
    float across = 0.55 * (1.0 - smoothstep(0.82, 1.0, a)) + 0.45 * (1.0 - smoothstep(0.36, 0.48, a));
    // 纵向：顶端从树冠里渐出，落地前渐隐，越往下越淡
    float along = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y)) * mix(1.0, 0.6, vUv.y);
    gl_FragColor = vec4(uCol, across * along * vFade);
  }`;

// opts：
//   area：{ x: [a, b], y: [a, b], z: [a, b] }，光柱顶端在这个范围里随机取（世界坐标，米），一般放在树冠底部的缝隙高度
//   points：可选 [[x, y, z], ...]，直接给顶端位置（给了就不用 area 和 count）
//   count：光柱数量，默认 12
//   width：[最窄, 最宽]（米），默认 [0.5, 1.5]
//   spread：往下散开的程度，默认 0.7（底端宽度 = 顶端 ×(0.7 + spread)/0.7）
//   strength：总强度，默认 1（实际不透明度 = 0.22 × strength × cur.shafts × …）
//   seed：随机种子，默认 1
//   ground：地面高度，默认 app.groundY
// 返回 { mesh, uniforms }
export function addLightShafts(app, opts = {}){
  const { area, points, count = 12, width = [0.5, 1.5], spread = 0.7, strength = 1, seed = 1, ground = app.groundY } = opts;
  const rnd = mulberry32(seed), rr = (a, b) => a + (b - a) * rnd();
  const tops = points || Array.from({ length: count }, () => [rr(...area.x), rr(...area.y), rr(...area.z)]);
  const n = tops.length;
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(base.index);
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('uv', base.getAttribute('uv'));
  const sh = new Float32Array(n * 4), ph = new Float32Array(n);
  tops.forEach((t, i) => { sh.set([t[0], t[1], t[2], rr(width[0], width[1])], i * 4); ph[i] = rnd() * 6.283; });
  geo.setAttribute('aShaft', new THREE.InstancedBufferAttribute(sh, 4));
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
  geo.instanceCount = n;

  const uniforms = {
    uDir: { value: new THREE.Vector3(0, 1, 0) }, uGround: { value: ground }, uTime: { value: 0 }, uK: { value: 0 },
    uFogFar: { value: 300 }, uSpread: { value: spread }, uCol: { value: new THREE.Color('#ffb36b') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;   // 位置在着色器里算，包围盒不准
  mesh.renderOrder = 4;         // 在落叶（1）、飘落物（2、3）之后，加色混合和先后无关，只是不被它们的排序打乱
  mesh.castShadow = mesh.receiveShadow = false;
  app.world.add(mesh);

  app.onApply((cur) => {
    const leaves = THREE.MathUtils.clamp(cur.cScale ?? 1, 0, 1);
    const k = 0.22 * strength * (cur.shafts || 0) * (0.35 + 0.65 * leaves);
    uniforms.uK.value = k;
    mesh.visible = k > 0.002;   // 夜里不画，省一次 draw call
    uniforms.uDir.value.copy(cur.dir);
    uniforms.uCol.value.copy(cur.glow).lerp(cur.sun, 0.35);
    if (app.scene.fog) uniforms.uFogFar.value = app.scene.fog.far;
  });
  app.onUpdate((dt, T) => { uniforms.uTime.value = T; });
  return { mesh, uniforms };
}
