/**
 * 2つ目のスタイル compact（名前は仮）と、アンチパターンの実演の仕様。実際のヘッドレス Chromium で、同じ app を、スタイルだけを替えて描く。
 * app の宣言は、既定のスタイルのテストと同じもの（test-browser/page/ が、app/ の下の宣言を、そのまま組み立てる）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { accessibleControls, layoutProblemsAtWidths, openPage, structure, visibleLines } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

/** 偽の鍵 */
const API_KEY = 'placeholder'
const HOST = 'https://example.social'
const NARROW = 390
const WIDE = 1280
/** 1×1 の PNG。ノートが指す絵文字の画像の要求を、外へ出さずに、これで答える */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wn8AAAAASUVORK5CYII=', 'base64')

/**
 * テスト用のページを、スタイルを指定して開いて body を実行し、最後に、エラーと外への要求が無いことを確かめる。
 * @param {string} title test-browser/page/<title>.js
 * @param {Record<string, unknown>} pageOptions style は、test-browser/page/observe.js の STYLES の名前
 * @param {(opened: Opened) => Promise<void>} body
 * @param {number} [width]
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (title, pageOptions, body, width = NARROW) => async (t) => {
  const opened = await openPage(t, title, { page: { expectedToken: API_KEY, ...pageOptions }, width })
  await opened.context.route('https://emoji.invalid/my_emoji.png', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await body(opened)
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
}

/** @param {Page} page @param {string} name 見出しの文言 */
const region = (page, name) => page.getByRole('region', { name, exact: true })
/** @param {Page | Locator} scope @param {string} name */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
/** @param {Page | Locator} scope @param {string} name */
const textbox = (scope, name) => scope.getByRole('textbox', { name, exact: true })
/** @param {Page | Locator} scope @param {string | RegExp} text その項目が含む文字 */
const listitem = (scope, text) => scope.getByRole('listitem').filter({ hasText: text })
/** @param {Page} page @param {string | RegExp} text */
const status = (page, text) => page.getByRole('status').filter({ hasText: text })

/**
 * @param {Page} page
 * @returns {Promise<Record<string, string[]>>} 部品の要素の名前から、その部品が描いたボタンと入力の名前（ラベルの文字か、ボタンの文字）へ。描いた順
 */
const drawnBy = (page) => page.evaluate(async () => {
  const surface = document.querySelector('msie-surface')
  await surface.updateComplete
  /** @type {Record<string, string[]>} */
  const found = {}
  for (const host of surface.shadowRoot.querySelectorAll('*')) {
    if (!host.localName.startsWith('msie-') || !/-(field|switch|run)$/.test(host.localName)) continue
    found[host.localName] = [...(found[host.localName] ?? []), (host.querySelector('label, button')?.textContent ?? '').trim()]
  }
  return found
})

/** @param {Page} page @param {string} tag @returns {Promise<number>} その部品の要素の数 */
const countOf = (page, tag) => page.evaluate((name) => document.querySelector('msie-surface').shadowRoot.querySelectorAll(name).length, tag)

/** @param {Page} page @returns {Promise<string>} フォーカスのある要素の「要素名 文字」 */
const focused = (page) => page.evaluate(() => {
  const active = document.querySelector('msie-surface').shadowRoot.activeElement
  return active === null ? '' : `${active.localName} ${active.textContent.trim()}`
})

/** 入力部品とボタンとリンクが、すべて支援技術へ公開されていて、名前を持つこと @param {Page} page */
async function assertEveryControlIsNamed(page) {
  const { controls, elementCount } = await accessibleControls(page)
  assert.ok(elementCount > 0)
  assert.equal(controls.length, elementCount, '支援技術へ公開されていない入力部品がある')
  assert.deepEqual(controls.filter((control) => control.name.trim() === ''), [])
}

describe('2つ目のスタイル compact', () => {
  describe('基本（misskey、関係あり）', () => {
    test('区画・入力・主な操作のボタンが、2つ目の部品で描かれ、主な操作でないボタンは、既定の部品のまま', onPage('misskey', { arranged: true, style: 'compact' }, async ({ page }) => {
      assert.equal(await countOf(page, 'msie-compact-zone'), 3)
      assert.equal(await countOf(page, 'msie-zone'), 0)
      assert.deepEqual(await drawnBy(page), {
        'msie-compact-field': ['インスタンスURL', 'APIキー', '本文'],
        'msie-compact-run': ['接続設定'],
        'msie-run': ['投稿する', '再読み込み', '通知を読む'],
      })
      await assertEveryControlIsNamed(page)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))

    test('接続設定 → 投稿 → 再読み込み → 項目ごとのリアクション → 通知 を、既定のスタイルと同じ手順で行える。一覧の項目と、操作の付いたもの（ノート）は、2つ目の部品で描かれる', onPage('misskey', { arranged: true, style: 'compact' }, async ({ page }) => {
      await textbox(page, 'インスタンスURL').fill(HOST)
      await page.locator('input[type="password"]').fill(API_KEY)
      await button(page, '接続設定').click()
      await status(page, '接続設定 ✓').waitFor()
      await textbox(page, '本文').fill('詰めた画面からの投稿')
      await button(page, '投稿する').click()
      await listitem(region(page, 'ソーシャルTL'), '詰めた画面からの投稿').waitFor()
      await button(page, '再読み込み').click()
      await status(page, '再読み込み ✓').waitFor()
      const note = listitem(region(page, 'ソーシャルTL'), 'alice')
      await textbox(note, 'リアクション（絵文字または :shortcode:）').fill(':wave:')
      await button(note, 'リアクションを付ける').click()
      await note.filter({ hasText: /:wave:\s*1/ }).waitFor()
      await button(page, '通知を読む').click()
      await listitem(region(page, '通知'), 'bob').waitFor()

      const calls = await page.evaluate(() => globalThis.testControl.calls)
      assert.deepEqual(calls.map((call) => call.endpoint), ['post', 'timeline', 'timeline', 'react', 'timeline', 'notifications'])
      assert.equal(calls.every((call) => call.authorized), true)
      assert.equal(await countOf(page, 'msie-compact-item'), 3)
      assert.equal(await countOf(page, 'msie-item'), 0)
      // 操作（リアクションを付ける）の付いたものは、ノート。通知には、操作が付かないので、ものの部品にならない
      assert.deepEqual([await countOf(page, 'msie-compact-thing'), await button(page, 'リアクションを付ける').count(), await countOf(page, 'msie-thing')], [2, 2, 0])
      await assertEveryControlIsNamed(page)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))

    test('並びで書いたスタイルと、表で書いたスタイルは、同じ画面になる', async (t) => {
      /** @param {string} style */
      const snapshot = async (style) => {
        const opened = await openPage(t, 'misskey', { page: { arranged: true, expectedToken: API_KEY, style } })
        const taken = { lines: await visibleLines(opened.page), tree: await structure(opened.page) }
        assert.deepEqual([opened.pageErrors, opened.consoleErrors, opened.blockedRequests], [[], [], []])
        return taken
      }
      const byList = await snapshot('compact')

      assert.ok(byList.tree.some((line) => /^\s*<msie-compact-zone/.test(line)), '比べる中身に、2つ目の部品が入っている')
      assert.deepEqual(await snapshot('compactByTable'), byList)
    })
  })

  describe('通常（状態で変わる事実を条件にした対応）', () => {
    test('接続設定をすると、強調が投稿へ移り、接続設定のボタンは既定の部品に、投稿のボタンは2つ目の部品に入れ替わる。押したボタンは作り直され、フォーカスは失われる（既定のスタイルでは、残る）', onPage('misskey', { arranged: true, style: 'compact' }, async ({ page }) => {
      await textbox(page, 'インスタンスURL').fill(HOST)
      await page.locator('input[type="password"]').fill(API_KEY)
      await button(page, '接続設定').evaluate((element) => { globalThis.pressed = element })
      await button(page, '接続設定').click()
      await status(page, '接続設定 ✓').waitFor()

      const runs = await drawnBy(page)
      assert.deepEqual([runs['msie-compact-run'], runs['msie-run']], [['投稿する'], ['接続設定', '再読み込み', '通知を読む']])
      assert.equal(await button(page, '接続設定').evaluate((element) => element === globalThis.pressed), false, '押したボタンの要素は、別の部品の要素に替わっている')
      // NOTE: 観察した事実。対応の条件が、状態で変わる事実（emphasized）を読むと、状態が変わったときに部品の要素が入れ替わり、そこにあったフォーカスが消える
      assert.equal(await focused(page), '')
    }))
  })

  describe('通常（job、関係あり。開始の途中）', () => {
    test('ジョブを開始すると、一覧の項目が、2つ目の部品で、途中の経過と一緒に描かれ、項目の操作を押せる', onPage('job', { arranged: true, style: 'compact' }, async ({ page }) => {
      await page.getByRole('spinbutton', { name: '件数', exact: true }).fill('3')
      await button(page, '開始').click()
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await item.filter({ hasText: /完了\s*0\s*件数\s*3\s*状態\s*実行中/ }).waitFor()
      await page.waitForFunction(() => globalThis.testControl.advance())
      await item.filter({ hasText: /完了\s*1\s*件数\s*3/ }).waitFor()

      assert.equal(await countOf(page, 'msie-compact-item'), 1)
      assert.equal(await item.getAttribute('aria-current'), 'true')
      // 逃げ道の CSS（スタイルの css）が、色を1つ足して、直前の結果である項目の線だけを、その色に変えている。既定のスタイルでは、文字の色
      assert.equal(await item.evaluate((element) => getComputedStyle(element).borderInlineStartColor), 'rgb(11, 87, 208)')
      assert.equal(await button(item, '中断を要求').count(), 1)
      await assertEveryControlIsNamed(page)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
      await button(item, '中断を要求').click()
      await item.filter({ hasText: /状態\s*(中断|キャンセル)/ }).waitFor()
    }))
  })

  describe('特殊（真偽の入力。補いのアプリ）', () => {
    test('真偽の入力は、スイッチの部品になり、役割は checkbox から switch に変わる。入れた値は、既定の部品と同じに届く', onPage('supplement', { style: 'compact' }, async ({ page }) => {
      assert.equal(await page.getByRole('switch', { name: '至急', exact: true }).count(), 1)
      assert.equal(await page.getByRole('checkbox', { name: '至急', exact: true }).count(), 0)
      assert.equal(await countOf(page, 'msie-compact-switch'), 1)

      await textbox(page, '金額').fill('12.50')
      await page.getByRole('spinbutton', { name: '掛け率', exact: true }).fill('0.25')
      await page.getByRole('switch', { name: '至急', exact: true }).check()
      await button(page, '見積もりを足す').click()
      const quote = listitem(region(page, '見積もり'), /見積もりID\s*quote-1\b/)
      await quote.waitFor()

      assert.equal(await quote.getByRole('checkbox', { name: '至急', exact: true }).first().isChecked(), true, '値の中の真偽は、値の部品が描く（差し替えていない）')
      assert.equal(await page.getByRole('switch', { name: '至急', exact: true }).isChecked(), false, '成功したら、空に戻る')
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))
  })
})

describe('アンチパターンの実演（原子の名前で、1つの操作だけに別の部品を当てる）', () => {
  test('名前が合う操作（post）のボタンだけが、別の部品で描かれる', onPage('misskey', { style: 'pinned' }, async ({ page }) => {
    assert.deepEqual(await drawnBy(page), {
      'msie-field': ['インスタンスURL', 'APIキー', '本文'],
      'msie-run': ['接続設定', '再読み込み', '通知を読む'],
      'msie-banner-run': ['投稿する'],
    })
  }))

  test('名前が合わなくなると、読み込みも描画も誤りにならずに、どのボタンも既定の部品に戻る', onPage('misskey', { style: 'pinnedStale' }, async ({ page }) => {
    assert.deepEqual(await drawnBy(page), {
      'msie-field': ['インスタンスURL', 'APIキー', '本文'],
      'msie-run': ['接続設定', '投稿する', '再読み込み', '通知を読む'],
    })
  }))
})
