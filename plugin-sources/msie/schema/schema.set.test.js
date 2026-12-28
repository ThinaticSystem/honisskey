/**
 * 続き・空の文・呼び名などの語を、3つのスキーマの道具（zod・valibot・arktype）で書いた、同じ宣言が、コアに、同じに読まれることの仕様。
 * 確かめるのは、ものの呼び名（entity の name と、種類の表示名）と、同じものの別の形を読む状態（引数が、ものを指す入力1つで、スキーマが、そのものの別の形）。
 * NOTE: ものの名前は、プロセスに1つの表で持つので、道具ごとの宣言は、1つずつ順に組み立てて、使い終えてから、次を組み立てる
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { after, app, operation, present, shapeOf, state } from '../core/index.js'
import * as zod from './zod.js'
import * as valibot from './valibot.js'
import * as arktype from './arktype.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/**
 * 道具ごとの、書き方の違う所。outer は、state / operation に渡せる形にする。titled は、形に表示名（title）を付ける。
 * list・text・flag は、一覧・文字・真偽。notLent は、「貸し出し中でない」と狭めた形
 */
const LIBRARIES = [
  {
    library: 'zod',
    parts: zod,
    outer: (schema) => schema,
    titled: (schema, title) => schema.meta({ title }),
    list: (item) => z.array(item),
    text: (title) => z.string().meta({ title }),
    flag: (title) => z.boolean().meta({ title }),
    notLent: () => z.object({ lent: z.literal(false) }),
  },
  {
    library: 'valibot',
    parts: valibot,
    outer: valibot.outermost,
    titled: (schema, title) => v.pipe(schema, v.title(title)),
    list: (item) => v.array(item),
    text: (title) => v.pipe(v.string(), v.title(title)),
    flag: (title) => v.pipe(v.boolean(), v.title(title)),
    notLent: () => v.object({ lent: v.literal(false) }),
  },
  {
    library: 'arktype',
    parts: arktype,
    outer: (schema) => schema,
    titled: (schema, title) => schema.configure({ title }),
    list: (item) => item.array(),
    text: (title) => type('string').configure({ title }),
    flag: (title) => type('boolean').configure({ title }),
    notLent: () => type({ lent: 'false' }),
  },
]

/** 物置。道具の一覧（続きがある）と、道具の貸し出しの様子（道具ごとに、あとから読む）と、借りる操作（貸し出し中でない道具だけを指せる） */
const shedOf = ({ parts, outer, titled, list, text, flag, notLent }, world) => app('shed', () => {
  const tool = parts.entity('shedTool', titled(parts.fields({ id: parts.id('道具ID'), label: text('名前') }), '道具'), { name: (found) => `道具「${found.label}」` })
  const toolState = parts.entity(tool, parts.fields({ id: parts.id('道具ID'), lent: flag('貸し出し中') }))
  const tools = state('tools', outer(list(tool)), { pages: [after], read: async (_input, page) => (page.after === null ? world.tools : []) })
  const lending = state('lending', outer(toolState), {
    input: outer(parts.fields({ tool: parts.ref(tool, '道具') })),
    read: async ({ tool: pointed }) => {
      world.calls.push(`lending ${pointed.id}`)
      return { id: pointed.id, lent: world.lent.has(pointed.id) }
    },
  })
  const borrow = operation('borrow', {
    input: outer(parts.fields({ tool: parts.ref(toolState, '道具', notLent()) })),
    changes: [lending],
    run: (input) => { world.lent.add(input.tool.id) },
  })
  present(tools, { name: '道具', empty: '道具はありません' })
  present(lending, { name: '貸し出しの様子' })
  present(borrow, { name: '借りる' })
})(undefined)

/** @param {import('../core/app.js').Session} session @param {string} name @param {unknown} input */
async function finish(session, name, input) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  return last
}

/** 1つの道具で書いた宣言を組み立てて、コアが読んだもの（表現・呼び名・読む前の確かめ・実行）を集める */
async function readingOf(library) {
  const world = { tools: [{ id: 't1', label: 'かなづち' }, { id: 't2', label: 'のこぎり' }], lent: new Set(['t2']), calls: [] }
  const session = shedOf(library, world).connect(alpha)
  const views = session.describe()
  const view = (name) => views.find((found) => found.name === name)
  const external = (name) => {
    const { input, ...rest } = view(name).external
    return { ...rest, input: input === null ? null : shapeOf(input) }
  }
  const described = { tools: external('tools'), lending: external('lending'), toolsEmpty: view('tools').empty, toolsKey: view('tools').key, borrowRefs: view('borrow').refs }
  const named = [session.nameOf('shedTool', world.tools[0]), session.nameOf('shedTool', { id: 't9' })]
  const first = await session.load('tools')
  const beforeRead = { can: session.can('borrow', { tool: 't1' }), undetermined: session.undetermined('borrow', { tool: 't1' }), candidates: session.candidates('borrow', 'tool') }
  const borrowed = await finish(session, 'borrow', { tool: 't1' })
  const refused = await finish(session, 'borrow', { tool: 't2' })
  const afterRead = { candidates: session.candidates('borrow', 'tool'), lending: session.loaded('lending', { tool: 't2' }).value }
  return { described, named, first, beforeRead, borrowed, refused, afterRead, calls: world.calls }
}

describe('続き・空の文・呼び名などの語を、3つの道具で書いた、同じ宣言', () => {
  /** @type {Awaited<ReturnType<typeof readingOf>>[]} */
  const readings = []
  test('3つの道具のどれでも、組み立てて、読める', async () => {
    for (const library of LIBRARIES) readings.push(await readingOf(library))

    assert.equal(readings.length, 3)
  })

  describe('ものの呼び名', () => {
    test('zod: 呼び名は、作者の関数が作った文字（項目の無い値でも、関数が返した文字のまま）。ものを指す入力は、種類の表示名（形の title）を持つ', () => {
      assert.deepEqual(readings[0].named, ['道具「かなづち」', '道具「undefined」'])
      assert.equal(readings[0].described.borrowRefs.tool.label, '道具')
      assert.equal(readings[0].described.lending.refs.tool.label, '道具')
    })

    test('valibot と arktype でも、同じ呼び名と、同じ種類の表示名になる', () => {
      for (const reading of readings.slice(1)) {
        assert.deepEqual(reading.named, readings[0].named)
        assert.deepEqual([reading.described.borrowRefs.tool.label, reading.described.lending.refs.tool.label], ['道具', '道具'])
      }
    })
  })

  describe('同じものの別の形を読む状態', () => {
    test('zod: 引数が、ものを指す入力1つで、スキーマが、そのものの別の形の状態は、表現の external の of に、そのものと、引数の名前を持つ', () => {
      const { described } = readings[0]

      assert.deepEqual(described.lending.of, { entity: 'shedTool', field: 'tool' })
      assert.deepEqual([described.lending.pages, described.lending.watched], [[], false])
      assert.deepEqual([described.tools.of, described.tools.pages, described.tools.input, described.toolsEmpty, described.toolsKey], [null, ['after'], null, '道具はありません', 'id'])
    })

    test('zod: 操作の条件が、手元のものに無い項目についてのものなら、まだ分からない、と答え、実行すると、コアが読んでから確かめる', () => {
      const { first, beforeRead, borrowed, refused, afterRead, calls } = readings[0]

      assert.deepEqual(first, { ok: true, value: [{ id: 't1', label: 'かなづち' }, { id: 't2', label: 'のこぎり' }], more: { after: true }, next: { after: 't2' } })
      assert.deepEqual(beforeRead, { can: true, undetermined: [{ state: 'lending', input: { tool: 't1' } }], candidates: ['t1', 't2'] })
      assert.deepEqual(borrowed, { last: true, value: null })
      assert.equal(refused.error.code, 'unavailable')
      assert.equal(refused.error.message, '指したものは、条件「貸し出し中 が false」に合いません')
      assert.deepEqual(calls, ['lending t1', 'lending t2'])
      assert.deepEqual(afterRead, { candidates: ['t1'], lending: { id: 't2', lent: true } })
    })

    test('valibot と arktype でも、表現（external・引数を読んだ形・空のときの文）と、読む前の確かめと、実行の結果が、zod と同じになる', () => {
      for (const reading of readings.slice(1)) {
        const { borrowRefs, ...described } = reading.described
        const { borrowRefs: zodRefs, ...zodDescribed } = readings[0].described
        assert.deepEqual(described, zodDescribed)
        // 条件の JSON Schema の書き方（const か enum か、など）は、道具ごとに違ってよい。読んだ結果（どのものの、どの種類の表示名か）が同じこと
        assert.deepEqual([borrowRefs.tool.entity, borrowRefs.tool.many, borrowRefs.tool.label], [zodRefs.tool.entity, zodRefs.tool.many, zodRefs.tool.label])
        for (const key of /** @type {const} */ (['first', 'beforeRead', 'borrowed', 'refused', 'afterRead', 'calls'])) assert.deepEqual(reading[key], readings[0][key], key)
      }
    })
  })
})
