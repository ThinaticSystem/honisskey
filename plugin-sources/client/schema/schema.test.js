import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { app, shapeOf, state } from '../core/index.js'
import * as zod from './zod.js'
import * as valibot from './valibot.js'
import * as arktype from './arktype.js'

const jsonOf = (schema) => schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' })
const accepts = (schema, value) => schema['~standard'].validate(value).issues === undefined

/** 部品に渡す、状態のハンドル。ref に渡すと、例外になる（第6版: 指すのは、必ず、もの） */
const jobsHandle = () => {
  /** @type {import('../core/app.js').StateHandle | undefined} */
  let handle
  app('probe', () => { handle = state('jobs', z.array(z.object({ id: zod.id('ID') })), { read: () => [] }) })(undefined)
  return handle
}
/** @param {{ entity: Function, fields: Function, id: Function }} parts ライブラリごとの部品 @returns ref に渡す、もの */
const jobOf = (parts) => parts.entity('job', parts.fields({ id: parts.id('ID') }))

const STATUS = { running: '実行中', done: '完了', cancelled: '中断済み' }

/**
 * ライブラリごとに、部品を object の項目と配列の要素に置いたスキーマを作る。
 * outer は、state / operation に渡せる形（Standard JSON Schema を持つ形）にする関数
 */
const LIBRARIES = [
  {
    library: 'zod',
    parts: zod,
    outer: (schema) => schema,
    nest: (inner) => z.object({ wrap: z.object({ inner }), list: z.array(inner) }),
    optionalNote: { note: z.string().optional() },
  },
  {
    library: 'valibot',
    parts: valibot,
    outer: valibot.outermost,
    nest: (inner) => v.object({ wrap: v.object({ inner }), list: v.array(inner) }),
    optionalNote: { note: v.optional(v.string()) },
  },
  {
    library: 'arktype',
    parts: arktype,
    outer: (schema) => schema,
    nest: (inner) => type({ wrap: { inner }, list: inner.array() }),
    optionalNote: { 'note?': 'string' },
  },
]

for (const { library, parts, outer, nest, optionalNote } of LIBRARIES) {
  describe(`${library} の部品`, () => {
    /** 部品を object の項目と配列の要素に置いて、両方の場所の JSON Schema と、検証する関数を返す */
    const nested = (inner) => {
      const schema = outer(nest(inner))
      const json = jsonOf(schema)
      return {
        places: [json.properties.wrap.properties.inner, json.properties.list.items],
        check: (value) => accepts(schema, { wrap: { inner: value }, list: [value] }),
      }
    }

    test('choice を object と配列の内側に置くと、title・enum・x-labels が JSON Schema に残り、選択肢の値だけを通す', () => {
      const { places, check } = nested(parts.choice('状態', STATUS))

      for (const place of places) {
        assert.equal(place.title, '状態')
        assert.deepEqual(place['x-labels'], STATUS)
        assert.deepEqual([...place.enum].sort(), ['cancelled', 'done', 'running'])
        assert.deepEqual(shapeOf(place).choices.map((choice) => choice.label), ['実行中', '完了', '中断済み'])
      }
      assert.equal(check('done'), true)
      assert.equal(check('unknown'), false)
      assert.equal(check(1), false)
    })

    test('ref を内側に置くと、title・x-entity-ref が残り、空でない文字列だけを通す', () => {
      const { places, check } = nested(parts.ref(jobOf(parts), 'ジョブ'))

      for (const place of places) assert.deepEqual([place.type, place.title, place['x-entity-ref'], place.minLength], ['string', 'ジョブ', 'job', 1])
      assert.equal(check('job-1'), true)
      assert.equal(check(''), false)
      assert.equal(check(1), false)
    })

    test('id を内側に置くと、title・x-key が残り、空でない文字列だけを通す', () => {
      const { places, check } = nested(parts.id('ジョブID'))

      for (const place of places) assert.deepEqual([place.type, place.title, place['x-key'], place.minLength], ['string', 'ジョブID', true, 1])
      assert.equal(check('job-1'), true)
      assert.equal(check(''), false)
    })

    test('fields を内側に置くと、書いた順の x-order が残り、省ける項目は required に入らない', () => {
      const { places, check } = nested(parts.fields({ zeta: parts.id('Z'), alpha: parts.choice('A', STATUS), ...optionalNote }))

      for (const place of places) {
        assert.deepEqual(place['x-order'], ['zeta', 'alpha', 'note'])
        assert.deepEqual([...place.required].sort(), ['alpha', 'zeta'])
        assert.deepEqual(shapeOf(place).fields.map((field) => [field.key, field.required, field.itemKey]), [['zeta', true, true], ['alpha', true, false], ['note', false, false]])
      }
      assert.equal(check({ zeta: 'z', alpha: 'done' }), true)
      assert.equal(check({ zeta: 'z', alpha: 'done', note: 'メモ' }), true)
      assert.equal(check({ zeta: 'z' }), false)
      assert.equal(check({ zeta: '', alpha: 'done' }), false)
    })

    test('richText を内側に置くと、title・x-rich-text が残り、shapeOf は richText として読み、{ text, images } の形だけを通す', () => {
      const { places, check } = nested(parts.richText('本文'))

      for (const place of places) {
        assert.deepEqual([place.type, place.title, place['x-rich-text']], ['object', '本文', true])
        assert.deepEqual(shapeOf(place), { kind: 'richText', label: '本文' })
      }
      assert.equal(check({ text: 'hello :wave:', images: { wave: 'https://example.social/wave.png' } }), true)
      assert.equal(check({ text: 'hello', images: {} }), true)
      assert.equal(check({ text: 'hello' }), false)
      assert.equal(check({ text: 1, images: {} }), false)
      assert.equal(check({ text: 'hello', images: { wave: 1 } }), false)
      assert.equal(check('hello'), false)
    })

    test('ref に、状態のハンドルや、ものでない値を渡すと、ものを宣言して、それを指すように言う例外になる', () => {
      assert.throws(() => parts.ref(jobsHandle(), 'ジョブ'), /ref の1つ目には、もの（entity が返した値）を渡します（渡されたのは、状態 jobs）。一覧の項目を指すには、項目の形を entity\(名前, 形\) で宣言して/)
      assert.throws(() => parts.ref({ type: 'state', name: 'jobs' }, 'ジョブ'), /ref の1つ目には、もの（entity が返した値）を渡します。一覧の項目を指すには/)
    })
  })
}

describe('3つのライブラリの部品', () => {
  test('同じ宣言を shapeOf で読んだ結果が、完全に一致する', () => {
    const shapes = LIBRARIES.map(({ parts, outer, optionalNote }) => shapeOf(jsonOf(outer(parts.fields({
      job: parts.ref(jobOf(parts), 'ジョブ'),
      id: parts.id('ID'),
      status: parts.choice('状態', STATUS),
      body: parts.richText('本文'),
      ...optionalNote,
    })))))

    assert.deepEqual(shapes[1], shapes[0])
    assert.deepEqual(shapes[2], shapes[0])
    assert.deepEqual(shapes[0].fields.map((field) => field.key), ['job', 'id', 'status', 'body', 'note'])
    assert.deepEqual(shapes[0].fields[3].shape, { kind: 'richText', label: '本文' })
  })

  test('入力の説明・文字の長さと形・既定の値（標準の description・minLength・maxLength・pattern・default）を書いた同じ宣言を、shapeOf で読んだ結果が、完全に一致する', () => {
    const ONE_LINE = /^[^\n]+$/
    const shapes = [
      zod.fields({
        title: z.string().min(1).max(20).regex(ONE_LINE).meta({ title: '題', description: '一覧に出る短い題' }),
        caption: z.string().default('既定の文').meta({ title: '添え書き' }),
        count: z.int().min(1).max(10).default(3).meta({ title: '件数', description: '1 から 10' }),
        level: zod.choice('強さ', STATUS).default('done'),
        pinned: z.boolean().default(true).meta({ title: '留める' }),
        note: z.string().nullable().meta({ title: 'メモ', description: 'null も可' }),
      }),
      valibot.outermost(valibot.fields({
        title: v.pipe(v.string(), v.minLength(1), v.maxLength(20), v.regex(ONE_LINE), v.title('題'), v.description('一覧に出る短い題')),
        caption: v.optional(v.pipe(v.string(), v.title('添え書き')), '既定の文'),
        count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10), v.title('件数'), v.description('1 から 10')), 3),
        level: v.optional(valibot.choice('強さ', STATUS), 'done'),
        pinned: v.optional(v.pipe(v.boolean(), v.title('留める')), true),
        note: v.pipe(v.nullable(v.string()), v.title('メモ'), v.description('null も可')),
      })),
      arktype.fields({
        title: type('1 <= string <= 20').and(ONE_LINE).configure({ title: '題', description: '一覧に出る短い題' }),
        caption: type('string').configure({ title: '添え書き' }).default('既定の文'),
        count: type('1 <= number.integer <= 10').configure({ title: '件数', description: '1 から 10' }).default(3),
        level: arktype.choice('強さ', STATUS).default('done'),
        pinned: type('boolean').configure({ title: '留める' }).default(true),
        note: type('string | null').configure({ title: 'メモ', description: 'null も可' }),
      }),
    ].map((schema) => shapeOf(jsonOf(schema)))
    const field = (key) => shapes[0].fields.find((candidate) => candidate.key === key).shape

    assert.deepEqual(shapes[1], shapes[0])
    assert.deepEqual(shapes[2], shapes[0])
    assert.deepEqual([field('title').minLength, field('title').maxLength, field('title').pattern, field('title').description], [1, 20, '^[^\\n]+$', '一覧に出る短い題'])
    assert.deepEqual(['caption', 'count', 'level', 'pinned'].map((key) => field(key).default), ['既定の文', 3, 'done', true])
    assert.deepEqual([field('count').description, field('note').description, Object.hasOwn(field('note'), 'default')], ['1 から 10', 'null も可', false])
  })

  test('名前から0以上の整数への対応（record）は、部品なしで3つのライブラリとも書けて、shapeOf で読んだ結果が一致する', () => {
    const shapes = [
      z.record(z.string(), z.int().min(0)).meta({ title: 'リアクション' }),
      valibot.outermost(v.pipe(v.record(v.string(), v.pipe(v.number(), v.integer(), v.minValue(0))), v.title('リアクション'))),
      type({ '[string]': 'number.integer >= 0' }).configure({ title: 'リアクション' }),
    ].map((schema) => shapeOf(jsonOf(schema)))

    assert.deepEqual(shapes[0], { kind: 'record', label: 'リアクション', value: { kind: 'integer', label: null, min: 0, max: null } })
    assert.deepEqual(shapes[1], shapes[0])
    assert.deepEqual(shapes[2], shapes[0])
  })

  test('valibot の outermost で包んだものは valibot のスキーマではなく、内側に置くと JSON Schema に変換できない', () => {
    const wrapped = valibot.outermost(valibot.id('ID'))

    assert.deepEqual(Object.keys(wrapped), ['~standard'])
    assert.throws(() => jsonOf(valibot.outermost(v.object({ id: wrapped }))), /cannot be converted to JSON Schema/)
  })
})
