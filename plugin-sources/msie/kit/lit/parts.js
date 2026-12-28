/**
 * 自分で LitElement を継いで書いた部品（part の宣言からレンダラーが作るクラスではない、ふつうの Lit の要素）。実行（ボタン）と、一行の入力。
 * 部品の約束（adapter/dom.contract.js）を、Lit の流儀で守った例。lit は読み込むが、レンダラーの内部は読み込まない（型だけを、adapter/dom.contract.js から読む）。
 * どの要件に選ぶかは、スタイルの側（style.js）が書く。
 *
 * - requirement は、Lit のプロパティ（属性にしない）。入るたびに、Lit が描き直す
 * - draw は、レンダラーが入れる、ただの項目。ここの部品は、子を持たないので、使わない
 * - 描き終わりは、Lit の要素がもともと持つ updateComplete
 * - 影の木は持たない（createRenderRoot が、要素そのものを返す）。ラベルと入力、説明の参照（id）、フォームの送信と値が、そのまま働く
 * クラスは、関数の中で作る（スタイルの宣言が、mount のときに、このファイルを遅れて読み込む）。
 */
import { LitElement, html, nothing } from 'lit'
import { refusalLines } from '../../adapter/dom.contract.js'

/**
 * @typedef {import('../../adapter/dom.contract.js').Draw} Draw
 * @typedef {import('../../adapter/dom.contract.js').RunRequirement} RunRequirement
 * @typedef {import('../../adapter/dom.contract.js').FieldRequirement} FieldRequirement
 */

/**
 * 実行。フォームを送信するボタン（form 要素の中の、送信のボタン。Enter と Space は、ボタンの元の働き）。
 * 押せない（enabled が偽）は disabled、実行の途中（busy）は aria-disabled。
 * 補助の説明は、見えない要素にして、説明として指す先（ものの中身の id）と一緒に、ボタンに結び付ける。
 * 押せない理由は、約束の関数（refusalLines）で文にして、title に足し、説明を結び付けているボタンでは、見えない要素にして、その説明にも足す。
 * @returns {CustomElementConstructor}
 */
export const ownLitRunElement = () => class extends LitElement {
  static properties = { requirement: { attribute: false } }

  constructor() {
    super()
    /** @type {RunRequirement | null} レンダラーが、描き直しのたびに入れる */
    this.requirement = null
    /** @type {Draw | null} レンダラーが、要素を作ったときに入れる */
    this.draw = null
  }

  createRenderRoot() {
    return this
  }

  render() {
    if (this.requirement === null) return nothing
    const { id, name, purpose, enabled, refusal, busy, describedBy } = this.requirement
    const purposeId = `${id}-purpose`
    const refusalId = `${id}-refusal`
    const reason = refusal === null ? null : refusalLines(refusal).join('\n')
    const described = [...describedBy, ...(purpose === null ? [] : [purposeId])]
    const linked = reason !== null && described.length > 0
    const title = [...(purpose === null ? [] : [purpose]), ...(reason === null ? [] : [reason])].join('\n')
    return html`<button ?disabled=${!enabled} aria-disabled=${busy ? 'true' : nothing} title=${title || nothing}
        aria-describedby=${[...described, ...(linked ? [refusalId] : [])].join(' ') || nothing}>${name}</button>
      ${purpose === null ? nothing : html`<span id=${purposeId} hidden>${purpose}</span>`}
      ${linked ? html`<span id=${refusalId} hidden>${reason}</span>` : nothing}`
  }
}

/**
 * 一行の入力の、input 要素の属性。入力のしかた（control.input）から決める
 * @type {Readonly<Record<'text' | 'integer' | 'number' | 'secret' | 'uri', { type: string, inputmode?: string, autocomplete?: string, step?: string }>>}
 */
const LINE_INPUT = Object.freeze({
  text: { type: 'text' },
  integer: { type: 'number', inputmode: 'numeric' },
  number: { type: 'number', inputmode: 'decimal', step: 'any' },
  secret: { type: 'password', autocomplete: 'off' },
  uri: { type: 'url', inputmode: 'url' },
})

/**
 * 一行の入力。ラベルと、入力欄と、不正の文言。入力欄は、項目名を name に持ち、フォームの値に加わる（値は、入力欄そのものが持つ。フォームが空に戻されれば、空に戻る）。
 * 不正のある入力欄には aria-invalid を付け、不正の文言を、説明として結び付ける。Enter での送信は、入力欄の元の働き。
 * 一行の入力のほかの要件（選択、真偽、複数行、ファイルでも渡せる入力）には、選ばない（スタイルの条件 line で絞る）。
 * クラス（own-field・own-field-error）の見た目は、スタイルの宣言（style.js）の css が持つ（影の木を持たない部品の CSS は、面に入れるので、宣言に書く）。
 * @returns {CustomElementConstructor}
 */
export const ownLitFieldElement = () => class extends LitElement {
  static properties = { requirement: { attribute: false } }

  constructor() {
    super()
    /** @type {FieldRequirement | null} レンダラーが、描き直しのたびに入れる */
    this.requirement = null
    /** @type {Draw | null} レンダラーが、要素を作ったときに入れる */
    this.draw = null
  }

  createRenderRoot() {
    return this
  }

  render() {
    if (this.requirement === null || this.requirement.control.form !== 'line') return nothing
    const { id, key, label, messages, control } = this.requirement
    const input = LINE_INPUT[control.input]
    const errorId = `${id}-error`
    return html`<div class="own-field">
      <label for=${id}>${label}</label>
      <input id=${id} name=${key} type=${input.type} inputmode=${input.inputmode ?? nothing} autocomplete=${input.autocomplete ?? nothing}
        min=${control.min ?? nothing} max=${control.max ?? nothing} step=${input.step ?? nothing}
        aria-invalid=${messages.length > 0 ? 'true' : nothing} aria-describedby=${messages.length > 0 ? errorId : nothing}>
      ${messages.length > 0 ? html`<p id=${errorId} class="own-field-error">${messages.join(' ')}</p>` : nothing}
    </div>`
  }
}
