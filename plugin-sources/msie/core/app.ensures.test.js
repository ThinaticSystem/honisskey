/**
 * 済むと成り立つこと（operation の ensures）の仕様。試し書き: 語の一式・段 2。
 * 操作に、指したものについて、済んだあとに成り立つ事実を書くと、コアは、最後の結果が出たあと、このセッションの覚え（そのものの、別の形を読む状態の覚え）を書き換える。
 * 追補: もう成り立っているときは already_done で断る（追 1）。読んだ値に入っている別の形を、覚えに入れる（追 2）。ensures で決まった形は、読み直さない（追 3）。
 * 導くもの: 同じ事実についての、排他な操作の組（exclusiveSetsOf）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { after, app, derived, exclusiveSetsOf, operation, present, refusalKind, refuse, state } from './index.js'
import { choice, entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }
const beta = { kind: /** @type {const} */ ('person'), client: null, identity: 'beta' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @returns {Promise<import('./app.js').Element>} */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** 待っている Promise と、then の続きを、進める */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0) })

/** @param {import('./app.js').Element} element */
const errorOf = (element) => ('error' in element ? element.error : null)

/**
 * 図書室の、外の世界。読むたびに、calls に記録する。
 * @typedef {object} World
 * @property {string[]} calls 読む関数と、操作の run が、呼ばれた記録
 * @property {Map<string, 'free' | 'held' | 'lent'>} status 本の id から、貸し出しの様子へ
 * @property {Set<string>} slow 取り置きが、すぐ貸し出しになる本（行き先を、外が決める）
 */

/** @returns {World} */
const worldOf = () => ({ calls: [], status: new Map([['b1', 'free'], ['b2', 'lent'], ['b3', 'held'], ['b4', 'free']]), slow: new Set(['b4']) })

const TITLES = ['本1', '本2', '本3', '本4']

/**
 * 図書室。本の一覧（同期に読む）、棚の一覧（外から読む。項目が、貸し出しの様子を含む）、本の貸し出しの様子（本ごとに、あとから読む。真偽）、
 * 本の取り置きの様子（本ごとに、あとから読む。3つの値と、期限）。
 * @param {World} world
 * @param {{ ensured?: boolean, inline?: boolean }} [options] ensured が偽なら、借りる・返すに、ensures を書かない。inline が真なら、本の一覧の本が、貸し出しの様子を持つ
 */
const libraryOf = (world, { ensured = true, inline = false } = {}) => app('library', () => {
  const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }))
  const lending = entity(book, fields({ id: id('本ID'), lent: z.boolean().meta({ title: '貸し出し中' }) }))
  const lentBook = entity(book, fields({ id: id('本ID'), title: z.string().meta({ title: '題' }), lent: z.boolean().meta({ title: '貸し出し中' }) }))
  const hold = entity(book, fields({
    id: id('本ID'),
    status: choice('様子', { free: '空き', held: '取り置き', lent: '貸し出し中' }),
    due: z.string().nullable().meta({ title: '期限' }),
  }))
  /** @param {string} bookId */
  const lentNow = (bookId) => world.status.get(bookId) === 'lent'

  const books = state('books', z.array(inline ? lentBook : book), {
    read: () => TITLES.map((title, index) => ({ id: `b${index + 1}`, title, ...(inline ? { lent: lentNow(`b${index + 1}`) } : {}) })),
  })
  const shelf = state('shelf', z.array(lentBook), {
    pages: [after],
    read: async (_input, page) => {
      world.calls.push('shelf')
      return page.after === null ? TITLES.map((title, index) => ({ id: `b${index + 1}`, title, lent: lentNow(`b${index + 1}`) })) : []
    },
  })
  const lendingState = state('lending', lending, {
    input: fields({ book: ref(book, '本') }),
    read: async ({ book: pointed }) => {
      world.calls.push(`lending ${pointed.id}`)
      return { id: pointed.id, lent: lentNow(pointed.id) }
    },
  })
  const holdState = state('hold', hold, {
    input: fields({ book: ref(book, '本') }),
    read: async ({ book: pointed }) => {
      world.calls.push(`hold ${pointed.id}`)
      const status = world.status.get(pointed.id) ?? 'free'
      return { id: pointed.id, status, due: status === 'free' ? null : '明日' }
    },
  })

  /** @param {boolean} lent 指せる本の条件 */
  const pointing = (lent) => fields({ book: ref(lending, '本', z.object({ lent: z.literal(lent) })) })
  const borrow = operation('borrow', {
    input: pointing(false),
    changes: [lendingState, shelf],
    ...(ensured ? { ensures: { book: z.object({ lent: z.literal(true) }) } } : {}),
    run: (input) => {
      const pointed = /** @type {{ id: string }} */ (input.book)
      world.calls.push(`borrow ${pointed.id}`)
      if (world.status.get(pointed.id) === 'lent') throw refuse(refusalKind.alreadyDone, { message: '外で、もう借りられています' })
      world.status.set(pointed.id, 'lent')
    },
  })
  const giveBack = operation('giveBack', {
    input: pointing(true),
    changes: [lendingState, shelf],
    ...(ensured ? { ensures: { book: z.object({ lent: z.literal(false) }) } } : {}),
    run: (input) => { world.status.set(/** @type {{ id: string }} */ (input.book).id, 'free') },
  })
  // 行き先を、外が決める（取り置きか、すぐ貸し出しか）。済むと、様子は、どちらか。期限は、分からない
  const reserve = operation('reserve', {
    input: fields({ book: ref(hold, '本', z.object({ status: z.literal('free') })) }),
    changes: [],
    ensures: { book: z.object({ status: z.enum(['held', 'lent']) }) },
    run: (input) => {
      const pointed = /** @type {{ id: string }} */ (input.book)
      world.status.set(pointed.id, world.slow.has(pointed.id) ? 'lent' : 'held')
    },
  })
  // 一部だけが決まる。様子は「空き」に決まるが、期限は、書いていない
  const release = operation('release', {
    input: fields({ book: ref(hold, '本', z.object({ status: z.literal('held') })) }),
    changes: [],
    ensures: { book: z.object({ status: z.literal('free') }) },
    run: (input) => { world.status.set(/** @type {{ id: string }} */ (input.book).id, 'free') },
  })
  // 入力による。渡した様子に、なる
  const mark = operation('mark', {
    input: fields({ book: ref(hold, '本'), to: choice('様子', { free: '空き', held: '取り置き', lent: '貸し出し中' }) }),
    changes: [],
    ensures: { book: ({ to }) => z.object({ status: z.literal(to), due: z.null() }) },
    run: (input) => { world.status.set(/** @type {{ id: string }} */ (input.book).id, /** @type {'free' | 'held' | 'lent'} */ (input.to)) },
  })

  present(books, { name: '本' })
  present(shelf, { name: '棚' })
  present(lendingState, { name: '貸し出しの様子' })
  present(holdState, { name: '取り置きの様子' })
  present(borrow, { name: '借りる' })
  present(giveBack, { name: '返す' })
  present(reserve, { name: '取り置く' })
  present(release, { name: '取り置きをやめる' })
  present(mark, { name: '様子を書く' })
})(undefined)

/** @param {import('./app.js').Session} session @param {string} name @returns {import('./app.js').OperationView} */
function operationView(session, name) {
  const view = session.describe().find((candidate) => candidate.name === name)
  assert.ok(view?.type === 'operation')
  return view
}

describe('済むと成り立つこと（ensures）', () => {
  describe('基本', () => {
    test('ensures に書いた値は、最後の結果が出たあと、このセッションの覚えに書かれる。次の確かめは、読みに行かない', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)

      const borrowed = await finish(session, 'borrow', { book: 'b1' })
      const after1 = { giveBack: session.can('giveBack', { book: 'b1' }), unknown: session.undetermined('giveBack', { book: 'b1' }), loaded: session.loaded('lending', { book: 'b1' }) }
      const returned = await finish(session, 'giveBack', { book: 'b1' })

      assert.deepEqual([borrowed, returned], [{ last: true, value: null }, { last: true, value: null }])
      assert.deepEqual([after1.giveBack, after1.unknown], [true, []])
      assert.deepEqual([after1.loaded.phase, after1.loaded.stale, after1.loaded.value], ['loaded', false, { id: 'b1', lent: true }])
      // 読んだのは、借りる前の1回だけ。返す前には、読んでいない
      assert.deepEqual(world.calls, ['lending b1', 'borrow b1'])
    })

    test('表現（describe）の操作は、ensures に、入力の項目ごとの、形を狭めた JSON Schema を持つ。関数で書いた項目は「入力による」', () => {
      const session = libraryOf(worldOf()).connect(alpha)

      assert.deepEqual(operationView(session, 'borrow').ensures, { book: { condition: { type: 'object', properties: { lent: { type: 'boolean', const: true } }, required: ['lent'] } } })
      assert.deepEqual(operationView(session, 'mark').ensures, { book: { byInput: true } })
    })

    test('ensures を書いていない操作の表現は、ensures の鍵を持たない', () => {
      const session = libraryOf(worldOf(), { ensured: false }).connect(alpha)

      assert.equal(Object.hasOwn(operationView(session, 'borrow'), 'ensures'), false)
    })
  })

  describe('通常: もう成り立っているとき（追 1）', () => {
    test('指したものが、条件に合わず、合わなかった項目が、ensures の値を、もう満たしていれば、already_done で断る。文言は、済んでいることを言う', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)

      const again = await finish(session, 'borrow', { book: 'b2' })

      assert.deepEqual(again, { last: true, error: { code: 'already_done', message: '指したものは、もう「貸し出し中 が true」です' } })
      assert.deepEqual(world.calls, ['lending b2'], 'run は、呼ばれない')
    })

    test('実行せずに聞く断り（refusal）も、同じ種類と文言。can は偽', async () => {
      const session = libraryOf(worldOf()).connect(alpha)
      await session.load('lending', { book: 'b2' })

      assert.deepEqual(session.refusal('borrow', { book: 'b2' }), { code: 'already_done', message: '指したものは、もう「貸し出し中 が true」です' })
      assert.equal(session.can('borrow', { book: 'b2' }), false)
    })

    test('ensures を書いていない操作は、前と同じ（条件に合わない、で断る）', async () => {
      const session = libraryOf(worldOf(), { ensured: false }).connect(alpha)

      const again = await finish(session, 'borrow', { book: 'b2' })

      assert.equal(errorOf(again)?.code, 'unavailable')
      assert.equal(errorOf(again)?.message, '指したものは、条件「貸し出し中 が false」に合いません')
    })

    test('合わなかった項目が、ensures の値も満たしていなければ、前と同じ（条件に合わない）', async () => {
      const session = libraryOf(worldOf()).connect(alpha)

      // 取り置きをやめる（条件: 様子 が 取り置き。済むと: 空き）を、貸し出し中の本に呼ぶ
      const refused = await finish(session, 'release', { book: 'b2' })

      assert.equal(errorOf(refused)?.code, 'unavailable')
      assert.equal(errorOf(refused)?.message, '指したものは、条件「様子 が 取り置き」に合いません')
    })
  })

  describe('通常: 読んだ値に入っている、別の形（追 2）', () => {
    test('外から読む一覧の項目が、別の形の項目を持っていれば、一覧を読んだだけで、その形の覚えに入る（操作の前に、読みに行かない）', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)

      await session.load('shelf')
      const known = [session.loaded('lending', { book: 'b2' }).value, session.undetermined('borrow', { book: 'b1' }), session.can('borrow', { book: 'b2' })]
      await finish(session, 'borrow', { book: 'b1' })

      assert.deepEqual(known, [{ id: 'b2', lent: true }, [], false])
      assert.deepEqual(world.calls, ['shelf', 'borrow b1'], '貸し出しの様子は、読んでいない')
    })

    test('別の形の項目が、1つでも欠けていれば、覚えに入れない（まだ分からないまま）', async () => {
      const session = libraryOf(worldOf()).connect(alpha)

      await session.load('shelf')

      // 棚の本は、貸し出し中かを持つが、取り置きの様子（様子と期限）は持たない
      assert.equal(session.loaded('hold', { book: 'b1' }).phase, 'idle')
      assert.deepEqual(session.undetermined('reserve', { book: 'b1' }), [{ state: 'hold', input: { book: 'b1' } }])
    })

    test('一覧を読むと、前に ensures で書いた覚えも、読んだ値に置き換わる（読んだ値のほうが新しい）', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)
      await finish(session, 'borrow', { book: 'b1' })
      // 外で、返された
      world.status.set('b1', 'free')

      await session.load('shelf')

      assert.deepEqual(session.loaded('lending', { book: 'b1' }).value, { id: 'b1', lent: false })
    })
  })

  describe('通常: 読み直さない（追 3）', () => {
    // 試し書き（語の一式・段 4a の 減 2）で、期待を変えた。前は「changes に書いた、ほかの状態は、読み直す」（コアが、棚を読み直した）
    test('見ているセッションでも、操作のあと、ensures で値が決まった形は、古くならない（新しい値として覚える）。changes に書いた、ほかの状態は、古くなった印が付くだけ（コアは、読み直さない）', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('shelf')
      world.calls.length = 0

      await finish(session, 'borrow', { book: 'b1' })
      await settle()

      // 貸し出しの様子（lending）は、changes に書いてあるが、古くならない。棚（shelf）は、古くなる
      assert.deepEqual(world.calls, ['borrow b1'])
      assert.deepEqual([session.loaded('lending', { book: 'b1' }).value, session.loaded('lending', { book: 'b1' }).stale], [{ id: 'b1', lent: true }, false])
      assert.equal(session.loaded('shelf').stale, true)
    })

    // 試し書き（語の一式・段 4a の 減 2）で、期待を変えた。前は「見ているセッションは、指したものの別の形を、読み直す」
    test('ensures を書いていない操作は、指したものの別の形の覚えを、古くする（見ているセッションでも、コアは、読み直さない）', async () => {
      const world = worldOf()
      const session = libraryOf(world, { ensured: false }).connect(alpha)
      session.subscribe(() => {})
      await session.load('lending', { book: 'b1' })
      world.calls.length = 0

      await finish(session, 'borrow', { book: 'b1' })
      await settle()

      assert.deepEqual(world.calls, ['borrow b1'])
      assert.equal(session.loaded('lending', { book: 'b1' }).stale, true)
    })
  })

  describe('通常: 値が、いくつかのどれかにしか決まらないとき', () => {
    test('済んだあと、その項目は「まだ分からない」に戻る（覚えは、古くなる）。次に呼ぶと、コアが、読んでから確かめる', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)
      await session.load('hold', { book: 'b1' })

      await finish(session, 'reserve', { book: 'b1' })
      const afterwards = { stale: session.loaded('hold', { book: 'b1' }).stale, unknown: session.undetermined('release', { book: 'b1' }), can: session.can('release', { book: 'b1' }) }
      world.calls.length = 0
      const released = await finish(session, 'release', { book: 'b1' })

      assert.deepEqual(afterwards, { stale: true, unknown: [{ state: 'hold', input: { book: 'b1' } }], can: true })
      assert.deepEqual(released, { last: true, value: null })
      assert.deepEqual(world.calls, ['hold b1'])
    })

    // 試し書き（語の一式・段 4a の 減 2）で、期待を変えた。前は「見ているセッションは、その形を、読み直す」（コアが、読み直して、行き先が、覚えに入った）
    test('見ているセッションでも、コアは、その形を、読み直さない（古くなった印が付く）。行き先は、読めば分かる', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('hold', { book: 'b4' })
      world.calls.length = 0

      await finish(session, 'reserve', { book: 'b4' })
      await settle()
      const afterwards = { calls: [...world.calls], stale: session.loaded('hold', { book: 'b4' }).stale }
      await session.load('hold', { book: 'b4' })

      assert.deepEqual(afterwards, { calls: [], stale: true })
      // b4 は、取り置きが、すぐ貸し出しになる本
      assert.deepEqual(session.loaded('hold', { book: 'b4' }).value, { id: 'b4', status: 'lent', due: '明日' })
    })
  })

  describe('通常: 形の一部だけが決まるとき', () => {
    test('覚えている値の、決まった項目だけを書き換える。changes に書いていない形は、古くならない', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)
      await session.load('hold', { book: 'b3' })

      await finish(session, 'release', { book: 'b3' })
      const now = session.loaded('hold', { book: 'b3' })

      assert.deepEqual([now.value, now.stale], [{ id: 'b3', status: 'free', due: '明日' }, false])
      assert.deepEqual(world.calls, ['hold b3'])
    })

    test('まだ読んでいない形は、一部だけが決まっても、覚えを作らない（まだ分からないまま）', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)

      // 取り置きをやめる前に、コアが読む。その覚えを忘れてから、もう1度、状態を見る
      await finish(session, 'release', { book: 'b3' })
      session.release('hold', { book: 'b3' })

      assert.equal(session.loaded('hold', { book: 'b3' }).phase, 'idle')
    })
  })

  describe('通常: 入力による（関数の形）', () => {
    test('関数は、検証と解決を済ませた入力を受け取り、形を狭めたスキーマを返す。返した値が、覚えに書かれる', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)

      await finish(session, 'mark', { book: 'b1', to: 'held' })

      // 様子と期限が、どちらも決まるので、読まずに、覚えができる
      assert.deepEqual(session.loaded('hold', { book: 'b1' }).value, { id: 'b1', status: 'held', due: null })
      assert.deepEqual(world.calls, [])
    })
  })

  describe('通常: 同じ事実についての、排他な操作の組', () => {
    test('同じものの、同じ項目に、重ならない条件を書き、ensures を書いた操作は、組になる', () => {
      const session = libraryOf(worldOf()).connect(alpha)

      const sets = exclusiveSetsOf(session.describe())

      assert.deepEqual(sets, [
        { entity: 'book', key: 'lent', members: [{ operation: 'borrow', field: 'book' }, { operation: 'giveBack', field: 'book' }] },
        { entity: 'book', key: 'status', members: [{ operation: 'reserve', field: 'book' }, { operation: 'release', field: 'book' }] },
      ])
    })

    test('ensures を書いていない操作は、条件が重ならなくても、組にしない（語を足していない宣言は、前と同じ）', () => {
      const session = libraryOf(worldOf(), { ensured: false }).connect(alpha)

      assert.deepEqual(exclusiveSetsOf(session.describe()).filter((set) => set.key === 'lent'), [])
    })

    test('値が無い（null）と、値があるも、重ならない。重なる条件が1つでもあれば、組にしない', () => {
      /** @param {boolean} overlapping 3つ目の操作が、1つ目と重なる条件を持つか */
      const desk = (overlapping) => app('desk', () => {
        const memo = entity('memo', fields({ id: id('メモID'), mark: z.string().nullable().meta({ title: '印' }) }))
        const memos = state('memos', z.array(memo), { read: () => [{ id: 'm1', mark: null }] })
        const put = operation('put', {
          input: fields({ memo: ref(memo, 'メモ', z.object({ mark: z.null() })), mark: z.string() }),
          changes: [memos],
          ensures: { memo: ({ mark }) => z.object({ mark: z.literal(mark) }) },
          run: () => {},
        })
        const clear = operation('clear', {
          input: fields({ memo: ref(memo, 'メモ', z.object({ mark: z.string() })) }), changes: [memos], ensures: { memo: z.object({ mark: z.null() }) }, run: () => {},
        })
        present(memos, { name: 'メモ' })
        present(put, { name: '印を付ける' })
        present(clear, { name: '印を消す' })
        if (!overlapping) return
        const star = operation('star', {
          input: fields({ memo: ref(memo, 'メモ', z.object({ mark: z.null() })) }), changes: [memos], ensures: { memo: z.object({ mark: z.literal('★') }) }, run: () => {},
        })
        present(star, { name: '星を付ける' })
      })(undefined).connect(alpha)

      assert.deepEqual(exclusiveSetsOf(desk(false).describe()), [{ entity: 'memo', key: 'mark', members: [{ operation: 'put', field: 'memo' }, { operation: 'clear', field: 'memo' }] }])
      assert.deepEqual(exclusiveSetsOf(desk(true).describe()), [])
    })
  })

  describe('特殊', () => {
    test('手元のものに入っている、別の形の項目は、その形を変えると宣言した操作が済むと、信じなくなる（覚えのほうが、新しい）', async () => {
      const world = worldOf()
      const session = libraryOf(world, { inline: true }).connect(alpha)

      const before = [session.can('borrow', { book: 'b1' }), session.undetermined('borrow', { book: 'b1' })]
      await finish(session, 'borrow', { book: 'b1' })
      const afterwards = [session.can('borrow', { book: 'b1' }), session.can('giveBack', { book: 'b1' })]

      // はじめは、本の一覧の本が持つ値で、読まずに決まる。借りたあとは、ensures で書いた覚えが、手元の値より先
      assert.deepEqual(before, [true, []])
      assert.deepEqual(afterwards, [false, true])
      assert.deepEqual(world.calls, ['borrow b1'])
    })

    test('途中の要素では、書かない。最後の結果が出てから、書く', async () => {
      /** @type {unknown[]} */
      const seen = []
      /** @type {{ current: import('./app.js').Session | null }} */
      const holder = { current: null }
      const look = () => holder.current?.loaded('done', { task: 't1' }).value
      const session = app('steps', () => {
        const job = entity('task', fields({ id: id('ID') }))
        const done = entity(job, fields({ id: id('ID'), done: z.boolean().meta({ title: '済み' }) }))
        const tasks = state('tasks', z.array(job), { read: () => [{ id: 't1' }] })
        const doneState = state('done', done, { input: fields({ task: ref(job, '仕事') }), read: async ({ task }) => ({ id: task.id, done: false }) })
        const finishTask = operation('finishTask', {
          input: fields({ task: ref(done, '仕事', z.object({ done: z.literal(false) })) }),
          changes: [],
          ensures: { task: z.object({ done: z.literal(true) }) },
          yields: z.int(),
          run: function* () {
            yield 1
            // 途中の要素が出たあと、最後の結果を返す前
            seen.push(look())
            return 2
          },
        })
        present(tasks, { name: '仕事' })
        present(doneState, { name: '済みか' })
        present(finishTask, { name: '済ませる' })
      })(undefined).connect(alpha)
      holder.current = session

      await finish(session, 'finishTask', { task: 't1' })
      seen.push(look())

      assert.deepEqual(seen, [{ id: 't1', done: false }, { id: 't1', done: true }])
    })

    // 試し書き（語の一式・段 4a の 減 1）で「覚えは、古くなる」→「古くならない」に変え、その直し（REFUSAL-FRESHNESS.md）で、もう1度、変えた。
    // 状態のせいの断り（ここは already_done）は、指した本の分だけを、古くする。値は、前のまま残り、次に条件が掛かれば、読んでから確かめる
    test('run が断ったら、書かない（値は、前のまま残り、指したものの覚えには、古くなった印が付く）', async () => {
      const world = worldOf()
      const session = libraryOf(world).connect(alpha)
      await session.load('lending', { book: 'b1' })
      // 確かめたあとに、外で借りられた
      world.status.set('b1', 'lent')

      const refused = await finish(session, 'borrow', { book: 'b1' })

      assert.equal(errorOf(refused)?.code, 'already_done')
      assert.equal(errorOf(refused)?.message, '外で、もう借りられています')
      assert.deepEqual([session.loaded('lending', { book: 'b1' }).value, session.loaded('lending', { book: 'b1' }).stale], [{ id: 'b1', lent: false }, true])
    })

    test('書き換わるのは、操作を呼んだセッションの覚えだけ。ほかのセッションの覚えは、changes の宣言のとおり、古くなる', async () => {
      const world = worldOf()
      const definition = libraryOf(world)
      const [mine, others] = [definition.connect(alpha), definition.connect(beta)]
      await others.load('lending', { book: 'b1' })

      await finish(mine, 'borrow', { book: 'b1' })

      assert.deepEqual([mine.loaded('lending', { book: 'b1' }).value, mine.loaded('lending', { book: 'b1' }).stale], [{ id: 'b1', lent: true }, false])
      assert.deepEqual([others.loaded('lending', { book: 'b1' }).value, others.loaded('lending', { book: 'b1' }).stale], [{ id: 'b1', lent: false }, true])
    })

    test('アプリ内部からの呼び出し（handle.invoke）でも、もう成り立っていれば、already_done で断る', async () => {
      /** @type {import('./app.js').OperationHandle | null} */
      let handle = null
      app('inner', () => {
        const lamp = entity('lamp', fields({ id: id('ID'), on: z.boolean().meta({ title: '点いている' }) }))
        const lamps = state('lamps', z.array(lamp), { read: () => [{ id: 'l1', on: true }] })
        handle = operation('turnOn', {
          input: fields({ lamp: ref(lamp, '明かり', z.object({ on: z.literal(false) })) }), changes: [lamps], ensures: { lamp: z.object({ on: z.literal(true) }) }, run: () => {},
        })
      })(undefined)

      const refused = await /** @type {import('./app.js').OperationHandle} */ (/** @type {unknown} */ (handle)).invoke({ lamp: 'l1' })

      assert.deepEqual(refused, { last: true, error: { code: 'already_done', message: '指したものは、もう「点いている が true」です' } })
    })
  })

  describe('異常', () => {
    /**
     * 明かりの定義を、ensures だけ替えて組み立てる。
     * @param {unknown} ensures
     * @param {unknown} [input] 入力のスキーマ（省くと、明かりを指す入力1つ）
     */
    const lampWith = (ensures, input) => app('lamps', () => {
      const lamp = entity('lamp', fields({ id: id('ID'), on: z.boolean().meta({ title: '点いている' }) }))
      const lamps = state('lamps', z.array(lamp), { read: () => [{ id: 'l1', on: false }] })
      const turnOn = operation('turnOn', {
        input: /** @type {never} */ (input ?? fields({ lamp: ref(lamp, '明かり'), note: z.string().optional() })),
        changes: [lamps],
        ensures: /** @type {never} */ (ensures),
        run: () => {},
      })
      present(lamps, { name: '明かり' })
      present(turnOn, { name: '点ける' })
    })(undefined)

    test('ensures が、項目名からの対応でなければ、組み立てのときの例外', () => {
      assert.throws(() => lampWith(z.object({ on: z.literal(true) })), /operation turnOn の ensures は、\{ ものを指す入力の名前: 形を狭めたスキーマ（か、入力を受けて、それを返す関数） \} で書きます/)
      assert.throws(() => lampWith({}), /operation turnOn の ensures は、/)
    })

    test('ものを指す入力でない項目を書くと、組み立てのときの例外（ものを指す入力の名前を言う）', () => {
      assert.throws(() => lampWith({ note: z.object({ on: z.literal(true) }) }), /operation turnOn の ensures の note は、ものを指す入力ではありません（ものを指す入力: lamp）/)
      assert.throws(() => lampWith({ nowhere: z.object({ on: z.literal(true) }) }), /operation turnOn の ensures の nowhere は、ものを指す入力ではありません/)
    })

    test('ものの形に無い項目を書くと、組み立てのときの例外（ある項目を言う）', () => {
      assert.throws(() => lampWith({ lamp: z.object({ bright: z.literal(true) }) }), /operation turnOn の ensures の lamp に書いた項目 bright は、もの lamp の形にありません（ある項目: id、on）/)
    })

    test('derived・どれにも合わない形（never）・スキーマでない値は、組み立てのときの例外', () => {
      assert.throws(() => app('broken', () => {
        const flag = state('flag', z.boolean(), { read: () => true })
        operation('act', { changes: [], ensures: /** @type {never} */ ({ lamp: derived([flag], () => z.object({})) }), run: () => {} })
      })(undefined), /operation act の ensures の lamp は、derived では書けません/)
      assert.throws(() => lampWith({ lamp: z.never() }), /operation turnOn の ensures の lamp に、どれにも合わない形（never）は書けません/)
      assert.throws(() => lampWith({ lamp: 5 }), /operation turnOn の ensures の lamp は、形を狭めたスキーマか、入力を受けて、それを返す関数です/)
    })

    test('関数が失敗したか、形を狭めたスキーマでないものを返したら、実行せずに、failed で断る', async () => {
      const calls = []
      /** @param {() => unknown} returned */
      const sessionOf = (returned) => app('lamps', () => {
        const lamp = entity('lamp', fields({ id: id('ID'), on: z.boolean().meta({ title: '点いている' }) }))
        const lamps = state('lamps', z.array(lamp), { read: () => [{ id: 'l1', on: false }] })
        present(lamps, { name: '明かり' })
        present(operation('turnOn', {
          input: fields({ lamp: ref(lamp, '明かり') }), changes: [lamps], ensures: /** @type {never} */ ({ lamp: returned }), run: () => { calls.push('run') },
        }), { name: '点ける' })
      })(undefined).connect(alpha)

      const thrown = await finish(sessionOf(() => { throw new Error('決められません') }), 'turnOn', { lamp: 'l1' })
      const wrong = await finish(sessionOf(() => 5), 'turnOn', { lamp: 'l1' })
      const unknownField = await finish(sessionOf(() => z.object({ bright: z.literal(true) })), 'turnOn', { lamp: 'l1' })

      assert.deepEqual(errorOf(thrown), { code: 'failed', message: '決められません' })
      assert.equal(errorOf(wrong)?.code, 'failed')
      assert.match(errorOf(unknownField)?.message ?? '', /ensures の lamp に書いた項目 bright は、もの lamp の形にありません/)
      assert.deepEqual(calls, [])
    })
  })
})
