/**
 * ホストが渡した置く先の要素に、dom アダプターの面を置く。
 */
import { MARKED } from 'msie/adapter/dom.contract.js'
import { dom } from 'msie/adapter/dom.js'

/**
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {{ place?: 'persistent', name?: string, site?: string, marked?: string | null }} Placed
 *   面の置かれる所（スタイルが、ここから部品を選ぶ）。marked は、設定の検索の結果が示す項目の鍵
 */

/**
 * 面を入れる、自分の入れ物を足す。dom アダプターは、置いた要素も、外す手段も返さないので、入れ物ごと外す。
 * ホストの口は、この入れ物に覚えさせる（置く先の要素が外された後も、面を生かすことがある。user-surface.js・kept-surface.js）。
 * @param {Element} container
 * @param {import('./registration.js').Assembly} assembly
 * @returns {HTMLElement}
 */
export function addHolder(container, { lend }) {
  const holder = document.createElement('div')
  lend?.(holder)
  container.append(holder)
  return holder
}

/**
 * 入れ物の中に、面を描く
 * @param {HTMLElement} holder addHolder の返した入れ物
 * @param {import('msie/core/app.js').Definition} definition 描く定義
 * @param {Registration} registration
 * @param {Placed} [placed]
 */
export function drawSurface(holder, definition, { identify, host, assembly }, { marked = null, ...placed } = {}) {
  if (marked !== null) holder.setAttribute(MARKED, marked)
  keepInClient(holder, host)
  // NOTE: ホストとの約束で、置く関数はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
  void dom({ container: holder, identify, style: assembly.style, ...placed }).mount(definition)
}

/**
 * 同じ origin へのリンクを、ふつうに押すか右クリックしたときの動き（置かれた画面で移る・メニュー）を、ホストに任せる。
 * ページを読み込み直すと、続いている処理（通話）が切れる。別の窓へ・保存するリンクと、ほかの origin へのリンクは、ブラウザーに任せる。
 * @param {Element} holder 面の影の木の中のリンクも、通った道から探す
 * @param {Pick<import('../misskey.contract.js').MisskeyHost, 'openLink'>} host
 * @returns {() => void} 聞くのをやめる関数
 */
export function keepInClient(holder, host) {
  /** @param {Event} event */
  const open = (event) => {
    // 本体の部品のリンク（MkA）は、自分で処理している
    if (!(event instanceof MouseEvent) || event.defaultPrevented) return
    if (event.type === 'click' && event.button !== 0) return

    const link = event.composedPath().find((node) => node instanceof HTMLAnchorElement && node.hasAttribute('href'))
    if (!(link instanceof HTMLAnchorElement) || (link.target !== '' && link.target !== '_self') || link.hasAttribute('download')) return

    const url = new URL(link.href)
    if (url.origin !== location.origin) return
    // 修飾キーの扱い（Shift はウィンドウ、ほかはブラウザー）は、本体が決める
    host.openLink(event, link, `${url.pathname}${url.search}${url.hash}`)
  }

  holder.addEventListener('click', open)
  holder.addEventListener('contextmenu', open)
  return () => {
    holder.removeEventListener('click', open)
    holder.removeEventListener('contextmenu', open)
  }
}
