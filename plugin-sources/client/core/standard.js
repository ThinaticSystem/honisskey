/**
 * スキーマの受け口。Standard Schema v1（validate）と Standard JSON Schema v1（jsonSchema）の両方を実装したオブジェクトを受け取る。
 * ライブラリのスキーマオブジェクトの中身には触れない。触れるのは `~standard` の validate と jsonSchema だけ。
 * 型は https://standardschema.dev/ の定義のうち、使う分だけを写したもの。
 */

/**
 * @typedef {{ readonly [key: string]: unknown }} JsonSchema
 * @typedef {{ readonly message: string, readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] }} StandardIssue
 * @typedef {{ readonly value: unknown, readonly issues?: undefined } | { readonly issues: readonly StandardIssue[] }} StandardResult
 * @typedef {(options: { readonly target: string }) => Record<string, unknown>} JsonSchemaConverter 変換できなければ例外
 * @typedef {object} StandardProps
 * @property {(value: unknown) => StandardResult | Promise<StandardResult>} validate
 * @property {{ readonly input: JsonSchemaConverter, readonly output: JsonSchemaConverter }} jsonSchema
 * @typedef {{ readonly '~standard': StandardProps }} Schema
 * @typedef {'input' | 'output'} Direction
 */

/**
 * @template TSchema
 * @typedef {TSchema extends { readonly '~standard': { readonly types?: { readonly output: infer TOutput } | undefined } } ? TOutput : never} OutputOf
 *   スキーマが通す値の型。Standard Schema が運ぶ型から読む
 */

/**
 * ものを指す入力に書く条件が、ものの形を狭めたものであることを、型で言う。条件の引数の型に、& で重ねて使う。
 * 狭めたものなら unknown（何も足さない）。そうでなければ、足りない鍵を1つ求める型になり、条件を渡した所が、型の誤りになる。
 * @template TThing ものの値の型。種類ごとに形の違うものは、その並び
 * @template TNarrowed 条件のスキーマが通す値の型
 * @typedef {[TNarrowed] extends [object]
 *   ? ([Exclude<keyof TNarrowed, TThing extends unknown ? keyof TThing : never>] extends [never]
 *     ? ([TNarrowed] extends [Partial<TThing>] ? unknown : { readonly '条件の項目の値の種類が、ものの形と合いません': never })
 *     : { readonly 'ものの形に無い項目を、条件に書いています': Exclude<keyof TNarrowed, TThing extends unknown ? keyof TThing : never> })
 *   : { readonly '条件は、ものの形を狭めた object にします': never }} Narrows
 */

/**
 * ものを指す入力（ref）の、3つ目からあとに並べる条件1つの型。check(説明文, 関数) か、ものの形を狭めたスキーマ。
 * ものの値の型が分からない（状態を指している、ものの型を広く言い直した）ときは never になり、条件を書いた所が、型の誤りになる。
 * check の関数の引数には、ものの値の型が付く（NoInfer は、check に書いた引数の型から、ものの型を推論させないため）。
 * 試し書き（第4版）: 形を狭めたスキーマを返す derived も並べられる。返すスキーマの型を、同じ Narrows で確かめる（null は、いまは条件なし）。
 * @template TThing ものの値の型
 * @template TCondition 書かれた条件の型
 * @typedef {unknown extends TThing ? never
 *   : import('./app.js').Check<NoInfer<TThing>>
 *     | (TCondition & Narrows<TThing, OutputOf<TCondition extends import('./app.js').Derived<infer TReturned> ? Exclude<TReturned, null> : TCondition>>)} ConditionOf
 */

/**
 * ref の、条件の並びの型。型の上で並べられるのは、4つまで。
 * NOTE: 条件ごとに型引数を1つ使う。長さの決まらない並び（型引数1つの並び）にすると、型の検査が、check の関数の引数に、ものの型を付けられない
 * （tsc 7.0.2 で確かめた。関数の中で、無い項目を読んでも、誤りにならない）。要素の型を1つにした、ただの並びなら、ものの型は付くが、
 * 並べたスキーマ1つずつの型を受け取れず、Narrows で確かめられない。5つ以上を並べる題が出たら、型引数を足す
 * @template TThing
 * @template TFirst
 * @template TSecond
 * @template TThird
 * @template TFourth
 * @typedef {[first?: ConditionOf<TThing, TFirst>, second?: ConditionOf<TThing, TSecond>, third?: ConditionOf<TThing, TThird>, fourth?: ConditionOf<TThing, TFourth>]} ConditionsOf
 */

/**
 * @typedef {{ path: (string | number)[], message: string }} Issue path は鍵の配列
 * @typedef {{ ok: true, value: unknown } | { ok: false, issues: Issue[] }} Validation
 */

const TARGET = 'draft-2020-12'

/**
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {unknown} value
 * @returns {asserts value is Schema}
 * @throws validate か jsonSchema が欠けているとき。何が足りないかを言う
 */
export function assertSchema(where, value) {
  const standard = isRecord(value) || typeof value === 'function' ? /** @type {Record<string, unknown>} */ (value)['~standard'] : undefined
  if (!isRecord(standard)) {
    throw new Error(`${where} はスキーマではありません（'~standard' がありません）。Standard Schema と Standard JSON Schema の両方を実装したスキーマを渡します`)
  }
  const missing = [
    ...(typeof standard.validate === 'function' ? [] : ["'~standard'.validate（Standard Schema）"]),
    ...(isRecord(standard.jsonSchema) && typeof standard.jsonSchema.input === 'function' && typeof standard.jsonSchema.output === 'function'
      ? []
      : ["'~standard'.jsonSchema の input / output（Standard JSON Schema）"]),
  ]
  if (missing.length > 0) throw new Error(`${where} のスキーマに ${missing.join(' と ')} がありません`)
}

/**
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {Schema} schema
 * @param {Direction} direction
 * @returns {JsonSchema}
 * @throws ライブラリが JSON Schema に変換できないとき
 */
export function jsonSchemaOf(where, schema, direction) {
  try {
    return schema['~standard'].jsonSchema[direction]({ target: TARGET })
  } catch (error) {
    throw new Error(`${where} のスキーマを JSON Schema（${direction}）に変換できません: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * ライブラリの validate に通す。文言はライブラリのものをそのまま使い、path は鍵の配列に直す。
 * @param {Schema} schema
 * @param {unknown} value
 * @returns {Validation | Promise<Validation>} ライブラリが Promise を返したときだけ Promise
 */
export function validate(schema, value) {
  const result = schema['~standard'].validate(value)
  return result instanceof Promise ? result.then(toValidation) : toValidation(result)
}

/**
 * @param {StandardResult} result
 * @returns {Validation}
 */
function toValidation(result) {
  if (result.issues === undefined) return { ok: true, value: result.value }
  return { ok: false, issues: result.issues.map((issue) => ({ path: (issue.path ?? []).map(keyOf), message: issue.message })) }
}

/**
 * @param {PropertyKey | { readonly key: PropertyKey }} segment valibot は { key } の形で返す
 * @returns {string | number}
 */
function keyOf(segment) {
  const key = typeof segment === 'object' && segment !== null ? segment.key : segment
  return typeof key === 'number' ? key : String(key)
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
