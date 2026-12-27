/**
 * 試し書き（第4版）: 画面の描画のあいだに、derived の条件の関数（作者の関数）が走る回数と、宣言の条件の確かめの回数。
 * 実際のヘッドレス Chromium に描いた画面で数える。小さな定義（test-browser/page/counted.js。箱が6つ、身元は alpha）を使う。
 * derived の関数は、開いたときに、1つにつき1回だけ走り、依存先が変わらない描き直しでは、走らない。宣言の条件の確かめは、描き直しのたびに、ものの数だけ起きる。
 * JSON Schema に直すのは、derived の関数が走ったときだけ（コアの中で、関数が返したスキーマを読む所は、1か所。core/app.caller.test.js が、走る回数を確かめる）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {{ mine: number, fitting: number, holderReads: number, weightReads: number }} Counts */

/** @param {Page} page @returns {Promise<Counts>} */
const countsOf = (page) => page.evaluate(() => /** @type {{ testControl: { counts: () => Counts } }} */ (/** @type {unknown} */ (globalThis)).testControl.counts())

/** @param {Page} page 描き直しが済むのを待つ（通知のあとの描画は、次の描画フレームにまとめられる） */
const settled = async (page) => {
  await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))) }))
  await page.evaluate(() => /** @type {{ updateComplete: Promise<unknown> }} */ (/** @type {unknown} */ (document.querySelector('interactive-ui-surface'))).updateComplete.then(() => null))
}

/** @param {Counts} after @param {Counts} before @returns {Counts} */
const difference = (after, before) => ({
  mine: after.mine - before.mine, fitting: after.fitting - before.fitting, holderReads: after.holderReads - before.holderReads, weightReads: after.weightReads - before.weightReads,
})

describe('dom アダプターの描画と、derived の条件の関数が走る回数', () => {
  test('開いたとき、derived の関数は、1つにつき1回だけ走る。依存先が変わらない描き直しでは 0 回で、宣言の条件の確かめだけが、もう一度起きる。依存先の状態が変わった描き直しでは、その derived だけが、1回走る', async (t) => {
    const opened = await openPage(t, 'counted', { page: { identity: 'alpha' } })
    const { page } = opened
    await settled(page)
    const first = await countsOf(page)

    await page.getByRole('button', { name: '何も変えない', exact: true }).click()
    await settled(page)
    const idle = await countsOf(page)
    await page.getByRole('button', { name: '上限を上げる', exact: true }).click()
    await page.waitForFunction(() => /** @type {{ testControl: { counts: () => { fitting: number } } }} */ (/** @type {unknown} */ (globalThis)).testControl.counts().fitting === 2)
    await settled(page)
    const raised = await countsOf(page)

    const [again, changed] = [difference(idle, first), difference(raised, idle)]
    // 数えた回数は、記録（ENTITY-FINDINGS-4.md）に写すので、ここに出す
    t.diagnostic(`描画の中の回数: ${JSON.stringify({ first, again, changed })}`)
    assert.deepEqual([first.mine, first.fitting], [1, 1], '開いたとき')
    assert.deepEqual([again.mine, again.fitting], [0, 0], '依存先が変わらない描き直し')
    assert.deepEqual([changed.mine, changed.fitting], [0, 1], '上限（fitting の依存先）が変わった描き直し')
    assert.ok(first.holderReads > 0 && first.weightReads > 0, '宣言の条件の確かめは、起きている')
    assert.deepEqual([again.holderReads, again.weightReads], [first.holderReads, first.weightReads], '描き直し1回の、宣言の条件の確かめは、開いたときと同じ回数')
    assert.deepEqual(
      { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
      { pageErrors: [], consoleErrors: [], blockedRequests: [] },
    )
  })
})
