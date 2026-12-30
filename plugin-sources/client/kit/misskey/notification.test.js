/**
 * Misskey の知らせと許可の求め（kit/misskey/notification.js と、アダプターの設定 notification）が、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/bakery.js。パン屋の窯）を、実際のヘッドレス Chromium で開く。通信しない。端末の通知と、画面を見ているかは、偽物。
 * モゴモゴの宣言での様子は、本物のホストのテストが確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'
import { createFakeHost } from '../../host/misskey.fixture.js'
import { misskeyNotifications } from './notification.js'

/** @typedef {import('playwright-core').Page} Page */

const SURFACE = 'msie-surface'
const REASON = '焼けたら知らせるため、通知を許可してください'

/** @param {import('node:test').TestContext} t モジュールの場所を、ページの場所にして束ねる（偽の Service Worker を登録させる） */
const open = (t) => openPage(t, 'bakery', { moduleUrl: true })
/**
 * @param {Page} page
 * @param {string} method
 * @param {unknown} [given]
 */
const control = (page, method, given) => page.evaluate(([name, value]) => globalThis.testControl[name](value), /** @type {const} */ ([method, given]))
/** @param {Page} page @returns {Promise<unknown[][]>} */
const record = (page) => control(page, 'record')

/** @param {() => Promise<unknown>} read @param {unknown} expected 値が、期待になるまで待つ（5 秒まで） */
async function eventually(read, expected) {
  const until = Date.now() + 5_000
  for (;;) {
    const value = await read()
    try {
      assert.deepEqual(value, expected)
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, 50) })
    }
  }
}

/** @param {Page} page */
const bake = (page) => page.locator(SURFACE).getByRole('button', { name: '焼く' }).click()

describe('Misskey の知らせと許可の求めを、パン屋の窯の宣言で（ヘッドレス Chromium）', () => {
  test('画面を見ていれば、画面の中のトーストと読み上げ（端末の通知は出さない）。同じ値では、もう知らせない。知らせにする状態は、ページに描かない', async (t) => {
    const { page, pageErrors, consoleErrors } = await open(t)

    await control(page, 'ring', 1)
    await eventually(() => page.locator('.mk-toast').allTextContents(), ['パンが焼けました 1 回めが焼けました'])
    await eventually(() => page.locator('[aria-live="polite"]').allTextContents(), ['パンが焼けました 1 回めが焼けました'])
    await control(page, 'ring', 1)

    assert.equal(await page.locator('.mk-toast').count(), 1)
    assert.equal(await page.locator(SURFACE).getByText('焼き上がり', { exact: true }).count(), 0)

    // 4 秒で消える
    await eventually(() => page.locator('.mk-toast').count(), 0)
    assert.deepEqual(await record(page), [])
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('画面が裏で、許可があれば、端末の通知（題 = ものの呼び名、本文、置き換える印、鳴らし直し、行き先）。許可が無ければ、裏でもトースト。Service Worker を登録できなければ、ページから出す', async (t) => {
    const { page } = await open(t)
    await control(page, 'workerless')
    await control(page, 'look', false)
    await control(page, 'permission', 'granted')

    await control(page, 'ring', 2)
    await eventually(() => record(page), [['notification', 'パンが焼けました', {
      body: '2 回めが焼けました', badge: '/static-assets/tabler-badges/bell.png', tag: 'honiplug:bakery.ready', renotify: true,
      data: { type: 'honiplug:notification', userId: 'me', url: `${new URL(page.url()).origin}/bakery` },
    }]])

    assert.equal(await page.locator('.mk-toast').count(), 0)

    await control(page, 'permission', 'denied')
    await control(page, 'ring', 3)
    await eventually(() => page.locator('.mk-toast').allTextContents(), ['パンが焼けました 3 回めが焼けました'])
    assert.equal((await record(page)).length, 1)
  })

  test('許可を求める前の操作は、押した操作の中で、わけの文の窓を出して求め、答えのあとで実行する。2 度めは求めない', async (t) => {
    const { page, pageErrors } = await open(t)

    await bake(page)
    await eventually(() => record(page), [['requestPermission', true]])
    const dialog = page.getByRole('dialog', { name: REASON })
    await dialog.waitFor()

    assert.equal((await dialog.textContent())?.trim(), `${REASON}...`)

    await page.keyboard.press('Escape')
    assert.equal(await dialog.isVisible(), true, '答える前は、閉じない')

    await control(page, 'answer', 'granted')
    await eventually(() => record(page), [['requestPermission', true], ['bake']])
    await eventually(() => page.locator('dialog.mk-ask').count(), 0)

    await bake(page)
    await eventually(() => record(page), [['requestPermission', true], ['bake'], ['bake']])
    assert.deepEqual(pageErrors, [])
  })

  test('求める条件（呼び鈴が入）が偽なら、求めずに実行する', async (t) => {
    const { page } = await open(t)
    await control(page, 'bell', false)

    await bake(page)
    await eventually(() => record(page), [['bake']])
  })

  test('出し続ける通知: 値が在るあいだ 1 件（ボタンは、いま実行できる操作。音無し）。変わると同じ印で置き換え、ボタンで操作を実行し、値が無くなると消える。ボタンだけの操作は、ページに描かない', async (t) => {
    const { page, pageErrors } = await open(t)
    await control(page, 'permission', 'granted')

    const shows = async () =>
      (await record(page))
        .filter(([kind]) => kind === 'show')
        .map(([, title, options]) => [title, options.body, options.actions, options.silent, options.renotify])

    const HALT = [{ action: 'halt', title: '火を止める' }]
    assert.equal(await page.locator(SURFACE).getByRole('button', { name: '火を止める' }).count(), 0)

    await control(page, 'progress', '残り 3 分')
    await control(page, 'progress', '残り 2 分')
    await eventually(shows, [['焼いています', '残り 2 分', HALT, true, false]])
    await control(page, 'progress', '残り 1 分')
    await eventually(shows, [['焼いています', '残り 2 分', HALT, true, false], ['焼いています', '残り 1 分', HALT, true, false]])
    const [shown, ...others] = await control(page, 'shown')

    assert.deepEqual([others, shown.tag.startsWith('honiplug:pinned:bakery.progress:')], [[], true])

    // 知らせは、出し続ける通知を、見出しを替えて鳴らす（2 件にしない）
    await control(page, 'look', false)
    await control(page, 'ring', 1)
    await eventually(async () => (await shows()).at(-1), ['パンが焼けました 1 回めが焼けました', '残り 1 分', HALT, false, true])
    assert.equal((await control(page, 'shown')).length, 1)

    await control(page, 'press', 'halt')
    await eventually(() => control(page, 'shown'), [])
    assert.deepEqual((await record(page)).filter(([kind]) => kind === 'halt'), [['halt']])
    assert.deepEqual(pageErrors, [])
  })

  test('Service Worker の登録を待つ間に値が無くなったら、通知は出ない', async (t) => {
    const { page, pageErrors } = await open(t)
    await control(page, 'permission', 'granted')
    await page.evaluate(() => {
      const container = /** @type {any} */ (navigator.serviceWorker)
      const register = container.register
      container.register = () => new Promise((resolve) => {
        Object.assign(globalThis, { finishRegistering: () => { resolve(register()) } })
      })
    })

    await control(page, 'progress', '残り 3 分')
    await eventually(() => page.evaluate(() => 'finishRegistering' in globalThis), true)
    await control(page, 'progress', null)
    await new Promise((resolve) => { setTimeout(resolve, 1_000) })
    await page.evaluate(() => { /** @type {any} */ (globalThis).finishRegistering() })
    await new Promise((resolve) => { setTimeout(resolve, 200) })

    assert.deepEqual((await record(page)).filter(([kind]) => kind === 'show'), [])
    assert.deepEqual(await control(page, 'shown'), [])
    assert.deepEqual(pageErrors, [])
  })

  test('許可が無ければ、出し続ける通知は出さない', async (t) => {
    const { page } = await open(t)
    await control(page, 'progress', '残り 3 分')
    await new Promise((resolve) => { setTimeout(resolve, 1_500) })
    assert.deepEqual(await record(page), [])
  })
})

/**
 * 通知の本文の押下（notification-sw.js）。Service Worker の受け口だけを、偽の `self` で動かす。タブは、`who` に利用者の id を答える偽物。
 * 端末の通知の押下そのもの（OS の操作）は、ここでは起こせない
 */
describe('通知の本文を押すと、通知を出した利用者のタブが前に出る', () => {
  const ORIGIN = 'https://misskey.example'

  /**
   * @param {(string | null)[]} users 開いているタブの利用者（null は、答えないタブ）。先頭が、直前に使ったタブ
   * @param {{ url?: string, userId?: string, keep?: boolean }} data 押された通知の data
   */
  async function clicked(users, data) {
    /** @type {Record<string, (event: unknown) => void>} */
    const handlers = {}
    /** @type {string[]} */
    const opened = []
    /** @type {string[]} */
    const focused = []

    /** @type {[number, unknown][]} タブへ届いた「行き先」（タブの番号と、中身） */
    const sent = []
    let closed = false

    const tabs = users.map((userId, index) => ({
      postMessage: (/** @type {any} */ message, /** @type {MessagePort[]} */ ports) => {
        if (message.who === true) {
          if (userId !== null) ports[0].postMessage({ userId })
        } else sent.push([index, message.url])
      },
      focus: async () => { focused.push(index.toString()) },
    }))

    const before = Object.getOwnPropertyDescriptor(globalThis, 'self')
    Object.defineProperty(globalThis, 'self', { configurable: true, value: {
      location: { origin: ORIGIN },
      addEventListener: (/** @type {string} */ type, /** @type {(event: unknown) => void} */ handler) => { handlers[type] = handler },
      skipWaiting: () => {},
      clients: { matchAll: async () => tabs, openWindow: async (/** @type {string} */ url) => { opened.push(url) } },
    } })

    try {
      // 毎回、新しい module として読む（偽の self に、受け口を登録させる）
      await import(`./notification-sw.js?case=${Math.random()}`)
      /** @type {Promise<unknown>} */
      let done = Promise.resolve()

      handlers.notificationclick({
        action: '',
        notification: {
          data: { type: 'honiplug:notification', ...data },
          close: () => {
            closed = true
          },
        },
        waitUntil: (/** @type {Promise<unknown>} */ promise) => {
          done = promise
        },
      })

      await done
      return { opened, focused, sent, closed }
    } finally {
      if (before === undefined) Reflect.deleteProperty(globalThis, 'self')
      else Object.defineProperty(globalThis, 'self', before)
    }
  }

  test('2 つの利用者のタブが在れば、通知を出した利用者のタブへ行き先を知らせて、前に出す（直前に使ったのが、別の利用者のタブでも）', async () => {
    const result = await clicked(['alice', 'bob'], { url: `${ORIGIN}/mogomogo`, userId: 'bob' })
    assert.deepEqual(result, { opened: [], focused: ['1'], sent: [[1, `${ORIGIN}/mogomogo`]], closed: true })
  })

  test('その利用者のタブが無ければ、別の利用者のタブには知らせず、?loginId= を付けて開く', async () => {
    const result = await clicked(['alice', null], { url: `${ORIGIN}/mogomogo?x=1`, userId: 'bob' })
    assert.deepEqual(result, { opened: [`${ORIGIN}/mogomogo?x=1&loginId=bob`], focused: [], sent: [], closed: true })
  })

  test('タブが 1 つも無くても、?loginId= を付けて開く', async () => {
    const result = await clicked([], { url: `${ORIGIN}/mogomogo`, userId: 'bob' })
    assert.deepEqual(result.opened, [`${ORIGIN}/mogomogo?loginId=bob`])
  })

  test('出し続ける通知は、閉じずに、同じ決まりでタブを選ぶ', async () => {
    const result = await clicked(['alice', 'bob'], { url: `${ORIGIN}/mogomogo`, userId: 'alice', keep: true })
    assert.deepEqual(result, { opened: [], focused: ['0'], sent: [[0, `${ORIGIN}/mogomogo`]], closed: false })
  })

  test('利用者の分からない通知（前の版が出した物）は、開いているタブへ知らせる。別の origin の行き先は、開かない', async () => {
    assert.deepEqual(await clicked(['alice'], { url: `${ORIGIN}/mogomogo` }), { opened: [], focused: ['0'], sent: [[0, `${ORIGIN}/mogomogo`]], closed: true })
    assert.deepEqual(await clicked([], { url: 'https://elsewhere.example/', userId: 'bob' }), { opened: [], focused: [], sent: [], closed: true })
  })

  test('タブは、聞かれたら、自分の利用者の id を答える（通知を出す前でも）', async () => {
    const container = Object.assign(new EventTarget(), { startMessages: () => {} })
    const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: container } })

    try {
      misskeyNotifications(createFakeHost({ origin: ORIGIN, user: { id: 'bob', username: 'bob' } }).host)
      const channel = new MessageChannel()
      const answer = new Promise((resolve) => { channel.port1.onmessage = (event) => { resolve(event.data) } })
      container.dispatchEvent(new MessageEvent('message', { data: { type: 'honiplug:notification', who: true }, ports: [channel.port2] }))

      assert.deepEqual(await answer, { userId: 'bob' })
      channel.port1.close()
    } finally {
      if (before !== undefined) Object.defineProperty(globalThis, 'navigator', before)
    }
  })
})
