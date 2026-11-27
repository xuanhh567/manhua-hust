// 引擎入口：把渲染器、天空、光照、四季、场景、飘落物、镜头、界面和描边串起来
import { THREE, reduceMotion, setRamp } from './ctx.js';
import { stepSeason, state, cur, flags } from './season.js';
import { createSky } from './sky.js';
import { createPost, pickFx } from './post.js';
import { createParticles } from './particles.js';
import { createNav } from './nav.js';
import { createUI, showStills } from './ui.js';

// def: { title, coords, groundY, home, spots, roam, roamPeriod, roamFov, particles, build(app), fog? }
//   fog：可选 { orbit: [near, far], close: [near, far] }，全景和机位/漫游时的雾距离（米），缺省 [110, 300] 和 [30, 190]
//   fx：可选，光效质量 'high' | 'low' | 'off' 或 { rays, bloom, taps, div }，缺省按设备自动选（见 post.js 的 pickFx）；
//     网址加 ?fx=high|low|off 可以临时覆盖（调试、录屏用）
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
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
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
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 58, bottom: -58, near: 1, far: 280 });
  sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.08;
  scene.add(sun, sun.target);

  const hooks = { apply: [], update: [], frame: [] };
  const app = {
    THREE, scene, world, camera, renderer, def, sun, hemi,
    groundY: def.groundY ?? 0,
    onApply(f){ hooks.apply.push(f); },     // f(cur, dirty)：每帧按季节和时段更新材质，dirty 为真时再做重活
    onUpdate(f){ hooks.update.push(f); },   // f(dt, T)：动画
    onFrame(f){ hooks.frame.push(f); },     // f(camera)：镜头更新之后、渲染之前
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
  let fxWant = def.fx;
  try { const m = /[?&]fx=(\w+)/.exec(location.search); if (m) fxWant = m[1]; } catch (e){}
  const post = createPost(renderer, DPR, pickFx(fxWant));
  app.post = post;   // 场景可以读 post.fx、改 post.tune
  const nav = createNav(app, def);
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
  let shadowCfg = null;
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
    sun.shadow.normalBias = s ? 0.04 : 0.08;   // 纹素变小，法线偏移跟着减，免得投影离开物体
    sun.shadow.camera.updateProjectionMatrix();
  }

  const clock = new THREE.Clock();
  let T = 0, first = true;
  function frame(){
    const dt = Math.min(clock.getDelta(), 0.05); T += dt;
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
    particles.update(dt, T);
    for (const f of hooks.update) f(dt, T);
    nav.update(dt, T);
    ui.update();
    sky.update(dt, camera);
    for (const f of hooks.frame) f(camera);
    // 全景时整片天空都是光源，光束压到 40%；机位和漫游时全开
    post.render(scene, camera, cur, { raysMul: 0.4 + 0.6 * fogMix });
    if (first){ first = false; msg.hidden = true; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return app;
}
