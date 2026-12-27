/**
 * 実行せずに、いま呼ぶと返る断りを答える口（Session の refusal。仮の名前）の仕様。
 * 答えは、同じ入力で invoke したときの断りと、種類・文言・添えるもの（先に済ませる操作、合わなかった条件）まで同じ。実行できるなら null。
 * 実行はせず、通知も出さない。入力の検証（invalid_input）は含まない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, caller, check, derived, operation, present, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }
const nobody = { kind: /** @type {const} */ ('person'), client: null, identity: null }
const robot = { kind: /** @type {const} */ ('agent'), client: null, identity: 'robot' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @returns {Promise<import('./app.js').Element>} */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/**
 * 窓口。読み込む（load）は、身元のある呼び出し元だけ。続き（more）は、身元があって、読み込んだあとだけ（呼び出し元と状態の両方に依る）。
 * 閉める（close）は、開いているあいだだけ（状態だけに依る）。捨てる（discard）は、至急でなく、軽い書類だけ（宣言の条件と、関数の条件）。
 * 壊れた（broken）は、条件の derived が例外になる。人にだけ見せる（onlyPerson）は、エージェントには見えない。
 * @param {{ runs: string[] }} [log] 実行された操作の名前を、溜める先
 */
const desk = app('desk', (/** @type {{ runs: string[] } | undefined} */ log = { runs: [] }) => {
  const paper = entity('paper', fields({ id: id('書類ID'), urgent: z.boolean().meta({ title: '至急' }), weight: z.int().meta({ title: '重さ' }) }))
  let loaded = false
  let opened = true
  const papers = state('papers', z.array(paper), { read: () => [{ id: 'calm', urgent: false, weight: 1 }, { id: 'hot', urgent: true, weight: 9 }] })
  const loadedState = state('loaded', z.boolean(), { read: () => loaded })
  const openedState = state('opened', z.boolean(), { read: () => opened })
  /** @param {string} name @returns {() => void} */
  const ran = (name) => () => { log.runs.push(name) }

  present(papers, { name: '書類' })
  present(operation('load', { when: derived([caller], ([who]) => who.identity !== null), changes: [loadedState], run: () => { loaded = true } }), { name: '読み込む' })
  present(operation('more', { when: derived([caller, loadedState], ([who, done]) => who.identity !== null && done === true), changes: [], run: ran('more') }), { name: '続き' })
  present(operation('close', { when: derived([openedState], ([open]) => open === true), changes: [openedState], run: () => { opened = false } }), { name: '閉める' })
  present(operation('reopen', { changes: [openedState], run: () => { opened = true } }), { name: '開け直す' })
  present(operation('discard', {
    input: fields({ paper: ref(paper, '書類', z.object({ urgent: z.literal(false) }), check('軽い', (found) => found.weight < 5)) }),
    changes: [],
    run: ran('discard'),
  }), { name: '捨てる' })
  present(operation('broken', {
    input: fields({ paper: ref(paper, '書類', derived([papers], () => { throw new Error('条件を作れません') })) }),
    changes: [],
    run: ran('broken'),
  }), { name: '壊れた' })
  present(operation('onlyPerson', { changes: [], run: ran('onlyPerson') }), { name: '人にだけ', to: ['person'] })
})

/**
 * @param {import('./app.js').Session} session
 * @param {string} name
 * @param {Record<string, string>} [refs]
 * @returns {Promise<import('./app.js').ElementError | null>} refusal の答え。invoke の断りと同じであること、can と食い違わないことを、確かめてから返す
 */
async function refusalLikeInvoke(session, name, refs = {}) {
  const asked = session.refusal(name, refs)
  assert.equal(session.can(name, refs), asked === null, 'can が真であることと、断りが無いことは、同じ')
  const last = await finish(session, name, refs)
  assert.deepEqual(asked, 'error' in last ? last.error : null, '呼んだときの断りと、同じ')
  return asked
}

describe('実行せずに、いま呼ぶと返る断りを答える（refusal）', () => {
  describe('基本', () => {
    test('いま実行できる操作は、null。聞いただけでは、実行されず、通知も出ない', () => {
      const log = { runs: [] }
      const session = desk(log).connect(alpha)
      let notified = 0
      session.subscribe(() => { notified += 1 })

      assert.equal(session.refusal('discard', { paper: 'calm' }), null)
      assert.equal(session.refusal('onlyPerson'), null)
      assert.deepEqual([log.runs, notified], [[], 0])
    })

    test('呼び出し元のせいで実行できない操作は、not_permitted。呼んだときの断りと、種類も文言も同じ', async () => {
      const refused = await refusalLikeInvoke(desk().connect(nobody), 'load')

      assert.deepEqual(refused, { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' })
    })

    test('状態のせいで実行できない操作は、unavailable で、先に済ませる操作を持つ', async () => {
      const session = desk().connect(alpha)
      await finish(session, 'close')

      assert.deepEqual(await refusalLikeInvoke(session, 'close'), { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['reopen'] })
    })

    test('指したものが、条件に合わないときは、unavailable で、合わなかった条件（宣言の条件と、関数の条件）を、すべて持つ', async () => {
      const refused = await refusalLikeInvoke(desk().connect(alpha), 'discard', { paper: 'hot' })

      assert.deepEqual(refused, {
        code: 'unavailable',
        message: '指したものは、条件「至急 が false」「軽い」に合いません',
        issues: [
          { path: ['paper', 'urgent'], message: '条件「至急 が false」に合いません', narrowing: { key: 'urgent', kind: 'equals', value: false } },
          { path: ['paper'], message: '条件「軽い」に合いません', check: '軽い' },
        ],
      })
    })
  })

  describe('通常', () => {
    test('呼び出し元と状態の両方に依る条件は、身元があって、足りないのが状態だけでも、not_permitted になり、先に済ませる操作を持つ（呼んだときと同じ）', async () => {
      const session = desk().connect(alpha)

      assert.deepEqual(await refusalLikeInvoke(session, 'more'), { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません', first: ['load'] })

      await finish(session, 'load')

      assert.equal(session.refusal('more'), null, '先に済ませる操作を済ませると、断りは無くなる')
    })

    test('実行条件が成り立たないあいだは、指したものの条件より先に、実行条件の断りを答える（呼んだときと同じ順）', async () => {
      const gated = app('gated', () => {
        const paper = entity('gatedPaper', fields({ id: id('書類ID'), urgent: z.boolean().meta({ title: '至急' }) }))
        present(state('papers', z.array(paper), { read: () => [{ id: 'hot', urgent: true }] }), { name: '書類' })
        present(operation('discard', {
          input: fields({ paper: ref(paper, '書類', z.object({ urgent: z.literal(false) })) }),
          when: derived([caller], ([who]) => who.identity !== null),
          changes: [],
          run: () => {},
        }), { name: '捨てる' })
      })

      assert.equal((await refusalLikeInvoke(gated(undefined).connect(nobody), 'discard', { paper: 'hot' }))?.code, 'not_permitted')
      assert.equal((await refusalLikeInvoke(gated(undefined).connect(alpha), 'discard', { paper: 'hot' }))?.code, 'unavailable')
    })
  })

  describe('異常', () => {
    test('指したものが、見えている一覧に無いとき、ものを指す入力を渡さないときは、unresolved_reference', async () => {
      const session = desk().connect(alpha)
      const unresolved = { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' }

      assert.deepEqual(await refusalLikeInvoke(session, 'discard', { paper: 'nowhere' }), unresolved)
      assert.deepEqual(session.refusal('discard'), unresolved)
      assert.equal(session.can('discard'), false)
    })

    test('この呼び出し元に present されていない操作と、無い名前は、not_presented', async () => {
      const session = desk().connect(robot)
      const notPresented = { code: 'not_presented', message: 'その名前の操作はありません' }

      assert.deepEqual(await refusalLikeInvoke(session, 'onlyPerson'), notPresented)
      assert.deepEqual(await refusalLikeInvoke(session, 'nothing'), notPresented)
    })

    test('条件を確かめる途中で例外になると、failed で、文言は、その例外のもの', async () => {
      const refused = await refusalLikeInvoke(desk().connect(alpha), 'broken', { paper: 'calm' })

      assert.deepEqual(refused, { code: 'failed', message: '条件を作れません' })
    })
  })
})
