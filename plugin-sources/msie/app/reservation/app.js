/**
 * 共有枠の仮予約の宣言。空き枠、自分の予約、仮予約、取消、期限切れ。
 * 時計・ID・タイマーはインフラ層のポートが担う。
 * 試し書き: 枠と予約は、もの（仮の名前 entity）。仮予約は枠を、取消は予約を指し、取り消せる予約の条件は、予約を指す入力に書く。
 * 試し書き（第4版）: 呼び出し元に依る条件は、caller を依存先にした derived で書く。身元のある呼び出しだけ仮予約できること（signedIn）と、
 * 持ち主が呼び出し元である予約だけが見えて、取り消せること（mine。形を狭めたスキーマを返す derived）。関数の when と、関数の where は、無い。
 */
import { z } from 'zod'
import { app, caller, derived, state, operation, present } from '../../core/index.js'
import { choice, entity, fields, id, ref } from '../../schema/zod.js'

const HOLD_DURATION_IN_MS = 60_000
const EXPIRY_CHECK_INTERVAL_IN_MS = 1_000

/**
 * @typedef {object} ReservationInfra
 * @property {() => number} clock 現在時刻（ミリ秒）
 * @property {() => string} nextId 予約ごとに重ならない ID
 * @property {(intervalInMs: number, callback: () => Promise<unknown>) => void} every
 *   callback を一定間隔で呼び続けるタイマー。callback の Promise は拒否されない
 */

/**
 * @typedef {{ id: string, label: string, available: number }} Slot
 * @typedef {{ id: string, slot: string, quantity: number, status: 'held' | 'cancelled' | 'expired',
 *   owner: string, expiresAt: number }} Held expiresAt はスキーマに書かないので外へ出ない。owner は、外へ出さない項目（writeOnly）として書く
 */

export const reservation = app('reservation', (/** @type {ReservationInfra} */ { clock, nextId, every }) => {
  const slot = entity('slot', fields({
    id: id('枠ID'),
    label: z.string().meta({ title: '時間枠' }),
    available: z.int().min(0).meta({ title: '空き' }),
  }))
  const held = entity('reservation', fields({
    id: id('予約ID'),
    slot: z.string().meta({ title: '枠' }),
    quantity: z.int().meta({ title: '数量' }),
    status: choice('状態', { held: '仮予約中', cancelled: '取消済み', expired: '期限切れ' }),
    // 持ち主は、条件（mine）に書くので、ものの形に要る。writeOnly の項目は、状態にも結果にも出ない
    owner: z.string().meta({ title: '持ち主', writeOnly: true }),
  }))

  /** @type {Slot[]} */
  const slotItems = [{ id: 'morning', label: '午前', available: 3 }, { id: 'afternoon', label: '午後', available: 2 }]
  /** @type {Held[]} */
  const heldItems = []

  const slots = state('slots', z.array(slot), { read: () => slotItems })
  const reservations = state('reservations', z.array(held), { read: () => heldItems })

  // 身元の無い呼び出し元の予約は、誰の予約か区別できないので受け付けない
  const signedIn = derived([caller], ([who]) => who.identity !== null)
  // 自分の予約: 持ち主が、呼び出し元である予約。身元の無い呼び出し元には、どの予約も合わない
  const mine = derived([caller], ([who]) => (who.identity === null ? z.never() : z.object({ owner: z.literal(who.identity) })))

  const reserve = operation('reserve', {
    input: fields({ slot: ref(slot, '枠'), quantity: z.int().min(1).meta({ title: '数量' }) }),
    when: signedIn,
    changes: [slot, held],
    yields: held,
    run: (input, { identity }) => {
      const chosen = /** @type {Slot} */ (input.slot)
      const quantity = /** @type {number} */ (input.quantity)
      if (chosen.available < quantity) throw new Error('在庫が足りません')
      chosen.available -= quantity
      // when: signedIn が、身元のあることを確かめている
      /** @type {Held} */
      const item = { id: nextId(), slot: chosen.id, quantity, status: 'held', owner: /** @type {string} */ (identity), expiresAt: clock() + HOLD_DURATION_IN_MS }
      heldItems.push(item)
      return item
    },
  })
  const cancel = operation('cancel', {
    input: fields({ reservation: ref(held, '予約', z.object({ status: z.literal('held') }), mine) }),
    changes: [slot, held],
    yields: held,
    run: (input) => release(/** @type {Held} */ (input.reservation), 'cancelled'),
  })
  const expire = operation('expire', {
    changes: [slot, held],
    run: () => {
      const nowInMs = clock()
      for (const item of heldItems) {
        if (item.status === 'held' && item.expiresAt <= nowInMs) release(item, 'expired')
      }
    },
  })

  /**
   * @param {Held} item
   * @param {'cancelled' | 'expired'} status
   */
  function release(item, status) {
    item.status = status
    const released = slotItems.find((candidate) => candidate.id === item.slot)
    if (released !== undefined) released.available += item.quantity
    return item
  }

  present(slots, { name: '空き枠' })
  present(reservations, { name: '自分の予約', where: mine })
  present(reserve, { name: '仮予約する' })
  present(cancel, { name: '自分の予約を取消' })

  // 期限切れは誰にも present せず、タイマーだけが内部から呼ぶ
  every(EXPIRY_CHECK_INTERVAL_IN_MS, () => expire.invoke())
})
