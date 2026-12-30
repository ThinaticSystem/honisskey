/**
 * 窓の口が、プラグインごとであること（kit/misskey/lent.js。ライブラリは、全部のプラグインで 1 つ）。テスト用のページは rollCall
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

const CHECK = { name: '確認する', exact: true }

describe('後から別のプラグインを据えた画面（ヘッドレス Chromium）', () => {
  for (const [where, away] of /** @type {const} */ ([['小窓に添えた面', false], ['小窓が閉じて、生かしてある面', true]])) {
    test(`${where}の操作の窓は、後から据えたプラグインの口からは出ない`, async (t) => {
      const { page } = await openPage(t, 'rollCall', { page: { place: 'user' } })
      const control = (/** @type {string} */ method) => page.evaluate((name) => globalThis.testControl[name](), method)
      await control('hold')

      await page.getByRole('button', CHECK).click()
      await page.getByRole('dialog', CHECK).waitFor()
      if (away) await control('leave')
      await control('release')
      await page.locator('dialog').waitFor({ state: 'detached' })

      assert.deepEqual(await control('strays'), [])
    })
  }
})
