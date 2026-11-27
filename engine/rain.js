// 雨：雨丝（冬天换成雪花）、阴天、「下雨 / 下雪」开关
// 雨丝是一个合并好的静态几何（每根 4 个顶点），下落、循环和朝向镜头全在顶点着色器里算，每帧只改几个 uniform，CPU 不碰顶点。
//   每根雨丝在一个跟着镜头走的盒子里循环（取模），所以数量固定、到哪儿都有雨；盒子边上和离镜头太近的淡出，看不出边界。
//   宽度至少约 1 个像素：远处的雨丝不会闪烁消失，但会按比例变淡，整体密度不变。
//   不写深度（不进描边，不会被描成黑线），照常做深度测试，会被楼、伞、人挡住；普通透明混合，画在其他透明物体之后。
// 两层：近层在镜头前方的小盒子里（进机位、漫游时是主角），远层罩住整个场景（全景时用）。按镜头离场景中心的距离交替淡入淡出。
// 开关：天气按钮插在界面下方的「漫游」前面，网址里带 rain 或 dry 可以直接指定；不按时自动：白天不下，黄昏和夜里下；冬天换成下雪。
import { THREE, C, reduceMotion, setRamp } from './ctx.js';
import { state, cur } from './season.js';

// on：null 为自动（白天不下、黄昏和夜里下），true / false 为手动
export const weather = { on: null, amt: 0, rain: 0, snow: 0, wet: 0 };
export const precipOn = () => weather.on ?? (state.tod !== 'day');

function streakGeo(count, seed){
  let a = seed >>> 0;
  const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const seedA = new Float32Array(count * 16), corner = new Float32Array(count * 8), idx = new Uint32Array(count * 6), pos = new Float32Array(count * 12);
  for (let i = 0; i < count; i++){
    const s = [rnd(), rnd(), rnd(), rnd()];
    for (let v = 0; v < 4; v++){
      seedA.set(s, (i * 4 + v) * 4);
      corner.set([v & 1 ? 1 : -1, v & 2 ? 1 : 0], (i * 4 + v) * 2);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));   // 不用，位置全在着色器里算
  g.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 4));
  g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

function streakMat(){
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uFall: { value: 0 }, uFlake: { value: 0 }, uAmt: { value: 0 }, uLen: { value: 0.75 }, uPix: { value: 0.001 },
      uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(24, 14, 24) }, uWind: { value: new THREE.Vector3(0.1, 0, 0.05) },
      uFar: { value: 60 }, uMinA: { value: 0.25 }, uColor: { value: C('#b8c4dc') }, uAlpha: { value: 0.5 },
    },
    vertexShader: `
      uniform float uTime, uFall, uAmt, uLen, uPix, uFar, uFlake, uMinA;
      uniform vec3 uCenter, uBox, uWind;
      attribute vec4 aSeed; attribute vec2 aCorner;
      varying float vA, vT; varying vec2 vC;
      void main(){
        vec3 dir = normalize(vec3(uWind.x * (1.0 - uFlake), -1.0, uWind.z * (1.0 - uFlake)));
        vec3 lo = uCenter - 0.5 * uBox;
        vec3 p = aSeed.xyz * uBox + dir * (uFall * (0.8 + 0.4 * aSeed.w));
        p = lo + mod(p - lo, uBox);
        // 雪花左右飘
        p.x += sin(uTime * 0.9 + aSeed.w * 40.0) * 0.35 * uFlake;
        p.z += cos(uTime * 0.7 + aSeed.w * 25.0) * 0.35 * uFlake;
        vec3 toC = cameraPosition - p;
        float d = length(toC);
        // 最细约 1 个像素（雪花约 2 个像素）
        float w0 = mix(0.004, 0.05, uFlake);
        float w = max(w0, d * uPix * mix(1.15, 2.2, uFlake));
        float L = mix(uLen * (0.75 + 0.5 * aSeed.w), w, uFlake);
        vec3 q = p - dir * L * aCorner.y;
        // 长焦时离镜头近的雨丝会被放得又粗又长：淡出距离按焦距放大（uPix 约 0.0012 时是 20mm 左右的广角）
        float zoom = clamp(0.0012 / uPix, 1.0, 6.0);
        q += normalize(cross(dir, toC)) * aCorner.x * w * 0.5;
        vec3 e = abs(p - uCenter) / (0.5 * uBox);
        float edge = 1.0 - smoothstep(0.7, 1.0, max(e.x, e.z));
        edge *= 1.0 - smoothstep(0.8, 1.0, e.y);
        vA = uAmt * edge * smoothstep(0.9 * zoom, 2.6 * zoom, d) * (1.0 - smoothstep(uFar * 0.6, uFar, d)) * clamp(w0 / w, uMinA, 1.0) * step(aSeed.w, uAmt * 1.2);
        vT = aCorner.y * (1.0 - uFlake);
        vC = vec2(aCorner.x, aCorner.y * 2.0 - 1.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uAlpha, uFlake;
      varying float vA, vT; varying vec2 vC;
      void main(){
        if (uFlake > 0.5 && dot(vC, vC) > 1.0) discard;   // 雪花是圆点
        gl_FragColor = vec4(uColor, uAlpha * vA * (1.0 - 0.75 * vT));
        #include <colorspace_fragment>
      }`,
    // 四边形的绕向随镜头方向变，双面画，不剔除
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
  });
}

// opts：focus 场景中心 [x, y, z]，sceneBox 远层盒子 [宽, 高, 长]，near / far 两层的根数
export function createRain(app, { focus = [0, 0, 0], sceneBox = [48, 24, 72], near = 3600, far = 1800 } = {}){
  const { world, camera, scene } = app;
  const gy = app.groundY ?? 0;
  const F = new THREE.Vector3(...focus);
  const layers = [
    { n: near, box: new THREE.Vector3(22, 12, 22), seed: 71 },
    { n: far, box: new THREE.Vector3(...sceneBox), seed: 93 },
  ].map(L => {
    const mat = streakMat();
    mat.uniforms.uBox.value.copy(L.box);
    const m = new THREE.Mesh(streakGeo(L.n, L.seed), mat);
    m.name = '雨丝'; m.frustumCulled = false; m.renderOrder = 4;
    world.add(m);
    return { ...L, mat, m };
  });
  // 远层：全景时离镜头很远，一像素宽的雨丝成千上万根叠起来会糊成一层灰雾，所以按像素宽度变淡得更多
  layers[1].mat.uniforms.uFar.value = 260; layers[1].mat.uniforms.uLen.value = 1.1; layers[1].mat.uniforms.uMinA.value = 0.1;
  layers[1].mat.uniforms.uCenter.value.set(F.x, gy + sceneBox[1] / 2, F.z);

  // 天空、星星：sky.js 在场景搭建之前就加进了 scene，这里按特征找到它们（不改 sky.js）
  const skyMesh = scene.children.find(o => o.isMesh && o.material?.uniforms?.horizon);
  const stars = scene.children.find(o => o.isPoints);
  const OVC_DAY_TOP = C('#8e98a3'), OVC_DAY_HOR = C('#c3c9cf'), OVC_NIGHT_TOP = C('#121726'), OVC_NIGHT_HOR = C('#2c2f47');
  const RAIN_NIGHT = C('#aeb9d6'), RAIN_DAY = C('#e4e9ef'), SNOW_NIGHT = C('#dde5f5'), SNOW_DAY = C('#ffffff');
  const tA = new THREE.Color(), tB = new THREE.Color();
  const OVC_SUN = C('#c9d0da');
  const OVC_RAMP = [52, 58, 82, 150, 152, 166, 208, 210, 218], ramp = new Float32Array(9);

  const fwd = new THREE.Vector3();
  let T = 0, fall = 0, wetLag = 0, first = true;
  app.onUpdate((dt) => {
    T += dt;
    fall += dt * (7.5 + (1.1 - 7.5) * cur.snow);   // 雨约 7.5 m/s，雪约 1.1 m/s
    const want = precipOn() ? 1 : 0;
    // 第一帧直接到位（打开页面时就是雨夜，不要从晴天慢慢变）
    if (first){ first = false; weather.amt = want; wetLag = want * (1 - cur.snow); }
    const k = reduceMotion ? 1 : Math.min(1, dt * 0.9);
    weather.amt += (want - weather.amt) * k;
    if (Math.abs(want - weather.amt) < 0.002) weather.amt = want;
    weather.snow = weather.amt * cur.snow;
    weather.rain = weather.amt * (1 - cur.snow);
    // 地面湿得快、干得慢
    wetLag += (weather.rain - wetLag) * Math.min(1, dt * (weather.rain > wetLag ? 1.2 : 0.25));
    if (reduceMotion) wetLag = weather.rain;
    weather.wet = wetLag;
  });

  app.onApply((c) => {
    const a = weather.amt, r = weather.rain;
    // 阴天：太阳和天光变弱，天色和雾往灰里偏，雾收近，星星不见
    // 夜里本来就只有月光，再压会让雨夜整片发黑，所以夜里只压一点；下雪的夜里雪地反光，压得更少
    app.sun.intensity *= 1 - 0.6 * a * (1 - 0.75 * c.night) * (1 - 0.5 * c.snow);
    app.hemi.intensity *= 1 - 0.12 * a;
    // 云层把太阳的暖色滤掉
    app.sun.color.lerp(OVC_SUN, a * 0.75 * (1 - c.night));
    app.hemi.color.lerp(OVC_SUN, a * 0.4 * (1 - c.night));
    // 阴雨天黄昏比晴天暗得早：天色按 night 的 1.8 倍往夜里偏
    const dk = Math.min(1, c.night * 1.8);
    tA.copy(OVC_DAY_TOP).lerp(OVC_NIGHT_TOP, dk); tB.copy(OVC_DAY_HOR).lerp(OVC_NIGHT_HOR, dk);
    if (skyMesh){
      const U = skyMesh.material.uniforms;
      U.top.value.lerp(tA, a * 0.9); U.horizon.value.lerp(tB, a * 0.85); U.bottom.value.lerp(tB, a * 0.85);
      U.sunCol.value.multiplyScalar(1 - 0.85 * a);
    }
    if (stars){ stars.material.opacity *= 1 - a; stars.visible = stars.visible && a < 0.98; }
    // 色阶往灰蓝里收：阴天没有暖色的直射光（夜里本来就是冷色，不动）
    const rk = a * 0.6 * (1 - c.night);
    if (rk > 0.002){
      for (let i = 0; i < 9; i++) ramp[i] = c.ramp[i] + (OVC_RAMP[i] - c.ramp[i]) * rk;
      setRamp(ramp);
    }
    if (scene.fog){
      scene.fog.color.lerp(tB, a * 0.8);
      scene.fog.near *= 1 - 0.35 * a; scene.fog.far *= 1 - 0.3 * a;
    }
    for (const L of layers){
      L.mat.uniforms.uColor.value.copy(RAIN_DAY).lerp(RAIN_NIGHT, c.night).lerp(tA.copy(SNOW_DAY).lerp(SNOW_NIGHT, c.night), c.snow);
      L.mat.uniforms.uAlpha.value = (0.42 + 0.18 * c.night) * (1 - c.snow) + 0.9 * c.snow;
      L.mat.uniforms.uFlake.value = c.snow;
    }
  });

  app.onFrame((cam) => {
    const r = weather.rain + weather.snow;   // 雨和雪共用这两层（冬天雨丝换成雪花）
    const dist = cam.position.distanceTo(F);
    const nearK = 1 - THREE.MathUtils.smoothstep(dist, 28, 55);
    const pix = THREE.MathUtils.degToRad(cam.fov) / Math.max(1, app.renderer.domElement.height / app.renderer.getPixelRatio());
    cam.getWorldDirection(fwd); fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const nb = layers[0].box;
    // 长焦时盒子往前推，远处也有雨丝
    const ahead = THREE.MathUtils.clamp(80 / cam.fov, 6, 22);
    layers[0].mat.uniforms.uCenter.value.set(cam.position.x + fwd.x * ahead, gy + nb.y / 2, cam.position.z + fwd.z * ahead);
    layers[0].m.visible = r * nearK > 0.01;
    layers[1].m.visible = r > 0.01;
    layers[0].mat.uniforms.uAmt.value = r * nearK;
    // 竖屏全景镜头退得更远，远层再按距离减一点，免得整屏发灰
    layers[1].mat.uniforms.uAmt.value = r * (0.45 + 0.55 * (1 - nearK)) * THREE.MathUtils.clamp(100 / dist, 0.45, 1);
    for (const L of layers){ L.mat.uniforms.uTime.value = T; L.mat.uniforms.uFall.value = fall; L.mat.uniforms.uPix.value = pix; }
  });
  return { layers };
}

// 天气按钮：插在「漫游」前面。冬天写「下雪」，其他季节写「下雨」；按下（金色）表示正在下
export function weatherButton(app){
  const roam = document.getElementById('roam');
  if (!roam) return null;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'solo'; b.id = 'wx';
  roam.parentNode.insertBefore(b, roam);
  // 手机上界面下方一行放不下「下雨」两个字，只留「雨」
  b.innerHTML = '<span class="wx-v">下</span><span class="wx-n">雨</span>';
  const css = document.createElement('style');
  css.textContent = '@media (max-width:640px){#wx .wx-v{display:none}#wx{padding:7px 7px}}';
  document.head.appendChild(css);
  let label = '', pressed = null;
  b.addEventListener('click', () => { weather.on = !precipOn(); });
  app.onApply(() => {
    const l = state.season === 'winter' ? '下雪' : '下雨';
    if (l !== label){ label = l; b.querySelector('.wx-n').textContent = l.slice(1); b.setAttribute('aria-label', `${l}开关`); }
    const p = precipOn();
    if (p !== pressed){ pressed = p; b.setAttribute('aria-pressed', String(p)); }
  });
  // 网址直达：带 rain 一直下，带 dry 不下；都不带时按时段自动
  const fromHash = () => {
    const parts = (location.hash || '').slice(1).split('-');
    weather.on = parts.includes('rain') ? true : parts.includes('dry') ? false : null;
  };
  fromHash();
  addEventListener('hashchange', fromHash);
  return b;
}
