/**
 * モゴモゴのページ（こちらのレンダラーが描いたもの）から、出ている文字と、口（役割と名前）を読む道具と、偽のホストが配る絵。
 * plugin.page.test.js（偽のホスト）と library.page.test.js が使う
 */

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {{ lines: string[], controls: string[] }} Scene 出ている文字（上から）と、口（「役割 名前」。上から）
 */

/** ページの面（どのページにも残る面は、place 属性を持つ） */
const SURFACE = 'msie-surface:not([place])'
/** 口として読む役割 */
const ROLES = new Set(['button', 'checkbox', 'radio', 'radiogroup', 'link', 'alertdialog'])
/** 書体の絵の字（私用の領域）。名前に混ざるので、除く */
const GLYPH = /[\uE000-\uF8FF]/gu

/** @param {string} text @returns {string} 絵の字を除いて、空白を詰めたもの */
const tidy = (text) => text.replace(GLYPH, '').replace(/\s+/g, ' ').trim()

/**
 * @param {Page} page
 * @returns {Promise<Scene>} 面に出ている文字（上から。1 行ずつ）と、支援技術へ公開されている口（「役割 名前」。上から）
 */
export async function shownScene(page) {
  const lines = await page.evaluate((selector) => {
    const shown = document.querySelector(selector)?.shadowRoot?.firstElementChild
    if (!(shown instanceof HTMLElement)) return []

    // 本体の部品が描いた名前は、差し込み口（slot）の向こうに在り、innerText に出ない。読む間だけ、口の手前に写す
    const copied = [...shown.querySelectorAll('slot')].map((slot) => {
      const text = document.createTextNode(slot.assignedElements().map((element) => /** @type {HTMLElement} */ (element).innerText).join(''))
      slot.before(text)
      return text
    })

    const found = shown.innerText.split('\n')
    for (const text of copied) text.remove()
    return found
  }, SURFACE)

  // 面の中だけの、支援技術向けの木（影の木の中も）。1 行に 1 つ、`- 役割 "名前" [状態]` の形で返る
  const snapshot = await page.locator(SURFACE).ariaSnapshot()
  const controls = snapshot.split('\n').flatMap((line) => {
    const found = /^\s*- (\w+)(?: "((?:[^"\\]|\\.)*)")?/.exec(line)
    return found === null || !ROLES.has(found[1]) ? [] : [`${found[1]} ${tidy((found[2] ?? '').replace(/\\(.)/g, '$1'))}`]
  })

  return { lines: lines.map(tidy).filter((line) => line !== ''), controls }
}

/** 絵文字の絵の代わり（中身の無い SVG） */
const EMPTY_SVG = Object.freeze({ type: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"/>' })
/**
 * 偽のホストが配るもの。本家のサーバーが配っている、絵文字の絵（Twemoji）の代わり。宣言が、Misskey の語彙の絵に使う 3 つ（🐰 🐶 🤐）と、アバターの印（🎶）だけ。
 * 土台の openPage の files に渡す（無いと、絵の要求が 404 になり、コンソールに誤りが出る）
 */
export const HOST_FILES = Object.freeze({
  '/twemoji/1f430.svg': EMPTY_SVG,
  '/twemoji/1f436.svg': EMPTY_SVG,
  '/twemoji/1f910.svg': EMPTY_SVG,
  '/twemoji/1f3b6.svg': EMPTY_SVG,
})
