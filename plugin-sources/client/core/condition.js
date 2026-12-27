/**
 * ものの条件（ものを指す入力に書いた、形を狭めた JSON Schema）を、コアが、自分で読んで確かめる。検証ライブラリには確かめさせない。
 * 条件を読む（requirementsOf / narrowingsOf）、ものの値を確かめる（読んだ結果の allows）、人が読める文にする（clauseOf）の3つを、1つの読み方から作る。
 * 読める狭め方は9つ（等しい・どれか・値がある・値が無い・空でない・〜で始まる・数の範囲・配列の数・または）。それ以外は、位置と鍵を言う例外にする。
 * 3つの検証ライブラリの書き方の差（const に type を付けるか、null を許す項目を type の配列で書くか anyOf で書くか、前方一致の pattern の書き方、
 * 整数に安全な整数の範囲を必ず付けるか）は、ここが吸収する。すべて純粋関数。題材もライブラリも知らない。
 */
import { unwrap } from './shape.js'

/**
 * @typedef {import('./standard.js').JsonSchema} JsonSchema
 * @typedef {import('./shape.js').Shape} Shape
 * @typedef {import('./shape.js').Field} Field
 */

/** 数の範囲を言う、JSON Schema の鍵 */
const RANGE_KEYS = /** @type {const} */ (['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'])
/** 配列の数を言う、JSON Schema の鍵 */
const COUNT_KEYS = /** @type {const} */ (['minItems', 'maxItems'])
/** 狭め方ではない、添え書きの鍵 */
const ANNOTATIONS = ['title', 'description']
const READABLE = '等しい・どれか・値がある・値が無い・空でない・〜で始まる・数の範囲・配列の数・または'

/**
 * @typedef {{ kind: 'equals', value: unknown } | { kind: 'oneOf', values: unknown[] } | { kind: 'present' } | { kind: 'absent' }
 *   | { kind: 'nonEmpty' } | { kind: 'startsWith', prefix: string }
 *   | ({ kind: 'range' } & Partial<Record<typeof RANGE_KEYS[number], number>>)
 *   | ({ kind: 'count' } & Partial<Record<typeof COUNT_KEYS[number], number>>)} NarrowingKind
 *   equals は、値が等しい。oneOf は、値が、どれか。present は、値がある（その型の値で、null でない）。absent は、値が無い（null）。
 *   nonEmpty は、空でない（文字列か配列）。startsWith は、その文字で始まる。range は、数の範囲。count は、配列の数。
 *   range と count の鍵は、JSON Schema の鍵のまま（書いていない側は、鍵ごと無い）
 * @typedef {{ key: string } & NarrowingKind} FieldNarrowing ものの項目1つ分。key は、ものの項目の名前
 * @typedef {{ kind: 'anyOf', options: FieldNarrowing[][] }} Alternatives
 *   または。options のどれか1つの、すべての狭め方に合えばよい。1つの項目の「または」も、項目をまたぐ「または」も、この形
 * @typedef {{ kind: 'none' }} Nothing
 *   どれにも合わない。条件の全体が、検証ライブラリの never（JSON Schema の { not: {} }）のとき。項目の名前を持たない
 * @typedef {FieldNarrowing | Alternatives | Nothing} Narrowing 条件の1つ分
 * @typedef {{ narrowing: Narrowing, allows: (thing: Record<string, unknown>) => boolean }} Requirement
 *   読んだ条件の1つ分。allows は、ものの値が、その狭め方に合うか
 * @typedef {{ narrowing: NarrowingKind, allows: (value: unknown) => boolean }} Reading 項目の値1つについての、狭め方と、その確かめ
 */

/**
 * ものの条件を読む。並べた条件（allOf）は、すべてを、1つの並びにして返す（すべて満たすこと）。
 * @param {JsonSchema} condition 項目の決まった object の JSON Schema か、その「または」（anyOf）か、それらを並べたもの（allOf）
 * @param {string} [at] 例外の文言に出す位置
 * @returns {Requirement[]} properties の順
 * @throws 読めない狭め方があるとき。何が読めなかったかを言う
 */
export function requirementsOf(condition, at = '#') {
  if (!isRecord(condition)) throw new Error(`${at} は JSON Schema のオブジェクトではありません`)
  // 試し書き（第4版）: 条件の全体が never なら「どれにも合わない」。derived が、合うものが無い場合（認証していない呼び出し元の「自分の」）を返すためのもの
  if (isNothing(condition)) return [{ narrowing: { kind: 'none' }, allows: () => false }]
  if (Array.isArray(condition.allOf)) {
    assertOnly(condition, at, ['allOf'])
    return condition.allOf.flatMap((one, index) => requirementsOf(one, `${at}/allOf/${index}`))
  }
  if (!Array.isArray(condition.anyOf)) return objectRequirements(condition, at)
  assertOnly(condition, at, ['anyOf'])
  const options = condition.anyOf.map((option, index) => {
    const here = `${at}/anyOf/${index}`
    return objectRequirements(option, here).map((requirement) => {
      if (requirement.narrowing.kind === 'anyOf' || requirement.narrowing.kind === 'none') throw new Error(`${here} の「または」の中の「または」は、読めません`)
      return { narrowing: requirement.narrowing, allows: requirement.allows }
    })
  })
  return [{
    narrowing: { kind: 'anyOf', options: options.map((option) => option.map((requirement) => requirement.narrowing)) },
    allows: (thing) => options.some((option) => option.every((requirement) => requirement.allows(thing))),
  }]
}

/**
 * @param {unknown} condition
 * @returns {boolean} 検証ライブラリの never を JSON Schema に直したもの（{ not: {} } だけ）か。3つのライブラリとも、この形にする
 */
export const isNothing = (condition) => isRecord(condition) && Object.keys(condition).length === 1 && isRecord(condition.not) && Object.keys(condition.not).length === 0

/**
 * ものの条件を、狭め方の並びとして読む。確かめは要らず、文にしたり、数えたりするときに使う。
 * @param {JsonSchema} condition
 * @returns {Narrowing[]}
 * @throws 読めない狭め方があるとき
 */
export const narrowingsOf = (condition) => requirementsOf(condition).map((requirement) => requirement.narrowing)

/**
 * @param {unknown} schema 項目の決まった object の JSON Schema
 * @param {string} at
 * @returns {Requirement[]}
 */
function objectRequirements(schema, at) {
  if (!isRecord(schema) || schema.type !== 'object' || !isRecord(schema.properties)) throw new Error(`${at} は、項目の決まった object の JSON Schema ではありません`)
  assertOnly(schema, at, ['type', 'properties', 'required'])
  const required = Array.isArray(schema.required) ? schema.required : []
  return Object.entries(schema.properties).map(([key, property]) => {
    const options = readingsOf(property, `${at}/properties/${key}`).map(({ narrowing, allows }) => ({
      narrowing: { key, ...narrowing },
      // 書いていない項目は、省ける項目なら問わない（JSON Schema の properties と required と同じ読み方）
      allows: (/** @type {Record<string, unknown>} */ thing) => (thing[key] === undefined ? !required.includes(key) : allows(thing[key])),
    }))
    if (options.length === 1) return options[0]
    return { narrowing: { kind: 'anyOf', options: options.map((option) => [option.narrowing]) }, allows: (thing) => options.some((option) => option.allows(thing)) }
  })
}

/**
 * 項目1つ分の JSON Schema を、「または」でつながる狭め方の並びとして読む。
 * @param {unknown} property
 * @param {string} at
 * @returns {Reading[]} どれか1つに合えばよい。「または」でなければ、1つ
 */
function readingsOf(property, at) {
  if (!isRecord(property)) throw new Error(`${at} は JSON Schema のオブジェクトではありません`)
  if (Array.isArray(property.anyOf)) {
    assertOnly(property, at, ['anyOf'])
    return property.anyOf.flatMap((option, index) => readingsOf(option, `${at}/anyOf/${index}`))
  }
  // null を許す項目を、type の配列で書くライブラリがある。型ごとの「または」として読む（null には、ほかの鍵は掛からない）
  if (Array.isArray(property.type)) return property.type.flatMap((type) => readingsOf(type === 'null' ? { type } : { ...property, type }, at))
  return [readingOf(property, at)]
}

/**
 * @param {Record<string, unknown>} property 「または」を含まない、項目1つ分の JSON Schema
 * @param {string} at
 * @returns {Reading}
 */
function readingOf(property, at) {
  /** @param {...string} readable この狭め方として読める鍵 */
  const only = (...readable) => assertOnly(property, at, readable)
  if (Object.hasOwn(property, 'const')) {
    only('const', 'type')
    return equalTo(property.const, at)
  }
  if (Array.isArray(property.enum)) {
    only('enum', 'type')
    const values = property.enum.map((value) => primitive(value, at))
    return values.length === 1 ? equalTo(values[0], at) : { narrowing: { kind: 'oneOf', values }, allows: (value) => values.some((expected) => expected === value) }
  }
  switch (property.type) {
    case 'null':
      only('type')
      return { narrowing: { kind: 'absent' }, allows: (value) => value === null }
    case 'boolean':
      only('type')
      return { narrowing: { kind: 'present' }, allows: (value) => typeof value === 'boolean' }
    case 'object':
      only('type')
      return { narrowing: { kind: 'present' }, allows: isRecord }
    case 'string':
      return textReading(property, at, only)
    case 'number':
    case 'integer':
      return numberReading(property, property.type === 'integer', at, only)
    case 'array':
      return listReading(property, at, only)
    default:
      throw new Error(`${at} の type（${JSON.stringify(property.type) ?? '無し'}）は、読めない狭め方です（読めるのは、${READABLE}）`)
  }
}

/**
 * @param {Record<string, unknown>} property type が string の JSON Schema
 * @param {string} at
 * @param {(...readable: string[]) => void} only
 * @returns {Reading}
 */
function textReading(property, at, only) {
  if (Object.hasOwn(property, 'pattern')) {
    // 前方一致の format を添えるライブラリがある。pattern が「〜で始まる」と読めるなら、format は問わない
    only('type', 'pattern', 'format')
    const prefix = typeof property.pattern === 'string' ? prefixOf(property.pattern) : null
    if (prefix === null) throw new Error(`${at} の pattern（${String(property.pattern)}）は、読めない狭め方です（pattern で読めるのは、^ のあとに、ただの文字が続く「〜で始まる」だけ）`)
    return { narrowing: { kind: 'startsWith', prefix }, allows: (value) => typeof value === 'string' && value.startsWith(prefix) }
  }
  if (Object.hasOwn(property, 'minLength')) {
    only('type', 'minLength')
    if (property.minLength !== 1) throw new Error(`${at} の minLength（${String(property.minLength)}）は、読めない狭め方です（文字の長さで読めるのは、1 以上の「空でない」だけ）`)
    return { narrowing: { kind: 'nonEmpty' }, allows: (value) => typeof value === 'string' && value.length > 0 }
  }
  only('type')
  return { narrowing: { kind: 'present' }, allows: (value) => typeof value === 'string' }
}

/**
 * @param {Record<string, unknown>} property type が number か integer の JSON Schema
 * @param {boolean} whole 整数だけか
 * @param {string} at
 * @param {(...readable: string[]) => void} only
 * @returns {Reading}
 */
function numberReading(property, whole, at, only) {
  only('type', ...RANGE_KEYS)
  /** @param {unknown} value */
  const typed = (value) => typeof value === 'number' && Number.isFinite(value) && (!whole || Number.isInteger(value))
  // 整数に、安全な整数の範囲を必ず付けるライブラリがある。それは「制限なし」として読む
  const bounds = Object.fromEntries(RANGE_KEYS.flatMap((key) => {
    const bound = property[key]
    if (bound === undefined || (typeof bound === 'number' && Math.abs(bound) === Number.MAX_SAFE_INTEGER)) return []
    if (typeof bound !== 'number') throw new Error(`${at} の ${key} は、数にします`)
    return [[key, bound]]
  }))
  if (Object.keys(bounds).length === 0) return { narrowing: { kind: 'present' }, allows: typed }
  const { minimum = -Infinity, maximum = Infinity, exclusiveMinimum = -Infinity, exclusiveMaximum = Infinity } = bounds
  return {
    narrowing: { kind: 'range', ...bounds },
    allows: (value) => typed(value) && /** @type {number} */ (value) >= minimum && /** @type {number} */ (value) <= maximum
      && /** @type {number} */ (value) > exclusiveMinimum && /** @type {number} */ (value) < exclusiveMaximum,
  }
}

/**
 * @param {Record<string, unknown>} property type が array の JSON Schema
 * @param {string} at
 * @param {(...readable: string[]) => void} only
 * @returns {Reading}
 */
function listReading(property, at, only) {
  only('type', 'items', ...COUNT_KEYS)
  // 要素の形は、ものの形が決めている。条件に書けるのは、要素の型を言い直すところまで（要素を狭める条件は、読めない）
  const { items = {} } = property
  const extra = isRecord(items) ? Object.keys(items).filter((key) => key !== 'type' && !ANNOTATIONS.includes(key)) : ['items']
  if (extra.length > 0) throw new Error(`${at}/items の ${extra.join('、')} は、読めない狭め方です（配列で読めるのは、数だけ。要素は狭められません）`)
  const counts = Object.fromEntries(COUNT_KEYS.flatMap((key) => {
    if (property[key] === undefined) return []
    if (typeof property[key] !== 'number') throw new Error(`${at} の ${key} は、数にします`)
    return [[key, property[key]]]
  }))
  const { minItems = 0, maxItems = Infinity } = counts
  /** @param {unknown} value */
  const allows = (value) => Array.isArray(value) && value.length >= minItems && value.length <= maxItems
  if (Object.keys(counts).length === 0) return { narrowing: { kind: 'present' }, allows }
  if (minItems === 1 && maxItems === Infinity) return { narrowing: { kind: 'nonEmpty' }, allows }
  return { narrowing: { kind: 'count', ...counts }, allows }
}

/** @param {unknown} value @param {string} at @returns {Reading} */
const equalTo = (value, at) => {
  const expected = primitive(value, at)
  return { narrowing: { kind: 'equals', value: expected }, allows: (given) => given === expected }
}

/**
 * @param {unknown} value const か enum に書かれた値
 * @param {string} at
 * @returns {string | number | boolean | null}
 * @throws 文字・数・真偽・null でないとき（object や配列との「等しい」は、読めない）
 */
function primitive(value, at) {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  throw new Error(`${at} の const / enum は、文字・数・真偽・null だけ読めます`)
}

/**
 * @param {Record<string, unknown>} schema
 * @param {string} at
 * @param {readonly string[]} readable 読める鍵。添え書きの鍵（title・description）は、いつでも読み飛ばす
 * @throws 読める鍵の外の鍵があるとき
 */
function assertOnly(schema, at, readable) {
  const extra = Object.keys(schema).filter((key) => !readable.includes(key) && !ANNOTATIONS.includes(key))
  if (extra.length > 0) throw new Error(`${at} の ${extra.join('、')} は、読めない狭め方です（読めるのは、${READABLE}）`)
}

/**
 * @param {string} pattern 正規表現
 * @returns {string | null} 「この文字で始まる」だけを言う正規表現（^ のあとに、ただの文字。末尾の .* は、あっても無くても同じ）なら、その文字。ほかは null
 */
function prefixOf(pattern) {
  // ただの文字か、エスケープした記号（\/ や \.）だけが続くもの。エスケープした英数字（\d など）は、文字の種類なので読まない
  const found = /^\^((?:[^\\^$.*+?()[\]{}|]|\\[^A-Za-z0-9])*)(?:\.\*)?$/.exec(pattern)
  return found === null ? null : found[1].replace(/\\(.)/g, '$1')
}

/**
 * 狭め方を、人が読める文にする。cli のヘルプ、webmcp のツールの説明、条件に合わなくて断るときの文言が、同じ文を使う。
 * 項目は、表示名で言い、選択肢の値は、表示名で言う。
 * @param {Narrowing} narrowing
 * @param {readonly Field[]} fields ものの形の項目（entityFields で集めたもの）。その項目が無ければ、表示名のかわりに、項目の名前で言う
 * @returns {string} 「お気に入り が false」「大きさ が 1 以上」「自分の が true または 下書き が true」
 */
export function clauseOf(narrowing, fields) {
  if (narrowing.kind === 'none') return 'どれにも合わない'
  if (narrowing.kind === 'anyOf') return narrowing.options.map((option) => option.map((one) => clauseOf(one, fields)).join(' かつ ')).join(' または ')
  const field = fields.find((candidate) => candidate.key === narrowing.key)
  const label = field?.shape.label ?? narrowing.key
  const shape = field === undefined ? null : unwrap(field.shape)
  const choices = shape?.kind === 'choice' ? shape.choices.map((choice) => choice.value) : []
  /** @param {unknown} value @returns {string} 選択肢の値は、表示名。ほかは、値の文字列表記 */
  const text = (value) => (shape?.kind === 'choice' ? shape.choices.find((choice) => choice.value === value)?.label : undefined) ?? String(value)
  switch (narrowing.kind) {
    case 'equals': return `${label} が ${text(narrowing.value)}`
    // 選択肢の値は、ものの形に書いた選択肢の順に並べる（条件の enum を、名前順に並べ替えるライブラリがある）
    case 'oneOf': return `${label} が ${narrowing.values.toSorted((left, right) => choices.indexOf(left) - choices.indexOf(right)).map(text).join('・')} のどれか`
    case 'present': return `${label} がある`
    case 'absent': return `${label} が無い`
    case 'nonEmpty': return `${label} が空でない`
    case 'startsWith': return `${label} が ${narrowing.prefix} で始まる`
    case 'range': return `${label} が ${rangeText(narrowing)}`
    default: return `${label} が ${[...(narrowing.minItems === undefined ? [] : [`${narrowing.minItems} 個以上`]), ...(narrowing.maxItems === undefined ? [] : [`${narrowing.maxItems} 個以下`])].join(' ')}`
  }
}

/** @param {Extract<NarrowingKind, { kind: 'range' }>} range @returns {string} 「1 以上」「0 より大きく 10 未満」 */
function rangeText({ minimum, maximum, exclusiveMinimum, exclusiveMaximum }) {
  const lower = minimum !== undefined ? `${minimum} 以上` : exclusiveMinimum !== undefined ? `${exclusiveMinimum} より大きい` : null
  const upper = maximum !== undefined ? `${maximum} 以下` : exclusiveMaximum !== undefined ? `${exclusiveMaximum} 未満` : null
  if (lower === null || upper === null) return /** @type {string} */ (lower ?? upper)
  return `${lower.replace(/い$/, 'く')} ${upper}`
}

/**
 * 形の中の、その名前のものの形の項目を集める。条件を文にするときの、表示名の出どころ。
 * @param {readonly Shape[]} shapes ものを含む状態の形
 * @param {string} entityName ものの名前
 * @returns {Field[]} 同じものの別の形があれば、合わせたもの（同じ名前の項目は、最初に見つけたもの）
 */
export function entityFields(shapes, entityName) {
  /** @type {Field[]} */
  const found = []
  /** @param {Shape} shape */
  const walk = (shape) => {
    if ((shape.kind === 'object' || shape.kind === 'variant') && shape.entity === entityName) {
      const objects = shape.kind === 'object' ? [shape] : shape.cases.map((one) => one.shape)
      for (const field of objects.flatMap((object) => object.fields)) {
        if (!found.some((known) => known.key === field.key)) found.push(field)
      }
    }
    switch (shape.kind) {
      case 'optional': return walk(shape.inner)
      case 'object': return shape.fields.forEach((field) => { walk(field.shape) })
      case 'variant': return shape.cases.forEach((one) => { walk(one.shape) })
      case 'list': return walk(shape.item)
      case 'record': return walk(shape.value)
      default: return undefined
    }
  }
  shapes.forEach(walk)
  return found
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
