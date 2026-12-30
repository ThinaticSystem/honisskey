/**
 * 本家が外して取っておく面（閉じたタイムラインの小窓・離れたページ・外したウィジェット）で始めた操作が、その場で成り行きを出すこと。
 * テスト用のページ（test-browser/page/rollCall.js。点呼の、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない。
 * 確かめること: 失敗は、面が外れていても、すぐ誤りの窓に出る（戻した後でも）。成功は、待ちの窓が閉じるだけで、済んだ印も出さない。
 * 窓が閉じた後は、生かしていた面が片付く
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

/** 読み上げは、済んだ少し後（kit/misskey/announce.js の SETTLE_IN_MS = 500ms）に出る。出ないことを見るので、それより長く待つ */
const QUIET_IN_MS = 1_500
const FAILED = '点呼できませんでした'

/**
 * @param {import('node:test').TestContext} t
 * @param {'page' | 'window' | 'widget'} place
 * @returns {ReturnType<typeof openPage>} 開いたページ。出た窓の名前と、読み上げの区画の文を、ページの中で覚える
 */
async function openRoll(t, place) {
  const opened = await openPage(t, 'rollCall', { page: { place } })
  await opened.page.evaluate(() => {
    const windows = new Set()
    const said = new Set()
    Object.assign(globalThis, { windows, said })

    new MutationObserver(() => {
      for (const dialog of document.querySelectorAll('dialog[open]')) windows.add(dialog.getAttribute('aria-label') ?? dialog.getAttribute('role'))
      const text = document.querySelector('body > [aria-live="polite"]')?.textContent
      if (text) said.add(text)
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  })

  return opened
}

/** @param {Page} page @returns {Promise<string[]>} 開いてから読み上げた文 */
const said = (page) => page.evaluate(() => [...globalThis.said])
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
/** @param {Page} page @param {'takeOut' | 'putBack' | 'discard' | 'turnOff' | 'hold' | 'release' | 'failNext'} command */
const control = (page, command) => page.evaluate((name) => { globalThis.testControl[name]() }, command)
/** @param {Page} page @returns {Promise<number>} 生かしている面の数 */
const kept = (page) => page.locator('[data-surface-kept], [data-surface-away]').count()

/**
 * 操作を押して、実行の途中で止める
 * @param {import('node:test').TestContext} t
 * @param {'page' | 'window' | 'widget'} place
 * @param {string} name 口の名前
 */
async function started(t, place, name) {
  const opened = await openRoll(t, place)
  await control(opened.page, 'hold')
  await opened.page.getByRole('button', { name, exact: true }).click()
  await opened.page.getByRole('dialog', { name, exact: true }).waitFor()

  return opened
}

/** @param {Page} page 誤りの窓が出るのを待って、文を見て、閉じる */
async function dismissError(page) {
  const dialog = page.getByRole('alertdialog')
  await dialog.waitFor({ timeout: 3_000 })
  assert.match(await dialog.innerText(), new RegExp(FAILED))
  await dialog.getByRole('button').first().click()
  await dialog.waitFor({ state: 'detached', timeout: 3_000 })
}

/** @param {Page} page 窓も、生かしている面も、残っていない */
async function assertCleared(page) {
  await page.locator('dialog').waitFor({ state: 'detached', timeout: 5_000 })
  await sleep(QUIET_IN_MS)
  assert.equal(await kept(page), 0, '生かしておいた面は、片付く')
  assert.equal(await page.locator('dialog').count(), 0, '窓は、出ない')
  assert.equal(await page.locator('[aria-busy="true"]').count(), 0)
}

describe('本家が外して取っておく面で始めた操作（ヘッドレス Chromium）', () => {
  for (const [where, place] of /** @type {const} */ ([['ページ', 'page'], ['タイムラインの小窓', 'window'], ['ウィジェット', 'widget']])) {
    test(`${where}: 途中で外れて失敗すると、その場で誤りの窓が出る。戻しても、2 度は出ない`, async (t) => {
      const { page, pageErrors, consoleErrors } = await started(t, place, '確認する')
      await control(page, 'failNext')
      await control(page, 'takeOut')
      await control(page, 'release')

      await dismissError(page)
      await assertCleared(page)
      await control(page, 'putBack')
      await page.getByRole('button', { name: '確認する', exact: true }).waitFor()
      await assertCleared(page)

      assert.deepEqual([pageErrors, consoleErrors], [[], []])
    })

    test(`${where}: 途中で外れて、戻してから失敗しても、誤りの窓が出る`, async (t) => {
      const { page, pageErrors, consoleErrors } = await started(t, place, '確認する')
      await control(page, 'failNext')
      await control(page, 'takeOut')
      await control(page, 'putBack')

      // 戻した面が 1 度描き直されてから、答えを返す
      await sleep(500)
      await control(page, 'release')

      await dismissError(page)
      await assertCleared(page)
      await page.getByRole('button', { name: '確認する', exact: true }).waitFor()
      assert.deepEqual([pageErrors, consoleErrors], [[], []])
    })

    // 済んだ行は一覧から消え、外れた面は行の成り行きを持ち越さない（いまの決まり）ので、読み上げも出ない
    for (const [kind, name] of /** @type {const} */ ([['値を返さない操作', '確認する'], ['値を返す操作', '時刻を記録する']])) {
      test(`${where}の、${kind}: 途中で外れて成功すると、待ちの窓が閉じるだけで、済んだ印も誤りの窓も出ない`, async (t) => {
        const { page, pageErrors, consoleErrors } = await started(t, place, name)
        await control(page, 'takeOut')
        await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 3_000 })
        await control(page, 'release')

        await assertCleared(page)
        assert.deepEqual(await page.evaluate(() => [...globalThis.windows]), [name], '途中の待ちの窓だけ')
        assert.deepEqual(await said(page), [])

        await control(page, 'putBack')
        await assertCleared(page)
        assert.deepEqual([pageErrors, consoleErrors], [[], []])
      })

      test(`${where}の、${kind}: 途中で戻すと、待ちの窓が出直して、済むと閉じる`, async (t) => {
        const { page, pageErrors, consoleErrors } = await started(t, place, name)
        await control(page, 'takeOut')
        await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 3_000 })
        await control(page, 'putBack')
        await page.getByRole('dialog', { name, exact: true }).waitFor({ timeout: 3_000 })
        await control(page, 'release')

        await assertCleared(page)
        assert.deepEqual([pageErrors, consoleErrors], [[], []])
      })
    }

    test(`${where}: 見えない所に在るあいだに、本家の窓が inert を付けても、戻した面の口は押せる`, async (t) => {
      const { page, pageErrors, consoleErrors } = await started(t, place, '確認する')
      await control(page, 'failNext')
      await control(page, 'takeOut')
      await eventuallyAway(page, 1)

      // 本家の窓は、開くとき、body の子の全部に inert を付ける（utility/focus-trap.ts）。閉じるときは、そこに居なくなった面を、外さない
      await page.evaluate(() => { document.querySelector('body > [data-surface-away]').inert = true })
      await control(page, 'putBack')
      await control(page, 'release')

      await dismissError(page)
      await assertCleared(page)
      await page.getByRole('button', { name: '確認する', exact: true }).click({ timeout: 3_000 })
      await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 3_000 })

      assert.deepEqual(await page.evaluate(() => globalThis.testControl.calls()), ['check', 'check'])
      assert.deepEqual([pageErrors, consoleErrors], [[], []])
    })

    test(`${where}: 途中で本家が面を捨てても、答えが来るまで生かして、誤りの窓を出す`, async (t) => {
      const { page } = await started(t, place, '確認する')
      await control(page, 'failNext')
      await control(page, 'discard')
      await control(page, 'release')

      await dismissError(page)
      await assertCleared(page)
      assert.equal(await page.locator('msie-surface').count(), 0)
    })

    test(`${where}: 生かしている間にプラグインが切られると、面は外れる`, async (t) => {
      const { page } = await started(t, place, '確認する')
      await control(page, 'takeOut')
      await eventuallyAway(page, 1)
      await control(page, 'turnOff')
      await eventuallyAway(page, 0)
      // 切った後に本家が戻しても、外した面は、戻らない
      await control(page, 'putBack')

      assert.equal(await page.locator('msie-surface').count(), 0)
    })
  }
})

/** @param {Page} page @param {number} count */
async function eventuallyAway(page, count) {
  await page.waitForFunction((expected) => document.querySelectorAll('body > [data-surface-away]').length === expected, count, { timeout: 3_000 })
}
