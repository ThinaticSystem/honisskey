/**
 * rest アダプターが、配置（session.arrange()）を OpenAPI の tags に写すことの仕様。
 * 変わるのは tags だけで、ほかの文書の中身と、経路の応答は、関係を付けない定義と同じになる。待ち受けは 127.0.0.1 だけ。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rest } from './rest.js'
import { arranged, gated, plain } from './arranged.fixture.js'

/** @type {import('./rest.js').RestAdapter[]} */
const servers = []
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())) })

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string>} 待ち受けた URL */
async function serve(definition) {
  const server = rest()
  servers.push(server)
  await server.mount(definition)
  return /** @type {string} */ (server.url())
}
/** @param {import('../core/app.js').Definition} definition */
const openApiOf = async (definition) => (await fetch(`${await serve(definition)}/openapi.json`)).json()
/** @param {{ paths: Record<string, Record<string, { tags?: string[] }>> }} document 経路ごとの tags */
const pathTags = (document) => Object.fromEntries(Object.entries(document.paths).map(([path, item]) => [path, Object.values(item)[0].tags]))
/** @param {Record<string, unknown>} document 文書から、先頭の tags と、経路の tags を除いたもの */
const withoutTags = ({ tags: _tags, paths, ...document }) => ({
  ...document,
  paths: Object.fromEntries(Object.entries(/** @type {Record<string, Record<string, Record<string, unknown>>>} */ (paths)).map(([path, item]) => [
    path,
    Object.fromEntries(Object.entries(item).map(([method, { tags: _pathTags, ...operation }]) => [method, operation])),
  ])),
})

describe('rest アダプターと配置', () => {
  describe('基本: 区画の名前が tags になる', () => {
    test('misskey（machine）: 先頭の tags は タイムライン・通知 の順で、人にだけ見せる接続の区画は無く、名前を省いた通知の区画は借りた名前が tags の名前になり、操作と状態の経路に、入っている区画の名前が付く', async () => {
      const document = await openApiOf(arranged.misskey())

      assert.deepEqual(document.tags, [{ name: 'タイムライン' }, { name: '通知' }])
      assert.deepEqual(pathTags(document), {
        '/operations/post': ['タイムライン'],
        '/operations/reload': ['タイムライン'],
        '/states/timeline': ['タイムライン'],
        '/operations/react': ['タイムライン'],
        '/operations/readNotifications': ['通知'],
        '/states/notifications': ['通知'],
      })
    })

    test('job: 先頭の tags は、ジョブの作業 が先、ためにある区画の 言語の設定 が後になる', async () => {
      const document = await openApiOf(arranged.job())

      assert.deepEqual(document.tags, [{ name: 'ジョブの作業' }, { name: '言語の設定' }])
      assert.deepEqual(pathTags(document), {
        '/operations/start': ['ジョブの作業'],
        '/states/jobs': ['ジョブの作業'],
        '/states/runningCount': ['ジョブの作業'],
        '/operations/requestCancellation': ['ジョブの作業'],
        '/operations/retry': ['ジョブの作業'],
        '/states/language': ['言語の設定'],
        '/operations/setLanguage': ['言語の設定'],
      })
    })

    test('reservation: 名前を省いたまとまりは、借りた名前（一覧の名前）が tags の名前になり、先頭の tags は 空き枠・自分の予約 の順になる', async () => {
      const document = await openApiOf(arranged.reservation())

      assert.deepEqual(document.tags, [{ name: '空き枠' }, { name: '自分の予約' }])
      assert.deepEqual(pathTags(document), {
        '/states/slots': ['空き枠'], '/states/reservations': ['自分の予約'], '/operations/reserve': ['空き枠'], '/operations/cancel': ['自分の予約'],
      })
    })
  })

  describe('通常: 変わるのは tags だけ', () => {
    for (const title of ['misskey', 'job', 'reservation']) {
      test(`${title}: tags を除いた文書は、関係を付けない定義の文書と同じになる`, async () => {
        const withRelations = await openApiOf(arranged[title]())
        const without = await openApiOf(plain[title]())

        assert.ok(Object.keys(without.paths).length > 0)
        assert.deepEqual(withoutTags(withRelations), without)
      })
    }

    test('job: 言語を切り替える操作を実行すると、次に取り直した文書の tags が、切り替えた言語の区画の名前になる', async () => {
      const url = await serve(arranged.job())

      const changed = await fetch(`${url}/operations/setLanguage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"language":"en"}' })
      const document = await (await fetch(`${url}/openapi.json`)).json()

      assert.equal(changed.status, 204)
      assert.deepEqual(document.tags, [{ name: 'Job work' }, { name: 'Language settings' }])
      assert.deepEqual(document.paths['/operations/start'].post.tags, ['Job work'])
    })

    test('前提の操作を実行すると、次に取り直した文書の先頭の tags の順が入れ替わり（待たれていた区画が、先頭から最後へ）、経路の tags は変わらない', async () => {
      const url = await serve(gated(undefined))
      const before = await (await fetch(`${url}/openapi.json`)).json()

      const prepared = await fetch(`${url}/operations/prepare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const after = await (await fetch(`${url}/openapi.json`)).json()

      assert.equal(prepared.status, 204)
      assert.deepEqual([before.tags, after.tags], [[{ name: '準備' }, { name: '作業' }], [{ name: '作業' }, { name: '準備' }]])
      assert.deepEqual(pathTags(after), pathTags(before))
      assert.deepEqual(pathTags(after)['/operations/prepare'], ['準備'])
    })

    test('reservation: 経路の応答（状態の読取と、操作の実行）は、関係を付けない定義と同じになる', async () => {
      /** @param {string} url */
      const exchange = async (url) => {
        const read = await fetch(`${url}/states/slots`)
        const refused = await fetch(`${url}/operations/reserve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"slot":"morning","quantity":1}' })
        return [read.status, await read.json(), refused.status, await refused.json()]
      }

      const withRelations = await exchange(await serve(arranged.reservation()))

      assert.equal(withRelations[0], 200)
      assert.deepEqual(withRelations, await exchange(await serve(plain.reservation())))
    })
  })

  describe('特殊', () => {
    test('関係を付けない定義（csv）の文書には、先頭にも経路にも tags が無い', async () => {
      const document = await openApiOf(plain.csv())

      assert.equal('tags' in document, false)
      assert.deepEqual(Object.values(pathTags(document)).filter((tags) => tags !== undefined), [])
      assert.ok(Object.keys(document.paths).length > 0)
    })
  })
})
