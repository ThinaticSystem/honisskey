/**
 * コマンドライン用のホスト（host/cli.js）の仕様。作った単一の HTML（dist/*.html）を、子プロセスで読み込んで確かめる。
 * 引数の読み方や表示の細部は adapter/cli.test.js と adapter/apps.test.js が確かめる。ここは、ホストと HTML と process の境目を、4題を通して確かめる。
 * misskey は模擬サーバー（127.0.0.1）だけを相手にし、設定ファイルはテストごとの一時ディレクトリ（XDG_CONFIG_HOME）に置く。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../build.js'
import { startMockServer } from '../app/misskey/mock-server.fixture.js'
import { dist, run } from './process.fixture.js'

// テスト用の作り物の値。実在のサーバーにも鍵にも対応しない
const TOKEN = 'dummy-token-for-test'
const VALID_CSV = 'id,name,quantity,price\nA1, りんご ,2,120.50\nB2,"茶, 特選",1,330.00\n'

let workDirectory = ''
before(async () => {
  await build()
  workDirectory = mkdtempSync(join(tmpdir(), 'interactive-ui-host-cli-'))
})
after(() => {
  rmSync(workDirectory, { recursive: true, force: true })
})

/** テストごとの空のディレクトリ */
const freshDirectory = (name) => mkdtempSync(join(workDirectory, `${name}-`))

/** host/cli.js 経由で、生成した HTML を子プロセスとして実行する */
const cli = (title, args, options) => run('host/cli.js', [dist(title), ...args], options)
const interactive = (title, lines, options = {}) => cli(title, ['--interactive'], { input: lines.map((line) => `${line}\n`).join(''), ...options })

describe('host/cli.js と、生成した単一の HTML', () => {
  describe('基本', () => {
    for (const [page, title] of [['misskey', 'misskey'], ['reservation', 'reservation'], ['csv', 'csv'], ['job', 'job'], ['job-valibot', 'job'], ['job-arktype', 'job']]) {
      test(`dist/${page}.html を読み込み、引数なしでヘルプを出して正常に終わる`, async () => {
        const result = await cli(page, [], { env: { XDG_CONFIG_HOME: freshDirectory('config') } })

        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stderr, '')
        assert.match(result.stdout, new RegExp(`^${title}\\n`))
        assert.match(result.stdout, /^--interactive$/m)
      })
    }

    test('身元は OS のユーザー名になり、身元の要る操作を実行できる', async () => {
      const result = await cli('reservation', ['reserve', '--slot', 'morning', '--quantity', '2'])

      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stdout, '予約ID: hold-1\n枠: morning\n数量: 2\n状態: 仮予約中\n')
    })

    test('標準入力が開いたままでも、コマンドが終われば、読みかけの入力を手放して終わる', async () => {
      const env = { XDG_CONFIG_HOME: freshDirectory('config') }

      const result = await cli('misskey', ['configure', '--host', 'https://example.social'], { input: `${TOKEN}\n`, env, keepInputOpen: true })

      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stdout, '完了しました\n')
    })

    test('HTML を置く場所の package.json が ESM でも、ホストからは読み込める', async () => {
      const directory = freshDirectory('esm')
      writeFileSync(join(directory, 'package.json'), '{ "type": "module" }\n')
      writeFileSync(join(directory, 'copy.html'), readFileSync(dist('csv')))

      const result = await run('host/cli.js', [join(directory, 'copy.html'), 'rows'])

      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stdout, '（0件）\n')
    })
  })

  describe('ホストを通さない実行と、起動の失敗', () => {
    for (const page of ['reservation', 'csv', 'job', 'job-valibot', 'job-arktype']) {
      test(`dist/${page}.html を、ホストを通さずに node で実行すると、組み込みの cli が動き、ホスト経由と同じヘルプを出す`, async () => {
        const alone = await run(`dist/${page}.html`, [])
        const viaHost = await cli(page, [])

        assert.equal(alone.status, 0, alone.stderr)
        assert.match(alone.stdout, /^--interactive$/m)
        assert.deepEqual(alone, viaHost)
      })
    }

    test('ホスト経由では、組み込みの cli は動かず、結果は一度だけ出る', async () => {
      const result = await cli('reservation', ['slots'])

      assert.equal(result.stdout.match(/枠ID: morning/g)?.length, 1)
    })

    test('HTML を指定しなければ、使い方を標準エラーへ出して 2 で終わる', async () => {
      const result = await run('host/cli.js', [])

      assert.equal(result.status, 2)
      assert.match(result.stderr, /使い方/)
    })

    test('無いファイルや、定義を登録しないファイルを指定すると、理由を1行で伝えて 1 で終わる', async () => {
      const directory = freshDirectory('broken')
      writeFileSync(join(directory, 'empty.html'), '<!--\n/*-->\n<html><body><script>\n//*/\n<!----></script>\n<!----></body></html>\n')

      const missing = await run('host/cli.js', [join(directory, 'missing.html')])
      const empty = await run('host/cli.js', [join(directory, 'empty.html')])

      assert.equal(missing.status, 1)
      assert.equal(missing.stderr.trim().split('\n').length, 1)
      assert.equal(empty.status, 1)
      assert.match(empty.stderr, /定義を登録しませんでした/)
    })
  })

  describe('misskey（模擬サーバーに対して）', () => {
    let server = null
    let env = {}
    let configFile = ''
    const begin = async (options) => {
      server = await startMockServer(options)
      const configHome = freshDirectory('config')
      env = { XDG_CONFIG_HOME: configHome }
      configFile = join(configHome, 'interactive-ui-misskey', 'config.json')
    }
    const end = async () => { await server.close() }
    const configure = () => cli('misskey', ['configure', '--host', server.url], { input: `${TOKEN}\n`, env })

    test('接続設定は、APIキーを標準入力から読み、設定ファイルを 0600 で保存し、鍵をどこにも表示しない', async () => {
      await begin()
      try {
        const result = await configure()

        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stdout, '完了しました\n')
        assert.deepEqual(JSON.parse(readFileSync(configFile, 'utf8')), { host: server.url, token: TOKEN })
        assert.equal(statSync(configFile).mode & 0o777, 0o600)
        assert.equal(statSync(join(configFile, '..')).mode & 0o777, 0o700)
        assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
        assert.deepEqual(server.requests, [])
      } finally {
        await end()
      }
    })

    test('対話モードで、再読み込み → TLの表示 → リアクション → 投稿 → 通知 を、同じ実行コンテクストで行える', async () => {
      await begin()
      try {
        await configure()

        const result = await interactive('misskey', [
          'reload',
          'timeline',
          'react --note note-1 --reaction :my_emoji:',
          'post --text "hello from cli"',
          'timeline',
          'read-notifications',
          'notifications',
          'client-configuration',
        ], { env })

        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stderr, '')
        const blocks = result.stdout.split('完了しました\n')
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
        assert.equal(blocks[4], '- 通知ID: notification-1\n  相手: bob\n  種類: reaction\nインスタンスURL: ' + server.url + '\nAPIキー: true\n')
        assert.deepEqual(server.requests.map((request) => [request.path, request.body]), [
          ['/api/notes/hybrid-timeline', { limit: 20 }],
          ['/api/notes/reactions/create', { noteId: 'note-1', reaction: ':my_emoji:' }],
          ['/api/notes/hybrid-timeline', { limit: 20 }],
          ['/api/notes/create', { text: 'hello from cli' }],
          ['/api/notes/hybrid-timeline', { limit: 20 }],
          ['/api/i/notifications', { limit: 20, markAsRead: false }],
        ])
        assert.deepEqual([...new Set(server.requests.map((request) => request.authorization))], [`Bearer ${TOKEN}`])
        assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
      } finally {
        await end()
      }
    })

    test('一回実行では見えている項目が空から始まるので、ノートを指すリアクションは unresolved_reference で失敗し、サーバーへ送らない', async () => {
      await begin()
      try {
        await configure()

        const result = await cli('misskey', ['react', '--note', 'note-1', '--reaction', ':my_emoji:'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /unresolved_reference/)
        assert.deepEqual(server.requests, [])
      } finally {
        await end()
      }
    })

    describe('受け付けない接続先は、保存の前に失敗し、設定ファイルを作らない', () => {
      const hosts = [
        ['ループバックでない HTTP', 'http://example.social'],
        ['認証情報を含む', 'https://user:password@example.social'],
        ['パスを含む', 'https://example.social/path'],
        ['URL として読めない', 'example'],
      ]
      for (const [name, host] of hosts) {
        test(name, async () => {
          await begin()
          try {
            const result = await cli('misskey', ['configure', '--host', host], { input: `${TOKEN}\n`, env })

            assert.equal(result.status, 1)
            assert.equal(result.stdout, '')
            assert.match(result.stderr, /失敗（(failed|invalid_input)）/)
            assert.equal(existsSync(configFile), false)
            assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
          } finally {
            await end()
          }
        })
      }
    })

    test('未設定のあいだは、操作を実行せず unavailable で失敗し、サーバーへ送らない', async () => {
      await begin()
      try {
        const result = await cli('misskey', ['reload'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /unavailable/)
        assert.deepEqual(server.requests, [])
      } finally {
        await end()
      }
    })

    test('サーバーが断ったときは状態コードだけを伝え、応答の本文に写っていた鍵を表示しない', async () => {
      await begin({ rejectWith: 403 })
      try {
        await configure()

        const result = await cli('misskey', ['reload'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /HTTP 403/)
        assert.equal(server.requests.length, 1)
        assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false)
      } finally {
        await end()
      }
    })

    test('設定ファイルが壊れていれば、起動せずに理由を伝える', async () => {
      await begin()
      try {
        await configure()
        writeFileSync(configFile, '{"host":"http://example.social","token":"x"}')

        const result = await cli('misskey', ['timeline'], { env })

        assert.equal(result.status, 1)
        assert.match(result.stderr, /設定ファイルが不正です/)
      } finally {
        await end()
      }
    })
  })

  describe('reservation', () => {
    test('対話モードで、仮予約 → 自分の予約 → 取消 → 空き枠 を順に行え、タイマーがプロセスを引き止めない', async () => {
      const result = await interactive('reservation', ['reserve --slot afternoon --quantity 2', 'reservations', 'cancel --reservation hold-1', 'slots'])

      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stdout, [
        '予約ID: hold-1', '枠: afternoon', '数量: 2', '状態: 仮予約中',
        '- 予約ID: hold-1', '  枠: afternoon', '  数量: 2', '  状態: 仮予約中',
        '予約ID: hold-1', '枠: afternoon', '数量: 2', '状態: 取消済み',
        '- 枠ID: morning', '  時間枠: 午前', '  空き: 3',
        '- 枠ID: afternoon', '  時間枠: 午後', '  空き: 2',
        '',
      ].join('\n'))
    })

    test('在庫を超える仮予約は failed で、文言を標準エラーへ出して非ゼロで終わる', async () => {
      const result = await cli('reservation', ['reserve', '--slot', 'morning', '--quantity', '4'])

      assert.equal(result.status, 1)
      assert.equal(result.stdout, '')
      assert.match(result.stderr, /失敗（failed）: 在庫が足りません/)
    })
  })

  describe('csv', () => {
    test('標準入力から渡しても、--csv-file で渡しても、同じ結果になる', async () => {
      const directory = freshDirectory('csv')
      writeFileSync(join(directory, 'sample.csv'), VALID_CSV)

      const fromStdin = await cli('csv', ['import', '--csv-file', '-'], { input: VALID_CSV })
      const fromFile = await cli('csv', ['import', '--csv-file', join(directory, 'sample.csv')])

      assert.equal(fromFile.status, 0, fromFile.stderr)
      assert.equal(fromFile.stdout, '有効な行数: 2\n検証エラー数: 0\n')
      assert.deepEqual(fromStdin, fromFile)
    })

    test('問題は行番号付きで表示され、問題が残るあいだは出力できない', async () => {
      const directory = freshDirectory('csv')
      writeFileSync(join(directory, 'bad.csv'), 'id,name,quantity,price\nA1,"一行\n二行",1,2.00\nA1,悪い,not-number,1.2\n')

      const result = await interactive('csv', ['import --csv-file bad.csv', 'problems', 'export'], { cwd: directory })

      assert.equal(result.status, 1)
      assert.equal(result.stdout, [
        '有効な行数: 1', '検証エラー数: 3',
        '- 行: 4', '  内容: ID「A1」は2行目と重複しています',
        '- 行: 4', '  内容: 数量は安全な非負整数です',
        '- 行: 4', '  内容: 価格は非負の小数2桁です',
        '',
      ].join('\n'))
      assert.match(result.stderr, /unavailable/)
    })

    test('--out で結果をファイルへ書き、既にあるファイルは上書きしない', async () => {
      const directory = freshDirectory('csv')
      writeFileSync(join(directory, 'sample.csv'), VALID_CSV)

      const result = await interactive('csv', ['import --csv-file sample.csv', 'export --out out.csv', 'export --out out.csv'], { cwd: directory })

      assert.equal(result.status, 1)
      assert.equal(readFileSync(join(directory, 'out.csv'), 'utf8'), 'id,name,quantity,price,total\r\nA1,りんご,2,120.50,241.00\r\nB2,"茶, 特選",1,330.00,330.00\r\n')
      assert.equal(result.stdout, '有効な行数: 2\n検証エラー数: 0\nout.csv へ書き出しました\n')
      assert.match(result.stderr, /out\.csv へ書き出せませんでした: すでにファイルがあります/)
    })

    test('上限を超えるファイルは実行前に拒否され、取り込み済みの行は変わらない', async () => {
      const directory = freshDirectory('csv')
      writeFileSync(join(directory, 'sample.csv'), VALID_CSV)
      writeFileSync(join(directory, 'huge.csv'), 'x'.repeat(1_000_001))

      const result = await interactive('csv', ['import --csv-file sample.csv', 'import --csv-file huge.csv', 'rows'], { cwd: directory })

      assert.equal(result.status, 1)
      assert.match(result.stderr, /失敗（invalid_input）: 入力が正しくありません\n {2}--csv: 1000000バイト以下にしてください/)
      assert.equal(result.stdout, [
        '有効な行数: 2', '検証エラー数: 0',
        '- ID: A1', '  名前: りんご', '  数量: 2', '  単価: 120.50', '  合計: 241.00',
        '- ID: B2', '  名前: 茶, 特選', '  数量: 1', '  単価: 330.00', '  合計: 330.00',
        '',
      ].join('\n'))
    })

    test('無いファイルを指定すると、実行せずに失敗する', async () => {
      const result = await cli('csv', ['import', '--csv-file', join(freshDirectory('csv'), 'missing.csv')])

      assert.equal(result.status, 1)
      assert.match(result.stderr, /読めませんでした: ファイルがありません/)
    })
  })

  describe('job', () => {
    test('開始から完了まで、進捗を要素ごとに順に表示する', async () => {
      const result = await cli('job', ['start', '--count', '2'])

      assert.equal(result.status, 0, result.stderr)
      assert.deepEqual(result.stdout.trim().split('\n\n'), [
        'ジョブID: job-1\n完了: 0\n件数: 2\n状態: 実行中',
        'ジョブID: job-1\n完了: 1\n件数: 2\n状態: 実行中',
        'ジョブID: job-1\n完了: 2\n件数: 2\n状態: 完了',
      ])
    })

    test('対話モードで、進行中のジョブへ中断を要求すると、ワーカーが応じて cancelled で終わる', async () => {
      const result = await interactive('job', ['start --count 5 &', 'request-cancellation --job job-1'])

      assert.equal(result.status, 0, result.stderr)
      assert.match(result.stdout, /ジョブID: job-1\n完了: 0\n件数: 5\n状態: 中断済み\n$/)
      assert.equal(result.stdout.includes('状態: 完了'), false)
    })

    test('範囲外の件数は、実行せずに失敗する', async () => {
      const result = await cli('job', ['start', '--count', '11'])

      assert.equal(result.status, 1)
      assert.equal(result.stdout, '')
      assert.match(result.stderr, /^失敗（invalid_input）: 入力が正しくありません\n {2}--count: /)
    })
  })
})
