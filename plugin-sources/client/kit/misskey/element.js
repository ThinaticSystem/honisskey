/**
 * 部品の要素への、小さい手助け
 */

/** @param {HTMLElement} host 部品の要素。描き直させる（部品の中だけの様子が変わったとき） */
export const redraw = (host) => { if ('requestUpdate' in host && typeof host.requestUpdate === 'function') host.requestUpdate() }

/**
 * 部品が自分で作る影の木の CSS。文書ごとに 1 つだけ作り、同じものを使い回す
 * @param {string} css
 * @returns {(document: Document) => CSSStyleSheet}
 */
export function sharedSheet(css) {
  /** @type {WeakMap<Document, CSSStyleSheet>} */
  const sheets = new WeakMap()
  return (document) => {
    const known = sheets.get(document)
    if (known !== undefined) return known

    const Sheet = document.defaultView?.CSSStyleSheet ?? CSSStyleSheet
    const sheet = new Sheet()
    sheet.replaceSync(css)
    sheets.set(document, sheet)

    return sheet
  }
}
