#!/bin/sh
# 画面の木の写しを work/ に作って、入れ物の試験を流す（install しない。zod と lit は NODE_MODULES を読むだけ。束ねる前の側とライブラリが使う）。
# 使い方: sh test/run.sh <サーバー側の manifest.json と WASM がある所> [画面の木の根]
set -eu
cd "$(dirname "$0")/.."
SERVER_DIR=$(cd "${1:?サーバー側の入れ物の場所}" && pwd)
TREE=${2:-..}
rm -rf ../work/tree
mkdir -p ../work/tree/node_modules
for part in adapter app core host kit schema shared tools package.json; do cp -r "$TREE/$part" ../work/tree/; done
for name in zod lit lit-html lit-element @lit @lit-labs; do
  ln -s "${NODE_MODULES:-../node_modules}/$name" "../work/tree/node_modules/$name"
done
TREE_COPY=$(cd ../work/tree && pwd) SERVER_DIR=$SERVER_DIR node --test test/package.test.js
