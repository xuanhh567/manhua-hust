// 镜头：全景轨道、飞到机位、漫游
import { THREE, reduceMotion } from './ctx.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { state } from './season.js';

// def.home: { pos, target, fov, azimuth: [min, max] }，def.spots: [{ id, name, look, at, fov, pin, tips }]
// def.roam(u, T, pos, look)：u 从 0 到 1 走完一遍，写入镜头位置和看向的点；def.roamPeriod 秒，def.roamFov
export function createNav(app, def){
  const { camera, renderer } = app;
  const HOME = { pos: new THREE.Vector3(...def.home.pos), target: new THREE.Vector3(...def.home.target), fov: def.home.fov };
  const listeners = { spot: [], home: [], roam: [] };
  const emit = (k, v) => listeners[k].forEach(f => f(v));
  const homePos = () => {
    const k = THREE.MathUtils.clamp(1.1 / camera.aspect, 1, 2.0);
    return HOME.target.clone().add(HOME.pos.clone().sub(HOME.target).multiplyScalar(k));
  };
  camera.position.copy(homePos()); camera.fov = HOME.fov; camera.updateProjectionMatrix();
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 10; controls.maxDistance = 170;
  controls.maxPolarAngle = 1.38;
  controls.autoRotate = !reduceMotion; controls.autoRotateSpeed = -0.35;
  controls.update();
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  const [azMin, azMax] = def.home.azimuth || [-0.32, 0.32];

  let tween = null, roamU = 0;
  const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  function flyTo(pos, at, fov, dur, done){
    tween = { t: 0, dur: reduceMotion ? 0.001 : dur, p0: camera.position.clone(), p1: pos.clone(), a0: controls.target.clone(), a1: at.clone(), f0: camera.fov, f1: fov, done };
    controls.enabled = false; controls.autoRotate = false;
  }
  function enterSpot(s, instant){
    setRoam(false);
    state.mode = 'spot'; state.spot = s;
    emit('spot', s);
    flyTo(new THREE.Vector3(...s.look), new THREE.Vector3(...s.at), s.fov, instant ? 0.001 : 2.0);
  }
  function goHome(){
    state.mode = 'fly-home'; state.spot = null;
    emit('home');
    flyTo(homePos(), HOME.target, HOME.fov, 2.0, () => { state.mode = 'orbit'; controls.enabled = true; controls.update(); });
  }
  function setRoam(on, startU = 0){
    if (on === (state.mode === 'roam')) return;
    if (on){
      tween = null; controls.enabled = false; controls.autoRotate = false;
      state.mode = 'roam'; state.spot = null; roamU = startU; camera.fov = def.roamFov || 50; camera.updateProjectionMatrix();
      emit('roam', true);
    } else if (state.mode === 'roam'){ emit('roam', false); goHome(); }
  }
  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  function update(dt, T){
    if (tween){
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const e = ease(tween.t);
      camera.position.lerpVectors(tween.p0, tween.p1, e);
      controls.target.lerpVectors(tween.a0, tween.a1, e);
      camera.fov = THREE.MathUtils.lerp(tween.f0, tween.f1, e); camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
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
    controls, homePos, flyTo, enterSpot, goHome, setRoam, update,
    get tween(){ return tween; },
    on(k, f){ listeners[k].push(f); },
  };
}
