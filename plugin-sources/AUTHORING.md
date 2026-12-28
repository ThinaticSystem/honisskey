# HoniPlug のプラグインを作る

プラグインは、`manifest.json`（何をするかの宣言）と、サーバー側の部品、画面側のコード、訳語でできている
サーバー側と画面側は、どちらかだけでもよい

ホストは、宣言にある物だけを貸す
管理者は、その宣言を読んで承認する

## ひな型から始める

[`plugins/hello/`](plugins/hello) は、API を1つ、ページを1つ持つ最小のプラグイン

```text
plugins/hello/
  manifest.json
  guest/plugin.ts         サーバー側
  client/index.js         画面側
  locale.ja-JP.json
  locale.en-US.json
```

```sh
node plugin-sources/build.mjs hello      # plugins/hello/ にできる
```

自分の物にする時は、ディレクトリを複製して、名前を置き換える

- ディレクトリの名前、`manifest.json` の `id`
- API の名前の頭（`hello/…`）、ページの経路、訳語

組み立てて、[入れる手順](INSTALL.md)の「承認」を行う
画面があるので、サーバーに `HONIPLUG_ALLOW_CLIENT_CODE=1` が要る

画面側は、素の JavaScript（ES モジュール）をそのまま配る
ほかのファイルは `./` で読み込み、バンドルが要る時は作る人がする
サーバー側は TypeScript で、`plugins/build.mjs` が1つの部品にまとめる

## マニフェストの項目

`apiVersion`（1）、`id`、`version` は必須
知らない項目を書くと、読み込まない

| 項目 | 中身 |
| --- | --- |
| `id` | 小文字の英数字と `-`、32文字まで<br>名前の頭や環境変数に使うので、後から変えない |
| `description` | 説明<br>訳語に書く時は省く |
| `icon` | 一覧に出す絵（`ti ti-…`） |
| `component` | サーバー側の WASM（`plugin.component.wasm`） |
| `client` | 画面側（下の表） |
| `config` | 管理者の設定の型（JSON Schema の一部）<br>秘密の項目は `"secret": true` |
| `requires` | 埋まるまで使えない設定の道筋 |
| `upstreams` | 外へ通信する相手<br>`name`、`defaultBaseUrl`、`timeoutMs`（100〜30000）、`baseUrlConfig`、`secretHeader` |
| `endpoints` | API<br>`<id>/…` か `admin/<id>/…` |
| `channels` | 全員向けのリアルタイムのイベント |
| `userEvents` | 本人の画面へ送るイベントと、送れる相手（`to`） |
| `policies` | ロールの許可<br>名前は `<id>:<name>` になる |
| `moderationLogTypes` | モデログに記録する操作の名前 |
| `achievements` | 追加する実績 |
| `timers` | 繰り返し動かす処理の間隔（秒） |
| `subscribes` | 本体のイベント（`userSuspended`、`userDeleted`、`blockingDeleted`） |
| `userSettings` | 利用者ごとの設定の型 |

`component` が無い時は、`endpoints` などのサーバー側の項目は書けない

### endpoints

| 項目 | 中身 |
| --- | --- |
| `params` | 必須<br>引数の型<br>`format: "misskey:id"` は利用者の id |
| `requireCredential`、`requireModerator`、`requireAdmin` | 呼べる人 |
| `permission` | `read`・`write`・`write:admin`<br>`<permission>:plugin:<id>` の権限になる |
| `limit` | `durationMs` の間に `max` 回まで<br>混雑（`PLUGIN_BUSY`）で動かなかった呼び出しは数えない |
| `errors`、`unavailableError` | 断る時の code、id、message |
| `whenDisabled` | 無効の時: `reject`（既定）・`run-if-configured`・`run` |
| `reachableForSec` | 呼んだ人を、この秒数だけ相手にできる（1時間まで<br>ログインが必要な `write` だけ） |

`admin/…` は、`requireModerator` か `requireAdmin` が要る

### client

| 項目 | 中身 |
| --- | --- |
| `apiVersion` | 1 |
| `entry` | `client/` の下の `.js`<br>`launch(host)` を export する |
| `load` | 読む時<br>`signedIn`・`signedOut` に `start`（起動の時）・`shown`（画面が出た後）・`opened`（開いた時）<br>`signedOut` は `never` も選べる<br>省くと `start` |
| `pages` | `path`、`replace`、`alternatives`、`titles`、`navigation`（`before`、`policies`） |
| `widgets` | `name`、`titles`、`page`、`policies` |
| `timelineButton` | タイムラインの見出し（チャンネルの右）のボタン。ログイン中だけ<br>`policies`（持つ人にだけ出す）。絵は `icon`、名前は `title`。並びは管理画面の「並び順」 |
| `uses` | 使う場所と機能<br>管理者に見せる申告 |
| `coreApi` | プラグインの API のほかに呼ぶ本体の API<br>申告 |

`uses` と `coreApi` はサーバーが強制しない
画面側のコードは開いた人の権限で動くので、申告と違うことはしない

### 訳語

`locale.<言語>.json` の `_manifest` に、`title`、`description`、`names`（`titles` の鍵の文）、`config`（設定の項目の `title` と `description`）、`permissions`、`policies`、`moderationLogTypes`、`achievements` を書く
`_manifest` の外の鍵は、画面側のコードが自分で使える

## サーバー側の口

境目は [`wit/world.wit`](wit/world.wit)（`honiplug:host@0.2.0`）

部品は次を export する

- `init()`、`shutdown()`
- `handleRequest(endpoint, callerId, params)`  
  返り値は JSON の文字列
- `onEvent(name, payload)`、`onTimer(name)`

ホストから import できるもの

| 口 | 役割 |
| --- | --- |
| `kv`、`scored-index` | プラグインの保存域（Valkey）<br>期限付き |
| `events` | 画面へイベントを送る |
| `users` | 利用者の有無と、呼び出した人に見える利用者の情報 |
| `policies` | 呼び出した人の、このプラグインのロールの値 |
| `config` | 設定と、その有無<br>秘密は環境変数の名前だけ |
| `user-settings` | 利用者ごとの設定 |
| `moderation` | モデログ（モデレーター向けの API の中だけ） |
| `http-out` | `upstreams` に書いた相手への HTTP |
| `logger` | サーバーのログ |

ファイル、ソケット、DB には触れない

データを削除した後は、削除の前の承認で走っている呼び出しの `kv`、`scored-index` への書き込みは残らない（`kv` の `set` は書かなかったと返す）

## 画面側の口

`launch(host)` に渡る `host`

| 口 | 役割 |
| --- | --- |
| `page`、`navigation`、`widget`、`persistent` | ページ、ナビの項目、ウィジェット、どのページにも残る面 |
| `timelineButton` | 宣言したタイムラインのボタンに、押すと開く小さな窓の中身を足す（`title`、`mount`） |
| `noteMenu`、`place` | ノートのメニュー、アバターや利用者のページの決まった置き場所 |
| `settings` | 設定 → HoniPlug の、プラグインごとのページ |
| `api`、`stream`、`account`、`watchAccount` | このサーバーの API とイベント、自分のロールと設定 |
| `pollingIntervalInMs` | `stream` が使えない利用者が、取り直す間隔 |
| `dialog`、`toast`、`tooltip` | 本体の窓、知らせ、吹き出し |
| `knowUsers`、`part` | 本体の部品（アバター、利用者の名前）を借りる |
| `storage`、`tips` | 利用者ごとの保存、ヒントの既読 |
| `navigate`、`pathOf`、`titleOf`、`openLink` | ページを移る<br>経路と題は、管理者の選び直しを反映する |
| `user`、`language`、`origin`、`token`、`animation` | 使っている人と画面の状態 |
| `claimAchievement`、`watchDisabled` | 実績、無効にされた時の後片付け |

`page` と `widget` の `mount(container)` は、外す時の関数を返す  
`timelineButton` の `mount` は、初めて窓を開いた時に1回だけ呼び、窓を閉じても外さない  
マニフェストに書いていないページとウィジェットは、記録して無視する
無効にされたら、`watchDisabled` で通信や再生を止める

## 扱える相手の範囲

利用者を指す口は、次の相手にだけ効く

| 範囲 | 相手 | 使える所 |
| --- | --- | --- |
| `caller` | 呼び出した本人 | 見る、送る |
| `subject` | `params` の `misskey:id` と、本体のイベントに出る利用者 | 見る<br>イベントの中では、1人へのチャンネルの送信も |
| `reachable` | `reachableForSec` の付いた API を、その秒数の内に呼んだ人 | 見る、送る |

- タイマーは本人が居ないので、`reachable` だけが相手になる
- ブロックや、訪問者への公開の範囲は、ホストが守る
- 範囲の外の id は落とすか断る  
  プラグインは、相手を自由に指せない
- 広げる時は、マニフェストで宣言して、管理者の承認を受ける

## 互換の決まり

- `apiVersion` が合わない物は、読まない（画面側は起こさない）
- サーバー側の部品は、`honiplug:host@0.2.0` に合わせて組み立てる  
  WIT が変われば、組み立て直す
- マニフェストに知らない項目があれば読まないので、新しい項目を使うには、新しいホストが要る
- 宣言・部品・画面・訳語のどれかが変われば、管理者の再承認が要る
- `id`、ページの `path`、ウィジェットの `name` は、利用者の保存の鍵に入るので、後から変えない
- 保存した値（`kv`、利用者の設定）の形を変える時は、古い値を読めるようにする

## 大きさの上限

`manifest.json` は 64 KiB、WASM は 64 MiB、`client/` は 256 ファイル・16 MiB まで
呼び出し1回で扱う値にも上限があり、超えると断る
数は `packages/backend/src/core/honiplug/plugin-budget.ts` にまとめてある
