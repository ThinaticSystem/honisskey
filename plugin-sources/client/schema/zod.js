/**
 * zod 用の薄い部品。コアの独自キーを、zod のメタデータ（.meta）に載せるだけ。
 * 返すのは zod のスキーマなので、z.object の項目や z.array の要素にそのまま置ける。
 */
import { z } from 'zod'
import { choiceLabels, entityOf, fieldOrder, functionInCondition, itemKey, refTo, richTextMark } from '../core/index.js'

/**
 * 選択肢。
 * @template {Readonly<Record<string, string>>} TLabels
 * @param {string} title 表示名
 * @param {TLabels} labels 値 → 表示名。書いた順が選択肢の順になる
 */
export const choice = (title, labels) => z.enum(/** @type {(keyof TLabels & string)[]} */ (Object.keys(labels))).meta({ title, ...choiceLabels(labels) })

/**
 * 一覧の項目を見分ける項目。空でない文字列。
 * @param {string} title 表示名
 */
export const id = (title) => z.string().min(1).meta({ title, ...itemKey })

/** 関数の検査を持つ、検査の種類（_zod.def.checks の check）から、呼び名へ */
const FUNCTION_CHECKS = Object.freeze({ custom: 'refine・superRefine・check', overwrite: 'trim などの、値を書き換える検査' })
/** 関数を持つ、ノードの種類（_zod.def.type）から、呼び名へ。pipe は、入力側の JSON Schema に、変える前の形しか残らない */
const FUNCTION_TYPES = Object.freeze({ pipe: 'transform・preprocess・pipe', transform: 'transform', custom: 'custom・instanceof' })

/**
 * ref に並べた条件が zod のスキーマなら、その中に、関数の検査が無いことを確かめる。check(…) と、derived と、スキーマでない値は、そのままコアへ渡す。
 * derived が返したスキーマには、コアが、計算のたびに、これを通す（entity が、ものの道具として渡す）。
 * zod は、JSON Schema に直すとき、関数の検査（refine など）を、例外にせず、黙って落とす。コアは、JSON Schema だけで確かめるので、ここで断らないと、書いた検査が、どこにも効かなくなる。
 * NOTE: 見つけ方は、公開されている z.toJSONSchema の override（スキーマの中のノードを、1つずつ受け取れる）と、ノードの定義 _zod.def の中身
 * （type と、checks の check）。_zod.def は、zod の文書が、ライブラリを作る人に向けて示している内部の構造で、名前が変わると、ここは見つけられなくなる
 * （そのときは、例外にならず、黙って通る。zod 4.6.7 で確かめた）
 * @template TCondition
 * @param {TCondition} condition
 * @returns {TCondition}
 * @throws スキーマの中に、関数の検査（refine・superRefine・check・transform・preprocess・custom・trim など）があるとき
 */
function withoutFunctions(condition) {
  if (!(condition instanceof z.ZodType)) return condition
  z.toJSONSchema(condition, {
    io: 'input',
    // 表せない形は、コアが JSON Schema に直すときに、例外になる。ここでは、関数の検査だけを見る
    unrepresentable: 'any',
    override: ({ zodSchema }) => {
      const { def } = zodSchema._zod
      const kinds = (def.checks ?? []).map((found) => found._zod.def.check)
      const found = Object.entries(FUNCTION_CHECKS).find(([kind]) => kinds.includes(kind))?.[1] ?? Object.entries(FUNCTION_TYPES).find(([type]) => type === def.type)?.[1]
      if (found !== undefined) throw functionInCondition(found)
    },
  })
  return condition
}

/**
 * ものを指す入力。空でない文字列（ものの、見分ける項目の値）。
 * @template TThing
 * @template TFirst
 * @template TSecond
 * @template TThird
 * @template TFourth
 * @param {z.ZodType<TThing>} pointed もの（entity が返したスキーマ）。状態を渡すと、組み立てのときの例外（一覧の項目を指すには、項目の形を、ものとして宣言する）
 * @param {string} title 表示名
 * @param {import('../core/standard.js').ConditionsOf<TThing, TFirst, TSecond, TThird, TFourth>} conditions
 *   指すものの条件。並べた条件に、すべて合うものを指す。
 *   ものの形を狭めたスキーマ（z.object({ favorited: z.literal(false) }) のように、zod の語で書く。コアが、JSON Schema に直して、自分で確かめる）か、
 *   check(説明文, 関数)（宣言で書けない条件）。ものの形に無い項目を書くと、型の誤りと、組み立てのときの例外になる。
 *   スキーマの中に、関数の検査（refine・transform など）は書けない（組み立てのときの例外）
 * @returns {z.ZodType<TThing, string>}
 *   渡すのは見分ける値（文字列）で、run と、外から読む状態の read が受け取るのは、コアが解決した、ものの値。その2つを、入力の型と、出力の型として言う。
 *   NOTE: 検証ライブラリの検証が返すのは、文字列のまま（ものの値に替えるのは、コア）。型の上でだけ、出力を、ものの値だと言い切っている
 */
export const ref = (pointed, title, ...conditions) => /** @type {z.ZodType<TThing, string>} */ (/** @type {unknown} */ (
  z.string().min(1).meta({ title, ...refTo(pointed, conditions.map(withoutFunctions)) })
))

// NOTE: entity は仮の名前。変えるときは、3つの道具（zod / valibot / arktype）の、この export の名前を変える
/**
 * もの。見分ける項目（id）を持つ形に、名前を付ける。返したスキーマが、ものを表す値になる（状態のスキーマの中に置き、ref・changes・yields に書く）。
 * @template {z.ZodType} TSchema
 * @param {string | z.ZodType} subject 名前。同じものの、別の形を宣言するときは、すでに宣言したもの
 * @param {TSchema} schema 見分ける項目を持つ object（fields）か、種類ごとに形の違う object の並び。ものの種類の表示名は、この形の title に書く
 * @param {{ name?: (thing: z.output<TSchema>) => string }} [options]
 *   name は、ものの値から、呼び名を作る関数（試し書き: 語の一式・段 1）。コアが呼んで、文字にして運ぶ
 * @returns {TSchema}
 */
export const entity = (subject, schema, options = {}) => entityOf(subject, (mark) => /** @type {TSchema} */ (schema.meta(mark)), undefined, withoutFunctions, options)

/**
 * object。項目を書いた順を運ぶ。
 * @template {Readonly<Record<string, z.ZodType>>} TDefinition
 * @param {TDefinition} definition 項目名 → スキーマ
 */
export const fields = (definition) => z.object(definition).meta(fieldOrder(Object.keys(definition)))

/**
 * :name: を画像にできる文章。値は { text, images }。images は、text の中の :name: の name から画像の URL への対応。
 * @param {string} title 表示名
 */
export const richText = (title) => z.object({ text: z.string(), images: z.record(z.string(), z.string()) }).meta({ title, ...richTextMark })
