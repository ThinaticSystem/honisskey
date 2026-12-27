import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createInfra } from './infra.js'

/** テストの指示で中断を伝えられる signal */
const controller = () => new AbortController()

describe('job のインフラ層（模擬ワーカー）', () => {
  test('ID は job-1 から順に付く', () => {
    const infra = createInfra()

    assert.deepEqual([infra.nextId(), infra.nextId()], ['job-1', 'job-2'])
  })

  test('一歩は、決めた時間のあとで advanced になる', async () => {
    const { worker } = createInfra({ stepDurationInMs: 20 })
    const startedAt = performance.now()

    const outcome = await worker.step('job-1', controller().signal)

    assert.equal(outcome, 'advanced')
    assert.ok(performance.now() - startedAt >= 15)
  })

  test('待っているあいだに中断を伝えると、残りの時間を待たずに cancelled になる', async () => {
    const { worker } = createInfra({ stepDurationInMs: 60_000 })
    const stop = controller()

    const pending = worker.step('job-1', stop.signal)
    stop.abort()

    assert.equal(await pending, 'cancelled')
  })

  test('すでに中断が伝わっている signal なら、すぐに cancelled になる', async () => {
    const { worker } = createInfra({ stepDurationInMs: 60_000 })
    const stop = controller()
    stop.abort()

    assert.equal(await worker.step('job-1', stop.signal), 'cancelled')
  })

  test('一歩が終わったあとで中断を伝えても、その一歩は advanced のままで、次の一歩が cancelled になる', async () => {
    const { worker } = createInfra({ stepDurationInMs: 5 })
    const stop = controller()

    const first = await worker.step('job-1', stop.signal)
    stop.abort()

    assert.equal(first, 'advanced')
    assert.equal(await worker.step('job-1', stop.signal), 'cancelled')
  })
})
