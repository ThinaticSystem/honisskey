/**
 * reservation の関係（relations.js）から決まる配置の仕様。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { reservation } from './app.js'
import { reservationArranged } from './relations.js'

const infra = () => ({ clock: () => 0, nextId: () => 'hold-1', every: () => {} })

describe('reservation の関係と配置', () => {
  for (const kind of /** @type {const} */ (['person', 'agent', 'machine'])) {
    test(`${kind}: 区画は 空き枠・自分の予約 の順で、名前はそれぞれの一覧から借り、どちらも ためにある・待たれている・役目を果たし終えた にならず、仮予約と取消は一覧の各項目に付いて、主な操作は無い`, () => {
      const plainZone = { supporting: false, awaited: false, fulfilled: false, primary: null, emphasized: false }

      assert.deepEqual(reservationArranged(infra()).connect({ kind, client: null, identity: 'alpha' }).arrange(), [
        { name: '空き枠', nameFrom: 'slots', ...plainZone, items: [{ name: 'slots', attached: [{ name: 'reserve', at: 'each' }] }] },
        { name: '自分の予約', nameFrom: 'reservations', ...plainZone, items: [{ name: 'reservations', attached: [{ name: 'cancel', at: 'each' }] }] },
      ])
    })
  }

  test('関係を付けない組み立て（app.js の関数）は、配置を持たない', () => {
    assert.equal(reservation(infra()).connect({ kind: 'person', client: null, identity: null }).arrange(), null)
  })
})
