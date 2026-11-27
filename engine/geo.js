// 经纬度 ↔ 场景局部坐标（米）
// 约定：场景原点放在 origin = { lat, lon }；未旋转时 +x 朝东、-z 朝北（three.js 右手系，y 朝上）；
// rot 是场景 -z 轴相对正北的顺时针角（度），用来让场景主轴（比如一条路）顺着 z 轴摆
// 校区范围只有两三公里，用等距圆柱投影就够了（误差远小于 1 米）
export function makeGeo({ lat, lon, rot = 0 }){
  const kx = Math.cos(lat * Math.PI / 180) * 111320, ky = 110574;
  const r = rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return {
    origin: { lat, lon, rot },
    // 经纬度 → 场景 { x, z }
    toLocal(la, lo){
      const e = (lo - lon) * kx, n = (la - lat) * ky;
      return { x: e * c - n * s, z: -(e * s + n * c) };
    },
    // 场景 { x, z } → 经纬度
    toLatLon(x, z){
      const n0 = -z, e = x * c + n0 * s, n = -x * s + n0 * c;
      return { lat: lat + n / ky, lon: lon + e / kx };
    },
  };
}
