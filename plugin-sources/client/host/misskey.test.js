/**
 * Misskey プラグイン用のホスト（host/misskey.js）の仕様。ホストの口は、呼ばれたことを控えるだけの偽物（misskey.fixture.js）で、ブラウザーは使わない。
 * 宣言は、テストのための小さな定義（図書室）。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { after, app, operation, present, start, state, weight } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { install } from './misskey.js'
import { createFakeHost } from './misskey.fixture.js'

/*
 * 図書室。本の一覧（外から読む。項目は、貸し出し中かを持つ）と、本の貸し出しの様子（本ごとに、あとから読む）、知らせの一覧（種類ごとに形が違う）。
 * 題材の機能ではなく、テストのための小さな定義。
 */

/**
 * @typedef {object} World 外の世界
 * @property {string[]} calls 読む関数と、操作の run が、呼ばれた記録
 * @property {Set<string>} lent 貸し出し中の本の id
 */

/** @returns {World} */
const worldOf = () => ({ calls: [], lent: new Set(['b2']) })

/**
 * 図書室。借りる（borrow）と返す（giveBack）は、貸し出し中かについての、排他な操作の組。返すは、確かめる。捨てる（discard）は、危険で、珍しい本だけ確かめる。
 * 知らせ（notice）は、種類ごとに形が違う。返事をする（answer）は、問い合わせの知らせにだけある。
 * @param {World} world
 * @param {{ listed?: boolean, discardable?: boolean }} [options] listed が偽なら、本の一覧の項目が、貸し出し中かを持たない（操作の前に、まだ分からない）。
 *   discardable が偽なら、捨てる操作が無い（本の一覧を変えると宣言した操作が、借りると返すだけになる）
 */
const library = (world, { listed = true, discardable = true } = {}) => app('library', () => {
  const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }).meta({ title: '本' }), { name: (found) => `「${found.title}」` })
  const lending = entity(book, fields({ id: id('本ID'), lent: z.boolean().meta({ title: '貸し出し中' }) }))
  const listedBook = entity(
    book,
    fields({ id: id('本ID'), title: z.string().meta({ title: '題' }), lent: z.boolean().meta({ title: '貸し出し中' }) }).meta({ title: '本' }),
  )
  const notice = entity('notice', z.discriminatedUnion('kind', [
    z.object({ id: id('知らせID'), kind: z.literal('inquiry'), text: z.string().meta({ title: '問い' }) }).meta({ title: '問い合わせ' }),
    z.object({ id: id('知らせID'), kind: z.literal('news'), text: z.string().meta({ title: '本文' }) }).meta({ title: 'お知らせ' }),
  ]).meta({ title: '知らせ' }))

  const books = state('books', z.array(listed ? listedBook : book), {
    pages: [after],
    read: async (_input, page) => {
      world.calls.push('books')
      return page.after === null
        ? ['b1', 'b2', 'b3'].map((bookId, index) => ({ id: bookId, title: `本${index + 1}`, ...(listed ? { lent: world.lent.has(bookId) } : {}) }))
        : []
    },
  })
  const lendingState = state('lending', lending, {
    input: fields({ book: ref(book, '本') }),
    read: async ({ book: pointed }) => {
      world.calls.push(`lending ${pointed.id}`)
      return { id: pointed.id, lent: world.lent.has(pointed.id) }
    },
  })
  const notices = state('notices', z.array(notice), {
    read: () => [{ id: 'n1', kind: /** @type {const} */ ('inquiry'), text: '開いていますか' }, { id: 'n2', kind: /** @type {const} */ ('news'), text: '休みます' }],
  })

  /** @param {unknown} pointed @returns {{ id: string, title: string }} 指した本 */
  const bookOf = (pointed) => /** @type {{ id: string, title: string }} */ (pointed)
  const borrow = operation('borrow', {
    input: fields({ book: ref(lending, '本', z.object({ lent: z.literal(false) })) }),
    changes: [lendingState, books],
    ensures: { book: z.object({ lent: z.literal(true) }) },
    run: (input) => {
      world.calls.push(`borrow ${bookOf(input.book).id}`)
      world.lent.add(bookOf(input.book).id)
    },
  })
  const giveBack = operation('giveBack', {
    input: fields({ book: ref(lending, '本', z.object({ lent: z.literal(true) })) }),
    changes: [lendingState, books],
    ensures: { book: z.object({ lent: z.literal(false) }) },
    confirm: '本を返しますか？',
    run: (input) => {
      world.calls.push(`giveBack ${bookOf(input.book).id}`)
      world.lent.delete(bookOf(input.book).id)
    },
  })
  const discard = !discardable ? null : operation('discard', {
    input: fields({ book: ref(book, '本'), reason: z.string().min(1).optional().meta({ title: '理由' }) }),
    changes: [books],
    confirm: (input) => (bookOf(input.book).id === 'b3' ? `珍しい本${bookOf(input.book).title}を捨てますか？` : null),
    run: (input) => { world.calls.push(`discard ${bookOf(input.book).id}`) },
  })
  const answer = operation('answer', {
    input: fields({ notice: ref(notice, '知らせ', z.object({ kind: z.literal('inquiry') })), text: z.string().min(1).meta({ title: '返事' }) }),
    changes: [],
    run: (input) => { world.calls.push(`answer ${/** @type {{ id: string }} */ (input.notice).id}`) },
  })

  present(books, { name: '本の一覧' })
  present(lendingState, { name: '貸し出しの様子' })
  present(notices, { name: '知らせ' })
  present(borrow, { name: '借りる', weight: weight.primary })
  present(giveBack, { name: '返す' })
  if (discard !== null) present(discard, { name: '捨てる', weight: weight.danger })
  present(answer, { name: '返事をする' })
})(undefined)

const globals = /** @type {Record<string, unknown>} */ (globalThis)
afterEach(() => { delete globals.msie })

/** 借りる・返す（排他な操作の組）を、ノートのメニューに出す設定 */
const SETTINGS = Object.freeze({ misskeyPlugin: { noteMenu: { borrow: {}, giveBack: {} } } })
const ALPHA = Object.freeze({ id: 'alpha', username: 'alpha' })

describe('Misskey プラグイン用のホスト（偽のホストの口を渡す）', () => {
  describe('基本', () => {
    test('install は、入口を globalThis.msie へ置いて、同じものを返す。入口は、protocol と register のほかに、provided を持つ', () => {
      const entry = install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      assert.equal(globals.msie, entry)
      assert.deepEqual([entry.protocol, typeof entry.register, typeof entry.provided], [1, 'function', 'object'])
    })

    test('provided は、ホストの origin・トークン・言語を、そのまま差し出す', () => {
      const { provided } = install(createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA, token: 'placeholder', language: 'en-US' }).host)

      assert.deepEqual([provided.origin, provided.token(), provided.language()], ['http://127.0.0.1:1', 'placeholder', 'en-US'])
    })

    test('アプリが start で登録すると、設定のうち、このホストのアダプター宛ての分が届いて、ホストの口が呼ばれる。アプリに組み込んだアダプターは、使われない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      install(fake.host)
      let embeddedMounts = 0

      await start(library(worldOf()), SETTINGS, { embedded: [{ name: 'embedded', available: () => true, mount: () => { embeddedMounts += 1 } }] })

      assert.deepEqual(fake.calls, [['noteMenu']])
      assert.equal(embeddedMounts, 0)
    })
  })

  describe('通常', () => {
    test('ホストが見せているノートは、メニューが組み立てられるまでは、空。組み立てられると、指されたノートと、その答えの 1 組になり、次に組み立てられると、入れ替わる', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      const { provided } = install(fake.host)
      await start(library(worldOf()), SETTINGS)
      const [first, second] = [{ note: { id: 'b1' }, state: Promise.resolve('一つ目の答え') }, { note: { id: 'b2' }, state: Promise.resolve('二つ目の答え') }]
      const before = provided.shown()

      // 図書室の定義は、ホストの答えを使わない。項目が決まるか（拒否されるか）は、ここでは問わない
      await Promise.allSettled(fake.openNoteMenu(first.note, first.state))
      const afterFirst = provided.shown()
      await Promise.allSettled(fake.openNoteMenu(second.note, second.state))

      assert.deepEqual(before, [])
      assert.deepEqual([afterFirst.length, afterFirst[0].note, afterFirst[0].state], [1, first.note, first.state])
      assert.deepEqual([provided.shown().length, provided.shown()[0].note, provided.shown()[0].state], [1, second.note, second.state])
    })
  })

  describe('特殊', () => {
    test('このホストのアダプター宛ての設定を持たないアプリは、登録だけされて、ホストの口は、どれも呼ばれない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1' })
      install(fake.host)

      await start(library(worldOf()), { webmcp: { untrusted: ['books'] } })

      assert.deepEqual(fake.calls, [])
    })
  })

  describe('異常', () => {
    test('設定に書いた名前が、定義に無いと、登録（start）が拒否される', async () => {
      install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      await assert.rejects(
        start(library(worldOf()), { misskeyPlugin: { page: { path: '/shelf', state: 'shelf' } } }),
        /設定 page\.state の shelf という状態が、定義 library にありません/,
      )
    })
  })
})
