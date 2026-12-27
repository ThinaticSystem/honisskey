/**
 * rest アダプターが、先に済ませる操作（コアの describe の表現と、断るときのエラーの first）を写すことの仕様。
 * 断るときは、409 の本文に、コアのエラーをそのまま返す。OpenAPI では、その操作に、独自キー x-first（operationId の並び）で添える。
 * 先に済ませる操作を持つ操作が1つも無い文書は、変わらない。待ち受けは 127.0.0.1 だけ。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rest } from './rest.js'
import { arranged, chain, diamond, plain, unconfiguredMisskey } from './arranged.fixture.js'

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
/** @param {string} url */
const openApiOf = async (url) => (await fetch(`${url}/openapi.json`)).json()
/** @param {string} url @param {string} name 操作の名前 @param {unknown} [input] @param {Record<string, string>} [headers] */
const invoke = async (url, name, input = {}, headers = {}) => {
  const response = await fetch(`${url}/operations/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input) })
  return { status: response.status, text: await response.text() }
}
/** @param {{ paths: Record<string, Record<string, Record<string, unknown>>> }} document 経路ごとの x-first（無い経路は入らない） */
const firstByPath = (document) => Object.fromEntries(Object.entries(document.paths)
  .flatMap(([path, item]) => Object.values(item).filter((operation) => 'x-first' in operation).map((operation) => [path, operation['x-first']])))

const UNAVAILABLE = { code: 'unavailable', message: 'いまはこの操作を実行できません' }
const NAMES = { type: 'array', items: { type: 'string' } }

describe('rest アダプターと、先に済ませる操作', () => {
  describe('基本', () => {
    test('csv: 取り込みの前に export を呼ぶと、409 の本文に、コアのエラーがそのまま返り、先に済ませる操作として import が入っている', async () => {
      const url = await serve(plain.csv())

      const refused = await invoke(url, 'export')

      assert.deepEqual([refused.status, JSON.parse(refused.text)], [409, { error: { ...UNAVAILABLE, first: ['import'] } }])
    })

    test('csv の OpenAPI: export の操作に、独自キー x-first で import（operationId）が添えられ、説明文は変わらず、import には添えられない', async () => {
      const document = await openApiOf(await serve(plain.csv()))
      const exported = document.paths['/operations/export'].post

      assert.deepEqual(firstByPath(document), { '/operations/export': ['import'] })
      assert.deepEqual([exported.operationId, exported.summary, exported.description], ['export', 'CSVを出力', '検証済みの変換結果をCSV本文として出力する'])
      assert.equal(document.paths['/operations/import'].post.operationId, 'import')
    })
  })

  describe('通常', () => {
    test('先に済ませる操作を持つ操作がある文書では、失敗の形（Failure）が、名前の並びの first を持てる', async () => {
      const document = await openApiOf(await serve(plain.csv()))

      assert.deepEqual(document.components.schemas.Failure.properties.first, NAMES)
      assert.deepEqual(document.components.schemas.Failure.required, ['code', 'message'])
    })

    test('Accept が NDJSON でも、409 で、最初の行のエラーに、先に済ませる操作が入っている', async () => {
      const refused = await invoke(await serve(plain.csv()), 'export', {}, { accept: 'application/x-ndjson' })

      assert.deepEqual([refused.status, refused.text.trim().split('\n').map((line) => JSON.parse(line))], [409, [{ last: true, error: { ...UNAVAILABLE, first: ['import'] } }]])
    })

    test('連なりとひし形: x-first は、1段前の操作だけで、2つあれば宣言の順に並び、断るときの本文の first と同じになる', async () => {
      const chained = await serve(chain(undefined))
      const diamondShaped = await serve(diamond(undefined))

      assert.deepEqual(firstByPath(await openApiOf(chained)), { '/operations/publish': ['review'], '/operations/review': ['draft'] })
      assert.deepEqual(firstByPath(await openApiOf(diamondShaped)), { '/operations/report': ['loadA', 'loadB'], '/operations/loadA': ['connect'], '/operations/loadB': ['connect'] })
      assert.deepEqual(JSON.parse((await invoke(diamondShaped, 'report')).text), { error: { ...UNAVAILABLE, first: ['loadA', 'loadB'] } })
    })

    test('取り込んだ後は、export が実行でき、OpenAPI の x-first は、状態に依らず同じままになる', async () => {
      const url = await serve(plain.csv())

      await invoke(url, 'import', { csv: 'id,name,quantity,price\n1,apple,2,1.50\n' })

      assert.equal((await invoke(url, 'export')).status, 200)
      assert.deepEqual(firstByPath(await openApiOf(url)), { '/operations/export': ['import'] })
    })
  })

  describe('特殊（先に済ませる操作の無い操作の出力は、変わらない）', () => {
    test('misskey（machine、接続設定の前）: configure が見えないので、post を断る本文に first は無く、OpenAPI にも、x-first と Failure の first が無い', async () => {
      const url = await serve(unconfiguredMisskey())

      const refused = await invoke(url, 'post', { text: 'x' })
      const document = await openApiOf(url)

      assert.deepEqual([refused.status, JSON.parse(refused.text)], [409, { error: UNAVAILABLE }])
      assert.deepEqual(firstByPath(document), {})
      assert.deepEqual(Object.keys(document.components.schemas.Failure.properties), ['code', 'message', 'issues'])
      assert.equal(JSON.stringify(document).includes('configure'), false)
    })

    test('job と reservation（関係の有無に依らず）の OpenAPI には、x-first も、Failure の first も無い', async () => {
      for (const definition of [plain.job(), plain.reservation(), arranged.job(), arranged.reservation()]) {
        const document = await openApiOf(await serve(definition))

        assert.ok(Object.keys(document.paths).length >= 4)
        assert.deepEqual(firstByPath(document), {})
        assert.deepEqual(Object.keys(document.components.schemas.Failure.properties), ['code', 'message', 'issues'])
      }
    })
  })
})
