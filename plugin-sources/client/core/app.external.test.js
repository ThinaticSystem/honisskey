/**
 * 外から読む状態（state の選択肢 input・pages・watch・when と、async の read）と、セッションの読む口（load・loaded・release・undetermined）の仕様。
 * 読んだ値の覚えは、セッションごと。続きのある一覧は、読んだページをつなぐ。外から届く変化は、見ているセッションがあるあいだだけ受ける。
 * 同じものの別の形を読む状態は、操作の条件が、手元のものに無い項目についてのものなら、実行の前に、コアが読む。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { after, app, before, caller, derived, operation, present, refusalKind, refuse, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }
const nobody = { kind: /** @type {const} */ ('person'), client: null, identity: null }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @returns {Promise<import('./app.js').Element>} */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** 待っている Promise と、then の続きを、進める */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0) })

/** @returns {{ promise: Promise<unknown>, resolve: (value: unknown) => void }} 外から解決できる Promise */
function deferred() {
  /** @type {(value: unknown) => void} */
  let resolve = () => {}
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

/** @param {number} from @param {number} to @returns {{ id: string, title: string }[]} 新しい順（番号の大きい順）の本 */
const booksBetween = (from, to) => Array.from({ length: from - to + 1 }, (_, index) => ({ id: `b${String(from - index).padStart(2, '0')}`, title: `本${from - index}` }))

/**
 * 図書室。本の一覧（棚ごと。続きは、古いほうと、新しいほう）、本の貸し出しの様子（本ごと。あとから読む）、開館の知らせ（引数なし）。
 * 外の世界は、world が持つ（読むたびに、calls に記録する）。
 * @typedef {object} World
 * @property {string[]} calls 読む関数と、流れを受ける口が、呼ばれた記録
 * @property {Record<string, { id: string, title: string }[]>} shelves 棚ごとの本。新しい順
 * @property {Set<string>} lent 貸し出し中の本の id
 * @property {boolean} open 開館しているか
 * @property {Map<string, (change?: unknown) => void>} tells 流れを受けている棚から、tell へ
 * @property {((kind: string) => Promise<unknown> | null) | null} hold 読む関数を、待たせる（null を返せば、待たせない）
 */

/** @returns {World} */
const worldOf = () => ({ calls: [], shelves: { a: booksBetween(25, 1), b: [] }, lent: new Set(['b03', 'b12']), open: true, tells: new Map(), hold: null })

const library = app('library', (/** @type {World} */ world) => {
  const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }))
  const bookState = entity(book, fields({ id: id('本ID'), lent: z.boolean().meta({ title: '貸し出し中' }) }))
  const signedIn = derived([caller], ([who]) => who.identity !== null)
  let closedByOperation = false
  const closed = state('closed', z.boolean(), { read: () => closedByOperation })

  const books = state('books', z.array(book), {
    input: fields({ shelf: z.string().default('a').meta({ title: '棚' }) }),
    pages: [before, after],
    read: async ({ shelf }, page) => {
      world.calls.push(`books ${shelf} ${JSON.stringify(page)}`)
      await world.hold?.('books')
      const all = world.shelves[shelf]
      if (all === undefined) throw refuse(refusalKind.invalidInput, { message: 'その棚はありません', issues: [{ path: ['shelf'], message: '棚の名前が違います' }] })
      if (page.after !== null) return all.slice(all.findIndex((one) => one.id === page.after) + 1).slice(0, 10)
      if (page.before !== null) return all.slice(0, all.findIndex((one) => one.id === page.before)).slice(-10)
      // 初めのページは、並びの途中（前にも後ろにも、続きがある）。短い棚は、全部
      return all.length > 15 ? all.slice(5, 15) : all
    },
    watch: ({ shelf }, tell) => {
      world.calls.push(`watch ${shelf}`)
      world.tells.set(shelf, tell)
      return () => {
        world.calls.push(`unwatch ${shelf}`)
        world.tells.delete(shelf)
      }
    },
  })
  const lending = state('lending', bookState, {
    when: signedIn,
    input: fields({ book: ref(book, '本') }),
    read: async ({ book: pointed }) => {
      world.calls.push(`lending ${pointed.id} ${pointed.title}`)
      await world.hold?.('lending')
      return { id: pointed.id, lent: world.lent.has(pointed.id) }
    },
  })
  const notice = state('notice', z.string(), {
    when: derived([closed], ([isClosed]) => isClosed === false),
    read: async () => {
      world.calls.push('notice')
      await world.hold?.('notice')
      if (!world.open) throw refuse(refusalKind.rateLimited, { message: '混んでいます', code: 'BUSY', id: 'busy-1', retryAfter: 30 })
      return '開館しています'
    },
    watch: (_input, tell) => {
      world.calls.push('watch notice')
      world.tells.set('notice', tell)
      return () => { world.calls.push('unwatch notice') }
    },
  })
  const borrow = operation('borrow', {
    input: fields({ book: ref(bookState, '本', z.object({ lent: z.literal(false) })) }),
    changes: [lending],
    run: (input) => { world.lent.add(/** @type {{ id: string }} */ (input.book).id) },
  })
  const giveBack = operation('giveBack', {
    input: fields({ book: ref(bookState, '本', z.object({ lent: z.literal(true) })) }),
    changes: [lending],
    run: (input) => { world.lent.delete(/** @type {{ id: string }} */ (input.book).id) },
  })
  const rearrange = operation('rearrange', { changes: [books], run: () => { world.shelves.a = [{ id: 'b99', title: '本99' }, ...world.shelves.a] } })
  const close = operation('close', { changes: [closed], run: () => { closedByOperation = true } })

  present(books, { name: '本' })
  present(lending, { name: '貸し出しの様子' })
  present(notice, { name: '知らせ' })
  present(closed, { name: '閉館' })
  present(borrow, { name: '借りる' })
  present(giveBack, { name: '返す' })
  present(rearrange, { name: '並べ直す' })
  present(close, { name: '閉める' })
})

/** @param {unknown} value @returns {string[]} 一覧の値の、見分ける値 */
const idsOf = (value) => /** @type {{ id: string }[]} */ (value).map((one) => one.id)

describe('外から読む状態', () => {
  describe('基本', () => {
    test('読む口（load）で読むと、値が返り、覚えの相が「まだ読んでいない」から「読めた」になる', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)

      const first = session.loaded('notice')
      const result = await session.load('notice')
      const second = session.loaded('notice')

      assert.deepEqual([first.phase, first.value, first.refusal], ['idle', null, null])
      assert.deepEqual(result, { ok: true, value: '開館しています' })
      assert.deepEqual([second.phase, second.value, second.stale, second.error], ['loaded', '開館しています', false, null])
      assert.deepEqual(world.calls, ['notice'])
    })

    test('読んでいるあいだの相は「読んでいる途中」で、変わるたびに、通知が届く', async () => {
      const world = worldOf()
      const gate = deferred()
      world.hold = () => gate.promise
      const session = library(world).connect(alpha)
      let notified = 0
      session.subscribe(() => { notified += 1 })

      const reading = session.load('notice')
      await settle()
      const during = session.loaded('notice').phase
      const notifiedDuring = notified
      gate.resolve(null)
      await reading

      assert.equal(during, 'loading')
      assert.ok(notifiedDuring >= 1)
      assert.ok(notified > notifiedDuring)
      assert.equal(session.loaded('notice').phase, 'loaded')
    })

    test('同期の読む口（read）は、外から読む状態を、failed で断り、load を使うように言う', () => {
      const session = library(worldOf()).connect(alpha)

      assert.deepEqual(session.read('notice'), { ok: false, error: { code: 'failed', message: 'state notice は、外から読む状態です。同期には読めません（セッションの load で読みます）' } })
    })

    test('読む口（load）を、同期の read の状態に呼ぶと、read と同じ値が返る', async () => {
      const session = library(worldOf()).connect(alpha)

      assert.deepEqual(await session.load('closed'), { ok: true, value: false })
      assert.deepEqual([session.loaded('closed').phase, session.loaded('closed').value], ['loaded', false])
    })

    test('引数は、検証して、既定の値を埋めてから、read に渡る。覚えは、引数ごと', async () => {
      const world = worldOf()
      world.shelves.b = booksBetween(3, 1)
      const session = library(world).connect(alpha)

      await session.load('books')
      await session.load('books', { shelf: 'b' })

      assert.deepEqual(world.calls, ['books a {"before":null,"after":null}', 'books b {"before":null,"after":null}'])
      assert.deepEqual(idsOf(session.loaded('books', { shelf: 'a' }).value).length, 10)
      assert.deepEqual(idsOf(session.loaded('books', { shelf: 'b' }).value), ['b03', 'b02', 'b01'])
      assert.equal(session.loaded('books').phase, 'loaded', '省いた引数は、既定の値を埋めた引数と、同じ覚えを指す')
    })

    test('続きのある一覧は、読んだページと、向きごとの「続きがあるか」と、次に渡す値を返す', async () => {
      const session = library(worldOf()).connect(alpha)

      const first = await session.load('books')

      assert.equal(first.ok, true)
      assert.deepEqual(idsOf(first.ok && first.value), ['b20', 'b19', 'b18', 'b17', 'b16', 'b15', 'b14', 'b13', 'b12', 'b11'])
      assert.deepEqual([first.ok && first.more, first.ok && first.next], [{ before: true, after: true }, { before: 'b20', after: 'b11' }])
    })

    test('続きを読むと、覚えは、読んだページをつないだ並びになり、空の並びが返った向きは、終わる', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')

      const older = await session.load('books', {}, { after: 'b11' })
      const oldest = await session.load('books', {}, { after: 'b01' })
      const newer = await session.load('books', {}, { before: 'b20' })
      const newest = await session.load('books', {}, { before: 'b25' })
      const snapshot = session.loaded('books')

      assert.deepEqual(idsOf(older.ok && older.value), ['b10', 'b09', 'b08', 'b07', 'b06', 'b05', 'b04', 'b03', 'b02', 'b01'])
      assert.deepEqual([oldest.ok && oldest.value, oldest.ok && oldest.more], [[], { before: true, after: false }])
      assert.deepEqual(idsOf(newer.ok && newer.value), ['b25', 'b24', 'b23', 'b22', 'b21'])
      assert.deepEqual([newest.ok && newest.value, newest.ok && newest.more], [[], { before: false, after: false }])
      assert.deepEqual(idsOf(snapshot.value), idsOf(booksBetween(25, 1)))
      assert.deepEqual([snapshot.more, snapshot.next], [{ before: false, after: false }, { before: 'b25', after: 'b01' }])
    })

    test('表現（describe）の状態は、external に、引数の形・続きの向き・流れを受けるか・どのものの別の形か、を持つ', () => {
      const views = library(worldOf()).connect(alpha).describe()
      const view = (/** @type {string} */ name) => views.find((found) => found.name === name)
      const external = (/** @type {string} */ name) => {
        const found = view(name)
        return found?.type === 'state' ? found.external : undefined
      }

      assert.deepEqual([external('books')?.pages, external('books')?.watched, external('books')?.of], [['before', 'after'], true, null])
      assert.deepEqual(Object.keys(/** @type {{ properties: object }} */ (external('books')?.input).properties), ['shelf'])
      assert.deepEqual([external('lending')?.pages, external('lending')?.watched, external('lending')?.of], [[], false, { entity: 'book', field: 'book' }])
      assert.deepEqual(external('lending')?.refs, { book: { entity: 'book', many: false } })
      assert.deepEqual([external('notice')?.input, external('notice')?.refs], [null, {}])
      assert.equal('external' in /** @type {object} */ (view('closed')), false, '同期の read の状態は、鍵ごと持たない')
    })
  })

  describe('通常: 読める条件（when）', () => {
    test('呼び出し元に依る条件が偽なら、読まずに、not_permitted で断り、断られたことを覚える', async () => {
      const world = worldOf()
      const session = library(world).connect(nobody)
      await session.load('books')

      const result = await session.load('lending', { book: 'b20' })

      assert.deepEqual(result, { ok: false, error: { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' } })
      assert.deepEqual(world.calls.filter((call) => call.startsWith('lending')), [])
      assert.deepEqual([session.loaded('lending', { book: 'b20' }).phase, session.loaded('lending', { book: 'b20' }).error?.code], ['refused', 'not_permitted'])
    })

    test('状態に依る条件が偽なら、unavailable で断り、条件が依る状態を変える操作を、先に済ませる操作として添える。読む前でも、覚えの写しの refusal に、同じ断りが出る', async () => {
      const session = library(worldOf()).connect(alpha)
      const before_ = session.loaded('notice').refusal
      await finish(session, 'close')

      const refusal = session.loaded('notice').refusal
      const result = await session.load('notice')

      assert.equal(before_, null)
      assert.deepEqual(refusal, { code: 'unavailable', message: 'いまはこの状態を読めません', first: ['close'] })
      assert.deepEqual(result, { ok: false, error: refusal })
    })
  })

  describe('通常: ものを指す引数と、同じものの別の形', () => {
    test('ものを指す引数は、見分ける値で渡し、read には、このセッションが読んだ一覧の中の、実体が渡る', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')

      const result = await session.load('lending', { book: 'b20' })

      assert.deepEqual(result, { ok: true, value: { id: 'b20', lent: false } })
      assert.deepEqual(world.calls.at(-1), 'lending b20 本20')
    })

    test('このセッションが読んでいないものを指すと、コアが、引数なしで読める一覧を、先に読む。初めのページに無いものは、指せない（unresolved_reference）', async () => {
      // 段 3 の 追 4 で、期待を変えた（前は、読んでいないものは、どれも unresolved_reference）。細かい仕様は app.listed.test.js
      const world = worldOf()
      const session = library(world).connect(alpha)

      const inFirstPage = await session.load('lending', { book: 'b20' })
      const beyond = await session.load('lending', { book: 'b01' })

      assert.deepEqual(inFirstPage, { ok: true, value: { id: 'b20', lent: false } })
      assert.deepEqual(beyond, { ok: false, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
      assert.deepEqual(world.calls, ['books a {"before":null,"after":null}', 'lending b20 本20'])
    })

    test('操作の条件が、手元のものに無い項目についてのものなら、コアが、実行の前に、その形を読む状態を読んでから確かめる（呼び出しは1回）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')
      world.calls.length = 0

      const borrowed = await finish(session, 'borrow', { book: 'b20' })
      const refused = await finish(session, 'borrow', { book: 'b12' })

      assert.deepEqual(borrowed, { last: true, value: null })
      assert.equal('error' in refused && refused.error.code, 'unavailable')
      assert.equal('error' in refused && refused.error.message, '指したものは、条件「貸し出し中 が false」に合いません')
      assert.deepEqual(world.calls, ['lending b20 本20', 'lending b12 本12'])
      assert.equal(world.lent.has('b20'), true)
    })

    test('まだ読んでいない項目についての条件は、can が真、refusal が null で、undetermined が、読む状態と引数を答える。読んだあとは、決まる', async () => {
      const session = library(worldOf()).connect(alpha)
      await session.load('books')

      const unknown = [session.can('borrow', { book: 'b20' }), session.refusal('borrow', { book: 'b20' }), session.undetermined('borrow', { book: 'b20' })]
      await session.load('lending', { book: 'b20' })
      const known = [session.can('borrow', { book: 'b20' }), session.can('giveBack', { book: 'b20' }), session.undetermined('borrow', { book: 'b20' })]

      assert.deepEqual(unknown, [true, null, [{ state: 'lending', input: { book: 'b20' } }]])
      assert.deepEqual(known, [true, false, []])
      assert.equal(session.refusal('giveBack', { book: 'b20' })?.message, '指したものは、条件「貸し出し中 が true」に合いません')
    })

    test('別の形を読む状態が無ければ、手元のものに無い項目についての条件は、読まずに、合わない、で断る（前と同じ）。まだ分からない、にはならない', async () => {
      const calls = []
      const definition = app('shelf', () => {
        const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }))
        const bookState = entity(book, fields({ id: id('本ID'), lent: z.boolean().meta({ title: '貸し出し中' }) }))
        const books = state('books', z.array(book), { read: () => [{ id: 'b1', title: '本1' }] })
        present(books, { name: '本' })
        present(operation('borrow', {
          input: fields({ book: ref(bookState, '本', z.object({ lent: z.literal(false) })) }),
          changes: [books],
          run: () => { calls.push('borrow') },
        }), { name: '借りる' })
      })
      const session = definition(undefined).connect(alpha)

      const result = await finish(session, 'borrow', { book: 'b1' })

      // 条件の文の項目は、項目の名前のまま（その形を持つ状態が、どこにも無いので、表示名を読む先が無い）
      assert.deepEqual(['error' in result && result.error.code, 'error' in result && result.error.message, calls], ['unavailable', '指したものは、条件「lent が false」に合いません', []])
      assert.deepEqual([session.can('borrow', { book: 'b1' }), session.undetermined('borrow', { book: 'b1' })], [false, []])
    })

    test('いま指せるもの（candidates）は、まだ読んでいないものを含み、読んで合わないと分かったものを外す', async () => {
      const session = library(worldOf()).connect(alpha)
      await session.load('books', {}, { after: 'b05' })

      const unknown = session.candidates('borrow', 'book')
      await session.load('lending', { book: 'b03' })
      const known = session.candidates('borrow', 'book')

      assert.deepEqual(unknown, ['b04', 'b03', 'b02', 'b01'])
      assert.deepEqual(known, ['b04', 'b02', 'b01'])
    })

    test('外から読む状態の、ものを指す引数にも、いま指せるもの（candidates）を答える', async () => {
      const session = library(worldOf()).connect(alpha)
      await session.load('books', {}, { after: 'b03' })

      assert.deepEqual(session.candidates('lending', 'book'), ['b02', 'b01'])
    })

    test('操作が済むと、その操作が指したものの覚えだけが、古くなる（ほかのものの覚えは、そのまま）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')
      await session.load('lending', { book: 'b20' })
      await session.load('lending', { book: 'b19' })

      await finish(session, 'borrow', { book: 'b20' })

      assert.deepEqual([session.loaded('lending', { book: 'b20' }).stale, session.loaded('lending', { book: 'b19' }).stale], [true, false])
      assert.deepEqual(session.undetermined('giveBack', { book: 'b20' }), [{ state: 'lending', input: { book: 'b20' } }], '古くなった覚えは、条件を確かめるのに使わない')
    })

    test('アプリの内部からの呼び出し（handle.invoke）は、セッションを持たないが、引数なしで読める一覧を、その実行のあいだだけ読んで、中のものを指せる', async () => {
      // 段 3 の 追 4 で、期待を変えた（前は、unresolved_reference）
      const world = worldOf()
      /** @type {import('./app.js').OperationHandle | undefined} */
      let handle
      app('inner', () => {
        const thing = entity('innerThing', fields({ id: id('ID') }))
        const things = state('things', z.array(thing), { read: async () => [{ id: 'x' }] })
        handle = operation('touch', { input: fields({ thing: ref(thing, 'もの') }), changes: [], run: () => { world.calls.push('touch') } })
        present(things, { name: 'もの' })
      })(undefined)

      const element = await /** @type {import('./app.js').OperationHandle} */ (handle).invoke({ thing: 'x' })

      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, ['touch'])
    })
  })

  describe('通常: 古くなることと、読み直し', () => {
    // 試し書き（語の一式・段 4a の 減 2）で、期待を変えた。前は「見ているセッションは、読み直す」（コアが、読み直して、古くなった印が消えた）
    test('操作の changes に書かれた状態の覚えは、古くなる。通知を受けている（見ている）セッションでも、コアは、読み直さない（古くなった印が付くだけ）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      world.calls.length = 0

      await finish(session, 'rearrange')
      await settle()
      await settle()

      assert.deepEqual(world.calls, [])
      assert.deepEqual([session.loaded('books').stale, session.loaded('books').phase], [true, 'loaded'])
    })

    test('見ていないセッションの覚えは、古くなった印が付くだけで、次に読むまで、そのまま', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')
      world.calls.length = 0

      await finish(session, 'rearrange')
      await settle()

      assert.deepEqual(world.calls, [])
      assert.deepEqual([session.loaded('books').stale, session.loaded('books').phase], [true, 'loaded'])
    })

    test('読んだ値の覚えは、セッションごと（ほかのセッションが読んでも、こちらは、まだ読んでいない）', async () => {
      const definition = library(worldOf())
      const one = definition.connect(alpha)
      const other = definition.connect(alpha)

      await one.load('notice')

      assert.deepEqual([one.loaded('notice').phase, other.loaded('notice').phase], ['loaded', 'idle'])
    })
  })

  describe('通常: 外から届く変化（watch）', () => {
    test('受け始めるのは、見ているセッションが、その引数で読んだとき。見ているセッションが 0 になったら、止める関数が呼ばれる', async () => {
      const world = worldOf()
      const definition = library(world)
      const one = definition.connect(alpha)
      const other = definition.connect(alpha)

      await one.load('notice')
      const beforeSubscribe = [...world.calls]
      const leaveOne = one.subscribe(() => {})
      const leaveOther = other.subscribe(() => {})
      await other.load('notice')
      const whileWatching = world.calls.filter((call) => call.includes('watch'))
      leaveOne()
      const afterOneLeft = world.calls.filter((call) => call.includes('watch'))
      leaveOther()

      assert.deepEqual(beforeSubscribe, ['notice'])
      assert.deepEqual(whileWatching, ['watch notice'], '同じ状態と引数は、セッションが2つでも、1度だけ受け始める')
      assert.deepEqual(afterOneLeft, ['watch notice'])
      assert.deepEqual(world.calls.filter((call) => call.includes('watch')), ['watch notice', 'unwatch notice'])
    })

    test('見るのをやめると、変化が届かなくなるので、覚えに古くなった印が付く。また見始めて読み直すと、離れていた間の変化が入る', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      const leave = session.subscribe(() => {})
      await session.load('books')
      const whileWatching = session.loaded('books').stale

      leave()
      world.shelves.a = booksBetween(25, 1).filter((one) => one.id !== 'b20')
      session.subscribe(() => {})
      const back = session.loaded('books')
      await session.load('books')
      const reread = session.loaded('books')

      assert.deepEqual([whileWatching, back.stale, idsOf(back.value)[0]], [false, true, 'b20'])
      assert.deepEqual([reread.stale, idsOf(reread.value)[0]], [false, 'b19'])
    })

    test('見るのをやめた後に読んだ値は、また見始めると古くなった印が付く（その後の変化は届いていない）。見始める前に読んだだけの値には、付かない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')

      const leave = session.subscribe(() => {})
      const first = session.loaded('books').stale
      leave()
      await session.load('books')
      world.shelves.a = booksBetween(25, 1).filter((one) => one.id !== 'b25')
      session.subscribe(() => {})

      assert.deepEqual([first, session.loaded('books').stale], [false, true])
    })

    test('読んでいる途中で見るのをやめても、着いた値には、古くなった印が残る。ほかのセッションの覚えと、受ける口の無い状態には、付かない', async () => {
      const world = worldOf()
      const definition = library(world)
      const one = definition.connect(alpha)
      const other = definition.connect(alpha)
      const { promise, resolve } = deferred()
      const leave = one.subscribe(() => {})
      other.subscribe(() => {})
      await other.load('notice')
      await one.load('books')
      await one.load('lending', { book: 'b12' })
      world.hold = (kind) => (kind === 'notice' ? promise : null)

      const reading = one.load('notice')
      await settle()
      leave()
      resolve(undefined)
      await reading

      assert.deepEqual([one.loaded('notice').phase, one.loaded('notice').stale], ['loaded', true])
      assert.equal(other.loaded('notice').stale, false)
      assert.equal(one.loaded('lending', { book: 'b12' }).stale, false)
    })

    // 試し書き（語の一式・段 4a の 減 2）で、期待を変えた。前は「見ているセッションは、読み直す」
    test('tell() は「古くなった」。見ているセッションの覚えに、古くなった印が付く（コアは、読み直さない）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('notice')
      world.calls.length = 0

      world.tells.get('notice')?.()
      await settle()

      assert.deepEqual(world.calls, [])
      assert.deepEqual([session.loaded('notice').phase, session.loaded('notice').stale], ['loaded', true])
    })

    test('tell({ value }) は、新しい値。読みに行かずに、覚えが、その値になる', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      let notified = 0
      session.subscribe(() => { notified += 1 })
      await session.load('notice')
      world.calls.length = 0
      const notifiedBefore = notified

      world.tells.get('notice')?.({ value: 'まもなく閉館します' })

      assert.deepEqual([session.loaded('notice').value, world.calls], ['まもなく閉館します', []])
      assert.equal(notified, notifiedBefore + 1)
    })

    test('tell({ before: 項目の並び }) は、先頭の手前に届いた項目。覚えの先頭に足され、届いた数（arrived）が増える。すでにある項目は、足さない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')

      world.tells.get('a')?.({ before: [{ id: 'b30', title: '本30' }] })
      world.tells.get('a')?.({ before: [{ id: 'b31', title: '本31' }, { id: 'b30', title: '本30' }] })
      const snapshot = session.loaded('books')

      assert.deepEqual(idsOf(snapshot.value).slice(0, 3), ['b31', 'b30', 'b20'])
      assert.deepEqual([snapshot.arrived, snapshot.next.before], [2, 'b31'])
    })

    test('覚えを忘れる（release）と、受けるのをやめ、相は「まだ読んでいない」に戻る', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      await session.load('books', { shelf: 'b' })

      session.release('books', { shelf: 'a' })
      const afterOne = [session.loaded('books').phase, session.loaded('books', { shelf: 'b' }).phase]
      session.release('books')

      assert.deepEqual(afterOne, ['idle', 'loaded'])
      assert.deepEqual(world.calls.filter((call) => call.includes('watch')), ['watch a', 'watch b', 'unwatch a', 'unwatch b'])
      assert.equal(session.loaded('books', { shelf: 'b' }).phase, 'idle')
    })
  })

  describe('特殊: 応答と、外から届く変化の、届く順', () => {
    test('初めから読んでいる途中に届いた項目は、応答が着いたあと、先頭の手前に残る（応答が、届いた項目を消さない）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books')
      await settle()
      world.tells.get('a')?.({ before: [{ id: 'b40', title: '本40' }] })
      gate.resolve(null)
      await reading
      const snapshot = session.loaded('books')

      assert.deepEqual(idsOf(snapshot.value).slice(0, 2), ['b40', 'b20'])
      assert.equal(snapshot.arrived, 1)
    })

    test('初めから読んでいる途中に届いた項目が、応答にも入っていたら、重ねない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books')
      await settle()
      world.tells.get('a')?.({ before: [{ id: 'b20', title: '本20' }] })
      gate.resolve(null)
      await reading
      const snapshot = session.loaded('books')

      assert.deepEqual(idsOf(snapshot.value).filter((one) => one === 'b20'), ['b20'])
      assert.equal(snapshot.arrived, 0)
    })

    test('古いほうの続きを読んでいる途中に届いた項目は、先頭に足され、続きは、末尾につながる（並びが崩れない）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books', {}, { after: 'b11' })
      await settle()
      world.tells.get('a')?.({ before: [{ id: 'b40', title: '本40' }] })
      gate.resolve(null)
      await reading

      assert.deepEqual(idsOf(session.loaded('books').value), ['b40', ...idsOf(booksBetween(20, 1))])
    })

    test('新しいほうの続きを読んでいる途中に届いた項目は、先頭に残り、続きは、読み始めたときの先頭の手前につながる（読めていた分を、失わない）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books', {}, { before: 'b20' })
      await settle()
      world.tells.get('a')?.({ before: [{ id: 'b40', title: '本40' }] })
      gate.resolve(null)
      const result = await reading

      assert.deepEqual(result.ok && idsOf(result.value), idsOf(booksBetween(25, 21)))
      assert.deepEqual(idsOf(session.loaded('books').value), ['b40', ...idsOf(booksBetween(25, 11))])
      assert.deepEqual(session.loaded('books').next, { before: 'b40', after: 'b11' })
    })

    test('先頭の手前に項目が届いたあとに、届く前の先頭から、新しいほうの続きを読むと、ページは、届いた項目と、読めていた分のあいだに入る', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      world.tells.get('a')?.({ before: [{ id: 'b40', title: '本40' }] })

      await session.load('books', {}, { before: 'b20' })

      assert.deepEqual(idsOf(session.loaded('books').value), ['b40', ...idsOf(booksBetween(25, 11))])
    })

    test('覚えている並びの途中から読んだページは、その場所に入り、並びの順は崩れない', async () => {
      const session = library(worldOf()).connect(alpha)
      await session.load('books')

      await session.load('books', {}, { after: 'b15' })

      assert.deepEqual(idsOf(session.loaded('books').value), idsOf(booksBetween(20, 5)))
      assert.deepEqual(session.loaded('books').more, { before: true, after: true })
    })

    test('新しいほうの続きが 0 件でも、読んでいるあいだに、先頭の手前に項目が届いていたら、その向きを、終わりにしない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      await session.load('books', {}, { before: 'b20' })
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books', {}, { before: 'b25' })
      await settle()
      world.tells.get('a')?.({ before: [{ id: 'b40', title: '本40' }] })
      gate.resolve(null)
      await reading

      assert.deepEqual([session.loaded('books').more.before, session.loaded('books').next.before], [true, 'b40'])
    })

    test('新しいほうの続きを読んでいる途中に届いた項目が、応答にも入っていたら、重ねない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('books')
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books', {}, { before: 'b20' })
      await settle()
      world.tells.get('a')?.({ before: [{ id: 'b23', title: '本23' }] })
      gate.resolve(null)
      await reading

      // 応答のページに入っている項目は、ページの並びの場所に置く
      assert.deepEqual(idsOf(session.loaded('books').value), idsOf(booksBetween(25, 11)))
    })

    test('読んでいる途中に、新しい値（tell({ value })）が届いたら、遅れて着いた応答で、上書きしない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('notice')
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('notice')
      await settle()
      world.tells.get('notice')?.({ value: 'まもなく閉館します' })
      gate.resolve(null)
      const result = await reading

      assert.deepEqual(result, { ok: true, value: '開館しています' }, '読んだ結果そのものは、返す')
      assert.equal(session.loaded('notice').value, 'まもなく閉館します')
    })

    test('読んでいる途中に忘れた覚えには、遅れて着いた応答を、書かない', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('notice')
      await settle()
      session.release('notice')
      gate.resolve(null)
      const result = await reading

      assert.equal(result.ok, true)
      assert.equal(session.loaded('notice').phase, 'idle')
    })

    test('覚えている並びに無い所から読んだページは、つながず、そのページだけの並びにする', async () => {
      const session = library(worldOf()).connect(alpha)
      await session.load('books')

      await session.load('books', {}, { after: 'b05' })

      assert.deepEqual(idsOf(session.loaded('books').value), ['b04', 'b03', 'b02', 'b01'])
    })

    // 試し書き（語の一式・段 4a の 減 2）で、期待を変えた。前は「見ているセッションは、読み終わったあとに、もう1度読む」（読みは 2 回で、古くなった印は消えた）
    test('読んでいる途中に、操作が、その状態を変えたら、読み終わっても、古くなった印が残る（コアは、もう1度は読まない）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      session.subscribe(() => {})
      const gate = deferred()
      world.hold = () => gate.promise

      const reading = session.load('books')
      await settle()
      await finish(session, 'rearrange')
      world.hold = null
      gate.resolve(null)
      await reading
      await settle()
      await settle()

      assert.deepEqual(world.calls.filter((call) => call.startsWith('books')).length, 1)
      assert.equal(session.loaded('books').stale, true)
    })
  })

  describe('異常: 読むときの断り', () => {
    test('引数が正しくないと、読まずに、invalid_input で断る（操作の入力と同じ形）', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)

      const result = await session.load('books', { shelf: 5 })

      assert.equal(result.ok, false)
      assert.deepEqual([!result.ok && result.error.code, !result.ok && result.error.issues?.[0].path], ['invalid_input', ['shelf']])
      assert.deepEqual(world.calls, [])
    })

    test('続きの値が正しくないと、invalid_input で断る（両方を渡した、宣言していない向き、文字でない）', async () => {
      const session = library(worldOf()).connect(alpha)
      await session.load('books')
      await session.load('notice')
      const pathsOf = (/** @type {import('./app.js').LoadResult} */ result) => (result.ok ? [] : (result.error.issues ?? []).map((issue) => `${issue.path.join('.')}: ${issue.message}`))

      assert.deepEqual(pathsOf(await session.load('books', {}, { before: 'b20', after: 'b11' })), ['before: before と after は、どちらか一方だけを渡します'])
      assert.deepEqual(pathsOf(await session.load('notice', {}, { after: 'x' })), ['after: この状態は、その向きには、続きを読めません'])
      assert.deepEqual(pathsOf(await session.load('books', {}, /** @type {never} */ ({ after: 5 }))), ['after: 項目を見分ける値（空でない文字列）を渡します'])
    })

    test('read が、作者の断り（refuse）を投げると、種類と、添えたもの（出どころ・待つ秒数）が、そのまま届き、断られたことを覚える', async () => {
      const world = worldOf()
      world.open = false
      const session = library(world).connect(alpha)

      const result = await session.load('notice')

      const expected = { code: 'rate_limited', message: '混んでいます', origin: { code: 'BUSY', id: 'busy-1' }, retryAfter: 30 }
      assert.deepEqual(result, { ok: false, error: expected })
      assert.deepEqual([session.loaded('notice').phase, session.loaded('notice').error], ['refused', expected])
    })

    test('作者の断りが、入力の項目を添えると、検証の不正と同じ形（issues）で届く', async () => {
      const session = library(worldOf()).connect(alpha)

      const result = await session.load('books', { shelf: 'z' })

      assert.deepEqual(result, { ok: false, error: { code: 'invalid_input', message: 'その棚はありません', issues: [{ path: ['shelf'], message: '棚の名前が違います' }], origin: null } })
    })

    test('続きを読もうとして断られても、読めた分は、残る', async () => {
      const world = worldOf()
      const session = library(world).connect(alpha)
      await session.load('books')
      world.hold = () => Promise.reject(new Error('通信できません'))

      const result = await session.load('books', {}, { after: 'b11' })

      assert.deepEqual(result, { ok: false, error: { code: 'failed', message: '通信できません' } })
      assert.deepEqual([session.loaded('books').phase, idsOf(session.loaded('books').value).length], ['loaded', 10])
    })

    test('present されていない名前は、not_presented で断る', async () => {
      const session = library(worldOf()).connect(alpha)

      assert.deepEqual(await session.load('nothing'), { ok: false, error: { code: 'not_presented', message: 'その名前の状態はありません' } })
      assert.equal(session.loaded('nothing').phase, 'refused')
    })
  })

  describe('異常: 宣言の誤り（組み立てのときの例外）', () => {
    /** @param {() => void} build @returns {() => unknown} */
    const assembling = (build) => () => app('wrong', build)(undefined)
    const item = z.array(fields({ id: id('ID') }))

    test('pages が、コアの定数の [after] か [before, after] でない', () => {
      assert.throws(assembling(() => { state('list', item, { pages: /** @type {never} */ (['after']), read: async () => [] }) }), /pages は、\[after\]（末尾の先に続く）か、\[before, after\]/)
      assert.throws(assembling(() => { state('list', item, { pages: /** @type {never} */ ([before]), read: async () => [] }) }), /pages は、\[after\]/)
    })

    test('pages を、見分ける項目の無い状態に書いた', () => {
      assert.throws(assembling(() => { state('list', z.array(z.string()), { pages: [after], read: async () => [] }) }), /pages は、見分ける項目（x-key）を持つ一覧にだけ書けます/)
    })

    test('pages を書いた状態の引数に、before・after という項目を書いた', () => {
      assert.throws(
        () => app('wrong', () => { state('list', item, { input: fields({ after: z.string() }), pages: [after], read: async () => [] }) })(undefined).connect(alpha).describe(),
        /after という項目は書けません/,
      )
    })

    test('外から読む状態の read を、derived で書いた。when が derived でない。watch が関数でない', () => {
      assert.throws(assembling(() => {
        const plain = state('plain', z.string(), { read: () => 'x' })
        state('list', item, { pages: [after], read: /** @type {never} */ (derived([plain], () => [])) })
      }), /外から読む状態の read は、関数で書きます/)
      assert.throws(assembling(() => { state('one', z.string(), { when: /** @type {never} */ (() => true), read: async () => 'x' }) }), /when は、derived です/)
      assert.throws(assembling(() => { state('one', z.string(), { watch: /** @type {never} */ ('x'), read: async () => 'x' }) }), /watch は、/)
    })

    test('derived の依存先に、外から読む状態を書いた', () => {
      assert.throws(assembling(() => {
        const outside = state('outside', z.string(), { read: async () => 'x' })
        derived([outside], ([value]) => value)
      }), /derived の依存先に、外から読む状態（outside）は書けません/)
    })

    test('同期の read が Promise を返すと、読むときに failed で断り、async で書くように言う', () => {
      const session = app('wrong', () => {
        present(state('late', z.string(), { read: () => Promise.resolve('x') }), { name: '遅い' })
      })(undefined).connect(alpha)

      assert.deepEqual(session.read('late'), { ok: false, error: { code: 'failed', message: 'state late の read が、Promise を返しました。外から読む状態は、read を async 関数で書きます' } })
    })

    test('続きのある一覧の read が、並びを返さないと、failed で断る', async () => {
      const session = app('wrong', () => {
        present(state('list', item, { pages: [after], read: async () => /** @type {never} */ ('x') }), { name: '一覧' })
      })(undefined).connect(alpha)

      assert.deepEqual(await session.load('list'), { ok: false, error: { code: 'failed', message: 'state list の read は、項目の並びを返します' } })
    })

    test('tell に、決めた形でないものを渡すと、例外。{ before } は、pages に before を書いた状態だけ', async () => {
      /** @type {((change?: unknown) => void) | undefined} */
      let tell
      const session = app('wrong', () => {
        present(state('list', item, { pages: [after], read: async () => [], watch: (_input, told) => { tell = told; return () => {} } }), { name: '一覧' })
      })(undefined).connect(alpha)
      session.subscribe(() => {})
      await session.load('list')

      assert.throws(() => tell?.('古い'), /tell には、何も渡さない（古くなった）か/)
      assert.throws(() => tell?.({ before: [] }), /tell\(\{ before \}\) は、pages に before を書いた状態だけが使えます/)
    })
  })
})
