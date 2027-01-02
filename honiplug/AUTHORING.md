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
  screen/hello.ts         画面が見せる物とできることの宣言（MSIE）
  screen/index.ts         画面側の入口。宣言の物をどこに出すか
  assets/icon.svg         絵。client/assets/ に入る
  test/server/            サーバーの試験
  locale.ja-JP.json
  locale.en-US.json
```

```sh
node honiplug/build.ts hello      # honiplug-plugins/hello/ にできる
```

自分の物にする時は、ディレクトリを複製して、名前を置き換える

- ディレクトリの名前、`manifest.json` の `id`
- API の名前の頭（`hello/…`）、ページの経路、訳語

組み立てて、[入れる手順](INSTALL.md)の「承認」を行う

サーバー側（`guest/`）は1つの WASM に、画面側（`screen/`）は1つの `client/index.js` にまとまる
画面は MSIE の宣言だけで書く。描くのはキットなので、Vue や CSS は書かない。型は次で確かめる

```sh
pnpm --filter frontend lint:honiplug
```

ライブラリを使う時は、プラグインのディレクトリに `package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml` を置く  
組み立てと試験の時に、そこで `pnpm install` が動く

## 試験

試験はプラグインのディレクトリに置く。`plugins/` にある全部のプラグインの試験が、同じコマンドと CI で動く  
本体や CI に、プラグインの名前や準備は書かない

| 置く所 | 動かし方 | 使える物 |
| --- | --- | --- |
| `test/screen/*.test.ts` | `pnpm --filter frontend test:honiplug` | `honiplug-test/screen`（偽の本体、本物のキットで描いた画面、押す・入れる・探す）と `vitest` |
| `test/server/*.test.ts` | `pnpm --filter backend test:honiplug` | `honiplug-test/server`（試験用のサーバー、API、ストリーム） |
| `test/browser/*.spec.ts` | `pnpm build` の後に `pnpm --filter frontend test:e2e:honiplug` | `honiplug-test/browser`（Playwright、利用者の登録、承認） |

- `server` と `browser` は、サーバーを動かす。1つだけ動かす時は `node honiplug/test.ts <server|browser> <id>`
- 環境変数、アダプター、宣言の変更が要る時は、`test/setups.ts` に書く。1つの種類に2つ以上書くと、その数だけ動く（型は [`test.ts`](test.ts) の `Setups`）
- 使える物の一覧は、[`packages/frontend/test/unit-honiplug/harness.ts`](../packages/frontend/test/unit-honiplug/harness.ts)、[`packages/backend/test/resources/honiplug/harness.ts`](../packages/backend/test/resources/honiplug/harness.ts) と [`packages/frontend/test/e2e-honiplug/harness.ts`](../packages/frontend/test/e2e-honiplug/harness.ts)

試験は CI の中で動くコードなので、よその人のプラグインを `plugins/` に入れる時は、試験と `package.json` も読む

## マニフェストの項目

`apiVersion`（1）、`id`、`version` は必須
知らない項目を書くと、読み込まない
正確な形は、サーバーがそのまま検査に使う [`packages/backend/src/models/json-schema/honiplug.ts`](../packages/backend/src/models/json-schema/honiplug.ts) にある

| 項目 | 中身 |
| --- | --- |
| `id` | 小文字の英数字と `-`、32文字まで<br>名前の頭や環境変数に使うので、後から変えない |
| `icon` | 名前と並ぶ絵<br>Tabler Icons: `{ "type": "ti", "name": "microphone" }`<br>画像: `{ "type": "image", "src": "client/assets/icon.svg" }`（svg・png・webp）。承認して有効にするまでは、既定の絵になる |
| `server` | サーバー側（下の表） |
| `client` | 画面側（下の表） |
| `config` | 管理者の設定の型（JSON Schema）<br>秘密の項目は `"type": "object", "secret": true`。プラグインが値を読む時は `"readable": true` も書く<br>入れ子の項目の既定値は、外側にも `"default": {}` を書くと入る |
| `requiredConfig` | 埋まるまで使えない設定の道筋 |
| `policies` | ロールの許可<br>`default` と、ロールが複数ある時のまとめ方 `aggregate`（`any`・`all`・`max`・`min`）<br>名前は `<id>:<name>` になる |
| `achievements` | 追加する実績<br>`name`、`icon`、`background`、`frame`<br>`icon` は、絵文字 `{ "type": "emoji", "emoji": "🎉" }` か、`icon` と同じ画像 |

### server

| 項目 | 中身 |
| --- | --- |
| `component` | 必須<br>WASM（`plugin.component.wasm`）。API、本体のイベント、タイマーを、この1つで受け持つ |
| `endpoints` | API<br>`<id>/…` か `admin/<id>/…`（下の表） |
| `channels` | 全員向けのリアルタイムのイベント |
| `userEvents` | 本人の画面へ送るイベントと、送れる相手（`to`）<br>`caller`: 呼んだ人。`reachable`: `reachableForSec` の間の人。`subject`: いま受け取っている本体のイベントに出てくる人 |
| `subscribes` | 本体のイベント（`userSuspended`、`userDeleted`、`blockingDeleted`） |
| `timers` | 繰り返し `onEvent` を呼ぶ間隔（秒） |
| `upstreams` | 外へ通信する相手<br>`baseUrl`、`timeoutMs`（30000 まで）、`headers`（ホストが付けるヘッダー）<br>`baseUrl` と `headers` の `{道筋}` には、`config` の値が入る。秘密の値も使える |
| `moderationLogTypes` | モデログに記録する操作の名前 |

#### endpoints

| 項目 | 中身 |
| --- | --- |
| `params` | 必須<br>引数の型<br>`format: "misskey:id"` は利用者の id |
| `requireCredential`、`requireModerator`、`requireAdmin` | 呼べる人 |
| `permission` | アプリや API キーのアクセストークンに要る権限（本体の API の `kind`）。本人の画面からは要らない<br>`read`・`write`・`write:admin` を書くと、`read:honiplug:<id>` のような権限になる。役割ごとの許可は `policies` |
| `limit` | `duration`（ミリ秒）の間に `max` 回まで<br>混雑（`HONIPLUG_BUSY`）で動かなかった呼び出しは数えない |
| `errors`、`unavailableError` | 断る時の code、id、message |
| `runsWhenDisabled` | `true` なら、無効の時や、設定がそろっていない時も動く（承認は要る）。断るかどうかは、`config` で確かめて自分で決める |
| `reachableForSec` | 呼んだ人を、この秒数だけ相手にできる（1時間まで） |

`admin/…` は、`requireModerator` か `requireAdmin` が要る

### client

| 項目 | 中身 |
| --- | --- |
| `entry` | `client/index.js` |
| `pages` | `path`（`/<id>` か、その下）、`navigation`（`before`、`policies`） |
| `widgets` | `name`、`page`、`policies` |
| `timelineButton` | タイムラインの見出しのボタン。押すと小さな窓が開く。ログイン中だけ<br>`policies`（持つ人にだけ出す）。名前は `_manifest.timelineButton`、無ければ `title` |
| `userSettings` | 利用者ごとの設定の型と既定値<br>本体のレジストリに保存する |
| `uses` | 使う場所と機能<br>管理者に見せる申告 |
| `coreApi` | プラグインの API のほかに呼ぶ本体の API<br>申告 |

画面側のコードは、本体の画面が出た後に読む。ログインしていない人には、プラグインのページを開いた時に読む
宣言したページとウィジェットの名前は、コードを読む前から出る
`uses` と `coreApi` はサーバーが強制しない
画面側のコードは開いた人の権限で動くので、申告と違うことはしない

### 訳語

`locale.<言語>.json` の `_manifest` に、宣言した物の名前を書く: `title`、`description`、`config`（道筋ごとに `title` と `description`）、`permissions`、`policies`、`moderationLogTypes`、`achievements`（`title`、`description`、`flavor`）、`pages`（経路ごと）、`widgets`、`uses`
`pages` と `widgets` を省くと、`title` が出る
`_manifest` の外の鍵は、画面側のコードが `host.t` で使う
使う人の言語が無ければ、`en-US`、`ja-JP` の順に選ぶ

## サーバー側の口

境目は [`wit/world.wit`](wit/world.wit)（`honiplug:host@0.2.0`）

部品は次を export する

- `handleRequest(endpoint, callerId, params)`  
  返り値は JSON の文字列
- `onEvent(name, payload)`  
  `subscribes` に書いた本体のイベントと、`timers` の時刻。時刻の時は、`name` が `timer`、`payload` が `{"name":"<timers の名前>"}`

ホストから import できるもの

| 口 | 役割 |
| --- | --- |
| `kv`、`scored-index` | プラグインの保存域（Valkey）<br>期限付き |
| `events` | 画面へイベントを送る |
| `users` | 利用者の有無と、呼び出した人に見える利用者の情報 |
| `policies` | 呼び出した人の、このプラグインのロールの値 |
| `config` | 設定と、その有無<br>秘密は、`readable` の物のほかは環境変数の名前だけ |
| `moderation` | モデログ（モデレーター向けの API の中だけ） |
| `http-out` | `upstreams` に書いた相手への HTTP |
| `logger` | サーバーのログ |

ファイル、ソケット、DB には触れない

データを削除した時に走っていた呼び出しが書いた物は、後から読めない

`onEvent` は、承認されて設定が足りていれば、無効の間も呼ばれる（後片付けのため）
無効の間にしないことは、`config` の `isEnabled` で分ける  
`setInterval` は使えない。部品のコードは、呼ばれている間だけ動く。繰り返しは `timers` に書くと、ホストが1つのプロセスだけで呼ぶ
本体のイベントを届けるのは 1 回だけで、混雑や失敗で動かなかった分はやり直さない

## 画面側の口

入口は、`definePlugin` に渡した関数を default export する
関数は1回だけ呼ばれ、宣言と、宣言の物をどこに出すかを返す。出す物が無い人には `null` を返す

```ts
export default definePlugin(() => ({
	app: hello,                                                             // MSIE の宣言
	pages: { '/hello': [{ state: 'greeting', operations: ['again'] }] },    // 出す所と、出す物の名前
	settings: ['setCheerful'],
}));
```

描くのはキットで、同じ宣言が、置き場所ごとに本体に合った見た目になる

| 置き場所 | 出る所と、描き方 |
| --- | --- |
| `pages`、`widgets` | 宣言したページ（経路ごと）とウィジェット（名前ごと）。状態が1つの節になる。ページでは、状態の `purpose` が「ヒントとコツ」になる<br>経路の下（`/<id>/…`）にも同じページが出る |
| `timelineButton` | タイムラインのボタンが開く窓 |
| `settings` | 設定 → HoniPlug → プラグインのページ。状態は、値が外から見える折りたたみになり、操作が中に入る |
| `persistent` | どのページにも残る面。続いている間だけ値のある状態を出す |
| `avatar` | アバターの上に舞う絵文字。`avatarMark` を付けた項目を持つ `user` の一覧の、状態の名前 |
| `userHeader`、`userPopup`、`adminUser` | 利用者のページ、吹き出し、管理の利用者のページ。その利用者（`user` というもの）にできる操作 |

型と説明は [`packages/honiplug-kit/plugin.ts`](../packages/honiplug-kit/plugin.ts) の `Screen` にある

- 値が `null` の状態は、出ない。許されていない操作は出ず、今できない操作は、わけを添えて出る
- 利用者を見せる時は、`findUser` で本体の利用者を渡す。アバターと名前が、本体と同じ部品で出る
- 数は `valueText`、注意は `tone.warning` を付けると、文になって出る

### キットの語

`honiplug-kit` の次の関数で、宣言に見せ方の手がかりを足す

| 語 | 書く所 | 意味 |
| --- | --- | --- |
| `icon({ type: 'ti', name: 'x' })` | 操作、項目 | 絵。`{ type: 'emoji', emoji: '🎵' }`、`{ type: 'image', src: 'client/assets/x.svg' }` も |
| `immediate(true)` | 操作 | 実行のボタンを出さず、変えるたびに実行する |
| `folder('名前')` | 操作 | 入力を折りたたみに入れる。開くと、その名前の操作を実行する |
| `avatarMark('🎶')` | `user` の真偽の項目 | 真の間、アバターの上に舞わせる |

足りない見せ方は、プラグインではなく、キットに足す

### host

`app` は引数を取らない。本体の口は、宣言や `definePlugin` の中で `useHost()` から取る

```ts
export const hello = app('hello', () => {
	const { api, settings, t } = useHost();
	// ...
});
```

`useHost()` は、始まる時に同期で動く所でだけ使える（`await` の後では使えない）
宣言と `definePlugin` で同じ物を使う時は、`const useSession = perHost(host => ...)` で、1回の起動に1つだけ作る

口は [`packages/honiplug-kit/plugin.ts`](../packages/honiplug-kit/plugin.ts) の `Host` に、型と説明がある

- `policy` と `settings` が変わると、画面は読み直される。画面のほかで使う時は `onChange` で知る。`settings` に代入すると保存する
- 操作のほかで状態が変わった時は、その状態を `changes` に書いた操作を `invoke()` して、画面へ伝える
- `stream` は `pollingIntervalInMs` が null の時だけ届く。null でない時は、その間隔で取り直す
- 同じチャンネルに入れるのは、同時に1つまで
- 無効にされたら `onStop` を呼ぶ。通信や再生はここで止める
- 文字は、どの口でも MFM として読まない

`msie`、`msie/schema/zod.js`、`zod`、`honiplug-kit` は本体の物を使い、`client/index.js` には入らない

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

- `apiVersion` が合わない物は、読まない
- サーバー側の部品は、`honiplug:host@0.2.0` に合わせて組み立てる  
  WIT が変われば、組み立て直す
- マニフェストに知らない項目があれば読まないので、新しい項目を使うには、新しいホストが要る
- 宣言・部品・画面・訳語のどれかが変われば、管理者の再承認が要る
- `id`、ページの `path`、ウィジェットの `name` は、利用者の保存の鍵に入るので、後から変えない
- 保存した値（`kv`、設定）の形を変える時は、古い値を読めるようにする

## 上限

- 呼び出し 1 回は 30 秒まで。同時に動くのは、プロセスごとに 4 つまで
- 部品 1 つのメモリーは 256 MiB まで
- 1 回に返す JSON と送る JSON は 1 MiB まで、外から受け取る答えは 4 MiB まで
- `getLite` は 100 人まで、`scored-index` の `range` は 10,000 件まで
