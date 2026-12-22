#!/bin/bash

# Codespaces の作成時に1回だけ実行する: 依存のインストール、設定ファイルの作成、ビルド、マイグレーション

set -xe

sudo chown node node_modules
git config --global --add safe.directory /workspace
git submodule update --init
pnpm config set store-dir /home/node/.local/share/pnpm/store
pnpm install --frozen-lockfile

/bin/bash .devcontainer/mogomogo/write-config.sh

pnpm build
pnpm migrate
