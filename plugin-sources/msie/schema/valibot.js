/**
 * valibot 用の薄い部品。コアの独自キーを、valibot のメタデータ（v.metadata）に載せるだけ。
 * 返すのは valibot の素のスキーマなので、v.object の項目や v.array の要素にそのまま置ける。
 * valibot の素のスキーマは JSON Schema に変換する口を持たないので、state / operation に渡す一番外側だけを outermost で包む。
 */
import * as v from 'valibot'
import { toJsonSchema, toStandardJsonSchema } from '@valibot/to-json-schema'
import { choiceLabels, entityOf, fieldOrder, functionInCondition, itemKey, refTo, richTextMark } from '../core/index.js'

/**
 * 一番外側のスキーマを、JSON Schema に変換できる形に包む。包んだものは valibot のスキーマではないので、内側には置けない。
 */
export { toStandardJsonSchema as outermost } from '@valibot/to-json-schema'

/**
 * 選択肢。
 * @template {Readonly<Record<string, string>>} TLabels
 * @param {string} title 表示名
 * @param {TLabels} labels 値 → 表示名。書いた順が選択肢の順になる
 */
export const choice = (title, labels) => v.pipe(v.picklist(/** @type {(keyof TLabels & string)[]} */ (Object.keys(labels))), v.title(title), v.metadata(choiceLabels(labels)))

/**
 * 一覧の項目を見分ける項目。空でない文字列。
 * @param {string} title 表示名
 */
export const id = (title) => v.pipe(v.string(), v.minLength(1), v.title(title), v.metadata(itemKey))

/**
 * ref に並べた条件が valibot のスキーマなら、関数の検査が無いことを確かめて、JSON Schema にできる形に包む。check(…) と、derived と、スキーマでない値は、そのままコアへ渡す。
 * derived が返したスキーマには、コアが、計算のたびに、これを通す（entity が、ものの道具として渡す）。
 * コアが使う入力側の変換は、値を変えるもの（transform・trim など）を、黙って読み飛ばす。型を問わない変換（toJsonSchema の既定）は、
 * 関数の検査（check・rawCheck）も、値を変えるものも、例外にするので、それを先に通して見つける（公開されている関数だけを使う）
 * @param {unknown} condition
 * @returns {unknown}
 * @throws スキーマの中に、JSON Schema に直せないもの（関数の検査、値を変えるもの）があるとき
 */
function withoutFunctions(condition) {
  if (typeof condition !== 'object' || condition === null || !('kind' in condition) || condition.kind !== 'schema') return condition
  const schema = /** @type {v.GenericSchema} */ (condition)
  try {
    toJsonSchema(schema)
  } catch (error) {
    throw functionInCondition(error instanceof Error ? error.message : String(error))
  }
  return toStandardJsonSchema(schema)
}

/**
 * ものを指す入力。空でない文字列（ものの、見分ける項目の値）。
 * @template TThing
 * @template TFirst
 * @template TSecond
 * @template TThird
 * @template TFourth
 * @param {v.GenericSchema<unknown, TThing>} pointed もの（entity が返したスキーマ）。状態を渡すと、組み立てのときの例外（一覧の項目を指すには、項目の形を、ものとして宣言する）
 * @param {string} title 表示名
 * @param {import('../core/standard.js').ConditionsOf<TThing, TFirst, TSecond, TThird, TFourth>} conditions
 *   指すものの条件。並べた条件に、すべて合うものを指す。
 *   ものの形を狭めたスキーマ（v.object({ favorited: v.literal(false) }) のように、valibot の語で書く。素のスキーマのまま渡す。コアが、JSON Schema に直して、自分で確かめる）か、
 *   check(説明文, 関数)（宣言で書けない条件）。ものの形に無い項目を書くと、型の誤りと、組み立てのときの例外になる。
 *   スキーマの中に、関数の検査（v.check・v.transform など）は書けない（組み立てのときの例外）
 */
export const ref = (pointed, title, ...conditions) => v.pipe(v.string(), v.minLength(1), v.title(title), v.metadata(refTo(pointed, conditions.map(withoutFunctions))))

// NOTE: entity は仮の名前。変えるときは、3つの道具（zod / valibot / arktype）の、この export の名前を変える
/**
 * もの。見分ける項目（id）を持つ形に、名前を付ける。返したスキーマが、ものを表す値になる（状態のスキーマの中に置き、ref・changes・yields に書く）。
 * 返すのは valibot の素のスキーマ。yields にそのまま書くときだけ、outermost で包む（changes と ref には、素のまま書く）。
 * @template {v.GenericSchema} TSchema
 * @param {string | v.GenericSchema} subject 名前。同じものの、別の形を宣言するときは、すでに宣言したもの
 * @param {TSchema} schema 見分ける項目を持つ object（fields）か、種類ごとに形の違う object の並び。ものの種類の表示名は、この形の title に書く
 * @param {{ name?: (thing: v.InferOutput<TSchema>) => string }} [options]
 *   name は、ものの値から、呼び名を作る関数（試し書き: 語の一式・段 1）。コアが呼んで、文字にして運ぶ
 */
export const entity = (subject, schema, options = {}) => entityOf(subject, (mark) => v.pipe(schema, v.metadata(mark)), toStandardJsonSchema, withoutFunctions, options)

/**
 * object。項目を書いた順を運ぶ。
 * @template {v.ObjectEntries} TDefinition
 * @param {TDefinition} definition 項目名 → スキーマ
 * @returns {v.SchemaWithPipe<readonly [v.ObjectSchema<TDefinition, undefined>, v.MetadataAction<v.InferOutput<v.ObjectSchema<TDefinition, undefined>>, Readonly<Record<string, unknown>>>]>}
 */
export const fields = (definition) => v.pipe(v.object(definition), v.metadata(fieldOrder(Object.keys(definition))))

/**
 * :name: を画像にできる文章。値は { text, images }。images は、text の中の :name: の name から画像の URL への対応。
 * @param {string} title 表示名
 */
export const richText = (title) => v.pipe(v.object({ text: v.string(), images: v.record(v.string(), v.string()) }), v.title(title), v.metadata(richTextMark))
