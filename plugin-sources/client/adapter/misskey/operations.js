/**
 * 面の無い所（通知のボタン、問いの窓、利用者を出した時の調べ）で、操作を実行する。
 */
import { holdersOf, subjectOf } from 'msie'
import { operationOf } from './views.js'

/**
 * @typedef {import('msie/core/app.js').Session} Session
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {{ name: string, title: string, subject: { field: string, entity: string } | null }} Button 画面の外の口が実行する操作。title は、操作の表示名
 */

/**
 * @param {Registration} registration
 * @param {string} key 設定の鍵
 * @param {string} name 操作の名前
 * @returns {Button}
 * @throws 操作が、定義に無いとき
 */
export function buttonOf(registration, key, name) {
  const view = operationOf(registration, key, name)
  return { name, title: view.text.name, subject: subjectOf(view) }
}

/** ボタンの指す「もの」を持つ状態の名前（いま指せるかを、コアに聞くために読む） @param {Registration} registration @param {readonly Button[]} buttons */
export const holdersFor = ({ views }, buttons) => [
  ...new Set(buttons.flatMap(({ subject }) => (subject === null ? [] : holdersOf(views, subject.entity).map((holder) => holder.state)))),
]

/**
 * @param {Session} session
 * @param {Button} button
 * @returns {Record<string, string> | null} いま指す先。ものを指さなければ空。指せるものが 1 つでなければ null
 */
export function pointedBy(session, { name, subject }) {
  if (subject === null) return {}
  const candidates = session.candidates(name, subject.field).filter((id) => session.can(name, { [subject.field]: id }))
  return candidates.length === 1 ? { [subject.field]: candidates[0] } : null
}

/**
 * 面の無い所で操作を実行して、読み切る。
 * @param {Session} session
 * @param {string} name
 * @param {Record<string, unknown>} input
 * @returns {Promise<string | null>} 失敗の文。済んだら null
 */
export async function performed(session, name, input) {
  let failed = null
  for await (const element of session.invoke(name, input)) if ('error' in element) failed = element.error.message
  return failed
}
