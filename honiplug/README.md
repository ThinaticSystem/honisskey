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

## 中身

| 場所 | 中身 |
| --- | --- |
| `build.ts` | 組み立ての入口 |
| `test.ts` | サーバーの要る試験の入口。各プラグインの `test/setups.ts` を読んで動かす |
| `plugins/` | 各プラグイン。サーバー側（`guest/`）、画面側（`screen/`）と試験（`test/`）、宣言と訳語<br>`hello` はひな型。ほかは、それぞれの `README.md` |
| `wit/` | サーバー側の部品とホストの境目 |
| `tsconfig.screen.json`、`eslint.config.mjs` | 画面側の検査。`pnpm --filter frontend lint:honiplug` |

ホスト本体は、このディレクトリの外にある

- サーバー: `packages/backend/src/core/honiplug/`（中の地図は `HoniPlugService.ts` の先頭）
- 画面: `packages/frontend/src/honiplug/`（読み込みと一生は `plugins.ts`、置き場所は `slots.ts`、プラグインに渡す口は `host.ts`）
- 画面を描く部品: `packages/honiplug-kit/`  
  Vue で書くのはここだけ。`components/` は、本体と共用のボタンなど。`surface/` は、宣言の状態と操作を描く。`places/` は、置き場所ごとの並べ方

宣言のライブラリ [MSIE](https://github.com/ThinaticSystem/multi-surface-interface-exposer) は別のリポジトリで、`packages/honiplug-kit/package.json` がコミットを固定して読む  
版を上げる時は、`msie` の URL のコミット（全桁）を替えて `pnpm install` する
