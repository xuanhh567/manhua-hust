// 镜头：全景轨道、飞到机位、漫游
import { THREE, reduceMotion } from './ctx.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { state } from './season.js';

// def.home: { pos, target, fov, azimuth: [min, max] }
// def.spots: [{ id, name, look, at, mm, near?, pin, tips, photo? }]：mm 是等效 35mm 画幅的焦距；没有 mm 时用 fov（竖直视角）
// def.roam(u, T, pos, look)：u 从 0 到 1 走完一遍，写入镜头位置和看向的点；def.roamPeriod 秒；def.roamMm 漫游焦距（缺省 24mm）
export function createNav(app, def){
  const { camera, renderer } = app;
  const HOME = { pos: new THREE.Vector3(...def.home.pos), target: new THREE.Vector3(...def.home.target), fov: def.home.fov };
  const NEAR = camera.near;   // 默认近裁剪面，贴地机位离开时恢复
  const ROAM_MM = def.roamMm || 24;
  const listeners = { spot: [], home: [], roam: [] };
  const emit = (k, v) => listeners[k].forEach(f => f(v));
  const homePos = () => {
    const k = THREE.MathUtils.clamp(1.1 / camera.aspect, 1, 2.0);
    return HOME.target.clone().add(HOME.pos.clone().sub(HOME.target).multiplyScalar(k));
  };
  // 焦距换算竖直视角：长边对应 36mm 画幅。横屏长边是水平方向，竖屏长边是竖直方向
  function fovFor(mm){
    const half = Math.atan(18 / mm);
    return THREE.MathUtils.radToDeg(2 * (camera.aspect >= 1 ? Math.atan(Math.tan(half) / camera.aspect) : half));
  }
  const spotFov = (s) => s.mm ? fovFor(s.mm) : (s.fov || 50);
  function setNear(n){ if (camera.near !== n){ camera.near = n; camera.updateProjectionMatrix(); } }

  camera.position.copy(homePos()); camera.fov = HOME.fov; camera.updateProjectionMatrix();
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 10; controls.maxDistance = 200;   // 竖屏时全景距离约 169，留点余量
  controls.maxPolarAngle = 1.38;
  controls.autoRotate = !reduceMotion; controls.autoRotateSpeed = -0.35;
  controls.update();
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  const [azMin, azMax] = def.home.azimuth || [-0.32, 0.32];

  let tween = null, roamU = 0;
  const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  // opt：{ mm, home }，横竖屏切换时用来重算终点
  function flyTo(pos, at, fov, dur, done, opt){
    tween = { t: 0, dur: reduceMotion ? 0.001 : dur, p0: camera.position.clone(), p1: pos.clone(), a0: controls.target.clone(), a1: at.clone(), f0: camera.fov, f1: fov, done, ...opt };
    controls.enabled = false; controls.autoRotate = false;
  }
  function enterSpot(s, instant){
    setRoam(false);
    state.mode = 'spot'; state.spot = s;
    emit('spot', s);
    const near = s.near || NEAR;
    if (instant) setNear(near);
    flyTo(new THREE.Vector3(...s.look), new THREE.Vector3(...s.at), spotFov(s), instant ? 0.001 : 2.0, () => setNear(near), { mm: s.mm, nearMin: Math.min(near, camera.near) });
  }
  function goHome(){
    state.mode = 'fly-home'; state.spot = null;
    emit('home');
    flyTo(homePos(), HOME.target, HOME.fov, 2.0, () => { setNear(NEAR); state.mode = 'orbit'; controls.enabled = true; controls.update(); }, { home: true, nearMin: camera.near });
  }
  function setRoam(on, startU = 0){
    if (on === (state.mode === 'roam')) return;
    if (on){
      tween = null; controls.enabled = false; controls.autoRotate = false;
      setNear(NEAR);
      state.mode = 'roam'; state.spot = null; roamU = startU; camera.fov = fovFor(ROAM_MM); camera.updateProjectionMatrix();
      viewOff = 0; camera.clearViewOffset();   // 漫游是硬切，画面偏移也直接归零，不要慢慢滑回来
      emit('roam', true);
    } else if (state.mode === 'roam'){
      controls.target.copy(look);   // 从漫游时看着的点起飞，镜头不会先掉头
      emit('roam', false); goHome();
    }
  }

  // 横竖屏或窗口比例变了：按焦距重算视角；全景还在自动旋转（用户没动过）时，按新比例重摆距离
  let fitAspect = camera.aspect;
  function refit(){
    if (tween){
      if (tween.mm) tween.f1 = fovFor(tween.mm);
      if (tween.home) tween.p1.copy(homePos());
    } else if (state.mode === 'spot' && state.spot){
      camera.fov = spotFov(state.spot);
    } else if (state.mode === 'roam'){
      camera.fov = fovFor(ROAM_MM);
    } else if (state.mode === 'orbit' && controls.autoRotate){
      camera.position.sub(controls.target).setLength(homePos().distanceTo(HOME.target)).add(controls.target);
    }
    camera.updateProjectionMatrix();
  }

  // 桌面端机位卡片在右侧：画面整体左移，主体不被卡片挡住。setViewOffset 只改投影矩阵，fov 不变，描边不受影响
  let viewOff = 0;
  function stepViewOffset(dt){
    const want = (state.mode === 'spot' && innerWidth > 640 && !document.body.classList.contains('clean')) ? 160 * Math.min(1, innerWidth / 1280) : 0;
    viewOff += (want - viewOff) * (reduceMotion ? 1 : Math.min(1, dt * 4));
    if (Math.abs(viewOff) > 0.5) camera.setViewOffset(innerWidth, innerHeight, viewOff, 0, innerWidth, innerHeight);
    else if (camera.view && camera.view.enabled){ viewOff = 0; camera.clearViewOffset(); }
  }

  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  function update(dt, T){
    if (camera.aspect !== fitAspect){ fitAspect = camera.aspect; refit(); }
    stepViewOffset(dt);
    if (tween){
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const e = ease(tween.t);
      camera.position.lerpVectors(tween.p0, tween.p1, e);
      controls.target.lerpVectors(tween.a0, tween.a1, e);
      camera.fov = THREE.MathUtils.lerp(tween.f0, tween.f1, e); camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
      // 飞往或飞离贴地机位：近裁剪面跟着离地高度变，贴地时不切掉路面，升高后恢复默认、远处深度精度不受影响
      if (tween.nearMin < NEAR) setNear(THREE.MathUtils.clamp((camera.position.y - app.groundY) * 0.8, tween.nearMin, NEAR));
      if (tween.t >= 1){ const d = tween.done; tween = null; d && d(); }
      return;
    }
    if (state.mode === 'roam'){
      roamU = (roamU + dt / (def.roamPeriod || 55)) % 1;
      def.roam(roamU, T, pos, look);
      camera.position.copy(pos); camera.lookAt(look);
      return;
    }
    if (state.mode === 'orbit'){
      if (controls.autoRotate){ const az = controls.getAzimuthalAngle(); if (az > azMax) controls.autoRotateSpeed = 0.3; else if (az < azMin) controls.autoRotateSpeed = -0.3; }
      controls.update();
    }
  }
  return {
    controls, homePos, flyTo, enterSpot, goHome, setRoam, update, fovFor,
    get tween(){ return tween; },
    on(k, f){ listeners[k].push(f); },
  };
}
