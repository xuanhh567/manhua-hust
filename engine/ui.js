// 页面界面：机位按钮、机位卡片、季节/时段/漫游按钮、读数条、网址直达、纯净模式、没有 WebGL 时的静态图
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

const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createUI(app, nav, def){
  const { camera, renderer } = app;
  const V = new THREE.Vector3();
  const card = $('card'), cHead = $('cHead'), roamBtn = $('roam'), readout = $('readout'), hintEl = $('hint'), toast = $('toast');
  const groundY = app.groundY ?? 0;
  const phone = typeof matchMedia === 'function' ? matchMedia('(max-width:640px)') : { matches: false };
  let hintSeen = false;   // 用过一次拖动、机位或漫游后，提示条就不再出现

  // ---- 纯净模式（录屏用）：H 键或长按画面切换，切换时短暂提示 ----
  let toastTimer = 0;
  function showToast(text){
    clearTimeout(toastTimer);
    if (!text){ toast.hidden = true; return; }
    toast.textContent = text; toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 1500);
  }
  function toggleClean(){
    const on = document.body.classList.toggle('clean');
    showToast(on ? '纯净画面 · 按 H 或长按画面恢复界面' : '');
  }
  // 长按：手指不动 600 毫秒。拖动（位移超过 8px）、松手或第二根手指按下都会取消，不和旋转缩放抢
  {
    const cv = renderer.domElement;
    let timer = 0, x0 = 0, y0 = 0;
    const down = new Set();   // 画面上按着的手指；松手可能落在别的元素上，所以在 window 上收
    const cancel = () => { clearTimeout(timer); timer = 0; };
    cv.addEventListener('pointerdown', (e) => {
      down.add(e.pointerId);
      cancel();
      if (e.pointerType === 'mouse' || down.size > 1) return;
      x0 = e.clientX; y0 = e.clientY;
      timer = setTimeout(() => { timer = 0; toggleClean(); }, 600);
    });
    addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > 8) cancel(); });
    const up = (e) => { down.delete(e.pointerId); cancel(); };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());   // 安卓长按会弹菜单
  }

  // ---- 机位按钮 ----
  const pinEls = def.spots.map(s => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pin'; b.id = 'pin-' + s.id;
    b.innerHTML = `<b>${esc(s.id)}</b><span>${esc(s.name.split(' · ')[1] || s.name)}</span>`;
    b.setAttribute('aria-label', `机位 ${s.id}：${s.name}`);
    b.addEventListener('click', () => { hintSeen = true; nav.enterSpot(s); });
    $('pins').appendChild(b); return b;
  });
  nav.controls.addEventListener('start', () => { hintSeen = true; });

  // ---- 机位卡片：手机上默认折叠成一行，点卡片头展开 ----
  function setOpen(open){
    card.classList.toggle('open', open);
    if (phone.matches){
      cHead.setAttribute('role', 'button'); cHead.tabIndex = 0;
      cHead.setAttribute('aria-expanded', String(open));
      cHead.setAttribute('aria-controls', 'cTips');
    } else {
      cHead.removeAttribute('role'); cHead.removeAttribute('tabindex'); cHead.removeAttribute('aria-expanded'); cHead.removeAttribute('aria-controls');
    }
  }
  cHead.addEventListener('click', () => { if (phone.matches) setOpen(!card.classList.contains('open')); });
  cHead.addEventListener('keydown', (e) => {
    if (phone.matches && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); setOpen(!card.classList.contains('open')); }
  });
  phone.addEventListener?.('change', () => setOpen(card.classList.contains('open')));

  // 实拍全屏对照：点照片铺满屏幕，再点一下、按 Esc 或点关闭回到漫画画面
  const lb = $('lightbox');
  function openPhoto(src, note){
    $('lbImg').src = src; $('lbImg').alt = note; $('lbNote').textContent = note;
    lb.hidden = false; $('lbClose').focus();
  }
  function closePhoto(){ if (!lb.hidden){ lb.hidden = true; $('cSlot').querySelector('.photo-btn')?.focus(); } }
  lb.addEventListener('click', closePhoto);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !lb.hidden){ e.stopImmediatePropagation(); closePhoto(); } }, true);

  function renderCard(s){
    $('cNum').textContent = s.id;
    $('cName').textContent = s.name;
    $('cTips').innerHTML = s.tips.map(t => `<li>${esc(t)}</li>`).join('');
    const slot = $('cSlot');
    const photo = s.photo || window.__PHOTOS__?.[s.id];
    if (photo){
      slot.classList.add('has-photo');
      const note = s.photoNote || `${s.id} 机位的实拍`;
      slot.innerHTML = `<button type="button" class="photo-btn" aria-label="全屏看实拍：${esc(note)}"><img src="${esc(photo)}" alt="${esc(note)}"></button><span class="photo-note">${esc(note)} · 点开对照</span>`;
      slot.querySelector('.photo-btn').addEventListener('click', () => openPhoto(photo, note));
    } else {
      slot.classList.remove('has-photo');
      slot.textContent = `实拍对照：待放 ${s.id} 机位照片`;
    }
  }

  nav.on('spot', (s) => {
    hintSeen = true;
    renderCard(s);
    setOpen(false);
    card.hidden = false;
    document.body.classList.add('in-spot');
  });
  nav.on('home', () => { card.hidden = true; document.body.classList.remove('in-spot'); });
  nav.on('roam', (on) => {
    // 按钮文字不变，只靠 aria-pressed 的金色底表示正在漫游，dock 宽度不会跳
    roamBtn.setAttribute('aria-pressed', String(on));
    if (on){ hintSeen = true; card.hidden = true; document.body.classList.remove('in-spot'); }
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
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === 'h' || e.key === 'H'){ toggleClean(); return; }
    if (e.key === 'Escape'){
      // 纯净模式下先恢复界面，再按一次才回全景
      if (document.body.classList.contains('clean')){ toggleClean(); return; }
      if (state.mode !== 'orbit'){ if (state.mode === 'roam') nav.setRoam(false); else nav.goHome(); }
    }
  });

  // 网址直达：#季节-时段-机位，机位可以是 01/02/03 或 roam；带 clean 时隐藏界面（截图用）
  function applyHash(){
    const parts = (location.hash || '').slice(1).split('-');
    if (parts.includes('clean')) document.body.classList.add('clean');
    const [se, td, view] = parts;
    if (Object.hasOwn(SEASON, se)) $('s-' + se).click();
    if (Object.hasOwn(TOD, td)) $('t-' + td).click();
    const spot = def.spots.find(x => x.id === view);
    if (spot) nav.enterSpot(spot, true);
    else if (view === 'roam') nav.setRoam(true, 0.18);
  }
  applyHash();
  addEventListener('hashchange', applyHash);
  updateReadout();

  // 每帧摆机位按钮：投影到屏幕，压在 dock 上方，两两避让，再画一根竖线指到地面
  const PIN_CX = 20, PIN_CY = 19, PIN_H = 38;   // 圆心在按钮里的位置、按钮高度（和 template 的 .pin 样式对应）
  const pts = def.spots.map(() => ({ x: 0, y: 0, yg: 0, on: false }));
  return {
    update(){
      const show = state.mode === 'orbit' && !nav.tween;
      const hideHint = !show || hintSeen;
      if (hintEl.hidden !== hideHint) hintEl.hidden = hideHint;
      if (!show){ pinEls.forEach(el => { el.hidden = true; }); return; }
      const W = innerWidth, H = innerHeight, yMax = H - 110;
      def.spots.forEach((s, i) => {
        const p = pts[i];
        V.set(...s.pin).project(camera);
        p.on = !(V.z > 1 || Math.abs(V.x) > 1.05 || Math.abs(V.y) > 1.05);
        if (!p.on) return;
        p.x = (V.x + 1) / 2 * W; p.y = Math.min((1 - V.y) / 2 * H, yMax);
        V.set(s.pin[0], groundY, s.pin[2]).project(camera);
        p.yg = V.z > 1 ? H : (1 - V.y) / 2 * H;
      });
      // 避让：屏幕上挨得太近时，后一个往下挪一格（挪完再和前面的比一遍）；手机上只显示编号圆，横向间距可以小些
      const dxMin = phone.matches ? 44 : 110, dyMin = PIN_H + 2;
      for (let i = 0; i < pts.length; i++){
        if (!pts[i].on) continue;
        for (let j = 0, n = 0; j < i && n < 8; j++){
          if (pts[j].on && Math.abs(pts[i].x - pts[j].x) < dxMin && Math.abs(pts[i].y - pts[j].y) < dyMin){ pts[i].y = pts[j].y + dyMin; j = -1; n++; }
        }
      }
      pts.forEach((p, i) => {
        const el = pinEls[i];
        if (!p.on){ el.hidden = true; return; }
        el.hidden = false;
        const top = p.y - PIN_CY;
        const stem = THREE.MathUtils.clamp(p.yg - (top + PIN_H - 2), 0, H - top - PIN_H);
        el.style.transform = `translate(${Math.round(p.x - PIN_CX)}px, ${Math.round(top)}px)`;
        el.style.setProperty('--stem', Math.round(stem) + 'px');
      });
    },
  };
}
