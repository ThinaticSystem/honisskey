/**
 * 済んだが、済むと成り立つことが成り立っていない操作（要素の ensured: false）を、Misskey の見た目の部品が、「実行の途中」とも「済んだ」とも扱わないこと。
 * テスト用のページ（test-browser/page/rollCall.js。点呼の、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない。
 * 確かめること: 待ちの窓が閉じて残らず、済んだ印の窓・誤りの窓・読み上げの、どれも出さないこと。面を生かしている間（小窓が閉じた後）も、同じこと。
 * 次の 1 回が成り立てば、済んだことを読み上げること
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

/** 読み上げは、済んだ少し後（kit/misskey/announce.js の SETTLE_IN_MS = 500ms）に出る。出ないことを見るので、それより長く待つ */
const QUIET_IN_MS = 1_500

/**
 * @param {import('node:test').TestContext} t
 * @param {'user' | 'persistent'} place
 * @returns {ReturnType<typeof openPage>} 開いたページ。出た窓の名前と、読み上げの区画の文を、ページの中で覚える
 */
async function openRoll(t, place) {
  const opened = await openPage(t, 'rollCall', { page: { place } })
  await opened.page.evaluate(() => {
    const windows = new Set()
    const said = new Set()
    Object.assign(globalThis, { windows, said })

    new MutationObserver(() => {
      for (const dialog of document.querySelectorAll('dialog[open]')) windows.add(dialog.getAttribute('aria-label'))
      const text = document.querySelector('body > [aria-live="polite"]')?.textContent
      if (text) said.add(text)
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  })

  return opened
}

/** @param {Page} page @returns {Promise<{ windows: string[], said: string[] }>} 開いてから出た窓の名前と、読み上げた文 */
const shown = (page) => page.evaluate(() => ({ windows: [...globalThis.windows], said: [...globalThis.said] }))
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

describe('済んだが、成り立っていない操作（ensured: false）の、Misskey の見た目（ヘッドレス Chromium）', () => {
  for (const [kind, name] of /** @type {const} */ ([['値を返さない操作', '確認する'], ['値を返す操作', '時刻を記録する']])) {
    for (const [where, away] of /** @type {const} */ ([['小窓に添えた面', false], ['小窓が閉じて、生かしてある面', true]])) {
      test(`${where}の、${kind}: 待ちの窓が閉じて残らず、済んだ印・誤りの窓・読み上げは、出さない`, async (t) => {
        const { page, pageErrors, consoleErrors } = await openRoll(t, 'user')
        await page.evaluate(() => {
          globalThis.testControl.hold()
          globalThis.testControl.contradictNext()
        })

        await page.getByRole('button', { name, exact: true }).click()
        await page.getByRole('dialog', { name, exact: true }).waitFor()
        if (away) await page.evaluate(() => { globalThis.testControl.leave() })
        await page.evaluate(() => { globalThis.testControl.release() })

        await page.locator('dialog').waitFor({ state: 'detached', timeout: 5_000 })
        await sleep(QUIET_IN_MS)
        assert.deepEqual(await shown(page), { windows: [name], said: [] })
        assert.equal(await page.locator('[data-surface-kept]').count(), 0, '生かしておいた面は、片付く')
        assert.equal(await page.locator('[aria-busy="true"]').count(), 0)
        assert.deepEqual([pageErrors, consoleErrors], [[], []])
      })
    }
  }

  test('どのページにも残る面: 成り立たなかった回は読み上げず、次の、成り立った回は、行が消えても、済んだことを読み上げる', async (t) => {
    const { page, pageErrors, consoleErrors } = await openRoll(t, 'persistent')
    const check = page.getByRole('button', { name: '確認する', exact: true })
    await page.evaluate(() => { globalThis.testControl.contradictNext() })

    await check.click()
    await page.waitForFunction(() => globalThis.testControl.calls().length === 1)
    await sleep(QUIET_IN_MS)
    assert.deepEqual(await shown(page), { windows: [], said: [] })
    assert.equal(await check.getAttribute('aria-disabled'), null)

    // 次の回は、実行の途中の姿を描かせてから放す
    await page.evaluate(() => { globalThis.testControl.hold() })
    await check.click()
    await check.and(page.locator('[aria-disabled="true"]')).waitFor()
    await page.evaluate(() => { globalThis.testControl.release() })
    await check.waitFor({ state: 'detached' })
    await sleep(QUIET_IN_MS)

    assert.deepEqual(await shown(page), { windows: [], said: ['確認しました'] })
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })
})
