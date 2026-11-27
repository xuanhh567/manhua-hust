// 主页地图前端：真实华科的漫画地图 + 场景图钉；网址带 ?edit（或由 tools/calibrate.mjs 打开）时进入标定模式
// 页面里内嵌：window.__MAP__（map/data.mjs 生成的精简 OSM 数据）、window.__SCENES__（各场景的 scene.json 摘要）、
//            window.__CALIB__（只有本地标定服务给的页面才有：接口前缀，比如 '/api'）
// 坐标：地图世界坐标是米，+x 朝东、+z 朝南；经纬度换算一律走 engine/geo.js 的 makeGeo，和场景里用的是同一套公式
import { makeGeo } from '../engine/geo.js';
import { createMapRenderer, PAL } from './render.js';

const D = window.__MAP__, API = window.__CALIB__ || null;
const qs = new URLSearchParams(location.search);
const EDIT = qs.has('edit') || !!API;
const DRAFT_KEY = 'manhua-hust:calib';
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mapGeo = makeGeo({ lat: D.origin.lat, lon: D.origin.lon, rot: 0 });
const R = createMapRenderer(D);
const phone = matchMedia('(max-width:640px)');
const UI_FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif';
const coarse = matchMedia('(pointer:coarse)');

/* ---------- 场景 ---------- */
const cleanGeo = (g) => g && Number.isFinite(+g.lat) && Number.isFinite(+g.lon) ? { lat: +g.lat, lon: +g.lon, rot: Number.isFinite(+g.rot) ? +g.rot : 0 } : null;
const scenes = (window.__SCENES__ || []).map(m => ({ ...m, geo: cleanGeo(m.geo), saved: cleanGeo(m.geo) }));
const byId = (id) => scenes.find(s => s.id === id);
const DEFAULT_EXT = { x: [-20, 20], z: [-20, 20] };
const extOf = (sc) => sc.extent && sc.extent.x && sc.extent.z ? sc.extent : DEFAULT_EXT;
const centerOf = (sc) => { const e = extOf(sc); return [(e.x[0] + e.x[1]) / 2, (e.z[0] + e.z[1]) / 2]; };
// 场景局部坐标 → 地图世界坐标（经纬度中转，保证和 engine/geo.js 完全一致）
function toMap(sc, x, z){ const ll = makeGeo(sc.geo).toLatLon(x, z); const p = mapGeo.toLocal(ll.lat, ll.lon); return [p.x, p.z]; }
// 调整原点经纬度，让场景里的点 (sx, sz) 落到地图上的 (tx, tz)（迭代三次，误差远小于 1 毫米）
function pinPoint(sc, sx, sz, tx, tz){
  for (let i = 0; i < 3; i++){
    const [x, z] = toMap(sc, sx, sz);
    const o = mapGeo.toLocal(sc.geo.lat, sc.geo.lon);
    const ll = mapGeo.toLatLon(o.x + tx - x, o.z + tz - z);
    sc.geo.lat = ll.lat; sc.geo.lon = ll.lon;
  }
}
const normRot = (r) => { r = ((r % 360) + 540) % 360 - 180; return Math.round(r * 100) / 100; };
const r7 = (v) => Math.round(v * 1e7) / 1e7;
const sameGeo = (a, b) => (!a && !b) || (a && b && Math.abs(a.lat - b.lat) < 1e-8 && Math.abs(a.lon - b.lon) < 1e-8 && Math.abs(a.rot - b.rot) < 1e-3);
const dirty = () => scenes.filter(s => !sameGeo(s.geo, s.saved));

/* ---------- 画布和视图 ---------- */
const cv = $('map'), ctx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1;
const view = { cx: 0, cz: 0, s: 0.3 };
const S_MIN = 0.08, S_MAX = 60;
const w2s = (x, z) => [(x - view.cx) * view.s + W / 2, (z - view.cz) * view.s + H / 2];
const s2w = (X, Y) => [(X - W / 2) / view.s + view.cx, (Y - H / 2) / view.s + view.cz];
function resize(){
  W = innerWidth; H = innerHeight; DPR = Math.min(devicePixelRatio || 1, 2);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  requestDraw();
}
function clampView(){
  view.s = Math.min(S_MAX, Math.max(S_MIN, view.s));
  const [x0, z0, x1, z1] = D.box;
  view.cx = Math.min(x1, Math.max(x0, view.cx)); view.cz = Math.min(z1, Math.max(z0, view.cz));
}
// 可用区域：桌面上左边有场景列表，右边有卡片或标定面板，框视野时避开
function freeRect(){
  if (phone.matches) return { l: 12, t: 84, r: W - 60, b: H - (EDIT ? 150 : 40) };
  const side = $('side'), panel = EDIT ? $('edit') : null;
  const l = side && !side.hidden ? side.getBoundingClientRect().right + 12 : 16;
  const r = panel && !panel.hidden ? panel.getBoundingClientRect().left - 12 : W - 70;
  return { l, t: 20, r: Math.max(l + 200, r), b: H - 40 };
}
function fitBox([x0, z0, x1, z1], pad = 24){
  const f = freeRect(), w = f.r - f.l - 2 * pad, h = f.b - f.t - 2 * pad;
  const s = Math.min(w / (x1 - x0), h / (z1 - z0));
  const cxs = (f.l + f.r) / 2, czs = (f.t + f.b) / 2;   // 可用区域中心在屏幕上的位置
  return { s, cx: (x0 + x1) / 2 - (cxs - W / 2) / s, cz: (z0 + z1) / 2 - (czs - H / 2) / s };
}
const homeView = () => fitBox(R.campusBox || D.box);

let anim = null;
function flyTo(t, ms = 550){
  const a = { ...view }, t0 = performance.now();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
  anim = (now) => {
    const u = ms ? Math.min(1, (now - t0) / ms) : 1, e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    const ls = Math.log(a.s) + (Math.log(t.s) - Math.log(a.s)) * e;
    view.s = Math.exp(ls);
    // 平移按屏幕像素插值，缩放跨度大时不会先飞出去再回来
    const k = (1 / view.s - 1 / a.s) / ((1 / t.s - 1 / a.s) || 1);
    const m = Math.abs(t.s - a.s) < 1e-9 ? e : k;
    view.cx = a.cx + (t.cx - a.cx) * m; view.cz = a.cz + (t.cz - a.cz) * m;
    if (u >= 1){ view.cx = t.cx; view.cz = t.cz; view.s = t.s; anim = null; }
    clampView(); draw();
    if (anim) requestAnimationFrame(anim);
  };
  requestAnimationFrame(anim);
}
function zoomAt(X, Y, k){
  anim = null;
  const [wx, wz] = s2w(X, Y);
  view.s = Math.min(S_MAX, Math.max(S_MIN, view.s * k));
  view.cx = wx - (X - W / 2) / view.s; view.cz = wz - (Y - H / 2) / view.s;
  clampView(); requestDraw();
}

/* ---------- 图钉 ---------- */
const pinBox = $('pins');
const pinEls = new Map();
function syncPins(){
  for (const sc of scenes){
    let el = pinEls.get(sc.id);
    if (!sc.geo){ if (el){ el.remove(); pinEls.delete(sc.id); } continue; }
    if (!el){
      el = document.createElement('button');
      el.type = 'button'; el.className = 'mpin';
      el.innerHTML = `<span class="head" aria-hidden="true"></span><span class="nm">${esc(sc.name)}</span>`;
      el.setAttribute('aria-label', `场景：${sc.name}`);
      el.addEventListener('click', () => { if (!EDIT) openCard(sc); });
      pinBox.appendChild(el); pinEls.set(sc.id, el);
    }
  }
}
function placePins(){
  const rects = [];
  for (const sc of scenes){
    const el = pinEls.get(sc.id); if (!el || !sc.geo) continue;
    const [cx, cz] = centerOf(sc), [x, z] = toMap(sc, cx, cz), [X, Y] = w2s(x, z);
    el.style.transform = `translate(${X.toFixed(1)}px,${(Y - 32).toFixed(1)}px)`;   // 图钉尖在按钮顶部往下 32px 处
    el.classList.toggle('on', sc.id === openId || sc.id === selId);
    const w = el.offsetWidth || 90;
    rects.push([X - 14, Y - 34, X + w - 12, Y + 1]);
  }
  return rects;
}

/* ---------- 绘制 ---------- */
let pending = false, showNames = true;
function requestDraw(){ if (!pending){ pending = true; requestAnimationFrame(() => { pending = false; draw(); }); } }
function draw(){
  if (!W) return;
  const avoid = placePins();
  R.draw(ctx, { ...view, w: W, h: H, dpr: DPR }, { avoid, labels: showNames, beforeLabels: () => drawScenes(false) });
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (EDIT) drawScenes(true);
  drawScale();
}
function drawScale(){
  const target = 90 / view.s; const p = 10 ** Math.floor(Math.log10(target));
  const m = [1, 2, 5, 10].map(k => k * p).filter(v => v <= target).pop() || p;
  $('scaleBar').style.width = (m * view.s).toFixed(1) + 'px';
  $('scaleTxt').textContent = m >= 1000 ? `${m / 1000} 千米` : m >= 1 ? `${m} 米` : `${Math.round(m * 100)} 厘米`;
}
const pathPts = (pts) => { ctx.beginPath(); pts.forEach(([X, Y], i) => i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y)); ctx.closePath(); };
const corners = (sc) => { const e = extOf(sc); return [[e.x[0], e.z[0]], [e.x[1], e.z[0]], [e.x[1], e.z[1]], [e.x[0], e.z[1]]]; };
// 场景范围框：第一遍（top=false）在地名下面画框和楼的示意，第二遍（只在标定模式）在最上层画手柄、箭头和读数
function drawScenes(top){
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const s = view.s;
  for (const sc of scenes){
    if (!sc.geo) continue;
    const sel = EDIT && sc.id === selId;
    if (!EDIT && s < 0.9) continue;
    const C = corners(sc).map(([x, z]) => w2s(...toMap(sc, x, z)));
    if (!top){
      pathPts(C);
      ctx.fillStyle = sel ? 'rgba(240,180,41,0.09)' : EDIT ? 'rgba(43,33,29,0.06)' : 'rgba(240,180,41,0.10)'; ctx.fill();
      if (sel){ ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(240,180,41,0.7)'; ctx.stroke(); }
      ctx.setLineDash(sc.extent ? [] : [6, 4]); ctx.lineWidth = sel ? 1.8 : 1.3; ctx.strokeStyle = PAL.ink; ctx.stroke(); ctx.setLineDash([]);
      if (EDIT) drawLandmarks(sc, sel);
      continue;
    }
    // 刻度：每 10 米一道（放得足够大时）
    if (sel && s * 10 >= 7){
      const e = extOf(sc); ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1;
      const tick = (x, z, nx, nz) => { const [X, Y] = w2s(...toMap(sc, x, z)), [X2, Y2] = w2s(...toMap(sc, x + nx, z + nz)); const L = Math.hypot(X2 - X, Y2 - Y) || 1; ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X + (X2 - X) / L * 6, Y + (Y2 - Y) / L * 6); ctx.stroke(); };
      for (let x = Math.ceil(e.x[0] / 10) * 10; x <= e.x[1]; x += 10){ tick(x, e.z[0], 0, 1); tick(x, e.z[1], 0, -1); }
      for (let z = Math.ceil(e.z[0] / 10) * 10; z <= e.z[1]; z += 10){ tick(e.x[0], z, 1, 0); tick(e.x[1], z, -1, 0); }
    }
    // 主轴箭头（场景 -z 方向）：从范围中心指向 -z 那条边
    const e = extOf(sc), [mx, mz] = centerOf(sc), len = (e.z[1] - e.z[0]) * 0.36;
    const A = w2s(...toMap(sc, mx, mz)), B = w2s(...toMap(sc, mx, mz - len));
    arrow(A, B, sel);
    // 原点十字
    const O = w2s(...toMap(sc, 0, 0));
    ctx.lineWidth = 1.5; ctx.strokeStyle = PAL.ink; ctx.fillStyle = PAL.paper;
    ctx.beginPath(); ctx.arc(O[0], O[1], 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(O[0] - 9, O[1]); ctx.lineTo(O[0] + 9, O[1]); ctx.moveTo(O[0], O[1] - 9); ctx.lineTo(O[0], O[1] + 9); ctx.stroke();
    // 名字牌（框的 -z 一侧外面）
    const T = w2s(...toMap(sc, mx, e.z[0])), dirx = B[0] - A[0], diry = B[1] - A[1], dl = Math.hypot(dirx, diry) || 1;
    tag(T[0] + dirx / dl * 16, T[1] + diry / dl * 16, sc.name, sel);
    // 旋转手柄
    if (sel){
      const C = corners(sc).map(([x, z]) => w2s(...toMap(sc, x, z)));
      for (const [X, Y] of C) rotHandle(X, Y);
      if (drag && drag.kind === 'rotate'){
        const P = w2s(...toMap(sc, drag.pivot[0], drag.pivot[1]));
        ctx.setLineDash([4, 4]); ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(P[0], P[1]); ctx.lineTo(drag.X, drag.Y); ctx.stroke(); ctx.setLineDash([]);
        tag(drag.X + 18, drag.Y - 18, `${sc.geo.rot.toFixed(drag.shift ? 0 : 1)}°`, true, 'left');
      }
    }
  }
}
function drawLandmarks(sc, sel){
  const lm = sc.landmarks || []; if (!lm.length) return;
  ctx.font = `600 11px ${UI_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const m of lm){
    let at;
    ctx.strokeStyle = sel ? '#8a4b12' : 'rgba(43,33,29,0.75)'; ctx.lineWidth = sel ? 1.6 : 1.1; ctx.setLineDash([5, 3]);
    if (m.sx && m.sz){
      const P = [[m.x - m.sx / 2, m.z - m.sz / 2], [m.x + m.sx / 2, m.z - m.sz / 2], [m.x + m.sx / 2, m.z + m.sz / 2], [m.x - m.sx / 2, m.z + m.sz / 2]].map(([x, z]) => w2s(...toMap(sc, x, z)));
      pathPts(P); ctx.fillStyle = m.kind === 'road' ? 'rgba(255,255,255,0.35)' : m.kind === 'green' ? 'rgba(120,180,80,0.18)' : 'rgba(240,180,41,0.16)'; ctx.fill(); ctx.stroke();
      at = w2s(...toMap(sc, m.x, m.z));
    } else if (m.x2 !== undefined){
      const A = w2s(...toMap(sc, m.x, m.z)), B = w2s(...toMap(sc, m.x2, m.z2));
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = m.kind === 'tree' ? PAL.forestDot : PAL.gold;
      for (const P of [A, B]){ ctx.beginPath(); ctx.arc(P[0], P[1], 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      at = [A[0] + (B[0] - A[0]) * 0.1, A[1] + (B[1] - A[1]) * 0.1];   // 名字放在靠起点的一头，免得和中间的路名叠在一起
    } else {
      at = w2s(...toMap(sc, m.x, m.z));
      ctx.setLineDash([]); ctx.fillStyle = PAL.gold; ctx.beginPath(); ctx.arc(at[0], at[1], 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.setLineDash([]);
    if (view.s > 1.2 && m.name){ ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(251,245,230,0.9)'; ctx.strokeText(m.name, at[0], at[1]); ctx.fillStyle = '#8a4b12'; ctx.fillText(m.name, at[0], at[1]); }
  }
}
function arrow(A, B, sel){
  const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); if (L < 8) return;
  const ux = dx / L, uy = dy / L, hw = 7, hl = 13;
  ctx.lineCap = 'round';
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0] - ux * hl, B[1] - uy * hl); ctx.stroke();
  ctx.strokeStyle = sel ? PAL.gold : PAL.goldSoft; ctx.lineWidth = 2.6; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(B[0], B[1]); ctx.lineTo(B[0] - ux * hl - uy * hw, B[1] - uy * hl + ux * hw); ctx.lineTo(B[0] - ux * hl + uy * hw, B[1] - uy * hl - ux * hw); ctx.closePath();
  ctx.fillStyle = sel ? PAL.gold : PAL.goldSoft; ctx.lineWidth = 1.6; ctx.fill(); ctx.stroke();
}
function tag(X, Y, text, sel, align = 'center'){
  ctx.font = `700 13px ${UI_FONT}`;
  const w = ctx.measureText(text).width + 14, h = 22, x = align === 'left' ? X : X - w / 2, y = Y - h / 2;
  ctx.fillStyle = PAL.ink; roundRect(x + 2, y + 2, w, h, 6); ctx.fill();
  ctx.fillStyle = sel ? PAL.gold : PAL.paper; roundRect(x, y, w, h, 6); ctx.fill();
  ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.ink; ctx.stroke();
  ctx.fillStyle = PAL.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + w / 2, Y + 0.5);
}
function roundRect(x, y, w, h, r){ ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath(); }
function rotHandle(X, Y){
  ctx.fillStyle = PAL.paper; ctx.strokeStyle = PAL.ink; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(X, Y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(X, Y, 4.5, -Math.PI * 0.9, Math.PI * 0.55); ctx.stroke();
  const ax = X + 4.5 * Math.cos(Math.PI * 0.55), ay = Y + 4.5 * Math.sin(Math.PI * 0.55);
  ctx.beginPath(); ctx.moveTo(ax - 3.2, ay - 0.6); ctx.lineTo(ax, ay); ctx.lineTo(ax + 0.6, ay - 3.4); ctx.stroke();
}

/* ---------- 卡片（浏览模式） ---------- */
let openId = null;
function openCard(sc){
  openId = sc.id;
  const card = $('card');
  $('cImg').hidden = !sc.thumb; if (sc.thumb){ $('cImg').src = sc.thumb; $('cImg').alt = `${sc.name}的渲染画面`; }
  $('cName').textContent = sc.name;
  $('cDesc').textContent = sc.description || '';
  $('cNote').hidden = !!sc.geo;
  $('cGo').href = `${sc.id}.html`;
  card.hidden = false;
  requestDraw();
}
function closeCard(){ openId = null; $('card').hidden = true; requestDraw(); }
$('cClose').addEventListener('click', closeCard);

/* ---------- 场景列表 ---------- */
function renderList(){
  const placed = scenes.filter(s => s.geo), todo = scenes.filter(s => !s.geo);
  const item = (sc, todoItem) => `<li><button type="button" class="item${sc.id === selId || sc.id === openId ? ' on' : ''}${todoItem && EDIT ? ' drag' : ''}" data-id="${esc(sc.id)}">
    ${sc.thumb ? `<img src="${sc.thumb}" alt="">` : '<span class="ph"></span>'}<span class="t">${esc(sc.name)}</span>${EDIT && !sameGeo(sc.geo, sc.saved) ? '<span class="dot" title="有未保存的改动"></span>' : ''}</button></li>`;
  $('placed').innerHTML = placed.map(s => item(s, false)).join('') || '<li class="empty">还没有场景标定位置</li>';
  $('todo').innerHTML = todo.map(s => item(s, true)).join('') || '<li class="empty">都标好了</li>';
  $('todoHead').textContent = `待标定 ${todo.length}`;
  $('placedHead').textContent = `地图上 ${placed.length}`;
  $('sideBtn').textContent = `场景 ${scenes.length}`;
}
function focusScene(sc){
  const e = extOf(sc);
  const pts = corners(sc).map(([x, z]) => toMap(sc, x, z));
  const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
  const pad = Math.max(e.x[1] - e.x[0], e.z[1] - e.z[0]) * (EDIT ? 0.9 : 3);
  const t = fitBox([Math.min(...xs) - pad, Math.min(...zs) - pad, Math.max(...xs) + pad, Math.max(...zs) + pad]);
  t.s = Math.min(t.s, EDIT ? 12 : 3);
  flyTo(t);
}
$('side').addEventListener('click', (e) => {
  const b = e.target.closest('.item'); if (!b || b.dataset.noclick) { if (b) delete b.dataset.noclick; return; }
  const sc = byId(b.dataset.id); if (!sc) return;
  if (phone.matches) $('side').classList.remove('open');
  if (EDIT){
    if (!sc.geo){ placeScene(sc, view.cx, view.cz); return; }
    select(sc.id); focusScene(sc); return;
  }
  openCard(sc); if (sc.geo) focusScene(sc);
  renderList();
});
$('sideBtn').addEventListener('click', () => $('side').classList.toggle('open'));
$('home').addEventListener('click', () => flyTo(homeView()));
$('zin').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.6));
$('zout').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.6));

/* ---------- 拖动、缩放 ---------- */
const ptrs = new Map();
let drag = null, pinch = null, downAt = null;
cv.addEventListener('pointerdown', (e) => {
  cv.focus({ preventScroll: true });
  cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { X: e.clientX, Y: e.clientY });
  anim = null;
  if (ptrs.size === 2){
    if (drag && drag.kind !== 'pan') commitUndo();
    drag = null;
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.X - b.X, a.Y - b.Y), s: view.s, w: s2w((a.X + b.X) / 2, (a.Y + b.Y) / 2) };
    return;
  }
  if (ptrs.size > 2) return;
  downAt = { X: e.clientX, Y: e.clientY, t: performance.now() };
  const hit = EDIT ? hitTest(e.clientX, e.clientY, e.pointerType) : null;
  if (hit){
    const sc = byId(hit.id); select(sc.id, true); pushUndo(sc);
    if (hit.kind === 'rotate'){
      const pv = centerOf(sc), P = toMap(sc, ...pv), [wx, wz] = s2w(e.clientX, e.clientY);
      drag = { kind: 'rotate', id: sc.id, pivot: pv, P, a0: Math.atan2(wx - P[0], -(wz - P[1])), rot0: sc.geo.rot, X: e.clientX, Y: e.clientY };
    } else {
      // 抓住场景里光标下的那一点，拖动时让它一直跟着光标
      const [wx, wz] = s2w(e.clientX, e.clientY), g = makeGeo(sc.geo), ll = mapGeo.toLatLon(wx, wz), loc = g.toLocal(ll.lat, ll.lon);
      drag = { kind: 'move', id: sc.id, grab: [loc.x, loc.z], off: [0, 0] };
    }
    cv.style.cursor = 'grabbing';
  } else {
    drag = { kind: 'pan', X: e.clientX, Y: e.clientY, cx: view.cx, cz: view.cz };
  }
});
cv.addEventListener('pointermove', (e) => {
  if (EDIT) showCursor(e.clientX, e.clientY);
  if (!ptrs.has(e.pointerId)){ if (EDIT && !coarse.matches) hover(e.clientX, e.clientY); return; }
  ptrs.set(e.pointerId, { X: e.clientX, Y: e.clientY });
  if (pinch && ptrs.size >= 2){
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.X - b.X, a.Y - b.Y), mX = (a.X + b.X) / 2, mY = (a.Y + b.Y) / 2;
    view.s = Math.min(S_MAX, Math.max(S_MIN, pinch.s * d / (pinch.d || 1)));
    view.cx = pinch.w[0] - (mX - W / 2) / view.s; view.cz = pinch.w[1] - (mY - H / 2) / view.s;
    clampView(); requestDraw(); return;
  }
  if (!drag) return;
  if (drag.kind === 'pan'){
    view.cx = drag.cx - (e.clientX - drag.X) / view.s; view.cz = drag.cz - (e.clientY - drag.Y) / view.s;
    clampView(); requestDraw(); return;
  }
  const sc = byId(drag.id); if (!sc || !sc.geo) return;
  const [wx, wz] = s2w(e.clientX, e.clientY);
  if (drag.kind === 'move') pinPoint(sc, drag.grab[0], drag.grab[1], wx, wz);
  else {
    const a = Math.atan2(wx - drag.P[0], -(wz - drag.P[1]));
    let r = drag.rot0 + (a - drag.a0) * 180 / Math.PI;
    drag.shift = e.shiftKey;
    r = e.shiftKey ? Math.round(r) : Math.round(r * 10) / 10;
    sc.geo.rot = normRot(r);
    pinPoint(sc, drag.pivot[0], drag.pivot[1], drag.P[0], drag.P[1]);   // 绕范围中心转
    drag.X = e.clientX; drag.Y = e.clientY;
  }
  changed(sc, false);
});
function endPtr(e){
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (pinch){ if (ptrs.size < 2) pinch = null; if (ptrs.size === 1){ const [p] = [...ptrs.values()]; drag = { kind: 'pan', X: p.X, Y: p.Y, cx: view.cx, cz: view.cz }; } return; }
  const wasClick = downAt && Math.hypot(e.clientX - downAt.X, e.clientY - downAt.Y) < 5 && performance.now() - downAt.t < 500;
  if (drag && drag.kind !== 'pan'){ const sc = byId(drag.id); changed(sc, true); if (wasClick) dropUndo(); }
  else if (wasClick && !EDIT && openId) closeCard();
  drag = null; downAt = null; cv.style.cursor = '';
  requestDraw();
}
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : e.ctrlKey ? 0.01 : 0.0022));
  zoomAt(e.clientX, e.clientY, k);
}, { passive: false });
cv.addEventListener('dblclick', (e) => { if (!EDIT || !hitTest(e.clientX, e.clientY, 'mouse')) zoomAt(e.clientX, e.clientY, 2); });
addEventListener('resize', resize);

/* ---------- 标定模式 ---------- */
let selId = null;
const undo = [];
function select(id, keepView){
  selId = id; const sc = byId(id);
  renderList(); fillPanel();
  if (!keepView && sc && sc.geo) focusScene(sc);
  requestDraw();
}
function hitTest(X, Y, type){
  const tol = type === 'touch' || type === 'pen' ? 22 : 13;
  const order = scenes.filter(s => s.geo).sort((a, b) => (a.id === selId) - (b.id === selId)).reverse();   // 选中的先测
  for (const sc of order){
    if (sc.id === selId) for (const [x, z] of corners(sc)){ const [Xc, Yc] = w2s(...toMap(sc, x, z)); if (Math.hypot(X - Xc, Y - Yc) < tol) return { id: sc.id, kind: 'rotate' }; }
    const [Xo, Yo] = w2s(...toMap(sc, 0, 0)); if (Math.hypot(X - Xo, Y - Yo) < tol) return { id: sc.id, kind: 'move' };
    const el = pinEls.get(sc.id);
    if (el){ const r = el.getBoundingClientRect(); if (X >= r.left && X <= r.right && Y >= r.top && Y <= r.bottom) return { id: sc.id, kind: 'move' }; }
    const C = corners(sc).map(([x, z]) => w2s(...toMap(sc, x, z)));
    if (inPoly(X, Y, C)) return { id: sc.id, kind: 'move' };
  }
  return null;
}
function inPoly(x, y, P){ let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++){ const [ax, ay] = P[i], [bx, by] = P[j]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) c = !c; } return c; }
function hover(X, Y){ const h = hitTest(X, Y, 'mouse'); cv.style.cursor = h ? (h.kind === 'rotate' ? 'alias' : 'move') : ''; }
function showCursor(X, Y){
  const [wx, wz] = s2w(X, Y), ll = mapGeo.toLatLon(wx, wz), b = R.buildingAt(wx, wz);
  $('cursor').textContent = `光标 ${ll.lat.toFixed(6)}°N ${ll.lon.toFixed(6)}°E${b && b.name ? ' · ' + b.name : ''}`;
}
function pushUndo(sc){ undo.push({ id: sc.id, geo: sc.geo ? { ...sc.geo } : null, open: true }); if (undo.length > 200) undo.shift(); }
function commitUndo(){ const u = undo[undo.length - 1]; if (u) u.open = false; }
function dropUndo(){ const u = undo[undo.length - 1]; if (u && sameGeo(u.geo, byId(u.id)?.geo)) undo.pop(); }
function doUndo(){
  const u = undo.pop(); if (!u) { toast('没有可以撤销的操作'); return; }
  const sc = byId(u.id); sc.geo = u.geo ? { ...u.geo } : null; syncPins(); changed(sc, true); select(sc.id, true);
}
let draftTimer = 0;
function changed(sc, final){
  if (sc && sc.id === selId) fillPanel();
  requestDraw();
  if (final){ renderList(); clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 200); }
}
function saveDraft(){
  const d = {}; for (const s of dirty()) d[s.id] = s.geo ? { ...s.geo } : null;
  try { if (Object.keys(d).length) localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); else localStorage.removeItem(DRAFT_KEY); } catch {}
  updateSaveState();
}
function loadDraft(){
  let d = null; try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch {}
  if (!d || typeof d !== 'object') return 0;
  let n = 0;
  for (const [id, g] of Object.entries(d)){ const sc = byId(id); if (!sc) continue; const geo = g === null ? null : cleanGeo(g); if (!sameGeo(geo, sc.geo)){ sc.geo = geo; n++; } }
  return n;
}
function placeScene(sc, x, z){
  pushUndo(sc); commitUndo();
  const ll = mapGeo.toLatLon(x, z);
  sc.geo = { lat: ll.lat, lon: ll.lon, rot: 0 };
  const [cx, cz] = centerOf(sc); pinPoint(sc, cx, cz, x, z);   // 让范围中心落在放下的位置
  syncPins(); select(sc.id, true); changed(sc, true);
  toast(`已放下「${sc.name}」：拖框对齐真实的楼和路，拖角上的圆圈旋转`);
}
function fillPanel(){
  if (!EDIT) return;
  const sc = byId(selId), has = sc && sc.geo;
  $('eName').textContent = sc ? sc.name : '选一个场景';
  $('eEmpty').hidden = !!has; $('eFields').hidden = !has;
  $('eRevert').disabled = !sc || sameGeo(sc.geo, sc.saved);
  $('eRemove').disabled = !has;
  if (!has) return;
  const act = document.activeElement;
  if (act !== $('eLat')) $('eLat').value = r7(sc.geo.lat).toFixed(7);
  if (act !== $('eLon')) $('eLon').value = r7(sc.geo.lon).toFixed(7);
  if (act !== $('eRot')) $('eRot').value = sc.geo.rot.toFixed(2);
  $('eExt').textContent = sc.extent ? `范围 ${fmtExt(sc.extent)}` : '这个场景的 scene.json 还没有 extent，先用 40 × 40 米的虚线框代替';
}
const fmtExt = (e) => `${(e.x[1] - e.x[0]).toFixed(1)} × ${(e.z[1] - e.z[0]).toFixed(1)} 米`;
function updateSaveState(){
  if (!EDIT) return;
  const n = dirty().length;
  $('eDirty').textContent = n ? `${n} 个场景有未保存的改动` : API ? '全部已保存' : '';
  $('eSave').classList.toggle('hot', n > 0);
}
function toast(t, ms = 2600){ const el = $('toast'); el.textContent = t; el.hidden = !t; clearTimeout(toast.t); if (t) toast.t = setTimeout(() => { el.hidden = true; }, ms); }

function bindEdit(){
  document.body.classList.add('editing');
  $('edit').hidden = false; $('cursor').hidden = false; $('eRebuildWrap').hidden = !API;
  if (!phone.matches) $('edit').classList.add('open');
  $('subtitle').textContent = API ? '标定模式 · 本地服务已连接，保存会写回 scene.json' : '标定模式 · 没有本地服务，保存改成复制标定数据';
  $('eSave').textContent = API ? '保存' : '复制标定数据';
  const n = loadDraft(); syncPins();
  if (n) toast(`载入了本机草稿：${n} 个场景的改动还没保存`, 4000);
  const onInput = (k) => (e) => {
    const sc = byId(selId); if (!sc || !sc.geo) return;
    const v = parseFloat(e.target.value); if (!Number.isFinite(v)) return;
    pushUndo(sc); commitUndo();
    if (k === 'rot') sc.geo.rot = normRot(v); else sc.geo[k] = v;
    changed(sc, true);
  };
  $('eLat').addEventListener('change', onInput('lat')); $('eLon').addEventListener('change', onInput('lon')); $('eRot').addEventListener('change', onInput('rot'));
  $('eNames').addEventListener('change', (e) => { showNames = e.target.checked; requestDraw(); });
  $('eRevert').addEventListener('click', () => { const sc = byId(selId); if (!sc) return; pushUndo(sc); commitUndo(); sc.geo = sc.saved ? { ...sc.saved } : null; syncPins(); changed(sc, true); fillPanel(); });
  $('eRemove').addEventListener('click', () => { const sc = byId(selId); if (!sc || !sc.geo) return; pushUndo(sc); commitUndo(); sc.geo = null; syncPins(); changed(sc, true); fillPanel(); toast(`「${sc.name}」移回了待标定`); });
  $('eSave').addEventListener('click', save);
  $('eHead').addEventListener('click', () => { if (phone.matches) $('edit').classList.toggle('open'); });
  addEventListener('beforeunload', (e) => { if (API && dirty().length){ e.preventDefault(); e.returnValue = ''; } });
  // 待标定的场景：拖到地图上放下（点一下就放在地图中心）
  $('side').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.item.drag'); if (!b) return;
    const sc = byId(b.dataset.id); if (!sc) return;
    const X0 = e.clientX, Y0 = e.clientY; let ghost = null;
    const mv = (ev) => {
      if (!ghost && Math.hypot(ev.clientX - X0, ev.clientY - Y0) > 6){
        ghost = document.createElement('div'); ghost.className = 'ghost'; ghost.textContent = sc.name; document.body.appendChild(ghost);
        $('side').classList.remove('open');
      }
      if (ghost){ ghost.style.transform = `translate(${ev.clientX}px,${ev.clientY}px)`; ev.preventDefault(); }
    };
    const up = (ev) => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      if (!ghost) return;
      ghost.remove(); b.dataset.noclick = '1';
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      if (ev.type === 'pointerup' && over === cv){ const [x, z] = s2w(ev.clientX, ev.clientY); placeScene(sc, x, z); }
    };
    addEventListener('pointermove', mv, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  // 键盘：方向键 0.5 米（Shift 5 米），[ ] 转 0.1°（Shift 1°），Ctrl+Z 撤销，Esc 取消选中
  addEventListener('keydown', (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z'){ e.preventDefault(); doUndo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's'){ e.preventDefault(); save(); return; }
    const sc = byId(selId);
    if (e.key === 'Escape'){ selId = null; renderList(); fillPanel(); requestDraw(); return; }
    if (!sc || !sc.geo) return;
    const step = e.shiftKey ? 5 : 0.5;
    const mv = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[e.key];
    const rt = { '[': -1, ']': 1, '{': -1, '}': 1 }[e.key];
    if (!mv && !rt) return;
    e.preventDefault();
    if (!e.repeat) { pushUndo(sc); commitUndo(); }
    if (mv){ const [ox, oz] = toMap(sc, 0, 0); pinPoint(sc, 0, 0, ox + mv[0], oz + mv[1]); }
    else { const pv = centerOf(sc), P = toMap(sc, ...pv); sc.geo.rot = normRot(sc.geo.rot + rt * (e.shiftKey ? 1 : 0.1)); pinPoint(sc, pv[0], pv[1], P[0], P[1]); }
    changed(sc, true);
  });
}

function geoOut(g){ return { lat: r7(g.lat), lon: r7(g.lon), rot: Math.round(g.rot * 100) / 100 }; }
async function save(){
  if (!API){
    const out = {}; for (const s of scenes) if (s.geo) out[s.id] = geoOut(s.geo);
    const text = JSON.stringify(out, null, 2);
    saveDraft();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {}
    if (!ok){
      const ta = $('eCopy'); ta.hidden = false; ta.value = text; ta.focus(); ta.select();
      try { ok = document.execCommand('copy'); } catch {}
    }
    toast(ok ? `已复制 ${Object.keys(out).length} 个场景的标定数据，也存在了这个浏览器里` : '浏览器不让写剪贴板：数据在面板的文本框里，手动复制一下', 4200);
    return;
  }
  const list = dirty();
  if (!list.length){ toast('没有改动'); return; }
  const geos = {}; for (const s of list) geos[s.id] = s.geo ? geoOut(s.geo) : null;
  $('eSave').disabled = true; $('eDirty').textContent = '正在保存…';
  try {
    const r = await fetch(`${API}/geo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ geos, rebuild: $('eRebuild').checked }) });
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(j.error || r.statusText);
    for (const s of list){ s.geo = s.geo ? geoOut(s.geo) : null; s.saved = s.geo ? { ...s.geo } : null; }
    saveDraft(); renderList(); fillPanel();
    toast(`已写回 ${j.written.length} 个 scene.json${j.build ? ' · ' + j.build : ''}`, 4200);
  } catch (err){
    toast('保存失败：' + err.message, 5000); updateSaveState();
  } finally { $('eSave').disabled = false; }
}

/* ---------- 字体、启动 ---------- */
function fontsReady(){ document.fonts?.load?.('400 23px "ZCOOL KuaiLe"', '韵苑紫菘西区东校区').then(() => { R.fontsChanged(); requestDraw(); }, () => {}); }
if (window.__fontCss) fontsReady(); else addEventListener('fontcssload', fontsReady, { once: true });

resize();
syncPins();
if (EDIT) bindEdit();
renderList();
Object.assign(view, homeView()); clampView();
if (EDIT){ const first = scenes.find(s => s.geo); fillPanel(); updateSaveState(); if (first) select(first.id, true); }
draw();
// 网址带 #场景id 时直接打开那个场景的卡片（标定模式下是选中它）
const hashSc = byId(decodeURIComponent(location.hash.slice(1)));
if (hashSc){ if (EDIT) select(hashSc.id); else { openCard(hashSc); if (hashSc.geo) focusScene(hashSc); } }
// 有本地服务时，以服务读到的 scene.json 为准（页面打开以后改过文件也能对上）
if (API) fetch(`${API}/scenes`).then(r => r.json()).then(list => {
  for (const m of list){ const sc = byId(m.id); if (!sc) continue; const g = cleanGeo(m.geo); if (sameGeo(sc.geo, sc.saved)) sc.geo = g ? { ...g } : null; sc.saved = g; sc.extent = m.extent || sc.extent; sc.landmarks = m.landmarks || sc.landmarks; }
  syncPins(); renderList(); fillPanel(); updateSaveState(); requestDraw();
}).catch(() => {});
