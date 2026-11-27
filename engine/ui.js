// 页面界面：机位按钮、机位卡片、季节/时段/漫游按钮、读数条、网址直达、没有 WebGL 时的静态图
import { THREE } from './ctx.js';
import { SEASON, TOD, state, markDirty } from './season.js';

const $ = (id) => document.getElementById(id);
const STILL_OF = { spring: 'spring-day', summer: 'summer-day', autumn: 'autumn-dusk', winter: 'winter-night' };

// 没有 WebGL（例如 Claude 桌面 App 的预览面板）时，显示 build 时内嵌的四季静态图
export function showStills(def){
  const F = window.__STILLS__, msg = $('msg');
  if (!F || !Object.keys(F).length){ msg.textContent = '这个浏览器打不开 WebGL，换 Chrome 或 Safari 再试'; return; }
  const img = $('still');
  const set = (se) => { img.src = F[STILL_OF[se]]; img.alt = `${def.title}，${{ spring: '春天白天', summer: '夏天白天', autumn: '秋天黄昏', winter: '冬天夜晚' }[se]}的渲染画面`; };
  set('autumn'); img.hidden = false; msg.hidden = true;
  $('tod-group').hidden = true; $('roam').hidden = true; $('readout').hidden = true;
  const hint = $('hint');
  hint.textContent = '这里打不开 3D，显示的是渲染好的画面 · 用 Chrome 打开可以拖动和漫游';
  hint.classList.add('show');
  document.querySelectorAll('[data-season]').forEach(b => b.addEventListener('click', () => {
    set(b.dataset.season);
    document.querySelectorAll('[data-season]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));
}

export function createUI(app, nav, def){
  const { camera } = app;
  const V = new THREE.Vector3();
  const card = $('card'), roamBtn = $('roam'), readout = $('readout');

  const pinEls = def.spots.map(s => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pin'; b.id = 'pin-' + s.id;
    b.innerHTML = `<b>${s.id}</b>${s.name.split(' · ')[1] || s.name}`;
    b.setAttribute('aria-label', `机位 ${s.id}：${s.name}`);
    b.addEventListener('click', () => nav.enterSpot(s));
    $('pins').appendChild(b); return b;
  });

  nav.on('spot', (s) => {
    $('cNum').textContent = s.id;
    $('cName').textContent = s.name;
    $('cTips').innerHTML = s.tips.map(t => `<li>${t}</li>`).join('');
    $('cSlot').textContent = `实拍位：放你在 ${s.id} 机位拍的照片，和这个画面对照`;
    card.hidden = false;
  });
  nav.on('home', () => { card.hidden = true; });
  nav.on('roam', (on) => {
    roamBtn.setAttribute('aria-pressed', String(on));
    roamBtn.textContent = on ? '停止漫游' : '漫游';
    if (on) card.hidden = true;
  });
  $('back').addEventListener('click', () => nav.goHome());
  roamBtn.addEventListener('click', () => nav.setRoam(state.mode !== 'roam'));

  function updateReadout(){
    const s = SEASON[state.season], t = TOD[state.tod];
    readout.textContent = `${def.coords} · ${s.month} · ${t.clock} · ${t.k}`;
  }
  document.querySelectorAll('[data-season]').forEach(b => b.addEventListener('click', () => {
    state.season = b.dataset.season; markDirty();
    document.querySelectorAll('[data-season]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    updateReadout();
  }));
  document.querySelectorAll('[data-tod]').forEach(b => b.addEventListener('click', () => {
    state.tod = b.dataset.tod;
    document.querySelectorAll('[data-tod]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    updateReadout();
  }));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.mode !== 'orbit'){ if (state.mode === 'roam') nav.setRoam(false); else nav.goHome(); } });

  // 网址直达：#季节-时段-机位，机位可以是 01/02/03 或 roam；带 clean 时隐藏界面（截图用）
  function applyHash(){
    const parts = (location.hash || '').slice(1).split('-');
    if (parts.includes('clean')) document.body.classList.add('clean');
    const [se, td, view] = parts;
    if (SEASON[se]) $('s-' + se).click();
    if (TOD[td]) $('t-' + td).click();
    const spot = def.spots.find(x => x.id === view);
    if (spot) nav.enterSpot(spot, true);
    else if (view === 'roam') nav.setRoam(true, 0.18);
  }
  applyHash();
  addEventListener('hashchange', applyHash);
  updateReadout();

  return {
    update(){
      const show = state.mode === 'orbit' && !nav.tween;
      def.spots.forEach((s, i) => {
        const el = pinEls[i];
        if (!show){ el.hidden = true; return; }
        V.set(...s.pin).project(camera);
        if (V.z > 1 || Math.abs(V.x) > 1.05 || Math.abs(V.y) > 1.05){ el.hidden = true; return; }
        el.hidden = false;
        const x = (V.x + 1) / 2 * innerWidth, y = (1 - V.y) / 2 * innerHeight;
        el.style.transform = `translate(${Math.round(x - 16)}px, ${Math.round(y - 16)}px)`;
      });
    },
  };
}
