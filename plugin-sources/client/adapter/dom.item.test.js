/**
 * dom アダプターが、結果が一覧の項目である操作の結果を、ボタンのそばに重ねて描かず、一覧の項目を見分けられるようにすることの仕様。
 * 実際のヘッドレス Chromium に描いた画面で確かめる。reservation・job と、小さな定義（arranged.fixture.js の ledger と shelved）を使う。
 * 重ねて描かないのは、結果が一覧の項目で、その一覧がいま画面に描かれていて、同じ key の項目がいまその一覧にあるあいだだけ。
 * どのテストも、最後に、未捕捉のエラー・コンソールのエラー・外へ向かって止めた要求が無いことを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { expandZone, layoutProblemsAtWidths, linesOutsideNamesAndValues, openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

const SURFACE = 'interactive-ui-surface'
const NARROW = 390

/**
 * テスト用のページを開いて body を実行し、最後に、未捕捉のエラー・コンソールのエラー・外への要求が無いことを確かめる。
 * @param {string} title test-browser/page/<title>.js
 * @param {unknown} pageOptions ページへ渡す値
 * @param {(opened: Opened) => Promise<void>} body
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (title, pageOptions, body) => async (t) => {
  const opened = await openPage(t, title, { page: pageOptions, width: NARROW })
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
const spinbutton = (scope, name) => scope.getByRole('spinbutton', { name, exact: true })
/** @param {Page | Locator} scope @param {string | RegExp} text その項目が含む文字 */
const listitem = (scope, text) => scope.getByRole('listitem').filter({ hasText: text })
/** @param {Page} page @param {string | RegExp} text */
const status = (page, text) => page.getByRole('status').filter({ hasText: text })
/** @param {Page} page @returns {Promise<string[]>} 中身のある status の文字。ボタンのそばに出ているもの */
const shownStatuses = async (page) => (await page.getByRole('status').filter({ hasText: /\S/ }).allInnerTexts()).map((text) => text.trim().replace(/\s+/g, ' '))
/** @param {Page} page @param {string} text @returns {Promise<number>} その文字だけを中身に持つ、見えている要素の数 */
const occurrences = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).count()

/**
 * @param {Page} page
 * @returns {Promise<{ text: string, bar: string }[]>}
 *   直前の結果として見分けられる項目（aria-current="true" の項目）の、先頭の値と、行頭の線（太さと種類）。
 *   印の無い項目に、行頭の線があれば、例外にする（見た目と、支援技術向けの属性が、食い違わないこと）
 */
const currentItems = (page) => page.evaluate(async (selector) => {
  const surface = document.querySelector(selector)
  await surface.updateComplete
  const barOf = (/** @type {Element} */ item) => `${getComputedStyle(item).borderInlineStartWidth} ${getComputedStyle(item).borderInlineStartStyle}`
  const items = [...surface.shadowRoot.querySelectorAll('li')]
  const unmarked = items.filter((item) => item.getAttribute('aria-current') === null && barOf(item) !== '0px none')
  if (unmarked.length > 0) throw new Error('印の無い項目に、行頭の線がある')
  return items.filter((item) => item.getAttribute('aria-current') === 'true').map((item) => ({ text: item.querySelector('dd')?.textContent.trim() ?? '', bar: barOf(item) }))
}, SURFACE)

/**
 * @param {Page} page
 * @returns {Promise<string[]>} 支援技術へ項目（listitem）として公開されている要素のうち、aria-current="true" を持つものの、中の文字。
 *   NOTE: Chromium が、支援技術向けの木に current として載せたかは、CDP の木（Accessibility.getFullAXTree）が、その項目を返さないので、読めない。
 *   確かめるのは、印の属性が、項目として公開されている要素そのものに付いていること
 */
async function accessibleCurrentItems(page) {
  const texts = await page.getByRole('listitem').and(page.locator('[aria-current="true"]')).allInnerTexts()
  return texts.map((text) => text.replace(/\s+/g, ' ').trim())
}

const BAR = '3px solid'

describe('dom アダプターと、結果が一覧の項目である操作', () => {
  describe('基本（reservation、身元あり）', () => {
    /** @param {Page} page @param {string} slotLabel @param {number} quantity */
    async function reserve(page, slotLabel, quantity) {
      const slot = listitem(region(page, '空き枠'), slotLabel)
      await spinbutton(slot, '数量').fill(String(quantity))
      await button(slot, '仮予約する').click()
    }

    for (const arranged of [false, true]) {
      test(`仮予約すると、ボタンのそばは済んだ印だけになり、自分の予約のその項目が、見た目（行頭の線）と支援技術向けの属性（aria-current）で見分けられ、同じ予約の中身は画面に1か所だけになる（関係${arranged ? 'あり' : 'なし'}）`, onPage('reservation', { identity: 'alpha', arranged }, async ({ page }) => {
        assert.deepEqual(await currentItems(page), [])

        await reserve(page, '午前', 2)
        const held = listitem(region(page, '自分の予約'), 'hold-1')
        await held.filter({ hasText: /枠\s*morning\s*数量\s*2\s*状態\s*仮予約中/ }).waitFor()
        await status(page, '仮予約する ✓').waitFor()

        assert.deepEqual(await shownStatuses(page), ['仮予約する ✓'])
        assert.equal(await occurrences(page, 'hold-1'), 1)
        assert.equal(await occurrences(page, '仮予約中'), 1)
        assert.deepEqual(await currentItems(page), [{ text: 'hold-1', bar: BAR }])
        assert.equal(await held.getAttribute('aria-current'), 'true')
        assert.deepEqual(await accessibleCurrentItems(page), ['予約ID hold-1 枠 morning 数量 2 状態 仮予約中 自分の予約を取消'])
        assert.equal(await page.getByRole('group').count(), 0)
        assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
        assert.deepEqual((await linesOutsideNamesAndValues(page)).unexpected, [], '画面に、説明の文章は足さない')
      }))
    }

    test('取消すと、取消のボタンのそばも済んだ印だけになり、取消した項目（一覧に残っている）が見分けられたままになる', onPage('reservation', { identity: 'alpha' }, async ({ page }) => {
      await reserve(page, '午前', 1)
      const held = listitem(region(page, '自分の予約'), 'hold-1')
      await held.waitFor()

      await button(held, '自分の予約を取消').click()
      await held.filter({ hasText: /状態\s*取消済み/ }).waitFor()
      await status(page, '自分の予約を取消 ✓').waitFor()

      assert.deepEqual(await shownStatuses(page), ['仮予約する ✓', '自分の予約を取消 ✓'])
      assert.equal(await occurrences(page, 'hold-1'), 1)
      assert.equal(await occurrences(page, '取消済み'), 1)
      assert.deepEqual(await currentItems(page), [{ text: 'hold-1', bar: BAR }])
    }))

    test('同じ枠でもう一度仮予約すると、見分けられる項目は、新しい予約へ移る', onPage('reservation', { identity: 'alpha' }, async ({ page }) => {
      await reserve(page, '午前', 1)
      await listitem(region(page, '自分の予約'), 'hold-1').waitFor()

      await reserve(page, '午前', 1)
      await listitem(region(page, '自分の予約'), 'hold-2').waitFor()

      assert.deepEqual(await currentItems(page), [{ text: 'hold-2', bar: BAR }])
      assert.deepEqual(await shownStatuses(page), ['仮予約する ✓'])
    }))
  })

  describe('通常（job）', () => {
    /** 待っている一歩を一つ終わらせる。まだ待ちに入っていなければ、入るまで待つ @param {Page} page */
    const advance = (page) => page.waitForFunction(() => globalThis.testControl.advance())

    test('開始すると、途中の経過は一覧の項目にだけ出て、その項目が途中から見分けられ、終わると、ボタンのそばは済んだ印だけになる', onPage('job', {}, async ({ page }) => {
      await spinbutton(page, '件数').fill('2')
      await button(page, '開始').click()
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await item.filter({ hasText: /完了\s*0\s*件数\s*2\s*状態\s*実行中/ }).waitFor()

      assert.equal(await page.getByRole('group').count(), 0, '途中の経過を、ボタンのそばに描かない')
      assert.deepEqual(await shownStatuses(page), [])
      assert.deepEqual(await currentItems(page), [{ text: 'job-1', bar: BAR }])
      assert.equal(await occurrences(page, 'job-1'), 1)

      await advance(page)
      await item.filter({ hasText: /完了\s*1/ }).waitFor()
      assert.equal(await page.getByRole('group').count(), 0)
      assert.equal(await occurrences(page, '実行中'), 1, '進捗は、一覧の項目にだけ出る')

      await advance(page)
      await status(page, '開始 ✓').waitFor()
      assert.deepEqual(await shownStatuses(page), ['開始 ✓'])
      assert.deepEqual(await currentItems(page), [{ text: 'job-1', bar: BAR }])
      assert.equal(await occurrences(page, 'job-1'), 1)
      assert.deepEqual(await accessibleCurrentItems(page), ['ジョブID job-1 完了 2 件数 2 状態 完了 中断を要求 再試行'])
    }))

    test('中断済みのジョブを再試行すると、新しいジョブの項目が見分けられ、再試行のボタンのそばには、途中の経過も結果も出ない', onPage('job', {}, async ({ page }) => {
      await spinbutton(page, '件数').fill('2')
      await button(page, '開始').click()
      const first = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await first.waitFor()
      await button(first, '中断を要求').click()
      await first.filter({ hasText: /状態\s*中断済み/ }).waitFor()

      await button(first, '再試行').click()
      await listitem(region(page, 'ジョブ一覧'), 'job-2').filter({ hasText: /状態\s*実行中/ }).waitFor()

      assert.deepEqual((await currentItems(page)).map((item) => item.text), ['job-1', 'job-2'], '開始の結果（job-1）と、再試行の結果（job-2）')
      assert.equal(await page.getByRole('group').count(), 0)
      assert.equal(await occurrences(page, 'job-2'), 1)
    }))
  })

  describe('特殊（小さな定義 ledger と shelved）', () => {
    test('消す操作の結果は、一覧にもう無いので、いままでどおり、ボタンのそばに描かれ、見分けられる項目は無い', onPage('ledger', {}, async ({ page }) => {
      await listitem(region(page, '記録'), 'entry-1').waitFor()

      await button(page, '最後の記録を消す').click()
      await status(page, 'entry-1').waitFor()

      assert.deepEqual(await shownStatuses(page), ['記録ID entry-1 件名 最初の記録'])
      assert.equal(await region(page, '記録').getByRole('listitem').count(), 0)
      assert.deepEqual(await currentItems(page), [])
    }))

    test('足した項目は一覧で見分けられ、そのあと消すと、足す操作の結果も、一覧に無くなるので、ボタンのそばに描かれる', onPage('ledger', {}, async ({ page }) => {
      await page.getByRole('textbox', { name: '件名', exact: true }).fill('二つ目')
      await button(page, '記録を足す').click()
      await status(page, '記録を足す ✓').waitFor()
      assert.deepEqual(await currentItems(page), [{ text: 'entry-2', bar: BAR }])
      assert.equal(await occurrences(page, 'entry-2'), 1)

      await button(page, '最後の記録を消す').click()
      await status(page, /^\s*記録ID\s*entry-2/).first().waitFor()

      assert.deepEqual(await shownStatuses(page), ['記録ID entry-2 件名 二つ目', '記録ID entry-2 件名 二つ目'])
      assert.deepEqual(await currentItems(page), [])
    }))

    test('項目を読んで返すだけの操作（changes に一覧を書かない）の結果も、ボタンのそばは済んだ印だけになり、その項目が見分けられる', onPage('ledger', {}, async ({ page }) => {
      const item = listitem(region(page, '記録'), 'entry-1')

      await button(item, '記録を読む').click()
      await status(page, '記録を読む ✓').waitFor()

      assert.deepEqual(await shownStatuses(page), ['記録を読む ✓'])
      assert.deepEqual(await currentItems(page), [{ text: 'entry-1', bar: BAR }])
    }))

    test('項目ごとの操作を持たない一覧でも、足した項目が見分けられる', onPage('ledger', { shelved: true }, async ({ page }) => {
      await button(page, '棚を開ける').click()
      await status(page, '棚を開ける ✓').waitFor()

      await button(page, '記録を足す').click()
      await status(page, '記録を足す ✓').waitFor()

      assert.deepEqual(await currentItems(page), [{ text: 'entry-2', bar: BAR }])
      assert.equal(await occurrences(page, 'entry-2'), 1)
      assert.deepEqual(await accessibleCurrentItems(page), ['記録ID entry-2 件名 足した記録'])
    }))

    test('一覧が、畳まれた区画の中にあって画面に描かれていないあいだは、結果は、いままでどおり、ボタンのそばに描かれ、区画を開くと、済んだ印だけになって、項目が見分けられる', onPage('ledger', { shelved: true, opened: true }, async ({ page }) => {
      assert.equal(await button(page, '棚').getAttribute('aria-expanded'), 'false', '幅390pxでは、役目を果たし終えた棚は、畳んだ状態から始まる')

      await button(page, '記録を足す').click()
      await status(page, 'entry-2').waitFor()
      assert.deepEqual(await shownStatuses(page), ['記録ID entry-2 件名 足した記録'])

      await expandZone(page, '棚')
      await status(page, '記録を足す ✓').waitFor()

      assert.deepEqual(await shownStatuses(page), ['記録を足す ✓'])
      assert.deepEqual(await currentItems(page), [{ text: 'entry-2', bar: BAR }])
    }))
  })

  describe('異常（失敗と、結果が一覧の項目でない操作は、変わらない）', () => {
    test('在庫を超える仮予約は、失敗の文言が alert に出て、済んだ印も、見分けられる項目も出ない', onPage('reservation', { identity: 'alpha' }, async ({ page }) => {
      const morning = listitem(region(page, '空き枠'), '午前')
      await spinbutton(morning, '数量').fill('9')
      await button(morning, '仮予約する').click()
      await page.getByRole('alert').waitFor()

      assert.equal((await page.getByRole('alert').innerText()).trim(), '在庫が足りません')
      assert.deepEqual(await shownStatuses(page), [])
      assert.deepEqual(await currentItems(page), [])
    }))

    test('結果が一覧の項目でない操作（csv の検証の結果）は、いままでどおり、結果がボタンのそばに描かれる', onPage('csv', {}, async ({ page }) => {
      await page.getByRole('textbox', { name: 'CSV本文', exact: true }).fill('id,name,quantity,price\nA1,りんご,2,1.50\n')
      await button(page, 'CSVを検証').click()
      await page.getByRole('status').filter({ hasText: /\S/ }).first().waitFor()

      assert.equal((await shownStatuses(page))[0].includes('✓'), false)
      assert.deepEqual(await currentItems(page), [])
    }))
  })
})
