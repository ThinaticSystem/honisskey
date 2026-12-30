/**
 * 問いの窓: 状態の値の、見分ける値が替わったら、確かめの窓を開き、値が無くなったら、答えを返さずに閉じる。
 */
import { noticeOf } from './notice.js'
import { buttonOf, holdersFor, pointedBy, performed } from './operations.js'

/**
 * 利用者がいなければ、何もしない。
 * @param {import('./registration.js').Registration} registration
 * @param {{ state: string, accept: string, decline: string }} settings
 */
export function watchQuestion(registration, { state: stateName, accept, decline }) {
  const { who, watch, assembly: { notifier } } = registration
  if (who.identity === null) return

  const key = 'notification.question'
  const noticed = noticeOf(registration, key, stateName)
  const agree = buttonOf(registration, key, accept)
  const refuse = buttonOf(registration, key, decline)
  if (notifier === undefined) return

  const holders = holdersFor(registration, [agree, refuse])
  /** @type {string | null} 問うた値の、見分ける値 */
  let told = null
  /** @type {{ close: () => void } | null} 開いている窓 */
  let open = null

  /** @param {boolean} agreed */
  const answered = async (agreed) => {
    open = null
    const button = agreed ? agree : refuse
    // 指す先の状態が、操作の後で古いままなら、読んでから決める
    for (const name of holders) if (session.loaded(name).stale) await session.load(name)
    const refs = pointedBy(session, button)
    // 押された口が何も出来ない時は、黙って窓だけを閉じない
    if (refs === null) return notifier.fail(`「${button.title}」は、いま実行できません`)

    const failed = await performed(session, button.name, refs)
    if (failed !== null) notifier.fail(failed)
  }

  const update = () => {
    const notice = noticed(session)
    if ((notice?.id ?? null) === told) return

    told = notice?.id ?? null
    open?.close()
    open = null
    if (notice === null || notice.title === null) return
    open = notifier.question({ title: notice.title, body: notice.body, ok: agree.title, cancel: refuse.title, answered: (agreed) => { void answered(agreed) } })
  }

  const session = watch([...new Set([stateName, ...holders])], update)
}
