#!/bin/sh
# 画面の木の写しを work/ に作って、入れ物の試験を流す（install しない。msie・zod・lit は NODE_MODULES を読むだけ。束ねる前の側とライブラリが使う）。
# 使い方: sh test/run.sh <サーバー側の manifest.json と WASM がある所> [画面の木の根]
set -eu
cd "$(dirname "$0")/.."
SERVER_DIR=$(cd "${1:?サーバー側の入れ物の場所}" && pwd)
TREE=${2:-..}
rm -rf ../work/tree
mkdir -p ../work/tree/node_modules
for part in adapter app host kit shared tools package.json; do cp -r "$TREE/$part" ../work/tree/; done
# 依存は、場所を絶対にして指す（相対のままだと、写しの中からは辿れない）
MODULES=$(cd "${NODE_MODULES:-../node_modules}" && pwd)
for name in msie zod lit; do
  ln -s "$MODULES/$name" "../work/tree/node_modules/$name"
done
TREE_COPY=$(cd ../work/tree && pwd) SERVER_DIR=$SERVER_DIR node --test test/package.test.js
