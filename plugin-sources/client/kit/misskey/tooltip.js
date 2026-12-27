/**
 * 口の吹き出し。出すのはホストの口（tooltip。本家の v-tooltip と同じ箱・同じ間）で、ここは口に 1 度だけ付ける。
 * ホストにその口が無ければ、部品は title 属性（ブラウザーの吹き出し）のままにする
 */

/** @type {((element: HTMLElement, text: () => string | null) => void) | null} */
let port = null
/** @type {WeakSet<Element>} */
const attached = new WeakSet()

/**
 * 組み立てる側（host/misskey.js）が、ホストの口を渡す。
 * @param {((element: HTMLElement, text: () => string | null) => void) | undefined} attach
 */
export function followTooltip(attach) {
  port = attach ?? null
}

/** @returns {boolean} ホストが吹き出しを出すか（真なら、部品は title を書かない） */
export const hostHasTooltip = () => port !== null

/**
 * 口に、ホストの吹き出しを付ける（lit の ref に渡せる形。要素でない値は無視する）。文は、出すたびに読み上げの名前（aria-label）から読むが、text を渡せばそれを使う
 * @param {Element | undefined} element
 * @param {() => string | null} [text]
 */
export function attachTooltip(element, text) {
  if (port === null || !(element instanceof HTMLElement) || attached.has(element)) return
  attached.add(element)
  port(element, text ?? (() => element.getAttribute('aria-label')))
}
