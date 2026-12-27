/**
 * 通知（常時表示の通知・モゴモゴ中のお知らせ・通知の許可の求め）の、元（本物の honisskey）との見比べ。
 * 両側を、同じ手順で動かし、端末の通知に渡した値（showNotification・new Notification）と、トーストと、許可の求めを控えて、比べる。
 * OS の通知の見た目と、本物の押下は、ヘッドレスでは比べられない（押下は、Service Worker の中で、出来事を作って流す）。
 * ヘッドレスの Chromium は、出した通知を 20 秒ほどで自分で閉じるので、押すのは、出し直した直後にする。
 *
 * - HONISSKEY_REF=1 と MISSKEY_REF=1、MISSKEY_CLIENT_FILES: 両側を動かして、控え（plugin-mogomogo/honisskey/notification.json）と見比べる。
 *   HONISSKEY_REF_WRITE=1 を付けた回だけ、控えを取り直す。元の側は、利用者 alice の通知の設定を、1 回の流しで 2 度保存する（i/update は、1 時間 20 回まで）
 * - 何も付けなければ、取ってある控えどうしの比べだけを流す（通信しない）
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { openUrl } from '../../test-browser/harness.js'
import { clientFiles, deliverFrom } from '../favorite/delivery.fixture.js'
import { callAs } from '../favorite/official.fixture.js'
import { ORIGIN as FORK_ORIGIN, REAL, tokenOf, trustingVerifiedKey } from '../favorite/real.fixture.js'
import { DIRECTORY, HONISSKEY, ORIGIN, callSource, createStage, openSource, scopeOf, withoutNotificationActions } from './honisskey.fixture.js'
import { TEXTS } from './texts.js'

/** @typedef {import('playwright-core').Page} Page */

const T = TEXTS.ja
const RECORD = join(DIRECTORY, 'notification.json')
const WRITING = process.env.HONISSKEY_REF_WRITE === '1'
const FORK_FILES = process.env.MISSKEY_CLIENT_FILES ?? null
const SKIP = HONISSKEY === null || REAL === null || FORK_FILES === null ? 'HONISSKEY_REF=1・MISSKEY_REF=1・MISSKEY_CLIENT_FILES を渡したときだけ流す' : false
const USER = 'alice'
/** 聞き耳を立てる相手 */
const HOST = 'bob'
const PATH = '/mogomogo'
const DEFAULTS = Object.freeze({ reminder: true, reminderIntervalMinutes: 15, statusNotification: true })
const SCOPE = ['client', 'interactiveUi']
const PLUGIN_ENTRY = 'test-browser/page/pluginsHosted.js'

/** ページに、端末の通知と、許可の求めの控えを置く */
const hook = () => {
  /** @type {{ at: number, via: string, title: string, options: Record<string, any> }[]} */
  const shown = []
  Reflect.set(globalThis, 'noticeLog', shown)
  const show = ServiceWorkerRegistration.prototype.showNotification
  ServiceWorkerRegistration.prototype.showNotification = function (title, options = {}) {
    shown.push({ at: Date.now(), via: 'worker', title, options: structuredClone(options) })
    return show.call(this, title, options)
  }
  const Native = window.Notification
  const Recording = new Proxy(Native, {
    construct: (target, [title, options = {}]) => {
      shown.push({ at: Date.now(), via: 'page', title, options: structuredClone(options) })
      return Reflect.construct(target, [title, options])
    },
    get: (target, key) => (key === 'requestPermission'
      // 人が答えるまで、待たせる（答えは、テストが許可を変えてから）
      ? () => new Promise((resolve) => { Reflect.set(globalThis, 'answerPermission', () => resolve(target.permission)) })
      : Reflect.get(target, key)),
  })
  Object.defineProperty(window, 'Notification', { configurable: true, value: Recording })
}

/** @param {Page} page @param {boolean} looking 画面を見ているか */
const look = (page, looking) => page.evaluate((visible) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
  document.hasFocus = () => visible
}, looking)

/** 通知の許可を、まだ答えていない状態にする（grantPermissions は、言わなかった許可を、断った扱いにする） @param {Page} page @param {string} origin */
async function undecided(page, origin) {
  const { targetInfo } = await (await page.context().newCDPSession(page)).send('Target.getTargetInfo')
  const browser = page.context().browser()
  if (browser === null) throw new Error('ブラウザーが要ります')
  await (await browser.newBrowserCDPSession()).send('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'prompt', origin, browserContextId: targetInfo.browserContextId })
}

/** @param {() => Promise<boolean>} happened @param {number} [timeoutInMs] @param {string} [what] */
async function until(happened, timeoutInMs = 15_000, what = '') {
  const end = Date.now() + timeoutInMs
  while (!await happened()) {
    if (Date.now() > end) assert.fail(`${timeoutInMs} ミリ秒のあいだに、起こりませんでした: ${what}`)
    await new Promise((resolve) => { setTimeout(resolve, 250) })
  }
}

/** @param {Page} page @returns {Promise<{ at: number, via: string, title: string, options: Record<string, any> }[]>} */
const log = (page) => page.evaluate(() => Reflect.get(globalThis, 'noticeLog'))

/** 端末の通知に渡した値を、両側で比べる形にする（タブの印と、絵の URL は、毎回違う） @param {{ via: string, title: string, options: Record<string, any> }} notice */
const shape = ({ via, title, options }) => ({
  via,
  title,
  body: options.body,
  tag: String(options.tag).replace(/:[0-9a-z-]{6,}$/, ':<タブ>'),
  silent: options.silent ?? null,
  renotify: options.renotify ?? null,
  actions: (options.actions ?? []).map((/** @type {{ title: string }} */ action) => action.title),
  actionNames: (options.actions ?? []).map((/** @type {{ action: string }} */ action) => action.action),
  icon: typeof options.icon === 'string' && options.icon !== '',
  badge: options.badge ?? null,
  data: Object.keys(options.data ?? {}).sort().join(' '),
})

/** 出ている通知を、登録の全部から数える @param {Page} page */
const remaining = (page) => page.evaluate(async () => {
  const registrations = await navigator.serviceWorker.getRegistrations()
  return (await Promise.all(registrations.map((registration) => registration.getNotifications()))).flat().length
})

/** Service Worker の中で、出ている通知のボタンが押された出来事を作って流す @param {Page} page @param {number} index ボタンの、左からの番目 */
async function press(page, index) {
  for (const worker of page.context().serviceWorkers()) {
    const pressed = await worker.evaluate(async (chosen) => {
      const self = /** @type {any} */ (globalThis)
      const [notification] = await self.registration.getNotifications()
      if (notification === undefined) return false
      self.dispatchEvent(new (self.NotificationEvent)('notificationclick', { notification, action: notification.actions[chosen].action }))
      return true
    }, index)
    if (pressed) return
  }
  assert.fail('押せる通知が、ありません')
}

/** @param {Page} page @param {string} text @returns {Promise<Record<string, unknown>>} 画面に出ているトーストの、置き場所と見た目 */
async function toastOf(page, text) {
  const found = page.getByText(text, { exact: true })
  /** @type {Record<string, unknown> | null} */
  let toast = null
  await until(async () => {
    toast = await found.evaluateAll((elements) => {
      for (const element of elements) {
        let box = /** @type {Element | null} */ (element)
        while (box !== null && getComputedStyle(box).position !== 'fixed') box = box.parentElement
        if (box === null || box.getBoundingClientRect().width < 10) continue
        const rect = box.getBoundingClientRect()
        const style = getComputedStyle(box)
        // 文字の場所は、作り（入れ子の数）に依らないように、文字そのものの箱で測る
        const range = document.createRange()
        range.selectNodeContents(element)
        const words = range.getBoundingClientRect()
        const face = getComputedStyle(element)
        return {
          left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height),
          words: { left: Math.round(words.left), top: Math.round(words.top), width: Math.round(words.width), height: Math.round(words.height) },
          fontSize: face.fontSize, color: face.color, textAlign: style.textAlign, borderRadius: style.borderRadius, pointerEvents: style.pointerEvents,
        }
      }
      return null
    })
    // 入ってくる動きが済んでから測る
    return toast !== null && /** @type {{ top: number }} */ (toast).top === 66
  }, 90_000, `トースト ${text}（${JSON.stringify(toast)}）`)
  return /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (toast))
}

/**
 * @typedef {object} Side 片側の操作
 * @property {Page} page
 * @property {() => Promise<void>} oneListener 自分のモゴモゴを、1 人が聞き始める
 * @property {() => Promise<void>} leave ページを閉じずに、歩を終える前の確かめ
 */

/**
 * 両側で同じ歩: 許可の求め → 常時表示 → 聞いている人 → 聞き耳 → 裏でお知らせ → ボタンで畳む → 表でお知らせ → もう 1 度聞き耳 → ボタンで止める → ボタンで畳む（消える）
 * @param {Side} side @param {string} origin
 */
async function walk({ page, oneListener }, origin) {
  /** @type {Record<string, unknown>} */
  const found = {}
  let taken = 0
  /** 控えに増えた分（count 件になるまで待つ） @param {number} count @param {number} [timeoutInMs] @param {string} [what] */
  const next = async (count, timeoutInMs, what) => {
    await until(async () => (await log(page)).length >= taken + count, timeoutInMs, what)
    // 続けて変わった分は、まとめて 1 回になる。まとめの長さより長く待って、余分が無いことも見る
    await new Promise((resolve) => { setTimeout(resolve, 2_000) })
    const added = (await log(page)).slice(taken)
    taken += added.length
    return added.map(shape)
  }
  const main = page.locator('main, [data-testid="mogomogo"], body').first()
  const button = (/** @type {string} */ name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first()
  void main
  await button(T.start).waitFor()
  await button(T.start).click()
  const ask = page.getByText(T.pleaseAllowNotification, { exact: false }).filter({ visible: true }).first()
  await ask.waitFor()
  await new Promise((resolve) => { setTimeout(resolve, 1_000) })
  found.asked = { text: (await ask.textContent())?.replace(/\s+/g, ''), startedBeforeAnswer: await button(T.stop).count() > 0 }
  await page.context().grantPermissions(['microphone', 'local-network-access', 'notifications'], { origin })
  const startedAt = Date.now()
  await page.evaluate(() => Reflect.get(globalThis, 'answerPermission')())
  await button(T.stop).waitFor()
  found.started = await next(1, undefined, 'started')
  await oneListener()
  found.listener = await next(1, undefined, 'listener')
  await button(T.prickEarsShort).or(button(T.prickEars)).first().click()
  found.pricked = await next(1, undefined, 'pricked')

  await look(page, false)
  found.ringing = await next(1, 90_000, 'ringing')
  found.ringingAtInS = Math.round(((await log(page))[taken - 1].at - startedAt) / 10_000) * 10
  assert.equal(await remaining(page), 1, 'お知らせは、常時表示を鳴らす（2 件にしない）')

  await press(page, 1)
  found.folded = await next(1, undefined, 'folded')
  await look(page, true)
  found.toast = await toastOf(page, `${T.reminderTitle} ${T.reminderBody.replace('{n}', '2')}`)
  found.toastAtInS = Math.round((Date.now() - startedAt) / 10_000) * 10
  found.afterToast = await next(0, undefined, 'toast')

  // ヘッドレスの Chromium は、通知を 20 秒ほどで自分で閉じるので、押す前に、中身が変わるようにして、出し直させる
  await button(T.prickEarsShort).or(button(T.prickEars)).first().click()
  found.prickedAgain = await next(1, undefined, 'prickedAgain')
  await press(page, 0)
  await button(T.start).waitFor()
  // 聞き耳は続いているので、見出しを替えて、残る。畳むと、消える
  found.stopped = await next(1, undefined, 'stopped')
  await press(page, 0)
  await until(async () => await remaining(page) === 0, undefined, 'closed')
  found.closed = await next(0, undefined, 'closed')
  return found
}

/** 常時表示を出せない端末での、お知らせ（裏に在るときの、ふつうの端末の通知） @param {Page} page */
async function walkLimited(page) {
  const button = (/** @type {string} */ name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first()
  await button(T.start).click()
  await button(T.stop).waitFor()
  await look(page, false)
  await until(async () => (await log(page)).length > 0, 90_000, 'limited')
  const shown = (await log(page)).map(shape)
  await look(page, true)
  await button(T.stop).click()
  await button(T.start).waitFor()
  return { reminder: shown }
}

/** @param {import('node:test').TestContext} t */
async function walkSource(t) {
  const stage = createStage(t)
  const settings = async (/** @type {typeof DEFAULTS} */ value) => {
    const me = /** @type {{ mogomogoNotificationSettings?: unknown }} */ (await callSource(USER, 'i'))
    if (!isDeepStrictEqual(me.mogomogoNotificationSettings, value)) await callSource(USER, 'i/update', { mogomogoNotificationSettings: value })
  }
  t.after(() => settings(DEFAULTS))
  await settings({ ...DEFAULTS, reminderIntervalMinutes: 1 })
  await stage.reset([HOST])
  const scope = scopeOf(t)
  const opened = await openSource(scope, openUrl, 1280, USER, false, PATH, false, async (page) => {
    await page.addInitScript(hook)
    await undecided(page, ORIGIN)
  }, false)
  const found = await walk({ page: opened.page, oneListener: () => stage.listen('carol', USER), leave: async () => {} }, ORIGIN)
  await scope.close()
  await stage.reset([])
  const limited = scopeOf(t)
  const second = await openSource(limited, openUrl, 1280, USER, false, PATH, false, async (page) => {
    await page.addInitScript(hook)
    await withoutNotificationActions(page)
  })
  Object.assign(found, { limited: await walkLimited(second.page) })
  await limited.close()
  return found
}

/** @param {import('node:test').TestContext} t */
async function walkOurs(t) {
  const files = await clientFiles(/** @type {string} */ (FORK_FILES))
  const call = callAs(USER)
  const forget = async () => {
    const kept = /** @type {Record<string, unknown>} */ (await call('i/registry/get-all', { scope: SCOPE }))
    if (Object.hasOwn(kept, 'mogomogo')) await call('i/registry/remove', { scope: SCOPE, key: 'mogomogo' })
  }
  t.after(forget)
  await call('i/registry/set', { scope: SCOPE, key: 'mogomogo', value: { ...DEFAULTS, reminderIntervalMinutes: 1 } })
  const me = await call('i', {})
  const names = /** @type {{ id: string, username: string, name: string | null, avatarUrl: string | null }} */ (await call('users/show', { username: HOST }))
  // 元の側の相手の呼び名（honisskey-ref の利用者）を、偽の相手の呼び名にする
  const host = /** @type {{ name: string | null, username: string }} */ (await callSource(USER, 'users/show', { username: HOST }))
  const fake = { hosts: [{ id: names.id, username: names.username, name: host.name ?? host.username, avatarUrl: names.avatarUrl }], broadcasting: [names.id] }

  const open = async (/** @type {{ undecidedPermission: boolean, limited: boolean }} */ { undecidedPermission, limited }) => {
    const scope = scopeOf(t)
    const opened = await openUrl(scope, `${FORK_ORIGIN}/robots.txt`, { width: 1280, hosts: [new URL(FORK_ORIGIN).hostname], args: [await trustingVerifiedKey()] })
    const { page, context } = opened
    await page.evaluate(([account, options]) => {
      localStorage.setItem('account', account)
      localStorage.setItem('lang', 'ja-JP')
      localStorage.setItem('neverShowDonationInfo', 'true')
      localStorage.setItem('interactive-ui:mogomogo-fake', options)
    }, [JSON.stringify({ ...(typeof me === 'object' && me !== null ? me : {}), token: tokenOf(USER) }), JSON.stringify(fake)])
    await page.addInitScript(hook)
    if (limited) await withoutNotificationActions(page)
    await deliverFrom(page, files, PLUGIN_ENTRY, ['/', PATH])
    if (undecidedPermission) await undecided(page, FORK_ORIGIN)
    else await context.grantPermissions(['local-network-access', 'notifications'], { origin: FORK_ORIGIN })
    await page.goto(`${FORK_ORIGIN}${PATH}`)
    return { ...scope, page, errors: opened.pageErrors }
  }
  const first = await open({ undecidedPermission: true, limited: false })
  const found = await walk({
    page: first.page,
    oneListener: () => first.page.evaluate(() => Reflect.get(globalThis, 'interactiveUiMogomogoFake').setListeners(1)),
    leave: async () => {},
  }, FORK_ORIGIN)
  assert.deepEqual(first.errors, [])
  await first.close()
  const second = await open({ undecidedPermission: false, limited: true })
  Object.assign(found, { limited: await walkLimited(second.page) })
  await second.close()
  return found
}

/** @param {unknown} source @param {unknown} ours @param {string} [at] @returns {{ at: string, source: unknown, ours: unknown }[]} 違う所 */
function differences(source, ours, at = '') {
  if (isDeepStrictEqual(source, ours)) return []
  if (typeof source === 'object' && source !== null && typeof ours === 'object' && ours !== null) {
    return [...new Set([...Object.keys(source), ...Object.keys(ours)])].flatMap((key) => differences(Reflect.get(source, key), Reflect.get(ours, key), at === '' ? key : `${at}.${key}`))
  }
  return [{ at, source, ours }]
}

describe('通知の、元との見比べ', () => {
  test('両側を同じ手順で動かし、控え（notification.json）と同じ', { skip: SKIP, timeout: 900_000 }, async (t) => {
    const record = { source: await walkSource(t), ours: await walkOurs(t) }
    if (WRITING) {
      writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`)
      return
    }
    assert.deepEqual(record, JSON.parse(readFileSync(RECORD, 'utf8')))
  })

  test('控えの違いは、呼び名（通知の印・ボタンの id・data の鍵）だけ。見える値（題・本文・ボタンの文・音・鳴らし直し・絵・トースト・時刻・許可の求め）は、同じ', () => {
    const { source, ours } = JSON.parse(readFileSync(RECORD, 'utf8'))
    const pairs = [...new Set(differences(source, ours).map((found) => `${found.at.replace(/^.*\.(tag|data)$/, '$1').replace(/^.*\.actionNames\.\d$/, 'action')}: ${found.source} → ${found.ours}`))]
    // どれも、ライブラリの呼び名（題材の名前を、部品に持たせないので、定義と操作の名前から作る）。data の違いは、押されたあとの受け口の違い:
    // 元は、タブが応えなければ Service Worker が API で止めるので、セッションの id を持つ。こちらは、何もしない（持たない）。
    // 実際に止まるかは、端末の IndexedDB にアカウントの一覧が在るかに依る（honisskey.test.js の歩 M で、両方の端末を見て、違いに数えている）
    assert.deepEqual(pairs.sort(), [
      'action: foldEars → foldAllEars',
      'action: stopMogomogo → stop',
      'data: listenSessionIds sessionId tabId type userId → keep tabId type url',
      'data: type userId → type url',
      'tag: mogomogo-reminder → interactive-ui:mogomogo.reminderNotice',
      'tag: mogomogo-status:<タブ> → interactive-ui:pinned:mogomogo.statusNotice:<タブ>',
    ])
  })
})
