/**
 * 作者の断り（refuse と refusalKind）の仕様。操作の run と、外から読む状態の read が、コアの語で作った断りを投げると、コアは、種類と、添えたものを、そのまま運ぶ。
 * 種類は、コアの閉じた集合で、定数で渡す。これで作っていない例外は、前と同じ failed（文言だけ）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present, refusalKind, refuse, state } from './index.js'
import { fields } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @returns {Promise<import('./app.js').Element>} */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/**
 * 1つの操作（act）が、渡された関数の投げたものを、そのまま投げる定義。
 * @param {() => unknown} thrown 投げる値を作る関数
 * @param {'sync' | 'async' | 'generator'} [how] run の書き方
 */
const thrower = (thrown, how = 'async') => app('thrower', () => {
  const touched = state('touched', z.int(), { read: () => 0 })
  const run = how === 'sync'
    ? () => { throw thrown() }
    : how === 'async'
      ? async () => { throw thrown() }
      : async function* () {
        yield 1
        throw thrown()
      }
  present(touched, { name: '触った回数' })
  present(operation('act', { input: fields({ text: z.string().optional() }), changes: [touched], yields: how === 'generator' ? z.int() : undefined, run }), { name: 'する' })
})(undefined).connect(alpha)

/** @param {import('./app.js').Element} element */
const errorOf = (element) => ('error' in element ? element.error : null)

describe('作者の断り（refuse）', () => {
  describe('基本', () => {
    test('run が、refuse で作った断りを投げると、最後の要素が、その種類と文言の断りになる。出どころを添えなければ、origin は null', async () => {
      const session = thrower(() => refuse(refusalKind.alreadyDone, { message: 'もう済んでいます' }))

      assert.deepEqual(await finish(session, 'act'), { last: true, error: { code: 'already_done', message: 'もう済んでいます', origin: null } })
    })

    test('種類は5つ。どれも、コアの断りの種類（code）になる', async () => {
      const codes = []
      for (const kind of Object.values(refusalKind)) {
        codes.push(errorOf(await finish(thrower(() => refuse(kind, { message: '断ります' })), 'act'))?.code)
      }

      assert.deepEqual(Object.keys(refusalKind), ['invalidInput', 'unavailable', 'notPermitted', 'rateLimited', 'alreadyDone'])
      assert.deepEqual(codes, ['invalid_input', 'unavailable', 'not_permitted', 'rate_limited', 'already_done'])
    })
  })

  describe('通常: 添えるもの', () => {
    test('出どころの code と id（サーバーの断りの名前と、見分ける値）は、origin に入る', async () => {
      const session = thrower(() => refuse(refusalKind.unavailable, { message: 'いまは通りません', code: 'NO_SUCH_NOTE', id: '6dd26674' }))

      assert.deepEqual(errorOf(await finish(session, 'act')), { code: 'unavailable', message: 'いまは通りません', origin: { code: 'NO_SUCH_NOTE', id: '6dd26674' } })
    })

    test('出どころの id を省くと、origin の id は null', async () => {
      const session = thrower(() => refuse(refusalKind.notPermitted, { message: '通りません', code: 'CREDENTIAL_REQUIRED' }))

      assert.deepEqual(errorOf(await finish(session, 'act'))?.origin, { code: 'CREDENTIAL_REQUIRED', id: null })
    })

    test('invalidInput には、入力の項目（検証の不正と同じ形）を添えられる', async () => {
      const session = thrower(() => refuse(refusalKind.invalidInput, { message: '入力を直します', issues: [{ path: ['text'], message: '長すぎます' }] }))

      assert.deepEqual(errorOf(await finish(session, 'act')), { code: 'invalid_input', message: '入力を直します', issues: [{ path: ['text'], message: '長すぎます' }], origin: null })
    })

    test('rateLimited には、待つ秒数を添えられる', async () => {
      const session = thrower(() => refuse(refusalKind.rateLimited, { message: '待ちます', code: 'RATE_LIMIT_EXCEEDED', id: 'd5826d14', retryAfter: 3600 }))

      assert.deepEqual(errorOf(await finish(session, 'act')), { code: 'rate_limited', message: '待ちます', origin: { code: 'RATE_LIMIT_EXCEEDED', id: 'd5826d14' }, retryAfter: 3600 })
    })
  })

  describe('特殊', () => {
    test('同期の run が投げても、async の run が投げても、ジェネレーターが途中で投げても、同じ断りになる', async () => {
      const refusal = () => refuse(refusalKind.alreadyDone, { message: 'もう済んでいます', code: 'ALREADY' })
      const results = []
      for (const how of /** @type {const} */ (['sync', 'async', 'generator'])) results.push(errorOf(await finish(thrower(refusal, how), 'act')))

      assert.deepEqual(results, Array.from({ length: 3 }, () => ({ code: 'already_done', message: 'もう済んでいます', origin: { code: 'ALREADY', id: null } })))
    })

    test('断りを投げても、changes に書いた状態は、変わったかもしれないものとして、通知される（ふつうの失敗と同じ）', async () => {
      const session = thrower(() => refuse(refusalKind.unavailable, { message: '通りません' }))
      let notified = 0
      session.subscribe(() => { notified += 1 })

      await finish(session, 'act')

      assert.equal(notified, 1)
    })

    test('refuse で作っていない例外は、前と同じ failed で、文言だけを持つ（origin の鍵が無い）', async () => {
      const session = thrower(() => new Error('壊れました'))

      assert.deepEqual(errorOf(await finish(session, 'act')), { code: 'failed', message: '壊れました' })
    })

    test('refuse が返した値は、Error（投げる値）。文言は、message に入っている', () => {
      const thrown = refuse(refusalKind.unavailable, { message: '通りません' })

      assert.equal(thrown instanceof Error, true)
      assert.equal(thrown.message, '通りません')
    })
  })

  describe('異常: 作り方の誤り（refuse を呼んだ所で例外）', () => {
    test('種類を、文字列で渡した', () => {
      assert.throws(() => refuse(/** @type {never} */ ('rate_limited'), { message: '待ちます' }), /refuse の1つ目には、refusalKind の値を渡します（文字列では書けません）/)
    })

    test('文言が、空', () => {
      assert.throws(() => refuse(refusalKind.unavailable, { message: '' }), /message（空でない文言）が必要です/)
    })

    test('入力の項目を、invalidInput でない種類に添えた', () => {
      assert.throws(() => refuse(refusalKind.unavailable, { message: '通りません', issues: [{ path: ['text'], message: '違います' }] }), /issues（入力の項目）は、種類が invalidInput のときだけ書けます/)
    })

    test('待つ秒数を、rateLimited でない種類に添えた。待つ秒数が、負の数', () => {
      assert.throws(() => refuse(refusalKind.unavailable, { message: '通りません', retryAfter: 5 }), /retryAfter（待つ秒数）は、種類が rateLimited のときだけ書けます/)
      assert.throws(() => refuse(refusalKind.rateLimited, { message: '待ちます', retryAfter: -1 }), /retryAfter は、0 以上の秒数です/)
    })
  })
})
