/**
 * ブラウザー用のホスト（host/browser.js）の仕様。束ねた dist/host-browser.js を、実際のヘッドレス Chromium の document の開始時に注入してから、
 * 作った単一の HTML（dist/*.html）を file:// で開いて確かめる。入口があるので、HTML は組み込みのアダプターを使わず、ホストへ登録する。
 * WebMCP は、偽の登録先（test-browser/harness.js の FAKE_MODEL_CONTEXT）で確かめる。ブラウザーの実物の WebMCP ではない。
 * 束そのものの形は build.test.js が、ホストなしで開いた HTML は dist.browser.test.js が確かめる。
 */
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build, buildHost } from '../build.js'
import { FAKE_MODEL_CONTEXT, executeTool, layoutProblemsAtWidths, openFile, registeredTools } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

const SURFACE = 'interactive-ui-surface'
/** zod と arktype のページで、起動時に eval の類が一度だけ試され、CSP に止められたときの通知。ほかの違反は、あってはいけない */
const EVAL_PROBE = 'script-src eval'
const CSV = 'id,name,quantity,price\nA1,りんご,2,1.50\n'

/** @type {Record<string, string>} ページの名前から、HTML の絶対パスへ */
let pages = {}
let hostScript = ''

before(async () => {
  pages = Object.fromEntries((await build()).map(({ name, html }) => [name, html]))
  hostScript = readFileSync((await buildHost()).script, 'utf8')
})

/**
 * ホストを注入して、HTML を開く。
 * @param {import('node:test').TestContext} t
 * @param {string} name ページの名前
 * @param {{ install?: string, fakeModelContext?: boolean }} [options]
 *   install は、install へ渡すオプションを書いた JavaScript の式。fakeModelContext が真なら、偽の登録先を先に置く
 * @returns {Promise<Opened>}
 */
const openHosted = (t, name, { install = '{}', fakeModelContext = false } = {}) => openFile(t, pages[name], {
  scripts: [...(fakeModelContext ? [FAKE_MODEL_CONTEXT] : []), hostScript, `interactiveUiHost.install(${install})`],
})

/** @param {Page} page @param {string} name 見出しの文言 */
const region = (page, name) => page.getByRole('region', { name, exact: true })
/** @param {Page | import('playwright-core').Locator} scope @param {string} name */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })

/**
 * @param {Opened} opened
 * @param {readonly string[]} [expectedViolations]
 */
async function assertNoErrors(opened, expectedViolations = [EVAL_PROBE]) {
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
  assert.deepEqual([...new Set(await opened.policyViolations())], expectedViolations)
}

describe('ブラウザー用ホスト（dist/host-browser.js を document の開始時に注入）', () => {
  describe('登録と描画', () => {
    for (const name of ['job', 'job-valibot', 'job-arktype', 'csv', 'reservation', 'misskey']) {
      test(`${name}.html を開くと、入口が置かれ、ホストの画面が一つだけ描かれて（組み込みは重ねて描かない）、幅390pxと1280pxで収まり、エラーも想定外の CSP 違反も出ない`, async (t) => {
        const opened = await openHosted(t, name)

        assert.deepEqual(await opened.page.evaluate((selector) => ({
          protocol: globalThis.interactiveUi.protocol,
          surfaces: document.querySelectorAll(selector).length,
          inBody: document.body.contains(document.querySelector(selector)),
          hasContent: document.querySelector(selector).shadowRoot.querySelectorAll('h2, button').length > 0,
        }), SURFACE), { protocol: 1, surfaces: 1, inBody: true, hasContent: true })
        assert.deepEqual(await layoutProblemsAtWidths(opened.page, [390, 1280]), [])
        await assertNoErrors(opened, name === 'job-valibot' ? [] : [EVAL_PROBE])
      })
    }

    test('install に渡した styles は、ホストの dom アダプターへ届き、既定のスタイルと差し替わる', async (t) => {
      const opened = await openHosted(t, 'csv', { install: '{ styles: ":host { display: block; outline: 3px solid rgb(255, 0, 0); }" }' })

      assert.equal(await opened.page.locator(SURFACE).evaluate((element) => getComputedStyle(element).outlineColor), 'rgb(255, 0, 0)')
      await assertNoErrors(opened)
    })

    test('登録先の無い素のブラウザーでは、webmcp を飛ばして画面だけを描く', async (t) => {
      const opened = await openHosted(t, 'csv')

      assert.deepEqual(await opened.page.evaluate(() => [typeof document.modelContext, typeof navigator.modelContext]), ['undefined', 'undefined'])
      assert.equal(await button(opened.page, 'CSVを検証').count(), 1)
      await assertNoErrors(opened)
    })
  })

  describe('WebMCP（偽の document.modelContext を先に置く。dom と webmcp が、同じ実行コンテクストに接続する）', () => {
    test('misskey を登録すると、人にだけ見せる接続設定と接続先はツールにならず、ほかの操作と状態が present の順に登録されて、HTML が添えた webmcp 宛ての設定が注記に効く', async (t) => {
      const opened = await openHosted(t, 'misskey', { fakeModelContext: true })

      const { tools, refused } = await registeredTools(opened.page)

      assert.deepEqual(tools.map((tool) => tool.name), ['misskey_post', 'misskey_reload', 'misskey_timeline', 'misskey_react', 'misskey_readNotifications', 'misskey_notifications'])
      assert.deepEqual(tools.filter((tool) => tool.annotations.consequentialHint).map((tool) => tool.name), ['misskey_post'])
      assert.deepEqual(tools.filter((tool) => tool.annotations.untrustedContentHint).map((tool) => tool.name), ['misskey_timeline', 'misskey_notifications'])
      assert.deepEqual(refused, [])
      // 接続設定の前なので、接続の区画は開いている
      assert.equal(await button(opened.page, '接続設定').count(), 1)
      await assertNoErrors(opened)
    })

    test('身元のあるホストの画面で仮予約すると、ツールの読取にも同じ予約が現れ、ツールで仮予約すると、画面の自分の予約と空きに現れる', async (t) => {
      const opened = await openHosted(t, 'reservation', { install: '{ identify: () => "alpha" }', fakeModelContext: true })
      const { page } = opened
      const morning = region(page, '空き枠').getByRole('listitem').filter({ hasText: '午前' })

      await morning.getByRole('spinbutton', { name: '数量', exact: true }).fill('2')
      await button(morning, '仮予約する').click()
      await region(page, '自分の予約').getByRole('listitem').filter({ hasText: 'hold-1' }).waitFor()
      const read = await executeTool(page, 'reservation_reservations')
      const reserved = await executeTool(page, 'reservation_reserve', { slot: 'afternoon', quantity: 1 })

      assert.deepEqual(read, { ok: true, value: [{ id: 'hold-1', slot: 'morning', quantity: 2, status: 'held' }] })
      assert.equal(reserved.ok, true)
      await region(page, '自分の予約').getByRole('listitem').filter({ hasText: /hold-2\s*枠\s*afternoon/ }).waitFor()
      await region(page, '空き枠').getByRole('listitem').filter({ hasText: '午後' }).filter({ hasText: /空き\s*1/ }).waitFor()
      await assertNoErrors(opened)
    })

    test('身元を渡さないホストでは、HTML が組み込み用に決めた身元は使われず、画面の仮予約は無効になり、ツールの仮予約は、呼び出し元のせいの断り（not_permitted。第6版: 前は unavailable）を値で返す', async (t) => {
      const opened = await openHosted(t, 'reservation', { fakeModelContext: true })
      const { page } = opened
      const morning = region(page, '空き枠').getByRole('listitem').filter({ hasText: '午前' })

      const reserved = await executeTool(page, 'reservation_reserve', { slot: 'morning', quantity: 1 })

      assert.equal(await button(morning, '仮予約する').isDisabled(), true)
      assert.equal(reserved.ok === false && reserved.error.code, 'not_permitted')
      assert.match(await morning.innerText(), /空き\s*3/)
      await assertNoErrors(opened)
    })

    test('job の画面で言語を English に切り替えると、ツールは、同じ名前のまま英語の表示名で登録し直され、同じ名前の登録を断る登録先に一度も断られず、言語の読取は切り替えた値を返す', async (t) => {
      const opened = await openHosted(t, 'job', { fakeModelContext: true })
      const { page } = opened
      const before = await registeredTools(page)

      await page.getByRole('combobox', { name: '言語', exact: true }).selectOption({ label: 'English' })
      await button(page, '言語を変更').click()
      await button(page, 'Start').waitFor()
      const after = await registeredTools(page)

      assert.equal(before.tools.find((tool) => tool.name === 'job_start')?.title, '開始')
      assert.equal(after.tools.find((tool) => tool.name === 'job_start')?.title, 'Start')
      assert.deepEqual(after.tools.map((tool) => tool.name).sort(), before.tools.map((tool) => tool.name).sort())
      assert.deepEqual(after.refused, [])
      assert.deepEqual(await executeTool(page, 'job_language'), { ok: true, value: 'en' })
      await assertNoErrors(opened)
    })

    test('install に渡した入力の上限を超える入力は、実行されずに input_too_large が値で返り、取り込み済みの行は変わらず、画面も変わらない', async (t) => {
      const opened = await openHosted(t, 'csv', { install: '{ maxInputBytes: 20 }', fakeModelContext: true })
      const { page } = opened

      const refused = await executeTool(page, 'csv_import', { csv: CSV })

      assert.equal(refused.ok === false && refused.error.code, 'input_too_large')
      assert.deepEqual(await executeTool(page, 'csv_rows'), { ok: true, value: [] })
      assert.equal(await region(page, '変換プレビュー').getByRole('listitem').count(), 0)
      await assertNoErrors(opened)
    })
  })
})
