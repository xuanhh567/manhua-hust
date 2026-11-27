// 叶形和花瓣几何
import { THREE } from './ctx.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 银杏叶轮廓：细叶柄、两侧略内凹的直边、外缘圆润小波浪、正中一道缺口（叶片宽约 1）
export function leafPoints(stem = true){
  const pts = [];
  const quad = (a, c, b, n) => { for (let i = 1; i <= n; i++){ const t = i / n, u = 1 - t; pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } };
  const P = (deg, r) => [Math.cos(deg * Math.PI / 180) * r, Math.sin(deg * Math.PI / 180) * r];
  if (stem) pts.push([-0.022, -0.55], [-0.022, -0.03]); else pts.push([-0.03, 0]);
  quad(pts[pts.length - 1], [-0.2, 0.22], P(150, 0.9), 6);
  const lobe = (from, to) => { const n = 5; for (let i = 1; i <= n; i++){ const a0 = from + (to - from) * (i - 1) / n, a1 = from + (to - from) * i / n; quad(pts[pts.length - 1], P((a0 + a1) / 2, 0.955), P(a1, 0.9), 3); } };
  lobe(150, 95);
  quad(pts[pts.length - 1], [-0.03, 0.76], [0, 0.58], 3);
  quad(pts[pts.length - 1], [0.03, 0.76], P(85, 0.9), 3);
  lobe(85, 30);
  quad(pts[pts.length - 1], [0.2, 0.22], stem ? [0.022, -0.03] : [0.03, 0], 6);
  if (stem) pts.push([0.022, -0.55]);
  return pts.map(([x, y]) => [x * 0.6, (y - 0.2) * 0.6]);
}
export function ginkgoGeo(stem = true){
  return new THREE.ShapeGeometry(new THREE.Shape(leafPoints(stem).map(([x, y]) => new THREE.Vector2(x, y))));
}
// 树冠用的低面数银杏叶（约 11 个三角形）
export function ginkgoLowGeo(){
  const P = (d, r) => [Math.cos(d * Math.PI / 180) * r, Math.sin(d * Math.PI / 180) * r];
  const pts = [[-0.03, 0], [-0.38, 0.2], P(150, 0.9), P(132, 0.95), P(113, 0.94), P(97, 0.9), [0, 0.62], P(83, 0.9), P(67, 0.94), P(48, 0.95), P(30, 0.9), [0.38, 0.2], [0.03, 0]];
  return new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * 0.6, (y - 0.2) * 0.6))));
}
export function petalGeo(){ const s = new THREE.Shape(); s.absellipse(0, 0, 0.34, 0.5, 0, Math.PI * 2, false, 0); return new THREE.ShapeGeometry(s, 8); }
// 表面有起伏的圆润团块（云团树冠）
// detail 是二十面体细分数：three.js 每个面切成 (detail+1)² 份，3 是 320 面，2 是 180 面
// detail 低于 3 时顶点太稀，接不住高频起伏（会变成随机的棱角），高频项相应减弱
export function lumpyGeo(amp = 1, detail = 3){
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position, v = new THREE.Vector3();
  const hf = detail >= 3 ? 0.07 : 0.03;
  for (let i = 0; i < p.count; i++){
    v.fromBufferAttribute(p, i);
    const n = 1 + amp * (0.17 * Math.sin(4.1 * v.x + 1.3) * Math.sin(3.7 * v.y + 0.4) * Math.sin(4.3 * v.z + 2.1) + hf * Math.sin(9 * v.x) * Math.sin(8 * v.y + 1) * Math.sin(9 * v.z + 2));
    v.multiplyScalar(n); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); return g;
}
