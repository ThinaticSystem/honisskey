/**
 * レンダラーごとの語彙。コアの属性（どのアプリにも要るもの）では言えない、1 つのレンダラーだけの、見せ方の手がかりを、宣言に添える仕組み。
 * NOTE: 名前（vocabulary・keyword）は仮。JSON Schema の「vocabulary = 鍵の集まり」にならった。変えるときは、この 2 つの関数の名前と、core/index.js の出し直しを変える
 * - 語彙を宣言するのは、レンダラー（部品の集まり）の側。作者は、語彙が返した印（ただの object。鍵は x-<語彙の名前>-<鍵>）を、スキーマのメタデータか、present の options に、展開して書く
 * - コアが知るのは、語彙の名前と id、鍵ごとの「書ける場所」と「値の形」だけ。鍵の意味は、知らない。印は、確かめて、運ぶだけ（形・表現・要件の木の extensions）。
 *   できる・できない、断り、変えるものには、使わない
 * - 歯止め: 値は、閉じた形（選択肢・真偽・両端を留めた pattern の文字・それらの対応）だけ。自由な文字や数は、鍵にできない（文言・寸法・色を運ばせない）。
 *   見た目や ARIA を書く名前（class・style・role・aria… など）は、鍵にできない
 * - 印を作る所（vocabulary が返す関数）と、印を読む所（extensionsOf）は、作者が印を書く場所に寄らない。印を、宣言とは別のファイルで付ける書き方に変えても、
 *   同じ印を、同じ関数で読める（変わるのは、印を渡す所だけ）
 * - 語彙の表は、束（読み込んだモジュールの集まり）に 1 つ。同じ名前の語彙は、1 つの版（id）だけを宣言できる。形を読む関数（shapeOf）は、その束で宣言された語彙の鍵だけを、読む。
 *   別の束で組み立てられた定義が、この束の知らない語彙（か、別の版）を使っているときは、登録を受けた所（host.js）が、その印を外してから、アダプターへ渡す（withoutForeignMarks）
 */
import { assertSchema, jsonSchemaOf } from './standard.js'

/**
 * @typedef {import('./standard.js').Schema} Schema
 * @typedef {'text' | 'integer' | 'number' | 'boolean' | 'choice' | 'object' | 'list' | 'state' | 'operation'} Site
 *   鍵を書ける場所。スキーマのノードの種類（形の kind のうち、書けるもの。null を許す項目は、内側の種類）と、原子の種類（present する状態・操作）
 * @typedef {{ readonly type: 'keyword', readonly sites: readonly Site[], readonly schema: Schema }} Keyword
 * @typedef {Readonly<Record<string, Readonly<Record<string, unknown>>>>} Extensions
 *   読んだ印。語彙の名前 → 鍵 → 値。コアは、中身を読まない
 * @typedef {Readonly<Record<string, string>>} VocabularyIds 語彙の名前 → id
 * @typedef {{ readonly [mark: `x-${string}`]: unknown }} Marks 印の集まり。語彙が返した印を、展開したもの
 */

/**
 * @template TSchema
 * @typedef {import('./standard.js').OutputOf<TSchema>} OutputOf
 */

/** 鍵にできない名前。作者が、CSS・ARIA・部品の名前を、語彙ごしに書く道にしない */
const FORBIDDEN_WORDS = /^(class|style|css|html|role|aria.*|tag|part|element|component)$/i
const NAME = /^[a-z][a-z0-9]*$/
const WORD = /^[a-z][a-zA-Z0-9]*$/
const SITES = Object.freeze(['text', 'integer', 'number', 'boolean', 'choice', 'object', 'list', 'state', 'operation'])
/**
 * コアの独自キーの頭（x-key・x-labels・x-order・x-multiline・x-rich-text・x-entity…・x-itemprop・x-value-text・x-short-value-text・x-tone・x-current・x-unit-text）。語彙の名前にできない。
 * コアの独自キーを足したら、ここにも足す（shape.test.js が、漏れを見つける）
 */
const RESERVED_NAMES = Object.freeze(['key', 'labels', 'order', 'multiline', 'rich', 'entity', 'itemprop', 'value', 'short', 'tone', 'current', 'unit'])

/** @type {Map<string, { id: string, keywords: Readonly<Record<string, Keyword>> }>} この束で宣言された語彙。名前から、宣言へ */
const declared = new Map()

/**
 * 語彙の鍵を 1 つ宣言する。
 * @template {Schema} TSchema
 * @param {readonly Site[]} sites 書ける場所。1 つでも配列
 * @param {TSchema} schema 値の形。閉じた形（選択肢・真偽・両端を留めた pattern の文字・それらの対応）だけ
 * @returns {{ readonly type: 'keyword', readonly sites: readonly Site[], readonly schema: TSchema }}
 */
export const keyword = (sites, schema) => Object.freeze({ type: 'keyword', sites: Object.freeze([...sites]), schema })

/**
 * 語彙を宣言する。同じ名前を、同じ id で、もう 1 度宣言してもよい（同じモジュールが、2 回読み込まれたとき）。
 * @template {Readonly<Record<string, Keyword>>} TKeywords
 * @param {string} name 語彙の名前。鍵の頭（x-<name>-）になる。小文字で始まる、小文字と数字
 * @param {{ id: string, keywords: TKeywords }} declaration id は、語彙と版を見分ける URI
 * @returns {{ readonly [TWord in keyof TKeywords]: (value: OutputOf<TKeywords[TWord]['schema']>) => Marks }}
 *   鍵ごとの、印を作る関数。返った印を、スキーマのメタデータか、present の options に、展開して書く
 * @throws 名前・鍵・書ける場所・値の形が、決まりに合わないとき。同じ名前が、別の id で、もう宣言されているとき。印を作る関数は、値が、鍵の値の形に合わないとき
 */
export function vocabulary(name, { id, keywords }) {
  if (!NAME.test(name) || RESERVED_NAMES.includes(name)) throw new Error(`vocabulary の名前 ${name} は使えません（小文字で始まる、小文字と数字。コアの独自キーの頭 ${RESERVED_NAMES.join('・')} は使えません）`)
  if (typeof id !== 'string' || !URL.canParse(id)) throw new Error(`vocabulary ${name} の id は、語彙と版を見分ける URI にします`)
  const known = declared.get(name)
  if (known !== undefined && known.id !== id) throw new Error(`vocabulary ${name} は、別の id（${known.id}）で、もう宣言されています（渡されたのは ${id}）。同じ名前の語彙は、1 つの版だけを読み込めます`)
  for (const [word, found] of Object.entries(keywords)) {
    const at = `vocabulary ${name} の鍵 ${word}`
    if (!WORD.test(word) || FORBIDDEN_WORDS.test(word)) throw new Error(`${at} は使えません（英字で始まる英数字。見た目の指定・部品の名前・ARIA を書く鍵は、語彙にできません）`)
    const strangers = found.sites.filter((site) => !SITES.includes(site))
    if (found.sites.length === 0 || strangers.length > 0) throw new Error(`${at} の書ける場所は、${SITES.join(' / ')} から選びます${strangers.length > 0 ? `（知らない場所: ${strangers.join('、')}）` : ''}`)
    assertSchema(`${at} の値の形`, found.schema)
    assertClosed(at, jsonSchemaOf(`${at} の値の形`, found.schema, 'input'))
  }
  declared.set(name, { id, keywords })
  const marks = Object.fromEntries(Object.keys(keywords).map((word) => [word, (/** @type {unknown} */ value) => {
    assertValue(`${name}.${word}(…)`, keywords[word], value)
    return Object.freeze({ [`x-${name}-${word}`]: value })
  }]))
  return /** @type {never} */ (Object.freeze(marks))
}

/**
 * 値の形が、閉じていることを確かめる。閉じた形 = 選択肢（enum・const）、真偽、両端を留めた pattern の文字、それらを値に持つ対応（additionalProperties）と、候補の並び（anyOf）。
 * 自由な文字・数・配列・項目の決まった object は、書けない。
 * NOTE: 止められないもの: 何にでも合う pattern（^.*$）と、部品の名前を選択肢にした鍵。語彙を足すときの確かめで守る（VOCABULARY.md）
 * @param {string} at
 * @param {unknown} json 値の形の JSON Schema
 */
function assertClosed(at, json) {
  const node = /** @type {Record<string, unknown>} */ (json)
  const closed = typeof json === 'object' && json !== null && (
    Object.hasOwn(node, 'const') || Array.isArray(node.enum) || node.type === 'boolean'
    || (node.type === 'string' && typeof node.pattern === 'string' && node.pattern.startsWith('^') && node.pattern.endsWith('$'))
    || (Array.isArray(node.anyOf) && node.anyOf.every((inner) => { assertClosed(at, inner); return true }))
    || (node.type === 'object' && node.properties === undefined && typeof node.additionalProperties === 'object' && (assertClosed(at, node.additionalProperties), true))
  )
  if (!closed) throw new Error(`${at} の値の形は、閉じた形（選択肢・真偽・両端を ^ と $ で留めた pattern の文字・それらの対応）にします（渡された形: ${JSON.stringify(json)}）`)
}

/**
 * @param {string} at
 * @param {Keyword} found
 * @param {unknown} value
 * @throws 値が、鍵の値の形に合わないとき
 */
function assertValue(at, found, value) {
  const result = found.schema['~standard'].validate(value)
  if (result instanceof Promise) throw new Error(`${at}: 値の形の検証は、同期にします`)
  if (result.issues !== undefined) throw new Error(`${at} の値 ${JSON.stringify(value) ?? String(value)} は、鍵の値の形に合いません: ${result.issues.map((issue) => issue.message).join('、')}`)
}

/** @returns {VocabularyIds} この束で宣言された語彙の、名前 → id。定義に添えて、読む側へ渡す */
export const declaredVocabularies = () => Object.fromEntries([...declared].map(([name, { id }]) => [name, id]))

/** @param {string} key @returns {boolean} この束で宣言された語彙の頭（x-<語彙の名前>-）を持つ鍵か。鍵が、その語彙に在るかは、extensionsOf が確かめる */
export const isVocabularyKey = (key) => [...declared.keys()].some((name) => key.startsWith(`x-${name}-`))

/** @returns {string} この束で宣言された語彙の、鍵の頭（例外の文言に出す）。無ければ「無し」 */
export const vocabularyPrefixes = () => [...declared.keys()].map((name) => `x-${name}-`).join(' / ') || '無し'

/**
 * 印の集まり（JSON Schema のノードか、present の options の、x- で始まる鍵）から、この束で宣言された語彙の印を読む。ほかの鍵は、見ない（知らない鍵を断るのは、呼ぶ側）。
 * 印を読む、ただ 1 つの所（作者が、印を、どこに書いたかに寄らない）。
 * @param {Readonly<Record<string, unknown>>} marks
 * @param {Site | null} site 印が付いた場所。null は、語彙を書けない場所
 * @param {string} at 例外の文言に出す位置
 * @returns {{ extensions?: Extensions }} 1 つも無ければ、鍵ごと無い
 * @throws 語彙に無い鍵、書けない場所、値の形に合わない値
 */
export function extensionsOf(marks, site, at) {
  /** @type {Record<string, Record<string, unknown>>} */
  const found = {}
  for (const [name, { keywords }] of declared) {
    const head = `x-${name}-`
    for (const key of Object.keys(marks).filter((candidate) => candidate.startsWith(head))) {
      const word = key.slice(head.length)
      if (!Object.hasOwn(keywords, word)) throw new Error(`${at} の ${key} は、vocabulary ${name} に無い鍵です（在る鍵は ${Object.keys(keywords).join(' / ')}）`)
      if (site === null || !keywords[word].sites.includes(site)) throw new Error(`${at} の ${key} は、ここ（${site ?? '語彙を書けない場所'}）には書けません（書けるのは ${keywords[word].sites.join(' / ')}）`)
      assertValue(`${at} の ${key}`, keywords[word], marks[key])
      found[name] = { ...found[name], [word]: marks[key] }
    }
  }
  return Object.keys(found).length === 0 ? {} : { extensions: found }
}

/**
 * 定義が使っている語彙のうち、この束が読めないもの（宣言していないか、版が違う）の、鍵の頭。
 * @param {VocabularyIds | undefined} vocabularies 定義の vocabularies
 * @returns {string[]} 無ければ、空
 */
export const foreignPrefixes = (vocabularies = {}) => Object.entries(vocabularies).filter(([name, id]) => declared.get(name)?.id !== id).map(([name]) => `x-${name}-`)

/**
 * 値（表現の中の JSON Schema など）から、その頭を持つ鍵を、深さを問わず外した写し。語彙を知らない読み手は、印を無視する（意味も挙動も、変わらない）。
 * @template TValue
 * @param {TValue} value JSON にできる値（object は、記号の鍵を持っていてもよい。そのまま残す）
 * @param {readonly string[]} prefixes 外す鍵の頭
 * @returns {TValue} 外す鍵が無い所は、元の値と共有する
 */
export function withoutForeignMarks(value, prefixes) {
  if (Array.isArray(value)) {
    const items = value.map((item) => withoutForeignMarks(item, prefixes))
    return items.some((item, index) => item !== value[index]) ? /** @type {never} */ (items) : value
  }
  if (typeof value !== 'object' || value === null) return value
  const record = /** @type {Record<string, unknown>} */ (value)
  let changed = false
  /** @type {Record<string, unknown>} */
  const kept = {}
  for (const [key, inner] of Object.entries(record)) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      changed = true
      continue
    }
    kept[key] = withoutForeignMarks(inner, prefixes)
    if (kept[key] !== inner) changed = true
  }
  if (!changed) return value
  // 記号の鍵（表現の、先に済ませる操作など）は、そのまま写す
  for (const symbol of Object.getOwnPropertySymbols(record)) Reflect.set(kept, symbol, Reflect.get(record, symbol))
  return /** @type {never} */ (kept)
}
