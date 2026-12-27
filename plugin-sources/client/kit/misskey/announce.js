/**
 * 済んだことを、読み上げへ知らせる。文書に 1 つだけの、控えめな（polite）生きた区画に、文を書く（見えている要素を読ませるより、確かに読まれる。
 * 面の影の木の中ではなく、文書の body に置く: 押した口が、反対の側の口に替わって、消えても、区画は残る）。見た目には、出さない。
 * プラグインの画面側のコードは、文書の出来事 interactive-ui:announce（detail は文）で頼める。
 */

/** 押した口の読み上げと重ならないように、少し待つ長さ */
const SETTLE_IN_MS = 500

/** @type {HTMLElement | null} */
let region = null
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null

/** @returns {HTMLElement} 生きた区画。無ければ（文書から外されていれば）、作って、body に置く */
function regionOf() {
  if (region !== null && region.isConnected) return region
  region = document.createElement('div')
  region.setAttribute('aria-live', 'polite')
  region.setAttribute('aria-atomic', 'true')
  // 見た目は隠し、読み上げには残す
  region.style.cssText = 'position: absolute; clip-path: inset(50%); overflow: hidden; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; border: 0; white-space: nowrap;'
  document.body.append(region)
  return region
}

/** @param {string} text 知らせる文 */
export function announce(text) {
  const element = regionOf()
  if (timer !== null) clearTimeout(timer)
  element.textContent = ''
  timer = setTimeout(() => { element.textContent = text }, SETTLE_IN_MS)
}

// 束の違う画面側のコード（プラグイン）からの依頼も、同じ区画で読む（後から頼んだ文が勝つ）。このモジュールは束の外から読み込めないので、文書の出来事で受ける
globalThis.document?.addEventListener?.('interactive-ui:announce', (event) => { announce(String(/** @type {CustomEvent} */ (event).detail)) })
