/**
 * 作った単一の HTML（dist/*.html）を、ホストなしでブラウザーで開いたときの仕様。組み込んだ dom（と、登録先があれば webmcp）が動く。
 * `npm run build` と同じ build() で作り直してから、実際のヘッドレス Chromium で file:// のまま開いて確かめる。
 * ホストを注入した場合は host/browser.test.js が、Node で実行した場合は host/cli.test.js と app/misskey/main.test.js が確かめる。
 * job のワーカーは実物（一歩 400 ミリ秒）なので、件数は小さくする。
 * misskey のページは、127.0.0.1 の模擬サーバーだけを相手にする。file:// のページからは別オリジンになるので、CORS のヘッダーを足す中継を前に置く。
 * WebMCP は、偽の登録先（test-browser/harness.js の FAKE_MODEL_CONTEXT）で確かめる。ブラウザーの実物の WebMCP ではない。
 */
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from './build.js'
import { startMockServer } from './app/misskey/mock-server.fixture.js'
import {
  FAKE_MODEL_CONTEXT, deepContent, executeTool, expandZone, layoutProblemsAtWidths, openFile, registeredTools, startCorsRelay, structure, visibleLines,
} from './test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

/** 偽のAPIキー。実在の鍵ではなく、画面のどこにも現れないことを確かめるための目印 */
const API_KEY = 'test-token-pages-5b1e8d'
const SURFACE = 'msie-surface'

/** 1×1 の PNG。模擬サーバーのノートが指す絵文字の画像として返す */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wn8AAAAASUVORK5CYII=', 'base64')
const EMOJI_URL = 'https://example.social/emoji/my_emoji.webp'

/** @type {Record<string, string>} ページの名前から、HTML の絶対パスへ */
let pages = {}

before(async () => {
  pages = Object.fromEntries((await build()).map(({ name, html }) => [name, html]))
})

/** @param {Page} page @param {string} name 見出しの文言 */
const region = (page, name) => page.getByRole('region', { name, exact: true })
/** @param {Page | import('playwright-core').Locator} page @param {string} name */
const button = (page, name) => page.getByRole('button', { name, exact: true })
/** @param {Page} page @returns {Promise<string[]>} 区画の名前（階層2の見出しの文言）。画面の順 */
const zoneNames = async (page) => (await page.getByRole('heading', { level: 2 }).allInnerTexts()).map((text) => text.trim())

/**
 * zod と arktype のページでは、起動時に eval の類が一度だけ試され、CSP がそれを止める（検証も画面も、そのまま動く）。
 * そのときに出る違反の通知。ほかの違反は、あってはいけない
 */
const EVAL_PROBE = 'script-src eval'

/**
 * 未捕捉のエラー・コンソールのエラー・外へ向かった要求が無く、CSP 違反が、決まったものだけであること。
 * @param {import('./test-browser/harness.js').Opened} opened
 * @param {readonly string[]} [expectedViolations] eval を試さないライブラリ（valibot）だけのページでは、空を渡す
 */
async function assertNoErrors(opened, expectedViolations = [EVAL_PROBE]) {
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
  assert.deepEqual([...new Set(await opened.policyViolations())], expectedViolations)
}

describe('単一HTML（dist/*.html）を、ホストなしでブラウザーで開く', () => {
  test('build() は、job（zod・valibot・arktype）と csv と misskey と reservation のページを dist へ作る', () => {
    assert.deepEqual(Object.keys(pages).sort(), ['csv', 'job', 'job-arktype', 'job-valibot', 'misskey', 'reservation'])
  })

  test('reservation のページを file:// で開いて午前を2つ仮予約すると、自分の予約に現れて空きが減り、取消すと取消済みになって空きが戻る', async (t) => {
    const opened = await openFile(t, pages.reservation)
    const { page } = opened
    const morning = region(page, '空き枠').getByRole('listitem').filter({ hasText: '午前' })

    await morning.getByRole('spinbutton', { name: '数量', exact: true }).fill('2')
    await button(morning, '仮予約する').click()
    const held = region(page, '自分の予約').getByRole('listitem').filter({ hasText: 'hold-1' })
    await held.filter({ hasText: /枠\s*morning\s*数量\s*2\s*状態\s*仮予約中/ }).waitFor()
    await morning.filter({ hasText: /空き\s*1/ }).waitFor()
    await button(held, '自分の予約を取消').click()

    await held.filter({ hasText: /状態\s*取消済み/ }).waitFor()
    await morning.filter({ hasText: /空き\s*3/ }).waitFor()
    assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
    await assertNoErrors(opened)
  })

  test('misskey のページを file:// で開いて、模擬サーバーに対して 接続設定 → 投稿 → 再読み込み → リアクション → 通知 を行うと、それぞれが画面に現れ、APIキーは画面に残らず、外へ向かう要求は 0 件になる', async (t) => {
    const mock = await startMockServer()
    t.after(mock.close)
    const relay = await startCorsRelay(mock.url)
    t.after(relay.close)
    const opened = await openFile(t, pages.misskey)
    const { page } = opened
    // 通信は 127.0.0.1 だけにする。ノートが指す絵文字の画像は、要求を横取りして手元の PNG を返す
    await opened.context.route(EMOJI_URL, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))

    // 接続設定の前は、接続の区画が待たれているので、幅390pxでも開いている
    await page.getByRole('textbox', { name: 'インスタンスURL', exact: true }).fill(relay.url)
    await page.locator('input[type="password"]').fill(API_KEY)
    await button(page, '接続設定').click()
    await page.getByRole('status').filter({ hasText: '接続設定 ✓' }).waitFor()
    assert.equal(await region(page, '接続先').getByRole('checkbox', { name: 'APIキー', exact: true }).isChecked(), true)

    await page.getByRole('textbox', { name: '本文', exact: true }).fill('ビルドしたページからの投稿')
    await button(page, '投稿する').click()
    await region(page, 'ソーシャルTL').getByRole('listitem').filter({ hasText: 'ビルドしたページからの投稿' }).waitFor()

    await button(page, '再読み込み').click()
    await page.getByRole('status').filter({ hasText: '再読み込み ✓' }).waitFor()
    const note = region(page, 'ソーシャルTL').getByRole('listitem').filter({ hasText: 'alice' })
    assert.match(await note.innerText(), /hello\s*<script>evil<\/script>/)
    assert.equal(await note.getByRole('img', { name: ':my_emoji:', exact: true }).evaluate(async (image) => {
      await image.decode()
      return image.naturalWidth > 0
    }), true)
    assert.equal(await page.evaluate((selector) => document.querySelector(selector).shadowRoot.querySelectorAll('script').length, SURFACE), 0)

    await note.getByRole('textbox', { name: 'リアクション（絵文字または :shortcode:）', exact: true }).fill(':my_emoji:')
    await button(note, 'リアクションを付ける').click()
    await note.filter({ hasText: /:my_emoji:\s*3/ }).waitFor()

    await button(page, '通知を読む').click()
    await region(page, '通知').getByRole('listitem').filter({ hasText: /相手\s*bob\s*種類\s*reaction/ }).waitFor()

    assert.deepEqual(mock.requests.map((request) => request.path), [
      '/api/notes/create',
      '/api/notes/hybrid-timeline',
      '/api/notes/hybrid-timeline',
      '/api/notes/reactions/create',
      '/api/notes/hybrid-timeline',
      '/api/i/notifications',
    ])
    assert.deepEqual(mock.requests[0].body, { text: 'ビルドしたページからの投稿' })
    assert.deepEqual(mock.requests[3].body, { noteId: 'note-1', reaction: ':my_emoji:' })
    // 鍵の値は出力に残さないよう、合ったかどうかだけを確かめる
    assert.equal(mock.requests.every((request) => request.authorization === `Bearer ${API_KEY}`), true)
    const content = await deepContent(page)
    assert.equal(content.includes('ビルドしたページからの投稿'), true, '検査の対象に、描いた中身が入っている')
    assert.equal(content.includes(API_KEY), false)
    assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
    assert.equal(opened.blockedRequests.length, 0)
    await assertNoErrors(opened)
  })

  test('misskey のページで接続設定を保存してからページを開き直すと、区画の順が 接続・タイムライン・通知 から タイムライン・通知・接続 に変わり、接続先が localStorage から戻り、設定し直さずに再読み込みできて、APIキーは画面に現れない', async (t) => {
    const mock = await startMockServer()
    t.after(mock.close)
    const relay = await startCorsRelay(mock.url)
    t.after(relay.close)
    const opened = await openFile(t, pages.misskey)
    const { page } = opened
    await opened.context.route(EMOJI_URL, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
    assert.deepEqual(await zoneNames(page), ['接続', 'タイムライン', '通知'])
    await page.getByRole('textbox', { name: 'インスタンスURL', exact: true }).fill(relay.url)
    await page.locator('input[type="password"]').fill(API_KEY)
    await button(page, '接続設定').click()
    await page.getByRole('status').filter({ hasText: '接続設定 ✓' }).waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'インスタンスURL', exact: true }).isVisible(), true, '接続設定をした直後は、接続の区画は畳まれない')
    assert.deepEqual(await zoneNames(page), ['接続', 'タイムライン', '通知'], '接続設定をした直後は、同じ画面のままなので、区画の順は入れ替わらない')

    await page.reload()
    // 開き直すと、役目を果たし終えた接続の区画は、幅390pxでは畳んだ状態から始まる
    await page.getByRole('heading', { name: '接続', exact: true }).getByRole('button', { expanded: false }).waitFor()
    assert.deepEqual(await zoneNames(page), ['タイムライン', '通知', '接続'], '開き直すと、そのときの配置の順で描く')
    assert.equal(await page.getByRole('textbox', { name: 'インスタンスURL', exact: true }).isVisible(), false)
    await expandZone(page, '接続')
    await region(page, '接続先').filter({ hasText: relay.url }).waitFor()

    assert.equal(await region(page, '接続先').getByRole('checkbox', { name: 'APIキー', exact: true }).isChecked(), true)
    await button(page, '再読み込み').click()
    await region(page, 'ソーシャルTL').getByRole('listitem').filter({ hasText: 'alice' }).waitFor()
    assert.deepEqual(mock.requests.map((request) => request.path), ['/api/notes/hybrid-timeline'])
    assert.equal(mock.requests[0].authorization === `Bearer ${API_KEY}`, true)
    assert.equal((await deepContent(page)).includes(API_KEY), false)
    await assertNoErrors(opened)
  })

  test('misskey のページで、模擬サーバーが要求を断ると、状態コードだけを含む文言が alert に出て、鍵も応答の中身も出ない', async (t) => {
    const mock = await startMockServer({ rejectWith: 401 })
    t.after(mock.close)
    const relay = await startCorsRelay(mock.url)
    t.after(relay.close)
    const opened = await openFile(t, pages.misskey)
    const { page } = opened

    await page.getByRole('textbox', { name: 'インスタンスURL', exact: true }).fill(relay.url)
    await page.locator('input[type="password"]').fill(API_KEY)
    await button(page, '接続設定').click()
    await page.getByRole('status').filter({ hasText: '接続設定 ✓' }).waitFor()
    await button(page, '再読み込み').click()

    const alert = page.getByRole('alert')
    await alert.waitFor()
    assert.equal((await alert.innerText()).trim(), 'Misskey APIが拒否しました (HTTP 401)')
    assert.equal(mock.requests.length, 1)
    assert.equal((await deepContent(page)).includes(API_KEY), false)
    assert.deepEqual({ pageErrors: opened.pageErrors, blockedRequests: opened.blockedRequests }, { pageErrors: [], blockedRequests: [] })
  })

  test('job のページを file:// で開いてジョブを開始すると、実物のワーカーで完了まで進み、言語を切り替えると表示が英語になる', async (t) => {
    const opened = await openFile(t, pages.job)
    const { page } = opened
    assert.equal(new URL(page.url()).protocol, 'file:')

    await page.getByRole('spinbutton', { name: '件数', exact: true }).fill('2')
    await button(page, '開始').click()
    const item = region(page, 'ジョブ一覧').getByRole('listitem').filter({ hasText: 'job-1' })
    await item.filter({ hasText: /状態\s*実行中/ }).waitFor()
    await page.getByRole('status').filter({ hasText: '開始 ✓' }).waitFor()
    assert.match(await item.innerText(), /完了\s*2\s*件数\s*2\s*状態\s*完了/)
    assert.equal(await item.getAttribute('aria-current'), 'true', '開始の結果は、一覧の項目として見分けられる')

    await page.getByRole('combobox', { name: '言語', exact: true }).selectOption({ label: 'English' })
    await button(page, '言語を変更').click()

    await region(page, 'Jobs').getByRole('listitem').filter({ hasText: /Completed\s*2\s*Count\s*2\s*Status\s*Completed/ }).waitFor()
    assert.equal(await button(page, 'Start').count(), 1)
    assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
    await assertNoErrors(opened)
  })

  test('csv のページを file:// で開いて本文を取り込むと、行が並び、書き出すと合計列付きの本文をダウンロードできる', async (t) => {
    const opened = await openFile(t, pages.csv)
    const { page } = opened

    await page.getByRole('textbox', { name: 'CSV本文', exact: true }).fill('id,name,quantity,price\nA1,りんご,2,1.50\n')
    await button(page, 'CSVを検証').click()
    await region(page, '変換プレビュー').getByRole('listitem').filter({ hasText: /名前\s*りんご\s*数量\s*2\s*単価\s*1\.50\s*合計\s*3\.00/ }).waitFor()
    await button(page, 'CSVを出力').click()
    const link = page.getByRole('status').getByRole('link', { name: 'CSVを出力 ↓', exact: true })
    await link.waitFor()
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()])

    assert.equal(await readFile(await download.path(), 'utf8'), 'id,name,quantity,price,total\r\nA1,りんご,2,1.50,3.00\r\n')
    await download.delete()
    assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
    await assertNoErrors(opened)
  })

  test('zod・valibot・arktype の job のページは、開いた直後・ジョブの完了後・英語への切り替え後の、画面の文字と要素の木が一致する', async (t) => {
    /** @param {string} name */
    const snapshots = async (name) => {
      const opened = await openFile(t, pages[name])
      const { page } = opened
      /** @type {Record<string, { lines: string[], tree: string[] }>} */
      const taken = {}
      /** @param {string} moment */
      const take = async (moment) => { taken[moment] = { lines: await visibleLines(page), tree: await structure(page) } }

      await take('開いた直後')
      await page.getByRole('spinbutton', { name: '件数', exact: true }).fill('1')
      await button(page, '開始').click()
      await page.getByRole('status').filter({ hasText: /^\S+ ✓$/ }).waitFor()
      await take('完了後')
      await page.getByRole('combobox', { name: '言語', exact: true }).selectOption('en')
      await button(page, '言語を変更').click()
      await page.getByRole('status').filter({ hasText: 'Change language ✓' }).waitFor()
      await take('英語')
      await assertNoErrors(opened, name === 'job-valibot' ? [] : [EVAL_PROBE])
      return taken
    }

    const zod = await snapshots('job')
    const valibot = await snapshots('job-valibot')
    const arktype = await snapshots('job-arktype')

    assert.ok(zod['開いた直後'].lines.includes('ジョブ一覧') && zod['完了後'].lines.includes('job-1') && zod['英語'].lines.includes('Jobs'), '比べる中身に、描いた画面が入っている')
    assert.deepEqual(valibot, zod)
    assert.deepEqual(arktype, zod)
  })

  describe('WebMCP（偽の document.modelContext を先に置く。組み込みの dom と webmcp が、同じ実行コンテクストに接続する）', () => {
    test('登録先の無い素のブラウザーでは、webmcp を飛ばして画面だけを描き、エラーを出さない', async (t) => {
      const opened = await openFile(t, pages.csv)

      assert.deepEqual(
        await opened.page.evaluate(() => [typeof document.modelContext, typeof navigator.modelContext, document.querySelectorAll('msie-surface').length]),
        ['undefined', 'undefined', 1],
      )
      await assertNoErrors(opened)
    })

    test('reservation のページの画面で仮予約すると、ツールの読取にも同じ予約が現れ、ツールで仮予約すると、画面の自分の予約と空きに現れる', async (t) => {
      const opened = await openFile(t, pages.reservation, { scripts: [FAKE_MODEL_CONTEXT] })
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

    test('misskey のページでは、人にだけ見せる接続設定と接続先はツールにならず、ほかの操作と状態が present の順に登録されて、アプリが添えた webmcp 宛ての設定が注記に効く', async (t) => {
      const opened = await openFile(t, pages.misskey, { scripts: [FAKE_MODEL_CONTEXT] })

      const { tools, refused } = await registeredTools(opened.page)

      assert.deepEqual(tools.map((tool) => tool.name), ['misskey_post', 'misskey_reload', 'misskey_timeline', 'misskey_react', 'misskey_readNotifications', 'misskey_notifications'])
      assert.deepEqual(tools.filter((tool) => tool.annotations.consequentialHint).map((tool) => tool.name), ['misskey_post'])
      assert.deepEqual(tools.filter((tool) => tool.annotations.untrustedContentHint).map((tool) => tool.name), ['misskey_timeline', 'misskey_notifications'])
      assert.deepEqual(refused, [])
      // 画面には、人にだけ見せる操作が出ている（接続設定の前なので、接続の区画は開いている）
      assert.equal(await button(opened.page, '接続設定').count(), 1)
      await assertNoErrors(opened)
    })
  })
})
