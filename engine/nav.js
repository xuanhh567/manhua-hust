// 镜头：全景轨道、飞到机位、漫游、自由视角
import { THREE, reduceMotion } from './ctx.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { state } from './season.js';

// def.home: { pos, target, fov, azimuth: [min, max] }
// def.spots: [{ id, name, look, at, mm, near?, pin, tips, photo? }]：mm 是等效 35mm 画幅的焦距；没有 mm 时用 fov（竖直视角）
// def.roam(u, T, pos, look)：u 从 0 到 1 走完一遍，写入镜头位置和看向的点；def.roamPeriod 秒；def.roamMm 漫游焦距（缺省 24mm）
//   def.roamLoop：可选，路线是不是首尾相接的一圈。缺省按 u = 0 和 u → 1 两头的镜头自动判断；
//   不闭合的路线走到头时淡出到黑、跳回起点、再淡入（各 0.7 s），不会一下跳回去
// def.bounds：可选 { x: [x0, x1], z: [z0, z1], y?: [, yMax] }，自由视角能走的范围（场景坐标，米），一般就是底座范围；
//   y 缺省时最高飞到 groundY + 范围长边的 0.6 倍（25–70 m）。没给 bounds 时按全景视角估一个
// app.colliders：可选，自由视角不能穿过的竖直盒子 [{ x, z, c, s, hx, hz, y0, y1, top }]（building.js 的 addCollider 登记）
// app.surfaceAt(x, z)：特殊地表（core.js 的 addSurface 登记）。walk: false 的（水面）自由视角走不上去、也降不下去；
//   其他的地面高度按 s.y 算（汀步、台基、楼顶）。细节见文件末尾的 createFreeBody
//
// 自由视角（state.mode = 'free'）：从当前镜头平滑落到人眼高度，之后由键盘、鼠标、触屏积分移动。
//   桌面：WASD/方向键走，按住拖动或点一下画面（指针锁定）转视角，Shift 加速，E/空格升、Q/C 降，滚轮变焦
//   手机：ui.js 的摇杆和升降按钮写 nav.freeInput；单指拖动画面转视角、双指捏合变焦在这里处理
export function createNav(app, def){
  const { camera, renderer } = app;
  const HOME = { pos: new THREE.Vector3(...def.home.pos), target: new THREE.Vector3(...def.home.target), fov: def.home.fov };
  const NEAR = camera.near;   // 默认近裁剪面，贴地机位离开时恢复
  const ROAM_MM = def.roamMm || 24;
  const listeners = { spot: [], home: [], roam: [], free: [] };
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
    if (state.mode === 'free') leaveFree();
    setRoam(false);
    state.mode = 'spot'; state.spot = s;
    emit('spot', s);
    const near = s.near || NEAR;
    if (instant) setNear(near);
    flyTo(new THREE.Vector3(...s.look), new THREE.Vector3(...s.at), spotFov(s), instant ? 0.001 : 2.0, () => setNear(near), { mm: s.mm, nearMin: Math.min(near, camera.near) });
  }
  function goHome(){
    if (state.mode === 'free') leaveFree();
    state.mode = 'fly-home'; state.spot = null;
    emit('home');
    flyTo(homePos(), HOME.target, HOME.fov, 2.0, () => { setNear(NEAR); state.mode = 'orbit'; controls.enabled = true; controls.update(); }, { home: true, nearMin: camera.near });
  }
  function setRoam(on, startU = 0){
    if (on === (state.mode === 'roam')) return;
    if (on){
      if (state.mode === 'free') leaveFree();
      tween = null; controls.enabled = false; controls.autoRotate = false;
      setNear(NEAR);
      state.mode = 'roam'; state.spot = null; roamU = startU; roamWrapped = false; camera.fov = fovFor(ROAM_MM); camera.updateProjectionMatrix();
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
    } else if (state.mode === 'free'){
      if (!land) camera.fov = fovFor(mmCur);   // 落地过程中每帧按 fovFor 重算终点，不用管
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

  /* ---------- 自由视角 ---------- */
  const { clamp } = THREE.MathUtils;
  const GROUND = app.groundY ?? 0;
  const { EYE, WALK, RUN } = FREE;   // 人眼离地、走路速度、加速倍数；碰撞、地表、台阶、积分见文件末尾的 createFreeBody
  const NEAR_FREE = 0.15;   // 贴墙时 16mm 广角的近裁剪面四角离眼睛约 0.25 m，比人的半径（0.4 m）小，不会切进墙里
  const MM_MIN = 16, MM_MAX = 120;
  // 能走的范围：spots.js 的 bounds；没有时按全景视角估一个
  const BD = (() => {
    const b = def.bounds;
    let x0, x1, z0, z1;
    if (b && b.x && b.z){ [x0, x1] = b.x; [z0, z1] = b.z; }
    else {
      const r = Math.max(30, HOME.pos.distanceTo(HOME.target) * 0.55);
      x0 = HOME.target.x - r; x1 = HOME.target.x + r; z0 = HOME.target.z - r; z1 = HOME.target.z + r;
    }
    const yMax = (b && b.y && b.y[1] != null) ? b.y[1] : GROUND + clamp(Math.max(x1 - x0, z1 - z0) * 0.6, 25, 70);
    return { x0, x1, z0, z1, yMax };
  })();

  const body = createFreeBody(app, BD), fp = body.fp, fv = body.fv;
  const fe = new THREE.Euler(0, 0, 0, 'YXZ'), V1 = new THREE.Vector3();
  let yaw = 0, pitch = 0, mmCur = ROAM_MM, mmWant = ROAM_MM, lookX = 0, lookY = 0, bobT = 0;
  // 落地过程：从进入时的镜头位置、朝向、视角插值到 fp / (pitch, yaw) / fovFor(mmCur)
  let land = null;
  const landP0 = new THREE.Vector3();
  // 键盘状态（按物理键位，AZERTY 键盘也是左手那一块）
  const keys = { f: 0, b: 0, l: 0, r: 0, u: 0, d: 0, run: 0 };
  const KEYMAP = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
    KeyE: 'u', Space: 'u', KeyQ: 'd', KeyC: 'd', ShiftLeft: 'run', ShiftRight: 'run' };
  // ui.js 的摇杆和升降按钮写这里：mx 右为正、mz 前为正（−1–1），lift 升为正，run 为真时加速
  const freeInput = { mx: 0, mz: 0, lift: 0, run: false };
  function clearInput(){
    for (const k in keys) keys[k] = 0;
    freeInput.mx = freeInput.mz = freeInput.lift = 0; freeInput.run = false;
    lookX = lookY = 0; mouse.on = false; touches.length = 0;
  }

  // 进入自由视角：水平位置收进范围（全景时镜头在底座外面，落到离它最近的边上），找离它最近的能站的地方（不在楼里、不在水上），
  // 落到人眼高度；朝向沿用当前镜头的水平朝向，抬平
  function startLand(instant){
    camera.getWorldDirection(V1);
    const yaw0 = Math.atan2(-V1.x, -V1.z), pitch0 = Math.asin(clamp(V1.y, -1, 1));
    yaw = yaw0; pitch = 0;
    body.place(camera.position.x, camera.position.z);
    fv.set(0, 0, 0);
    if (instant){
      land = null;
      applyFreeCamera(0);
      camera.fov = fovFor(mmCur); camera.updateProjectionMatrix();
      return;
    }
    landP0.copy(camera.position);
    const dist = landP0.distanceTo(fp);
    land = { t: 0, dur: clamp(0.9 + dist / 60, 1.0, 2.2), yaw0, pitch0, f0: camera.fov };
  }
  function stepLand(dt){
    land.t = Math.min(1, land.t + dt / land.dur);
    const e = ease(land.t);
    camera.position.lerpVectors(landP0, fp, e);
    fe.set(THREE.MathUtils.lerp(land.pitch0, pitch, e), land.yaw0, 0);   // 水平朝向不变，只把俯仰抬平，不会歪头
    camera.quaternion.setFromEuler(fe);
    camera.fov = THREE.MathUtils.lerp(land.f0, fovFor(mmCur), e); camera.updateProjectionMatrix();
    if (land.t >= 1){ land = null; lookX = lookY = 0; }
  }
  function applyFreeCamera(bob){
    camera.position.set(fp.x, fp.y + bob, fp.z);
    fe.set(pitch, yaw, 0);
    camera.quaternion.setFromEuler(fe);
  }

  function setFree(on, instant){
    if (on === (state.mode === 'free')) return;
    if (on){
      const wasRoam = state.mode === 'roam';
      tween = null; controls.enabled = false; controls.autoRotate = false;
      state.mode = 'free'; state.spot = null;
      if (wasRoam) emit('roam', false);
      setNear(NEAR_FREE);
      clearInput();
      // 焦点留在「自由」按钮上的话，空格会再点一次按钮
      const ae = document.activeElement;
      if (ae && ae !== document.body && ae.tagName === 'BUTTON') ae.blur();
      startLand(instant || reduceMotion);
      emit('free', true);
    } else {
      goHome();   // goHome 里先 leaveFree
    }
  }
  // 离开自由视角的收尾（去哪由调用方决定）：放开鼠标，把轨道中心放到视线前方，接下来的飞行从当前视线起飞，不会先掉头
  function leaveFree(){
    land = null; clearInput();
    if (document.pointerLockElement === renderer.domElement) document.exitPointerLock?.();
    camera.getWorldDirection(V1);
    controls.target.copy(camera.position).addScaledVector(V1, 12);
    emit('free', false);
  }

  function stepFree(dt){
    if (land){ stepLand(dt); return; }
    // 视角
    if (lookX || lookY){
      yaw += lookX; pitch = clamp(pitch + lookY, -1.45, 1.45); lookX = lookY = 0;
      if (yaw > Math.PI) yaw -= 2 * Math.PI; else if (yaw < -Math.PI) yaw += 2 * Math.PI;
    }
    // 焦距（滚轮、捏合改 mmWant，这里缓动过去）
    if (Math.abs(mmWant - mmCur) > 0.01){
      mmCur += (mmWant - mmCur) * (reduceMotion ? 1 : Math.min(1, dt * 10));
      camera.fov = fovFor(mmCur); camera.updateProjectionMatrix();
    }
    // 输入 → 目标速度：前 (−sin yaw, −cos yaw)，右 (cos yaw, −sin yaw)
    let ix = keys.r - keys.l + freeInput.mx, iz = keys.f - keys.b + freeInput.mz;
    const il = Math.hypot(ix, iz);
    if (il > 1){ ix /= il; iz /= il; }
    const lift = clamp(keys.u - keys.d + freeInput.lift, -1, 1);
    const run = (keys.run || freeInput.run) ? RUN : 1;
    body.move(dt, ix, iz, lift, run, yaw, reduceMotion);
    // 走路时镜头轻轻起伏（只在人眼高度、能站的地面上）
    const hs = Math.hypot(fv.x, fv.z);
    let bob = 0;
    if (!reduceMotion && body.sup && Math.abs(fp.y - body.floorY - EYE) < 0.06){
      bobT += dt * Math.min(hs, 9) * 2.4;
      bob = Math.sin(bobT) * 0.022 * Math.min(1, hs / WALK);
    }
    applyFreeCamera(bob);
  }

  /* ---------- 自由视角的输入：键盘、鼠标（拖动 / 指针锁定）、滚轮、触屏单指转视角和双指捏合 ---------- */
  const cv = renderer.domElement;
  const mouse = { on: false, id: -1, x: 0, y: 0, moved: 0, t0: 0 };
  const touches = [];   // 画面上按着的手指 { id, x, y }，最多两根
  let pinchD = 0, pinchMm = 0, unlockT = -1e9;
  const isField = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  // 拖动是「抓着画面走」：手指往右拖，画面跟着往右，视线往左转；拖过一整屏高约转过一个竖直视角
  function grabLook(dx, dy){
    const k = THREE.MathUtils.degToRad(camera.fov) / Math.max(1, innerHeight);
    lookX += dx * k; lookY += dy * k;
  }
  addEventListener('keydown', (e) => {
    if (state.mode !== 'free' || isField(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = KEYMAP[e.code];
    if (!k) return;
    keys[k] = 1; e.preventDefault();
  });
  addEventListener('keyup', (e) => {
    const k = KEYMAP[e.code];
    if (!k) return;
    keys[k] = 0;
    if (state.mode === 'free') e.preventDefault();
  });
  addEventListener('blur', () => { for (const k in keys) keys[k] = 0; });
  // 指针锁定时按 Esc，浏览器先放开鼠标；这一下不算「退出自由视角」（捕获阶段拦下，ui.js 收不到）
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) unlockT = performance.now(); });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || state.mode !== 'free') return;
    if (document.pointerLockElement === cv || performance.now() - unlockT < 300){
      e.stopImmediatePropagation();
      if (document.pointerLockElement === cv) document.exitPointerLock?.();
    }
  }, true);
  document.addEventListener('mousemove', (e) => {
    if (state.mode !== 'free' || land || document.pointerLockElement !== cv) return;
    const k = 0.0022 * camera.fov / 45;   // 长焦时转得慢些
    lookX -= e.movementX * k; lookY -= e.movementY * k;
  });
  cv.addEventListener('pointerdown', (e) => {
    if (state.mode !== 'free' || land) return;
    if (e.pointerType === 'mouse'){
      if (e.button !== 0 || document.pointerLockElement === cv) return;
      Object.assign(mouse, { on: true, id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, t0: performance.now() });
    } else {
      if (touches.length >= 2) return;
      touches.push({ id: e.pointerId, x: e.clientX, y: e.clientY });
      if (touches.length === 2){
        pinchD = Math.max(1, Math.hypot(touches[0].x - touches[1].x, touches[0].y - touches[1].y)); pinchMm = mmWant;
      }
    }
    try { cv.setPointerCapture(e.pointerId); } catch (err){}
  });
  cv.addEventListener('pointermove', (e) => {
    if (state.mode !== 'free' || land) return;
    if (mouse.on && e.pointerId === mouse.id){
      const dx = e.clientX - mouse.x, dy = e.clientY - mouse.y;
      mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved += Math.abs(dx) + Math.abs(dy);
      grabLook(dx, dy);
      return;
    }
    let t = null;
    for (const p of touches) if (p.id === e.pointerId) t = p;
    if (!t) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    t.x = e.clientX; t.y = e.clientY;
    if (touches.length === 1) grabLook(dx, dy);
    else {
      const d = Math.hypot(touches[0].x - touches[1].x, touches[0].y - touches[1].y);
      mmWant = clamp(pinchMm * d / pinchD, MM_MIN, MM_MAX);   // 两指张开 = 拉近（焦距变长）
    }
  });
  function pointerEnd(e){
    if (mouse.on && e.pointerId === mouse.id){
      mouse.on = false;
      // 点一下（没怎么动、很快松开）：锁定鼠标，之后不用按着也能转视角。嵌在不允许锁定的 iframe 里时什么也不发生
      if (e.type === 'pointerup' && state.mode === 'free' && !land && mouse.moved < 6 && performance.now() - mouse.t0 < 350){
        try { const p = cv.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err){}
      }
      return;
    }
    const i = touches.findIndex(p => p.id === e.pointerId);
    if (i >= 0) touches.splice(i, 1);   // 剩下的那根手指从它现在的位置接着转视角
  }
  cv.addEventListener('pointerup', pointerEnd);
  cv.addEventListener('pointercancel', pointerEnd);
  cv.addEventListener('wheel', (e) => {
    if (state.mode !== 'free') return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    mmWant = clamp(mmWant * Math.exp(-dy * 0.0012), MM_MIN, MM_MAX);   // 往上滚拉近
  }, { passive: false });

  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  // 漫游路线闭不闭合：def.roamLoop 给了就照它；没给时比较 u = 0 和 u → 1 两头的镜头位置和视线（相差 0.5 m 以内算闭合，直接接上）
  const ROAM_FADE = 0.7;
  const { smoothstep } = THREE.MathUtils;
  let roamWrapped = false, closedRoam = null, fadeA = 0, fadeEl = null;
  function roamClosed(){
    if (closedRoam === null){
      if (def.roamLoop != null) closedRoam = !!def.roamLoop;
      else {
        const p0 = new THREE.Vector3(), l0 = new THREE.Vector3(), p1 = new THREE.Vector3(), l1 = new THREE.Vector3();
        def.roam(0, 0, p0, l0); def.roam(1 - 1e-6, 0, p1, l1);
        closedRoam = p0.distanceTo(p1) < 0.5 && l0.sub(p0).normalize().dot(l1.sub(p1).normalize()) > 0.95;
      }
    }
    return closedRoam;
  }
  // 盖在画面上的黑色蒙层（只盖画布，不盖按钮；不挡鼠标）
  function setFade(a){
    if (a === fadeA) return;
    fadeA = a;
    if (!fadeEl){
      const host = renderer.domElement.parentNode;
      if (!host) return;
      fadeEl = document.createElement('div');
      fadeEl.setAttribute('aria-hidden', 'true');
      fadeEl.style.cssText = 'position:absolute;inset:0;background:#000;pointer-events:none;opacity:0';
      host.appendChild(fadeEl);
    }
    fadeEl.style.opacity = String(a);
  }
  function update(dt, T){
    if (fadeA && state.mode !== 'roam') setFade(0);   // 漫游淡出时被切走（点了机位、自由视角、回全景）：蒙层立刻撤掉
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
    if (state.mode === 'free'){ stepFree(dt); return; }
    if (state.mode === 'roam'){
      const per = def.roamPeriod || 55;
      roamU += dt / per;
      if (roamU >= 1){ roamU %= 1; roamWrapped = true; }
      // 不闭合的路线走到头要跳回起点：最后 ROAM_FADE 秒淡到黑，在全黑时跳回去，再用 ROAM_FADE 秒淡入（第一圈开头不淡入）
      if (!roamClosed()){
        const f = Math.min(0.2, ROAM_FADE / per);
        setFade(roamU > 1 - f ? smoothstep(roamU, 1 - f, 1) : roamWrapped && roamU < f ? 1 - smoothstep(roamU, 0, f) : 0);
      }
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
    setFree, freeInput,
    get tween(){ return tween; },
    on(k, f){ listeners[k].push(f); },
  };
}

/* ---------- 自由视角的身体：位置积分、碰撞盒、特殊地表 ----------
 * 纯计算，不碰 DOM 和镜头（createNav 里用；scratch 的模拟脚本也直接调它，和页面里跑的是同一份代码）
 * 人是半径 RAD 的竖直圆柱，眼睛在脚下地面以上 EYE。
 * 碰撞盒 app.colliders（building.js 的 addCollider 登记）：绕 y 轴转过的竖直盒子 { x, z, c, s, hx, hz, y0, y1, top }。
 *   圆和盒子在水平面上相交时沿最近点推出去，推力和墙垂直，贴着墙走就是沿墙滑动；
 *   上一步还在盒顶 MIN_H 以上的（从上面落下来，或者迈上不到 1.1 m 的台基），盒顶当地面；top: false 的盒子只挡不站。
 *   圆心已经进了盒子（被别的盒子挤进去）时，往上一步所在的那一侧推（看线段「上一步 → 现在」是从哪个面进来的），
 *   不按「离得最近的一面」推：沿岸一串短板里最近的一面常常是侧面，会把人沿着岸推走
 * 特殊地表 app.surfaceAt(x, z)（core.js 的 addSurface 登记，后登记的优先）：
 *   walk 不是 false：脚下地面换成 s.y（汀步、台基、楼顶），可以比 groundY 低，眼高跟着走
 *   walk: false：不能站（水面）。走路时这一步不迈过去，换个角度沿边滑；飞着（离地面高出 WALK_BAND 以上）可以飞过去，
 *     但最低只能降到 max(groundY, s.y) + EYE + HOVER，那个高度只是下限，不算地面：不会落回人眼高度、不起伏，没有「隐形地板」；
 *     盒顶能站的地方（比如用盒子做的台基）照样能站
 * 每一小步水平不超过 STEP（比 RAD 小得多：跑步、低帧率时也穿不过 0.2 m 的薄板）；这一步走不过去时依次试偏 ±26°、±52°、±72°
 *   的方向（沿着墙或水边滑），都不行就停在原地。推完还嵌在盒子里、或者被推出去 0.6 m 以上的，都算走不过去（不会被一串盒子接力推飞）
 * 迈上、迈下台阶（地面高度变了不到 1.2 m）时，高度差记进 climb，每帧缓动补上，眼睛不会一下跳上去；蹲着走时也保持蹲着的高度 */
// WALK、CLIMB：走、升降（米/秒），Shift 或摇杆拖出圈外时乘 RUN
export const FREE = { EYE: 1.6, MIN_H: 0.5, RAD: 0.4, HOVER: 0.5, STEP: 0.15, WALK_BAND: 0.35, WALK: 3.2, CLIMB: 2.6, RUN: 3 };
export function createFreeBody(app, BD){
  const { EYE, MIN_H, RAD, HOVER, STEP, WALK_BAND, WALK, CLIMB } = FREE;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const GROUND = app.groundY ?? 0;
  const fp = new THREE.Vector3(), fv = new THREE.Vector3();
  // floorY：脚下的地面（不能站的地方记 max(groundY, 水面)）；sup：脚下能不能站；minY：最低能降到的高度；climb：还没补完的台阶高度
  const body = { fp, fv, floorY: GROUND, sup: true, minY: GROUND + MIN_H, climb: 0, move, sub, settle, place };

  let nCol = -1;
  function prep(list){
    if (list.length === nCol) return;
    nCol = list.length;
    for (const o of list) o.br = Math.hypot(o.hx, o.hz) + RAD;   // 外接圆半径加人的半径：先用它排除远处的盒子
  }
  function clampBounds(){
    fp.x = clamp(fp.x, BD.x0 + RAD, BD.x1 - RAD);
    fp.z = clamp(fp.z, BD.z0 + RAD, BD.z1 - RAD);
  }
  // 和碰撞盒：两遍推出（墙角处被一面墙推出去后可能又压进另一面），收进范围，第三遍只量：还嵌着多深（pen）、脚下最高的盒顶
  // (px, pz, py)：这一小步之前的位置
  // floorIn：圆心落在盒子里面的那些盒顶里最高的（水面上只认它：站在台基边上，身子可以探出去，圆心不能悬在水上）
  let pen = 0, floorIn = -Infinity;
  function boxes(px, pz, py){
    const list = app.colliders;
    let floor = -Infinity;
    pen = 0; floorIn = -Infinity;
    if (!list || !list.length){ clampBounds(); return floor; }
    prep(list);
    for (let pass = 0; pass < 3; pass++){
      const measure = pass === 2;
      if (measure) clampBounds();
      floor = floorIn = -Infinity;
      for (let i = 0; i < list.length; i++){
        const o = list[i];
        const dx = fp.x - o.x, dz = fp.z - o.z;
        if (dx > o.br || -dx > o.br || dz > o.br || -dz > o.br) continue;
        const lx = o.c * dx - o.s * dz, lz = o.s * dx + o.c * dz;   // 世界 → 盒子局部
        const qx = lx - clamp(lx, -o.hx, o.hx), qz = lz - clamp(lz, -o.hz, o.hz);
        const d2 = qx * qx + qz * qz;
        if (d2 >= RAD * RAD) continue;
        if (o.top !== false && py >= o.y1 + MIN_H - 1e-3){ if (o.y1 > floor) floor = o.y1; if (d2 === 0 && o.y1 > floorIn) floorIn = o.y1; continue; }
        if (fp.y >= o.y1 + MIN_H || fp.y < o.y0 - MIN_H) continue;   // 在盒子上方飞过，或从悬空的盒子（雨棚）底下走过
        if (measure){ const p = RAD - Math.sqrt(d2); if (p > pen) pen = p; continue; }
        let nx, nz;
        if (d2 > 1e-10){ const d = Math.sqrt(d2), k = (RAD - d) / d; nx = qx * k; nz = qz * k; }
        else {
          // 圆心在盒子里：往上一步所在的那一侧推。上一步在盒子外：取线段最后穿进来的那个面；上一步也在里面：取最近的一面
          const ex = px - o.x, ez = pz - o.z, plx = o.c * ex - o.s * ez, plz = o.s * ex + o.c * ez;
          const ox = Math.abs(plx) - o.hx, oz = Math.abs(plz) - o.hz;
          let onX, sg;
          if (ox > 0 || oz > 0){
            onX = oz <= 0 ? true : ox <= 0 ? false : ox / (Math.abs(plx - lx) + 1e-9) > oz / (Math.abs(plz - lz) + 1e-9);
            sg = (onX ? plx : plz) < 0 ? -1 : 1;
          } else {
            onX = o.hx - Math.abs(lx) < o.hz - Math.abs(lz);
            sg = (onX ? lx : lz) < 0 ? -1 : 1;
          }
          if (onX){ nx = sg * (o.hx + RAD) - lx; nz = 0; } else { nx = 0; nz = sg * (o.hz + RAD) - lz; }
        }
        fp.x += o.c * nx + o.s * nz; fp.z += o.c * nz - o.s * nx;   // 局部 → 世界
      }
    }
    return floor;
  }
  // 脚下：特殊地表和盒顶合起来
  const R = { floor: GROUND, sup: true };
  function ground(boxFloor){
    const s = app.surfaceAt ? app.surfaceAt(fp.x, fp.z) : null;
    if (!s || s.walk !== false){ R.floor = Math.max(s ? (s.y ?? GROUND) : GROUND, boxFloor); R.sup = true; }
    else if (floorIn > -Infinity){ R.floor = floorIn; R.sup = true; }
    else { R.floor = Math.max(GROUND, s.y ?? GROUND); R.sup = false; }
  }
  // 从 (px, pz) 水平挪 (mx, mz)（fp.y 已经是这一步之后的高度）：能不能这么走，能的话 fp 停在推完的位置、R 是脚下
  function tryMove(px, pz, py, mx, mz, walking){
    fp.x = px + mx; fp.z = pz + mz;
    const bf = boxes(px, pz, py);
    if (pen > 0.05) return false;
    const ex = fp.x - px - mx, ez = fp.z - pz - mz;
    if (ex * ex + ez * ez > 0.36) return false;
    ground(bf);
    if (!R.sup && (walking || fp.y < R.floor + EYE + HOVER - 0.25)) return false;
    return true;
  }
  const ANG = [0.45, 0.9, 1.25].map(a => [Math.cos(a), Math.sin(a)]);
  // 一小步：水平 (mx, mz)（长度不超过 STEP），竖直 my。返回真表示碰到了地面或下限（调用方把向下的速度清零）
  function sub(mx, my, mz){
    const px = fp.x, py = fp.y, pz = fp.z, f0 = body.floorY, s0 = body.sup;
    const walking = s0 && py + body.climb - f0 - EYE < WALK_BAND;
    fp.y = py + my;
    let ok = tryMove(px, pz, py, mx, mz, walking);
    for (let i = 0; !ok && i < ANG.length; i++){
      const [c, s] = ANG[i];
      for (let sg = 1; sg >= -1; sg -= 2){
        fp.y = py + my;
        if (tryMove(px, pz, py, (mx * c - mz * s * sg) * c, (mz * c + mx * s * sg) * c, walking)){ ok = true; break; }
      }
    }
    if (!ok){
      fp.y = py + my;
      if (!tryMove(px, pz, py, 0, 0, walking)){ fp.x = px; fp.z = pz; R.floor = f0; R.sup = s0; }
    }
    if (walking && s0 && R.sup){ const d = R.floor - f0; if (d !== 0 && Math.abs(d) < 1.2) body.climb += d; }
    body.floorY = R.floor; body.sup = R.sup;
    if (R.sup){
      body.minY = R.floor + MIN_H;
      if (fp.y < body.minY){ fp.y = body.minY; return true; }
    } else {
      // 低于下限时不再往下；刚从低处飞进水面上空时差的那一点（最多 0.25 m）每小步补 3 cm，不跳
      body.minY = R.floor + EYE + HOVER;
      if (fp.y < body.minY){ fp.y = Math.min(body.minY, Math.max(fp.y, py) + 0.03); if (body.climb < 0) body.climb = 0; return true; }
    }
    return false;
  }
  // 每帧积分完：台阶高度差缓动补上（k 是这一帧补上的比例）
  function settle(k){
    if (!body.climb) return;
    const d = body.climb * k;
    fp.y += d; body.climb -= d;
    if (Math.abs(body.climb) < 1e-4){ fp.y += body.climb; body.climb = 0; }
  }
  // 一帧：输入 → 速度 → 分小步积分。ix 右、iz 前、lift 升（−1–1），run 加速倍数，yaw 朝向（前是 (−sin, −cos)），reduce 为真时不缓动
  function move(dt, ix, iz, lift, run, yaw, reduce){
    const hAbove = Math.max(0, fp.y - body.floorY - EYE);   // 飞得越高走得越快，俯瞰时不至于挪不动
    const sp = WALK * run * (1 + hAbove / 12);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const tx = (ix * cy - iz * sy) * sp, tz = (-ix * sy - iz * cy) * sp;
    const a = reduce ? 1 : 1 - Math.exp(-dt * 10);
    fv.x += (tx - fv.x) * a; fv.z += (tz - fv.z) * a;
    if (lift){
      fv.y += (lift * CLIMB * (run > 1 ? 2.5 : 1) * (1 + hAbove / 15) - fv.y) * a;
    } else {
      // 松开升降键时离人眼高度不到 WALK_BAND（台阶还没补完的那一截不算），就落回人眼高度；更低（蹲着看）或更高（飞着）就停在那里。
      // 脚下不能站（水面上空）时没有人眼高度可落，只是慢慢停住
      const dy = body.floorY + EYE - (fp.y + body.climb);
      fv.y = (body.sup && Math.abs(dy) < WALK_BAND) ? dy * 5 : fv.y * (1 - a);
    }
    // 一小步水平不超过 STEP，跑步、飞得快、帧率低时也不会穿过薄墙
    const mx = fv.x * dt, mz = fv.z * dt, my = fv.y * dt;
    const n = Math.min(64, Math.max(1, Math.ceil(Math.hypot(mx, mz) / STEP)));
    for (let i = 0; i < n; i++){
      if (sub(mx / n, my / n, mz / n) && fv.y < 0) fv.y = 0;
      if (fp.y > BD.yMax){ fp.y = BD.yMax; if (fv.y > 0) fv.y = 0; }
    }
    settle(reduce ? 1 : Math.min(1, dt * 10));
  }
  // 进入自由视角时找落脚点：(x, z) 收进范围后，由近到远（8 m 内，每圈 0.5 m）找第一个能站、不在楼里、离地不到 1.1 m 的地方，
  // 落到人眼高度；8 m 内都没有（比如池子正中）就推出楼外，悬在水面上方的下限高度
  function place(x, z){
    const x0 = clamp(x, BD.x0 + 1, BD.x1 - 1), z0 = clamp(z, BD.z0 + 1, BD.z1 - 1);
    body.climb = 0;
    for (let r = 0; r <= 8.01; r += 0.5){
      const n = r ? Math.round(r * 6) + 6 : 1;
      for (let k = 0; k < n; k++){
        const a = k / n * Math.PI * 2;
        fp.y = GROUND + EYE;
        if (tryMove(x0 + Math.cos(a) * r, z0 + Math.sin(a) * r, fp.y, 0, 0, true) && R.floor <= GROUND + EYE - MIN_H){
          body.floorY = R.floor; body.sup = true; body.minY = R.floor + MIN_H; fp.y = R.floor + EYE;
          return;
        }
      }
    }
    fp.set(x0, GROUND + EYE, z0);
    let bf = -Infinity;
    for (let i = 0; i < 3; i++) bf = boxes(fp.x, fp.z, fp.y);
    ground(bf);
    body.floorY = R.floor; body.sup = R.sup;
    body.minY = R.sup ? R.floor + MIN_H : R.floor + EYE + HOVER;
    fp.y = R.sup ? R.floor + EYE : body.minY;
  }
  return body;
}
