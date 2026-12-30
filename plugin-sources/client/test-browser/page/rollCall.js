/**
 * テスト用のページ: 済むと成り立つこと（ensures）が、実行の途中に届いた値と合わない操作（要素の ensured: false）を、Misskey のスタイルで描く。
 * 宣言は、この中の、小さな定義「点呼」: まだ確認していない人の一覧（見ている側へ、値を知らせる）と、その人を確認する操作が 2 つ。
 * check は値を返さず、stamp は時刻を返す。どちらも、排他な操作の組ではない。
 * 置き方は `globalThis.pageOptions.place`: 'user' は、偽のホスト（host/misskey.fixture.js）の利用者の小窓に添える面、'persistent' は、どのページにも残る面、
 * 'page' は、ページ、'window' は、タイムラインのボタンの小窓、'widget' は、ウィジェット。通信しない。
 * `globalThis.testControl`: `hold()` は実行を止め、`release()` は放す。`contradictNext()` は、次の 1 回の実行の途中に、「まだ確認していない」という値を知らせ、確認しない。
 * `failNext()` は、次の 1 回を、失敗させる。`leave()` は、小窓を閉じる（添えた面を外す）。`calls()` は、実行の記録。
 * `strays()` は、後から据えたプラグイン（place が 'user' のとき）の口から出た窓の種類
 * 'page' と 'window' と 'widget' では、本家が、面を外して取っておくこと（閉じた小窓・離れたページ）が `takeOut()`、戻すことが `putBack()`、捨てることが `discard()`。`turnOff()` は、このプラグインを切る
 */
import { z } from 'zod'
import { app, operation, present, state } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { dom } from 'msie/adapter/dom.js'
import { install } from '../../host/misskey.js'
import { createFakeHost, fakeTooltip } from '../../host/misskey.fixture.js'
import { misskey } from '../../kit/misskey/style.js'
import { lendTo } from '../../kit/misskey/lent.js'
import { followTooltip } from '../../kit/misskey/tooltip.js'

const { place } = globalThis.pageOptions
let checked = false
let contradicting = false
let throwing = false
/** @type {Promise<void>} */
let gate = Promise.resolve()
let open = () => {}
/** @type {Set<(change: { value: unknown }) => void>} */
const tellers = new Set()
/** @type {string[]} */
const calls = []
const unchecked = () => (checked ? [] : [{ id: 'u1', name: '出席番号 1', checked: false }])

/** @param {string} name 操作の名前 */
async function mark(name) {
  calls.push(name)
  await gate

  if (throwing) {
    throwing = false
    throw new Error('点呼できませんでした')
  }

  // 合わない回は、「まだ確認していない」が届き、そのまま済む。成り立つ回は、済む前に、一覧から消えたことが届く（行が、実行の途中に消える）
  const failing = contradicting
  contradicting = false
  checked = !failing
  for (const tell of tellers) tell({ value: unchecked() })
  if (!failing) await new Promise((resolve) => { setTimeout(resolve, 100) })
}

const roll = app('roll', () => {
  const member = entity('member', fields({ id: id('利用者ID'), name: z.string().meta({ title: '名前' }), checked: z.boolean().meta({ title: '確認済み' }) })
    .meta({ title: '人' }), { name: (found) => found.name })
  const members = state('members', z.array(member), {
    read: unchecked,
    watch: (_input, tell) => {
      tellers.add(tell)
      return () => { tellers.delete(tell) }
    },
  })

  const pointed = fields({ member: ref(member, '人', z.object({ checked: z.literal(false) })) })
  const ensures = { member: z.object({ checked: z.literal(true) }) }
  const check = operation('check', { input: pointed, changes: [members], ensures, run: () => mark('check') })

  const stamp = operation('stamp', {
    input: pointed,
    changes: [members],
    ensures,
    yields: z.object({ at: z.string().meta({ title: '時刻' }) }).meta({ title: '記録' }),
    run: async () => {
      await mark('stamp')
      return { at: '10:00' }
    },
  })

  present(members, { name: '点呼' })
  present(check, { name: '確認する', done: '確認しました' })
  present(stamp, { name: '時刻を記録する', done: '記録しました' })
})

/** @type {string[]} */
const strays = []

/** ほかのプラグインを、後から据える。その口から出た窓を控える */
async function installAnother() {
  const { host } = createFakeHost({ origin: location.origin })
  const dialog = Object.fromEntries(Object.entries(host.dialog).map(([kind, open]) => [kind, (options) => {
    strays.push(kind)
    return open(options)
  }]))
  await install({ ...host, dialog }).register(roll(undefined), {})
}

/** 添えた面の、置く先の要素を外す（小窓が閉じた） */
let leave = () => {}
/** 本家が持つ、ページか小窓の面の操作 */
let held = { takeOut: () => {}, putBack: () => {}, discard: () => {}, turnOff: () => {} }

/** 偽のホストの、ページかタイムラインのボタンの小窓かウィジェットに、面を置く */
async function inHost() {
  const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'me' }, token: 'token' })
  const settings = {
    page: { page: { path: '/roll', title: '点呼' } },
    window: { timelineButton: { state: 'members' } },
    widget: { widget: { state: 'members' } },
  }[place]

  await install(fake.host).register(roll(undefined), { misskeyPlugin: settings })
  const container = document.createElement('div')
  document.body.append(container)

  const placing = {
    page: () => fake.openPage('/roll', container),
    window: () => fake.openTimelineButton(container),
    widget: () => fake.openWidget('members', container),
  }[place]

  const unmount = placing()
  held = {
    takeOut: () => { container.remove() },
    putBack: () => { document.body.append(container) },
    discard: () => {
      unmount()
      container.remove()
    },
    turnOff: () => { fake.turnOff() },
  }
}

/** 偽のホストの小窓に、面を添える */
async function attach() {
  const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'me' }, token: 'token' })
  await install(fake.host).register(roll(undefined), { misskeyPlugin: { userActions: { operations: ['check', 'stamp'] } } })
  await installAnother()
  const box = document.createElement('div')
  document.body.append(box)
  let placed = false

  const draw = () => {
    const [mount] = fake.openPlace('user.popup', { id: 'u1' })
    if (placed || mount === undefined) return

    placed = true
    const container = document.createElement('div')
    box.append(container)
    const remove = mount(container)

    leave = () => {
      remove()
      container.remove()
    }
  }

  fake.watchPlace('user.popup', draw)
  draw()
}

async function persist() {
  // ホストの口の代わり
  lendTo(document, createFakeHost({ origin: location.origin }).host)
  followTooltip(fakeTooltip)
  const corner = document.createElement('div')
  corner.style.cssText = 'position: fixed; right: 16px; bottom: 16px;'
  document.body.append(corner)
  await dom({ container: corner, style: misskey, place: 'persistent', name: '点呼' }).mount(roll(undefined))
}

globalThis.testControl = {
  calls: () => [...calls],
  strays: () => [...strays],
  contradictNext: () => { contradicting = true },
  failNext: () => { throwing = true },
  takeOut: () => { held.takeOut() },
  putBack: () => { held.putBack() },
  discard: () => { held.discard() },
  turnOff: () => { held.turnOff() },
  hold: () => { gate = new Promise((resolve) => { open = resolve }) },
  release: () => { open() },
  leave: () => { leave() },
}
globalThis.started = (async () => {
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  await (place === 'persistent' ? persist() : place === 'user' ? attach() : inHost())
  while (document.querySelector('msie-surface') === null) await new Promise((resolve) => { requestAnimationFrame(resolve) })
})()
