/**
 * 試し書き: ものの条件（形を狭めた JSON Schema）を、コアが読んで、確かめて、文にする（requirementsOf / narrowingsOf / clauseOf）。
 * 3つの検証ライブラリが出した条件が、同じ狭め方に読めて、同じ結果になることは、app.condition.test.js で確かめる。ここは、JSON Schema の形ごとの読み方・確かめ・文と、読めない形。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { clauseOf, entityFields, narrowingsOf, requirementsOf } from './condition.js'
import { shapeOf } from './shape.js'

/** @param {Record<string, unknown>} properties @returns {import('./standard.js').JsonSchema} */
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) })

/** @param {Record<string, unknown>} properties @returns {import('./condition.js').Narrowing[]} */
const read = (properties) => narrowingsOf(object(properties))

/** @param {import('./standard.js').JsonSchema} condition @param {Record<string, unknown>} thing @returns {boolean} ものの値が、条件に、すべて合うか */
const meets = (condition, thing) => requirementsOf(condition).every((requirement) => requirement.allows(thing))

describe('ものの条件を読む（narrowingsOf）', () => {
  describe('基本: 読める狭め方', () => {
    test('const は、型の有無に依らず、等しい', () => {
      assert.deepEqual(read({ liked: { type: 'boolean', const: false }, kind: { const: 'image' } }), [
        { key: 'liked', kind: 'equals', value: false }, { key: 'kind', kind: 'equals', value: 'image' },
      ])
    })

    test('enum は、どれか。値が1つなら、等しい', () => {
      assert.deepEqual(read({ status: { type: 'string', enum: ['failed', 'cancelled'] }, only: { enum: ['held'] } }), [
        { key: 'status', kind: 'oneOf', values: ['failed', 'cancelled'] }, { key: 'only', kind: 'equals', value: 'held' },
      ])
    })

    test('型だけなら、値がある。null の型だけなら、値が無い', () => {
      assert.deepEqual(read({ reaction: { type: 'string' }, parent: { type: 'null' }, count: { type: 'integer' }, files: { type: 'array', items: { type: 'string' } } }), [
        { key: 'reaction', kind: 'present' }, { key: 'parent', kind: 'absent' }, { key: 'count', kind: 'present' }, { key: 'files', kind: 'present' },
      ])
    })

    test('1以上の長さ・1つ以上の要素は、空でない', () => {
      assert.deepEqual(read({ text: { type: 'string', minLength: 1 }, files: { type: 'array', minItems: 1 } }), [{ key: 'text', kind: 'nonEmpty' }, { key: 'files', kind: 'nonEmpty' }])
    })

    test('^ のあとに、ただの文字が続く pattern は、その文字で始まる（末尾の .* と、記号のエスケープと、format は、あっても同じ）', () => {
      assert.deepEqual(read({ zod: { type: 'string', format: 'starts_with', pattern: '^image\\/.*' }, valibot: { type: 'string', pattern: '^image/' }, arktype: { type: 'string', pattern: '^image\\/' }, dotted: { type: 'string', pattern: '^v1\\.' } }), [
        { key: 'zod', kind: 'startsWith', prefix: 'image/' }, { key: 'valibot', kind: 'startsWith', prefix: 'image/' },
        { key: 'arktype', kind: 'startsWith', prefix: 'image/' }, { key: 'dotted', kind: 'startsWith', prefix: 'v1.' },
      ])
    })

    test('数の上下限は、数の範囲。鍵は、JSON Schema のまま。整数に付く、安全な整数の範囲は、制限なしとして読む', () => {
      const safe = Number.MAX_SAFE_INTEGER

      assert.deepEqual(read({
        least: { type: 'number', minimum: 1 },
        between: { type: 'integer', minimum: 1, maximum: 9 },
        open: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 },
        zod: { type: 'integer', minimum: 1, maximum: safe },
        unbounded: { type: 'integer', minimum: -safe, maximum: safe },
      }), [
        { key: 'least', kind: 'range', minimum: 1 },
        { key: 'between', kind: 'range', minimum: 1, maximum: 9 },
        { key: 'open', kind: 'range', exclusiveMinimum: 0, exclusiveMaximum: 10 },
        { key: 'zod', kind: 'range', minimum: 1 },
        { key: 'unbounded', kind: 'present' },
      ])
    })

    test('配列の要素の数は、配列の数。1つ以上だけなら、空でない。要素の型の言い直しは、読み飛ばす', () => {
      assert.deepEqual(read({
        some: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
        few: { type: 'array', items: {}, maxItems: 3 },
        any: { minItems: 1, type: 'array', items: { type: 'string' } },
      }), [{ key: 'some', kind: 'count', minItems: 2, maxItems: 4 }, { key: 'few', kind: 'count', maxItems: 3 }, { key: 'any', kind: 'nonEmpty' }])
    })

    test('項目の anyOf と、type の配列は、または。1つの項目の中の「または」は、平らに読む', () => {
      assert.deepEqual(read({
        kind: { anyOf: [{ const: 'a' }, { type: 'string', pattern: '^image/' }] },
        zod: { type: ['string', 'null'] },
        valibot: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        nested: { anyOf: [{ type: 'null' }, { anyOf: [{ const: 1 }, { const: 2 }] }] },
        bounded: { type: ['integer', 'null'], minimum: 1 },
      }), [
        { kind: 'anyOf', options: [[{ key: 'kind', kind: 'equals', value: 'a' }], [{ key: 'kind', kind: 'startsWith', prefix: 'image/' }]] },
        { kind: 'anyOf', options: [[{ key: 'zod', kind: 'present' }], [{ key: 'zod', kind: 'absent' }]] },
        { kind: 'anyOf', options: [[{ key: 'valibot', kind: 'present' }], [{ key: 'valibot', kind: 'absent' }]] },
        { kind: 'anyOf', options: [[{ key: 'nested', kind: 'absent' }], [{ key: 'nested', kind: 'equals', value: 1 }], [{ key: 'nested', kind: 'equals', value: 2 }]] },
        { kind: 'anyOf', options: [[{ key: 'bounded', kind: 'range', minimum: 1 }], [{ key: 'bounded', kind: 'absent' }]] },
      ])
    })

    test('object の anyOf は、項目をまたぐ「または」。並べた条件（allOf）は、1つの並びになる', () => {
      const either = { anyOf: [object({ mine: { const: true } }), object({ draft: { const: true }, size: { type: 'number', minimum: 1 } })] }

      assert.deepEqual(narrowingsOf(either), [
        { kind: 'anyOf', options: [[{ key: 'mine', kind: 'equals', value: true }], [{ key: 'draft', kind: 'equals', value: true }, { key: 'size', kind: 'range', minimum: 1 }]] },
      ])
      assert.deepEqual(narrowingsOf({ allOf: [object({ open: { const: true } }), either] }).map((narrowing) => narrowing.kind), ['equals', 'anyOf'])
    })

    test('添え書き（title・description）は、狭め方としては読まない', () => {
      assert.deepEqual(narrowingsOf({ ...object({ liked: { const: false, title: 'お気に入り', description: '外したもの' } }), title: '条件', description: 'お気に入りでない' }), [{ key: 'liked', kind: 'equals', value: false }])
    })
  })

  describe('読めない狭め方は、位置と鍵を言う例外になる', () => {
    const cases = /** @type {const} */ ([
      ['前方一致でない pattern', { type: 'string', pattern: 'png$' }, /#\/properties\/it の pattern（png\$）は、読めない狭め方です/],
      ['文字の種類を言う pattern', { type: 'string', pattern: '^\\d+' }, /pattern（\^\\d\+）は、読めない狭め方です/],
      ['2以上の長さ', { type: 'string', minLength: 2 }, /#\/properties\/it の minLength（2）は、読めない狭め方です/],
      ['長さの上限', { type: 'string', maxLength: 5 }, /#\/properties\/it の maxLength は、読めない狭め方です（読めるのは、等しい・どれか・値がある・値が無い・空でない・〜で始まる・数の範囲・配列の数・または）/],
      ['2つの種類の制約', { type: 'string', minLength: 1, pattern: '^a' }, /#\/properties\/it の minLength は、読めない狭め方です/],
      ['pattern の無い format', { type: 'string', format: 'email' }, /#\/properties\/it の format は、読めない狭め方です/],
      ['倍数', { type: 'integer', multipleOf: 2 }, /#\/properties\/it の multipleOf は、読めない狭め方です/],
      ['入れ子の object の狭め方', { type: 'object', properties: { inner: { const: 1 } } }, /#\/properties\/it の properties は、読めない狭め方です/],
      ['要素を狭める配列', { type: 'array', items: { type: 'string', minLength: 3 } }, /#\/properties\/it\/items の minLength は、読めない狭め方です（配列で読めるのは、数だけ。要素は狭められません）/],
      ['既定値', { type: 'boolean', default: true }, /#\/properties\/it の default は、読めない狭め方です/],
      ['否定', { not: { const: 1 } }, /#\/properties\/it の type（無し）は、読めない狭め方です/],
      ['object との「等しい」', { const: { a: 1 } }, /#\/properties\/it の const \/ enum は、文字・数・真偽・null だけ読めます/],
      ['JSON Schema でない項目', true, /#\/properties\/it は JSON Schema のオブジェクトではありません/],
    ])
    for (const [name, property, expected] of cases) {
      test(name, () => {
        assert.throws(() => read({ it: property }), expected)
      })
    }

    test('項目の決まった object でない条件、書いていない項目を禁じる条件、「または」の中の「または」', () => {
      assert.throws(() => narrowingsOf({ type: 'string' }), /# は、項目の決まった object の JSON Schema ではありません/)
      assert.throws(() => narrowingsOf({ ...object({ liked: { const: true } }), additionalProperties: false }), /# の additionalProperties は、読めない狭め方です/)
      assert.throws(() => narrowingsOf({ anyOf: [object({ kind: { type: ['string', 'null'] } })] }), /#\/anyOf\/0 の「または」の中の「または」は、読めません/)
    })
  })
})

describe('ものの値を、条件で確かめる（requirementsOf の allows）', () => {
  const cases = /** @type {const} */ ([
    ['等しい', { const: false }, [false], [true, null, 'false', 0]],
    ['どれか', { enum: ['failed', 'cancelled'] }, ['failed', 'cancelled'], ['running', null]],
    ['値がある（文字）', { type: 'string' }, ['', 'like'], [null, 1]],
    ['値がある（整数）', { type: 'integer' }, [0, 3], [1.5, '3', null]],
    ['値が無い', { type: 'null' }, [null], ['', 0, false]],
    ['空でない（文字）', { type: 'string', minLength: 1 }, ['a'], ['', null]],
    ['空でない（配列）', { type: 'array', minItems: 1 }, [['a']], [[], null, 'a']],
    ['〜で始まる', { type: 'string', pattern: '^image/' }, ['image/png'], ['text/plain', 'an image/png', null]],
    ['数の範囲（以上・以下）', { type: 'number', minimum: 1, maximum: 9 }, [1, 9, 2.5], [0, 10, '5', null]],
    ['数の範囲（より大きい・未満）', { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 }, [0.1, 9], [0, 10]],
    ['配列の数', { type: 'array', minItems: 2, maxItems: 3 }, [[1, 2], [1, 2, 3]], [[1], [1, 2, 3, 4], null]],
    ['または', { anyOf: [{ type: 'null' }, { type: 'string', pattern: '^a' }] }, [null, 'abc'], ['b', 1]],
  ])
  for (const [name, property, allowed, refused] of cases) {
    test(name, () => {
      const condition = object({ it: property })

      assert.deepEqual([allowed.map((value) => meets(condition, { it: value })), refused.map((value) => meets(condition, { it: value }))], [allowed.map(() => true), refused.map(() => false)])
    })
  }

  test('省けない項目が、ものの値に無ければ、合わない。省ける項目は、無ければ問わない。書いていない項目は、問わない', () => {
    const required = object({ text: { type: 'string' } })
    const optional = { type: 'object', properties: { text: { type: 'string' } } }

    assert.deepEqual([meets(required, { id: 'a' }), meets(optional, { id: 'a' }), meets(optional, { id: 'a', text: null }), meets(required, { id: 'a', text: 'x', more: 1 })], [false, true, false, true])
  })

  test('項目をまたぐ「または」は、どれか1つの、すべての狭め方に合えば、合う', () => {
    const either = { anyOf: [object({ mine: { const: true } }), object({ draft: { const: true }, size: { type: 'number', minimum: 1 } })] }

    assert.deepEqual([{ mine: true }, { mine: false, draft: true, size: 2 }, { mine: false, draft: true, size: 0 }, { mine: false, draft: false, size: 2 }].map((thing) => meets(either, thing)), [true, true, false, false])
  })
})

describe('狭め方を、文にする（clauseOf）', () => {
  const form = shapeOf({
    type: 'array',
    items: {
      'x-entity': 'file',
      type: 'object',
      properties: {
        id: { type: 'string', 'x-key': true },
        kind: { type: 'string', title: '種類' },
        size: { type: 'integer', title: '大きさ' },
        tags: { type: 'array', items: { type: 'string' }, title: 'タグ' },
        status: { type: 'string', enum: ['running', 'failed', 'cancelled'], title: '状態', 'x-labels': { running: '実行中', failed: '失敗', cancelled: '中止' } },
        owner: { anyOf: [{ type: 'string' }, { type: 'null' }], title: '持ち主' },
      },
      required: ['id', 'kind', 'size', 'tags', 'status', 'owner'],
    },
  })
  const fields = entityFields([form], 'file')
  /** @param {import('./standard.js').JsonSchema} condition */
  const clauses = (condition) => narrowingsOf(condition).map((narrowing) => clauseOf(narrowing, fields))

  test('項目は表示名で、選択肢の値は表示名で言う。選択肢は、ものの形に書いた順に並べる', () => {
    assert.deepEqual(clauses(object({
      kind: { type: 'string', pattern: '^image/' }, status: { enum: ['cancelled', 'failed'] }, owner: { type: 'null' }, tags: { type: 'array', minItems: 1 },
    })), ['種類 が image/ で始まる', '状態 が 失敗・中止 のどれか', '持ち主 が無い', 'タグ が空でない'])
    assert.deepEqual(clauses(object({ status: { const: 'running' }, owner: { type: 'string' } })), ['状態 が 実行中', '持ち主 がある'])
  })

  test('数の範囲と、配列の数', () => {
    assert.deepEqual(clauses(object({ size: { type: 'integer', minimum: 1 } })), ['大きさ が 1 以上'])
    assert.deepEqual(clauses(object({ size: { type: 'integer', minimum: 1, maximum: 9 } })), ['大きさ が 1 以上 9 以下'])
    assert.deepEqual(clauses(object({ size: { type: 'number', exclusiveMinimum: 0 } })), ['大きさ が 0 より大きい'])
    assert.deepEqual(clauses(object({ size: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 } })), ['大きさ が 0 より大きく 10 未満'])
    assert.deepEqual(clauses(object({ size: { type: 'number', exclusiveMaximum: 10 } })), ['大きさ が 10 未満'])
    assert.deepEqual(clauses(object({ tags: { type: 'array', minItems: 2, maxItems: 4 } })), ['タグ が 2 個以上 4 個以下'])
    assert.deepEqual(clauses(object({ tags: { type: 'array', maxItems: 3 } })), ['タグ が 3 個以下'])
  })

  test('または は、「または」でつなぐ。1つの選び方に、狭め方が2つ以上あれば、「かつ」でつなぐ', () => {
    assert.deepEqual(clauses(object({ owner: { anyOf: [{ type: 'null' }, { const: 'me' }] } })), ['持ち主 が無い または 持ち主 が me'])
    assert.deepEqual(clauses({ anyOf: [object({ owner: { const: 'me' } }), object({ status: { const: 'failed' }, size: { type: 'integer', minimum: 1 } })] }), ['持ち主 が me または 状態 が 失敗 かつ 大きさ が 1 以上'])
  })

  test('項目が、渡した形に無ければ、項目の名前で言う', () => {
    assert.equal(clauseOf({ key: 'locked', kind: 'equals', value: false }, []), 'locked が false')
  })
})
