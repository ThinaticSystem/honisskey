/**
 * 試し書き（第5版）: derived で書いた条件（ref(もの, 表示名, ...条件) の条件と、present(一覧の状態, { where })）が、
 * その操作（一覧）を present している相手に、見せていない状態に依ると、組み立てのときの例外になることの仕様。
 * 表示指示（present）のない状態は非公開なので、その値が、条件（表現と、断る文言）を通して外へ出ないようにする。
 * 作者は、その状態を、その相手にも present するか、操作（一覧）を、その相手に present しないかを選ぶ。呼び出し元自身の値（caller）は、対象外。
 * 対象外のもの（実行条件 when の derived、check の関数）から、見せていない値が読めることも、ここに、起きるとおりに書く。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { actor, app, caller, check, derived, narrowingsOf, operation, present, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const box = entity('shownBox', fields({ id: id('箱ID'), owner: z.string().meta({ title: '持ち主' }), size: z.int().meta({ title: '大きさ' }) }))
/** 箱は2つ（持ち主が alpha・beta。大きさ 3・8） */
const boxes = () => [{ id: 'a1', owner: 'alpha', size: 3 }, { id: 'b1', owner: 'beta', size: 8 }]

const person = { kind: 'person', client: null, identity: 'alpha' }
const agent = { kind: 'agent', client: null, identity: 'robot' }

/** @param {import('./app.js').StateHandle} limit @returns {import('./app.js').Derived<z.ZodType>} 大きさが、その状態の値以下、という条件 */
const within = (limit) => derived([limit], ([max]) => z.object({ size: z.int().max(/** @type {number} */ (max)) }))
/** @param {import('./app.js').Derived<z.ZodType> | import('./app.js').Check<{ size: number }>} condition @returns {z.ZodType} 箱を1つ指す入力 */
const pointing = (condition) => fields({ box: ref(box, '箱', condition) })

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('./app.js').Session} session @returns {unknown} 積む操作の、箱を指す入力の、表現に出ている条件の狭め方 */
function shown(session) {
  const view = session.describe().find((candidate) => candidate.name === 'stack')
  assert.ok(view?.type === 'operation')
  return narrowingsOf(/** @type {import('./standard.js').JsonSchema} */ (/** @type {import('./app.js').EntityRefView} */ (view.refs.box).condition))
}

/**
 * 棚。積む（stack）は、大きさが上限（limit。4）以下の箱だけを指せる。上限と、積む操作を、だれに present するかは、引数で決める。
 * @param {object} [options]
 * @param {readonly import('./app.js').ActorKind[] | null} [options.limitTo] 上限を present する相手（null は全種類）。省くと、だれにも present しない
 * @param {readonly import('./app.js').ActorKind[] | null} [options.stackTo] 積む操作を present する相手
 * @param {boolean} [options.limitLast] 上限を、積む操作のあとに present するか
 */
const shelf = ({ limitTo, stackTo = null, limitLast = false } = {}) => app('shelf', () => {
  const limit = state('limit', z.int().meta({ title: '上限' }), { read: () => 4 })
  const showLimit = () => {
    if (limitTo !== undefined) present(limit, { name: '上限', to: limitTo })
  }
  if (!limitLast) showLimit()
  present(state('boxes', z.array(box), { read: boxes }), { name: '箱' })
  present(operation('stack', { input: pointing(within(limit)), changes: [], run: () => {} }), { name: '積む', to: stackTo })
  if (limitLast) showLimit()
})(undefined)

const LEAK = '条件が依る状態の値は、その相手の表現（入力の条件）と、断る文言に出ます'
const OWN_VALUE = '呼び出し元自身の値は、caller に依る derived で書けます'

describe('derived で書いた条件は、見せている状態にだけ依れる', () => {
  describe('基本', () => {
    test('条件が依る状態を、操作と同じ相手に present していれば、組み立てられ、条件は、その相手の表現に出る', () => {
      assert.deepEqual(shown(shelf({ limitTo: null }).connect(agent)), [{ key: 'size', kind: 'range', maximum: 4 }])
    })

    test('操作を先に present して、あとから状態を present しても、組み立てられる（確かめるのは、組み立ての終わり）', () => {
      assert.deepEqual(shown(shelf({ limitTo: null, limitLast: true }).connect(agent)), [{ key: 'size', kind: 'range', maximum: 4 }])
    })

    test('ref の条件が、だれにも present していない状態に依ると、組み立てのときに、どの操作の、どの入力の条件が、どの状態に依っていて、どの相手に見せていないかと、直し方を言う例外になる', () => {
      assert.throws(() => shelf(), {
        message: `operation stack の入力 box の条件（derived）は、状態 limit に依りますが、limit は、person・agent・machine に present していません。${LEAK}。limit を person・agent・machine にも present するか、stack を person・agent・machine に present しないようにします（present の to）。${OWN_VALUE}`,
      })
    })

    test('人にだけ present している状態に依る条件を、全種類に present した操作に書くと、見せていない相手（agent・machine）を言う例外になる。あとから present しても、同じ', () => {
      const message = `operation stack の入力 box の条件（derived）は、状態 limit に依りますが、limit は、agent・machine に present していません。${LEAK}。limit を agent・machine にも present するか、stack を agent・machine に present しないようにします（present の to）。${OWN_VALUE}`

      assert.throws(() => shelf({ limitTo: [actor.person] }), { message })
      assert.throws(() => shelf({ limitTo: [actor.person], limitLast: true }), { message })
    })

    test('直し方の1つ目: 操作を、その状態を見せている相手にだけ present する。見せていない相手には、操作が無い', async () => {
      const definition = shelf({ limitTo: [actor.person], stackTo: [actor.person] })

      assert.deepEqual(shown(definition.connect(person)), [{ key: 'size', kind: 'range', maximum: 4 }])
      assert.deepEqual([definition.connect(agent).describe().map((view) => view.name), await finish(definition.connect(agent), 'stack', { box: 'a1' })], [
        ['boxes'], { last: true, error: { code: 'not_presented', message: 'その名前の操作はありません' } },
      ])
    })

    test('present の where が、その一覧を present している相手に、見せていない状態に依ると、一覧の名前と、状態と、相手を言う例外になる', () => {
      const listed = () => app('listed', () => {
        const mode = state('mode', z.boolean(), { read: () => true })
        present(mode, { name: '厳しさ', to: [actor.person] })
        present(state('boxes', z.array(box), { read: boxes }), { name: '箱', where: derived([mode], ([on]) => (on === true ? z.object({ size: z.int().max(5) }) : null)) })
      })(undefined)

      assert.throws(listed, {
        message: `boxes の where（derived）は、状態 mode に依りますが、mode は、agent・machine に present していません。どの項目が見えるかから、その状態の値が読めます。mode を agent・machine にも present するか、boxes を agent・machine に present しないようにします（present の to）。${OWN_VALUE}`,
      })
    })
  })

  describe('対象外のもの', () => {
    test('caller だけに依る条件は、例外にならない（呼び出し元自身の値は、本人にしか出ない）。caller と、見せている状態の両方に依る条件も、組み立てられる', () => {
      const definition = app('owned', () => {
        const limit = state('limit', z.int().meta({ title: '上限' }), { read: () => 4 })
        const mine = derived([caller], ([who]) => (who.identity === null ? z.never() : z.object({ owner: z.literal(who.identity) })))
        const mineWithin = derived([caller, limit], ([who, max]) => z.object({ owner: z.literal(who.identity ?? ''), size: z.int().max(/** @type {number} */ (max)) }))
        present(limit, { name: '上限' })
        present(state('boxes', z.array(box), { read: boxes }), { name: '箱', where: mine })
        present(operation('stack', { input: fields({ box: ref(box, '箱', mine, mineWithin) }), changes: [], run: () => {} }), { name: '積む' })
      })(undefined)

      assert.deepEqual(definition.connect(person).candidates('stack', 'box'), ['a1'])
    })

    test('だれにも present していない操作（内部からだけ呼ぶもの）の条件は、見せていない状態に依れる', async () => {
      const session = app('inner', () => {
        const limit = state('limit', z.int().meta({ title: '上限' }), { read: () => 4 })
        const stack = operation('stack', { input: pointing(within(limit)), changes: [], run: () => {} })
        present(state('boxes', z.array(box), { read: boxes }), { name: '箱' })
        present(operation('viaHandle', {
          input: fields({ box: z.string() }),
          changes: [],
          yields: z.boolean(),
          run: async (input) => !('error' in await stack.invoke({ box: input.box })),
        }), { name: '内部から積む' })
      })(undefined).connect(agent)

      assert.deepEqual([await finish(session, 'viaHandle', { box: 'a1' }), await finish(session, 'viaHandle', { box: 'b1' })], [{ last: true, value: true }, { last: true, value: false }])
    })

    test('実行条件（when）の derived は、見せていない状態に依れる（値は、外へ出ない）。ただし、実行できるかの真偽と、断られるまでに通った回数から、見せていない値（残り 3）が読める', async () => {
      let remaining = 3
      const session = app('gated', () => {
        const quota = state('quota', z.int(), { read: () => remaining })
        present(operation('take', { when: derived([quota], ([left]) => /** @type {number} */ (left) > 0), changes: [quota], run: () => { remaining -= 1 } }), { name: '取る' })
      })(undefined).connect(agent)

      let taken = 0
      while (session.can('take')) {
        await finish(session, 'take')
        taken += 1
      }

      assert.deepEqual([session.read('quota').ok, taken], [false, 3])
    })

    test('check の関数が、見せていない値を読むのは、コアからは見えず、止められない。いま指せるものから、その値の範囲（3 以上、8 未満）が読める', () => {
      const hiddenLimit = 4
      const session = app('checked', () => {
        present(state('boxes', z.array(box), { read: boxes }), { name: '箱' })
        present(operation('stack', { input: pointing(check('上限以下', (/** @type {{ size: number }} */ found) => found.size <= hiddenLimit)), changes: [], run: () => {} }), { name: '積む' })
      })(undefined).connect(agent)

      assert.deepEqual(session.candidates('stack', 'box'), ['a1'])
    })
  })

  describe('導いた状態（read が derived）を通した依存', () => {
    /**
     * 積む操作の条件が、導いた状態 total（元の状態 base の2倍）に依る棚。
     * @param {{ base?: boolean, total?: boolean }} presented それぞれの状態を、present するか
     */
    const chained = (presented) => app('chained', () => {
      const base = state('base', z.int().meta({ title: '元の数' }), { read: () => 2 })
      const total = state('total', z.int().meta({ title: '上限' }), { read: derived([base], ([value]) => /** @type {number} */ (value) * 2) })
      if (presented.base === true) present(base, { name: '元の数' })
      if (presented.total === true) present(total, { name: '上限' })
      present(state('boxes', z.array(box), { read: boxes }), { name: '箱' })
      present(operation('stack', { input: pointing(within(total)), changes: [], run: () => {} }), { name: '積む' })
    })(undefined)

    test('条件が依る、導いた状態も、その元の状態も、present していなければ、元の状態までたどって、通った状態と、元の状態を言う例外になる', () => {
      assert.throws(() => chained({}), {
        message: `operation stack の入力 box の条件（derived）は、状態 total を通して、状態 base に依りますが、base は、person・agent・machine に present していません。${LEAK}。total か base を person・agent・machine にも present するか、stack を person・agent・machine に present しないようにします（present の to）。${OWN_VALUE}`,
      })
    })

    test('導いた状態を present していれば、元の状態を present していなくても、組み立てられる（作者が、導いた値を見せると決めている。条件に出るのは、その値）', () => {
      const session = chained({ total: true }).connect(agent)

      assert.deepEqual([session.read('total'), session.read('base').ok, shown(session)], [{ ok: true, value: 4 }, false, [{ key: 'size', kind: 'range', maximum: 4 }]])
    })

    test('導いた状態を present していなくても、元の状態を present していれば、組み立てられる（見えている値から決まる）', () => {
      assert.deepEqual(shown(chained({ base: true }).connect(agent)), [{ key: 'size', kind: 'range', maximum: 4 }])
    })
  })

  describe('where で絞って present している状態への依存', () => {
    test('条件が、where で絞って present している一覧に依ると、絞られて見えない項目の値が、条件から読めるので、例外になる', () => {
      const filtered = () => app('filtered', () => {
        const own = state('own', z.array(box), { read: boxes })
        // 自分の箱だけが見える一覧。条件は、絞る前の一覧（ほかの人の箱を含む）の、いちばん大きい箱の大きさを言う
        const largest = derived([own], ([items]) => z.object({ size: z.int().max(Math.max(.../** @type {{ size: number }[]} */ (items).map((item) => item.size))) }))
        present(own, { name: '自分の箱', where: derived([caller], ([who]) => (who.identity === null ? z.never() : z.object({ owner: z.literal(who.identity) }))) })
        present(operation('stack', { input: pointing(largest), changes: [], run: () => {} }), { name: '積む' })
      })(undefined)

      assert.throws(filtered, {
        message: 'operation stack の入力 box の条件（derived）は、状態 own に依りますが、own は、person・agent・machine に、where で絞って present しています。絞られて見えない項目の値が、条件から読めます。条件が依る値を、絞らずに present している状態に分けるか、stack を person・agent・machine に present しないようにします（present の to）',
      })
    })
  })

  describe('derived の入力（読むたびに形が決まる）の中の条件', () => {
    test('組み立てでは分からず、その入力を読んだときに、同じ文言で分かる（表現は例外、実行は failed、実行できるかは偽）', async () => {
      const session = app('varying', () => {
        const limit = state('limit', z.int().meta({ title: '上限' }), { read: () => 4 })
        const mode = state('mode', z.boolean(), { read: () => true })
        const fitting = within(limit)
        present(mode, { name: '厳しさ' })
        present(state('boxes', z.array(box), { read: boxes }), { name: '箱' })
        present(operation('stack', { input: derived([mode], () => pointing(fitting)), changes: [], run: () => {} }), { name: '積む' })
      })(undefined).connect(agent)
      const message = `operation stack の入力 box の条件（derived）は、状態 limit に依りますが、limit は、person・agent・machine に present していません。${LEAK}。limit を person・agent・machine にも present するか、stack を person・agent・machine に present しないようにします（present の to）。${OWN_VALUE}`

      assert.throws(() => session.describe(), { message })
      assert.deepEqual([await finish(session, 'stack', { box: 'a1' }), session.can('stack', { box: 'a1' })], [{ last: true, error: { code: 'failed', message } }, false])
    })
  })
})
