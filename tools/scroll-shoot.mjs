// 长卷底图：把五个场景按平行透视（小视角、远距离）截成高清图，交给 tools/scroll-paint.py 拼卷
// 用法（仓库根目录）：node tools/scroll-shoot.mjs <输出目录> [镜头配置 json] [只截哪几张，逗号隔开]
//   每张出三个文件：<名>.rgba（成画，原始 RGBA）、<名>.z（24 位深度，原始 RGBA）、<名>.json（镜头参数）
//   引擎不改：打包时在内存里改两处着色器（见 PATCH），拿到 createApp 的返回值后从外面摆相机
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [out, cfgFile = resolve(root, 'scroll/shots.json'), only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
const want = only.split(',').filter(Boolean);
const shots = cfg.filter(s => !want.length || want.includes(s.name));
const Zeff = 160;   // 着色器里一律当作离镜头 160 m 的中景（线的粗细、分染都按这个距离）

// 着色器补丁。镜头在几百米外，按真距离算，墨线、分染、远近虚实全都没了：
//   深度减掉一段 zOff，当作就在 160 m 外；真要世界坐标的地方再加回来。
//   天、云、山、绢纹、四边磨损都去掉（拼卷时统一画），天的地方 alpha 写 0
const swap = (s, a, b) => { if (!s.includes(a)) throw new Error('补丁对不上：' + a.slice(0, 60)); return s.replaceAll(a, b); };
const PATCH = {
  post(s){
    s = swap(s, 'return 1.0 / (-perspectiveDepthToViewZ(d, cNear, cFar)); }', 'return 1.0 / (-perspectiveDepthToViewZ(d, cNear, cFar) - zOff); }');
    s = swap(s, 'uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel;\n      uniform float cNear', 'uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel; uniform float zOff;\n      uniform float cNear');
    s = swap(s, 'fogNear: { value: 110 }, fogFar: { value: 300 },\n      // 光效', 'fogNear: { value: 110 }, fogFar: { value: 300 }, zOff: window.__zOff,\n      // 光效');
    s = swap(s, 'u.pixAng.value = THREE.MathUtils.degToRad(camera.fov) / rt.height;', 'u.pixAng.value = window.__pixAng.value / DPR;');
    s = swap(s, 'uniform float dpr, night,', 'uniform float zOff, mPix, dpr, night,');
    s = swap(s, 'float viewZ(vec2 uv){ return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cNear, cFar); }', 'float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return d > 0.99999 ? cFar : -perspectiveDepthToViewZ(d, cNear, cFar) - zOff; }');
    s = swap(s, '...(p.uniforms || {}),', 'zOff: window.__zOff, mPix: window.__pixAng, ...(p.uniforms || {}),');
    return s;
  },
  qinglv(s){
    s = swap(s, 'float pxRad(float sh){ return 2.0 * invProj[1][1] / sh; }', 'float pxRad(float sh){ return mPix; }');
    s = swap(s, 'return CAM + d * (z / dot(d, -camWorld[2].xyz)); }', 'return CAM + d * ((z + zOff) / dot(d, -camWorld[2].xyz)); }');
    s = swap(s, 'vec3 P = mix(CAM + ray * zc, dir * 250.0, sky);', 'vec3 P = mix(CAM + ray * (zc + zOff), dir * 250.0, sky);');
    s = swap(s, 'float ovK(){', 'float ovK(){ return 0.0; } float ovK_(){');
    s = swap(s, 'float farFade(float z){', 'float farFade(float z){ return 0.0; } float farFade_(float z){');
    s = swap(s, 'vec4 silk = texture2D(tSilk, p / 512.0);', 'vec4 silk = vec4(0.5, 0.5, 0.5, 0.0);');
    s = swap(s, 'float stain = texture2D(tSilk, p / 2300.0 + 0.3).b * 0.65 + silk.b * 0.35 - 0.5;', 'float stain = 0.0;');
    s = swap(s, 'col *= mix(0.80, 1.0, vig);', '');
    s = swap(s, 'float wear = smoothstep(', 'float wear = 1.0; float wear_ = smoothstep(');
    s = swap(s, 'gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);', 'gl_FragColor = vec4(clamp(col, 0.0, 1.0), sky > 0.5 ? 0.0 : 1.0);');
    s = swap(s, 'vec3 base = mix(mix(', 'vec3 base = mix(mix(');
    return s;
  },
};
const KEEP_TAGS = new Set(['building', 'building:levels', 'leisure', 'bridge', 'natural', 'water', 'waterway', 'landuse', 'layer', 'highway', 'footway', 'sport', 'surface']);
const plug = { name: 'scroll-shoot', setup(b){
  b.onLoad({ filter: /osm\.json$/ }, (a) => {
    const d = JSON.parse(readFileSync(a.path, 'utf8'));
    for (const f of d.features || []){ f.name = null; f.tags = Object.fromEntries(Object.entries(f.tags || {}).filter(([k]) => KEEP_TAGS.has(k))); }
    return { contents: JSON.stringify(d), loader: 'json' };
  });
  b.onLoad({ filter: /engine[\/\\]post\.js$/ }, (a) => ({ contents: PATCH.post(readFileSync(a.path, 'utf8')), loader: 'js' }));
  b.onLoad({ filter: /styles[\/\\]qinglv\.js$/ }, (a) => ({ contents: PATCH.qinglv(readFileSync(a.path, 'utf8')), loader: 'js' }));
  b.onLoad({ filter: /engine[\/\\]styles[\/\\]index\.js$/ }, () => ({ contents: `import q from './qinglv.js'; export const STYLES = [q];`, loader: 'js', resolveDir: resolve(root, 'engine/styles') }));
  b.onLoad({ filter: /scenes[\/\\][^\/\\]+[\/\\]main\.js$/ }, (a) => ({ contents: `import { state as __st, flags as __fl, cur as __cur } from '../../engine/season.js'; window.__season = { state: __st, flags: __fl, cur: __cur };\n`
    + readFileSync(a.path, 'utf8').replace(/\bcreateApp\(\{/, 'window.__app = createApp({'), loader: 'js', resolveDir: dirname(a.path) }));
} };
async function page(id){
  const r = await build({ absWorkingDir: root, entryPoints: [`scenes/${id}/main.js`], bundle: true, minify: false, format: 'iife', target: 'es2020', write: false, legalComments: 'none', plugins: [plug] });
  const js = `window.__zOff = { value: 0 }; window.__pixAng = { value: 0.0005 };\n` + r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const f = `${out}/${id}.html`;
  writeFileSync(f, readFileSync(resolve(root, 'engine/template.html'), 'utf8').replaceAll('{{TITLE}}', id).replaceAll('{{H1}}', '').replaceAll('{{SUB}}', '').replaceAll('{{COORDS}}', '')
    .replace('<script>/*__BUNDLE__*/</script>', () => `<script>window.__STILLS__={};window.__PHOTOS__={};</script>\n<script>${js}</script>`));
  return resolve(f);
}
// 页面里跑：摆相机、画一张、把像素 POST 回来
const IN_PAGE = async (s, port, Zeff) => {
  const app = window.__app, { THREE, camera, renderer, scene } = app, { state, flags, cur } = window.__season;
  app.frozen = true;
  app.director = () => {};
  state.season = s.season; state.tod = s.tod; flags.snapNext = true;
  for (let i = 0; i < 3; i++) app.stepWorld(0.05);
  const bg = scene.background; scene.background = null;
  const fov = s.fov || 10, H = s.h * s.mpp, D = H / 2 / Math.tan(fov * Math.PI / 360);
  const yaw = s.yaw * Math.PI / 180, pit = s.pitch * Math.PI / 180;
  const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit));
  const tg = new THREE.Vector3(...s.at);
  camera.fov = fov; camera.aspect = s.w / s.h; camera.near = Math.max(1, D - (s.depth || 150)); camera.far = D + (s.depth || 150);
  camera.position.copy(tg).addScaledVector(dir, D); camera.up.set(0, 1, 0); camera.lookAt(tg); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  window.__zOff.value = D - Zeff; window.__pixAng.value = s.mpp / Zeff * (s.line || 1);
  // 分段藏东西：clip 是一串 [nx, ny, nz, d]，nx·x+ny·y+nz·z+d < 0 的那侧不画
  renderer.clippingPlanes = (s.clip || []).map(c => new THREE.Plane(new THREE.Vector3(c[0], c[1], c[2]), c[3]));
  // cut：一串盒子 [x0, x1, z0, z1, y0?, y1?]，落在里面的东西不画；grow：[x0, x1, z0, z1, 倍数, 中心 x?, 中心 z?]，绕盒子中心放大（画里主次有别，亭子画大些）
  const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const inBox = (b, p) => p.x >= b[0] && p.x <= b[1] && p.z >= b[2] && p.z <= b[3] && p.y >= (b[4] ?? -99) && p.y <= (b[5] ?? 99);
  const each = (box, fm, fi) => scene.traverse(o => {
    if (o.isInstancedMesh){ let hit = false; for (let i = 0; i < o.count; i++){ o.getMatrixAt(i, m4); v3.setFromMatrixPosition(m4).applyMatrix4(o.matrixWorld); if (inBox(box, v3)){ fi(o, i); hit = true; } } if (hit){ o.instanceMatrix.needsUpdate = true; o.frustumCulled = false; } }
    else if (o.isMesh || o.isSprite){ const b = o.userData.__bb ||= new THREE.Box3().setFromObject(o); if (b.max.x >= b.min.x && inBox(box, b.min) && inBox(box, b.max)) fm(o); }
  });
  scene.updateMatrixWorld(true);
  for (const b of s.cut || []) each(b, o => { o.visible = false; }, (o, i) => o.setMatrixAt(i, zero));
  for (const b of s.cutI || []) each(b, () => {}, (o, i) => o.setMatrixAt(i, zero));   // 只去掉实例（树、车），留下人
  for (const g of s.grow || []){
    const c = new THREE.Vector3(g[5] ?? (g[0] + g[1]) / 2, 0, g[6] ?? (g[2] + g[3]) / 2), k = g[4];
    const M = new THREE.Matrix4().makeTranslation(c.x, 0, c.z).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(new THREE.Matrix4().makeTranslation(-c.x, 0, -c.z));
    each(g.slice(0, 4), o => { const L = new THREE.Matrix4().copy(o.parent.matrixWorld).invert().multiply(M).multiply(o.matrixWorld); L.decompose(o.position, o.quaternion, o.scale); },
      (o, i) => { o.getMatrixAt(i, m4); m4.premultiply(new THREE.Matrix4().copy(o.matrixWorld).invert().multiply(M).multiply(o.matrixWorld)); o.setMatrixAt(i, m4); });
    scene.updateMatrixWorld(true);
  }
  if (s.probe){ const L = []; scene.traverse(o => { if (o.isMesh || o.isPoints || o.isSprite){ const b = new THREE.Box3().setFromObject(o); L.push([o.isInstancedMesh ? 'I' + o.count : o.type, o.name || o.parent?.name || '', o.material.type, (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 | 0, b.min.toArray().map(v => v.toFixed(0)).join(','), b.max.toArray().map(v => v.toFixed(0)).join(',')].join(' ')); } }); return L.join('\n'); }
  if (s.js) (new Function('app', 'THREE', s.js))(app, THREE);
  // 阴影罩住整个景
  const sun = app.sun, r = s.shadow || 110;
  sun.target.position.set(tg.x, 0, tg.z); sun.target.updateMatrixWorld();
  sun.position.copy(cur.dir).multiplyScalar(200).add(sun.target.position);
  if (s.sun){ const d = new THREE.Vector3(...s.sun).normalize(); sun.position.copy(d).multiplyScalar(200).add(sun.target.position); }
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 460 }); sun.shadow.camera.updateProjectionMatrix();
  if (sun.shadow.mapSize.x !== 4096){ sun.shadow.mapSize.set(4096, 4096); if (sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map = null; } }
  if (s.adv) for (let i = 0; i < s.adv; i++) app.advance(0.05);
  app.stepCamera();
  scene.fog.near = 5000; scene.fog.far = 9000;
  camera.updateMatrixWorld(true);
  const { w, h } = app.post.size();
  const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
  const draw = () => { cur.rays = 0; app.post.render(scene, camera, cur, { raysMul: 0, overview: 0, target: rt }); };
  draw(); draw();
  const send = async (kind, buf) => { const r = await fetch(`http://127.0.0.1:${port}/${s.name}.${kind}`, { method: 'POST', body: buf }); await r.text(); };
  const buf = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf); await send('rgba', buf);
  const dm = app.post.pass({ uniforms: { tDepth: { value: app.post.depth() } }, fragmentShader: `uniform sampler2D tDepth; varying vec2 vUv; void main(){ float d = min(texture2D(tDepth, vUv).x, 0.9999999); vec3 e = fract(d * vec3(1.0, 256.0, 65536.0)); e.xy -= e.yz / 256.0; gl_FragColor = vec4(e * 256.0 / 255.0, 1.0); }` });
  app.post.draw(dm, rt);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf); await send('z', buf);
  renderer.setRenderTarget(null); rt.dispose(); scene.background = bg;
  return JSON.stringify({ ...s, W: w, H: h, near: camera.near, far: camera.far, proj: camera.projectionMatrix.elements, cam: camera.matrixWorld.elements });
};

const srv = createServer((q, r) => { r.setHeader('Access-Control-Allow-Origin', '*'); r.setHeader('Access-Control-Allow-Headers', '*');
  const a = []; q.on('data', d => a.push(d)); q.on('end', () => { if (a.length) writeFileSync(`${out}/${q.url.slice(1)}`, Buffer.concat(a)); r.end('ok'); }); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const prof = resolve(out, '.prof'); rmSync(prof, { recursive: true, force: true });
const DBG = 9361;
const ch = spawn('google-chrome', ['--headless=new', '--no-first-run', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', `--remote-debugging-port=${DBG}`, '--window-size=1280,800', `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const bye = () => { try { ch.kill(); } catch (e){} }; process.on('exit', bye);
const sl = (t) => new Promise(r => setTimeout(r, t)); let tab;
for (let i = 0; i < 80 && !tab; i++){ await sl(250); try { tab = (await (await fetch(`http://127.0.0.1:${DBG}/json`)).json()).find(t => t.type === 'page'); } catch (e){} }
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let n = 0; const wait = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id){ wait.get(d.id)?.(d.result ?? d.error); wait.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') console.log('EXC', (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 800));
  else if (d.method === 'Runtime.consoleAPICalled' && /error/.test(d.params.type)) console.log('CON', d.params.args.map(a => a.value || a.description).join(' ').slice(0, 1500)); };
const cmd = (method, params = {}) => new Promise(r => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (e) => { const r = await cmd('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails){ console.log('EVERR', r.exceptionDetails.exception?.description || r.exceptionDetails.text); return null; } return r.result?.value; };
await cmd('Runtime.enable'); await cmd('Page.enable');
let cur = '';
const order = [...shots].sort((a, b) => a.scene.localeCompare(b.scene));
for (const s of order){
  const key = `${s.scene}|${s.w}|${s.h}|${s.dpr || 2}|${s.season}|${s.cut || s.cutI || s.grow || s.js ? s.name : ''}`;
  if (key !== cur){
    cur = key;
    const f = await page(s.scene);
    await cmd('Page.navigate', { url: 'about:blank' });
    await cmd('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.dpr || 2, mobile: false });
    await cmd('Page.navigate', { url: `file://${f}?fx=high&style=qinglv&leaf=lump#${s.season}-${s.tod}-home-clean` });
    for (let i = 0; i < 160; i++){ await sl(250); if (await ev(`!!document.getElementById('msg')?.hidden && !!window.__app`)) break; }
    await sl(1500);
  }
  const j = await ev(`(${IN_PAGE.toString()})(${JSON.stringify(s)}, ${port}, ${Zeff})`);
  if (j) writeFileSync(`${out}/${s.name}.json`, j);
  console.log(s.name, j ? 'ok' : '失败');
}
bye(); srv.close(); process.exit(0);
