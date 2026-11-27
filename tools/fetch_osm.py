#!/usr/bin/env python3
"""从 OpenStreetMap 主 API 分块下载华科校区的原始数据，合并成一份 GeoJSON。

数据 © OpenStreetMap contributors，ODbL 许可：https://www.openstreetmap.org/copyright
用法：python3 tools/fetch_osm.py   （输出 map/osm/hust.geojson）
"""
import json, time, urllib.request, xml.etree.ElementTree as ET, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'map' / 'osm'
# 华科校区（OSM relation 10717498）的范围外扩一点
S, W, N, E = 30.5050, 114.3910, 30.5350, 114.4360
REL = 10717498
UA = {'User-Agent': 'manhua-hust-map/0.1 (open source campus map)'}

def get(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return r.read()
        except Exception as e:
            print('  重试', i + 1, e); time.sleep(3 + i * 3)
    raise SystemExit('下载失败：' + url)

nodes, ways, rels = {}, {}, {}
def eat(xml):
    root = ET.fromstring(xml)
    for el in root:
        if el.tag not in ('node', 'way', 'relation'): continue
        tags = {t.get('k'): t.get('v') for t in el.findall('tag')}
        i = int(el.get('id'))
        if el.tag == 'node':
            nodes[i] = (float(el.get('lat')), float(el.get('lon')), tags)
        elif el.tag == 'way':
            ways[i] = ([int(n.get('ref')) for n in el.findall('nd')], tags)
        elif el.tag == 'relation':
            rels[i] = ([(m.get('type'), int(m.get('ref')), m.get('role')) for m in el.findall('member')], tags)

NX, NY = 4, 3
for iy in range(NY):
    for ix in range(NX):
        b = (W + (E - W) * ix / NX, S + (N - S) * iy / NY, W + (E - W) * (ix + 1) / NX, S + (N - S) * (iy + 1) / NY)
        url = 'https://api.openstreetmap.org/api/0.6/map?bbox=%.6f,%.6f,%.6f,%.6f' % b
        print('下载', ix, iy); eat(get(url)); time.sleep(1.2)
print('下载校区边界'); eat(get('https://api.openstreetmap.org/api/0.6/relation/%d/full' % REL))

KEEP = ('building', 'highway', 'natural', 'water', 'waterway', 'landuse', 'leisure', 'amenity', 'barrier', 'railway', 'name', 'sport', 'place')
def coords(w):
    return [[round(nodes[n][1], 7), round(nodes[n][0], 7)] for n in ways[w][0] if n in nodes]

feats = []
for wid, (nds, tags) in ways.items():
    if not any(k in tags for k in KEEP): continue
    c = coords(wid)
    if len(c) < 2: continue
    closed = len(nds) > 3 and nds[0] == nds[-1]
    area = closed and not ('highway' in tags and tags.get('area') != 'yes') and 'barrier' not in tags and 'waterway' not in tags
    geom = {'type': 'Polygon', 'coordinates': [c]} if area else {'type': 'LineString', 'coordinates': c}
    feats.append({'type': 'Feature', 'id': 'w%d' % wid, 'properties': tags, 'geometry': geom})

# 多边形关系（楼的内院、水面、校区边界等）：外环和内环按成员顺序拼接
def ring_join(parts):
    rings, parts = [], [p[:] for p in parts if len(p) >= 2]
    while parts:
        r = parts.pop(0)
        changed = True
        while r[0] != r[-1] and changed:
            changed = False
            for k, p in enumerate(parts):
                if p[0] == r[-1]: r += p[1:]
                elif p[-1] == r[-1]: r += p[::-1][1:]
                elif p[-1] == r[0]: r = p[:-1] + r
                elif p[0] == r[0]: r = p[::-1][:-1] + r
                else: continue
                parts.pop(k); changed = True; break
        if r[0] == r[-1] and len(r) >= 4: rings.append(r)
    return rings
for rid, (mem, tags) in rels.items():
    if tags.get('type') not in ('multipolygon', 'boundary') and rid != REL: continue
    outer = ring_join([coords(r) for t, r, role in mem if t == 'way' and r in ways and role in ('outer', '')])
    inner = ring_join([coords(r) for t, r, role in mem if t == 'way' and r in ways and role == 'inner'])
    if not outer: continue
    polys = [[o] + inner for o in outer] if len(outer) == 1 else [[o] for o in outer]
    feats.append({'type': 'Feature', 'id': 'r%d' % rid, 'properties': dict(tags, _campus=(rid == REL)),
                  'geometry': {'type': 'MultiPolygon', 'coordinates': polys}})
for nid, (lat, lon, tags) in nodes.items():
    if tags.get('name') and any(k in tags for k in ('amenity', 'building', 'place', 'tourism', 'leisure', 'shop', 'railway')):
        feats.append({'type': 'Feature', 'id': 'n%d' % nid, 'properties': tags, 'geometry': {'type': 'Point', 'coordinates': [round(lon, 7), round(lat, 7)]}})

OUT.mkdir(parents=True, exist_ok=True)
fc = {'type': 'FeatureCollection', 'attribution': '© OpenStreetMap contributors, ODbL', 'bbox': [W, S, E, N], 'features': feats}
(OUT / 'hust.geojson').write_text(json.dumps(fc, ensure_ascii=False, separators=(',', ':')))
kinds = {}
for f in feats:
    p = f['properties']; k = 'building' if 'building' in p else 'highway' if 'highway' in p else 'water' if p.get('natural') == 'water' or 'water' in p else 'other'
    kinds[k] = kinds.get(k, 0) + 1
print('写出', OUT / 'hust.geojson', len(feats), '个要素', kinds)
