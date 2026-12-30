/**
 * 主の色の口に、乗せる・押すときの背景が、本家の MkButton（components/MkButton.vue の .primary と .gradate）と同じことの確かめ。
 * 部品の CSS そのものを使うために、描かれた面の影の木に、同じ class の口を置いて、乗せる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const THEMES = {
  明: {
    '--MI_THEME-accent': '#86b300',
    '--MI_THEME-buttonGradateA': '#86b300',
    '--MI_THEME-buttonGradateB': '#4ab300',
    '--MI_THEME-buttonHoverBg': 'rgba(0, 0, 0, 0.1)',
    '--MI_THEME-buttonBg': 'rgba(0, 0, 0, 0.05)',
  },
  暗: {
    '--MI_THEME-accent': '#b48fe0',
    '--MI_THEME-buttonGradateA': '#c06fd8',
    '--MI_THEME-buttonGradateB': '#7d8fe8',
    '--MI_THEME-buttonHoverBg': 'rgba(255, 255, 255, 0.1)',
    '--MI_THEME-buttonBg': 'rgba(255, 255, 255, 0.05)',
  },
}
const lighter = (/** @type {string} */ name) => `hsl(from var(${name}) h s calc(l + 5))`
/** 本家の MkButton の、乗せた・押したときの背景 */
const PRIMARY = lighter('--MI_THEME-accent')
const GRADATE = `linear-gradient(90deg, ${lighter('--MI_THEME-buttonGradateA')}, ${lighter('--MI_THEME-buttonGradateB')})`

/**
 * @param {Page} page
 * @param {string} markup
 * @returns {Promise<void>} 描かれた面の影の木の中に、口を 1 つ置く
 */
const place = (page, markup) => page.evaluate((html) => {
  const root = /** @type {Element} */ (document.querySelector('msie-surface')).shadowRoot
  const holder = Object.assign(document.createElement('div'), { id: 'probe', innerHTML: html })
  root?.querySelector('#probe')?.remove()
  root?.append(holder)
}, markup)

/**
 * @param {Page} page
 * @param {string} expected
 * @returns {Promise<{ color: string, image: string }>} その CSS の値を、計算した背景
 */
const computed = (page, expected) => page.evaluate((value) => {
  const probe = document.body.appendChild(Object.assign(document.createElement('div'), { style: `background: ${value}` }))
  const style = getComputedStyle(probe)
  const found = { color: style.backgroundColor, image: style.backgroundImage }
  probe.remove()

  return found
}, expected)

/** @param {Page} page @returns {Promise<{ color: string, image: string }>} 置いた口の、いまの背景（切り替えの 0.1 秒を待ってから） */
async function backgroundOf(page) {
  await page.waitForTimeout(250)
  return page
    .locator('#probe button')
    .evaluate((button) => ({ color: getComputedStyle(button).backgroundColor, image: getComputedStyle(button).backgroundImage }))
}

const PLACES = [
  [
    'ページの行の口',
    'factNotices',
    (/** @type {string} */ attribute) =>
      `<div class="mk-row"><div class="mk-row-actions"><button type="button" class="mk-button mk-run mk-gradate" ${attribute}>KT</button></div></div>`,
    PRIMARY,
  ],
  [
    'ページの口',
    'factNotices',
    (/** @type {string} */ attribute) => `<button type="button" class="mk-button mk-run mk-gradate" ${attribute}>始める</button>`,
    GRADATE,
  ],
  [
    '利用者のページの頭の口',
    'attachedLibrary',
    (/** @type {string} */ attribute) =>
      `<div class="mk-attached mk-attached-form"><div class="mk-row-actions"><button type="button" class="mk-run mk-gradate" \
${attribute}>KT</button></div></div>`,
    PRIMARY,
  ],
]

describe('主の色の口に乗せる・押すと、本家の MkButton と同じ明るさになる（ヘッドレス Chromium）', () => {
  for (const [place_, fixture, markup, expected] of PLACES) {
    test(`${place_}（明・暗のテーマ）`, async (t) => {
      const { page } = await openPage(t, fixture)
      if (fixture === 'attachedLibrary') await page.evaluate(() => globalThis.testControl && null)

      for (const [theme, variables] of Object.entries(THEMES)) {
        await page.evaluate((values) => {
          for (const [name, value] of Object.entries(values)) document.documentElement.style.setProperty(name, value)
        }, variables)
        await place(page, markup(''))
        const rest = await backgroundOf(page)
        await page.locator('#probe button').hover()
        const hovered = await backgroundOf(page)

        assert.deepEqual(hovered, await computed(page, expected), `${theme}・乗せる`)
        assert.notDeepEqual(hovered, rest, `${theme}・乗せると変わる`)

        await page.mouse.down()
        assert.deepEqual(await backgroundOf(page), hovered, `${theme}・押している間`)

        await page.mouse.up()
        await page.mouse.move(0, 0)
      }
    })

    test(`${place_}: 実行の途中の口と、押せない口の見え方は、主の色の決まりで変えない`, async (t) => {
      const { page } = await openPage(t, fixture)
      await page.evaluate((values) => { for (const [name, value] of Object.entries(values)) document.documentElement.style.setProperty(name, value) }, THEMES.明)
      const bright = await computed(page, expected)

      for (const attribute of ['aria-disabled="true"', 'disabled']) {
        await place(page, markup(attribute))
        await page.locator('#probe button').hover({ force: true })
        assert.notDeepEqual(await backgroundOf(page), bright, attribute)
        await page.mouse.move(0, 0)
      }
    })
  }
})
