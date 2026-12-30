/**
 * Misskey の見た目の、節に分ける部品（kit/misskey/sections.js の misskeySections）の、事実だけの状態の決まりが、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/factNotices.js。プリンターの、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない。
 * 決まり: 事実だけの状態（値の形が、真偽の項目だけの組）は、題の付いた箱にせず、真の事実の表示名を、お知らせの箱で出す（調子が警告なら、注意の色）。
 * 真の事実が無ければ・まだ読めていなければ、何も出さない。真偽でない項目が 1 つでも混ざった組は、題の付いた箱のまま。
 * 呼び出し元に、読むことが許されていない状態（読める条件が、呼び出し元のせいで偽）は、節ごと、出さない（待ちの印も、断りの文も、読み直す口も）。補助の説明のヒントは、出す。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const SURFACE = 'msie-surface'

/** @param {Page} page @returns {Promise<{ titles: string[], notices: [string, boolean][] }>} 面の、節の題と、節の外（面の並びの、じかの子）のお知らせの箱（文と、注意の色か） */
const drawnOf = (page) => page.locator(SURFACE).evaluate((surface) => {
  const root = /** @type {ShadowRoot} */ (surface.shadowRoot)

  /** @param {Element} box @returns {boolean} 題の付いた箱の中か（影の木を、外へ辿る） */
  const inSection = (box) => {
    const parentOf = (/** @type {Node} */ node) => node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
    for (let node = /** @type {Node | null} */ (box); node !== null; node = parentOf(node)) {
      if (node instanceof Element && node.matches('section.mk-section')) return true
    }

    return false
  }

  /** @param {ParentNode} scope @returns {Element[]} 影の木の中も含めた、お知らせの箱 */
  const infos = (scope) =>
    [...scope.querySelectorAll('*')].flatMap((element) => [
      ...(element.matches('.mk-info') ? [element] : []),
      ...(element.shadowRoot === null ? [] : infos(element.shadowRoot)),
    ])

  return {
    titles: [...root.querySelectorAll('h2.mk-section-title')].map((title) => (title.textContent ?? '').trim()),
    notices: infos(root)
      .filter((box) => !inSection(box))
      .map((box) => /** @type {[string, boolean]} */ ([(box.textContent ?? '').trim(), box.classList.contains('mk-info-warn')])),
  }
})

/**
 * 描かれたものが、期待になるまで待つ（5 秒まで。消耗品は、外から読む状態で、最初の描画のあとに、読み終わる）。
 * @param {Page} page
 * @param {Awaited<ReturnType<typeof drawnOf>>} expected
 */
async function drawn(page, expected) {
  const until = Date.now() + 5_000
  for (;;) {
    const value = await drawnOf(page)
    try {
      assert.deepEqual(value, expected)
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, 50) })
    }
  }
}

/** 読みが終わって、描き直されるのを、待つ（何も出ないことを確かめる前に） */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 300) })

describe('Misskey の見た目の、事実だけの状態を、プリンターの宣言で（ヘッドレス Chromium）', () => {
  test('真の事実が 1 つ: その表示名を、お知らせの箱で出す（注意の色では、ない）。状態の題の箱は、出ない。真偽でない項目が混ざった組（様子）は、題の付いた箱のまま', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { supplies: { paperOut: false, tonerLow: true } } })

    await drawn(page, { titles: ['様子'], notices: [['トナーが少なくなっています', false]] })
    assert.equal(await page.getByRole('heading', { name: '消耗品' }).count(), 0)
    // 題の付いた箱の中身は、ふつうの組（真偽の項目も、数も、そこに出る）
    await page.getByRole('region', { name: '様子' }).getByText('待っている印刷').waitFor()

    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('真の事実が無い: 何も出さない（題の箱も、お知らせの箱も）。様子は、題の付いた箱のまま', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { supplies: { paperOut: false, tonerLow: false } } })

    await page.getByRole('region', { name: '様子' }).getByText('待っている印刷').waitFor()
    await settle()
    assert.deepEqual(await drawnOf(page), { titles: ['様子'], notices: [] })
    assert.equal(await page.getByText('消耗品').count(), 0)
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('まだ読めていない: 何も出さない（形で決めるので、読めていないあいだも、題の箱は、出ない）。様子は、題の付いた箱のまま', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { pending: true } })

    await page.getByRole('region', { name: '様子' }).getByText('待っている印刷').waitFor()
    await settle()
    assert.deepEqual(await drawnOf(page), { titles: ['様子'], notices: [] })
    assert.equal(await page.getByText('消耗品').count(), 0)
    // 待ちの印も、出さない（場所を取らない）
    assert.equal(await page.locator('msie-surface').getByRole('status').count(), 0)
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('調子が警告の事実が真: 注意の色のお知らせの箱。真の事実が 2 つなら、宣言の順に 2 つ', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { supplies: { paperOut: true, tonerLow: true } } })

    await drawn(page, { titles: ['様子'], notices: [['用紙がありません', true], ['トナーが少なくなっています', false]] })
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })
})

describe('Misskey の見た目の、呼び出し元に、読むことが許されていない状態を、プリンターの宣言で（ヘッドレス Chromium）', () => {
  test('許されている呼び出し元には、題の付いた箱で出す', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { maintenance: true } })

    await page.getByRole('region', { name: '保守の記録' }).getByText('掃除した回数').waitFor()
    assert.deepEqual((await drawnOf(page)).titles, ['様子', '保守の記録'])
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('許されていない呼び出し元には、節ごと、出さない（題・待ちの印・断りの文・読み直す口の、どれも）。ほかの状態は、そのまま', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { maintenance: false } })

    await page.getByRole('region', { name: '様子' }).getByText('待っている印刷').waitFor()
    await settle()
    assert.deepEqual(await drawnOf(page), { titles: ['様子'], notices: [] })
    assert.equal(await page.getByText('保守の記録').count(), 0)
    assert.equal(await page.locator(SURFACE).getByRole('status').count(), 0, '待ちの印')
    assert.equal(await page.locator(SURFACE).getByRole('button').count(), 0, '読み直す口')
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('許されていない状態の、補助の説明のヒントは、出す（節は、出さない）', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'factNotices', { page: { maintenance: false, maintenanceTip: true } })

    await page.getByRole('region', { name: '様子' }).getByText('待っている印刷').waitFor()
    await page.locator(SURFACE).getByText('保守の記録は、係だけが見られます').waitFor()
    assert.deepEqual((await drawnOf(page)).titles, ['様子'])
    assert.deepEqual({ pageErrors, consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })
})
