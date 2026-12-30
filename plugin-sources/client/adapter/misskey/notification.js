/**
 * 端末の知らせ。出し方は、組み立てる側が渡したポート（notifier）。
 */
import { subjectOf } from 'msie'
import { noticeOf } from './notice.js'
import { watchPinned } from './pinned.js'
import { watchQuestion } from './question.js'
import { findOperation } from './views.js'

/**
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {object} NotificationSettings
 *   state の値は、どれも「もの」1 つか null で、呼び名（題）と、itemprop.content の文字の項目（本文）を持つ（toast は、呼び名が無くてよい）
 * @property {{ state: string }} [alert]
 * @property {{ state: string }} [toast] 画面の中だけで知らせる
 * @property {{ state: string, operations: readonly string[] }} [status] 出し続ける。operations は、ボタンにする操作の名前（書いた順）
 * @property {{ state: string, accept: string, decline: string }} [question] 画面の外で起きたことを問う。accept は実行する口、decline はやめる口（Esc・窓の外も）の操作
 * @property {import('./permission.js').AskSettings} [ask] 通知の許可を求める時
 */

/**
 * @param {Registration} registration
 * @param {NotificationSettings} settings
 */
export function registerNotification(registration, { alert, toast, status, question }) {
  const { definition, assembly: { notifier } } = registration
  if (alert !== undefined) {
    const tag = `honiplug:${definition.name}.${alert.state}`
    watchNotice(registration, 'alert', alert, (content) => { notifier?.alert({ tag, group: definition.name, ...content }) })
  }

  if (toast !== undefined) {
    watchNotice(registration, 'toast', toast, ({ title, body, spoken }) => { notifier?.tell(title === null ? body : `${title} ${body}`, spoken) })
  }
  if (status !== undefined) watchPinned(registration, status)
  if (question !== undefined) watchQuestion(registration, question)
}

/**
 * 値の、見分ける値が替わるたびに、1 回知らせる。
 * @param {Registration} registration
 * @param {'alert' | 'toast'} kind 設定の鍵。alert は、呼び名（知らせの題）が要る
 * @param {{ state: string }} settings
 * @param {(content: any) => void} deliver
 */
function watchNotice(registration, kind, { state: stateName }, deliver) {
  const { who, watch, assembly: { notifier } } = registration
  if (who.identity === null) return

  const noticed = noticeOf(registration, `notification.${kind}`, stateName)
  if (notifier === undefined) return

  /** @type {string | null} 知らせた値の、見分ける値 */
  let told = null
  const session = watch([stateName], () => {
    const notice = noticed(session)
    if (notice === null) {
      told = null
      return
    }

    if (notice.id === told || (kind === 'alert' && notice.title === null)) return

    told = notice.id
    const { id: _id, ...content } = notice
    deliver(content)
  })
}

/**
 * @param {readonly import('msie/core/app.js').View[]} views
 * @param {NotificationSettings} settings
 * @returns {string[]} 知らせのためだけの状態と操作（ものを指さないもの）の名前。面には、描かない
 */
export function notificationOnly(views, { alert, toast, status, question }) {
  const states = [alert, toast, status, question].flatMap((settings) => (settings === undefined ? [] : [settings.state]))
  const operations = [...(status?.operations ?? []), ...(question === undefined ? [] : [question.accept, question.decline])]
  return [...states, ...operations.filter((name) => {
    const view = findOperation(views, name)
    return view !== undefined && subjectOf(view) === null
  })]
}
