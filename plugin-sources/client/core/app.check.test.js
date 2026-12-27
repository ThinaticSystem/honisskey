/**
 * 試し書き: 関数で確かめる条件 check(説明文, 関数) と、足した狭め方（数の範囲・配列の数・または）と、条件のスキーマの中の関数の検査。
 * check は、ものを指す入力 ref(もの, 表示名, ...条件) の3つ目からあとに、形を狭めたスキーマと並べて書く。コアは、指したもの1つだけを渡して呼ぶ。
 * 3つの検証ライブラリで、同じ結果になること、断り方（宣言の条件・関数の条件・両方）、describe への出し方、誤りを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { app, check, narrowingsOf, operation, present, state } from './index.js'
import * as zodTools from '../schema/zod.js'
import * as valibotTools from '../schema/valibot.js'
import * as arktypeTools from '../schema/arktype.js'

const { entity, fields, id, ref } = zodTools

/** @typedef {{ id: string, open: boolean, expiresAt: number, size: number, tags: string[], owner: string | null, kind: string }} File */

/** @returns {File[]} */
const filesOf = () => [
  { id: 'f1', open: true, expiresAt: 200, size: 3, tags: ['a', 'b'], owner: null, kind: 'image/png' },
  { id: 'f2', open: false, expiresAt: 200, size: 0, tags: [], owner: 'me', kind: 'text/plain' },
  { id: 'f3', open: true, expiresAt: 50, size: 12, tags: ['a', 'b', 'c', 'd', 'e'], owner: 'you', kind: 'draft' },
]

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

const NOW = 100
/** 期限の前。指したものだけから決まる（いまの時刻は、ここでは定数） */
const beforeDeadline = (/** @type {{ expiresAt: number }} */ file) => file.expiresAt > NOW

/**
 * 同じ条件を、ライブラリごとの語で書いたもの。inputs は、条件を並べた、ものを指す入力を1つ持つ、操作ごとの入力。
 * close は、宣言の条件と check。extend は、check だけ（1つの app の中では、同じものの、同じ説明文の check は、1つなので、説明文を変えてある）。shrink・tag・claim は、足した狭め方（数の範囲・配列の数・または）。
 * functions は、条件のスキーマの中に、関数の検査を書いたもの（組み立てで、例外になるはず）。
 */
const libraries = [
  {
    library: 'zod',
    build: () => {
      const file = zodTools.entity('file', zodTools.fields({
        id: zodTools.id('ファイルID'), open: z.boolean().meta({ title: '受付中' }), expiresAt: z.number(), size: z.int().meta({ title: '大きさ' }),
        tags: z.array(z.string()).meta({ title: 'タグ' }), owner: z.string().nullable().meta({ title: '持ち主' }), kind: z.string().meta({ title: '種類' }),
      }))
      /** @param {z.ZodType} pointing */
      const input = (pointing) => zodTools.fields({ file: pointing })
      return {
        file,
        list: z.array(file),
        inputs: () => ({
          close: input(zodTools.ref(file, 'ファイル', z.object({ open: z.literal(true) }), check('期限の前', (found) => found.expiresAt > NOW))),
          extend: input(zodTools.ref(file, 'ファイル', check('まだ切れていない', beforeDeadline))),
          shrink: input(zodTools.ref(file, 'ファイル', z.object({ size: z.int().min(1).max(9) }))),
          tag: input(zodTools.ref(file, 'ファイル', z.object({ tags: z.array(z.string()).min(1).max(4) }))),
          claim: input(zodTools.ref(file, 'ファイル', z.union([z.object({ owner: z.null() }), z.object({ kind: z.literal('draft') })]))),
        }),
        functions: {
          '関数の検査（項目）': () => zodTools.ref(file, 'ファイル', z.object({ open: z.boolean().refine((value) => value) })),
          '関数の検査（全体）': () => zodTools.ref(file, 'ファイル', z.object({ open: z.boolean() }).refine((value) => value.open)),
          '値を変える検査': () => zodTools.ref(file, 'ファイル', z.object({ kind: z.string().transform((value) => value.length) })),
        },
      }
    },
  },
  {
    library: 'valibot',
    build: () => {
      const file = valibotTools.entity('file', valibotTools.fields({
        id: valibotTools.id('ファイルID'), open: v.pipe(v.boolean(), v.title('受付中')), expiresAt: v.number(), size: v.pipe(v.number(), v.integer(), v.title('大きさ')),
        tags: v.pipe(v.array(v.string()), v.title('タグ')), owner: v.pipe(v.nullable(v.string()), v.title('持ち主')), kind: v.pipe(v.string(), v.title('種類')),
      }))
      /** @param {v.GenericSchema} pointing */
      const input = (pointing) => valibotTools.outermost(valibotTools.fields({ file: pointing }))
      return {
        file,
        list: valibotTools.outermost(v.array(file)),
        inputs: () => ({
          close: input(valibotTools.ref(file, 'ファイル', v.object({ open: v.literal(true) }), check('期限の前', (found) => found.expiresAt > NOW))),
          extend: input(valibotTools.ref(file, 'ファイル', check('まだ切れていない', beforeDeadline))),
          shrink: input(valibotTools.ref(file, 'ファイル', v.object({ size: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(9)) }))),
          tag: input(valibotTools.ref(file, 'ファイル', v.object({ tags: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(4)) }))),
          claim: input(valibotTools.ref(file, 'ファイル', v.union([v.object({ owner: v.null() }), v.object({ kind: v.literal('draft') })]))),
        }),
        functions: {
          '関数の検査（項目）': () => valibotTools.ref(file, 'ファイル', v.object({ open: v.pipe(v.boolean(), v.check((value) => value)) })),
          '関数の検査（全体）': () => valibotTools.ref(file, 'ファイル', v.pipe(v.object({ open: v.boolean() }), v.check((value) => value.open))),
          '値を変える検査': () => valibotTools.ref(file, 'ファイル', /** @type {any} */ (v.object({ kind: v.pipe(v.string(), v.transform((value) => value.length)) }))),
        },
      }
    },
  },
  {
    library: 'arktype',
    build: () => {
      const file = arktypeTools.entity('file', arktypeTools.fields({
        id: arktypeTools.id('ファイルID'), open: type('boolean').configure({ title: '受付中' }), expiresAt: 'number', size: type('number.integer').configure({ title: '大きさ' }),
        tags: type('string[]').configure({ title: 'タグ' }), owner: type('string | null').configure({ title: '持ち主' }), kind: type('string').configure({ title: '種類' }),
      }))
      /** @param {import('arktype').Type} pointing */
      const input = (pointing) => arktypeTools.fields({ file: pointing })
      return {
        file,
        list: file.array(),
        inputs: () => ({
          close: input(arktypeTools.ref(file, 'ファイル', type({ open: 'true' }), check('期限の前', (found) => found.expiresAt > NOW))),
          extend: input(arktypeTools.ref(file, 'ファイル', check('まだ切れていない', beforeDeadline))),
          shrink: input(arktypeTools.ref(file, 'ファイル', type({ size: '1 <= number.integer <= 9' }))),
          tag: input(arktypeTools.ref(file, 'ファイル', type({ tags: '1 <= string[] <= 4' }))),
          claim: input(arktypeTools.ref(file, 'ファイル', type({ owner: 'null' }).or({ kind: "'draft'" }))),
        }),
        functions: {
          '関数の検査（項目）': () => arktypeTools.ref(file, 'ファイル', type({ kind: type('string').narrow((value) => value !== '') })),
          '関数の検査（全体）': () => arktypeTools.ref(file, 'ファイル', type({ open: 'boolean' }).narrow((value) => value.open)),
          '値を変える検査': () => arktypeTools.ref(file, 'ファイル', /** @type {any} */ (type({ kind: type('string').pipe((value) => value.length) }))),
        },
      }
    },
  },
]

/**
 * @param {ReturnType<typeof libraries[number]['build']>} built
 * @returns {{ session: import('./app.js').Session, ran: unknown[] }} ran は、run が受け取った、指したものの実体
 */
function assembleWith({ file, list, inputs }) {
  const stored = filesOf()
  /** @type {unknown[]} */
  const ran = []
  const session = app('checks', () => {
    present(state('files', /** @type {import('./standard.js').Schema} */ (list), { read: () => stored }), { name: 'ファイル' })
    for (const [name, input] of Object.entries(inputs())) {
      present(operation(name, { input: /** @type {import('./standard.js').Schema} */ (input), changes: [file], run: (given) => { ran.push(given.file) } }), { name })
    }
  })(undefined).connect({ kind: 'person', client: null, identity: null })
  return { session, ran }
}

const NAMES = ['close', 'extend', 'shrink', 'tag', 'claim']

describe('関数で確かめる条件（check）と、足した狭め方', () => {
  describe('基本: 3つの検証ライブラリで、同じ結果になる', () => {
    for (const { library, build } of libraries) {
      test(`${library}: 宣言の条件と check に、すべて合うものだけを、押せて、指せて、実行できる`, async () => {
        const { session, ran } = assembleWith(build())

        const pressable = Object.fromEntries(NAMES.map((name) => [name, ['f1', 'f2', 'f3'].map((file) => session.can(name, { file }))]))
        const pointable = Object.fromEntries(NAMES.map((name) => [name, session.candidates(name, 'file')]))
        const done = await finish(session, 'close', { file: 'f1' })

        assert.deepEqual(pressable, {
          close: [true, false, false], extend: [true, true, false], shrink: [true, false, false], tag: [true, false, false], claim: [true, false, true],
        })
        assert.deepEqual(pointable, { close: ['f1'], extend: ['f1', 'f2'], shrink: ['f1'], tag: ['f1'], claim: ['f1', 'f3'] })
        assert.deepEqual([done, ran], [{ last: true, value: null }, [filesOf()[0]]])
      })

      test(`${library}: 足した狭め方（数の範囲・配列の数・または）が、同じ狭め方に読めて、同じ文で断られる`, async () => {
        const { session } = assembleWith(build())

        const read = Object.fromEntries(['shrink', 'tag', 'claim'].map((name) => {
          const reference = operationView(session, name).refs.file
          assert.ok('entity' in reference && reference.condition !== undefined, name)
          const narrowings = narrowingsOf(reference.condition)
          // 「または」の選び方の順は、ライブラリで違う（arktype は、名前順に並べ替える）
          return [name, narrowings.map((narrowing) => (narrowing.kind === 'anyOf' ? { ...narrowing, options: narrowing.options.toSorted((left, right) => left[0].key.localeCompare(right[0].key)) } : narrowing))]
        }))
        const refusals = Object.fromEntries(await Promise.all(['shrink', 'tag'].map(async (name) => [name, errorOf(await finish(session, name, { file: 'f3' }))])))
        const either = errorOf(await finish(session, 'claim', { file: 'f2' }))

        assert.deepEqual(read, {
          shrink: [{ key: 'size', kind: 'range', minimum: 1, maximum: 9 }],
          tag: [{ key: 'tags', kind: 'count', minItems: 1, maxItems: 4 }],
          claim: [{ kind: 'anyOf', options: [[{ key: 'kind', kind: 'equals', value: 'draft' }], [{ key: 'owner', kind: 'absent' }]] }],
        })
        assert.deepEqual(refusals, {
          shrink: { code: 'unavailable', message: '指したものは、条件「大きさ が 1 以上 9 以下」に合いません', issues: [{ path: ['file', 'size'], message: '条件「大きさ が 1 以上 9 以下」に合いません', narrowing: read.shrink[0] }] },
          tag: { code: 'unavailable', message: '指したものは、条件「タグ が 1 個以上 4 個以下」に合いません', issues: [{ path: ['file', 'tags'], message: '条件「タグ が 1 個以上 4 個以下」に合いません', narrowing: read.tag[0] }] },
        })
        assert.match(either.message, /^指したものは、条件「(持ち主 が無い または 種類 が draft|種類 が draft または 持ち主 が無い)」に合いません$/)
        assert.deepEqual(either.issues?.map((issue) => issue.path), [['file']], '項目をまたぐ「または」は、入力の名前まで')
      })

      test(`${library}: 断り方は、宣言の条件・関数の条件・両方で、どの入力の、どの条件かを添える。関数の条件の文言は、説明文`, async () => {
        const { session, ran } = assembleWith(build())

        const declared = errorOf(await finish(session, 'close', { file: 'f2' }))
        const checked = errorOf(await finish(session, 'close', { file: 'f3' }))
        const stored = filesOf()
        const { session: late } = assembleWithFiles(build(), [{ ...stored[1], expiresAt: 50 }])
        const both = errorOf(await finish(late, 'close', { file: 'f2' }))

        const unmetOpen = { path: ['file', 'open'], message: '条件「受付中 が true」に合いません', narrowing: { key: 'open', kind: 'equals', value: true } }
        const unmetDeadline = { path: ['file'], message: '条件「期限の前」に合いません', check: '期限の前' }
        assert.deepEqual(declared, { code: 'unavailable', message: '指したものは、条件「受付中 が true」に合いません', issues: [unmetOpen] })
        assert.deepEqual(checked, { code: 'unavailable', message: '指したものは、条件「期限の前」に合いません', issues: [unmetDeadline] })
        assert.deepEqual(both, { code: 'unavailable', message: '指したものは、条件「受付中 が true」「期限の前」に合いません', issues: [unmetOpen, unmetDeadline] })
        assert.deepEqual(ran, [])
      })

      test(`${library}: 説明文は、表現の refs の checks と、入力の JSON Schema の description と x-entity-check に出る。宣言の条件は、x-entity-condition のまま`, () => {
        const { session } = assembleWith(build())

        const close = operationView(session, 'close')
        const extend = operationView(session, 'extend')
        const property = (/** @type {import('./app.js').OperationView} */ view) => /** @type {any} */ (view.input).properties.file

        assert.deepEqual([/** @type {any} */ (close.refs.file).checks, property(close).description, property(close)['x-entity-check']], [['期限の前'], '期限の前', ['期限の前']])
        assert.deepEqual(narrowingsOf(property(close)['x-entity-condition']), [{ key: 'open', kind: 'equals', value: true }])
        assert.deepEqual([extend.refs.file, 'x-entity-condition' in property(extend), property(extend)['x-entity-check']], [{ entity: 'file', many: false, checks: ['まだ切れていない'] }, false, ['まだ切れていない']])
        assert.deepEqual(['description' in property(operationView(session, 'shrink')), 'x-entity-check' in property(operationView(session, 'shrink'))], [false, false], 'check の無い入力には、どちらも出ない')
      })

      test(`${library}: 条件のスキーマの中に、関数の検査や、値を変える検査を書くと、組み立てのときに、check で書くように言う例外になる`, () => {
        const { functions } = build()

        for (const [name, declare] of Object.entries(functions)) {
          assert.throws(declare, /^Error: ref の条件のスキーマに、関数の検査（.+）は書けません。.+関数で確かめる条件は、check\(説明文, 関数\) で書きます$/, name)
        }
      })
    }
  })

  /**
   * @param {ReturnType<typeof libraries[number]['build']>} built
   * @param {File[]} stored
   */
  function assembleWithFiles({ file, list, inputs }, stored) {
    const session = app('checks', () => {
      present(state('files', /** @type {import('./standard.js').Schema} */ (list), { read: () => stored }), { name: 'ファイル' })
      present(operation('close', { input: /** @type {import('./standard.js').Schema} */ (inputs().close), changes: [file], run: () => {} }), { name: 'close' })
    })(undefined).connect({ kind: 'person', client: null, identity: null })
    return { session }
  }

  const note = entity('note', fields({ id: id('ノートID'), liked: z.boolean().meta({ title: 'お気に入り' }), size: z.int() }))

  /**
   * @param {(tools: { note: typeof note }) => z.ZodType} pointing ものを指す入力
   * @param {{ id: string, liked: boolean, size: number }[]} [stored]
   */
  function assemble(pointing, stored = [{ id: 'n1', liked: false, size: 1 }, { id: 'n2', liked: true, size: 2 }]) {
    /** @type {unknown[]} */
    const ran = []
    const session = app('single', () => {
      present(state('notes', z.array(note), { read: () => stored }), { name: 'ノート' })
      present(operation('act', { input: fields({ note: pointing({ note }) }), changes: [note], run: (input) => { ran.push(input.note) } }), { name: 'する' })
    })(undefined).connect({ kind: 'person', client: null, identity: null })
    return { session, ran, stored }
  }

  describe('関数の呼ばれ方', () => {
    test('関数には、指したもの1つだけが渡る（状態も、呼び出し元も、入力のほかの項目も、渡らない）', async () => {
      /** @type {unknown[][]} */
      const received = []
      const { session, stored } = assemble(({ note: pointed }) => ref(pointed, 'ノート', check('小さい', (...given) => {
        received.push(given)
        return given[0].size < 2
      })))

      const done = await finish(session, 'act', { note: 'n1' })

      assert.deepEqual(done, { last: true, value: null })
      assert.equal(received.length, 1)
      assert.deepEqual([received[0].length, received[0][0] === stored[0]], [1, true], '渡るのは、ものの実体そのもの')
    })

    test('押せるかと、いま指せるものを聞かれたときは、宣言の条件に合わないものには、関数を呼ばない。check の無い入力では、1度も呼ばない', () => {
      let calls = 0
      const counted = check('小さい', (/** @type {{ size: number }} */ found) => {
        calls += 1
        return found.size < 2
      })
      const withBoth = assemble(({ note: pointed }) => ref(pointed, 'ノート', z.object({ liked: z.literal(false) }), counted))

      const answers = [withBoth.session.can('act', { note: 'n1' }), withBoth.session.can('act', { note: 'n2' }), withBoth.session.candidates('act', 'note')]

      assert.deepEqual([answers, calls], [[true, false, ['n1']], 2], 'n1 は、can と candidates で1回ずつ。お気に入りの n2 には、呼ばない')
    })

    test('複数のものを指す入力では、指したもの1つずつに、関数を呼び、合わないものが何番目かを添える', async () => {
      const session = app('many', () => {
        present(state('notes', z.array(note), { read: () => [{ id: 'n1', liked: false, size: 1 }, { id: 'n2', liked: true, size: 5 }] }), { name: 'ノート' })
        present(operation('act', { input: fields({ notes: z.array(ref(note, 'ノート', check('小さい', (found) => found.size < 2))) }), changes: [], run: () => {} }), { name: 'する' })
      })(undefined).connect({ kind: 'person', client: null, identity: null })

      const refused = errorOf(await finish(session, 'act', { notes: ['n1', 'n2'] }))

      assert.deepEqual(refused.issues, [{ path: ['notes', 1], message: '条件「小さい」に合いません', check: '小さい' }])
      assert.deepEqual(session.candidates('act', 'notes'), ['n1'])
    })

    test('2つの app の実体が、同じ説明文の check を、それぞれの値を閉じ込めた関数で宣言しても、混ざらない', () => {
      /** @param {number} limit */
      const build = (limit) => assemble(({ note: pointed }) => ref(pointed, 'ノート', check('上限より小さい', (found) => found.size < limit))).session

      const [narrow, wide] = [build(2), build(3)]

      assert.deepEqual([narrow.candidates('act', 'note'), wide.candidates('act', 'note')], [['n1'], ['n1', 'n2']])
    })

    test('関数が、指したもの以外（時刻）を読むと、ものも状態も変わらないまま、答えが変わる（変わったことは、通知されない）', () => {
      let now = 0
      let notified = 0
      const { session } = assemble(({ note: pointed }) => ref(pointed, 'ノート', check('期限の前', (found) => found.size > now)))
      session.subscribe(() => { notified += 1 })

      const before = session.can('act', { note: 'n1' })
      now = 1
      const after = session.can('act', { note: 'n1' })

      assert.deepEqual([before, after, notified], [true, false, 0])
    })
  })

  describe('誤り', () => {
    test('説明文の無い check、関数でない2つ目、async 関数は、check を書いた所で、例外になる', () => {
      const anything = /** @type {any} */ (check)

      assert.throws(() => anything((/** @type {unknown} */ found) => found !== null), { message: 'check の1つ目には、説明文（人と LLM が読む文章。空にできません）を渡します' })
      assert.throws(() => anything('', () => true), { message: 'check の1つ目には、説明文（人と LLM が読む文章。空にできません）を渡します' })
      assert.throws(() => anything('   ', () => true), /説明文/)
      assert.throws(() => anything('期限の前', true), { message: 'check「期限の前」の2つ目には、指したもの1つを受け取って、真偽を返す関数を渡します' })
      assert.throws(() => anything('期限の前', async () => true), { message: 'check「期限の前」の関数は、真偽を、同期に返します（async 関数は書けません）' })
    })

    test('Promise や、真偽でない値を返す関数は、実行のときに failed で断り、押せない・指せないと答える', async () => {
      const promising = assemble(({ note: pointed }) => ref(pointed, 'ノート', /** @type {any} */ (check)('あとで分かる', () => Promise.resolve(true))))
      const truthy = assemble(({ note: pointed }) => ref(pointed, 'ノート', /** @type {any} */ (check)('大きさがある', (/** @type {{ size: number }} */ found) => found.size)))

      assert.deepEqual(errorOf(await finish(promising.session, 'act', { note: 'n1' })), { code: 'failed', message: 'check「あとで分かる」の関数は、真偽を、同期に返します（返したのは、Promise）' })
      assert.deepEqual(errorOf(await finish(truthy.session, 'act', { note: 'n1' })), { code: 'failed', message: 'check「大きさがある」の関数は、真偽を、同期に返します（返したのは、number）' })
      assert.deepEqual([promising.session.can('act', { note: 'n1' }), promising.session.candidates('act', 'note'), promising.ran], [false, [], []])
    })

    test('状態（一覧）を渡して、check を並べると、ものを宣言して、それを指すように言う例外になる（第6版: 前は、条件は書けない、という例外）', () => {
      const build = app('bad', () => {
        const rows = state('rows', z.array(fields({ id: id('ID'), done: z.boolean() })), { read: () => [] })
        ;/** @type {any} */ (ref)(rows, '行', check('済んでいない', (/** @type {{ done: boolean }} */ row) => !row.done))
      })

      assert.throws(() => build(undefined), { message: 'ref の1つ目には、もの（entity が返した値）を渡します（渡されたのは、状態 rows）。一覧の項目を指すには、項目の形を entity(名前, 形) で宣言して、状態のスキーマに置き、ref(もの, 表示名, ...条件) で、そのものを指します' })
    })

    test('1つの入力に、同じ説明文の check を2つ並べると、例外になる', () => {
      const small = check('小さい', (/** @type {{ size: number }} */ found) => found.size < 2)

      assert.throws(() => ref(note, 'ノート', small, small), { message: 'ref(note, …) の条件に、同じ説明文の check（小さい）が、2つあります' })
    })

    test('1つの app の中で、同じものの、同じ説明文の check を、別の関数で宣言すると、例外になる。同じ check を使い回すのは、かまわない', () => {
      const small = check('小さい', (/** @type {{ size: number }} */ found) => found.size < 2)
      /** @param {() => unknown} second */
      const build = (second) => app('twice', () => {
        ref(note, 'ノート', small)
        second()
      })

      assert.doesNotThrow(() => build(() => ref(note, 'ノート', small))(undefined))
      assert.throws(() => build(() => ref(note, 'ノート', check('小さい', (found) => found.size < 3)))(undefined), { message: 'もの note の check「小さい」を、別の関数で、もう一度宣言しています。同じ条件は、1つの変数に入れて使い回し、別の条件は、説明文を変えます' })
    })

    test('x-entity-check を、ref を通さずに、じかに書くと、置いた場所を言う例外になる（関数が無い）', () => {
      const build = app('bad', () => {
        operation('act', { input: fields({ note: z.string().meta({ 'x-entity-ref': 'note', 'x-entity-check': ['どこにも無い条件'] }) }), changes: [], run: () => {} })
      })

      assert.throws(() => build(undefined), /operation act の input の #\/properties\/note の x-entity-check（どこにも無い条件）は、ref\(もの, 表示名, check\(説明文, 関数\)\) から作ります/)
    })

    test('コアが読めない狭め方を、条件のスキーマに書くと、組み立てのときに、何が読めなかったかを言う例外になる', () => {
      assert.throws(() => ref(note, 'ノート', z.object({ size: z.int().multipleOf(2) })), { message: 'ref(note, …) の条件 の #/properties/size の multipleOf は、読めない狭め方です（読めるのは、等しい・どれか・値がある・値が無い・空でない・〜で始まる・数の範囲・配列の数・または）。関数で確かめる条件は、check(説明文, 関数) で書きます' })
    })
  })
})
