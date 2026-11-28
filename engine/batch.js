// 静态合批：一大堆摆好位置、之后不再动的小物（停着的电动车单车、路灯、长椅、石像的零件……），
// 把它们的网格按「材质 + 阴影开关 + 顶点属性」烘进世界坐标，合成一个网格，一组只占一次绘制调用（阴影 pass 再一次）。
// 零件颜色本来就写在顶点色里（props.js 的 kit），所以合并后样子、颜色、阴影都和合并前一样，三角形数也不变。
// cell 不为 0 时再按 x、z 方向 cell 米的格子分组：远处整格被视锥剔除，近景、漫游时不会把整条街的车都画上。
// 不合并的东西原样留着：精灵（路灯光晕）、实例化网格、蒙皮网格、多材质网格、镜像（行列式为负）的网格。
// 用法：staticBatch(app.world, [group, mesh, ...], { cell: 60 })；对象要已经加在 parent 下面（或者直接是 parent 的孩子）。
import { THREE, mesh } from './ctx.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _M = new THREE.Matrix4(), _Inv = new THREE.Matrix4(), _P = new THREE.Vector3();

export function staticBatch(parent, roots, { cell = 0 } = {}){
  parent.updateMatrixWorld(true);
  _Inv.copy(parent.matrixWorld).invert();
  const groups = new Map();
  for (const root of roots){
    if (!root) continue;
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || !o.visible) return;
      const g = o.geometry;
      if (g.morphAttributes && Object.keys(g.morphAttributes).length) return;
      _M.multiplyMatrices(_Inv, o.matrixWorld);          // 相对 parent 的变换
      if (_M.determinant() < 0) return;
      const attrs = Object.keys(g.attributes).sort().join(',');
      let key = `${o.material.uuid}|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}|${o.renderOrder}|${g.index ? 'i' : 'n'}|${attrs}`;
      if (cell){ _P.setFromMatrixPosition(_M); key += `|${Math.floor(_P.x / cell)},${Math.floor(_P.z / cell)}`; }
      let G = groups.get(key);
      if (!G) groups.set(key, G = { mat: o.material, cast: o.castShadow, receive: o.receiveShadow, order: o.renderOrder, geos: [], objs: [] });
      const c = g.clone(); c.applyMatrix4(_M);
      G.geos.push(c); G.objs.push(o);
    });
  }
  const out = [];
  for (const G of groups.values()){
    const geo = mergeGeometries(G.geos, false);
    for (const c of G.geos) c.dispose();
    if (!geo) continue;                                  // 合并不了（属性对不上）就保留原来的网格
    const m = mesh(geo, G.mat, G.cast, G.receive); m.renderOrder = G.order;
    parent.add(m); out.push(m);
    for (const o of G.objs) o.removeFromParent();        // 拿走已经合并的网格
  }
  // 只剩空壳的组也拿掉（还挂着光晕之类的组留着）
  for (const root of roots){
    if (!root || root.isMesh) continue;
    let empty = true;
    root.traverse((o) => { if (o !== root && !o.isGroup) empty = false; });
    if (empty) root.removeFromParent();
  }
  return out;
}
