# frames.md: plugin-sidecar の枠と起動の決まり（protocol 1）

区切り 4（見張りを本体へ載せる）がそのまま相手にする形です。source は `plugin-sidecar/src/`。source を変える時は、この文書も同じ commit の列で直します。
この文で「サーバー」は sidecar を起こした Node 側、「sidecar」はプラグイン 1 つを動かす別プロセスです。

**印の読み方**: `†` は、この文書を直した task で**動かして確かめていない**こと（source の読み、前の区切りの記録、独立確認の記録、man page による）。印の無い行は、直した実行ファイルを動かして確かめました。

サーバーが sidecar の外で守る決まりは、8 節にまとめてあります。

## 1. 通信路と 1 通の形

- 親が作った socket の対の片方を、起動の引数 `--fd` の番号で渡す。path は無い
- 1 通 = 長さ（u32、little-endian、4 byte）+ その長さの JSON（UTF-8）
- JSON の長さの上限は `--max-frame-kib`。長さの 4 byte は数えない。ちょうど上限は通る
- 値の写し方
  - u64 は `{"$u64":"<10 進>"}`。0〜18446744073709551615 の 10 進の文字列
  - 無し（`option::none`）は `null`。サーバーは `undefined` にする
  - 小数は JSON の数。**無限大と「数でない値」は枠に載せない**（JSON で表せず、`null` になってしまうため）。`index.add` の点数と、`index.count`・`index.range`・`index.removeRange` の範囲の端がそれに当たる時は、`host` の枠を送らず、プラグインのその呼出しに失敗 `the score is not a finite number` を返す。累計にも `info.hostCalls` にも入れない
- 番号（`inst`・`id`・`call`）は 0 以上の整数。`5` の形だけ（`5.0`・`-1`・`"5"` は読めない枠）
- 入れ子は 127 段まで（枠の object を含む）。知らない欄は無視する。同じ名前の欄が 2 つあれば後の物を使う

### 通信路で sidecar が終わる時

| 起きたこと | 動き |
|---|---|
| サーバー側が閉じた（プロセスの終了、SIGKILL を含む） | すぐ終了する（終了コード 0。理由は出ない）。全実体が計算中でも、変換中でも同じ。読み残した枠は処理しない |
| 長さや本体の途中で、サーバー側が閉じた | 上の行と同じ（終了コード 0。理由は出ない） |
| 上限を越える長さ、JSON でない本体、知らない `t`、必要な欄が無い・型が違う | 標準エラーに理由を出して、終了コード 1 で終わる。この時に動いていた全部の要求の `done` は来ない。送り待ちの枠も届かないことがある † |
| 本体の残りが届かない（口は開いたまま） | 待ち続ける。ほかの枠は読めない |

必要な欄は、`create` の `inst`・`deadline`、`drop` の `inst`、`call` の `inst`・`id`・`fn`・`args`・`deadline`、`hostReply` の `call`。

**サーバーが閉じていないのに sidecar が終わったら、終了コードに関わらず故障**です（8 節）。

## 2. 期限（`deadline`）

- 時計は `CLOCK_MONOTONIC` のナノ秒。Node の `process.hrtime.bigint()` と同じ、機械全体で共通の経過時間
- 形は `{"$u64":"<ナノ秒>"}`。10 進の文字列なので 2^53 を越えても崩れない
- **今の時刻が `deadline` 以上なら「古い」**
- 見る所は 2 つ
  - `create`: 実体を作る直前（実体を作るとプラグインの code が動くため）
  - `call`: 関数を呼ぶ直前（順番待ちの後）
- 古い時は、プラグインの code を始めずに `createFailed`（`why: "stale"`）か `done`（`why: "stale"`）を返す
- `stale` はプラグインの失敗に数えない。`call` の `stale` では、実体はそのまま使える
- `deadline` は始める前に見るだけで、動き始めた後は止めない（3 節の「経過時間」）
- 残る隙間 †: 見た直後から最初の命令までの間にプロセスが止められた場合は、防げない

## 3. サーバー → sidecar

| `t` | 欄（型） | いつ送るか | sidecar の動き・合わない時 |
|---|---|---|---|
| `create` | `inst`（番号）、`deadline` | 実体を 1 つ作る時 | `created` か `createFailed` を 1 通返す（返らない時は下）。作りかけを含めて `--instances` を越えると `createFailed`（`why: "refused"`、`too many instances`） |
| `drop` | `inst` | 実体を捨てる時 | 返事は無い。計算中の呼出しは打ち切り、`done` は送らない。作っている途中なら `created` も `createFailed` も送らない。無い番号は無視 |
| `call` | `id`（要求の番号）、`inst`、`fn`（文字列）、`args`（配列）、`deadline` | 要求を 1 件流す時 | `done` を 1 通返す。無い実体、ふさがった実体は `done`（`why: "refused"`、`no such instance`） |
| `hostReply` | `call`（`host` の `call`）、`ok`（bool）、`value` | `host` への返事 | `ok: true` は `value` が答え（欄が無ければ `null`）。`ok` が `true` でなければ（欄が無い、文字列の `"true"` も）失敗として渡り、`value` の文字列が理由（文字列でなければ空の文）。`ok: true` で `value` の型が違う時は、そのホスト呼出しだけが失敗としてプラグインに返る。待っていない番号は捨てる |
| `ping` | `n`（任意） | 生きているかの確かめ | `pong` に `n` をそのまま返す |

### 1 実体に重ねて送った時

サーバーは、1 実体に同時に 1 件だけ `call` を送る決まりにする。守らなかった時の sidecar の動きは次のとおりで、どれも **`refused`（code は始まっていない。実体はそのまま）**。

- 実体が 1 件目を動かしている間（または作られている間）の次の `call` は、1 件だけ待つ（期限は始める時に見る）。それより多い `call` は、すぐ `refused`。2 通を続けて送ると、1 件目が取り出される前に 2 件目が届き、すぐ `refused` になることもある †
- 待っている間に実体が使えなくなった（`trap`・`limit`・作成の失敗・作成の `stale`）時も、待っていた `call` は `refused`。実体が終わる瞬間に届いた `call` にも返事が来る
- 実体が無い（作っていない、`drop` した、終わった）番号への `call` も `refused`

### 返事が来ない時

- **`done` が返らないのは次の時**: `drop` した実体の呼出し（計算中の物も、待っていた物も）、sidecar が終了した時、sidecar の内部の故障（panic）で待っていた物 †、**プラグインがホストの返事や WASI の待ち（`sleep` など）で止まっている間**
- **`create` に `created` も `createFailed` も返らないのは次の時**: 作っている途中で `drop` した時、sidecar の終了、内部の故障 †、実体の始まりの処理が WASI の待ちで止まっている間
- `--run-limit-ms` が数えるのは、プラグイン自身の code が動く時間だけ。ホストと WASI の中の時間は、待ちも計算も数えない（眠る部品は、上限 1 秒でも止まらない。`ping` には答え、`drop` で止まる）。経過時間の上限は、サーバーが持つ（8 節）

### `fn` と `args`

| `fn` | `args` | 成功の `value` |
|---|---|---|
| `init` | `[]` | 欄なし |
| `handleRequest` | `[endpoint（文字列）, caller（文字列か null）, params（JSON の文字列）]` | 返答の本文（文字列） |
| `onEvent` | `[name, payload]`（文字列） | 欄なし |
| `onTimer` | `[name]`（文字列） | 欄なし |

知らない `fn`、足りない引数は `done`（`why: "trap"`）。`refused` ではなく `trap` で、実体は閉じる。

## 4. sidecar → サーバー

| `t` | 欄（型） | いつ送るか |
|---|---|---|
| `ready` | `how`（`"compiled"` か `"deserialized"`）、`loadMs`（数）、`imports`・`refused`（文字列の配列）、`cwasmSha256`（64 桁の 16 進か null）、`rejectedCache`（文字列か null）、`compatibility`（64 桁の 16 進）、`memory`（`vmDataKiB`・`vmRssKiB`・`vmHwmKiB`・`vmPeakKiB`） | 読み込みが済んだ時に 1 回。最初の枠。**枠の上限に入らない時は、`` `ready` does not fit a frame `` を標準エラーに出して終了コード 1 で終わる**（import の名前がとても多い部品） |
| `created` | `inst`、`instantiateUs` | 実体ができた時 |
| `createFailed` | `inst`、`why`（`"failed"`・`"stale"`・`"refused"`）、`error`（文字列、4KiB まで） | `failed`: 作れなかった（プラグインの code の異常終了など）。`stale`: 期限が過ぎていて作らなかった。`refused`: 実体が多すぎて受け付けなかった |
| `host` | `call`（そのプロセスで 1 度だけの番号）、`inst`、`id`（要求の番号）、`method`、`args` | プラグインがホストを呼んだ時。要求の中でだけ送る |
| `log` | `id`（要求の番号）、`level`（`debug`・`info`・`warn`・`error`）、`message`、`attributes`（文字列か null） | プラグインが log を書いた時。要求の中でだけ送る |
| `done` | `id`、`ok`、`trap`、`why`、`value` か `error`、`info` | `call` 1 件に 1 通（返らない時は 3 節） |
| `pong` | `n` | `ping` の返事 |

### 枠の順と、番号

- 1 つの要求の `host`・`log`・`done` は、プラグインがした順に届く †。違う実体の枠の順は決まっていない †
- `drop` を送った後も、行き違いで、その実体の `host`・`log`・`done`・`created` が届くことがある †。捨てる
- `drop` の後に送った `ping` の `pong` より後には、その実体の枠は届かない
- `drop` は、実体が片づくまで次の枠を読まない †（計算中でも短い）
- `id` は、`inst` と同じく、そのプロセスで 1 度しか使わない。sidecar は確かめない。同じ `id` を 2 つの実体に渡すと、`host` も `done` も同じ `id` で 2 回届く
- 使用中の `inst` でもう 1 度 `create` すると（空きがあれば通る）、前の実体は `drop` できなくなる。動いていた呼出しは続いて `done` を返す

### `method`（`host` の枠）

`kv.get`・`kv.set`・`kv.delete`・`kv.expire`、`index.add`・`index.remove`・`index.count`・`index.range`・`index.removeRange`、`events.sendToUser`・`events.publish`・`events.publishTo`、`users.exists`・`users.visibleToCaller`・`users.getLite`、`policies.getOfCaller`、`config.get`・`config.isSet`・`config.isEnabled`、`userSettings.get`、`moderation.log`、`httpOut.send`。
引数の順は、サーバーの同じプロセスの方式（`plugin-worker.ts`）と同じ。`events.publishTo` は `[userId, channel, eventType, body, subjectUserId|null]`。
上の 22 個は、全部、同じプロセスの方式との比べ（40 手順と `publish-to`）で通りました。

要求の番号が無い間（実体を作っている間の code など）のホスト呼出しは、送らずにプラグインへ失敗を返す。log は黙って捨てる。

### `done` と `why`

| `why` | 意味 | `ok` | `trap` | `error` の形 | 実体 |
|---|---|---|---|---|---|
| `answer` | プラグインが答えた（成功、または自分で返した失敗。結果が枠に入らない時も） | true / false | false | `handleRequest` は `{"tag":"declared"か"internal","val":文字列}`、ほかの関数は文字列。**結果が枠に入らない時は、`handleRequest` でも文字列 `the result is too large` で、`info` は `null`** | 使える |
| `trap` | プラグインの code の異常終了。知らない関数、足りない引数も | false | true | 文字列 | 使えない |
| `limit` | 要求の上限に達した（動く時間、送る量の累計、返事の量の累計） | false | true | 文字列（どの上限か） | 使えない |
| `stale` | 期限が過ぎていた。code は始まっていない | false | false | 文字列 | 使える |
| `refused` | sidecar が動かさなかった（無い実体、ふさがった実体、待っている間に実体が終わった）。code は始まっていない。プラグインの失敗に数えない | false | false | 文字列 | 変わらない（`info` は `null`） |

- `trap` の欄は `why` が `trap` か `limit` の時だけ true。`why` から決まる
- `trap`・`limit`・`createFailed` の後、sidecar はその実体を閉じる。サーバーは**必ず `drop` を送ってから**、新しい番号で `create` する。送らないと、前の実体の片づけが済む前に `create` が読まれ、`refused`（`too many instances`）になることがある †
- 枠に入らない結果は `ok: false`、`error: "the result is too large"`、`why` は元のまま
- `info`（計った値）: `hostCalls`、`runUs`、`linearMemoryBytes`、`refusedGrowths`、`logLines`、`droppedLogs`、`sentBytes`、`replyBytes`。`hostCalls` は、上限で送らなかった呼出しも数える（無限大などで断った呼出しは数えない）。**`sentBytes` は、その `done` 自身を含まない**（上限の判定には含む）。実行せずに sidecar が作った返事（`refused`、枠や累計に入らない結果の差し替え、sidecar の内部の失敗 †）では `null`。`stale` には `info` が付く（中身は 0）†

## 5. 要求 1 件の累計の上限

数える量は、枠全体（長さの 4 byte を含む）。要求ごとに 0 から数え直す。

| 引数 | 数える物 | 越える時の動き |
|---|---|---|
| `--max-request-sent-kib` | その要求の `host`・`log`・`done`（`why: "answer"` の物）の量の合計 | 越える枠は送らない。プラグインは、そのホスト呼出し・log から戻る所で止まる。`done` は `why: "limit"`。結果の `done` が越える時は、`limit` の短い `done` に差し替える |
| `--max-request-reply-kib` | その要求の `host` に返った `hostReply` の量の合計 | 越えた返事はプラグインに渡さず、その場で止める。`done` は `why: "limit"`。越えた返事も、枠 1 つは最後まで読み、JSON として開いた後に止める †（1 要求が読ませる量は「上限 + 枠 1 つ」まで） |

- ちょうど上限までは通る
- 止まるのはその要求だけ。sidecar は残り、次の要求は通る
- `trap`・`limit`・`stale`・`refused` の短い `done` と、`ready`・`created`・`createFailed`・`pong` は数えない
- 枠の上限に入らないホスト呼出しは送らず、累計にも入れない（`hostCalls` には入る）†
- ホスト呼出しの**回数**の上限は sidecar には無い（回数は `info.hostCalls` で返す。止めるのはサーバー）

## 6. 起動

```
plugin-sidecar describe
plugin-sidecar --component <部品> --fd <番号> <上限の引数 全部> [--cwasm <機械語の file> [--cwasm-sha256 <16 進>]]
```

**次の引数は全部必須です。既定値はありません。** 1 つでも欠けると起動せず、標準エラーに `missing required arguments: <名前>` を出して 0 以外で終わります。知らない引数も断ります †。

| 引数 | 単位 | 意味（試しの値） |
|---|---|---|
| `--fd` | 番号 | 通信路（3） |
| `--component` | path | 部品 |
| `--threads` | 本 | 実体を動かす thread（2）。1 以上 |
| `--tick-ms` | ms | 動く時間を見る間隔（10）。1 以上 |
| `--instances` | 個 | 実体の上限（2）。1 以上 |
| `--max-memory-mib` | MiB | 実体 1 個の memory と table の合計の上限。**128 まで**（128） |
| `--run-limit-ms` | ms | 1 回の実行でプラグイン自身の code が動く時間（1000）。ホストと WASI の中の時間は数えない |
| `--memory-limit-mib` | MiB | 動かす時のプロセスの上限。`RLIMIT_DATA`（512） |
| `--load-limit-mib` | MiB | 読み込み（変換）中の上限（1024） |
| `--max-frame-kib` | KiB | 枠の最大（4096）。**0 は起動を断る** |
| `--host-copy-kib` | KiB | 1 回の呼出しで部品から写せる量（4096） |
| `--max-handles` | 個 | component の handle と、WASI の物（pollable など）の数（10000） |
| `--table-elements` | 個 | table の要素の数（100000） |
| `--max-random-bytes` | byte | 1 回に求められる乱数（1048576） |
| `--max-log-lines` | 行 | 1 要求の log の行数（100） |
| `--max-log-text-bytes` | byte | log の本文と属性の長さ（8192） |
| `--max-request-sent-kib` | KiB | 5 節（値は区切り 4 で決める） |
| `--max-request-reply-kib` | KiB | 5 節（値は区切り 4 で決める） |

`--cwasm` が無いと毎回変換します。`--cwasm-sha256` と中身が合わない file は読まず、脇に名前を変えて作り直します †。`--compiled-ms`・`--rejected-cache` は sidecar が自分を起動し直す時だけ使う引数です。

起動の順 †: 引数を確かめる → 写し（core）を作らせない・止められやすさを 900 に上げる → 読み込みの上限を掛ける → `confine()`（今は空）→ 親が死んだら SIGKILL を受ける設定と、親の監視 → 機械語を読むか変換する → 変換した時は自分を起動し直す → 動かす上限に下げる → `ready`。

**親が死んだ時**: sidecar は起動のたびに（自分を起動し直した後も）`PR_SET_PDEATHSIG` を SIGKILL にします。親側の口の写しを別のプロセスが持っていても、親が死ねば sidecar は死にます。設定した直後に、親が `--fd` の対を作ったプロセス（`SO_PEERCRED`）のままかを見て、違えば `the parent that made --fd is gone` を出して 0 以外で終わります。したがって次の条件があります。

- **起こすのは Node の本体の thread から**（起こした thread が終わった時に SIGKILL が届く。worker thread から起こすと、その thread の終了で sidecar が死ぬ）
- **socket の対を作ったプロセスが、直接の親であること**（間に、`exec` で置き換わらない shell や wrapper を挟まない †）。`child_process.spawn` の `stdio` の `'pipe'` はこの条件を満たします

`--fd` が開いていない番号なら `cannot use --fd` を出して 0 以外で終わります。

## 7. `describe`

引数は `describe` だけ。標準出力に 1 行の JSON を出して 0 で終わります。部品は読みません。上限の引数は要りません。

```json
{"interfaces":[{"world":"honi:plugin-host/backend-plugin","version":"0.2.0","witSha256":"<64 桁>","protocol":1,"compatibility":"<64 桁>"}],"wasmtime":"52.0.1","target":"x86_64-unknown-linux-gnu"}
```

- `witSha256` は、build の時に読んだ `plugin-sources/wit/world.wit` の中身の sha256
- `compatibility` は、互いの機械語を読めるかの値。メモリの上限の引数を変えても変わらない。`ready` の `compatibility` と同じ
- 一覧は今は 1 件。サーバーは `world` で 1 件を選び、知らない件は無視する（区切り 2b）†

## 8. サーバーが守ること（sidecar の外の決まり）

区切り 4 の見張りが持ちます。sidecar は確かめないか、守れません。

**故障と時間**
- `create`・`init`・`call` の 1 件ごとに経過時間の上限を持ち、過ぎたら `drop` する（眠る部品、ホストの中の計算は `--run-limit-ms` が数えない）
- サーバーが閉じていないのに sidecar が終わったら、終了コードに関わらず故障とする。終了コード 0 を「正しく閉じた」と読まない
- `createFailed` の `stale`・`refused` を、「作れなかった（プラグインの失敗）」と数えない

**送る物**
- 送る出口の 1 か所で、次を守る †
  - 文字列は、切れた絵文字（組の片方だけの文字）を含めない（`toWellFormed()` に通す）。含めると sidecar が終わる。`JSON.stringify` は `\ud83d` のまま書くので、それだけでは防げない
  - JSON の長さが `--max-frame-kib` 以下であることを確かめる。`hostReply` が越える時は、代わりに `ok: false` の短い返事を送る。越えて送ると sidecar が終わり、ほかの要求も失敗する
  - `$u64` は範囲内の 10 進の文字列。入れ子は 127 段まで

**使う順と番号**
- `ready` を受け取るまで枠を送らない（送っても、読むのは `ready` の後。変換の間は `ping` にも答えない †）
- `created` の後、最初に `init` を `call` で送り、`ok: true` を待ってから使う。sidecar は `init` を自分では呼ばない †
- `inst` と `id` は、そのプロセスで 1 度しか使わない
- `trap`・`limit`・`createFailed` の後は、`drop` を送ってから次の `create`
- 1 実体に同時に送る `call` は 1 件

**起こす所と止める所**
- 本体の thread から、socket の対を作ったプロセスが直接の親として起こす（6 節）
- 環境変数は空（`env: {}`）で起こす。sidecar は受け取った環境変数を、起動し直した後にもそのまま持つ †
- Node と sidecar は同じ「時計の名前空間」に置く（分けると `deadline` がずれる）†
- sidecar を止める信号は **SIGKILL だけ**。外から SIGSEGV などを送らない（1 回受けると見た目は正常のまま、次にプラグインが 1 つ落ちた時に sidecar ごと落ちる †）
- manifest のメモリの宣言は 128MiB まで（仮の決め）。越える物は起こす前に断り、理由を一覧に出す †
- 外から sidecar のメモリを見る時は `/proc/<pid>/statm`・`status`・`stat` を使う。`smaps`・`smaps_rollup`・`maps`・`io`・`environ`・`fd/`・`exe` は読めない †
