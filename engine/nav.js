// 镜头：全景轨道、飞到机位、漫游、自由视角
import { THREE, reduceMotion } from './ctx.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { state } from './season.js';

// def.home: { pos, target, fov, azimuth: [min, max] }
// def.spots: [{ id, name, look, at, mm, near?, pin, tips, photo? }]：mm 是等效 35mm 画幅的焦距；没有 mm 时用 fov（竖直视角）
// def.roam(u, T, pos, look)：u 从 0 到 1 走完一遍，写入镜头位置和看向的点；def.roamPeriod 秒；def.roamMm 漫游焦距（缺省 24mm）
// def.bounds：可选 { x: [x0, x1], z: [z0, z1], y?: [, yMax] }，自由视角能走的范围（场景坐标，米），一般就是底座范围；
//   y 缺省时最高飞到 groundY + 范围长边的 0.6 倍（25–70 m）。没给 bounds 时按全景视角估一个
// app.colliders：可选，自由视角不能穿过的竖直盒子 [{ x, z, c, s, hx, hz, y0, y1, top }]（building.js 的 addCollider 登记）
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
  const EYE = 1.6;          // 人眼离地
  const MIN_H = 0.5;        // 飞行时离地面（或楼顶）最低
  const RAD = 0.4;          // 人的半径：离墙至少这么远
  const NEAR_FREE = 0.15;   // 贴墙时 16mm 广角的近裁剪面四角离眼睛约 0.25 m，比 RAD 小，不会切进墙里
  const WALK = 3.2, CLIMB = 2.6, RUN = 3;   // 走、升降（米/秒），Shift 或摇杆拖出圈外时乘 RUN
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

  const fp = new THREE.Vector3(), fv = new THREE.Vector3(), fe = new THREE.Euler(0, 0, 0, 'YXZ'), V1 = new THREE.Vector3();
  let yaw = 0, pitch = 0, mmCur = ROAM_MM, mmWant = ROAM_MM, lookX = 0, lookY = 0, bobT = 0, floorY = GROUND;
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

  // 和楼的碰撞：人是半径 RAD 的竖直圆柱，楼是绕 y 轴转过的盒子。圆和盒子在水平面上相交时沿最近点推出去，
  // 推力和墙垂直，贴着墙走就是沿墙滑动。上一步还在盒顶 MIN_H 以上的（从上面落下来），盒顶当地面，返回最高的那个地面
  function collide(prevY){
    const list = app.colliders;
    let floor = GROUND;
    if (!list || !list.length) return floor;
    for (let pass = 0; pass < 2; pass++){   // 两遍：墙角处被一面墙推出去后可能又压进另一面
      for (let i = 0; i < list.length; i++){
        const o = list[i];
        const dx = fp.x - o.x, dz = fp.z - o.z;
        const lx = o.c * dx - o.s * dz, lz = o.s * dx + o.c * dz;   // 世界 → 盒子局部
        const px = lx - clamp(lx, -o.hx, o.hx), pz = lz - clamp(lz, -o.hz, o.hz);
        const d2 = px * px + pz * pz;
        if (d2 >= RAD * RAD) continue;
        if (o.top !== false && prevY >= o.y1 + MIN_H - 1e-3){ if (o.y1 > floor) floor = o.y1; continue; }
        if (fp.y >= o.y1 + MIN_H || fp.y < o.y0 - MIN_H) continue;   // 在盒子上方飞过，或从悬空的盒子（雨棚）底下走过
        let nx, nz;
        if (d2 > 1e-10){ const d = Math.sqrt(d2), k = (RAD - d) / d; nx = px * k; nz = pz * k; }
        else {   // 圆心已经在盒子里：从最近的一边推出去
          const ex = o.hx - Math.abs(lx), ez = o.hz - Math.abs(lz);
          if (ex < ez){ nx = (ex + RAD) * (lx < 0 ? -1 : 1); nz = 0; } else { nx = 0; nz = (ez + RAD) * (lz < 0 ? -1 : 1); }
        }
        fp.x += o.c * nx + o.s * nz; fp.z += o.c * nz - o.s * nx;   // 局部 → 世界
      }
    }
    return floor;
  }
  function clampBounds(){
    fp.x = clamp(fp.x, BD.x0 + RAD, BD.x1 - RAD);
    fp.z = clamp(fp.z, BD.z0 + RAD, BD.z1 - RAD);
  }

  // 进入自由视角：水平位置收进范围（全景时镜头在底座外面，落到离它最近的边上）、推出楼外，落到人眼高度；
  // 朝向沿用当前镜头的水平朝向，抬平
  function startLand(instant){
    camera.getWorldDirection(V1);
    const yaw0 = Math.atan2(-V1.x, -V1.z), pitch0 = Math.asin(clamp(V1.y, -1, 1));
    yaw = yaw0; pitch = 0;
    fp.set(clamp(camera.position.x, BD.x0 + 1, BD.x1 - 1), GROUND + EYE, clamp(camera.position.z, BD.z0 + 1, BD.z1 - 1));
    for (let i = 0; i < 3; i++){ collide(fp.y); clampBounds(); }
    floorY = GROUND; fv.set(0, 0, 0);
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
    const hAbove = Math.max(0, fp.y - floorY - EYE);   // 飞得越高走得越快，俯瞰时不至于挪不动
    const sp = WALK * run * (1 + hAbove / 12);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const tx = (ix * cy - iz * sy) * sp, tz = (-ix * sy - iz * cy) * sp;
    const a = reduceMotion ? 1 : 1 - Math.exp(-dt * 10);
    fv.x += (tx - fv.x) * a; fv.z += (tz - fv.z) * a;
    if (lift){
      fv.y += (lift * CLIMB * (run > 1 ? 2.5 : 1) * (1 + hAbove / 15) - fv.y) * a;
    } else {
      // 松开升降键时离人眼高度不到 0.35 m，就落回人眼高度；更低（蹲着看）或更高（飞着）就停在那里
      const dy = floorY + EYE - fp.y;
      fv.y = Math.abs(dy) < 0.35 ? dy * 5 : fv.y * (1 - a);
    }
    // 积分：一步不超过 0.3 m，快速移动时也不会穿过薄墙
    const mx = fv.x * dt, mz = fv.z * dt, my = fv.y * dt;
    const n = Math.min(8, Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.3)));
    for (let i = 0; i < n; i++){
      const py = fp.y;
      fp.x += mx / n; fp.z += mz / n; fp.y += my / n;
      floorY = collide(py);
      clampBounds();
      if (fp.y < floorY + MIN_H){ fp.y = floorY + MIN_H; if (fv.y < 0) fv.y = 0; }
      if (fp.y > BD.yMax){ fp.y = BD.yMax; if (fv.y > 0) fv.y = 0; }
    }
    // 走路时镜头轻轻起伏（只在人眼高度、地面上）
    const hs = Math.hypot(fv.x, fv.z);
    let bob = 0;
    if (!reduceMotion && Math.abs(fp.y - floorY - EYE) < 0.06){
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
    if (state.mode === 'free'){ stepFree(dt); return; }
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
    setFree, freeInput,
    get tween(){ return tween; },
    on(k, f){ listeners[k].push(f); },
  };
}
