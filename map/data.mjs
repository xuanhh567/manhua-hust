// 地图数据精简：把 map/osm/hust.geojson（OpenStreetMap，© OpenStreetMap contributors，ODbL）
// 换成主页地图内嵌用的紧凑数据
//   - 坐标：用 engine/geo.js 的 makeGeo 换成以 ORIGIN 为原点的米（+x 朝东、+z 朝南，和场景约定一致），
//     再按 Q 米量化成整数，每个环存成 [x0, z0, dx1, dz1, …] 的差分整数数组
//   - 道路按 Douglas–Peucker 简化（容差 ROAD_TOL 米），楼只去掉几乎共线的点，轮廓保持原样
//   - 只留画图要用的分类、高度和名字，其他 tags 全部去掉
//   - 外环逆时针、内环（天井、湖心岛）顺时针统一好方向，前端可以把同一类多边形拼成一条路径用 nonzero 填充
import { readFileSync } from 'node:fs';
import { makeGeo } from '../engine/geo.js';

// 投影原点：主校区边界框的中心附近。只影响数据里的数值，不影响位置
export const ORIGIN = { lat: 30.5202, lon: 114.4135 };
const Q = 0.1;            // 量化步长（米）：0.1 米，比 OSM 本身的精度还细
const ROAD_TOL = 0.25;    // 道路简化容差（米）
const AREA_TOL = 0.4;     // 大块绿地、居住区等简化容差（米）
const WATER_TOL = 0.25;
const BLD_TOL = 0.04;     // 楼：只去掉几乎在一条直线上的点

// 远看也要显示的主要地标（名字要和 OSM 里的一致）
const LANDMARKS = ['主楼', '西十二楼', '东九教学楼', '南一楼', '主校区图书馆', '主校区图书馆新馆 逸夫图书馆', '青年园', '西操场', '中心操场', '东操场', '光谷体育馆', '喻家山', '喻家湖', '东九湖', '大学生活动中心', '校史馆', '东十七楼', '北区广场', '计算机与人工智能大楼', '新光电信息大楼'];
// 大区：按名字规则找出校内的一片楼或一块居住区，标在它们的中心（东区就是东一舍到东十三舍那片）
const DISTRICTS = [
  { name: '韵苑', area: /^韵苑$/ },
  { name: '紫菘', area: /^紫菘学生公寓$/ },
  { name: '西区', bld: /^西[一二三四五六七八九十]+舍$/ },
  { name: '东区', bld: /^东[一二三四五六七八九十]+舍$/ },
  { name: '东校区', bld: /^东校区/ },
];

const geo = makeGeo({ lat: ORIGIN.lat, lon: ORIGIN.lon, rot: 0 });
const proj = ([lo, la]) => { const p = geo.toLocal(la, lo); return [p.x, p.z]; };

/* ---------- 几何小工具（单位：米） ---------- */
function signedArea(r){ let s = 0; for (let i = 0, n = r.length; i < n; i++){ const a = r[i], b = r[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
function segDist(p, a, b){
  const dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}
function dp(pts, tol){
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length){
    const [i, j] = st.pop(); let m = -1, md = tol;
    for (let k = i + 1; k < j; k++){ const d = segDist(pts[k], pts[i], pts[j]); if (d > md){ md = d; m = k; } }
    if (m >= 0){ keep[m] = 1; st.push([i, m], [m, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}
// 闭合环：去掉首尾重复点后按 DP 简化（从离第一个点最远的点劈成两半，免得首点附近被削）
function simplifyRing(ring, tol){
  let r = ring.slice(); if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  if (r.length < 4) return r;
  let far = 0, fd = 0; for (let k = 1; k < r.length; k++){ const d = Math.hypot(r[k][0] - r[0][0], r[k][1] - r[0][1]); if (d > fd){ fd = d; far = k; } }
  const a = dp(r.slice(0, far + 1), tol), b = dp(r.slice(far).concat([r[0]]), tol);
  const out = a.concat(b.slice(1, -1));
  return out.length >= 3 ? out : r;
}
function pointInRing(x, z, r){
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++){
    const a = r[i], b = r[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
// 名字放在哪：多边形里离边最远的点（粗网格搜两轮，L 形、带天井的楼也能落在楼里面）
function labelPoint(rings){
  const outer = rings[0];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of outer){ x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const inside = (x, z) => { let c = false; for (const r of rings) if (pointInRing(x, z, r)) c = !c; return c; };
  const edge = (x, z) => { let m = Infinity; for (const r of rings) for (let i = 0; i < r.length; i++) m = Math.min(m, segDist([x, z], r[i], r[(i + 1) % r.length])); return m; };
  let best = null, bd = -1;
  const scan = (cx, cz, hw, hh, n) => {
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++){
      const x = cx - hw + 2 * hw * i / n, z = cz - hh + 2 * hh * j / n;
      if (!inside(x, z)) continue;
      const d = edge(x, z); if (d > bd){ bd = d; best = [x, z]; }
    }
  };
  scan((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2, 14);
  if (best){ const hw = (x1 - x0) / 14, hh = (z1 - z0) / 14; scan(best[0], best[1], hw, hh, 8); scan(best[0], best[1], hw / 4, hh / 4, 6); }
  return best || [(x0 + x1) / 2, (z0 + z1) / 2];
}

/* ---------- 编码 ---------- */
const qi = (v) => Math.round(v / Q);
function enc(pts){
  const out = []; let px = 0, pz = 0;
  for (const [x, z] of pts){ const ix = qi(x), iz = qi(z); if (out.length && ix === px && iz === pz) continue; out.push(ix - px, iz - pz); px = ix; pz = iz; }
  return out;
}
const r1 = (v) => Math.round(v * 10) / 10;

/* ---------- 分类 ---------- */
// 商业场所：带品牌标签、店铺、对外营业的餐饮和金融网点（校内食堂、餐厅保留名字）
const SHOPPY = new Set(['fast_food', 'cafe', 'bar', 'pub', 'bank', 'atm', 'fuel', 'pharmacy', 'car_wash', 'ice_cream', 'parcel_locker', 'vending_machine']);
function commercial(p){
  if (Object.keys(p).some(k => k.startsWith('brand'))) return true;
  if (p.shop && p.shop !== 'mall') return true;
  if (SHOPPY.has(p.amenity)) return true;
  if (p.amenity === 'restaurant' && !/食堂|餐厅|食府|食荟/.test(p.name || '')) return true;
  return false;
}
const GREEN = new Set(['grass', 'meadow', 'village_green', 'recreation_ground', 'flowerbed', 'farmland', 'orchard', 'cemetery', 'allotments', 'plant_nursery']);
const RESID = new Set(['residential', 'commercial', 'retail', 'industrial', 'education', 'railway', 'garages']);
function areaClass(p){
  if (p.natural === 'water' || p.water || p.waterway === 'riverbank') return 'water';
  if (p.leisure === 'track') return 'track';
  if (p.leisure === 'pitch') return 'pitch';
  if (['park', 'garden', 'playground'].includes(p.leisure)) return 'park';
  if (['stadium', 'sports_centre'].includes(p.leisure)) return 'sport';
  if (p.landuse === 'forest' || ['wood', 'scrub'].includes(p.natural)) return 'forest';
  if (GREEN.has(p.landuse) || ['grassland', 'heath'].includes(p.natural) || p.place === 'islet') return 'grass';
  if (p.landuse === 'construction') return 'constr';
  if (RESID.has(p.landuse) || p.place === 'neighbourhood' || p.place === 'village') return 'resid';
  if (p.amenity === 'parking') return 'parking';
  if (['school', 'college', 'university', 'hospital', 'kindergarten', 'research_institute'].includes(p.amenity)) return 'inst';
  if (p.highway === 'pedestrian' || p.highway === 'footway' || p.place === 'square') return 'plaza';
  if (p.natural === 'hill' || p.leisure === 'nature_reserve') return 'label';
  return null;
}
// 道路等级：数字越大越宽，前端按这个查宽度表
const ROAD = { trunk: 9, trunk_link: 8, primary: 8, primary_link: 7, secondary: 7, secondary_link: 6, tertiary: 6, tertiary_link: 5,
  unclassified: 5, residential: 4, living_street: 4, service: 3, pedestrian: 3, track: 2, cycleway: 1, footway: 1, path: 1, bridleway: 1, steps: 0 };
function bldHeight(p){
  for (const k of ['height', 'building:height']){ const v = parseFloat(p[k]); if (v > 0) return v; }
  const lv = parseFloat(p['building:levels']); if (lv > 0) return lv * 3.2;
  return 0;   // 不知道，前端按面积估
}
function bldClass(p){
  const b = p.building, a = p.amenity;
  if (['university', 'school', 'college', 'public', 'office', 'university;yes'].includes(b) || ['public_building', 'library', 'college', 'school', 'university', 'conference_centre', 'conference_center', 'research_institute'].includes(a)) return 1;   // 教学、公共
  if (['dormitory', 'residential', 'apartments', 'house'].includes(b)) return 2;   // 宿舍、住宅
  if (p.leisure || ['restaurant', 'hospital', 'marketplace', 'community_centre'].includes(a) || b === '食堂') return 3;   // 食堂、医院、体育馆
  if (['commercial', 'retail', 'hotel', 'train_station', 'industrial'].includes(b)) return 4;
  return 0;
}

export function buildMapData(src = 'map/osm/hust.geojson'){
  const fc = JSON.parse(readFileSync(src, 'utf8'));
  const names = [], nameIx = new Map();
  const N = (t) => { if (!t) return -1; if (!nameIx.has(t)) { nameIx.set(t, names.length); names.push(t); } return nameIx.get(t); };
  const out = { origin: ORIGIN, q: Q, attribution: fc.attribution || '© OpenStreetMap contributors, ODbL',
    campus: null, areas: [], water: [], roads: [], rails: [], walls: [], trees: [], blds: [], labels: [], names };
  const labelCands = [];
  const bldNamed = [];   // 给大区用
  const areaNamed = [];

  const polysOf = (g) => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  // 一个 OSM 多边形 → 投影、简化、统一方向后的环
  function rings(poly, tol){
    const rs = [];
    poly.forEach((ring, k) => {
      let r = simplifyRing(ring.map(proj), tol); if (r.length < 3) return;
      const a = signedArea(r);
      if ((k === 0) !== (a > 0)) r = r.reverse();   // 外环面积为正（屏幕上 z 朝下，看起来是顺时针），内环为负
      rs.push(r);
    });
    return rs;
  }
  const areaOf = (rs) => rs.reduce((s, r) => s + signedArea(r), 0);

  // 先找校区边界：同名地点优先取校内的那一处，大区也只算校内的楼
  const campusF = fc.features.find(f => f.properties?._campus === true);
  const campusRings = campusF ? polysOf(campusF.geometry).flatMap(poly => rings(poly, 0.3)) : [];
  if (campusRings.length) out.campus = campusRings.map(enc);
  const inCampus = (x, z) => { if (!campusRings.length) return true; let c = false; for (const r of campusRings) if (pointInRing(x, z, r)) c = !c; return c; };

  for (const f of fc.features){
    const g = f.geometry, p = f.properties || {};
    if (p._campus === true) continue;
    // 商业场所（连锁品牌、店铺、快餐、银行、ATM 等）不标名字：地图上不出现真实品牌
    const name = commercial(p) ? null : (p.name || p['name:zh'] || null);
    if (g.type === 'Point'){
      if (name && (p.place === 'locality')) labelCands.push({ name, x: proj(g.coordinates)[0], z: proj(g.coordinates)[1], kind: 'area', area: 300000 });
      continue;
    }
    if (g.type === 'LineString'){
      const line = g.coordinates.map(proj);
      if (p.highway && ROAD[p.highway] !== undefined){
        if (p.tunnel === 'yes' || p.tunnel === 'building_passage' || (+p.layer < 0 && p.tunnel)) continue;   // 隧道、楼里的通道不画
        if (/电梯/.test(name || '')) continue;   // 楼里的电梯连线
        const pts = dp(line, ROAD_TOL); if (pts.length < 2) continue;
        out.roads.push([ROAD[p.highway], enc(pts), N(name), p.bridge && p.bridge !== 'no' ? 1 : 0]);
      } else if (p.railway === 'tram' || p.railway === 'light_rail'){
        if (p.tunnel === 'yes') continue;
        out.rails.push(enc(dp(line, ROAD_TOL)));
      } else if (p.waterway){
        out.water.push([[enc(dp(line, WATER_TOL))], N(name), 1]);   // 1：线状河道
      } else if (p.barrier === 'wall' || p.barrier === 'fence'){
        out.walls.push(enc(dp(line, ROAD_TOL)));
      } else if (p.natural === 'tree_row'){
        out.trees.push(enc(dp(line, ROAD_TOL)));
      }
      continue;
    }
    // 面
    if (p.building){
      for (const poly of polysOf(g)){
        const rs = rings(poly, BLD_TOL); if (!rs.length) continue;
        const a = areaOf(rs); if (a < 4) continue;
        out.blds.push([rs.map(enc), r1(bldHeight(p)), bldClass(p), N(name)]);
        if (name){
          const [lx, lz] = labelPoint(rs);
          labelCands.push({ name, x: lx, z: lz, kind: 'bld', area: a });
          bldNamed.push({ name, x: lx, z: lz, area: a });
        }
      }
      continue;
    }
    const cls = areaClass(p);
    if (!cls) continue;
    const tol = cls === 'water' ? WATER_TOL : cls === 'pitch' || cls === 'track' ? 0.15 : AREA_TOL;
    for (const poly of polysOf(g)){
      const rs = rings(poly, tol); if (!rs.length) continue;
      const a = areaOf(rs);
      if (cls === 'water') out.water.push([rs.map(enc), N(name), 0]);
      else if (cls !== 'label') out.areas.push([cls, rs.map(enc), Math.round(a)]);
      if (name){
        const [lx, lz] = labelPoint(rs);
        const kind = cls === 'water' ? 'water' : ['pitch', 'track', 'sport', 'park', 'grass', 'forest'].includes(cls) ? 'green' : cls === 'label' ? 'area' : cls === 'inst' ? 'inst' : 'area';
        labelCands.push({ name, x: lx, z: lz, kind, area: a });
        areaNamed.push({ name, x: lx, z: lz, area: a });
      }
    }
  }
  // 同一类面按面积从大到小，小的盖在大的上面（操场里的足球场盖住整片运动场）
  out.areas.sort((a, b) => b[2] - a[2]);

  /* ---------- 地名：同名的只留面积最大的一处；算出显示所需的最小缩放 ---------- */
  // minZ：屏幕上每米多少像素时开始显示（×1000 存整数）；prio 越大越先放
  const best = new Map();
  for (const c of labelCands){
    c.inside = inCampus(c.x, c.z);
    const o = best.get(c.name);
    if (!o || (c.inside && !o.inside) || (c.inside === o.inside && c.area > o.area)) best.set(c.name, c);
  }
  const L = [];
  for (const c of best.values()){
    const s = Math.sqrt(Math.max(c.area, 1));
    let minZ, prio, maxZ = 0;
    const lm = LANDMARKS.includes(c.name);
    if (c.kind === 'bld'){ minZ = 34 / s; prio = 40 + Math.min(20, s / 5); }
    else if (c.kind === 'water'){ minZ = 36 / s; prio = 55 + Math.min(20, s / 20); }
    else if (c.kind === 'green'){ minZ = 44 / s; prio = 45 + Math.min(20, s / 15); }
    else if (c.kind === 'inst'){ minZ = 80 / s; prio = 30 + Math.min(15, s / 30); maxZ = 3; }
    else { minZ = 64 / s; prio = 35 + Math.min(15, s / 30); maxZ = 3; }
    if (lm && c.inside){ minZ = Math.min(minZ, 0.12); prio = 90 + Math.min(5, s / 50); }
    L.push([N(c.name), r1(c.x), r1(c.z), c.kind, Math.round(minZ * 1000), Math.round(prio), Math.round(maxZ * 1000)]);
  }
  for (const d of DISTRICTS){
    let pts = [];
    if (d.area) pts = areaNamed.filter(a => d.area.test(a.name)).sort((a, b) => b.area - a.area).slice(0, 1);
    else pts = bldNamed.filter(b => d.bld.test(b.name));
    pts = pts.filter(q => inCampus(q.x, q.z));
    if (!pts.length) continue;
    const W = pts.reduce((s, q) => s + q.area, 0);
    const x = pts.reduce((s, q) => s + q.x * q.area, 0) / W, z = pts.reduce((s, q) => s + q.z * q.area, 0) / W;
    L.push([N(d.name), r1(x), r1(z), 'district', 0, 100, 2500]);
  }
  out.labels = L.sort((a, b) => b[5] - a[5]);

  /* ---------- 范围 ---------- */
  const box = (rs) => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const e of rs){ let x = 0, z = 0; for (let i = 0; i < e.length; i += 2){ x += e[i]; z += e[i + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } } return [x0 * Q, z0 * Q, x1 * Q, z1 * Q].map(r1); };
  out.campusBox = out.campus ? box(out.campus) : null;
  const [lo0, la0, lo1, la1] = fc.bbox || [114.391, 30.505, 114.436, 30.535];
  const a = geo.toLocal(la1, lo0), b = geo.toLocal(la0, lo1);
  out.box = [r1(a.x), r1(a.z), r1(b.x), r1(b.z)];
  return out;
}
