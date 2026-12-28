# HoniPlug

Misskey に、管理者が承認して使うプラグインを足す仕組み

サーバー側のコードは WebAssembly の部品として隔離して動かし、画面側のコードはブラウザーで読み込む
AiScript のプラグインとは別の物で、利用者ではなく管理者が入れる

## 責務

- サーバー: プラグインの宣言を読み、管理者の承認を確かめてから、部品を動かして、決めた口だけを貸す
- 画面: 承認して有効にした物の画面側のコードを読み込み、ページやウィジェットの置き場所を貸す
- 組み立て: このディレクトリのソースから、サーバーが読むファイル一式を作る

承認していないプラグインのコードは、サーバーでも画面でも動かない

## 手順書

- [入れる人向け](INSTALL.md): 組み立て、置き場所、環境変数、承認、更新、止め方と消し方
- [作る人向け](AUTHORING.md): マニフェスト、使える口、扱える相手の範囲、互換の決まり、ひな型
- [モゴモゴの通話サーバーを差し替える](plugins/mogomogo/README.md)

## 中身

| 場所 | 中身 |
| --- | --- |
| `build.mjs` | 組み立ての入口 |
| `plugins/` | 各プラグインのサーバー側（`hello` はひな型、`mogomogo` は1つめの本物、ほかは試験用） |
| `client/` | 画面側のライブラリと、モゴモゴの画面 |
| `wit/` | サーバー側の部品とホストの境目 |
| `hosttest/` | ホストの確認に使う道具と試験用プラグイン |

画面の部品を1つの宣言から作るライブラリ [MSIE](https://github.com/ThinaticSystem/multi-surface-interface-exposer) は別のリポジトリで、`client/package.json` がコミットを固定して読む

MSIE の版を上げる時は、`client/package.json` の `msie` の URL のコミット（全桁）を替え、`pnpm install` で `pnpm-lock.yaml` を作り直す
型の定義は `client` の `prepare`（`tools/msie-types.mjs`）が作る。URL で読む依存の側の `prepare` は動かないため

ホスト本体は、サーバーの `packages/backend/src/core/honiplug/` と、画面の `packages/frontend/src/honiplug*.ts` にある
