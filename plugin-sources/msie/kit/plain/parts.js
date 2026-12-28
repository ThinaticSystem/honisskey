/**
 * 素の DOM で書いた部品（Lit も、ほかのライブラリも使わないカスタム要素）。区画（子を持つ部品）と、実行。
 * 部品の約束（adapter/dom.contract.js）を、手で書いた例。読み込むのは、約束として公開されているもの（adapter/dom.contract.js）だけ。
 * どの要件に選ぶかは、スタイルの側（style.js）が書く。
 *
 * クラスは、関数の中で作る（Node で読み込んでも落ちないため。HTMLElement は、ブラウザーにしか無い）。
 * どちらの部品も、影の木を持たず、要件を受け取ったその場で描き終える（updateComplete は持たない）。
 * 要素は、最初の要件を受け取ったときに作る（カスタム要素は、作られた時点で、子や属性を持てない）。
 */
import { TOGGLED, refusalLines } from '../../adapter/dom.contract.js'

/**
 * @typedef {import('../../adapter/dom.contract.js').Draw} Draw
 * @typedef {import('../../adapter/dom.contract.js').ZoneRequirement} ZoneRequirement
 * @typedef {import('../../adapter/dom.contract.js').RunRequirement} RunRequirement
 */

/**
 * 入れ物の子を、渡した要素の並びにする。もう正しい所にある要素は、動かさない。
 * 外して入れ直すと、中の入力のフォーカスが外れるので、要らなくなった要素を先に外してから、足りない所へだけ差し込む。
 * @param {Element} container 子が、要素だけの入れ物
 * @param {readonly Element[]} elements
 */
function arrange(container, elements) {
  const kept = new Set(elements)
  for (const child of [...container.children]) {
    if (!kept.has(child)) child.remove()
  }
  elements.forEach((element, index) => {
    if (container.children[index] !== element) container.insertBefore(element, container.children[index] ?? null)
  })
}

/**
 * @param {string} name 要素の名前
 * @param {string} className
 * @returns {HTMLElement}
 */
function create(name, className) {
  const element = document.createElement(name)
  element.className = className
  return element
}

/** @param {Element} element @param {string} name @param {string | null} value null なら、属性を外す */
function setAttribute(element, name, value) {
  if (value === null) element.removeAttribute(name)
  else element.setAttribute(name, value)
}

/** 区画の部品の CSS。面の影の木に入る（影の木を持たない部品なので）。色は、面が決めた変数を使う */
export const PLAIN_ZONE_CSS = `
.plain-zone { margin-block: 0 3.5rem; }
.plain-zone-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; margin-block-end: 1rem; }
.plain-zone-head > h2 { flex: 1 1 auto; margin: 0; padding: 0; border: 0; font-size: 1.5rem; }
.plain-zone-beside { display: contents; }
.plain-zone-body > :last-child > :is(section, form) { margin-block-end: 0; }
`

/**
 * 区画。見出し付きの区切り。役目を果たし終えた区画は、名前のボタンで開閉できる（押されたら、TOGGLED を返すだけ。開閉は、次に入る要件の open を写す）。
 * 子（見出しの行に置くものと、中身）は、draw で受け取った要素を、そのまま置く。
 * @returns {CustomElementConstructor}
 */
export const plainZoneElement = () => class extends HTMLElement {
  /** @type {ZoneRequirement | null} */
  #requirement = null
  /** @type {{ section: HTMLElement, head: HTMLElement, heading: HTMLElement, toggle: HTMLElement, beside: HTMLElement, body: HTMLElement } | null} */
  #made = null

  /** @type {Draw | null} レンダラーが、要素を作ったときに入れる */
  draw = null

  get requirement() {
    return this.#requirement
  }

  /** レンダラーが、描き直しのたびに入れる */
  set requirement(next) {
    this.#requirement = next
    if (next !== null && this.draw !== null) this.#render(next, this.draw)
  }

  #make() {
    const toggle = create('button', '')
    toggle.setAttribute('type', 'button')
    toggle.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent(TOGGLED, { bubbles: true, composed: true, detail: { key: this.#requirement?.key } }))
    })
    const made = {
      section: create('section', 'plain-zone'),
      head: create('div', 'plain-zone-head'),
      heading: create('h2', ''),
      toggle,
      beside: create('div', 'plain-zone-beside'),
      body: create('div', 'plain-zone-body'),
    }
    made.head.append(made.heading, made.beside)
    this.append(made.section)
    return made
  }

  /** @param {ZoneRequirement} requirement @param {Draw} draw */
  #render(requirement, draw) {
    const { section, head, heading, toggle, beside, body } = this.#made ??= this.#make()
    const { id, name, purpose, foldable, open } = requirement
    heading.id = `${id}-heading`
    body.id = `${id}-body`
    setAttribute(section, 'aria-labelledby', name === null ? null : heading.id)
    setAttribute(heading, 'title', purpose)
    if (foldable) {
      toggle.textContent = name
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
      toggle.setAttribute('aria-controls', body.id)
      // 同じボタンを置いたままにする（開閉のたびに作り直すと、押したボタンから、フォーカスが外れる）
      if (toggle.parentNode !== heading) heading.replaceChildren(toggle)
    } else {
      heading.textContent = name
    }
    body.hidden = !open
    arrange(section, name === null ? [body] : [head, body])
    arrange(beside, open ? (requirement.beside ?? []).map(draw) : [])
    arrange(body, requirement.children.map(draw))
  }
}

/**
 * 実行。フォームを送信するボタン（form 要素の中の、送信のボタン）。
 * 補助の説明は、見えない要素にして、説明として指す先（ものの中身の id）と一緒に、ボタンに結び付ける。
 * 押せない理由は、約束の関数（refusalLines）で文にして、title に足し、説明を結び付けているボタンでは、見えない要素にして、その説明にも足す。
 * @returns {CustomElementConstructor}
 */
export const plainRunElement = () => class extends HTMLElement {
  /** @type {RunRequirement | null} */
  #requirement = null
  /** @type {{ button: HTMLButtonElement, purpose: HTMLElement, refusal: HTMLElement } | null} */
  #made = null

  /** @type {Draw | null} レンダラーが入れる。実行は、子を持たないので、使わない */
  draw = null

  get requirement() {
    return this.#requirement
  }

  set requirement(next) {
    this.#requirement = next
    if (next !== null) this.#render(next)
  }

  #make() {
    const made = { button: document.createElement('button'), purpose: document.createElement('span'), refusal: document.createElement('span') }
    made.purpose.hidden = true
    made.refusal.hidden = true
    this.append(made.button)
    return made
  }

  /** @param {RunRequirement} requirement */
  #render({ id, name, purpose, enabled, refusal, busy, describedBy }) {
    const made = this.#made ??= this.#make()
    const reason = refusal === null ? null : refusalLines(refusal).join('\n')
    made.purpose.id = `${id}-purpose`
    made.purpose.textContent = purpose
    made.refusal.id = `${id}-refusal`
    made.refusal.textContent = reason
    const described = [...describedBy, ...(purpose === null ? [] : [made.purpose.id])]
    // 押せない理由は、説明を結び付けているボタンでだけ、見えない要素にして結び付ける。結び付けていないボタンでは、title が、そのまま説明になる
    const linked = reason !== null && described.length > 0
    arrange(this, [made.button, ...(purpose === null ? [] : [made.purpose]), ...(linked ? [made.refusal] : [])])
    made.button.textContent = name
    made.button.disabled = !enabled
    setAttribute(made.button, 'aria-disabled', busy ? 'true' : null)
    setAttribute(made.button, 'title', [...(purpose === null ? [] : [purpose]), ...(reason === null ? [] : [reason])].join('\n') || null)
    setAttribute(made.button, 'aria-describedby', [...described, ...(linked ? [made.refusal.id] : [])].join(' ') || null)
  }
}
