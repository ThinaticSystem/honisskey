/**
 * cli アダプターが、配置（session.arrange()）をヘルプの章と順に写すことの仕様。
 * 変わるのはヘルプだけで、コマンドの名前・引数・実行時の出力は、関係を付けない定義と同じになる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, group, operation, present, relations, reread, state } from '../core/index.js'
import { cli } from './cli.js'
import { arranged, chain, derivedHolder, gated, plain, runCli, unconfiguredMisskey } from './arranged.fixture.js'

const INTERACTIVE = `--interactive
    標準入力から1行に1コマンドを読み、同じ実行コンテクストで順に実行する。行末に & を付けたコマンドは、終わるのを待たずに次の行へ進む。help の1行は、その時点のヘルプを出す
`

/** @param {import('../core/app.js').Definition} definition */
const helpOf = async (definition) => (await runCli(cli, definition, [])).stdout

describe('cli アダプターと配置', () => {
  describe('基本: ヘルプは、区画ごとの章になる', () => {
    test('接続設定を保存済みの misskey: 章は タイムライン・通知・接続 の順で、役目を果たし終えた接続の章が後になり（章は畳まない）、状態に付く操作は、状態のコマンドの下に字下げして続き、接続設定が済むまで使えない操作には、先に実行するコマンドが添えられる', async () => {
      assert.equal(await helpOf(arranged.misskey()), `misskey

タイムライン

  post --text <文字列>
      投稿する — ノートを投稿する
      --text: 本文
      先に実行するコマンド: configure

  timeline
      ソーシャルTL（状態）

    reload
        再読み込み — ソーシャルTLを読み直す
        先に実行するコマンド: configure

    react --note <note の id> --reaction <文字列>
        リアクションを付ける
        --note: ノート（timeline にあるもの）
        --reaction: リアクション（絵文字または :shortcode:）
        先に実行するコマンド: configure

通知

  notifications
      通知（状態）

    read-notifications
        通知を読む — 通知を既読化せず読む
        先に実行するコマンド: configure

接続

  configure --host <URL>
      接続設定 — 接続先とAPIキーを保存する
      --host: インスタンスURL
      APIキー は、標準入力の次の1行から読む

  client-configuration
      接続先（状態）

${INTERACTIVE}`)
    })

    test('接続設定の前の misskey: 章は 接続・タイムライン・通知 の順で、待たれている接続の章が先になる', async () => {
      const help = await helpOf(unconfiguredMisskey())

      assert.deepEqual(help.split('\n').filter((line) => /^\S/.test(line)), ['misskey', '接続', 'タイムライン', '通知', '--interactive'])
      assert.match(help, /^misskey\n\n接続\n\n {2}configure --host <URL>\n {6}接続設定 — 接続先とAPIキーを保存する\n/)
    })

    test('job: 状態に付く状態も、元の状態のコマンドの下に続き、主な操作は、強調されないものも、present の順が後でも章の先頭に出る（結果が、ものである操作には、その行が添えられる）', async () => {
      assert.equal(await helpOf(arranged.job()), `job

ジョブの作業

  start --count <整数 1〜10>
      開始 — 模擬ジョブを開始する
      --count: 件数
      結果: job。渡せるコマンド: request-cancellation --job、retry --job

  jobs
      ジョブ一覧（状態）

    running-count
        実行中の件数（状態）

    request-cancellation --job <job の id>
        中断を要求
        --job: ジョブ（jobs にあるもの。条件: 状態 が 実行中）

    retry --job <job の id>
        再試行 — 失敗または中断済みのジョブと同じ件数で、新しいジョブを開始する
        --job: ジョブ（jobs にあるもの。条件: 状態 が 失敗・中断済み のどれか）
        結果: job。渡せるコマンド: request-cancellation --job、retry --job

言語の設定

  set-language --language <ja|en>
      言語を変更 — 表示名の言語を切り替える
      --language: 言語（ja = 日本語、en = English）

  language
      表示の言語（状態）

${INTERACTIVE}`)
    })

    test('reservation: 名前を省いたまとまりの章は、借りた名前（一覧の名前）を章の名前に使い、空き枠・自分の予約 の順で、ものの操作は、そのものを含む一覧のコマンドの下に続く（結果が、ものである操作には、その行が添えられる）', async () => {
      assert.equal(await helpOf(arranged.reservation()), `reservation

空き枠

  slots
      空き枠（状態）

    reserve --slot <slot の id> --quantity <整数 1以上>
        仮予約する
        --slot: 枠（slots にあるもの）
        --quantity: 数量
        結果: reservation。渡せるコマンド: cancel --reservation

自分の予約

  reservations
      自分の予約（状態）

    cancel --reservation <reservation の id>
        自分の予約を取消
        --reservation: 予約（reservations にあるもの。条件: 状態 が 仮予約中、どれにも合わない）
        結果: reservation。渡せるコマンド: cancel --reservation

${INTERACTIVE}`)
    })
  })

  describe('通常: 変わるのはヘルプだけ', () => {
    test('どの題でも、ヘルプに出るコマンドの行（名前と引数）の集まりは、関係を付けない定義と同じになる', async () => {
      /** @param {string} help 字下げを除いた行の、そろえた並び */
      const lines = (help) => help.split('\n').map((line) => line.trim()).filter((line) => line !== '').toSorted()
      for (const title of ['misskey', 'job', 'reservation']) {
        const zoneNames = arranged[title]().connect({ kind: 'person', client: null, identity: null }).arrange().map((zone) => zone.name)
        const withRelations = lines(await helpOf(arranged[title]()))

        assert.deepEqual(withRelations, [...lines(await helpOf(plain[title]())), ...zoneNames].toSorted(), title)
      }
    })

    test('misskey: 対話モードで 再読み込み → TL → 投稿 → 通知を読む → 通知 を行うと、標準出力・標準エラー・終了コードが、関係を付けない定義と同じになる', async () => {
      const lines = ['reload', 'timeline', 'post --text "区画からの投稿"', 'timeline', 'read-notifications', 'notifications', 'client-configuration', 'react --note missing --reaction x'].join('\n')

      const withRelations = await runCli(cli, arranged.misskey(), ['--interactive'], { stdin: lines })
      const without = await runCli(cli, plain.misskey(), ['--interactive'], { stdin: lines })

      assert.match(withRelations.stdout, /投稿者: me\n {2}本文: 区画からの投稿/)
      assert.match(withRelations.stderr, /失敗（unresolved_reference）/)
      assert.deepEqual(withRelations, without)
    })

    test('job と reservation: 一回実行の標準出力・標準エラー・終了コードが、関係を付けない定義と同じになる', async () => {
      for (const [title, argv] of [
        ['job', ['start', '--count', '2']], ['job', ['running-count']], ['job', ['start', '--count', '99']], ['job', ['set-language', '--language', 'en']],
        ['reservation', ['reserve', '--slot', 'morning', '--quantity', '2']], ['reservation', ['slots']], ['reservation', ['cancel', '--reservation', 'none']],
      ]) {
        const withRelations = await runCli(cli, arranged[title](), argv, { identity: 'alpha' })

        assert.ok(withRelations.stdout !== '' || withRelations.stderr !== '', argv.join(' '))
        assert.deepEqual(withRelations, await runCli(cli, plain[title](), argv, { identity: 'alpha' }), argv.join(' '))
      }
    })

    test('misskey: 対話モードで接続設定を実行してから help の1行を出すと、接続の章が、先頭から最後へ移る', async () => {
      /** @param {string} stdout ヘルプに出た章の名前。出た順 */
      const chapters = (stdout) => stdout.split('\n').filter((line) => ['接続', 'タイムライン', '通知'].includes(line))

      const before = await runCli(cli, unconfiguredMisskey(), ['--interactive'], { stdin: 'help' })
      const after = await runCli(cli, unconfiguredMisskey(), ['--interactive'], { stdin: 'configure --host https://example.social\nplaceholder\nhelp' })

      assert.deepEqual([chapters(before.stdout), chapters(after.stdout)], [['接続', 'タイムライン', '通知'], ['タイムライン', '通知', '接続']])
      assert.deepEqual([after.stderr, after.exitCode], ['', 0])
    })

    test('どの呼び出し元にも見える区画でも、前提の操作を実行してから help の1行を出すと、章の順が入れ替わる', async () => {
      const result = await runCli(cli, gated(undefined), ['--interactive'], { stdin: 'help\nprepare\nhelp' })

      assert.deepEqual(result.stdout.split('\n').filter((line) => ['作業', '準備'].includes(line)), ['準備', '作業', '作業', '準備'])
    })

    test('前提が連なる定義（公開は審査が、審査は下書きが済むまで使えない。present は 公開・審査・下書き の順）: 章は、先に済ませる側から 下書き・審査・公開 の順に並び、下書きを実行してから help の1行を出すと、待たれている審査の章が先頭になる', async () => {
      const result = await runCli(cli, chain(undefined), ['--interactive'], { stdin: 'help\ndraft\nhelp' })

      assert.deepEqual((await helpOf(chain(undefined))).split('\n').filter((line) => /^\S/.test(line)), ['chain', '下書き', '審査', '公開', '--interactive'])
      assert.deepEqual(result.stdout.split('\n').filter((line) => ['公開', '審査', '下書き'].includes(line)), ['下書き', '審査', '公開', '審査', '公開', '下書き'])
      assert.deepEqual([result.stderr, result.exitCode], ['', 0])
    })

    test('job: 対話モードで言語を切り替えてから help の1行を出すと、章の名前も、切り替えた言語になる', async () => {
      const result = await runCli(cli, arranged.job(), ['--interactive'], { stdin: 'set-language --language en\nhelp' })

      assert.match(result.stdout, /^job\n\nJob work\n\n {2}start --count <整数 1〜10>\n {6}Start — Start a simulated job\n/m)
      assert.match(result.stdout, /^Language settings\n\n {2}set-language /m)
      assert.equal(result.stdout.includes('ジョブの作業'), false)
    })
  })

  describe('特殊', () => {
    /** 状態と、それを読み直す操作と、どこにも付かない操作2つ。まとまりに入れるのは一部だけ */
    const mixed = app('mixed', () => {
      const list = state('list', z.array(z.string()), { read: () => [] })
      const refresh = operation('refresh', { changes: [reread(list)], run: () => {} })
      const first = operation('first', { changes: [list], run: () => {} })
      const second = operation('second', { changes: [list], run: () => {} })
      present(first, { name: '一つ目' })
      present(list, { name: '一覧' })
      present(refresh, { name: '読み直す' })
      present(second, { name: '二つ目' })
    })

    test('名前の無い区画のコマンドは、章にせず、字下げなしで並び、付いたコマンドだけが一段下がる', async () => {
      assert.equal(await helpOf(relations(mixed, () => {})(undefined)), `mixed

first
    一つ目

list
    一覧（状態）

  refresh
      読み直す

second
    二つ目

${INTERACTIVE}`)
    })

    test('名前を省いたまとまりが、操作1つから名前を借りると、その操作の名前が章の名前になる', async () => {
      const help = await helpOf(relations(mixed, (a) => { group([a.second]) })(undefined))

      assert.match(help, /\n\n二つ目\n\n {2}second\n {6}二つ目\n\n--interactive/)
    })

    test('名前を省いて、借りる先も無いまとまりは、章にせず、字下げなしで並ぶ', async () => {
      const help = await helpOf(relations(mixed, (a) => { group([a.first, a.second]) })(undefined))

      assert.deepEqual(help.split('\n').filter((line) => /^\S/.test(line)), ['mixed', 'first', 'second', 'list', '--interactive'])
    })

    test('名前のある区画と、名前の無い区画が混ざると、区画の順に、章と、章にしないコマンドが並ぶ', async () => {
      const help = await helpOf(relations(mixed, (a) => { group([a.list, a.refresh], { name: '\u001b[31m一覧の章' }) })(undefined))

      assert.equal(help, `mixed

first
    一つ目

second
    二つ目

\uFFFD[31m一覧の章

  list
      一覧（状態）

    refresh
        読み直す

${INTERACTIVE}`, '章の名前の制御文字は、置き換えて出す')
    })

    test('ものを含む一覧が、別の状態に付いている定義: ものの操作は、ヘルプから消えず、区画のコマンド（どこにも付かない操作が1つなので、主な操作として先頭）として、字下げなしで並び、実行できる', async () => {
      const definition = derivedHolder(undefined)

      assert.equal(await helpOf(definition), `derivedHolder

choose --row <kept-row の id>
    選ぶ
    --row: 行（kept にあるもの）

stock
    在庫（状態）

  kept
      残す行（状態）

picked
    選んだ行（状態）

${INTERACTIVE}`)
      assert.deepEqual(await runCli(cli, definition, ['choose', '--row', 'row-2']), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    })

    test('関係を付けない定義（csv）のヘルプには、章が無く、コマンドが字下げなしで present の順に並ぶ', async () => {
      const help = await helpOf(plain.csv())

      assert.match(help, /^csv\n\nimport \(--csv <文字列> \| --csv-file <パス>\)\n/)
      assert.deepEqual(help.split('\n').filter((line) => /^ {1,3}\S/.test(line)), [], '字下げが1〜3個の行（章の中のコマンド）が無い')
    })
  })
})
