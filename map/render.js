// 漫画地图的绘制：纸色底、墨线轮廓、平涂色块。只用 Canvas 2D（不依赖 WebGL）
// 世界坐标是米：+x 朝东、+z 朝南（和场景约定一致），原点是数据里的 origin（见 map/data.mjs）
// 视图 view = { cx, cz, s, w, h, dpr }：屏幕中心对着世界 (cx, cz)，s 是每米多少 CSS 像素
// 这个文件既给浏览器用，也能在 node 里配一个记录用的 ctx 做不渲染的检查，所以不碰 DOM

export const PAL = {
  paper: '#fbf5e6', outside: '#efe4cc', ink: '#2b211d', muted: '#6f5f52', gold: '#f0b429', goldSoft: '#fde7b0',
  resid: '#f5ead3', inst: '#f3ebd8', constr: '#ebe2ce', parking: '#e6dfd1', plaza: '#f2e7cf', sport: '#e3ecd6',
  grass: '#cfe6a7', park: '#c3e09b', forest: '#a9d088', forestDot: '#8bbd69', pitch: '#9fd37f', track: '#dc7a52',
  water: '#bfe3f3', waterLine: '#6ba7c9', waterInk: '#2f6d91', road: '#ffffff', major: '#fff6dc',
  bld: ['#e9dfcc', '#f7da99', '#f1cfba', '#cfe1ea', '#ddd2c2'],
};
// 道路等级（data.mjs 的 ROAD）→ 真实宽度（米）和最细的屏幕宽度（像素）
const ROAD_W = [2.4, 2.2, 3, 4.5, 6.5, 8, 10, 13, 16, 24];
const ROAD_MIN = [0.7, 0.7, 0.9, 1.2, 1.7, 2.2, 2.6, 3.0, 3.6, 4.4];
const AREA_ORDER = ['resid', 'inst', 'constr', 'parking', 'plaza', 'sport', 'grass', 'park', 'forest', 'pitchBig', 'track', 'pitch'];

/* ---------- 解码 ---------- */
function decRing(e, q){
  const a = new Float32Array(e.length); let x = 0, z = 0;
  for (let i = 0; i < e.length; i += 2){ x += e[i]; z += e[i + 1]; a[i] = x * q; a[i + 1] = z * q; }
  return a;
}
function bboxOf(rings){
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i += 2){ const x = r[i], z = r[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  return [x0, z0, x1, z1];
}
function ringArea(r){ let s = 0; const n = r.length; for (let i = 0; i < n; i += 2){ const j = (i + 2) % n; s += r[i] * r[j + 1] - r[j] * r[i + 1]; } return s / 2; }
export function pointInRings(x, z, rings){
  let c = false;
  for (const r of rings) for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2){
    const ax = r[i], az = r[i + 1], bx = r[j], bz = r[j + 1];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
  }
  return c;
}

// 楼高：OSM 写了就用，没写按类型和面积估（只用来定偏移阴影的长短）
function guessHeight(h, cls, area){
  if (h > 0) return h;
  if (area < 120) return 4;
  if (cls === 2) return area > 900 ? 20 : 16;
  if (cls === 1) return area > 5000 ? 26 : 20;
  if (cls === 3) return 12;
  return area > 3000 ? 22 : area > 600 ? 15 : 9;
}

export function createMapRenderer(D, opts = {}){
  const P2D = opts.Path2D || globalThis.Path2D;
  const q = D.q, names = D.names;
  const campus = (D.campus || []).map(e => decRing(e, q));
  const campusBox = campus.length ? bboxOf(campus) : null;
  let campusPath = null;
  const inCampus = (x, z) => !campus.length || pointInRings(x, z, campus);

  const path = (rings, close = true) => { const p = new P2D(); for (const r of rings) addRing(p, r, close); return p; };
  function addRing(p, r, close){
    p.moveTo(r[0], r[1]);
    for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]);
    if (close) p.closePath();
  }

  // 面：按类别拼成一条路径（外环、内环方向在 data.mjs 里统一过，nonzero 填充就能留出天井和湖心岛）
  const areaRings = {}, areaBox = {}, outerRings = { track: [] };
  for (const [cls0, rs, a] of D.areas){
    const cls = cls0 === 'pitch' && a > 20000 ? 'pitchBig' : cls0;
    const rr = rs.map(e => decRing(e, q));
    (areaRings[cls] ||= []).push(...rr);
    if (cls === 'track') outerRings.track.push(...rr.filter(r => ringArea(r) > 0));
  }
  const areaPath = {};
  for (const k in areaRings){ areaPath[k] = path(areaRings[k]); areaBox[k] = bboxOf(areaRings[k]); }
  const trackOuter = path(outerRings.track);

  const waterPolys = [], waterLines = [];
  for (const [rs, , line] of D.water){ const rr = rs.map(e => decRing(e, q)); (line ? waterLines : waterPolys).push(...rr); }
  const waterPath = path(waterPolys), riverPath = path(waterLines, false), waterBox = waterPolys.length ? bboxOf(waterPolys) : null;

  // 路：每个等级一条路径；顺便收集路名的候选位置（足够长的直线段的中点和方向）
  const roadPath = ROAD_W.map(() => new P2D());
  const roadLabels = new Map();
  for (const [cls, e, ni] of D.roads){
    const r = decRing(e, q); addRing(roadPath[cls], r, false);
    if (ni < 0 || cls < 4) continue;
    const list = roadLabels.get(ni) || []; roadLabels.set(ni, list);
    for (let i = 0; i + 3 < r.length; i += 2){
      const dx = r[i + 2] - r[i], dz = r[i + 3] - r[i + 1], L = Math.hypot(dx, dz);
      if (L > 40) list.push({ x: (r[i] + r[i + 2]) / 2, z: (r[i + 1] + r[i + 3]) / 2, len: L, ang: Math.atan2(dz, dx), cls });
    }
  }
  const railPath = path(D.rails.map(e => decRing(e, q)), false);
  const wallPath = path(D.walls.map(e => decRing(e, q)), false);
  const treeRows = D.trees.map(e => decRing(e, q));

  // 楼：偏移阴影按高度分 5 档，填色按类别，墨线一条路径
  const H_BUCKET = [6, 11, 18, 30, 60];
  const shadowPath = H_BUCKET.map(() => new P2D()), bldFill = PAL.bld.map(() => new P2D()), bldLine = new P2D();
  const blds = [];
  for (const [rs, h, cls, ni] of D.blds){
    const rr = rs.map(e => decRing(e, q));
    const area = rr.reduce((s, r) => s + ringArea(r), 0);
    const hh = guessHeight(h, cls, area);
    const b = hh <= 8 ? 0 : hh <= 14 ? 1 : hh <= 22 ? 2 : hh <= 40 ? 3 : 4;
    for (const r of rr){ addRing(shadowPath[b], r, true); addRing(bldFill[cls] || bldFill[0], r, true); addRing(bldLine, r, true); }
    blds.push({ rings: rr, box: bboxOf(rr), name: ni >= 0 ? names[ni] : '', h: hh });
  }

  // 地名
  const labels = D.labels.map(([ni, x, z, kind, minZ, prio, maxZ]) => {
    const inside = inCampus(x, z);
    return { text: names[ni], x, z, kind, minZ: minZ / 1000, maxZ: maxZ ? maxZ / 1000 : Infinity, prio: inside ? prio : prio - 25, inside };
  });
  for (const [ni, list] of roadLabels){
    if (!list.length) continue;
    list.sort((a, b) => b.len - a.len);
    const top = list.slice(0, 6), inside = inCampus(top[0].x, top[0].z);
    labels.push({ text: names[ni], kind: 'road', cands: top, minZ: 0, maxZ: Infinity, prio: (top[0].cls >= 6 ? 62 : 44) - (inside ? 0 : 25), inside, x: top[0].x, z: top[0].z });
  }
  labels.sort((a, b) => b.prio - a.prio);

  /* ---------- 文字 ---------- */
  const FONT_BODY = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif';
  const FONT_DISPLAY = '"ZCOOL KuaiLe",' + FONT_BODY;
  const LABEL_STYLE = {
    district: { font: `400 23px ${FONT_DISPLAY}`, size: 23, color: PAL.ink, halo: 5 },
    landmark: { font: `700 14px ${FONT_BODY}`, size: 14, color: PAL.ink, halo: 3.5 },
    water: { font: `700 13px ${FONT_BODY}`, size: 13, color: PAL.waterInk, halo: 3 },
    green: { font: `700 13px ${FONT_BODY}`, size: 13, color: '#3f6a2a', halo: 3 },
    bld: { font: `500 12px ${FONT_BODY}`, size: 12, color: PAL.ink, halo: 3 },
    area: { font: `500 13px ${FONT_BODY}`, size: 13, color: PAL.muted, halo: 3 },
    inst: { font: `500 12px ${FONT_BODY}`, size: 12, color: PAL.muted, halo: 3 },
    road: { font: `500 12px ${FONT_BODY}`, size: 12, color: '#5b4b40', halo: 3.2 },
  };
  let measureCache = new Map();
  const styleOf = (l) => l.prio >= 88 && l.kind !== 'district' ? LABEL_STYLE.landmark : LABEL_STYLE[l.kind] || LABEL_STYLE.bld;
  function measure(ctx, text, st){
    const k = st.font + '|' + text;
    let w = measureCache.get(k);
    if (w === undefined){ ctx.font = st.font; w = ctx.measureText(text).width; measureCache.set(k, w); }
    return w;
  }
  const overlaps = (a, list) => { for (const b of list) if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) return true; return false; };

  /* ---------- 画 ---------- */
  function draw(ctx, v, o = {}){
    const { cx, cz, s, w, h } = v, dpr = v.dpr || 1;
    const px = 1 / s;   // 一个 CSS 像素合多少米
    const wx0 = cx - w / 2 * px, wx1 = cx + w / 2 * px, wz0 = cz - h / 2 * px, wz1 = cz + h / 2 * px;
    const world = () => ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (w / 2 - cx * s), dpr * (h / 2 - cz * s));
    const screen = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    screen(); ctx.fillStyle = PAL.outside; ctx.fillRect(0, 0, w, h);
    world();

    // 校园底色：比外面亮一些的纸色，带一道偏移阴影
    campusPath ||= path(campus);
    ctx.save(); ctx.translate(4 * px, 5 * px); ctx.fillStyle = 'rgba(43,33,29,0.10)'; ctx.fill(campusPath); ctx.restore();
    ctx.fillStyle = PAL.paper; ctx.fill(campusPath);

    // 面
    for (const k of AREA_ORDER){
      const p = areaPath[k]; if (!p) continue;
      ctx.fillStyle = PAL[k === 'pitchBig' ? 'sport' : k]; ctx.fill(p);
      if (k === 'forest' && s > 0.45) treeDots(ctx, p, areaBox[k], s, wx0, wz0, wx1, wz1);
      if ((k === 'pitch' || k === 'pitchBig') && s > 0.7) insetLine(ctx, p, PAL[k === 'pitchBig' ? 'sport' : k], '#ffffff', [1.6], 0.9 * px);
      if (k === 'track' && s > 0.35){
        ctx.save(); ctx.clip(p);
        const lanes = s > 1.6 ? [1.22, 2.44, 3.66, 4.88, 6.1, 7.32] : [3.66];
        for (let i = lanes.length - 1; i >= 0; i--){
          ctx.lineWidth = 2 * lanes[i] + 0.9 * px; ctx.strokeStyle = '#fbefe6'; ctx.stroke(trackOuter);
          ctx.lineWidth = 2 * lanes[i] - 0.9 * px; ctx.strokeStyle = PAL.track; ctx.stroke(trackOuter);
        }
        ctx.restore();
      }
      if (k !== 'resid' && k !== 'inst' && k !== 'constr' && s > 0.3){
        ctx.lineWidth = (k === 'track' || k.startsWith('pitch') ? 1 : 0.8) * px; ctx.strokeStyle = 'rgba(43,33,29,0.55)'; ctx.stroke(p);
      }
    }
    // 水：浅蓝平涂、墨线岸、几道波纹
    ctx.fillStyle = PAL.water; ctx.fill(waterPath);
    ctx.lineWidth = Math.max(5, 2 * px); ctx.strokeStyle = PAL.water; ctx.stroke(riverPath);
    if (waterBox && s > 0.28) waves(ctx, waterPath, waterBox, s, wx0, wz0, wx1, wz1);
    ctx.lineWidth = 1.2 * px; ctx.strokeStyle = PAL.ink; ctx.stroke(waterPath);

    // 路：先描所有墨线边，再填白色路面；等级高的后画，盖在路口上面
    const showSmall = s > 0.2;
    const rw = ROAD_W.map((m, i) => Math.max(m, ROAD_MIN[i] * px));
    const edge = Math.max(0.9, Math.min(1.6, s * 0.6)) * px;
    for (let i = 0; i < rw.length; i++){
      if (i <= 1 && !showSmall) continue;
      if (i <= 1 && s < 0.9) continue;   // 远看小路只画一条细线，不描边
      ctx.lineWidth = rw[i] + 2 * edge; ctx.strokeStyle = PAL.ink; ctx.stroke(roadPath[i]);
    }
    for (let i = 0; i < rw.length; i++){
      if (i <= 1 && !showSmall) continue;
      if (i <= 1 && s < 0.9){ ctx.lineWidth = Math.max(1.1 * px, rw[i]); ctx.strokeStyle = 'rgba(111,95,82,0.75)'; ctx.stroke(roadPath[i]); continue; }
      ctx.lineWidth = rw[i]; ctx.strokeStyle = i >= 8 ? PAL.major : PAL.road; ctx.stroke(roadPath[i]);
      if (i === 0 && s > 2){ ctx.setLineDash([0.35, 0.45]); ctx.lineWidth = rw[i]; ctx.lineCap = 'butt'; ctx.strokeStyle = 'rgba(43,33,29,0.45)'; ctx.stroke(roadPath[0]); ctx.setLineDash([]); ctx.lineCap = 'round'; }
    }
    // 有轨电车：墨线加枕木
    ctx.lineWidth = 1.3 * px; ctx.strokeStyle = PAL.ink; ctx.stroke(railPath);
    if (s > 0.5){ ctx.setLineDash([1.2 * px, 5 * px]); ctx.lineWidth = 5 * px; ctx.lineCap = 'butt'; ctx.stroke(railPath); ctx.setLineDash([]); ctx.lineCap = 'round'; }
    // 围墙、行道树
    if (s > 0.8){ ctx.lineWidth = 1 * px; ctx.strokeStyle = 'rgba(43,33,29,0.6)'; ctx.stroke(wallPath); }
    if (s > 0.7) for (const r of treeRows){
      ctx.fillStyle = PAL.forestDot; ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.8 * px;
      const rad = Math.max(1.6, 3 * px);
      for (let i = 0; i + 3 < r.length; i += 2){
        const dx = r[i + 2] - r[i], dz = r[i + 3] - r[i + 1], L = Math.hypot(dx, dz), n = Math.max(1, Math.round(L / 6));
        for (let k = 0; k < n; k++){ const t = k / n, x = r[i] + dx * t, z = r[i + 1] + dz * t; if (x < wx0 || x > wx1 || z < wz0 || z > wz1) continue; ctx.beginPath(); ctx.arc(x, z, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      }
    }

    // 校区边界：金色宽带上一条墨色虚线
    ctx.lineWidth = 7 * px; ctx.strokeStyle = 'rgba(240,180,41,0.45)'; ctx.stroke(campusPath);
    ctx.setLineDash([9 * px, 5 * px]); ctx.lineWidth = 2.2 * px; ctx.strokeStyle = PAL.ink; ctx.stroke(campusPath); ctx.setLineDash([]);

    // 楼：墨色偏移阴影（越高偏得越多，像斜着看的俯视图）→ 平涂 → 墨线
    for (let b = 0; b < H_BUCKET.length; b++){
      const off = Math.min(12, Math.max(b === 0 ? 0.8 : 1.2, H_BUCKET[b] * 0.16 * s)) * px;
      ctx.save(); ctx.translate(off * 0.75, off); ctx.fillStyle = PAL.ink; ctx.fill(shadowPath[b]); ctx.restore();
    }
    for (let c = 0; c < bldFill.length; c++){ ctx.fillStyle = PAL.bld[c]; ctx.fill(bldFill[c]); }
    ctx.lineWidth = (s < 0.5 ? 0.7 : 1.1) * px; ctx.strokeStyle = PAL.ink; ctx.stroke(bldLine);

    // 校外蒙一层纸色，让校园跳出来
    if (campus.length && o.fade !== false){
      const m = new P2D(); m.moveTo(wx0 - 10, wz0 - 10); m.lineTo(wx1 + 10, wz0 - 10); m.lineTo(wx1 + 10, wz1 + 10); m.lineTo(wx0 - 10, wz1 + 10); m.closePath();
      for (const r of campus) addRing(m, r, true);
      ctx.fillStyle = 'rgba(239,228,204,0.5)'; ctx.fill(m, 'evenodd');
    }

    if (o.beforeLabels){ o.beforeLabels(ctx, world, screen); world(); }
    screen();
    if (o.labels !== false) drawLabels(ctx, v, o.avoid || []);
  }

  // 林地里一簇簇小树冠
  function treeDots(ctx, p, box, s, wx0, wz0, wx1, wz1){
    const step = 16 / s, x0 = Math.max(box[0], wx0), x1 = Math.min(box[2], wx1), z0 = Math.max(box[1], wz0), z1 = Math.min(box[3], wz1);
    if (x0 >= x1 || z0 >= z1 || (x1 - x0) / step * (z1 - z0) / step > 6000) return;
    ctx.save(); ctx.clip(p);
    ctx.fillStyle = PAL.forestDot; ctx.strokeStyle = 'rgba(43,33,29,0.35)'; ctx.lineWidth = 0.8 / s;
    const r = Math.min(4.5 / s, 6);
    for (let gz = Math.floor(z0 / step); gz * step < z1; gz++) for (let gx = Math.floor(x0 / step); gx * step < x1; gx++){
      const j = hash(gx, gz), x = (gx + (gz & 1) * 0.5 + (j - 0.5) * 0.5) * step, z = (gz + (hash(gz, gx) - 0.5) * 0.4) * step;
      ctx.beginPath(); ctx.arc(x, z, r, Math.PI * 0.95, Math.PI * 2.05); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }
  // 水面波纹：错开的一排排小弧
  function waves(ctx, p, box, s, wx0, wz0, wx1, wz1){
    const sx = 30 / s, sz = 14 / s, x0 = Math.max(box[0], wx0), x1 = Math.min(box[2], wx1), z0 = Math.max(box[1], wz0), z1 = Math.min(box[3], wz1);
    if (x0 >= x1 || z0 >= z1 || (x1 - x0) / sx * (z1 - z0) / sz > 8000) return;
    ctx.save(); ctx.clip(p);
    ctx.strokeStyle = PAL.waterLine; ctx.lineWidth = 1.1 / s;
    const a = 4 / s, d = 1.6 / s;
    ctx.beginPath();
    for (let gz = Math.floor(z0 / sz); gz * sz < z1; gz++) for (let gx = Math.floor(x0 / sx); gx * sx < x1; gx++){
      if (hash(gx, gz) < 0.45) continue;
      const x = (gx + (gz & 1) * 0.5) * sx, z = gz * sz;
      ctx.moveTo(x - 2 * a, z); ctx.quadraticCurveTo(x - a, z + d, x, z); ctx.quadraticCurveTo(x + a, z + d, x + 2 * a, z);
    }
    ctx.stroke(); ctx.restore();
  }
  // 沿多边形内侧画一圈细线（球场的白线）：先描宽的白线，再用底色描窄一点的盖回去，裁在多边形里
  function insetLine(ctx, p, base, line, ds, lw){
    ctx.save(); ctx.clip(p);
    for (const d of ds){ ctx.lineWidth = 2 * d + lw; ctx.strokeStyle = line; ctx.stroke(p); ctx.lineWidth = 2 * d - lw; ctx.strokeStyle = base; ctx.stroke(p); }
    ctx.restore();
  }

  function drawLabels(ctx, v, avoid){
    const { cx, cz, s, w, h } = v;
    const placed = avoid.slice();
    const toS = (x, z) => [(x - cx) * s + w / 2, (z - cz) * s + h / 2];
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const usedRoad = [];
    for (const l of labels){
      if (s < l.minZ || s > l.maxZ) continue;
      const st = styleOf(l);
      if (l.kind === 'road'){
        const tw = measure(ctx, l.text, st);
        for (const c of l.cands){
          if (c.len * s < tw + 30) break;
          const [X, Y] = toS(c.x, c.z);
          if (X < -50 || X > w + 50 || Y < -20 || Y > h + 20) continue;
          if (usedRoad.some(u => u.t === l.text && Math.hypot(u.X - X, u.Y - Y) < 360)) continue;
          let ang = c.ang; if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
          const hw = Math.abs(Math.cos(ang)) * tw / 2 + Math.abs(Math.sin(ang)) * st.size / 2 + 2, hh = Math.abs(Math.sin(ang)) * tw / 2 + Math.abs(Math.cos(ang)) * st.size / 2 + 2;
          const r = [X - hw, Y - hh, X + hw, Y + hh];
          if (overlaps(r, placed)) continue;
          placed.push(r); usedRoad.push({ t: l.text, X, Y });
          ctx.save(); ctx.translate(X, Y); ctx.rotate(ang);
          ctx.font = st.font; ctx.lineWidth = st.halo; ctx.strokeStyle = PAL.paper; ctx.strokeText(l.text, 0, 0);
          ctx.fillStyle = l.inside ? st.color : PAL.muted; ctx.fillText(l.text, 0, 0);
          ctx.restore();
        }
        continue;
      }
      const [X, Y] = toS(l.x, l.z);
      if (X < -120 || X > w + 120 || Y < -30 || Y > h + 30) continue;
      const lines = l.text.split(/\s+/).slice(0, 2);
      const tw = Math.max(...lines.map(t => measure(ctx, t, st)));
      const lh = st.size * 1.15, th = lh * lines.length;
      const r = [X - tw / 2 - 2, Y - th / 2 - 1, X + tw / 2 + 2, Y + th / 2 + 1];
      if (r[2] < 0 || r[0] > w || r[3] < 0 || r[1] > h) continue;
      if (overlaps(r, placed)) continue;
      placed.push(r);
      ctx.font = st.font;
      lines.forEach((t, i) => {
        const y = Y - th / 2 + lh * (i + 0.5);
        ctx.lineWidth = st.halo; ctx.strokeStyle = PAL.paper; ctx.strokeText(t, X, y);
        ctx.fillStyle = l.inside ? st.color : PAL.muted; ctx.fillText(t, X, y);
      });
    }
  }

  return {
    campus, campusBox, blds, labels, draw, inCampus,
    box: D.box, origin: D.origin,
    fontsChanged(){ measureCache = new Map(); },
    // 某点落在哪栋楼里（编辑模式提示用）
    buildingAt(x, z){ for (const b of blds){ const [x0, z0, x1, z1] = b.box; if (x < x0 || x > x1 || z < z0 || z > z1) continue; if (pointInRings(x, z, b.rings)) return b; } return null; },
  };
}

function hash(i, j){ let a = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + 1013) | 0; a = Math.imul(a ^ (a >>> 13), 1274126177); return ((a ^ (a >>> 16)) >>> 0) / 4294967296; }
