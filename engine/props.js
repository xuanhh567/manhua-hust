// 街道道具和人物：方灯笼路灯、铁艺长椅、自行车、电动车、私家车、石碑、行人、摄影者、校园电瓶车（人物的做法在 people.js）
// 每个道具内部的小零件按材质合并成一两个网格（零件颜色写进顶点色），一件道具只占一两个 draw call
import { THREE, mulberry32, toon, mesh, canvasTex } from './ctx.js';
import { SNOW } from './season.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { figure } from './people.js';
// 人物（静态的人、走路的人、外观）都在 people.js，这里转出，场景照旧从 props.js 引
export { walker, figure, figureGeometry, makeLook, personMat } from './people.js';

export const lampMat = toon('#fff1cf', { emissive: 0xffc977, emissiveIntensity: 0.2 });

/* ---------- 共用材质：白底 toon，颜色来自顶点色 ---------- */
// 道具材质：冬天朝上的面（标了 snow 的零件：座面、车顶、灯帽等）积一层雪
const snowU = { uSnow: { value: 0 }, uSnowCol: { value: SNOW } };
const propMat = toon(0xffffff, { vertexColors: true });
propMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, snowU);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float snowMask;\nvarying float vSnowMask;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSnowMask = snowMask;');
  // 必须插在 lights_toon_fragment 之前：那里会把 diffuseColor 拷进 material
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uSnow;\nuniform vec3 uSnowCol;\nvarying float vSnowMask;')
    .replace('#include <lights_toon_fragment>', `float snowAmt = vSnowMask * uSnow * smoothstep(0.55, 0.8, inverseTransformDirection(normal, viewMatrix).y);
  diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCol, snowAmt);
  #include <lights_toon_fragment>`);
};

const POLE = '#26292a', TIRE = '#2d2a2a', METAL = '#b9bdc0';

/* ---------- 拼装：零件按材质合并 ---------- */
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _E = new THREE.Euler(), _P = new THREE.Vector3(), _S = new THREE.Vector3(), _D = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0), _C = new THREE.Color();
// add(geo, color, x, y, z, o)：geo 不会被改动；o.rot 欧拉角，o.q 四元数（优先于 rot），o.scale 缩放，
// o.snow 为 1 时冬天积雪，o.mat 换材质（默认用 bake 传入的材质），o.cast / o.receive 阴影开关
function kit(){
  const parts = [];
  const k = {
    add(geo, color, x = 0, y = 0, z = 0, o = {}){ parts.push({ geo, color, x, y, z, o }); return k; },
    // 两个关节点之间的胶囊形肢体
    limb(color, a, b, r, o = {}){
      _D.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const len = _D.length();
      const q = new THREE.Quaternion().setFromUnitVectors(_Y, _D.divideScalar(len || 1));
      return k.add(new THREE.CapsuleGeometry(r, Math.max(len, 0.001), 3, 8), color, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, { ...o, q });
    },
    // 返回 [{ geo, mat, cast, receive }]，同材质、同阴影开关的零件合成一个几何
    bake(defMat){
      const groups = new Map();
      for (const p of parts){
        const mat = p.o.mat || defMat, cast = p.o.cast ?? true, receive = p.o.receive ?? true;
        const key = mat.uuid + (cast ? 1 : 0) + (receive ? 1 : 0);
        let G = groups.get(key);
        if (!G) groups.set(key, G = { mat, cast, receive, geos: [] });
        const g = p.geo.clone();
        if (p.o.q) _Q.copy(p.o.q); else _Q.setFromEuler(_E.set(...(p.o.rot || [0, 0, 0])));
        _M.compose(_P.set(p.x, p.y, p.z), _Q, _S.set(...(p.o.scale || [1, 1, 1])));
        g.applyMatrix4(_M);
        const n = g.attributes.position.count;
        _C.set(p.color ?? 0xffffff);
        const col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++){ col[i * 3] = _C.r; col[i * 3 + 1] = _C.g; col[i * 3 + 2] = _C.b; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.setAttribute('snowMask', new THREE.BufferAttribute(new Float32Array(n).fill(p.o.snow ? 1 : 0), 1));
        G.geos.push(g);
      }
      return [...groups.values()].map(G => {
        const geo = mergeGeometries(G.geos, false);
        for (const g of G.geos) g.dispose();
        return { geo, mat: G.mat, cast: G.cast, receive: G.receive };
      });
    },
  };
  return k;
}
// 同样的道具（同色同款）共用合并好的几何
const baked = new Map();
function assemble(key, make, defMat = propMat){
  let b = baked.get(key);
  if (!b){ b = make().bake(defMat); baked.set(key, b); }
  const g = new THREE.Group();
  for (const p of b) g.add(mesh(p.geo, p.mat, p.cast, p.receive));
  return g;
}

/* ---------- 路灯光池和光晕 ---------- */
// 不用点光源（手机上每个片元要多算一盏灯），改成在地面材质里画两档硬边暖色光池
const LAMP_MAX = 16;
const poolXZ = Array.from({ length: LAMP_MAX }, () => new THREE.Vector2(1e4, 1e4));
let poolN = 0;
const poolU = { uLampXZ: { value: poolXZ }, uLampNight: { value: 0 } };
// 每盏灯光池中心（世界坐标 x、z），按添加顺序
export const lampSpots = [];
const poolMats = new WeakSet();
// 给地面类材质（toon、lambert、phong、standard，普通或实例化网格都行）加路灯光池，夜里按 cur.night 变亮。
// 会和材质已有的 onBeforeCompile 串联；要在别的模块设好 onBeforeCompile 之后再调用。strength 为光池亮度
export function addLampPools(mat, { strength = 0.8, radius = 3.4 } = {}){
  if (poolMats.has(mat)) return mat;
  poolMats.add(mat);
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey
    ? ((src) => () => src)(prev.toString())
    : mat.customProgramCacheKey.bind(mat);
  const s = strength.toFixed(3), r1 = radius.toFixed(3), r2 = (radius * 0.56).toFixed(3);
  mat.onBeforeCompile = function(sh, renderer){
    prev.call(this, sh, renderer);
    Object.assign(sh.uniforms, poolU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLampW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 lampW = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    lampW = batchingMatrix * lampW;
  #endif
  #ifdef USE_INSTANCING
    lampW = instanceMatrix * lampW;
  #endif
  vLampW = (modelMatrix * lampW).xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec2 uLampXZ[${LAMP_MAX}];\nuniform float uLampNight;\nvarying vec2 vLampW;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (uLampNight > 0.001){
    float lampPool = 0.0;
    for (int i = 0; i < ${LAMP_MAX}; i++){
      float d = distance(vLampW, uLampXZ[i]);
      lampPool = max(lampPool, step(d, ${r1}) * 0.55 + step(d, ${r2}) * 0.45);
    }
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.74, 0.45) * lampPool * uLampNight * ${s};
  }`);
  };
  mat.customProgramCacheKey = function(){ return prevKey() + '|lampPools' + s + '|' + r1; };
  mat.needsUpdate = true;
  return mat;
}

// 灯头光晕：加色混合、不写深度，所以不会被墨线描黑
const haloMat = new THREE.SpriteMaterial({ color: '#ffcf8a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, opacity: 0 });
const halos = [];
function glowTex(){
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const hooked = new WeakSet();
function hook(app){
  if (hooked.has(app)) return;
  hooked.add(app);
  app.onApply((cur) => {
    lampMat.emissiveIntensity = 0.15 + cur.night * 2.6;
    poolU.uLampNight.value = Math.pow(cur.night, 1.5);   // 黄昏只有淡淡一点，夜里全亮
    haloMat.opacity = cur.night;
    const on = cur.night > 0.02;
    for (const h of halos) h.visible = on;
    snowU.uSnow.value = cur.snow;
  });
}

// 黑色细杆、方灯笼灯头（照实拍）；light 为 true 时夜里地面有光池、灯头有光晕，光池中心在灯杆位置加 lightOffset。
// haloScale 是灯头光晕的直径（米）：默认 1.1，和灯头（宽约 0.5 m）相称；原来的 1.8 在灯杆被树干挡住时像一个浮在树冠高度的月亮
export function lanternLamp(app, x, z, { light = true, lightOffset = [0, 0], haloScale = 1.1 } = {}){
  hook(app);
  const g = assemble('lamp', () => kit()
    .add(new THREE.CylinderGeometry(0.17, 0.22, 0.45, 8), POLE, 0, 0.22, 0)
    .add(new THREE.CylinderGeometry(0.06, 0.09, 3.3, 8), POLE, 0, 2.0, 0)
    .add(new THREE.CylinderGeometry(0.24, 0.17, 0.46, 4), null, 0, 3.86, 0, { rot: [0, Math.PI / 4, 0], mat: lampMat, cast: false, receive: false })
    .add(new THREE.ConeGeometry(0.36, 0.28, 4), POLE, 0, 4.23, 0, { rot: [0, Math.PI / 4, 0], snow: 1 })
    .add(new THREE.SphereGeometry(0.06, 8, 6), POLE, 0, 4.42, 0));
  g.position.set(x, app.groundY, z); app.world.add(g);
  if (light){
    const px = x + lightOffset[0], pz = z + lightOffset[1];
    lampSpots.push({ x: px, z: pz });
    if (poolN < LAMP_MAX) poolXZ[poolN++].set(px, pz);
    else console.warn(`路灯光池最多 ${LAMP_MAX} 盏，多出的不画光池`);
    if (!haloMat.map) haloMat.map = glowTex();
    const halo = new THREE.Sprite(haloMat);
    halo.position.y = 3.86; halo.scale.setScalar(haloScale); halo.renderOrder = 3; halo.visible = false;
    g.add(halo); halos.push(halo);
  }
  return g;
}

const FRAME = '#2a2b2c', SLAT = '#5b4434';
// 黑色铁艺长椅，默认靠背在 +x、人面朝 -x
export function bench(app, x, z, rotY){
  hook(app);
  const g = assemble('bench', () => {
    const k = kit()
      .add(new THREE.BoxGeometry(0.5, 0.07, 1.8), SLAT, 0, 0.46, 0, { snow: 1 })
      .add(new THREE.BoxGeometry(0.07, 0.4, 1.8), SLAT, 0.26, 0.78, 0, { rot: [0, 0, -0.12], snow: 1 });
    for (const dz of [-0.78, 0.78]){
      k.add(new THREE.BoxGeometry(0.52, 0.06, 0.07), FRAME, 0.02, 0.43, dz)
        .add(new THREE.BoxGeometry(0.06, 0.45, 0.07), FRAME, -0.2, 0.22, dz, { rot: [0, 0, 0.15] })
        .add(new THREE.BoxGeometry(0.06, 0.85, 0.07), FRAME, 0.24, 0.42, dz, { rot: [0, 0, -0.12] });
    }
    return k;
  });
  g.position.set(x, app.groundY, z); g.rotation.y = rotY; app.world.add(g);
  return g;
}

const wheelGeo = new THREE.TorusGeometry(0.32, 0.035, 6, 16);
// 车轮的管半径：车轮中心高 = 轮半径 + 管半径，最低点正好在 y = 0（贴地，不陷进去）
export const BIKE_LIFT = 0.015;   // 自行车整车比原来（轮心 0.34）抬高的量，rider.js 里骑车的人跟着抬
// 自行车，车身沿局部 z，车轮最低点在 y = 0；只返回 Group，由调用方摆放（放在地面高度上即可，不用再抬）
export function bike(color, basket){
  return assemble(`bike|${color}|${basket ? 1 : 0}`, () => {
    const k = kit(), y = BIKE_LIFT;
    for (const dz of [-0.5, 0.5]) k.add(wheelGeo, TIRE, 0, 0.34 + y, dz, { rot: [0, Math.PI / 2, 0] });
    k.add(new THREE.BoxGeometry(0.05, 0.05, 0.78), color, 0, 0.68 + y, 0.02, { snow: 1 })
      .add(new THREE.BoxGeometry(0.05, 0.05, 0.72), color, 0, 0.5 + y, 0.06, { rot: [0.55, 0, 0] })
      .add(new THREE.BoxGeometry(0.05, 0.46, 0.05), color, 0, 0.56 + y, -0.24)
      .add(new THREE.BoxGeometry(0.05, 0.6, 0.05), METAL, 0, 0.62 + y, 0.46, { rot: [-0.25, 0, 0] })
      .add(new THREE.BoxGeometry(0.52, 0.04, 0.04), METAL, 0, 0.92 + y, 0.4)
      .add(new THREE.BoxGeometry(0.13, 0.05, 0.26), TIRE, 0, 0.81 + y, -0.26, { snow: 1 });
    if (basket) k.add(new THREE.BoxGeometry(0.34, 0.2, 0.28), METAL, 0, 0.86 + y, 0.62, { snow: 1 });
    return k;
  });
}

const scooterWheel = new THREE.TorusGeometry(0.2, 0.07, 6, 12);
// 电动车，车身沿局部 z，车轮最低点在 y = 0（轮心 0.27 = 轮半径 0.2 + 管半径 0.07）；车灯用 lampMat，单独一个网格
export function scooter(color){
  return assemble(`scooter|${color}`, () => {
    const k = kit(), y = 0.03;
    for (const dz of [-0.48, 0.5]) k.add(scooterWheel, TIRE, 0, 0.24 + y, dz, { rot: [0, Math.PI / 2, 0] });
    return k
      .add(new THREE.BoxGeometry(0.34, 0.12, 0.9), color, 0, 0.34 + y, 0.02, { snow: 1 })
      .add(new THREE.BoxGeometry(0.38, 0.34, 0.6), color, 0, 0.56 + y, -0.25, { snow: 1 })
      .add(new THREE.BoxGeometry(0.32, 0.09, 0.56), TIRE, 0, 0.77 + y, -0.24, { snow: 1 })
      .add(new THREE.BoxGeometry(0.16, 0.8, 0.14), color, 0, 0.74 + y, 0.44, { rot: [-0.22, 0, 0] })
      .add(new THREE.BoxGeometry(0.58, 0.05, 0.05), TIRE, 0, 1.12 + y, 0.52)
      .add(new THREE.BoxGeometry(0.14, 0.1, 0.05), null, 0, 0.98 + y, 0.56, { mat: lampMat, cast: false, receive: false });
  });
}

const GLASS = '#3e4f5a';
const carWheel = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 14);
export function parkedCar(app, color, x, z, rotY){
  hook(app);
  const g = assemble(`car|${color}`, () => {
    const k = kit()
      .add(new THREE.BoxGeometry(1.8, 0.62, 4.1), color, 0, 0.56, 0, { snow: 1 })
      .add(new THREE.BoxGeometry(1.62, 0.56, 2.2), GLASS, 0, 1.13, -0.25)
      .add(new THREE.BoxGeometry(1.58, 0.08, 1.9), color, 0, 1.44, -0.3, { snow: 1 });
    for (const wx of [-0.86, 0.86]) for (const wz of [-1.3, 1.3]) k.add(carWheel, TIRE, wx, 0.33, wz, { rot: [0, 0, Math.PI / 2] });
    return k;
  });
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
    g.fillStyle = '#5a4f45'; g.font = '500 24px ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace'; g.fillText(sub, 256, 182);
    tex.needsUpdate = true;
  };
  draw(); document.fonts?.ready?.then(draw);
  // 字体样式表是异步加载的，到了以后按标题里的字再拉一次对应分包并重绘
  const redraw = () => document.fonts?.load?.('400 112px "ZCOOL KuaiLe"', title).then(draw, () => {});
  if (window.__fontCss) redraw(); else addEventListener('fontcssload', redraw, { once: true });
  // 盒子六个面原本是六组（六个 draw call）：把刻字的 +z 面挪到索引末尾，合成「石面」「字面」两组
  const geo = new THREE.BoxGeometry(2.6, 1.15, 0.6);
  const ia = Array.from(geo.index.array);
  geo.setIndex([...ia.slice(0, 24), ...ia.slice(30), ...ia.slice(24, 30)]);
  geo.clearGroups(); geo.addGroup(0, 30, 0); geo.addGroup(30, 6, 1);
  const s = mesh(geo, [toon('#bdb6a8'), toon(0xffffff, { map: tex })]);
  s.position.set(x, app.groundY + 0.58, z); s.rotation.y = rotY; app.world.add(s);
  return s;
}

/* ---------- 人物：做法在 people.js（三渲二小人，头身比约 6.8，合成一个网格） ---------- */
// 同样的颜色和姿势长得一样（外观的随机种子取自颜色和姿势）；opts 可以指定 seed、hair、coatType、bag 等，见 makeLook
const seedOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) % 100000; };
// 脚下的高度：y 给了就用 y；否则 (x, z) 落在能站的特殊地表（app.addSurface 登记的 walk 不为 false 的面：草地、台阶、汀步）上时取它的高度，
// 再否则 app.groundY。水面这类不能站的面不算（站在那里的人照旧放在 groundY）
export function standY(app, x, z, y){
  if (y != null) return y;
  const s = app.surfaceAt ? app.surfaceAt(x, z) : null;
  return s && s.walk !== false && Number.isFinite(s.y) ? s.y : app.groundY;
}
const PLACE_KEYS = ['x', 'y', 'z', 'rotY'];
const lookOpts = (opts) => { const o = { ...opts }; for (const k of PLACE_KEYS) delete o[k]; return o; };
// pose: stand | crouch | sit（坐地上）| chair（坐椅子上，见 people.js）；默认面朝 +z（蹲姿手里有相机）
// opts 同 makeLook，另加可选的摆放：给了 x、z 就放到 (x, standY, z)（opts.y 可以直接给脚底高度），rotY 是朝向；
// 不给 x、z 时和原来一样不摆，由调用方设 position
export function person(app, coat, pants, pose = 'stand', opts = {}){
  const g = figure(app, { seed: seedOf(`${coat}|${pants}|${pose}`), coat, pants, ...lookOpts(opts) }, pose, pose === 'crouch' ? 'camera' : null);
  if (opts.x != null && opts.z != null) g.position.set(opts.x, standY(app, opts.x, opts.z, opts.y), opts.z);
  else if (opts.y != null) g.position.y = opts.y;
  if (opts.rotY != null) g.rotation.y = opts.rotY;
  app.world.add(g); return g;
}
// 拿相机的人（站姿和蹲姿都把相机举到眼前，坐姿不拿）。脚底高度：opts.y，缺省按 standY 取 (x, z) 处能站的地表，再缺省 groundY
export function photographer(app, coat, pants, x, z, rotY, pose, opts = {}){
  const cam = pose === 'stand' || pose === 'crouch';
  const g = figure(app, { seed: seedOf(`${coat}|${pants}|${pose}|cam`), coat, pants, ...lookOpts(opts) }, pose, cam ? 'camera' : null);
  g.position.set(x, standY(app, x, z, opts.y), z); g.rotation.y = rotY; app.world.add(g);
  return g;
}

/* ---------- 循环走的人和车：两头用透明度淡出淡入（不再缩放，全景里看不到人忽大忽小） ---------- */
// zLoop(z0, z1, fade)：wrap(z) 把 z 折回 [z0, z1)；alpha(z) 在两头 fade 米里从 1 平滑降到 0（走到头时正好看不见，这时瞬移到另一头）
export function zLoop(z0, z1, fade = 3){
  const span = z1 - z0;
  return {
    z0, z1, span,
    wrap: (z) => ((z - z0) % span + span) % span + z0,
    alpha: (z) => { const t = Math.min(1, Math.max(0, Math.min(z - z0, z1 - z) / fade)); return t * t * (3 - 2 * t); },
  };
}
// setFade(obj, a)：整个物体（人、车、车上的人）按 a（0–1）淡出。a = 1 时用原材质；0 < a < 1 时每个网格换成自己的透明副本
// （不写深度：淡出的人不出墨线、不挡后面的东西；a < 0.4 时不投影）；a = 0 时直接隐藏。
// 副本保留原材质的 onBeforeCompile（围巾、积雪、骑车人的腿），第一次淡出时才建
const fadeState = new WeakMap();
function fadeClone(mat){
  const c = mat.clone();
  c.onBeforeCompile = mat.onBeforeCompile;
  c.customProgramCacheKey = mat.customProgramCacheKey;
  c.transparent = true; c.depthWrite = false;
  return c;
}
function syncFade(f, o, a){
  f.opacity = a * (o.opacity ?? 1);
  if (o.color) f.color.copy(o.color);
  if (o.emissive){ f.emissive.copy(o.emissive); f.emissiveIntensity = o.emissiveIntensity; }
}
export function setFade(obj, a){
  let st = fadeState.get(obj);
  if (a >= 0.999){
    if (st && st.on){ for (const it of st.list){ it.m.material = it.orig; it.m.castShadow = it.cast; } st.on = false; }
    obj.visible = true;
    return;
  }
  if (a <= 0.001){ obj.visible = false; return; }
  if (!st){
    st = { on: false, list: [] };
    obj.traverse((o) => { if (o.isMesh) st.list.push({ m: o, orig: o.material, cast: o.castShadow, fade: null }); });
    fadeState.set(obj, st);
  }
  obj.visible = true;
  if (!st.on){
    for (const it of st.list){
      it.orig = it.m.material; it.cast = it.m.castShadow;
      if (!it.fade) it.fade = Array.isArray(it.orig) ? it.orig.map(fadeClone) : fadeClone(it.orig);
      it.m.material = it.fade;
    }
    st.on = true;
  }
  for (const it of st.list){
    if (Array.isArray(it.fade)) it.fade.forEach((f, i) => syncFade(f, it.orig[i], a)); else syncFade(it.fade, it.orig, a);
    it.m.castShadow = it.cast && a > 0.4;
  }
}

/* ---------- 绿色校园电瓶车，车头朝 +z ---------- */
// 车厢地板在 0.76，座面在 1.12（离地板 0.36 m），顶棚底在 2.16：坐上一个真人（头顶约 2.07）不顶棚。
// 前挡风玻璃是半透明的，从车头能看到司机。opts：
//   driver：true（默认）时前排左座（车头朝 +z 时左手是 +x）坐一个双手握方向盘的司机（people.js 的 chair 姿势 + wheel），
//     方向盘和转向柱在司机身上，转向柱插进仪表台；false 时空车
//   coat、pants、seed：司机的外观
const SHUTTLE_SEAT = { x: 0.33, y: 1.12, z: 0.36 };   // 司机屁股落在座垫上的点（车身坐标）
const glassMat = toon('#a9c9d6', { transparent: true, opacity: 0.32, depthWrite: false });
export function shuttle(app, { driver = true, coat = '#3f6f9a', pants = '#2b2b30', seed = 41 } = {}){
  hook(app);
  const GREEN = '#3fb04d', WHITE = '#f4f2ec', SEAT = '#2f3b45', BASE = '#e6e2d8';
  const car = assemble('shuttle2', () => {
    const k = kit()
      .add(new THREE.BoxGeometry(1.6, 0.38, 2.9), GREEN, 0, 0.49, 0)                       // 底盘 0.30–0.68
      .add(new THREE.BoxGeometry(1.64, 0.08, 2.94), WHITE, 0, 0.72, 0, { snow: 1 })          // 车厢地板的白边，顶面 0.76
      .add(new THREE.BoxGeometry(1.6, 0.46, 0.42), GREEN, 0, 0.99, 1.24)                     // 车头仪表台 0.76–1.22
      .add(new THREE.BoxGeometry(1.64, 0.05, 0.46), WHITE, 0, 1.245, 1.24, { snow: 1 })
      .add(new THREE.BoxGeometry(1.6, 0.3, 0.24), GREEN, 0, 0.91, -1.33)                     // 车尾挡板
      .add(new THREE.BoxGeometry(1.72, 0.12, 3.05), WHITE, 0, 2.22, 0, { snow: 1 });         // 顶棚 2.16–2.28
    const post = new THREE.BoxGeometry(0.07, 1.4, 0.07);
    for (const x of [-0.74, 0.74]) for (const z of [-1.35, 1.35]) k.add(post, WHITE, x, 1.46, z);
    k.add(new THREE.BoxGeometry(1.42, 0.96, 0.03), null, 0, 1.69, 1.4, { rot: [-0.12, 0, 0], mat: glassMat, cast: false, receive: false });
    // 两排座椅：座椅底座、座垫、略往后仰的靠背
    for (const z of [0.45, -0.55]){
      k.add(new THREE.BoxGeometry(1.3, 0.26, 0.44), BASE, 0, 0.89, z)
        .add(new THREE.BoxGeometry(1.34, 0.1, 0.5), SEAT, 0, 1.07, z, { snow: 1 })
        .add(new THREE.BoxGeometry(1.34, 0.5, 0.09), SEAT, 0, 1.41, z - 0.27, { rot: [-0.12, 0, 0] });
    }
    const w = new THREE.CylinderGeometry(0.3, 0.3, 0.2, 14);
    for (const x of [-0.78, 0.78]) for (const z of [-0.98, 0.98]) k.add(w, TIRE, x, 0.3, z, { rot: [0, 0, Math.PI / 2] });
    const l = new THREE.BoxGeometry(0.26, 0.14, 0.05);
    for (const x of [-0.5, 0.5]) k.add(l, null, x, 0.98, 1.47, { mat: lampMat, cast: false, receive: false });
    return k;
  });
  if (driver){
    const d = figure(app, { seed, coat, pants, height: 0.97, hat: null, bag: null, scarf: true }, 'chair', 'wheel');
    const s = d.userData.seat;
    d.position.set(SHUTTLE_SEAT.x - s.x, SHUTTLE_SEAT.y - s.y, SHUTTLE_SEAT.z - s.z);
    car.add(d);
    car.userData.driver = d;
  }
  app.world.add(car);
  return car;
}
