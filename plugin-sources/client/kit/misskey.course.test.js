/**
 * Misskey の見た目の、操作のフォームと、成り行きの窓（kit/misskey/course.js）が、お気に入りでない宣言の操作にも、同じに当たること。
 * フォローの宣言の画面（テスト用のページ test-browser/page/follow.js）を、Misskey のスタイル（kit/misskey/style.js）で描き、実際のヘッドレス Chromium で開く。
 * 相手は、127.0.0.1 の模擬サーバーだけ。お気に入りの操作（メニューで始めた操作、断り）は、app/favorite/plugin.page.test.js が確かめる。
 * 確かめること: 待ち・済んだ印の窓が、ページの中の操作でも出ること。実行の前の確かめ（confirm）が、窓で出て、答えで、送るか・送らないかが決まること。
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
/** 窓の口の名前（Misskey の言葉。テスト用のページの言語は、日本語） */
const OK = 'OK'
const CANCEL = 'キャンセル'

/**
 * @param {import('node:test').TestContext} t
 * @returns {Promise<Opened & { server: MockServer }>} フォローの画面を、Misskey のスタイルで開いたもの
 */
async function openFollow(t) {
  const server = await startMockServer()
  t.after(server.close)
  const relay = await startCorsRelay(server.url)
  t.after(relay.close)
  const opened = await openPage(t, 'follow', { page: { origin: relay.url, token: TOKEN, identity: ME, shown: shownFrom(server), style: 'misskey' } })
  await userOf(opened.page, 'user004').waitFor()
  return { ...opened, server }
}

/** @param {Page} page @param {string} userId @returns {Locator} そのユーザーの記事 */
const userOf = (page, userId) => page.getByRole('article').filter({ hasText: userId }).first()
/** @param {Page | Locator} scope @param {string} name @returns {Locator} */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
/** @param {MockServer} server @returns {string[]} 模擬サーバーが受けた要求のうち、開いたときに画面が自分から読む一覧を除いた、経路と相手 */
const requestsOf = (server) => server.requests.filter((request) => request.path !== '/api/following/requests/list').map((request) => `${request.path.replace('/api/', '')} ${request.body.userId}`)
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
    const window = page.getByRole('alertdialog', { name: '押す', exact: true })
    await window.getByText('この操作は、いまは使えません', { exact: true }).waitFor()
    await button(window, 'わかった').click()
    await window.waitFor({ state: 'hidden' })
    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  test('何行かの文言は、本家の窓（MkDialog）と同じに、1 行目が題（太字・1.1 倍・下に 8px）、残りが文。1 行だけなら、題は無い', async (t) => {
    const { page } = await openPage(t, 'instantRefusal')
    for (const [name, title, body] of [['始める', '始められませんでした', '接続の準備に失敗しました'], ['押す', null, 'この操作は、いまは使えません']]) {
      await button(page, name).click()
      const window = page.getByRole('alertdialog', { name, exact: true })
      await window.getByText(body, { exact: true }).waitFor()
      const shown = await window.locator('.mk-window-text').evaluate((text) => {
        const [first, second] = [...text.children]
        const [one, base] = [getComputedStyle(first), getComputedStyle(text)]
        return { lines: [...text.children].map((line) => line.textContent), bold: one.fontWeight === '700', ratio: Math.round((parseFloat(one.fontSize) / parseFloat(base.fontSize)) * 100) / 100, gap: second === undefined ? null : Math.round(second.getBoundingClientRect().top - first.getBoundingClientRect().bottom), above: base.marginTop }
      })
      assert.deepEqual(shown, title === null ? { lines: [body], bold: false, ratio: 1, gap: null, above: '16px' } : { lines: [title, body], bold: true, ratio: 1.1, gap: 8, above: '8px' })
      await button(window, 'わかった').click()
      await window.waitFor({ state: 'hidden' })
    }
  })
})

describe('Misskey の見た目の、成り行きの窓を、フォローの宣言の操作で（ヘッドレス Chromium）', () => {
  describe('基本', () => {
    test('「フォロー」を押すと、操作の表示名の付いた窓が出て、済んだ印（名前は「完了」）に替わり、自分で閉じる。送るのは、フォローと、関係の読み直しの 2 回', async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      const window = page.getByRole('dialog', { name: FOLLOW, exact: true })

      await button(userOf(page, 'user002'), FOLLOW).click()
      await window.getByRole('img', { name: '完了' }).waitFor()
      await window.waitFor({ state: 'hidden' })
      await button(userOf(page, 'user002'), UNFOLLOW).waitFor()

      assert.deepEqual(requestsOf(server), ['following/create user002', 'users/show user002'])
      assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
    })
  })

  describe('通常: 実行の前の確かめ', () => {
    test('「フォロー解除」を押すと、注意の図と、問いの文と、「OK」「キャンセル」の窓が、モーダルで開き、フォーカスは「OK」にある。サーバーへは、まだ送らない', async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      const window = page.getByRole('dialog', { name: UNFOLLOW, exact: true })

      await button(userOf(page, 'user004'), UNFOLLOW).click()
      await button(window, OK).waitFor()

      assert.deepEqual(
        [await window.evaluate((dialog) => dialog.matches(':modal')), await window.getByText('キャロルのフォローを解除しますか？', { exact: true }).count(), await window.getByRole('button').allInnerTexts(), await button(window, OK).evaluate((found) => found.matches(':focus'))],
        [true, 1, [OK, CANCEL], true],
      )
      // 問いの文の上に、注意の図（本家の、確かめの窓と同じ。飾りなので、支援技術からは隠す）。大きさは、開く動き（0.2 秒）が終わってから量る
      await window.evaluate((dialog) => Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => null))))
      assert.deepEqual(await window.locator('svg.mk-mark-warn').evaluateAll((marks) => marks.map((mark) => [mark.getAttribute('aria-hidden'), mark.getBoundingClientRect().width, mark.compareDocumentPosition(/** @type {Element} */ (mark.parentElement?.querySelector('.mk-window-text'))) === Node.DOCUMENT_POSITION_FOLLOWING])), [['true', 45, true]])
      assert.deepEqual(requestsOf(server), [])
    })

    for (const [way, decline] of DECLINES) {
      test(`窓で、${way}と、窓が閉じて、送らない。フォーカスは、押した「フォロー解除」へ戻る`, async (t) => {
        const opened = await openFollow(t)
        const { page, server } = opened
        const window = page.getByRole('dialog', { name: UNFOLLOW, exact: true })

        await button(userOf(page, 'user004'), UNFOLLOW).click()
        await button(window, OK).waitFor()
        await decline(page)
        await window.waitFor({ state: 'hidden' })
        await settle()

        assert.deepEqual([requestsOf(server), await button(userOf(page, 'user004'), UNFOLLOW).evaluate((found) => found.matches(':focus'))], [[], true])
      })
    }

    test('窓で「OK」を押すと、窓の無い間を作らずに、待ちの印に替わり、解除を送り、済んだ印が出て、自分で閉じる。ボタンは「フォロー」に替わる', async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      const window = page.getByRole('dialog', { name: UNFOLLOW, exact: true })

      await button(userOf(page, 'user004'), UNFOLLOW).click()
      await button(window, OK).waitFor()
      // 「OK」のあと、済んだ印まで、開いている窓（去っていく窓の写しは、数えない）が、途切れないことを、変わるたびに読む
      await window.evaluate((dialog) => {
        const root = /** @type {ShadowRoot} */ (dialog.getRootNode())
        const counts = new Set()
        Reflect.set(globalThis, 'windowCounts', counts)
        new MutationObserver(() => { counts.add(root.querySelectorAll('dialog[open]:not(.mk-window-leaving)').length) }).observe(root, { subtree: true, childList: true, attributes: true })
      })
      await button(window, OK).click()
      await window.getByRole('img', { name: '完了' }).waitFor()
      assert.deepEqual(await page.evaluate(() => [...Reflect.get(globalThis, 'windowCounts')]), [1], '済んだ印まで、窓は、いつも 1 つ在る')
      await window.waitFor({ state: 'hidden' })
      await button(userOf(page, 'user004'), FOLLOW).waitFor()

      assert.deepEqual(requestsOf(server), ['following/delete user004', 'users/show user004'])
      assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
    })
  })
})

describe('待ちの印の色（本家の MkLoading と同じ主の色。ヘッドレス Chromium）', () => {
  const ACCENTS = { 明: ['#86b300', 'rgb(134, 179, 0)'], 暗: ['#b48fe0', 'rgb(180, 143, 224)'] }

  test('窓の中の輪も、画面の中の輪も、明・暗のどちらのテーマでも主の色', async (t) => {
    const { page } = await openFollow(t)
    for (const [theme, [accent, expected]] of Object.entries(ACCENTS)) {
      const colors = await page.evaluate((value) => {
        document.documentElement.style.setProperty('--MI_THEME-accent', value)
        document.documentElement.style.setProperty('--MI_THEME-fg', '#777777')
        const root = /** @type {ShadowRoot} */ (/** @type {Element} */ (document.querySelector('interactive-ui-surface')).shadowRoot)
        const holder = Object.assign(document.createElement('div'), { innerHTML: '<dialog class="mk-window" open><div class="mk-loading"><div><svg></svg></div></div></dialog><div class="mk-loading"><div><svg></svg></div></div>' })
        root.append(holder)
        const found = [...holder.querySelectorAll('svg')].map((ring) => getComputedStyle(ring).color)
        holder.remove()
        return found
      }, accent)
      assert.deepEqual(colors, [expected, expected], theme)
    }
  })
})

describe('行が消える操作の成り行き（ヘッドレス Chromium）', () => {
  test('行の「許可」を押すと行は読み直しで消えるが、待ちと済んだ印の窓は面に残って、済んだ印を見せてから自分で閉じる', async (t) => {
    const opened = await openFollow(t)
    const { page, server } = opened
    const row = page.getByRole('article').filter({ has: page.getByRole('button', { name: '許可', exact: true }) }).first()
    const who = /user\d+/.exec(await row.innerText())?.[0] ?? ''
    await row.getByRole('button', { name: '許可', exact: true }).click()
    const window = page.getByRole('dialog', { name: '許可', exact: true })
    await window.getByRole('img', { name: '完了' }).waitFor()
    // 読み直しで行が消えたあとも、済んだ印は出ている
    await page.getByRole('article').filter({ hasText: who }).filter({ has: page.getByRole('button', { name: '許可', exact: true }) }).waitFor({ state: 'detached', timeout: 500 })
    await new Promise((resolve) => { setTimeout(resolve, 300) })
    assert.equal(await window.getByRole('img', { name: '完了' }).isVisible(), true)
    await window.waitFor({ state: 'hidden' })
    assert.equal(requestsOf(server).filter((line) => line.startsWith('following/requests/accept')).length, 1)
    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })
})

/** 本家の modal の移り変わりの長さ（components/MkModal.vue の transitionDuration） */
const MODAL_MS = 200

/**
 * 時計を止める（消える窓は、200ms で除かれる。止めて、除かれる前の姿を読み、決まった長さだけ進めて、除かれることを確かめる）。
 * @param {Page} page
 */
async function freezeClock(page) {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'))
}

/**
 * 面の影の木の中の、開いている窓（dialog[open]。文書の順）と、上の層の順を読む。
 * @param {Page} page
 */
async function windowsOf(page) {
  const session = await page.context().newCDPSession(page)
  await session.send('DOM.getDocument', { depth: -1, pierce: true })
  const { nodeIds } = await session.send('DOM.getTopLayerElements')
  /** @type {string[]} 上の層の、下から上の順 */
  const layers = []
  for (const nodeId of nodeIds) {
    const { node } = await session.send('DOM.describeNode', { nodeId })
    const attributes = node.attributes ?? []
    const at = attributes.indexOf('class')
    if (node.nodeName === 'DIALOG') layers.push(attributes[at + 1].includes('mk-window-leaving') ? '消える窓' : '開いている窓')
  }
  await session.detach()
  const windows = await page.evaluate(() => {
    const roots = [document, ...[...document.querySelectorAll('*')].flatMap((element) => (element.shadowRoot === null ? [] : [element.shadowRoot]))]
    return roots.flatMap((root) => [...root.querySelectorAll('dialog[open]')]).map((dialog) => {
      const [animation] = dialog.getAnimations().filter((found) => found instanceof CSSAnimation)
      const end = animation === undefined ? null : /** @type {KeyframeEffect} */ (animation.effect).getKeyframes().at(-1)
      return {
        leaving: dialog.classList.contains('mk-window-leaving'),
        inert: dialog.inert,
        hidden: dialog.getAttribute('aria-hidden'),
        named: dialog.querySelectorAll('[role], [id], [autofocus]').length + ['role', 'aria-label', 'aria-describedby', 'id'].filter((name) => dialog.hasAttribute(name)).length,
        text: /** @type {HTMLElement} */ (dialog).innerText.replace(/\s+/g, ' ').trim(),
        motion: animation === undefined || end === null || end === undefined ? null : { ms: animation.effect?.getTiming().duration, opacity: end.opacity, transform: end.transform },
      }
    })
  })
  return { windows, layers }
}

const LEAVING_MOTION = { ms: MODAL_MS, opacity: '0', transform: 'scale(0.9)' }

describe('窓の開く・閉じる動き（本家の MkModal の modal。ヘッドレス Chromium）', () => {
  test('窓は、0.2 秒で、薄く小さい姿から出る', async (t) => {
    const { page } = await openFollow(t)
    await freezeClock(page)
    // NOTE: 出る動きは、終わると、要素に残らないので、始まった知らせで読む
    await page.evaluate(() => {
      const roots = [...document.querySelectorAll('*')].flatMap((element) => (element.shadowRoot === null ? [] : [element.shadowRoot]))
      for (const root of roots) {
        root.addEventListener('animationstart', (event) => {
          const dialog = /** @type {Element} */ (event.target)
          if (!(dialog instanceof HTMLDialogElement)) return
          const [animation] = dialog.getAnimations()
          const start = /** @type {KeyframeEffect} */ (animation.effect).getKeyframes()[0]
          Reflect.set(globalThis, 'entering', { ms: animation.effect?.getTiming().duration, opacity: start.opacity, transform: start.transform })
        })
      }
    })
    await button(userOf(page, 'user004'), UNFOLLOW).click()
    await page.clock.runFor(16)
    await page.getByRole('dialog', { name: UNFOLLOW, exact: true }).waitFor()
    await page.waitForFunction(() => Reflect.get(globalThis, 'entering') !== undefined, undefined, { polling: 50 })

    const entering = await page.evaluate(() => Reflect.get(globalThis, 'entering'))

    assert.deepEqual(entering, LEAVING_MOTION)
  })

  test('「OK」のあと、確かめの窓は、0.2 秒の閉じる動きで消える。その上に、待ちの窓が重なって出る。消える窓は、押せず、読み上げない。答えは 1 回だけ', async (t) => {
    const opened = await openFollow(t)
    const { page, server } = opened
    const window = page.getByRole('dialog', { name: UNFOLLOW, exact: true })
    await freezeClock(page)
    await button(userOf(page, 'user004'), UNFOLLOW).click()
    await page.clock.runFor(16)
    await button(window, OK).click()
    await page.clock.runFor(16)

    const { windows, layers } = await windowsOf(page)

    assert.deepEqual(windows.map(({ leaving, inert, hidden, named, motion }) => ({ leaving, inert, hidden, named, motion })).filter((found) => found.leaving), [{ leaving: true, inert: true, hidden: 'true', named: 0, motion: LEAVING_MOTION }])
    assert.deepEqual(windows.map((found) => found.leaving), [true, false], '消える窓が、文書の順で先（元の側と同じ並び）')
    assert.match(windows[0].text, /キャロルのフォローを解除しますか？ OK キャンセル/)
    assert.deepEqual(layers, ['消える窓', '開いている窓'], '待ちの窓が、消える窓の上')
    assert.equal(await page.getByRole('dialog').count(), 1, '読み上げる窓は、待ちの窓だけ')
    await page.clock.runFor(MODAL_MS - 40)
    assert.equal((await windowsOf(page)).windows.filter((found) => found.leaving).length, 1, '0.2 秒の手前では、まだ在る')
    await page.clock.runFor(40)
    assert.equal((await windowsOf(page)).windows.filter((found) => found.leaving).length, 0)
    assert.deepEqual(requestsOf(server).filter((line) => line.startsWith('following/delete')), ['following/delete user004'])
    assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
  })

  for (const [way, decline] of DECLINES) {
    test(`${way}で、確かめをやめると、確かめの窓は、同じ動きで消える。送らず、フォーカスは、押した口へ戻る`, async (t) => {
      const opened = await openFollow(t)
      const { page, server } = opened
      await freezeClock(page)
      await button(userOf(page, 'user004'), UNFOLLOW).click()
      await page.clock.runFor(16)
      await decline(page)
      await page.clock.runFor(16)

      const { windows } = await windowsOf(page)

      assert.deepEqual(windows.map(({ leaving, motion }) => ({ leaving, motion })), [{ leaving: true, motion: LEAVING_MOTION }])
      assert.equal(await button(userOf(page, 'user004'), UNFOLLOW).evaluate((found) => found.matches(':focus')), true)
      await page.clock.runFor(MODAL_MS)
      assert.equal((await windowsOf(page)).windows.length, 0)
      assert.deepEqual(requestsOf(server), [])
    })
  }

  test('済んだ印の窓と、誤りの窓も、同じ動きで消える', async (t) => {
    const { page } = await openFollow(t)
    await freezeClock(page)
    await button(userOf(page, 'user002'), FOLLOW).click()
    await page.clock.runFor(16)
    // 要求の返事は、止めた時計の外で届く。描き直しは、時計を少しずつ進めて、させる
    for (let round = 0; round < 500 && !(await page.getByRole('img', { name: '完了' }).isVisible()); round += 1) await page.clock.runFor(16)
    await page.clock.runFor(1_000)
    assert.deepEqual((await windowsOf(page)).windows.map(({ leaving, motion }) => ({ leaving, motion })), [{ leaving: true, motion: LEAVING_MOTION }])

    const refusal = await openPage(t, 'instantRefusal')
    await freezeClock(refusal.page)
    await button(refusal.page, '押す').click()
    await refusal.page.clock.runFor(16)
    await button(refusal.page.getByRole('alertdialog', { name: '押す', exact: true }), 'わかった').click()
    await refusal.page.clock.runFor(16)
    assert.deepEqual((await windowsOf(refusal.page)).windows.map(({ leaving, motion }) => ({ leaving, motion })), [{ leaving: true, motion: LEAVING_MOTION }])
  })

  test('動きの設定が切なら、窓は、動かず、消える窓も残らない', async (t) => {
    const server = await startMockServer()
    t.after(server.close)
    const relay = await startCorsRelay(server.url)
    t.after(relay.close)
    const { page } = await openPage(t, 'follow', { page: { origin: relay.url, token: TOKEN, identity: ME, shown: shownFrom(server), style: 'misskey', motion: false } })
    await userOf(page, 'user004').waitFor()
    await freezeClock(page)
    await button(userOf(page, 'user004'), UNFOLLOW).click()
    await page.clock.runFor(16)
    const opened = await windowsOf(page)
    await button(page.getByRole('dialog', { name: UNFOLLOW, exact: true }), OK).click()
    await page.clock.runFor(16)
    const answered = await windowsOf(page)

    assert.deepEqual([opened, answered].map(({ windows }) => windows.map(({ leaving, motion }) => ({ leaving, motion }))), [[{ leaving: false, motion: null }], [{ leaving: false, motion: null }]])
  })
})
