// 镜湖西塘亭子的全景视角、机位和漫游路线（场景坐标 = OSM 真实坐标换算，rot 160°）
// 亭子在 (6.2, 9.1)；汀步沿 OSM bridge 线通到北岸登岸处 (6.7, 31.0)；北岸鹅卵石路从登岸处往 -x（真实的东北偏东）延伸
// 机位都在北岸，照实拍的站位：人站在北岸朝南偏东看亭子（场景里朝 -z 看），太阳也在这一侧，是逆光或侧逆光
import * as THREE from 'three';
import { PAV, ROAM_PTS, CAM01, CAM03 } from './layout.js';

export const home = { pos: [8, 78, 122], target: [-12, 0, -4], fov: 34, azimuth: [-0.32, 0.32] };

// 镜头 cam 看着 target，再把视线往左转 deg 度（让主体落在画面右边三分之一）
function aimLeft(cam, target, deg, dist = 22){
  const fx = target[0] - cam[0], fz = target[2] - cam[2], l = Math.hypot(fx, fz), a = deg * Math.PI / 180;
  const ux = fx / l, uz = fz / l, lx = uz, lz = -ux;   // 左手方向
  return [cam[0] + (ux * Math.cos(a) + lx * Math.sin(a)) * dist, target[1], cam[2] + (uz * Math.cos(a) + lz * Math.sin(a)) * dist];
}
const PV = [PAV.x, 2.0, PAV.z];
const portrait = () => typeof innerWidth === 'number' && innerWidth < innerHeight;
const CAM2 = [5.5, 0.95, 26.61];    // 北岸汀步登岸处往东 3 m 的岸边，镜头伸出岸边 0.6 m

// mm：等效 35mm 画幅的焦距（nav.js 按屏幕比例换算视角）；pin：全景里机位按钮所在的点；near：贴近荷叶时调小近裁剪面
export const spots = [
  { id: '01', name: '北岸 · 雪中对称', look: [CAM01[0], 1.65, CAM01[1]], at: PV, mm: 30, pin: [CAM01[0], 5, CAM01[1]],
    tips: ['北岸汀步登岸处旁边，跨过鹅卵石路站到岸沿上（别挡着路上走的人），正对亭子，1x 主摄平拿，亭子放在画面正中', '下雪天：亭顶、汀步一片白，水面深色，亭子和倒影上下对称，汀步一路引到亭子跟前', '水平线放在画面中间偏下；雪大时快门放慢一点，拍出雪丝'] },
  // 02 的 at：横屏把视线往左转 22°，亭子落在右边三分之一；竖屏水平视角只剩约 ±27°，转 22° 亭子会被右边缘切掉一半，只转 8°。
  // 写成 getter：nav.js 进入机位时才读 s.at，按那时的屏幕比例取（进入后再转屏不重算）
  { id: '02', name: '北岸 · 贴着荷叶', look: CAM2, get at(){ return aimLeft(CAM2, PV, portrait() ? 8 : 22); }, mm: 16, near: 0.1, pin: [CAM2[0], 3.4, CAM2[2]],
    tips: ['北岸汀步登岸处旁边的岸沿上，汀步在右下角；Action 或手机 0.5x 超广角，自拍杆伸出岸边，镜头压到荷叶上方十几厘米', '荷叶占画面下半，亭子放在右边三分之一，左上角让岸边那棵斜向水面的大樟树枝叶探进画面', '夏天七月荷花开得最满；深秋上午蓝天白云、荷叶半黄半绿也好看'] },
  { id: '03', name: '北岸西头 · 树干之间', look: [CAM03[0], 1.5, CAM03[1]], at: [PAV.x, 2.6, PAV.z], mm: 32, pin: [CAM03[0], 4.6, CAM03[1]],
    tips: ['从登岸处沿北岸往西走十几米，退到路边的草地上，隔着鹅卵石路从两棵刷白的树干中间看过去，亭子落在中景', '前景压一点积雪的灌木，头顶让光秃秃挂着雪的树枝探进画面', '冬天下雪后拍，树干、灌木、亭顶三层白，中间隔着一池深色的水'] },
];

// 漫游：从北岸东头（醉晚路那边的台阶）沿鹅卵石路走到登岸处，再沿环池小路绕过池子西头，眼睛一直看着亭子
// 路线是 layout.js 按 OSM 环池小路算的，走在路靠陆地的一边，和路上走的人隔开
export const roamPeriod = 90, roamFov = 50, roamMm = 24;
const path = new THREE.CatmullRomCurve3(ROAM_PTS.map(([x, z]) => new THREE.Vector3(x, 1.65, z)), false, 'centripetal');
const PAVV = new THREE.Vector3(PAV.x, 2.2, PAV.z), T0 = new THREE.Vector3();
export function roam(u, T, pos, look){
  path.getPointAt(u, pos);
  pos.y = 1.65 + Math.sin(T * 1.6) * 0.03;
  path.getTangentAt(u, T0);
  look.copy(pos).addScaledVector(T0, 10).lerp(PAVV, 0.6);
  look.y = 2.2;
}
