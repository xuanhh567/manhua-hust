// 引擎入口：把渲染器、天空、光照、四季、场景、飘落物、镜头、界面和描边串起来
import { THREE, reduceMotion } from './ctx.js';
import { stepSeason, state, cur, flags } from './season.js';
import { createSky } from './sky.js';
import { createPost } from './post.js';
import { createParticles } from './particles.js';
import { createNav } from './nav.js';
import { createUI, showStills } from './ui.js';

// def: { title, coords, groundY, home, spots, roam, roamPeriod, roamFov, particles, build(app) }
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
  };

  const sky = createSky(scene);
  def.build(app);
  const particles = createParticles(app, def.particles);
  const post = createPost(renderer, DPR);
  const nav = createNav(app, def);
  const ui = createUI(app, nav, def);

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    post.resize();
  });

  const clock = new THREE.Clock();
  let T = 0, first = true;
  function frame(){
    const dt = Math.min(clock.getDelta(), 0.05); T += dt;
    stepSeason(dt, reduceMotion);
    sun.position.copy(cur.dir).multiplyScalar(130); sun.target.position.set(0, 0, 0);
    sun.color.copy(cur.sun); sun.intensity = cur.sunI;
    hemi.color.copy(cur.hs); hemi.groundColor.copy(cur.hg); hemi.intensity = cur.hI;
    scene.fog.color.copy(cur.fog);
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
    post.render(scene, camera, cur);
    if (first){ first = false; msg.hidden = true; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return app;
}
