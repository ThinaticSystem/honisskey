/**
 * 試し書き: 指したものの条件を、宣言で書く。ものを指す入力 ref(もの, 表示名, ...条件) の3つ目からあとに、ものの形を狭めたスキーマを並べる。
 * コアは、条件のスキーマを JSON Schema に直し、その JSON Schema で、ものの値を自分で確かめる（検証ライブラリの検証には通さない。作者の関数も呼ばない）。
 * 3つの検証ライブラリで同じ条件を書けること、断り方の3つと順、合わない所の添え方、describe への出し方、いま指せるもの、宣言の誤りを確かめる。
 * 関数で確かめる条件（check）、足した狭め方、条件のスキーマの中の関数の検査は、app.check.test.js。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { actor, app, caller, derived, narrowingsOf, operation, present, state } from './index.js'
import * as zodTools from '../schema/zod.js'
import * as valibotTools from '../schema/valibot.js'
import * as arktypeTools from '../schema/arktype.js'

const { entity, fields, id, ref } = zodTools

const STATUSES = Object.freeze({ running: '実行中', failed: '失敗', cancelled: '中止' })

/** @typedef {{ id: string, liked: boolean, reaction: string | null, kind: string, status: keyof typeof STATUSES }} Note */

/** @returns {Note[]} */
const notesOf = () => [
  { id: 'n1', liked: false, reaction: null, kind: 'image/png', status: 'running' },
  { id: 'n2', liked: true, reaction: 'like', kind: 'text/plain', status: 'failed' },
  { id: 'n3', liked: false, reaction: 'star', kind: 'image/gif', status: 'cancelled' },
]

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('./app.js').Session} session @param {string} name @returns {import('./app.js').OperationView} */
function operationView(session, name) {
  const view = session.describe().find((candidate) => candidate.name === name)
  assert.ok(view?.type === 'operation', name)
  return view
}

/** @param {import('./app.js').Element} element @returns {import('./app.js').ElementError} */
function errorOf(element) {
  assert.ok('error' in element, '断られること')
  return element.error
}

/**
 * 同じ4つの条件（等しい・値がある・どれか・〜で始まる）を、ライブラリごとの語で書いたもの。
 * list は状態のスキーマ、inputs は、条件を書いた、ものを指す入力を1つ持つ、操作ごとの入力。
 */
const libraries = [
  {
    library: 'zod',
    build: () => {
      const note = zodTools.entity('note', zodTools.fields({
        id: zodTools.id('ノートID'), liked: z.boolean(), reaction: z.string().nullable(), kind: z.string(), status: zodTools.choice('状態', STATUSES),
      }))
      /** @param {z.ZodType} pointing */
      const input = (pointing) => zodTools.fields({ note: pointing })
      return {
        note,
        list: z.array(note),
        inputs: {
          like: input(zodTools.ref(note, 'ノート', z.object({ liked: z.literal(false) }))),
          unreact: input(zodTools.ref(note, 'ノート', z.object({ reaction: z.string() }))),
          retry: input(zodTools.ref(note, 'ノート', z.object({ status: z.enum(['failed', 'cancelled']) }))),
          show: input(zodTools.ref(note, 'ノート', z.object({ kind: z.string().startsWith('image/') }))),
        },
        mistaken: () => zodTools.ref(note, 'ノート', /** @type {any} */ (z.object({ favourited: z.literal(false) }))),
      }
    },
  },
  {
    library: 'valibot',
    build: () => {
      const note = valibotTools.entity('note', valibotTools.fields({
        id: valibotTools.id('ノートID'), liked: v.boolean(), reaction: v.nullable(v.string()), kind: v.string(), status: valibotTools.choice('状態', STATUSES),
      }))
      /** @param {v.GenericSchema} pointing */
      const input = (pointing) => valibotTools.outermost(valibotTools.fields({ note: pointing }))
      return {
        note,
        list: valibotTools.outermost(v.array(note)),
        inputs: {
          like: input(valibotTools.ref(note, 'ノート', v.object({ liked: v.literal(false) }))),
          unreact: input(valibotTools.ref(note, 'ノート', v.object({ reaction: v.string() }))),
          retry: input(valibotTools.ref(note, 'ノート', v.object({ status: v.picklist(['failed', 'cancelled']) }))),
          show: input(valibotTools.ref(note, 'ノート', v.object({ kind: v.pipe(v.string(), v.startsWith('image/')) }))),
        },
        mistaken: () => valibotTools.ref(note, 'ノート', /** @type {any} */ (v.object({ favourited: v.literal(false) }))),
      }
    },
  },
  {
    library: 'arktype',
    build: () => {
      const note = arktypeTools.entity('note', arktypeTools.fields({
        id: arktypeTools.id('ノートID'), liked: 'boolean', reaction: 'string | null', kind: 'string', status: arktypeTools.choice('状態', STATUSES),
      }))
      /** @param {import('arktype').Type} pointing */
      const input = (pointing) => arktypeTools.fields({ note: pointing })
      return {
        note,
        list: note.array(),
        inputs: {
          like: input(arktypeTools.ref(note, 'ノート', type({ liked: 'false' }))),
          unreact: input(arktypeTools.ref(note, 'ノート', type({ reaction: 'string' }))),
          retry: input(arktypeTools.ref(note, 'ノート', type({ status: "'failed' | 'cancelled'" }))),
          show: input(arktypeTools.ref(note, 'ノート', type({ kind: /^image\// }))),
        },
        mistaken: () => arktypeTools.ref(note, 'ノート', /** @type {any} */ (type({ favourited: 'false' }))),
      }
    },
  },
]

/**
 * @param {ReturnType<typeof libraries[number]['build']>} built
 * @returns {{ session: import('./app.js').Session, ran: unknown[] }} ran は、run が受け取った、指したものの実体
 */
function assembleWith({ note, list, inputs }) {
  const stored = notesOf()
  /** @type {unknown[]} */
  const ran = []
  const session = app('conditions', () => {
    const notes = state('notes', /** @type {import('./standard.js').Schema} */ (list), { read: () => stored })
    present(notes, { name: 'ノート' })
    for (const [name, input] of Object.entries(inputs)) {
      present(operation(name, { input: /** @type {import('./standard.js').Schema} */ (input), changes: [note], run: (given) => { ran.push(given.note) } }), { name })
    }
  })(undefined).connect({ kind: 'person', client: null, identity: null })
  return { session, ran }
}

describe('指したものの条件（ref の3つ目に書く、形を狭めたスキーマ）', () => {
  describe('基本: 3つの検証ライブラリで、同じ条件を書ける', () => {
    for (const { library, build } of libraries) {
      test(`${library}: 条件に合うものを指すと実行し、run は、ものの実体を、そのまま受け取る`, async () => {
        const { session, ran } = assembleWith(build())

        const done = await finish(session, 'like', { note: 'n1' })

        assert.deepEqual(done, { last: true, value: null })
        assert.deepEqual(ran, [{ id: 'n1', liked: false, reaction: null, kind: 'image/png', status: 'running' }], '条件に書いていない項目も、落ちない')
      })

      test(`${library}: 条件に合わないものを指すと、unavailable で断り、どの入力のものの、どの項目が、どの狭め方に合わないかを添える。文言は、コアが作る`, async () => {
        const { session, ran } = assembleWith(build())

        const refused = errorOf(await finish(session, 'like', { note: 'n2' }))
        const unlisted = errorOf(await finish(session, 'retry', { note: 'n1' }))

        assert.deepEqual(refused, {
          code: 'unavailable',
          message: '指したものは、条件「liked が false」に合いません',
          issues: [{ path: ['note', 'liked'], message: '条件「liked が false」に合いません', narrowing: { key: 'liked', kind: 'equals', value: false } }],
        })
        assert.deepEqual([unlisted.message, unlisted.issues?.map((issue) => issue.path)], ['指したものは、条件「状態 が 失敗・中止 のどれか」に合いません', [['note', 'status']]], '選択肢は、表示名で、ものの形に書いた順')
        assert.deepEqual(ran, [])
      })

      test(`${library}: 等しい・値がある・どれか・〜で始まる の4つの条件を、押す前に確かめられ、いま指せるものを並べられる`, () => {
        const { session } = assembleWith(build())

        const pressable = Object.fromEntries(['like', 'unreact', 'retry', 'show'].map((name) => [name, ['n1', 'n2', 'n3'].map((note) => session.can(name, { note }))]))
        const pointable = Object.fromEntries(['like', 'unreact', 'retry', 'show'].map((name) => [name, session.candidates(name, 'note')]))

        assert.deepEqual(pressable, { like: [true, false, true], unreact: [false, true, true], retry: [false, true, true], show: [true, false, true] })
        assert.deepEqual(pointable, { like: ['n1', 'n3'], unreact: ['n2', 'n3'], retry: ['n2', 'n3'], show: ['n1', 'n3'] })
      })

      test(`${library}: 条件は、表現の refs と、入力の JSON Schema の x-entity-condition に、JSON Schema として出て、同じ狭め方として読める`, () => {
        const { session } = assembleWith(build())

        const read = Object.fromEntries(['like', 'unreact', 'retry', 'show'].map((name) => {
          const view = operationView(session, name)
          const reference = view.refs.note
          assert.ok('entity' in reference && reference.condition !== undefined, name)
          assert.deepEqual(/** @type {any} */ (view.input).properties.note['x-entity-condition'], reference.condition, '入力の JSON Schema にも、同じものが載る')
          assert.equal(reference.condition.type, 'object')
          return [name, narrowingsOf(reference.condition).map((narrowing) => ('values' in narrowing ? { ...narrowing, values: narrowing.values.toSorted() } : narrowing))]
        }))

        assert.deepEqual(read, {
          like: [{ key: 'liked', kind: 'equals', value: false }],
          unreact: [{ key: 'reaction', kind: 'present' }],
          retry: [{ key: 'status', kind: 'oneOf', values: ['cancelled', 'failed'] }],
          show: [{ key: 'kind', kind: 'startsWith', prefix: 'image/' }],
        })
      })

      test(`${library}: ものの形に無い項目を条件に書くと、組み立てのときに、項目の名前と、ある項目を言う例外になる`, () => {
        const { mistaken } = build()

        assert.throws(mistaken, { message: 'ref(note, …) の条件 に書いた項目 favourited は、もの note の形にありません（ある項目: id、liked、reaction、kind、status）' })
      })
    }
  })

  /** 門が開くまで実行できない操作と、条件を書いた入力を2つ持つ操作を持つ定義 */
  function assemble() {
    const tag = entity('tag', fields({ id: id('タグID'), locked: z.boolean().meta({ title: '固定' }) }))
    const note = entity('note', fields({ id: id('ノートID'), liked: z.boolean().meta({ title: 'お気に入り' }), tags: z.array(tag).meta({ title: 'タグ' }) }))
    const stored = [
      { id: 'n1', liked: false, tags: [{ id: 't1', locked: false }, { id: 't2', locked: true }] },
      { id: 'n2', liked: true, tags: [] },
    ]
    /** @type {unknown[]} */
    const calls = []
    let open = false
    const definition = app('probe', () => {
      const gate = state('gate', z.boolean().meta({ title: '開いている' }), { read: () => open })
      const feed = state('feed', z.array(note), { read: () => stored })
      const unlock = operation('unlock', { changes: [gate], run: () => { open = true } })
      const like = operation('like', {
        input: fields({ note: ref(note, 'ノート', z.object({ liked: z.literal(false) })) }),
        when: derived([gate], ([value]) => value === true),
        changes: [note],
        run: (input) => { calls.push(['like', /** @type {{ id: string }} */ (input.note).id]) },
      })
      const move = operation('move', {
        input: fields({
          from: ref(note, '元のノート', z.object({ liked: z.literal(true) })),
          to: ref(note, '先のノート', z.object({ liked: z.literal(false) })),
          tags: z.array(ref(tag, 'タグ', z.object({ locked: z.literal(false) }))).meta({ title: '移すタグ' }),
        }),
        changes: [note],
        run: () => { calls.push(['move']) },
      })
      present(gate, { name: '門' })
      present(unlock, { to: [actor.person], name: '開ける' })
      present(feed, { name: '流れ' })
      present(like, { name: 'お気に入りに入れる' })
      present(move, { name: 'タグを移す' })
    })(undefined)
    /** @param {'person' | 'agent'} kind */
    const as = (kind) => definition.connect({ kind, client: null, identity: null })
    return { person: as('person'), agent: as('agent'), calls }
  }

  describe('断り方の3つと、確かめる順', () => {
    test('状態に依る条件が成り立たないと、指す先を探すより先に、先に済ませる操作を添えて断る（無いものを指していても）', async () => {
      const { person, calls } = assemble()

      const existing = errorOf(await finish(person, 'like', { note: 'n1' }))
      const missing = errorOf(await finish(person, 'like', { note: 'n9' }))
      const unmet = errorOf(await finish(person, 'like', { note: 'n2' }))

      const expected = { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['unlock'] }
      assert.deepEqual([existing, missing, unmet], [expected, expected, expected])
      assert.deepEqual([person.can('like', { note: 'n1' }), calls], [false, []])
    })

    test('先に済ませる操作が見えない呼び出し元には、名前を添えずに、同じ順で断る', async () => {
      const { agent } = assemble()

      const refused = errorOf(await finish(agent, 'like', { note: 'n9' }))

      assert.deepEqual(refused, { code: 'unavailable', message: 'いまはこの操作を実行できません' })
    })

    test('状態に依る条件が成り立っていて、指したものが無いと、unresolved_reference で断る', async () => {
      const { person } = assemble()
      await finish(person, 'unlock')

      const refused = errorOf(await finish(person, 'like', { note: 'n9' }))

      assert.deepEqual(refused, { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' })
    })

    test('指したものがあって、条件に合わないと、先に済ませる操作を添えずに、unavailable で断る', async () => {
      const { person, calls } = assemble()
      await finish(person, 'unlock')

      const refused = errorOf(await finish(person, 'like', { note: 'n2' }))
      const done = await finish(person, 'like', { note: 'n1' })

      assert.deepEqual([refused.code, refused.message, Object.keys(refused).toSorted()], ['unavailable', '指したものは、条件「お気に入り が false」に合いません', ['code', 'issues', 'message']])
      assert.deepEqual([done, calls], [{ last: true, value: null }, [['like', 'n1']]])
    })

    test('入力の形が正しくないと、状態に依る条件より先に、invalid_input で断る', async () => {
      const { person } = assemble()

      const refused = errorOf(await finish(person, 'like', { note: 7 }))

      assert.equal(refused.code, 'invalid_input')
    })
  })

  describe('合わない所の添え方', () => {
    test('条件を書いた入力が2つあると、合わないほうの入力の名前が、issues の path の先頭に出る', async () => {
      const { person } = assemble()

      const second = errorOf(await finish(person, 'move', { from: 'n2', to: 'n2', tags: [] }))
      const both = errorOf(await finish(person, 'move', { from: 'n1', to: 'n2', tags: [] }))

      assert.deepEqual(second.issues?.map((issue) => issue.path), [['to', 'liked']])
      assert.deepEqual(both.issues?.map((issue) => issue.path), [['from', 'liked'], ['to', 'liked']])
      assert.equal(both.message, '指したものは、条件「お気に入り が true」「お気に入り が false」に合いません', '文言には、合わない条件を、入力の順に並べる')
    })

    test('複数のものを指す入力は、合わないものが何番目かも、path に入る', async () => {
      const { person, calls } = assemble()

      const refused = errorOf(await finish(person, 'move', { from: 'n2', to: 'n1', tags: ['t1', 't2'] }))
      const done = await finish(person, 'move', { from: 'n2', to: 'n1', tags: ['t1'] })

      assert.deepEqual(refused.issues?.map((issue) => issue.path), [['tags', 1, 'locked']])
      assert.deepEqual([done, calls], [{ last: true, value: null }, [['move']]])
    })
  })

  describe('いま指せるもの（candidates）', () => {
    test('見えていて、その入力の条件に合うものだけを、見分ける値で返す。入れ子のものも、複数のものを指す入力も同じ', () => {
      const { person } = assemble()

      assert.deepEqual([person.candidates('move', 'from'), person.candidates('move', 'to'), person.candidates('move', 'tags')], [['n2'], ['n1'], ['t1']])
    })

    test('状態に依る条件が成り立たないあいだも、指せるものは変わらない（押せるかは can が答える）', () => {
      const { person } = assemble()

      assert.deepEqual([person.candidates('like', 'note'), person.can('like', { note: 'n1' })], [['n1'], false])
    })

    test('その名前の操作や、ものを指す入力が無ければ、空を返す', () => {
      const { person, agent } = assemble()

      assert.deepEqual([person.candidates('missing', 'note'), person.candidates('like', 'missing'), agent.candidates('unlock', 'note')], [[], [], []])
    })
  })

  describe('入れ子のもの、種類ごとに形の違うもの、同じものの別の形', () => {
    test('入れ子のものの条件に書けるのは、そのものの項目だけ。親の項目を書くと、形に無い項目として例外になる', () => {
      const choice = entity('choice', fields({ id: id('選択肢ID'), open: z.boolean() }))
      entity('poll', fields({ id: id('投票ID'), voted: z.boolean(), choices: z.array(choice) }))

      assert.doesNotThrow(() => ref(choice, '選択肢', z.object({ open: z.literal(true) })))
      assert.throws(() => ref(choice, '選択肢', /** @type {any} */ (z.object({ voted: z.literal(false) }))), /条件 に書いた項目 voted は、もの choice の形にありません（ある項目: id、open）/)
    })

    test('種類ごとに形の違うものは、どれかの種類にある項目を、条件に書ける。その項目の無い種類のものは、条件に合わない', () => {
      const notice = entity('notice', z.discriminatedUnion('type', [
        fields({ type: z.literal('follow'), id: id('通知ID'), read: z.boolean() }),
        fields({ type: z.literal('mention'), id: id('通知ID'), read: z.boolean(), text: z.string() }),
      ]))
      const session = app('notices', () => {
        const notices = state('notices', z.array(notice), { read: () => [{ type: 'follow', id: 'a', read: false }, { type: 'mention', id: 'b', read: false, text: '' }, { type: 'mention', id: 'c', read: true, text: 'x' }] })
        present(notices, { name: '通知' })
        present(operation('mark', { input: fields({ notice: ref(notice, '通知', z.object({ read: z.literal(false) })) }), changes: [notice], run: () => {} }), { name: '既読にする' })
        present(operation('quote', { input: fields({ notice: ref(notice, '通知', z.object({ text: z.string().min(1) })) }), changes: [], run: () => {} }), { name: '引く' })
      })(undefined).connect({ kind: 'person', client: null, identity: null })

      assert.deepEqual([session.candidates('mark', 'notice'), session.candidates('quote', 'notice')], [['a', 'b'], ['c']])
      assert.deepEqual(narrowingsOf(/** @type {any} */ (operationView(session, 'quote').refs.notice).condition), [{ key: 'text', kind: 'nonEmpty' }])
    })

    test('同じものの別の形にだけある項目を、条件に書くと、その項目を持つ形で出ているものだけが、条件に合う', () => {
      const user = entity('user', fields({ id: id('ユーザーID'), name: z.string() }))
      const detail = entity(user, fields({ id: id('ユーザーID'), name: z.string(), bio: z.string().nullable() }))
      const session = app('users', () => {
        const found = state('found', z.array(user), { read: () => [{ id: 'u1', name: 'a' }] })
        const opened = state('opened', z.nullable(detail), { read: () => ({ id: 'u2', name: 'b', bio: null }) })
        present(found, { name: '探した結果' })
        present(opened, { name: '詳細' })
        present(operation('introduce', { input: fields({ user: ref(detail, 'ユーザー', z.object({ bio: z.null() })) }), changes: [], run: () => {} }), { name: '紹介を書く' })
      })(undefined).connect({ kind: 'person', client: null, identity: null })

      assert.deepEqual(session.candidates('introduce', 'user'), ['u2'])
      assert.deepEqual(narrowingsOf(/** @type {any} */ (operationView(session, 'introduce').refs.user).condition), [{ key: 'bio', kind: 'absent' }])
      assert.throws(() => ref(user, 'ユーザー', /** @type {any} */ (z.object({ bio: z.null() }))), /もの user の形にありません/, '条件は、ref の1つ目に渡した形と比べる')
    })
  })

  describe('誤り', () => {
    const note = entity('note', fields({ id: id('ノートID'), liked: z.boolean() }))

    test('条件に、関数を渡すと、スキーマではない、という例外になる', () => {
      assert.throws(() => ref(note, 'ノート', /** @type {any} */ ((/** @type {{ liked: boolean }} */ found) => !found.liked)), /ref\(note, …\) の条件 はスキーマではありません/)
    })

    test('条件に、object でないスキーマか、項目の無い object を渡すと、書き方を言う例外になる', () => {
      const expected = { message: 'ref(note, …) の条件 は、ものの形を狭めたスキーマ（項目を1つ以上書いた object）にします' }

      assert.throws(() => ref(note, 'ノート', /** @type {any} */ (z.string())), expected)
      assert.throws(() => ref(note, 'ノート', /** @type {any} */ (z.object({}))), expected)
    })

    test('状態（一覧）を渡して、条件を書くと、ものを宣言して、それを指すように言う例外になる（第6版: 前は、条件は書けない、という例外）', () => {
      const build = app('bad', () => {
        const rows = state('rows', z.array(fields({ id: id('ID'), done: z.boolean() })), { read: () => [] })
        ref(rows, '行', /** @type {any} */ (z.object({ done: z.literal(false) })))
      })

      assert.throws(() => build(undefined), { message: 'ref の1つ目には、もの（entity が返した値）を渡します（渡されたのは、状態 rows）。一覧の項目を指すには、項目の形を entity(名前, 形) で宣言して、状態のスキーマに置き、ref(もの, 表示名, ...条件) で、そのものを指します' })
    })

    test('x-entity-condition を、ref を通さずに、じかに書いても、コアは、その JSON Schema で確かめる。読めない狭め方なら、置いた場所を言う例外になる', () => {
      /** @param {Record<string, unknown>} condition */
      const build = (condition) => app('direct', () => {
        present(state('notes', z.array(note), { read: () => [{ id: 'n1', liked: false }, { id: 'n2', liked: true }] }), { name: 'ノート' })
        present(operation('act', { input: fields({ note: z.string().meta({ 'x-entity-ref': 'note', 'x-entity-condition': condition }) }), changes: [], run: () => {} }), { name: 'する' })
      })(undefined).connect({ kind: 'person', client: null, identity: null })

      assert.deepEqual(build({ type: 'object', properties: { liked: { const: true } } }).candidates('act', 'note'), ['n2'])
      assert.throws(() => build({ type: 'object', properties: { liked: { not: { const: true } } } }), /operation act の input の #\/properties\/note の x-entity-condition の #\/properties\/liked の not、type（無し）?は、読めない狭め方です|x-entity-condition の #\/properties\/liked の .+は、読めない狭め方です/)
    })

    test('x-entity-condition を、ものを指さない項目に書くと、JSON Schema が読めない、という例外になる', () => {
      const build = app('bad', () => { operation('act', { input: fields({ note: z.string().meta({ 'x-entity-condition': { type: 'object' } }) }), changes: [], run: () => {} }) })

      assert.throws(() => build(undefined), /x-entity-condition は、x-entity-ref と同じ項目に、JSON Schema のオブジェクトで書きます/)
    })

  })

  describe('実行条件（when）は、derived だけ（関数の実行条件は、無い）', () => {
    test('when の derived は、指したものを受け取らない（受け取るのは、依存先の状態と、呼び出し元だけ）。run は、指したものも受け取る', async () => {
      const note = entity('note', fields({ id: id('ノートID'), liked: z.boolean() }))
      /** @type {unknown[][]} */
      const received = []
      const session = app('guarded', () => {
        present(state('notes', z.array(note), { read: () => [{ id: 'n1', liked: false }] }), { name: 'ノート' })
        const row = entity('row', fields({ id: id('行ID') }))
        const rows = state('rows', z.array(row), { read: () => [{ id: 'r1' }] })
        present(rows, { name: '行' })
        present(operation('like', {
          input: fields({ note: ref(note, 'ノート'), row: ref(row, '行') }),
          when: derived([caller], (values) => {
            received.push(values)
            return values[0].identity !== null
          }),
          changes: [],
          yields: z.array(z.string()),
          run: (input) => Object.keys(input),
        }), { name: 'お気に入りに入れる' })
      })(undefined).connect({ kind: 'person', client: null, identity: 'alpha' })

      const able = session.can('like', { note: 'n1', row: 'r1' })
      const done = await finish(session, 'like', { note: 'n1', row: 'r1' })

      assert.deepEqual([able, 'value' in done ? done.value : null], [true, ['note', 'row']], 'run は、指したものも受け取る')
      assert.deepEqual(received, [[{ kind: 'person', client: null, identity: 'alpha' }], [{ kind: 'person', client: null, identity: 'alpha' }]])
    })
  })
})
