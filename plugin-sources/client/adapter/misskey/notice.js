/**
 * 知らせにする状態の値（「もの」1 つか null）を、知らせの中身に読み替える。
 */
import { shapeOf, unwrap } from 'msie'
import { stateOf, topThingOf } from './views.js'

/**
 * @typedef {{ id: string, title: string | null, body: string, icon?: string, url?: string, spoken?: string }} Notice
 *   id は、ものの見分ける値。title は、呼び名（持たないものでは null）。body・icon・url・spoken は、項目の役 itemprop の content・image・url・summary。
 *   spoken は、読み上げる文が、出す文と違う時だけ在る
 */

/**
 * @param {import('./registration.js').Registration} registration
 * @param {string} key 設定の鍵（誤りの文に出す）
 * @param {string} stateName
 * @returns {(session: import('msie/core/app.js').Session) => Notice | null} 値が無い（読めていない）あいだは null
 */
export function noticeOf(registration, key, stateName) {
  const shape = shapeOf(stateOf(registration, key, stateName).schema)
  const thing = topThingOf(shape)
  const inner = unwrap(shape)
  const roles = inner.kind === 'object' ? inner.fields : []

  /** @param {string} role @returns {string | undefined} その役の項目の名前 */
  const fieldOf = (role) => roles.find((field) => field.shape.itemprop === role)?.key
  const content = fieldOf('content')
  if (thing === null || inner.kind !== 'object' || content === undefined) {
    throw new Error(`設定 ${key} の状態 ${stateName} の値は、itemprop.content の項目を持つ「もの」にします（定義 ${registration.definition.name}）`)
  }

  const image = fieldOf('image')
  const url = fieldOf('url')
  const summary = fieldOf('summary')
  return (session) => {
    const { value } = session.loaded(stateName)
    if (typeof value !== 'object' || value === null) return null

    /** @param {string | undefined} field @returns {string | null} */
    const text = (field) => {
      const found = field === undefined ? null : Reflect.get(value, field)
      return typeof found === 'string' && found !== '' ? found : null
    }

    const id = text(thing.key)
    const title = session.nameOf(thing.entity, value)
    if (id === null) return null

    const icon = text(image)
    const target = text(url)
    const spoken = text(summary)
    return {
      id,
      title,
      body: text(content) ?? '',
      ...(icon === null ? {} : { icon }),
      ...(target === null ? {} : { url: target }),
      ...(spoken === null ? {} : { spoken }),
    }
  }
}
