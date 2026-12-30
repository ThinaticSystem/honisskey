/**
 * 端末の通知の許可を、設定で指された操作を面で始める前に、わけの文を添えて求める。
 */
import { missingFrom } from './views.js'

/**
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {{ operations: readonly string[], reason: string, when: Readonly<Record<string, string>> }} AskSettings
 *   reason は、わけの文。when は、求める条件（状態の名前から、項目の名前へ。どれかが、値を持って真なら求める。まだ読めていないあいだも求める）
 */

/**
 * @param {readonly import('msie/core/app.js').View[]} views 登録のときの describe() の結果
 * @param {AskSettings | undefined} ask
 * @param {import('./registration.js').Assembly['notifier']} notifier
 * @returns {(definition: Definition) => Definition} 設定か、ポートが無ければ、定義をそのまま返す
 * @throws 設定の操作か状態が、定義に無いとき
 */
export function askingFirst(views, ask, notifier) {
  if (ask === undefined) return (definition) => definition

  const { operations, reason, when } = ask
  const strangers = missingFrom(views, { states: Object.keys(when), operations })
  // ログインしていない利用者には、何も見えないことがある（設定の誤りは、利用者がいるときに分かる）
  if (strangers.length > 0 && views.length > 0) throw new Error(`設定 notification.ask の ${strangers.join('、')} という操作（か状態）が、定義にありません`)
  if (notifier === undefined) return (definition) => definition

  return (definition) => ({
    ...definition,
    connect: (caller) => {
      const session = definition.connect(caller)
      if (notifier.askable() && session.describe().some((view) => view.type === 'operation' && operations.includes(view.name))) {
        for (const name of Object.keys(when)) void session.load(name)
      }

      const wanted = () => Object.entries(when).some(([name, field]) => {
        const { revision, error, value } = session.loaded(name)
        // 読めていないあいだは、求める（分からないことを、切ってあることにしない）
        if (revision === 0 || error !== null) return true
        return typeof value === 'object' && value !== null && Boolean(Reflect.get(value, field))
      })

      return {
        ...session,
        invoke: (name, ...rest) => {
          if (!operations.includes(name) || !wanted()) return session.invoke(name, ...rest)

          // NOTE: 求めるのは、呼ばれた、その場で（利用者の操作の中）。実行は、答えのあと
          const asked = notifier.ask(reason)
          return (async function* asking() {
            await asked
            yield* session.invoke(name, ...rest)
          })()
        },
      }
    },
  })
}
