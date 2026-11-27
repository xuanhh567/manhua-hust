// 街道道具和人物：方灯笼路灯、铁艺长椅、自行车、电动车、私家车、石碑、行人、摄影者、校园电瓶车
import { THREE, C, mulberry32, toon, mesh, canvasTex } from './ctx.js';

export const lampMat = toon('#fff1cf', { emissive: 0xffc977, emissiveIntensity: 0.2 });
const poleMat = toon('#26292a');
const tireMat = toon('#2d2a2a'), metalMat = toon('#b9bdc0');
const lampLights = [];
const hooked = new WeakSet();
function hook(app){
  if (hooked.has(app)) return;
  hooked.add(app);
  app.onApply((cur) => {
    lampMat.emissiveIntensity = 0.15 + cur.night * 2.6;
    for (const l of lampLights) l.intensity = cur.night * 16;
  });
}

// 黑色细杆、方灯笼灯头（照实拍）；light 为 true 时夜里带一盏点光源
export function lanternLamp(app, x, z, { light = true, lightOffset = [0, 0] } = {}){
  hook(app);
  const g = new THREE.Group();
  const foot = mesh(new THREE.CylinderGeometry(0.17, 0.22, 0.45, 8), poleMat); foot.position.y = 0.22; g.add(foot);
  const pole = mesh(new THREE.CylinderGeometry(0.06, 0.09, 3.3, 8), poleMat); pole.position.y = 2.0; g.add(pole);
  const lan = mesh(new THREE.CylinderGeometry(0.24, 0.17, 0.46, 4), lampMat, false, false); lan.position.y = 3.86; lan.rotation.y = Math.PI / 4; g.add(lan);
  const cap = mesh(new THREE.ConeGeometry(0.36, 0.28, 4), poleMat); cap.position.y = 4.23; cap.rotation.y = Math.PI / 4; g.add(cap);
  const fin = mesh(new THREE.SphereGeometry(0.06, 8, 6), poleMat); fin.position.y = 4.42; g.add(fin);
  g.position.set(x, app.groundY, z); app.world.add(g);
  if (light){ const pl = new THREE.PointLight(0xffc27a, 0, 14, 2); pl.position.set(x + lightOffset[0], app.groundY + 3.6, z + lightOffset[1]); app.world.add(pl); lampLights.push(pl); }
  return g;
}

const benchFrame = toon('#2a2b2c'), slatMat = toon('#5b4434');
// 黑色铁艺长椅，默认靠背在 +x、人面朝 -x
export function bench(app, x, z, rotY){
  const g = new THREE.Group();
  const seat = mesh(new THREE.BoxGeometry(0.5, 0.07, 1.8), slatMat); seat.position.y = 0.46; g.add(seat);
  const back = mesh(new THREE.BoxGeometry(0.07, 0.4, 1.8), slatMat); back.position.set(0.26, 0.78, 0); back.rotation.z = -0.12; g.add(back);
  for (const dz of [-0.78, 0.78]){
    const leg = mesh(new THREE.BoxGeometry(0.52, 0.06, 0.07), benchFrame); leg.position.set(0.02, 0.43, dz); g.add(leg);
    const l1 = mesh(new THREE.BoxGeometry(0.06, 0.45, 0.07), benchFrame); l1.position.set(-0.2, 0.22, dz); l1.rotation.z = 0.15; g.add(l1);
    const l2 = mesh(new THREE.BoxGeometry(0.06, 0.85, 0.07), benchFrame); l2.position.set(0.24, 0.42, dz); l2.rotation.z = -0.12; g.add(l2);
  }
  g.position.set(x, app.groundY, z); g.rotation.y = rotY; app.world.add(g);
  return g;
}

const wheelGeo = new THREE.TorusGeometry(0.32, 0.035, 6, 16);
// 自行车，车身沿局部 z；只返回 Group，由调用方摆放
export function bike(color, basket){
  const g = new THREE.Group(); const fm = toon(color);
  for (const dz of [-0.5, 0.5]){ const w = mesh(wheelGeo, tireMat); w.rotation.y = Math.PI / 2; w.position.set(0, 0.34, dz); g.add(w); }
  const top = mesh(new THREE.BoxGeometry(0.05, 0.05, 0.78), fm); top.position.set(0, 0.68, 0.02); g.add(top);
  const down = mesh(new THREE.BoxGeometry(0.05, 0.05, 0.72), fm); down.position.set(0, 0.5, 0.06); down.rotation.x = 0.55; g.add(down);
  const post = mesh(new THREE.BoxGeometry(0.05, 0.46, 0.05), fm); post.position.set(0, 0.56, -0.24); g.add(post);
  const fork = mesh(new THREE.BoxGeometry(0.05, 0.6, 0.05), metalMat); fork.position.set(0, 0.62, 0.46); fork.rotation.x = -0.25; g.add(fork);
  const bar = mesh(new THREE.BoxGeometry(0.52, 0.04, 0.04), metalMat); bar.position.set(0, 0.92, 0.4); g.add(bar);
  const seat = mesh(new THREE.BoxGeometry(0.13, 0.05, 0.26), tireMat); seat.position.set(0, 0.81, -0.26); g.add(seat);
  if (basket){ const b = mesh(new THREE.BoxGeometry(0.34, 0.2, 0.28), metalMat); b.position.set(0, 0.86, 0.62); g.add(b); }
  return g;
}

const scooterWheel = new THREE.TorusGeometry(0.2, 0.07, 6, 12);
// 电动车，车身沿局部 z
export function scooter(color){
  const g = new THREE.Group(); const bm = toon(color);
  for (const dz of [-0.48, 0.5]){ const w = mesh(scooterWheel, tireMat); w.rotation.y = Math.PI / 2; w.position.set(0, 0.24, dz); g.add(w); }
  const deck = mesh(new THREE.BoxGeometry(0.34, 0.12, 0.9), bm); deck.position.set(0, 0.34, 0.02); g.add(deck);
  const rear = mesh(new THREE.BoxGeometry(0.38, 0.34, 0.6), bm); rear.position.set(0, 0.56, -0.25); g.add(rear);
  const seat = mesh(new THREE.BoxGeometry(0.32, 0.09, 0.56), tireMat); seat.position.set(0, 0.77, -0.24); g.add(seat);
  const col = mesh(new THREE.BoxGeometry(0.16, 0.8, 0.14), bm); col.position.set(0, 0.74, 0.44); col.rotation.x = -0.22; g.add(col);
  const bar = mesh(new THREE.BoxGeometry(0.58, 0.05, 0.05), tireMat); bar.position.set(0, 1.12, 0.52); g.add(bar);
  const hl = mesh(new THREE.BoxGeometry(0.14, 0.1, 0.05), lampMat, false, false); hl.position.set(0, 0.98, 0.56); g.add(hl);
  return g;
}

const glassMat = toon('#3e4f5a');
export function parkedCar(app, color, x, z, rotY){
  const g = new THREE.Group(); const bm = toon(color);
  const body = mesh(new THREE.BoxGeometry(1.8, 0.62, 4.1), bm); body.position.y = 0.56; g.add(body);
  const cab = mesh(new THREE.BoxGeometry(1.62, 0.56, 2.2), glassMat); cab.position.set(0, 1.13, -0.25); g.add(cab);
  const roofC = mesh(new THREE.BoxGeometry(1.58, 0.08, 1.9), bm); roofC.position.set(0, 1.44, -0.3); g.add(roofC);
  for (const wx of [-0.86, 0.86]) for (const wz of [-1.3, 1.3]){ const w = mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 14), tireMat); w.rotation.z = Math.PI / 2; w.position.set(wx, 0.33, wz); g.add(w); }
  g.position.set(x, app.groundY, z); g.rotation.y = rotY; app.world.add(g);
  return g;
}

// 石碑：title 大字、sub 小字，刻在 +z 面
export function stoneSign(app, { title, sub, x, z, rotY = 0 }){
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 220;
  const tex = canvasTex(cv);
  const draw = () => {
    const g = cv.getContext('2d');
    g.fillStyle = '#c4bdaf'; g.fillRect(0, 0, 512, 220);
    const rnd = mulberry32(5);
    for (let i = 0; i < 400; i++){ g.fillStyle = `rgba(80,70,60,${rnd() * 0.08})`; g.fillRect(rnd() * 512, rnd() * 220, 3, 3); }
    g.fillStyle = '#9a2f22'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '400 112px "ZCOOL KuaiLe","Noto Sans SC",sans-serif'; g.fillText(title, 256, 98);
    g.fillStyle = '#5a4f45'; g.font = '500 24px "JetBrains Mono",monospace'; g.fillText(sub, 256, 182);
    tex.needsUpdate = true;
  };
  draw(); document.fonts?.ready?.then(draw);
  const stone = toon('#bdb6a8');
  const s = mesh(new THREE.BoxGeometry(2.6, 1.15, 0.6), [stone, stone, stone, stone, toon(0xffffff, { map: tex }), stone]);
  s.position.set(x, app.groundY + 0.58, z); s.rotation.y = rotY; app.world.add(s);
  return s;
}

const skinMat = toon('#f1c9a5'), hairMat = toon('#2b2422'), camBodyMat = toon('#1f1f22');
const hairGeo = new THREE.SphereGeometry(0.225, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.36);
// pose: stand | crouch | sit；默认面朝 +z
export function person(app, coat, pants, pose = 'stand'){
  const g = new THREE.Group();
  const pm = toon(pants), cm = toon(coat);
  if (pose === 'sit'){
    const thighs = mesh(new THREE.BoxGeometry(0.34, 0.2, 0.62), pm); thighs.position.set(0, 0.12, 0.22); g.add(thighs);
    const body = mesh(new THREE.CapsuleGeometry(0.25, 0.4, 4, 10), cm); body.position.set(0, 0.56, -0.05); g.add(body);
    const head = mesh(new THREE.SphereGeometry(0.21, 14, 10), skinMat); head.position.set(0, 1.05, -0.02); g.add(head);
    const hair = mesh(hairGeo, hairMat); hair.position.set(0, 1.07, -0.04); g.add(hair);
  } else {
    const crouch = pose === 'crouch';
    const legs = mesh(new THREE.BoxGeometry(0.34, crouch ? 0.4 : 0.72, 0.22), pm); legs.position.y = crouch ? 0.2 : 0.36; g.add(legs);
    const by = crouch ? 0.72 : 1.06;
    const body = mesh(new THREE.CapsuleGeometry(0.25, 0.42, 4, 10), cm); body.position.y = by; if (crouch) body.rotation.x = 0.35; g.add(body);
    const head = mesh(new THREE.SphereGeometry(0.21, 14, 10), skinMat); head.position.set(0, by + 0.5, crouch ? 0.15 : 0); g.add(head);
    const hair = mesh(hairGeo, hairMat); hair.position.set(0, by + 0.52, crouch ? 0.13 : 0); g.add(hair);
    if (crouch){ const cam = mesh(new THREE.BoxGeometry(0.22, 0.15, 0.12), camBodyMat); cam.position.set(0, by + 0.46, 0.42); g.add(cam); }
  }
  app.world.add(g); return g;
}
// 拿相机的人（站姿会补一台相机）
export function photographer(app, coat, pants, x, z, rotY, pose){
  const g = person(app, coat, pants, pose);
  if (pose === 'stand'){ const cam = mesh(new THREE.BoxGeometry(0.22, 0.15, 0.12), camBodyMat); cam.position.set(0, 1.52, 0.28); g.add(cam); }
  g.position.set(x, app.groundY, z); g.rotation.y = rotY; return g;
}

// 绿色校园电瓶车，车头朝 +z
export function shuttle(app){
  const car = new THREE.Group();
  const green = toon('#3fb04d'), white = toon('#f4f2ec'), glass = toon('#36505f'), seatM = toon('#2f3b45');
  const body = mesh(new THREE.BoxGeometry(1.6, 0.55, 2.9), green); body.position.y = 0.6; car.add(body);
  const skirt = mesh(new THREE.BoxGeometry(1.64, 0.14, 2.94), white); skirt.position.y = 0.92; car.add(skirt);
  const roof = mesh(new THREE.BoxGeometry(1.72, 0.12, 3.05), white); roof.position.y = 2.0; car.add(roof);
  for (const x of [-0.74, 0.74]) for (const z of [-1.35, 1.35]){ const p = mesh(new THREE.BoxGeometry(0.07, 1.0, 0.07), white); p.position.set(x, 1.45, z); car.add(p); }
  const ws = mesh(new THREE.BoxGeometry(1.42, 0.8, 0.05), glass); ws.position.set(0, 1.45, 1.38); ws.rotation.x = -0.12; car.add(ws);
  for (const z of [-0.6, 0.35]){ const s = mesh(new THREE.BoxGeometry(1.3, 0.38, 0.5), seatM); s.position.set(0, 1.08, z); car.add(s); }
  for (const x of [-0.78, 0.78]) for (const z of [-0.98, 0.98]){ const w = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 14), tireMat); w.rotation.z = Math.PI / 2; w.position.set(x, 0.3, z); car.add(w); }
  for (const x of [-0.5, 0.5]){ const l = mesh(new THREE.BoxGeometry(0.26, 0.14, 0.05), lampMat, false, false); l.position.set(x, 0.72, 1.47); car.add(l); }
  app.world.add(car);
  return car;
}
