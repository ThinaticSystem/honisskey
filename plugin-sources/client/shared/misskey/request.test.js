/**
 * Misskey の API に要求を送る所と、サーバーの断りを、コアの断りの種類に直す所（request.js）の仕様。
 * 通信は、偽の send（応答を返すだけの関数）で確かめる。模擬サーバーに向けた確かめは、ここには無い。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createCall, refusalFrom } from './request.js'
import { carried } from './carried.fixture.js'

const TOKEN = 'placeholder'
const ID = 'a402c12b-34dd-41d2-97d8-4d2ffd96a1a6'

/**
 * @param {number} status
 * @param {unknown} body 応答の本文（JSON にする値）。undefined なら、JSON でない本文
 * @param {Record<string, string>} [headers]
 */
const respondWith = (status, body, headers = {}) => {
  const sent = []
  const send = async (url, init) => {
    sent.push({ url, init })
    return {
      ok: status < 400,
      status,
      headers: { get: (name) => headers[name.toLowerCase()] ?? null },
      json: async () => {
        if (body === undefined) throw new Error('JSON ではありません')
        return body
      },
    }
  }
  return { send, sent }
}
const refusal = (code, message = '断ります') => ({ error: { code, id: ID, message, kind: 'client' } })
/** その状態と本文の応答を受けたときに、コアが運ぶ断り */
const carriedFrom = (status, body, headers, options) =>
  carried(createCall({ send: respondWith(status, body, headers).send, origin: 'http://127.0.0.1:9', token: TOKEN })('some/endpoint', {}, options))

describe('Misskey の API に、要求を送る所', () => {
  describe('基本', () => {
    test('origin の /api/経路 へ、JSON の本文と、Bearer のトークンを付けて、POST する。応答の JSON を、そのまま返す', async () => {
      const { send, sent } = respondWith(200, { isFavorited: true })

      const value = await createCall({ send, origin: 'http://127.0.0.1:9', token: TOKEN })('notes/state', { noteId: 'note001' })

      assert.deepEqual(value, { isFavorited: true })
      assert.deepEqual(sent, [
        {
          url: 'http://127.0.0.1:9/api/notes/state',
          init: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
            credentials: 'omit',
            redirect: 'error',
            body: '{"noteId":"note001"}',
          },
        },
      ])
    })

    test('本文の無い応答（204）は、null を返す', async () => {
      assert.equal(
        await createCall({ send: respondWith(204).send, origin: 'http://127.0.0.1:9', token: TOKEN })('notes/favorites/create', { noteId: 'note001' }),
        null,
      )
    })

    test('トークンが null なら、Authorization を付けない', async () => {
      const { send, sent } = respondWith(200, [])

      await createCall({ send, origin: 'http://127.0.0.1:9', token: null })('notes/local-timeline', {})

      assert.deepEqual(sent[0].init.headers, { 'Content-Type': 'application/json' })
    })
  })

  describe('通常: サーバーの断りを、コアの断りの種類に直す（文言は、サーバーの message のまま。code と id は、出どころ）', () => {
    const origin = (code) => ({ code, id: ID })

    test('HTTP 429 は、待てば通る（rate_limited）。Retry-After の秒数を、待つ秒数として添える', async () => {
      assert.deepEqual(await carriedFrom(429, refusal('RATE_LIMIT_EXCEEDED', 'Rate limit exceeded.'), { 'retry-after': '3600' }),
        { code: 'rate_limited', message: 'Rate limit exceeded.', origin: origin('RATE_LIMIT_EXCEEDED'), retryAfter: 3600 })
    })

    test('HTTP 401 と 403 は、この呼び出し元には通らない（not_permitted）', async () => {
      assert.deepEqual(await carriedFrom(401, refusal('CREDENTIAL_REQUIRED')), {
        code: 'not_permitted',
        message: '断ります',
        origin: origin('CREDENTIAL_REQUIRED'),
      })
      assert.deepEqual(await carriedFrom(403, refusal('YOUR_ACCOUNT_SUSPENDED')), {
        code: 'not_permitted',
        message: '断ります',
        origin: origin('YOUR_ACCOUNT_SUSPENDED'),
      })
    })

    test('ALREADY_ で始まる code は、もう済んでいる（already_done）', async () => {
      assert.deepEqual(await carriedFrom(400, refusal('ALREADY_FAVORITED')), { code: 'already_done', message: '断ります', origin: origin('ALREADY_FAVORITED') })
    })

    test('その API で「もう済んでいる」を意味する code を渡すと、その code も、もう済んでいる（already_done）。渡さなければ、いまは通らない（unavailable）', async () => {
      assert.equal((await carriedFrom(400, refusal('NOT_FAVORITED'), {}, { alreadyDone: ['NOT_FAVORITED'] })).code, 'already_done')
      assert.equal((await carriedFrom(400, refusal('NOT_FAVORITED'))).code, 'unavailable')
    })

    test('INVALID_PARAM は、入力を直す（invalid_input）。どの項目かは、添えない', async () => {
      assert.deepEqual(await carriedFrom(400, refusal('INVALID_PARAM')), { code: 'invalid_input', message: '断ります', origin: origin('INVALID_PARAM') })
    })

    test('ほかの 400 番台の断り（NO_SUCH_NOTE など）は、いまは通らない（unavailable）', async () => {
      assert.deepEqual(await carriedFrom(400, refusal('NO_SUCH_NOTE', 'No such note.')), {
        code: 'unavailable',
        message: 'No such note.',
        origin: origin('NO_SUCH_NOTE'),
      })
    })
  })

  describe('特殊', () => {
    test('fieldOf が、入力の項目名を返した断りは、入力を直す（invalid_input）にして、その項目の不正として添える', async () => {
      const fieldOf = (code, param) => (code === 'NO_SUCH_FILE' ? 'files' : param === '#/properties/text/maxLength' ? 'text' : null)
      const invalid = {
        error: { code: 'INVALID_PARAM', id: ID, message: 'Invalid param.', kind: 'client', info: { param: '#/properties/text/maxLength', reason: 'x' } },
      }

      assert.deepEqual(await carriedFrom(400, refusal('NO_SUCH_FILE', 'Some files are not found.'), {}, { fieldOf }), {
        code: 'invalid_input',
        message: 'Some files are not found.',
        issues: [{ path: ['files'], message: 'Some files are not found.' }],
        origin: { code: 'NO_SUCH_FILE', id: ID },
      })
      assert.deepEqual((await carriedFrom(400, invalid, {}, { fieldOf })).issues, [{ path: ['text'], message: 'Invalid param.' }])
      // 項目名が分からない断りと、fieldOf を渡さない呼び出しは、前と同じ
      assert.deepEqual(
        [(await carriedFrom(400, refusal('NO_SUCH_NOTE'), {}, { fieldOf })).code, 'issues' in (await carriedFrom(400, invalid))],
        ['unavailable', false],
      )
    })

    test('Retry-After が、秒数でなければ（日時の書き方、ヘッダーなし）、待つ秒数は添えない', async () => {
      assert.equal('retryAfter' in await carriedFrom(429, refusal('RATE_LIMIT_EXCEEDED'), { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }), false)
      assert.equal('retryAfter' in await carriedFrom(429, refusal('RATE_LIMIT_EXCEEDED')), false)
    })

    test('種類を決める順は、応答の状態が先（429 で ALREADY_ の code でも、待てば通る）', async () => {
      assert.equal((await carriedFrom(429, refusal('ALREADY_LIMITED'))).code, 'rate_limited')
      assert.equal((await carriedFrom(401, refusal('INVALID_PARAM'))).code, 'not_permitted')
    })

    test('サーバーの側の誤り（HTTP 500 番台）は、断りにせず、code・id・応答の状態を文言に並べた、ふつうの失敗（failed）にする', async () => {
      assert.deepEqual(await carriedFrom(500, refusal('INTERNAL_ERROR', 'Internal error occurred.')), {
        code: 'failed',
        message: `INTERNAL_ERROR: Internal error occurred. (id ${ID}, HTTP 500)`,
      })
    })

    test('refusalFrom は、本文が { error: { message, code, id } } の形でなければ、null を返す', () => {
      assert.equal(refusalFrom({ error: 'だめ' }, 400, null), null)
      assert.equal(refusalFrom({ error: { code: 'lower_case', id: ID, message: '断ります' } }, 400, null), null)
      assert.equal(refusalFrom({ error: { code: 'NO_SUCH_NOTE', id: 'not-an-id', message: '断ります' } }, 400, null), null)
      assert.equal(refusalFrom({ error: { code: 'NO_SUCH_NOTE', id: ID, message: 'x'.repeat(301) } }, 400, null), null)
      assert.equal(refusalFrom(null, 400, null), null)
    })
  })

  describe('異常: 通信と応答の形の失敗（ふつうの例外。文言に、応答の中身を写さない）', () => {
    test('通信できないと、理由を写さずに、通信できないことだけを伝える', async () => {
      const call = createCall({ send: async () => { throw new Error(`connect ECONNREFUSED ${TOKEN}`) }, origin: 'http://127.0.0.1:9', token: TOKEN })

      assert.deepEqual(await carried(call('i/favorites', {})), { code: 'failed', message: 'サーバーと通信できません' })
    })

    test('断りの本文が、決まった形でないと、応答の状態だけを伝える', async () => {
      assert.deepEqual(await carriedFrom(502, { error: '<html>bad gateway</html>' }), { code: 'failed', message: 'サーバーが断りました (HTTP 502)' })
    })

    test('本文が JSON でないと、応答の状態だけを伝える', async () => {
      assert.deepEqual(await carriedFrom(502, undefined), { code: 'failed', message: 'サーバーの応答を読めません (HTTP 502)' })
    })
  })
})
