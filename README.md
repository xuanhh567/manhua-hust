# 漫画华科

用代码复刻华中科技大学的校园场景。画风是三渲二（动画背景风），四季和昼夜可以切换，每个场景都标出了摄影机位，方便和同机位的实拍对照。

所有几何、材质和纹理都由代码生成，不用 3D 模型、贴图文件或照片。

## 场景

| 场景 | 说明 |
|---|---|
| [银杏道](docs/ginkgo-alley.html) | 两排高大银杏在头顶交汇成金色隧道，浅色水泥小巷铺满落叶，两侧是灰米色老宿舍楼 |
| [西十二玉兰](docs/west12-magnolia.html) | 三月的西十二楼前，一排二乔玉兰和白玉兰开成花墙，绿篱外停满电动车，对面的香樟把树冠伸到路上 |
| [东校区雨夜](docs/east-rain-night.html) | 下雨的晚上，东校区图书馆西边那片小商业街（「东校区 cbd」）：楼的轮廓和四米宽的窄巷照 OpenStreetMap 摆，石砖地面积着水，招牌和橱窗在地上拉出彩色倒影，撑伞的人从店门口走过。白天不下雨，按「下雨」可以切换，冬天换成下雪 |

在线访问：开启 GitHub Pages 后，地址是 `https://<用户名>.github.io/manhua-hust/`。

## 打开

`docs/` 里的每个 HTML 都是单文件，双击就能打开，不用联网，也不用起服务器。

网址后面可以加 `#季节-时段-机位`，直接打开指定画面：

- 季节：`spring` / `summer` / `autumn` / `winter`
- 时段：`day` / `dusk` / `night`
- 机位：场景里的机位编号（如 `01`），或 `roam`（漫游）
- 东校区雨夜可以再加 `rain` 或 `dry`，指定下不下雨（不加时白天不下、黄昏和夜里下）

例如 `ginkgo-alley.html#winter-night-01`。

在没有 WebGL 的环境里（比如 Claude 桌面 App 的预览面板），页面会改为显示预先渲染的四季静态图。

## 操作

- 拖动旋转，滚轮或双指缩放
- 点数字进入机位：镜头飞到对应位置，旁边给出拍摄建议
- 漫游：镜头沿路走一遍，适合录屏
- Esc：回到全景

## 目录

```
engine/              通用引擎
  core.js            入口：渲染器、光照、循环，把各模块串起来
  ctx.js             公共工具：随机数、三渲二材质、临时对象
  season.js          四季和时段
  sky.js             天空和云
  post.js            后处理：墨线描边、丁达尔光束、辉光（网址加 ?fx=high|low|off 切质量）
  particles.js       飘落的叶子、花瓣、雪、萤火虫
  leaf.js            叶形几何
  ginkgo.js          银杏树冠远近渐变；满地落叶（立体叶片 + 路面落叶层 addLeafLitter）
  building.js        老式宿舍楼
  hall.js            新式教学楼（米黄墙、白窗套、楼梯间、正门雨棚）
  magnolia.js        玉兰：枝头一朵朵杯状花，远看成花簇；四季的花、叶、冬芽；树下落花
  camphor.js         香樟：刷白的树干、圆顶树冠，常绿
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
docs/                构建产物（GitHub Pages 从这里发布）
```

## 开发

```bash
npm install
npm run build              # 构建全部场景到 docs/
node build.mjs ginkgo-alley   # 只构建一个场景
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
- 每个场景的 `scene.json` 记录 `geo: { lat, lon, rot }`，主页地图按它放图钉

## 描边原理

场景先渲染到离屏贴图，再对 1/深度 做二阶差分：平面上为 0，不出线；物体轮廓和折角处差分大，出线。阈值按像素视角归一化，远处和近处的线一样粗。

## 许可

代码以 MIT 许可发布。three.js 同样是 MIT 许可。

`map/osm/` 和各场景的 `osm.json` 来自 OpenStreetMap，© OpenStreetMap contributors，以 [ODbL](https://www.openstreetmap.org/copyright) 许可发布。

`scenes/*/photos/` 里的实拍照片是作者本人拍摄的作品，版权归作者所有，保留所有权利，不适用 MIT 许可；未经许可请勿转载或另作他用。
