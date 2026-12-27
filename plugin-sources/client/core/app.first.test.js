/**
 * 操作の実行条件（when）に derived を書くことと、そこから読む、先に済ませる操作（first）の仕様。
 * 先に済ませる操作 = その操作が依る状態（when の derived の依存先と、それを derived で決めている元の状態）を変える、ほかの操作。
 * 断るときのエラーと、describe の操作の表現に、名前で添える。呼び出し元ごとに、見えている操作だけ。
 * まとまりどうしの前提と配置は arrangement.test.js が、アダプターの写し方は adapter/*.first.test.js が確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { FIRST, actor, app, derived, itemKey, operation, present, reread, state, target } from './index.js'
import { entity, ref } from '../schema/zod.js'

const person = { kind: 'person', client: null, identity: null }
const agent = { kind: 'agent', client: null, identity: null }
const machine = { kind: 'machine', client: null, identity: null }

const lastOf = async (elements) => (await Array.fromAsync(elements)).at(-1)
/** @param {import('./app.js').Session} session @param {string} name 操作の表現の、先に済ませる操作 */
const firstOf = (session, name) => session.describe().find((view) => view.name === name)?.first
/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] 断られたときのエラー */
const refusalOf = async (session, name, input = {}) => (await lastOf(session.invoke(name, input))).error

const UNAVAILABLE = { code: 'unavailable', message: 'いまはこの操作を実行できません' }

/**
 * 接続設定（configure）が済むまで、送信（send）できないアプリ。misskey の投稿と接続設定と同じ形。
 * configure は settings を変え、send の実行条件は settings に依る。
 * @param {{ to?: readonly string[] | null }} [options] to は、configure を見せる相手（省くと全種類）
 */
const mailer = ({ to = null } = {}) => app('mailer', () => {
  /** @type {string | null} */
  let host = null
  const settings = state('settings', z.nullable(z.string()), { read: () => host })
  const outbox = target('outbox')
  const configure = operation('configure', { input: z.object({ host: z.string() }), changes: [settings], run: (input) => { host = /** @type {string} */ (input.host) } })
  const send = operation('send', { when: derived([settings], ([value]) => value !== null), changes: [outbox], yields: z.string(), run: () => `sent via ${host}` })
  present(configure, { to, name: '接続設定' })
  present(send, { name: '送る' })
  present(settings, { name: '接続先' })
})(undefined)

describe('when に derived を書いた操作', () => {
  describe('基本', () => {
    test('依存先の状態が条件を満たすまで、can は偽で、実行は unavailable で断られ、run は呼ばれない', async () => {
      const session = mailer().connect(person)

      assert.equal(session.can('send'), false)
      assert.deepEqual((await lastOf(session.invoke('send'))).error.code, 'unavailable')
      assert.deepEqual(session.read('settings'), { ok: true, value: null })
    })

    test('依存先の状態を変える操作を実行すると、can は真になり、実行できる', async () => {
      const session = mailer().connect(person)

      await lastOf(session.invoke('configure', { host: 'example.test' }))

      assert.equal(session.can('send'), true)
      assert.deepEqual(await lastOf(session.invoke('send')), { last: true, value: 'sent via example.test' })
    })
  })

  describe('通常', () => {
    test('計算は、依存先の read が返した値を、依存先と同じ順の配列で受け取り、判定のたびに計算し直す', async () => {
      /** @type {unknown[]} */
      const received = []
      let count = 0
      const definition = app('probe', () => {
        const left = state('left', z.int(), { read: () => count })
        const right = state('right', z.string(), { read: () => 'R' })
        present(operation('act', { when: derived([right, left], (values) => { received.push(values); return count > 0 }), changes: [], run: () => {} }), { name: '行う' })
        present(operation('bump', { changes: [left], run: () => { count += 1 } }), { name: '進める' })
      })(undefined)
      const session = definition.connect(person)

      const before = session.can('act')
      await lastOf(session.invoke('bump'))

      assert.deepEqual([before, session.can('act')], [false, true])
      assert.deepEqual(received, [['R', 0], ['R', 1]])
    })

    test('真とみなせる値を返すあいだ実行でき、偽とみなせる値（0・空文字・null）では断る', () => {
      for (const [value, expected] of [[1, true], ['x', true], [[], true], [0, false], ['', false], [null, false]]) {
        const session = app('probe', () => {
          const flag = state('flag', z.string(), { read: () => '' })
          present(operation('act', { when: derived([flag], () => value), changes: [], run: () => {} }), { name: '行う' })
        })(undefined).connect(person)

        assert.equal(session.can('act'), expected, JSON.stringify(value))
      }
    })

    test('どの呼び出し元からも、アプリ内部からの呼び出し（handle.invoke）からも、同じ条件で断る', async () => {
      const definition = app('probe', () => {
        const flag = state('flag', z.boolean(), { read: () => false })
        const act = operation('act', { when: derived([flag], ([value]) => value), changes: [], run: () => {} })
        present(act, { name: '行う' })
        present(operation('viaHandle', { changes: [], yields: z.string(), run: async () => (await act.invoke()).error?.code ?? 'ran' }), { name: '内部から行う' })
      })(undefined)

      for (const caller of [person, agent, machine]) {
        assert.equal((await lastOf(definition.connect(caller).invoke('act'))).error.code, 'unavailable', caller.kind)
      }
      assert.deepEqual(await lastOf(definition.connect(person).invoke('viaHandle')), { last: true, value: 'unavailable' })
    })

    test('入力が指す項目に依る条件は、関数の when では書けない（組み立てのときに、書き方を言う例外になる）', () => {
      assert.throws(() => app('probe', () => {
        const door = entity('door', z.object({ id: z.string().meta({ ...itemKey }), open: z.boolean() }))
        const list = state('list', z.array(door), { read: () => [{ id: 'a', open: true }, { id: 'b', open: false }] })
        operation('close', { input: z.object({ item: ref(door, '戸') }), when: (refs) => /** @type {{ open: boolean }} */ (refs.item).open, changes: [list], run: () => {} })
      })(undefined), { message: 'operation close の when は、derived です（関数では書けません。呼び出し元に依る条件は、derived([caller], …) で、指したものの条件は、ref の3つ目に書きます）' })
    })
  })

  describe('異常', () => {
    for (const [label, declare] of /** @type {[string, (flag: object) => unknown][]} */ ([
      ['真偽', () => true],
      ['文字列', () => 'configured'],
      ['derived の形をした、ただのオブジェクト', () => ({ compute: () => true })],
      ['state のハンドル', (flag) => flag],
    ])) {
      test(`when に${label}を渡すと、宣言時に、操作の名前を言う例外になる`, () => {
        assert.throws(() => app('probe', () => {
          const flag = state('flag', z.boolean(), { read: () => true })
          operation('act', { when: declare(flag), changes: [], run: () => {} })
        })(undefined), /^Error: operation act の when は、derived です$/)
      })
    }

    test('derived の計算が例外になると、can は偽で、実行は failed になり、run は呼ばれない', async () => {
      let ran = false
      const session = app('probe', () => {
        const flag = state('flag', z.boolean(), { read: () => true })
        present(operation('act', { when: derived([flag], () => { throw new Error('確かめられない') }), changes: [], run: () => { ran = true } }), { name: '行う' })
      })(undefined).connect(person)

      assert.equal(session.can('act'), false)
      assert.deepEqual((await lastOf(session.invoke('act'))).error, { code: 'failed', message: '確かめられない' })
      assert.equal(ran, false)
    })
  })
})

describe('先に済ませる操作（first）', () => {
  describe('基本', () => {
    test('項目の名前は first（仮の名前。コアの定数 FIRST の値）', () => {
      assert.equal(FIRST, 'first')
    })

    test('describe の操作の表現は、その操作が依る状態を変える、ほかの操作の名前を持つ', () => {
      const session = mailer().connect(person)

      assert.deepEqual(firstOf(session, 'send'), ['configure'])
    })

    test('条件を満たさずに呼ぶと、unavailable のエラーに、先に済ませる操作の名前が添えられる', async () => {
      const session = mailer().connect(person)

      assert.deepEqual(await lastOf(session.invoke('send')), { last: true, error: { ...UNAVAILABLE, first: ['configure'] } })
    })

    test('先に済ませる操作を持たない操作の表現は、空の並びを持つ', () => {
      const session = mailer().connect(person)

      assert.deepEqual(firstOf(session, 'configure'), [])
    })
  })

  describe('通常', () => {
    /**
     * 段を踏むアプリ。状態 a・b・c、b から derived で決まる viaB、viaB から derived で決まる viaViaB、外の対象 outside を持つ。
     * declare が返した操作を、返した順に present する（名前は、操作の名前のまま）。
     * @param {(s: Record<string, ReturnType<typeof state>> & { outside: ReturnType<typeof target> }) => ReturnType<typeof operation>[]} declare
     */
    const stepsOf = (declare, caller = person) => app('steps', () => {
      const a = state('a', z.boolean(), { read: () => false })
      const b = state('b', z.boolean(), { read: () => false })
      const c = state('c', z.boolean(), { read: () => false })
      const viaB = state('viaB', z.boolean(), { read: derived([b], ([value]) => value) })
      const viaViaB = state('viaViaB', z.boolean(), { read: derived([viaB, c], ([value]) => value) })
      for (const declared of declare({ a, b, c, viaB, viaViaB, outside: target('outside') })) present(declared, { name: declared.name })
    })(undefined).connect(caller)
    /** @param {readonly ReturnType<typeof state>[]} states どれも真になるまで実行できない */
    const all = (states) => derived(states, (values) => values.every(Boolean))

    test('依る状態を、そのまま変える操作も、読み直すだけ（reread）の操作も、先に済ませる操作になる', async () => {
      const session = stepsOf(({ a }) => [
        operation('use', { when: all([a]), changes: [], run: () => {} }),
        operation('change', { changes: [a], run: () => {} }),
        operation('refresh', { changes: [reread(a)], run: () => {} }),
      ])

      assert.deepEqual(firstOf(session, 'use'), ['change', 'refresh'])
      assert.deepEqual(await refusalOf(session, 'use'), { ...UNAVAILABLE, first: ['change', 'refresh'] })
    })

    test('依る状態が、ほかの状態から derived で決まるなら、元の状態を（何段でも）たどって、それを変える操作も含める', () => {
      const session = stepsOf(({ b, c, viaViaB }) => [
        operation('use', { when: all([viaViaB]), changes: [], run: () => {} }),
        operation('changeB', { changes: [b], run: () => {} }),
        operation('changeC', { changes: [reread(c)], run: () => {} }),
      ])

      assert.deepEqual(firstOf(session, 'use'), ['changeB', 'changeC'])
    })

    test('依る状態が2つ以上あると、どれかを変える操作を、すべて含める。並びは、依る状態の順でも present の順でもなく、操作を宣言した順', () => {
      const session = stepsOf(({ a, b }) => {
        const changeB = operation('changeB', { changes: [b], run: () => {} })
        const changeA = operation('changeA', { changes: [a], run: () => {} })
        const use = operation('use', { when: all([a, b]), changes: [], run: () => {} })
        return [use, changeA, changeB]
      })

      assert.deepEqual(firstOf(session, 'use'), ['changeB', 'changeA'])
    })

    test('1つの操作が、依る状態を2つ変えていても、名前は一度だけ出る', () => {
      const session = stepsOf(({ a, b }) => [
        operation('use', { when: all([a, b]), changes: [], run: () => {} }),
        operation('changeBoth', { changes: [a, reread(b)], run: () => {} }),
      ])

      assert.deepEqual(firstOf(session, 'use'), ['changeBoth'])
    })

    test('自分が依る状態を、自分で変える操作は、自分自身を含めない', async () => {
      const session = stepsOf(({ a }) => [
        operation('toggle', { when: all([a]), changes: [a], run: () => {} }),
        operation('change', { changes: [a], run: () => {} }),
      ])

      assert.deepEqual(firstOf(session, 'toggle'), ['change'])
      assert.deepEqual(await refusalOf(session, 'toggle'), { ...UNAVAILABLE, first: ['change'] })
    })

    test('依る状態を変える操作が1つも無いと、表現は空の並びで、エラーは first の鍵を持たない', async () => {
      const session = stepsOf(({ a, b, outside }) => [
        operation('use', { when: all([a]), changes: [], run: () => {} }),
        operation('other', { changes: [b, outside], run: () => {} }),
      ])

      assert.deepEqual(firstOf(session, 'use'), [])
      assert.deepEqual(await refusalOf(session, 'use'), UNAVAILABLE)
      assert.equal('first' in await refusalOf(session, 'use'), false)
    })

    test('when が、どの状態にも依らない操作は、状態を変える操作があっても、表現は空の並びで、断るときのエラーに何も添えない', async () => {
      const session = stepsOf(({ a }) => [
        operation('use', { when: derived([], () => false), changes: [], run: () => {} }),
        operation('change', { changes: [a], run: () => {} }),
      ])

      assert.deepEqual(firstOf(session, 'use'), [])
      assert.deepEqual(await refusalOf(session, 'use'), UNAVAILABLE)
    })

    test('when の無い操作の表現は、空の並びを持つ', () => {
      const session = stepsOf(({ a }) => [operation('change', { changes: [a], run: () => {} })])

      assert.deepEqual(firstOf(session, 'change'), [])
    })

    test('表現の first は、宣言から決まり、条件を満たした後も変わらない', async () => {
      const session = mailer().connect(person)

      await lastOf(session.invoke('configure', { host: 'example.test' }))

      assert.deepEqual([session.can('send'), firstOf(session, 'send')], [true, ['configure']])
    })

    test('unavailable のほかの断り方（入力の誤り、無い操作）には、first を添えない', async () => {
      const session = mailer().connect(person)

      assert.equal('first' in await refusalOf(session, 'send', { extra: 1 }), false)
      assert.deepEqual(await refusalOf(session, 'missing'), { code: 'not_presented', message: 'その名前の操作はありません' })
    })

    test('describe が返した first を書き換えても、次に読む表現は変わらない', () => {
      const session = mailer().connect(person)

      firstOf(session, 'send').push('injected')

      assert.deepEqual(firstOf(session, 'send'), ['configure'])
    })
  })

  describe('特殊（見えない操作の名前を出さない）', () => {
    test('先に済ませる操作が、その呼び出し元に present されていなければ、表現にもエラーにも出さず、見える呼び出し元にだけ出す', async () => {
      const definition = mailer({ to: [actor.person] })

      assert.deepEqual(firstOf(definition.connect(person), 'send'), ['configure'])
      assert.deepEqual(await refusalOf(definition.connect(person), 'send'), { ...UNAVAILABLE, first: ['configure'] })
      for (const caller of [agent, machine]) {
        assert.deepEqual(firstOf(definition.connect(caller), 'send'), [], caller.kind)
        assert.deepEqual(await refusalOf(definition.connect(caller), 'send'), UNAVAILABLE, caller.kind)
        assert.equal(JSON.stringify(definition.connect(caller).describe()).includes('configure'), false, caller.kind)
      }
    })

    test('先に済ませる操作のうち、見えるものと見えないものがあると、見えるものだけを出す', async () => {
      const definition = app('probe', () => {
        const flag = state('flag', z.boolean(), { read: () => false })
        present(operation('use', { when: derived([flag], ([value]) => value), changes: [], run: () => {} }), { name: '使う' })
        present(operation('byPerson', { changes: [flag], run: () => {} }), { to: [actor.person], name: '人が済ませる' })
        present(operation('byAnyone', { changes: [flag], run: () => {} }), { name: '誰でも済ませる' })
        present(operation('byAgent', { changes: [flag], run: () => {} }), { to: [actor.agent], name: 'エージェントが済ませる' })
      })(undefined)

      assert.deepEqual(firstOf(definition.connect(person), 'use'), ['byPerson', 'byAnyone'])
      assert.deepEqual(firstOf(definition.connect(agent), 'use'), ['byAnyone', 'byAgent'])
      assert.deepEqual(await refusalOf(definition.connect(machine), 'use'), { ...UNAVAILABLE, first: ['byAnyone'] })
    })

    test('present していない操作は、どの呼び出し元にも出さない', () => {
      const session = app('probe', () => {
        const flag = state('flag', z.boolean(), { read: () => false })
        present(operation('use', { when: derived([flag], ([value]) => value), changes: [], run: () => {} }), { name: '使う' })
        operation('internalOnly', { changes: [flag], run: () => {} })
      })(undefined).connect(person)

      assert.deepEqual(firstOf(session, 'use'), [])
    })

    test('依る状態そのものが present されていなくても、それを変える見えている操作は、先に済ませる操作になる', () => {
      const session = app('probe', () => {
        const hidden = state('hidden', z.boolean(), { read: () => false })
        present(operation('use', { when: derived([hidden], ([value]) => value), changes: [], run: () => {} }), { name: '使う' })
        present(operation('prepare', { changes: [hidden], run: () => {} }), { name: '準備する' })
      })(undefined).connect(person)

      assert.deepEqual(firstOf(session, 'use'), ['prepare'])
    })

    test('アプリ内部からの呼び出し（handle.invoke）を断るときは、present していない操作も含めて、宣言したすべての操作から求める', async () => {
      /** @type {unknown} */
      let refused
      const session = app('probe', () => {
        const flag = state('flag', z.boolean(), { read: () => false })
        const use = operation('use', { when: derived([flag], ([value]) => value), changes: [], run: () => {} })
        operation('internalOnly', { changes: [flag], run: () => {} })
        present(operation('byPerson', { changes: [flag], run: () => {} }), { to: [actor.person], name: '人が済ませる' })
        present(operation('viaHandle', { changes: [], run: async () => { refused = (await use.invoke()).error } }), { name: '内部から使う' })
      })(undefined).connect(agent)

      await lastOf(session.invoke('viaHandle'))

      assert.deepEqual(refused, { ...UNAVAILABLE, first: ['internalOnly', 'byPerson'] })
    })
  })
})
