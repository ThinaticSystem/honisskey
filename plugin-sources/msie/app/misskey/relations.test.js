/**
 * misskey の関係（relations.js）から決まる配置の仕様。通信はしない。
 * relations.js の表は、仕様（STRUCTURE-SPEC-2.md の「作者の書き方」）の表そのままで、ここは、それが読めて、期待した配置になることを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { misskey } from './app.js'
import { misskeyArranged } from './relations.js'

const infra = () => ({ storage: { load: () => null, save: () => {} }, api: {} })
/** @param {'person' | 'agent' | 'machine'} kind */
const callerOf = (kind) => ({ kind, client: null, identity: null })
/** @param {import('../../core/app.js').Definition} definition 人として、接続設定を保存する。通信はしない */
const configure = async (definition) => {
  const [last] = await Array.fromAsync(definition.connect(callerOf('person')).invoke('configure', { host: 'https://example.social', token: 'placeholder' }))
  assert.deepEqual(last, { last: true, value: null })
}
/** @param {{ name: string | null }[]} zones 区画の名前から種類へ。並びは配置の順 */
const kindsOf = (zones) => zones.map((zone) => [zone.name, ['supporting', 'awaited', 'fulfilled'].filter((kind) => zone[kind]).join('+')])
/** @param {{ primary: string | null, emphasized: boolean }[]} zones 強調する主な操作 */
const emphasizedOf = (zones) => zones.filter((zone) => zone.emphasized).map((zone) => zone.primary)

describe('misskey の関係と配置', () => {
  describe('人', () => {
    test('接続設定の前: 区画は 接続・タイムライン・通知 の順で、接続は待たれていて、強調は接続設定だけになり、役目を果たし終えた区画は無い', () => {
      const zones = misskeyArranged(infra()).connect(callerOf('person')).arrange()

      assert.deepEqual(kindsOf(zones), [['接続', 'supporting+awaited'], ['タイムライン', ''], ['通知', '']])
      assert.deepEqual(emphasizedOf(zones), ['configure'])
    })

    test('接続設定の後: 区画は タイムライン・通知・接続 の順で、接続は役目を果たし終えた区画になり、強調は投稿だけになる', async () => {
      const definition = misskeyArranged(infra())
      await configure(definition)

      const zones = definition.connect(callerOf('person')).arrange()

      assert.deepEqual(kindsOf(zones), [['タイムライン', ''], ['通知', ''], ['接続', 'supporting+fulfilled']])
      assert.deepEqual(emphasizedOf(zones), ['post'])
    })

    test('保存済みの接続設定で組み立てると、はじめから、接続は役目を果たし終えた区画になる', () => {
      const stored = { storage: { load: () => ({ host: 'https://example.social', token: 'placeholder' }), save: () => {} }, api: {} }

      assert.deepEqual(kindsOf(misskeyArranged(stored).connect(callerOf('person')).arrange()).at(-1), ['接続', 'supporting+fulfilled'])
    })

    test('接続設定を実行すると、変更の通知のあとに読み直した配置で、接続が先頭から最後へ移る', async () => {
      const definition = misskeyArranged(infra())
      const session = definition.connect(callerOf('person'))
      /** @type {(string | null)[][]} */
      const seen = [session.arrange().map((zone) => zone.name)]
      session.subscribe(() => { seen.push(session.arrange().map((zone) => zone.name)) })

      await configure(definition)

      assert.deepEqual(seen, [['接続', 'タイムライン', '通知'], ['タイムライン', '通知', '接続']])
    })

    test('再読み込みはソーシャルTLに、通知を読むは通知に付き、リアクションはTLの各項目に付き、タイムラインの主な操作は投稿、接続の主な操作は接続設定になる', () => {
      const [connection, timeline, notifications] = misskeyArranged(infra()).connect(callerOf('person')).arrange()

      assert.deepEqual(timeline.items, [
        { name: 'post', attached: [] },
        { name: 'timeline', attached: [{ name: 'reload', at: 'whole' }, { name: 'react', at: 'each' }] },
      ])
      assert.equal(timeline.primary, 'post')
      assert.deepEqual(notifications.items, [{ name: 'notifications', attached: [{ name: 'readNotifications', at: 'whole' }] }])
      assert.equal(notifications.primary, null)
      assert.deepEqual(connection.items, [{ name: 'configure', attached: [] }, { name: 'clientConfiguration', attached: [] }])
      assert.equal(connection.primary, 'configure')
    })

    test('名前を省いた通知のまとまりは、付いていない中身が通知の一覧だけなので、区画の名前を、その一覧の名前から借りる', () => {
      const notifications = misskeyArranged(infra()).connect(callerOf('person')).arrange().at(-1)

      assert.deepEqual([notifications.name, notifications.nameFrom], ['通知', 'notifications'])
    })
  })

  for (const kind of /** @type {const} */ (['agent', 'machine'])) {
    describe(kind, () => {
      test('接続設定の前でも後でも、中身が人にだけ present されている接続の区画は無く、区画は タイムライン・通知 の順で、待たれている区画は無く、強調は投稿になる', async () => {
        const definition = misskeyArranged(infra())
        const before = definition.connect(callerOf(kind)).arrange()
        await configure(definition)
        const after = definition.connect(callerOf(kind)).arrange()

        assert.deepEqual(kindsOf(before), [['タイムライン', ''], ['通知', '']])
        assert.deepEqual(emphasizedOf(before), ['post'])
        assert.deepEqual(after, before)
      })
    })
  }

  test('関係を付けない組み立て（app.js の関数）は、配置を持たない', () => {
    assert.equal(misskey(infra()).connect(callerOf('person')).arrange(), null)
  })
})
