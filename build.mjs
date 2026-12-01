// 构建：scenes/<id>/main.js + three.js 打包成一个 IIFE，内联进 engine/template.html
//   docs/<id>.html        可双击打开的离线单文件，也是 GitHub Pages 页面
//   docs/index.html       主页：真实华科的漫画地图，场景图钉（map/page.mjs）
//   docs/scroll.html      长卷「华科四时」（scroll/page.mjs）
//   dist/<id>.artifact.html  去掉文档外壳的版本（发布成 Claude Artifact 用）
// 用法：node build.mjs [场景 id ...]，不带参数时构建全部场景、主页和长卷；node build.mjs --index 只重建主页，--scroll 只重建长卷
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';

const only = process.argv.slice(2);
const ids = readdirSync('scenes').filter(d => existsSync(`scenes/${d}/scene.json`) && (!only.length || only.includes(d)));
const template = readFileSync('engine/template.html', 'utf8');
mkdirSync('docs', { recursive: true }); mkdirSync('dist', { recursive: true });
const metas = [];
// 场景里 import 的 osm.json 打包前瘦身：标签只留布局会用到的几项，商业场所去掉名字，
// 这样单文件 HTML 里不会带上 OSM 里的真实品牌名（7-Eleven 之类），也小一些
const KEEP_TAGS = new Set(['building', 'building:levels', 'leisure', 'bridge', 'natural', 'water', 'waterway', 'landuse', 'layer', 'highway', 'footway', 'sport', 'surface']);
const SHOPPY = new Set(['fast_food', 'cafe', 'bar', 'pub', 'bank', 'atm', 'fuel', 'pharmacy', 'restaurant', 'ice_cream']);
const slimOsm = { name: 'slim-osm', setup(b){
  b.onLoad({ filter: /osm\.json$/ }, (args) => {
    const d = JSON.parse(readFileSync(args.path, 'utf8'));
    for (const f of d.features || []){
      const t = f.tags || {};
      if (Object.keys(t).some(k => k.startsWith('brand')) || t.shop || SHOPPY.has(t.amenity)) f.name = null;
      f.tags = Object.fromEntries(Object.entries(t).filter(([k]) => KEEP_TAGS.has(k)));
    }
    return { contents: JSON.stringify(d), loader: 'json' };
  });
} };
for (const id of ids){
  const meta = JSON.parse(readFileSync(`scenes/${id}/scene.json`, 'utf8'));
  const r = await build({ entryPoints: [`scenes/${id}/main.js`], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none', plugins: [slimOsm] });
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
// 主页：真实华科的漫画地图（map/page.mjs），场景按 scene.json 的 geo 放图钉，没有 geo 的列在「待标定」里
// 不带参数，或带 --index 时生成（node build.mjs --index 只重建主页，标定工具保存后就是这么调的）
if (!only.length || only.includes('--index')){
  const { renderMapPage } = await import('./map/page.mjs');
  const page = await renderMapPage({ root: '.' });
  writeFileSync('docs/index.html', page);
  console.log(`写出 docs/index.html ${(page.length / 1024).toFixed(0)} KB`);
}
// 长卷「华科四时」（scroll/page.mjs）：底图是 tools/scroll-shoot.mjs 截、tools/scroll-paint.py 画好的切片，这里只拼页面
if ((!only.length || only.includes('--scroll')) && existsSync('scroll/img/meta.json')){
  const { renderScrollPage } = await import('./scroll/page.mjs');
  const page = await renderScrollPage({ root: '.' });
  writeFileSync('docs/scroll.html', page);
  console.log(`写出 docs/scroll.html ${(page.length / 1024).toFixed(0)} KB`);
}
