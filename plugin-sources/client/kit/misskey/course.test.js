/**
 * Misskey の見た目の、成り行きの窓（kit/misskey/course.js）が、題材に依らず、操作に同じに当たること。
 * テスト用のページ instantRefusal と bakery を、実際のヘッドレス Chromium で開く。通信しない。
 * 窓そのもの（見た目・開閉の動き・フォーカスの閉じ込め）は、ホストの持ち分。ここの窓は、偽のホストの窓（host/misskey.fixture.js の fakeWindows）
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {import('playwright-core').Locator} Locator
 */

/**
 * @param {Page | Locator} scope
 * @param {string} name
 * @returns {Locator}
 */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
/**
 * 済んだ印の窓が自分で閉じる時計（1 秒。kit/misskey/course.js の DONE_SHOWN_IN_MS）を、テストが放すまで止める。
 * 行の描き直しが 1 秒より遅い機械では、行が消えたのを見る前に窓が閉じてしまうため
 */
const HELD_DONE = `{
  const native = setTimeout
  const waiting = []
  globalThis.setTimeout = (run, delay, ...rest) => (delay === 1000 ? waiting.push(run) : native(run, delay, ...rest))
  globalThis.closeDone = () => { for (const run of waiting.splice(0)) run() }
}`

describe('押した瞬間に断る操作（通信も待ちも無い）', () => {
  test('実行の途中の姿を 1 度も描けずに終わっても、誤りの窓が出て、作者の文が読める', async (t) => {
    const opened = await openPage(t, 'instantRefusal')
    const { page } = opened
    await button(page, '押す').click()
    const window = page.getByRole('alertdialog', { name: 'この操作は、いまは使えません', exact: true })
    await window.getByText('この操作は、いまは使えません', { exact: true }).waitFor()
    await button(window, 'わかった').click()
    await window.waitFor({ state: 'detached' })

    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('何行かの文言は、本家の窓（MkDialog）と同じに、1 行目が題、残りが文。1 行だけなら、題は無い', async (t) => {
    const { page } = await openPage(t, 'instantRefusal')
    for (const [name, title, body] of [['始める', '始められませんでした', '接続の準備に失敗しました'], ['押す', null, 'この操作は、いまは使えません']]) {
      await button(page, name).click()
      const window = page.getByRole('alertdialog', { name: title ?? body, exact: true })
      await window.getByText(body, { exact: true }).waitFor()
      assert.deepEqual(await window.locator('.mk-window-text > *').allInnerTexts(), title === null ? [body] : [title, body])
      await button(window, 'わかった').click()
      await window.waitFor({ state: 'detached' })
    }
  })
})

describe('待ちの印の色（本家の MkLoading と同じ主の色。ヘッドレス Chromium）', () => {
  const ACCENTS = { 明: ['#86b300', 'rgb(134, 179, 0)'], 暗: ['#b48fe0', 'rgb(180, 143, 224)'] }

  for (const [theme, [accent, expected]] of Object.entries(ACCENTS)) {
    test(`画面の中の輪は、${theme}のテーマでも主の色`, async (t) => {
      const { page } = await openPage(t, 'instantRefusal')
      const color = await page.evaluate((value) => {
        document.documentElement.style.setProperty('--MI_THEME-accent', value)
        document.documentElement.style.setProperty('--MI_THEME-fg', '#777777')
        const root = /** @type {ShadowRoot} */ (/** @type {Element} */ (document.querySelector('msie-surface')).shadowRoot)
        const holder = Object.assign(document.createElement('div'), { innerHTML: '<div class="mk-loading"><div><svg></svg></div></div>' })
        root.append(holder)
        const found = getComputedStyle(/** @type {Element} */ (holder.querySelector('svg'))).color
        holder.remove()

        return found
      }, accent)

      assert.equal(color, expected, theme)
    })
  }
})

describe('行が消える操作の成り行き（ヘッドレス Chromium）', () => {
  test('行の「渡す」を押すと行は消えるが、済んだ印の窓は面に残って、済んだ印を見せてから自分で閉じる', async (t) => {
    const opened = await openPage(t, 'bakery', { moduleUrl: true, scripts: [HELD_DONE] })
    const { page } = opened
    const row = page.getByRole('article').filter({ hasText: 'メロンパン' })
    await button(row, '渡す').click()
    const window = page.getByRole('dialog', { name: '完了', exact: true })
    await window.getByRole('img', { name: '完了' }).waitFor()

    // 行が消えたあとも、済んだ印は出ている
    await row.waitFor({ state: 'detached' })
    await new Promise((resolve) => { setTimeout(resolve, 300) })
    assert.equal(await window.getByRole('img', { name: '完了' }).isVisible(), true)

    await page.evaluate(() => { globalThis.closeDone() })
    await window.waitFor({ state: 'detached' })
    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })
})
