/**
 * ものを指す入力に並べられた条件（表現の refs にある、宣言の条件と、関数の条件の説明文）を、人が読める1つの文にする。
 * cli のヘルプと、webmcp のツールの説明が、同じ文を使う。宣言の条件の読み方（狭め方）と、文にする言い方は、コアに聞き、ここでは JSON Schema を解釈しない
 * （コアが、条件に合わなくて断るときの文言と、同じ言い方になる）。関数の条件は、作者が書いた説明文を、そのまま並べる。題材を知らない。
 */
import { clauseOf, entityFields, exclusiveSetsOf, holdersOf, narrowingsOf, shapeOf } from '../core/index.js'

/**
 * @typedef {import('../core/app.js').View} View
 * @typedef {import('../core/app.js').OperationView} OperationView
 * @typedef {import('../core/app.js').EntityRefView} EntityRefView
 */

/**
 * @param {string} entity ものの名前
 * @param {readonly View[]} views 同じ呼び出し元の、すべての表現
 * @returns {import('../core/shape.js').Field[]} そのものの項目。表示名を読むのに使う
 */
function fieldsFor(entity, views) {
  const held = holdersOf(views, entity).map((holder) => holder.state)
  // 項目の表示名は、そのものの実体を含む状態と、そのものの別の形を読む状態（あとから届く項目を持つ形）の、スキーマから読む
  const shapes = views.flatMap((view) => (view.type === 'state' && (held.includes(view.name) || view.external?.of?.entity === entity) ? [shapeOf(view.schema)] : []))
  return entityFields(shapes, entity)
}

/**
 * @param {EntityRefView} reference ものを指す入力
 * @param {readonly View[]} views 同じ呼び出し元の、すべての表現。項目の表示名を、そのものを含む状態のスキーマから読む（見えている状態に無ければ、項目の名前で言う）
 * @returns {string} 「条件: 受付中 が true、期限の前」。宣言の条件の文のあとに、関数の条件の説明文。条件が無ければ空
 */
export function conditionNote(reference, views) {
  const { condition, checks = [] } = reference
  if (condition === undefined && checks.length === 0) return ''
  const fields = fieldsFor(reference.entity, views)
  const declared = condition === undefined ? [] : narrowingsOf(condition).map((narrowing) => clauseOf(narrowing, fields))
  return `条件: ${[...declared, ...checks].join('、')}`
}

/**
 * 済むと成り立つこと（表現の操作の ensures）を、人が読める文にする。試し書き: 語の一式・段 2。条件と同じ文の作り方（コアの clauseOf）で言う。
 * @param {OperationView} view
 * @param {readonly View[]} views 同じ呼び出し元の、すべての表現
 * @param {(field: string) => string} [fieldName] 入力の項目名の、そのターゲットでの言い方（cli は、オプションの名前）
 * @returns {string[]} 入力の項目ごとに1つ。「済むと、noteId に指したものは、お気に入りに入っている が true」。関数で書いた項目は「…は、入力による」。書いていなければ空
 */
export function ensuresNotes(view, views, fieldName = (field) => field) {
  return Object.entries(view.ensures ?? {}).map(([field, ensured]) => {
    const clauses = 'condition' in ensured ? narrowingsOf(ensured.condition).map((narrowing) => clauseOf(narrowing, fieldsFor(view.refs[field].entity, views))).join('、') : '入力による'
    return `済むと、${fieldName(field)} に指したものは、${clauses}`
  })
}

/**
 * 同じ事実についての、排他な操作の組（コアが、表現から導く）のうち、その操作が入っている組の、相手。試し書き: 語の一式・段 2。
 * @param {OperationView} view
 * @param {readonly View[]} views 同じ呼び出し元の、すべての表現
 * @returns {{ label: string, others: string[] }[]} 組ごと。label は、事実（ものの項目）の表示名。others は、相手の操作の名前。組に入っていなければ空
 */
export function exclusiveWith(view, views) {
  return exclusiveSetsOf(views).filter((set) => set.members.some((member) => member.operation === view.name)).map((set) => ({
    label: fieldsFor(set.entity, views).find((field) => field.key === set.key)?.shape.label ?? set.key,
    others: set.members.map((member) => member.operation).filter((name) => name !== view.name),
  }))
}
