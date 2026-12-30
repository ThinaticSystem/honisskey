/**
 * ヒントの箱（状態の補助の説明）と、ヒントの保存（ホストの口 tips）が変わったら、節の並びを描き直させる印。
 * NOTE: 名前（honiplug-tip-watch）は、この部品の中だけで使う
 */
import { redraw } from './element.js'
import { lenderAt } from './lent.js'
import { hideMenu, moveInMenu, showMenu } from './menu.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').StateRequirement} StateRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * ヒントの箱（本家の MkTip）。閉じる口を押すと、その端末では、もう出さない。「…」の口は、全てのヒントを隠す項目だけのメニューを開く（本家と同じ項目）。
 * NOTE: 本家の「…」の口には、読み上げの名前が無い。ここは、名前（メニュー）を付ける。本家は、隠したあとに、済んだ印の窓を出すが、ここは、箱が消えるだけ
 * @param {StateRequirement} state 補助の説明を持つ状態
 * @param {Pick<Tools, 'html' | 'nothing' | 'host'>} tools
 * @returns {unknown}
 */
export function tip(state, { html, nothing, host }) {
  const tips = lenderAt(host)?.tips
  const key = state.atom
  if (state.purpose === null || tips === undefined || tips.isClosed(key)) return nothing

  const words = wordsFor(host)

  const gotIt = () => {
    tips.close(key)
    redraw(host)
  }

  /** @param {MouseEvent} event 「…」の口。メニューを、口の下に開く */
  const openMenu = (event) => {
    const button = event.currentTarget
    const menu = button instanceof HTMLElement ? button.parentElement?.querySelector('[popover]') : null
    if (!(button instanceof HTMLElement) || !(menu instanceof HTMLElement)) return
    const box = button.getBoundingClientRect()
    showMenu(menu, { x: box.left, y: box.bottom })
  }

  /** @param {MouseEvent} event メニューの項目。全てのヒントを隠す */
  const hideAll = (event) => {
    const menu = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('[popover]') : null
    if (menu instanceof HTMLElement) hideMenu(menu, false)
    tips.closeAll()
    redraw(host)
  }

  return html`<div class="mk-tip">
    <div class="mk-tip-title"><i class="ti ti-bulb" aria-hidden="true"></i> ${words.tip}:</div>
    <div class="mk-tip-text">${state.purpose.split('\n').map((line) => html`<div>${line}</div>`)}</div>
    <div class="mk-tip-buttons">
      <button type="button" class="mk-button mk-primary mk-small" @click=${gotIt}><i class="ti ti-check" aria-hidden="true"></i> ${words.gotIt}</button>
      <button
        type="button"
        class="mk-tip-more"
        aria-label=${words.menu}
        aria-haspopup="menu"
        @click=${openMenu}
      ><i class="ti ti-dots" aria-hidden="true"></i></button>
      <div class="mk-menu" popover="manual" role="menu" @keydown=${moveInMenu}>
        <button
          type="button"
          class="mk-menu-item mk-menu-danger"
          role="menuitem"
          @click=${hideAll}
        ><i class="ti ti-bulb-off" aria-hidden="true"></i>${words.hideAllTips}</button>
      </div>
    </div>
  </div>`
}

/** ヒントの保存を見る要素を、登録する（DOM の無い所では、何もしない） */
function define() {
  const registry = globalThis.customElements
  if (registry === undefined || registry.get('honiplug-tip-watch') !== undefined) return

  // 節の中のヒントを、保存が変わったら描き直させる。ページがホストの控えに入っている間は、見ない
  registry.define('honiplug-tip-watch', class extends HTMLElement {
    /** @type {(() => void) | null} */
    #off = null

    connectedCallback() {
      queueMicrotask(() => {
        const sections = /** @type {(Element & { requestUpdate?: () => void }) | null} */ (this.closest('honiplug-sections'))
        if (!this.isConnected || this.#off !== null) return
        this.#off = lenderAt(this)?.tips.watch(() => { sections?.requestUpdate?.() }) ?? null
        sections?.requestUpdate?.()
      })
    }

    disconnectedCallback() {
      this.#off?.()
      this.#off = null
    }
  })
}

/** @param {Pick<Tools, 'html'>} tools @returns {unknown} ヒントの保存を見る印（節の中に 1 つ置く） */
export function tipWatch({ html }) {
  define()
  return html`<honiplug-tip-watch></honiplug-tip-watch>`
}

/**
 * 面の影の木に入る CSS（ヒント）。写した本家の決まり:
 * - 縦に並べた部品のあいだ: style.scss の ._gaps_s（10px）
 * - ヒントの箱: components/global/MkTip.vue（padding 12px 14px・文字 90%・中は _gaps_s）。
 *   「わかった」は MkButton の inline・primary・rounded・small（幅の下限 100px・padding 6px 12px・文字 90%）。
 *   「…」は style.scss の ._button（padding・枠線・背景・角丸・高さの下限を持たない）に、padding 8px と、左の空き 4px
 */
export const TIP_CSS = `
honiplug-tip-watch { display: none; }
.mk-tip { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; font-size: 90%; color: var(--MI_THEME-infoFg); \
background: var(--MI_THEME-infoBg); border-radius: var(--MI-radius, 12px); }
.mk-tip-title { font-weight: bold; }
.mk-tip-buttons { display: flex; align-items: center; }
.mk-tip-more { display: inline-block; min-block-size: 0; margin: 0 0 0 4px; padding: 8px; border: none; border-radius: 0; background: none; font: inherit; \
color: inherit; cursor: pointer; }
.mk-tip-more:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-menu-danger { color: var(--MI_THEME-error); }
.mk-tip-text { display: flex; flex-direction: column; gap: 10px; }
button.mk-button.mk-small { display: inline-block; inline-size: auto; margin: 0; padding: 6px 12px; font-size: 90%; }
`
