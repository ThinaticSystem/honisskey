/**
 * Misskey の見た目の、選択肢 1 つの設定の部品（kit/misskey/choice.js の misskeyChoice）の、いつも折りたたむ選択肢（語彙の folded）と、開いた時の操作（onOpen）。
 * テスト用のページ（test-browser/page/foldedTrays.js。用紙トレイの、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const SURFACE = 'msie-surface'

/** いつも折りたたむ選択肢（語彙の folded）と、開いた時の操作（onOpen）。部品は、操作の名前も題材も見ず、印を読むだけ */
describe('Misskey の見た目の、いつも折りたたむ選択肢と、開いた時の操作を、用紙トレイの定義で（ヘッドレス Chromium）', () => {
  const HEADER = '用紙トレイ'
  const TRAYS = [{ id: 'top', label: '上段' }, { id: 'manual', label: '手差しトレイ（はがきと封筒と厚紙の印刷に使う、手前の引き出し）' }]
  /** @param {Page} page */
  const folder = (page) => page.locator(SURFACE).first().getByRole('button', { name: new RegExp(`^${HEADER}`) })

  /** @param {Page} page */
  const radios = (page) => page.getByRole('radiogroup', { name: HEADER }).getByRole('radio')

  /** @param {Page} page @returns {Promise<string>} フォーカスのある要素の、役と文字 */
  const focused = (page) => page.evaluate(() => {
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    return active instanceof HTMLButtonElement ? `button ${(active.textContent ?? '').replace(/\s+/g, ' ').trim()}` : active?.localName ?? ''
  })

  test('選択肢が 1 つで、名前が短くても、折りたたみになる。開いた時の操作の口は、描かない。見出しの下は、選んでいる選択肢の全文', async (t) => {
    const { page, pageErrors } = await openPage(t, 'foldedTrays', { page: { trays: [] } })

    await folder(page).waitFor()
    assert.equal(await folder(page).getAttribute('aria-expanded'), 'false')
    assert.equal(await radios(page).count(), 0)
    assert.equal(await page.getByRole('button', { name: '用紙トレイを読み直す', exact: true }).count(), 0)
    assert.equal(await page.locator('.mk-folder-caption').evaluate((caption) => caption.tooltipText()), '自動')
    assert.deepEqual(pageErrors, [])
  })

  test('開くと、開いた時の操作を実行して、選択肢が並ぶ（待ちの窓も、済んだ印も、出ない）。キーボードだけで開いて、全文の選択肢を選べる', async (t) => {
    const { page, pageErrors } = await openPage(t, 'foldedTrays', { page: { trays: TRAYS } })

    await folder(page).waitFor()
    assert.equal(await radios(page).count(), 0)

    await folder(page).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('radio', { name: TRAYS[1].label, exact: true }).waitFor()
    assert.equal(await radios(page).count(), TRAYS.length + 1)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await focused(page), `button ${HEADER} 自動`)

    await page.keyboard.press('Tab')
    for (const tray of TRAYS) {
      await page.keyboard.press('ArrowDown')
      await folder(page).filter({ hasText: tray.label }).waitFor()
      // どの選択肢の並びも、実行中でなくなるまで
      await page.locator('[role=radiogroup][aria-disabled="true"]').first().waitFor({ state: 'detached' })
    }

    assert.equal(await page.getByRole('radio', { name: TRAYS[1].label, exact: true }).isChecked(), true)

    // 長い名前でも、丸は縮まない（どの選択肢も、同じ大きさの丸）
    await page.setViewportSize({ width: 320, height: 700 })
    const marks = await page
      .locator('.mk-radio-mark')
      .evaluateAll((elements) => elements.map((element) => `${element.getBoundingClientRect().width}x${element.getBoundingClientRect().height}`))

    assert.deepEqual([...new Set(marks)], [marks[0]])
    assert.deepEqual(pageErrors, [])
  })

  test('開くたびに、実行し直す。断られると、誤りの窓が出て、閉じると、フォーカスは見出しに残る。折りたたみは開いたまま', async (t) => {
    const { page, pageErrors } = await openPage(t, 'foldedTrays', { page: { trays: TRAYS, denied: true } })
    const alert = page.getByRole('alertdialog', { name: '用紙トレイを読めません' })

    await folder(page).waitFor()
    await folder(page).focus()
    await page.keyboard.press('Enter')
    await alert.getByText('用紙トレイを読めません', { exact: true }).waitFor()
    await page.keyboard.press('Enter')
    await alert.waitFor({ state: 'hidden' })

    assert.equal(await focused(page), `button ${HEADER} 自動`)
    assert.equal(await folder(page).getAttribute('aria-expanded'), 'true')

    // 閉じて、開き直すと、もう 1 度実行する（今度は通る）
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.getByRole('radio', { name: TRAYS[1].label, exact: true }).waitFor()
    assert.deepEqual(pageErrors, [])
  })
})
