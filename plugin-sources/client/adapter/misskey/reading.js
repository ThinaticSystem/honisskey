/**
 * 登録したあいだ、状態を読んで、見続ける（面の外で使う値: アバターの印、ウィジェットとナビゲーションの出し隠し、知らせ）。
 */

/**
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {import('msie/core/app.js').Session} Session
 * @typedef {import('msie/core/app.js').Caller} Caller
 * @typedef {(names: readonly string[], update: () => void) => Session} Watch
 *   names の状態を、まだ読み始めていなければ読み始め、読めたときと、変更の通知のたびに、update を呼ぶ。返るのは、覚えを見るセッション
 */

/**
 * セッションは、要るときに 1 つだけ繋ぎ、同じ状態は、差し込み口をまたいで 1 度だけ読む。
 * 読みは、待たない。読めなければ（断り）、その状態を使う印や知らせが出ないだけ。
 * @param {Definition} definition
 * @param {Caller} who 登録のときの利用者
 * @returns {Watch}
 */
export function watcherOf(definition, who) {
  /** @type {Session | null} */
  let session = null
  /** @type {Map<string, Promise<unknown>>} 読み始めた状態の名前から、その読みへ */
  const reads = new Map()
  return (names, update) => {
    const connected = (session ??= definition.connect(who))
    connected.subscribe(update)

    for (const name of names) {
      let reading = reads.get(name)
      if (reading === undefined) {
        reading = connected.load(name)
        reads.set(name, reading)
        rereadWhenPermitted(connected, name)
      }
      void reading.then(update)
    }

    return connected
  }
}

/**
 * 利用者の決まりは、画面を開いた後に届くことがある（本体は、保存していた利用者の情報を先に使い、後から取り直す）。
 * 届く前に許可が無くて断られた状態を、条件が成り立った時に読み直す。
 * @param {Session} session
 * @param {string} name 状態の名前
 */
function rereadWhenPermitted(session, name) {
  const barred = () => session.loaded(name).refusal?.code === 'not_permitted'
  let was = barred()
  session.subscribe(() => {
    const now = barred()
    const permitted = was && !now
    // 読むと、ここがもう 1 度呼ばれるので、先に控える
    was = now
    if (permitted) void session.load(name)
  })
}
