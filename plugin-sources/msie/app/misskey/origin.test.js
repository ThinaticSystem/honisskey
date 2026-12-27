import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { instanceOrigin } from './origin.js'

describe('instanceOrigin（接続先の検証）', () => {
  test('HTTPS のインスタンスURLは、origin に揃えて受け付ける', () => {
    assert.deepEqual(instanceOrigin('https://example.social'), { ok: true, origin: 'https://example.social' })
    assert.deepEqual(instanceOrigin('https://example.social/'), { ok: true, origin: 'https://example.social' })
    assert.deepEqual(instanceOrigin('https://example.social:8443/'), { ok: true, origin: 'https://example.social:8443' })
  })

  describe('ループバックだけは HTTP でも受け付ける', () => {
    for (const host of ['http://localhost:3000', 'http://127.0.0.1:8765', 'http://[::1]:8765']) {
      test(host, () => {
        assert.deepEqual(instanceOrigin(host), { ok: true, origin: host })
      })
    }
  })

  describe('受け付けない接続先は、理由を値で返す', () => {
    const cases = [
      ['ループバックでない HTTP', 'http://example.social'],
      ['ユーザー名とパスワードを含む', 'https://user:password@example.social'],
      ['パスを含む', 'https://example.social/path'],
      ['クエリを含む', 'https://example.social/?q=1'],
      ['フラグメントを含む', 'https://example.social/#top'],
      ['HTTP(S) でないスキーム', 'javascript:alert(1)'],
      ['ループバックの別スキーム', 'ftp://localhost'],
      ['URL として読めない', 'example'],
    ]
    for (const [name, host] of cases) {
      test(name, () => {
        const result = instanceOrigin(host)
        assert.equal(result.ok, false)
        assert.equal(typeof result.message, 'string')
      })
    }
  })
})
