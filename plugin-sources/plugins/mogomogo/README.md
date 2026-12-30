# モゴモゴの通話サーバーを差し替える

ここはモゴモゴのサーバー側です。画面側は [`client/app/mogomogo/`](../../client/README.md) にあります。

何もしなければ、モゴモゴは Cloudflare Realtime を使います。別の通話サーバー（SFU）を使う時は、アダプターを書いて部品を組み立て直します。

## 1. 2 つのファイルを用意する

好きな場所にディレクトリを作り、次の 2 つを置きます。そのまま動く例が `plugin-sources/hosttest/fixtures/call-server-rooms/` にあります（試験用の偽の通話サーバー向け）。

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
node plugin-sources/build.mjs --adapter mogomogo=/path/to/my-call-server
```

`plugins/mogomogo/` ができます。ほかの所に書く時は `--out <ディレクトリ>` を足します。

## 3. サーバーで承認する

通話サーバーがプライベートアドレス（LAN の中や `127.0.0.1`）にある時は、`.config/default.yml` の `allowedPrivateNetworks` にそのアドレスを足します。足さないと、通話を始める時に「通話サーバーを利用できません」になります。

```yaml
allowedPrivateNetworks: ['192.0.2.10/32']
```

1. 環境変数を設定して、サーバーを（再）起動します。例では次の 2 つです
   - `HONIPLUG_ALLOW_CLIENT_CODE=1`（画面側のコードを配る）
   - `HONIPLUG_PLUGIN_MOGOMOGO__API_KEY`（通話サーバーの鍵）
2. コントロールパネル → サーバーのプラグイン で、モゴモゴの「送り先」が自分の通話サーバーになっていることを確かめて、有効にします
3. 接続先の URL を変える時は、同じ画面の設定で変えて保存します

部品を組み立て直すと内容が変わるので、もう一度承認するまで動きません。

## TURN サーバーのパスワード

`iceServers` の `credential` には値を書かず、環境変数の名前を書きます。

```json
[{ "urls": "turn:turn.example.com:3478", "username": "mogomogo", "credential": { "env": "HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD" } }]
```

値は、モゴモゴを使う人のブラウザーに送られます。変数に値が無い間は、その TURN サーバーを渡しません。

前の版で値そのものを保存していた場合、更新後の起動でその値はデータベースから消え、`{ "env": "" }` になります。モゴモゴは承認し直しても「設定が正しくない」のままで、上の形に直して保存すると動きます。古い値はバックアップに残りうるので、TURN のパスワードは作り直してください。
