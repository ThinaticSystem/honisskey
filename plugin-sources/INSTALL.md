# HoniPlug を入れる

サーバーの管理者が、プラグインを組み立てて置き、承認して使う
コマンドは、ことわりが無ければリポジトリの一番上で流す

## 流れ

1. Misskey を組み立てる
2. プラグインを組み立てる
3. 環境変数を設定してサーバーを起動する
4. 管理の画面で、中身を確かめて承認する

## 要るもの

Misskey そのものの要件と同じ

- Node.js 24.24 以上か 26.15.1 以上
- pnpm（`package.json` の `packageManager` の版）
- PostgreSQL と Redis（Valkey）

組み立てでは、パッケージと通話のライブラリをネットワークから取る

## 組み立て

```sh
npm install -g pnpm@12.28.0
pnpm install --frozen-lockfile
cp .config/example.yml .config/default.yml
# .config/default.yml の url、db、redis を書き換え、setupPassword の行は先頭の # を外して値を入れる
pnpm build
pnpm migrate
node plugin-sources/build.mjs mogomogo hello
```

`node plugin-sources/build.mjs` は、名前を省くとモゴモゴだけを組み立てる
`--out <ディレクトリ>` で、書く所を変えられる

## 置き場所

サーバーは、起動の時に `plugins/` の下を読む（`plugin-sources/build.mjs` の既定の書き先と同じ）

```text
plugins/
  mogomogo/
    manifest.json
    plugin.component.wasm   サーバー側があるもの
    client/                 画面があるもの
    locale.ja-JP.json       訳語
```

- ディレクトリの名前は、`manifest.json` の `id` と同じ
- シンボリックリンクは読まない
- 中身を足す・替える時は、サーバーを再起動する
- 別の場所に置く時は `HONIPLUG_PLUGINS_DIR`

`plugins/` の隣の `.plugin-cache/` は、サーバーが書く
プラグインを置く人に、書き込めないようにする

## 環境変数

| 変数 | 既定 | 役割 |
| --- | --- | --- |
| `HONIPLUG_PLUGINS_DIR` | リポジトリの `plugins/` | プラグインを読むディレクトリ |
| `HONIPLUG_CACHE_DIR` | プラグインのディレクトリの隣の `.plugin-cache/` | 部品を整えた結果を置く所 |
| `HONIPLUG_ALLOW_CLIENT_CODE` | 無し | `1` か `true` で、画面側のコードをブラウザーに配る |
| `HONIPLUG_INIT_TIMEOUT_MS` | 10000 | 部品の `init` を待つ時間 |
| `HONIPLUG_PREPARE_TIMEOUT_MS` | 60000 | 部品を使える形に整えるのを待つ時間 |
| `HONIPLUG_MAX_MEMORY_MB` | 256 | 部品1つが使えるメモリー |
| `HONIPLUG_PERMIT_MS` | 1000（これより大きくはできない） | 読んだ承認で、コードを始められる時間<br>全部のプロセスで同じ値にする |
| `HONIPLUG_PLUGIN_<ID>__<名前>` | 無し | プラグインに渡す秘密の値 |
| `HONIPLUG_TEST_TIMERS` | 無し | 試験専用<br>`NODE_ENV=test` の時だけ効き、本番では使わない |

画面のあるプラグインは、`HONIPLUG_ALLOW_CLIENT_CODE` が無いと画面が出ない
画面側のコードは開いた人のアカウントで動くので、中身を信じられる物だけに使う

モゴモゴの設定の `keepAliveIntervalSec` は試験専用で、本番の組み立てには無い

## 秘密の値の渡し方

鍵やパスワードは、管理の画面に値を書かない
サーバーの環境変数に入れて、設定には名前だけを書く

```sh
export HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN='<通話サーバーの鍵>'
```

- 名前は `HONIPLUG_PLUGIN_<ID>__<名前>`（id は大文字にして、`-` は `_` にする）
- `__`（アンダースコア2つ）で id と名前を分ける  
  ほかのプラグインの変数は指せない
- 設定では `{ "env": "HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN" }` の形で指す
- 値はプラグインのコードに渡らず、ホストが外への通信に付ける  
  コードが値を受け取る項目は、管理の画面に「秘密の値は、プラグインのコードに渡ります」と出る
- 変えた値は、再起動すると効く

## 起動

```sh
export NODE_ENV=production
export HONIPLUG_ALLOW_CLIENT_CODE=1
export HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN='<通話サーバーの鍵>'
pnpm start
```

## 承認

初めての起動なら、ブラウザーで開いて、管理者のアカウントを作る（`setupPassword` を使う）

1. コントロールパネル → サーバーのプラグイン（HoniPlug）（`/admin/plugins`）を開く
2. プラグインの項目を開き、「このプラグインができること」を読む
   - 外部への通信、秘密の値、追加する API、受け取るイベント、画面側のコードの有無
3. 要る設定を書いて保存する（モゴモゴで書くのは App ID だけで、App Token は起動の時の環境変数）
4. 「承認して有効にする」を押す
5. ページを読み込み直す

状態が「動作中」になれば使える

モゴモゴは、通話サーバーの App ID と App Token が無いと「設定が足りません」のままになる
ロール → ベースロールで、モゴモゴを許可する相手を決められる

画面を使わずに承認する時は、管理者の token で API を呼ぶ

```sh
curl -s http://localhost:3000/api/admin/plugins/list -H 'content-type: application/json' -d '{"i":"<token>"}'
# 返った declarationDigest をそのまま渡す
curl -s http://localhost:3000/api/admin/plugins/update -H 'content-type: application/json' \
  -d '{"i":"<token>","name":"hello","enabled":true,"declarationDigest":"<値>"}'
```

承認は `manifest.json`（`description` を除く）、WASM、`client/`、訳語の中身に結び付く
中身が変わると「再承認が必要」になり、承認し直すまで何も動かない

## 更新

1. 新しい版を組み立てる（`node plugin-sources/build.mjs mogomogo`）
2. サーバーを再起動する
3. 「再承認が必要」なら、変わった所を読んで承認し直す

再承認を待つ間は、後片付けも止まり、その間に起きたことはあとから届かない

## 並び順と読む時

- **「もっと！」などの並び順は、管理の画面の「並び順」で決める**

  利用者が自分で並べたナビゲーションバーは変わらない

- **同じ経路や名前を複数のプラグインが使う時は、「経路と名前」で選ぶ**

  選べるのは、プラグインが候補として宣言した物だけ

- **画面側のコードを読む時は、プラグインの宣言で決まる**

  起動の時、画面が出た後、ページやウィジェットを開いた時、のどれか
  管理の画面の「画面側のコードを読み込む時」で確かめられる

保存した並びや経路は、ページを読み込み直すと反映される

## 止め方と消し方

| したいこと | 操作 | 残るもの |
| --- | --- | --- |
| 一時的に止める | 「無効にする」 | 承認と設定<br>宣言で「無効にした後も動く」とした後片付けは続く |
| 完全に止める | 「承認を取り消す」 | 設定<br>何も動かない |
| データも消す | 無効にしてから「データを削除」 | プラグインのファイル |
| ファイルも消す | サーバーを止めて `plugins/<id>/` を消す | 保存したデータ（管理の画面に「ファイルがありません」と出て、「データを削除」できる） |

- 無効にするか承認を取り消すと、開いているタブの画面側も止まる  
  リアルタイムモードを切っている利用者のタブは、すぐには止まらず、次の定期の通信で止まる  
  知らせを受けて通信や再生を止めるのはプラグインのコードなので、信じられない物を止めた時は、開いているタブを読み込み直してもらう
- 承認を取り消すか、データを削除した後に承認し直すと、前に渡した token からプラグインの権限が外れる  
  本体とほかのプラグインの権限は残り、利用者がもう一度許可すれば使える  
  版を上げて承認し直すだけ（取り消しを挟まない）なら、そのまま使える
- `app/create` で登録した古い形式のアプリの token は、プラグインの権限を使うのに、次の連携の時に許可の画面をもう一度通る必要がある  
  （この決まりより前に連携したアプリも同じ）
- 「データを削除」の後に DB を削除より前の控えへ戻した時は、プラグインを承認し直す  
  承認し直すまで、プラグインの新しい書き込みは保存されない
- 緊急の時は、`HONIPLUG_ALLOW_CLIENT_CODE` を外すと画面側のコードを配らない
- 利用者は、セーフモードで開くと画面側のコードが動かない

## 通話サーバーの差し替え

モゴモゴは Cloudflare Realtime を使う
ほかの通話サーバーを使う時は、アダプターを書いて組み立て直す（[手順](plugins/mogomogo/README.md)）

接続先がプライベートアドレス（LAN の中や `127.0.0.1`）の時は、`.config/default.yml` に足す

```yaml
allowedPrivateNetworks: ['127.0.0.1/32']
```

### 本物の通話サーバー無しで画面を確かめる

試験用の偽物を別の端末で動かし、表示された URL を「API の URL」に、App ID に好きな文字列を入れる
偽物は、環境変数の App Token と同じ値だけを受け付ける  
音は通らない

```sh
HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN='<サーバーと同じ値>' node -e \
  "import('./packages/backend/test/e2e/honiplug/mogomogo/fake-sfu.mjs').then(async m => console.log((await m.startFakeSfu()).baseUrl))"
```

## うまく動かない時

| 表示 | 見る所 |
| --- | --- |
| manifest.json を読み込めません | 表示される理由と、サーバーのログの `Plugin "<id>" is disabled` |
| 設定が足りません | 要る項目と環境変数 |
| 起動をやり直しています | サーバーが自分で試し直している。続く時はサーバーのログ |
| 起動に失敗しました | サーバーのログ<br>直した後、「試し直す」を押す |
| 画面側のコードが許可されていません | `HONIPLUG_ALLOW_CLIENT_CODE` を設定して再起動 |

同じ失敗を繰り返したプラグインは止めたままになり、管理者に通知する
直して「試し直す」を押すと、もう一度起動する
