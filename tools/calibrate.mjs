#!/usr/bin/env node
// 场景位置标定工具：零依赖的本地服务（node:http），在真实华科地图上拖动、旋转场景范围框，保存写回 scenes/<id>/scene.json 的 "geo"
//
// 用法：
//   node tools/calibrate.mjs                  启动服务，浏览器打开 http://127.0.0.1:5199/?edit
//   node tools/calibrate.mjs --port 5200      换端口
//   node tools/calibrate.mjs --apply 标定.json   不开服务，直接把「复制标定数据」得到的 JSON 写回 scene.json（文件名写 - 表示从标准输入读）
//
// 接口：
//   GET  /api/scenes   各场景的 id、名字、geo、extent、landmarks
//   POST /api/geo      { "geos": { "<id>": { "lat", "lon", "rot" } | null }, "rebuild": true }
//                      null 表示去掉 geo（场景回到「待标定」）。也接受 { "id": "<id>", "geo": {…} }
//                      rebuild 为真时写完再跑 node build.mjs --index 重建 docs/index.html
// 只监听 127.0.0.1；POST 只接受同源的 application/json 请求，别的网页没法借你的浏览器改文件
import http from 'node:http';
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const PORT = +opt('--port', 5199), HOST = '127.0.0.1';
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/* ---------- scene.json 读写 ---------- */
const sceneFile = (id) => join(ROOT, 'scenes', id, 'scene.json');
function sceneIds(){ return readdirSync(join(ROOT, 'scenes')).filter(d => ID_RE.test(d) && existsSync(sceneFile(d))).sort(); }
function readScene(id){ return JSON.parse(readFileSync(sceneFile(id), 'utf8')); }

// 两空格缩进；短的对象和数组（geo、extent、landmarks 的每一项）写成一行，和手写的 scene.json 一个样子
function fmt(v, ind = '', top = true){
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  const isArr = Array.isArray(v), keys = isArr ? null : Object.keys(v);
  const n = isArr ? v.length : keys.length;
  if (!n) return isArr ? '[]' : '{}';
  const item = (k) => isArr ? fmt(v[k], ind + '  ', false) : `${JSON.stringify(k)}: ${fmt(v[k], ind + '  ', false)}`;
  const parts = isArr ? v.map((_, i) => item(i)) : keys.map(item);
  if (!top && !parts.some(p => p.includes('\n'))){
    const one = isArr ? `[${parts.join(', ')}]` : `{ ${parts.join(', ')} }`;
    if (ind.length + one.length <= 118) return one;
  }
  const inner = ind + '  ';
  return (isArr ? '[\n' : '{\n') + parts.map(p => inner + p).join(',\n') + '\n' + ind + (isArr ? ']' : '}');
}
const r7 = (v) => Math.round(v * 1e7) / 1e7;
// 允许的范围：OSM 数据的范围外扩 0.02°（约 2 公里）
const BBOX = (() => { try { const b = JSON.parse(readFileSync(join(ROOT, 'map', 'osm', 'hust.geojson'), 'utf8')).bbox; if (b) return b; } catch {} return [114.391, 30.505, 114.436, 30.535]; })();
function checkGeo(g){
  if (g === null) return null;
  if (!g || typeof g !== 'object') throw new Error('geo 要是 { lat, lon, rot } 或 null');
  const lat = +g.lat, lon = +g.lon, rot = g.rot === undefined ? 0 : +g.rot;
  if (![lat, lon, rot].every(Number.isFinite)) throw new Error('lat、lon、rot 要是数字');
  if (lat < BBOX[1] - 0.02 || lat > BBOX[3] + 0.02 || lon < BBOX[0] - 0.02 || lon > BBOX[2] + 0.02) throw new Error(`位置 ${lat}, ${lon} 不在华科附近`);
  const r = ((rot % 360) + 540) % 360 - 180;
  return { lat: r7(lat), lon: r7(lon), rot: Math.round(r * 100) / 100 };
}
// 只改 "geo"：已有就原地替换，没有就插在 "extent" 前面（没有 extent 就放最后）；其余字段原样保留
function writeGeo(id, geo){
  if (!ID_RE.test(id) || !existsSync(sceneFile(id))) throw new Error(`没有这个场景：${id}`);
  const old = readScene(id), out = {};
  const keys = Object.keys(old);
  if (geo && !('geo' in old)){
    const at = keys.indexOf('extent') >= 0 ? keys.indexOf('extent') : keys.indexOf('landmarks') >= 0 ? keys.indexOf('landmarks') : keys.length;
    keys.splice(at, 0, 'geo');
  }
  for (const k of keys){
    if (k === 'geo'){ if (geo) out.geo = geo; continue; }
    out[k] = old[k];
  }
  const f = sceneFile(id), tmp = f + '.tmp';
  writeFileSync(tmp, fmt(out) + '\n');
  renameSync(tmp, f);
}
function applyGeos(geos){
  if (!geos || typeof geos !== 'object' || Array.isArray(geos)) throw new Error('要一个 { 场景 id: { lat, lon, rot } } 的对象');
  const ids = sceneIds(), checked = {};
  for (const [id, g] of Object.entries(geos)){
    if (!ids.includes(id)) throw new Error(`没有这个场景：${id}`);
    checked[id] = checkGeo(g);
  }
  for (const [id, g] of Object.entries(checked)) writeGeo(id, g);
  return Object.keys(checked);
}
function rebuildIndex(){
  return new Promise((res) => execFile(process.execPath, ['build.mjs', '--index'], { cwd: ROOT, timeout: 120000 }, (err, stdout, stderr) => {
    if (err) res({ ok: false, msg: '重建主页失败：' + (stderr || err.message).trim().split('\n').slice(-3).join(' ') });
    else res({ ok: true, msg: (stdout.trim().split('\n').pop() || '已重建主页').trim() });
  }));
}

/* ---------- 只写回、不开服务 ---------- */
if (args.includes('--apply')){
  const src = opt('--apply', '-');
  const text = src === '-' ? readFileSync(0, 'utf8') : readFileSync(src, 'utf8');
  let data; try { data = JSON.parse(text); } catch (e){ console.error('读不懂这份 JSON：' + e.message); process.exit(1); }
  if (data && data.geos) data = data.geos;
  try {
    const ids = applyGeos(data);
    console.log(`写回了 ${ids.length} 个场景：${ids.join('、')}`);
    const b = await rebuildIndex(); console.log(b.msg);
    process.exit(b.ok ? 0 : 1);
  } catch (e){ console.error(e.message); process.exit(1); }
}

/* ---------- 服务 ---------- */
const { renderMapPage, loadScenes } = await import('../map/page.mjs');
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const okOrigin = (o) => !o || o === `http://${HOST}:${PORT}` || o === `http://localhost:${PORT}`;
function readBody(req){
  return new Promise((res, rej) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > 256 * 1024){ rej(new Error('请求太大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8'))); req.on('error', rej);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')){
      if (!url.searchParams.has('edit')){ res.writeHead(302, { location: '/?edit' + url.hash }); res.end(); return; }
      send(res, 200, await renderMapPage({ root: ROOT, api: '/api' }), 'text/html; charset=utf-8'); return;
    }
    if (req.method === 'GET' && url.pathname === '/api/scenes'){
      send(res, 200, loadScenes(ROOT).map(({ thumb, ...m }) => m)); return;
    }
    if (url.pathname === '/api/geo'){
      if (req.method !== 'POST'){ send(res, 405, { ok: false, error: '只接受 POST' }); return; }
      if (!okOrigin(req.headers.origin) || !/^application\/json\b/.test(req.headers['content-type'] || '')){ send(res, 403, { ok: false, error: '只接受本机页面发来的 JSON' }); return; }
      const body = JSON.parse(await readBody(req) || '{}');
      const geos = body.geos || (body.id ? { [body.id]: body.geo ?? null } : null);
      const written = applyGeos(geos);
      let build = '';
      if (body.rebuild !== false){ const b = await rebuildIndex(); build = b.msg; }
      console.log(`[${new Date().toLocaleTimeString()}] 写回 ${written.map(id => `scenes/${id}/scene.json`).join('、')}${build ? ' · ' + build : ''}`);
      send(res, 200, { ok: true, written, build }); return;
    }
    // 「进入场景」：直接给 docs/ 里已经构建好的场景页
    const m = /^\/([a-z0-9][a-z0-9_-]*)\.html$/.exec(url.pathname);
    if (req.method === 'GET' && m && existsSync(join(ROOT, 'docs', m[1] + '.html'))){
      send(res, 200, readFileSync(join(ROOT, 'docs', m[1] + '.html')), 'text/html; charset=utf-8'); return;
    }
    if (url.pathname === '/favicon.ico'){ res.writeHead(204); res.end(); return; }
    send(res, 404, { ok: false, error: '没有这个地址' });
  } catch (e){
    send(res, 400, { ok: false, error: e.message });
  }
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`端口 ${PORT} 被占用了：可能已经开着一个标定服务，或者用 --port 换一个端口`);
  else console.error(e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const ids = sceneIds(), placed = ids.filter(id => readScene(id).geo);
  console.log(`
漫画华科 · 场景位置标定
  浏览器打开  http://${HOST}:${PORT}/?edit
  场景 ${ids.length} 个，已标定 ${placed.length} 个${placed.length < ids.length ? `，待标定：${ids.filter(id => !placed.includes(id)).join('、')}` : ''}

  1. 左边「待标定」里的场景拖到地图上（或点一下放到地图中心）
  2. 放大到看清楼的轮廓，拖动场景框，让框里的虚线楼、路、树行和真实的对齐
     拖框角上的圆圈旋转（Shift 按 1° 走）；方向键移动 0.5 米（Shift 5 米），[ ] 转 0.1°（Shift 1°），Ctrl+Z 撤销
  3. 点「保存」：写回 scenes/<id>/scene.json 的 "geo"，并重建 docs/index.html
  4. 场景页不用重建；提交 scenes/*/scene.json 和 docs/index.html 就行
  Ctrl+C 退出
`);
});
