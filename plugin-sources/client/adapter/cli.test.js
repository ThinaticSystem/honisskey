import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, multiline, operation, present, secret, state } from '../core/index.js'
import { choice, entity, fields, id, ref } from '../schema/zod.js'
import { cli } from './cli.js'
import { job } from '../app/job/app.js'
import * as zodSchemas from '../app/job/schema.zod.js'
import * as valibotSchemas from '../app/job/schema.valibot.js'
import * as arktypeSchemas from '../app/job/schema.arktype.js'
import { csv } from '../app/csv/app.js'

const VALID_CSV = 'id,name,quantity,price\nA1,りんご,2,120.50\n'

/** はじめから text の内容で閉じた、偽の標準入力。hidden には、readLine が「表示しない」指定で呼ばれたかが順に入る */
const fakeStdin = (text = '') => {
  let buffer = text
  const hidden = []
  return {
    hidden,
    port: {
      readLine: async (options = {}) => {
        hidden.push(options.hidden === true)
        if (buffer === '') return null
        const index = buffer.indexOf('\n')
        const line = index === -1 ? buffer : buffer.slice(0, index)
        buffer = index === -1 ? '' : buffer.slice(index + 1)
        return line
      },
      readAll: async () => {
        const all = buffer
        buffer = ''
        return all
      },
    },
  }
}

/** 偽のポートでコマンドを最後まで実行する */
const run = async (definition, argv, { stdin = '', files = {} } = {}) => {
  const input = fakeStdin(stdin)
  const result = { stdout: '', stderr: '', exitCode: 0, written: {}, hidden: input.hidden }
  await cli({
    argv,
    stdin: input.port,
    stdout: { write: (text) => { result.stdout += text } },
    stderr: { write: (text) => { result.stderr += text } },
    readFile: async (path) => {
      if (!Object.hasOwn(files, path)) throw new Error('ファイルがありません')
      return files[path]
    },
    writeFile: async (path, text) => { result.written[path] = text },
    setExitCode: (code) => { result.exitCode = code },
  }).mount(definition)
  return result
}

/** 一歩がすぐ終わるワーカーの job */
const instantJob = (schemas = zodSchemas) => {
  let sequence = 0
  return job({ worker: { step: async () => 'advanced' }, nextId: () => `job-${++sequence}`, schemas })
}

/** 決定的な模擬ワーカーの job。job-1 は中断の要求が来るまで進まず、ほかのジョブは一歩がすぐ終わる */
const scriptedJob = (schemas) => {
  let sequence = 0
  const step = (jobId, signal) => (jobId === 'job-1'
    ? new Promise((resolve) => { signal.addEventListener('abort', () => resolve('cancelled'), { once: true }) })
    : Promise.resolve('advanced'))
  return job({ worker: { step }, nextId: () => `job-${++sequence}`, schemas })
}

const payment = z.discriminatedUnion('method', [
  z.object({ method: z.literal('card'), number: z.string().meta({ title: 'カード番号' }) }).meta({ title: 'カード払い' }),
  z.object({ method: z.literal('bank'), account: z.string().meta({ title: '口座' }), memo: z.string().optional() }).meta({ title: '銀行振込' }),
])

/** 秘密、variant、選択肢、省ける項目、null を渡せる必須の項目、ファイルで渡せる文字列を持つ、試し用のアプリ */
const probe = app('probe', () => {
  /** @type {Record<string, unknown>[]} */
  const calls = []
  const items = [{ id: 'a', size: 'large' }]
  const size = choice('大きさ', { small: '小', large: '大' })
  const item = entity('item', fields({ id: id('ID'), size }))
  const list = state('items', z.array(item), { read: () => items })
  present(list, { name: '品物' })
  present(state('lastPayment', payment.meta({ title: '支払い' }), { read: () => ({ method: 'bank', account: '123', memo: null }) }), { name: '直近の支払い' })
  present(state('calls', z.array(z.record(z.string(), z.string())), { read: () => calls }), { name: '呼び出し' })
  present(operation('signIn', {
    input: z.object({ userName: z.string().meta({ title: '利用者名' }), accessToken: z.string().min(1).meta({ title: 'アクセストークン', ...secret }) }),
    changes: [],
    yields: z.object({ userName: z.string().meta({ title: '利用者名' }), accessToken: z.string().meta({ ...secret }), length: z.int().meta({ title: '鍵の長さ' }) }),
    run: ({ userName, accessToken }) => ({ userName, accessToken, length: accessToken.length }),
  }), { name: 'サインイン' })
  present(operation('pay', {
    input: z.object({ payment: payment.meta({ title: '支払い方法' }), size: size.optional(), urgent: z.boolean().optional() }),
    changes: [],
    yields: z.object({ payment, size: size.nullable(), urgent: z.boolean().nullable() }),
    run: (input) => ({ payment: input.payment, size: input.size ?? null, urgent: input.urgent ?? null }),
  }), { name: '支払う' })
  present(operation('pick', { input: fields({ item: ref(item, '品物') }), changes: [], yields: z.string(), run: ({ item }) => item.id }), { name: '選ぶ' })
  present(operation('tag', { input: z.object({ label: z.string().nullable() }), changes: [], yields: z.string(), run: ({ label }) => String(label) }), { name: '札を付ける' })
  present(operation('note', {
    input: z.object({ bodyText: z.string().meta({ title: '本文', contentMediaType: 'text/plain', ...multiline }) }),
    changes: [],
    yields: z.string().meta({ contentMediaType: 'text/plain' }),
    run: ({ bodyText }) => bodyText.toUpperCase(),
  }), { name: 'メモ' })
})

describe('cli アダプター', () => {
  describe('ヘルプ', () => {
    test('引数なしで実行すると、名前はハイフン区切り、表示名は title と present の name で出る', async () => {
      const { stdout, exitCode } = await run(instantJob(), [])

      assert.match(stdout, /^job\n\nstart --count <整数 1〜10>\n    開始 — 模擬ジョブを開始する\n    --count: 件数\n/)
      assert.match(stdout, /\nrequest-cancellation --job <job の id>\n    中断を要求\n    --job: ジョブ（jobs にあるもの。条件: 状態 が 実行中）\n/)
      assert.match(stdout, /\nrunning-count\n    実行中の件数（状態）\n/)
      assert.match(stdout, /\nset-language --language <ja\|en>\n    言語を変更 — 表示名の言語を切り替える\n    --language: 言語（ja = 日本語、en = English）\n/)
      assert.equal(exitCode, 0)
    })

    test('対話モードで言語を en に変えてから help を打つと、表示名が英語になる', async () => {
      const { stdout } = await run(instantJob(), ['--interactive'], { stdin: 'set-language --language en\nhelp\n' })

      assert.match(stdout, /\nstart --count <整数 1〜10>\n    Start — Start a simulated job\n    --count: Count\n/)
      assert.match(stdout, /\nrequest-cancellation --job <job の id>\n    Request cancellation\n    --job: Job（jobs にあるもの。条件: Status が Running）\n/)
      assert.match(stdout, /\n    --job: Job（jobs にあるもの。条件: Status が Failed・Cancelled のどれか）\n/)
      assert.doesNotMatch(stdout, /開始|件数|ジョブ/)
    })

    test('秘密の入力は引数に出ず、標準入力から読むと書かれる。ファイルで渡せる入力と結果には、ファイルの引数が出る', async () => {
      const { stdout } = await run(probe(), [])

      assert.match(stdout, /\nsign-in --user-name <文字列>\n    サインイン\n    --user-name: 利用者名\n    アクセストークン は、標準入力の次の1行から読む\n/)
      assert.match(stdout, /\nnote \(--body-text <文字列> \| --body-text-file <パス>\) \[--out <パス>\]\n    メモ\n/)
    })

    test('variant の入力は、見分ける項目の値と、パターンの表示名と項目を出す。省ける入力（required に無い項目）は角括弧で囲み、null を渡せるだけの必須の入力は囲まれない', async () => {
      const { stdout } = await run(probe(), [])

      assert.match(stdout, /\npay --payment <JSON> \[--size <small\|large>\] \[--urgent <true\|false>\]\n/)
      assert.match(stdout, /\ntag --label <文字列>\n/)
      assert.match(stdout, /    --payment: 支払い方法（method で見分ける: "card" = カード払い \{ number \}、"bank" = 銀行振込 \{ account, memo\? \}）\n/)
      assert.match(stdout, /    --size: 大きさ（small = 小、large = 大）\n/)
    })
  })

  describe('状態の表示', () => {
    test('一覧は項目の表示名で、選択肢の値は表示名で出る', async () => {
      const { stdout } = await run(instantJob(), ['--interactive'], { stdin: 'start --count 1\njobs\nrunning-count\n' })

      assert.match(stdout, /- ジョブID: job-1\n  完了: 1\n  件数: 1\n  状態: 完了\n0\n$/)
    })

    test('言語を en に変えると、同じ状態が英語の表示名で出る', async () => {
      const { stdout } = await run(instantJob(), ['--interactive'], { stdin: 'start --count 1\nset-language --language en\njobs\nlanguage\n' })

      assert.match(stdout, /- Job ID: job-1\n  Completed: 1\n  Count: 1\n  Status: Completed\nEnglish\n$/)
    })

    test('variant の値は、パターンの表示名と、そのパターンの項目を出す', async () => {
      const { stdout } = await run(probe(), ['last-payment'])

      assert.equal(stdout, '銀行振込\n口座: 123\nmemo: （なし）\n')
    })

    test('状態に引数を付けると、使い方の誤りになる', async () => {
      const { stderr, exitCode } = await run(probe(), ['items', '--id', 'a'])

      assert.equal(stderr, '使い方の誤り: items は状態なので、引数を取りません\n')
      assert.equal(exitCode, 1)
    })
  })

  describe('操作の実行', () => {
    test('ハイフン区切りの引数は宣言の項目名に戻り、整数は数として渡る', async () => {
      const { stdout, exitCode } = await run(instantJob(), ['start', '--count', '2'])

      assert.equal(stdout, 'ジョブID: job-1\n完了: 0\n件数: 2\n状態: 実行中\n\nジョブID: job-1\n完了: 1\n件数: 2\n状態: 実行中\n\nジョブID: job-1\n完了: 2\n件数: 2\n状態: 完了\n')
      assert.equal(exitCode, 0)
    })

    test('結果の無い操作は「完了しました」と出る', async () => {
      const { stdout } = await run(instantJob(), ['set-language', '--language', 'en'])

      assert.equal(stdout, '完了しました\n')
    })

    test('variant の入力は JSON で渡し、結果は選択肢もパターンも表示名で出る', async () => {
      const { stdout, stderr } = await run(probe(), ['pay', '--payment', '{"method":"card","number":"4242"}', '--size', 'large', '--urgent', 'true'])

      assert.equal(stderr, '')
      assert.equal(stdout, 'payment:\n  カード払い\n  カード番号: 4242\n大きさ: 大\nurgent: true\n')
    })

    test('省ける入力を省いて実行できる', async () => {
      const { stdout, stderr } = await run(probe(), ['pay', '--payment', '{"method":"card","number":"4242"}'])

      assert.equal(stderr, '')
      assert.equal(stdout, 'payment:\n  カード払い\n  カード番号: 4242\n大きさ: （なし）\nurgent: （なし）\n')
    })

    test('ref の入力は ID で渡す', async () => {
      assert.equal((await run(probe(), ['pick', '--item', 'a'])).stdout, 'a\n')
      assert.equal((await run(probe(), ['pick', '--item', 'zzz'])).stderr, '失敗（unresolved_reference）: 指定した項目は、一覧にありません\n')
    })
  })

  describe('ファイル指定', () => {
    test('--項目-file で渡したパスの中身が入力になる', async () => {
      const { stdout, exitCode } = await run(csv(undefined), ['import', '--csv-file', 'in.csv'], { files: { 'in.csv': VALID_CSV } })

      assert.equal(stdout, '有効な行数: 1\n検証エラー数: 0\n')
      assert.equal(exitCode, 0)
    })

    test('パスに - を渡すと、標準入力の全文が入力になる', async () => {
      const { stdout } = await run(csv(undefined), ['import', '--csv-file', '-'], { stdin: VALID_CSV })

      assert.equal(stdout, '有効な行数: 1\n検証エラー数: 0\n')
    })

    test('--out を渡すと、結果を画面へ出さずにファイルへ書く', async () => {
      const { stdout, written } = await run(probe(), ['note', '--body-text', 'abc', '--out', 'out.txt'])

      assert.deepEqual(written, { 'out.txt': 'ABC' })
      assert.equal(stdout, 'out.txt へ書き出しました\n')
    })

    test('読めないパス、値とファイルの両方、ファイルで受け取れない結果への --out は、使い方の誤りになる', async () => {
      assert.equal((await run(probe(), ['note', '--body-text-file', 'nope.txt'])).stderr, '使い方の誤り: nope.txt を読めませんでした: ファイルがありません\n')
      assert.equal((await run(probe(), ['note', '--body-text', 'a', '--body-text-file', 'b'])).stderr, '使い方の誤り: --body-text と --body-text-file は、どちらか一方だけを渡します\n')
      assert.equal((await run(probe(), ['pick', '--item', 'a', '--out', 'x'])).stderr, '使い方の誤り: この操作の結果は、--out では受け取れません\n')
    })

    test('入力の項目名が、別の項目のファイル指定の引数と重なるアプリは、mount が例外になる', async () => {
      const clashing = app('clash', () => {
        present(operation('send', { input: z.object({ body: z.string().meta({ contentMediaType: 'text/plain' }), bodyFile: z.string() }), changes: [], run: () => {} }), { name: '送る' })
      })

      await assert.rejects(run(clashing(undefined), []), /send の入力 bodyFile は、body のファイル指定 --body-file と重なります/)
    })
  })

  describe('秘密の入力', () => {
    test('標準入力の次の1行から、表示しない指定で読み、結果の writeOnly の項目は出力に出ない', async () => {
      const { stdout, stderr, hidden } = await run(probe(), ['sign-in', '--user-name', 'me'], { stdin: 'TOKEN-12345\n' })

      assert.equal(stdout, '利用者名: me\n鍵の長さ: 11\n')
      assert.deepEqual(hidden, [true])
      assert.doesNotMatch(stdout + stderr, /TOKEN-12345/)
    })

    test('引数で渡すと使い方の誤りになり、渡した値は出力に出ず、標準入力も読まない', async () => {
      const { stdout, stderr, exitCode, hidden } = await run(probe(), ['sign-in', '--user-name', 'me', '--access-token', 'TOKEN-12345'], { stdin: 'x\n' })

      assert.equal(stderr, '使い方の誤り: --access-token は引数では渡せません。標準入力の次の1行から読みます\n')
      assert.equal(stdout, '')
      assert.deepEqual(hidden, [])
      assert.equal(exitCode, 1)
    })

    test('標準入力が尽きていると、読めなかったと伝える', async () => {
      const { stderr } = await run(probe(), ['sign-in', '--user-name', 'me'])

      assert.equal(stderr, '使い方の誤り: アクセストークン を標準入力から読めませんでした\n')
    })
  })

  describe('誤りの伝え方', () => {
    test('検証エラーは、ハイフン区切りの引数名とライブラリの文言で標準エラーへ出て、終了コードが 1 になる', async () => {
      const { stdout, stderr, exitCode } = await run(instantJob(), ['start', '--count', '99'])

      assert.equal(stderr, '失敗（invalid_input）: 入力が正しくありません\n  --count: Too big: expected number to be <=10\n')
      assert.equal(stdout, '')
      assert.equal(exitCode, 1)
    })

    test('入れ子の検証エラーは、引数名に続けて中の位置を出す', async () => {
      const { stderr } = await run(probe(), ['pay', '--payment', '{"method":"card","number":1}'])

      assert.match(stderr, /^失敗（invalid_input）: 入力が正しくありません\n  --payment\.number: /)
    })

    test('整数に十進表記でない値を渡すと、実行の前に invalid_input になる', async () => {
      const { stderr } = await run(instantJob(), ['start', '--count', 'two'])

      assert.equal(stderr, '失敗（invalid_input）: 入力が正しくありません\n  --count: 整数を十進表記で渡します\n')
    })

    test('必須の引数を省くと、ライブラリの文言で invalid_input になる', async () => {
      const { stderr } = await run(instantJob(), ['start'])

      assert.equal(stderr, '失敗（invalid_input）: 入力が正しくありません\n  --count: Invalid input: expected number, received undefined\n')
    })

    test('存在しない名前は、渡した文字列を写さずに伝える', async () => {
      const { stderr, exitCode } = await run(instantJob(), ['requestCancellation'])

      assert.equal(stderr, '使い方の誤り: その名前の操作も状態もありません\n')
      assert.equal(exitCode, 1)
    })

    test('宣言に無い引数と、値の無い引数は、使い方の誤りになる', async () => {
      assert.equal((await run(instantJob(), ['start', '--count', '1', '--speed', '2'])).stderr, '使い方の誤り: --speed という引数はありません\n')
      assert.equal((await run(instantJob(), ['start', '--count'])).stderr, '使い方の誤り: --count の値がありません\n')
    })

    test('実行条件を満たさない操作は unavailable になり、先に済ませる操作があれば、先に実行するコマンドが添えられる', async () => {
      const { stderr } = await run(csv(undefined), ['export'])

      assert.equal(stderr, '失敗（unavailable）: いまはこの操作を実行できません\n  先に実行するコマンド: import\n')
    })
  })

  describe('対話モード', () => {
    test('行末に & を付けたコマンドは待たずに次の行へ進み、同じセッションの状態が読める', async () => {
      let release = () => {}
      const definition = job({ worker: { step: () => new Promise((resolve) => { release = () => resolve('advanced') }) }, nextId: () => 'job-1', schemas: zodSchemas })
      const pending = run(definition, ['--interactive'], { stdin: 'start --count 1 &\nrunning-count\n' })
      await new Promise((resolve) => { setTimeout(resolve, 20) })
      release()

      const { stdout, exitCode } = await pending

      assert.equal(stdout, '1\nジョブID: job-1\n完了: 0\n件数: 1\n状態: 実行中\n\nジョブID: job-1\n完了: 1\n件数: 1\n状態: 完了\n')
      assert.equal(exitCode, 0)
    })

    test('途中の行が失敗しても続きを実行し、終了コードは 1 になる', async () => {
      const { stdout, stderr, exitCode } = await run(instantJob(), ['--interactive'], { stdin: 'nope\nrunning-count\n' })

      assert.equal(stderr, '使い方の誤り: その名前の操作も状態もありません\n')
      assert.equal(stdout, '0\n')
      assert.equal(exitCode, 1)
    })

    test('引用符で囲んだ値は、空白を含んだ一つの引数になる', async () => {
      const { stdout } = await run(probe(), ['--interactive'], { stdin: 'note --body-text "a b"\n' })

      assert.equal(stdout, 'A B\n')
    })
  })

  describe('3つのライブラリで書いた job', () => {
    const SCRIPT = [
      'help',
      'start --count 2 &',
      'jobs',
      'running-count',
      'request-cancellation --job job-1',
      'retry --job job-1',
      'start --count 99',
      'start',
      'request-cancellation --job job-9',
      'set-language --language fr',
      'set-language --language en',
      'help',
      'jobs',
      'language',
    ].join('\n')
    const play = (schemas) => run(scriptedJob(schemas), ['--interactive'], { stdin: `${SCRIPT}\n` })

    /** 検証エラーの文言はライブラリごとに違うので、失敗の種類と、どの引数かまでを残す */
    const withoutLibraryMessages = (stderr) => stderr.replace(/^( {2}(?:--[a-z-]+(?:\.[^:]+)?|入力)): .*$/gm, '$1')

    test('同じ対話の台本を流すと、標準出力が一字一句一致する', async () => {
      const [zodRun, valibotRun, arktypeRun] = await Promise.all([zodSchemas, valibotSchemas, arktypeSchemas].map(play))

      assert.equal(valibotRun.stdout, zodRun.stdout)
      assert.equal(arktypeRun.stdout, zodRun.stdout)
      assert.deepEqual([zodRun.exitCode, valibotRun.exitCode, arktypeRun.exitCode], [1, 1, 1])
    })

    test('検証エラーは、失敗の種類と、どの引数かまでが一致する', async () => {
      const [zodRun, valibotRun, arktypeRun] = await Promise.all([zodSchemas, valibotSchemas, arktypeSchemas].map(play))
      const expected = [
        '失敗（invalid_input）: 入力が正しくありません\n  --count',
        '失敗（invalid_input）: 入力が正しくありません\n  --count',
        '失敗（unresolved_reference）: 指定した項目は、一覧にありません',
        '失敗（invalid_input）: 入力が正しくありません\n  --language',
        '',
      ].join('\n')

      assert.equal(withoutLibraryMessages(zodRun.stderr), expected)
      assert.equal(withoutLibraryMessages(valibotRun.stderr), expected)
      assert.equal(withoutLibraryMessages(arktypeRun.stderr), expected)
      assert.notEqual(valibotRun.stderr, zodRun.stderr)
    })

    for (const [library, schemas] of [['zod', zodSchemas], ['valibot', valibotSchemas], ['arktype', arktypeSchemas]]) {
      test(`${library} の出力には、日本語のヘルプ、中断と再試行の結果、英語のヘルプと一覧が、この順で入っている`, async () => {
        const { stdout } = await play(schemas)
        const expected = [
          'request-cancellation --job <job の id>\n    中断を要求\n    --job: ジョブ（jobs にあるもの。条件: 状態 が 実行中）\n',
          '- ジョブID: job-1\n  完了: 0\n  件数: 2\n  状態: 実行中\n1\n',
          '完了しました\n',
          'ジョブID: job-1\n完了: 0\n件数: 2\n状態: 中断済み\n',
          'ジョブID: job-2\n完了: 2\n件数: 2\n状態: 完了\n',
          'set-language --language <ja|en>\n    Change language — Switch the language of display names\n    --language: Language（ja = 日本語、en = English）\n',
          '- Job ID: job-1\n  Completed: 0\n  Count: 2\n  Status: Cancelled\n- Job ID: job-2\n  Completed: 2\n  Count: 2\n  Status: Completed\nEnglish\n',
        ]

        let from = 0
        for (const part of expected) {
          const found = stdout.indexOf(part, from)
          assert.notEqual(found, -1, `出力に無いか、順が違います: ${part}`)
          from = found + part.length
        }
      })
    }
  })
})
