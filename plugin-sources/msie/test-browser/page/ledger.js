/**
 * テスト用のページ: adapter/arranged.fixture.js の小さな定義 ledger（記録の一覧と、結果がその項目である操作: 足す・最後の1件を消す・読むだけ）。
 * pageOptions.shelved が真なら、shelved（一覧が、役目を果たし終えると畳まれる区画の中にある）を描く。
 * そのとき、pageOptions.opened が真なら、棚を開けてから描く（ページを開き直した後の様子）。
 */
import { ledger, shelved } from '../../adapter/arranged.fixture.js'
import { start } from './observe.js'

const definition = globalThis.pageOptions.shelved === true ? shelved(undefined) : ledger({})

globalThis.started = (async () => {
  if (globalThis.pageOptions.opened === true) {
    // 最後の要素まで読むと、実行が終わる
    for await (const element of definition.connect({ kind: 'machine', client: null, identity: null }).invoke('open', {})) void element
  }
  await start(definition)
})()
