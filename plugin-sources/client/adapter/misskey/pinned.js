/**
 * 出し続ける通知: 状態の値が在るあいだ、端末の通知を 1 件出し続ける。ボタンは、いま実行できる操作。
 */
import { noticeOf } from './notice.js'
import { buttonOf, holdersFor, pointedBy, performed } from './operations.js'

/**
 * 利用者がいなければ、何もしない。
 * @param {import('./registration.js').Registration} registration
 * @param {{ state: string, operations: readonly string[] }} settings
 */
export function watchPinned(registration, { state: stateName, operations }) {
  const { definition, who, watch, assembly: { notifier } } = registration
  if (who.identity === null) return

  const noticed = noticeOf(registration, 'notification.status', stateName)
  const buttons = operations.map((name) => buttonOf(registration, 'notification.status.operations', name))
  if (notifier === undefined) return

  const holders = holdersFor(registration, buttons)
  /** @param {import('./operations.js').Button} button @returns {Record<string, string> | null} */
  const pointed = (button) => pointedBy(session, button)

  const act = (/** @type {string} */ action) => {
    const button = buttons.find((candidate) => candidate.name === action)
    const refs = button === undefined ? null : pointed(button)
    if (refs === null) return
    // NOTE: 成り行きは、描かない（通知のボタンは、画面の外で押される）。断りと失敗は、知らせないと、済んだと思われるので、誤りの窓を出す
    void performed(session, action, refs).then((failed) => { if (failed !== null) notifier.fail(failed) })
  }

  const { set } = notifier.pin(definition.name, `${definition.name}.${stateName}`, act)
  /** @type {Set<string>} 読み直している状態の名前 */
  const reading = new Set()

  /**
   * 操作が変えたと宣言した状態は、覚えが古くなる（古い覚えの項目は、実行条件に使われない = ボタンを出すかを、決められない）。
   * 描く面は、読み直すが、ここには面が無いので、自分で読み直す
   */
  const refresh = () => {
    for (const name of holders) {
      if (!session.loaded(name).stale || reading.has(name)) continue

      reading.add(name)
      void session.load(name).then(() => {
        reading.delete(name)
        update()
      })
    }
  }

  const update = () => {
    refresh()
    const notice = noticed(session)
    if (notice === null || notice.title === null) {
      set(null)
      return
    }

    const { id: _id, title, ...rest } = notice
    const content = { title, ...rest }
    const actions = buttons.flatMap((button) => {
      const refs = pointed(button)
      return refs !== null && session.can(button.name, refs) ? [{ action: button.name, title: button.title }] : []
    })

    set({ ...content, actions })
  }

  const session = watch([...new Set([stateName, ...holders])], update)
  update()
}
