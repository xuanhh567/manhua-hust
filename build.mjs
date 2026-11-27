// 构建：scenes/<id>/main.js + three.js 打包成一个 IIFE，内联进 engine/template.html
//   docs/<id>.html        可双击打开的离线单文件，也是 GitHub Pages 页面
//   docs/index.html       场景目录
//   dist/<id>.artifact.html  去掉文档外壳的版本（发布成 Claude Artifact 用）
// 用法：node build.mjs [场景 id ...]，不带参数时构建全部场景
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';

const only = process.argv.slice(2);
const ids = readdirSync('scenes').filter(d => existsSync(`scenes/${d}/scene.json`) && (!only.length || only.includes(d)));
const template = readFileSync('engine/template.html', 'utf8');
mkdirSync('docs', { recursive: true }); mkdirSync('dist', { recursive: true });
const metas = [];
for (const id of ids){
  const meta = JSON.parse(readFileSync(`scenes/${id}/scene.json`, 'utf8'));
  const r = await build({ entryPoints: [`scenes/${id}/main.js`], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none' });
  const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  // 没有 WebGL 时显示的四季静态图（make-stills.sh 生成）
  const stills = {};
  const sd = `scenes/${id}/stills`;
  if (existsSync(sd)) for (const f of readdirSync(sd)) if (f.endsWith('.jpg')) stills[f.slice(0, -4)] = 'data:image/jpeg;base64,' + readFileSync(`${sd}/${f}`).toString('base64');
  // 机位实拍照片（scenes/<id>/photos/<机位编号>.jpg）
  const photos = {};
  const pd = `scenes/${id}/photos`;
  if (existsSync(pd)) for (const f of readdirSync(pd)) if (f.endsWith('.jpg')) photos[f.slice(0, -4)] = 'data:image/jpeg;base64,' + readFileSync(`${pd}/${f}`).toString('base64');
  const html = template
    .replaceAll('{{TITLE}}', meta.title).replaceAll('{{H1}}', meta.h1).replaceAll('{{SUB}}', meta.sub).replaceAll('{{COORDS}}', meta.coords)
    .replace('<script>/*__BUNDLE__*/</script>', () => `<script>window.__STILLS__=${JSON.stringify(stills)};window.__PHOTOS__=${JSON.stringify(photos)};</script>\n<script>${js}</script>`);
  writeFileSync(`docs/${id}.html`, html);
  const head = html.slice(html.indexOf('<title>'), html.indexOf('</head>'));
  const body = html.slice(html.indexOf('<body>') + 6, html.lastIndexOf('</body>'));
  writeFileSync(`dist/${id}.artifact.html`, head.trim() + '\n' + body.trim() + '\n');
  // 目录页缩略图：scene.json 的 thumb 指定用哪张静态图（如 spring-day），缺省用秋天黄昏
  const tf = `${sd}/${meta.thumb || 'autumn-dusk'}.jpg`;
  metas.push({ ...meta, thumb: existsSync(tf) ? `data:image/jpeg;base64,${readFileSync(tf).toString('base64')}` : '' });
  console.log(`写出 docs/${id}.html ${(html.length / 1024).toFixed(0)} KB`);
}
// 场景目录页
if (!only.length){
  const all = readdirSync('scenes').filter(d => existsSync(`scenes/${d}/scene.json`)).map(d => JSON.parse(readFileSync(`scenes/${d}/scene.json`, 'utf8')));
  const cards = all.map(m => {
    const t = metas.find(x => x.id === m.id)?.thumb || '';
    return `<a class="card" href="${m.id}.html">${t ? `<img src="${t}" alt="${m.title}的渲染画面">` : ''}<span class="t">${m.title}</span><span class="d">${m.description}</span></a>`;
  }).join('\n');
  writeFileSync('docs/index.html', `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>漫画华科</title>
<style>
:root{--paper:#fbf5e6;--ink:#2b211d;--muted:#6f5f52;--gold:#f0b429}
body{margin:0;background:var(--paper);color:var(--ink);font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif}
main{max-width:1040px;margin:0 auto;padding:40px max(16px,env(safe-area-inset-left,0px)) 60px max(16px,env(safe-area-inset-right,0px))}
h1{font-size:40px;margin:0 0 6px;letter-spacing:.06em}
p.lead{margin:0 0 28px;color:var(--muted);max-width:60ch;line-height:1.7}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px}
.card{display:flex;flex-direction:column;gap:6px;text-decoration:none;color:inherit;background:#fff;border:2px solid var(--ink);border-radius:10px;box-shadow:3px 3px 0 var(--ink);overflow:hidden;padding-bottom:14px}
.card img{width:100%;aspect-ratio:16/10;object-fit:cover;border-bottom:2px solid var(--ink)}
.card .t{font-weight:700;font-size:18px;padding:4px 14px 0}.card .d{font-size:14px;color:var(--muted);padding:0 14px;line-height:1.6}
.card:hover{background:#fff8e2}
</style></head><body><main>
<h1>漫画华科</h1>
<p class="lead">用代码复刻华中科技大学的校园场景：三渲二画风，四季和昼夜可切换，每个场景都标出了摄影机位。</p>
<div class="grid">
${cards}
</div>
</main></body></html>
`);
  console.log('写出 docs/index.html');
}
