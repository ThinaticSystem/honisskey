/**
 * Misskey プラグイン用のホスト（host/misskey.js）の仕様。ホストの口は、呼ばれたことを控えるだけの偽物（misskey.fixture.js）で、ブラウザーは使わない。
 * 宣言は、アダプターのテスト用の小さな定義（図書室。adapter/ensures.fixture.js）。お気に入りを載せた確かめは、app/favorite/plugin.test.js。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from '../core/index.js'
import { library, worldOf } from '../adapter/ensures.fixture.js'
import { install } from './misskey.js'
import { createFakeHost } from './misskey.fixture.js'

const globals = /** @type {Record<string, unknown>} */ (globalThis)
afterEach(() => { delete globals.interactiveUi })

/** 借りる・返す（排他な操作の組）を、ノートのメニューに出す設定 */
const SETTINGS = Object.freeze({ misskeyPlugin: { noteMenu: { borrow: {}, giveBack: {} } } })
const ALPHA = Object.freeze({ id: 'alpha', username: 'alpha' })

describe('Misskey プラグイン用のホスト（偽のホストの口を渡す）', () => {
  describe('基本', () => {
    test('install は、入口を globalThis.interactiveUi へ置いて、同じものを返す。入口は、protocol と register のほかに、provided を持つ', () => {
      const entry = install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      assert.equal(globals.interactiveUi, entry)
      assert.deepEqual([entry.protocol, typeof entry.register, typeof entry.provided], [1, 'function', 'object'])
    })

    test('provided は、ホストの origin・トークン・言語を、そのまま差し出す', () => {
      const { provided } = install(createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA, token: 'placeholder', language: 'en-US' }).host)

      assert.deepEqual([provided.origin, provided.token(), provided.language()], ['http://127.0.0.1:1', 'placeholder', 'en-US'])
    })

    test('アプリが start で登録すると、設定のうち、このホストのアダプター宛ての分が届いて、ホストの口が呼ばれる。アプリに組み込んだアダプターは、使われない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      install(fake.host)
      let embeddedMounts = 0

      await start(library(worldOf()), SETTINGS, { embedded: [{ name: 'embedded', available: () => true, mount: () => { embeddedMounts += 1 } }] })

      assert.deepEqual(fake.calls, [['noteMenu']])
      assert.equal(embeddedMounts, 0)
    })
  })

  describe('通常', () => {
    test('ホストが見せているノートは、メニューが組み立てられるまでは、空。組み立てられると、指されたノートと、その答えの 1 組になり、次に組み立てられると、入れ替わる', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      const { provided } = install(fake.host)
      await start(library(worldOf()), SETTINGS)
      const [first, second] = [{ note: { id: 'b1' }, state: Promise.resolve('一つ目の答え') }, { note: { id: 'b2' }, state: Promise.resolve('二つ目の答え') }]
      const before = provided.shown()

      // 図書室の定義は、ホストの答えを使わない。項目が決まるか（拒否されるか）は、ここでは問わない
      await Promise.allSettled(fake.openNoteMenu(first.note, first.state))
      const afterFirst = provided.shown()
      await Promise.allSettled(fake.openNoteMenu(second.note, second.state))

      assert.deepEqual(before, [])
      assert.deepEqual([afterFirst.length, afterFirst[0].note, afterFirst[0].state], [1, first.note, first.state])
      assert.deepEqual([provided.shown().length, provided.shown()[0].note, provided.shown()[0].state], [1, second.note, second.state])
    })
  })

  describe('特殊', () => {
    test('このホストのアダプター宛ての設定を持たないアプリは、登録だけされて、ホストの口は、どれも呼ばれない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1' })
      install(fake.host)

      await start(library(worldOf()), { webmcp: { untrusted: ['books'] } })

      assert.deepEqual(fake.calls, [])
    })
  })

  describe('異常', () => {
    test('設定に書いた名前が、定義に無いと、登録（start）が拒否される', async () => {
      install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      await assert.rejects(start(library(worldOf()), { misskeyPlugin: { page: { path: '/shelf', state: 'shelf' } } }), /設定 page\.state の shelf という状態が、定義 library にありません/)
    })
  })
})
