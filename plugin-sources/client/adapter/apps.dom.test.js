/**
 * dom アダプターを、reservation と misskey の定義で確かめる。実際のヘッドレス Chromium で、描いた画面を操作する。
 * misskey のページは偽の api を使い、通信はしない。画像の URL への要求は、テストが横取りして手元の PNG を返す。
 * どのテストも、最後に、未捕捉のエラー・コンソールのエラー・外へ向かって止めた要求が無いことを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deepContent, layoutProblemsAtWidths, linesOutsideNamesAndValues, openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

/** 偽の鍵。実在の鍵ではなく、画面のどこにも現れないことを確かめるための目印 */
const API_KEY = 'test-token-dom-7f3a9c'
const HOST = 'https://example.social'
const SURFACE = 'interactive-ui-surface'

/** 1×1 の PNG。ノートが指す絵文字の画像として返す */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wn8AAAAASUVORK5CYII=', 'base64')
const EMOJI_URL = 'https://emoji.invalid/my_emoji.png'

/**
 * テスト用のページを開いて body を実行し、最後に、未捕捉のエラー・コンソールのエラー・外への要求が無いことを確かめる。
 * @param {string} title test-browser/page/<title>.js
 * @param {unknown} pageOptions ページへ渡す値
 * @param {(opened: Opened) => Promise<void>} body
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (title, pageOptions, body) => async (t) => {
  const opened = await openPage(t, title, { page: pageOptions })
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
/** @param {Page | Locator} scope @param {string} name */
const spinbutton = (scope, name) => scope.getByRole('spinbutton', { name, exact: true })
/** @param {Page | Locator} scope @param {string | RegExp} text その項目が含む文字 */
const listitem = (scope, text) => scope.getByRole('listitem').filter({ hasText: text })
/** @param {Page} page @param {string | RegExp} text 最後の要素を示す区画が含む文字 */
const status = (page, text) => page.getByRole('status').filter({ hasText: text })
/** @param {Page} page APIキーの入力部品。password の入力は textbox の役割を持たないので、型で探す */
const apiKeyInput = (page) => page.locator('input[type="password"]')

/** @param {Page} page 画面から接続設定を保存する */
async function configure(page) {
  await textbox(page, 'インスタンスURL').fill(HOST)
  await apiKeyInput(page).fill(API_KEY)
  await button(page, '接続設定').click()
  await status(page, '接続設定 ✓').waitFor()
}

/** @param {Opened} opened 絵文字の画像の要求を、外へ出さずに手元の PNG で答える */
const serveEmoji = (opened) => opened.context.route(EMOJI_URL, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))

describe('dom アダプターと、reservation・misskey', () => {
  describe('reservation', () => {
    test('身元のある利用者が午前を2つ仮予約すると、自分の予約に表示名で現れ、空きが減り、取消すと取消済みになって空きが戻る', onPage('reservation', { identity: 'alpha' }, async ({ page }) => {
      const morning = listitem(region(page, '空き枠'), '午前')
      await spinbutton(morning, '数量').fill('2')
      await button(morning, '仮予約する').click()

      const held = listitem(region(page, '自分の予約'), 'hold-1')
      await held.filter({ hasText: /枠\s*morning\s*数量\s*2\s*状態\s*仮予約中/ }).waitFor()
      await morning.filter({ hasText: /空き\s*1/ }).waitFor()

      await button(held, '自分の予約を取消').click()

      await held.filter({ hasText: /状態\s*取消済み/ }).waitFor()
      await morning.filter({ hasText: /空き\s*3/ }).waitFor()
      assert.equal(await button(held, '自分の予約を取消').isDisabled(), true)
      assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
      assert.deepEqual((await linesOutsideNamesAndValues(page)).unexpected, [])
    }))

    test('別の身元の利用者が仮予約しても、画面の自分の予約には現れず、その予約の ID も画面のどこにも無く、空きだけが減る', onPage('reservation', { identity: 'alpha' }, async ({ page }) => {
      const reserved = await page.evaluate(() => globalThis.testControl.invokeAs('beta', 'reserve', { slot: 'morning', quantity: 2 }))

      await listitem(region(page, '空き枠'), '午前').filter({ hasText: /空き\s*1/ }).waitFor()

      assert.equal(reserved.value.id, 'hold-1')
      assert.equal(await region(page, '自分の予約').getByRole('listitem').count(), 0)
      const content = await deepContent(page)
      assert.equal(content.includes('空き枠'), true, '検査の対象に、描いた中身が入っている')
      assert.equal(content.includes('hold-1'), false)
      assert.equal(content.includes('beta'), false)
    }))

    test('2人が同じ最後の1枠を取り合うと、画面の利用者か、別の身元の利用者の片方だけが成立する', onPage('reservation', { identity: 'alpha' }, async ({ page }) => {
      await page.evaluate(() => globalThis.testControl.invokeAs('beta', 'reserve', { slot: 'afternoon', quantity: 1 }))
      const afternoon = listitem(region(page, '空き枠'), '午後')
      await afternoon.filter({ hasText: /空き\s*1/ }).waitFor()
      await spinbutton(afternoon, '数量').fill('1')

      // 画面のボタンを押した直後に、別の身元の呼び出しを重ねる
      const [, other] = await Promise.all([
        button(afternoon, '仮予約する').click(),
        page.evaluate(() => globalThis.testControl.invokeAs('beta', 'reserve', { slot: 'afternoon', quantity: 1 })),
      ])
      await afternoon.filter({ hasText: /空き\s*0/ }).waitFor()
      await page.locator(`${SURFACE} [role="status"]:not(:empty), ${SURFACE} [role="alert"]`).first().waitFor()

      const ownHeld = await region(page, '自分の予約').getByRole('listitem').count()
      const alerts = await page.getByRole('alert').allInnerTexts()
      const otherWon = 'value' in other
      assert.equal(ownHeld + (otherWon ? 1 : 0), 1, '成立したのは片方だけ')
      assert.deepEqual(alerts.map((text) => text.trim()), otherWon ? ['在庫が足りません'] : [])
      if (!otherWon) assert.deepEqual(other.error, { code: 'failed', message: '在庫が足りません' })
    }))

    test('身元が無いと、どの枠の仮予約も無効になっている', onPage('reservation', {}, async ({ page }) => {
      const buttons = region(page, '空き枠').getByRole('button', { name: '仮予約する', exact: true })

      assert.equal(await buttons.count(), 2)
      assert.deepEqual(await buttons.evaluateAll((elements) => elements.map((element) => element.disabled)), [true, true])
    }))
  })

  describe('misskey', () => {
    test('接続設定の前は、接続先が空の表示で、投稿・再読み込み・通知を読む が無効で、APIキーの入力は文字を見せない password になっている', onPage('misskey', { expectedToken: API_KEY }, async ({ page }) => {
      assert.equal((await region(page, '接続先').innerText()).replace('接続先', '').trim(), '—')
      for (const name of ['投稿する', '再読み込み', '通知を読む']) assert.equal(await button(page, name).isDisabled(), true, name)
      assert.equal(await apiKeyInput(page).count(), 1)
      assert.equal(await apiKeyInput(page).evaluate((element) => element.labels[0].textContent), 'APIキー')
    }))

    test('接続設定を保存すると、接続先にURLと、APIキーが設定済みであることを表すチェックだけが出て、ほかの操作が有効になる', onPage('misskey', { expectedToken: API_KEY }, async ({ page }) => {
      await configure(page)

      const shown = region(page, '接続先')
      assert.match(await shown.innerText(), /インスタンスURL\s*https:\/\/example\.social/)
      const mark = shown.getByRole('checkbox', { name: 'APIキー', exact: true })
      assert.deepEqual([await mark.isChecked(), await mark.isDisabled()], [true, true])
      for (const name of ['投稿する', '再読み込み', '通知を読む']) assert.equal(await button(page, name).isDisabled(), false, name)
      assert.equal(await apiKeyInput(page).inputValue(), '', '成功したら、入力した鍵を入力部品に残さない')
    }))

    test('第三者の文章の中の <script> やイベント属性は、文字として表示され、要素にも実行にもならない', onPage('misskey', { expectedToken: API_KEY }, async (opened) => {
      const { page } = opened
      await serveEmoji(opened)
      await configure(page)
      await button(page, '再読み込み').click()
      const note = listitem(region(page, 'ソーシャルTL'), 'alice')
      await note.waitFor()

      const text = await note.innerText()
      assert.equal(text.includes('<script>globalThis.injected = true</script><img src=x onerror="globalThis.injected = true">'), true)
      assert.deepEqual(await page.evaluate((selector) => {
        const root = document.querySelector(selector).shadowRoot
        return { scripts: root.querySelectorAll('script').length, handlers: root.querySelectorAll('[onerror]').length, injected: globalThis.injected ?? null }
      }, SURFACE), { scripts: 0, handlers: 0, injected: null })
    }))

    test('本文の :name: は、認証情報の無い https の対応だけが alt に :name: を持つ画像になり、ほかは文字のまま残る', onPage('misskey', { expectedToken: API_KEY }, async (opened) => {
      const { page } = opened
      await serveEmoji(opened)
      await configure(page)
      await button(page, '再読み込み').click()
      const note = listitem(region(page, 'ソーシャルTL'), 'alice')
      await note.waitFor()

      const images = await note.getByRole('img').evaluateAll((elements) => elements.map((element) => [element.getAttribute('alt'), element.getAttribute('src'), element.referrerPolicy]))
      assert.deepEqual(images, [[':my_emoji:', EMOJI_URL, 'no-referrer']])
      assert.equal(await note.getByRole('img').evaluate(async (image) => {
        await image.decode()
        return image.naturalWidth > 0
      }), true)
      assert.match(await note.innerText(), /hello\s+:missing: :unsafe: :http_emoji: :with_credentials: <script>/)
    }))

    test('接続設定 → 投稿 → 再読み込み → 項目ごとのリアクション → 通知 を画面から行うと、それぞれの結果が区画に現れ、APIキーは文書・影の木・入力部品の値のどこにも残らない', onPage('misskey', { expectedToken: API_KEY }, async (opened) => {
      const { page } = opened
      await serveEmoji(opened)
      await configure(page)

      await textbox(page, '本文').fill('画面からの投稿\n2行目')
      await button(page, '投稿する').click()
      const posted = listitem(region(page, 'ソーシャルTL'), '画面からの投稿')
      await posted.waitFor()
      assert.match(await posted.innerText(), /画面からの投稿\n2行目/, '改行を保ったまま表示する')

      await button(page, '再読み込み').click()
      await status(page, '再読み込み ✓').waitFor()
      const note = listitem(region(page, 'ソーシャルTL'), 'alice')
      await textbox(note, 'リアクション（絵文字または :shortcode:）').fill(':my_emoji:')
      await button(note, 'リアクションを付ける').click()
      await note.filter({ hasText: /:my_emoji:\s*3/ }).waitFor()

      await button(page, '通知を読む').click()
      await listitem(region(page, '通知'), 'bob').filter({ hasText: /相手\s*bob\s*種類\s*reaction/ }).waitFor()

      const calls = await page.evaluate(() => globalThis.testControl.calls)
      assert.deepEqual(calls.map((call) => [call.endpoint, call.detail]), [
        ['post', '画面からの投稿\n2行目'], ['timeline', null], ['timeline', null],
        ['react', { noteId: 'note-1', reaction: ':my_emoji:' }], ['timeline', null], ['notifications', null],
      ])
      assert.equal(calls.every((call) => call.authorized && call.host === HOST), true)
      const content = await deepContent(page)
      assert.equal(content.includes('画面からの投稿'), true, '検査の対象に、描いた中身が入っている')
      assert.equal(content.includes(API_KEY), false)
      assert.deepEqual(await layoutProblemsAtWidths(page, [390, 1280]), [])
    }))

    test('URL として読めない接続先を入れると、操作は実行されず、不正の内容がその入力に結び付き、入力したAPIキーは画面の文字に出ない', onPage('misskey', { expectedToken: API_KEY }, async ({ page }) => {
      await textbox(page, 'インスタンスURL').fill('example')
      await apiKeyInput(page).fill(API_KEY)
      await button(page, '接続設定').click()

      const host = textbox(page, 'インスタンスURL')
      await page.locator(`${SURFACE} [aria-invalid="true"]`).waitFor()
      assert.equal(await host.getAttribute('aria-invalid'), 'true')
      assert.equal((await region(page, '接続先').innerText()).replace('接続先', '').trim(), '—')
      const visible = await page.evaluate((selector) => document.querySelector(selector).shadowRoot.textContent, SURFACE)
      assert.equal(visible.includes(API_KEY), false)
    }))

    test('受け付けない接続先（ループバック以外の http）を保存しようとすると、作者の文言が alert として示される', onPage('misskey', { expectedToken: API_KEY }, async ({ page }) => {
      await textbox(page, 'インスタンスURL').fill('http://example.social')
      await apiKeyInput(page).fill(API_KEY)
      await button(page, '接続設定').click()

      const alert = page.getByRole('alert')
      await alert.waitFor()
      assert.equal((await alert.innerText()).trim(), 'HTTPSのインスタンスURLを指定してください（ローカルホストのみHTTP可）')
      assert.equal(await button(page, '再読み込み').isDisabled(), true)
    }))
  })
})
