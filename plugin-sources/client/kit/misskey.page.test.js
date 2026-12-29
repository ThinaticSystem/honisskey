/**
 * Misskey の見た目の、節に分ける部品（kit/misskey/page.js の misskeySections）の、事実だけの状態の決まりが、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/factNotices.js。プリンターの、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない。
 * 決まり: 事実だけの状態（値の形が、真偽の項目だけの組）は、題の付いた箱にせず、真の事実の表示名を、お知らせの箱で出す（調子が警告なら、注意の色）。
 * 真の事実が無ければ・まだ読めていなければ、何も出さない。真偽でない項目が 1 つでも混ざった組は、題の付いた箱のまま。
 * 呼び出し元に、読むことが許されていない状態（読める条件が、呼び出し元のせいで偽）は、節ごと、出さない（待ちの印も、断りの文も、読み直す口も）。補助の説明のヒントは、出す。
 * 折りたたむ選択肢（folded・onOpen）は、misskey.folded.fixture.js の定義（用紙トレイ）で確かめる
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { build } from 'esbuild'
import { openPage, openUrl, serve } from '../test-browser/harness.js'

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

/** @type {Promise<string> | undefined} 束ねた misskey.folded.fixture.js（1 度だけ束ねる） */
let foldedScript

/**
 * 用紙トレイの定義のページを開き、最初の描画を待つ。
 * @param {import('node:test').TestContext} t
 * @param {Record<string, unknown>} options 定義が読む pageOptions
 */
async function openFolded(t, options) {
  foldedScript ??= build({
    entryPoints: [join(import.meta.dirname, 'misskey.folded.fixture.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logOverride: { 'empty-import-meta': 'silent' },
  }).then((result) => result.outputFiles[0].text)
  const server = await serve({
    '/': {
      type: 'text/html',
      body: '<!doctype html><html lang="ja"><head><meta charset="utf-8"><link rel="icon" href="data:,"><script ' +
        'src="/page.js"></script></head><body></body></html>',
    },
    '/page.js': { type: 'text/javascript', body: await foldedScript },
  })
  t.after(server.close)
  const opened = await openUrl(t, server.url, { page: options })
  await opened.page.evaluate(() => globalThis.started.then(() => null))
  await opened.page.evaluate(() => document.querySelector('msie-surface').updateComplete.then(() => null))
  return opened
}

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
    const { page, pageErrors } = await openFolded(t, { trays: [] })

    await folder(page).waitFor()
    assert.equal(await folder(page).getAttribute('aria-expanded'), 'false')
    assert.equal(await radios(page).count(), 0)
    assert.equal(await page.getByRole('button', { name: '用紙トレイを読み直す', exact: true }).count(), 0)
    assert.equal(await page.locator('.mk-folder-caption').getAttribute('title'), '自動')
    assert.deepEqual(pageErrors, [])
  })

  test('開くと、開いた時の操作を実行して、選択肢が並ぶ（待ちの窓も、済んだ印も、出ない）。キーボードだけで開いて、全文の選択肢を選べる', async (t) => {
    const { page, pageErrors } = await openFolded(t, { trays: TRAYS })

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
    const { page, pageErrors } = await openFolded(t, { trays: TRAYS, denied: true })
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
