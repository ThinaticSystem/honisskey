# multi-surface-interface-exposer

アプリの操作と状態を1回だけ宣言し、画面（DOM）、コマンドライン、REST、WebMCP から同じ定義として使うためのライブラリです。略して MSIE と呼びます。

## 入れ方

npm にはまだ登録していません。Git から、`msie` という別名で入れます。

```sh
# npm 12
npm install --allow-git=all "msie@git+https://github.com/ThinaticSystem/multi-surface-interface-exposer.git" zod
```

pnpm は 12.30.1 以上が要ります（このリポジトリは SHA-256 形式です）。入れるときに型を作るので、`pnpm-workspace.yaml` の `allowBuilds` で許可します。

```yaml
allowBuilds:
  "multi-surface-interface-exposer@git+https://github.com/ThinaticSystem/multi-surface-interface-exposer.git#<コミットの全桁>": true
```

```sh
pnpm add "msie@git+https://github.com/ThinaticSystem/multi-surface-interface-exposer.git#<コミットの全桁>" zod
```

`zod`・`valibot`・`arktype` は、使う検証ライブラリだけを入れます。
入口は `msie`・`msie/core/…`・`msie/schema/…`・`msie/adapter/…` の4つです。

## 使い方

```js
import { z } from 'zod'
import { app, operation, present, start, state } from 'msie'
import { dom } from 'msie/adapter/dom.js'

const counter = app('counter', () => {
  let count = 0
  const current = state('count', z.number(), { read: () => count })
  const increment = operation('increment', { changes: [current], run: () => { count += 1 } })
  present(current, { name: '回数' })
  present(increment, { name: '増やす' })
})

void start(counter(undefined), {}, { embedded: [dom()] })
```

同じ定義を `msie/adapter/cli.js`・`msie/adapter/rest.js`・`msie/adapter/webmcp.js` にも渡せます。動く例は、このリポジトリの `app/` にあります。

## 試験

```sh
npm install
npx playwright-core install chromium
npm test
```

ブラウザーを使う試験は Chromium が要ります。別の場所の Chromium は、環境変数 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` で指定します。

## ライセンス

MIT
