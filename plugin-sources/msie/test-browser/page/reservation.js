/**
 * テスト用のページ: reservation の宣言と、決定的な時計・ID。期限切れのタイマーは動かさない。
 * 画面の身元は pageOptions.identity。testControl.invokeAs で、別の身元の呼び出し元として操作を実行できる。
 * pageOptions.arranged が真なら、関係を付けた組み立て関数（relations.js）で組み立てる。
 */
import { reservation } from '../../app/reservation/app.js'
import { reservationArranged } from '../../app/reservation/relations.js'
import { start } from './observe.js'

let lastId = 0

const definition = (globalThis.pageOptions.arranged ? reservationArranged : reservation)({
  clock: () => 0,
  nextId: () => `hold-${lastId += 1}`,
  every: () => {},
})

globalThis.testControl = {
  /**
   * 画面とは別の身元の呼び出し元（machine）として操作を実行する。
   * @param {string | null} identity @param {string} name @param {unknown} [input] @returns {Promise<unknown>} 最後の要素
   */
  invokeAs: async (identity, name, input) => {
    let last = null
    for await (const element of definition.connect({ kind: 'machine', client: null, identity }).invoke(name, input)) last = element
    return last
  },
}
globalThis.started = start(definition)
