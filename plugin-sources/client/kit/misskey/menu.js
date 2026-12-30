/**
 * 面の中に出す、小さいメニュー（本家の MkMenu の見た目）。右クリックの「リロード」（parts.js）と、ヒントの「…」（tip.js）が使う
 */

/** @type {WeakMap<HTMLElement, { opener: Element | null, listening: AbortController }>} 開いているメニューから、開く前にフォーカスのあった要素と、閉じるきっかけの見張りへ */
const openMenus = new WeakMap()

/**
 * メニューを、その位置に開いて、最初の項目へ、フォーカスを移す。メニューの外を押すか、フォーカスが外へ出たら、閉じる。
 * NOTE: popover は manual。auto は、右クリックの、ボタンを離した所で、ブラウザーが「外を押した」と見て、すぐ閉じる
 * @param {HTMLElement} menu
 * @param {{ x: number, y: number }} at 表示領域の中の位置（px）
 */
export function showMenu(menu, { x, y }) {
  hideMenu(menu, false)
  const root = menu.getRootNode()
  const listening = new AbortController()
  openMenus.set(menu, { opener: root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null, listening })
  menu.style.setProperty('--mk-menu-x', `${x}px`)
  menu.style.setProperty('--mk-menu-y', `${y}px`)
  menu.showPopover()
  menu.querySelector('button')?.focus()

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.composedPath().includes(menu)) hideMenu(menu, false)
    },
    { capture: true, signal: listening.signal },
  )

  menu.addEventListener(
    'focusout',
    (event) => {
      if (!(event.relatedTarget instanceof Node && menu.contains(event.relatedTarget))) hideMenu(menu, false)
    },
    { signal: listening.signal },
  )
}

/**
 * @param {HTMLElement} menu
 * @param {boolean} restoring 開く前にフォーカスのあった要素へ、フォーカスを戻すか（キーで閉じたときと、項目を選んだとき）
 */
export function hideMenu(menu, restoring) {
  const open = openMenus.get(menu)
  if (open === undefined) return

  openMenus.delete(menu)
  open.listening.abort()
  menu.hidePopover()
  if (restoring && open.opener instanceof HTMLElement) open.opener.focus()
}

/** @param {KeyboardEvent} event メニューの中の、キーの動き。上下の矢印と Home・End で、項目を移る。Esc と Tab は、メニューを閉じる */
export function moveInMenu(event) {
  const menu = event.currentTarget
  if (!(menu instanceof HTMLElement)) return

  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.stopPropagation()
    hideMenu(menu, true)
    return
  }

  const items = [...menu.querySelectorAll('[role=menuitem]')].flatMap((item) => (item instanceof HTMLElement ? [item] : []))
  const at = items.findIndex((item) => item === event.target)
  /** @type {Record<string, number>} */
  const targets = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }
  if (!Object.hasOwn(targets, event.key)) return

  event.preventDefault()
  items[targets[event.key]]?.focus()
}

/** 面の影の木に入る CSS（メニュー） */
export const MENU_CSS = `
.mk-menu {
  position: fixed; inset: auto; inset-block-start: var(--mk-menu-y, 0); inset-inline-start: var(--mk-menu-x, 0); margin: 0; padding: 8px 0; border: none;
  min-inline-size: 200px; max-inline-size: calc(100vw - 16px); box-sizing: border-box;
  color: var(--MI_THEME-fg, inherit); background: var(--MI_THEME-popup, var(--MI_THEME-panel)); border-radius: var(--MI-radius, 12px); \
box-shadow: 0 3px 12px rgb(0 0 0 / 0.2);
}
.mk-menu-item {
  display: flex; align-items: center; gap: 12px; inline-size: 100%; box-sizing: border-box; padding: 5px 16px; border: none; background: none;
  font: inherit; font-size: 0.9em; line-height: 20px; text-align: start; color: inherit; cursor: pointer;
}
.mk-menu-item:hover, .mk-menu-item:focus-visible { outline: none; color: var(--MI_THEME-accent); background: var(--MI_THEME-accentedBg, rgb(0 0 0 / 0.05)); }
`
