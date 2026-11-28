#!/usr/bin/env bash
# 用无头 Chrome（SwiftShader 软件渲染）给指定视角截图
# 用法：./shoot.sh 输出目录 名字 宽,高 hash [场景 id，默认 ginkgo-alley]
# 网址带 ?fx=high：固定最高画质，不做运行时自动降档（软件渲染很慢，不固定的话会降分辨率、关辉光，每次截图都不一样）
set -e
OUT=$1; NAME=$2; SIZE=$3; HASH=$4; SCENE=${5:-ginkgo-alley}
cd "$(dirname "$0")"
PROF=$(mktemp -d)
timeout 150 nice -n 10 google-chrome --headless=new --no-first-run --user-data-dir="$PROF" \
  --use-angle=swiftshader --enable-unsafe-swiftshader --hide-scrollbars \
  --window-size="$SIZE" --virtual-time-budget=4500 \
  --screenshot="$OUT/$NAME.png" "file://$PWD/docs/$SCENE.html?fx=high#$HASH" >/dev/null 2>&1 || echo "失败 $NAME"
rm -rf "$PROF"
