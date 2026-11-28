// 池塘：挖了池子的地面、石砌驳岸、三渲二水面（倒影 + 波纹亮线 + 冬天岸边结冰积雪）、岸石、圆形汀步、荷叶荷花
// 荷塘四季：春天新荷（小浮叶），夏天满塘荷叶荷花，秋天残荷（叶子黄褐下垂、莲蓬），冬天只剩折断的枯梗
import { THREE, C, toon, mesh, tmp, mulberry32, UP } from './ctx.js';
import { state } from './season.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { snowy, hookSnow } from './pavilion.js';

const { clamp, lerp } = THREE.MathUtils;

/* ---------- 池子和水面 ----------
 * outline：池岸控制点 [[x, z], ...]（闭合，按 Catmull-Rom 平滑）；rect：[x0, x1, z0, z1] 地面范围
 * groundMat：地面材质（草地）；wallMat：驳岸立面；waterY：水面高度；depth：地面厚度（池底在 -depth）
 * iceHoles：[{ x, z, r }]，冬天水面上这些圆周围也结冰（汀步、台基）
 * maxSeg：平滑前先把控制点加密到每段不超过 maxSeg 米（缺省 4）。OSM 的池岸顶点很稀，几十米一条的直边
 *   直接做 Catmull-Rom 会往外鼓好几米；加密以后平滑只磨圆拐角，岸线贴着原来的轮廓。已经加密过的输入不变。0 表示不加密 */
export function densifyRing(poly, step = 4){
  if (!(step > 0)) return poly;
  return poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length];
    // 留一点余量：已经按 step 加密过的边（长度刚好 ≤ step，浮点误差可能多出一丝）不再切
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step - 1e-6));
    return Array.from({ length: n }, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  });
}
export function pond(app, { outline, rect, groundMat, wallMat, waterY = -0.5, depth = 1.3, iceHoles = [], maxSeg = 4 }){
  hookSnow(app);
  const ctrl = densifyRing(outline, maxSeg);
  const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  const pts = curve.getSpacedPoints(180).slice(0, -1).map(v => new THREE.Vector2(v.x, v.z));
  // 形状坐标用 (x, -z)：转到 xz 平面后 y → -z
  const toShape = (list) => list.map(p => new THREE.Vector2(p.x, -p.y));
  const [x0, x1, z0, z1] = rect;
  const outer = new THREE.Shape([new THREE.Vector2(x0, -z0), new THREE.Vector2(x1, -z0), new THREE.Vector2(x1, -z1), new THREE.Vector2(x0, -z1)]);
  outer.holes.push(new THREE.Path(toShape(pts)));
  const gGeo = new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: false, curveSegments: 1, steps: 1 });
  gGeo.rotateX(-Math.PI / 2); gGeo.translate(0, -depth, 0);
  const ground = mesh(gGeo, [groundMat, wallMat], false, true);
  app.world.add(ground);

  // 点在池内？到池岸的距离？
  const inside = (x, z) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++){
      const a = pts[i], b = pts[j];
      if ((a.y > z) !== (b.y > z) && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const edgeDist = (x, z) => {
    let best = 1e9;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++){
      const a = pts[j], b = pts[i], dx = b.x - a.x, dz = b.y - a.y;
      const t = clamp(((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz), 0, 1);
      best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.y - dz * t));
    }
    return best;
  };

  // 水面形状往外扩 0.3 m，塞进驳岸里，不露缝
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cz = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const wide = pts.map((p, i) => {
    const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
    const n = new THREE.Vector2(b.y - a.y, -(b.x - a.x)).normalize();
    if (n.dot(new THREE.Vector2(p.x - cx, p.y - cz)) < 0) n.negate();
    return p.clone().addScaledVector(n, 0.3);
  });
  const wGeo = new THREE.ShapeGeometry(new THREE.Shape(toShape(wide)));

  // 冬天的冰：画一张池子的蒙版，模糊后当作「离岸多远」（岸边 0.5、池中央 1），汀步和台基四周画成岸
  let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
  for (const p of wide){ bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); bz0 = Math.min(bz0, p.y); bz1 = Math.max(bz1, p.y); }
  const MW = 256, MH = Math.round(256 * (bz1 - bz0) / (bx1 - bx0));
  const cv = document.createElement('canvas'); cv.width = MW; cv.height = MH;
  const g2 = cv.getContext('2d');
  const toPx = (x, z) => [(x - bx0) / (bx1 - bx0) * MW, (z - bz0) / (bz1 - bz0) * MH];
  g2.fillStyle = '#000'; g2.fillRect(0, 0, MW, MH);
  g2.filter = `blur(${Math.round(MW / (bx1 - bx0) * 2.2)}px)`;
  g2.fillStyle = '#fff'; g2.beginPath();
  pts.forEach((p, i) => { const [u, v] = toPx(p.x, p.y); i ? g2.lineTo(u, v) : g2.moveTo(u, v); });
  g2.closePath(); g2.fill();
  g2.fillStyle = '#000';
  for (const h of iceHoles){ const [u, v] = toPx(h.x, h.z); g2.beginPath(); g2.arc(u, v, h.r / (bx1 - bx0) * MW, 0, 6.283); g2.fill(); }
  const mask = new THREE.CanvasTexture(cv); mask.flipY = false;   // 画布第一行是 z 最小处

  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  const rtSize = () => [Math.max(256, Math.round(innerWidth * DPR * 0.5)), Math.max(256, Math.round(innerHeight * DPR * 0.5))];
  const [tw, th] = rtSize();
  const water = new Reflector(wGeo, {
    textureWidth: tw, textureHeight: th, clipBias: 0.02, multisample: 0,
    shader: {
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
        uTime: { value: 0 }, uIce: { value: 0 }, uNight: { value: 0 },
        uDeep: { value: C('#2c4a46') }, uSky: { value: C('#d4ecf8') }, uIceC: { value: C('#c3d6e2') }, uSnowC: { value: C('#f2f6fa') },
        tMask: { value: mask }, uBox: { value: new THREE.Vector4(bx0, bz0, bx1 - bx0, bz1 - bz0) },
      }]),
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 vUv; varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vUv = textureMatrix * vec4(position, 1.0);
          vW = (modelMatrix * vec4(position, 1.0)).xyz;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D tDiffuse, tMask; uniform vec3 color, uDeep, uSky, uIceC, uSnowC; uniform vec4 uBox;
        uniform float uTime, uIce, uNight;
        varying vec4 vUv; varying vec3 vW;
        #include <fog_pars_fragment>
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main(){
          vec2 p = vW.xz;
          // 波纹：两组斜向的正弦，倒影跟着轻轻晃
          float r = sin(p.x * 1.1 + p.y * 0.35 + uTime * 0.9) + sin(p.y * 1.6 - p.x * 0.5 - uTime * 0.7 + sin(p.x * 0.3));
          vec4 uv = vUv; uv.xy += vec2(r * 0.4, r) * 0.0045 * uv.w;
          vec3 refl = texture2DProj(tDiffuse, uv).rgb;
          // 三渲二式倒影：倒影压暗、偏水色，亮度分三档（色块感）
          float lum = dot(refl, vec3(0.299, 0.587, 0.114));
          float band = lum < 0.08 ? 0.75 : (lum < 0.35 ? 0.9 : 1.0);
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.5);
          vec3 col = mix(uDeep, refl * band * mix(vec3(0.82, 0.92, 0.9), vec3(1.0), uNight * 0.5), mix(0.62, 0.92, fres));
          // 亮线：波峰处一条条横向的天光高光（硬边），夜里弱
          float streak = step(1.62, r + (vnoise(p * 0.6) - 0.5) * 0.6);
          streak *= 1.0 - smoothstep(25.0, 55.0, distance(cameraPosition, vW));   // 只在近处画，远看不成一片白点
          col = mix(col, uSky * 1.08 + 0.04, streak * 0.4 * (1.0 - 0.8 * uNight));
          // 冰：离岸越近越早结冰，边缘加噪声；冰上的雪一块块的；冰的边缘一圈深色线
          float m = texture2D(tMask, (p - uBox.xy) / uBox.zw).r;
          float lim = uIce * 0.6 + (vnoise(p * 0.45) - 0.5) * 0.12 * uIce;
          float ice = step(m, lim) * step(0.02, uIce);
          float rim = ice * (1.0 - step(m, lim - 0.025));
          float snow = step(0.42, vnoise(p * 0.9 + 7.0) * 0.6 + (lim - m) * 3.0);
          vec3 iceCol = mix(uIceC * mix(1.0, 0.45, uNight), uSnowC * mix(1.0, 0.5, uNight), snow);
          col = mix(col, iceCol, ice);
          col = mix(col, uDeep * 0.7, rim * 0.8);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    },
  });
  water.material.fog = true;
  water.rotation.x = -Math.PI / 2; water.position.y = waterY;
  water.receiveShadow = false;
  app.world.add(water);
  addEventListener('resize', () => { const [w, h] = rtSize(); water.getRenderTarget().setSize(w, h); });

  const U = water.material.uniforms;
  const DEEP_DAY = C('#2f4d48'), DEEP_NIGHT = C('#0c1322'), DEEP_WINTER = C('#3a4f55');
  app.onApply((cur) => {
    U.uIce.value = cur.snow;
    U.uNight.value = cur.night;
    U.uSky.value.copy(cur.hor);
    U.uDeep.value.copy(DEEP_DAY).lerp(DEEP_WINTER, cur.snow).lerp(DEEP_NIGHT, cur.night * 0.85);
  });
  app.onUpdate((dt, T) => { U.uTime.value = T; });

  // 水面登记成不能站的地表（自由视角、飘落物用），先用水面的外接框（上面冰蒙版算过）快速排除
  const surface = app.addSurface({ name: 'pond', y: waterY, walk: false,
    inside: (x, z) => x > bx0 && x < bx1 && z > bz0 && z < bz1 && inside(x, z) });
  return { inside, edgeDist, pts, water, waterY, surface };
}

/* ---------- 岸石：沿池岸一块块压扁的乱石，冬天顶上积雪 ----------
 * list：[{ x, y, z, s, rot }] */
export function bankRocks(app, list){
  hookSnow(app);
  const { M, Q, P, S, E } = tmp;
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const inst = new THREE.InstancedMesh(geo, snowy(toon(0xffffff), { lo: 0.72 }), list.length);
  const cols = ['#a8a296', '#9a958c', '#b7b0a2', '#8f8a80'].map(C);
  list.forEach((r, i) => {
    M.compose(P.set(r.x, r.y, r.z), Q.setFromEuler(E.set(r.tilt || 0, r.rot, 0)), S.set(r.s * 1.2, r.s * 0.62, r.s));
    inst.setMatrixAt(i, M); inst.setColorAt(i, cols[i % cols.length]);
  });
  inst.castShadow = true; inst.receiveShadow = true;
  app.world.add(inst);
  return inst;
}

/* ---------- 汀步：圆形水泥墩，一串弯过荷塘 ----------
 * list：[{ x, z, r }]；top：墩顶高度；bottom：墩底（池底） */
export function steppingStones(app, list, { top, bottom }){
  hookSnow(app);
  const { M, Q, P, S } = tmp;
  const geo = new THREE.CylinderGeometry(1, 1.03, 1, 22); geo.translate(0, -0.5, 0);
  const inst = new THREE.InstancedMesh(geo, snowy(toon('#aaa69d'), { lo: 0.6 }), list.length);
  list.forEach((s, i) => {
    M.compose(P.set(s.x, top + (s.dy || 0), s.z), Q.identity(), S.set(s.r, top - bottom, s.r));
    inst.setMatrixAt(i, M);
  });
  inst.castShadow = true; inst.receiveShadow = true;
  app.world.add(inst);
  return inst;
}

/* ---------- 荷 ----------
 * 几千片叶子、几百朵花，每片都要画主画面和倒影两遍（莲蓬还进阴影 pass），面数按三渲二描边下看不出棱角的下限给：
 *   叶子：外圈 15 边（边缘起伏、轮廓照旧），内圈只要 5 个点撑出碗形（25 个三角形，原来 45）。内圈 3 个点、外圈 12 边都试过：
 *     前者叶面上多出好几道墨线折痕，后者近处叶子的轮廓看得出棱角
 *   花瓣：4×4 的扁球（正面看轮廓和原来 6×4 的一样，只是截面从六边变成菱形；瓣只有 3 cm 厚，看不出来），花心六棱台
 *   花苞：八棱的水滴形（去掉贴着轴的退化三角形）；梗：不封口的三棱柱；莲蓬八棱台、花心六棱台，都只封顶面
 * 另外按距离换档（见 lotus 的 LOD）：镜头离荷塘最近的叶子也有 95 m 以上（全景）时，叶子、花、苞、莲蓬换成远看版本（梗照画）；
 * 倒影只有半分辨率，还被波纹扭着，一直用更省的版本 */
// 圆柱去掉底面（CylinderGeometry 的第 2 组），朝下看不见的那一圈三角形不画
function noBottom(g){
  const b = g.groups[2], idx = g.index.array;
  g.setIndex(Array.from(idx.slice(0, b.start)).concat(Array.from(idx.slice(b.start + b.count))));
  g.clearGroups();
  return g;
}
// 荷叶：中间低、边缘高的浅碗，边缘有起伏。N：外圈点数；Nin：内圈（半径一半处）点数，N 要是它的整数倍；Nin = 0 时只有一圈（浅锥，远看用）
function leafGeo(N = 15, Nin = 5){
  const pos = [0, 0, 0], idx = [];
  const ring = (n, r, off = 0) => {
    for (let i = 0; i < n; i++){
      const a = (i + off) / n * Math.PI * 2;
      pos.push(Math.cos(a) * r, 0.16 * r * r + 0.05 * r * r * r * Math.sin(a * 5 + 1.3), Math.sin(a) * r);
    }
  };
  const n0 = Nin || N;
  ring(n0, Nin ? 0.5 : 1, Nin && Nin < N ? 0.5 : 0);   // 内圈点比外圈少时，每个内点放在它连的那 k 段外圈的正中间，扇面左右对称，折痕少
  for (let i = 0; i < n0; i++) idx.push(0, 1 + (i + 1) % n0, 1 + i);
  if (Nin){
    // 内圈一段对外圈 k 段：内点和外圈这 k 段各连一个三角形，再补一个三角形接到下一个内点
    ring(N, 1);
    const o = 1 + Nin, k = N / Nin;
    for (let i = 0; i < Nin; i++){
      const a = 1 + i, b = 1 + (i + 1) % Nin;
      for (let j = 0; j < k; j++) idx.push(a, o + (i * k + j + 1) % N, o + i * k + j);
      idx.push(a, b, o + ((i + 1) * k) % N);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const uv = []; for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] * 0.5 + 0.5, pos[i + 2] * 0.5 + 0.5);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
// 荷叶纹理：白底（乘实例色），叶脉从中心放射出去，中心一个浅色小点，边缘一圈略深
function leafTex(){
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  const gr = g.createRadialGradient(64, 64, 40, 64, 64, 64); gr.addColorStop(0, 'rgba(0,40,0,0)'); gr.addColorStop(1, 'rgba(0,40,0,0.22)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,220,0.55)'; g.lineWidth = 2;
  for (let i = 0; i < 13; i++){ const a = i / 13 * 6.283; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(a) * 62, 64 + Math.sin(a) * 62); g.stroke(); }
  g.fillStyle = 'rgba(255,255,210,0.9)'; g.beginPath(); g.arc(64, 64, 6, 0, 6.283); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// 花瓣薄片（倒影用，材质是双面的）：根、半腰一排（左、中、右）、尖，4 个三角形。
//   宽度按原来扁球的椭圆取，中线往外鼓 2 cm（原来扁球外表面的位置），两边往里收成勺形。
//   主画面不用它：薄片没有厚度，侧着看只剩一条线，远处几个像素的花粉色面积少一大半；近看瓣尖也比扁球尖
function petalGeo(len){
  const W = 0.055 * len / 0.16, w = W * Math.sin(Math.PI * 0.45) * 1.02;
  const pos = [0, 0, 0, -w, 0.45 * len, 0, 0, 0.45 * len, -0.02, w, 0.45 * len, 0, 0, len, -0.004];
  const idx = [0, 3, 2, 0, 2, 1, 1, 2, 4, 2, 3, 4];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// 荷花：两圈花瓣拢成杯状，瓣根白、瓣尖粉，中间黄色莲蓬。cs：花心的边数
//   rows = 4：花瓣是 4×4 的扁球（近看用。纬线和原来 6×4 的一样，正面看轮廓不变，只是截面从六边变成菱形，瓣只有 3 cm 厚看不出来）
//   rows = 3：4×3 的扁球（远看用，每朵 220 个三角形。瓣尖稍尖，近看一朵花像皇冠，70 m 外只有六七个像素看不出来；
//     扁球有厚度，侧着看也有粉色，远处的花和近看档一样粉。单排薄片试过：70 m 外粉色像素只剩三成）
//   flat = true：花瓣是弯的薄片（见 petalGeo，倒影用）
function flowerGeo(flat = false, cs = 6, rows = 4){
  const parts = [];
  const pink = C('#ef8fb0'), white = C('#fbeef2'), tc = new THREE.Color();
  const ring = (n, tilt, len, off) => {
    for (let i = 0; i < n; i++){
      let g;
      if (flat) g = petalGeo(len);
      else { g = new THREE.SphereGeometry(1, 4, rows); g.translate(0, 1, 0); g.scale(0.055 * len / 0.16, len / 2, 0.028); }
      g.rotateX(-tilt); g.rotateY(i / n * Math.PI * 2 + off);
      const p = g.attributes.position, col = [];
      for (let k = 0; k < p.count; k++){ tc.copy(white).lerp(pink, clamp(p.getY(k) / len, 0, 1) ** 1.4); col.push(tc.r, tc.g, tc.b); }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      parts.push(g);
    }
  };
  ring(6, 0.38, 0.17, 0); ring(7, 0.78, 0.16, 0.4);
  const c = noBottom(new THREE.CylinderGeometry(0.045, 0.03, 0.05, cs)); c.translate(0, 0.05, 0);
  const cc = []; for (let k = 0; k < c.attributes.position.count; k++) cc.push(...C('#e8c64a').toArray());
  c.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
  parts.push(c);
  for (const g of parts){ g.deleteAttribute('uv'); }
  return mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g));
}
// 花苞：尖头的水滴形，底尖和顶尖各收成一点（去掉贴着轴的退化三角形）
//   近看：轮廓和原来一样（底下圆、顶上尖的四圈），八棱（64 个三角形）。六棱、三圈试过：近处的苞底下变尖、侧面有棱角
//   lo：两圈六棱（远看、倒影用）
function budGeo(lo = false){
  const pts = (lo ? [[0, 0], [0.058, 0.065], [0.045, 0.14], [0, 0.21]] : [[0, 0], [0.04, 0.02], [0.06, 0.07], [0.055, 0.12], [0.03, 0.17], [0, 0.21]]).map(([a, b]) => new THREE.Vector2(a, b));
  return dropDegenerate(new THREE.LatheGeometry(pts, lo ? 6 : 8));
}
// 去掉面积为 0 的三角形（LatheGeometry 的轮廓两头在轴上，贴着轴的那一圈每格有一个三角形是退化的）
function dropDegenerate(g){
  const p = g.attributes.position, idx = g.index.array, keep = [], A = new THREE.Vector3(), B = new THREE.Vector3(), Cc = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3){
    A.fromBufferAttribute(p, idx[i]); B.fromBufferAttribute(p, idx[i + 1]); Cc.fromBufferAttribute(p, idx[i + 2]);
    if (B.sub(A).cross(Cc.sub(A)).lengthSq() > 1e-14) keep.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  g.setIndex(keep);
  return g;
}
// 莲蓬：上宽下窄的小圆台（底面朝下看不见，不封）
function podGeo(seg = 8){ const g = noBottom(new THREE.CylinderGeometry(0.075, 0.035, 0.08, seg)); g.translate(0, 0.04, 0); return g; }
// 梗：单位高度的细三棱柱（粗 2–3 cm，看不出几条棱），底在原点。两头不封口：下端在水里，上端插在叶子、花托里
function stalkGeo(){ const g = new THREE.CylinderGeometry(1.1, 1.1, 1, 3, 1, true); g.translate(0, 0.5, 0); return g; }   // 半径放大一成，三棱柱看上去和原来的四棱柱一样粗

// 各季节的荷塘状态（插值）
//   cover：长着的叶子比例；grow：叶片大小；rise：立叶出水的高度比例（0 就是贴水的浮叶）
//   flower / bud / pod：开花、花苞、莲蓬；brown：变黄褐的叶子比例；droop：叶子下垂；dry：冬天折断的枯梗
const LS = {
  spring: { cover: 0.42, grow: 0.5, rise: 0.0, flower: 0, bud: 0, pod: 0, brown: 0, droop: 0, dry: 0.35, green: '#9fcd5c' },
  summer: { cover: 1, grow: 1, rise: 1, flower: 1, bud: 1, pod: 0.35, brown: 0.02, droop: 0, dry: 0, green: '#4b9443' },
  autumn: { cover: 0.94, grow: 0.95, rise: 0.82, flower: 0, bud: 0, pod: 1, brown: 0.45, droop: 1, dry: 0.15, green: '#6c9a43' },
  winter: { cover: 0, grow: 0.6, rise: 0, flower: 0, bud: 0, pod: 0.12, brown: 1, droop: 1, dry: 1, green: '#8a7350' },
};
const KEYS = ['cover', 'grow', 'rise', 'flower', 'bud', 'pod', 'brown', 'droop', 'dry'];

// spots：[{ x, z, s? }]（s 是叶子大小倍数），每个点长一片叶子（立叶或浮叶），部分点另外长花、花苞、莲蓬或枯梗；waterY 水面高度；dryRate 冬天枯梗的比例
// reflector：可选，pond() 返回的 water。给了的话，倒影里的叶子和花换成低面数的版本
// 每次重排只把长着的叶子、花、梗依次写进实例数组，InstancedMesh.count 设成实际个数（缩成 0 的不再占顶点），一个都没有时整个隐藏
export function lotus(app, spots, { waterY, seed = 4242, dryRate = 0.14, reflector = null } = {}){
  const rnd = mulberry32(seed), lr = (a, b) => a + (b - a) * rnd();
  const { M, Q, P, S, E } = tmp;
  const items = spots.map((s) => {
    const raised = rnd() < 0.62;
    return {
      x: s.x, z: s.z, raised, rank: rnd(), rank2: rnd(), rank3: rnd(),
      r: (raised ? lr(0.28, 0.5) : lr(0.2, 0.34)) * (s.s ?? 1), h: raised ? lr(0.35, 1.15) : 0, yaw: rnd() * 6.283,
      tilt: raised ? lr(0, 0.45) : lr(0, 0.05), tiltDir: rnd() * 6.283,
      lean: [lr(-0.12, 0.12), lr(-0.12, 0.12)],
      kind: (() => { const k = rnd(); return k < 0.075 ? 'flower' : k < 0.13 ? 'bud' : k < 0.24 ? 'pod' : 'none'; })(),
      dry: rnd() < dryRate, dryH: lr(0.2, 0.7), dryBend: lr(0.9, 2.3), dryLen: lr(0.2, 0.45), dryYaw: rnd() * 6.283,
      v: lr(-1, 1),
    };
  });
  const nLeaf = items.length;
  const nRaised = items.filter(i => i.raised).length;
  const nFl = items.filter(i => i.kind === 'flower').length, nBud = items.filter(i => i.kind === 'bud').length, nPod = items.filter(i => i.kind === 'pod').length;
  const nDry = items.filter(i => i.dry).length;

  const leafMat = toon(0xffffff, { map: leafTex(), side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.12 });
  leafMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor;'); };
  leafMat.customProgramCacheKey = () => 'lotus-leaf';
  const leafI = new THREE.InstancedMesh(leafGeo(), leafMat, nLeaf);
  const stalkI = new THREE.InstancedMesh(stalkGeo(), toon(0xffffff), nRaised + nFl + nBud + nPod + nDry * 2);
  const flI = new THREE.InstancedMesh(flowerGeo(), toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide, emissive: 0xffd6e4, emissiveIntensity: 0.15 }), Math.max(1, nFl));
  const budI = new THREE.InstancedMesh(budGeo(), toon('#ef8fb0'), Math.max(1, nBud));
  const podI = new THREE.InstancedMesh(podGeo(), toon(0xffffff), Math.max(1, nPod));
  for (const m of [leafI, stalkI, flI, budI, podI]){
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = m === podI; m.receiveShadow = true; m.frustumCulled = false;   // 几千片荷叶、几百朵花不进阴影 pass（花的影子只有巴掌大，落在叶子上看不出来），省一大半顶点
    app.world.add(m);
  }
  leafI.setColorAt(0, C('#ffffff')); stalkI.setColorAt(0, C('#ffffff')); podI.setColorAt(0, C('#ffffff'));

  // 当前状态（插值）
  const cur = {}; for (const k of KEYS) cur[k] = LS.summer[k];
  const green = C(LS.summer.green), tgGreen = new THREE.Color();
  let first = true, lastKey = '';
  const BROWN = C('#8d6b3a'), BROWN2 = C('#6d5434'), STALK_G = C('#5f8f45'), STALK_D = C('#4a3c30'), POD_G = C('#7fa252'), POD_D = C('#3d3128'), col = new THREE.Color();
  const Y = new THREE.Vector3(), D = new THREE.Vector3(), Q2 = new THREE.Quaternion();
  let si = 0;

  // 一根梗：从 a 到 b（太短、太细的不写）
  function stalk(ax, ay, az, bx, by, bz, r, c){
    D.set(bx - ax, by - ay, bz - az);
    const len = D.length();
    if (len < 1e-3 || r < 1e-4) return;
    Q.setFromUnitVectors(UP, D.divideScalar(len));
    M.compose(P.set(ax, ay, az), Q, S.set(r, len, r)); stalkI.setMatrixAt(si, M); stalkI.setColorAt(si, c); si++;
  }

  function rebuild(){
    let li = 0, fi = 0, bi = 0, pi = 0;
    si = 0;
    const leafGreen = green;
    for (const it of items){
      // 叶子：rank < cover 才长着；边界附近渐变，季节切换时一片片冒出来或缩回去
      const on = clamp((cur.cover - it.rank) * 10, 0, 1);
      const brown = it.rank2 < cur.brown;
      const sc = it.r * cur.grow * on * (it.raised ? 1 : 0.9);
      const h = it.raised ? it.h * cur.rise : 0;
      const droop = cur.droop * (brown ? 1 : 0.35);
      const tilt = it.tilt + droop * (0.4 + 0.7 * it.rank3);
      const ly = waterY + 0.02 + h + (it.raised ? 0 : 0.005 * it.rank3);
      const lx = it.x + it.lean[0] * h, lz = it.z + it.lean[1] * h;
      if (sc >= 1e-3){
        Q.setFromEuler(E.set(Math.cos(it.tiltDir) * tilt, it.yaw, Math.sin(it.tiltDir) * tilt));
        // 黄褐的残叶边缘卷起、变小
        const crumple = brown ? 1 - 0.35 * cur.droop : 1;
        M.compose(P.set(lx, ly, lz), Q, S.set(sc * crumple, sc * (it.raised ? (brown ? 1.8 : 1) : 0.25), sc * crumple));
        leafI.setMatrixAt(li, M);
        if (brown) col.copy(BROWN).lerp(BROWN2, it.rank3).offsetHSL(0, 0, it.v * 0.04);
        else col.copy(leafGreen).offsetHSL(it.v * 0.015, 0, it.v * 0.05);
        leafI.setColorAt(li, col);
        li++;
      }
      if (it.raised) stalk(it.x, waterY - 0.3, it.z, lx, ly, lz, 0.014 * (sc > 1e-3 ? 1 : 0), brown ? BROWN2 : STALK_G);
      // 花、苞、莲蓬：立在叶子上方
      if (it.kind !== 'none'){
        const amt = it.kind === 'flower' ? cur.flower : it.kind === 'bud' ? cur.bud : cur.pod;
        const fh = waterY + (it.h + 0.25) * Math.max(cur.rise, it.kind === 'pod' ? 0.75 : 0) + 0.05;
        const fx = it.x - it.lean[0] * 0.6, fz = it.z - it.lean[1] * 0.6;
        const s = clamp(amt * 1.5 - it.rank3 * 0.5, 0, 1);
        const dead = it.kind === 'pod' ? cur.dry : 0;
        // 冬天的枯莲蓬垂下头
        Q.setFromEuler(E.set(dead * 1.6 * Math.cos(it.yaw), it.yaw, dead * 1.6 * Math.sin(it.yaw)));
        if (s > 1e-3){
          M.compose(P.set(fx, fh, fz), Q, S.setScalar(s));
          if (it.kind === 'flower') flI.setMatrixAt(fi++, M);
          else if (it.kind === 'bud') budI.setMatrixAt(bi++, M);
          else { podI.setMatrixAt(pi, M); podI.setColorAt(pi, col.copy(POD_G).lerp(POD_D, Math.max(cur.brown, dead))); pi++; }
        }
        stalk(fx, waterY - 0.3, fz, fx, fh, fz, 0.013 * (s > 1e-3 ? 1 : 0), it.kind === 'pod' ? col.copy(STALK_G).lerp(STALK_D, cur.brown) : STALK_G);
      }
      // 枯梗：一段竖着，上面一段折下来
      if (it.dry){
        const s = clamp(cur.dry * 1.4 - it.rank * 0.4, 0, 1);
        const r = 0.009 * (s > 1e-3 ? 1 : 0);
        const hx = it.x + it.lean[0] * 2, hy = waterY + it.dryH * s, hz = it.z + it.lean[1] * 2;
        stalk(it.x, waterY - 0.2, it.z, hx, hy, hz, r, STALK_D);
        const a = it.dryBend, ex = hx + Math.sin(a) * Math.cos(it.dryYaw) * it.dryLen * s, ey = hy + Math.cos(a) * it.dryLen * s, ez = hz + Math.sin(a) * Math.sin(it.dryYaw) * it.dryLen * s;
        stalk(hx, hy, hz, ex, Math.max(ey, waterY + 0.02), ez, r * 0.9, STALK_D);
      }
    }
    for (const [m, n] of [[leafI, li], [stalkI, si], [flI, fi], [budI, bi], [podI, pi]]){
      m.count = n; m.visible = n > 0;
      m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
  // 按距离换档：镜头到荷塘（所有叶子点的外接盒，高到水面上 1.6 m）的最近距离超过 FAR 米时，所有叶子都在 FAR 米以外，
  //   叶子换成一圈 12 边的浅锥，花瓣换成 4×3 的扁球（见 flowerGeo），花苞、莲蓬也换省的，莲蓬不投影；
  //   回到 FAR_BACK 米以内换回来（不来回跳）。FAR 取 95 m：每米约 1308/d 像素（fov 34°、800 px 高），叶子直径 0.5–1 m 只剩 7–14 px，
  //   换档前后逐像素比只差在叶子边上零星的像素（70 m 处换档时差得多一些，叶面明暗和倒影都看得出变化）。
  //   默认全景离荷塘 108–116 m（左右转的范围内），竖屏更远，都在远看档；滚轮拉近到 85 m 以内就是近看档
  // 梗（三棱柱，每根 6 个三角形）主画面里一直画：全景里它是立叶、花底下那一两个像素的竖线，拉近时更明显，DPR 2 的屏上更清楚，不能省；
  //   远看档只在倒影里不画（倒影半分辨率，85 m 外梗不到 0.25 px）
  // 画倒影时叶子再降一档，花、苞、莲蓬一直用省的版本（倒影只有半分辨率，还被波纹扭着，看不出少了面）
  // 浮叶的倒影不能省：低机位（02）看过去，贴水的叶子底下有一大块深色倒影
  // 只是换 geometry、改 visible，不加绘制调用
  const FAR = 95, FAR_BACK = 85;
  // [网格, 近看, 远看, 近看时的倒影, 远看时的倒影]
  const leafLo = leafGeo(12, 0), flLo = flowerGeo(true, 4), budLo = budGeo(true), podLo = podGeo(6);
  const LOD = [
    [leafI, leafI.geometry, leafLo, leafLo, leafGeo(9, 0)],
    [flI, flI.geometry, flowerGeo(false, 4, 3), flLo, flLo],
    [budI, budI.geometry, budLo, budLo, budLo],
    [podI, podI.geometry, podLo, podLo, podLo],
  ];
  let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
  for (const s of spots){ bx0 = Math.min(bx0, s.x); bx1 = Math.max(bx1, s.x); bz0 = Math.min(bz0, s.z); bz1 = Math.max(bz1, s.z); }
  let far = false;
  app.onFrame((camera) => {
    const p = camera.position;
    const d = Math.hypot(Math.max(bx0 - p.x, 0, p.x - bx1), Math.max(waterY - p.y, 0, p.y - waterY - 1.6), Math.max(bz0 - p.z, 0, p.z - bz1));
    far = far ? d > FAR_BACK : d > FAR;
    for (const L of LOD) L[0].geometry = far ? L[2] : L[1];
    podI.castShadow = !far;
  });
  if (reflector){
    const before = reflector.onBeforeRender;
    reflector.onBeforeRender = function(...args){
      const sv = stalkI.visible;
      for (const L of LOD) L[0].geometry = far ? L[4] : L[3];
      if (far) stalkI.visible = false;
      try { before.apply(this, args); } finally { for (const L of LOD) L[0].geometry = far ? L[2] : L[1]; stalkI.visible = sv; }
    };
  }

  app.onUpdate((dt) => {
    const t = LS[state.season] || LS.summer;
    const k = first ? 1 : 1 - Math.exp(-dt * 2.6);
    first = false;
    let rest = 0;
    for (const key of KEYS){ cur[key] += (t[key] - cur[key]) * k; rest = Math.max(rest, Math.abs(t[key] - cur[key])); }
    green.lerp(tgGreen.set(t.green), k);
    if (rest < 0.002) for (const key of KEYS) cur[key] = t[key];
    const key = KEYS.map(q => cur[q].toFixed(3)).join(',') + green.getHexString();
    if (key === lastKey) return;
    lastKey = key;
    rebuild();
  });
  app.onApply((c) => {
    leafMat.emissiveIntensity = clamp(0.16 - c.night * 0.2, 0.02, 0.2);
  });
  return { items };
}
