import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { narrowingsOf, resultOf, shapeOf, takersOf } from '../../core/index.js'
import { reservation } from './app.js'

const alpha = { kind: 'machine', client: null, identity: 'alpha' }
const beta = { kind: 'machine', client: null, identity: 'beta' }
const anonymous = { kind: 'person', client: null, identity: null }

const HOLD_DURATION_IN_MS = 60_000

const collect = async (elements) => {
  const all = []
  for await (const element of elements) all.push(element)
  return all
}
const lastOf = async (elements) => (await collect(elements)).at(-1)

/** 決定的な偽のインフラ層。時計は advance で進め、タイマーは tick で一回分だけ呼ぶ */
const fakeInfra = () => {
  let nowInMs = 1_000
  let sequence = 0
  const timers = []
  return {
    infra: {
      clock: () => nowInMs,
      nextId: () => `hold-${++sequence}`,
      every: (intervalInMs, callback) => { timers.push({ intervalInMs, callback }) },
    },
    timers,
    advance: (durationInMs) => { nowInMs += durationInMs },
    tick: () => Promise.all(timers.map((timer) => timer.callback())),
  }
}

const assemble = () => {
  const fake = fakeInfra()
  return { ...fake, definition: reservation(fake.infra) }
}

const slotsOf = (session) => session.read('slots').value
const morning = (session) => slotsOf(session).find((slot) => slot.id === 'morning')

/** @param {import('../../core/shape.js').Shape} shape object の形 @returns 項目名から表示名へ */
const labelsOf = (shape) => Object.fromEntries(shape.fields.map((field) => [field.key, field.shape.label]))

describe('reservation アプリ', () => {
  describe('基本', () => {
    test('空き枠と自分の予約の項目、予約の状態の値には表示名が付いていて、仮予約と取消の結果は予約1件と同じスキーマになる', () => {
      const views = assemble().definition.connect(alpha).describe()
      const viewOf = (name) => views.find((view) => view.name === name)
      const held = viewOf('reservations').schema.items

      assert.deepEqual(labelsOf(shapeOf(viewOf('slots').schema).item), { id: '枠ID', label: '時間枠', available: '空き' })
      assert.deepEqual(labelsOf(shapeOf(held)), { id: '予約ID', slot: '枠', quantity: '数量', status: '状態' })
      assert.deepEqual(shapeOf(held).fields.find((field) => field.key === 'status').shape.choices, [
        { value: 'held', label: '仮予約中' }, { value: 'cancelled', label: '取消済み' }, { value: 'expired', label: '期限切れ' },
      ])
      const { $schema: _dialect, ...yielded } = viewOf('reserve').yields
      assert.deepEqual(yielded, held)
      assert.deepEqual(viewOf('cancel').yields, viewOf('reserve').yields)
    })

    test('仮予約と取消の入力には表示名が付いている', () => {
      const views = assemble().definition.connect(alpha).describe()
      const viewOf = (name) => views.find((view) => view.name === name)

      assert.deepEqual(labelsOf(shapeOf(viewOf('reserve').input)), { slot: '枠', quantity: '数量' })
      assert.deepEqual(labelsOf(shapeOf(viewOf('cancel').input)), { reservation: '予約' })
    })

    test('仮予約と取消の操作、空き枠と自分の予約の状態が present され、期限切れの操作は present されない', () => {
      const views = assemble().definition.connect(alpha).describe()

      assert.deepEqual(views.map((view) => [view.type, view.name, view.text.name]), [
        ['state', 'slots', '空き枠'],
        ['state', 'reservations', '自分の予約'],
        ['operation', 'reserve', '仮予約する'],
        ['operation', 'cancel', '自分の予約を取消'],
      ])
    })

    test('仮予約の入力は枠と数量だけで、改訂番号を持たず、枠（もの）を指す。取消の入力は、仮予約中の予約（もの）を指す', () => {
      const views = assemble().definition.connect(alpha).describe()
      const reserve = views.find((view) => view.name === 'reserve')
      const cancel = views.find((view) => view.name === 'cancel')

      assert.deepEqual(shapeOf(reserve.input).fields.map((field) => [field.key, field.required]), [['slot', true], ['quantity', true]])
      assert.deepEqual(reserve.refs, { slot: { entity: 'slot', many: false } })
      assert.equal(reserve.input.properties.slot['x-entity-ref'], 'slot')
      // 取消の条件は、書いた条件（仮予約中）と、derived が、この呼び出し元に返した条件（持ち主が、自分）
      assert.deepEqual([cancel.refs.reservation.entity, narrowingsOf(cancel.refs.reservation.condition)], ['reservation', [{ key: 'status', kind: 'equals', value: 'held' }, { key: 'owner', kind: 'equals', value: 'alpha' }]])
    })

    test('はじめの空き枠は、午前3・午後2になっている', () => {
      assert.deepEqual(slotsOf(assemble().definition.connect(alpha)), [
        { id: 'morning', label: '午前', available: 3 },
        { id: 'afternoon', label: '午後', available: 2 },
      ])
    })

    test('reserve すると、仮予約が結果として返り、在庫が減り、自分の予約に現れる', async () => {
      const session = assemble().definition.connect(alpha)

      const elements = await collect(session.invoke('reserve', { slot: 'morning', quantity: 2 }))

      const held = { id: 'hold-1', slot: 'morning', quantity: 2, status: 'held' }
      assert.deepEqual(elements, [{ last: true, value: held }])
      assert.equal(morning(session).available, 1)
      assert.deepEqual(session.read('reservations'), { ok: true, value: [held] })
    })

    test('cancel すると、予約が取消済みになり、在庫が戻る', async () => {
      const session = assemble().definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 2 }))

      const elements = await collect(session.invoke('cancel', { reservation: 'hold-1' }))

      const cancelled = { id: 'hold-1', slot: 'morning', quantity: 2, status: 'cancelled' }
      assert.deepEqual(elements, [{ last: true, value: cancelled }])
      assert.equal(morning(session).available, 3)
      assert.deepEqual(session.read('reservations').value, [cancelled])
    })

    test('期限を過ぎたあとでタイマーが呼ぶと、予約が期限切れになり、在庫が戻る', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'afternoon', quantity: 1 }))

      advance(HOLD_DURATION_IN_MS)
      const results = await tick()

      assert.deepEqual(results, [{ last: true, value: null }])
      assert.deepEqual(session.read('reservations').value, [{ id: 'hold-1', slot: 'afternoon', quantity: 1, status: 'expired' }])
      assert.equal(slotsOf(session)[1].available, 2)
    })

    test('組み立てると、期限切れの確認を、間隔を付けてタイマーへ一つ登録する', () => {
      const { timers } = assemble()

      assert.equal(timers.length, 1)
      assert.equal(Number.isSafeInteger(timers[0].intervalInMs) && timers[0].intervalInMs > 0, true)
    })
  })

  describe('複数の呼び出し元', () => {
    test('同じ枠の残りを取り合うと一件だけ成立し、敗者は在庫を変えず、勝者の予約も身元も見えない', async () => {
      const { definition } = assemble()
      const alphaSession = definition.connect(alpha)
      const betaSession = definition.connect(beta)

      const [winner, loser] = await Promise.all([
        lastOf(alphaSession.invoke('reserve', { slot: 'morning', quantity: 2 })),
        lastOf(betaSession.invoke('reserve', { slot: 'morning', quantity: 2 })),
      ])

      assert.equal(winner.value.id, 'hold-1')
      assert.deepEqual(loser, { last: true, error: { code: 'failed', message: '在庫が足りません' } })
      assert.equal(morning(betaSession).available, 1)
      assert.deepEqual(betaSession.read('reservations').value, [])
      assert.equal(alphaSession.read('reservations').value[0].id, 'hold-1')
      assert.equal(JSON.stringify([betaSession.describe(), betaSession.read('slots'), betaSession.read('reservations')]).includes('alpha'), false)
    })

    test('持ち主と期限は、予約の結果にも状態にも出ない', async () => {
      const session = assemble().definition.connect(alpha)

      const last = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 1 }))

      assert.deepEqual(Object.keys(last.value), ['id', 'slot', 'quantity', 'status'])
      assert.deepEqual(Object.keys(session.read('reservations').value[0]), ['id', 'slot', 'quantity', 'status'])
      assert.equal(JSON.stringify([last, session.read('reservations')]).includes('alpha'), false)
    })

    test('他人の予約の cancel は unresolved_reference になり、予約も在庫も変わらない', async () => {
      const { definition } = assemble()
      const alphaSession = definition.connect(alpha)
      const betaSession = definition.connect(beta)
      await collect(alphaSession.invoke('reserve', { slot: 'morning', quantity: 1 }))

      const last = await lastOf(betaSession.invoke('cancel', { reservation: 'hold-1' }))

      assert.equal(last.error.code, 'unresolved_reference')
      assert.equal(betaSession.can('cancel', { reservation: 'hold-1' }), false)
      assert.equal(alphaSession.can('cancel', { reservation: 'hold-1' }), true)
      assert.equal(alphaSession.read('reservations').value[0].status, 'held')
      assert.equal(morning(alphaSession).available, 2)
    })

    test('他人が取り消して戻した在庫は、別の呼び出し元が予約できる', async () => {
      const { definition } = assemble()
      const alphaSession = definition.connect(alpha)
      const betaSession = definition.connect(beta)
      await collect(alphaSession.invoke('reserve', { slot: 'morning', quantity: 3 }))
      await collect(alphaSession.invoke('cancel', { reservation: 'hold-1' }))

      const last = await lastOf(betaSession.invoke('reserve', { slot: 'morning', quantity: 3 }))

      assert.equal(last.value.status, 'held')
      assert.equal(morning(betaSession).available, 0)
    })

    test('タイマーによる期限切れは、購読しているセッションへ通知される', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      let notices = 0
      definition.connect(beta).subscribe(() => { notices += 1 })

      advance(HOLD_DURATION_IN_MS)
      await tick()

      assert.equal(notices, 1)
    })
  })

  describe('期限', () => {
    test('期限を過ぎても、読むだけでは期限切れにならない', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))

      advance(HOLD_DURATION_IN_MS + 1)

      assert.equal(morning(session).available, 2)
      assert.equal(session.read('reservations').value[0].status, 'held')
      await tick()
      assert.equal(morning(session).available, 3)
      assert.equal(session.read('reservations').value[0].status, 'expired')
    })

    test('期限の1ミリ秒前にタイマーが呼んでも、予約は保たれる', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))

      advance(HOLD_DURATION_IN_MS - 1)
      await tick()

      assert.equal(session.read('reservations').value[0].status, 'held')
      assert.equal(morning(session).available, 2)
    })

    test('期限切れになるのは期限を過ぎた仮予約だけで、取消済みの在庫を二重に戻さない', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      await collect(session.invoke('cancel', { reservation: 'hold-1' }))
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      advance(HOLD_DURATION_IN_MS - 1)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))

      advance(1)
      await tick()

      assert.deepEqual(session.read('reservations').value.map((held) => held.status), ['cancelled', 'expired', 'held'])
      assert.equal(morning(session).available, 2)
    })

    test('期限切れになった予約の cancel は unavailable になり、在庫を二重に戻さない', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      advance(HOLD_DURATION_IN_MS)
      await tick()

      const last = await lastOf(session.invoke('cancel', { reservation: 'hold-1' }))

      assert.equal(last.error.code, 'unavailable')
      assert.equal(morning(session).available, 3)
    })

    test('期限切れの操作は、外から呼ぶと not_presented になる', async () => {
      const { definition, advance } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      advance(HOLD_DURATION_IN_MS)

      const last = await lastOf(session.invoke('expire'))

      assert.equal(last.error.code, 'not_presented')
      assert.equal(session.read('reservations').value[0].status, 'held')
    })
  })

  describe('結果が、ものである操作（reserve と cancel の結果は、予約）', () => {
    test('reserve と cancel の表現は、結果が予約（もの）であることを読めて、結果を渡せる操作は、どちらも cancel の reservation', () => {
      for (const caller of [alpha, anonymous]) {
        const views = assemble().definition.connect(caller).describe()
        const viewOf = (/** @type {string} */ name) => views.find((view) => view.name === name)
        const made = { entity: 'reservation', key: 'id', many: false }

        assert.deepEqual([resultOf(viewOf('reserve')), resultOf(viewOf('cancel')), viewOf('reserve').itemOf, viewOf('cancel').itemOf], [made, made, null, null])
        assert.deepEqual(takersOf(views, viewOf('reserve')), [{ operation: 'cancel', field: 'reservation' }])
        assert.deepEqual(takersOf(views, viewOf('cancel')), [{ operation: 'cancel', field: 'reservation' }])
      }
    })

    test('reserve と cancel の結果の JSON Schema は、自分の予約の要素の JSON Schema に、方言の印を付けたものと、同じ文字列になる', () => {
      const views = assemble().definition.connect(alpha).describe()
      const expected = JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...views.find((view) => view.name === 'reservations').schema.items })

      assert.equal(JSON.stringify(views.find((view) => view.name === 'reserve').yields), expected)
      assert.equal(JSON.stringify(views.find((view) => view.name === 'cancel').yields), expected)
      assert.equal(expected.includes('"title":"予約ID"'), true, '比べる中身に、項目の表示名が入っている')
    })

    test('reserve の結果の id を、cancel の reservation に渡すと、取消せる', async () => {
      const session = assemble().definition.connect(alpha)

      const reserved = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 1 }))

      assert.deepEqual(await lastOf(session.invoke('cancel', { reservation: reserved.value.id })), { last: true, value: { id: 'hold-1', slot: 'morning', quantity: 1, status: 'cancelled' } })
    })
  })

  describe('先に済ませる操作（状態に依る実行条件が無いので、無い）', () => {
    test('期限切れになった予約の cancel（指したものの条件）と、身元の無い reserve（呼び出し元に依る条件。変えられる状態が、依存先に無い）のエラーには、先に済ませる操作が添えられない', async () => {
      const { definition, advance, tick } = assemble()
      const session = definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      advance(HOLD_DURATION_IN_MS)
      await tick()

      const expired = await lastOf(session.invoke('cancel', { reservation: 'hold-1' }))
      assert.deepEqual({ ...expired.error, issues: expired.error.issues.map((issue) => issue.path) }, { code: 'unavailable', message: '指したものは、条件「状態 が 仮予約中」に合いません', issues: [['reservation', 'status']] })
      assert.deepEqual(await lastOf(definition.connect(anonymous).invoke('reserve', { slot: 'morning', quantity: 1 })), { last: true, error: { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' } })
    })

    test('どの操作の表現も、先に済ませる操作を持たない', () => {
      const operations = assemble().definition.connect(alpha).describe().filter((view) => view.type === 'operation')

      assert.ok(operations.length >= 2)
      assert.deepEqual(operations.filter((view) => view.first.length > 0), [])
    })
  })

  describe('呼び出し元に依る条件（試し書き 第4版: caller を依存先にした derived）', () => {
    test('取消の入力の条件は、呼び出し元ごとに違う。身元の無い呼び出し元には、どれにも合わない、と出る。ほかの呼び出し元の身元は、どこにも出ない', async () => {
      const { definition } = assemble()
      await collect(definition.connect(alpha).invoke('reserve', { slot: 'morning', quantity: 1 }))
      /** @param {object} caller @returns {unknown} 取消の、予約を指す入力の、その呼び出し元への条件 */
      const conditionFor = (caller) => narrowingsOf(definition.connect(caller).describe().find((view) => view.name === 'cancel').refs.reservation.condition)
      const held = { key: 'status', kind: 'equals', value: 'held' }

      assert.deepEqual(conditionFor(alpha), [held, { key: 'owner', kind: 'equals', value: 'alpha' }])
      assert.deepEqual(conditionFor(beta), [held, { key: 'owner', kind: 'equals', value: 'beta' }])
      assert.deepEqual(conditionFor(anonymous), [held, { kind: 'none' }])
      const session = definition.connect(beta)
      assert.equal(JSON.stringify([session.describe(), session.read('reservations'), session.candidates('cancel', 'reservation')]).includes('alpha'), false)
    })

    test('持ち主は、ものの形に書いてある（条件に書くため）が、外へ出さない項目なので、状態の表現にも、値にも、結果にも出ない。取消の入力の条件にだけ、項目の名前と、自分の身元が出る', async () => {
      const session = assemble().definition.connect(alpha)
      const reserved = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      const views = session.describe()

      assert.equal(JSON.stringify([views.filter((view) => view.type === 'state'), views.map((view) => view.yields ?? null), reserved, session.read('reservations')]).includes('owner'), false)
      assert.deepEqual(views.find((view) => view.name === 'cancel').input.properties.reservation['x-entity-condition'].allOf[1], { type: 'object', properties: { owner: { type: 'string', const: 'alpha' } }, required: ['owner'] })
    })

    test('アプリ内部からの期限切れ（身元の無い呼び出し）は、呼び出し元に依る条件を持たないので、だれの予約でも、期限切れにできる', async () => {
      const { definition, advance, tick } = assemble()
      await collect(definition.connect(alpha).invoke('reserve', { slot: 'morning', quantity: 1 }))
      await collect(definition.connect(beta).invoke('reserve', { slot: 'afternoon', quantity: 1 }))

      advance(HOLD_DURATION_IN_MS)
      await tick()

      assert.deepEqual([definition.connect(alpha).read('reservations').value[0].status, definition.connect(beta).read('reservations').value[0].status], ['expired', 'expired'])
    })
  })

  describe('身元のない呼び出し元', () => {
    test('reserve は、呼び出し元のせいの断り（not_permitted。第6版: 前は unavailable）になり、在庫は変わらない', async () => {
      const session = assemble().definition.connect(anonymous)

      const last = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 1 }))

      assert.deepEqual(last.error, { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' })
      assert.equal(session.can('reserve', { slot: 'morning' }), false)
      assert.equal(morning(session).available, 3)
    })

    test('空き枠は読めるが、自分の予約は常に空で、他人の予約は見えない', async () => {
      const { definition } = assemble()
      await collect(definition.connect(alpha).invoke('reserve', { slot: 'morning', quantity: 1 }))
      const session = definition.connect(anonymous)

      assert.equal(morning(session).available, 2)
      assert.deepEqual(session.read('reservations').value, [])
      assert.equal((await lastOf(session.invoke('cancel', { reservation: 'hold-1' }))).error.code, 'unresolved_reference')
    })
  })

  describe('不正な入力と失敗', () => {
    test('取消済みの予約をもう一度 cancel すると unavailable になり、在庫を二重に戻さない', async () => {
      const session = assemble().definition.connect(alpha)
      await collect(session.invoke('reserve', { slot: 'morning', quantity: 1 }))
      await collect(session.invoke('cancel', { reservation: 'hold-1' }))

      const last = await lastOf(session.invoke('cancel', { reservation: 'hold-1' }))

      assert.equal(last.error.code, 'unavailable')
      assert.equal(session.can('cancel', { reservation: 'hold-1' }), false)
      assert.equal(morning(session).available, 3)
    })

    describe('数量が1以上の整数でない reserve は invalid_input になり、在庫は変わらない', () => {
      for (const quantity of [0, -1, 1.5, '1', null]) {
        test(`数量 ${JSON.stringify(quantity)}`, async () => {
          const session = assemble().definition.connect(alpha)

          const last = await lastOf(session.invoke('reserve', { slot: 'morning', quantity }))

          assert.equal(last.error.code, 'invalid_input')
          assert.deepEqual(last.error.issues.map((issue) => issue.path), [['quantity']])
          assert.equal(morning(session).available, 3)
          assert.deepEqual(session.read('reservations').value, [])
        })
      }
    })

    test('在庫を超える数量の reserve は failed になり、在庫も予約も変わらない', async () => {
      const session = assemble().definition.connect(alpha)

      const last = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 4 }))

      assert.deepEqual(last, { last: true, error: { code: 'failed', message: '在庫が足りません' } })
      assert.equal(morning(session).available, 3)
      assert.deepEqual(session.read('reservations').value, [])
    })

    test('在庫ちょうどの数量は予約できる', async () => {
      const session = assemble().definition.connect(alpha)

      const last = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 3 }))

      assert.equal(last.value.status, 'held')
      assert.equal(morning(session).available, 0)
    })

    test('存在しない枠の reserve は unresolved_reference になる', async () => {
      const session = assemble().definition.connect(alpha)

      assert.equal((await lastOf(session.invoke('reserve', { slot: 'night', quantity: 1 }))).error.code, 'unresolved_reference')
    })

    test('改訂番号を添えた reserve は、宣言していない入力として invalid_input になる', async () => {
      const session = assemble().definition.connect(alpha)

      const last = await lastOf(session.invoke('reserve', { slot: 'morning', quantity: 1, expectedRevision: 0 }))

      assert.equal(last.error.code, 'invalid_input')
      assert.deepEqual(last.error.issues.map((issue) => issue.path), [['expectedRevision']])
    })
  })
})
