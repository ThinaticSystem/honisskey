/**
 * テスト用のページ: 知らせと許可の求め（kit/misskey/notification.js と、アダプターの設定 notification）を、モゴモゴでない宣言（パン屋の窯）で動かす。
 * 偽のホスト（host/misskey.fixture.js）に、Misskey のプラグインとして載せ、ホストのページを main に置く。通信しない。
 * 端末の通知（Notification）と、画面を見ているか（visibilityState・hasFocus）は、控えるだけの偽物に差し替える（ヘッドレスでは、OS の通知も、許可の窓も、見られない）。
 * Service Worker も、控えるだけの偽物（登録と、出している通知の一覧と、ページへのメッセージ。束ねるときに、moduleUrl を渡す）。workerless() で、登録できない端末にする。
 * 外の世界は `globalThis.testControl`: ring(番号) で焼き上がり、bell(入・切)、look(見ているか)、answer(答え) で許可の求めに答える、progress(本文) で焼いている間のこと、
 * press(ボタン) で、出し続ける通知のボタン、shown() で、出ている通知、record() で、求めと通知と実行の控え
 * 注文の一覧（渡すと、行が消える）も持つ
 */
import { z } from 'zod'
import { actor, app, itemprop, operation, present, state } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { install } from '../../host/misskey.js'
import { createFakeHost } from '../../host/misskey.fixture.js'

/** @type {unknown[][]} */
const record = []
const world = {
  bell: true,
  baking: false,
  /** @type {{ id: string, note: string, link: string } | null} */
  ready: null,
  /** @type {{ id: string, stage: string, note: string } | null} */
  progress: null,
  orders: [{ id: 'o1', bread: 'あんパン' }, { id: 'o2', bread: 'メロンパン' }],
}
let looking = true
/** @type {Set<() => void>} */
const watchers = new Set()
const changed = () => { for (const watcher of [...watchers]) watcher() }

const watch = (/** @type {() => unknown} */ read) => (/** @type {unknown} */ _input, /** @type {(update: { value: any }) => void} */ tell) => {
  const watcher = () => tell({ value: read() })
  watchers.add(watcher)
  return () => { watchers.delete(watcher) }
}

const bakery = app('bakery', () => {
  const oven = entity('oven', fields({ id: id('窯ID'), baking: z.boolean().meta({ title: '焼いている' }) }).meta({ title: '窯' }))
  const bell = entity('bell', fields({ id: id('設定ID'), on: z.boolean().meta({ title: '焼き上がりを知らせる' }) }).meta({ title: '呼び鈴' }))
  const ready = entity('ready', fields({
    id: id('焼き上がりID'),
    note: z.string().meta({ title: '中身', ...itemprop.content }),
    link: z.url().meta({ title: '棚', ...itemprop.url }),
  }).meta({ title: '焼き上がり' }), { name: () => 'パンが焼けました' })

  const progress = entity('progress', fields({
    id: id('経過ID'),
    stage: z.string().meta({ title: '段' }),
    note: z.string().meta({ title: '中身', ...itemprop.content }),
  }).meta({ title: '経過' }), { name: (found) => found.stage })

  const order = entity('order', fields({
    id: id('注文ID'),
    bread: z.string().meta({ title: 'パン' }),
  }).meta({ title: '注文' }), { name: (found) => found.bread })

  const ovenNow = () => ({ id: 'oven', baking: world.baking })
  const bellNow = () => ({ id: 'bell', on: world.bell })
  const ovenState = state('oven', oven, { read: ovenNow, watch: watch(ovenNow) })
  const bellState = state('bell', bell, { read: bellNow, watch: watch(bellNow) })
  const readyState = state('ready', ready.nullable(), { read: () => world.ready, watch: watch(() => world.ready) })
  const progressState = state('progress', progress.nullable(), { read: () => world.progress, watch: watch(() => world.progress) })
  const ordersNow = () => world.orders
  const ordersState = state('orders', z.array(order), { read: ordersNow, watch: watch(ordersNow) })

  const deliver = operation('deliver', {
    input: fields({ order: ref(order, '注文') }),
    changes: [ordersState],
    run: (input) => {
      world.orders = world.orders.filter((found) => found.id !== input.order.id)
      changed()
    },
  })

  const halt = operation('halt', {
    changes: [progressState],
    run: () => {
      record.push(['halt'])
      world.progress = null
      changed()
    },
  })

  const bake = operation('bake', {
    input: fields({ oven: ref(oven, '窯') }),
    changes: [ovenState],
    run: () => {
      record.push(['bake'])
      world.baking = true
      changed()
    },
  })

  present(ovenState, { name: '窯' })
  present(bake, { name: '焼く' })
  present(bellState, { name: '呼び鈴' })
  present(readyState, { to: [actor.person], name: '焼き上がり' })
  present(progressState, { to: [actor.person], name: '経過' })
  present(halt, { name: '火を止める' })
  present(ordersState, { name: '注文' })
  present(deliver, { name: '渡す' })
})

/** @type {(answer: NotificationPermission) => void} */
let answer = () => {}

class FakeNotification {
  /** @type {NotificationPermission} */
  static permission = 'default'

  static requestPermission() {
    record.push(['requestPermission', navigator.userActivation.isActive])
    return new Promise((resolve) => {
      answer = (given) => {
        FakeNotification.permission = given
        resolve(given)
      }
    })
  }

  static maxActions = 2

  /** 通知のボタンに対応する端末に見せる */
  get actions() { return [] }

  /** @param {string} title @param {NotificationOptions} options */
  constructor(title, options) { record.push(['notification', title, options]) }

  addEventListener() {}

  close() {}
}

Object.defineProperty(window, 'Notification', { configurable: true, value: FakeNotification })
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (looking ? 'visible' : 'hidden') })
document.hasFocus = () => looking

/** 登録できるか */
let workable = true
/** @type {Map<string, { title: string, tag: string, close: () => void }>} 出ている通知（印ごと） */
const notices = new Map()
const registration = {
  scope: new URL('./', location.href).href,
  active: {},
  installing: null,
  waiting: null,
  showNotification: async (/** @type {string} */ title, /** @type {NotificationOptions} */ options) => {
    const tag = String(options.tag)
    record.push(['show', title, options])
    notices.set(tag, { title, tag, close: () => {
      record.push(['close', tag])
      notices.delete(tag)
    } })
  },
  getNotifications: async (/** @type {{ tag?: string }} */ { tag } = {}) => [...notices.values()].filter((found) => tag === undefined || found.tag === tag),
}
const container = Object.assign(new EventTarget(), {
  register: async () => {
    if (!workable) throw new Error('登録できません')
    return registration
  },
  getRegistration: async () => (workable ? registration : undefined),
  startMessages: () => {},
})
Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container })

const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'me' } })

globalThis.testControl = {
  record: () => structuredClone(record),

  ring: (/** @type {number} */ count) => {
    world.ready = { id: `batch-${count}`, note: `${count} 回めが焼けました`, link: `${location.origin}/bakery` }
    changed()
  },

  bell: (/** @type {boolean} */ on) => {
    world.bell = on
    changed()
  },

  look: (/** @type {boolean} */ on) => { looking = on },
  answer: (/** @type {NotificationPermission} */ given) => { answer(given) },
  workerless: () => { workable = false },

  progress: (/** @type {string | null} */ note) => {
    world.progress = note === null ? null : { id: 'now', stage: '焼いています', note }
    changed()
  },

  shown: () => [...notices.values()].map(({ title, tag }) => ({ title, tag })),

  /** Service Worker が、ボタンが押されたことを、ページへ知らせる */
  press: (/** @type {string} */ action) => {
    const data = [...record].reverse().find(([kind]) => kind === 'show')?.[2]
    const { tabId, type } = /** @type {{ data: { tabId: string, type: string } }} */ (data).data
    container.dispatchEvent(new MessageEvent('message', { data: { type, tabId, action } }))
  },

  permission: (/** @type {NotificationPermission} */ given) => { FakeNotification.permission = given },
}
globalThis.started = (async () => {
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  document.documentElement.lang = 'ja-JP'
  await install(fake.host).register(bakery(undefined), { misskeyPlugin: {
    page: { path: '/bakery', title: 'パン屋' },
    notification: {
      status: { state: 'progress', operations: ['halt'] },
      alert: { state: 'ready' },
      ask: { operations: ['bake'], reason: '焼けたら知らせるため、通知を許可してください', when: { bell: 'on' } },
    },
  } })

  fake.pages[0].mount(document.body.appendChild(document.createElement('main')))
})()
