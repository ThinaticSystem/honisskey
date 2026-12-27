/**
 * HTTP 用のホスト（host/rest.js）と、HTML の読み込み（host/load.js）の仕様。作った単一の HTML（dist/*.html）を読み込んで確かめる。
 * 経路や OpenAPI の細部は adapter/rest.test.js と adapter/apps.test.js が確かめる。ここは、ホストと HTML の境目を、4題を通して確かめる。
 * 待ち受けは 127.0.0.1 だけ。misskey は模擬サーバーだけを相手にし、設定ファイルは一時ディレクトリ（XDG_CONFIG_HOME）に置く。
 */
import { after, afterEach, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../build.js'
import { createHost } from '../core/index.js'
import { startMockServer } from '../app/misskey/mock-server.fixture.js'
import { loadApp } from './load.js'
import { bearerIdentities, serve } from './rest.js'
import { dist, launch, run } from './process.fixture.js'

// テスト用の作り物の値。実在のサーバーにも鍵にも対応しない
const TOKEN = 'dummy-token-for-test'
const VALID_CSV = 'id,name,quantity,price\nA1, りんご ,2,120.50\nB2,"茶, 特選",1,330.00\n'
const identities = { 'token-alpha': 'alpha', 'token-beta': 'beta' }
const as = (token) => ({ authorization: `Bearer ${token}` })

let workDirectory = ''
before(async () => {
  await build()
  workDirectory = mkdtempSync(join(tmpdir(), 'interactive-ui-host-rest-'))
})
after(() => {
  rmSync(workDirectory, { recursive: true, force: true })
})

const get = async (url, path, headers = {}) => {
  const response = await fetch(`${url}${path}`, { headers })
  return { status: response.status, body: await response.json() }
}
const post = async (url, path, input, headers = {}) => {
  const response = await fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input) })
  const text = await response.text()
  return { status: response.status, body: text === '' ? undefined : JSON.parse(text) }
}

/** serve で待ち受け、テストの本体が終わったら必ず止める */
const withServer = async (options, body) => {
  const server = await serve(options)
  try {
    await body(server.url)
  } finally {
    await server.close()
  }
}

describe('host/rest.js と、生成した単一の HTML', () => {
  describe('serve', () => {
    for (const title of ['reservation', 'csv', 'job']) {
      test(`dist/${title}.html を読み込み、127.0.0.1 の空いたポートで待ち受けて、OpenAPI を返す`, async () => {
        await withServer({ htmlPath: dist(title) }, async (url) => {
          const { status, body } = await get(url, '/openapi.json')

          assert.match(url, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/)
          assert.equal(status, 200)
          assert.equal(body.openapi, '3.1.0')
          assert.equal(body.info.title, title)
        })
      })
    }

    test('close すると待ち受けをやめる', async () => {
      const server = await serve({ htmlPath: dist('csv') })

      await server.close()

      await assert.rejects(fetch(`${server.url}/openapi.json`))
    })

    test('定義を登録しないファイルは、待ち受けずに拒否する', async () => {
      const file = join(workDirectory, 'empty.html')
      writeFileSync(file, '<!--\n/*-->\n<html><body><script>\n//*/\n<!----></script>\n<!----></body></html>\n')

      await assert.rejects(serve({ htmlPath: file }), /定義を登録しませんでした/)
    })

    describe('入口は、読み込みのあいだだけ置く', () => {
      // テストが入口を置き換えるので、もとの状態を控えて必ず戻す
      const hadEntry = Object.hasOwn(globalThis, 'interactiveUi')
      const originalEntry = globalThis.interactiveUi
      beforeEach(() => { delete globalThis.interactiveUi })
      afterEach(() => {
        if (hadEntry) globalThis.interactiveUi = originalEntry
        else delete globalThis.interactiveUi
      })
      /** mount されたときに入口があったかを記録するアダプター */
      const recorder = (mounted) => ({ name: 'recorder', available: () => true, mount: (definition) => { mounted.push([definition.name, Object.hasOwn(globalThis, 'interactiveUi')]) } })

      test('入口が無かったなら、読み込みのあとも無い', async () => {
        const mounted = []

        await loadApp(dist('csv'), createHost([recorder(mounted)]))

        assert.deepEqual(mounted, [['csv', true]])
        assert.equal(Object.hasOwn(globalThis, 'interactiveUi'), false)
      })

      test('別の入口があったなら、読み込みのあとでそれへ戻し、そちらへは登録しない', async () => {
        const registered = []
        const existing = { protocol: 1, register: (definition) => { registered.push(definition.name) } }
        globalThis.interactiveUi = existing
        const mounted = []

        await loadApp(dist('csv'), createHost([recorder(mounted)]))

        assert.equal(mounted.length, 1)
        assert.equal(globalThis.interactiveUi, existing)
        assert.deepEqual(registered, [])
      })

      test('読み込みが失敗しても、入口を残さない', async () => {
        await assert.rejects(loadApp(join(workDirectory, 'missing.html'), createHost([])))
        const broken = join(workDirectory, 'throws.html')
        writeFileSync(broken, 'throw new Error("読み込みの失敗")\n')
        await assert.rejects(loadApp(broken, createHost([])), /読み込みの失敗/)

        assert.equal(Object.hasOwn(globalThis, 'interactiveUi'), false)
      })
    })

    test('mount が失敗したら、その失敗を呼び出し元へ伝える', async () => {
      const adapter = { name: 'broken', available: () => true, mount: () => { throw new Error('待ち受けられない') } }

      await assert.rejects(loadApp(dist('csv'), createHost([adapter])), /待ち受けられない/)
    })
  })

  describe('reservation（身元は固定の対応表から）', () => {
    test('最後の在庫を二者が取り合うと片方だけ成立し、他人の予約は見えず、その取消は 409 になる', async () => {
      await withServer({ htmlPath: dist('reservation'), identify: bearerIdentities(identities) }, async (url) => {
        const results = await Promise.all([
          post(url, '/operations/reserve', { slot: 'afternoon', quantity: 2 }, as('token-alpha')),
          post(url, '/operations/reserve', { slot: 'afternoon', quantity: 2 }, as('token-beta')),
        ])
        const winner = results[0].status === 200 ? 'token-alpha' : 'token-beta'
        const loser = winner === 'token-alpha' ? 'token-beta' : 'token-alpha'

        assert.deepEqual(results.map((result) => result.status).sort(), [200, 422])
        assert.deepEqual((await get(url, '/states/reservations', as(loser))).body, [])
        assert.equal((await get(url, '/states/reservations', as(winner))).body.length, 1)
        assert.equal((await post(url, '/operations/cancel', { reservation: 'hold-1' }, as(loser))).status, 409)
        assert.equal((await post(url, '/operations/cancel', { reservation: 'hold-1' }, as(winner))).status, 200)
        assert.equal((await get(url, '/states/slots')).body[1].available, 2)
      })
    })

    test('身元なしの要求と、自己申告のヘッダーだけの要求は、予約できない', async () => {
      await withServer({ htmlPath: dist('reservation'), identify: bearerIdentities(identities) }, async (url) => {
        const anonymous = await post(url, '/operations/reserve', { slot: 'morning', quantity: 1 })
        const selfDeclared = await post(url, '/operations/reserve', { slot: 'morning', quantity: 1 }, { 'x-client-id': 'alpha' })

        // 第6版: 呼び出し元のせいの断り。利用者IDが無いので 401（前は 409 unavailable）
        assert.deepEqual([anonymous.status, anonymous.body.error.code], [401, 'not_permitted'])
        assert.deepEqual([selfDeclared.status, selfDeclared.body.error.code], [401, 'not_permitted'])
      })
    })
  })

  describe('csv', () => {
    test('取り込み、状態の読取、出力ができ、上限を超える本文は実行前に 400 で拒否されて行が変わらない', async () => {
      await withServer({ htmlPath: dist('csv') }, async (url) => {
        const imported = await post(url, '/operations/import', { csv: VALID_CSV })
        const rows = (await get(url, '/states/rows')).body

        const refused = await post(url, '/operations/import', { csv: 'x'.repeat(1_000_001) })

        assert.deepEqual(imported, { status: 200, body: { rowCount: 2, problemCount: 0 } })
        assert.deepEqual([refused.status, refused.body.error.code], [400, 'invalid_input'])
        assert.deepEqual((await get(url, '/states/rows')).body, rows)
        assert.match((await post(url, '/operations/export', {})).body, /A1,りんご,2,120\.50,241\.00/)
      })
    })
  })

  describe('job', () => {
    test('Accept: application/x-ndjson で、開始から完了までの全要素を1行ずつ受け取る', async () => {
      await withServer({ htmlPath: dist('job') }, async (url) => {
        const response = await fetch(`${url}/operations/start`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
          body: JSON.stringify({ count: 2 }),
        })
        const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line))

        assert.equal(response.status, 200)
        assert.deepEqual(lines, [
          { last: false, value: { id: 'job-1', completed: 0, count: 2, status: 'running' } },
          { last: false, value: { id: 'job-1', completed: 1, count: 2, status: 'running' } },
          { last: true, value: { id: 'job-1', completed: 2, count: 2, status: 'completed' } },
        ])
      })
    })

    test('進行中のジョブへ中断を要求すると、ワーカーが応じて、最後の要素が cancelled になる', async () => {
      await withServer({ htmlPath: dist('job') }, async (url) => {
        const started = post(url, '/operations/start', { count: 5 })
        while ((await get(url, '/states/jobs')).body.length === 0) await new Promise((resolve) => { setImmediate(resolve) })

        const requested = await post(url, '/operations/requestCancellation', { job: 'job-1' })

        assert.equal(requested.status, 204)
        assert.deepEqual(await started, { status: 200, body: { id: 'job-1', completed: 0, count: 5, status: 'cancelled' } })
      })
    })
  })

  describe('実行ファイルとして', () => {
    test('node host/rest.js <app.html> は、待ち受けたURLを1行出し、止めるまで応答する', async () => {
      const server = await launch('host/rest.js', [dist('csv')])
      try {
        assert.match(server.url, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/)
        assert.equal((await get(server.url, '/openapi.json')).body.info.title, 'csv')
      } finally {
        await server.stop()
      }
      await assert.rejects(fetch(`${server.url}/openapi.json`))
    })

    test('--tokens の対応表で身元を決め、表にあるトークンの要求だけが予約できる', async () => {
      const tokens = join(workDirectory, 'tokens.json')
      writeFileSync(tokens, JSON.stringify(identities))
      const server = await launch('host/rest.js', [dist('reservation'), '--tokens', tokens])
      try {
        const known = await post(server.url, '/operations/reserve', { slot: 'morning', quantity: 1 }, as('token-alpha'))
        const unknown = await post(server.url, '/operations/reserve', { slot: 'morning', quantity: 1 }, as('token-unknown'))

        assert.equal(known.status, 200)
        assert.equal(unknown.status, 401)
      } finally {
        await server.stop()
      }
    })

    test('misskey では、接続設定の操作と接続先の状態が現れず、保存済みの設定で模擬サーバーのTLを読める', async () => {
      const mock = await startMockServer()
      const configHome = mkdtempSync(join(workDirectory, 'config-'))
      const env = { XDG_CONFIG_HOME: configHome }
      await run('host/cli.js', [dist('misskey'), 'configure', '--host', mock.url], { input: `${TOKEN}\n`, env })
      const server = await launch('host/rest.js', [dist('misskey')], { env })
      try {
        const document = (await get(server.url, '/openapi.json')).body
        const configure = await post(server.url, '/operations/configure', { host: mock.url, token: TOKEN })
        const configuration = await get(server.url, '/states/clientConfiguration')
        const reload = await post(server.url, '/operations/reload', {})
        const timeline = await get(server.url, '/states/timeline')

        assert.equal(Object.keys(document.paths).some((path) => path.includes('onfigur')), false)
        assert.deepEqual([configure.status, configuration.status], [404, 404])
        assert.equal(reload.status, 204)
        assert.deepEqual(timeline.body, [{
          id: 'note-1',
          author: 'alice',
          text: { text: 'hello :my_emoji: <script>evil</script>', images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } },
          reactions: { ':my_emoji:': 2 },
        }])
        assert.equal(JSON.stringify([document, configure, configuration, reload, timeline]).includes(TOKEN), false)
      } finally {
        await server.stop()
        await mock.close()
      }
    })

    test('引数の形が違えば、使い方を標準エラーへ出して 2 で終わる', async () => {
      const none = await run('host/rest.js', [])
      const badPort = await run('host/rest.js', [dist('csv'), '--port', 'x'])

      assert.deepEqual([none.status, badPort.status], [2, 2])
      assert.match(none.stderr, /使い方/)
    })

    test('無いファイルを指定すると、理由を伝えて 1 で終わる', async () => {
      const result = await run('host/rest.js', [join(workDirectory, 'missing.html')])

      assert.equal(result.status, 1)
      assert.equal(result.stdout, '')
    })
  })

  describe('bearerIdentities（固定の対応表による身元）', () => {
    const identify = bearerIdentities(identities)

    test('表にあるトークンの Bearer には、その身元を返す', () => {
      assert.equal(identify({ method: 'GET', url: '/', headers: { authorization: 'Bearer token-alpha' } }), 'alpha')
    })

    describe('それ以外は身元なしにする', () => {
      const cases = [
        ['表に無いトークン', { authorization: 'Bearer token-unknown' }],
        ['Authorization が無い', {}],
        ['Bearer でない方式', { authorization: 'Basic token-alpha' }],
        ['自己申告のヘッダー', { 'x-identity': 'alpha', 'x-client-id': 'alpha' }],
        ['object が元から持つ名前', { authorization: 'Bearer constructor' }],
        ['空のトークン', { authorization: 'Bearer ' }],
      ]
      for (const [name, headers] of cases) {
        test(name, () => {
          assert.equal(identify({ method: 'GET', url: '/', headers }), null)
        })
      }
    })
  })
})
