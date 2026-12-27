/**
 * dom アダプターの「選ぶ」部分。スタイル（どの要件に、どの部品を選ぶかの対応の宣言）と、要件から部品を1つ選ぶ関数。
 * スタイルは、レンダラー（dom アダプター）の側のオプション。app の宣言は、部品もスタイルも知らない。
 *
 * 対応の宣言に書くのは、変数だけ（要件の種類、条件、部品の宣言）。名前を文字列では書かない。
 * 書き方は2通りあり、どちらも同じ対応の並び（Rule の配列）になる。
 * - 並び: on(種類, 条件, 部品) を、先に見てほしい順に並べる
 * - 表: table`…` に、行を要件の種類、列を条件、マスを部品として書く。読み方は、関係の表（core/table.js）と同じ
 *
 * 部品は、カスタム要素。宣言（part）に書くのは、要素の名前と、クラスを返す関数だけで、部品の作り方（part の宣言、素のカスタム要素、自分で書いた Lit の要素）は、ここも、レンダラーも知らない。
 * 部品の要素とレンダラーのあいだの約束は dom.contract.js（文書は PART-CONTRACT.md）。Lit で短く書く形（render を持つ宣言）は、その約束の上に dom.lit.js が作る。
 *
 * NOTE: ここの公開の名前（style・base・choose・css・part・tag・element・on・table・SUBMITTED・TOGGLED・always・trueOrFalse・line・emphasized・fulfilled・awaited・
 * inThing・recent・named と、種類の変数）は、すべて仮。スタイルの宣言が使う名前は、このファイルから出すものだけなので、変えるのはここだけで済む
 * （base・choose・css の3つの鍵を読むのは style だけ）
 */
import { readTable } from '../core/table.js'
import { KINDS, field, form, item, run, zone } from './dom.requirement.js'

export { surface, zone, state, list, item, thing, value, form, field, run, result, failure } from './dom.requirement.js'
export { ANSWERED, SUBMITTED, TOGGLED } from './dom.contract.js'

/**
 * @typedef {import('./dom.requirement.js').Requirement} Requirement
 * @typedef {import('./dom.requirement.js').RequirementType} RequirementType
 */

/**
 * @template {RequirementType} TType
 * @typedef {import('./dom.requirement.js').Kind<TType>} Kind
 */

/**
 * @template {RequirementType} TType
 * @typedef {import('./dom.requirement.js').RequirementOf<TType>} RequirementOf
 */

/**
 * @typedef {() => CustomElementConstructor | Promise<CustomElementConstructor>} ElementSource
 *   カスタム要素のクラスを返す関数。mount のとき、tag の名前の要素がまだ定義されていなければ、1度だけ呼ばれる。
 *   クラスをじかに渡さないのは、Node で宣言を読み込んでも落ちないようにするため（HTMLElement は、ブラウザーにしか無い）。Promise を返せば、遅れて読み込める
 */

/**
 * @template {RequirementType} TType
 * @typedef {object} Part 部品の宣言。どの種類の要件を、どのカスタム要素で描くか。要素の中身と作り方は、持たない
 * @property {'part'} type
 * @property {Kind<TType>} kind どの種類の要件を描く部品か
 * @property {string} tag カスタム要素の名前。逃げ道の CSS は、この名前で部品を指せる
 * @property {boolean} shadow 部品の要素が、自分の影の木（shadow DOM）の中に描くか。真なら、css は面に入れない（部品が、自分の影の木に入れる）
 * @property {string} css 影の木を持たない部品の CSS。面の影の木に入り、面の中のどこにでも効く
 * @property {ElementSource} element
 */

/**
 * @typedef {object} Existing 既にあるカスタム要素を、部品として書く宣言。要素は、部品の約束（dom.contract.js）を守る
 * @property {string} tag
 * @property {ElementSource} element
 * @property {boolean} [shadow]
 * @property {string} [css]
 */

/**
 * @template {RequirementType} TType
 * @typedef {import('./dom.lit.js').Declared<TType>} LitDeclared Lit で短く書く宣言（render を持つ）。約束どおりの要素は、dom.lit.js が作る
 */

/**
 * @template {Requirement} TRequirement 条件が読める要件。広いほど、多くの種類に書ける
 * @typedef {object} Condition 条件。要件の事実だけを読む
 * @property {'condition'} type
 * @property {readonly Kind<RequirementType>[] | null} kinds この条件を書ける種類。null なら、どの種類にも書ける
 * @property {(requirement: TRequirement) => boolean} test
 */

/**
 * @typedef {{ readonly type: 'part', readonly kind: Kind<RequirementType>, readonly tag: string, readonly shadow: boolean,
 *   readonly css: string, readonly element: ElementSource }} AnyPart
 *   種類を問わない部品の宣言
 * @typedef {{ readonly type: 'condition', readonly kinds: readonly Kind<RequirementType>[] | null, readonly test: (requirement: never) => boolean }} AnyCondition
 * @typedef {{ readonly type: 'rule', readonly kind: Kind<RequirementType>, readonly condition: AnyCondition, readonly part: AnyPart }} Rule
 *   対応の1つ。kind の要件が condition を満たすとき、part を選ぶ
 * @typedef {{ readonly type: 'style', readonly base: Style | null, readonly rules: readonly Rule[], readonly css: string, readonly keepsCourses: boolean }} Style
 */

/**
 * 部品を宣言する。書き方は2通りで、どちらも同じ宣言（Part）になる。
 * - 既にあるカスタム要素: { tag, element }。element は、クラスを返す関数。作り方は問わない
 * - Lit で短く書く: { tag, render }。約束どおりの要素を、mount のときに dom.lit.js が作る（lit を読み込むのは、そのとき）
 * @template {RequirementType} TType
 * @param {Kind<TType>} kind
 * @param {Existing | LitDeclared<TType>} declared
 * @returns {Part<TType>}
 * @throws element も render も無いとき
 */
export function part(kind, declared) {
  const { tag, shadow = false, css = '' } = declared
  if ('element' in declared) return Object.freeze({ type: 'part', kind, tag, shadow, css, element: declared.element })
  if (typeof declared.render !== 'function') throw new Error(`${tag}: 部品の宣言には、element（カスタム要素のクラスを返す関数）か、render（Lit で書く形）を書きます`)
  const element = () => import('./dom.lit.js').then(({ elementOf }) => elementOf(/** @type {import('./dom.lit.js').AnyDeclared} */ (declared)))
  return Object.freeze({ type: 'part', kind, tag, shadow, css, element })
}

/**
 * 決まった種類の要件に書ける条件を作る。スタイルを書く人が、要件の事実から、自分の条件を作るのにも使う（下の、名前の付いた条件は、よく使うもの）。
 * @template {RequirementType} TType
 * @param {readonly Kind<TType>[]} kinds
 * @param {(requirement: RequirementOf<TType>) => boolean} test
 * @returns {Condition<RequirementOf<TType>>}
 */
export function condition(kinds, test) {
  return Object.freeze({ type: 'condition', kinds, test })
}

/**
 * どの要件でも
 * @type {Condition<Requirement>}
 */
export const always = Object.freeze({ type: 'condition', kinds: null, test: () => true })
/** 真偽を受ける入力 */
export const trueOrFalse = condition([field], (requirement) => requirement.control.form === 'boolean')
/** 一行の文字で受ける入力（ファイルでも渡せる入力は、含めない）。NOTE: 名前は、入力のしかた（Control）の form の値 'line' から */
export const line = condition([field], (requirement) => requirement.control.form === 'line' && requirement.fileKey === null)
/** 強調する（区画、主な操作のフォーム、その実行）。NOTE: 状態で変わる事実。変わると、部品が入れ替わる */
export const emphasized = condition([zone, form, run], (requirement) => requirement.emphasized)
/** 役目を果たし終えた区画。NOTE: 状態で変わる事実 */
export const fulfilled = condition([zone], (requirement) => requirement.fulfilled)
/** 待たれている区画。NOTE: 状態で変わる事実 */
export const awaited = condition([zone], (requirement) => requirement.awaited)
/** ものの所にある（ものの操作のフォーム、その入力、その実行） */
export const inThing = condition([form, field, run], (requirement) => requirement.place === 'thing')
/** 直前の操作の結果である項目。NOTE: 状態で変わる事実 */
export const recent = condition([item], (requirement) => requirement.current)

/**
 * 原子（present した状態か操作）を、名前で指す条件。
 * NOTE: アンチパターンの入口。名前を文字列で書くことになり、app の側で名前が変わると、誤りにならずに外れる（dom.style.fixture.js の pinnedStale が、その実演）
 * @param {string} atom 原子の名前
 * @returns {Condition<Requirement>}
 */
export const named = (atom) => Object.freeze({ type: 'condition', kinds: null, test: (requirement) => requirement.atom === atom })

/**
 * 対応を1つ書く（並びの書き方）。
 * @template {RequirementType} TType
 * @param {Kind<TType>} kind
 * @param {Condition<RequirementOf<NoInfer<TType>>>} when
 * @param {Part<NoInfer<TType>>} chosen
 * @returns {Rule}
 */
export const on = (kind, when, chosen) => Object.freeze({ type: 'rule', kind, condition: when, part: chosen })

/**
 * 対応を表で書く（表の書き方）。行が要件の種類、列が条件、マスが部品。同じ行では、左の列から先に見る。
 * @param {TemplateStringsArray} strings
 * @param {...(Kind<RequirementType> | AnyCondition | AnyPart)} values
 * @returns {Rule[]} 行の順、同じ行の中では列の順
 * @throws 表の形が崩れているとき、行・列・マスに、置けないものを書いたとき
 */
export function table(strings, ...values) {
  const where = 'スタイルの対応の表'
  const read = readTable(strings.raw, where)
  const columns = read.columns.map((slot, index) => {
    const written = values[slot.value]
    if (written.type !== 'condition') throw new Error(`${where} の ${slot.line}行目の${index + 1}列目: 列には、条件を書きます`)
    return written
  })
  const rows = read.rows.map((slot) => {
    const written = values[slot.value]
    if (written.type !== 'kind') throw new Error(`${where} の ${slot.line}行目: 行の名前には、要件の種類を書きます`)
    return written
  })
  return rows.flatMap((kind, row) => columns.flatMap((when, column) => {
    const marks = read.marks.filter((mark) => mark.row === row && mark.column === column)
    if (marks.length > 1) throw new Error(`${where} の ${marks[1].line}行目の${column + 1}列目: 1つのマスに選べる部品は、1つです`)
    return marks.map((mark) => {
      const written = values[mark.value]
      if (written.type !== 'part') throw new Error(`${where} の ${mark.line}行目の${column + 1}列目: マスには、部品を書きます`)
      return ruleOf({ type: 'rule', kind, condition: when, part: written }, `${where} の ${mark.line}行目の${column + 1}列目`)
    })
  }))
}

/**
 * 対応が、型のとおりに組まれているかを確かめる。型検査を通らない書き方（表、型を見ない呼び出し元）のための、読み込み時の検査。
 * @param {Rule} rule
 * @param {string} where 例外の文言の先頭に出す位置
 * @returns {Rule}
 * @throws 種類・条件・部品でないものが置かれているとき、条件や部品が、その種類のものでないとき
 */
function ruleOf(rule, where) {
  const { kind, condition: when, part: chosen } = rule
  if (!KINDS.some((known) => known === kind)) throw new Error(`${where}: 要件の種類ではありません`)
  if (when?.type !== 'condition') throw new Error(`${where}: 条件ではありません`)
  if (chosen?.type !== 'part') throw new Error(`${where}: 部品ではありません`)
  if (when.kinds !== null && !when.kinds.includes(kind)) throw new Error(`${where}: この条件は、${kind.name} の要件には書けません`)
  if (chosen.kind !== kind) throw new Error(`${where}: ${chosen.tag} は ${chosen.kind.name} の部品で、${kind.name} の要件には選べません`)
  return Object.freeze({ type: 'rule', kind, condition: when, part: chosen })
}

/**
 * スタイルを宣言する。
 * @param {object} declared
 * @param {Style | null} [declared.base] 元にするスタイル。ここで選ばれなかった要件は、元のスタイルが選ぶ
 * @param {readonly Rule[]} declared.choose 対応の並び。上から見て、最初に合ったものを選ぶ
 * @param {string} [declared.css] 逃げ道の CSS。面の影の木に、元のスタイルの CSS と部品の CSS の後に入る
 * @param {boolean} [declared.keepsCourses] 行の操作の成り行きを、ものの外の窓で出すスタイルか。そうなら、ものが一覧から消えても、面が成り行きを描き続ける。
 *   既定のスタイルは、ものの中に出すので、ものと一緒に消える。元にするスタイルから引き継ぐ
 * @returns {Style}
 * @throws 対応が正しく組まれていないとき。元にするスタイルが無いのに、どの条件にも合わない要件が残りうるとき
 */
export function style({ base = null, choose, css = '', keepsCourses = false }) {
  const rules = choose.map((rule, index) => ruleOf(rule, `スタイルの対応の ${index + 1}番目`))
  if (base === null) {
    const uncovered = KINDS.filter((kind) => !rules.some((rule) => rule.kind === kind && rule.condition === always))
    if (uncovered.length > 0) throw new Error(`元にするスタイルの無いスタイルは、どの種類にも、always の対応を持ちます（無いのは ${uncovered.map((kind) => kind.name).join('・')}）`)
  }
  return Object.freeze({ type: 'style', base, rules: Object.freeze(rules), css, keepsCourses: keepsCourses || (base?.keepsCourses ?? false) })
}

/**
 * 要件に、部品を1つ選ぶ。スタイルの対応を上から見て、最初に合ったものを選び、無ければ、元にするスタイルで同じように探す。
 * @param {Style} from
 * @param {Requirement} requirement
 * @returns {AnyPart}
 */
export function partFor(from, requirement) {
  for (let current = /** @type {Style | null} */ (from); current !== null; current = current.base) {
    const found = current.rules.find((rule) => rule.kind.name === requirement.type
      && /** @type {(requirement: Requirement) => boolean} */ (rule.condition.test)(requirement))
    if (found !== undefined) return found.part
  }
  // 元にするスタイルの無いスタイルは、どの種類にも always の対応を持つ（style が確かめている）ので、ここへは来ない
  throw new Error(`${requirement.type} の要件に選べる部品がありません`)
}

/**
 * @param {Style} from
 * @returns {Style[]} 元にするスタイルをたどった並び。いちばん元が先
 */
const chainOf = (from) => (from.base === null ? [from] : [...chainOf(from.base), from])

/**
 * @param {Style} from
 * @returns {AnyPart[]} スタイルと、その元のスタイルが選びうる部品。重なりは無い
 */
export const partsOf = (from) => [...new Set(chainOf(from).flatMap((current) => current.rules.map((rule) => rule.part)))]

/**
 * 面の影の木に入れる CSS を作る。
 * 影の木を持たない部品の要素は、箱を作らない（中身が、親の配置にじかに加わる）ようにしておく。部品の CSS は、これを上書きできる。
 * 順は、いちばん元のスタイルから。同じスタイルの中では、部品の CSS、スタイルの CSS（逃げ道）の順。
 * @param {Style} from
 * @param {string | null} replaced スタイルの CSS（逃げ道）を、まとめて差し替える CSS。差し替えなければ null
 * @returns {string}
 */
export function sheetOf(from, replaced) {
  const light = partsOf(from).filter((declared) => !declared.shadow)
  const boxless = light.length === 0 ? '' : `${light.map((declared) => declared.tag).join(', ')} { display: contents; }`
  /** @type {Set<AnyPart>} */
  const seen = new Set()
  const sheets = chainOf(from).flatMap((current) => {
    const parts = current.rules.map((rule) => rule.part).filter((declared) => !declared.shadow && !seen.has(declared))
    for (const declared of parts) seen.add(declared)
    return [...new Set(parts)].map((declared) => declared.css).concat(replaced === null ? [current.css] : [])
  })
  return [boxless, ...sheets, replaced ?? ''].filter((sheet) => sheet !== '').join('\n')
}
