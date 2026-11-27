// 老式宿舍楼：墙面用 canvas 画窗户、阳台、空调外机、雨水管；夜里窗户按 emissiveMap 亮灯，冬天屋顶积雪
import { THREE, C, mulberry32, toon, mesh, canvasTex } from './ctx.js';
import { SNOW } from './season.js';

const ROOF = C('#8e8a85');
const roofMat = toon('#8e8a85');
const winMats = [];
const hooked = new WeakSet();

function facade(len, h, seed, o){
  const PX = 22, Wp = Math.round(len * PX), Hp = Math.round(h * PX);
  const c = document.createElement('canvas'); c.width = Wp; c.height = Hp; const g = c.getContext('2d');
  const e = document.createElement('canvas'); e.width = Wp; e.height = Hp; const ge = e.getContext('2d');
  const rnd = mulberry32(seed);
  g.fillStyle = o.wall; g.fillRect(0, 0, Wp, Hp);
  // 水泥墙面的轻微污渍
  for (let i = 0; i < Wp * Hp / 900; i++){ g.fillStyle = `rgba(60,55,50,${rnd() * 0.035})`; g.fillRect(rnd() * Wp, rnd() * Hp, 4 + rnd() * 14, 6 + rnd() * 30); }
  ge.fillStyle = '#000'; ge.fillRect(0, 0, Wp, Hp);
  g.fillStyle = o.plinth; g.fillRect(0, Hp - 1.0 * PX, Wp, 1.0 * PX);
  g.fillStyle = o.trim; g.fillRect(0, 0, Wp, 0.55 * PX);
  const floors = Math.floor((h - 0.6) / 3);
  const bay = 2.8 * PX, nb = Math.max(1, Math.floor(Wp / bay)), off = (Wp - nb * bay) / 2;
  for (let f = 0; f < floors; f++){
    const yb = Hp - f * 3 * PX;
    g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(0, yb - 3 * PX, Wp, 2);
    for (let b = 0; b < nb; b++){
      const x = off + b * bay + bay * 0.22, w = bay * 0.5, wy = yb - 3 * PX + 0.8 * PX, wh = 1.45 * PX;
      if (f === 0 && o.door && b === Math.floor(nb / 2)){
        g.fillStyle = '#4a5550'; g.fillRect(x - 4, yb - 2.5 * PX, w + 8, 2.5 * PX);
        g.fillStyle = '#e6e1d7'; g.fillRect(x - 12, yb - 2.75 * PX, w + 24, 0.25 * PX);
        ge.fillStyle = '#ffd890'; ge.fillRect(x + 2, yb - 2.4 * PX, w - 4, 0.5 * PX);
        continue;
      }
      g.fillStyle = o.frame; g.fillRect(x - 3, wy - 3, w + 6, wh + 6);
      g.fillStyle = o.glass; g.fillRect(x, wy, w, wh);
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.beginPath(); g.moveTo(x, wy + wh * 0.55); g.lineTo(x + w * 0.42, wy); g.lineTo(x + w * 0.62, wy); g.lineTo(x, wy + wh * 0.88); g.closePath(); g.fill();
      g.fillStyle = o.frame; g.fillRect(x + w / 2 - 1.5, wy, 3, wh); g.fillRect(x, wy + wh * 0.4, w, 2.5);
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x - 5, wy + wh + 3, w + 10, 4);
      if (rnd() < 0.42){ ge.fillStyle = rnd() < 0.75 ? '#ffc96a' : '#ffe7b0'; ge.fillRect(x, wy, w, wh); }
      // 空调外机
      if (f > 0 && rnd() < 0.38){
        const ax = x + w + 7, aw = bay * 0.26, ah = wh * 0.42, ay = wy + wh * 0.55;
        g.fillStyle = '#ebe9e3'; g.fillRect(ax, ay, aw, ah);
        g.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 3; k < aw - 3; k += 4) g.fillRect(ax + k, ay + 3, 1.3, ah - 6);
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(ax, ay + ah, aw, 3);
      }
      if (f > 0 && rnd() < o.balconyRate){
        g.fillStyle = o.balcony; g.fillRect(x - 7, wy + wh * 0.6, w + 14, wh * 0.52);
        g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x - 7, wy + wh * 0.6, w + 14, 2);
        for (let k = x - 5; k < x + w + 8; k += 6) g.fillRect(k, wy + wh * 0.6, 1.5, wh * 0.52);
        if (rnd() < 0.3){ g.fillStyle = ['#c95b4f', '#f0f0f0', '#6f8fb8', '#d9b443'][Math.floor(rnd() * 4)]; g.fillRect(x + rnd() * w * 0.6, wy + wh * 0.45, w * 0.25, wh * 0.3); }
      }
    }
  }
  // 雨水管
  g.fillStyle = '#9c968c';
  for (let k = 1; k <= 2; k++){ const px = Wp * (k / 3) + (rnd() - 0.5) * 30; g.fillRect(px, 0.55 * PX, 5, Hp - 0.55 * PX); }
  return [canvasTex(c), canvasTex(e)];
}

// 长边沿局部 z，正面朝局部 ±x（face = 1 或 -1）；rotY 把整栋楼转到别的朝向
export function building(app, { x, z, len, depth, floors, face, wall, seed, rotY = 0 }){
  if (!hooked.has(app)){
    hooked.add(app);
    app.onApply((cur) => {
      const win = cur.night * 1.25;
      for (const m of winMats) m.emissiveIntensity = win;
      roofMat.color.copy(ROOF).lerp(SNOW, cur.snow);
    });
  }
  const h = floors * 3 + 0.6;
  const style = { wall, plinth: '#a8a39a', trim: '#ebe7df', frame: '#e9e6df', glass: '#5f7784', balcony: '#e4ded3', balconyRate: 0.22 };
  const [ft, fe] = facade(len, h, seed, { ...style, door: true });
  const [et, ee] = facade(depth, h, seed + 7, { ...style, door: false });
  const mFront = toon(0xffffff, { map: ft, emissive: 0xffffff, emissiveMap: fe, emissiveIntensity: 0 });
  const mEnd = toon(0xffffff, { map: et, emissive: 0xffffff, emissiveMap: ee, emissiveIntensity: 0 });
  const mBack = toon(wall);
  winMats.push(mFront, mEnd);
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY;
  const mats = face > 0 ? [mFront, mBack, roofMat, mBack, mEnd, mEnd] : [mBack, mFront, roofMat, mBack, mEnd, mEnd];
  const b = mesh(new THREE.BoxGeometry(depth, h, len), mats); b.position.y = h / 2; g.add(b);
  const rim = mesh(new THREE.BoxGeometry(depth + 0.3, 0.35, len + 0.3), toon('#e6e2da')); rim.position.y = h + 0.05; g.add(rim);
  const sh = mesh(new THREE.BoxGeometry(2.4, 2.3, 3.2), [mBack, mBack, roofMat, mBack, mBack, mBack]); sh.position.set(-face * 0.9, h + 1.15, len * 0.22); g.add(sh);
  const tk = mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.5, 14), toon('#cdc6ba')); tk.position.set(face * 0.6, h + 0.75, -len * 0.26); g.add(tk);
  app.world.add(g);
  return g;
}
