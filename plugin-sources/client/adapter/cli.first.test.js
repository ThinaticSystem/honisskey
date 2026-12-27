/**
 * cli アダプターが、先に済ませる操作（コアの describe の表現と、断るときのエラーの first）を、
 * 先に実行するコマンドとして、ヘルプと失敗の文言に写すことの仕様。
 * コマンドの名前への変換（ハイフン区切り）は cli が行う。先に済ませる操作の無い操作の出力は、変わらない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, derived, operation, present, state } from '../core/index.js'
import { cli } from './cli.js'
import { arranged, chain, diamond, plain, runCli, unconfiguredMisskey } from './arranged.fixture.js'

const NOTE = '先に実行するコマンド'

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string[]>} ヘルプの、空行で区切った、ひとかたまりずつ */
const helpBlocks = async (definition) => (await runCli(cli, definition, [])).stdout.split('\n\n')
/** @param {readonly string[]} blocks @param {string} command @returns {string | undefined} そのコマンドのかたまり（字下げを除く） */
const blockOf = (blocks, command) => blocks.map((block) => block.split('\n').map((line) => line.trim()).join('\n')).find((block) => block.split(/[\s\n]/)[0] === command)

describe('cli アダプターと、先に済ませる操作', () => {
  describe('基本', () => {
    test('csv のヘルプ: export の説明の行に、先に実行するコマンドとして import が添えられ、import には添えられない', async () => {
      const blocks = await helpBlocks(plain.csv())

      assert.equal(blockOf(blocks, 'export'), `export [--out <パス>]\nCSVを出力 — 検証済みの変換結果をCSV本文として出力する\n${NOTE}: import`)
      assert.equal(blockOf(blocks, 'import'), 'import (--csv <文字列> | --csv-file <パス>)\nCSVを検証 — CSV本文を取り込み、行番号付きで検証する\n--csv: CSV本文')
    })

    test('csv: 取り込みの前に export を実行すると、失敗の文言の次の行に、先に実行するコマンドとして import が添えられ、終了コードは 1 になる', async () => {
      const result = await runCli(cli, plain.csv(), ['export'])

      assert.deepEqual(result, { stdout: '', stderr: `失敗（unavailable）: いまはこの操作を実行できません\n  ${NOTE}: import\n`, exitCode: 1 })
    })
  })

  describe('通常', () => {
    test('misskey（接続設定の前）: post を実行すると、失敗の文言に、先に実行するコマンドとして configure が出る', async () => {
      const result = await runCli(cli, unconfiguredMisskey(), ['post', '--text', 'x'])

      assert.deepEqual(result, { stdout: '', stderr: `失敗（unavailable）: いまはこの操作を実行できません\n  ${NOTE}: configure\n`, exitCode: 1 })
    })

    test('misskey のヘルプ: post・reload・react・read-notifications の説明の行に、先に実行するコマンドとして configure が出て、configure と状態には出ない', async () => {
      for (const definition of [unconfiguredMisskey(), arranged.misskey(), plain.misskey()]) {
        const blocks = await helpBlocks(definition)

        for (const command of ['post', 'reload', 'react', 'read-notifications']) {
          assert.equal(blockOf(blocks, command)?.split('\n').at(-1), `${NOTE}: configure`, command)
        }
        assert.equal(blocks.filter((block) => block.includes(NOTE)).length, 4)
        assert.equal(blockOf(blocks, 'configure')?.includes(NOTE), false)
      }
    })

    test('連なり: publish を実行すると review が、review を実行すると draft が、先に実行するコマンドとして出る', async () => {
      const definition = chain(undefined)

      assert.match((await runCli(cli, definition, ['publish'])).stderr, new RegExp(`\\n {2}${NOTE}: review\\n$`))
      assert.match((await runCli(cli, definition, ['review'])).stderr, new RegExp(`\\n {2}${NOTE}: draft\\n$`))
    })

    test('ひし形: 先に済ませる操作が2つあると、コマンドの名前（ハイフン区切り）にして、宣言の順に「、」で並べる', async () => {
      const definition = diamond(undefined)

      assert.equal((await runCli(cli, definition, ['report'])).stderr, `失敗（unavailable）: いまはこの操作を実行できません\n  ${NOTE}: load-a、load-b\n`)
      assert.equal(blockOf(await helpBlocks(definition), 'report')?.split('\n').at(-1), `${NOTE}: load-a、load-b`)
    })

    test('対話モード: 断られたあと、添えられたコマンドを同じセッションで実行すると、元のコマンドが実行できる', async () => {
      const result = await runCli(cli, chain(undefined), ['--interactive'], { stdin: 'review\ndraft\nreview\n' })

      assert.equal(result.stderr, `失敗（unavailable）: いまはこの操作を実行できません\n  ${NOTE}: draft\n`)
      assert.equal(result.stdout, '完了しました\n完了しました\n')
    })
  })

  describe('特殊（先に済ませる操作の無い操作の出力は、変わらない）', () => {
    /** 実行条件が、状態に依らない操作（gate）と、状態に依るが、その状態を変える操作が見えない操作（orphan）を持つアプリ */
    const loose = app('loose', () => {
      const flag = state('flag', z.boolean(), { read: () => false })
      present(operation('gate', { when: derived([], () => false), changes: [], run: () => {} }), { name: '状態に依らない条件' })
      present(operation('orphan', { when: derived([flag], ([value]) => value), changes: [], run: () => {} }), { name: '変える操作の無い条件' })
      present(operation('flip', { changes: [flag], run: () => {} }), { to: ['agent'], name: 'エージェントだけが変える' })
    })

    test('実行条件が状態に依らない操作と、先に済ませる操作が見えない操作を断るときは、失敗の文言が1行だけになる', async () => {
      for (const command of ['gate', 'orphan']) {
        assert.equal((await runCli(cli, loose(undefined), [command])).stderr, '失敗（unavailable）: いまはこの操作を実行できません\n', command)
      }
    })

    test('先に済ませる操作の無い操作だけの定義（job・reservation と、上のアプリ）のヘルプには、先に実行するコマンドの行が無く、見えない操作の名前も出ない', async () => {
      for (const definition of [plain.job(), plain.reservation(), arranged.job(), arranged.reservation(), loose(undefined)]) {
        const help = (await runCli(cli, definition, [])).stdout

        assert.ok(help.length > 0)
        assert.equal(help.includes(NOTE), false)
        assert.equal(help.includes('flip'), false)
      }
    })

    test('入力の誤り（invalid_input）の失敗には、先に実行するコマンドを添えない', async () => {
      const result = await runCli(cli, plain.csv(), ['export', '--out', 'x', '--unknown', 'y'])

      assert.equal(result.stderr.includes(NOTE), false)
      assert.equal(result.exitCode, 1)
    })
  })
})
