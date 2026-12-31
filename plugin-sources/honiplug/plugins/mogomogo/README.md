# モゴモゴ

| 場所 | 中身 |
| --- | --- |
| `guest/` | サーバー側 |
| `screen/index.ts` | 画面側の入口。どの部品をどこに置くか |
| `screen/app.ts` | 状態と操作の宣言（MSIE）。画面の部品は、ここの名前で引く |
| `screen/session/` | 通話、一覧、機器、設定。画面のことは知らない |
| `screen/*.vue` | 置く所ごとの部品 |
| `test/screen/`、`test/server/`、`test/browser/` | 試験。`test/setups.ts` は、サーバーの試験の準備（[動かし方](../../AUTHORING.md#試験)） |

# 入れる

組み立てと承認は、[HoniPlug を入れる手順](../../INSTALL.md)の通りです。モゴモゴで要る物は次の 2 つで、どちらかが無い間は「設定が必要」のままになります。

- **App Token**: Cloudflare Realtime の鍵。環境変数 `HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN` に入れて、サーバーを起動します
- **App ID**: 管理の画面の設定に書きます

モゴモゴと聞き耳を許可する相手は、ロール → ベースロールで決めます。

## 本物の通話サーバー無しで画面を確かめる

試験用の偽物を別の端末で動かし、表示された URL を「API の URL」に、App ID に好きな文字列を入れます。偽物は、環境変数の App Token と同じ値だけを受け付けます。音は通りません。`127.0.0.1` を `allowedPrivateNetworks` に足してください（下の 3）。

```sh
HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN='<サーバーと同じ値>' node -e \
  "import('./plugin-sources/honiplug/plugins/mogomogo/test/server/call-server.ts').then(async m => console.log((await m.startFakeSfu()).url))"
```

# 通話サーバーを差し替える

何もしなければ、モゴモゴは Cloudflare Realtime を使います。別の通話サーバー（SFU）を使う時は、アダプターを書いて部品を組み立て直します。

## 1. 2 つのファイルを用意する

好きな場所にディレクトリを作り、次の 2 つを置きます。そのまま動く例が [`examples/call-server-rooms/`](examples/call-server-rooms) にあります（試験用の偽の通話サーバー向け）。

**`call-server.ts`** — `guest/call-server.ts` の代わりになります。同じ 2 つを export します。

- `createWebRtcServerProvider({ config, fetch })`: [mogomogo](https://github.com/ThinaticSystem/mogomogo) の `WebRtcServerProvider` を返します。`fetch` は、次の `upstreams` に書いた接続先にだけ届きます。`config` には設定の値が入ります（秘密の項目は、`readable` のもの以外は環境変数の名前だけ）
- `requiredSettings`: これが揃うまで使えない、という設定の道筋

Node の機能や、ほかのパッケージは使えません（`mogomogo` は使えます）。

`guest/` にある名前のファイルを置くと、そのファイルの代わりになります。自分のコードを分ける時は、`core.ts`・`ending.ts`・`redis-over-kv.ts` という名前を避けてください。

**`manifest.patch.json`** — `manifest.json` との違いを [JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7386) で書きます（`null` は削除、配列は丸ごと置き換え）。

- `config.properties`: 接続の設定。鍵やトークンは `"secret": true` にし、`default` に `{ "env": "HONIPLUG_PLUGIN_MOGOMOGO__名前" }` を書きます
- `upstreams`: 接続先と、ホストが付ける秘密のヘッダー。**秘密の値は、部品のコードには渡りません**
- `requires`: `requiredSettings` と同じ道筋

## 2. 組み立てる

リポジトリの一番上で（Node と pnpm が要ります）:

```sh
node plugin-sources/honiplug/build.ts --adapter mogomogo=/path/to/my-call-server mogomogo
```

`honiplug-plugins/mogomogo/` ができます。ほかの所に書く時は `--out <ディレクトリ>` を足します。

## 3. サーバーで承認する

通話サーバーがプライベートアドレス（LAN の中や `127.0.0.1`）にある時は、`.config/default.yml` の `allowedPrivateNetworks` にそのアドレスを足します。足さないと、通話を始める時に「通話サーバーを利用できません」になります。

```yaml
allowedPrivateNetworks: ['192.0.2.10/32']
```

1. 環境変数を設定して、サーバーを（再）起動します。例では `HONIPLUG_PLUGIN_MOGOMOGO__API_KEY`（通話サーバーの鍵）です
2. コントロールパネル → HoniPlug で、モゴモゴの「送り先」が自分の通話サーバーになっていることを確かめて、有効にします
3. 接続先の URL を変える時は、同じ画面の設定で変えて保存します

部品を組み立て直すと内容が変わるので、もう一度承認するまで動きません。

## TURN サーバーのパスワード

`iceServers` の `credential` には値を書かず、環境変数の名前を書きます。

```json
[{ "urls": "turn:turn.example.com:3478", "username": "mogomogo", "credential": { "env": "HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD" } }]
```

値は、モゴモゴを使う人のブラウザーに送られます。変数に値が無い間は、その TURN サーバーを渡しません。
