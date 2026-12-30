/**
 * ナビゲーション: ページへ移る項目を 1 つ、ホストに足させる。題・絵・行き先は、ページのもの。
 */
import { missingFrom } from './views.js'

/**
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {{ operations?: readonly string[] }} NavigationSettings
 *   operations は、項目を出す条件。そのどれかが、いまの利用者に許されているあいだだけ、項目を出す（見るのは実行条件だけ。通信しない）。省くと、この条件は無い
 */

/**
 * @param {Registration} registration
 * @param {NavigationSettings} settings
 * @param {import('./page.js').RegisteredPage | null} page
 * @param {readonly string[]} drawn ページに描く状態の名前
 */
export function registerNavigation(registration, { operations = [] }, page, drawn) {
  const { definition, host } = registration
  if (page === null) throw new Error(`設定 navigation には、page の設定が要ります（定義 ${definition.name}。項目の行き先は、ページです）`)
  const { path, title, icon } = page
  const handle = host.navigation({ path, title, ...(icon === undefined ? {} : { icon }) })
  watchNavigation(registration, { operations, drawn }, handle)
}

/**
 * ページに描く状態の全部が、作者の、同じ出どころの断りで読めないあいだと、操作のどれも、いまの利用者に許されていないあいだ、項目を隠す。
 * 項目を隠すためだけには、状態を読まない（ほかの差し込み口と、ページが読んだ覚えを見る）。
 * @param {Registration} registration
 * @param {{ operations: readonly string[], drawn: readonly string[] }} watched
 * @param {import('../misskey.contract.js').NavigationHandle} handle
 */
function watchNavigation({ definition, views, who, watch }, { operations, drawn }, { show }) {
  // 操作は、登録のときの利用者に見えていなくても（ログインしていない）、定義に在ればよい。在るかは、利用者がいるときに確かめる
  if (who.identity === null || operations.length === 0) return

  const unknown = missingFrom(views, { operations })
  if (unknown.length > 0) throw new Error(`設定 navigation.operations の ${unknown.join('、')} という操作が、定義 ${definition.name} にありません`)

  /** @param {string} name @returns {string | null} その状態が、作者の断りで読めないと分かっていれば、断りの出どころ。ほかは null */
  const refusedBy = (name) => {
    const { error } = session.loaded(name)
    return error !== null && (error.code === 'unavailable' || error.code === 'not_permitted') ? error.origin?.code ?? `${error.code}:${error.message}` : null
  }

  const update = () => {
    const [first] = drawn.map(refusedBy)
    const permitted = operations.some((name) => session.refusal(name)?.code !== 'not_permitted')
    show(permitted && (first === undefined || first === null || !drawn.every((name) => refusedBy(name) === first)))
  }

  const session = watch([], update)
  update()
}
