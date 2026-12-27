import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { networkInterfaces } from 'node:os'
import { z } from 'zod'
import { app, derived, narrowingsOf, operation, present, shapeOf, state } from '../core/index.js'
import { rest } from './rest.js'
import { VALID_CSV, assembleJob, instantJob, probe, settle } from './probe.fixture.js'
import * as zodSchemas from '../app/job/schema.zod.js'
import * as valibotSchemas from '../app/job/schema.valibot.js'
import * as arktypeSchemas from '../app/job/schema.arktype.js'
import { csv } from '../app/csv/app.js'

const LIBRARIES = [['zod', zodSchemas], ['valibot', valibotSchemas], ['arktype', arktypeSchemas]]
// テスト用の作り物の値。実在の鍵には対応しない
const SECRET = 'dummy-key-for-test'

/** 固定の対応表（トークン → 身元）で身元を決める。自己申告の値は信じない */
const identities = { 'token-alpha': 'alpha', 'token-beta': 'beta' }
const identify = (request) => {
  const match = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')
  return match !== null && Object.hasOwn(identities, match[1]) ? identities[match[1]] : null
}
const as = (token) => ({ authorization: `Bearer ${token}` })

const servers = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((adapter) => adapter.close()))
})

/** 定義を rest アダプターへ mount し、待ち受けた URL を返す。サーバーはテストのあとで必ず止める */
const serve = async (definition, options = {}) => {
  const adapter = rest({ port: 0, ...options })
  servers.push(adapter)
  await adapter.mount(definition)
  return adapter.url()
}

const read = async (response) => {
  const text = await response.text()
  return { status: response.status, type: response.headers.get('content-type'), body: text === '' ? undefined : JSON.parse(text) }
}
const get = async (url, path, headers = {}) => read(await fetch(`${url}${path}`, { headers }))
const post = async (url, path, input, headers = {}) => read(await fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(input),
}))
const documentOf = async (url) => (await get(url, '/openapi.json')).body

/** 条件が真になるまで、保留中の非同期処理を進める。ならなければ、テストの手順の誤りとして例外にする */
const until = async (condition) => {
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    if (await condition()) return
    await settle()
  }
  throw new Error('待っていた状態になりませんでした')
}

const matchesType = (type, value) => {
  if (Array.isArray(type)) return type.some((candidate) => matchesType(candidate, value))
  if (type === 'null') return value === null
  if (type === 'array') return Array.isArray(value)
  if (type === 'integer') return Number.isInteger(value)
  if (type === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value)
  return typeof value === type
}

/**
 * 応答の実物が、文書に置かれた JSON Schema に合うかを確かめる小さな検査。3つのライブラリが job と csv と probe で出す語彙だけを扱う。
 * @returns {string[]} 合わなかった箇所。空なら適合
 */
const violations = (schema, value, document, path = '$') => {
  if (schema.$ref !== undefined) return violations(schema.$ref.split('/').slice(1).reduce((node, key) => node[key], document), value, document, path)
  const alternatives = schema.anyOf ?? schema.oneOf
  if (alternatives !== undefined) {
    return alternatives.some((candidate) => violations(candidate, value, document, path).length === 0) ? [] : [`${path}: どの候補にも合わない`]
  }
  if (schema.type !== undefined && !matchesType(schema.type, value)) return [`${path}: ${JSON.stringify(schema.type)} ではない`]
  const found = []
  if (schema.enum !== undefined && !schema.enum.includes(value)) found.push(`${path}: enum に無い`)
  if (Object.hasOwn(schema, 'const') && schema.const !== value) found.push(`${path}: const と違う`)
  if (typeof value === 'string') {
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) found.push(`${path}: pattern に合わない`)
    if (schema.minLength !== undefined && value.length < schema.minLength) found.push(`${path}: 短い`)
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) found.push(`${path}: 小さい`)
    if (schema.maximum !== undefined && value > schema.maximum) found.push(`${path}: 大きい`)
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    value.forEach((item, index) => found.push(...violations(schema.items, item, document, `${path}[${index}]`)))
  }
  if (matchesType('object', value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) found.push(`${path}.${key}: 必須の項目が無い`)
    }
    for (const [key, item] of Object.entries(value)) {
      const property = schema.properties?.[key]
      if (property !== undefined) found.push(...violations(property, item, document, `${path}.${key}`))
      else if (schema.additionalProperties === false) found.push(`${path}.${key}: 宣言していない項目`)
    }
  }
  return found
}

/** OpenAPI の文書から、ある応答の schema を取り出す */
const responseSchema = (document, path, method, status) => document.paths[path][method].responses[status].content['application/json'].schema
const requestSchema = (document, path) => document.paths[path].post.requestBody.content['application/json'].schema

describe('rest アダプター', () => {
  describe('基本', () => {
    test('mount すると、127.0.0.1 の、割り当てられたポートで待ち受ける', async () => {
      const url = await serve(probe())

      assert.match(url, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/)
      assert.equal((await get(url, '/openapi.json')).status, 200)
    })

    test('この機械のループバック以外のアドレスへ繋ぐと、待ち受けていないので失敗する', async (t) => {
      const external = Object.values(networkInterfaces()).flat().find((address) => address.family === 'IPv4' && !address.internal)
      if (external === undefined) {
        t.skip('ループバック以外の IPv4 アドレスが無い')
        return
      }
      const { port } = new URL(await serve(probe()))

      await assert.rejects(fetch(`http://${external.address}:${port}/openapi.json`))
    })

    test('POST /operations/{name} に JSON の本文を送ると、それを入力にして実行し、最後の要素の値を返す', async () => {
      const url = await serve(probe())

      const response = await post(url, '/operations/echoProbe', { sample: 'hello', mode: 'loud' })

      assert.equal(response.status, 200)
      assert.match(response.type, /^application\/json/)
      assert.deepEqual(response.body, { id: 'echo-1', sample: 'HELLO', mode: 'loud', memo: null })
    })

    test('GET /states/{name} を読むと、状態の値を JSON で返し、選択肢の値は表示名に置き換えない', async () => {
      const url = await serve(probe())
      await post(url, '/operations/echoProbe', { sample: 'a', mode: 'loud', memo: 'm' })

      const response = await get(url, '/states/echoes')

      assert.equal(response.status, 200)
      assert.match(response.type, /^application\/json/)
      assert.deepEqual(response.body, [{ id: 'echo-1', sample: 'A', mode: 'loud', memo: 'm' }])
    })

    test('値の無い状態を読むと、null を返す', async () => {
      const url = await serve(probe())

      assert.deepEqual(await get(url, '/states/latestEcho'), { status: 200, type: 'application/json; charset=utf-8', body: null })
    })

    test('結果の値が無い操作を実行すると、本文なしの 204 を返す', async () => {
      const url = await serve(probe())
      await post(url, '/operations/echoProbe', { sample: 'a' })

      const response = await post(url, '/operations/forget', { echo: 'echo-1' })

      assert.equal(response.status, 204)
      assert.equal(response.body, undefined)
      assert.deepEqual((await get(url, '/states/echoes')).body, [])
    })

    test('入力の無い操作は、空の本文で実行できる', async () => {
      const url = await serve(probe())

      const response = await read(await fetch(`${url}/operations/countUp`, { method: 'POST', headers: { 'content-type': 'application/json' } }))

      assert.deepEqual([response.status, response.body], [200, 3])
    })

    test('Accept: application/x-ndjson を付けると、途中の要素も含めて、出るたびに1行ずつ返す', async () => {
      const manual = assembleJob(zodSchemas)
      const url = await serve(manual.definition)

      const response = await fetch(`${url}/operations/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
        body: JSON.stringify({ count: 2 }),
      })
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      const first = await reader.read()
      manual.advance('job-1')
      await until(() => manual.isWaiting('job-1'))
      manual.advance('job-1')
      let remaining = ''
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) remaining += chunk.value

      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), /^application\/x-ndjson/)
      assert.deepEqual(JSON.parse(first.value), { last: false, value: { id: 'job-1', completed: 0, count: 2, status: 'running' } })
      assert.deepEqual(remaining.trim().split('\n').map((line) => JSON.parse(line)), [
        { last: false, value: { id: 'job-1', completed: 1, count: 2, status: 'running' } },
        { last: true, value: { id: 'job-1', completed: 2, count: 2, status: 'completed' } },
      ])
    })

    test('Accept を付けなければ、最後の要素だけを返す', async () => {
      const manual = assembleJob(zodSchemas)
      const url = await serve(manual.definition)

      const pending = post(url, '/operations/start', { count: 1 })
      await until(() => manual.isWaiting('job-1'))
      manual.advance('job-1')

      assert.deepEqual(await pending, { status: 200, type: 'application/json; charset=utf-8', body: { id: 'job-1', completed: 1, count: 1, status: 'completed' } })
    })
  })

  describe('OpenAPI', () => {
    test('GET /openapi.json を読むと、machine に present された操作と状態から作った OpenAPI 3.1 を返す', async () => {
      const url = await serve(probe())

      const { status, body } = await get(url, '/openapi.json')

      assert.equal(status, 200)
      assert.equal(body.openapi, '3.1.0')
      assert.equal(body.info.title, 'probe')
      assert.deepEqual(Object.keys(body.paths), [
        '/operations/echoProbe', '/states/echoes', '/states/ownEchoes', '/states/latestEcho', '/operations/forget', '/operations/countUp',
        '/operations/whoAmI', '/operations/sign', '/operations/seal', '/states/vault', '/operations/refuse',
      ])
      assert.deepEqual([body.paths['/operations/echoProbe'].post.summary, body.paths['/operations/echoProbe'].post.description], ['試験を送る', '試験文字を返す'])
      assert.deepEqual([body.paths['/states/echoes'].get.summary, body.paths['/states/echoes'].get.description], ['試験の記録', undefined])
      assert.deepEqual(Object.keys(body.paths['/operations/echoProbe'].post.responses), ['200', '400', '401', '403', '404', '409', '422'])
      assert.deepEqual(Object.keys(body.paths['/states/echoes'].get.responses), ['200', '404'])
    })

    test('入力の JSON Schema は、独自キー（x-ref、x-order、x-labels）を残したまま requestBody に置かれる', async () => {
      const url = await serve(probe())

      const document = await documentOf(url)

      assert.deepEqual(requestSchema(document, '/operations/forget'), {
        type: 'object',
        properties: { echo: { type: 'string', minLength: 1, title: '記録', 'x-entity-ref': 'ownEcho', description: '試験文字が keep でない', 'x-entity-check': ['試験文字が keep でない'] } },
        required: ['echo'],
        'x-order': ['echo'],
      })
      assert.deepEqual(requestSchema(document, '/operations/echoProbe').properties.mode, {
        type: 'string', enum: ['plain', 'loud'], title: '返し方', 'x-labels': { plain: 'そのまま', loud: '大きく' },
      })
    })

    test('状態と結果の JSON Schema も、独自キー（x-key）を残したまま応答の schema に置かれ、どこにも $schema は残らない', async () => {
      const url = await serve(probe())

      const document = await documentOf(url)

      assert.deepEqual(responseSchema(document, '/states/echoes', 'get', '200').items.properties.id, { type: 'string', minLength: 1, title: 'ID', 'x-key': true })
      assert.deepEqual(responseSchema(document, '/operations/echoProbe', 'post', '200')['x-order'], ['id', 'sample', 'mode', 'memo'])
      assert.equal(JSON.stringify(document).includes('$schema'), false)
    })

    test('省ける入力は required から外れ、入力の無い操作は requestBody を持たず、結果の値が無い操作の成功は 204 になる', async () => {
      const url = await serve(probe())

      const document = await documentOf(url)

      assert.deepEqual(requestSchema(document, '/operations/echoProbe').required, ['sample'])
      assert.equal(Object.hasOwn(document.paths['/operations/countUp'].post, 'requestBody'), false)
      assert.deepEqual(Object.keys(document.paths['/operations/forget'].post.responses), ['204', '400', '401', '403', '404', '409', '422'])
    })

    test('途中の要素のある操作の 200 は、最後の値の schema と、ndjson の1行の schema の両方を持つ', async () => {
      const url = await serve(probe())

      const { content } = (await documentOf(url)).paths['/operations/countUp'].post.responses['200']

      assert.deepEqual(Object.keys(content), ['application/json', 'application/x-ndjson'])
      assert.deepEqual(content['application/x-ndjson'].schema.anyOf.map((line) => Object.keys(line.properties)), [['last', 'value'], ['last', 'error']])
      assert.deepEqual(content['application/x-ndjson'].schema.anyOf[0].properties.value, content['application/json'].schema)
    })

    test('person にだけ present した操作は、文書にも経路にも現れない', async () => {
      const url = await serve(probe())

      assert.equal(JSON.stringify(await documentOf(url)).includes('whisper'), false)
      assert.equal((await post(url, '/operations/whisper', {})).status, 404)
    })

    test('言語を切り替える操作のあとで文書を取り直すと、summary・description・title・x-labels が新しい言語になる', async () => {
      const url = await serve(instantJob(zodSchemas))
      const facts = (document) => ({
        summary: document.paths['/operations/start'].post.summary,
        description: document.paths['/operations/start'].post.description,
        inputTitle: requestSchema(document, '/operations/start').properties.count.title,
        stateSummary: document.paths['/states/jobs'].get.summary,
        // ジョブは、もの。形は、components に1回だけ置かれ、状態の要素は、そこを指す
        labels: document.components.schemas.job.properties.status['x-labels'],
      })

      const before = facts(await documentOf(url))
      const switched = await post(url, '/operations/setLanguage', { language: 'en' })
      const after = facts(await documentOf(url))

      assert.equal(switched.status, 204)
      assert.deepEqual(before, {
        summary: '開始', description: '模擬ジョブを開始する', inputTitle: '件数', stateSummary: 'ジョブ一覧',
        labels: { running: '実行中', cancelling: '中断中', completed: '完了', failed: '失敗', cancelled: '中断済み' },
      })
      assert.deepEqual(after, {
        summary: 'Start', description: 'Start a simulated job', inputTitle: 'Count', stateSummary: 'Jobs',
        labels: { running: 'Running', cancelling: 'Cancelling', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' },
      })
    })

    test('writeOnly の項目は、入力の schema にあって入力として受け取られ、結果にも状態の値にも出ない', async () => {
      const url = await serve(probe())

      const document = await documentOf(url)
      const sealed = await post(url, '/operations/seal', { key: SECRET })
      const vault = await get(url, '/states/vault')

      assert.deepEqual(requestSchema(document, '/operations/seal').properties.key, { type: 'string', minLength: 1, title: '合い言葉', writeOnly: true, format: 'password' })
      // 鍵が入力として届いたことは、その長さで分かる
      assert.deepEqual(sealed, { status: 200, type: 'application/json; charset=utf-8', body: { length: SECRET.length } })
      assert.deepEqual(vault.body, { owner: 'probe' })
    })

    test('出力側の schema（操作の応答と状態）には writeOnly の項目が無く、実際の応答の項目と同じになる', async () => {
      const url = await serve(probe())

      const document = await documentOf(url)
      const sealedSchema = responseSchema(document, '/operations/seal', 'post', '200')
      const vaultSchema = responseSchema(document, '/states/vault', 'get', '200')
      const sealed = await post(url, '/operations/seal', { key: SECRET })
      const vault = await get(url, '/states/vault')

      assert.deepEqual([Object.keys(sealedSchema.properties), sealedSchema.required], [['length'], ['length']])
      assert.deepEqual([Object.keys(vaultSchema.properties), vaultSchema.required], [['owner'], ['owner']])
      assert.deepEqual(Object.keys(sealed.body), Object.keys(sealedSchema.properties))
      assert.deepEqual(Object.keys(vault.body), Object.keys(vaultSchema.properties))
      assert.deepEqual(violations(sealedSchema, sealed.body, document), [])
      assert.deepEqual(violations(vaultSchema, vault.body, document), [])
      // 入力側は変わらない
      assert.deepEqual(requestSchema(document, '/operations/seal').required, ['key'])
    })

    describe('応答の実物は、文書の schema に合う', () => {
      // 題材ごとの、定義の組み立てと、順に実行する操作（名前と入力）
      const subjects = [
        ['probe', () => probe(), [
          ['echoProbe', { sample: 'a' }], ['echoProbe', { sample: 'b', mode: 'loud', memo: 'm' }], ['forget', { echo: 'echo-1' }],
          ['countUp', undefined], ['whoAmI', undefined], ['sign', undefined], ['seal', { key: SECRET }],
        ]],
        ['csv', () => csv(undefined), [
          ['import', { csv: 'id,name,quantity,price\nA1,a,x,1.00\n' }], ['import', { csv: VALID_CSV }], ['export', undefined],
        ]],
        ...LIBRARIES.map(([library, schemas]) => [`job（${library}）`, () => instantJob(schemas), [
          ['start', { count: 2 }], ['setLanguage', { language: 'en' }], ['start', { count: 1 }],
        ]]),
      ]
      for (const [name, assemble, steps] of subjects) {
        test(`${name} の状態と操作を順に呼ぶと、どの応答も、その時点の文書の schema に合う`, async () => {
          const url = await serve(assemble(), { identify })
          const checkStates = async () => {
            const document = await documentOf(url)
            for (const path of Object.keys(document.paths).filter((candidate) => candidate.startsWith('/states/'))) {
              const response = await get(url, path, as('token-alpha'))
              assert.equal(response.status, 200, path)
              assert.deepEqual(violations(responseSchema(document, path, 'get', '200'), response.body, document), [], path)
            }
          }

          await checkStates()
          for (const [operationName, input] of steps) {
            const path = `/operations/${operationName}`
            const document = await documentOf(url)
            if (input !== undefined) assert.deepEqual(violations(requestSchema(document, path), input, document), [], `${path} の入力`)
            const response = await post(url, path, input ?? {}, as('token-alpha'))
            const success = Object.keys(document.paths[path].post.responses)[0]
            assert.equal(String(response.status), success, `${path}: ${JSON.stringify(response.body)}`)
            if (success === '200') assert.deepEqual(violations(responseSchema(document, path, 'post', '200'), response.body, document), [], path)
            await checkStates()
          }
        })
      }

      test('job の途中の要素を含む ndjson の各行は、1行の schema に合う', async () => {
        const manual = assembleJob(zodSchemas)
        const url = await serve(manual.definition)
        const document = await documentOf(url)
        const lineSchema = document.paths['/operations/start'].post.responses['200'].content['application/x-ndjson'].schema

        const pending = fetch(`${url}/operations/start`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
          body: JSON.stringify({ count: 2 }),
        }).then((response) => response.text())
        await until(() => manual.isWaiting('job-1'))
        manual.advance('job-1')
        await until(() => manual.isWaiting('job-1'))
        manual.fail('job-1')
        const lines = (await pending).trim().split('\n').map((line) => JSON.parse(line))

        assert.deepEqual(lines.map((line) => line.value.status), ['running', 'running', 'failed'])
        for (const line of lines) assert.deepEqual(violations(lineSchema, line, document), [])
      })

      test('失敗の応答は、どの種類も Error の schema に合う', async () => {
        const url = await serve(probe(), { identify })
        const document = await documentOf(url)
        const responses = [
          await post(url, '/operations/echoProbe', { sample: 1 }),
          await post(url, '/operations/nothing', {}),
          await post(url, '/operations/forget', { echo: 'echo-9' }),
          await post(url, '/operations/sign', {}),
          await post(url, '/operations/refuse', {}),
        ]

        // 第6版: 身元の無い sign は、409（unavailable）から、401（not_permitted）になった
        assert.deepEqual(responses.map((response) => response.status), [400, 404, 409, 401, 422])
        for (const response of responses) {
          assert.deepEqual(violations(responseSchema(document, '/operations/echoProbe', 'post', String(response.status)), response.body, document), [])
        }
      })

      test('この検査に schema に合わない値を渡すと、合わなかった箇所を返す', () => {
        const schema = { type: 'object', properties: { id: { type: 'string', minLength: 1 }, n: { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] } }, required: ['id'], additionalProperties: false }

        assert.deepEqual(violations(schema, { id: 'a', n: null }, {}), [])
        assert.equal(violations(schema, { id: '', n: 1 }, {}).length, 1)
        assert.equal(violations(schema, { n: 1 }, {}).length, 1)
        assert.equal(violations(schema, { id: 'a', n: -1 }, {}).length, 1)
        assert.equal(violations(schema, { id: 'a', extra: 1 }, {}).length, 1)
        assert.equal(violations({ type: 'array', items: { type: ['string', 'null'] } }, ['a', null, 1], {}).length, 1)
        assert.equal(violations({ type: 'string', enum: ['a'] }, 'b', {}).length, 1)
      })
    })
  })

  describe('状態コード', () => {
    test('コアの拒否と失敗は、種類ごとの状態コードと { error } の本文になる', async () => {
      const url = await serve(probe(), { identify })
      await post(url, '/operations/echoProbe', { sample: 'keep' }, as('token-alpha'))

      const invalid = await post(url, '/operations/echoProbe', { sample: 1 })
      const undeclared = await post(url, '/operations/echoProbe', { sample: 'a', extra: 1 })
      const unresolved = await post(url, '/operations/forget', { echo: 'echo-9' }, as('token-alpha'))
      const unavailable = await post(url, '/operations/forget', { echo: 'echo-1' }, as('token-alpha'))
      const failed = await post(url, '/operations/refuse', {})

      assert.equal(invalid.status, 400)
      assert.equal(invalid.body.error.code, 'invalid_input')
      assert.deepEqual(invalid.body.error.issues.map((issue) => issue.path), [['sample']])
      assert.deepEqual([undeclared.status, undeclared.body.error.issues], [400, [{ path: ['extra'], message: '宣言されていない項目です' }]])
      assert.deepEqual([unresolved.status, unresolved.body], [409, { error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } }])
      assert.deepEqual([unavailable.status, unavailable.body], [409, {
        error: {
          code: 'unavailable',
          message: '指したものは、条件「試験文字が keep でない」に合いません',
          issues: [{ path: ['echo'], message: '条件「試験文字が keep でない」に合いません', check: '試験文字が keep でない' }],
        },
      }])
      assert.deepEqual([failed.status, failed.body], [422, { error: { code: 'failed', message: '在庫が足りません' } }])
      assert.deepEqual((await get(url, '/states/echoes')).body.map((echo) => echo.id), ['echo-1'])
    })

    test('ndjson でも、実行前の拒否は種類ごとの状態コードになり、その要素の1行だけを返す', async () => {
      const url = await serve(csv(undefined))

      const response = await fetch(`${url}/operations/export`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' }, body: '{}' })
      const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line))

      assert.equal(response.status, 409)
      assert.equal(lines.length, 1)
      assert.deepEqual([lines[0].last, lines[0].error.code], [true, 'unavailable'])
    })

    test('未知のパス・未知の名前・person にだけ present した操作・合わないメソッドは、同じ 404 の応答になる', async () => {
      const url = await serve(probe())

      const responses = [
        await get(url, '/nothing'),
        await get(url, '/'),
        await get(url, '/states/nothing'),
        await post(url, '/operations/nothing', {}),
        await post(url, '/operations/whisper', {}),
        await get(url, '/operations/countUp'),
        await post(url, '/states/echoes', {}),
        await get(url, '/states/echoes/extra'),
        await post(url, '/openapi.json', {}),
        await read(await fetch(`${url}/states/echoes`, { method: 'DELETE' })),
      ]

      assert.deepEqual(responses.map((response) => response.status), responses.map(() => 404))
      for (const response of responses) assert.deepEqual(response.body, { error: { code: 'not_presented', message: '見つかりません' } })
    })
  })

  describe('身元', () => {
    test('操作に渡る呼び出し元は、種類が machine、身元が、要求ごとに identify が返した値になる', async () => {
      const url = await serve(probe(), { identify })

      assert.deepEqual((await post(url, '/operations/whoAmI', {}, as('token-beta'))).body, { kind: 'machine', identity: 'beta' })
      assert.deepEqual((await post(url, '/operations/whoAmI', {})).body, { kind: 'machine', identity: null })
    })

    test('身元で絞った一覧は、その身元の要求にだけ見え、他人の項目を指す操作は 409（unresolved_reference）になって、項目は残る', async () => {
      const url = await serve(probe(), { identify })
      await post(url, '/operations/echoProbe', { sample: 'mine' }, as('token-alpha'))

      const forgotten = await post(url, '/operations/forget', { echo: 'echo-1' }, as('token-beta'))

      assert.deepEqual([forgotten.status, forgotten.body.error.code], [409, 'unresolved_reference'])
      assert.deepEqual((await get(url, '/states/ownEchoes', as('token-alpha'))).body.map((echo) => echo.id), ['echo-1'])
      assert.deepEqual((await get(url, '/states/ownEchoes', as('token-beta'))).body, [])
      assert.equal(JSON.stringify((await get(url, '/states/echoes', as('token-beta'))).body).includes('alpha'), false)
    })

    test('身元の無い要求と、対応表に無いトークンや自己申告のヘッダーだけの要求は、身元を求める操作を実行できない', async () => {
      const url = await serve(probe(), { identify })

      const responses = [
        await post(url, '/operations/sign', {}),
        await post(url, '/operations/sign', {}, as('token-unknown')),
        await post(url, '/operations/sign', {}, { 'x-client-id': 'alpha', 'x-identity': 'alpha' }),
      ]

      // 第6版: 呼び出し元のせいの断り。利用者IDが無いので 401（前は 409 unavailable）
      assert.deepEqual(responses.map((response) => [response.status, response.body.error.code]), [[401, 'not_permitted'], [401, 'not_permitted'], [401, 'not_permitted']])
      assert.deepEqual((await post(url, '/operations/sign', {}, as('token-alpha'))).body, 'alpha')
    })

    test('identify を渡さなければ、どの要求も身元なしになる', async () => {
      const url = await serve(probe())

      assert.equal((await post(url, '/operations/sign', {}, as('token-alpha'))).status, 401)
    })
  })

  describe('本文の制限', () => {
    test('アプリの上限を超える入力は、実行前に 400 で拒否され、取り込み済みの状態は変わらない', async () => {
      const url = await serve(csv(undefined))
      await post(url, '/operations/import', { csv: VALID_CSV })
      const before = (await get(url, '/states/rows')).body

      const response = await post(url, '/operations/import', { csv: 'x'.repeat(1_000_001) })

      assert.deepEqual([response.status, response.body.error.code], [400, 'invalid_input'])
      assert.deepEqual(response.body.error.issues.map((issue) => issue.path), [['csv']])
      assert.deepEqual((await get(url, '/states/rows')).body, before)
      assert.equal((await post(url, '/operations/export', {})).status, 200)
    })

    test('本文が maxBodyBytes を超える要求は、読み切らずに 413 で拒否し、そのあとも応答し続ける', async () => {
      const url = await serve(csv(undefined), { maxBodyBytes: 1_000 })

      const declared = await post(url, '/operations/import', { csv: 'x'.repeat(2_000) })
      const chunked = await read(await fetch(`${url}/operations/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`{"csv":"${'x'.repeat(2_000)}"}`))
            controller.close()
          },
        }),
        duplex: 'half',
      }))

      assert.deepEqual([declared.status, declared.body], [413, { error: { code: 'invalid_input', message: '本文は 1000 バイト以下にしてください' } }])
      assert.deepEqual([chunked.status, chunked.body.error.code], [413, 'invalid_input'])
      assert.deepEqual((await get(url, '/states/rows')).body, [])
      assert.equal((await post(url, '/operations/import', { csv: VALID_CSV })).status, 200)
    })

    test('JSON でない Content-Type の POST は 415、JSON として読めない本文と object でない本文は 400 で拒否し、実行しない', async () => {
      const url = await serve(probe())
      const send = async (headers, body) => read(await fetch(`${url}/operations/echoProbe`, { method: 'POST', headers, body }))

      const plain = await send({ 'content-type': 'text/plain' }, JSON.stringify({ sample: 'a' }))
      const none = await send({}, undefined)
      const broken = await send({ 'content-type': 'application/json' }, '{"sample":')
      const array = await send({ 'content-type': 'application/json' }, '["a"]')

      assert.deepEqual([plain.status, none.status, broken.status, array.status], [415, 415, 400, 400])
      assert.deepEqual([plain, none, broken, array].map((response) => response.body.error.code), ['invalid_input', 'invalid_input', 'invalid_input', 'invalid_input'])
      assert.deepEqual((await get(url, '/states/echoes')).body, [])
    })

    test('Host ヘッダーが待ち受けた宛先でない要求は、404 で拒否する', async () => {
      const url = await serve(probe())
      const { port } = new URL(url)

      const status = await new Promise((resolve, reject) => {
        const request = httpRequest({ host: '127.0.0.1', port, path: '/states/echoes', headers: { host: 'attacker.example' } }, (response) => {
          response.resume()
          resolve(response.statusCode)
        })
        request.on('error', reject)
        request.end()
      })

      assert.equal(status, 404)
      assert.equal((await get(url, '/states/echoes')).status, 200)
    })
  })

  describe('寿命と、内部の失敗', () => {
    test('close すると待ち受けをやめ、url は null になる', async () => {
      const adapter = rest({ port: 0 })
      await adapter.mount(probe())
      const url = adapter.url()

      await adapter.close()

      await assert.rejects(fetch(`${url}/openapi.json`))
      assert.equal(adapter.url(), null)
    })

    test('一つのアダプターに二つ目の定義を mount すると拒否する', async () => {
      const adapter = rest({ port: 0 })
      servers.push(adapter)
      await adapter.mount(probe())

      await assert.rejects(adapter.mount(csv(undefined)), /すでに/)
    })

    test('作者の read が失敗した状態を読むと、操作の失敗と同じ 422 と作者の文言を返す', async () => {
      const broken = app('broken', () => {
        present(state('value', z.int(), { read: () => { throw new Error('読めない') } }), { name: '値' })
      })
      const url = await serve(broken())

      assert.deepEqual(await get(url, '/states/value'), { status: 422, type: 'application/json; charset=utf-8', body: { error: { code: 'failed', message: '読めない' } } })
    })

    test('identify が例外を投げた要求は、理由を伏せた 500 を返し、サーバーは応答し続ける', async () => {
      let broken = true
      const url = await serve(probe(), { identify: () => {
        if (broken) throw new Error('内部の事情')
        return null
      } })

      const response = await get(url, '/states/echoes')
      broken = false

      assert.equal(response.status, 500)
      assert.equal(JSON.stringify(response.body).includes('内部の事情'), false)
      assert.equal((await get(url, '/states/echoes')).status, 200)
    })

    test('状態が変わって present の name の derived が壊れると、どの経路も理由を伏せた 500 になる', async () => {
      const fragile = app('fragile', () => {
        let healthy = true
        const health = state('health', z.boolean(), { read: () => healthy })
        present(health, { name: derived([health], ([value]) => (value ? '調子' : 42)) })
        present(operation('breakIt', { changes: [health], run: () => { healthy = false } }), { name: '壊す' })
      })
      const url = await serve(fragile())

      const before = await get(url, '/states/health')
      await post(url, '/operations/breakIt', {})
      const after = [await get(url, '/states/health'), await get(url, '/openapi.json'), await post(url, '/operations/breakIt', {})]

      assert.deepEqual([before.status, before.body], [200, true])
      assert.deepEqual(after.map((response) => response.status), [500, 500, 500])
      assert.deepEqual(after[0].body, { error: { code: 'failed', message: 'サーバーの内部で失敗しました' } })
    })
  })

  describe('3つのライブラリで書いた job', () => {
    /** 検証エラーの文言はライブラリごとに違うので、失敗の種類と、どの項目かまでを残す */
    const comparable = ({ status, body }) => (body?.error?.issues === undefined
      ? [status, body]
      : [status, { error: { ...body.error, issues: body.error.issues.map((issue) => issue.path) } }])

    /** 同じ手順を流して、応答（状態コードと本文）を順に並べる */
    const play = async (schemas) => {
      const url = await serve(instantJob(schemas))
      const responses = [
        await get(url, '/states/jobs'),
        await get(url, '/states/runningCount'),
        await get(url, '/states/language'),
        await post(url, '/operations/start', { count: 2 }),
        await get(url, '/states/jobs'),
        await post(url, '/operations/start', { count: 99 }),
        await post(url, '/operations/start', {}),
        await post(url, '/operations/start', { count: 1, speed: 2 }),
        await post(url, '/operations/requestCancellation', { job: 'job-9' }),
        await post(url, '/operations/requestCancellation', { job: 'job-1' }),
        await post(url, '/operations/retry', { job: 'job-1' }),
        await post(url, '/operations/setLanguage', { language: 'fr' }),
        await post(url, '/operations/setLanguage', { language: 'en' }),
        await get(url, '/states/language'),
        await get(url, '/states/jobs'),
        await post(url, '/operations/nothing', {}),
      ]
      return responses.map(comparable)
    }

    test('同じ手順を流すと、状態の値、操作の結果、失敗の種類と状態コードが、3つで一致する', async () => {
      const [zodRun, valibotRun, arktypeRun] = await Promise.all(LIBRARIES.map(([, schemas]) => play(schemas)))
      const completed = { id: 'job-1', completed: 2, count: 2, status: 'completed' }
      const invalid = (paths) => ({ error: { code: 'invalid_input', message: '入力が正しくありません', issues: paths } })

      assert.deepEqual(zodRun, [
        [200, []],
        [200, 0],
        [200, 'ja'],
        [200, completed],
        [200, [completed]],
        [400, invalid([['count']])],
        [400, invalid([['count']])],
        [400, invalid([['speed']])],
        [409, { error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } }],
        [409, { error: { code: 'unavailable', message: '指したものは、条件「状態 が 実行中」に合いません', issues: [['job', 'status']] } }],
        [409, { error: { code: 'unavailable', message: '指したものは、条件「状態 が 失敗・中断済み のどれか」に合いません', issues: [['job', 'status']] } }],
        [400, invalid([['language']])],
        [204, undefined],
        [200, 'en'],
        [200, [completed]],
        [404, { error: { code: 'not_presented', message: '見つかりません' } }],
      ])
      assert.deepEqual(valibotRun, zodRun)
      assert.deepEqual(arktypeRun, zodRun)
    })

    /** components のもの（$ref）を、その形に置き換えた写し。shapeOf は、$ref を読まない */
    const inlined = (document, schema) => {
      if (Array.isArray(schema)) return schema.map((inner) => inlined(document, inner))
      if (typeof schema !== 'object' || schema === null) return schema
      if (typeof schema.$ref === 'string') return inlined(document, document.components.schemas[schema.$ref.split('/').at(-1)])
      return Object.fromEntries(Object.entries(schema).map(([key, inner]) => [key, inlined(document, inner)]))
    }
    /** 読んだ形の中の、ものの条件（JSON Schema）を、項目ごとの狭め方に読み替えた写し。条件の JSON Schema の書き方も、ライブラリごとに違う */
    const withReadConditions = (value) => {
      if (Array.isArray(value)) return value.map(withReadConditions)
      if (typeof value !== 'object' || value === null) return value
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => (key === 'condition'
        ? [key, narrowingsOf(inner).map((narrowing) => ('values' in narrowing ? { ...narrowing, values: narrowing.values.toSorted() } : narrowing))]
        : [key, withReadConditions(inner)])))
    }
    /** 文書のうち、ライブラリごとの JSON Schema の書き方に依らない部分。スキーマは shapeOf で読んだ形にする */
    const readable = (document) => Object.fromEntries(Object.entries(document.paths).map(([path, item]) => {
      const [[method, described]] = Object.entries(item)
      const content = described.responses['200']?.content
      const read = (schema) => withReadConditions(shapeOf(inlined(document, schema)))
      return [path, {
        method,
        summary: described.summary,
        description: described.description,
        statuses: Object.keys(described.responses),
        input: described.requestBody === undefined ? null : read(described.requestBody.content['application/json'].schema),
        value: content === undefined ? null : read(content['application/json'].schema),
        line: content?.['application/x-ndjson'] === undefined ? null : read(content['application/x-ndjson'].schema.anyOf[0].properties.value),
      }]
    }))

    test('文書を shapeOf で読んだ結果は、日本語でも、言語を切り替えたあとでも、3つで一致する', async () => {
      const documents = await Promise.all(LIBRARIES.map(async ([, schemas]) => {
        const url = await serve(instantJob(schemas))
        const ja = await documentOf(url)
        await post(url, '/operations/setLanguage', { language: 'en' })
        return { ja, en: await documentOf(url) }
      }))
      const [zodRead, valibotRead, arktypeRead] = documents.map(({ ja, en }) => ({ ja: readable(ja), en: readable(en) }))

      assert.deepEqual(Object.keys(zodRead.ja), [
        '/operations/start', '/states/jobs', '/states/runningCount', '/operations/requestCancellation', '/operations/retry', '/states/language', '/operations/setLanguage',
      ])
      assert.deepEqual(zodRead.ja['/operations/start'].input.fields, [{ key: 'count', shape: { kind: 'integer', label: '件数', min: 1, max: 10 }, required: true, writeOnly: false, itemKey: false }])
      assert.equal(zodRead.en['/operations/start'].input.fields[0].shape.label, 'Count')
      assert.deepEqual(valibotRead, zodRead)
      assert.deepEqual(arktypeRead, zodRead)
      // JSON Schema そのものは、ライブラリごとに書き方が違う
      assert.notDeepEqual(documents[2].ja.paths, documents[0].ja.paths)
    })
  })

  describe('csv', () => {
    test('import して rows を読み、export すると、取り込んだ行と、合計列を足した CSV が返る', async () => {
      const url = await serve(csv(undefined))

      const imported = await post(url, '/operations/import', { csv: VALID_CSV })
      const rows = await get(url, '/states/rows')
      const problems = await get(url, '/states/problems')
      const exported = await post(url, '/operations/export', {})

      assert.deepEqual([imported.status, imported.body], [200, { rowCount: 2, problemCount: 0 }])
      assert.deepEqual(rows.body, [
        { id: 'A1', name: 'りんご', quantity: 2, price: '120.50', total: '241.00' },
        { id: 'B2', name: '茶, 特選', quantity: 1, price: '330.00', total: '330.00' },
      ])
      assert.deepEqual(problems.body, [])
      assert.deepEqual([exported.status, exported.body], [200, 'id,name,quantity,price,total\r\nA1,りんご,2,120.50,241.00\r\nB2,"茶, 特選",1,330.00,330.00\r\n'])
    })

    test('contentMediaType と x-multiline の付いた入力も、文字列のまま requestBody の schema に置かれる', async () => {
      const url = await serve(csv(undefined))

      assert.deepEqual(requestSchema(await documentOf(url), '/operations/import').properties.csv, { type: 'string', title: 'CSV本文', contentMediaType: 'text/csv', 'x-multiline': true })
    })
  })
})
