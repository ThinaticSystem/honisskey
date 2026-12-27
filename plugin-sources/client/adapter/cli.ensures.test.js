/**
 * cli アダプターが、語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、導いたもの（排他な操作の組）を、ヘルプと実行に写すことの仕様。
 * 確かめ済みの印は、値を取らない引数（--yes）。1回の実行では、印が無ければ、問いの文を添えて断る（終了コード 4）。対話モードでは、標準入力の次の1行で問う。
 * 語を書いていない操作の出力は、変わらない（前からのテストと、tools/compare-with-before.mjs が確かめる）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present } from '../core/index.js'
import { fields } from '../schema/zod.js'
import { cli } from './cli.js'
import { runCli } from './arranged.fixture.js'
import { library, worldOf } from './ensures.fixture.js'

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string[]>} ヘルプの、空行で区切った、ひとかたまりずつ（字下げを除く） */
const helpBlocks = async (definition) => (await runCli(cli, definition, [])).stdout.split('\n\n').map((block) => block.split('\n').map((line) => line.trim()).join('\n'))
/** @param {readonly string[]} blocks @param {string} command */
const blockOf = (blocks, command) => blocks.find((block) => block.split(/[\s\n]/)[0] === command)

describe('cli アダプターと、済むと成り立つこと・確かめ・重み', () => {
  describe('基本', () => {
    test('ヘルプ: 済むと成り立つことを、条件と同じ言い方で出し、排他な操作の組の相手を、コマンドの名前で出す。重みは、言葉で出す', async () => {
      const blocks = await helpBlocks(library(worldOf()))

      assert.equal(blockOf(blocks, 'borrow'), [
        'borrow --book <本（book） の id>',
        '借りる',
        '--book: 本（books にあるもの。条件: 貸し出し中 が false）',
        '済むと、--book に指したものは、貸し出し中 が true',
        'どちらか一方だけ実行できるコマンド: give-back（貸し出し中 について）',
        '主な操作',
      ].join('\n'))
    })

    test('ヘルプ: 確かめを宣言した操作は、使い方に [--yes] を持ち、問いの文と、印の説明を出す', async () => {
      const blocks = await helpBlocks(library(worldOf()))

      assert.equal(blockOf(blocks, 'give-back'), [
        'give-back --book <本（book） の id> [--yes]',
        '返す',
        '--book: 本（books にあるもの。条件: 貸し出し中 が true）',
        '済むと、--book に指したものは、貸し出し中 が false',
        'どちらか一方だけ実行できるコマンド: borrow（貸し出し中 について）',
        '実行の前に確かめる: 本を返しますか？',
        '--yes: 確かめを済ませたものとして実行する（対話モードでは、付けなければ、問う）',
      ].join('\n'))
    })

    test('1回の実行: 印なしで呼ぶと、実行せずに、問いの文と、印の渡し方を添えて断る。終了コードは 4', async () => {
      const world = worldOf()
      const definition = library(world)

      const result = await runCli(cli, definition, ['--interactive'], { stdin: 'books\ngive-back --book b2 &\n' })
      const once = await runCli(cli, definition, ['give-back', '--book', 'b2'])

      // 段 3 の 追 4 で、期待を変えた（前は、1回の実行は、一覧を読んでいないので unresolved_reference）。コアが、先に、一覧を読むので、1回の実行でも、問いに届く
      // （対話モードの、待たずに進める行は、問わない）
      const asked = '確かめが要ります（confirmation_required）: 実行の前に、確かめが要ります\n  問い: 本を返しますか？\n  実行するなら、--yes を付けます\n'
      assert.deepEqual([once.stderr, once.exitCode], [asked, 4])
      assert.equal(result.stderr, asked)
      assert.equal(result.exitCode, 4)
      assert.equal(world.calls.includes('giveBack b2'), false)
    })

    test('--yes を付けると、実行する', async () => {
      const world = worldOf()

      const result = await runCli(cli, library(world), ['--interactive'], { stdin: 'books\ngive-back --book b2 --yes\n' })

      assert.equal(result.stderr, '')
      // 段 4a の 減 2 で、期待を変えた（前は、知らせが、読み直しのあと、「完了しました」より後に出た）。読んだ一覧が、古くなったことは、通知が届いた時点で、知らせる（読み直しは、しない）
      assert.equal(result.stdout.includes('続き（--after）: あり（次は --after b3）\n知らせ: books が変わりました\n完了しました\n'), true)
      assert.equal(world.calls.filter((call) => call === 'books').length, 1, '一覧は、読み直さない')
      assert.equal(world.lent.has('b2'), false)
    })
  })

  describe('通常: 対話モードの問い', () => {
    test('印なしで呼ぶと、問いの文を出して、次の1行を答えとして読む。y なら実行する', async () => {
      const world = worldOf()

      const result = await runCli(cli, library(world), ['--interactive'], { stdin: 'books\ngive-back --book b2\ny\n' })

      assert.equal(result.stderr, '')
      // 段 4a の 減 2 で、期待を変えた（読んだ一覧が、古くなったことの知らせが、「完了しました」より先に出る）
      assert.equal(result.stdout.includes('確かめ: 本を返しますか？（y で実行。ほかは、やめる）\n知らせ: books が変わりました\n完了しました\n'), true)
      assert.equal(world.lent.has('b2'), false)
      assert.equal(result.exitCode, 0)
    })

    test('y でも yes でもない答えは、やめる。実行せず、失敗にもしない（終了コード 0）', async () => {
      const world = worldOf()

      const result = await runCli(cli, library(world), ['--interactive'], { stdin: 'books\ngive-back --book b2\nn\ngive-back --book b2\n' })

      // 2つ目の問いは、答えの行が無い（入力が尽きた）ので、やめる
      assert.equal(result.stdout.split('\n').filter((line) => line === 'やめました').length, 2)
      assert.deepEqual([result.stderr, result.exitCode, world.lent.has('b2')], ['', 0, true])
    })

    test('断られる呼び出しには、問わない（もう済んでいる、が先）。答えの行は、読まない', async () => {
      const world = worldOf()

      const result = await runCli(cli, library(world), ['--interactive'], { stdin: 'books\ngive-back --book b1\nbooks\n' })

      assert.equal(result.stderr, '済んでいます（already_done）: 指したものは、もう「貸し出し中 が false」です\n')
      assert.equal(result.stdout.includes('確かめ:'), false)
      assert.equal(result.exitCode, 3)
      assert.deepEqual(world.calls, ['books', 'books'])
    })

    test('入力による確かめ: 問いの文が返る入力のときだけ、問う。ヘルプは「入力による」', async () => {
      const world = worldOf()
      const definition = library(world)

      const result = await runCli(cli, definition, ['--interactive'], { stdin: 'books\ndiscard --book b1\ndiscard --book b3\nyes\n' })

      assert.equal(result.stdout.split('\n').filter((line) => line.startsWith('確かめ:')).join('\n'), '確かめ: 珍しい本本3を捨てますか？（y で実行。ほかは、やめる）')
      assert.deepEqual(world.calls.filter((call) => call.startsWith('discard')), ['discard b1', 'discard b3'])
      assert.equal(blockOf(await helpBlocks(definition), 'discard')?.split('\n').slice(-3).join('\n'), '実行の前に確かめることがある（入力による）\n--yes: 確かめを済ませたものとして実行する（対話モードでは、付けなければ、問う）\n危険な操作')
    })
  })

  describe('特殊', () => {
    test('排他な操作の組: 借りたあと、もう1度借りると、「済んでいます」と伝える（終了コード 3）。一覧が、貸し出し中かを持つので、読みに行かない', async () => {
      const world = worldOf()

      const result = await runCli(cli, library(world), ['--interactive'], { stdin: 'books\nborrow --book b1\nborrow --book b1\n' })

      assert.equal(result.stderr, '済んでいます（already_done）: 指したものは、もう「貸し出し中 が true」です\n')
      assert.equal(result.exitCode, 3)
      assert.deepEqual(world.calls.filter((call) => call.startsWith('lending')), [])
    })
  })

  describe('異常', () => {
    test('確かめを宣言していない操作に --yes を付けると、使い方の誤り', async () => {
      const result = await runCli(cli, library(worldOf()), ['--interactive'], { stdin: 'books\nborrow --book b1 --yes\n' })

      assert.equal(result.stderr, '使い方の誤り: --yes の値がありません\n')
    })

    test('--yes を2度付けると、使い方の誤り', async () => {
      const result = await runCli(cli, library(worldOf()), ['give-back', '--yes', '--book', 'b2', '--yes'])

      assert.equal(result.stderr, '使い方の誤り: --yes が二度渡されています\n')
    })

    test('確かめを宣言した操作が、yes という入力を持つと、mount のときの例外', async () => {
      const clashing = app('clashing', () => {
        present(operation('wipe', { input: fields({ yes: z.string().optional() }), changes: [], confirm: '消しますか？', run: () => {} }), { name: '消す' })
      })(undefined)

      await assert.rejects(runCli(cli, clashing, []), /wipe の入力 yes は、確かめ済みの印 --yes と重なります/)
    })
  })
})
