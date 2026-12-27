/**
 * dom アダプター。定義を present の順に列挙して、状態を区画に、操作をフォームに描く。
 * 呼び出し元の種類は person。配置とスタイルはここが決め、題材もスキーマライブラリも知らない。
 * 構造は describe() の JSON Schema を shapeOf で読んだ形からだけ知る（入力の項目は、入力全体の object を読んだ fields）。
 * 画面に出す文言は、present の name と、スキーマの表示名（title と選択肢の表示名）と、値だけ。
 * purpose は見える文章にせず、title とアクセシブルな説明にする。
 *
 * 定義が配置を持つとき（session.arrange() が区画の並びを返すとき）は、その並びのとおりに置く。
 * 区画は見出し付きの区切りに、状態に付くものは状態の見出しの行に、強調する主な操作は目立つボタンにする。
 * 役目を果たし終えた区画は、区画の名前で開閉でき、狭い幅では畳んだ状態から始める。名前を借りた区画は、借りた先の見出しが区画の見出しを兼ねる。
 * どれをどこへ、どの順で置くか、どれが役目を果たし終えたかは配置が決めていて、ここは写すだけ。部品の選択と余白の量は、ここが決める。
 * 配置を持たない定義は、present の順に並べる。
 *
 * 名前とスキーマと配置は状態で変わりうるので、変更の通知のたびに describe() と arrange() を取り直して描き直す。
 * 区画の順だけは、最初に描くときの配置の順で決めて覚え、同じ画面のあいだは入れ替えない（押した所が、押した後に動かないようにする）。
 * 区画の名前と、種類（開閉できるか）と、強調は、描き直すたびに、いまの配置のとおりにする。
 * 入力部品は、項目名・選択肢の値・一覧の項目の key を鍵に、区画は最初の原子の名前を鍵にして使い回すので、
 * 描き直して区画の種類が変わっても、入力途中の値とフォーカスは残る。
 * 畳んだ状態から始めるのは、最初に描くときと、幅が境をまたいだときだけで、利用者が開閉した状態は、描き直しでは変えない。
 *
 * 操作の結果は、ボタンのそばに描く。ただし、結果が一覧の項目で（コアの describe の操作の表現が、どの一覧かを返す）、その一覧がいま画面に描かれていて、
 * 同じ key の項目がいまその一覧にあるあいだは、結果も途中の経過も、ボタンのそばには重ねて描かない。ボタンのそばには、値を返さない操作と同じ、済んだ印だけを出し、
 * 一覧の中のその項目を、直前の結果として見分けられるようにする（aria-current と、それに合わせた行頭の線）。項目の中身の描き方は、変えない。
 *
 * 描く処理は、3つに分かれている。
 * - 要件を作る（dom.requirement.js）: describe・arrange・値・フォームの様子と、コアの答え（can・refusal・candidates）から、「何が要るか」の木を作る。HTML を知らない
 * - 選ぶ（dom.style.js）: 要件ごとに、スタイルの対応を上から見て、部品を1つ選ぶ
 * - 部品（dom.parts.js が既定の集まり）: 要件を受け取って描く Web Component
 * ここは、その組み立てと、面のカスタム要素（描き直し、区画の順と開閉の記憶、フォームの実行）を持つ。
 * スタイルは、このアダプターのオプション（style）。app の宣言は、部品もスタイルも知らない。
 *
 * 部品との約束は、カスタム要素の境界だけ（dom.contract.js）。ここは、選ばれた部品の要素を作り、要件を requirement に入れ、
 * 子の要素を draw で渡し、出来事を受け、描き終わり（updateComplete）を待つ。部品の作り方（part の宣言、素のカスタム要素、自分で書いた Lit の要素）も、部品の中の要素も、知らない。
 * lit は、ここでは読み込まない（Lit で書いた部品の要素は、dom.lit.js が作る）。
 *
 * Node で import しても落ちないよう、カスタム要素の定義は mount の中で行う。
 */
import { CONFIRMATION_REQUIRED, parseText, unwrap } from '../core/index.js'
import { IDLE, requirementsOf, rereadWhenAsked, zoneKey } from './dom.requirement.js'
import { ANSWERED, SUBMITTED, TOGGLED, partFor, partsOf, sheetOf } from './dom.style.js'
import { standard } from './dom.parts.js'

/**
 * @typedef {import('../core/app.js').Definition} Definition
 * @typedef {import('../core/app.js').Session} Session
 * @typedef {import('../core/arrangement.js').Zone} Zone
 * @typedef {import('../core/standard.js').Issue} Issue
 * @typedef {import('../core/shape.js').Shape} Shape
 * @typedef {import('./dom.requirement.js').FormState} FormState
 * @typedef {import('../core/app.js').View} View
 * @typedef {import('./dom.requirement.js').Requirement} Requirement
 * @typedef {import('./dom.requirement.js').FormRequirement} FormRequirement
 * @typedef {import('./dom.requirement.js').FieldRequirement} FieldRequirement
 * @typedef {import('./dom.style.js').Style} Style
 * @typedef {import('./dom.contract.js').Draw} Draw
 * @typedef {import('./dom.contract.js').PartElement} PartElement
 * @typedef {import('./dom.contract.js').Submitted} Submitted
 * @typedef {import('./dom.contract.js').Toggled} Toggled
 * @typedef {import('./dom.contract.js').Answered} Answered
 */

/**
 * @typedef {import('./dom.requirement.js').Begun} Begun
 * @typedef {{ session: Session, appName: string } & Begun} Following
 *   follow に渡すもの。session は、その操作を始めた側のセッション（実行は、このセッションでする。始めた側が読んだ覚えを、使うため）。appName は、定義の名前
 * @typedef {{ session: Session, appName: string } & import('./dom.requirement.js').Pointed} Pointing
 *   point に渡すもの。session は、指されたものを、もう読んである側のセッション（面は、自分からは、読まない）。appName は、定義の名前。entity と id は、指された「もの」
 * @typedef {{ name: 'dom', available: () => boolean, mount: (definition: Definition) => Promise<void>, follow: (following: Following) => Promise<void>,
 *   point: (pointing: Pointing) => Promise<void>, prepare: () => Promise<void> }} DomAdapter
 *   mount は、要素を container へ置くと解決する。
 *   prepare は、スタイルの部品と、面の要素を、先に定義しておく（部品の読み込みを、最初の mount・follow のときに、待たせないため。呼ばなくても、動く）。
 *   follow は、ほかの所（ホストのメニューなど）で始められた操作を、指したものだけを入力にして実行し、その成り行き（待ち・結果・失敗）だけを描く面を、container へ置く。
 *   面を置くと解決する（実行の終わりは、待たない）。その操作のフォームは、place が apart の要件になり、スタイルが選んだ部品が描く。
 *   point は、ほかの所（ホストが描く画面）で指された、1 つの「もの」の、操作の口だけを描く面を、container へ置く（そのものの要件 1 つだけの木。状態の区画は、描かない）。
 *   面を置くと解決する。面は、渡されたセッションの覚えを見るだけで、自分からは、状態を読まない（読んで、見続けるのは、組み立てる側）。そのものが見えていなければ、何も描かない
 * @typedef {{ session: Session, appName: string, sheet: string, style: Style, begun?: Begun, pointed?: import('./dom.requirement.js').Pointed, placed?: Placed }} Mounted
 *   mount と follow と point が決めて、面の要素を作るときに渡すもの。sheet は面の影の木に入れる CSS、style は、要件に部品を選ぶスタイル。
 *   begun は、follow のときだけ持つ、始められた操作。pointed は、point のときだけ持つ、指された「もの」。
 *   placed は、面の置かれる所と、面の名前と、ホストの置き場所の名前（組み立てる側が、オプションで渡したときだけ）
 * @typedef {{ place?: import('./dom.requirement.js').SurfacePlace, name?: string, site?: string }} Placed
 * @typedef {{ fulfilled: boolean, open: boolean }} Fold
 *   区画の開閉。fulfilled は、直近に描いたとき、役目を果たし終えた区画だったか。open は、中身を見せるか（役目を果たし終えていない区画は、いつも真）
 * @typedef {{ session: Session, appName: string, forms: Map<string, FormState>, zoneOrder: string[], left: Set<string>, keepsCourses: boolean,
 *   folds: Map<string, Fold>, narrow: boolean, requestUpdate: () => void, updateComplete: Promise<boolean>,
 *   inputs: Map<string, Readonly<Record<string, unknown>>>, shown: Map<string, number>, reading: Set<string>, begun: Begun | null,
 *   pointed: import('./dom.requirement.js').Pointed | null, placed: Placed,
 *   outdated: Map<string, { name: string, input: unknown }>, rereading: Set<string>,
 *   asked: Map<string, { input: Record<string, unknown>, form: HTMLFormElement }> }} Surface
 *   描く処理から見た、面のカスタム要素。zoneOrder は、区画の鍵（最初の原子の名前）を、最初に描いた順に並べたもの。
 *   folds は、区画の鍵から開閉へ。narrow は、表示領域が狭いか。
 *   inputs は、外から読む状態の名前から、いま見ている引数へ（まだ選んでいなければ、鍵ごと無い）。
 *   shown は、外から読む状態の名前から、先頭の手前に届いた項目のうち、もう出した数へ（届いた項目は、利用者が出すまで、溜める）。
 *   begun は、ほかの所で始められた操作（follow で置いた面だけ。mount で置いた面は null）。
 *   pointed は、ほかの所で指された「もの」（point で置いた面だけ。ほかは null）。
 *   reading は、引数なしで読める状態のうち、この面が、自分から読み始めて、まだ終わっていないもの（状態の名前）。
 *   outdated は、いま出している状態と引数のうち、覚えが古くなっていたもの（描き直しのたびに集めて、読み直しを始めたら、空にする）。
 *   rereading は、この面が、古くなった覚えを読み直していて、まだ終わっていないもの（状態の名前と引数の JSON）。
 *   asked は、フォームの鍵から、実行の前の確かめを、利用者に問うているあいだの、入力と form 要素へ（答えが返ったら、消す）
 * @typedef {Map<string, Map<unknown, PartElement[]>>} Kept
 *   部品の要素の名前と、鍵から、子の要素へ。同じ鍵が重なる並びでは、出た順
 * @typedef {{ before: Kept, now: Kept, drawn: Map<Requirement, PartElement> }} Children
 *   1つの親（部品の要素か、面）が持つ、子の要素の控え。drawn は、いまの要件で渡した子（要件から要素へ）。now は、それを鍵で引けるようにしたもの。
 *   before は、1つ前の要件で渡した子で、使い回しの元
 */

const ELEMENT_NAME = 'interactive-ui-surface'

/** 表示領域が狭いと見なす条件。狭いあいだ、役目を果たし終えた区画は、畳んだ状態から始める */
const NARROW = '(max-width: 40rem)'

/**
 * @param {object} [options]
 * @param {Element | null} [options.container] 描く先。無ければ document.body（まだ無ければ、文書の読み込みを待つ）
 * @param {(() => string | null) | null} [options.identify] 身元を返すポート。mount のたびに一度呼ぶ
 * @param {Style} [options.style] スタイル（どの要件に、どの部品を選ぶか）。無ければ、既定のスタイル。NOTE: 名前は仮
 * @param {string} [options.styles] スタイルの CSS（逃げ道）と、まとめて差し替える CSS。部品の CSS は残る
 * @param {import('./dom.requirement.js').SurfacePlace} [options.place]
 *   mount で置く面の、置かれる所。persistent は、どの画面にも残る所（container は、組み立てる側が、画面が替わっても残る所に、用意する）。
 *   面の要件の place になり（スタイルが、それで部品を選ぶ）、面の要素の place 属性にも出る。省くと、ふつうの面
 * @param {string} [options.name] mount で置く面の名前（面の要件の name になる。名前の付いた区画として描く部品が、使う）
 * @param {string} [options.site]
 *   面を置く、ホストの置き場所の名前（面の要件の site になる。そのホストのためのスタイルが、置き場所ごとの見た目を選ぶのに読む。このアダプターは、中身を読まない）
 * @returns {DomAdapter}
 */
export function dom({ container = null, identify = null, style = standard, styles, place, name, site } = {}) {
  /** @type {Placed} */
  const placed = { ...(place === undefined ? {} : { place }), ...(name === undefined ? {} : { name }), ...(site === undefined ? {} : { site }) }
  return {
    name: 'dom',
    available: () => typeof document !== 'undefined' && typeof customElements !== 'undefined',
    mount: async (definition) => {
      const SurfaceElement = await surfaceElementFor(style)
      const session = definition.connect({ kind: 'person', client: null, identity: identify?.() ?? null })
      ;(container ?? await documentBody()).append(new SurfaceElement({ session, appName: definition.name, sheet: sheetOf(style, styles ?? null), style, placed }))
    },
    prepare: async () => { await surfaceElementFor(style) },
    follow: async ({ session, appName, operation, subject }) => {
      const SurfaceElement = await surfaceElementFor(style)
      ;(container ?? await documentBody()).append(new SurfaceElement({ session, appName, sheet: sheetOf(style, styles ?? null), style, begun: { operation, subject } }))
    },
    point: async ({ session, appName, entity, id }) => {
      const SurfaceElement = await surfaceElementFor(style)
      ;(container ?? await documentBody()).append(new SurfaceElement({ session, appName, sheet: sheetOf(style, styles ?? null), style, pointed: { entity, id }, placed }))
    },
  }
}

/**
 * スタイルの部品と、面のカスタム要素を、まだなら、定義する。
 * @param {Style} style
 * @returns {Promise<new (mounted: Mounted) => HTMLElement>} 面のカスタム要素
 */
async function surfaceElementFor(style) {
  for (const declared of partsOf(style)) {
    if (customElements.get(declared.tag) !== undefined) continue
    const constructor = await declared.element()
    // 待つあいだに、別の mount が定義していることがある
    if (customElements.get(declared.tag) === undefined) customElements.define(declared.tag, constructor)
  }
  if (customElements.get(ELEMENT_NAME) === undefined) customElements.define(ELEMENT_NAME, createSurfaceElement())
  return /** @type {new (mounted: Mounted) => HTMLElement} */ (customElements.get(ELEMENT_NAME))
}

/** @returns {Promise<HTMLElement>} document.body。まだ無ければ、文書の読み込みが終わるのを待つ */
async function documentBody() {
  if (document.body === null) {
    await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  }
  return document.body
}

/** 鍵を持たない要件（一覧・値・実行・結果・失敗）の、使い回しの鍵。同じ親の中で、同じ部品の何番目かで、同じ要素になる */
const UNKEYED = Symbol('unkeyed')

/**
 * @param {Requirement} requirement
 * @returns {unknown} 同じ親の中で、描き直しても同じ要件を指す鍵。
 *   鍵を持たない要件の id は、置かれた場所から作られていて、前の項目が消えると変わるので、使い回しの鍵にしない
 */
const keyOf = (requirement) => ('key' in requirement ? requirement.key : UNKEYED)

/** @returns {Children} */
const noChildren = () => ({ before: new Map(), now: new Map(), drawn: new Map() })

/**
 * 部品の要素を作って、要件を渡す係を作る。面1つにつき1つ。
 * 子の要素は、親が draw で求めたときに作る。同じ親の中で、同じ部品・同じ鍵の子は、1つ前の要件のときの要素を使い回す（入力途中の値とフォーカスが残る）。
 * 鍵を持たない子は、同じ部品の、求められた順の何番目かで使い回す。
 * @param {Style} style
 * @returns {{ draw: Draw, settled: () => Promise<void> }}
 *   draw は、いちばん外の要件（面）を渡して、その部品の要素を受け取る。描き直しのたびに1度呼ぶ。settled は、要件を渡した部品が、描き終わると解決する
 */
function createParts(style) {
  /** @type {Set<PartElement>} 要件を渡してから、描き終わりを、まだ待っていない要素 */
  const given = new Set()
  /** @type {WeakMap<PartElement, Children>} */
  const childrenOf = new WeakMap()
  const top = noChildren()

  /** @param {Children} children 新しい要件を受け取る親の、子の控えを、次へ進める */
  const turn = (children) => {
    // 1つも子を求めなかった回は、飛ばす（その前の子を、使い回しの元として残す）
    if (children.drawn.size === 0) return
    children.before = children.now
    children.now = new Map()
    children.drawn = new Map()
  }

  /** @param {string} tag @returns {PartElement} */
  const create = (tag) => {
    const element = /** @type {PartElement} */ (document.createElement(tag))
    const children = noChildren()
    childrenOf.set(element, children)
    element.draw = (requirement) => drawWithin(children, requirement)
    return element
  }

  /**
   * @param {Children} children 親の、子の控え
   * @param {Requirement} requirement 子の要件
   * @returns {PartElement} その子の部品の要素。要件は、もう入れてある
   */
  const drawWithin = (children, requirement) => {
    const known = children.drawn.get(requirement)
    if (known !== undefined) return known
    const { tag } = partFor(style, requirement)
    const key = keyOf(requirement)
    const element = children.before.get(tag)?.get(key)?.shift() ?? create(tag)
    const sameTag = children.now.get(tag) ?? new Map()
    children.now.set(tag, sameTag.set(key, [...(sameTag.get(key) ?? []), element]))
    children.drawn.set(requirement, element)
    turn(/** @type {Children} */ (childrenOf.get(element)))
    given.add(element)
    element.requirement = requirement
    return element
  }

  return {
    draw: (requirement) => {
      // 前の回に渡した要素は、いまも置かれていれば、親が描き直すときに、もう1度、要件を受け取る
      given.clear()
      turn(top)
      return drawWithin(top, requirement)
    },
    settled: async () => {
      // 親が描き終わると、子が文書につながる。つながった子を、続けて待つ。置かれなかった子は、待たない
      for (let waiting = connected(given); waiting.length > 0; waiting = connected(given)) {
        for (const element of waiting) given.delete(element)
        await Promise.all(waiting.map((element) => element.updateComplete))
      }
    },
  }
}

/** @param {ReadonlySet<PartElement>} elements @returns {PartElement[]} 文書につながっているもの */
const connected = (elements) => [...elements].filter((element) => element.isConnected)

/**
 * 面のカスタム要素を作る。一つの session を、要件の木にして、スタイルが選んだ部品の要素に渡す。
 * @returns {CustomElementConstructor}
 */
function createSurfaceElement() {
  /** @param {Surface} surface @param {readonly View[]} views いまの describe() の結果 @returns {import('./dom.requirement.js').SurfaceRequirement} いまの要件の木 */
  function requirementsFor(surface, views) {
    const arranged = surface.session.arrange()
    // 区画の順は、最初に描いたときの配置の順のまま（inFirstDrawnOrder）。区画の種類と強調は、いまの配置のとおり
    const zones = arranged === null ? null : inFirstDrawnOrder(surface, arranged)
    // 開閉は、名前のある区画だけが持つ。ここで決めて覚える
    const open = new Map((zones ?? []).filter((zone) => zone.name !== null).map((zone) => [zoneKey(zone), foldFor(surface, zoneKey(zone), zone).open]))
    /** @type {string[] | null} PERF: 排他な操作の組を、表現から導くので、古くなった覚えが出た描き直しでだけ、1度、求める */
    let asked = null
    /** @param {string} name 状態の名前 @returns {boolean} 古くなっても、利用者が求めるまで、読み直さない状態か */
    const waitsToBeAsked = (name) => (asked ??= rereadWhenAsked(views)).includes(name)
    return requirementsOf({
      appName: surface.appName,
      views,
      zones,
      read: surface.session.read,
      can: surface.session.can,
      refusal: surface.session.refusal,
      candidates: surface.session.candidates,
      forms: surface.forms,
      left: surface.left,
      isOpen: (key) => open.get(key) ?? true,
      loaded: (name, input) => snapshotFor(surface, name, input, waitsToBeAsked),
      undetermined: surface.session.undetermined,
      nameOf: surface.session.nameOf,
      inputs: surface.inputs,
      shown: surface.shown,
      ...(surface.begun === null ? {} : { begun: surface.begun }),
      ...(surface.pointed === null ? {} : { pointed: surface.pointed }),
      ...surface.placed,
    })
  }

  // COMPAT: カスタム要素は class でしか定義できない。何を描くかは、要件の木と、スタイルが選んだ部品が決める
  return class extends HTMLElement {
    /** @param {Mounted} mounted document.createElement ではなく、mount が new で渡す */
    constructor({ session, appName, sheet, style, begun, pointed, placed }) {
      super()
      this.session = session
      /** ほかの所で指された「もの」（point で置いた面だけ） */
      this.pointed = pointed ?? null
      /** 面の置かれる所と、面の名前（組み立てる側が渡したときだけ、鍵を持つ） */
      this.placed = placed ?? {}
      /** ほかの所で始められた操作（follow で置いた面だけ） */
      this.begun = begun ?? null
      /** 始められた操作を、もう実行し始めたか（文書から外れて、また繋がっても、実行し直さない） */
      this.hasBegun = false
      /** 定義の名前 */
      this.appName = appName
      this.parts = createParts(style)
      /** 行が消えても成り行きを残すスタイルか（スタイルの keepsCourses） */
      this.keepsCourses = style?.keepsCourses ?? false
      /** @type {Map<string, FormState>} フォームの鍵（操作名、項目の操作は「操作名:項目の key の値」）から、直近の実行の様子へ */
      this.forms = new Map()
      /** @type {string[]} 区画の鍵（最初の原子の名前）を、最初に描いた順に並べたもの */
      this.zoneOrder = []
      /** @type {Map<string, Fold>} 区画の鍵から、開閉へ */
      this.folds = new Map()
      /** @type {Map<string, Readonly<Record<string, unknown>>>} 外から読む状態の名前から、いま見ている引数へ */
      this.inputs = new Map()
      /** @type {Map<string, number>} 外から読む状態の名前から、届いた項目のうち、もう出した数へ */
      this.shown = new Map()
      /** @type {Set<string>} この面が、自分から読み始めて、まだ終わっていない状態の名前 */
      this.reading = new Set()
      /** @type {Map<string, { name: string, input: unknown }>} いま出している状態と引数のうち、覚えが古くなっていたもの（状態の名前と引数の JSON から） */
      this.outdated = new Map()
      /** @type {Set<string>} この面が、古くなった覚えを読み直していて、まだ終わっていないもの（状態の名前と引数の JSON） */
      this.rereading = new Set()
      /** @type {Map<string, { input: Record<string, unknown>, form: HTMLFormElement }>} フォームの鍵から、確かめを問うているあいだの、入力と form 要素へ */
      this.asked = new Map()
      /** @type {Set<string>} ものに結び付けたフォームの鍵のうち、実行したもの。行ごとそのものが消えても、成り行きの窓を面に残す（Facts の left） */
      this.left = new Set()
      /** @type {(() => void) | null} */
      this.unsubscribe = null
      /** 表示領域が狭いか */
      this.narrow = false
      /** @type {(() => void) | null} */
      this.unwatch = null
      /** 描き直しを求められて、まだ描いていないか */
      this.isUpdatePending = false
      /** @type {Promise<void>} 直近に求められた描き直し。面が、いちばん外の部品へ要件を渡すと解決する（部品の描き終わりは、含まない） */
      this.updated = Promise.resolve()

      const root = this.attachShadow({ mode: 'open' })
      const styleSheet = new CSSStyleSheet()
      styleSheet.replaceSync(sheet)
      root.adoptedStyleSheets = [styleSheet]
      // 部品が返す出来事は、影の木の境界を越えて、ここまで届く
      root.addEventListener(SUBMITTED, (event) => {
        const { requirement, form, judgedBySchema } = /** @type {CustomEvent<Submitted>} */ (event).detail
        // 読むフォーム（外から読む状態を読む）は、実行ではなく、読む
        void (requirement.reads === undefined ? submit(this, form, requirement, judgedBySchema) : submitRead(this, form, requirement, requirement.reads))
      })
      root.addEventListener(TOGGLED, (event) => { toggleFold(this, /** @type {CustomEvent<Toggled>} */ (event).detail.key) })
      root.addEventListener(ANSWERED, (event) => {
        const { requirement, confirmed } = /** @type {CustomEvent<Answered>} */ (event).detail
        void answer(this, requirement, confirmed)
      })
    }

    connectedCallback() {
      // 面の置かれる所は、要素の属性にも出す（面の箱の CSS と、外から、どの面かを見分ける人のため）
      if (this.placed.place !== undefined) this.setAttribute('place', this.placed.place)
      // 通知は「変わったかもしれない」だけを伝える。何度来ても、描き直しは requestUpdate が1フレームに一回へまとめる
      this.unsubscribe = this.session.subscribe(() => { this.requestUpdate() })
      const media = matchMedia(NARROW)
      this.narrow = media.matches
      const follow = () => {
        this.narrow = media.matches
        // 幅が境をまたいだら、役目を果たし終えた区画を、その幅での始まりの状態（狭ければ畳む、広ければ開く）へ戻す
        for (const fold of this.folds.values()) fold.open = !(fold.fulfilled && this.narrow)
        this.requestUpdate()
      }
      media.addEventListener('change', follow)
      this.unwatch = () => { media.removeEventListener('change', follow) }
      this.requestUpdate()
      if (this.begun !== null && !this.hasBegun) {
        this.hasBegun = true
        const [begun] = requirementsFor(this, this.session.describe()).children
        if (begun?.type !== 'form') throw new Error(`${this.begun.operation} という操作が、定義 ${this.appName} の、この呼び出し元に見えていません`)
        // 入力は、指したものだけ。入力の部品が無いので、値を読む form 要素は、文書に繋がない、空のもの
        setForm(this, begun.key, { ...IDLE, busy: true })
        void perform(this, document.createElement('form'), begun, { ...begun.refs }, [], false)
      }
    }

    disconnectedCallback() {
      this.unsubscribe?.()
      this.unwatch?.()
      this.asked.clear()
      this.left.clear()
      for (const key of this.forms.keys()) setForm(this, key, IDLE)
    }

    /**
     * 描き直しを求める。描くのは、次の描画フレーム。それまでに何度求められても、1回にまとめる。
     * PERF: 描き直しのたびに describe() と can() がスキーマを計算し直すので、通知ごとに描くと、通知が続く操作で画面が固まる。
     * job（zod）で10歩が同じタスクの中で終わる場合、23回の描き直しが 122 ms の一続きの処理になっていた（FINDINGS.md 9-5）
     */
    requestUpdate() {
      if (this.isUpdatePending) return
      this.isUpdatePending = true
      const previous = this.updated
      this.updated = (async () => {
        try {
          await previous
        } catch (error) {
          // 前の描き直しの失敗を、ここで握りつぶさない（待っている人がいなくても、ページのエラーとして出る）
          void Promise.reject(error)
        }
        await new Promise((resolve) => { requestAnimationFrame(resolve) })
        try {
          // 文書から外れた面は描かない: 描くと、見ていないのに読み、戻ったときに読み直すための古くなった印を消す。繋ぎ直せば、connectedCallback が、また求める
          if (!this.isConnected) return
          // PERF: describe() は、1回の描き直しに、1度だけ呼ぶ（スキーマを計算し直すので）
          const views = this.session.describe()
          // ほかの所で始められた操作の、成り行きだけを描く面と、ほかの所で指された「もの」の口だけを描く面は、状態を描かないので、自分からは、読まない
          if (this.begun === null && this.pointed === null) readUnprompted(this, views)
          const tree = requirementsFor(this, views)
          const element = this.parts.draw(tree)
          if (element.parentNode !== this.shadowRoot) this.shadowRoot?.replaceChildren(element)
          rereadOutdated(this)
          forgetLeft(this, tree)
        } finally {
          this.isUpdatePending = false
        }
      })()
    }

    /**
     * 描き終わり。面が要件を渡し、要件を受け取った部品が、子の部品まで描き終わると解決する。
     * 部品の描き終わりは、部品の要素の updateComplete で待つ。持たない部品は、要件を受け取った時点で描き終わったものとして扱う。
     * @returns {Promise<boolean>}
     */
    get updateComplete() {
      return (async () => {
        await this.updated
        await this.parts.settled()
        return true
      })()
    }
  }
}

/**
 * 区画を、最初に描いたときの順に並べる。順は、最初に描くときに、そのときの配置の順で決めて覚える。
 * 同じ画面のあいだは、配置の順が状態で変わっても、幅が境をまたいでも、入れ替えない。
 * NOTE: あとから見えるようになった区画は、そのときの配置の順で、覚えている順の最後に足す。見えなくなった区画の場所は、覚えたままにする
 * @param {Surface} surface
 * @param {readonly Zone[]} zones いまの配置
 * @returns {Zone[]} いまの配置の区画（種類と強調は、いまの値）。同じ配置で何度呼んでも、同じ結果になる
 */
function inFirstDrawnOrder(surface, zones) {
  for (const zone of zones) {
    if (!surface.zoneOrder.includes(zoneKey(zone))) surface.zoneOrder.push(zoneKey(zone))
  }
  return zones.toSorted((left, right) => surface.zoneOrder.indexOf(zoneKey(left)) - surface.zoneOrder.indexOf(zoneKey(right)))
}

/**
 * 区画の開閉を決めて、覚える。畳んだ状態から始めるのは、役目を果たし終えた区画を、狭い幅で、最初に描くときだけ。
 * 描いたあとで役目を果たし終えた区画は、その場では畳まない。利用者が開閉した状態は、描き直しても変えない。
 * @param {Surface} surface
 * @param {string} key 区画の鍵
 * @param {Zone} zone
 * @returns {Fold} 同じ配置で何度呼んでも、同じ結果になる
 */
function foldFor(surface, key, zone) {
  const known = surface.folds.get(key)
  const fold = { fulfilled: zone.fulfilled, open: !zone.fulfilled || (known === undefined ? !surface.narrow : known.open) }
  surface.folds.set(key, fold)
  return fold
}

/**
 * 利用者の操作で、区画を開閉する。
 * @param {Surface} surface
 * @param {string} key 区画の鍵
 */
function toggleFold(surface, key) {
  const fold = surface.folds.get(key)
  if (fold === undefined) return
  fold.open = !fold.open
  surface.requestUpdate()
}

/**
 * @param {ParentNode} root
 * @returns {HTMLElement | null} root の中（開いた影の木の中も）で、不正のある最初の入力
 */
function firstInvalidWithin(root) {
  for (const element of root.querySelectorAll('*')) {
    if (element instanceof HTMLElement && element.getAttribute('aria-invalid') === 'true') return element
    const inner = element.shadowRoot === null ? null : firstInvalidWithin(element.shadowRoot)
    if (inner !== null) return inner
  }
  return null
}

/**
 * 引数なしで読める、外から読む状態のうち、まだ読んでいないものを、利用者の操作を待たずに、読み始める。描き直しのたびに呼ぶ。
 * 必須の引数がある状態と、読める条件に合わない状態と、ものの所の読む口は、読まない（利用者が、読むフォームを送信したときに読む）。
 * 読んで断られた状態は、相が「断られた」になるので、繰り返し読みには行かない。
 * @param {Surface} surface
 * @param {readonly View[]} views いまの describe() の結果
 */
function readUnprompted(surface, views) {
  for (const view of views) {
    if (view.type !== 'state' || view.external === undefined || surface.reading.has(view.name)) continue
    const required = view.external.input === null ? [] : /** @type {{ required?: readonly string[] }} */ (view.external.input).required ?? []
    const input = surface.inputs.get(view.name) ?? {}
    const snapshot = surface.session.loaded(view.name, input)
    if (required.length > 0 || snapshot.phase !== 'idle' || snapshot.refusal !== null) continue
    surface.reading.add(view.name)
    void (async () => {
      try {
        await surface.session.load(view.name, input)
        surface.shown.set(view.name, surface.session.loaded(view.name, input).arrived)
      } finally {
        surface.reading.delete(view.name)
      }
    })()
  }
}

/**
 * 覚えの写しを読む。要件の木は、いま出している状態と引数の写しを、ここから読む。その覚えが、古くなっていたら、読み直すものとして控える。
 * 試し書き（語の一式・段 4a の 減 2）: 古くなった覚えを、コアは、読み直さない。画面は、いま出している状態（一覧と、ものの所に出している値）を、古くなったら、自分で読む。
 * 読んでいない（出していない）状態と、もう出していない引数の覚えは、読まない。
 * 古くなっても、中のものに出る操作の側が、正しいままの状態（rereadWhenAsked）は、値を出しているあいだ、控えない。
 * 読むのは、利用者が、読む口を押したとき（古くなったことは、読む口に出る）。操作のたびに読み直すと、サーバーへの要求が 1 回増え、続きを読んだ並びが、最初のページに戻る。
 * @param {Surface} surface
 * @param {string} name 状態の名前
 * @param {unknown} input 引数
 * @param {(name: string) => boolean} waitsToBeAsked その状態が、古くなっても、利用者が求めるまで、読み直さない状態か
 * @returns {import('../core/app.js').Snapshot}
 */
function snapshotFor(surface, name, input, waitsToBeAsked) {
  const snapshot = surface.session.loaded(name, input)
  // 読めた覚えと、断られた覚えが、古くなったら、読み直す（断られた覚えは、読み直すと、通ることがある）。読んでいる途中のものは、終わってから、もう1度、確かめる
  const outdated = snapshot.stale && (snapshot.phase === 'refused' || (snapshot.phase === 'loaded' && !waitsToBeAsked(name)))
  if (outdated) surface.outdated.set(`${name} ${JSON.stringify(input)}`, { name, input })
  return snapshot
}

/**
 * 控えた、古くなった覚えを、初めから読み直す。描き直しのたびに呼ぶ。読めた値は、セッションの覚えに入り、通知で、描き直される。
 * @param {Surface} surface
 */
function rereadOutdated(surface) {
  for (const [key, { name, input }] of surface.outdated) {
    if (surface.rereading.has(key)) continue
    surface.rereading.add(key)
    // NOTE: load は、失敗を値で返すので、拒否されない。読み直しは、描き直しを待たせずに進める
    void (async () => {
      try {
        await surface.session.load(name, input)
      } finally {
        surface.rereading.delete(key)
      }
    })()
  }
  surface.outdated.clear()
}

/**
 * フォームの入力を読む。文字は parseText を通す。
 * @param {HTMLFormElement} formElement フォームの部品が持つ form 要素。入力の値は、この FormData から読む
 * @param {readonly FieldRequirement[]} fields
 * @param {boolean} [judgedBySchema] 数として読めない数の入力も、スキーマの確かめに渡すか（Submitted の同じ名前の鍵）
 * @returns {Promise<{ input: Record<string, unknown>, issues: Issue[] }>} input は、読めた項目。issues は、読めなかった項目の不正
 */
async function collect(formElement, fields, judgedBySchema = false) {
  /** @type {Record<string, unknown>} */
  const input = {}
  /** @type {Issue[]} */
  const issues = []
  const data = new FormData(formElement)
  for (const field of fields) {
    if (judgedBySchema && field.control.form === 'line' && (field.control.input === 'integer' || field.control.input === 'number')) {
      const typed = data.get(field.key)
      // 空は NaN にする（省くと、既定の値を持つ項目が、黙って通る）。数の入力欄（type=number）の文字は、数か、空
      input[field.key] = typeof typed === 'string' && typed.trim() !== '' ? Number(typed) : Number.NaN
      continue
    }
    const read = await fieldValue(data, field)
    if (read === null) continue
    if (read.ok) input[field.key] = read.value
    else issues.push(...read.issues.map((issue) => ({ path: [field.key, ...issue.path], message: issue.message })))
  }
  return { input, issues }
}

/**
 * 読むフォームの送信。外から読む状態を、セッションの読む口で読む。読めた値は、セッションの覚えに入り、通知で、描き直される。
 * 初めから読むフォームは、入力の値を、その状態の「いま見ている引数」にする。成功しても、入力は、空に戻さない（いま見ている引数を、見せたままにする）。
 * 溜めた項目を出す口は、読みに行かず、もう出した数を、届いた数に合わせる。
 * @param {Surface} surface
 * @param {HTMLFormElement} formElement
 * @param {FormRequirement} requirement 送信されたときの、フォームの要件
 * @param {NonNullable<FormRequirement['reads']>} reads 何を読むか
 */
async function submitRead(surface, formElement, requirement, reads) {
  const { key, atom, refs, fields } = requirement
  if (reads.toward === 'held') {
    surface.shown.set(atom, surface.session.loaded(atom, reads.input).arrived)
    surface.requestUpdate()
    return
  }
  if (surface.forms.get(key)?.busy) return
  setForm(surface, key, { ...IDLE, busy: true })
  const collected = await collect(formElement, fields)
  const input = { ...reads.input, ...refs, ...collected.input }
  if (collected.issues.length > 0) {
    setForm(surface, key, { ...IDLE, issues: collected.issues })
  } else {
    if (reads.toward === 'anew' && !reads.bound) surface.inputs.set(atom, input)
    const result = await surface.session.load(atom, input, reads.page)
    // 初めから読んだときと、手前の続きを読んだときは、届いていた項目を、溜めずに出す（利用者が、新しい側を読みに行った）
    if (!reads.bound && reads.toward !== 'after') surface.shown.set(atom, surface.session.loaded(atom, input).arrived)
    setForm(surface, key, result.ok ? IDLE : { ...IDLE, element: { last: true, error: result.error }, issues: result.error.issues ?? [] })
    if (result.ok) return
  }
  await surface.updateComplete
  // 不正のある最初の入力へ移す
  firstInvalidWithin(formElement)?.focus()
}

/**
 * フォームの入力を読み、文字は parseText を通して操作を実行し、要素が出るたびに表示を更新する。
 * @param {Surface} surface
 * @param {HTMLFormElement} formElement フォームの部品が持つ form 要素。入力の値は、この FormData から読む
 * @param {FormRequirement} requirement 送信されたときの、フォームの要件
 * @param {boolean} [judgedBySchema] 数として読めない数の入力も、スキーマに判断させるか
 */
async function submit(surface, formElement, requirement, judgedBySchema) {
  const { key, refs, fields } = requirement
  if (surface.forms.get(key)?.busy) return
  // 問うているあいだに、もう1度送信されたら（窓を出さない部品では、起こりうる）、前の問いは捨てて、初めからやり直す
  surface.asked.delete(key)
  setForm(surface, key, { ...IDLE, busy: true })
  const collected = await collect(formElement, fields, judgedBySchema)
  await perform(surface, formElement, requirement, { ...refs, ...collected.input }, collected.issues, false)
}

/**
 * 実行の前の確かめの答えを受ける。実行すると答えたら、問うたときの入力のまま、確かめ済みの印を付けて実行する。やめると答えたら、何もしない（フォームは、送信の前に戻る）。
 * @param {Surface} surface
 * @param {FormRequirement} requirement 問うていた、フォームの要件
 * @param {boolean} confirmed 利用者が、実行すると答えたか
 */
async function answer(surface, requirement, confirmed) {
  const asked = surface.asked.get(requirement.key)
  if (asked === undefined) return
  surface.asked.delete(requirement.key)
  if (!confirmed) {
    setForm(surface, requirement.key, IDLE)
    return
  }
  setForm(surface, requirement.key, { ...IDLE, busy: true })
  await perform(surface, asked.form, requirement, asked.input, [], true)
}

/**
 * 操作を実行し、要素が出るたびに表示を更新する。確かめが要ると断られたら、問いの文を、フォームの様子に置いて、答え（ANSWERED）を待つ。
 * @param {Surface} surface
 * @param {HTMLFormElement} formElement
 * @param {FormRequirement} requirement 送信されたときの、フォームの要件
 * @param {Record<string, unknown>} input 読めた入力
 * @param {readonly Issue[]} issues 読めなかった項目の不正。1つでもあれば、実行しない
 * @param {boolean} confirmed 確かめ済みの印を付けるか（利用者が、問いに、実行すると答えたあと）
 */
async function perform(surface, formElement, requirement, input, issues, confirmed) {
  const { key, yields } = requirement
  if (surface.keepsCourses && key.includes(':')) surface.left.add(key)
  // 実行を待つあいだに書き換えられたフォームは、次の入力の途中なので、終わっても空に戻さない
  let edited = false
  const noteEdit = () => { edited = true }
  formElement.addEventListener('input', noteEdit, { once: true })
  /** @type {FormState} */
  let done = { ...IDLE, issues }
  if (issues.length === 0) {
    for await (const element of surface.session.invoke(requirement.atom, input, { confirmed })) {
      if ('error' in element && element.error.code === CONFIRMATION_REQUIRED && !confirmed) {
        // 実行していない。失敗としては出さずに、問う。答えが返るまで、入力を控える
        surface.asked.set(key, { input, form: formElement })
        formElement.removeEventListener('input', noteEdit)
        setForm(surface, key, { ...IDLE, asking: element.error.question ?? element.error.message })
        return
      }
      done = {
        busy: !element.last,
        element,
        issues: 'error' in element ? element.error.issues ?? [] : [],
        downloadUrl: element.last && 'value' in element ? downloadUrlOf(yields, element.value) : null,
      }
      setForm(surface, key, done)
    }
  } else {
    setForm(surface, key, done)
  }
  await surface.updateComplete
  formElement.removeEventListener('input', noteEdit)
  if (done.element !== null && 'value' in done.element) {
    // 成功したら空に戻す（秘密の入力を残さないため）。失敗したら、直せるように入力を残す
    if (!edited) formElement.reset()
    return
  }
  // 不正のある最初の入力へ移す。支援技術は、そこに結び付けた不正の内容を読み上げる
  firstInvalidWithin(formElement)?.focus()
}

/**
 * 一つの入力の値を読む。入力の部品は、項目名（ファイルの側は fileKey）で、フォームの値に加わっている。
 * @param {FormData} data
 * @param {FieldRequirement} field
 * @returns {Promise<ReturnType<typeof parseText> | null>} 省ける項目を空のままにしたら null（項目ごと省く）
 */
async function fieldValue(data, field) {
  // 真偽の入力は、真のときだけ、フォームの値に加わる
  if (field.control.form === 'boolean') return { ok: true, value: data.has(field.key) }
  if (field.control.form === 'reference' && field.control.many) {
    // 複数のものを指す入力は、選んだ数だけ、フォームの値に加わる。渡すのは、見分ける値の配列。省ける項目で、何も選ばなければ、項目ごと省く
    const picked = data.getAll(field.key).filter((one) => typeof one === 'string')
    if (picked.length === 0 && field.shape.kind === 'optional') return field.required ? { ok: true, value: null } : null
    return { ok: true, value: picked }
  }
  const chosen = field.fileKey === null ? null : data.get(field.fileKey)
  const typed = data.get(field.key)
  // 選んだファイルがあればその中身、無ければ入力欄の文字。ファイルの中身は入力欄を通さないので、改行は変わらない。
  // 何も選んでいないファイルの入力は、名前も中身も空のファイルとして加わる
  const file = chosen instanceof File && (chosen.name !== '' || chosen.size > 0) ? chosen : null
  const text = file === null ? (typeof typed === 'string' ? typed : '') : await file.text()
  if (text === '' && field.shape.kind === 'optional') return field.required ? { ok: true, value: null } : null
  return parseText(field.shape, text)
}

/**
 * フォームの様子を置き換えて、描き直しを求める。前の結果の Blob URL は、使われなくなるので手放す。
 * @param {Surface} surface
 * @param {string} key
 * @param {FormState} next
 */
function setForm(surface, key, next) {
  const previous = surface.forms.get(key)
  if (previous !== undefined && previous.downloadUrl !== null) URL.revokeObjectURL(previous.downloadUrl)
  surface.forms.set(key, next)
  surface.requestUpdate()
}

/**
 * 成り行きの窓を面に残さなくてよい鍵を忘れる。実行が終わっていて、面の末尾に出していないもの = そのものが見えている（行の中の窓が出ている）もの
 * @param {Surface} surface
 * @param {import('./dom.requirement.js').SurfaceRequirement} tree いま描く木
 */
function forgetLeft(surface, tree) {
  // 読み直している間は忘れない: 行は、操作が済んだ後の読み直しで消える
  if (surface.left.size === 0 || surface.rereading.size > 0) return
  const kept = new Set(tree.children.flatMap((child) => (child.type === 'form' && child.place === 'apart' ? [child.key] : [])))
  for (const key of surface.left) if (!kept.has(key) && surface.forms.get(key)?.busy !== true) surface.left.delete(key)
}

/**
 * @param {Shape | null} yields
 * @param {unknown} value 操作の最後の値
 * @returns {string | null} 結果をファイルとして渡せるなら、その Blob URL
 */
function downloadUrlOf(yields, value) {
  const shape = yields === null ? null : unwrap(yields)
  if (shape?.kind !== 'text' || shape.mediaType === null || typeof value !== 'string') return null
  return URL.createObjectURL(new Blob([value], { type: `${shape.mediaType};charset=utf-8` }))
}
