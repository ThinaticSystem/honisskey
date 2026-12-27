/**
 * 外から読む状態の、読んだ値の覚え（セッションごと）の、入れ物と、その上の純粋な計算。
 * 覚えの鍵（状態の名前と引数）、ページのつなぎ方（続きを、どこに足すか。届く順が前後しても、同じ並びになる）、外から届いた項目の足し方を持つ。
 * 読む関数を呼ぶこと、断り、通知、外から届く変化を受ける口の始め方と止め方は、app.js が持つ。ここは、宣言もスキーマも知らない。
 */

/**
 * @typedef {'idle' | 'loading' | 'loaded' | 'refused'} Phase
 *   相。まだ読んでいない・読んでいる途中・読めた・断られた。読んでいる途中は、前に読めた値を持ったままのことがある
 * @typedef {'before' | 'after'} Toward 続きの向き。before は、先頭の手前。after は、末尾の先
 * @typedef {{ before: string | null, after: string | null }} Page
 *   読むページ。after が値なら「この項目の次から」、before が値なら「この項目の手前」、両方 null なら「初め」
 */

/**
 * @template TEntry 状態の宣言（app.js の StateEntry）
 * @template TError 断り（app.js の ElementError）
 * @typedef {object} Remembered 状態と引数1組の覚え
 * @property {TEntry} entry
 * @property {string} key 覚えの鍵
 * @property {Record<string, unknown>} ids 検証を済ませた引数（ものを指す入力は、見分ける値のまま）
 * @property {Record<string, unknown>} input 読む関数に渡した引数（ものを指す入力は、解決した実体）
 * @property {boolean} admitted 読む前の確かめ（読める条件、指したものの条件）を、1度でも通ったか。通るまでは、外から届く変化を受けない
 * @property {Phase} settled 直近に、初めから読んだ結果（読んでいる途中は、数えない）。idle・loaded・refused のどれか
 * @property {number} reading 読んでいる途中の数
 * @property {unknown} value 読んだ値（作者の元の値）。続きのある一覧は、読んだページをつないだ並び。まだ無ければ undefined
 * @property {TError | null} error 断られたときの断り
 * @property {{ before: boolean, after: boolean }} more 向きごとの、続きがあるか（宣言していない向きは、読まない）
 * @property {number} arrived 初めから読んだあとに、外から届いて、先頭の手前に足した項目の数
 * @property {number} revision 値か相が変わった回数
 * @property {string} stamp 読んだときの、古さの印（app.js が、操作の結果のたびに進める数から作る）
 * @property {boolean} stale 外から「古くなった」と知らされたか
 * @property {boolean} pushed 読んでいる途中に、外から新しい値が届いたか（届いた値を、遅れて着いた応答で上書きしないために持つ）
 * @property {unknown[]} early 初めから読んでいる途中に、外から届いた項目（応答が着いたら、先頭の手前に足す）
 * @property {number} generation 忘れた回数。読んでいる途中に忘れた覚えへ、遅れて着いた応答を書かないために持つ
 */

/**
 * @template TEntry
 * @template TError
 * @typedef {{ entries: Map<string, Remembered<TEntry, TError>>, watchers: number, left: boolean }} Memory
 *   1つのセッションの覚え。watchers は、そのセッションが、変更の通知を受けている数（1 以上のあいだ、見ているセッション）。left は、1度でも、見るのをやめたか（また見始めるときに、覚えを古いと見なす）
 */

/**
 * @template TEntry
 * @template TError
 * @returns {Memory<TEntry, TError>}
 */
export const createMemory = () => ({ entries: new Map(), watchers: 0, left: false })

/**
 * @param {string} stateName
 * @param {unknown} ids 検証を済ませた引数
 * @returns {string} 覚えの鍵。項目の順に依らない
 */
export const memoryKey = (stateName, ids) => `${stateName} ${canonical(ids)}`

/** @param {unknown} value JSON にできる値 @returns {string} 項目を名前の順に並べた JSON */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null'
  const record = /** @type {Record<string, unknown>} */ (value)
  return `{${Object.keys(record).toSorted().filter((key) => record[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}

/**
 * @template TEntry
 * @template TError
 * @param {TEntry} entry
 * @param {string} key
 * @param {Record<string, unknown>} ids
 * @param {string} stamp
 * @returns {Remembered<TEntry, TError>} まだ読んでいない覚え
 */
export const fresh = (entry, key, ids, stamp) => ({
  entry, key, ids, input: ids, admitted: false, settled: 'idle', reading: 0, value: undefined, error: null, more: { before: true, after: true }, arrived: 0, revision: 0, stamp,
  stale: false, pushed: false, early: [], generation: 0,
})

/**
 * @param {{ settled: Phase, reading: number }} remembered
 * @returns {Phase} いまの相。読んでいる途中が1つでもあれば loading
 */
export const phaseOf = (remembered) => (remembered.reading > 0 ? 'loading' : remembered.settled)

/** @param {unknown} item @param {string} keyName @returns {unknown} 項目を見分ける値 */
const idOf = (item, keyName) => (typeof item === 'object' && item !== null ? /** @type {Record<string, unknown>} */ (item)[keyName] : undefined)

/**
 * 読んだページを、覚えている並びにつなぐ。
 * 覚えている並びの中に、基準の項目（そのページを読むときに渡した、見分ける値）があれば、ページを、その隣に置く（after は次、before は手前）。
 * ページは、基準の項目の隣から続く、切れ目の無い範囲なので、その範囲では、ページの並びを正しいものとして使う。
 * 覚えていた項目のうち、ページに無いものは、基準の項目から見て、ページより遠い側に残す
 * （読んでいる途中や、読む前に、外から届いて先頭に足された項目は、ページより新しい側に残る。ページにも入っていれば、重ねない）。
 * 基準の項目が無い（覚えが無い、覚えていない所から読んだ）ときは、そのページだけの並びにする。
 * @param {readonly unknown[] | undefined} items 覚えている並び。無ければ undefined
 * @param {readonly unknown[]} page 読んだページ（一覧と同じ向きの順）
 * @param {Page} cursor そのページを読むときに渡したページ
 * @param {string} keyName 項目を見分ける項目の名前
 * @returns {unknown[]}
 */
export function joined(items, page, cursor, keyName) {
  const toward = cursor.after !== null ? 'after' : cursor.before !== null ? 'before' : null
  if (toward === null || items === undefined) return [...page]
  const at = items.findIndex((item) => idOf(item, keyName) === cursor[toward])
  if (at === -1) return [...page]
  const read = new Set(page.map((item) => idOf(item, keyName)))
  /** @param {readonly unknown[]} kept @returns {unknown[]} 覚えていた項目のうち、ページに無いもの */
  const rest = (kept) => kept.filter((item) => !read.has(idOf(item, keyName)))
  return toward === 'after'
    ? [...items.slice(0, at + 1), ...page, ...rest(items.slice(at + 1))]
    : [...rest(items.slice(0, at)), ...page, ...items.slice(at)]
}

/**
 * 外から届いた項目を、先頭の手前に足す。すでにある項目は、足さない。
 * @param {readonly unknown[]} items 覚えている並び
 * @param {readonly unknown[]} arrived 届いた項目（一覧と同じ向きの順）
 * @param {string} keyName
 * @returns {{ items: unknown[], added: number }} added は、足した数
 */
export function withArrived(items, arrived, keyName) {
  const known = new Set(items.map((item) => idOf(item, keyName)))
  /** @type {unknown[]} */
  const added = []
  for (const item of arrived) {
    const id = idOf(item, keyName)
    if (known.has(id)) continue
    known.add(id)
    added.push(item)
  }
  return { items: [...added, ...items], added: added.length }
}

/**
 * @param {readonly unknown[]} items 覚えている並び
 * @param {string} keyName
 * @returns {Page} 続きを読むときに渡す値。before は先頭の項目、after は末尾の項目の、見分ける値。空の並びは、どちらも null
 */
export function edgesOf(items, keyName) {
  /** @param {unknown} item @returns {string | null} */
  const edge = (item) => {
    const id = idOf(item, keyName)
    return typeof id === 'string' ? id : null
  }
  return items.length === 0 ? { before: null, after: null } : { before: edge(items[0]), after: edge(items.at(-1)) }
}
