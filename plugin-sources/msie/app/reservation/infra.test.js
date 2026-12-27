import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createInfra } from './infra.js'
import { reservation } from './app.js'

describe('reservation のインフラ層', () => {
  test('時計は現在時刻（ミリ秒）を返し、ID は hold-1 から順に付く', () => {
    const infra = createInfra()
    const before = Date.now()

    const now = infra.clock()

    assert.ok(now >= before && now <= Date.now())
    assert.deepEqual([infra.nextId(), infra.nextId()], ['hold-1', 'hold-2'])
  })

  test('every は、間隔ごとに callback を呼び続ける', async () => {
    let calls = 0
    const reached = Promise.withResolvers()
    // every のタイマーはプロセスを引き止めないので、待つあいだはテストの側で引き止める
    const keepAlive = setTimeout(() => {}, 5_000)

    createInfra().every(5, () => {
      calls += 1
      if (calls === 3) reached.resolve()
    })
    await reached.promise.finally(() => { clearTimeout(keepAlive) })

    assert.ok(calls >= 3)
  })

  test('渡したポートだけを差し替え、残りは既定のままにする', () => {
    const infra = createInfra({ clock: () => 42 })

    assert.equal(infra.clock(), 42)
    assert.equal(infra.nextId(), 'hold-1')
  })

  test('時計とタイマーを偽物にすると、期限切れを時間を待たずに確かめられる', async () => {
    let nowInMs = 0
    let tick = null
    const definition = reservation(createInfra({ clock: () => nowInMs, every: (_intervalInMs, callback) => { tick = callback } }))
    const session = definition.connect({ kind: 'machine', client: null, identity: 'alpha' })
    for await (const element of session.invoke('reserve', { slot: 'morning', quantity: 1 })) assert.equal(element.value.id, 'hold-1')

    nowInMs = 60_000
    await tick()

    assert.equal(session.read('reservations').value[0].status, 'expired')
  })
})
