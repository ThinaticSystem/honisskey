/**
 * 定義の記述（describe() の結果）から、設定に書いた名前の物を探し、1 つの面に見せる分を選ぶ。
 */
import { holdersOf, subjectOf, unwrap } from 'msie'

/**
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {import('msie/core/app.js').Session} Session
 * @typedef {import('msie/core/app.js').View} View
 * @typedef {Extract<View, { type: 'state' }>} StateView
 * @typedef {Extract<View, { type: 'operation' }>} OperationView
 * @typedef {import('msie/core/shape.js').Shape} Shape
 * @typedef {import('./registration.js').Registration} Registration
 */

/**
 * @param {readonly View[]} views
 * @param {string} name
 * @returns {StateView | undefined}
 */
const findState = (views, name) =>
  /** @type {StateView | undefined} */ (views.find((view) => view.type === 'state' && view.name === name))

/**
 * @param {readonly View[]} views
 * @param {string} name
 * @returns {OperationView | undefined}
 */
export const findOperation = (views, name) =>
  /** @type {OperationView | undefined} */ (views.find((view) => view.type === 'operation' && view.name === name))

/**
 * @param {Registration} registration
 * @param {string} key 設定の鍵（誤りの文に出す）
 * @param {string} name
 * @returns {StateView}
 * @throws 状態が、定義に無いとき
 */
export function stateOf({ definition, views }, key, name) {
  const found = findState(views, name)
  if (found === undefined) throw new Error(`設定 ${key} の ${name} という状態が、定義 ${definition.name} にありません`)
  return found
}

/**
 * stateOf と同じに、操作を探す
 * @param {Registration} registration
 * @param {string} key
 * @param {string} name
 * @returns {OperationView}
 */
export function operationOf({ definition, views }, key, name) {
  const found = findOperation(views, name)
  if (found === undefined) throw new Error(`設定 ${key} の ${name} という操作が、定義 ${definition.name} にありません`)
  return found
}

/**
 * @param {readonly View[]} views
 * @param {{ states?: readonly string[], operations?: readonly string[] }} names
 * @returns {string[]} 定義に無い名前
 */
export const missingFrom = (views, { states = [], operations = [] }) => [
  ...states.filter((name) => findState(views, name) === undefined),
  ...operations.filter((name) => findOperation(views, name) === undefined),
]

/**
 * 状態の値の形の、いちばん外の「もの」（値そのものか、一覧の項目）。
 * @param {Shape} shape 状態の値の形
 * @returns {{ entity: string, key: string } | null} ものの名前と、見分ける項目の名前。値が、ものでなければ null
 */
export function topThingOf(shape) {
  const inner = unwrap(shape)
  if (inner.kind === 'list') return topThingOf(inner.item)
  const key = inner.kind === 'object' ? inner.fields.find((candidate) => candidate.itemKey) : undefined
  return inner.kind === 'object' && inner.entity !== undefined && key !== undefined ? { entity: inner.entity, key: key.key } : null
}

/**
 * @param {readonly View[]} views describe() の結果
 * @param {readonly string[]} stateNames
 * @returns {View[]} その状態と、dom アダプターが、その状態の中のものの所に置くもの（その状態が含むものの操作と、そのものの別の形を読む状態）
 */
export function regionOf(views, stateNames) {
  /** @param {string} entity ものの名前 */
  const held = (entity) => holdersOf(views, entity).some((holder) => stateNames.includes(holder.state))
  return views.filter((view) => {
    if (view.type === 'state') {
      const of = view.external?.of ?? null
      return stateNames.includes(view.name) || (of !== null && held(of.entity))
    }

    const subject = subjectOf(view)
    return subject !== null && held(subject.entity)
  })
}

/**
 * @param {readonly View[]} views
 * @param {readonly string[]} stateNames
 * @param {readonly string[]} operationNames
 * @returns {View[]} regionOf のうち、状態と、名前を書いた操作だけ。操作は、書いた順
 */
export function arrangedRegionOf(views, stateNames, operationNames) {
  const region = regionOf(views, stateNames)
  return [...region.filter((view) => view.type === 'state'), ...operationNames.flatMap((name) => findOperation(region, name) ?? [])]
}

/**
 * セッションを、一部の状態と操作だけが見えるセッションに見せる。実行と読みと覚えは、元のセッションのまま。
 * @param {Session} session
 * @param {(views: readonly View[]) => View[]} keep describe() の結果から、見せるものを選ぶ
 * @param {boolean} [arranged] 配置（区画の並び）を、そのまま渡すか。省くと、渡さない
 * @returns {Session}
 */
export function narrowedSession(session, keep, arranged = false) {
  return {
    ...session,
    describe: () => keep(session.describe()),
    // 配置（区画の並び）は、定義の全体についてのものなので、状態を選んで描くときは、渡さない（present の順のまま置かれる）。
    // NOTE: shortcut: 一部の状態を除くだけのときは、そのまま渡す（除いた状態を、区画から外しては、いない）。配置を持つ定義に、どのページにも残る面を足すときに、外す
    arrange: arranged ? session.arrange : () => null,
  }
}

/**
 * 定義を、一部の状態と操作だけが見える定義に見せる。実行と読みは、元の定義のまま。
 * @param {Definition} definition
 * @param {(views: readonly View[]) => View[]} keep describe() の結果から、見せるものを選ぶ
 * @param {boolean} [arranged] 配置（区画の並び）を、そのまま渡すか。省くと、渡さない
 * @returns {Definition}
 */
export function narrowedTo(definition, keep, arranged = false) {
  return { ...definition, connect: (caller) => narrowedSession(definition.connect(caller), keep, arranged) }
}
