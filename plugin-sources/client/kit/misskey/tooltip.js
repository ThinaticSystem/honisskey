/**
 * 口の吹き出し。出すのはホストの口（tooltip。本家の v-tooltip と同じ箱・同じ間）で、ここは口に 1 度だけ付ける。
 */

/** @type {import('../../adapter/misskey.contract.js').MisskeyHost['tooltip']} */
let port
/** @type {WeakSet<Element>} */
const attached = new WeakSet()

/**
 * 組み立てる側（host/misskey.js）が、ホストの口を渡す。
 * @param {import('../../adapter/misskey.contract.js').MisskeyHost['tooltip']} attach
 */
export function followTooltip(attach) {
  port = attach
}

/**
 * 口に、ホストの吹き出しを付ける（lit の ref に渡せる形。要素でない値は無視する）。文は、出すたびに読み上げの名前（aria-label）から読むが、text を渡せばそれを使う
 * @param {Element | undefined} element
 * @param {() => string | null} [text]
 */
export function attachTooltip(element, text) {
  if (!(element instanceof HTMLElement) || attached.has(element)) return
  attached.add(element)
  port(element, text ?? (() => element.getAttribute('aria-label')))
}
