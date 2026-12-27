/**
 * JSON Schema を読む共通の関数。アダプターはここを通して構造を知り、各自で JSON Schema を解釈しない。
 * ライブラリごとの書き方の差（const に type を付けるか、anyOf と oneOf、null の表し方、$schema の有無、
 * 整数の上下限に安全な整数の範囲を必ず付けるか、enum と properties を並べ替えるか）は shapeOf が吸収する。
 * JSON Schema の語彙に無いもの（選択肢の表示名、参照先の状態、一覧の項目を見分ける項目、項目の順、複数行）は、
 * 独自キー（x-labels / x-key / x-order / x-multiline / x-rich-text）で受け取る。
 * 標準の添え書き（description・default）と、文字の長さと形（minLength・maxLength・pattern）も、ここが読む（入力の説明、制約、既定の値として、アダプターへ届ける）。
 * どのアプリにも要る、項目の添え書き（項目の役 x-itemprop、値を埋める文言 x-value-text、項目の調子 x-tone）と、レンダラーごとの語彙の印（x-<語彙の名前>-<鍵>。vocabulary.js）も、ここが読む。
 * 試し書き: もの（仮の名前 entity）の名前を、形に付ける鍵（x-entity）と、ものを指す入力の鍵（x-entity-ref）も受け取る。
 * ものを指す入力には、指すものの条件（形を狭めた JSON Schema）を書く鍵（x-entity-condition）と、関数で確かめる条件の説明文を並べる鍵（x-entity-check）と、
 * derived で決める条件の目印（x-entity-derived）も受け取る。
 * 条件の中身を読んで確かめるのは condition.js。
 * 形の中のもの（どのものが、どこにあるか）と、値の中のものの実体を並べる関数（heldEntities / instancesOf）も、ここにある。
 * 読める範囲の外と、知らない独自キーは、位置と鍵を言う例外にする。すべて純粋関数（語彙の印だけは、その束で宣言された語彙の表を見て、確かめる）。
 */

import { extensionsOf, isVocabularyKey, vocabularyPrefixes } from './vocabulary.js'

/**
 * @typedef {import('./standard.js').JsonSchema} JsonSchema
 * @typedef {import('./standard.js').Issue} Issue
 */

/**
 * @typedef {typeof ITEMPROPS[number]} Itemprop 項目の役。その項目が、囲むもの（項目の決まった object）の、どの役か
 * @typedef {typeof TONES[number]} Tone 項目の調子
 * @typedef {{ description?: string, default?: unknown, itemprop?: Itemprop, valueText?: string, shortValueText?: string, tone?: Tone, current?: string, unitText?: string, extensions?: import('./vocabulary.js').Extensions }} Annotations
 *   どの種類の形にも付く、添え書き。description は、標準の description（書かれていなければ、鍵ごと無い）。
 *   default は、標準の default（既定の値。null も値なので、書かれていなければ、鍵ごと無い）。null を許す形（optional）は、内側の添え書きを、外側にも持つ。
 *   itemprop は、項目の役（x-itemprop）。valueText は、値を埋める文言（x-value-text。値を埋める所は {…} のまま）。tone は、項目の調子（x-tone）。
 *   shortValueText は、値を埋める文言の、短い形（x-short-value-text）。current は、入力の、いまの値の出どころ（x-current。指したものの、項目の名前）。unitText は、数の単位（x-unit-text）。
 *   extensions は、レンダラーの語彙の印（語彙の名前 → 鍵 → 値。コアは、中身を読まずに、運ぶだけ）。どれも、書かれていなければ、鍵ごと無い
 * @typedef {Annotations & { kind: 'text', label: string | null, multiline: boolean, mediaType: string | null, secret: boolean, format: string | null,
 *   minLength: number | null, maxLength: number | null, pattern: string | null,
 *   entity?: string, condition?: JsonSchema, checks?: string[], derived?: number[] }} TextShape
 *   mediaType があればファイルでも渡せる。secret は writeOnly。
 *   minLength・maxLength は、文字の長さの下限と上限（JSON Schema の数え方。Unicode の符号位置の数）。pattern は、正規表現（JSON Schema の読み方。値のどこかに合えばよい）。
 *   書かれていなければ null。
 *   entity は、x-entity-ref に書かれた、指す先のものの名前（書かれていなければ、鍵ごと無い）。
 *   condition は、x-entity-condition に書かれた、指すものの条件（形を狭めた JSON Schema。書かれていなければ、鍵ごと無い）。
 *   checks は、x-entity-check に書かれた、関数で確かめる条件の説明文（書かれていなければ、鍵ごと無い）。
 *   derived は、x-entity-derived に書かれた、derived で決める条件の番号（書かれていなければ、鍵ごと無い）
 * @typedef {Annotations & { kind: 'integer' | 'number', label: string | null, min: number | null, max: number | null, step?: number }} NumberShape
 *   step は、きざみ（標準の multipleOf。正の数が書かれているときだけ持つ。書かれていなければ、鍵ごと無い）
 * @typedef {Annotations & { kind: 'boolean', label: string | null }} BooleanShape
 * @typedef {{ value: unknown, label: string }} Choice label は x-labels の表示名か const の title。無ければ値の文字列
 * @typedef {Annotations & { kind: 'choice', label: string | null, choices: Choice[] }} ChoiceShape choices は x-labels があればその順、無ければ enum の順
 * @typedef {{ key: string, shape: Shape, required: boolean, writeOnly: boolean, itemKey: boolean }} Field
 *   required でない項目の shape は optional。itemKey は x-key: true（一覧の項目を見分ける項目）。
 *   writeOnly も itemKey も、null との組の内側に付いていても真
 * @typedef {Annotations & { kind: 'object', label: string | null, fields: Field[], entity?: string }} ObjectShape
 *   fields は x-order があればその順、無ければ properties の順。entity は、x-entity に書かれた、ものの名前（書かれていなければ、鍵ごと無い）
 * @typedef {Annotations & { kind: 'list', label: string | null, item: Shape }} ListShape
 * @typedef {Annotations & { kind: 'record', label: string | null, value: Shape }} RecordShape
 * @typedef {{ value: unknown, label: string, shape: ObjectShape }} Case label は object の title、無ければ見分ける const の表示名
 * @typedef {Annotations & { kind: 'variant', label: string | null, tag: string, cases: Case[], entity?: string }} VariantShape
 *   entity は、種類ごとに形の違うもの（x-entity を、候補の並びの外側に書いたもの）の名前
 * @typedef {Annotations & { kind: 'optional', label: string | null, inner: Shape }} OptionalShape
 * @typedef {Annotations & { kind: 'richText', label: string | null }} RichTextShape
 *   x-rich-text: true の object。値は { text, images }。images は、text の中の :name: の name から画像の URL への対応。
 *   text は第三者由来でありうる文章で、どのターゲットも文字としてだけ扱う
 * @typedef {TextShape | NumberShape | BooleanShape | ChoiceShape | ObjectShape | ListShape | RecordShape | VariantShape | OptionalShape | RichTextShape} Shape
 */

/** 秘密の入力。引数や画面に出さず、出力からも落とす */
export const secret = Object.freeze({ writeOnly: true, format: 'password' })

// NOTE: 項目の役の、名前（itemprop）と、集合は、仮（依頼主の答えを待っている）。変えるのは、この 3 つ（鍵・集合・書く定数）だけ。読む側は、形の itemprop を見る。
// 名前は、HTML の microdata の itemprop 属性（その要素が、囲むアイテムの、どのプロパティかを言う）に、値の名前は、Atom（RFC 4287）と ActivityStreams 2.0 の語にならった
/** 項目の役を書く独自キー */
const ITEMPROP_KEY = 'x-itemprop'
/**
 * 項目の役の、閉じた集合。author は、だれが（作った人）。published は、いつ（その 1 件の時刻）。content は、主の中身。summary は、前置き・要約。
 * image は、そのものの絵（URL）。url は、そのものの、自分のページの場所（URL）。
 * identifier は、見分ける名（人が読んで、そのものを見分けるための、短い名。利用者名 @yuzuhara、商品コード、チケット番号）。ものの鍵（x-key。画面に出さない、内部の ID）とは、別のもの。
 * 名前は、schema.org の identifier（と、Dublin Core の dc:identifier）にならった
 */
export const ITEMPROPS = /** @type {const} */ (['author', 'published', 'content', 'summary', 'image', 'url', 'identifier'])
/**
 * 項目の役。項目の決まった object（もの）の、項目のメタデータに、展開して渡す（itemprop.content など）。1 つの object に、同じ役は、1 つまで。
 * image と url は、URI の文字列（format: uri）に、published は、時刻の文字列（format: date-time）に、identifier は、文字列にだけ書ける
 * @type {{ readonly [TName in Itemprop]: { readonly 'x-itemprop': TName } }}
 */
export const itemprop = /** @type {never} */ (Object.freeze(Object.fromEntries(ITEMPROPS.map((name) => [name, Object.freeze({ [ITEMPROP_KEY]: name })]))))

// NOTE: 名前（valueText）は仮。ARIA の aria-valuetext（数の値の、人が読む文での言い方）にならった
/** 値を埋める文言を書く独自キー */
const VALUE_TEXT_KEY = 'x-value-text'
/** 値を埋める所。波かっこと、その中の名前（名前は、何でもよい。元の文言の書き方のまま渡せる） */
const VALUE_PLACE = /\{[^{}]*\}/g
/**
 * 値を埋める文言。数の項目のメタデータに、展開して渡す。値を、表示名と並べて見せる代わりに、1 つの文で見せたいときに書く（「{n}人が聞いています」）。
 * 文を出すかは、レンダラーが決める（表示名と値で出すレンダラーは、これを読まない）。
 * NOTE: shortcut: 書けるのは、数（整数・数値）の項目だけ。複数形の言い分け（1 item・2 items）は、持たない。文字や選択肢の項目に要る題が出たら、広げる
 * @param {string} pattern 値を埋める所（{…}）を、ちょうど 1 つ持つ文
 * @returns {{ readonly 'x-value-text': string }}
 */
export const valueText = (pattern) => Object.freeze({ [VALUE_TEXT_KEY]: pattern })
/**
 * @param {string} pattern 値を埋める文言
 * @param {unknown} value 埋める値
 * @returns {string} 値を埋めた文
 */
export const filledValueText = (pattern, value) => pattern.replace(VALUE_PLACE, () => String(value))

// NOTE: 名前（shortValueText）は仮。操作の短い名前（present の shortName。Web App Manifest の short_name）と、同じ役を、値を埋める文言に
/** 値を埋める文言の、短い形を書く独自キー */
const SHORT_VALUE_TEXT_KEY = 'x-short-value-text'
/**
 * 値を埋める文言の、短い形。数の項目のメタデータに、valueText と並べて、展開して渡す（「{n}人」）。場所の狭い所で、valueText の代わりに見せる文言。
 * 正式な文（読み上げ・広い所）は、valueText のまま。使うかは、レンダラーが決める
 * @param {string} pattern 値を埋める所（{…}）を、ちょうど 1 つ持つ文
 * @returns {{ readonly 'x-short-value-text': string }}
 */
export const shortValueText = (pattern) => Object.freeze({ [SHORT_VALUE_TEXT_KEY]: pattern })

// NOTE: 名前（current）は仮。XForms の、入力の部品を、データの項目に結び付ける ref と、HTML の input の value（いまの値から始まる入力）と、同じ役
/** 入力の、いまの値の出どころを書く独自キー */
const CURRENT_KEY = 'x-current'
/**
 * 入力の、いまの値の出どころ。ものを指す入力を持つ操作の、値そのものの入力（文字・数・真偽・選択肢）のメタデータに、展開して渡す（current('volume')）。
 * その入力は、指したものの、その項目の、いまの値から始まる（音量・数量・名前の変更など、「いまの値を、変える」入力）。
 * 既定の値（標準の default）は、どのものを指しても同じ値。こちらは、指したものごとの値。実行できるか・断り・検証は、変えない（使うかは、レンダラーが決める）
 * @param {string} field 指したものの、項目の名前
 * @returns {{ readonly 'x-current': string }}
 */
export const current = (field) => Object.freeze({ [CURRENT_KEY]: field })

// NOTE: 名前（unitText）は仮。schema.org の PropertyValue の unitText（値の単位を、文字で言う）にならった
/** 数の単位を書く独自キー */
const UNIT_TEXT_KEY = 'x-unit-text'
/**
 * 数の単位（「分」「MB」）。数の項目のメタデータに、展開して渡す。表示名や値に混ぜず、単位だけを別に言う。入力欄の横に添える、など、出し方は、レンダラーが決める。
 * 値を 1 つの文で言うとき（「15分ごと」）は、valueText
 * @param {string} unit 単位の文字
 * @returns {{ readonly 'x-unit-text': string }}
 */
export const unitText = (unit) => Object.freeze({ [UNIT_TEXT_KEY]: unit })

// NOTE: 名前（tone）と、集合は、仮。Adaptive Cards の TextBlock の color（good・warning・attention）と、同じ役。いまは、警告だけ
/** 項目の調子を書く独自キー */
const TONE_KEY = 'x-tone'
/** 項目の調子の、閉じた集合 */
export const TONES = /** @type {const} */ (['warning'])
/**
 * 項目の調子。値そのものの項目（文字・数・真偽・選択肢）のメタデータに、展開して渡す（tone.warning）。その項目を、注意を引く見せ方で出してほしいときに書く
 * @type {{ readonly [TName in Tone]: { readonly 'x-tone': TName } }}
 */
export const tone = /** @type {never} */ (Object.freeze(Object.fromEntries(TONES.map((name) => [name, Object.freeze({ [TONE_KEY]: name })]))))

/** 複数行の文字列 */
export const multiline = Object.freeze({ 'x-multiline': true })

/** :name: を画像にできる文章。文字列の text と、名前から画像の URL への対応の images だけを持つ object に付ける */
export const richTextMark = Object.freeze({ 'x-rich-text': true })

/** 一覧の項目を見分ける項目。一覧の状態の要素（object）の、文字列の項目に付ける */
export const itemKey = Object.freeze({ 'x-key': true })

/**
 * 選択肢の表示名。enum を持つスキーマのメタデータに展開して渡す。
 * @param {Readonly<Record<string, string>>} labels 値 → 表示名。書いた順が選択肢の順になる
 * @returns {{ readonly 'x-labels': Readonly<Record<string, string>> }}
 */
export const choiceLabels = (labels) => Object.freeze({ 'x-labels': Object.freeze({ ...labels }) })

/**
 * object の項目の順。object のスキーマのメタデータに展開して渡す。
 * @param {readonly string[]} keys properties の項目名を、過不足なく並べたもの
 * @returns {{ readonly 'x-order': readonly string[] }}
 */
export const fieldOrder = (keys) => Object.freeze({ 'x-order': Object.freeze([...keys]) })

// NOTE: entity は仮の名前。独自キーの名前は、この2つの定数の値だけを変える（コアもアダプターも、形（shapeOf）を通して読む）
/** 形に、ものの名前を付ける独自キー。項目の決まった object か、種類で見分ける object の並びに書く */
export const ENTITY_KEY = 'x-entity'
/** 入力の項目が、どのものを指すかを書く独自キー。文字列の項目に書く */
export const ENTITY_REF_KEY = 'x-entity-ref'
// NOTE: 仮の名前。変えるときは、この定数の値だけを変える
/** ものを指す入力が、どんなものを指すか（条件）を書く独自キー。中身は、ものの形を狭めた JSON Schema。x-entity-ref と同じ項目に書く */
export const ENTITY_CONDITION_KEY = 'x-entity-condition'
// NOTE: 仮の名前。変えるときは、この定数の値だけを変える
/**
 * ものを指す入力に、宣言（x-entity-condition）に出ていない条件があることの目印。中身は、関数で確かめる条件（check）の説明文の並び。
 * x-entity-ref と同じ項目に書く。同じ説明文は、その項目の、標準の description にも出る
 */
export const ENTITY_CHECK_KEY = 'x-entity-check'
// NOTE: 仮の名前。変えるときは、この定数の値だけを変える
/**
 * ものを指す入力に、derived で決める条件（形を狭めたスキーマを返す derived）があることの目印。中身は、コアが振った番号の並び。
 * x-entity-ref と同じ項目に書く。コアの中だけで使い、表現（describe）には出ない（表現には、その時の条件が、x-entity-condition に出る）
 */
export const ENTITY_DERIVED_KEY = 'x-entity-derived'

const ANYWHERE = '*'

/**
 * @type {Readonly<Record<string, readonly [site: string, siteName: string]>>}
 * shapeOf が意味を知っている独自キーと、書けるノードの種類。
 * x-key は、どこが「一覧の状態の要素」かを shapeOf が知らないので、ここでは場所を問わない（状態の key として読むのはコア）
 */
const EXTENSIONS = Object.freeze({
  'x-multiline': ['text', '文字列'],
  'x-key': [ANYWHERE, ''],
  'x-labels': ['choice', '選択肢（enum か const を持つノード）'],
  'x-order': ['object', '項目の決まった object'],
  'x-rich-text': ['object', '項目の決まった object'],
  // 書ける値の種類は、形にしたあとで確かめる（attributesOf）
  [ITEMPROP_KEY]: [ANYWHERE, ''],
  [VALUE_TEXT_KEY]: [ANYWHERE, ''],
  [SHORT_VALUE_TEXT_KEY]: [ANYWHERE, ''],
  [TONE_KEY]: [ANYWHERE, ''],
  [CURRENT_KEY]: [ANYWHERE, ''],
  [UNIT_TEXT_KEY]: [ANYWHERE, ''],
  // 書ける場所（object か、種類で見分ける object の並び）は、形にするときに確かめる
  [ENTITY_KEY]: [ANYWHERE, ''],
  [ENTITY_REF_KEY]: ['text', '文字列'],
  [ENTITY_CONDITION_KEY]: ['text', '文字列'],
  [ENTITY_CHECK_KEY]: ['text', '文字列'],
  [ENTITY_DERIVED_KEY]: ['text', '文字列'],
})

const UNREADABLE = ['$ref', '$defs', 'definitions', 'allOf', 'not', 'if', 'then', 'else', 'prefixItems', 'patternProperties',
  'dependentSchemas', 'dependentRequired', 'contains', 'unevaluatedProperties', 'unevaluatedItems']

/**
 * @param {JsonSchema} schema
 * @param {string} [at] 例外の文言に出す位置
 * @returns {Shape}
 * @throws 読める範囲の外のとき
 */
export function shapeOf(schema, at = '#') {
  if (!isRecord(schema)) throw new Error(`${at} は JSON Schema のオブジェクトではありません`)
  const shape = structureOf(schema, at)
  const inner = unwrap(shape)
  const carried = { ...attributesOf(schema, inner, at), ...extensionsOf(schema, MARK_SITES.find((site) => site === inner.kind) ?? null, at) }
  // null を許す項目は、内側にも持たせる（type の配列で null を書くライブラリと、anyOf で書くライブラリで、同じ形になる）
  const whole = shape.kind === 'optional' && Object.keys(carried).length > 0 ? { ...shape, inner: { ...shape.inner, ...carried } } : shape
  return { ...whole, ...annotationsOf(schema), ...carried }
}

/** 語彙の印を書ける、ノードの種類（語彙の「書ける場所」のうち、スキーマの側のもの） */
const MARK_SITES = /** @type {const} */ (['text', 'integer', 'number', 'boolean', 'choice', 'object', 'list'])
/** 調子を書ける、ノードの種類（値そのものの項目） */
const TONED = ['text', 'integer', 'number', 'boolean', 'choice']

/**
 * そのノードに書かれた、どのアプリにも要る添え書き（項目の役・値を埋める文言・項目の調子）を、確かめて読む。
 * @param {JsonSchema} schema
 * @param {Exclude<Shape, OptionalShape>} shape そのノードを読んだ形（null との組は、外したもの）
 * @param {string} at
 * @returns {Pick<Annotations, 'itemprop' | 'valueText' | 'shortValueText' | 'tone' | 'current' | 'unitText'>} 書かれていないものは、鍵ごと無い
 * @throws 閉じた集合に無い値、その添え書きを書けない種類のノード、値を埋める所の数が 1 つでない文言、空の項目の名前
 */
function attributesOf(schema, shape, at) {
  const format = shape.kind === 'text' ? shape.format : null
  const role = schema[ITEMPROP_KEY]
  const found = ITEMPROPS.find((known) => known === role)
  if (role !== undefined && found === undefined) throw new Error(`${at} の ${ITEMPROP_KEY}（${JSON.stringify(role)}）は、知らない役です（在る役は ${ITEMPROPS.join(' / ')}）`)
  if ((found === 'image' || found === 'url') && format !== 'uri') throw new Error(`${at} の ${ITEMPROP_KEY}: ${found} は、URI の文字列（format: uri）にだけ書けます`)
  if (found === 'published' && format !== 'date-time') throw new Error(`${at} の ${ITEMPROP_KEY}: published は、時刻の文字列（format: date-time）にだけ書けます`)
  // NOTE: shortcut: 見分ける名は、文字列だけ。数で持つ番号（チケット番号を整数で持つ、など）に書く題が出たら、広げる
  if (found === 'identifier' && shape.kind !== 'text') throw new Error(`${at} の ${ITEMPROP_KEY}: identifier は、文字列にだけ書けます`)
  const pattern = schema[VALUE_TEXT_KEY]
  if (pattern !== undefined && (typeof pattern !== 'string' || (pattern.match(VALUE_PLACE) ?? []).length !== 1)) throw new Error(`${at} の ${VALUE_TEXT_KEY} は、値を埋める所（{…}）を、ちょうど 1 つ持つ文にします`)
  if (pattern !== undefined && shape.kind !== 'integer' && shape.kind !== 'number') throw new Error(`${at} の ${VALUE_TEXT_KEY} は、数（整数・数値）の項目にだけ書けます`)
  const short = schema[SHORT_VALUE_TEXT_KEY]
  if (short !== undefined && (typeof short !== 'string' || (short.match(VALUE_PLACE) ?? []).length !== 1)) throw new Error(`${at} の ${SHORT_VALUE_TEXT_KEY} は、値を埋める所（{…}）を、ちょうど 1 つ持つ文にします`)
  if (short !== undefined && shape.kind !== 'integer' && shape.kind !== 'number') throw new Error(`${at} の ${SHORT_VALUE_TEXT_KEY} は、数（整数・数値）の項目にだけ書けます`)
  const from = schema[CURRENT_KEY]
  if (from !== undefined && (typeof from !== 'string' || from === '')) throw new Error(`${at} の ${CURRENT_KEY} は、指したものの、項目の名前（空でない文字）にします`)
  if (from !== undefined && !TONED.includes(shape.kind)) throw new Error(`${at} の ${CURRENT_KEY} は、値そのものの入力（文字・数・真偽・選択肢）にだけ書けます`)
  const unit = schema[UNIT_TEXT_KEY]
  if (unit !== undefined && (typeof unit !== 'string' || unit === '')) throw new Error(`${at} の ${UNIT_TEXT_KEY} は、単位の名前（空でない文字）にします`)
  if (unit !== undefined && shape.kind !== 'integer' && shape.kind !== 'number') throw new Error(`${at} の ${UNIT_TEXT_KEY} は、数（整数・数値）の項目にだけ書けます`)
  const mood = schema[TONE_KEY]
  const toned = TONES.find((known) => known === mood)
  if (mood !== undefined && toned === undefined) throw new Error(`${at} の ${TONE_KEY}（${JSON.stringify(mood)}）は、知らない調子です（在る調子は ${TONES.join(' / ')}）`)
  if (toned !== undefined && !TONED.includes(shape.kind)) throw new Error(`${at} の ${TONE_KEY} は、値そのものの項目（文字・数・真偽・選択肢）にだけ書けます`)
  return {
    ...(found === undefined ? {} : { itemprop: found }), ...(pattern === undefined ? {} : { valueText: pattern }), ...(short === undefined ? {} : { shortValueText: short }),
    ...(toned === undefined ? {} : { tone: toned }), ...(from === undefined ? {} : { current: from }), ...(unit === undefined ? {} : { unitText: unit }),
  }
}

/**
 * @param {Record<string, unknown>} node JSON Schema のノードか、読んだ形
 * @returns {Annotations} そのノードに書かれた添え書き。書かれていないものは、鍵ごと無い
 */
const annotationsOf = (node) => ({
  ...(typeof node.description === 'string' ? { description: node.description } : {}),
  ...(Object.hasOwn(node, 'default') ? { default: node.default } : {}),
})

/** @param {Shape} inner @returns {Pick<Annotations, 'itemprop' | 'valueText' | 'shortValueText' | 'tone' | 'current' | 'unitText' | 'extensions'>} 読んだ形に付いている、役・文言・調子・いまの値の出どころ・語彙の印（null との組の外側へ、写すため） */
const carriedOf = (inner) => ({
  ...(inner.itemprop === undefined ? {} : { itemprop: inner.itemprop }),
  ...(inner.valueText === undefined ? {} : { valueText: inner.valueText }),
  ...(inner.shortValueText === undefined ? {} : { shortValueText: inner.shortValueText }),
  ...(inner.tone === undefined ? {} : { tone: inner.tone }),
  ...(inner.current === undefined ? {} : { current: inner.current }),
  ...(inner.unitText === undefined ? {} : { unitText: inner.unitText }),
  ...(inner.extensions === undefined ? {} : { extensions: inner.extensions }),
})

/**
 * 形の構造を読む。添え書き（description・default）は、shapeOf が付ける。
 * @param {JsonSchema} schema
 * @param {string} at
 * @returns {Shape}
 */
function structureOf(schema, at) {
  for (const key of UNREADABLE) {
    if (Object.hasOwn(schema, key)) throw new Error(`${at} の ${key} は読めません`)
  }
  const label = typeof schema.title === 'string' ? schema.title : null
  const alternatives = schema.anyOf ?? schema.oneOf
  if (Array.isArray(alternatives)) {
    assertExtensions(schema, at, null)
    return named(alternativesShape(alternatives, Object.hasOwn(schema, 'anyOf') ? 'anyOf' : 'oneOf', label, at), schema, at)
  }
  if (Array.isArray(schema.type)) {
    const rest = schema.type.filter((type) => type !== 'null')
    if (rest.length !== 1) throw new Error(`${at} の type の配列は、null と1つの型の組だけ読めます`)
    // 添え書きは、このノード（外側）に付く。内側には、重ねて付けない（null を anyOf で書くライブラリと、同じ形になる）
    return optional(label, structureOf({ ...schema, type: rest[0] }, at), rest.length < schema.type.length)
  }
  if (Object.hasOwn(schema, 'const') || Array.isArray(schema.enum)) {
    assertExtensions(schema, at, 'choice')
    named(null, schema, at)
    // 値が1つの選択肢を const にするライブラリがあるので、const は値が1つの enum として読む
    const values = Object.hasOwn(schema, 'const') ? [schema.const] : /** @type {unknown[]} */ (schema.enum)
    if (Object.hasOwn(schema, 'x-labels')) return { kind: 'choice', label, choices: labelledChoices(values, schema['x-labels'], at) }
    return { kind: 'choice', label, choices: values.map((value) => choiceOf(value, Object.hasOwn(schema, 'const') ? label : null)) }
  }
  if (schema.type === 'object') return named(Object.hasOwn(schema, 'x-rich-text') ? richTextShape(schema, label, at) : objectShape(schema, label, at), schema, at)
  assertExtensions(schema, at, schema.type === 'string' ? 'text' : null)
  named(null, schema, at)
  switch (schema.type) {
    case 'string': {
      const pointed = nameOf(schema[ENTITY_REF_KEY], ENTITY_REF_KEY, at)
      const condition = schema[ENTITY_CONDITION_KEY]
      if (condition !== undefined && (pointed === null || !isRecord(condition))) {
        throw new Error(`${at} の ${ENTITY_CONDITION_KEY} は、${ENTITY_REF_KEY} と同じ項目に、JSON Schema のオブジェクトで書きます`)
      }
      const checks = schema[ENTITY_CHECK_KEY]
      if (checks !== undefined && (pointed === null || !Array.isArray(checks) || checks.length === 0 || !checks.every((text) => typeof text === 'string' && text !== ''))) {
        throw new Error(`${at} の ${ENTITY_CHECK_KEY} は、${ENTITY_REF_KEY} と同じ項目に、説明文（空でない文字列）の並びで書きます`)
      }
      const derived = schema[ENTITY_DERIVED_KEY]
      if (derived !== undefined && (pointed === null || !Array.isArray(derived) || derived.length === 0 || !derived.every((number) => Number.isInteger(number)))) {
        throw new Error(`${at} の ${ENTITY_DERIVED_KEY} は、${ENTITY_REF_KEY} と同じ項目に、ref(もの, 表示名, derived(…)) から作ります（じかには書けません）`)
      }
      return {
        kind: 'text',
        label,
        multiline: schema['x-multiline'] === true,
        mediaType: typeof schema.contentMediaType === 'string' ? schema.contentMediaType : null,
        secret: schema.writeOnly === true,
        format: typeof schema.format === 'string' ? schema.format : null,
        minLength: lengthOf(schema.minLength),
        maxLength: lengthOf(schema.maxLength),
        pattern: typeof schema.pattern === 'string' ? schema.pattern : null,
        ...(pointed === null ? {} : { entity: pointed }),
        ...(condition === undefined ? {} : { condition }),
        ...(checks === undefined ? {} : { checks }),
        ...(derived === undefined ? {} : { derived }),
      }
    }
    case 'integer':
    case 'number':
      return { kind: schema.type, label, min: boundOf(schema.minimum), max: boundOf(schema.maximum), ...(typeof schema.multipleOf === 'number' && schema.multipleOf > 0 ? { step: schema.multipleOf } : {}) }
    case 'boolean':
      return { kind: 'boolean', label }
    case 'array':
      if (!isRecord(schema.items)) throw new Error(`${at} の配列は items（要素の JSON Schema）が無いと読めません`)
      return { kind: 'list', label, item: shapeOf(schema.items, `${at}/items`) }
    default:
      throw new Error(`${at} の type（${JSON.stringify(schema.type) ?? '無し'}）は読めません`)
  }
}

/**
 * @param {Shape} shape
 * @returns {Exclude<Shape, OptionalShape>} optional を外した形
 */
export const unwrap = (shape) => (shape.kind === 'optional' ? unwrap(shape.inner) : shape)

/**
 * 形の中の x-entity-ref を、位置と一緒に並べる。コアが、書いてよい場所かを確かめるために使う。
 * @param {Shape} shape
 * @param {string} [at] shape の位置
 * @returns {{ at: string, entity: string }[]} entity は、指す先のものの名前
 */
export function refsOf(shape, at = '#') {
  switch (shape.kind) {
    case 'text': return shape.entity === undefined ? [] : [{ at, entity: shape.entity }]
    case 'optional': return refsOf(shape.inner, at)
    case 'object': return shape.fields.flatMap((field) => refsOf(field.shape, `${at}/properties/${field.key}`))
    case 'list': return refsOf(shape.item, `${at}/items`)
    case 'record': return refsOf(shape.value, `${at}/additionalProperties`)
    case 'variant': return shape.cases.flatMap((found) => refsOf(found.shape, `${at}/${String(found.value)}`))
    default: return []
  }
}

/**
 * 文字列しか得られないターゲットの入力を、型に合わせて値にする。検証はしない（そのあとライブラリの validate に通す）。
 * 整数と数値は十進表記、boolean は true / false、choice は値の文字列表記、object・list・record・variant は JSON、ほかは文字列のまま。
 * @param {Shape} declared shapeOf で読んだ形（入力の項目の shape など）
 * @param {string} text
 * @returns {{ ok: true, value: unknown } | { ok: false, issues: Issue[] }}
 */
export function parseText(declared, text) {
  const shape = unwrap(declared)
  /** @param {string} message @returns {{ ok: false, issues: Issue[] }} */
  const rejected = (message) => ({ ok: false, issues: [{ path: [], message }] })
  switch (shape.kind) {
    case 'text':
      return { ok: true, value: text }
    case 'integer':
      return /^-?\d+$/.test(text) ? { ok: true, value: Number(text) } : rejected('整数を十進表記で渡します')
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(text) ? { ok: true, value: Number(text) } : rejected('数値を十進表記で渡します')
    case 'boolean':
      return text === 'true' || text === 'false' ? { ok: true, value: text === 'true' } : rejected('true か false を渡します')
    case 'choice': {
      const found = shape.choices.find((choice) => String(choice.value) === text)
      // 選択肢に無い値は文字列のまま通し、ライブラリの validate に断らせる
      return { ok: true, value: found === undefined ? text : found.value }
    }
    default:
      try {
        return { ok: true, value: JSON.parse(text) }
      } catch {
        return rejected('JSON として読めません')
      }
  }
}

/**
 * ほかの文書（OpenAPI、ツールの定義）の中へ置くための写し。根にだけ書ける $schema を外し、ほかは独自キーも含めてそのまま残す。
 * @param {JsonSchema} schema
 * @returns {JsonSchema}
 */
export function withoutDialect(schema) {
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema'))
}

/**
 * 出力側の JSON Schema から、writeOnly の項目を外した写し。properties・required・x-order から外すので、project が返す値と合う。
 * 入れ子の object、配列の要素、record の値、anyOf / oneOf の候補（null との組を含む）の内側も同じ。
 * @param {JsonSchema} schema
 * @returns {JsonSchema} 外すものが無くても、元と共有しない写し
 */
export function withoutWriteOnly(schema) {
  /** @param {unknown} node @returns {unknown} */
  const strip = (node) => {
    if (Array.isArray(node)) return node.map(strip)
    if (!isRecord(node)) return node
    const dropped = isRecord(node.properties) ? Object.keys(node.properties).filter((key) => carries(/** @type {Record<string, unknown>} */ (node.properties)[key], 'writeOnly')) : []
    /** @param {unknown} keys */
    const kept = (keys) => (Array.isArray(keys) ? keys.filter((key) => !dropped.includes(key)) : keys)
    return Object.fromEntries(Object.entries(node).map(([key, inner]) => {
      if (key === 'properties' && isRecord(inner)) return [key, Object.fromEntries(Object.entries(inner).filter(([name]) => !dropped.includes(name)).map(([name, property]) => [name, strip(property)]))]
      if (key === 'required' || key === 'x-order') return [key, kept(inner)]
      // 値として JSON Schema を持つ鍵だけを辿る。enum や const や x-labels の中身は、スキーマではないので触らない
      return [key, SUBSCHEMA_KEYS.includes(key) ? strip(inner) : inner]
    }))
  }
  return /** @type {JsonSchema} */ (strip(schema))
}

const SUBSCHEMA_KEYS = ['items', 'additionalProperties', 'anyOf', 'oneOf']

/**
 * 出力を整形する。object は properties にある項目だけを残し、writeOnly の項目を落とす。
 * 値が無い（null / undefined）ときは null を返す。
 * @param {JsonSchema} schema
 * @param {unknown} value schema に合う値。検証はしない
 * @returns {unknown} 元の値と共有しない写し
 */
export function project(schema, value) {
  return projectShape(shapeOf(schema), value)
}

/**
 * @param {Shape} shape
 * @param {unknown} value
 * @returns {unknown}
 */
function projectShape(shape, value) {
  if (value === null || value === undefined) return null
  switch (shape.kind) {
    case 'optional':
      return projectShape(shape.inner, value)
    case 'object':
      return projectFields(shape, /** @type {Record<string, unknown>} */ (value))
    case 'list':
      return /** @type {unknown[]} */ (value).map((item) => projectShape(shape.item, item))
    case 'record':
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, projectShape(shape.value, inner)]))
    case 'richText': {
      const { text, images } = /** @type {{ text: unknown, images: object }} */ (value)
      return { text, images: { ...images } }
    }
    case 'variant': {
      const record = /** @type {Record<string, unknown>} */ (value)
      const found = shape.cases.find((candidate) => candidate.value === record[shape.tag])
      if (found === undefined) throw new Error(`${shape.tag} の値が、宣言したどのパターンにも合いません`)
      return projectFields(found.shape, record)
    }
    default:
      return value
  }
}

/**
 * @param {ObjectShape} shape
 * @param {Record<string, unknown>} value
 */
function projectFields(shape, value) {
  return Object.fromEntries(shape.fields.filter((field) => !field.writeOnly).map((field) => [field.key, projectShape(field.shape, value[field.key])]))
}

/**
 * @param {readonly unknown[]} alternatives anyOf / oneOf の中身
 * @param {string} keyword
 * @param {string | null} label
 * @param {string} at
 * @returns {Shape}
 */
function alternativesShape(alternatives, keyword, label, at) {
  const here = `${at}/${keyword}`
  if (!alternatives.every(isRecord)) throw new Error(`${here} は JSON Schema の並びではありません`)
  const present = alternatives.filter((alternative) => alternative.type !== 'null')
  if (present.length < alternatives.length) {
    if (present.length === 0) throw new Error(`${here} は null だけなので読めません`)
    const inner = present.length === 1
      ? shapeOf({ ...present[0], title: present[0].title ?? label ?? undefined }, `${here}/${alternatives.indexOf(present[0])}`)
      : alternativesShape(present, keyword, label, at)
    return optional(label, inner, true)
  }
  if (alternatives.every((alternative) => Object.hasOwn(alternative, 'const') || Array.isArray(alternative.enum))) {
    const choices = alternatives.flatMap((alternative) => (Object.hasOwn(alternative, 'const')
      ? [choiceOf(alternative.const, typeof alternative.title === 'string' ? alternative.title : null)]
      : /** @type {unknown[]} */ (alternative.enum).map((value) => choiceOf(value, null))))
    return { kind: 'choice', label, choices }
  }
  const shapes = alternatives.map((alternative, index) => shapeOf(alternative, `${here}/${index}`))
  if (shapes.every((shape) => shape.kind === 'object')) {
    const objects = /** @type {ObjectShape[]} */ (shapes)
    const tag = objects[0].fields.find((field) => objects.every((object) => tagValueOf(object, field.key) !== null))
    if (tag !== undefined) {
      const cases = objects.map((object) => {
        const { value, label: valueLabel } = /** @type {Choice} */ (tagValueOf(object, tag.key))
        return { value, label: object.label ?? valueLabel, shape: object }
      })
      return { kind: 'variant', label, tag: tag.key, cases }
    }
  }
  throw new Error(`${here} は、選択肢（const の並び）、共通の必須 const 項目で見分ける object の並び、null との組のどれでもないので読めません`)
}

/**
 * @param {JsonSchema} schema x-rich-text を持つ、type が object の JSON Schema
 * @param {string | null} label
 * @param {string} at
 * @returns {RichTextShape}
 * @throws x-rich-text が true でないとき、文字列の text と、名前から文字列への対応の images だけを持つ object でないとき
 */
function richTextShape(schema, label, at) {
  assertExtensions(schema, at, 'object')
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const { text, images } = properties
  const readable = schema['x-rich-text'] === true && Object.keys(properties).length === 2
    && isRecord(text) && text.type === 'string'
    && isRecord(images) && images.type === 'object' && isRecord(images.additionalProperties) && images.additionalProperties.type === 'string'
  if (!readable) throw new Error(`${at} の x-rich-text は、true にして、文字列の text と、名前から文字列への対応の images だけを持つ object に書きます`)
  return { kind: 'richText', label }
}

/**
 * @param {ObjectShape} object
 * @param {string} key
 * @returns {Choice | null} その項目が必須で、値が1つに決まっていれば、その選択肢
 */
function tagValueOf(object, key) {
  const field = object.fields.find((candidate) => candidate.key === key)
  return field !== undefined && field.required && field.shape.kind === 'choice' && field.shape.choices.length === 1 ? field.shape.choices[0] : null
}

/**
 * @param {JsonSchema} schema type が object の JSON Schema
 * @param {string | null} label
 * @param {string} at
 * @returns {ObjectShape | RecordShape}
 */
function objectShape(schema, label, at) {
  const { properties, additionalProperties } = schema
  if (!isRecord(properties)) {
    if (isRecord(additionalProperties)) {
      assertExtensions(schema, at, null)
      return { kind: 'record', label, value: shapeOf(additionalProperties, `${at}/additionalProperties`) }
    }
    if (properties !== undefined) throw new Error(`${at} の properties は読めません`)
  }
  assertExtensions(schema, at, 'object')
  if (isRecord(properties) && isRecord(additionalProperties)) throw new Error(`${at} の、properties と一緒に書いた additionalProperties は読めません`)
  const declared = isRecord(properties) ? properties : {}
  const required = Array.isArray(schema.required) ? schema.required : []
  const fields = orderedKeys(Object.keys(declared), schema['x-order'], at).map((key) => {
    const property = declared[key]
    const shape = shapeOf(/** @type {JsonSchema} */ (property), `${at}/properties/${key}`)
    const isRequired = required.includes(key)
    return {
      key,
      shape: isRequired ? shape : optional(shape.label, shape, true),
      required: isRequired,
      writeOnly: carries(property, 'writeOnly'),
      itemKey: carries(property, 'x-key'),
    }
  })
  const roles = fields.flatMap((field) => (field.shape.itemprop === undefined ? [] : [field.shape.itemprop]))
  const twice = roles.find((role, index) => roles.indexOf(role) !== index)
  if (twice !== undefined) throw new Error(`${at} の項目のうち、2 つ以上に、同じ役（${ITEMPROP_KEY}: ${twice}）が書かれています（1 つの object に、同じ役は、1 つまで）`)
  return { kind: 'object', label, fields }
}

/**
 * @param {unknown} property 項目の JSON Schema
 * @param {'x-key' | 'writeOnly'} key 真偽の鍵
 * @returns {boolean} その鍵が true で、項目そのものか、null との組（anyOf / oneOf）の内側に付いているか。
 *   内側も見るのは、null を許す項目に付けた鍵を黙って見落とさないため（x-key はコアが断り、writeOnly は出力から落とす）
 */
function carries(property, key) {
  if (!isRecord(property)) return false
  if (property[key] === true) return true
  const alternatives = property.anyOf ?? property.oneOf
  return Array.isArray(alternatives) && alternatives.some((alternative) => isRecord(alternative) && alternative.type === 'null')
    && alternatives.some((alternative) => carries(alternative, key))
}

/**
 * @param {JsonSchema} schema
 * @param {string} at
 * @param {string | null} site このノードの種類。null は、独自キーを書けないノード
 * @throws 知らない独自キー（綴りの誤り）か、書けない場所の独自キーがあるとき
 */
function assertExtensions(schema, at, site) {
  for (const key of Object.keys(schema)) {
    // 語彙の印は、語彙の側で確かめる（shapeOf が、extensionsOf に渡す）
    if (!key.startsWith('x-') || isVocabularyKey(key)) continue
    if (!Object.hasOwn(EXTENSIONS, key)) throw new Error(`${at} の ${key} は知らない鍵です（使える独自キーは ${Object.keys(EXTENSIONS).join(' / ')}。読み込まれている語彙の鍵の頭は ${vocabularyPrefixes()}）`)
    if (EXTENSIONS[key][0] !== ANYWHERE && EXTENSIONS[key][0] !== site) throw new Error(`${at} の ${key} は、${EXTENSIONS[key][1]}にだけ書けます`)
  }
}

/**
 * @param {readonly unknown[]} values enum の値
 * @param {unknown} labels x-labels の中身
 * @param {string} at
 * @returns {Choice[]} x-labels に書かれた順（arktype は enum を名前順に並べ替えるので、順は x-labels から取る）
 * @throws x-labels と enum の値に過不足があるとき
 */
function labelledChoices(values, labels, at) {
  if (!isRecord(labels) || !Object.values(labels).every((label) => typeof label === 'string')) {
    throw new Error(`${at} の x-labels は、値から表示名（文字列）への対応にします`)
  }
  const names = values.map(String)
  const unlabelled = names.filter((name) => !Object.hasOwn(labels, name))
  const unknown = Object.keys(labels).filter((name) => !names.includes(name))
  if (unlabelled.length > 0 || unknown.length > 0) {
    throw new Error(`${at} の x-labels が enum と合いません（${[
      ...(unlabelled.length > 0 ? [`x-labels に無い値: ${unlabelled.join('、')}`] : []),
      ...(unknown.length > 0 ? [`enum に無い値: ${unknown.join('、')}`] : []),
    ].join('。')}）`)
  }
  return Object.keys(labels).map((name) => choiceOf(values[names.indexOf(name)], /** @type {string} */ (labels[name])))
}

/**
 * @param {readonly string[]} keys properties の項目名
 * @param {unknown} order x-order の中身。無ければ undefined
 * @param {string} at
 * @returns {readonly string[]} x-order があればその順（arktype は properties を並べ替えるので、順は x-order から取る）
 * @throws x-order と properties の項目名に過不足があるとき
 */
function orderedKeys(keys, order, at) {
  if (order === undefined) return keys
  if (!Array.isArray(order) || !order.every((key) => typeof key === 'string')) throw new Error(`${at} の x-order は、項目名の配列にします`)
  const missing = keys.filter((key) => !order.includes(key))
  const unknown = order.filter((key, index) => !keys.includes(key) || order.indexOf(key) !== index)
  if (missing.length > 0 || unknown.length > 0) {
    throw new Error(`${at} の x-order が properties と合いません（${[
      ...(missing.length > 0 ? [`x-order に無い項目: ${missing.join('、')}`] : []),
      ...(unknown.length > 0 ? [`properties に無いか、重なっている項目: ${unknown.join('、')}`] : []),
    ].join('。')}）`)
  }
  return order
}

/**
 * @param {unknown} name 独自キーの中身。無ければ undefined
 * @param {string} key 独自キーの名前
 * @param {string} at
 * @returns {string | null}
 */
function nameOf(name, key, at) {
  if (name === undefined) return null
  if (typeof name !== 'string' || name === '') throw new Error(`${at} の ${key} は、ものの名前（文字列）にします`)
  return name
}

/**
 * x-entity が書かれていれば、形に、ものの名前を付ける。
 * @template {Shape | null} TShape
 * @param {TShape} shape 作った形。object でも、種類で見分ける並びでもないノードは null を渡す
 * @param {JsonSchema} schema
 * @param {string} at
 * @returns {TShape}
 * @throws 項目の決まった object でも、種類で見分ける object の並びでもないノードに書かれているとき
 */
function named(shape, schema, at) {
  const name = nameOf(schema[ENTITY_KEY], ENTITY_KEY, at)
  if (name === null) return shape
  if (shape === null || (shape.kind !== 'object' && shape.kind !== 'variant')) {
    throw new Error(`${at} の ${ENTITY_KEY} は、項目の決まった object か、種類で見分ける object の並びにだけ書けます`)
  }
  return /** @type {TShape} */ ({ ...shape, entity: name })
}

/**
 * ものの形の、見分ける項目（x-key を付けた項目）の名前。
 * @param {ObjectShape | VariantShape} shape ものの名前の付いた形
 * @param {string} [at] 例外の文言に出す位置
 * @returns {string}
 * @throws 見分ける項目が、ちょうど1つの、必須の文字列でないとき。種類ごとの形で、見分ける項目の名前が違うとき
 */
export function entityKeyOf(shape, at = '#') {
  const objects = shape.kind === 'object' ? [shape] : shape.cases.map((found) => found.shape)
  const names = objects.map((object) => {
    const keys = object.fields.filter((field) => field.itemKey)
    if (keys.length !== 1 || !keys[0].required || keys[0].shape.kind !== 'text') {
      throw new Error(`${at} のもの ${String(shape.entity)} には、見分ける項目（x-key を付けた、必須の文字列の項目）が、ちょうど1つ要ります`)
    }
    return keys[0].key
  })
  if (new Set(names).size !== 1) throw new Error(`${at} のもの ${String(shape.entity)} は、種類ごとの形で、見分ける項目の名前が違います: ${names.join('、')}`)
  return names[0]
}

/**
 * 形の中にあるものを並べる。一覧の項目、1つの値、入れ子の、どこにあっても数える。
 * @param {Shape} shape
 * @param {string} [at] 例外の文言に出す位置
 * @returns {{ name: string, key: string }[]} ものの名前と、見分ける項目の名前。同じ名前は一度だけ。見つけた順
 * @throws 見分ける項目の無いものがあるとき、同じ名前のものの見分ける項目の名前が、場所によって違うとき
 */
export function heldEntities(shape, at = '#') {
  /** @type {{ name: string, key: string }[]} */
  const found = []
  /** @param {Shape} inner @param {string} place */
  const walk = (inner, place) => {
    if ((inner.kind === 'object' || inner.kind === 'variant') && inner.entity !== undefined) {
      const key = entityKeyOf(inner, place)
      const known = found.find((held) => held.name === inner.entity)
      if (known === undefined) found.push({ name: inner.entity, key })
      else if (known.key !== key) throw new Error(`${place} のもの ${inner.entity} の見分ける項目（${key}）が、ほかの場所（${known.key}）と違います`)
    }
    switch (inner.kind) {
      case 'optional': return walk(inner.inner, place)
      case 'object': return inner.fields.forEach((field) => { walk(field.shape, `${place}/properties/${field.key}`) })
      case 'variant': return inner.cases.forEach((one) => { walk(one.shape, `${place}/${String(one.value)}`) })
      case 'list': return walk(inner.item, `${place}/items`)
      case 'record': return walk(inner.value, `${place}/additionalProperties`)
      default: return undefined
    }
  }
  walk(shape, at)
  return found
}

/**
 * 値の中にある、その名前のものの実体を並べる。
 * @param {Shape} shape 値の形
 * @param {unknown} value 形に合う値。検証はしない
 * @param {string} name ものの名前
 * @returns {Record<string, unknown>[]} 値の中の object そのもの（写しではない）。見つけた順
 */
export function instancesOf(shape, value, name) {
  /** @type {Record<string, unknown>[]} */
  const found = []
  /** @param {Shape} inner @param {unknown} current */
  const walk = (inner, current) => {
    if (current === null || current === undefined) return
    if (inner.kind === 'optional') {
      walk(inner.inner, current)
      return
    }
    if (inner.kind !== 'object' && inner.kind !== 'variant' && inner.kind !== 'list' && inner.kind !== 'record') return
    const record = /** @type {Record<string, unknown>} */ (current)
    if ((inner.kind === 'object' || inner.kind === 'variant') && inner.entity === name && !found.includes(record)) found.push(record)
    if (inner.kind === 'object') for (const field of inner.fields) walk(field.shape, record[field.key])
    else if (inner.kind === 'variant') walk(inner.cases.find((one) => one.value === record[inner.tag])?.shape ?? { kind: 'boolean', label: null }, current)
    else if (inner.kind === 'list') for (const item of /** @type {unknown[]} */ (current)) walk(inner.item, item)
    else for (const item of Object.values(record)) walk(inner.value, item)
  }
  walk(shape, value)
  return found
}

/**
 * @param {string | null} label
 * @param {Shape} inner
 * @param {boolean} wrap 偽なら inner をそのまま返す
 * @returns {Shape} optional を二重にしない。内側の添え書き（description・default）は、外側にも持たせる（表示名と同じ扱い）
 */
const optional = (label, inner, wrap) => (!wrap || inner.kind === 'optional' ? inner : { kind: 'optional', label: label ?? inner.label, inner, ...annotationsOf(inner), ...carriedOf(inner) })

/** @param {unknown} value @param {string | null} label @returns {Choice} */
const choiceOf = (value, label) => ({ value, label: label ?? String(value) })

/** @param {unknown} length minLength か maxLength の中身 @returns {number | null} 0 以上の整数なら、その数。ほかは null */
const lengthOf = (length) => (typeof length === 'number' && Number.isInteger(length) && length >= 0 ? length : null)

/** @param {unknown} bound zod は整数に安全な整数の範囲を必ず付けるので、それは「制限なし」として読む */
const boundOf = (bound) => (typeof bound === 'number' && Math.abs(bound) !== Number.MAX_SAFE_INTEGER ? bound : null)

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
