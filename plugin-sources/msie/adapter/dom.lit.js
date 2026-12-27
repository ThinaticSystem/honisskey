/**
 * Lit の宣言（part(種類, { tag, render })）から、部品の約束（dom.contract.js）どおりのカスタム要素を作る。部品を短く書くための形。
 * lit を読み込むのは、このファイルだけ。レンダラー（dom.js）は、ここを知らず、Lit で書いた部品にだけ渡すものは無い。
 * できた要素がレンダラーから受け取るのは、約束の requirement と draw だけで、返すのは、出来事と、フォームの値と、updateComplete だけ。
 *
 * dom.style.js の part が、render を持つ宣言を受けたときに、ここを遅れて読み込む（mount のとき）。Node で宣言を読むだけなら、lit は読み込まれない。
 */
import { LitElement, adoptStyles, html, nothing, unsafeCSS } from 'lit'
import { ref } from 'lit/directives/ref.js'
import { repeat } from 'lit/directives/repeat.js'

/**
 * @typedef {import('./dom.contract.js').Requirement} Requirement
 * @typedef {import('./dom.contract.js').RequirementType} RequirementType
 * @typedef {import('./dom.contract.js').Draw} Draw
 */

/**
 * 部品が描くときに使う道具。html・nothing・repeat・ref は Lit のもの。
 * @typedef {object} Tools
 * @property {typeof html} html
 * @property {typeof nothing} nothing
 * @property {typeof repeat} repeat
 * @property {typeof ref} ref 描いた要素を受け取る（要素のメソッドを呼ぶ所だけで使う。窓を開く showModal など）
 * @property {Draw} draw 子の要件の、部品の要素（約束の draw そのまま）。Lit は、DOM の要素を、テンプレートにそのまま置ける
 * @property {(requirements: readonly Requirement[]) => unknown} drawAll 子の要件の並びを置く。前と同じ要素は、動かさない
 * @property {(type: string, detail: unknown) => void} emit 出来事を返す。影の木の境界を越えて、面まで届く
 * @property {HTMLElement} host 部品の要素
 * @property {ElementInternals | null} internals フォームに加わる部品（formAssociated）の、フォームとの結び付き。ほかは null
 */

/**
 * @template {RequirementType} TType
 * @typedef {object} Declared Lit の宣言。カスタム要素のクラスは、mount のときに、この宣言から作る
 * @property {string} tag カスタム要素の名前
 * @property {boolean} [shadow] 影の木（shadow DOM）の中に描くか。偽なら、部品の要素の子としてじかに描く
 * @property {boolean} [formAssociated] フォームに加わるカスタム要素にするか（影の木の中の入力の値を、外のフォームへ出すのに要る）
 * @property {string} [css] 部品の CSS。影の木を持つ部品では、その影の木だけに効く。持たない部品では、面の影の木に入り、面の中のどこにでも効く
 * @property {(requirement: import('./dom.contract.js').RequirementOf<TType>, tools: Tools) => unknown} render 要件を受け取って、Lit が描けるものを返す
 * @property {((host: HTMLElement, internals: ElementInternals | null) => void) | null} [reset] フォームが空に戻されたときに呼ばれる（formAssociated の部品だけ）
 */

/**
 * @typedef {{ readonly tag: string, readonly shadow?: boolean, readonly formAssociated?: boolean, readonly css?: string,
 *   readonly render: (requirement: never, tools: Tools) => unknown,
 *   readonly reset?: ((host: HTMLElement, internals: ElementInternals | null) => void) | null }} AnyDeclared 種類を問わない、Lit の宣言
 */

/** @param {HTMLElement} element @returns {HTMLElement} */
const itself = (element) => element

/**
 * Lit の宣言から、カスタム要素のクラスを作る。要素は、受け取った要件（requirement）を、宣言の render で描く。
 * @param {AnyDeclared} declared
 * @returns {CustomElementConstructor}
 */
export function elementOf(declared) {
  const { shadow = false, formAssociated = false, css = '', reset = null } = declared
  // COMPAT: カスタム要素は class でしか定義できない。描く処理は、部品の宣言の render が持つ
  return class extends LitElement {
    static formAssociated = formAssociated
    static properties = { requirement: { attribute: false } }
    // 影の木を持つ部品へフォーカスを移すと、中の最初の入力へ移る
    static shadowRootOptions = { .../** @type {ShadowRootInit} */ (LitElement.shadowRootOptions), delegatesFocus: true }

    constructor() {
      super()
      /** @type {Requirement | null} レンダラーが、描き直しのたびに入れる */
      this.requirement = null
      /** @type {Draw | null} レンダラーが、要素を作ったときに入れる */
      this.draw = null
      this.internals = formAssociated ? this.attachInternals() : null
    }

    createRenderRoot() {
      if (!shadow) return this
      const root = super.createRenderRoot()
      if (root instanceof ShadowRoot) adoptStyles(root, [unsafeCSS(css)])
      return root
    }

    /** フォームが空に戻されたとき（フォームに加わる部品だけ、ブラウザーが呼ぶ） */
    formResetCallback() {
      reset?.(this, this.internals)
    }

    render() {
      const { requirement, draw } = this
      if (requirement === null || draw === null) return nothing
      /** @type {Tools} */
      const tools = {
        html,
        nothing,
        repeat,
        ref,
        draw,
        // 要素は、レンダラーが鍵で使い回している。ここは、要素そのものを鍵にして、同じ要素を動かさずに並べ直す
        drawAll: (requirements) => repeat(requirements.map(draw), itself, itself),
        emit: (type, detail) => { this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail })) },
        host: this,
        internals: this.internals,
      }
      return /** @type {(requirement: Requirement, tools: Tools) => unknown} */ (declared.render)(requirement, tools)
    }
  }
}
