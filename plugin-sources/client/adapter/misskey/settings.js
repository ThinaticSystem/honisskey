/**
 * 利用者ごとの設定: 設定で指された状態と、その操作だけを、ホストの置き場（本家の「設定 → HoniPlug」）に描く。
 */
import { holdersOf, shapeOf, subjectOf, unwrap } from 'msie'
import { placeKeptSurface } from './kept-surface.js'
import { missingFrom, narrowedTo, regionOf } from './views.js'

/** @typedef {import('msie/core/app.js').View} View */

/**
 * ログインしていなければ、面は足さない。
 * @param {import('./registration.js').Registration} registration
 * @param {readonly string[]} states 描く状態の名前（書いた順）。状態 1 つが、設定 1 組（折りたたみ 1 つ）
 * @returns {string[]} ページには描かないものの名前（その状態と、それだけを指す操作。操作を残すと、指す先を選ぶフォームとして、ページに出る）
 */
export function registerSettings(registration, states) {
  const { definition, views, who, host } = registration
  const missing = missingFrom(views, { states })
  if (missing.length > 0) throw new Error(`設定 settings の ${missing.join('、')} という状態が、定義 ${definition.name} にありません`)

  const region = regionOf(views, states)
  if (who.identity !== null) {
    const drawn = narrowedTo(definition, (all) => regionOf(all, states).sort((one, other) => states.indexOf(one.name) - states.indexOf(other.name)))
    host.settings({
      items: settingsItemsOf(region, states),
      mount: (container, marked) => placeKeptSurface(container, drawn, registration, { site: 'settings', marked }),
    })
  }

  const others = regionOf(views, views.flatMap((view) => (view.type === 'state' && !states.includes(view.name) ? [view.name] : [])))
  return region.filter((view) => !others.includes(view)).map((view) => view.name)
}

/**
 * 設定の面の項目の並び（ホストが、設定の検索の索引に足す）: 状態 1 つ（折りたたみ 1 つ）と、その中の、スイッチでない入力。
 * 折りたたみの初めのスイッチ（見出しの要約になる、有効の入切）は、折りたたみそのものとして数え、別の項目にしない（説明は、折りたたみの探す文に入れる）。
 * 鍵は、状態の名前か、「操作の名前.入力の名前」（面の部品が、同じ鍵で、示す所を選ぶ）
 * @param {readonly View[]} region 設定の面に描く状態と、それを指す操作
 * @param {readonly string[]} states 設定の面に描く状態の名前（書いた順）
 * @returns {import('../misskey.contract.js').HostSettingsItem[]}
 */
function settingsItemsOf(region, states) {
  return states.flatMap((name) => {
    const state = region.find((view) => view.type === 'state' && view.name === name)
    if (state?.type !== 'state') return []

    const operations = region.flatMap((view) => {
      const subject = view.type === 'operation' ? subjectOf(view) : null
      if (view.type !== 'operation' || subject === null || !holdersOf(region, subject.entity).some((holder) => holder.state === name)) return []
      const shape = view.input === null ? null : unwrap(shapeOf(view.input))
      const fields = shape?.kind === 'object' ? shape.fields.filter((field) => !Object.hasOwn(view.refs, field.key)) : []

      return [{ view, fields, toggle: fields.length === 1 && unwrap(fields[0].shape).kind === 'boolean' }]
    })

    const main = operations.find((operation) => operation.toggle)
    /** @param {readonly (string | null | undefined)[]} texts */
    const written = (...texts) => texts.flatMap((text) => (typeof text === 'string' && text !== '' ? [text] : []))
    return [
      { key: name, label: state.text.name, texts: written(state.text.purpose, main?.fields[0].shape.description) },
      ...operations.filter((operation) => operation !== main).flatMap(({ view, fields }) => fields.map((field) => ({
        key: `${view.name}.${field.key}`, label: unwrap(field.shape).label ?? view.text.name, texts: written(field.shape.description), parent: name,
      }))),
    ]
  })
}
