/**
 * 断られた操作のあとの、指したものの新しさの仕様（語の一式・段 4a の 減 1 の直し）。作者の語は、足していない。
 * 操作の run が、状態のせいの作者の断り（unavailable・already_done）で断られたら、サーバーが「手元の値は違う」と教えたものとして、
 * changes に書いた状態のうち、その操作が指したもの（指したものの中のものを含む）を引数にした覚えだけが、新しくなくなる。
 * - 引数の無い状態（一覧）と、同じ状態の、ほかのものを引数にした覚えは、新しいまま（減 1・減 3 の効き目は、そのまま）
 * - ホストが見せているものに入っている、同じ形の項目も、信じなくなる（まだ分からない）
 * - 新しくなくなったあとは、前からの仕組みに乗る。条件が掛かれば、コアが、実行の前に読んでから確かめる（直 1）。コアは、自分からは読み直さない（減 2）
 * - rate_limited・invalid_input・not_permitted の断りは、手元の値について、何も教えないので、何も変えない
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present, refusalKind, refuse, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }
const beta = { kind: /** @type {const} */ ('person'), client: null, identity: 'beta' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @returns {Promise<import('./app.js').Element>} */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('./app.js').Element} element */
const errorOf = (element) => ('error' in element ? element.error : null)

/**
 * 貸し会議室の、外の世界（サーバー）。読む関数と、run が、呼ばれるたびに、calls に記録する。
 * @typedef {object} World
 * @property {string[]} calls
 * @property {Set<string>} booked サーバーで、予約が入っている部屋の id
 * @property {Set<string>} gone サーバーに、もう無い部屋の id（予約の様子の読みと、予約する・取り消すが、NO_SUCH_ROOM で断られる）
 * @property {import('./app.js').RefusalKind | null} refusing null でなければ、操作を、サーバーが、この種類で断る
 */

/** @returns {World} */
const worldOf = () => ({ calls: [], booked: new Set(['r2']), gone: new Set(), refusing: null })

const ROOMS = [{ id: 'r1', name: '東の部屋' }, { id: 'r2', name: '西の部屋' }, { id: 'r3', name: '南の部屋' }]

/** @param {unknown} input @returns {string} 入力が指した部屋の id（操作の run の入力には、型が付かないので、ここで言い切る） */
const roomIdOf = (input) => /** @type {{ room: { id: string } }} */ (input).room.id

/**
 * 貸し会議室。部屋の一覧（ホストが見せている。同期に読む）、自分の予約の一覧（外から読む。引数なし）、部屋の予約の様子（部屋の、別の形）、
 * 部屋の参加者（引数は、部屋）、招きの一覧（招きは、部屋を中に持つ）。予約する・取り消すは、いまの側の部屋だけを指せる。
 * @param {World} world
 * @param {{ inline?: boolean }} [options] inline が真なら、ホストが見せている部屋が、予約の様子を持つ（ホストが読んだ時点の値。r2 だけが、予約済み）
 */
const officeOf = (world, { inline = false } = {}) => app('office', () => {
  const room = entity('room', fields({ id: id('部屋ID'), name: z.string().meta({ title: '名前' }) }))
  const booking = entity(room, fields({ id: id('部屋ID'), booked: z.boolean().meta({ title: '予約済み' }) }))
  const shownRoom = entity(room, fields({ id: id('部屋ID'), name: z.string().meta({ title: '名前' }), booked: z.boolean().meta({ title: '予約済み' }) }))
  const invitation = entity('invitation', fields({ id: id('招きID'), room }))

  const rooms = state('rooms', z.array(inline ? shownRoom : room), { read: () => ROOMS.map((one) => ({ ...one, ...(inline ? { booked: one.id === 'r2' } : {}) })) })
  const myBookings = state('myBookings', z.array(room), {
    read: async () => {
      world.calls.push('myBookings')
      return ROOMS.filter((one) => world.booked.has(one.id))
    },
  })
  const bookingState = state('booking', booking, {
    input: fields({ room: ref(room, '部屋') }),
    read: async ({ room: pointed }) => {
      world.calls.push(`booking ${pointed.id}`)
      if (world.gone.has(pointed.id)) throw refuse(refusalKind.unavailable, { message: 'その部屋は、ありません', code: 'NO_SUCH_ROOM' })
      return { id: pointed.id, booked: world.booked.has(pointed.id) }
    },
  })
  const guests = state('guests', z.array(z.string()), {
    input: fields({ room: ref(room, '部屋') }),
    read: async ({ room: pointed }) => {
      world.calls.push(`guests ${pointed.id}`)
      return []
    },
  })
  const invitations = state('invitations', z.array(invitation), {
    read: async () => {
      world.calls.push('invitations')
      return ROOMS.map((one) => ({ id: `inv-${one.id}`, room: one }))
    },
  })

  /**
   * サーバーの側の確かめ。呼ばれたことを記録して、断る種類が決めてあれば、その種類で、指した部屋が無ければ、NO_SUCH_ROOM で断る。
   * @param {string} call
   * @param {string | null} roomId 部屋を指す操作なら、その id
   */
  const reach = (call, roomId) => {
    world.calls.push(call)
    if (world.refusing !== null) throw refuse(world.refusing, { message: 'サーバーが、断りました' })
    if (roomId !== null && world.gone.has(roomId)) throw refuse(refusalKind.unavailable, { message: 'その部屋は、ありません', code: 'NO_SUCH_ROOM' })
  }
  /** @param {boolean} booked 指せる部屋の条件 */
  const pointing = (booked) => fields({ room: ref(booking, '部屋', z.object({ booked: z.literal(booked) })) })
  const book = operation('book', {
    input: pointing(false),
    changes: [bookingState, myBookings, guests],
    ensures: { room: z.object({ booked: z.literal(true) }) },
    run: (input) => {
      reach(`book ${roomIdOf(input)}`, roomIdOf(input))
      if (world.booked.has(roomIdOf(input))) throw refuse(refusalKind.alreadyDone, { message: 'ほかの端末で、もう予約されています', code: 'ALREADY_BOOKED' })
      world.booked.add(roomIdOf(input))
    },
  })
  const cancel = operation('cancel', {
    input: pointing(true),
    changes: [bookingState, myBookings, guests],
    ensures: { room: z.object({ booked: z.literal(false) }) },
    run: (input) => {
      reach(`cancel ${roomIdOf(input)}`, roomIdOf(input))
      world.booked.delete(roomIdOf(input))
    },
  })
  const decline = operation('decline', {
    input: fields({ invitation: ref(invitation, '招き') }),
    changes: [guests],
    run: (input) => { reach(`decline ${/** @type {{ invitation: { id: string } }} */ (input).invitation.id}`, null) },
  })

  present(rooms, { name: '部屋' })
  present(myBookings, { name: '自分の予約' })
  present(bookingState, { name: '予約の様子' })
  present(guests, { name: '参加者' })
  present(invitations, { name: '招き' })
  present(book, { name: '予約する' })
  present(cancel, { name: '取り消す' })
  present(decline, { name: '招きを断る' })
})(undefined)

/** @param {import('./app.js').Session} session @param {string} stateName @returns {boolean[]} 部屋 r1 と r2 を引数にした覚えが、新しくないか */
const staleOf = (session, stateName) => ['r1', 'r2'].map((room) => session.loaded(stateName, { room }).stale)

describe('断られた操作のあとの、指したものの新しさ', () => {
  describe('基本', () => {
    test('ほかの端末が予約した部屋を、予約して、サーバーに already_done で断られると、その部屋の予約の様子の覚えは、新しくなくなる。続けて取り消すと、コアが、実行の前に読んでから確かめて、通る', async () => {
      const world = worldOf()
      const session = officeOf(world).connect(alpha)
      await session.load('booking', { room: 'r1' })
      world.booked.add('r1')

      const refused = await finish(session, 'book', { room: 'r1' })
      const remembered = session.loaded('booking', { room: 'r1' })
      const cancelled = await finish(session, 'cancel', { room: 'r1' })

      assert.deepEqual(errorOf(refused), { code: 'already_done', message: 'ほかの端末で、もう予約されています', origin: { code: 'ALREADY_BOOKED', id: null } })
      assert.deepEqual([remembered.value, remembered.stale], [{ id: 'r1', booked: false }, true], '値は、前のまま残り、古くなった印が付く（コアは、読み直さない）')
      assert.deepEqual(cancelled, { last: true, value: null })
      assert.deepEqual(world.calls, ['booking r1', 'book r1', 'booking r1', 'cancel r1'])
    })

    test('unavailable で断られたときも、同じ。サーバーに無い部屋を、続けて取り消すと、実行の前の読みが断られ、その断り（サーバーの断り）が届く', async () => {
      const world = worldOf()
      const session = officeOf(world).connect(alpha)
      await session.load('booking', { room: 'r3' })
      world.gone.add('r3')

      const refused = await finish(session, 'book', { room: 'r3' })
      const stale = session.loaded('booking', { room: 'r3' }).stale
      const cancelled = await finish(session, 'cancel', { room: 'r3' })

      assert.equal(errorOf(refused)?.code, 'unavailable')
      assert.equal(stale, true)
      assert.deepEqual(errorOf(cancelled), { code: 'unavailable', message: 'その部屋は、ありません', origin: { code: 'NO_SUCH_ROOM', id: null } })
      assert.deepEqual(world.calls, ['booking r3', 'book r3', 'booking r3'], '取り消すの run は、呼ばれない')
    })
  })

  describe('通常: 新しくなくなる範囲', () => {
    test('changes に書いた状態のうち、指したものを引数にした覚えだけが、新しくなくなる。同じ状態の、ほかのものを引数にした覚えは、新しいまま（読まずに確かめる）', async () => {
      const world = worldOf()
      const session = officeOf(world).connect(alpha)
      for (const room of ['r1', 'r2']) {
        await session.load('booking', { room })
        await session.load('guests', { room })
      }
      world.booked.add('r1')
      world.calls.length = 0

      await finish(session, 'book', { room: 'r1' })
      const stale = { booking: staleOf(session, 'booking'), guests: staleOf(session, 'guests') }
      const cancelled = await finish(session, 'cancel', { room: 'r2' })

      assert.deepEqual(stale, { booking: [true, false], guests: [true, false] })
      assert.deepEqual(cancelled, { last: true, value: null })
      assert.deepEqual(world.calls, ['book r1', 'cancel r2'], 'r2 の予約の様子は、読み直さない')
    })

    test('changes に書いた状態でも、引数の無い状態（一覧）の覚えは、新しいまま', async () => {
      const world = worldOf()
      const session = officeOf(world).connect(alpha)
      await session.load('myBookings')
      await session.load('booking', { room: 'r1' })
      world.booked.add('r1')

      const refused = await finish(session, 'book', { room: 'r1' })

      assert.equal(errorOf(refused)?.code, 'already_done')
      assert.equal(session.loaded('myBookings').stale, false)
    })

    test('指したものの中のものを引数にした覚えも、同じ（招きを指す操作が断られると、招きの中の部屋の分だけ）', async () => {
      const world = worldOf()
      const session = officeOf(world).connect(alpha)
      await session.load('invitations')
      await session.load('guests', { room: 'r1' })
      await session.load('guests', { room: 'r2' })
      world.refusing = refusalKind.unavailable

      const refused = await finish(session, 'decline', { invitation: 'inv-r2' })

      assert.equal(errorOf(refused)?.code, 'unavailable')
      assert.deepEqual(staleOf(session, 'guests'), [false, true])
    })

    test('新しくなくなる範囲は、ほかのセッションの覚えにも、同じに効く', async () => {
      const world = worldOf()
      const definition = officeOf(world)
      const [mine, others] = [definition.connect(alpha), definition.connect(beta)]
      await others.load('booking', { room: 'r1' })
      await others.load('booking', { room: 'r2' })
      await mine.load('booking', { room: 'r1' })
      world.booked.add('r1')

      await finish(mine, 'book', { room: 'r1' })

      assert.deepEqual(staleOf(others, 'booking'), [true, false])
    })
  })

  describe('通常: ホストが見せている値', () => {
    test('ホストが見せているものに入っている、同じ形の項目も、断られたあとは、信じない（まだ分からない）。続けて取り消すと、実行の前に読んでから確かめて、通る', async () => {
      const world = worldOf()
      const session = officeOf(world, { inline: true }).connect(alpha)
      world.booked.add('r1')

      const refused = await finish(session, 'book', { room: 'r1' })
      const wanted = session.undetermined('cancel', { room: 'r1' })
      const cancelled = await finish(session, 'cancel', { room: 'r1' })

      assert.equal(errorOf(refused)?.code, 'already_done')
      assert.deepEqual(wanted, [{ state: 'booking', input: { room: 'r1' } }])
      assert.deepEqual(cancelled, { last: true, value: null })
      assert.deepEqual(world.calls, ['book r1', 'booking r1', 'cancel r1'], '予約するは、ホストの値で、読まずに確かめる。断られたあとの、取り消すは、読んでから')
    })

    test('ホストが見せている、ほかのものの値は、信じたまま（読まずに確かめる）', async () => {
      const world = worldOf()
      const session = officeOf(world, { inline: true }).connect(alpha)
      world.booked.add('r1')
      await finish(session, 'book', { room: 'r1' })

      const booked = await finish(session, 'book', { room: 'r3' })
      const refusal = session.refusal('book', { room: 'r2' })

      assert.deepEqual(booked, { last: true, value: null })
      assert.equal(refusal?.code, 'already_done')
      assert.deepEqual(world.calls, ['book r1', 'book r3'])
    })

    test('ホストが見せているものが、サーバーに無いとき、断られたあとの操作には、サーバーの断りが届く（ホストの値で「もう済んでいる」と断らない）', async () => {
      const world = worldOf()
      const session = officeOf(world, { inline: true }).connect(alpha)
      world.gone.add('r3')

      const refused = await finish(session, 'book', { room: 'r3' })
      const cancelled = await finish(session, 'cancel', { room: 'r3' })

      assert.equal(errorOf(refused)?.code, 'unavailable')
      assert.deepEqual(errorOf(cancelled), { code: 'unavailable', message: 'その部屋は、ありません', origin: { code: 'NO_SUCH_ROOM', id: null } })
      assert.deepEqual(world.calls, ['book r3', 'booking r3'])
    })
  })

  describe('条件: 断りの種類', () => {
    /**
     * 予約の様子・参加者・自分の予約を読んだセッションで、r1 を予約して、サーバーに、その種類で断られる。続けて、もう1度、予約する（こんどは、通る）。
     * @param {import('./app.js').RefusalKind} kind
     */
    const refusedOnce = async (kind) => {
      const world = worldOf()
      const session = officeOf(world).connect(alpha)
      await session.load('booking', { room: 'r1' })
      await session.load('guests', { room: 'r1' })
      await session.load('myBookings')
      world.calls.length = 0
      world.refusing = kind

      const refused = await finish(session, 'book', { room: 'r1' })
      world.refusing = null
      const stale = { booking: session.loaded('booking', { room: 'r1' }).stale, guests: session.loaded('guests', { room: 'r1' }).stale, myBookings: session.loaded('myBookings').stale }
      const booked = await finish(session, 'book', { room: 'r1' })

      return { code: errorOf(refused)?.code, stale, booked, calls: world.calls }
    }

    for (const kind of [refusalKind.unavailable, refusalKind.alreadyDone]) {
      test(`${kind.code} の断りは、手元の値が違うことを教える。指したものの分が、新しくなくなり、次の操作は、実行の前に読む`, async () => {
        const { code, stale, booked, calls } = await refusedOnce(kind)

        assert.equal(code, kind.code)
        assert.deepEqual(stale, { booking: true, guests: true, myBookings: false })
        assert.deepEqual(booked, { last: true, value: null })
        assert.deepEqual(calls, ['book r1', 'booking r1', 'book r1'])
      })
    }

    for (const kind of [refusalKind.rateLimited, refusalKind.invalidInput, refusalKind.notPermitted]) {
      test(`${kind.code} の断りは、手元の値について、何も教えない。何も変わらず、次の操作は、読まずに確かめる`, async () => {
        const { code, stale, booked, calls } = await refusedOnce(kind)

        assert.equal(code, kind.code)
        assert.deepEqual(stale, { booking: false, guests: false, myBookings: false })
        assert.deepEqual(booked, { last: true, value: null })
        assert.deepEqual(calls, ['book r1', 'book r1'])
      })
    }
  })
})
