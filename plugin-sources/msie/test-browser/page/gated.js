/**
 * テスト用のページ: adapter/arranged.fixture.js の小さな定義 gated（作業は、準備が済むまで使えない。どの呼び出し元にも見える）。
 * pageOptions.prepared が真なら、準備を済ませてから描く（ページを開き直した後の様子）。
 */
import { gated } from '../../adapter/arranged.fixture.js'
import { start } from './observe.js'

const definition = gated(undefined)

globalThis.started = (async () => {
  if (globalThis.pageOptions.prepared === true) {
    // 最後の要素まで読むと、実行が終わる
    for await (const element of definition.connect({ kind: 'machine', client: null, identity: null }).invoke('prepare', {})) void element
  }
  await start(definition)
})()
