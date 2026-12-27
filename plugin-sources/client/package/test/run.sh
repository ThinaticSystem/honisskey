#!/bin/sh
# 画面の木の写しを work/ に作って、入れ物の試験を流す（install しない。zod と lit は NODE_MODULES を読むだけ。束ねる前の側とライブラリが使う）。
# 使い方: sh test/run.sh [画面の木の根]
set -eu
cd "$(dirname "$0")/.."
TREE=${1:-..}
rm -rf ../work/tree
mkdir -p ../work/tree/node_modules
for part in adapter app core host kit schema shared test-browser tools package.json; do cp -r "$TREE/$part" ../work/tree/; done
for name in zod lit lit-html lit-element @lit @lit-labs; do
  ln -s "${NODE_MODULES:-../node_modules}/$name" "../work/tree/node_modules/$name"
done
TREE_COPY=$(cd ../work/tree && pwd) node --test test/package.test.js
