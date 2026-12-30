/**
 * テスト用のページ: ホストが描く画面の中の、1 つの「もの」に添えた面の部品（kit/misskey/attached.js）と、同じ置き場所の、ページへのリンクを、モゴモゴでない宣言で描く。
 * 宣言は、この中の、小さな定義「本棚」: 棚番の一覧（人。本を借りているかを持つ）と、自分の棚（1 つの値）。貸す（主の操作。短い名前と、絵つき）と、返してもらう（短い名前つき）は、借りているかについての、排他な操作の組。
 * 取り上げる（危険の重み・確かめつき・絵つき。借りている人だけを指せる）は、管理の利用者のページ（admin.user）に出す、排他でない操作。
 * 偽のホスト（host/misskey.fixture.js）に、Misskey のプラグインとして載せる。本家が描く、利用者のページの頭と、利用者の小窓の代わりは、`globalThis.testControl.draw(置き場所の名前, 利用者の id)` で足す、箱 1 つ
 * （置き場所の登録が、描くものが在ると答えたときだけ、本物のホストと同じ形の、置く先の要素を作る。答えが変わったら、聞き直す）。通信しない。
 * ページ（/library）は、main に描く（自分の棚の設定だけ）。
 * 外の世界（貸した・返してもらった）は `globalThis.testControl.calls()` で読む。`lend` を、次の 1 回だけ断らせるには `globalThis.testControl.failNext()`。
 * `globalThis.testControl.setHandling(利用者の id, 真偽)` は、その人を、手続きの途中にする・戻す（待ちの事実 = Misskey の語彙の wait を付けた真偽）
 */
import { z } from 'zod'
import { app, operation, present, refusalKind, refuse, state, weight } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { install } from '../../host/misskey.js'
import { createFakeHost } from '../../host/misskey.fixture.js'
import { misskey as vocabulary } from '../../kit/misskey/vocabulary.js'

/** @type {Record<string, boolean>} 人ごとの、本を借りているか */
const borrowing = { u1: false, u2: true }
/** @type {Set<string>} 手続きの途中の人 */
const handling = new Set()
/** @type {() => Promise<unknown>} 外で変わったことを、見ている側へ知らせる（宣言の中の、中だけの操作） */
let synced = () => Promise.resolve()
/** @type {string[]} */
const calls = []
let failing = false
/** 取り上げると、一覧からも外れる人（済むと、その操作が画面から消える） */
const leaving = new Set()

const library = app('library', () => {
  const person = fields({
    id: id('利用者ID'),
    name: z.string().meta({ title: '名前' }),
    borrowing: z.boolean().meta({ title: '借りている' }),
    handling: z.boolean().meta({ title: '手続き中…', ...vocabulary.wait(true) }),
  }).meta({ title: '人' })

  const reader = entity('reader', person, { name: (found) => found.name })
  const shelf = entity('shelf', fields({ id: id('利用者ID'), books: z.int().min(0).meta({ title: '本の数' }) }).meta({ title: '棚' }))
  const readers = state('readers', z.array(reader), {
    read: () => Object.entries(borrowing).map(([userId, on]) => ({ id: userId, name: `棚番 ${userId}`, borrowing: on, handling: handling.has(userId) })),
  })
  const mine = state('mine', shelf, { read: () => ({ id: 'me', books: 3 }) })

  /** @param {unknown} input @returns {string} */
  const readerIdOf = (input) => /** @type {{ reader: { id: string } }} */ (input).reader.id
  const lend = operation('lend', {
    input: fields({ reader: ref(reader, '人', z.object({ borrowing: z.literal(false) })) }),
    changes: [readers],
    ensures: { reader: z.object({ borrowing: z.literal(true) }) },
    run: async (input) => {
      await new Promise((resolve) => { setTimeout(resolve, 150) })
      if (failing) {
        failing = false
        throw refuse(refusalKind.unavailable, { message: '貸せる本が、ありません' })
      }

      calls.push(`lend ${readerIdOf(input)}`)
      borrowing[readerIdOf(input)] = true
    },
  })

  const takeBack = operation('takeBack', {
    input: fields({ reader: ref(reader, '人', z.object({ borrowing: z.literal(true) })) }),
    changes: [readers],
    ensures: { reader: z.object({ borrowing: z.literal(false) }) },
    run: (input) => {
      calls.push(`takeBack ${readerIdOf(input)}`)
      borrowing[readerIdOf(input)] = false
    },
  })

  const recall = operation('recall', {
    input: fields({ reader: ref(reader, '人', z.object({ borrowing: z.literal(true) })) }),
    changes: [readers],
    confirm: 'この人から、本を取り上げますか？',
    run: async (input) => {
      await new Promise((resolve) => { setTimeout(resolve, 150) })
      calls.push(`recall ${readerIdOf(input)}`)
      if (leaving.has(readerIdOf(input))) delete borrowing[readerIdOf(input)]
      else borrowing[readerIdOf(input)] = false
    },
  })

  // だれにも present しない。外で変わったこと（手続きの途中か）を、見ている側へ知らせる
  const sync = operation('sync', { changes: [readers], run: () => {} })
  synced = () => sync.invoke()
  present(readers, { name: '棚番' })
  present(mine, { name: '自分の棚の設定' })
  present(lend, { name: '本を貸す', shortName: '貸', weight: weight.primary, ...vocabulary.icon('ti ti-book') })
  present(takeBack, { name: '本を返してもらう', shortName: '返' })
  present(recall, { name: '本を取り上げる', weight: weight.danger, ...vocabulary.icon('ti ti-book-off') })
})

const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'me' }, token: 'token' })
const entry = install(fake.host)

/** 本物のホスト（フォークの honiplug/host/place.ts）と同じ、置く先の要素の形 */
const CONTAINER = { 'user.header': 'display: inline-flex; vertical-align: bottom; margin-right: 4px;', 'user.popup': 'display: flex;', 'admin.user': '' }
/** @type {{ site: 'user.header' | 'user.popup' | 'admin.user', userId: string, box: HTMLElement, undo: (() => void)[] }[]} 本家が描いている所の代わり */
const drawn = []

/** @param {typeof drawn[number]} place その所の、置き場所を、聞き直す */
function replace(place) {
  const mounts = fake.openPlace(place.site, { id: place.userId })
  // 本物のホストと同じく、描くものが在ると答え続けている登録の、置く先の要素は、作り直さない（この定義の登録は、置き場所ごとに 1 つ）
  if (mounts.length === place.undo.length) return

  for (const undo of place.undo) undo()
  place.undo = mounts.map((mount) => {
    const container = document.createElement('div')
    container.style.cssText = CONTAINER[place.site]
    place.box.prepend(container)
    const remove = mount(container)

    return () => {
      remove()
      container.remove()
    }
  })
}

globalThis.testControl = {
  calls: () => [...calls],
  failNext: () => { failing = true },
  /** @param {string} userId この人は、取り上げると、一覧から外れる */
  leaveOnRecall: (userId) => { leaving.add(userId) },
  setHandling: (/** @type {string} */ userId, /** @type {boolean} */ on) => {
    if (on) handling.add(userId)
    else handling.delete(userId)
    return synced()
  },
  navigated: () => fake.calls.filter(([name]) => name === 'navigate').map(([, path]) => path),
  /** @param {'user.header' | 'user.popup' | 'admin.user'} site @param {string} userId 本家が、その利用者の所を描く（「…」の口の代わりを 1 つ持つ箱） */
  draw: (site, userId) => {
    const box = document.createElement('div')
    box.dataset.site = site
    box.dataset.user = userId
    box.style.cssText = 'margin: 16px; padding: 8px; background: #456;'
    const menu = document.createElement('button')
    menu.textContent = '…'
    menu.style.cssText = 'inline-size: 31px; block-size: 31px; vertical-align: bottom;'
    box.append(menu)
    document.body.append(box)
    const place = { site, userId, box, undo: [] }
    drawn.push(place)
    replace(place)
  },
}

globalThis.started = (async () => {
  await entry.register(library(undefined), {
    misskeyPlugin: {
      page: { path: '/library', state: 'mine', icon: 'ti ti-books' },
      userActions: { operations: ['lend', 'takeBack'], page: 'mine' },
      adminUserActions: { operations: ['recall'] },
    },
  })

  for (const site of /** @type {const} */ (['user.header', 'user.popup', 'admin.user'])) {
    fake.watchPlace(site, () => { for (const place of drawn) if (place.site === site) replace(place) })
  }
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })

  // ページ（/library）は、main に描く（テストの土台は、面が 1 つ描かれるまでを、待つ。そのあいだに、状態の読みも、済む）
  document.body.append(document.createElement('main'))
  fake.openPage('/library', /** @type {Element} */ (document.querySelector('main')))
  while (document.querySelector('main msie-surface') === null) await new Promise((resolve) => { requestAnimationFrame(resolve) })
})()
