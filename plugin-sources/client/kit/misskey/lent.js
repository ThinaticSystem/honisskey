/**
 * ホストから借りる物（adapter/misskey.contract.js の part・tips・dialog）を、部品につなぐ。どの定義の部品も、ここを通る。
 *
 * - アバターと名前: 面の影の木の中には <slot> を置き、面の要素（影の木を持つ要素）の子に span を足して、そこへホストの部品を描かせる。
 *   本家の CSS は影の木の中に届かないが、面の要素の子には届く。行が消えたら、部品と span を外す。文書から外れただけ（ホストがページを控えている）なら、残す
 * - 知らない利用者なら、ただの丸い絵と、ただの文字を出す
 * - 利用者の控え・ヒントの保存・窓（プラグインを切ると、ホストが閉じる）はプラグインごと。ライブラリは、全部のプラグインで 1 つなので、面を入れる要素ごとに覚える（lendTo）
 * NOTE: 名前（honiplug-lent）は、この部品の中だけで使う
 */
import { drawAvatarMarks } from './avatar-mark.js'

/**
 * @typedef {import('../../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {Pick<MisskeyHost, 'part' | 'tips' | 'dialog'>} Lender
 * @typedef {{ name: 'userName', userId: string, text: string }} NameSpec
 * @typedef {{ name: 'avatar', userId: string, link: boolean, preview: boolean, picture: string | null, page: string | null, label: string, marks: readonly
 *   string[] }} AvatarSpec
 *   picture から後は、部品を借りられないときに出す、ただの絵の分
 * @typedef {NameSpec | AvatarSpec} Spec
 */

/** @type {WeakMap<Node, Lender>} */
const lenders = new WeakMap()

/** @param {Node} container 面を入れる要素 @param {Lender} lender そのプラグインの口 */
export function lendTo(container, lender) {
  lenders.set(container, lender)
}

/** @param {Node} element @returns {Lender | null} 要素から親へ（影の木の境は host へ）たどって、面を入れる要素に覚えた口を探す */
export function lenderAt(element) {
  for (let node = /** @type {Node | null} */ (element); node !== null; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
    const found = lenders.get(node)
    if (found !== undefined) return found
  }

  return null
}

/**
 * @param {HTMLElement} element
 * @param {AvatarSpec} spec
 * @returns {Node[]} ただの丸い絵（本家の MkAvatar の根と同じ形の箱）
 */
function plainAvatar(element, { picture, page, label, marks }) {
  if (picture === null) return []

  const document = element.ownerDocument
  const box = document.createElement(page === null ? 'span' : 'a')
  box.className = page === null ? 'mk-avatar-box' : 'mk-avatar-link'
  if (page !== null) for (const [name, value] of [['href', page], ['title', label], ['aria-label', label]]) box.setAttribute(name, value)
  const image = document.createElement('img')
  image.className = 'mk-avatar'
  image.alt = ''
  image.draggable = false
  image.referrerPolicy = 'no-referrer'
  image.src = picture
  box.append(image)

  if (marks.length > 0) {
    const mark = document.createElement('div')
    mark.setAttribute('aria-hidden', 'true')
    box.append(mark)
    drawAvatarMarks(mark, marks)
  }

  return [box]
}

/** 借りた部品を入れる要素を、登録する（DOM の無い所では、何もしない） */
function define() {
  const registry = globalThis.customElements
  if (registry === undefined || registry.get('honiplug-lent') !== undefined) return

  let count = 0

  registry.define('honiplug-lent', class extends HTMLElement {
    /** @type {Spec | null} */
    #spec = null
    /** @type {Node | null} 置かれた影の木 */
    #root = null
    /** @type {{ key: string, span: HTMLSpanElement, handle: import('../../adapter/misskey.contract.js').PartHandle } | null} */
    #lent = null
    /** @type {string | null} いま出している、ただの絵か文字 */
    #plain = null

    set spec(/** @type {Spec} */ value) {
      this.#spec = value
      this.#draw()
    }

    connectedCallback() {
      // ホストの置き場に入ってから借りる
      queueMicrotask(() => { this.#draw() })
    }

    disconnectedCallback() {
      // 並べ替えと、ホストがページごと文書から外すのは、影の木から出ないので、残す
      queueMicrotask(() => { if (this.#root !== null && this.getRootNode() !== this.#root) this.#release() })
    }

    #release() {
      this.#lent?.handle.remove()
      this.#lent?.span.remove()
      this.#lent = null
      this.#plain = null
      this.replaceChildren()
    }

    #draw() {
      const root = this.getRootNode()
      const spec = this.#spec
      if (spec === null || !(root instanceof ShadowRoot)) return

      this.#root = root
      const key = spec.name === 'avatar' ? `${spec.userId} ${spec.link} ${spec.preview}` : spec.userId
      if (this.#lent?.key === key) return

      const lender = lenderAt(this)
      if (lender !== null) {
        const span = this.ownerDocument.createElement('span')
        count += 1
        span.slot = `honiplug-lent-${count}`
        if (spec.name === 'avatar') span.style.cssText = 'display: block; inline-size: 100%; block-size: 100%;'
        root.host.append(span)

        const handle = lender.part(
          span,
          spec.name,
          spec.name === 'avatar' ? { userId: spec.userId, link: spec.link, preview: spec.preview } : { userId: spec.userId },
        )

        if (handle !== null) {
          const slot = this.ownerDocument.createElement('slot')
          slot.name = span.slot
          this.#release()
          this.#lent = { key, span, handle }
          this.replaceChildren(slot)
          return
        }

        span.remove()
      }

      const plain = JSON.stringify(spec)
      if (this.#lent === null && this.#plain === plain) return

      this.#release()
      this.#plain = plain
      this.replaceChildren(...(spec.name === 'avatar' ? plainAvatar(this, spec) : [spec.text]))
    }
  })
}

/**
 * @param {Spec} spec
 * @param {Pick<import('msie/adapter/dom.lit.js').Tools, 'html'>} tools
 * @returns {unknown} 借りた部品（借りられなければ、ただの絵か文字）
 */
export function lent(spec, { html }) {
  define()
  return html`<honiplug-lent class=${spec.name === 'avatar' ? 'mk-lent-face' : 'mk-lent-name'} .spec=${spec}></honiplug-lent>`
}
