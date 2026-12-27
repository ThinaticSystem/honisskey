/**
 * 試し書き: dom アダプターが、ものを指す入力の条件を、コアの答え（押せるか・いま指せるもの）のとおりに描くことの仕様。
 * 実際のヘッドレス Chromium に描いた画面で確かめる。小さな定義（condition.fixture.js の cabinet）を使う。
 * 画面は、条件を自分では確かめない。ものの所のボタンが押せるかは can、選ぶ部品の選択肢は candidates が答えたもの。
 * どのテストも、最後に、未捕捉のエラー・コンソールのエラー・外へ向かって止めた要求が無いことを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

/**
 * @param {(opened: Opened) => Promise<void>} body
 * @param {string} [title] テスト用のページ（test-browser/page/<title>.js）
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (body, title = 'condition') => async (t) => {
  const opened = await openPage(t, title)
  await body(opened)
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
}

/** @param {Page} page @param {string} name @returns {Promise<boolean[]>} その名前のボタンが、押せるか。画面の順 */
const enabledOf = (page, name) => page.getByRole('button', { name, exact: true }).evaluateAll((buttons) => buttons.map((button) => !(/** @type {HTMLButtonElement} */ (button)).disabled))
/** @param {Page} page @param {string} name @returns {Promise<string[][]>} その名前の選ぶ部品ごとの、選択肢の値。画面の順 */
const optionsOf = (page, name) => page.getByRole('combobox', { name, exact: true }).evaluateAll((selects) => selects.map((select) => [...(/** @type {HTMLSelectElement} */ (select)).options].map((option) => option.value)))

describe('dom アダプターと、ものを指す入力の条件', () => {
  test('ものの所のボタンは、そのものが条件に合うときだけ押せる（種類が image/ で始まるファイルだけ、画像として見られる）', onPage(async ({ page }) => {
    assert.deepEqual(await enabledOf(page, '画像として見る'), [true, false])
    assert.deepEqual(await enabledOf(page, '固定する'), [true, false, true, false])
  }))

  test('選ぶ部品（2つ目のものを選ぶ入力）の選択肢は、宣言の条件にも、関数の条件にも合うものだけになる（固定されたフォルダーも、空きの無いフォルダーも、移す先に出ない）', onPage(async ({ page }) => {
    assert.deepEqual(await optionsOf(page, '移す先'), [['', 'open'], ['', 'open']])
    assert.deepEqual(await enabledOf(page, '移す'), [true, true])
  }))

  test('条件に合うものが変わると、描き直しで、選択肢と、押せるかが変わる（最後のフォルダーを固定すると、移す先が無くなり、移すは押せない）', onPage(async ({ page }) => {
    await page.getByRole('button', { name: '固定する', exact: true }).first().click()
    await page.waitForFunction(() => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('select') ?? [])].every((select) => select.options.length === 1))

    assert.deepEqual(await optionsOf(page, '移す先'), [[''], ['']])
    assert.deepEqual(await enabledOf(page, '移す'), [false, false])
    assert.deepEqual(await enabledOf(page, '固定する'), [false, false, true, false])
  }))

  test('選んで移すと、ファイルの入っているフォルダーが変わる', onPage(async ({ page }) => {
    await page.getByRole('combobox', { name: '移す先', exact: true }).first().selectOption('open')
    await page.getByRole('button', { name: '移す', exact: true }).first().click()
    // フォルダーの一覧の open に加えて、移したファイルの「入っているフォルダー」にも open が出る
    await page.waitForFunction(() => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('dd') ?? [])].filter((value) => value.textContent?.trim() === 'open').length === 2)

    assert.deepEqual(await optionsOf(page, '移す先'), [['', 'open'], ['', 'open']])
  }))

  test('関数の条件に合わなくなると、描き直しで、選択肢から消える（2つ入るフォルダーに、2つ移すと、空きが無くなり、移す先が無くなる）', onPage(async ({ page }) => {
    for (const index of [0, 1]) {
      await page.getByRole('combobox', { name: '移す先', exact: true }).nth(index).selectOption('open')
      await page.getByRole('button', { name: '移す', exact: true }).nth(index).click()
      await page.waitForFunction((moved) => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('dd') ?? [])].filter((value) => value.textContent?.trim() === 'open').length === moved + 2, index)
    }
    await page.waitForFunction(() => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('select') ?? [])].every((select) => select.options.length === 1))

    assert.deepEqual(await optionsOf(page, '移す先'), [[''], ['']])
    assert.deepEqual(await enabledOf(page, '移す'), [false, false])
  }))
})

describe('dom アダプターと、時刻の条件（時計の状態に依る derived と、時計をじかに読む check）', () => {
  /** @param {Page} page @returns {Promise<{ derived: boolean[], check: boolean[] }>} 券（soon・later）ごとの、ボタンが押せるか */
  const usable = async (page) => ({ derived: await enabledOf(page, '使う'), check: await enabledOf(page, '使う（check）') })
  /** @param {Page} page @returns {Promise<boolean[]>} コアに聞いた、期限の近い券（soon）を使えるか。derived で書いた操作、check で書いた操作の順 */
  const askedCore = (page) => page.evaluate(() => {
    const control = /** @type {{ testControl: { can: (name: string, ticket: string) => boolean } }} */ (/** @type {unknown} */ (globalThis)).testControl
    return [control.can('use', 'soon'), control.can('useByCheck', 'soon')]
  })

  test('期限の前は、どちらの書き方のボタンも、どちらの券でも押せる', onPage(async ({ page }) => {
    assert.deepEqual(await usable(page), { derived: [true, true], check: [true, true] })
  }, 'booth'))

  test('時計だけが進んでも（通知が無い）、画面のボタンは、どちらも押せるまま残る。コアに聞くと、check は偽、derived は真（古い時刻の条件のまま）', onPage(async ({ page }) => {
    await page.evaluate(() => { /** @type {{ testControl: { advance: (to: number) => void } }} */ (/** @type {unknown} */ (globalThis)).testControl.advance(200) })
    // 描き直しが起きないことを確かめるために、描画の機会を2回待つ
    await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))) }))

    assert.deepEqual(await usable(page), { derived: [true, true], check: [true, true] })
    assert.deepEqual(await askedCore(page), [true, false])
  }, 'booth'))

  test('タイマーが、時刻の状態を進めると、通知が出て、描き直しで、期限を過ぎた券のボタンが、どちらの書き方でも押せなくなる', onPage(async ({ page }) => {
    await page.evaluate(async () => {
      const control = /** @type {{ testControl: { advance: (to: number) => void, tick: () => Promise<void> } }} */ (/** @type {unknown} */ (globalThis)).testControl
      control.advance(200)
      await control.tick()
    })
    await page.waitForFunction(() => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('button') ?? [])].some((button) => button.disabled))

    assert.deepEqual(await usable(page), { derived: [false, true], check: [false, true] })
    assert.deepEqual(await askedCore(page), [false, false])
  }, 'booth'))
})
