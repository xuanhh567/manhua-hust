// 「华科四时」长卷：画布上一层层铺（绢、远山、主景、动的东西、前景云、绢纹），题句和轴头是 HTML
// 坐标：一律用主层像素（高 1400）。整卷从左到右：拖尾 → 隔水 → 画心 → 隔水 → 引首；卷首在最右，p 是从卷首展开了多少
const D = window.__SCROLL__, $ = (id) => document.getElementById(id);
const stage = $('stage'), paper = $('paper'), cv = $('cv'), g = cv.getContext('2d'), over = $('over');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = new URLSearchParams(location.search), AUTO = Q.get('auto'), SPEED = +Q.get('speed') || 120;
let HEAD = 1180, T = 0;   // 引首宽、全长：手机上引首正好一屏
const H = D.H, GE = 110, TAIL = 1620, OX = TAIL + GE;   // OX：画心左边在整卷里的位置
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = (a, b) => a + Math.random() * (b - a);

/* ---------- 尺寸 ---------- */
let VW, VH, k, dpr, top_, ph, bd, L, R, V, rw, phone;   // k：一个卷上像素合多少 CSS 像素；L、R：左右轴的内边；V：看得见多宽（卷上像素）
function layout(){
  VW = innerWidth; VH = innerHeight; phone = VW < 760;
  const full = phone && VH > VW;
  ph = Math.round(full ? VH * .86 : VH * (VH < 480 ? .78 : .8)); top_ = Math.round(full ? (VH - ph) * .30 : (VH - ph) * .44);
  bd = Math.round(ph * (full ? .022 : .038));            // 天地的绫边
  k = (ph - bd * 2) / H;
  rw = Math.round(full ? 15 : clamp(VW * .03, 20, 50));
  const m = full ? 5 : Math.max(10, VW * .018);
  L = Math.round(m + rw); R = Math.round(VW - m - rw); V = (R - L) / k;
  HEAD = V < 1000 ? Math.max(620, Math.round(V)) : 1180; T = OX + D.W + GE + HEAD;
  dpr = Math.min(devicePixelRatio || 1, 2);
  paper.style.top = top_ + 'px'; paper.style.height = ph + 'px';
  cv.width = Math.round(VW * dpr); cv.height = Math.round(ph * dpr);
  const cap = Math.round(full ? 14 : Math.max(14, VH * .03));
  stage.style.setProperty('--bd', bd + 'px'); stage.style.setProperty('--cap', cap + 'px');
  for (const e of [$('rl'), $('rr')]) Object.assign(e.style, { top: top_ + 'px', height: ph + 'px' });
  makeTiles(); p = clamp(p, 0, T - V); dirty = true;
}

/* ---------- 绢、绫、纸的小贴图 ---------- */
let pSilk, pStain, pLing, pGold, seeded = 1;
const sr = () => (seeded = (seeded * 16807) % 2147483647) / 2147483647;
// willReadFrequently：小贴图放在内存里画，不上显卡。显卡进程重启、手机切后台收回显存时，显卡上的画布内容会被清空，这几张只画一次，空了就一直空着
function tile(w, h, f){ const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d', { willReadFrequently: true }), w, h); return c; }
let cSilk, cLing, cGold, cStain;
function makeTiles(){
  seeded = 7;
  cSilk ||= tile(512, 512, (x, w, h) => {              // 经纬：每根线明暗差得不多，顺着线慢慢起伏
    const im = x.createImageData(w, h), cx = Array.from({ length: w }, sr), cy = Array.from({ length: h }, sr);
    const N = 8, M = 64, ga = Array.from({ length: N * M }, sr), gb = Array.from({ length: N * M }, sr), sm = (t) => t * t * (3 - 2 * t);
    const low = (g, u, v) => { const a = u * M / w, b = v * N / h, i = a | 0, j = b | 0, fa = sm(a - i), fb = sm(b - j), q = (p, r) => g[(r % N) * M + p % M]; return (q(i, j) * (1 - fa) + q(i + 1, j) * fa) * (1 - fb) + (q(i, j + 1) * (1 - fa) + q(i + 1, j + 1) * fa) * fb - .5; };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++){
      const v = (cx[i] - .5) * .42 + (cy[j] - .5) * .38 + low(ga, i, j) * .55 + low(gb, j, i) * .5 + ((i & 1) + (j & 1) - 1) * .3 + (sr() - .5) * .7, o = (j * w + i) * 4, b = v > 0 ? 255 : 40;
      im.data[o] = b; im.data[o + 1] = b * .95; im.data[o + 2] = b * .8; im.data[o + 3] = Math.abs(v) * 32;
    }
    x.putImageData(im, 0, 0);
  });
  cStain ||= tile(1024, 512, (x, w, h) => {            // 陈年的斑
    for (let i = 0; i < 70; i++){
      const r = 40 + sr() * 150, px = sr() * w, py = sr() * h, d = sr() < .6;
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]){
        const q = x.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, r);
        q.addColorStop(0, d ? 'rgba(70,44,16,.10)' : 'rgba(255,244,214,.10)'); q.addColorStop(1, 'rgba(120,90,40,0)');
        x.fillStyle = q; x.fillRect(px + ox - r, py + oy - r, r * 2, r * 2);
      }
    }
  });
  cLing ||= tile(120, 120, (x, w) => {                 // 绫：湖绿底，暗纹缠枝圆花
    x.fillStyle = '#8fa394'; x.fillRect(0, 0, w, w);
    const flower = (cx, cy) => {
      x.strokeStyle = 'rgba(226,234,214,.42)'; x.lineWidth = 1.5;
      for (let i = 0; i < 6; i++){ const a = i * Math.PI / 3; x.beginPath(); x.ellipse(cx + Math.cos(a) * 12, cy + Math.sin(a) * 12, 9, 5.5, a, 0, 7); x.stroke(); }
      x.beginPath(); x.arc(cx, cy, 5, 0, 7); x.stroke(); x.beginPath(); x.arc(cx, cy, 26, 0, 7); x.stroke();
      for (let i = 0; i < 4; i++){ const a = i * Math.PI / 2 + .78; x.beginPath(); x.arc(cx + Math.cos(a) * 33, cy + Math.sin(a) * 33, 7, a - 2.4, a + 1.2); x.stroke(); }
    };
    flower(30, 30); flower(90, 90);
    for (let i = 0; i < 1400; i++){ x.fillStyle = sr() < .5 ? 'rgba(255,255,240,.06)' : 'rgba(30,50,40,.06)'; x.fillRect(sr() * w, sr() * w, sr() < .5 ? 3 : 1, 1); }
  });
  cGold ||= tile(512, 512, (x, w) => {                 // 洒金笺
    x.fillStyle = '#e4d6b2'; x.fillRect(0, 0, w, w);
    for (let i = 0; i < 2600; i++){ x.fillStyle = sr() < .5 ? 'rgba(255,250,230,.10)' : 'rgba(120,86,40,.05)'; x.fillRect(sr() * w, sr() * w, 1 + sr() * 5, 1); }
    for (let i = 0; i < 300; i++){ const s = .8 + sr() ** 4 * 6; x.save(); x.translate(sr() * w, sr() * w); x.rotate(sr() * 6); x.fillStyle = `rgba(${sr() < .6 ? '196,148,62' : '226,190,108'},${.25 + sr() * .5})`; x.fillRect(-s / 2, -s / 2, s, s * (.5 + sr())); x.restore(); }
  });
  pSilk = g.createPattern(cSilk, 'repeat'); pStain = g.createPattern(cStain, 'repeat'); pLing = g.createPattern(cLing, 'repeat'); pGold = g.createPattern(cGold, 'repeat');
}

/* ---------- 底图切片：快到的才解码，走远的放掉 ---------- */
const tiles = [];
for (const [name, f] of [['far', D.FK], ['main', 1], ['near', D.NK]]) for (const t of D[name]) tiles.push({ ...t, name, f, im: null, st: 0, in: 0, wait: 0 });
let busy = 0;
function load(t){
  t.st = 1; busy++; const im = new Image(); im.src = t.u;
  const ok = (b) => { busy--; if (t.st !== 1){ b.close?.(); return; } t.im = b; t.st = 2; t.in = t.seen && !reduce ? 0 : 1; t.wait = 0; dirty = true; };
  im.decode().then(() => window.createImageBitmap ? createImageBitmap(im).catch(() => im) : im).then(ok, () => { busy--; t.st = 0; });
}
// 往前多备三屏，身后留一屏；跳着走的先备落脚那一屏。一次解码四片，近的先来
let dirn = 1;
function fetchTiles(s){
  const fw = Math.max(V * 3, 2400), bk = Math.max(V, 1100), todo = [], gs = goal === null ? null : T - V - goal;
  for (const t of tiles){
    const x = sx(t, s), dl = -(x + t.w), dr = x - V;                          // 左边、右边各离屏多远
    const near = dirn > 0 ? dl < fw && dr < bk : dl < bk && dr < fw;
    let d = Math.max(dl, dr, 0), g_ = false;
    if (gs !== null){ const x2 = sx(t, gs); g_ = x2 < V + 400 && x2 + t.w > -400; }
    t.seen = x < V && x + t.w > 0;
    if (near || g_){ if (!t.st) todo.push([t.seen ? -1 : g_ ? d * .25 : d, t]); }
    else if (t.st === 2){ t.im.close?.(); t.im = null; t.st = 0; t.in = 0; }
    else if (t.st === 1) t.st = 0;
  }
  todo.sort((a, b) => a[0] - b[0]);
  for (const [, t] of todo){ if (busy >= 4) break; load(t); }
}
// 层里的横坐标 → 屏幕横坐标（卷上像素）：画面正中那一点三层对齐，离正中越远错得越开
function sx(t, s){ return t.x - ((s + V / 2 - OX) * t.f + 900 * (1 - t.f)) + V / 2; }

// 切片的左右边对齐到设备像素，片与片之间才不露缝
const snap = (x) => Math.round(x * k * dpr) / (k * dpr);

// 绢色的烟：盖住还没化开的那几片，左右各软出去三百
function silkAt(x){
  const K = D.silk; let i = 0; while (i < K.length - 2 && K[i + 1][0] < x) i++;
  const [x0, a] = K[i], [x1, b] = K[i + 1], t = clamp((x - x0) / (x1 - x0), 0, 1); return a.map((v, j) => Math.round(v + (b[j] - v) * t)).join(',');
}
function veil_(s, late){
  const m = late.filter(t => t.name === 'main'); if (!m.length) return;
  let a = 1e9, b = -1e9, al = 1; for (const t of m){ const x = sx(t, s); a = Math.min(a, x); b = Math.max(b, x + t.w); al = Math.min(al, t.in); }
  const e = 300, x0 = a - e, x1 = b + e, q = g.createLinearGradient(x0, 0, x1, 0), n = 8, o = 1 - al * al * (3 - 2 * al);
  for (let i = 0; i <= n; i++){ const x = x0 + (x1 - x0) * i / n; q.addColorStop(i / n, `rgba(${silkAt(x + s - OX)},${(Math.min(ss(x0, a - 10, x), ss(x1, b + 10, x)) * o).toFixed(3)})`); }
  for (const [x, v] of [[x0, 0], [a - e * .5, .5], [a - 10, 1], [b + 10, 1], [b + e * .5, .5], [x1, 0]]) q.addColorStop(clamp((x - x0) / (x1 - x0), 0, 1), `rgba(${silkAt(x + s - OX)},${(v * o).toFixed(3)})`);
  g.fillStyle = q; g.fillRect(Math.max(0, x0), 0, Math.min(V, x1) - Math.max(0, x0), H);
}
/* ---------- 画一帧 ---------- */
let p = 0, vp = 0, band = 0, dirty = true, time = 0, open = reduce ? 1 : 0;
const silkGrad = () => { const a = OX - (T - V - p), q = g.createLinearGradient(a, 0, a + D.W, 0); for (const [x, c] of D.silk) q.addColorStop(x / D.W, `rgb(${c})`); return q; };
function draw(dt){
  const s = T - V - p - band;                            // 看得见的左边在整卷里的位置（band：卷首、卷尾拉过头的那一点）
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, VW, ph);
  g.save(); g.translate(L, 0); g.beginPath(); g.rect(0, 0, R - L, ph); g.clip(); g.scale(k, k);
  const b = bd / k, full = ph / k;
  // 绫边
  g.save(); g.translate(-s, 0); g.fillStyle = pLing; g.fillRect(s, 0, V, full); g.restore();
  g.save(); g.translate(0, b); g.beginPath(); g.rect(0, 0, V, H); g.clip();
  const ax = OX - s, aw = D.W;
  // 引首、拖尾
  g.save(); g.translate(-s, 0); g.fillStyle = pGold;
  if (s < TAIL) g.fillRect(0, 0, TAIL, H);
  if (s + V > T - HEAD) g.fillRect(T - HEAD, 0, HEAD, H);
  g.restore();
  if (ax < V && ax + aw > 0){
    g.save(); g.beginPath(); g.rect(ax, 0, aw, H); g.clip();
    g.fillStyle = silkGrad(); g.fillRect(Math.max(0, ax), 0, Math.min(V, ax + aw) - Math.max(0, ax), H);
    g.save(); g.globalCompositeOperation = 'soft-light'; g.translate(-s % 2662, 0); g.scale(2.6, 2.75); g.fillStyle = pStain; g.fillRect(0, 0, V / 2.6 + 1100, H / 2.75); g.restore();
    g.imageSmoothingQuality = 'high';
    fetchTiles(s);
    // 还没备好就进了屏的：等这一屏都好了再一起化开，上面先盖着绢色的烟（两头软，不露方边）
    const late = tiles.filter(t => t.seen && (t.st !== 2 || t.in < 1)), allIn = late.every(t => t.st === 2);
    for (const t of late){ if (t.st === 2){ t.wait += dt; if (allIn || t.in > 0 || t.wait > .6) t.in = Math.min(1, t.in + dt / .7); } dirty = true; }
    for (const lay of ['far', 'main', 'near']){
      if (lay === 'near') life(s, dt);
      for (const t of tiles){
        if (t.name !== lay || !t.seen || !t.im) continue;
        const a = lay === 'main' ? (t.in > 0 ? 1 : 0) : t.in; if (!a) continue;
        const x = sx(t, s), xa = snap(x), xb = snap(x + t.w);
        g.globalAlpha = a; g.drawImage(t.im, xa, t.y, xb - xa, t.h); g.globalAlpha = 1;
      }
      if (lay === 'main' && late.length) veil_(s, late);
    }
    g.save(); g.globalCompositeOperation = 'soft-light'; g.scale(1 / k, 1 / k); g.translate(-(s * k) % 512, 0); g.fillStyle = pSilk; g.fillRect(0, 0, (R - L) + 512, H * k); g.restore();
    g.restore();
  }
  // 画心四边一道细线
  g.strokeStyle = 'rgba(60,44,26,.55)'; g.lineWidth = 2.5; g.strokeRect(ax, 1, aw, H - 2); g.strokeRect(-s, 1, TAIL, H - 2); g.strokeRect(T - HEAD - s, 1, HEAD, H - 2);
  g.restore();
  g.fillStyle = 'rgba(238,224,186,.75)'; g.fillRect(0, b - 5, V, 2.4); g.fillRect(0, b + H + 2.6, V, 2.4);
  g.restore();
  // HTML 的字跟着走
  for (const o of texts){
    const x = (o.x - s) * k + L, w = o.w * k, vis = x < R + 20 && x + w > L - 20;
    if (o.vis !== vis){ o.vis = vis; o.el.style.visibility = vis ? 'visible' : 'hidden'; }
    if (vis) o.el.style.transform = `translate(${x.toFixed(2)}px,${(bd + o.y * k).toFixed(2)}px) scale(${k})`;
  }
  // 轴：左边卷着没看的，右边卷着看过的，粗细跟着变
  const u = p / Math.max(1, T - V), e = open >= 1 ? 1 : ease(open), mid = (L + R) / 2;
  const wl = rw * (1.18 - .42 * u), wr = rw * (.76 + .42 * u), thick = 1 + (1 - e) * (phone ? 1.1 : .9);
  const one = Math.pow(1 - e, 6);                      // 合拢时是一根，右轴藏在左轴后面
  const l = mid + (L - mid) * e + one * wl * thick / 2, r = mid + (R - mid) * e + one * wl * thick / 2;
  rod($('rl'), l, wl * thick, 1); rod($('rr'), r - one * wr * thick, wr * thick, 0);
  paper.style.clipPath = `inset(-40px ${(VW - r).toFixed(1)}px -40px ${l.toFixed(1)}px)`;
  shl.style.left = l + 'px'; shr.style.right = VW - r + 'px';
}
const shl = document.querySelector('.sh.l'), shr = document.querySelector('.sh.r');
const ease = (t) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
function rod(el, x, w, left){ el.style.width = w + 'px'; el.style.transform = `translateX(${(left ? x - w + 2 : x - 2).toFixed(2)}px)`; }

/* ---------- 字 ---------- */
const texts = [];
function place(){
  texts.length = 0;
  for (const c of D.parts){ const el = $('poem-' + c.id); texts.push({ el, w: el.offsetWidth, x: OX + c.tx - el.offsetWidth, y: c.ty }); }
  const f = $('front'), b = $('back');
  texts.push({ el: f, w: f.offsetWidth, x: T - HEAD / 2 - f.offsetWidth / 2, y: (H - f.offsetHeight) / 2 });
  texts.push({ el: b, w: b.offsetWidth, x: TAIL / 2 - b.offsetWidth / 2, y: (H - b.offsetHeight) / 2 });
}

/* ---------- 动的东西：花瓣、涟漪、银杏叶、雪、雨、灯、鸟 ---------- */
const ZONES = { petal: [16700, 20400], ripple: [13300, 16300], leaf: [8900, 12700], snow: [4700, 8900], rain: [1250, 4800] };
const pool = {};
const seedP = (n) => Array.from({ length: n }, () => ({ u: Math.random(), y: Math.random(), z: Math.random(), a: rnd(0, 6.28), w: rnd(.6, 1.4) }));
function vis(zone, s){ const a = Math.max(zone[0] + OX, s - 60), b = Math.min(zone[1] + OX, s + V + 60); return b > a ? [a - s, b - s, zone] : null; }
const edge = (x, s, zone) => ss(0, 420, x + s - OX - zone[0]) * ss(0, 420, zone[1] - (x + s - OX));
// 粒子钉在卷上：横坐标按 1800 一段重复，展卷时跟着画走
const wrap = (v, m) => ((v % m) + m) % m;
const CELL = 2200;
function each(kind, n, s, f){
  const z = ZONES[kind], v = vis(z, s); if (!v) return;
  const ps = pool[kind] ||= seedP(n);
  for (let c = Math.floor((s - OX) / CELL) - 1; c <= Math.floor((s + V - OX) / CELL) + 1; c++) for (const q of ps) f(q, c * CELL + OX - s, z, v);
}
function life(s, dt){
  if (reduce) return;
  const t = time;
  g.save();
  each('petal', 26, s, (q, x0, z) => {                  // 落英
    const y = wrap(q.y * 1700 + t * (26 + 22 * q.z), 1700) - 150, x = x0 + wrap(q.u * CELL - t * (16 + 10 * q.w) + Math.sin(t * .7 * q.w + q.a) * 46, CELL), e = edge(x, s, z);
    if (x < -30 || x > V + 30 || e < .02) return;
    g.save(); g.translate(x, y); g.rotate(q.a + Math.sin(t * .9 + q.a) * 1.3); g.scale(1, .45 + .5 * Math.abs(Math.sin(t * .8 * q.w + q.a)));
    g.globalAlpha = e * .92 * ss(1480, 1300, y); g.fillStyle = q.z > .4 ? '#f6d3d0' : '#fdf3e4'; g.beginPath(); g.moveTo(-13, 0); g.quadraticCurveTo(-3, -12, 13, -2); g.quadraticCurveTo(0, 12, -13, 0); g.fill();
    g.strokeStyle = 'rgba(190,120,120,.5)'; g.lineWidth = .8; g.stroke(); g.restore();
  });
  each('leaf', 30, s, (q, x0, z) => {                   // 银杏叶
    const y = wrap(q.y * 1700 + t * (34 + 26 * q.z), 1700) - 150, x = x0 + wrap(q.u * CELL - t * (20 + 12 * q.w) + Math.sin(t * .8 * q.w + q.a) * 60, CELL), e = edge(x, s, z);
    if (x < -30 || x > V + 30 || e < .02) return;
    g.save(); g.translate(x, y); g.rotate(q.a + Math.sin(t * .9 * q.w + q.a) * 1.6); const r = 12 + 6 * q.w; g.scale(Math.cos(t * 1.1 * q.w + q.a) * .5 + .62, 1);
    g.globalAlpha = e * ss(1480, 1320, y); g.fillStyle = q.z > .5 ? '#f2c53d' : '#dfa02c'; g.beginPath(); g.moveTo(0, r * .7); g.quadraticCurveTo(-r * .4, 0, -r, -r * .25); g.quadraticCurveTo(-r * .6, -r * .95, -r * .1, -r * .78); g.lineTo(0, -r * .4); g.lineTo(r * .1, -r * .78); g.quadraticCurveTo(r * .6, -r * .95, r, -r * .25); g.quadraticCurveTo(r * .4, 0, 0, r * .7); g.fill();
    g.strokeStyle = 'rgba(120,70,20,.65)'; g.lineWidth = 1; g.stroke(); g.beginPath(); g.moveTo(0, r * .6); g.lineTo(1, r * 1.35); g.stroke(); g.restore();
  });
  // 雪
  g.fillStyle = '#fffaf0';
  each('snow', 90, s, (q, x0, z) => {
    const y = wrap(q.y * 1500 + t * (44 + 50 * q.z), 1500) - 60, x = x0 + wrap(q.u * CELL - t * 14 + Math.sin(t * .6 * q.w + q.a) * 26, CELL), e = edge(x, s, z);
    if (x < -10 || x > V + 10 || e < .02) return;
    const r = 1.8 + 3.2 * q.z * q.w; g.globalAlpha = e * (.45 + .5 * q.z); g.beginPath(); g.arc(x, y, r, 0, 6.3); g.fill();
    if (x + s - OX > 5400){ g.globalAlpha = e * .28; g.strokeStyle = '#8d8d86'; g.lineWidth = .8; g.stroke(); }
  });
  // 雨丝：泥金细线；落地的小圈
  g.strokeStyle = '#d9c084'; g.lineCap = 'round';
  each('rain', 110, s, (q, x0, z) => {
    const len = 46 + 60 * q.z, y = wrap(q.y * 1700 + t * (900 + 500 * q.z), 1700) - 180, x = x0 + wrap(q.u * CELL - y * .10 - t * 12, CELL), e = edge(x, s, z);
    if (x < -20 || x > V + 20 || e < .02) return;
    g.globalAlpha = e * (.2 + .34 * q.z); g.lineWidth = 1 + q.z * .8; g.beginPath(); g.moveTo(x, y); g.lineTo(x - len * .10, y + len); g.stroke();
  });
  g.lineWidth = 1.2;
  each('rain', 110, s, (q, x0, z) => {
    if (q.z > .42) return;
    const f = wrap(t * .9 * q.w + q.a, 1), n = Math.floor(t * .9 * q.w + q.a), x = x0 + wrap(q.u * CELL + n * 317, CELL), xx = x + s - OX, y = 1050 + wrap(q.y * 330 + n * 91, 330), e = edge(x, s, z);
    if (x < -40 || x > V + 40 || xx < 60 || e < .02) return;
    g.globalAlpha = e * (1 - f) * .55; g.beginPath(); g.ellipse(x, y, 4 + f * 22, 1.6 + f * 8, 0, 0, 6.3); g.stroke();
  });
  // 荷塘涟漪
  g.strokeStyle = '#f0deb0';
  for (let i = 0; i < RIP.length; i++){
    const [rx, ry] = RIP[i], x = rx + OX - s; if (x < -160 || x > V + 160) continue;
    const f = wrap(t * .17 + i * .377, 1); g.lineWidth = 1.5;
    for (const d of [0, .22, .44]){ const h = f - d; if (h <= 0) continue; g.globalAlpha = (1 - f) * .6 * ss(0, .06, h) * (1 - d); g.beginPath(); g.ellipse(x, ry, h * 92, h * 41, 0, 0, 6.3); g.stroke(); }
  }
  // 灯：明灭
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < LAMPS.length; i++){
    const [lx, ly, r, a] = LAMPS[i], x = lx + OX - s; if (x < -r || x > V + r) continue;
    const f = .62 + .38 * Math.sin(t * (.7 + i % 5 * .23) + i * 2.1) * Math.sin(t * .31 + i), q = g.createRadialGradient(x, ly, 0, x, ly, r);
    q.addColorStop(0, `rgba(255,196,96,${(a * f).toFixed(3)})`); q.addColorStop(.4, `rgba(220,140,50,${(a * f * .34).toFixed(3)})`); q.addColorStop(1, 'rgba(160,90,20,0)');
    g.globalAlpha = 1; g.fillStyle = q; g.fillRect(x - r, ly - r, r * 2, r * 2);
  }
  g.globalCompositeOperation = 'source-over';
  // 飞鸟：春夏之间一行白鹭，秋天一行雁
  for (const B of BIRDS){
    const span = B.x1 - B.x0, u = wrap(t * B.v + B.o, span), hx = B.x1 - u, fade = ss(0, 500, u) * ss(0, 500, span - u);
    if (fade < .02) continue;
    for (let i = 0; i < B.n; i++){
      const row = Math.ceil(i / 2), sd = i % 2 ? 1 : -1, x = hx + row * 64 + sd * 6 + OX - s, y = B.y + row * sd * 24 * B.sp + Math.sin(u * .004) * 46 + Math.sin(t * .9 + i * 1.7) * 5;
      if (x < -50 || x > V + 50) continue;
      const fl = Math.sin(t * (5.2 + i * .13) + i * 1.9), w = B.s * (1 - row * .04), up = -fl * w * .55;
      g.globalAlpha = fade; g.save(); g.translate(x, y); g.fillStyle = B.c; g.strokeStyle = B.l; g.lineWidth = 1.1;
      for (const m of [-1, 1]){ g.beginPath(); g.moveTo(-w * .12, 0); g.quadraticCurveTo(m * w * .35 + w * .1, up * .9 - w * .08, m * w * .9 + w * .28, up); g.quadraticCurveTo(m * w * .45 + w * .22, up * .45 + w * .06, w * .2, w * .06); g.closePath(); g.fill(); g.stroke(); }
      g.beginPath(); g.ellipse(0, w * .03, w * .42, w * .10, 0, 0, 6.3); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(-w * .36, 0); g.quadraticCurveTo(-w * .6, -w * .05, -w * .74, -w * .01); g.stroke(); g.restore();
    }
  }
  g.restore();
}
const RIP = [[13750, 640], [14060, 980], [14620, 1010], [14980, 1180], [14350, 1260], [13880, 820], [15320, 1270], [14760, 760]];
const LAMPS = [...(D.lamps || []), [900, 1088, 70, .55],
  [10317, 300, 80, .24], [9844, 612, 80, .26], [10422, 620, 80, .26], [11736, 364, 80, .24], [11170, 464, 80, .24]];
const BIRDS = [{ x0: 13800, x1: 21200, y: 250, v: 46, o: 900, n: 5, s: 26, sp: 1, c: '#faf3e2', l: 'rgba(80,80,90,.65)' }, { x0: 8300, x1: 13600, y: 300, v: 54, o: 2200, n: 9, s: 24, sp: .8, c: '#3a3233', l: 'rgba(30,20,20,.8)' }];

/* ---------- 走 ---------- */
let auto = false, goal = null, last = 0, shown = 0, tween = null;
function glide(to, ms){ if (!ms){ p = to; dirty = true; return; } tween = { a: p, b: to, t: 0, ms }; vp = 0; dirty = true; }
function setAuto(on){
  auto = on; $('play').textContent = on ? '停' : '展卷'; $('play').setAttribute('aria-pressed', String(on)); document.body.classList.toggle('auto', on);
  tween = null;
  if (on){ goal = null; hint(false); if (p >= T - V - 2) glide(0, reduce ? 0 : 1500); }        // 到头了：先快快卷回去
  dirty = true;
}
const hint = (on) => { const h = $('hint'); if (on){ h.hidden = false; h.style.opacity = 1; } else { h.style.opacity = 0; setTimeout(() => { h.hidden = true; }, 800); } };
let mark = '', lastP = 0, hintP = null;
function frame(now){
  requestAnimationFrame(frame);
  const dt = Math.min((now - (last || now)) / 1000, .05); last = now;
  time += dt;
  if (open < 1){
    shown += dt;
    if (shown > .9){ $('tag').style.opacity = 0; open = Math.min(1, open + dt / 2.6); }
    dirty = true;
    if (open >= 1) opened();
  } else if (tween){
    tween.t = Math.min(1, tween.t + dt * 1000 / tween.ms); p = tween.a + (tween.b - tween.a) * ease(tween.t); dirty = true; if (tween.t >= 1){ tween = null; if (hintP !== null) hintP = p; }
  } else if (auto){
    vp += (SPEED - vp) * Math.min(1, dt * 1.2); p += vp * dt; dirty = true;
    if (p >= T - V){ p = T - V; vp = 0; setAuto(false); }
  } else if (goal !== null){
    const d = goal - p; p += d * Math.min(1, dt * (reduce ? 60 : 2.6)); dirty = true; if (Math.abs(d) < 1){ p = goal; goal = null; }
  } else if (!drag && Math.abs(vp) > 2){ p += vp * dt; vp *= Math.exp(-dt * 2.6); dirty = true; }
  if (!drag && Math.abs(band) > .3){ band *= Math.exp(-dt * 9); dirty = true; } else if (!drag) band = 0;
  const q = clamp(p, 0, T - V); if (q !== p){ p = q; if (!auto) vp = 0; }
  if (p !== lastP){ if (Math.abs(p - lastP) > .5) dirn = p > lastP ? 1 : -1; if (hintP !== null && Math.abs(p - hintP) > 200 && !tween){ hintP = null; hint(false); } lastP = p; }
  if (dirty || (!reduce && document.visibilityState === 'visible')){ dirty = false; draw(dt); marks(); }
}
function marks(){
  const c = T - V - p + V / 2 - OX; let best = '', bd_ = 1e9;
  for (const m of D.parts){ const d = Math.abs(c - m.at); if (d < bd_){ bd_ = d; best = m.id; } }
  if (best === mark) return; mark = best;
  document.querySelectorAll('#marks button').forEach(b => b.setAttribute('aria-current', String(b.dataset.go === best)));
}
function opened(){
  $('tag').hidden = true;
  if (AUTO) return void setTimeout(() => { if (!moved) setAuto(true); }, 1600);
  if (moved) return;
  hint(true); hintP = p;
  // 窄屏展开只看得见题签：自己缓缓推到露出半屏青山
  if (HEAD > V * .8 && p < 2){ const to = clamp(HEAD + GE - V * .24, 0, T - V); if (reduce){ p = to; hintP = p; } else setTimeout(() => { if (!moved && !auto){ glide(to, 3000); } }, 500); }
}
let moved = false;
const touchIt = () => { moved = true; if (auto) setAuto(false); goal = null; tween = null; if (hintP !== null) hintP = p; };
const finish = () => { open = 1; $('tag').hidden = true; $('tag').style.opacity = 0; opened(); };
const toPart = (id) => { const m = D.parts.find(x => x.id === id); if (m) goal = clamp(T - V / 2 - (OX + m.at), 0, T - V); };

/* ---------- 拖、滚、键 ---------- */
let drag = null, tipT = 0;
stage.addEventListener('pointerdown', (e) => {
  if (e.button || e.target.closest('#bar')) return;
  if (open < 1){ finish(); return; }
  const wasAuto = auto; touchIt(); vp = 0;
  drag = { x: e.clientX, y: e.clientY, ax: '', touch: e.pointerType === 'touch', x0: e.clientX, y0: e.clientY, t: performance.now(), v: 0, d: 0, id: e.pointerId, wasAuto, el: e.target.closest('a') };
});
addEventListener('pointermove', (e) => {
  if (!drag){ hover(e); return; }
  if (e.pointerId !== drag.id) return;
  const n = performance.now(), mx = Math.abs(e.clientX - drag.x0), my = Math.abs(e.clientY - drag.y0);
  drag.d = Math.max(drag.d, mx, drag.touch ? my : 0);
  if (drag.d > 6 && !drag.ax) drag.ax = drag.touch && my > mx * 1.2 ? 'y' : 'x';      // 手指上下划也是展卷：往上划往前看
  const dx = drag.ax === 'y' ? drag.y - e.clientY : e.clientX - drag.x;
  if (drag.d > 6 && !stage.classList.contains('drag')){ stage.classList.add('drag'); try { stage.setPointerCapture(drag.id); } catch (x){} $('tip').hidden = true; hov = null; }
  // 拉过头：越拉越紧，松手弹回
  if (band || p + dx / k < 0 || p + dx / k > T - V){ band += dx / k * .42 * Math.max(0, 1 - Math.abs(band) / (V * .3)); if ((band > 0) !== (p > V)){ p += band; band = 0; } }
  else p += dx / k;
  const v = dx / k / Math.max(1, n - drag.t) * 1000; drag.v += (v - drag.v) * .35; drag.x = e.clientX; drag.y = e.clientY; drag.t = n; dirty = true;
});
const up = (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; stage.classList.remove('drag'); stage.dataset.no = d.d > 6 ? '1' : '';
  if (d.d <= 6 && e.type === 'pointerup'){ 
    const m = !d.wasAuto && !d.el && hit(e.clientX, e.clientY), tip = $('tip');
    if (!m){ tip.hidden = true; hov = null; return; }
    if (e.pointerType === 'touch' && hov !== m){       // 手指点：先出小签，再点一下进去
      hov = m; tip.hidden = false; tip.textContent = '再点一下，进' + m.name; clearTimeout(tipT); tipT = setTimeout(() => { tip.hidden = true; hov = null; }, 2600);
      tip.style.transform = `translate(${clamp(e.clientX - 80, 10, VW - 190)}px,${clamp(e.clientY - 60, 10, VH - 50)}px)`;
    } else enter(m.go);
    return;
  }
  if (performance.now() - d.t < 90 && !reduce) vp = clamp(d.v, -7000, 7000);
};
addEventListener('pointerup', up); addEventListener('pointercancel', up);
// 拖完松手带出来的那下 click 不算；键盘回车、读屏软件点的 click（detail 为 0）照常进去
stage.addEventListener('click', (e) => { const a = e.target.closest('a.poem'); if (!a) return; e.preventDefault(); if (stage.dataset.no && e.detail) return; enter(a.getAttribute('href')); }, true);
stage.addEventListener('dragstart', (e) => e.preventDefault());
stage.addEventListener('wheel', (e) => { e.preventDefault(); if (open < 1){ finish(); return; } touchIt(); const u = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? VW : 1, d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? -e.deltaX : e.deltaY) * u; if (reduce) p += d / k; else vp = clamp(vp + d * 5.2, -6500, 6500); dirty = true; }, { passive: false });
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const w = V * .34, key = e.key;
  if (open < 1 && /^(Arrow|Page|Home|End| |Enter|Escape)/.test(key)){ if (!e.target.closest?.('button,a')){ e.preventDefault(); finish(); } return; }
  if (key === 'Escape'){ setAuto(false); return; }
  const onBtn = e.target.closest?.('button,a');
  if ((key === ' ' || key === 'Enter') && onBtn) return;
  const step = { ArrowLeft: w, ArrowRight: -w, ArrowDown: w, ArrowUp: -w, PageDown: V * .85, PageUp: -V * .85 }[key];
  if (step !== undefined){ e.preventDefault(); const base = goal ?? p; touchIt(); vp = 0; goal = clamp(base + step, 0, T - V); }
  else if (key === 'Home'){ touchIt(); goal = 0; } else if (key === 'End'){ touchIt(); goal = T - V; }
  else if (key === ' '){ e.preventDefault(); moved = true; setAuto(!auto); }
});
$('play').addEventListener('click', () => { if (open < 1) finish(); moved = true; setAuto(!auto); });
$('marks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b){ if (open < 1) finish(); touchIt(); toPart(b.dataset.go); } });
let idle = 0; addEventListener('pointermove', () => { $('bar').classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => $('bar').classList.add('idle'), 2600); });
if (AUTO) $('bar').classList.add('idle');

/* ---------- 点景物进场景 ---------- */
function hit(x, y){
  if (x < L || x > R || y < top_ + bd || y > top_ + ph - bd) return null;
  const u = (x - L) / k + T - V - p - OX, v = (y - top_ - bd) / k;
  return v > 260 && D.parts.find(m => u > m.x0 && u < m.x1) || null;
}
let hov = null;
function hover(e){
  if (e.pointerType === 'touch' || open < 1) return;
  const m = e.target.closest?.('#bar') ? null : hit(e.clientX, e.clientY), tip = $('tip');
  if (m !== hov){ hov = m; stage.classList.toggle('hot', !!m); tip.hidden = !m; if (m) tip.textContent = '进入' + m.name; }
  if (m) tip.style.transform = `translate(${Math.min(e.clientX + 16, VW - 150)}px,${Math.min(e.clientY + 20, VH - 46)}px)`;
}
let veilT = 0;
function enter(url){
  try { history.replaceState(null, '', location.pathname.split('/').pop() + location.search + '#p=' + Math.round(p + V / 2)); } catch (x){}      // 回来时还在这儿
  if (reduce){ location.href = url; return; } $('veil').style.opacity = 1; setTimeout(() => { location.href = url; }, 520);
  // 跳转被取消（点了停止、按了 Esc）就不会有 pageshow：过一会儿还在这页就把幕布揭开。真跳走了这个定时器不会再跑
  clearTimeout(veilT); veilT = setTimeout(() => { $('veil').style.opacity = 0; }, 5000);
}
addEventListener('pageshow', () => { clearTimeout(veilT); $('veil').style.opacity = 0; });
// 显卡进程重启、上下文丢了又恢复：画布被清空，整张重画（绢、绫这些小贴图在内存里，不受影响）
cv.addEventListener('contextrestored', () => { makeTiles(); dirty = true; });

/* ---------- 开始 ---------- */
layout(); place();
addEventListener('resize', () => { const c = p + V / 2; layout(); p = clamp(c - V / 2, 0, T - V); place(); });
document.fonts?.ready.then(() => { place(); dirty = true; });
const start = location.hash.slice(1), back = /^p=(\d+)/.exec(start);
if (back){ p = clamp(+back[1] - V / 2, 0, T - V); open = 1; moved = true; $('tag').hidden = true; }
else if (D.parts.some(m => m.id === start)){ toPart(start); p = goal; goal = null; open = 1; moved = true; $('tag').hidden = true; }
else if (reduce) opened();
// 给截图和录屏用：跳到某处、读当前位置
window.__scroll = { get p(){ return p; }, set p(v){ p = v; vp = 0; tween = null; moved = true; goal = null; dirty = true; }, max: () => T - V, ready: () => open >= 1 && !busy && tiles.every(t => !t.seen || t.in >= 1), get band(){ return band; }, auto: setAuto };
draw(0); requestAnimationFrame(frame);
