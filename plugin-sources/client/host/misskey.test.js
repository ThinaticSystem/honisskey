/**
 * Misskey プラグイン用のホスト（host/misskey.js）の仕様。ホストの口は、呼ばれたことを控えるだけの偽物（misskey.fixture.js）で、ブラウザーは使わない。
 * 宣言は、テストのための小さな定義（図書室）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, present, state } from 'msie'
import { entity, fields, id } from 'msie/schema/zod.js'
import { install } from './misskey.js'
import { createFakeHost } from './misskey.fixture.js'

/** 図書室。本の一覧だけを持つ、テストのための小さな定義 */
const library = app('library', () => {
  const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }).meta({ title: '本' }))
  present(state('books', z.array(book), { read: () => [{ id: 'b1', title: '本1' }] }), { name: '本の一覧' })
})(undefined)

describe('Misskey プラグイン用のホスト（偽のホストの口を渡す）', () => {
  describe('基本', () => {
    test('install が返す入口は、protocol と register だけを持つ', () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1' })

      const entry = install(fake.host)

      assert.deepEqual([entry.protocol, typeof entry.register], [1, 'function'])
      assert.deepEqual(Object.keys(entry), ['protocol', 'register'])
    })

    test('register で登録すると、設定のうち、このホストのアダプター宛ての分が届いて、ホストの口が呼ばれる', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1' })
      const entry = install(fake.host)

      await entry.register(library, { misskeyPlugin: { page: { path: '/books', state: 'books' } } })

      assert.deepEqual(fake.calls, [['page', '/books']])
    })
  })

  describe('特殊', () => {
    test('このホストのアダプター宛ての設定を持たないアプリは、登録だけされて、ホストの口は、どれも呼ばれない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1' })
      const entry = install(fake.host)

      await entry.register(library, { webmcp: { untrusted: ['books'] } })

      assert.deepEqual(fake.calls, [])
    })
  })

  describe('異常', () => {
    test('設定に書いた名前が、定義に無いと、登録（register）が拒否される', async () => {
      const entry = install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      await assert.rejects(
        entry.register(library, { misskeyPlugin: { page: { path: '/shelf', state: 'shelf' } } }),
        /設定 page\.state の shelf という状態が、定義 library にありません/,
      )
    })
  })
})
