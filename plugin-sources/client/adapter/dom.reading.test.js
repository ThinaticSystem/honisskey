/**
 * 外から読む状態の、要件（dom.requirement.js の「読むこと」）と、部品に渡す言葉の仕様。ブラウザーを使わず、Node だけで確かめる。
 * 画面での動き（読むフォームの送信、溜めた項目を出す）は、app/favorite/page.test.js と app/timeline/page.test.js が、実際のブラウザーで確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { after, app, before, present, refusalKind, refuse, state } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'
import { originLines } from './dom.contract.js'
import { requirementsOf } from './dom.requirement.js'

/** @typedef {import('./dom.requirement.js').StateRequirement} StateRequirement */

const person = { kind: /** @type {const} */ ('person'), client: null, identity: 'me' }

/** 棚（もの）と、棚ごとの本の一覧（引数つき、両向きの続き、流れを受ける）と、本の別の形（貸し出し中か）を読む状態 */
const library = app('library', (/** @type {{ tells: ((change?: unknown) => void)[], fail: boolean }} */ world) => {
  const shelf = entity('shelf', fields({ id: id('棚ID'), title: z.string().meta({ title: '名前' }) }).meta({ title: '棚' }), { name: (found) => found.title })
  const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }).meta({ title: '本' }), { name: (found) => found.title })
  const lending = entity(book, fields({ id: id('本ID'), lent: z.boolean().meta({ title: '貸し出し中' }) }))
  const shelves = state('shelves', z.array(shelf), { read: () => [{ id: 's1', title: '一階' }, { id: 's2', title: '二階' }] })
  const books = state('books', z.array(book), {
    input: fields({ shelf: ref(shelf, '棚'), onlyNew: z.boolean().default(true).meta({ title: '新しい本だけ' }) }),
    pages: [before, after],
    read: async ({ shelf: pointed }, page) => {
      if (world.fail) throw refuse(refusalKind.rateLimited, { message: '混んでいます', code: 'BUSY', id: 'b-1', retryAfter: 30 })
      return page.after === null && page.before === null ? [{ id: `${pointed.id}-b2`, title: '本2' }, { id: `${pointed.id}-b1`, title: '本1' }] : []
    },
    watch: (_input, tell) => {
      world.tells.push(tell)
      return () => {}
    },
  })
  const lent = state('lent', lending, { input: fields({ book: ref(book, '本') }), read: async ({ book: pointed }) => ({ id: pointed.id, lent: pointed.id.endsWith('b1') }) })
  present(shelves, { name: '棚の一覧' })
  present(books, { name: '本の一覧', empty: '本はありません' })
  present(lent, { name: '貸し出し' })
})

const worldOf = () => ({ tells: [], fail: false })
/**
 * @param {ReturnType<ReturnType<typeof library>['connect']>} session
 * @param {{ inputs?: Map<string, Record<string, unknown>>, shown?: Map<string, number> }} [held] 組み立てる側の持ち物（いま見ている引数と、もう出した数）
 * @returns {StateRequirement} 本の一覧の、状態の要件
 */
const booksIn = (session, { inputs = new Map(), shown = new Map() } = {}) => /** @type {StateRequirement} */ (requirementsOf({
  ...session, appName: 'library', views: session.describe(), zones: session.arrange(), forms: new Map(), isOpen: () => true, inputs, shown,
}).children.find((child) => child.type === 'state' && child.atom === 'books'))
const S1 = new Map([['books', { shelf: 's1' }]])

describe('外から読む状態の要件（読むこと）', () => {
  describe('基本', () => {
    test('読む前の、読むフォームは、引数の入力（既定の値から始める印つき）と、「読む」という名前の実行を持つ。必須の引数があるので、引数なしでは読めない', () => {
      const { reading } = booksIn(library(worldOf()).connect(person))

      assert.deepEqual([reading.phase, reading.auto, reading.held, reading.more.map((more) => more.form)], ['idle', false, null, [null, null]])
      assert.deepEqual(reading.form.fields.map((field) => [field.key, field.control.form, field.prefilled, field.required]), [['shelf', 'reference', true, true], ['onlyNew', 'boolean', true, false]])
      assert.deepEqual([reading.form.run.name, reading.form.run.reads, reading.form.name, reading.form.reads], ['読む', 'anew', '本の一覧', { toward: 'anew', input: {}, page: {}, bound: false }])
    })

    test('ものを指す引数の入力は、選べるものの見分ける値と、呼び名を持つ。真偽の引数は、既定の値を持つ', () => {
      const [shelf, onlyNew] = booksIn(library(worldOf()).connect(person)).reading.form.fields

      assert.deepEqual(shelf.control, { form: 'reference', many: false, options: ['s1', 's2'], initial: [], names: { s1: '一階', s2: '二階' } })
      assert.deepEqual(onlyNew.control, { form: 'boolean', initial: true })
    })

    test('読んだあとは、実行の名前が「読み直す」になり、続きのある向きに、「手前の続きを読む」「続きを読む」の口が付く（渡す値は、覚えている並びの両端）', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books', { shelf: 's1' })

      const { reading, body } = booksIn(session, { inputs: S1 })

      assert.deepEqual([reading.phase, reading.form.run.name], ['loaded', '読み直す'])
      assert.deepEqual(reading.more.map((more) => [more.toward, more.form?.run.name, more.form?.reads?.page, more.form?.fields.length]), [
        ['before', '手前の続きを読む', { before: 's1-b2' }, 0],
        ['after', '続きを読む', { after: 's1-b1' }, 0],
      ])
      assert.deepEqual(body.type === 'list' && body.items.map((entry) => entry.key), ['s1-b2', 's1-b1'])
    })

    test('ものの呼び名を宣言したものは、要件に、呼び名と、種類の表示名を持つ。別の形を読む状態は、そのものの所の、読む口になる（実行の名前は、状態の表示名）', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books', { shelf: 's1' })

      const { body } = booksIn(session, { inputs: S1 })
      const thing = body.type === 'list' && body.items[0].content.content.form === 'thing' ? body.items[0].content.content.thing : null

      assert.deepEqual([thing?.name, thing?.kind, thing?.aspects?.map((aspect) => [aspect.run.name, aspect.reads, aspect.refs, aspect.fields.length])], [
        '本2', '本', [['貸し出し', { toward: 'anew', input: { book: 's1-b2' }, page: {}, bound: true }, { book: 's1-b2' }, 0]],
      ])
    })
  })

  describe('通常: 先頭の手前に届いた項目', () => {
    test('もう出した数を渡さない組み立てでは、届いた項目は、すぐ一覧に入る。渡す組み立てでは、溜めた数と、「届いた N 件を出す」口になり、一覧には入らない', async () => {
      const world = worldOf()
      const session = library(world).connect(person)
      session.subscribe(() => {})
      await session.load('books', { shelf: 's1' })
      world.tells[0]({ before: [{ id: 's1-b9', title: '本9' }] })

      const immediate = booksIn(session, { inputs: S1 })
      const holding = booksIn(session, { inputs: S1, shown: new Map([['books', 0]]) })
      const keysOf = (/** @type {StateRequirement} */ requirement) => (requirement.body.type === 'list' ? requirement.body.items.map((entry) => entry.key) : [])

      assert.deepEqual([immediate.reading.held, keysOf(immediate)], [null, ['s1-b9', 's1-b2', 's1-b1']])
      assert.deepEqual([holding.reading.held?.count, holding.reading.held?.form.run.name, holding.reading.held?.form.reads?.toward, keysOf(holding)], [1, '届いた 1 件を出す', 'held', ['s1-b2', 's1-b1']])
    })
  })

  describe('特殊: 空のときの文', () => {
    test('読めて 0 件のときだけ、値の要件が、空のときの文を持つ。読む前は、持たない', async () => {
      const session = library(worldOf()).connect(person)
      const before = booksIn(session, { inputs: S1 }).body
      await session.load('books', { shelf: 's1' }, { after: 's1-b1' })

      // 覚えていない所から読んだ、空のページ（覚えは、空の並びになる）
      const after = booksIn(session, { inputs: S1 }).body

      assert.deepEqual([before.type === 'value' && 'empty' in before, after.type === 'value' && after.empty], [false, '本はありません'])
    })
  })

  describe('異常: 断り', () => {
    test('初めから読んで断られると、状態の中身が、失敗の要件になり、作者の断りの種類と、出どころと、待つ秒数を持つ。部品に渡す言葉（originLines）は、出どころと、待つ秒数を、1行ずつにする', async () => {
      const world = { ...worldOf(), fail: true }
      const session = library(world).connect(person)
      await session.load('books', { shelf: 's1' })

      const { reading, body } = booksIn(session, { inputs: S1 })

      assert.equal(reading.phase, 'refused')
      assert.deepEqual(body.type === 'failure' && [body.of, body.message, body.refusal], ['read', '混んでいます', { code: 'rate_limited', origin: { code: 'BUSY', id: 'b-1' }, retryAfter: 30 }])
      assert.deepEqual(body.type === 'failure' && body.refusal !== undefined && originLines(body.refusal), ['出どころ: BUSY（id b-1）', '待つ秒数: 30'])
      assert.deepEqual([originLines({ code: 'unavailable', origin: { code: 'X', id: null }, retryAfter: null }), originLines({ code: 'unavailable', origin: null, retryAfter: null })], [['出どころ: X'], []])
    })
  })
})
