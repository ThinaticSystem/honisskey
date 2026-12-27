/**
 * rest アダプターが、結果が一覧の項目である操作（コアの describe の表現の itemOf）を、OpenAPI に写すことの仕様。
 * その操作に、独自キー x-item-of（状態の名前。入力の x-ref と同じ名前を指す）で添える。標準の links は使わない。
 * 応答と、結果が一覧の項目でない操作の文書は、変わらない。待ち受けは 127.0.0.1 だけ。
 * 試し書き: reservation と job は、結果が、もの（予約、ジョブ）である操作に書き直したので、x-item-of は付かず、結果のスキーマが、components のものを指す。
 * x-item-of を付ける形は、ledger で確かめる。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rest } from './rest.js'
import { ledger, plain } from './arranged.fixture.js'

/** @type {import('./rest.js').RestAdapter[]} */
const servers = []
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())) })

/** @param {import('../core/app.js').Definition} definition @param {(request: unknown) => string | null} [identify] @returns {Promise<string>} 待ち受けた URL */
async function serve(definition, identify = () => null) {
  const server = rest({ identify })
  servers.push(server)
  await server.mount(definition)
  return /** @type {string} */ (server.url())
}
/** @param {string} url */
const openApiOf = async (url) => (await fetch(`${url}/openapi.json`)).json()
/** @param {{ paths: Record<string, Record<string, Record<string, unknown>>> }} document 経路ごとの x-item-of（無い経路は入らない） */
const itemOfByPath = (document) => Object.fromEntries(Object.entries(document.paths)
  .flatMap(([path, item]) => Object.values(item).filter((operation) => 'x-item-of' in operation).map((operation) => [path, operation['x-item-of']])))

describe('rest アダプターと、結果が一覧の項目である操作', () => {
  describe('基本', () => {
    test('reservation の OpenAPI: reserve と cancel の結果は、components の reservation（もの）を指し、cancel の入力の x-entity-ref と同じ名前で、x-item-of は付かない', async () => {
      const document = await openApiOf(await serve(plain.reservation()))
      const cancel = document.paths['/operations/cancel'].post

      assert.deepEqual(itemOfByPath(document), {})
      assert.deepEqual(cancel.responses[200].content['application/json'].schema, { $ref: '#/components/schemas/reservation' })
      assert.equal(cancel.requestBody.content['application/json'].schema.properties.reservation['x-entity-ref'], 'reservation')
      // 試し書き（第4版）: 書いた条件（仮予約中）と、derived が、要求した呼び出し元に返した条件。身元を付けずに取った文書では、どれにも合わない（{ not: {} }）
      assert.deepEqual(cancel.requestBody.content['application/json'].schema.properties.reservation['x-entity-condition'], {
        allOf: [{ type: 'object', properties: { status: { type: 'string', const: 'held' } }, required: ['status'] }, { not: {} }],
      })
      assert.deepEqual(Object.keys(document.paths['/operations/reserve'].post), ['operationId', 'summary', 'requestBody', 'responses'])
      assert.deepEqual(Object.keys(document.components.schemas).filter((name) => !['Failure', 'Error'].includes(name)), ['slot', 'reservation'])
    })
  })

  describe('通常', () => {
    test('job の OpenAPI: start と retry の結果は、components の job（もの）を指し、x-item-of は付かない', async () => {
      const document = await openApiOf(await serve(plain.job()))

      assert.deepEqual(itemOfByPath(document), {})
      for (const name of ['start', 'retry']) {
        assert.deepEqual(document.paths[`/operations/${name}`].post.responses[200].content['application/json'].schema, { $ref: '#/components/schemas/job' }, name)
      }
    })

    test('標準の links は使わず、応答（結果の値）は変わらない', async () => {
      const url = await serve(plain.reservation(), () => 'alpha')

      const response = await fetch(`${url}/operations/reserve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slot: 'morning', quantity: 1 }) })

      assert.deepEqual([response.status, await response.json()], [200, { id: 'hold-1', slot: 'morning', quantity: 1, status: 'held' }])
      assert.equal(JSON.stringify(await openApiOf(url)).includes('"links"'), false)
    })
  })

  describe('特殊', () => {
    test('一覧が見えない呼び出し元（machine に present していない一覧）の OpenAPI には、x-item-of が出ない', async () => {
      const hidden = await openApiOf(await serve(ledger({ listTo: ['person'] })))
      const shown = await openApiOf(await serve(ledger({})))

      assert.deepEqual(itemOfByPath(hidden), {})
      assert.deepEqual(itemOfByPath(shown), { '/operations/add': 'entries', '/operations/remove': 'entries', '/operations/pick': 'entries' })
      assert.deepEqual(Object.keys(hidden.paths), ['/operations/add', '/operations/remove', '/operations/pick'], '操作そのものは、出ている')
    })

    test('結果が一覧の項目である操作の無い題（misskey、csv）の OpenAPI には、x-item-of が出ない', async () => {
      for (const definition of [plain.misskey(), plain.csv()]) {
        assert.equal(JSON.stringify(await openApiOf(await serve(definition))).includes('x-item-of'), false)
      }
    })
  })
})
