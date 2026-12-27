/**
 * 試し書き（第4版）: 呼び出し元を、derived の依存先（caller）として読むことと、形を狭めたスキーマを返す derived を、
 * ものの条件（ref(もの, 表示名, ...条件) の条件と、present(一覧の状態, { where })）に書くことの仕様。
 * コアは、derived が返したスキーマを、JSON Schema に直して、自分で確かめる。描画の側（指せるもの、実行できるか、読む、表現）では、derived の関数は、
 * 依存先の状態を変えると宣言した操作が、結果を出したときだけ走る。試し書き（第5版）: 実行は、覚えた条件を使わず、必ず作り直す。
 * 3つの検証ライブラリで、同じ結果になること、断り方、describe への出し方、誤りの分かり方、描画の側に古い条件が残る所を確かめる。
 * present していない状態に依る derived の条件は、第4版では、その状態の値を、表現と、断る文言に出していた。第5版では、組み立てのときの例外になる（app.shown.test.js）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { FIRST, app, caller, check, derived, narrowingsOf, operation, present, state } from './index.js'
import * as zodTools from '../schema/zod.js'
import * as valibotTools from '../schema/valibot.js'
import * as arktypeTools from '../schema/arktype.js'

const alpha = { kind: 'person', client: null, identity: 'alpha' }
const beta = { kind: 'person', client: null, identity: 'beta' }
const nobody = { kind: 'person', client: null, identity: null }
const robot = { kind: 'agent', client: null, identity: 'robot' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('./app.js').Element} element @returns {import('./app.js').ElementError} */
function errorOf(element) {
  assert.ok('error' in element, '断られること')
  return element.error
}

/** @param {import('./app.js').Session} session @param {string} name @returns {import('./app.js').OperationView} */
function operationView(session, name) {
  const view = session.describe().find((candidate) => candidate.name === name)
  assert.ok(view?.type === 'operation', name)
  return view
}

const UNAVAILABLE = { code: 'unavailable', message: 'いまはこの操作を実行できません' }
/** 第6版: 実行条件の derived が、caller に依っていて偽のときの断り（呼び出し元のせい）。前は、UNAVAILABLE と同じだった */
const NOT_PERMITTED = { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' }

describe('呼び出し元を、derived の依存先に書く（caller）', () => {
  /**
   * 窓口。sign は、身元のある呼び出し元だけ。stamp は、門が開いているあいだの、エージェントだけ。unlock が、門を開ける。
   * 組み立ての引数は、stamp の実行条件の関数が受け取った値を、溜める先
   */
  const desk = app('desk', (/** @type {unknown[][] | undefined} */ received = []) => {
    let opened = false
    const gate = state('gate', z.boolean(), { read: () => opened })
    const signedIn = derived([caller], ([who]) => who.identity !== null)
    const sign = operation('sign', { when: signedIn, changes: [], yields: z.string(), run: (_input, { identity }) => identity })
    present(sign, { name: '署名する' })
    present(operation('stamp', {
      when: derived([caller, gate], (values) => {
        received.push(values)
        return values[0].kind === 'agent' && values[1] === true
      }),
      changes: [],
      run: () => {},
    }), { name: '押印する' })
    present(operation('unlock', { changes: [gate], run: () => { opened = true } }), { name: '開ける' })
    present(operation('viaHandle', {
      changes: [],
      yields: z.string(),
      run: async () => {
        const last = await sign.invoke()
        return 'error' in last ? last.error.code : 'done'
      },
    }), { name: '内部から署名する' })
    present(gate, { name: '門' })
  })

  describe('基本', () => {
    test('when に、caller に依る derived を書くと、身元のある呼び出し元だけが、実行できる（can も、実行も、同じ答え）。断るときは、呼び出し元のせいの断り（not_permitted）', async () => {
      const definition = desk(undefined)

      assert.deepEqual([definition.connect(alpha).can('sign'), definition.connect(nobody).can('sign')], [true, false])
      assert.deepEqual(await finish(definition.connect(alpha), 'sign'), { last: true, value: 'alpha' })
      assert.deepEqual(await finish(definition.connect(nobody), 'sign'), { last: true, error: NOT_PERMITTED })
    })

    test('状態だけに依る when が偽のときは、状態のせいの断り（unavailable）のまま', async () => {
      const session = app('gated', () => {
        let opened = false
        const gate = state('gate', z.boolean(), { read: () => opened })
        present(gate, { name: '門' })
        present(operation('pass', { when: derived([gate], ([open]) => open === true), changes: [], run: () => {} }), { name: '通る' })
        present(operation('unlock', { changes: [gate], run: () => { opened = true } }), { name: '開ける' })
      })(undefined).connect(nobody)

      assert.deepEqual(await finish(session, 'pass'), { last: true, error: { ...UNAVAILABLE, [FIRST]: ['unlock'] } })
    })

    test('計算の関数は、依存先に書いた位置で、その呼び出しの { kind, client, identity } を受け取る。状態と並べて書ける', async () => {
      /** @type {unknown[][]} */
      const received = []

      desk(received).connect(robot).can('stamp')

      assert.deepEqual(received, [[{ kind: 'agent', client: null, identity: 'robot' }, false]])
    })

    test('呼び出し元と状態の両方に依る条件は、呼び出し元ごとに、状態が変わるたびに、答えが変わる', async () => {
      const definition = desk(undefined)
      const sessions = [definition.connect(alpha), definition.connect(robot)]

      assert.deepEqual(sessions.map((session) => session.can('stamp')), [false, false])
      await finish(sessions[0], 'unlock')
      assert.deepEqual(sessions.map((session) => session.can('stamp')), [false, true])
    })

    test('アプリ内部からの呼び出し（handle.invoke）は、身元の無い呼び出し元として読むので、身元を求める操作は、断られる', async () => {
      assert.deepEqual(await finish(desk(undefined).connect(alpha), 'viaHandle'), { last: true, value: 'not_permitted' })
    })

    // 配置（まとまりが、いま使えるか）が、呼び出し元ごとに決まることは、core/arrangement.test.js の「実行条件が呼び出し元を見る操作は、呼び出し元ごとに決まる」が確かめる
  })

  describe('先に済ませる操作', () => {
    test('caller だけに依る when は、変えられる状態が依存先に無いので、先に済ませる操作を持たない（表現にも、断るときにも、添えない）', async () => {
      const session = desk(undefined).connect(nobody)

      assert.deepEqual(operationView(session, 'sign')[FIRST], [])
      assert.equal(FIRST in errorOf(await finish(session, 'sign')), false)
    })

    test('caller と状態に依る when は、その状態を変える操作を、先に済ませる操作として持つ。どちらのせいかは、分からないので、呼び出し元のせいの断り（not_permitted）に、先に済ませる操作を添える', async () => {
      const definition = desk(undefined)
      const person = definition.connect(alpha)

      assert.deepEqual(operationView(person, 'stamp')[FIRST], ['unlock'])
      assert.deepEqual(errorOf(await finish(person, 'stamp')), { ...NOT_PERMITTED, [FIRST]: ['unlock'] })
      // 困る例（第6版）: エージェントは、門が閉じているだけ（状態のせい）でも、呼び出し元のせいの断りになる。前は unavailable
      assert.deepEqual(errorOf(await finish(definition.connect(robot), 'stamp')), { ...NOT_PERMITTED, [FIRST]: ['unlock'] })
      await finish(person, 'unlock')
      assert.deepEqual(errorOf(await finish(person, 'stamp')), { ...NOT_PERMITTED, [FIRST]: ['unlock'] }, '門を開けても、人は押印できず、同じ案内が出る')
      assert.deepEqual(await finish(definition.connect(robot), 'stamp'), { last: true, value: null })
    })
  })

  describe('異常: caller に依る derived を書けない場所（呼び出し元が決まらないまま読まれる所）', () => {
    /** @type {[string, (who: import('./app.js').Derived<never>) => void, RegExp][]} */
    const places = [
      ['state の schema', (who) => { state('s', who, { read: () => 1 }) }, /^Error: state s の schema に、caller に依る derived は書けません。書けるのは、operation の when と、ものの条件（ref の条件、present の where）だけです$/],
      ['state の read', (who) => { state('s', z.int(), { read: who }) }, /^Error: state s の read に、caller に依る derived は書けません/],
      ['operation の input', (who) => { operation('o', { input: who, changes: [], run: () => {} }) }, /^Error: operation o の input に、caller に依る derived は書けません/],
      ['operation の yields', (who) => { operation('o', { yields: who, changes: [], run: () => {} }) }, /^Error: operation o の yields に、caller に依る derived は書けません/],
      ['present の name', (who) => { present(state('s', z.int(), { read: () => 1 }), { name: who }) }, /^Error: s の name に、caller に依る derived は書けません/],
      ['present の purpose', (who) => { present(state('s', z.int(), { read: () => 1 }), { name: '値', purpose: who }) }, /^Error: s の purpose に、caller に依る derived は書けません/],
    ]
    for (const [label, declare, message] of places) {
      test(`${label} に書くと、宣言時に、場所を言う例外になる`, () => {
        assert.throws(() => app('bad', () => { declare(/** @type {never} */ (derived([caller], ([who]) => who.identity))) })(undefined), message)
      })
    }

    test('依存先に、この app の state でも caller でもないものを書くと、宣言時に例外になる', () => {
      assert.throws(() => app('bad', () => { derived([/** @type {never} */ ({ type: 'caller' })], () => 1) })(undefined), /^Error: derived の依存先には、この app の state か、caller を並べます$/)
    })
  })
})

/**
 * 同じ条件を、ライブラリごとの語で書いたもの。owned は、持ち主が、その身元であること。nothing は、どれにも合わない（ライブラリの never）。within は、大きさが、上限以下。
 * あとの3つは、誤り（ものの形に無い項目、コアの読めない狭め方、スキーマの中の関数の検査）。
 */
const libraries = [
  {
    library: 'zod',
    build: () => {
      const box = zodTools.entity('zodBox', zodTools.fields({ id: zodTools.id('箱ID'), owner: z.string().nullable().meta({ title: '持ち主' }), size: z.int().meta({ title: '大きさ' }) }))
      return {
        box,
        list: z.array(box),
        /** @param {z.ZodType} pointing */
        input: (pointing) => zodTools.fields({ box: pointing }),
        ref: zodTools.ref,
        owned: (/** @type {string} */ identity) => z.object({ owner: z.literal(identity) }),
        nothing: () => z.never(),
        within: (/** @type {number} */ max) => z.object({ size: z.int().max(max) }),
        unknownField: () => z.object({ ownr: z.literal('alpha') }),
        unreadable: () => z.object({ size: z.int().multipleOf(2) }),
        functional: () => z.object({ size: z.int().refine((size) => size > 0) }),
      }
    },
  },
  {
    library: 'valibot',
    build: () => {
      const box = valibotTools.entity('valibotBox', valibotTools.fields({
        id: valibotTools.id('箱ID'), owner: v.pipe(v.nullable(v.string()), v.title('持ち主')), size: v.pipe(v.number(), v.integer(), v.title('大きさ')),
      }))
      return {
        box,
        list: valibotTools.outermost(v.array(box)),
        /** @param {v.GenericSchema} pointing */
        input: (pointing) => valibotTools.outermost(valibotTools.fields({ box: pointing })),
        ref: valibotTools.ref,
        owned: (/** @type {string} */ identity) => v.object({ owner: v.literal(identity) }),
        nothing: () => v.never(),
        within: (/** @type {number} */ max) => v.object({ size: v.pipe(v.number(), v.integer(), v.maxValue(max)) }),
        unknownField: () => v.object({ ownr: v.literal('alpha') }),
        unreadable: () => v.object({ size: v.pipe(v.number(), v.multipleOf(2)) }),
        functional: () => v.object({ size: v.pipe(v.number(), v.check((size) => size > 0)) }),
      }
    },
  },
  {
    library: 'arktype',
    build: () => {
      const box = arktypeTools.entity('arktypeBox', arktypeTools.fields({
        id: arktypeTools.id('箱ID'), owner: type('string | null').configure({ title: '持ち主' }), size: type('number.integer').configure({ title: '大きさ' }),
      }))
      return {
        box,
        list: box.array(),
        /** @param {import('arktype').Type} pointing */
        input: (pointing) => arktypeTools.fields({ box: pointing }),
        ref: arktypeTools.ref,
        owned: (/** @type {string} */ identity) => type({ owner: type.unit(identity) }),
        nothing: () => type('never'),
        within: (/** @type {number} */ max) => type({ size: `number.integer <= ${max}` }),
        unknownField: () => type({ ownr: "'alpha'" }),
        unreadable: () => type({ size: 'number % 2' }),
        functional: () => type({ size: type('number').narrow((size) => size > 0) }),
      }
    },
  },
]

/**
 * 箱の置き場。箱は3つ（持ち主が alpha・beta・無し。大きさ 3・8・5）。箱（boxes）は、だれにでも、すべて見える。自分の箱（own）は、持ち主が自分のものだけ。
 * open は、自分の箱だけを指せる（呼び出し元に依る条件）。stack は、大きさが上限（limit。はじめは 5）以下の箱だけを指せる（状態に依る条件）。
 * raise は、上限を 9 にする（changes に、上限を書いてある）。sneak は、上限を 9 に、squeeze は、上限を 2 にするが、changes に書いていない（宣言と、振る舞いが、合っていない）。
 * @param {ReturnType<typeof libraries[number]['build']>} tools
 * @param {{ mine: number, fitting: number }} [counts] derived の関数が走った回数
 */
function lockerOf(tools, counts = { mine: 0, fitting: 0 }) {
  /** @type {any} ライブラリごとに型の違う道具を、1つの形で呼ぶ */
  const { box, list, input, ref, owned, nothing, within } = tools
  return app('locker', () => {
    const items = [{ id: 'a1', owner: 'alpha', size: 3 }, { id: 'b1', owner: 'beta', size: 8 }, { id: 'n1', owner: null, size: 5 }]
    let max = 5
    const limit = state('limit', z.int(), { read: () => max })
    const mine = derived([caller], ([who]) => {
      counts.mine += 1
      return who.identity === null ? nothing() : owned(who.identity)
    })
    const fitting = derived([limit], ([now]) => {
      counts.fitting += 1
      return within(now)
    })
    present(state('boxes', list, { read: () => items }), { name: '箱' })
    present(state('own', list, { read: () => items }), { name: '自分の箱', where: mine })
    present(limit, { name: '上限' })
    present(operation('open', { input: input(ref(box, '箱', mine)), changes: [], run: () => {} }), { name: '開ける' })
    present(operation('stack', { input: input(ref(box, '箱', fitting)), changes: [], run: () => {} }), { name: '積む' })
    present(operation('carry', { input: input(ref(box, '箱', mine, fitting)), changes: [], run: () => {} }), { name: '運ぶ' })
    present(operation('raise', { changes: [limit], run: () => { max = 9 } }), { name: '上限を上げる' })
    present(operation('sneak', { changes: [], run: () => { max = 9 } }), { name: '宣言せずに上限を上げる' })
    present(operation('squeeze', { changes: [], run: () => { max = 2 } }), { name: '宣言せずに上限を下げる' })
    present(operation('idle', { changes: [], run: () => {} }), { name: '何も変えない' })
  })(undefined)
}

describe('形を狭めたスキーマを返す derived を、ものの条件に書く', () => {
  for (const { library, build } of libraries) {
    describe(`${library}: 基本`, () => {
      test('ref の条件: 呼び出し元ごとに、指せるものと、実行できるかが違う', async () => {
        const definition = lockerOf(build())
        const [first, second] = [definition.connect(alpha), definition.connect(beta)]

        assert.deepEqual([first.candidates('open', 'box'), second.candidates('open', 'box')], [['a1'], ['b1']])
        assert.deepEqual([first.can('open', { box: 'a1' }), first.can('open', { box: 'b1' }), second.can('open', { box: 'b1' })], [true, false, true])
        assert.deepEqual(await finish(first, 'open', { box: 'a1' }), { last: true, value: null })
      })

      test('present の where: 呼び出し元ごとに、見える項目が違う', () => {
        const definition = lockerOf(build())
        /** @param {object} who */
        const ownOf = (who) => /** @type {{ id: string }[]} */ (definition.connect(who).read('own').value).map((found) => found.id)

        assert.deepEqual([ownOf(alpha), ownOf(beta)], [['a1'], ['b1']])
        assert.equal(/** @type {unknown[]} */ (definition.connect(alpha).read('boxes').value).length, 3, 'where を書いていない一覧は、絞り込まれない')
      })

      test('身元の無い呼び出し元には、derived が、どれにも合わない条件（ライブラリの never）を返すので、何も見えず、何も指せない（持ち主の無い箱にも、合わない）', async () => {
        const session = lockerOf(build()).connect(nobody)

        assert.deepEqual([session.read('own'), session.candidates('open', 'box'), session.can('open', { box: 'n1' })], [{ ok: true, value: [] }, [], false])
        assert.deepEqual(errorOf(await finish(session, 'open', { box: 'n1' })), {
          code: 'unavailable',
          message: '指したものは、条件「どれにも合わない」に合いません',
          issues: [{ path: ['box'], message: '条件「どれにも合わない」に合いません', narrowing: { kind: 'none' } }],
        })
      })

      test('ほかの人のものを指して断るときの文言と issues は、書いた条件と同じ作り方（項目の表示名と、狭め方。3つのライブラリで同じ）', async () => {
        const refused = errorOf(await finish(lockerOf(build()).connect(beta), 'open', { box: 'a1' }))

        assert.deepEqual(refused, {
          code: 'unavailable',
          message: '指したものは、条件「持ち主 が beta」に合いません',
          issues: [{ path: ['box', 'owner'], message: '条件「持ち主 が beta」に合いません', narrowing: { key: 'owner', kind: 'equals', value: 'beta' } }],
        })
      })

      test('表現（describe）には、その呼び出し元の、その時の条件が出る。入力の JSON Schema の x-entity-condition と、refs の condition は、同じもので、番号の目印は出ない', () => {
        const definition = lockerOf(build())
        const view = operationView(definition.connect(alpha), 'open')
        const field = /** @type {Record<string, Record<string, unknown>>} */ (/** @type {Record<string, unknown>} */ (view.input).properties).box
        const reference = /** @type {import('./app.js').EntityRefView} */ (view.refs.box)

        assert.deepEqual(narrowingsOf(/** @type {import('./standard.js').JsonSchema} */ (reference.condition)), [{ key: 'owner', kind: 'equals', value: 'alpha' }])
        assert.deepEqual(field['x-entity-condition'], reference.condition)
        assert.equal(JSON.stringify(view).includes('x-entity-derived'), false)
        assert.equal(JSON.stringify(definition.connect(beta).describe()).includes('alpha'), false, 'ほかの呼び出し元の値は、出ない')
        assert.deepEqual(narrowingsOf(/** @type {import('./standard.js').JsonSchema} */ (/** @type {import('./app.js').EntityRefView} */ (operationView(definition.connect(nobody), 'open').refs.box).condition)), [{ kind: 'none' }])
      })

      test('状態に依る derived: 依存先の状態を変えると宣言した操作のあとで、指せるものも、表現の条件も、変わる', async () => {
        const session = lockerOf(build()).connect(alpha)
        /** @returns {unknown} */
        const shown = () => narrowingsOf(/** @type {import('./standard.js').JsonSchema} */ (/** @type {import('./app.js').EntityRefView} */ (operationView(session, 'stack').refs.box).condition))

        assert.deepEqual([session.candidates('stack', 'box'), shown()], [['a1', 'n1'], [{ key: 'size', kind: 'range', maximum: 5 }]])
        await finish(session, 'raise')
        assert.deepEqual([session.candidates('stack', 'box'), shown()], [['a1', 'b1', 'n1'], [{ key: 'size', kind: 'range', maximum: 9 }]])
      })

      test('derived を2つ並べると、どちらにも合うものだけを指せて、表現には allOf で出る', () => {
        const definition = lockerOf(build())
        const reference = /** @type {import('./app.js').EntityRefView} */ (operationView(definition.connect(beta), 'carry').refs.box)

        assert.deepEqual([definition.connect(alpha).candidates('carry', 'box'), definition.connect(beta).candidates('carry', 'box')], [['a1'], []])
        assert.deepEqual(narrowingsOf(/** @type {import('./standard.js').JsonSchema} */ (reference.condition)), [{ key: 'owner', kind: 'equals', value: 'beta' }, { key: 'size', kind: 'range', maximum: 5 }])
        assert.deepEqual(Object.keys(/** @type {object} */ (reference.condition)), ['allOf'])
      })
    })

    describe(`${library}: derived の関数が走る回数`, () => {
      test('描画の側（指せるもの、実行できるか、読む、表現）では、呼び出し元に依る derived は、呼び出し元（セッション）ごとに1回だけ走り、何度聞いても、項目がいくつあっても、走り直さない', async () => {
        const counts = { mine: 0, fitting: 0 }
        const definition = lockerOf(build(), counts)
        const session = definition.connect(alpha)

        for (let times = 0; times < 3; times += 1) {
          session.candidates('open', 'box')
          session.can('open', { box: 'a1' })
          session.can('open', { box: 'b1' })
          session.read('own')
          session.describe()
        }
        await finish(session, 'idle')
        await finish(session, 'raise')
        session.read('own')
        assert.equal(counts.mine, 1, '依存先に状態が無いので、操作のあとも、走り直さない')

        definition.connect(beta).read('own')
        assert.equal(counts.mine, 2, '別の呼び出し元には、もう1回')
      })

      test('実行は、覚えた条件を使わず、その実行が読む derived を、1つにつき1回ずつ走らせる（同じ derived を、where と ref の条件に書いていても、1回）。描画の側の覚えは、変えない', async () => {
        const counts = { mine: 0, fitting: 0 }
        const session = lockerOf(build(), counts).connect(alpha)
        session.candidates('carry', 'box')
        assert.deepEqual(counts, { mine: 1, fitting: 1 })

        await finish(session, 'open', { box: 'a1' })
        assert.deepEqual(counts, { mine: 2, fitting: 1 }, 'open: 指す先を探すときの、自分の箱の where と、ref の条件が、同じ mine を読む')
        await finish(session, 'carry', { box: 'a1' })
        assert.deepEqual(counts, { mine: 3, fitting: 2 })
        await finish(session, 'stack', { box: 'a1' })
        assert.deepEqual(counts, { mine: 4, fitting: 3 }, 'stack: 条件は fitting だけだが、指す先を探すときに、自分の箱の where（mine）も読む')
        await finish(session, 'idle')
        assert.deepEqual(counts, { mine: 4, fitting: 3 }, 'ものを指さない操作は、どれも読まない')

        session.candidates('carry', 'box')
        session.describe()
        assert.deepEqual(counts, { mine: 4, fitting: 3 }, '実行のあとも、描画の側は、覚えた条件を使う')
      })

      test('呼び出し元に依らない derived は、app に1回だけ走り、依存先の状態を変えると宣言した操作が、結果を出したあとにだけ、走り直す', async () => {
        const counts = { mine: 0, fitting: 0 }
        const definition = lockerOf(build(), counts)
        const [first, second] = [definition.connect(alpha), definition.connect(beta)]

        for (const session of [first, second, first]) {
          session.candidates('stack', 'box')
          session.can('stack', { box: 'a1' })
          session.describe()
        }
        assert.equal(counts.fitting, 1)
        await finish(first, 'idle')
        first.candidates('stack', 'box')
        assert.equal(counts.fitting, 1, '依存先を変えない操作のあとは、走り直さない')
        await finish(first, 'raise')
        assert.equal(counts.fitting, 1, '聞かれるまでは、走らない')
        first.candidates('stack', 'box')
        second.candidates('stack', 'box')
        assert.equal(counts.fitting, 2)
      })
    })

    describe(`${library}: 実行のときは、条件を作り直す（描画の側には、古い条件が残る）`, () => {
      test('操作が、changes に書かずに状態を変えると、指せるものと、実行できるかは、古い条件のまま答えるが、実行は、作り直した条件で通す。その状態を変えると宣言した操作のあとで、描画の側も直る', async () => {
        const session = lockerOf(build()).connect(beta)
        session.candidates('stack', 'box')

        await finish(session, 'sneak')

        assert.deepEqual(session.read('limit'), { ok: true, value: 9 }, '状態そのものは、新しい値で読める')
        assert.deepEqual([session.candidates('stack', 'box'), session.can('stack', { box: 'b1' })], [['a1', 'n1'], false], '上限 5 のときの条件のまま')
        assert.deepEqual(await finish(session, 'stack', { box: 'b1' }), { last: true, value: null }, '大きさ 8 の箱を、上限 9 の条件で通す')
        assert.equal(session.can('stack', { box: 'b1' }), false, '実行が通ったあとも、実行できるかの答えは、古いまま（食い違う）')
        await finish(session, 'raise')
        assert.deepEqual([session.candidates('stack', 'box'), session.can('stack', { box: 'b1' })], [['a1', 'b1', 'n1'], true])
      })

      test('条件が厳しくなる向きに、changes に書かずに状態を変えると、実行できるかは、真のまま答えるが、実行は、作り直した条件で断り、文言に、新しい値が入る', async () => {
        const session = lockerOf(build()).connect(beta)
        session.candidates('stack', 'box')

        await finish(session, 'squeeze')

        assert.equal(session.can('stack', { box: 'a1' }), true, '上限 5 のときの条件のまま')
        assert.deepEqual(errorOf(await finish(session, 'stack', { box: 'a1' })), {
          code: 'unavailable',
          message: '指したものは、条件「大きさ が 2 以下」に合いません',
          issues: [{ path: ['box', 'size'], message: '条件「大きさ が 2 以下」に合いません', narrowing: { key: 'size', kind: 'range', maximum: 2 } }],
        })
        assert.equal(session.can('stack', { box: 'a1' }), true)
      })
    })

    describe(`${library}: derived が返したスキーマの誤り（組み立てでは分からず、その derived を、はじめて読んだときに分かる）`, () => {
      /**
       * open の条件の derived が、returned を返す箱の置き場。
       * @param {(tools: any) => unknown} returned
       * @param {{ runs: number }} [count]
       * @param {boolean} [listed] 同じ derived を、自分の箱の where にも書くか
       */
      const brokenBy = (returned, count = { runs: 0 }, listed = false) => {
        /** @type {any} */
        const tools = build()
        return app('broken', () => {
          const items = [{ id: 'a1', owner: 'alpha', size: 3 }]
          const flag = state('flag', z.boolean(), { read: () => true })
          const broken = derived([caller, flag], () => {
            count.runs += 1
            return returned(tools)
          })
          present(state('boxes', tools.list, { read: () => items }), { name: '箱' })
          present(state('own', tools.list, { read: () => items }), { name: '自分の箱', where: listed ? broken : null })
          present(operation('open', { input: tools.input(tools.ref(tools.box, '箱', broken)), changes: [], run: () => {} }), { name: '開ける' })
          present(operation('flip', { changes: [flag], run: () => {} }), { name: '切り替える' })
          // 条件が依る状態は、条件を見せる相手に、見せておく（第5版の決まり）
          present(flag, { name: '旗' })
        })(undefined)
      }
      const entityName = `${library}Box`
      /** @type {[string, (tools: any) => unknown, RegExp][]} */
      const mistakes = [
        ['ものの形に無い項目', (tools) => tools.unknownField(), new RegExp(`^ref\\(${entityName}, …\\) の条件の derived が返したスキーマ に書いた項目 ownr は、もの ${entityName} の形にありません（ある項目: id、owner、size）$`)],
        ['コアの読めない狭め方', (tools) => tools.unreadable(), new RegExp(`^ref\\(${entityName}, …\\) の条件の derived が返したスキーマ の #/properties/size の multipleOf は、読めない狭め方です`)],
        ['スキーマの中の関数の検査', (tools) => tools.functional(), /^ref の条件のスキーマに、関数の検査（.+）は書けません。/],
        ['スキーマでない値（真偽）', () => true, new RegExp(`^ref\\(${entityName}, …\\) の条件の derived が返したスキーマ はスキーマではありません（'~standard' がありません）`)],
        ['check（derived が返せるのは、スキーマか null）', () => check('いつでも', () => true), new RegExp(`^ref\\(${entityName}, …\\) の条件の derived が返したスキーマ はスキーマではありません`)],
      ]
      for (const [label, returned, message] of mistakes) {
        test(`${label}: 組み立ては通り、実行は failed（文言で、何が誤りかを言う）、can は偽、指せるものは空、表現（describe）は例外になる`, async () => {
          const session = brokenBy(returned).connect(alpha)
          const refused = errorOf(await finish(session, 'open', { box: 'a1' }))

          assert.equal(refused.code, 'failed')
          assert.match(refused.message, message)
          assert.deepEqual([session.can('open', { box: 'a1' }), session.candidates('open', 'box')], [false, []])
          assert.throws(() => session.describe(), (error) => error instanceof Error && message.test(error.message))
        })
      }

      test('where に書いた derived の誤りは、その一覧を読んだときに、failed になる（文言は、一覧の名前と、誤りを言う）', () => {
        const read = brokenBy((tools) => tools.unreadable(), undefined, true).connect(alpha).read('own')

        assert.equal(read.ok, false)
        assert.match(read.ok ? '' : read.error.message, /^own の where の derived が返したスキーマ の #\/properties\/size の multipleOf は、読めない狭め方です/)
      })

      test('同じ derived を、where と ref の条件の両方に書くと、誤りの文言の場所は、先に読まれた所になる（実行は、指す先を探すときに、where を先に読む）', async () => {
        const refused = errorOf(await finish(brokenBy((tools) => tools.unreadable(), undefined, true).connect(alpha), 'open', { box: 'a1' }))

        assert.match(refused.message, /^own の where の derived が返したスキーマ の #\/properties\/size の multipleOf は、読めない狭め方です/)
      })

      test('失敗した derived は、聞くたびには走り直さず、依存先が変わったあとで、走り直す', async () => {
        const count = { runs: 0 }
        const session = brokenBy((tools) => tools.unreadable(), count, true).connect(alpha)

        session.can('open', { box: 'a1' })
        session.candidates('open', 'box')
        session.read('own')
        assert.equal(count.runs, 1)
        await finish(session, 'flip')
        session.can('open', { box: 'a1' })
        assert.equal(count.runs, 2)
      })
    })
  }

  describe('null を返すあいだは、条件なし', () => {
    test('derived が null を返すと、絞り込まず、条件も付けない。表現には、条件の鍵ごと出ない', async () => {
      const tools = libraries[0].build()
      let strict = false
      const definition = app('loose', () => {
        const items = [{ id: 'a1', owner: 'alpha', size: 3 }, { id: 'b1', owner: 'beta', size: 8 }]
        const mode = state('mode', z.boolean(), { read: () => strict })
        const small = derived([mode], ([on]) => (on === true ? z.object({ size: z.int().max(5) }) : null))
        present(state('boxes', tools.list, { read: () => items }), { name: '箱', where: small })
        present(operation('open', { input: tools.input(tools.ref(tools.box, '箱', small)), changes: [], run: () => {} }), { name: '開ける' })
        present(operation('tighten', { changes: [mode], run: () => { strict = true } }), { name: '厳しくする' })
        present(mode, { name: '厳しさ' })
      })(undefined)
      const session = definition.connect(alpha)
      const before = operationView(session, 'open')

      assert.deepEqual([/** @type {unknown[]} */ (session.read('boxes').value).length, session.candidates('open', 'box')], [2, ['a1', 'b1']])
      assert.deepEqual([before.refs.box, 'x-entity-condition' in /** @type {Record<string, Record<string, object>>} */ (before.input).properties.box], [{ entity: 'zodBox', many: false }, false])
      await finish(session, 'tighten')
      assert.deepEqual([/** @type {unknown[]} */ (session.read('boxes').value).length, session.candidates('open', 'box')], [1, ['a1']])
    })
  })

  describe('実行のときは、指す先を探すときの絞り込み（where の derived）も、作り直す', () => {
    test('changes に書かずに、絞り込みを狭めると、読んだ一覧には、古い絞り込みのまま、その項目が見えているが、実行は、作り直した絞り込みで探して、一覧に無い、と断る', async () => {
      const tools = libraries[0].build()
      let strict = false
      const session = app('narrowed', () => {
        const items = [{ id: 'a1', owner: 'alpha', size: 3 }, { id: 'b1', owner: 'beta', size: 8 }]
        const mode = state('mode', z.boolean(), { read: () => strict })
        present(mode, { name: '厳しさ' })
        present(state('boxes', tools.list, { read: () => items }), { name: '箱', where: derived([mode], ([on]) => (on === true ? z.object({ size: z.int().max(5) }) : null)) })
        present(operation('open', { input: tools.input(tools.ref(tools.box, '箱')), changes: [], run: () => {} }), { name: '開ける' })
        present(operation('sneak', { changes: [], run: () => { strict = true } }), { name: '宣言せずに厳しくする' })
      })(undefined).connect(alpha)
      session.read('boxes')

      await finish(session, 'sneak')

      assert.deepEqual([/** @type {unknown[]} */ (session.read('boxes').value).length, session.can('open', { box: 'b1' })], [2, true], '古い絞り込みのまま')
      assert.deepEqual(errorOf(await finish(session, 'open', { box: 'b1' })), { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' })
      assert.deepEqual(await finish(session, 'open', { box: 'a1' }), { last: true, value: null })
    })
  })

  describe('present の where に書けるもの', () => {
    const item = zodTools.fields({ id: zodTools.id('ID'), owner: z.string().meta({ title: '持ち主' }) })
    const rows = () => [{ id: '1', owner: 'a' }, { id: '2', owner: 'b' }]
    /** @param {unknown} where @returns {import('./app.js').Session} */
    const listedBy = (where) => app('listed', () => { present(state('list', z.array(item), { read: rows }), { name: '一覧', where: /** @type {never} */ (where) }) })(undefined).connect(alpha)

    test('形を狭めたスキーマ: 合う項目だけが見える（ものでない要素の一覧にも書ける）', () => {
      assert.deepEqual(listedBy(z.object({ owner: z.literal('a') })).read('list'), { ok: true, value: [{ id: '1', owner: 'a' }] })
    })

    test('check(説明文, 関数): 関数が真を返した項目だけが見える', () => {
      assert.deepEqual(listedBy(check('b でない', (/** @type {{ owner: string }} */ found) => found.owner !== 'b')).read('list'), { ok: true, value: [{ id: '1', owner: 'a' }] })
    })

    test('要素の形に無い項目を書いたスキーマは、宣言時に、ある項目を言う例外になる', () => {
      assert.throws(() => listedBy(z.object({ ownr: z.literal('a') })), { message: 'list の where に書いた項目 ownr は、state list の要素の形にありません（ある項目: id、owner）' })
    })

    test('コアの読めない狭め方のスキーマは、宣言時に、何が読めないかを言う例外になる', () => {
      assert.throws(() => listedBy(z.object({ owner: z.string().max(3) })), /^Error: list の where の #\/properties\/owner の maxLength は、読めない狭め方です/)
    })

    test('関数、真偽は、宣言時に、書き方を言う例外になる', () => {
      assert.throws(() => listedBy(() => true), { message: 'list の where は、関数では書けません。形を狭めたスキーマか、それを返す derived か、check(説明文, 関数) で書きます' })
      assert.throws(() => listedBy(true), /^Error: list の where はスキーマではありません/)
    })

    test('外へ出さない項目（writeOnly）も、条件に書ける。その項目は、読んだ値には出ない', () => {
      const hidden = zodTools.fields({ id: zodTools.id('ID'), owner: z.string().meta({ writeOnly: true }) })
      const session = app('hidden', () => { present(state('list', z.array(hidden), { read: rows }), { name: '一覧', where: derived([caller], ([who]) => z.object({ owner: z.literal(who.kind === 'person' ? 'a' : 'b') })) }) })(undefined).connect(alpha)

      assert.deepEqual(session.read('list'), { ok: true, value: [{ id: '1' }] })
    })
  })
})
