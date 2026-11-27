// 中式亭子：攒尖顶（四角或六角）、翘角、红柱、额枋彩画、挂落、坐凳栏杆、石台基、宝顶
// 另含通用的积雪着色 snowy：朝上的面按 cur.snow 刷白（亭顶、台基、汀步、岸石等共用）
import { THREE, C, toon, mesh, canvasTex } from './ctx.js';
import { SNOW } from './season.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/* ---------- 积雪 ----------
 * 片元里按世界空间法线的 y 分两档：y > lo 开始积雪，硬边（toon 风格不要渐变）；amt 是最多盖住多少
 * cover：[x, z, r]，世界坐标里这个圆以内不积雪（亭子屋檐下）。只能用在非实例化网格上 */
const SNOW_U = { uSnow: { value: 0 }, uSnowC: { value: SNOW } };
const hooked = new WeakSet();
export function hookSnow(app){
  if (hooked.has(app)) return;
  hooked.add(app);
  app.onApply((cur) => { SNOW_U.uSnow.value = cur.snow; });
}
export function snowy(mat, { lo = 0.55, amt = 1, cover = null } = {}){
  const key = `snowy-${lo}-${amt}-${cover ? cover.join(',') : ''}-${mat.vertexColors ? 'vc' : ''}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, SNOW_U);
    if (cover){
      sh.vertexShader = 'varying vec2 vSnowW;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        vSnowW = (modelMatrix * vec4(transformed, 1.0)).xz;`);
    }
    sh.fragmentShader = `uniform float uSnow;\nuniform vec3 uSnowC;\n${cover ? 'varying vec2 vSnowW;\n' : ''}` + sh.fragmentShader.replace('#include <lights_toon_fragment>', `
      float snowUp = step(${lo.toFixed(3)}, inverseTransformDirection(normal, viewMatrix).y) * step(0.05, uSnow);
      ${cover ? `snowUp *= step(${cover[2].toFixed(3)}, distance(vSnowW, vec2(${cover[0].toFixed(3)}, ${cover[1].toFixed(3)})));` : ''}
      diffuseColor.rgb = mix(diffuseColor.rgb, uSnowC, snowUp * min(uSnow * 1.15, 1.0) * ${amt.toFixed(3)});
      #include <lights_toon_fragment>`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/* ---------- 纹理：额枋彩画、挂落花格、匾额 ---------- */
let texCache = null;
function textures(){
  if (texCache) return texCache;
  // 彩画：青绿底，上下赭黄边线，一个个旋子（白圈套蓝心）
  const a = document.createElement('canvas'); a.width = 256; a.height = 32;
  let g = a.getContext('2d');
  g.fillStyle = '#2f6f73'; g.fillRect(0, 0, 256, 32);
  g.fillStyle = '#d8b25a'; g.fillRect(0, 0, 256, 3); g.fillRect(0, 29, 256, 3);
  for (let i = 0; i < 4; i++){
    const cx = 32 + i * 64;
    g.fillStyle = '#e9eee6'; g.beginPath(); g.ellipse(cx, 16, 20, 10, 0, 0, 6.283); g.fill();
    g.fillStyle = '#3d5f9c'; g.beginPath(); g.ellipse(cx, 16, 13, 6, 0, 0, 6.283); g.fill();
    g.fillStyle = '#d8b25a'; g.beginPath(); g.arc(cx, 16, 3, 0, 6.283); g.fill();
    g.fillStyle = '#1f4f55'; g.fillRect(cx + 26, 6, 12, 20);
  }
  const band = canvasTex(a); band.wrapS = THREE.RepeatWrapping;
  // 挂落：红色方格花格，镂空处透明（alphaTest），墨线顺着镂空的边描出来
  const b = document.createElement('canvas'); b.width = 128; b.height = 48;
  g = b.getContext('2d');
  g.fillStyle = '#8f2f24'; g.fillRect(0, 0, 128, 48);
  g.clearRect(8, 8, 112, 30);
  g.fillStyle = '#8f2f24';
  for (let x = 8; x < 120; x += 16) g.fillRect(x + 6, 8, 4, 30);
  g.fillRect(8, 21, 112, 4);
  for (let x = 16; x < 120; x += 32) g.fillRect(x + 4, 8, 4, 30);
  const lattice = canvasTex(b); lattice.wrapS = THREE.RepeatWrapping;
  // 匾额：深色底、金边，中间三团金色笔画（不写具体的字）
  const c = document.createElement('canvas'); c.width = 128; c.height = 48;
  g = c.getContext('2d');
  g.fillStyle = '#d8b25a'; g.fillRect(0, 0, 128, 48);
  g.fillStyle = '#2b2a35'; g.fillRect(5, 5, 118, 38);
  g.strokeStyle = '#e2c06a'; g.lineWidth = 4; g.lineCap = 'round';
  for (let i = 0; i < 3; i++){
    const x = 26 + i * 38;
    g.beginPath(); g.moveTo(x - 9, 15); g.lineTo(x + 9, 15); g.moveTo(x, 12); g.lineTo(x, 36); g.moveTo(x - 10, 26); g.quadraticCurveTo(x, 22, x + 10, 32); g.stroke();
  }
  const plaque = canvasTex(c);
  texCache = { band, lattice, plaque };
  return texCache;
}

/* ---------- 屋顶 ----------
 * n 边攒尖：每个坡面是从宝顶到檐口的曲面。t 从 0（宝顶）到 1（檐口），u 沿檐口从一个角到下一个角
 *   高度：y = yE + H·(1−t)^1.7，上陡下缓（举折）
 *   翘角：越靠近角（w = |2u−1| → 1）檐口越往外伸（flare）、越往上翘（lift），只在檐口附近起作用（t³）
 *   瓦垄：沿 u 方向起伏 |sin(π·u·rows)|，谷底是折线，墨线能顺着瓦沟描出来；靠近宝顶瓦垄收拢，起伏也跟着变小 */
function roofPoint(o, k, u, t, out){
  const a0 = o.rot + k * Math.PI * 2 / o.n, a1 = a0 + Math.PI * 2 / o.n;
  const ex = (Math.cos(a0) * (1 - u) + Math.cos(a1) * u) * o.Re, ez = (Math.sin(a0) * (1 - u) + Math.sin(a1) * u) * o.Re;
  const len = Math.hypot(ex, ez), w = Math.abs(2 * u - 1), cw = w * w * w, t3 = t * t * t;
  return out.set(ex * t + ex / len * o.flare * cw * t3, o.yE + o.H * Math.pow(1 - t, 1.7) + o.lift * cw * t3, ez * t + ez / len * o.flare * cw * t3);
}
function roofGeos(o){
  const NU = o.rows * 4, NT = 16;
  const top = { p: [], c: [], i: [] }, und = { p: [], i: [] };
  const P = new THREE.Vector3(), tile = C(o.tile), fascia = C('#4f4744'), tc = new THREE.Color();
  for (let k = 0; k < o.n; k++){
    // 瓦面
    let b = top.p.length / 3;
    for (let j = 0; j <= NT; j++){
      const t = j / NT;
      for (let i = 0; i <= NU; i++){
        const u = i / NU;
        roofPoint(o, k, u, t, P);
        const s = Math.abs(Math.sin(Math.PI * u * o.rows));
        P.y += 0.065 * t * s;
        top.p.push(P.x, P.y, P.z);
        tc.copy(tile).multiplyScalar(0.8 + 0.2 * s); top.c.push(tc.r, tc.g, tc.b);
      }
    }
    for (let j = 0; j < NT; j++) for (let i = 0; i < NU; i++){
      const a = b + j * (NU + 1) + i, d = a + NU + 1;
      top.i.push(a, d, a + 1, a + 1, d, d + 1);
    }
    // 檐口封边（瓦当一圈）：瓦面檐口和屋底檐口之间
    b = top.p.length / 3;
    for (let i = 0; i <= NU; i++){
      const u = i / NU;
      roofPoint(o, k, u, 1, P); top.p.push(P.x, P.y, P.z); top.c.push(fascia.r, fascia.g, fascia.b);
      top.p.push(P.x, P.y - o.thick, P.z); top.c.push(fascia.r, fascia.g, fascia.b);
    }
    for (let i = 0; i < NU; i++){ const a = b + i * 2; top.i.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    // 屋底（从亭子里往上看到的椽望），比瓦面低 thick，宝顶处变薄
    b = und.p.length / 3;
    const NU2 = 12;
    for (let j = 0; j <= NT; j++){
      const t = j / NT;
      for (let i = 0; i <= NU2; i++){
        roofPoint(o, k, i / NU2, t, P);
        und.p.push(P.x, P.y - o.thick * (0.4 + 0.6 * t), P.z);
      }
    }
    for (let j = 0; j < NT; j++) for (let i = 0; i < NU2; i++){
      const a = b + j * (NU2 + 1) + i, d = a + NU2 + 1;
      und.i.push(a, a + 1, d, a + 1, d + 1, d);
    }
  }
  const mk = (p, i, c) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    if (c) g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    g.setIndex(i); g.computeVertexNormals(); return g;
  };
  // 垂脊：沿角线从宝顶到檐角，末端再往外上方甩出一截（仔角梁）
  const ridges = [];
  for (let k = 0; k < o.n; k++){
    const pts = [];
    for (let j = 0; j <= 10; j++){ roofPoint(o, k, 0, j / 10, P); pts.push(P.clone().add(new THREE.Vector3(0, 0.07, 0))); }
    const end = pts[pts.length - 1], dir = new THREE.Vector3(end.x, 0, end.z).normalize();
    pts.push(end.clone().addScaledVector(dir, 0.3).add(new THREE.Vector3(0, 0.22, 0)));
    pts.push(end.clone().addScaledVector(dir, 0.48).add(new THREE.Vector3(0, 0.48, 0)));
    ridges.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.085, 6, false));
  }
  return { top: mk(top.p, top.i, top.c), under: mk(und.p, und.i), ridge: mergeGeometries(ridges.map(g => { g.deleteAttribute('uv'); return g; })) };
}

/* ---------- 亭子 ----------
 * x, z, y：台基中心（y 是台基底下的地面高度）；rotY：转向（默认入口朝 -z）
 * n：4 或 6；rc：柱子到中心的距离；colH：柱高；over：檐角比柱子多伸出多少；roofH：屋顶高；
 * platH：台基顶面高出 y 多少；base：台基往下延伸到哪（伸进水里时给负数）；steps：入口台阶级数；
 * seat：'red'（红色坐凳栏杆）或 'stone'（亭内石凳）；tile：瓦色 */
export function pavilion(app, { x, z, y = 0, rotY = 0, n = 4, rc = 2.3, colH = 2.8, over = 1.25, roofH, platH = 0.45, platR, base = 0, steps = 0, seat = 'red', tile = '#8a4c3c' }){
  hookSnow(app);
  const tex = textures();
  const rot = -Math.PI / 2 - Math.PI / n;     // 让入口那一面（第 0 面）朝局部 -z
  const apo = Math.cos(Math.PI / n);           // 边心距 / 外接圆半径
  const side = 2 * rc * Math.sin(Math.PI / n); // 柱间距
  platR = platR ?? rc + 0.75;
  const top = y + platH;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY;
  app.world.add(g);

  // 材质
  const RED = '#8f2f24';
  const stoneMat = snowy(toon('#b9b3a6'), { cover: [x, z, rc + 0.3] });
  const capMat = snowy(toon('#d6d0c4'), { cover: [x, z, rc + 0.3] });
  const redMat = snowy(toon(RED), { lo: 0.7, amt: 0.9 });
  const seatMat = snowy(toon(seat === 'red' ? '#9a3a2c' : '#aaa59a'), { lo: 0.7, amt: 0.7 });
  const plainRed = toon(RED);
  const bandMat = toon(0xffffff, { map: tex.band });
  const latticeMat = toon(0xffffff, { map: tex.lattice, alphaTest: 0.5, side: THREE.DoubleSide });
  const plaqueMat = toon(0xffffff, { map: tex.plaque });
  const ceilMat = toon('#86aaa4', { side: THREE.DoubleSide, emissive: 0xffc27a, emissiveIntensity: 0 });
  app.onApply((cur) => { ceilMat.emissiveIntensity = cur.night * 0.55; });   // 夜里亭子里亮一盏暖灯，天花板被照亮
  const tileMat = snowy(toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide }), { lo: 0.6 });
  const underMat = toon('#6b2e25', { side: THREE.DoubleSide });
  const ridgeMat = snowy(toon('#6a6461'), { lo: 0.5 });
  const finialMat = snowy(toon('#5e5048'), { lo: 0.6 });

  // 零件按材质合并，一座亭子十来个 draw call
  const parts = new Map();
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), PV = new THREE.Vector3(), SV = new THREE.Vector3(1, 1, 1);
  function add(geo, mat, px, py, pz, ry = 0, sc = null){
    const gg = geo.clone();
    M.compose(PV.set(px, py, pz), Q.setFromEuler(E.set(0, ry, 0)), sc ? SV.set(...sc) : SV.set(1, 1, 1));
    gg.applyMatrix4(M);
    if (!parts.has(mat)) parts.set(mat, []);
    parts.get(mat).push(gg);
  }
  // 第 k 面的中线方向 φ，沿这一面摆一个长条（局部 x 沿面、局部 -z 朝外）
  const phi = (k) => rot + Math.PI / n + k * Math.PI * 2 / n;
  const onFace = (geo, mat, k, d, py) => { const f = phi(k); add(geo, mat, Math.cos(f) * d, py, Math.sin(f) * d, -f - Math.PI / 2); };

  // 台基：n 棱柱 + 顶上一圈压面石
  add(new THREE.CylinderGeometry(platR, platR, platH - base, n), stoneMat, 0, y + (platH + base) / 2, 0, Math.PI / 2 - rot);
  add(new THREE.CylinderGeometry(platR + 0.06, platR + 0.06, 0.12, n), capMat, 0, top - 0.06, 0, Math.PI / 2 - rot);
  // 台阶（入口一面）
  const stepH = platH / (steps + 1);
  for (let i = 0; i < steps; i++){
    const h = platH - (i + 1) * stepH;
    onFace(new THREE.BoxGeometry(2.2, h - base, 0.34), stoneMat, 0, platR * apo + 0.17 + i * 0.34, y + (h + base) / 2);
  }
  // 柱子和柱础
  const colGeo = new THREE.CylinderGeometry(0.13, 0.15, colH, 12), baseGeo = new THREE.CylinderGeometry(0.21, 0.24, 0.18, 12);
  for (let k = 0; k < n; k++){
    const a = rot + k * Math.PI * 2 / n, cx = Math.cos(a) * rc, cz = Math.sin(a) * rc;
    add(colGeo, plainRed, cx, top + colH / 2, cz);
    add(baseGeo, stoneMat, cx, top + 0.09, cz);
  }
  // 额枋、彩画垫板、挂落、坐凳
  const d0 = rc * apo;
  for (let k = 0; k < n; k++){
    onFace(new THREE.BoxGeometry(side, 0.24, 0.17), redMat, k, d0, top + colH - 0.3);
    const bandGeo = new THREE.BoxGeometry(side + 0.1, 0.3, 0.13);
    const uv = bandGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * side / 1.6);
    onFace(bandGeo, bandMat, k, d0, top + colH - 0.03);
    const latGeo = new THREE.PlaneGeometry(side - 0.28, 0.3);
    const luv = latGeo.attributes.uv; for (let i = 0; i < luv.count; i++) luv.setX(i, luv.getX(i) * (side - 0.28) / 1.1);
    onFace(latGeo, latticeMat, k, d0, top + colH - 0.57);
    if (k === 0){
      onFace(new THREE.BoxGeometry(0.95, 0.36, 0.05), plaqueMat, k, d0 + 0.1, top + colH - 0.02);
      continue;
    }
    if (seat === 'red'){
      // 坐凳面 + 下面的红色裙板和几根立柱
      onFace(new THREE.BoxGeometry(side - 0.2, 0.08, 0.36), seatMat, k, d0 - 0.02, top + 0.46);
      onFace(new THREE.BoxGeometry(side - 0.26, 0.3, 0.05), plainRed, k, d0 + 0.1, top + 0.24);
      for (let j = 1; j < 4; j++){
        const f = phi(k), tx = -Math.sin(f), tz = Math.cos(f), s = (j / 4 - 0.5) * (side - 0.3);
        add(new THREE.BoxGeometry(0.06, 0.42, 0.06), plainRed, Math.cos(f) * (d0 - 0.12) + tx * s, top + 0.21, Math.sin(f) * (d0 - 0.12) + tz * s);
      }
    } else {
      // 亭内石凳：凳面 + 两个墩
      onFace(new THREE.BoxGeometry(side * 0.62, 0.09, 0.36), seatMat, k, d0 - 0.45, top + 0.44);
      for (const s of [-1, 1]){
        const f = phi(k), tx = -Math.sin(f), tz = Math.cos(f), o = s * side * 0.22;
        add(new THREE.BoxGeometry(0.3, 0.4, 0.3), stoneMat, Math.cos(f) * (d0 - 0.45) + tx * o, top + 0.2, Math.sin(f) * (d0 - 0.45) + tz * o, -f);
      }
    }
  }
  // 屋顶
  const yE = top + colH + 0.32;
  const H = roofH ?? (n === 4 ? 2.4 : 2.2);
  const ro = { n, rot, Re: rc + over, yE, H, lift: 0.55, flare: 0.5, thick: 0.22, rows: n === 4 ? 13 : 9, tile };
  const rg = roofGeos(ro);
  for (const [geo, mat, cast] of [[rg.top, tileMat, true], [rg.under, underMat, false], [rg.ridge, ridgeMat, true]]){
    const m = mesh(geo, mat, cast, true); g.add(m);
  }
  // 吊顶（亭内往上看的青绿天花）
  const ceil = new THREE.CircleGeometry(rc * 1.08, n, rot); ceil.rotateX(Math.PI / 2);
  add(ceil, ceilMat, 0, yE + 0.3, 0);
  // 宝顶：葫芦形
  const gourd = [[0, 0], [0.2, 0], [0.22, 0.08], [0.14, 0.18], [0.24, 0.36], [0.13, 0.56], [0.08, 0.63], [0.13, 0.73], [0.1, 0.84], [0, 0.92]].map(([a, b]) => new THREE.Vector2(a, b));
  add(new THREE.LatheGeometry(gourd, 12), finialMat, 0, yE + H - 0.12, 0, 0, [1.15, 1.15, 1.15]);

  for (const [mat, geos] of parts){
    const merged = mergeGeometries(geos, false);
    if (!merged){ console.warn('亭子零件合并失败', mat); continue; }
    const m = mesh(merged, mat, mat !== latticeMat && mat !== ceilMat, true);
    g.add(m);
  }
  return { group: g, top, yE, H, entry: new THREE.Vector3(x - Math.sin(rotY) * platR * apo, top, z - Math.cos(rotY) * platR * apo) };
}
