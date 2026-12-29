/**
 * Misskey の見た目の、操作のフォームと、成り行きの窓（kit/misskey/course.js）が、題材に依らず、操作に同じに当たること。
 * フォローの宣言の画面（テスト用のページ test-browser/page/follow.js）を、Misskey のスタイル（kit/misskey/style.js）で描き、実際のヘッドレス Chromium で開く。
 * 相手は、127.0.0.1 の模擬サーバーだけ。 * 確かめること: 待ち・済んだ印の窓が、ページの中の操作でも出ること。実行の前の確かめ（confirm）が、窓で出て、答えで、送るか・送らないかが決まること。
 * 窓そのもの（見た目・開閉の動き・フォーカスの閉じ込め）は、ホストの持ち分。ここの窓は、偽のホストの窓（host/misskey.fixture.js の fakeWindows）
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage, startCorsRelay } from '../test-browser/harness.js'
import { TOKEN, startMockServer } from '../app/follow/mock-server.fixture.js'
import { ME, shownFrom } from '../app/follow/scenario.fixture.js'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {import('playwright-core').Locator} Locator
 * @typedef {import('../test-browser/harness.js').Opened} Opened
 * @typedef {Awaited<ReturnType<typeof startMockServer>>} MockServer
 */

const FOLLOW = 'フォロー'
const UNFOLLOW = 'フォロー解除'
/** 確かめの窓の名前（本体の窓と同じに、問いの文） */
const UNFOLLOW_ASKED = 'キャロルのフォローを解除しますか？'
/** 窓の口の名前（Misskey の言葉。テスト用のページの言語は、日本語） */
const OK = 'OK'
const CANCEL = 'キャンセル'

/**
 * @param {import('node:test').TestContext} t
 * @param {readonly string[]} [scripts] ページのスクリプトより先に実行するスクリプト
 * @returns {Promise<Opened & { server: MockServer }>} フォローの画面を、Misskey のスタイルで開いたもの
 */
async function openFollow(t, scripts = []) {
  const server = await startMockServer()
  t.after(server.close)
  const relay = await startCorsRelay(server.url)
  t.after(relay.close)
  const opened = await openPage(t, 'follow', { page: { origin: relay.url, token: TOKEN, identity: ME, shown: shownFrom(server), style: 'misskey' }, scripts })
  await userOf(opened.page, 'user004').waitFor()
  return { ...opened, server }
}

/** @param {Page} page @param {string} userId @returns {Locator} そのユーザーの記事 */
const userOf = (page, userId) => page.getByRole('article').filter({ hasText: userId }).first()
/** @param {Page | Locator} scope @param {string} name @returns {Locator} */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
/** @param {MockServer} server @returns {string[]} 模擬サーバーが受けた要求のうち、開いたときに画面が自分から読む一覧を除いた、経路と相手 */
const requestsOf = (server) =>
  server.requests
    .filter((request) => request.path !== '/api/following/requests/list')
    .map((request) => `${request.path.replace('/api/', '')} ${request.body.userId}`)
/**
 * 済んだ印の窓が自分で閉じる時計（1 秒。kit/misskey/course.js の DONE_SHOWN_IN_MS）を、テストが放すまで止める。
 * 行の読み直しが 1 秒より遅い機械では、行が消えたのを見る前に窓が閉じてしまうため
 */
const HELD_DONE = `{
  const native = setTimeout
  const waiting = []
  globalThis.setTimeout = (run, delay, ...rest) => (delay === 1000 ? waiting.push(run) : native(run, delay, ...rest))
  globalThis.closeDone = () => { for (const run of waiting.splice(0)) run() }
}`
/** 要求が、続けて増えないことを確かめるために、少し待つ */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 300) })
/** 窓を閉じる、送らないやり方 */
const DECLINES = /** @type {const} */ ([
  ['「キャンセル」を押す', (/** @type {Page} */ page) => button(page, CANCEL).click()],
  ['Esc を押す', (/** @type {Page} */ page) => page.keyboard.press('Escape')],
])

describe('押した瞬間に断る操作（通信も待ちも無い）', () => {
  test('実行の途中の姿を 1 度も描けずに終わっても、誤りの窓が出て、作者の文が読める', async (t) => {
    const opened = await openPage(t, 'instantRefusal')
    const { page } = opened
    await button(page, '押す').click()
    const window = page.getByRole('alertdialog', { name: 'この操作は、いまは使えません', exact: true })
    await window.getByText('この操作は、いまは使えません', { exact: true }).waitFor()
    await button(window, 'わかった').click()
    await window.waitFor({ state: 'detached' })
    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('何行かの文言は、本家の窓（MkDialog）と同じに、1 行目が題、残りが文。1 行だけなら、題は無い', async (t) => {
    const { page } = await openPage(t, 'instantRefusal')
    for (const [name, title, body] of [['始める', '始められませんでした', '接続の準備に失敗しました'], ['押す', null, 'この操作は、いまは使えません']]) {
      await button(page, name).click()
      const window = page.getByRole('alertdialog', { name: title ?? body, exact: true })
      await window.getByText(body, { exact: true }).waitFor()
      assert.deepEqual(await window.locator('.mk-window-text > *').allInnerTexts(), title === null ? [body] : [title, body])
      await button(window, 'わかった').click()
      await window.waitFor({ state: 'detached' })
    }
  })
})

describe('Misskey の見た目の、成り行きの窓を、フォローの宣言の操作で（ヘッドレス Chromium）', () => {
  describe('基本', () => {
    test('「フォロー」を押すと、操作の表示名の付いた窓が出て、済んだ印（名前は「完了」）に替わり、自分で閉じる。送るのは、フォローと、関係の読み直しの 2 回', async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      const done = page.getByRole('dialog', { name: '完了', exact: true })
      await page.evaluate(() => {
        const names = new Set()
        Reflect.set(globalThis, 'windowNames', names)
        new MutationObserver(() => {
          for (const dialog of document.querySelectorAll('dialog[open]')) names.add(dialog.getAttribute('aria-label'))
        }).observe(document.body, { subtree: true, childList: true, attributes: true })
      })

      await button(userOf(page, 'user002'), FOLLOW).click()
      await done.getByRole('img', { name: '完了' }).waitFor()
      await done.waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => [...Reflect.get(globalThis, 'windowNames')]), [FOLLOW, '完了'])
      await button(userOf(page, 'user002'), UNFOLLOW).waitFor()

      assert.deepEqual(requestsOf(server), ['following/create user002', 'users/show user002'])
      assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
    })
  })

  describe('通常: 実行の前の確かめ', () => {
    test('「フォロー解除」を押すと、注意の図と、問いの文と、「OK」「キャンセル」の窓が、モーダルで開き、フォーカスは「OK」にある。サーバーへは、まだ送らない', async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      const window = page.getByRole('dialog', { name: UNFOLLOW_ASKED, exact: true })

      await button(userOf(page, 'user004'), UNFOLLOW).click()
      await button(window, OK).waitFor()

      assert.deepEqual(
        [
          await window.evaluate((dialog) => dialog.matches(':modal')),
          await window.getByText('キャロルのフォローを解除しますか？', { exact: true }).count(),
          await window.getByRole('button').allInnerTexts(),
          await button(window, OK).evaluate((found) => found.matches(':focus')),
        ],
        [true, 1, [OK, CANCEL], true],
      )
      assert.deepEqual(requestsOf(server), [])
    })

    for (const [way, decline] of DECLINES) {
      test(`窓で、${way}と、窓が閉じて、送らない。フォーカスは、押した「フォロー解除」へ戻る`, async (t) => {
        const opened = await openFollow(t)
        const { page, server } = opened
        const window = page.getByRole('dialog', { name: UNFOLLOW_ASKED, exact: true })

        await button(userOf(page, 'user004'), UNFOLLOW).click()
        await button(window, OK).waitFor()
        await decline(page)
        await window.waitFor({ state: 'detached' })
        await settle()

        assert.deepEqual([requestsOf(server), await button(userOf(page, 'user004'), UNFOLLOW).evaluate((found) => found.matches(':focus'))], [[], true])
      })
    }

    test('窓で「OK」を押すと、窓の無い間を作らずに、待ちの印に替わり、解除を送り、済んだ印が出て、自分で閉じる。ボタンは「フォロー」に替わる', async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      const window = page.getByRole('dialog', { name: UNFOLLOW_ASKED, exact: true })

      await button(userOf(page, 'user004'), UNFOLLOW).click()
      await button(window, OK).waitFor()
      // 「OK」のあと、済んだ印まで、開いている窓（去っていく窓の写しは、数えない）が、途切れないことを、変わるたびに読む
      await page.evaluate(() => {
        const counts = new Set()
        Reflect.set(globalThis, 'windowCounts', counts)
        new MutationObserver(() => {
          counts.add(document.querySelectorAll('dialog[open]').length)
        }).observe(document.body, { subtree: true, childList: true, attributes: true })
      })
      await button(window, OK).click()
      // 待ちと済んだ印の窓の名前は、操作の表示名（待ち）と「完了」
      const done = page.getByRole('dialog', { name: '完了', exact: true })
      await done.getByRole('img', { name: '完了' }).waitFor()
      assert.deepEqual(await page.evaluate(() => [...Reflect.get(globalThis, 'windowCounts')].filter((count) => count > 0)), [1], '済んだ印まで、窓は、いつも 1 つ在る')
      await done.waitFor({ state: 'detached' })
      await button(userOf(page, 'user004'), FOLLOW).waitFor()

      assert.deepEqual(requestsOf(server), ['following/delete user004', 'users/show user004'])
      assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
    })
  })
})

describe('待ちの印の色（本家の MkLoading と同じ主の色。ヘッドレス Chromium）', () => {
  const ACCENTS = { 明: ['#86b300', 'rgb(134, 179, 0)'], 暗: ['#b48fe0', 'rgb(180, 143, 224)'] }

  test('画面の中の輪は、明・暗のどちらのテーマでも主の色', async (t) => {
    const { page } = await openFollow(t)
    for (const [theme, [accent, expected]] of Object.entries(ACCENTS)) {
      const color = await page.evaluate((value) => {
        document.documentElement.style.setProperty('--MI_THEME-accent', value)
        document.documentElement.style.setProperty('--MI_THEME-fg', '#777777')
        const root = /** @type {ShadowRoot} */ (/** @type {Element} */ (document.querySelector('msie-surface')).shadowRoot)
        const holder = Object.assign(document.createElement('div'), { innerHTML: '<div class="mk-loading"><div><svg></svg></div></div>' })
        root.append(holder)
        const found = getComputedStyle(/** @type {Element} */ (holder.querySelector('svg'))).color
        holder.remove()
        return found
      }, accent)
      assert.equal(color, expected, theme)
    }
  })
})

describe('行が消える操作の成り行き（ヘッドレス Chromium）', () => {
  test('行の「許可」を押すと行は読み直しで消えるが、待ちと済んだ印の窓は面に残って、済んだ印を見せてから自分で閉じる', async (t) => {
    const opened = await openFollow(t, [HELD_DONE])
    const { page, server } = opened
    const row = page.getByRole('article').filter({ has: page.getByRole('button', { name: '許可', exact: true }) }).first()
    const who = /user\d+/.exec(await row.innerText())?.[0] ?? ''
    await row.getByRole('button', { name: '許可', exact: true }).click()
    const window = page.getByRole('dialog', { name: '完了', exact: true })
    await window.getByRole('img', { name: '完了' }).waitFor()
    // 読み直しで行が消えたあとも、済んだ印は出ている
    await page
      .getByRole('article')
      .filter({ hasText: who })
      .filter({ has: page.getByRole('button', { name: '許可', exact: true }) })
      .waitFor({ state: 'detached' })
    await new Promise((resolve) => { setTimeout(resolve, 300) })
    assert.equal(await window.getByRole('img', { name: '完了' }).isVisible(), true)
    await page.evaluate(() => { globalThis.closeDone() })
    await window.waitFor({ state: 'detached' })
    assert.equal(requestsOf(server).filter((line) => line.startsWith('following/requests/accept')).length, 1)
    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })
})
