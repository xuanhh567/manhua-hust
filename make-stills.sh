#!/usr/bin/env bash
# 渲染兜底用的四季静态图（不带界面），存到 scenes/<id>/stills/，build 时会内嵌进页面
# 用法：./make-stills.sh [场景 id，默认 ginkgo-alley]
# 截图走 shoot.sh，网址带 ?fx=high（固定最高画质，不自动降档），静态图和以前一样
set -e
cd "$(dirname "$0")"
SCENE=${1:-ginkgo-alley}
mkdir -p "scenes/$SCENE/stills"
TMP=$(mktemp -d)
for v in spring-day summer-day autumn-dusk winter-night; do
  ./shoot.sh "$TMP" "$v" 1280,800 "$v-home-clean" "$SCENE"
  ffmpeg -v error -y -i "$TMP/$v.png" -q:v 4 "scenes/$SCENE/stills/$v.jpg"
done
rm -rf "$TMP"; ls -la "scenes/$SCENE/stills"
