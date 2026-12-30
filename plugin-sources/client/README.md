# 画面側

1つの宣言（MSIE の `app()`）を Misskey の画面に出すライブラリと、その上に作ったモゴモゴの画面

## 中身

| 場所 | 中身 |
| --- | --- |
| `adapter/` | 宣言を、ホストの差し込み口（ページ、ウィジェット、設定など）へ載せる<br>ホストとの約束の型は `misskey.contract.js`、部品との約束は `misskey/parts.contract.js` |
| `kit/misskey/` | 本家の見た目の部品と、その CSS（部品1つに1ファイル）<br>どの部品を何に当てるかは `style.js`、宣言に書く印は `vocabulary.js` |
| `host/` | アダプターと部品を組み立てて、本物のホストに渡す入口<br>本体が束ねるのは `misskey.library.js`。偽のホストもここ |
| `app/mogomogo/` | モゴモゴの画面。宣言は `app.js`、サーバーと端末につなぐ所は `infra/`、入れ物を作る所は `package/`<br>サーバー側は [`../plugins/mogomogo/`](../plugins/mogomogo/README.md) |
| `tools/` | 型の定義を作る道具と、プラグインの束からライブラリを外す道具 |
| `test-browser/` | ブラウザーの試験の土台と、試験用のページ |

## 読み込みの向き

`app` → `host` → `adapter`、`kit`
`kit` が `adapter` から読むのは、約束（`*.contract.js`）だけ。`adapter` は `kit` を読まない

プラグインの宣言が読むのは `msie`、`zod`、`kit/misskey/vocabulary.js` だけ
ホストに載せる `host/misskey.js` を読むのは、入口の `package/entry.js` だけにする（試験は別）

本番の束は、ライブラリを含まない
本体が読み込んだライブラリを、`tools/plugin-library/` の置き換えを通して使う

## 試験

試験は、確かめるファイルの隣に置く

| 名前 | 中身 |
| --- | --- |
| `<名前>.test.js` | `<名前>.js` の試験 |
| `<名前>.<場面>.test.js` | 同じファイルの試験のうち、場面で分けた物 |
| `*.page.test.js` | 1つのページを通しで動かす試験 |
| `*.fixture.js` | 試験の道具（本番のコードからは読まない） |
| `package.test.mjs` | でき上がった入れ物の試験。組み立てたサーバー側が要るので、`test` では流れない名前にしてある |

リポジトリの一番上で:

```sh
pnpm --filter honiplug-client lint
pnpm --filter honiplug-client test   # Chromium を使う。場所は PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH で替えられる
```

入れ物の試験は、サーバー側を先に組み立てる:

```sh
(cd plugin-sources/plugins && node build.mjs /tmp/server mogomogo)
sh plugin-sources/client/app/mogomogo/package/test/run.sh /tmp/server/mogomogo
```
