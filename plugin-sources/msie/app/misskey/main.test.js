/**
 * misskey の単一の HTML（dist/misskey.html）の仕様。dom・webmcp・cli を組み込んであるので、Node では cli として動く。
 * 子プロセスで実行し、模擬サーバー（127.0.0.1）だけを相手にする。設定ファイルは、テストごとの一時ディレクトリ（XDG_CONFIG_HOME）に置く。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build } from '../../build.js'
import { dist, launch, run } from '../../host/process.fixture.js'
import { startMockServer } from './mock-server.fixture.js'

// テスト用の作り物の値。実在のサーバーにも鍵にも対応しない
const TOKEN = 'dummy-token-for-test'

let workDirectory = ''
before(async () => {
  await build()
  workDirectory = mkdtempSync(join(tmpdir(), 'msie-misskey-main-'))
})
after(() => {
  rmSync(workDirectory, { recursive: true, force: true })
})

/** 単体で実行する（入口なし。組み込みの cli が動く） */
const standalone = (args, options) => run('dist/misskey.html', args, options)
/** ホスト経由で実行する（入口あり。ホストの cli が動く） */
const hosted = (args, options) => run('host/cli.js', [dist('misskey'), ...args], options)

const SCENARIO = [
  'reload',
  'timeline',
  'react --note note-1 --reaction :my_emoji:',
  'post --text "hello from cli"',
  'timeline',
  'read-notifications',
  'notifications',
  'client-configuration',
]

/**
 * 模擬サーバーと、利用者の設定に触れない一時の設定ディレクトリを用意して、本体を実行する。
 * @param {(context: { server: Awaited<ReturnType<typeof startMockServer>>, env: Record<string, string>, configFile: string }) => Promise<void>} body
 * @param {Parameters<typeof startMockServer>[0]} [options]
 */
const withServer = async (body, options) => {
  const server = await startMockServer(options)
  const configHome = mkdtempSync(join(workDirectory, 'config-'))
  try {
    await body({ server, env: { XDG_CONFIG_HOME: configHome }, configFile: join(configHome, 'msie-misskey', 'config.json') })
  } finally {
    await server.close()
  }
}

/** 接続設定のあと、対話モードで一通りの操作を行う */
const runScenario = async (launcher, { server, env }) => {
  const configured = await launcher(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })
  const session = await launcher(['--interactive'], { input: SCENARIO.map((line) => `${line}\n`).join(''), env })
  return { configured, session }
}

describe('misskey の単一HTML（dom・webmcp・cli を組み込む）', () => {
  describe('基本', () => {
    test('入口の無い状態で node dist/misskey.html を引数なしで実行すると、ヘルプを出して正常に終わる', async () => {
      await withServer(async ({ env }) => {
        const result = await standalone([], { env })

        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stderr, '')
        // 関係を付けた組み立てなので、ヘルプは区画ごとの章になる。接続設定の前は、待たれている接続の章が先に出る
        assert.match(result.stdout, /^misskey\n\n接続\n\n {2}configure --host <URL>\n/)
        assert.match(result.stdout, /^タイムライン\n\n {2}post --text <文字列>\n/m)
        assert.match(result.stdout, /^--interactive$/m)
      })
    })

    test('接続設定を保存したあとに、引数なしで実行すると、ヘルプの章の順が タイムライン・通知・接続 になる', async () => {
      await withServer(async ({ server, env }) => {
        /** @param {string} stdout ヘルプに出た章の名前。出た順 */
        const chapters = (stdout) => stdout.split('\n').filter((line) => ['接続', 'タイムライン', '通知'].includes(line))
        const before = await standalone([], { env })
        await standalone(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })

        const after = await standalone([], { env })

        assert.deepEqual([chapters(before.stdout), chapters(after.stdout)], [['接続', 'タイムライン', '通知'], ['タイムライン', '通知', '接続']])
        assert.deepEqual([after.status, after.stderr], [0, ''])
        assert.deepEqual(server.requests, [], 'ヘルプを出すだけでは、通信しない')
      })
    })

    test('束には動的な読み込みが残らず、画面の部品もスクリプトの中に畳まれている', () => {
      const html = readFileSync(dist('misskey'), 'utf8')

      assert.equal(/(?<![.}\w$])import\s*\(/.test(html), false)
      assert.equal(html.includes('msie-surface'), true)
      assert.match(html, /<body><script>\n\/\/\*\/\n/)
    })
  })

  describe('単体での実行（模擬サーバーに対して）', () => {
    test('接続設定は、APIキーを標準入力から読み、設定ファイルを 0600 で保存し、鍵をどこにも表示しない', async () => {
      await withServer(async ({ server, env, configFile }) => {
        const result = await standalone(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })

        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stdout, '完了しました\n')
        assert.deepEqual(JSON.parse(readFileSync(configFile, 'utf8')), { host: server.url, token: TOKEN })
        assert.equal(statSync(configFile).mode & 0o777, 0o600)
        assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
        assert.deepEqual(server.requests, [])
      })
    })

    test('一回実行で保存した接続設定は、次の実行に残り、保存し直さずに再読み込みできる', async () => {
      await withServer(async ({ server, env }) => {
        await standalone(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })

        const configuration = await standalone(['client-configuration'], { env })
        const reloaded = await standalone(['reload'], { env })

        assert.equal(configuration.stdout, `インスタンスURL: ${server.url}\nAPIキー: true\n`)
        assert.deepEqual([reloaded.status, reloaded.stdout, reloaded.stderr], [0, '完了しました\n', ''])
        assert.deepEqual(server.requests.map((request) => request.path), ['/api/notes/hybrid-timeline'])
        assert.equal(server.requests[0].authorization === `Bearer ${TOKEN}`, true)
      })
    })

    test('対話モードで、再読み込み → TLの表示 → リアクション → 投稿 → 通知 を、同じ実行コンテクストで行える', async () => {
      await withServer(async (context) => {
        const { session } = await runScenario(standalone, context)
        const { server } = context

        assert.equal(session.status, 0, session.stderr)
        assert.equal(session.stderr, '')
        const blocks = session.stdout.split('完了しました\n')
        assert.equal(blocks[1], [
          '- ノートID: note-1',
          '  投稿者: alice',
          '  本文: hello :my_emoji: <script>evil</script>',
          '  リアクション:',
          '    :my_emoji:: 2',
          '',
        ].join('\n'))
        assert.match(blocks[3], /^- ノートID: note-2\n {2}投稿者: me\n {2}本文: hello from cli\n {2}リアクション:\n {4}（なし）\n- ノートID: note-1\n/)
        assert.match(blocks[3], /リアクション:\n {4}:my_emoji:: 3\n$/)
        assert.equal(blocks[4], `- 通知ID: notification-1\n  相手: bob\n  種類: reaction\nインスタンスURL: ${server.url}\nAPIキー: true\n`)
        assert.deepEqual(server.requests.map((request) => request.path), [
          '/api/notes/hybrid-timeline',
          '/api/notes/reactions/create',
          '/api/notes/hybrid-timeline',
          '/api/notes/create',
          '/api/notes/hybrid-timeline',
          '/api/i/notifications',
        ])
        assert.deepEqual([...new Set(server.requests.map((request) => request.authorization))], [`Bearer ${TOKEN}`])
        assert.equal(`${session.stdout}${session.stderr}`.includes(TOKEN), false)
      })
    })
  })

  describe('入口があるとき（ホスト経由）', () => {
    test('host/cli.js 経由の表示と終了コードは、単体での実行と同じになる（組み込みが重ねて出力しない）', async () => {
      /** 接続先のURLだけは実行ごとに違うので、同じ印に置き換えて比べる */
      const outcome = async (launcher) => {
        let results = null
        await withServer(async (context) => {
          const { configured, session } = await runScenario(launcher, context)
          const help = await launcher([], { env: context.env })
          const refused = await launcher(['react', '--note', 'note-9', '--reaction', 'x'], { env: context.env })
          results = JSON.parse(JSON.stringify([configured, session, help, refused]).replaceAll(context.server.url, '<server>'))
        })
        return results
      }

      const alone = await outcome(standalone)
      const viaHost = await outcome(hosted)

      assert.deepEqual(alone.map((result) => result.status), [0, 0, 0, 1])
      assert.deepEqual(viaHost, alone)
    })

    test('host/rest.js 経由では、組み込みの cli は動かず、標準出力は待ち受けたURLの1行だけになる', async () => {
      await withServer(async ({ env }) => {
        const server = await launch('host/rest.js', [dist('misskey')], { env })
        try {
          const response = await fetch(`${server.url}/openapi.json`)

          assert.equal(response.status, 200)
          assert.equal(server.stdout(), `${server.url}\n`)
          assert.equal(server.stderr(), '')
        } finally {
          await server.stop()
        }
      })
    })
  })

  describe('組み込みが使えない実行環境', () => {
    test('process も画面の部品も無い実行環境では、どの組み込みも動かず、入口が無いことを伝える', () => {
      // ブラウザーに似せた最小の実行環境。process が無く、カスタム要素も定義できない
      const sandbox = { document: {}, localStorage: { getItem: () => null, setItem: () => {} } }

      assert.throws(() => runInNewContext(readFileSync(dist('misskey'), 'utf8'), sandbox), /使える組み込みアダプターもありません/)
    })
  })

  describe('失敗（単体での実行）', () => {
    test('一回実行では見えている項目が空から始まるので、ノートを指すリアクションは unresolved_reference で失敗し、サーバーへ送らない', async () => {
      await withServer(async ({ server, env }) => {
        await standalone(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })

        const result = await standalone(['react', '--note', 'note-1', '--reaction', ':my_emoji:'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /unresolved_reference/)
        assert.deepEqual(server.requests, [])
      })
    })

    test('受け付けない接続先は、保存の前に失敗し、設定ファイルを作らない', async () => {
      await withServer(async ({ env, configFile }) => {
        const result = await standalone(['configure', '--host', 'http://example.social'], { input: `${TOKEN}\n`, env })

        assert.equal(result.status, 1)
        assert.equal(result.stdout, '')
        assert.match(result.stderr, /失敗（failed）/)
        assert.equal(existsSync(configFile), false)
        assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
      })
    })

    test('未設定のあいだは、操作を実行せず unavailable で失敗し、サーバーへ送らない', async () => {
      await withServer(async ({ server, env }) => {
        const result = await standalone(['reload'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /unavailable/)
        assert.deepEqual(server.requests, [])
      })
    })

    test('サーバーが断ったときは状態コードだけを伝え、鍵を表示しない', async () => {
      await withServer(async ({ server, env }) => {
        await standalone(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })

        const result = await standalone(['reload'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /HTTP 403/)
        assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
      }, { rejectWith: 403 })
    })

    test('設定ファイルが壊れていれば、何も実行せず、鍵を表示せずに、理由を1行で伝えて非ゼロで終わる', async () => {
      await withServer(async ({ server, env, configFile }) => {
        await standalone(['configure', '--host', server.url], { input: `${TOKEN}\n`, env })
        writeFileSync(configFile, JSON.stringify({ host: 'http://example.social', token: TOKEN }))

        const result = await standalone(['timeline'], { env })

        assert.equal(result.status, 1)
        assert.equal(result.stdout, '')
        assert.equal(result.stderr, '設定ファイルが不正です\n')
      })
    })
  })
})
