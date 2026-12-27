import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { toStandardJsonSchema } from '@valibot/to-json-schema'
import { type } from 'arktype'
import { assertSchema, jsonSchemaOf, validate } from './standard.js'

describe('スキーマの受け口', () => {
  describe('assertSchema', () => {
    test('zod・arktype・包んだ valibot のスキーマを渡すと、例外にならない', () => {
      assert.doesNotThrow(() => assertSchema('x', z.string()))
      assert.doesNotThrow(() => assertSchema('x', type('string')))
      assert.doesNotThrow(() => assertSchema('x', toStandardJsonSchema(v.string())))
    })

    test('valibot の素のスキーマを渡すと、jsonSchema が足りないと言う例外になる', () => {
      assert.throws(() => assertSchema('state a の schema', v.string()), /state a の schema のスキーマに '~standard'\.jsonSchema の input \/ output（Standard JSON Schema） がありません/)
    })

    test('validate の無いオブジェクトを渡すと、validate が足りないと言う例外になる', () => {
      const onlyJson = { '~standard': { jsonSchema: { input: () => ({}), output: () => ({}) } } }

      assert.throws(() => assertSchema('x', onlyJson), /'~standard'\.validate（Standard Schema） がありません/)
    })

    test('スキーマでない値を渡すと、~standard が無いと言う例外になる', () => {
      assert.throws(() => assertSchema('x', { type: 'string' }), /x はスキーマではありません/)
      assert.throws(() => assertSchema('x', null), /x はスキーマではありません/)
    })
  })

  describe('jsonSchemaOf', () => {
    test('入力側と出力側を、draft-2020-12 の JSON Schema で返す', () => {
      const schema = z.object({ a: z.string().default('x') })

      assert.deepEqual(jsonSchemaOf('x', schema, 'input').required, undefined)
      assert.deepEqual(jsonSchemaOf('x', schema, 'output').required, ['a'])
    })

    test('ライブラリが変換できないスキーマは、置いた場所を言う例外になる', () => {
      assert.throws(() => jsonSchemaOf('operation a の yields', z.string().transform((text) => text.length), 'output'), /operation a の yields のスキーマを JSON Schema（output）に変換できません/)
    })
  })

  describe('validate', () => {
    test('同期のスキーマは、Promise でない結果を返す', () => {
      assert.deepEqual(validate(z.int(), 3), { ok: true, value: 3 })
    })

    test('非同期の検査を持つスキーマは、Promise で結果を返す', async () => {
      const result = validate(z.string().refine(async (text) => text === 'a', { error: 'a だけです' }), 'b')

      assert.ok(result instanceof Promise)
      assert.deepEqual(await result, { ok: false, issues: [{ path: [], message: 'a だけです' }] })
    })

    test('不正な値は、ライブラリの文言のままの issues になる', () => {
      const result = validate(z.int().max(10, { error: '10以下です' }), 11)

      assert.deepEqual(result, { ok: false, issues: [{ path: [], message: '10以下です' }] })
    })

    test('valibot の { key } 形の path は、鍵の配列になる', () => {
      const result = validate(v.object({ a: v.array(v.object({ b: v.string() })) }), { a: [{ b: 1 }] })

      assert.deepEqual(result.issues.map((issue) => issue.path), [['a', 0, 'b']])
    })

    test('zod と arktype の path も、鍵の配列になる', () => {
      const value = { a: [{ b: 1 }] }

      assert.deepEqual(validate(z.object({ a: z.array(z.object({ b: z.string() })) }), value).issues[0].path, ['a', 0, 'b'])
      assert.deepEqual(validate(type({ a: type({ b: 'string' }).array() }), value).issues[0].path, ['a', 0, 'b'])
    })
  })
})
