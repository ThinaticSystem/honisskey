// errors.js: 失敗の詳細が、原因ごと残り、ブラウザーのログに読める形で出る。秘密の値は出さない
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { failed, reasonOf } from '../failure.js'
import { failureOf, logError, logWarning } from './errors.js'

/** 通話のライブラリの失敗と同じ形（code・reason・cause を持つ Error） */
const libraryError = (message, more, cause) => Object.assign(new Error(message, { cause }), more)

/** console.error・console.warn に出たものを、ブラウザーの開発者ツールで読める形（文字）にして返す */
function capture(t) {
  const lines = []
  for (const method of ['error', 'warn']) t.mock.method(console, method, (...args) => {
      lines.push({ method, text: args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 8 }))).join(' ') })
    })

  return lines
}

describe('failureOf: 元の失敗を cause に持つ', () => {
  for (const [title, original, reason] of [
    ['通話のライブラリのマイクの失敗', libraryError('Audio input failed: denied', { code: 'MEDIA_INPUT_ERROR', reason: 'notAllowed' }), 'micNotAllowed'],
    ['通話の接続の失敗', libraryError('ICE failed', { code: 'WEB_RTC_ERROR', reason: 'connectionFailed' }), 'connectionFailed'],
    ['API の誤り', { code: 'MOGOMOGO_UNAVAILABLE', id: 'x' }, 'unavailable'],
    ['届かない', new TypeError('Failed to fetch'), 'network'],
  ]) {
    test(title, () => {
      const failure = failureOf(original)
      assert.equal(reasonOf(failure), reason)
      assert.equal(failure.cause, original)
    })
  }

  test('すでにポートの失敗なら、作り直さない', () => {
    const failure = failed('disabled')
    assert.equal(failureOf(failure), failure)
  })
})

describe('ログ', () => {
  test('決まった文に、原因の連なりを読める形で添える', (t) => {
    const lines = capture(t)
    const original = libraryError(
      'Transport failed in start: boom',
      { name: 'TransportError', code: 'TRANSPORT_ERROR', operation: 'start' },
      { code: 'INTERNAL_ERROR', id: 'abc', message: 'internal error occurred' },
    )

    logError('start mogomogo', original)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].method, 'error')

    for (const part of [
      '[mogomogo] Failed to start mogomogo',
      'TransportError',
      'Transport failed in start: boom',
      'TRANSPORT_ERROR',
      'INTERNAL_ERROR',
      'abc',
      'internal error occurred',
    ]) assert.match(lines[0].text, new RegExp(part.replace(/[[\]]/g, '\\$&')))
  })

  test('警告は、失敗があってもなくても出せる', (t) => {
    const lines = capture(t)
    logWarning('The connection of mogomogo was lost. Reconnecting')
    logWarning('The keep-alive of mogomogo failed. Retrying', new Error('timed out'))
    assert.deepEqual(lines.map((line) => line.method), ['warn', 'warn'])
    assert.match(lines[0].text, /^\[mogomogo\] The connection of mogomogo was lost\. Reconnecting$/)
    assert.match(lines[1].text, /timed out/)
  })

  test('秘密の値は、文・stack・原因・API の付け足しのどれからも出さない', (t) => {
    const lines = capture(t)
    const sdp = 'v=0\r\na=ice-ufrag:UFRAGSECRET\r\na=ice-pwd:PWDSECRET\r\na=crypto:1 AES_CM inline:CRYPTOSECRET\r\n'
    const api = { code: 'INVALID_PARAM', id: 'abc', message: 'bad', info: { i: 'INFOSECRET' } }

    const inner = libraryError(
      'POST /api/x?i=QUERYSECRET failed with {"i":"BODYSECRET","credential":"TURNSECRET","appToken":"APPSECRET"} Authorization: Bearer BEARERSECRET',
      {},
      api,
    )

    logError(
      'keep mogomogo-ing (connectionFailed)',
      libraryError(`Failed to parse SessionDescription. ${sdp}`, { code: 'WEB_RTC_ERROR', reason: 'negotiationFailed' }, inner),
    )

    const secrets = ['UFRAGSECRET', 'PWDSECRET', 'CRYPTOSECRET', 'QUERYSECRET', 'BODYSECRET', 'TURNSECRET', 'APPSECRET', 'BEARERSECRET', 'INFOSECRET']
    for (const secret of secrets) assert.doesNotMatch(lines[0].text, new RegExp(secret), secret)
    assert.match(lines[0].text, /Failed to parse SessionDescription/)
    assert.match(lines[0].text, /INVALID_PARAM/)
  })

  test('元の失敗は、書き換えない', (t) => {
    capture(t)
    const original = new Error('token=ABC123')
    logError('start mogomogo', original)
    assert.equal(original.message, 'token=ABC123')
  })
})
