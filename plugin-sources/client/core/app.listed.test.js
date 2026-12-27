/**
 * 指す入力を解決する前の、一覧の読み（試し書き: 語の一式・段 3 の 追 4）の仕様。
 * 指したものが、手元（同期に読む状態と、セッションの覚え）に無ければ、コアは、そのものを項目に持つ、外から読む状態のうち、
 * 引数なしで読めるものを、先に読んでから（初めのページだけ）、もう1度、解決する。読めない・読んでも無い、なら、前と同じ断り。
 * 描画の側（can・refusal・candidates・undetermined）は、読みに行かない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { after, app, caller, derived, operation, present, refusalKind, refuse, state } from './index.js'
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

/** @typedef {{ id: string, from: string }} Letter */

/** @param {number} from @param {number} to @returns {Letter[]} 新しい順（番号の大きい順）の手紙 */
const lettersBetween = (from, to) => Array.from({ length: from - to + 1 }, (_, index) => ({ id: `l${String(from - index).padStart(2, '0')}`, from: `差出人${from - index}` }))

/**
 * 郵便受け。届いた手紙（引数なし。続きあり。ログインが要る）、箱ごとの手紙（引数が必須）、棚の手紙（引数に既定の値）、机の上の手紙（同期に読む）。
 * 手紙の「開けたか」は、手紙の、別の形（手紙ごとに、あとから読む）。
 * @typedef {object} World
 * @property {string[]} calls 読む関数と、run が、呼ばれた記録
 * @property {Letter[]} received 届いた手紙。新しい順。初めのページは、先頭の 10 通
 * @property {Letter[]} desk 机の上の手紙
 * @property {Set<string>} opened 開けた手紙の id
 * @property {boolean} broken 真なら、届いた手紙の読みが、失敗する
 */

/** @returns {World} */
const worldOf = () => ({ calls: [], received: lettersBetween(25, 1), desk: [{ id: 'd01', from: '机の差出人' }], opened: new Set(['l24']), broken: false })

const mailbox = app('mailbox', (/** @type {World} */ world) => {
  const letter = entity('letter', fields({ id: id('手紙ID'), from: z.string().meta({ title: '差出人' }) }))
  const letterState = entity(letter, fields({ id: id('手紙ID'), opened: z.boolean().meta({ title: '開けた' }) }))
  const signedIn = derived([caller], ([who]) => who.identity !== null)

  const desk = state('desk', z.array(letter), { read: () => world.desk })
  const received = state('received', z.array(letter), {
    when: signedIn,
    pages: [after],
    read: async (_input, page) => {
      world.calls.push(`received ${JSON.stringify(page)}`)
      if (world.broken) throw refuse(refusalKind.rateLimited, { message: '混んでいます', retryAfter: 10 })
      const from = page.after === null ? 0 : world.received.findIndex((one) => one.id === page.after) + 1
      return world.received.slice(from, from + 10)
    },
  })
  const boxed = state('boxed', z.array(letter), {
    input: fields({ box: z.string().meta({ title: '箱' }) }),
    read: async ({ box }) => {
      world.calls.push(`boxed ${box}`)
      return [{ id: 'x01', from: '箱の差出人' }]
    },
  })
  const shelved = state('shelved', z.array(letter), {
    input: fields({ shelf: z.string().default('上').meta({ title: '棚' }) }),
    read: async ({ shelf }) => {
      world.calls.push(`shelved ${shelf}`)
      return shelf === '上' ? [{ id: 's01', from: '棚の差出人' }] : []
    },
  })
  const opening = state('opening', letterState, {
    input: fields({ letter: ref(letter, '手紙') }),
    read: async ({ letter: pointed }) => {
      world.calls.push(`opening ${pointed.id}`)
      return { id: pointed.id, opened: world.opened.has(pointed.id) }
    },
  })

  const forward = operation('forward', {
    input: fields({ letter: ref(letter, '手紙') }),
    changes: [],
    run: (input) => { world.calls.push(`forward ${/** @type {Letter} */ (input.letter).from}`) },
  })
  const bundle = operation('bundle', {
    input: fields({ first: ref(letter, '1通目'), second: ref(letter, '2通目') }),
    changes: [],
    run: (input) => { world.calls.push(`bundle ${/** @type {Letter} */ (input.first).id} ${/** @type {Letter} */ (input.second).id}`) },
  })
  const open = operation('open', {
    input: fields({ letter: ref(letterState, '手紙', z.object({ opened: z.literal(false) })) }),
    changes: [opening],
    run: (input) => {
      const { id: letterId } = /** @type {Letter} */ (input.letter)
      world.calls.push(`open ${letterId}`)
      world.opened.add(letterId)
    },
  })
  const discard = operation('discard', {
    input: fields({ letter: ref(letter, '手紙') }),
    changes: [received],
    run: (input) => {
      const { id: letterId } = /** @type {Letter} */ (input.letter)
      world.calls.push(`discard ${letterId}`)
      world.received = world.received.filter((one) => one.id !== letterId)
    },
  })
  const deliver = operation('deliver', { changes: [received], run: () => { world.received = [{ id: 'l99', from: '差出人99' }, ...world.received] } })

  present(desk, { name: '机' })
  present(received, { name: '届いた手紙' })
  present(boxed, { name: '箱の手紙' })
  present(shelved, { name: '棚の手紙' })
  present(opening, { name: '開けたか' })
  present(forward, { name: '転送する' })
  present(bundle, { name: '束ねる' })
  present(open, { name: '開ける' })
  present(discard, { name: '捨てる' })
  present(deliver, { name: '届ける' })
})

const FIRST_PAGE = 'received {"before":null,"after":null}'

describe('指す入力を解決する前の、一覧の読み', () => {
  describe('基本', () => {
    test('読んでいない一覧の中のものを指して実行すると、コアが、その一覧を、引数なしで、初めのページだけ読んでから、解決する（呼び出しは1回）', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const element = await finish(session, 'forward', { letter: 'l20' })

      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, [FIRST_PAGE, 'shelved 上', 'forward 差出人20'], 'そのものを項目に持つ、引数なしで読める一覧は、どれも読む（どの一覧にあるかは、読むまで分からない）')
    })

    test('読んだ一覧は、セッションの覚えに残る（次に、同じ一覧のものを指すときは、読まない）', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)
      await finish(session, 'forward', { letter: 'l20' })
      world.calls.length = 0

      const element = await finish(session, 'forward', { letter: 'l21' })

      assert.equal(session.loaded('received').phase, 'loaded')
      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, ['forward 差出人21'])
    })

    test('初めのページに無いものは、指せないまま（unresolved_reference。続きは、読まない）', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const element = await finish(session, 'forward', { letter: 'l05' })

      assert.deepEqual(element, { last: true, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
      assert.deepEqual(world.calls, [FIRST_PAGE, 'shelved 上'], '引数なしで読める一覧を、1回ずつ読んだだけ')
    })
  })

  describe('通常', () => {
    test('手元（同期に読む状態）にあるものを指すときは、一覧を読まない', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      await finish(session, 'forward', { letter: 'd01' })

      assert.deepEqual(world.calls, ['forward 机の差出人'])
    })

    test('外から読む状態の、ものを指す引数も、同じように、一覧を読んでから、解決する', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const result = await session.load('opening', { letter: 'l24' })

      assert.deepEqual(result, { ok: true, value: { id: 'l24', opened: true } })
      assert.deepEqual(world.calls, [FIRST_PAGE, 'shelved 上', 'opening l24'])
    })

    test('一覧を読んで解決したあと、指したものの条件が、まだ読んでいない項目についてのものなら、続けて、その形を読んでから確かめる', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const opened = await finish(session, 'open', { letter: 'l23' })
      const refused = await finish(session, 'open', { letter: 'l24' })

      assert.deepEqual(opened, { last: true, value: null })
      assert.equal('error' in refused && refused.error.code, 'unavailable')
      assert.deepEqual(world.calls, [FIRST_PAGE, 'shelved 上', 'opening l23', 'open l23', 'opening l24'])
    })

    test('引数に既定の値がある一覧は、既定の値で読む。引数が必須の一覧は、読まない', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const shelved = await finish(session, 'forward', { letter: 's01' })
      const boxed = await finish(session, 'forward', { letter: 'x01' })

      assert.deepEqual(shelved, { last: true, value: null })
      assert.equal('error' in boxed && boxed.error.code, 'unresolved_reference')
      assert.equal(world.calls.some((call) => call.startsWith('boxed')), false)
      assert.deepEqual(world.calls, [FIRST_PAGE, 'shelved 上', 'forward 棚の差出人'])
    })

    test('2つの入力が、同じ一覧のものを指していても、その一覧を読むのは、1回', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const element = await finish(session, 'bundle', { first: 'l20', second: 'l21' })

      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, [FIRST_PAGE, 'shelved 上', 'bundle l20 l21'])
    })

    test('読めていて、古くなっていない一覧は、読み直さない（覚えている分に無いものは、指せないまま）', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)
      await session.load('received')
      await session.load('shelved')
      world.received = [{ id: 'l99', from: '差出人99' }, ...world.received]
      world.calls.length = 0

      const element = await finish(session, 'forward', { letter: 'l99' })

      assert.equal('error' in element && element.error.code, 'unresolved_reference')
      assert.deepEqual(world.calls, [])
    })

    test('古くなった一覧（操作が変えた）は、覚えている分に無いものを指されたら、初めから読み直す', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)
      await session.load('received')
      await session.load('shelved')
      await finish(session, 'deliver')
      world.calls.length = 0

      const element = await finish(session, 'forward', { letter: 'l99' })

      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, [FIRST_PAGE, 'forward 差出人99'])
    })

    test('古くなった一覧でも、覚えている分にあるものを指すときは、読み直さない', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)
      await session.load('received')
      await finish(session, 'discard', { letter: 'l25' })
      world.calls.length = 0

      const element = await finish(session, 'forward', { letter: 'l24' })

      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, ['forward 差出人24'])
    })

    test('アプリの内部からの呼び出し（handle.invoke）も、その実行のあいだだけの覚えに、一覧を読んでから、解決する', async () => {
      /** @type {string[]} */
      const calls = []
      /** @type {import('./app.js').OperationHandle | undefined} */
      let handle
      app('inner', () => {
        const thing = entity('listedInnerThing', fields({ id: id('ID') }))
        const things = state('things', z.array(thing), { read: async () => { calls.push('things'); return [{ id: 'x' }] } })
        handle = operation('touch', { input: fields({ thing: ref(thing, 'もの') }), changes: [], run: () => { calls.push('touch') } })
        present(things, { name: 'もの' })
      })(undefined)

      const first = await /** @type {import('./app.js').OperationHandle} */ (handle).invoke({ thing: 'x' })
      const second = await /** @type {import('./app.js').OperationHandle} */ (handle).invoke({ thing: 'x' })

      assert.deepEqual([first, second], [{ last: true, value: null }, { last: true, value: null }])
      assert.deepEqual(calls, ['things', 'touch', 'things', 'touch'], '覚えは、実行をまたがない（2回目も、読む）')
    })
  })

  describe('特殊: 描画の側は、読みに行かない', () => {
    test('can・refusal・candidates・undetermined は、読んでいない一覧を読まず、覚えている分だけで答える', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const before = [session.can('forward', { letter: 'l20' }), session.refusal('forward', { letter: 'l20' })?.code, session.candidates('forward', 'letter'), session.undetermined('forward', { letter: 'l20' })]
      await settle()

      assert.deepEqual(before, [false, 'unresolved_reference', ['d01'], []])
      assert.deepEqual(world.calls, [])
      assert.equal(session.loaded('received').phase, 'idle')
    })
  })

  describe('異常', () => {
    test('一覧の読める条件に合わない呼び出し元は、読まずに、前と同じ unresolved_reference で断られる（断られたことも、覚えない）', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(nobody)

      const element = await finish(session, 'forward', { letter: 'l20' })

      assert.deepEqual(element, { last: true, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
      assert.equal(world.calls.includes(FIRST_PAGE), false)
      assert.equal(session.loaded('received').phase, 'idle')
    })

    test('一覧の読みが失敗しても、断りは、前と同じ unresolved_reference（読みの断りは、運ばない）。一覧の覚えは「断られた」になる', async () => {
      const world = worldOf()
      world.broken = true
      const session = mailbox(world).connect(alpha)

      const element = await finish(session, 'forward', { letter: 'l20' })

      assert.deepEqual(element, { last: true, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
      assert.deepEqual([session.loaded('received').phase, session.loaded('received').error?.code], ['refused', 'rate_limited'])
    })

    test('断られた一覧は、次に、無いものを指されたとき、もう1度、読む', async () => {
      const world = worldOf()
      world.broken = true
      const session = mailbox(world).connect(alpha)
      await finish(session, 'forward', { letter: 'l20' })
      world.broken = false
      world.calls.length = 0

      const element = await finish(session, 'forward', { letter: 'l20' })

      assert.deepEqual(element, { last: true, value: null })
      assert.deepEqual(world.calls, [FIRST_PAGE, 'forward 差出人20'])
    })

    test('入力が正しくなければ、一覧を読む前に、invalid_input で断る', async () => {
      const world = worldOf()
      const session = mailbox(world).connect(alpha)

      const element = await finish(session, 'forward', { letter: 'l20', extra: 1 })

      assert.equal('error' in element && element.error.code, 'invalid_input')
      assert.deepEqual(world.calls, [])
    })
  })
})
