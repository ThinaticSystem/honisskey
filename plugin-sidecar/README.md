# plugin-sidecar

プラグインの部品（WASM）を、サーバーとは別のプロセスで動かす実行役です。サーバーの環境変数に `MISSKEY_PLUGIN_RUNNER=sidecar` を指定すると使います。指定しない時は、サーバーのプロセスのワーカースレッドが動かします。

この枝（`feature/plugin-sidecar`）は、この方式の一式を残しておく所です。プラグインの基盤の枝は、実行役をワーカースレッドだけにしました。

- Rust の実行ファイル: このディレクトリ。サーバーとの通信の決まりは [frames.md](frames.md)
- サーバー側: `packages/backend/src/core/plugin-host/sidecar/` と、`PluginHostService.ts` の実行役を選ぶ所
- 単体の試験: `packages/backend/test/unit/` の `plugin-sidecar*`・`plugin-supervisor*`・`plugin-machine-code*`・`plugin-prepare-command`・`plugin-runner-choice`・`plugin-runner-table`

## 基盤の枝へ戻す条件

いまの設定では、呼び出しは空いた実体を待ちません（`BUDGET.runner.call.waitMs` が 0）。128 MiB の実体は 1 つのプラグインに 3 つまでなので、同時の 4 件目がすぐ `PLUGIN_BUSY` になります。

戻すのは、次の全部がそろった時です。

1. `CallOptions.waitMs` を守って、空いた実体を待つ（待ち時間が 0 でない）
2. 待つ列の長さに上限がある
3. モゴモゴの e2e が、この実行役で 24 件とも通る
4. `packages/backend/test/unit/plugin-runner.ts` の約束の試験が通る

基盤の名前が変わっていたら、戻す時に合わせます。
