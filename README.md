# 漫画华科

用代码复刻华中科技大学的校园场景。画风是三渲二（动画背景风），四季和昼夜可以切换，每个场景都标出了摄影机位，方便和同机位的实拍对照。

所有几何、材质和纹理都由代码生成，不用 3D 模型、贴图文件或照片。

## 场景

| 场景 | 说明 |
|---|---|
| [银杏道](docs/ginkgo-alley.html) | 两排高大银杏在头顶交汇成金色隧道，浅色水泥小巷铺满落叶，两侧是灰米色老宿舍楼 |
| [西十二玉兰](docs/west12-magnolia.html) | 三月的西十二楼前，一排二乔玉兰和白玉兰开成花墙，绿篱外停满电动车，对面的香樟把树冠伸到路上 |
| [法桐道](docs/forest-road.html) | 东区启明路（推测）：两排斑驳树干的法桐在头顶合成隧道，西边是东操场的绿栅栏，东边是韵苑四栋；路、楼、操场按 OpenStreetMap 的真实位置摆 |
| [亭子荷塘](docs/pavilion.html) | 镜湖西塘（按实拍推断）：红柱翘角的四角攒尖亭立在池中，一串圆汀步弯到北岸；夏天荷叶荷花满塘，冬天下雪，亭顶和汀步一片白，水里映着倒影。水岸、亭位、路和楼按 OpenStreetMap 摆 |
| [东校区雨夜](docs/east-rain-night.html) | 下雨的晚上，东校区图书馆西边那片小商业街（「东校区 cbd」）：楼的轮廓和四米宽的窄巷照 OpenStreetMap 摆，石砖地面积着水，招牌和橱窗在地上拉出彩色倒影，撑伞的人从店门口走过。白天不下雨，按「下雨」可以切换，冬天换成下雪 |

在线访问：开启 GitHub Pages 后，地址是 `https://<用户名>.github.io/manhua-hust/`。主页是一张按 OpenStreetMap 真实数据画的华科漫画地图，场景以图钉的形式标在它们的真实位置上，点图钉进入场景；还没标定位置的场景列在左边「待标定」里，照样能点进去。

## 打开

`docs/` 里的每个 HTML 都是单文件，双击就能打开，不用联网，也不用起服务器。

网址后面可以加 `#季节-时段-机位`，直接打开指定画面：

- 季节：`spring` / `summer` / `autumn` / `winter`
- 时段：`day` / `dusk` / `night`
- 机位：场景里的机位编号（如 `01`），`roam`（漫游）或 `free`（自由视角）
- 东校区雨夜可以再加 `rain` 或 `dry`，指定下不下雨（不加时白天不下、黄昏和夜里下）

例如 `ginkgo-alley.html#winter-night-01`。

在没有 WebGL 的环境里（比如 Claude 桌面 App 的预览面板），页面会改为显示预先渲染的四季静态图。

## 操作

- 拖动旋转，滚轮或双指缩放
- 点数字进入机位：镜头飞到对应位置，旁边给出拍摄建议
- 漫游：镜头沿路走一遍，适合录屏
- 自由：在场景里走动和环顾。电脑上 WASD 或方向键走、拖动转视角（点一下画面可锁定鼠标）、Shift 加速、E/空格升、Q/C 降、滚轮变焦；手机上左下摇杆走、拖动画面转视角、双指变焦，右侧按钮升降；Esc 回全景
- 画风：三渲二、水墨、水彩、青绿轮换（电脑上点底部按钮或按 P，手机上点右上角），切换时一滴墨洇开成新画风；网址加 `?style=ink`、`?style=watercolor` 或 `?style=qinglv` 直接打开指定画风
- 玩法（底部「玩法」按钮，手机在画风按钮下面）
  - 作画（B）：眼前这一幕从白纸起稿、铺色、点睛、落款，约 14 秒画完再活过来；网址加 `?play=painting` 直达
  - 四时同框（T）：同一机位的四季、一日或十二个时刻拼在一张画里，可以拖动接缝、点开某一片、存图；网址加 `?play=foursee` 直达
- 长卷：`scroll.html` 是一幅从右往左展开的青绿手卷「华科四时」，五个场景连成一卷，点景物进对应的 3D 场景
- Esc：回到全景

## 目录

```
engine/              通用引擎
  core.js            入口：渲染器、光照、循环，把各模块串起来
  ctx.js             公共工具：随机数、三渲二材质、临时对象
  season.js          四季和时段
  sky.js             天空和云
  post.js            后处理：墨线描边、丁达尔光束、辉光（网址加 ?fx=high|low|off 切质量）
  artstyle.js        画风开关；styles/ 里每个画风一个文件（水墨 ink、水彩 watercolor、青绿 qinglv），写法见 styles/README.md
  extras/            玩法：作画 painting、四时同框 foursee
  particles.js       飘落的叶子、花瓣、雪、萤火虫
  leaf.js            叶形几何
  ginkgo.js          银杏树冠远近渐变；满地落叶（立体叶片 + 路面落叶层 addLeafLitter）
  building.js        老式宿舍楼
  hall.js            新式教学楼（米黄墙、白窗套、楼梯间、正门雨棚）
  magnolia.js        玉兰：枝头一朵朵杯状花，远看成花簇；四季的花、叶、冬芽；树下落花
  camphor.js         香樟：刷白的树干、圆顶树冠，常绿
  plane.js           法桐（二球悬铃木）：迷彩树皮、杯状主枝、掌状叶和果球；树冠远近渐变；路面落叶、飘叶和春天的飞絮
  rider.js           骑自行车的人（腿在着色器里按曲柄角度现算，会蹬车）
  pavilion.js        中式亭子：攒尖顶（四角或六角）、翘角、瓦垄、红柱、彩画、挂落、坐凳；通用的积雪着色 snowy
  pond.js            池塘：驳岸、三渲二倒影水面、冬天岸边结冰；岸石、圆汀步；四季的荷叶、荷花、莲蓬、枯梗
  props.js           路灯和地面光池、长椅、自行车、电动车、汽车、石碑
  people.js          人物：发型、衣服、背包随种子变化；走路的人有骨骼步态
  lightfx.js         手绘光柱
  storefront.js      一层商铺（橱窗、招牌灯箱和发光字、遮阳棚、卷帘门）和沿街小楼，一条街合成 5 个网格
  wet.js             湿地面：石砖缝、积水、涟漪，招牌和橱窗的竖向拉长倒影、橱窗洒到地上的光
  rain.js            雨丝（冬天换成雪花）、阴天、「下雨 / 下雪」开关
  umbrella.js        撑伞的行人
  nav.js             镜头：全景、机位、漫游
  ui.js              界面：机位按钮、卡片、季节和时段按钮
  template.html      页面外壳
scenes/<场景 id>/
  scene.json         标题、坐标、简介
  layout.js          布局
  spots.js           全景视角、机位、漫游路线
  main.js            入口
  stills/            没有 WebGL 时显示的静态图
  photos/            机位实拍照片（<机位编号>.jpg，构建时内嵌；版权归作者）
map/                 主页地图
  osm/hust.geojson   OpenStreetMap 校区数据
  data.mjs           把 geojson 精简成内嵌数据（坐标换成米、量化到 0.1 米、道路简化、只留分类和名字）
  render.js          Canvas 2D 画漫画地图：楼、路、水面、绿地、操场跑道、校区边界、按缩放显示的地名
  client.js          地图交互、场景图钉和卡片、标定模式
  page.mjs           拼出单文件主页（build.mjs 和标定工具共用）
tools/
  calibrate.mjs      场景位置标定的本地服务
docs/                构建产物（GitHub Pages 从这里发布）
```

## 开发

```bash
npm install
npm run build              # 构建全部场景和主页到 docs/
node build.mjs ginkgo-alley   # 只构建一个场景
node build.mjs --index        # 只重建主页地图（docs/index.html）
node tools/calibrate.mjs      # 在地图上标定场景位置，见下文
./shoot.sh /tmp 截图名 1280,800 autumn-dusk-01   # 无头 Chrome 截图
./make-stills.sh ginkgo-alley                    # 重新渲染兜底静态图，之后再 build 一次
```

## 加一个新场景

1. 复制 `scenes/ginkgo-alley` 为新目录，改 `scene.json`
2. 在 `layout.js` 里用 `engine/` 的模块搭布局：`building`、`plantTrees`、`leafCarpet`、`lanternLamp`、`bench` 等
3. 在 `spots.js` 里定全景视角、机位和漫游路线
4. `npm run build`，再 `./make-stills.sh <场景 id>` 和 `npm run build`

## 真实位置

场景按真实华科布局搭。`map/osm/hust.geojson` 是从 OpenStreetMap 下载的校区数据（`python3 tools/fetch_osm.py` 重新下载），楼的轮廓、路、水面、绿地都在里面。

- `engine/geo.js`：经纬度和场景坐标（米）互相换算。约定：原点在 `{ lat, lon }`，未旋转时 +x 朝东、-z 朝北，`rot` 是场景 -z 轴相对正北的顺时针角（度）
- `tools/osm_extract.py`：按经纬度裁出周围的真实要素，换算成场景坐标写进 `scenes/<id>/osm.json`，同时画一张俯视预览图核对
- 每个场景的 `scene.json` 记录 `geo: { lat, lon, rot }`，主页地图按它放图钉。`geo` 由你在地图上标定（见下一节），不要估个大概填进去

## 在地图上标定场景位置

场景在地图上的位置靠手工对齐：把场景的范围框和框里的楼、路、树行，叠在真实楼的轮廓上对齐，精度能到半米以内、零点几度。

1. 启动标定服务：

   ```bash
   node tools/calibrate.mjs
   ```

   终端里会打印网址，浏览器打开 `http://127.0.0.1:5199/?edit`（只监听本机）。
2. 左边「待标定」里的场景拖到地图上，或者点一下放到当前地图中心。
3. 放大到看清楼的轮廓，对齐：
   - 拖框里任意一处或原点十字：移动，按住的那一点跟着光标走
   - 拖框角上的圆圈：绕框中心旋转，按住 Shift 按 1° 步进；旋转时光标旁边显示角度
   - 方向键：移动 0.5 米，加 Shift 5 米；`[` `]`：转 0.1°，加 Shift 1°；Ctrl+Z 撤销
   - 面板里可以直接改纬度、经度、朝向；左下角显示光标处的经纬度和楼名；觉得地名挡眼可以关掉「显示地名」
   - 金色箭头是场景的 -z 方向（场景主轴），十字是场景原点，框边每 10 米一道刻度
4. 点「保存」（或 Ctrl+S）：写回 `scenes/<id>/scene.json` 的 `"geo"`（别的字段和两空格缩进不动），并自动跑 `node build.mjs --index` 重建主页。
5. `npm run build`（或只跑 `node build.mjs --index`），提交 `scenes/*/scene.json` 和 `docs/index.html`。场景页本身不用重建。

没开服务时也能标：直接打开 `docs/index.html?edit`（或线上主页网址加 `?edit`），这时「保存」变成「复制标定数据」，把 `{ "场景 id": { "lat", "lon", "rot" } }` 复制到剪贴板，同时存在这个浏览器里（下次打开 `?edit` 会自动载入草稿）。回到本机把它存成文件，再写回：

```bash
node tools/calibrate.mjs --apply 标定.json     # 文件名写 - 表示从标准输入读
```

对齐用的参照写在 `scene.json` 里（场景局部坐标，米，和 `layout.js` 一致）：

```json
"extent": { "x": [-17, 17], "z": [-43, 43] },
"landmarks": [
  { "name": "巷子铺装", "kind": "road", "x": 0, "z": 0, "sx": 15.6, "sz": 86 },
  { "name": "西侧银杏", "kind": "tree", "x": -4.3, "z": -33, "x2": -4.3, "z2": 38.4 },
  { "name": "尽头楼", "kind": "building", "x": 0, "z": -39.2, "sx": 30, "sz": 6.6 }
]
```

- `extent`：场景底座的范围，画成范围框；没有时用 40 × 40 米的虚线框代替
- `landmarks`：框里画的示意。带 `sx`、`sz` 的是以 `(x, z)` 为中心、顺着场景坐标轴的矩形（楼、路面、草地）；带 `x2`、`z2` 的是一条线（树行）；只有 `x`、`z` 的是一个点。`kind` 是 `building` / `road` / `green` / `tree`，只影响颜色
- 新场景照这个格式给出 `extent` 和几处 `landmarks`，楼和路越准，标出来越准

## 描边原理

场景先渲染到离屏贴图，再对 1/深度 做二阶差分：平面上为 0，不出线；物体轮廓和折角处差分大，出线。阈值按像素视角归一化，远处和近处的线一样粗。

## 许可

代码以 MIT 许可发布。three.js 同样是 MIT 许可。

`map/osm/` 和各场景的 `osm.json` 来自 OpenStreetMap，© OpenStreetMap contributors，以 [ODbL](https://www.openstreetmap.org/copyright) 许可发布。

`scenes/*/photos/` 里的实拍照片是作者本人拍摄的作品，版权归作者所有，保留所有权利，不适用 MIT 许可；未经许可请勿转载或另作他用。
