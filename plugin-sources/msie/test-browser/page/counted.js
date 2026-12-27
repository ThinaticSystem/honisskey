/**
 * テスト用のページ: 1回の描画のあいだに、derived の条件の関数が何回走り、宣言の条件の確かめが何回起きるかを、数えるための小さな定義。題材を持たない。
 * 箱（もの）が6つ。箱（boxes）は、すべて見える。自分の箱（own）は、持ち主が自分のものだけ（where に、呼び出し元に依る derived）。
 * 開ける（open）は、自分の箱だけ（呼び出し元に依る derived）。積む（stack）は、重さが上限以下の箱だけ（状態に依る derived）。
 * 条件が読む項目（holder・weight）は、外へ出さない項目（writeOnly）で、読まれた回数を数える（表示のためには、読まれない）。
 * testControl.counts は、数えた回数。idle は、何も変えない操作（通知だけが出て、描き直される）。raise は、上限を上げる操作。
 */
import { z } from 'zod'
import { app, caller, derived, operation, present, state } from '../../core/index.js'
import { entity, fields, id, ref } from '../../schema/zod.js'
import { start } from './observe.js'

const counts = { mine: 0, fitting: 0, holderReads: 0, weightReads: 0 }

const box = entity('countedBox', fields({
  id: id('箱ID'),
  owner: z.string().meta({ title: '持ち主' }),
  holder: z.string().meta({ title: '持ち主（条件用）', writeOnly: true }),
  weight: z.int().meta({ title: '重さ（条件用）', writeOnly: true }),
}))

/** @param {string} name @param {string} owner @param {number} weight */
const boxOf = (name, owner, weight) => ({
  id: name,
  owner,
  get holder() {
    counts.holderReads += 1
    return owner
  },
  get weight() {
    counts.weightReads += 1
    return weight
  },
})

const counted = app('counted', () => {
  const items = [boxOf('a1', 'alpha', 1), boxOf('a2', 'alpha', 7), boxOf('a3', 'alpha', 3), boxOf('b1', 'beta', 2), boxOf('b2', 'beta', 8), boxOf('b3', 'beta', 4)]
  let max = 5
  const limit = state('limit', z.int().meta({ title: '上限' }), { read: () => max })
  const mine = derived([caller], ([who]) => {
    counts.mine += 1
    return who.identity === null ? z.never() : z.object({ holder: z.literal(who.identity) })
  })
  const fitting = derived([limit], ([now]) => {
    counts.fitting += 1
    return z.object({ weight: z.int().max(/** @type {number} */ (now)) })
  })
  present(state('boxes', z.array(box), { read: () => items }), { name: '箱' })
  present(state('own', z.array(box), { read: () => items }), { name: '自分の箱', where: mine })
  present(limit, { name: '上限' })
  present(operation('open', { input: fields({ box: ref(box, '箱', mine) }), changes: [], run: () => {} }), { name: '開ける' })
  present(operation('stack', { input: fields({ box: ref(box, '箱', fitting) }), changes: [], run: () => {} }), { name: '積む' })
  present(operation('idle', { changes: [], run: () => {} }), { name: '何も変えない' })
  present(operation('raise', { changes: [limit], run: () => { max = 9 } }), { name: '上限を上げる' })
})

globalThis.testControl = { counts: () => ({ ...counts }) }
globalThis.started = start(counted(undefined))
