import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { toStandardJsonSchema } from '@valibot/to-json-schema'
import { type } from 'arktype'
import { choiceLabels, fieldOrder, itemKey, multiline, parseText, project, refsOf, secret, shapeOf, withoutWriteOnly } from './shape.js'

/** ライブラリが実際に出した、入力側の JSON Schema */
const jsonOf = (schema, direction = 'input') => schema['~standard'].jsonSchema[direction]({ target: 'draft-2020-12' })
const valibotJsonOf = (schema) => jsonOf(toStandardJsonSchema(schema))

const text = (label = null) => ({ kind: 'text', label, multiline: false, mediaType: null, secret: false, format: null, minLength: null, maxLength: null, pattern: null })

describe('shapeOf', () => {
  describe('zod が出した JSON Schema', () => {
    test('title は label になり、整数の範囲は min と max になる', () => {
      assert.deepEqual(shapeOf(jsonOf(z.int().min(1).max(10).meta({ title: '件数' }))), { kind: 'integer', label: '件数', min: 1, max: 10 })
    })

    test('範囲を書かない整数に zod が付ける安全な整数の上下限は、制限なしとして読む', () => {
      assert.deepEqual(shapeOf(jsonOf(z.int())), { kind: 'integer', label: null, min: null, max: null })
    })

    test('title 付きの literal の union は、表示名付きの選択肢になる', () => {
      const status = z.union([z.literal('running').meta({ title: '実行中' }), z.literal('done').meta({ title: '完了' })]).meta({ title: '状態' })

      assert.deepEqual(shapeOf(jsonOf(status)), {
        kind: 'choice', label: '状態', choices: [{ value: 'running', label: '実行中' }, { value: 'done', label: '完了' }],
      })
    })

    test('enum は、値をそのまま表示名にした選択肢になる', () => {
      assert.deepEqual(shapeOf(jsonOf(z.enum(['a', 'b']))).choices, [{ value: 'a', label: 'a' }, { value: 'b', label: 'b' }])
    })

    test('object は properties の順の項目になり、required に無い項目と nullable は optional になる', () => {
      const shape = shapeOf(jsonOf(z.object({ b: z.string().meta({ title: 'びー' }), a: z.number().optional(), c: z.boolean().nullable() })))

      assert.deepEqual(shape.fields.map((field) => [field.key, field.required, field.shape.kind]), [['b', true, 'text'], ['a', false, 'optional'], ['c', true, 'optional']])
      assert.deepEqual(shape.fields[1].shape.inner, { kind: 'number', label: null, min: null, max: null })
      assert.deepEqual(shape.fields[2].shape.inner, { kind: 'boolean', label: null })
    })

    test('secret・multiline・contentMediaType・uri は、文字列の性質として読める', () => {
      assert.deepEqual(shapeOf(jsonOf(z.string().meta({ title: '鍵', ...secret }))), { ...text('鍵'), secret: true, format: 'password' })
      assert.deepEqual(shapeOf(jsonOf(z.string().meta({ contentMediaType: 'text/csv', ...multiline }))), { ...text(), multiline: true, mediaType: 'text/csv' })
      assert.equal(shapeOf(jsonOf(z.url())).format, 'uri')
    })

    test('list と record は、要素の形を持つ', () => {
      assert.deepEqual(shapeOf(jsonOf(z.array(z.string()))), { kind: 'list', label: null, item: text() })
      assert.deepEqual(shapeOf(jsonOf(z.record(z.string(), z.boolean()))), { kind: 'record', label: null, value: { kind: 'boolean', label: null } })
    })

    test('discriminatedUnion は、共通の const 項目で見分ける variant になり、パターンの表示名は object の title', () => {
      const shape = shapeOf(jsonOf(z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('card'), number: z.string() }).meta({ title: 'カード' }),
        z.object({ kind: z.literal('bank').meta({ title: '振込' }), account: z.string() }),
      ])))

      assert.equal(shape.kind, 'variant')
      assert.equal(shape.tag, 'kind')
      assert.deepEqual(shape.cases.map((found) => [found.value, found.label, found.shape.fields.map((field) => field.key)]), [
        ['card', 'カード', ['kind', 'number']],
        ['bank', '振込', ['kind', 'account']],
      ])
    })
  })

  describe('valibot が出した JSON Schema', () => {
    test('type の無い const の anyOf も、表示名付きの選択肢になる', () => {
      const status = v.pipe(v.union([v.pipe(v.literal('running'), v.title('実行中')), v.pipe(v.literal('done'), v.title('完了'))]), v.title('状態'))

      assert.deepEqual(shapeOf(valibotJsonOf(status)), {
        kind: 'choice', label: '状態', choices: [{ value: 'running', label: '実行中' }, { value: 'done', label: '完了' }],
      })
    })

    test('null との anyOf は optional になり、中身の形を保つ', () => {
      assert.deepEqual(shapeOf(valibotJsonOf(v.nullable(v.pipe(v.string(), v.title('名前'))))), { kind: 'optional', label: '名前', inner: text('名前') })
    })

    test('variant と、独自キーを metadata で付けた文字列が読める', () => {
      const shape = shapeOf(valibotJsonOf(v.variant('kind', [v.object({ kind: v.literal('a'), x: v.string() }), v.object({ kind: v.literal('b'), y: v.number() })])))

      assert.deepEqual([shape.kind, shape.tag, shape.cases.map((found) => found.label)], ['variant', 'kind', ['a', 'b']])
      assert.equal(shapeOf(valibotJsonOf(v.pipe(v.string(), v.metadata({ ...secret })))).secret, true)
    })
  })

  describe('arktype が出した JSON Schema', () => {
    test('範囲付きの整数、省ける項目、null との union、variant が読める', () => {
      const shape = shapeOf(jsonOf(type({
        count: '1 <= number.integer <= 10',
        'note?': 'string',
        nul: 'string | null',
        du: type({ kind: "'a'", x: 'string' }).or({ kind: "'b'", y: 'number' }),
      })))
      const field = (key) => shape.fields.find((candidate) => candidate.key === key)

      assert.deepEqual(field('count').shape, { kind: 'integer', label: null, min: 1, max: 10 })
      assert.deepEqual([field('note').required, field('note').shape.kind, field('nul').shape.kind], [false, 'optional', 'optional'])
      assert.deepEqual([field('du').shape.kind, field('du').shape.tag], ['variant', 'kind'])
    })

    test('configure で付けた title は label になる', () => {
      assert.equal(shapeOf(jsonOf(type('string').configure({ title: '名前' }))).label, '名前')
    })

    test('文字列 literal の union は enum に畳まれるので、選択肢の表示名は値そのものになる', () => {
      assert.deepEqual(shapeOf(jsonOf(type("'running' | 'done'"))).choices.map((choice) => choice.label).sort(), ['done', 'running'])
    })
  })

  describe('添え書き（description・default）と、文字の長さと形', () => {
    test('文字列の minLength・maxLength・pattern は、文字の長さと形として読める。書いていなければ null', () => {
      assert.deepEqual(shapeOf(jsonOf(z.string().min(1).max(20).regex(/^[^\n]+$/))), { ...text(), minLength: 1, maxLength: 20, pattern: '^[^\\n]+$' })
      assert.deepEqual(shapeOf({ type: 'string', maxLength: 5 }), { ...text(), maxLength: 5 })
      assert.deepEqual(shapeOf({ type: 'string', minLength: -1, maxLength: 1.5, pattern: 3 }), text(), '0 以上の整数でない長さと、文字列でない pattern は、読まない')
    })

    test('description は、どの種類の形にも付く。書いていなければ、鍵ごと無い', () => {
      assert.deepEqual(shapeOf(jsonOf(z.string().meta({ title: '題', description: '短い題' }))), { ...text('題'), description: '短い題' })
      assert.deepEqual(shapeOf(jsonOf(z.int().min(1).max(10).meta({ description: '1 から 10' }))), { kind: 'integer', label: null, min: 1, max: 10, description: '1 から 10' })
      assert.deepEqual(shapeOf(jsonOf(z.boolean().meta({ description: '留めるか' }))), { kind: 'boolean', label: null, description: '留めるか' })
      assert.equal(shapeOf(jsonOf(z.enum(['a', 'b']).meta({ description: 'どちらか' }))).description, 'どちらか')
      assert.equal(shapeOf(jsonOf(z.object({ a: z.string() }).meta({ description: 'まとまり' }))).description, 'まとまり')
      assert.equal(Object.hasOwn(shapeOf(jsonOf(z.string())), 'description'), false)
      assert.equal(Object.hasOwn(shapeOf({ type: 'string', description: 3 }), 'description'), false, '文字列でない description は、読まない')
    })

    test('default は、既定の値として読める。null も値なので、書いていなければ、鍵ごと無い', () => {
      assert.deepEqual(shapeOf({ type: 'string', default: '既定の文' }), { ...text(), default: '既定の文' })
      assert.deepEqual(shapeOf({ type: 'integer', default: 3 }), { kind: 'integer', label: null, min: null, max: null, default: 3 })
      assert.deepEqual(shapeOf({ type: 'boolean', default: false }), { kind: 'boolean', label: null, default: false })
      assert.deepEqual(shapeOf({ type: ['string', 'null'], default: null }), { kind: 'optional', label: null, inner: text(), default: null })
      assert.equal(Object.hasOwn(shapeOf({ type: 'string' }), 'default'), false)
    })

    test('省ける項目と、null を許す項目は、内側の添え書きを、外側（optional）にも持つ', () => {
      const shape = shapeOf(jsonOf(z.object({
        caption: z.string().default('既定の文').meta({ title: '添え書き', description: '省くと、既定の文' }),
        note: z.string().nullable().meta({ title: 'メモ', description: 'null も可' }),
      })))

      assert.deepEqual(shape.fields.map((field) => [field.key, field.required, field.shape.kind, field.shape.description, field.shape.default]), [
        ['caption', false, 'optional', '省くと、既定の文', '既定の文'],
        ['note', true, 'optional', 'null も可', undefined],
      ])
      assert.deepEqual(shape.fields[0].shape.inner, { ...text('添え書き'), description: '省くと、既定の文', default: '既定の文' })
      assert.deepEqual(shape.fields[1].shape.inner, text('メモ'), 'null を type の配列で書くライブラリの添え書きは、外側にだけ付ける（anyOf で書くライブラリと、同じ形になる）')
    })
  })

  describe('読める範囲の外', () => {
    test('再帰するスキーマの $ref は、位置と鍵を言う例外になる', () => {
      const tree = z.object({ name: z.string(), get kids() { return z.array(tree) } })

      assert.throws(() => shapeOf(jsonOf(tree)), /#\/properties\/kids\/items の \$ref は読めません/)
    })

    test('tuple の prefixItems は例外になる', () => {
      assert.throws(() => shapeOf(jsonOf(z.tuple([z.string(), z.int()]))), /# の prefixItems は読めません/)
    })

    test('allOf・not・if・$defs は例外になる', () => {
      for (const key of ['allOf', 'not', 'if', '$defs']) {
        assert.throws(() => shapeOf({ type: 'object', properties: { a: { [key]: {} } } }), (error) => error.message === `#/properties/a の ${key} は読めません`)
      }
    })

    test('見分ける項目の無い object の union と、型の違う値の union は例外になる', () => {
      assert.throws(() => shapeOf(jsonOf(z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]))), /#\/anyOf は、.*読めません/)
      // zod は基本型どうしの union を type の配列にする
      assert.throws(() => shapeOf(jsonOf(z.union([z.string(), z.number()]))), /# の type の配列は、null と1つの型の組だけ読めます/)
      assert.throws(() => shapeOf({ anyOf: [{ type: 'string' }, { type: 'number' }] }), /#\/anyOf は、.*読めません/)
    })

    test('型の無い JSON Schema（unknown）と、items の無い配列は例外になる', () => {
      assert.throws(() => shapeOf(jsonOf(z.unknown())), /# の type（無し）は読めません/)
      assert.throws(() => shapeOf({ type: 'array' }), /# の配列は items/)
    })
  })
})

describe('独自キー', () => {
  /** 3つのライブラリで、同じ選択肢に同じ x-labels を付けたもの */
  const labels = { running: '実行中', done: '完了', cancelled: '中断済み' }
  const labelled = [
    ['zod', jsonOf(z.enum(Object.keys(labels)).meta({ title: '状態', ...choiceLabels(labels) }))],
    ['valibot', valibotJsonOf(v.pipe(v.picklist(Object.keys(labels)), v.title('状態'), v.metadata(choiceLabels(labels))))],
    ['arktype', jsonOf(type.enumerated(...Object.keys(labels)).configure({ title: '状態', ...choiceLabels(labels) }))],
  ]

  describe('x-labels', () => {
    for (const [library, json] of labelled) {
      test(`${library} の enum に付けると、選択肢は x-labels に書いた順で、表示名付きになる`, () => {
        assert.deepEqual(shapeOf(json), {
          kind: 'choice', label: '状態', choices: [{ value: 'running', label: '実行中' }, { value: 'done', label: '完了' }, { value: 'cancelled', label: '中断済み' }],
        })
      })
    }

    test('arktype は enum を名前順に並べ替えるが、順は x-labels から取る', () => {
      assert.deepEqual(labelled[2][1].enum, ['cancelled', 'done', 'running'])
      assert.deepEqual(shapeOf(labelled[2][1]).choices.map((choice) => choice.value), ['running', 'done', 'cancelled'])
    })

    test('x-labels の無い enum は、値をそのまま表示名にして enum の順になる', () => {
      assert.deepEqual(shapeOf({ enum: ['b', 'a'] }).choices, [{ value: 'b', label: 'b' }, { value: 'a', label: 'a' }])
    })

    test('数の選択肢は、値の文字列表記で x-labels と対応させ、値は数のまま返す', () => {
      assert.deepEqual(shapeOf({ enum: [1, 2], 'x-labels': { 2: '二', 1: '一' } }).choices, [{ value: 1, label: '一' }, { value: 2, label: '二' }])
    })

    test('値が1つで const になった選択肢にも付けられる', () => {
      assert.deepEqual(shapeOf({ const: 'only', 'x-labels': { only: '唯一' } }).choices, [{ value: 'only', label: '唯一' }])
    })

    test('enum にあって x-labels に無い値があると、その値を言う例外になる', () => {
      assert.throws(() => shapeOf({ type: 'object', properties: { s: { enum: ['a', 'b', 'c'], 'x-labels': { a: 'A' } } } }),
        (error) => error.message === '#/properties/s の x-labels が enum と合いません（x-labels に無い値: b、c）')
    })

    test('x-labels にあって enum に無い値があると、その値を言う例外になる', () => {
      assert.throws(() => shapeOf({ enum: ['a'], 'x-labels': { a: 'A', z: 'Z' } }), (error) => error.message === '# の x-labels が enum と合いません（enum に無い値: z）')
    })

    test('enum でないノードに付けると、書ける場所を言う例外になる', () => {
      assert.throws(() => shapeOf({ type: 'string', 'x-labels': { a: 'A' } }), /# の x-labels は、選択肢（enum か const を持つノード）にだけ書けます/)
    })
  })

  describe('x-order', () => {
    const order = ['zeta', 'alpha', 'mid']
    const ordered = [
      ['zod', jsonOf(z.object({ zeta: z.string(), alpha: z.string().optional(), mid: z.int() }).meta(fieldOrder(order)))],
      ['valibot', valibotJsonOf(v.pipe(v.object({ zeta: v.string(), alpha: v.optional(v.string()), mid: v.number() }), v.metadata(fieldOrder(order))))],
      ['arktype', jsonOf(type({ zeta: 'string', 'alpha?': 'string', mid: 'number' }).configure(fieldOrder(order)))],
    ]
    for (const [library, json] of ordered) {
      test(`${library} の object に付けると、項目は x-order の順になり、省けるかどうかは required から決まる`, () => {
        assert.deepEqual(shapeOf(json).fields.map((field) => [field.key, field.required]), [['zeta', true], ['alpha', false], ['mid', true]])
      })
    }

    test('arktype は properties を並べ替えるので、x-order が無いと書いた順にならない', () => {
      const json = jsonOf(type({ zeta: 'string', 'alpha?': 'string', mid: 'number' }))

      assert.deepEqual(shapeOf(json).fields.map((field) => field.key), ['mid', 'zeta', 'alpha'])
    })

    test('x-order の無い object は、properties の順になる', () => {
      assert.deepEqual(shapeOf({ type: 'object', properties: { b: { type: 'string' }, a: { type: 'string' } } }).fields.map((field) => field.key), ['b', 'a'])
    })

    test('properties にあって x-order に無い項目があると、その項目を言う例外になる', () => {
      assert.throws(() => shapeOf({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, 'x-order': ['a'] }),
        (error) => error.message === '# の x-order が properties と合いません（x-order に無い項目: b）')
    })

    test('x-order にあって properties に無い項目や、重なった項目があると、その項目を言う例外になる', () => {
      assert.throws(() => shapeOf({ type: 'object', properties: { a: { type: 'string' } }, 'x-order': ['a', 'zz'] }), /properties に無いか、重なっている項目: zz/)
      assert.throws(() => shapeOf({ type: 'object', properties: { a: { type: 'string' } }, 'x-order': ['a', 'a'] }), /properties に無いか、重なっている項目: a/)
    })
  })

  // 第6版: 独自キー x-ref（一覧の状態の項目を指す入力）は、無くなった。前は、ここに、x-ref を読むテストが3件あった（参照先の状態名として読める、
  // refsOf が位置と一緒に並べる、文字列でないノードと状態名でない値は例外）。ものを指す入力の鍵（x-entity-ref）は、下の「もの」の describe が確かめる
  describe('x-ref と x-key', () => {
    test('x-ref は、知らない鍵として、例外になる', () => {
      assert.throws(() => shapeOf({ type: 'string', title: 'ジョブ', 'x-ref': 'jobs' }), /# の x-ref は知らない鍵です/)
      assert.throws(() => shapeOf({ type: 'object', properties: { a: { type: 'string', 'x-ref': 'one' } } }), /#\/properties\/a の x-ref は知らない鍵です/)
    })

    test('refsOf は、形の中の x-entity-ref を、位置と一緒に並べる', () => {
      const shape = shapeOf({ type: 'object', properties: { a: { type: 'string', 'x-entity-ref': 'one' }, deep: { type: 'array', items: { type: 'object', properties: { b: { type: 'string', 'x-entity-ref': 'two' } } } } } })

      assert.deepEqual(refsOf(shape), [{ at: '#/properties/a', entity: 'one' }, { at: '#/properties/deep/items/properties/b', entity: 'two' }])
    })

    test('x-key: true を付けた項目は、itemKey が真になる', () => {
      const shape = shapeOf({ type: 'object', properties: { id: { type: 'string', ...itemKey }, name: { type: 'string' } } })

      assert.deepEqual(shape.fields.map((field) => [field.key, field.itemKey]), [['id', true], ['name', false]])
    })

    test('null との組（anyOf / oneOf）の内側に x-key: true があっても、itemKey が真になり、形は optional になる', () => {
      const keyed = { type: 'string', ...itemKey }
      const shape = shapeOf({
        type: 'object',
        properties: {
          viaAnyOf: { anyOf: [keyed, { type: 'null' }] },
          viaOneOf: { oneOf: [{ type: 'null' }, keyed] },
          plain: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        },
        required: ['viaAnyOf', 'viaOneOf', 'plain'],
      })

      assert.deepEqual(shape.fields.map((field) => [field.key, field.itemKey, field.shape.kind]), [['viaAnyOf', true, 'optional'], ['viaOneOf', true, 'optional'], ['plain', false, 'optional']])
    })

    test('null との組でない候補の内側の x-key は、itemKey にならない', () => {
      const shape = shapeOf({
        type: 'object',
        properties: { kind: { anyOf: [{ const: 'a', 'x-key': true }, { const: 'b' }] } },
        required: ['kind'],
      })

      assert.deepEqual(shape.fields.map((field) => [field.key, field.itemKey]), [['kind', false]])
    })
  })

  describe('x-rich-text', () => {
    const rich = (extra = {}) => ({
      type: 'object',
      title: '本文',
      properties: { text: { type: 'string' }, images: { type: 'object', additionalProperties: { type: 'string' } } },
      required: ['text', 'images'],
      'x-rich-text': true,
      ...extra,
    })

    test('x-rich-text: true の、text と images だけを持つ object は、項目に分けずに richText として読む', () => {
      assert.deepEqual(shapeOf(rich()), { kind: 'richText', label: '本文' })
      assert.deepEqual(shapeOf({ type: 'array', items: rich() }), { kind: 'list', label: null, item: { kind: 'richText', label: '本文' } })
    })

    test('x-rich-text の無い同じ object は、2つの項目を持つ object として読む', () => {
      const { 'x-rich-text': _mark, ...plain } = rich()

      assert.deepEqual(shapeOf(plain).fields.map((field) => [field.key, field.shape.kind]), [['text', 'text'], ['images', 'record']])
    })

    test('project は、text と images だけを写し、余分な項目を落とし、images は元の値と共有しない', () => {
      const images = { wave: 'https://example.social/wave.png' }

      const projected = project(rich(), { text: 'hello :wave:', images, html: '<b>hello</b>' })

      assert.deepEqual(projected, { text: 'hello :wave:', images: { wave: 'https://example.social/wave.png' } })
      assert.notEqual(projected.images, images)
      assert.equal(project(rich(), null), null)
    })

    test('parseText は、文字での入力を JSON として読む', () => {
      assert.deepEqual(parseText(shapeOf(rich()), '{"text":"hello","images":{}}'), { ok: true, value: { text: 'hello', images: {} } })
      assert.equal(parseText(shapeOf(rich()), 'hello').ok, false)
    })

    describe('形の合わない場所に書くと、位置を言う例外になる', () => {
      const cases = [
        ['true でない', rich({ 'x-rich-text': 'yes' }), /^# の x-rich-text は、true にして、文字列の text と、名前から文字列への対応の images だけを持つ object に書きます$/],
        ['images が無い', { type: 'object', properties: { text: { type: 'string' } }, 'x-rich-text': true }, /^# の x-rich-text は、/],
        ['余分な項目がある', rich({ properties: { ...rich().properties, html: { type: 'string' } } }), /^# の x-rich-text は、/],
        ['text が文字列でない', rich({ properties: { ...rich().properties, text: { type: 'integer' } } }), /^# の x-rich-text は、/],
        ['images の値が文字列でない', rich({ properties: { ...rich().properties, images: { type: 'object', additionalProperties: { type: 'integer' } } } }), /^# の x-rich-text は、/],
        ['文字列に書く', { type: 'string', 'x-rich-text': true }, /^# の x-rich-text は、項目の決まった objectにだけ書けます$/],
        ['record に書く', { type: 'object', additionalProperties: { type: 'string' }, 'x-rich-text': true }, /^# の x-rich-text は、/],
      ]
      for (const [name, schema, pattern] of cases) {
        test(name, () => {
          assert.throws(() => shapeOf(schema), (error) => pattern.test(error.message))
        })
      }
    })
  })

  describe('知らない鍵', () => {
    test('x- で始まる知らない鍵は、位置と鍵の名前を言う例外になる', () => {
      assert.throws(() => shapeOf({ type: 'object', properties: { status: { enum: ['a'], 'x-label': { a: 'A' } } } }),
        // 文言を直した（語彙の回）: 使える独自キーに、汎用の添え書き 3 つ（x-itemprop・x-value-text・x-tone）が増え、語彙の鍵の頭の案内が付いた。例外になること・位置と鍵を言うことは、変わっていない。
        // どのページにも残る面の回: 使える独自キーに、汎用の添え書き 2 つ（x-short-value-text・x-current）が増えた
        // 利用者の設定の回 1: 使える独自キーに、汎用の添え書き 1 つ（x-unit-text。数の単位）が増えた
        (error) => error.message === '#/properties/status の x-label は知らない鍵です（使える独自キーは x-multiline / x-key / x-labels / x-order / x-rich-text / x-itemprop / x-value-text / x-short-value-text / x-tone / x-current / x-unit-text / x-entity / x-entity-ref / x-entity-condition / x-entity-check / x-entity-derived。読み込まれている語彙の鍵の頭は 無し）')
      assert.throws(() => shapeOf({ type: 'array', items: { type: 'string', 'x-multi-line': true } }), /#\/items の x-multi-line は知らない鍵です/)
      assert.throws(() => shapeOf({ type: 'integer', 'x-unit': 'ms' }), /# の x-unit は知らない鍵です/)
    })

    test('x- で始まらない知らない鍵は、そのまま通す（標準の description は、添え書きとして読む）', () => {
      assert.deepEqual(shapeOf({ type: 'boolean', description: '説明', examples: [true] }), { kind: 'boolean', label: null, description: '説明' })
      assert.deepEqual(shapeOf({ type: 'boolean', examples: [true], readOnly: true }), { kind: 'boolean', label: null })
    })
  })
})

describe('parseText', () => {
  const parse = (schema, input) => parseText(shapeOf(jsonOf(schema)), input)

  test('文字列はそのまま、整数と数値は十進表記から数になる', () => {
    assert.deepEqual(parse(z.string(), '12'), { ok: true, value: '12' })
    assert.deepEqual(parse(z.int(), '-12'), { ok: true, value: -12 })
    assert.deepEqual(parse(z.number(), '1.5'), { ok: true, value: 1.5 })
  })

  test('boolean は true と false だけを受け付ける', () => {
    assert.deepEqual(parse(z.boolean(), 'false'), { ok: true, value: false })
    assert.equal(parse(z.boolean(), 'yes').ok, false)
  })

  test('省ける整数も、中の型に合わせて数になる', () => {
    assert.deepEqual(parse(z.int().nullable(), '3'), { ok: true, value: 3 })
  })

  test('数の選択肢は、文字列表記から元の値になる', () => {
    assert.deepEqual(parse(z.union([z.literal(1), z.literal(2)]), '2'), { ok: true, value: 2 })
  })

  test('選択肢に無い値は文字列のまま通し、検証に任せる', () => {
    assert.deepEqual(parse(z.enum(['a', 'b']), 'c'), { ok: true, value: 'c' })
  })

  test('object・list・variant は JSON として読む', () => {
    assert.deepEqual(parse(z.object({ a: z.int() }), '{"a":1}'), { ok: true, value: { a: 1 } })
    assert.deepEqual(parse(z.array(z.int()), '[1,2]'), { ok: true, value: [1, 2] })
  })

  test('十進表記でない整数と、壊れた JSON は issues になる', () => {
    assert.deepEqual(parse(z.int(), '1e3'), { ok: false, issues: [{ path: [], message: '整数を十進表記で渡します' }] })
    assert.deepEqual(parse(z.number(), 'abc'), { ok: false, issues: [{ path: [], message: '数値を十進表記で渡します' }] })
    assert.deepEqual(parse(z.array(z.int()), '[1,'), { ok: false, issues: [{ path: [], message: 'JSON として読めません' }] })
  })
})

describe('project', () => {
  test('object は、宣言に無い項目を落とす（arktype は validate で落とさない）', () => {
    const schema = type({ a: 'string' })
    const value = { a: 'x', internal: 'secret' }

    assert.deepEqual(schema['~standard'].validate(value).value, value)
    assert.deepEqual(project(jsonOf(schema, 'output'), value), { a: 'x' })
  })

  test('writeOnly の項目を落とす', () => {
    const schema = z.object({ user: z.string(), token: z.string().meta({ ...secret }) })

    assert.deepEqual(project(jsonOf(schema, 'output'), { user: 'u', token: 't' }), { user: 'u' })
  })

  test('一覧と入れ子の object も同じように整形し、元の値と共有しない', () => {
    const schema = z.array(z.object({ a: z.object({ b: z.int() }) }))
    const source = [{ a: { b: 1, hidden: 2 }, extra: 3 }]

    const projected = project(jsonOf(schema, 'output'), source)

    assert.deepEqual(projected, [{ a: { b: 1 } }])
    assert.notEqual(projected[0].a, source[0].a)
  })

  test('variant は、値のパターンの項目だけを残す', () => {
    const schema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('a'), x: z.string() }), z.object({ kind: z.literal('b'), y: z.int() })])

    assert.deepEqual(project(jsonOf(schema, 'output'), { kind: 'b', y: 1, x: 'no' }), { kind: 'b', y: 1 })
    assert.throws(() => project(jsonOf(schema, 'output'), { kind: 'c' }), /kind の値が、宣言したどのパターンにも合いません/)
  })

  test('record は値を整形した写しになり、無い値と省いた項目は null になる', () => {
    assert.deepEqual(project(jsonOf(z.record(z.string(), z.object({ n: z.int() })), 'output'), { k: { n: 1, m: 2 } }), { k: { n: 1 } })
    assert.deepEqual(project(jsonOf(z.object({ a: z.string().optional() }), 'output'), {}), { a: null })
    assert.equal(project(jsonOf(z.string(), 'output'), undefined), null)
  })
})

describe('withoutWriteOnly', () => {
  test('writeOnly の項目を properties・required・x-order から外し、ほかの項目と鍵は残す', () => {
    const schema = jsonOf(z.object({ user: z.string().meta({ title: '利用者' }), token: z.string().meta({ ...secret }) }).meta(fieldOrder(['user', 'token'])), 'output')

    const stripped = withoutWriteOnly(schema)

    assert.deepEqual(stripped.properties, { user: { type: 'string', title: '利用者' } })
    assert.deepEqual(stripped.required, ['user'])
    assert.deepEqual(stripped['x-order'], ['user'])
    assert.equal(stripped.additionalProperties, false)
    assert.deepEqual(shapeOf(stripped).fields.map((field) => field.key), ['user'])
  })

  test('入れ子の object、配列の要素、record の値、null との組の内側の writeOnly の項目も外す', () => {
    const account = z.object({ user: z.string(), token: z.string().meta({ ...secret }) })
    const keysIn = (node) => Object.keys(node.properties)

    assert.deepEqual(keysIn(withoutWriteOnly(jsonOf(z.object({ inner: account }), 'output')).properties.inner), ['user'])
    assert.deepEqual(keysIn(withoutWriteOnly(jsonOf(z.array(account), 'output')).items), ['user'])
    assert.deepEqual(keysIn(withoutWriteOnly(jsonOf(z.record(z.string(), account), 'output')).additionalProperties), ['user'])
    const nullable = withoutWriteOnly(jsonOf(account.nullable(), 'output'))
    assert.deepEqual(keysIn(nullable.anyOf.find((candidate) => candidate.type === 'object')), ['user'])
    assert.deepEqual(nullable.anyOf.find((candidate) => candidate.type === 'object').required, ['user'])
  })

  test('3つのライブラリのどれで書いた writeOnly の項目も外れる', () => {
    const schemas = [
      jsonOf(z.object({ user: z.string(), token: z.string().meta({ ...secret }) }), 'output'),
      valibotJsonOf(v.object({ user: v.string(), token: v.pipe(v.string(), v.metadata({ ...secret })) }), 'output'),
      jsonOf(type({ user: 'string', token: type('string').configure({ ...secret }) }), 'output'),
    ]

    for (const schema of schemas) {
      const stripped = withoutWriteOnly(schema)
      assert.deepEqual(Object.keys(stripped.properties), ['user'])
      assert.deepEqual(stripped.required, ['user'])
    }
  })

  test('null を許す writeOnly の項目も外れ、project もその値を落とす', () => {
    const schema = jsonOf(z.object({ user: z.string(), token: z.string().meta({ ...secret }).nullable() }), 'output')

    assert.deepEqual(Object.keys(withoutWriteOnly(schema).properties), ['user'])
    assert.deepEqual(project(schema, { user: 'u', token: 't' }), { user: 'u' })
  })

  test('writeOnly の項目が無いスキーマは同じ中身の写しになり、enum や x-labels の中身には触れない', () => {
    const schema = jsonOf(z.object({ mode: z.enum(['properties', 'required']).meta(choiceLabels({ properties: '項目', required: '必須' })) }), 'output')

    const stripped = withoutWriteOnly(schema)

    assert.deepEqual(stripped, schema)
    assert.notEqual(stripped, schema)
  })
})
