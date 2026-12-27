/**
 * arktype 用の薄い部品。コアの独自キーを、arktype のメタデータ（.configure）に載せるだけ。
 * 返すのは arktype の型なので、type({ … }) の項目や .array() の要素にそのまま置ける。
 */
import { type } from 'arktype'
import { choiceLabels, entityOf, fieldOrder, functionInCondition, itemKey, refTo, richTextMark } from '../core/index.js'

/**
 * 選択肢。arktype は enum を名前順に並べ替えるので、順は x-labels が運ぶ。
 * @template {Readonly<Record<string, string>>} TLabels
 * @param {string} title 表示名
 * @param {TLabels} labels 値 → 表示名。書いた順が選択肢の順になる
 */
export const choice = (title, labels) => type.enumerated(.../** @type {(keyof TLabels & string)[]} */ (Object.keys(labels))).configure({ title, ...choiceLabels(labels) })

/**
 * 一覧の項目を見分ける項目。空でない文字列。
 * @param {string} title 表示名
 */
export const id = (title) => type('string > 0').configure({ title, ...itemKey })

/**
 * ref に並べた条件が arktype の型なら、その中に、関数の検査が無いことを確かめる。check(…) と、derived と、型でない値は、そのままコアへ渡す。
 * derived が返した型には、コアが、計算のたびに、これを通す（entity が、ものの道具として渡す）。
 * コアが使う標準の変換（~standard の jsonSchema）は、関数の検査（narrow）と、値を変えるもの（morph）を、黙って読み飛ばす。
 * 型の toJsonSchema（公開されている。fallback を言わない）は、どちらも例外にするので、それを先に通して見つける。
 * 真偽や、値の決まった選択肢に付けた narrow は、arktype が、宣言のときに関数を呼んで、型のほうを狭める（関数は残らない）ので、例外にならない
 * @template TCondition
 * @param {TCondition} condition
 * @returns {TCondition}
 * @throws 型の中に、JSON Schema に直せないもの（関数の検査、値を変えるもの）があるとき
 */
function withoutFunctions(condition) {
  if (typeof condition !== 'function' || !('toJsonSchema' in condition) || typeof condition.toJsonSchema !== 'function') return condition
  try {
    condition.toJsonSchema()
  } catch (error) {
    // 文言の先頭の文だけを使う（後ろに、型の中身の書き出しが続く）
    throw functionInCondition((error instanceof Error ? error.message : String(error)).split('. ')[0])
  }
  return condition
}

/**
 * ものを指す入力。空でない文字列（ものの、見分ける項目の値）。
 * @template TThing
 * @template TFirst
 * @template TSecond
 * @template TThird
 * @template TFourth
 * @param {import('arktype').Type<TThing>} pointed もの（entity が返した型）。状態を渡すと、組み立てのときの例外（一覧の項目を指すには、項目の形を、ものとして宣言する）
 * @param {string} title 表示名
 * @param {import('../core/standard.js').ConditionsOf<TThing, TFirst, TSecond, TThird, TFourth>} conditions
 *   指すものの条件。並べた条件に、すべて合うものを指す。
 *   ものの形を狭めた型（type({ favorited: 'false' }) のように、arktype の語で書く。コアが、JSON Schema に直して、自分で確かめる）か、
 *   check(説明文, 関数)（宣言で書けない条件）。ものの形に無い項目を書くと、型の誤りと、組み立てのときの例外になる。
 *   型の中に、関数の検査（narrow・morph）は書けない（組み立てのときの例外）
 */
export const ref = (pointed, title, ...conditions) => type('string > 0').configure({ title, ...refTo(pointed, conditions.map(withoutFunctions)) })

// NOTE: entity は仮の名前。変えるときは、3つの道具（zod / valibot / arktype）の、この export の名前を変える
/**
 * もの。見分ける項目（id）を持つ形に、名前を付ける。返した型が、ものを表す値になる（状態のスキーマの中に置き、ref・changes・yields に書く）。
 * @template {import('arktype').Type} TSchema
 * @param {string | import('arktype').Type} subject 名前。同じものの、別の形を宣言するときは、すでに宣言したもの
 * @param {TSchema} schema 見分ける項目を持つ object（fields）か、種類ごとに形の違う object の並び。ものの種類の表示名は、この形の title に書く
 * @param {{ name?: (thing: TSchema['infer']) => string }} [options]
 *   name は、ものの値から、呼び名を作る関数（試し書き: 語の一式・段 1）。コアが呼んで、文字にして運ぶ
 * @returns {TSchema}
 */
export const entity = (subject, schema, options = {}) => entityOf(subject, (mark) => {
  // NOTE: 独自キーは arktype のメタデータの型に無いので、fields と同じく、メタデータの型だと言い切って渡す
  const meta = /** @type {import('arktype').TypeMeta.MappableInput} */ (/** @type {unknown} */ (mark))
  return /** @type {TSchema} */ (/** @type {unknown} */ (schema.configure(meta)))
}, undefined, withoutFunctions, options)

/**
 * object。arktype は properties を並べ替えるので、項目を書いた順は x-order が運ぶ。
 * @template const TDefinition
 * @param {type.validate<TDefinition>} definition 項目名 → 型。省ける項目は鍵を 'name?' と書く（x-order では ? を外す）
 * @returns {type.instantiate<TDefinition>}
 */
export const fields = (definition) => {
  const keys = Object.keys(/** @type {object} */ (definition)).map((key) => key.replace(/\?$/, ''))
  // NOTE: 独自キーは arktype のメタデータの型（ArkEnv.meta）に無い。型を足すには .d.ts が要るので、メタデータの型だと言い切って渡す。
  // title と一緒に渡す choice / id / ref は、title が型に合うので、言い切らなくても通る
  const order = /** @type {import('arktype').TypeMeta.MappableInput} */ (/** @type {unknown} */ (fieldOrder(keys)))
  return /** @type {type.instantiate<TDefinition>} */ (/** @type {unknown} */ (type(/** @type {object} */ (definition)).configure(order)))
}

/**
 * :name: を画像にできる文章。値は { text, images }。images は、text の中の :name: の name から画像の URL への対応。
 * @param {string} title 表示名
 */
export const richText = (title) => type({ text: 'string', images: { '[string]': 'string' } }).configure({ title, ...richTextMark })
