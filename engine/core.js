// 引擎入口：把渲染器、天空、光照、四季、场景、飘落物、镜头、界面和描边串起来
import { THREE, reduceMotion, setRamp } from './ctx.js';
import { stepSeason, state, cur, flags } from './season.js';
import { createSky } from './sky.js';
import { createPost, pickFx, FX_LEVELS } from './post.js';
import { createParticles } from './particles.js';
import { createNav } from './nav.js';
import { createUI, showStills } from './ui.js';
import { createExtras } from './extras/index.js';
import { getArtStyle, onArtStyle } from './artstyle.js';
import { getLeafStyle, onLeafStyle, setLeafStyle } from './leafstyle.js';

// def: { title, coords, groundY, home, spots, roam, roamPeriod, roamFov, particles, build(app), fog? }
//   fog：可选 { orbit: [near, far], close: [near, far] }，全景和机位/漫游时的雾距离（米），缺省 [110, 300] 和 [30, 190]
//   fx：可选，光效质量 'high' | 'low' | 'off' 或 { rays, bloom, taps, div }，缺省按设备自动选（见 post.js 的 pickFx）；
//     网址加 ?fx=high|low|off 可以临时覆盖（调试、录屏用）；给了 fx 就固定画质，不做运行时自动降档（见下面的 createQuality）
//     ?q=fixed 固定在最高档，?q=auto 强制自适应（即使给了 fx，fx 当作上限），?q=<数字> 固定在第几档（0 最高，调试用）
//   spots[i].shadow：可选 { at: [x, y, z], r, far, dist }，到位后把阴影相机收紧到 at 周围 ±r 米（近景阴影更细），
//     太阳放在 at 沿太阳方向 dist 米处，far 是阴影相机远平面。只给静止、纵深小的机位用（比如树下仰拍）
export function createApp(def){
  const msg = document.getElementById('msg');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  } catch (e){
    showStills(def);
    throw e;
  }
  let fxWant = def.fx, qWant = null;
  try {
    const m = /[?&]fx=(\w+)/.exec(location.search); if (m) fxWant = m[1];
    const q = /[?&]q=(\w+)/.exec(location.search); if (q) qWant = q[1];
  } catch (e){}
  const fx0 = pickFx(fxWant);
  const quality = createQuality(fx0, qWant ?? (/[?&]fx=/.test(location.search) ? 'fixed' : 'auto'));
  const L0 = quality.start;
  const DPR = L0.dpr;
  renderer.setPixelRatio(DPR);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xf3c39e, 110, 300);
  const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.3, 420);
  const world = new THREE.Group(); scene.add(world);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x886655, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(L0.shadow, L0.shadow);
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 58, bottom: -58, near: 1, far: 280 });
  sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.08;
  scene.add(sun, sun.target);

  const hooks = { apply: [], update: [], frame: [], quality: [], ready: [] };
  const app = {
    THREE, scene, world, camera, renderer, def, sun, hemi,
    groundY: def.groundY ?? 0,
    onApply(f){ hooks.apply.push(f); },     // f(cur, dirty)：每帧按季节和时段更新材质，dirty 为真时再做重活
    onUpdate(f){ hooks.update.push(f); },   // f(dt, T)：动画
    onFrame(f){ hooks.frame.push(f); },     // f(camera)：镜头更新之后、渲染之前
    // f(新档, 旧档)：运行时换画质档之后调（档：{ dpr, bloom, taps, shadow, shadowEvery }）。自己按分辨率建贴图的模块（比如水面倒影）
    //   可以跟着 dpr 缩放；当前档随时可以读 app.dpr()
    onQuality(f){ hooks.quality.push(f); },
    onReady(f){ hooks.ready.push(f); },     // f()：第一帧画完之后
    dpr(){ return renderer.getPixelRatio(); },
    // 树叶形状开关（'lump' 团团 | 'leaf' 叶片），和直接 import engine/leafstyle.js 是同一份：
    //   app.leafStyle.get()、app.leafStyle.on(cb) 注册时先回调一次当前值、app.leafStyle.set(s)
    leafStyle: { get: getLeafStyle, on: onLeafStyle, set: setLeafStyle },
    // 特殊地表：{ inside(x, z) → bool, y, walk, name?, box? }。后登记的优先（汀步、台基盖在水面上）
    //   walk: false —— 水面这类不能站的面：自由视角走不上去（沿边滑开），飞过去可以，但只能降到离它 max(groundY, y) + 2.1 m，
    //     飘落物落到 y 才消失
    //   walk: true —— 能站、但高度和 groundY 不同的面（汀步、台基、台阶、楼顶）：自由视角在上面时脚下地面就是 y（可以比 groundY 低），
    //     走上走下时眼高缓动跟过去；面本身不挡人，要挡（台基的侧壁、楼墙）另外用 addCollider
    //   box：可选 [x0, x1, z0, z1]，外接框，框外直接跳过不调 inside（inside 是多边形测试时省一点）
    //   每帧会被调很多次（自由视角每一小步、飘落物），inside 要快：多边形先比外接框
    surfaces: [],
    addSurface(s){ app.surfaces.push(s); return s; },
    surfaceAt(x, z){
      for (let i = app.surfaces.length - 1; i >= 0; i--){
        const s = app.surfaces[i], b = s.box;
        if (b && (x < b[0] || x > b[1] || z < b[2] || z > b[3])) continue;
        if (s.inside(x, z)) return s;
      }
      return null;
    },
    // (x, z) 处的地面高度：登记过的地表按它的 y，没有就是 groundY（不管能不能站）
    floorAt(x, z){ const s = app.surfaceAt(x, z); return s ? (s.y ?? app.groundY) : app.groundY; },
  };

  const sky = createSky(scene, { dpr: DPR });
  def.build(app);
  const particles = createParticles(app, def.particles);
  const post = createPost(renderer, DPR, { ...fx0, bloom: L0.bloom, taps: L0.taps });
  app.post = post;   // 场景可以读 post.fx、改 post.tune
  const nav = createNav(app, def);
  app.nav = nav;
  const ui = createUI(app, nav, def);

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    post.resize();
  });

  // 大气透视：机位和漫游时雾收近，远处的楼和树一层层变淡；全景时雾推远，箱庭整体清楚
  const FOG_ORBIT = def.fog?.orbit || [110, 300], FOG_CLOSE = def.fog?.close || [30, 190];
  let fogMix = 0;
  function stepFog(dt){
    // 自由视角贴地平视时也收近雾，飞高俯瞰时慢慢回到全景的远雾
    const want = (state.mode === 'spot' || state.mode === 'roam') ? 1
      : state.mode === 'free' ? 1 - THREE.MathUtils.smoothstep(camera.position.y - app.groundY, 6, 30) : 0;
    fogMix += (want - fogMix) * (reduceMotion ? 1 : Math.min(1, dt * 2));
    scene.fog.color.copy(cur.fog).lerp(cur.hor, fogMix * 0.5);
    scene.fog.near = THREE.MathUtils.lerp(FOG_ORBIT[0], FOG_CLOSE[0], fogMix);
    scene.fog.far = THREE.MathUtils.lerp(FOG_ORBIT[1], FOG_CLOSE[1], fogMix);
  }

  // 阴影相机：平时罩住整个箱庭（±58 m，每纹素约 5.7 cm）；停在带 shadow 的机位时收紧（±16 m 时每纹素约 1.6 cm）
  // shadowK：阴影贴图降到 1024 时纹素变大一倍，法线偏移跟着放大（不然受光面出条纹）
  let shadowCfg = null, shadowK = 2048 / L0.shadow;
  if (shadowK !== 1) shadowCfg = undefined;   // 起始档就是低阴影时，第一帧按 shadowK 设一遍
  function stepShadow(){
    const s = (state.mode === 'spot' && !nav.tween && state.spot?.shadow) || null;
    if (s){
      sun.target.position.set(...s.at);
      sun.position.copy(sun.target.position).addScaledVector(cur.dir, s.dist || 60);
    } else {
      sun.target.position.set(0, 0, 0);
      sun.position.copy(cur.dir).multiplyScalar(130);
    }
    if (s === shadowCfg) return;
    shadowCfg = s;
    const r = s ? (s.r || 16) : 58;
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, far: s ? (s.far || 140) : 280 });
    sun.shadow.normalBias = (s ? 0.04 : 0.08) * shadowK;   // 纹素变小，法线偏移跟着减，免得投影离开物体
    sun.shadow.camera.updateProjectionMatrix();
  }

  // 运行时换档：内部分辨率、光效、阴影贴图。画布的 CSS 尺寸不变
  let starBase = null;   // 不随距离缩放的点（星星）按像素定大小：记下起始 DPR 时的大小，换 DPR 时按比例缩放，屏幕上看一样大
  let shadowEvery = L0.shadowEvery, frameNo = 0;
  function applyLevel(o, p){
    if (o.dpr !== p.dpr){
      renderer.setPixelRatio(o.dpr);
      renderer.setSize(innerWidth, innerHeight);
      post.setDPR(o.dpr);
      if (!starBase){
        starBase = new Map();
        scene.traverse(m => { if (m.isPoints && m.material && m.material.sizeAttenuation === false) starBase.set(m.material, m.material.size); });
      }
      for (const [mat, s] of starBase) mat.size = s * o.dpr / DPR;
    }
    if (o.bloom !== p.bloom || o.taps !== p.taps) post.setFx({ bloom: o.bloom, taps: o.taps });
    if (o.shadow !== p.shadow){
      sun.shadow.mapSize.set(o.shadow, o.shadow);
      if (sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map = null; }   // three 见到 map 为空才按新尺寸重建
      shadowK = 2048 / o.shadow; shadowCfg = undefined;
      renderer.shadowMap.needsUpdate = true;
    }
    if (o.shadowEvery !== p.shadowEvery){
      shadowEvery = o.shadowEvery;
      renderer.shadowMap.autoUpdate = shadowEvery === 1;
      renderer.shadowMap.needsUpdate = true;
    }
    for (const f of hooks.quality) f(o, p);
  }
  quality.onChange = applyLevel;
  onArtStyle((s) => quality.setStyle(s), { now: false });   // 在 post 的订阅之后：先换好画风，再按它的档位改尺寸
  if (shadowEvery !== 1){ renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true; }

  const clock = new THREE.Clock();
  const postOpts = { raysMul: 1 };
  let T = 0, first = true;
  function frame(now){
    requestAnimationFrame(frame);     // 先排下一帧：这一帧哪里出错也不会让画面就此停住
    if (!app.director) quality.tick(now);
    // 阴影隔帧更新（低档）：只有太阳和会动的东西影响阴影贴图，镜头动不影响，隔一帧更新看不出来
    if (shadowEvery > 1 && ++frameNo % shadowEvery === 0) renderer.shadowMap.needsUpdate = true;
    const dt = Math.min(clock.getDelta(), 0.05); T += dt;
    app.stepWorld(dt);
    if (!app.frozen){
      particles.update(dt, T);
      for (const f of hooks.update) f(dt, T);
      nav.update(dt, T);
    }
    ui.update();
    sky.update(app.frozen ? 0 : dt, camera);
    app.stepCamera();
    // 玩法接管画面（engine/extras/ 里的作画、四时同框）：director 自己决定画几遍、怎么合成
    if (app.director){
      try { app.director(dt, T); }
      catch (e){
        // 玩法出错：收掉玩法，照常画活的场景
        console.error(e);
        try { app.extras?.stop(); } catch (e2){ console.error(e2); }
        app.director = null; app.frozen = false;
        app.draw();
      }
    } else app.draw();
    if (first){ first = false; msg.hidden = true; for (const f of hooks.ready) f(); }
  }
  // 季节、时段、光照、天空、材质走一步（不含动画和镜头）。flags.snapNext = true 后调一次就直接跳到目标季节
  app.stepWorld = (dt) => {
    stepSeason(dt, reduceMotion);
    stepShadow();
    sun.color.copy(cur.sun); sun.intensity = cur.sunI;
    hemi.color.copy(cur.hs); hemi.groundColor.copy(cur.hg); hemi.intensity = cur.hI;
    setRamp(cur.ramp);
    stepFog(dt);
    sky.apply(cur);
    const dirty = flags.dirty > 0;
    for (const f of hooks.apply) f(cur, dirty);
    if (dirty) flags.dirty--;
  };
  // 动画往前推一步（飘落物、场景动画、天空），不含季节和镜头。玩法快进用；定格后重画场景前调 advance(0)，有的场景在这里摆阴影相机
  app.advance = (dt) => { T += dt; particles.update(dt, T); for (const f of hooks.update) f(dt, T); sky.update(dt, camera); };
  app.stepCamera = () => { for (const f of hooks.frame) f(camera); };
  // 画一帧。opts.target：画到贴图（见 post.render）
  app.draw = (opts) => {
    // 全景时整片天空都是光源，光束压到 40%；机位和漫游时全开
    postOpts.raysMul = 0.4 + 0.6 * fogMix;
    postOpts.overview = 1 - fogMix;
    postOpts.target = opts?.target || null;
    post.render(scene, camera, cur, postOpts);
  };
  app.extras = createExtras(app, ui);
  requestAnimationFrame(frame);
  return app;
}

/* ---------- 运行时自适应画质 ----------
 * 降档的步骤按顺序试，每步只改一样东西，先降最划算、最不显眼的：
 *   内部分辨率 DPR：min(devicePixelRatio, 2) → 1.5 → 1.25 → 1（画布 CSS 尺寸不变；墨线采样步长按 DPR 取整，见 post.js 的 inkThick）
 *   → 阴影隔帧更新 → 关辉光、光束每遍采样 12 → 8 → 阴影贴图 2048 → 1024 → DPR 0.85（兜底）
 *   当前画质 = 起始画质叠上已经用上的步骤；「档」= 用上了几步（window.__quality.level）。
 * 帧时间用 rAF 时间戳算，指数平滑（约 12 帧）。不算的帧：切到后台回来的第一帧、零星超过 250 ms 的尖峰（着色器编译、建贴图；
 *   连续三帧以上都这么慢就照算，免得真正很慢的机器永远不降），
 *   开头 2.5 s（加载和第一批着色器编译），每次换档后 1 s（换贴图、可能重编译）。
 *   判断快慢用的平滑值单帧最多按 60 ms 计（偶尔一顿不会把平均值拽上去）；判断降档有没有用另算一个按 1000 ms 封顶的平滑值。
 * 降档：平滑帧时间 > 22 ms 累计 1.75 s（> 40 ms 时 1 s）就试下一步；回到 19 ms 以下才清零。
 * 有效性检查：每次降档后过了 1 s，再量 1.5 s 的平均帧时间，比降档前没快 10% 以上就退回去，这一步 5 分钟内不再试（再失败 10、20、30 分钟）。
 *   降 DPR 没用说明瓶颈不在像素（顶点、绘制调用或 CPU），后面所有降 DPR 的步骤一起停用；DPR 0.85 只在之前某次降 DPR 确实有用时才试。
 *   试败一次后，下一次试降档要等 20 s（连续失败翻倍，最多 5 分钟）。这样卡顿不是画质能解决的机器会停在原来的画质，不会白白变糊。
 * 限帧：系统把 rAF 限在 30 fps（手机低电量、浏览器节能模式），帧间隔稳定在 27–50 ms 的一个周期上，看起来和 GPU 慢一样。
 *   只看 rAF 分不出这两种，所以照常试：有用就是真慢，照常降；在这种稳定周期上连着两种步骤（降 DPR、阴影隔帧）都没用，
 *   就认定是限帧，之后只要帧时间跟得上这个周期（≤ 周期 × 1.1）就不算慢，「跟得上限帧周期」也算快，可以升回去。
 *   帧间隔回到 24 ms 以下（不再限帧）就解除。
 * 升档：平滑帧时间低于 max(14 ms, 刷新周期 × 1.12) 连续 4.5 s 就撤掉最后用上的那一步。60 Hz 屏上帧时间最低就是 16.7 ms，
 *   只认 < 14 ms 的话永远升不上去，所以「稳稳跟上刷新率」也算快。
 *   降档后 10 s 内不升回这一档；升上去 8 s 内又降回来，说明这一档扛不住，等待时间翻倍（20 s、40 s……最多 5 分钟），不会来回抖。
 * 起始档：触屏设备 DPR 不超过 1.5，画布超过 900 万像素（4K 以上）的从低一级 DPR 开始；之后照样自适应（跑得动会升上去）。
 * mode：'auto' 自适应；'fixed' 固定在最高档；数字字符串固定用前几步（调试用，0 最高）。
 * 调试读取：window.__quality（只读：mode、level、steps、applied、banned、levels、当前的 dpr/bloom/taps/shadow/shadowEvery、
 *   frameMs、rawMs、vsyncMs、capped、changes）。不打印任何东西。
 */
function createQuality(fx0, mode){
  const d0 = Math.min(window.devicePixelRatio || 1, 2);
  const base = { dpr: d0, shadowEvery: 1, bloom: !!fx0.bloom, taps: fx0.taps, shadow: 2048 };
  const S = [];   // 降档步骤 { kind, o }；和起始画质一样的步骤不要
  const add = (kind, o) => { if (Object.keys(o).some(k => o[k] !== base[k])) S.push({ kind, o }); };
  for (const d of [1.5, 1.25, 1]) if (d < d0 - 0.01) add('dpr', { dpr: d });
  add('shadowEvery', { shadowEvery: 2 });
  add('bloom', { bloom: false, taps: Math.min(fx0.taps, FX_LEVELS.low.taps) });
  add('shadow', { shadow: 1024 });
  if (d0 > 0.86) add('dpr', { dpr: 0.85 });
  const last85 = S.findIndex(s => s.o.dpr === 0.85);
  // 叠上已用的步骤（按步骤顺序，后面的 DPR 盖过前面的）
  const conf = (set) => { const c = { ...base }; S.forEach((s, k) => { if (set.includes(k)) Object.assign(c, s.o); }); return c; };
  const same = (a, b) => Object.keys(a).every(k => a[k] === b[k]);

  const fixed = mode !== 'auto';
  let applied = [];   // 已用上的步骤，按用上的先后（升档撤最后一个）
  if (/^\d+$/.test(mode)) applied = S.slice(0, +mode).map((s, k) => k);
  else if (!fixed){
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const px = innerWidth * innerHeight;
    for (let k = 0, d = d0; k < S.length && S[k].kind === 'dpr' && S[k].o.dpr >= 1 && ((coarse && d > 1.5) || px * d * d > 9e6); k++){
      applied.push(k); d = S[k].o.dpr;
    }
  }
  let cfg = conf(applied);

  let ema = 0, raw = 0, vs = 0, last = 0, act = 0, hold = 2500, slow = 0, fast = 0, upAt = -1e9, longRun = 0;
  let verify = null, probeAt = 0, failN = 0, capN = 0, capLock = false, dprOK = false;
  let ban = new Array(S.length).fill(0), banN = ban.slice(), good = new Array(S.length).fill(false);
  let block = new Array(S.length + 1).fill(0), wait = block.slice();
  const hist = [], applied0 = applied;
  // 画风的像素开销差很多（水墨、水彩约是三渲二的两倍），瓶颈也可能换地方：用上的步骤、停用和退避按画风各记一份，
  // 切回三渲二马上回到切走前的画质，不会带着水墨降下来的分辨率
  let sid = getArtStyle();
  const saved = {};
  function set(next, why){
    const p = cfg; applied = next; cfg = conf(applied);
    hist.push({ t: Math.round(act), level: applied.length, why, frameMs: +raw.toFixed(1) });
    if (hist.length > 20) hist.shift();
    if (api.onChange) api.onChange(cfg, p);
    hold = act + 1000; slow = fast = 0; ema = raw = 0;
  }
  // 下一步试哪个：没用上、没停用、用上后画质确实会变的第一个
  function nextStep(){
    for (let k = 0; k < S.length; k++){
      if (applied.includes(k) || ban[k] > act) continue;
      if (k === last85 && !dprOK && S.some((s, j) => j < k && s.kind === 'dpr')) continue;
      if (!same(conf([...applied, k]), cfg)) return k;
    }
    return -1;
  }
  const api = {
    start: cfg,
    onChange: null,   // f(新画质, 旧画质)，core 接上
    setStyle(id){
      if (fixed || id === sid) return;
      saved[sid] = { applied: verify ? verify.base : applied, ban, banN, good, block, wait, upAt, probeAt, failN, capN, dprOK };   // 还没验证完的那一步不算
      // 第一次用的画风：从三渲二切来就从它现在的画质起步（三渲二都要降，画风更要降），停用和退避清空
      const from = sid === 'toon' ? saved[sid].applied : applied0;
      const s = saved[id] || { applied: from.slice(), ban: ban.map(() => 0), banN: ban.map(() => 0), good: good.slice(), block: block.map(() => 0), wait: wait.map(() => 0),
        upAt: -1e9, probeAt: 0, failN: 0, capN: 0, dprOK };
      sid = id; verify = null;
      ({ ban, banN, good, block, wait, upAt, probeAt, failN, capN, dprOK } = s);
      set(s.applied, 'style');
      hold = act + 2500; longRun = 0;   // 避开编译着色器的那几帧
    },
    tick(t){
      if (fixed || !(t > 0)) return;
      const dt = last ? t - last : 0; last = t;
      if (!(dt > 0)) return;
      // 超过 250 ms 的帧：零星一两帧是尖峰，不算；连续三帧以上说明机器本来就这么慢，照算（按 250 ms 计）
      if (dt > 250){ if (++longRun < 3) return; } else longRun = 0;
      const d = Math.min(dt, 250);
      act += d;
      if (act < hold) return;
      ema = ema ? ema + (Math.min(dt, 60) - ema) * 0.08 : Math.min(dt, 60);
      const r = Math.min(dt, 1000);
      raw = raw ? raw + (r - raw) * 0.08 : r;
      if (dt < 250) vs = !vs || dt < vs ? dt : vs + (dt - vs) * 0.005;   // 刷新周期：慢慢回弹的最小帧间隔
      if (capLock && vs < 24) capLock = false;
      const capped = vs >= 27 && vs <= 50 && raw <= vs * 1.1;   // 帧间隔稳在一个 27–50 ms 的周期上（可能是 30 fps / 20 fps 限帧）
      if (verify){
        verify.sum += r; verify.n++;
        if (verify.sum < 1500) return;
        const v = verify, after = v.sum / v.n, isDpr = S[v.k].kind === 'dpr'; verify = null;
        if (after <= v.before * 0.9){
          failN = capN = 0; good[v.k] = true; if (isDpr) dprOK = true;
          return;
        }
        // 降一级 DPR 没快：可能只是没跨过一个刷新周期（60 Hz 屏上帧时间是 16.7 ms 的整数倍），先一口气试到最低的 DPR（≥ 1）再下结论
        if (isDpr && !v.jump){
          const js = S.map((s, k) => k).filter(k => k > v.k && S[k].kind === 'dpr' && S[k].o.dpr >= 1 && ban[k] <= act && !applied.includes(k));
          if (js.length){
            const j = js[js.length - 1], n = applied.length;
            for (let m = n; m < n + js.length; m++) block[m] = Math.max(block[m], act + 10000);
            verify = { ...v, k: j, jump: true, sum: 0, n: 0 };
            set([...applied, ...js], 'jump');
            return;
          }
        }
        // 还是没快：退回去，这一步停用一段时间；降 DPR 没用说明瓶颈不在像素，所有没用上的降 DPR 步骤一起停用
        const until = act + Math.min(300000 * 2 ** banN[v.k]++, 1800000);
        S.forEach((s, k) => { if (k === v.k || (isDpr && s.kind === 'dpr' && !v.base.includes(k))) ban[k] = Math.max(ban[k], until); });
        // 帧间隔稳在 ≥ 27 ms 的周期上、连着两种步骤都没用：认定是限帧（30 fps），跟得上就不算慢
        if (v.capped){ if (++capN >= 2) capLock = true; } else capN = 0;
        probeAt = act + Math.min(20000 * 2 ** failN++, 300000);
        set(v.base, 'revert');
        return;
      }
      const ok = capLock && capped;   // 认定是限帧、而且跟得上：不算慢
      if (ema > 22 && !ok) slow += d; else if (ema < 19 || ok) slow = 0;
      if (ema < Math.min(19, Math.max(14, vs * 1.12)) || (ok && raw <= vs * 1.05)) fast += d; else fast = 0;
      const n = applied.length;
      let k = slow > (ema > 40 ? 1000 : 1750) ? nextStep() : -1;
      if (k >= 0 && !good[k] && act < probeAt) k = -1;   // 上次试降档没用：新的步骤过一阵再试；试过有用的步骤照常用
      if (k >= 0){
        wait[n] = act - upAt < 8000 ? Math.min(Math.max(wait[n] * 2, 20000), 300000) : Math.max(wait[n], 10000);
        block[n] = act + wait[n];
        verify = { k, base: applied, before: raw, capped, sum: 0, n: 0 };
        set([...applied, k], 'slow');
      } else if (n > 0 && fast > 4500 && act >= block[n - 1]){
        upAt = act;
        set(applied.slice(0, -1), 'fast');
      }
    },
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    last = 0; longRun = 0; ema = raw = 0; slow = fast = 0; hold = act + 500;
    if (verify) verify.sum = verify.n = 0;   // 切后台打断了有效性检查：回来重新量
  });

  const info = {};
  const ro = (k, get) => Object.defineProperty(info, k, { get, enumerable: true });
  const name = (k) => S[k].kind + ':' + Object.values(S[k].o).join('/');
  ro('mode', () => mode); ro('level', () => applied.length);
  for (const k of ['dpr', 'bloom', 'taps', 'shadow', 'shadowEvery']) ro(k, () => cfg[k]);
  ro('frameMs', () => +ema.toFixed(2)); ro('rawMs', () => +raw.toFixed(2)); ro('vsyncMs', () => +vs.toFixed(2));
  ro('capped', () => capLock);
  ro('steps', () => S.map((s, k) => name(k))); ro('applied', () => applied.map(name));
  ro('banned', () => S.map((s, k) => k).filter(k => ban[k] > act).map(k => ({ step: name(k), forMs: Math.round(ban[k] - act) })));
  ro('levels', () => S.map((s, k) => k).reduce((a, k) => (a.push(conf(S.slice(0, k + 1).map((s, j) => j))), a), [conf([])]));
  ro('changes', () => hist.map(h => ({ ...h })));
  Object.freeze(info);
  try { Object.defineProperty(window, '__quality', { value: info, configurable: true }); } catch (e){}
  return api;
}
