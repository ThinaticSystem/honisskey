/**
 * 要求を減らす仕組み（試し書き: 語の一式・段 4a）の仕様を確かめるための、小さな宣言。core/app.stage4a.test.js と adapter/stale.test.js が使う。
 * 外から読む一覧（引数なし。条件の掛かる値が、一覧の項目そのものにある）、ものを指す引数の状態、ものの別の形を読む状態、ものを中に持つもの、外から届く変化を受ける口を持つ。
 */
import { z } from 'zod'
import { app, check, operation, present, refusalKind, refuse, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

/**
 * 倉庫。箱の一覧（引数なし。封をしたかは、一覧の項目そのものの値）、箱の中身（引数は、箱）、箱の鍵（箱の、別の形）、伝票（箱を中に持つ）。
 * @typedef {{ id: string, name: string, sealed: boolean, weight: number }} Box
 * @typedef {object} World
 * @property {string[]} calls 読む関数と、run が、呼ばれた記録
 * @property {Box[]} boxes サーバーにある箱
 * @property {Set<string>} locked 鍵を掛けた箱の id
 * @property {Map<string, string[]>} contents 箱の id から、中身へ
 * @property {'refuse' | 'throw' | null} failing 封をする操作が、サーバーで断られる（refuse）か、失敗する（throw）か。null なら、通る
 * @property {boolean} shut 真なら、箱の一覧の読みが、断られる
 * @property {(() => void)[]} held 箱の一覧の読みを、止めておく口。hold が真のあいだ、読みは、ここに入れた関数が呼ばれるまで、返らない
 * @property {boolean} hold
 * @property {Map<string, (change?: { value: unknown }) => void>} tells 外から届く変化を受ける口（状態の名前と引数から）
 */

/** @returns {World} */
export const worldOf = () => ({
  calls: [],
  boxes: [{ id: 'b1', name: '赤い箱', sealed: false, weight: 3 }, { id: 'b2', name: '青い箱', sealed: true, weight: 12 }],
  locked: new Set(),
  contents: new Map([['b1', ['皿']], ['b2', ['本']]]),
  failing: null,
  shut: false,
  held: [],
  hold: false,
  tells: new Map(),
})

export const warehouse = app('warehouse', (/** @type {World} */ world) => {
  const box = entity('box', fields({ id: id('箱ID'), name: z.string().meta({ title: '名前' }), sealed: z.boolean().meta({ title: '封をした' }), weight: z.number().meta({ title: '重さ' }) }), { name: (one) => one.name })
  const boxLock = entity(box, fields({ id: id('箱ID'), locked: z.boolean().meta({ title: '鍵を掛けた' }) }))
  const slip = entity('slip', fields({ id: id('伝票ID'), box }))

  const boxes = state('boxes', z.array(box), {
    read: async () => {
      world.calls.push('boxes')
      if (world.shut) throw refuse(refusalKind.unavailable, { message: '倉庫は、閉まっています' })
      const read = world.boxes.map((one) => ({ ...one }))
      if (world.hold) await new Promise((resolve) => { world.held.push(() => { resolve(null) }) })
      return read
    },
    watch: (_input, tell) => {
      world.tells.set('boxes', tell)
      return () => { world.tells.delete('boxes') }
    },
  })
  const slips = state('slips', z.array(slip), {
    read: async () => {
      world.calls.push('slips')
      return world.boxes.map((one) => ({ id: `slip-${one.id}`, box: { ...one } }))
    },
  })
  const contents = state('contents', z.array(z.string()), {
    input: fields({ box: ref(box, '箱') }),
    read: async ({ box: pointed }) => {
      world.calls.push(`contents ${pointed.id}`)
      return world.contents.get(pointed.id) ?? []
    },
    watch: ({ box: pointed }, tell) => {
      world.tells.set(`contents ${pointed.id}`, tell)
      return () => { world.tells.delete(`contents ${pointed.id}`) }
    },
  })
  const lock = state('lock', boxLock, {
    input: fields({ box: ref(box, '箱') }),
    read: async ({ box: pointed }) => {
      world.calls.push(`lock ${pointed.id}`)
      return { id: pointed.id, locked: world.locked.has(pointed.id) }
    },
  })

  /** @param {unknown} input @returns {Box} */
  const boxOf = (input) => /** @type {{ box: Box }} */ (input).box
  const seal = operation('seal', {
    input: fields({ box: ref(box, '箱', z.object({ sealed: z.literal(false) })) }),
    changes: [boxes],
    ensures: { box: z.object({ sealed: z.literal(true) }) },
    run: (input) => {
      world.calls.push(`seal ${boxOf(input).id}`)
      if (world.failing === 'refuse') throw refuse(refusalKind.unavailable, { message: 'いまは、封をできません' })
      if (world.failing === 'throw') throw new Error('途中で失敗しました')
      world.boxes = world.boxes.map((one) => (one.id === boxOf(input).id ? { ...one, sealed: true } : one))
    },
  })
  const unseal = operation('unseal', {
    input: fields({ box: ref(box, '箱', z.object({ sealed: z.literal(true) })) }),
    changes: [boxes],
    ensures: { box: z.object({ sealed: z.literal(false) }) },
    run: (input) => {
      world.calls.push(`unseal ${boxOf(input).id}`)
      world.boxes = world.boxes.map((one) => (one.id === boxOf(input).id ? { ...one, sealed: false } : one))
    },
  })
  const rename = operation('rename', {
    input: fields({ box: ref(box, '箱'), name: z.string().meta({ title: '名前' }) }),
    changes: [boxes],
    run: (input) => {
      world.calls.push(`rename ${boxOf(input).id}`)
      world.boxes = world.boxes.map((one) => (one.id === boxOf(input).id ? { ...one, name: /** @type {{ name: string }} */ (input).name } : one))
    },
  })
  const carry = operation('carry', {
    input: fields({ box: ref(box, '箱', check('軽い', (/** @type {Box} */ one) => one.weight < 10)) }),
    changes: [],
    run: (input) => { world.calls.push(`carry ${boxOf(input).id}`) },
  })
  const discard = operation('discard', {
    input: fields({ box: ref(box, '箱') }),
    changes: [boxes],
    run: (input) => {
      world.calls.push(`discard ${boxOf(input).id}`)
      world.boxes = world.boxes.filter((one) => one.id !== boxOf(input).id)
    },
  })
  const lockBox = operation('lockBox', {
    input: fields({ box: ref(boxLock, '箱', z.object({ locked: z.literal(false) })) }),
    changes: [lock],
    ensures: { box: z.object({ locked: z.literal(true) }) },
    run: (input) => {
      world.calls.push(`lockBox ${boxOf(input).id}`)
      world.locked.add(boxOf(input).id)
    },
  })
  const put = operation('put', {
    input: fields({ box: ref(box, '箱'), item: z.string().meta({ title: '入れるもの' }) }),
    changes: [contents],
    run: (input) => {
      world.calls.push(`put ${boxOf(input).id}`)
      world.contents.set(boxOf(input).id, [...(world.contents.get(boxOf(input).id) ?? []), /** @type {{ item: string }} */ (input).item])
    },
  })
  const empty = operation('empty', {
    input: fields({ slip: ref(slip, '伝票') }),
    changes: [contents],
    run: (input) => {
      const pointed = /** @type {{ slip: { box: Box } }} */ (input).slip.box
      world.calls.push(`empty ${pointed.id}`)
      world.contents.set(pointed.id, [])
    },
  })
  const sweep = operation('sweep', { changes: [contents], run: () => { world.calls.push('sweep') } })

  present(boxes, { name: '箱' })
  present(slips, { name: '伝票' })
  present(contents, { name: '中身' })
  present(lock, { name: '鍵' })
  present(seal, { name: '封をする' })
  present(unseal, { name: '封を解く' })
  present(rename, { name: '名前を変える' })
  present(carry, { name: '運ぶ' })
  present(discard, { name: '捨てる' })
  present(lockBox, { name: '鍵を掛ける' })
  present(put, { name: '入れる' })
  present(empty, { name: '空にする' })
  present(sweep, { name: '掃く' })
})
