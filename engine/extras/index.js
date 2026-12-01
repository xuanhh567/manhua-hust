// 玩法：接管画面一段时间的小功能（自动作画、四时同框……）。一个玩法一个文件，在这里登记
// 按钮「玩法」点开是一张小菜单（桌面在 dock 里，手机在右上角画风按钮下面）；每个玩法也有自己的快捷键；Esc 或再点一次结束
//
// 玩法模块：
//   export default {
//     id, label, key: 'B', note: '菜单里的一行说明',
//     create(app, tools){ return { start(), stop(), key?(e) → 处理了返回 true } },
//   }
//   start()：开始。要接管画面就设 app.director = (dt, T) => {...}（自己调 app.draw({ target }) 和 tools.post），要定住镜头和动画设 app.frozen = true
//   stop()：收尾，必须把 app.director / app.frozen 还原、释放贴图。自己演完时调 tools.done()（会再调 stop）
//   tools：{ post, toast(text), done(), bar(html) → 底部操作条元素（stop 时自动收起） }
// 网址加 ?play=<id> 打开页面后自动开始（录屏、分享用）
import painting from './painting.js';
import foursee from './foursee.js';

export const EXTRAS = [painting, foursee];

export function createExtras(app, ui){
  const $ = (id) => document.getElementById(id);
  const btn = $('extras'), menu = $('extras-menu'), dock = document.querySelector('.dock');
  if (!btn || !menu) return null;
  const phone = typeof matchMedia === 'function' ? matchMedia('(max-width:640px)') : { matches: false };
  const bar = $('play-bar');
  let active = null, live = null;
  const tools = {
    post: app.post,
    toast: ui.toast,
    done(){ stop(); },
    bar(html){ bar.innerHTML = html; bar.hidden = false; return bar; },
  };
  const made = {};
  function stop(){
    if (!active) return;
    const l = live; active = live = null;
    l.stop();
    bar.hidden = true; bar.innerHTML = '';
    document.body.classList.remove('playing');
    delete document.body.dataset.play;
    sync();
  }
  function start(x){
    if (active === x){ stop(); return; }
    stop(); open(false);
    try { made[x.id] ||= x.create(app, tools); } catch (e){ ui.toast(`这台设备放不了「${x.label}」`); return; }
    active = x; live = made[x.id];
    document.body.classList.add('playing'); document.body.dataset.play = x.id;
    sync();
    if (live.start() === false) stop();
  }
  // 菜单
  menu.innerHTML = EXTRAS.map(x => `<button type="button" role="menuitem" data-extra="${x.id}"><b>${x.label}</b><kbd>${x.key}</kbd><span>${x.note}</span></button>`).join('');
  function open(on){
    menu.hidden = !on; btn.setAttribute('aria-expanded', String(on));
    if (on) menu.querySelector('button')?.focus({ preventScroll: true });
  }
  function sync(){ btn.setAttribute('aria-pressed', String(!!active)); btn.textContent = active ? '结束' : '玩法'; }
  btn.addEventListener('click', () => { if (active) stop(); else open(menu.hidden); });
  menu.addEventListener('click', (e) => { const b = e.target.closest('[data-extra]'); if (b) start(EXTRAS.find(x => x.id === b.dataset.extra)); });
  addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) open(false); });
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === 'Escape'){
      if (!menu.hidden){ open(false); btn.focus(); e.stopImmediatePropagation(); return; }
      if (active){ stop(); e.stopImmediatePropagation(); return; }
    }
    if (live?.key?.(e)){ e.stopImmediatePropagation(); e.preventDefault(); return; }
    const x = EXTRAS.find(x => x.key.toLowerCase() === e.key.toLowerCase());
    if (x) start(x);
  }, true);
  // 手机上 dock 满了，挪到右上角画风按钮下面
  const place = () => { (phone.matches ? document.body : dock).append(btn); };
  place(); phone.addEventListener?.('change', place);
  sync();
  let auto = null;
  try { auto = /[?&]play=([a-z]+)/.exec(location.search)?.[1]; } catch (e){}
  const ax = EXTRAS.find(x => x.id === auto);
  if (ax) app.onReady(() => start(ax));
  return { start: (id) => start(EXTRAS.find(x => x.id === id)), stop, active: () => active?.id || null };
}
