// 东校区雨夜的行人路线（纯数据和几何，不依赖 three.js，scratch 里的 node 采样脚本也直接 import 这个文件）
// 坐标见 layout.js：巷子 x ≈ 0.2 一线，从东口 z ≈ 12 往西（-z）到 z ≈ -38；巷口外是人行道（z 14–18），再往外一排树和电动车
//
// 分道：伞面直径 1.12 m，两个人的中心至少要隔 1.15 m 伞才不碰，所以同一段路上对向的人各走一道，两道相距 1.2 m，都靠左走：
//   往巷子里走（-z）的走 C、D 那一侧（x = -0.4），往巷口走（+z）的走 B 那一侧（x = 0.8），中间 x = 0.2 留给漫游镜头
//   两条道在巷口和巷子西头拐弯的方向都和这个分法配好了，两道在任何地方都不交叉
// 端点都藏起来：所有路线的两头都在底座边上（人走出模型，缩放发生在底座边上 2 m 以内）；店面橱窗是整面不透明的玻璃，没有门洞，路线不进店
// 所有行人共用一个总周期 P：每人一圈的时间是 P、P/2 或 P/3，整个系统每 P 秒完全重复一次，
//   相位在 scratch 里按 P 秒逐帧采样挑过（任何两人中心距 ≥ 1.15 m，和站着的人 ≥ 1.15 m，离机位 ≥ 0.6 m）
export const P = 180;

// 路线折线（拐角在 smooth 里倒成圆角）
// 巷子里两道的 x 随 z 微调（两道始终相距 1.2 m）：
//   z -9.5 ~ -14.5 一段整体往 +x 让 0.15 m：C 楼西头的墙往巷子里斜，火锅店西头的壁柱伸到 x ≈ -0.9，W 道的伞要离它 0.6 m 以上
//   z < -23 一段整体往 -x 让 0.8 m：D 楼到这里已经到头，巷子南侧宽了，B 侧留出烧烤店雨棚下的 03 机位（离 E 道 1.35 m）
// W 道进巷子以后的后半段（K 线也并进来走这一段）
const W_TAIL = [[-0.4, -16.5], [-0.4, -19.5], [-1.2, -23.0], [-1.2, -40.5], [17.8, -40.5], [17.8, -25.9], [46, -25.9]];
export const LANES = {
  // 进巷子：人行道西头 → 巷口左转 → 巷子 C/D 一侧 → 巷子西头出来左转到 B 楼背后 → 照 OSM 那条服务道 → 食堂背后出底座
  W: [[-50, 14.4], [-0.4, 14.4], [-0.4, -7.5], [-0.25, -9.5], [-0.25, -14.5], ...W_TAIL],
  // 出巷子：倒过来走，在 B 那一侧；出巷口右转（+x）沿人行道往东出底座
  E: [[46, -24.7], [16.6, -24.7], [16.6, -39.3], [0.0, -39.3], [0.0, -23.0], [0.8, -19.5], [0.8, -16.5], [0.95, -14.5], [0.95, -9.5], [0.8, -7.5], [0.8, 14.6], [46, 14.6]],
  // 广场这头：从底座南边沿 OSM 那条服务道（(-37.4, 3.3) 往西南出去）走进广场，在甜品站、咖啡馆门前过广场，
  //   沿 OSM 的服务道（x ≈ -19.3）往南，走 C、D 之间那条 1.3 m 的窄道（照 OSM 的 footway，走两墙正中），
  //   进巷子并进 W 道，和 W 道一起从巷子西头绕到 B 楼背后、食堂背后出底座（两头都在底座边上，不穿店面玻璃）
  K: [[-50, 11.92], [-37.4, 3.34], [-35.2, -0.9], [-19.6, -0.9], [-19.6, -12.95], [-14.94, -13.095], [-2.25, -13.44], [-0.25, -13.44], ...W_TAIL],
  // 人行道外侧往西走的（不进巷子）：离 04 机位 1.5 m，离漫游镜头 1.2 m
  S: [[46, 17.0], [-50, 17.0]],
  // 更外面那条人行道（OSM 的 sidewalk，z ≈ 27），两个方向各一道
  sideW: [[46, 27.6], [-50, 27.6]],
  sideE: [[-50, 26.4], [46, 26.4]],
};
// 窄道里两墙之间只有 1.3 m，这一段拐角不倒圆（圆角会把人往墙上带）；没写的拐角按 1.2 m
const CORNER_R = { K: [1.2, 1.2, 1.2, 0.6, 0, 0, 1.0] };

// 行人：路线、初始位置（0–1）、一圈的时间（P 的几分之一）
export const WALKERS = [
  { lane: 'W', u: 0.06, laps: 1 },
  { lane: 'E', u: 0.30, laps: 1 },
  { lane: 'W', u: 0.56, laps: 1 },
  { lane: 'E', u: 0.80, laps: 1 },
  { lane: 'S', u: 0.35, laps: 2 },
  { lane: 'sideW', u: 0.15, laps: 2 },
  { lane: 'sideE', u: 0.62, laps: 2 },
  { lane: 'K', u: 0.10, laps: 1 },
  { lane: 'K', u: 0.60, laps: 1 },
];

// 拐角倒圆：每个拐角用二次贝塞尔（控制点就是拐角）替换，切点离拐角 c = min(r, 相邻两段的 0.45)
function smooth(pts, radii){
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++){
    const a = pts[i - 1], v = pts[i], b = pts[i + 1];
    const la = Math.hypot(v[0] - a[0], v[1] - a[1]), lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
    const r = radii && radii[i - 1] !== undefined ? radii[i - 1] : 1.2;
    const c = Math.min(r, la * 0.45, lb * 0.45);
    if (c < 0.01){ out.push(v); continue; }
    const p0 = [v[0] + (a[0] - v[0]) / la * c, v[1] + (a[1] - v[1]) / la * c];
    const p2 = [v[0] + (b[0] - v[0]) / lb * c, v[1] + (b[1] - v[1]) / lb * c];
    const N = 10;
    for (let k = 0; k <= N; k++){
      const t = k / N, s = 1 - t;
      out.push([s * s * p0[0] + 2 * s * t * v[0] + t * t * p2[0], s * s * p0[1] + 2 * s * t * v[1] + t * t * p2[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// 折线 → 可以按弧长取点的路线
function route(pts){
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, L: cum[cum.length - 1] };
}
export const ROUTES = Object.fromEntries(Object.entries(LANES).map(([k, p]) => [k, route(smooth(p, CORNER_R[k]))]));

// 路线上弧长 d 处的点
export function pointAt(rt, d, o){
  const { pts, cum, L } = rt;
  d = Math.min(Math.max(d, 0), L);
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1){ const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const l = cum[hi] - cum[lo], t = l > 0 ? (d - cum[lo]) / l : 0;
  o.x = pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t;
  o.z = pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t;
  return o;
}
// 行人在时刻 T 的位置、朝向和缩放（只在路线两端 2 m 内缩放，端点都在底座边上）
const _a = {}, _b = {};
export function walkerAt(w, T, o){
  const rt = ROUTES[w.lane], L = rt.L, per = P / w.laps;
  const d = (((w.u + T / per) % 1) + 1) % 1 * L;
  pointAt(rt, d, o);
  // 朝向：取前后各 0.3 m 的弦，拐弯时连续地转过去
  pointAt(rt, d - 0.3, _a); pointAt(rt, d + 0.3, _b);
  o.yaw = Math.atan2(_b.x - _a.x, _b.z - _a.z);
  o.f = Math.max(Math.min(Math.min(d, L - d) / 2.0, 1), 0.001);
  o.d = d; o.speed = L / per;
  return o;
}

// 站着的人（中心点），采样脚本用来查有没有人从他们身上穿过
//   便利店隔壁奶茶店的雨棚下躲雨的（不撑伞）、食堂墙根撑伞等人的、盖饭店雨棚下躲雨的（不撑伞）
export const STANDERS = [
  { x: 1.7, z: -6.6, rot: -1.75, umb: false },
  { x: 6.5, z: 12.2, rot: 2.8, umb: true },
  { x: -1.85, z: -17.6, rot: 1.45, umb: false },
];
