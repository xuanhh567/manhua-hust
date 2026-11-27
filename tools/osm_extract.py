#!/usr/bin/env python3
"""从 map/osm/hust.geojson 裁出某个地点周围的真实楼、路、水面、绿地，换算成场景局部坐标（米）。

坐标约定和 engine/geo.js 一致：原点在 (lat, lon)；未旋转时 +x 朝东、-z 朝北；
rot 是场景 -z 轴相对正北的顺时针角（度）。

用法：
  python3 tools/osm_extract.py --lat 30.5135 --lon 114.4105 --rot 0 --radius 160 \
      --out scenes/<id>/osm.json --png <预览图.png>
输出的 osm.json 可以在场景里直接 import（esbuild 会内联 JSON），用真实轮廓摆楼、铺路。
预览图是俯视图：楼灰、路白、水蓝、绿地绿，红十字是原点，红箭头是场景 -z 方向。
数据 © OpenStreetMap contributors，ODbL。
"""
import argparse, json, math, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
ap = argparse.ArgumentParser()
ap.add_argument('--lat', type=float, required=True); ap.add_argument('--lon', type=float, required=True)
ap.add_argument('--rot', type=float, default=0); ap.add_argument('--radius', type=float, default=160)
ap.add_argument('--out', required=True); ap.add_argument('--png')
ap.add_argument('--src', default=str(ROOT / 'map' / 'osm' / 'hust.geojson'))
a = ap.parse_args()

kx = math.cos(math.radians(a.lat)) * 111320; ky = 110574
r = math.radians(a.rot); c, s = math.cos(r), math.sin(r)
def loc(lo, la):
    e = (lo - a.lon) * kx; n = (la - a.lat) * ky
    return [round(e * c - n * s, 2), round(-(e * s + n * c), 2)]
def near(pts):
    return any(abs(x) < a.radius and abs(z) < a.radius for x, z in pts)

def kind(p):
    if 'building' in p: return 'building'
    if 'highway' in p: return 'road'
    if p.get('natural') == 'water' or 'water' in p or p.get('waterway'): return 'water'
    if p.get('landuse') in ('grass', 'forest', 'meadow', 'recreation_ground', 'village_green') or p.get('leisure') in ('park', 'garden', 'pitch', 'track') or p.get('natural') in ('wood', 'scrub', 'grassland', 'tree_row'):
        return 'green'
    if p.get('natural') == 'tree': return 'tree'
    if p.get('barrier'): return 'barrier'
    return 'other'

def height(p):
    for k in ('height', 'building:height'):
        try: return float(str(p[k]).split()[0])
        except Exception: pass
    try: return float(p['building:levels']) * 3.2
    except Exception: return None

fc = json.load(open(a.src))
out = {'origin': {'lat': a.lat, 'lon': a.lon, 'rot': a.rot}, 'radius': a.radius,
       'attribution': '© OpenStreetMap contributors, ODbL', 'features': []}
for f in fc['features']:
    g, p = f['geometry'], f['properties']
    k = kind(p)
    if k == 'other' and not p.get('name'): continue
    if g['type'] == 'Point':
        pts = [loc(*g['coordinates'])]
        if not near(pts): continue
        out['features'].append({'kind': k, 'id': f['id'], 'name': p.get('name'), 'tags': p, 'point': pts[0]}); continue
    rings = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates'] if g['type'] == 'Polygon' else [rr for poly in g['coordinates'] for rr in poly]
    lr = [[loc(*q) for q in ring] for ring in rings]
    if not any(near(ring) for ring in lr): continue
    item = {'kind': k, 'id': f['id'], 'name': p.get('name'), 'tags': {t: p[t] for t in p if not t.startswith('_')},
            'closed': g['type'] != 'LineString', 'rings': lr}
    if k == 'building':
        item['height'] = height(p)
    if k == 'road':
        item['highway'] = p.get('highway')
    out['features'].append(item)

pathlib.Path(a.out).parent.mkdir(parents=True, exist_ok=True)
pathlib.Path(a.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
cnt = {}
for f in out['features']: cnt[f['kind']] = cnt.get(f['kind'], 0) + 1
print('写出', a.out, cnt)
named = sorted({f['name'] for f in out['features'] if f.get('name')})
print('范围内有名字的要素：', '、'.join(named[:60]))

if a.png:
    from PIL import Image, ImageDraw, ImageFont
    S = 900; k = S / (2 * a.radius)
    im = Image.new('RGB', (S, S), '#f4efe2'); d = ImageDraw.Draw(im)
    P = lambda x, z: (S / 2 + x * k, S / 2 + z * k)
    col = {'green': ('#bcd9a0', None), 'water': ('#9cc8e6', '#5a8db0'), 'building': ('#c9c2b6', '#4a4038')}
    for kk in ('green', 'water', 'building'):
        for f in out['features']:
            if f['kind'] != kk or 'rings' not in f: continue
            for ring in f['rings']:
                pts = [P(*q) for q in ring]
                if f['closed'] and len(pts) > 2: d.polygon(pts, fill=col[kk][0], outline=col[kk][1])
                elif len(pts) > 1: d.line(pts, fill=col[kk][1] or '#5a8db0', width=3)
    for f in out['features']:
        if f['kind'] == 'road' and 'rings' in f:
            w = {'primary': 9, 'secondary': 8, 'tertiary': 7, 'residential': 5, 'service': 4, 'footway': 2, 'path': 2, 'pedestrian': 4}.get(f.get('highway'), 3)
            for ring in f['rings']: d.line([P(*q) for q in ring], fill='#ffffff', width=max(1, int(w * k / 2.2)))
    try: font = ImageFont.truetype('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 13, index=2)
    except Exception: font = None
    for f in out['features']:
        if not f.get('name'): continue
        q = f.get('point') or (f['rings'][0][len(f['rings'][0]) // 2] if f.get('rings') else None)
        if q and f['kind'] in ('building', 'water', 'green', 'other', 'tree'):
            x, y = P(*q); d.text((x, y), f['name'], fill='#2b211d', font=font, anchor='mm')
    cx, cy = P(0, 0); d.line([cx - 10, cy, cx + 10, cy], fill='red', width=3); d.line([cx, cy - 10, cx, cy + 10], fill='red', width=3)
    d.line([cx, cy, cx, cy - 60], fill='red', width=3); d.polygon([(cx - 8, cy - 52), (cx + 8, cy - 52), (cx, cy - 66)], fill='red')
    d.text((10, 10), f'origin {a.lat},{a.lon} rot {a.rot}°  范围 ±{a.radius:.0f} m  网格 20 m', fill='#2b211d', font=font)
    for g in range(-int(a.radius) // 20 * 20, int(a.radius) + 1, 20):
        d.line([P(g, -a.radius), P(g, a.radius)], fill='#e3dccb'); d.line([P(-a.radius, g), P(a.radius, g)], fill='#e3dccb')
    im.save(a.png); print('预览图', a.png)
