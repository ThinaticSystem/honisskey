/**
 * cli アダプターが、結果が一覧の項目である操作（コアの describe の表現の itemOf と、結果を渡せる操作）を、ヘルプに写すことの仕様。
 * 試し書き: reservation と job は、結果が、もの（予約、ジョブ）である操作に書き直したので、ものの名前で言う。一覧の項目で言う形は、ledger と shelved で確かめる。
 * その操作の説明の行に、どの一覧の項目か（どのものか）と、渡せるコマンドと引数を添える。コマンドの名前と引数への変換（ハイフン区切り）は cli が行う。
 * 実行の結果の出力と、結果が一覧の項目でない操作の出力は、変わらない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cli } from './cli.js'
import { arranged, ledger, plain, runCli, shelved } from './arranged.fixture.js'

const NOTE = '結果:'

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string[]>} ヘルプの、空行で区切った、ひとかたまりずつ */
const helpBlocks = async (definition) => (await runCli(cli, definition, [])).stdout.split('\n\n')
/** @param {readonly string[]} blocks @param {string} command @returns {string | undefined} そのコマンドのかたまり（字下げを除く） */
const blockOf = (blocks, command) => blocks.map((block) => block.split('\n').map((line) => line.trim()).join('\n')).find((block) => block.split(/[\s\n]/)[0] === command)

describe('cli アダプターと、結果が一覧の項目である操作', () => {
  describe('基本', () => {
    test('reservation のヘルプ: reserve の説明の行に、結果が reservation（もの）であることと、cancel --reservation に渡せることが出る', async () => {
      const blocks = await helpBlocks(plain.reservation())

      assert.equal(blockOf(blocks, 'reserve'), 'reserve --slot <slot の id> --quantity <整数 1以上>\n仮予約する\n--slot: 枠（slots にあるもの）\n--quantity: 数量\n結果: reservation。渡せるコマンド: cancel --reservation')
      assert.equal(blockOf(blocks, 'cancel'), 'cancel --reservation <reservation の id>\n自分の予約を取消\n--reservation: 予約（reservations にあるもの。条件: 状態 が 仮予約中、どれにも合わない）\n結果: reservation。渡せるコマンド: cancel --reservation')
    })
  })

  describe('通常', () => {
    test('job のヘルプ: start と retry の説明の行に、結果が job（もの）であることと、渡せるコマンドが present の順に、ハイフン区切りの名前で出て、ほかのコマンドには出ない', async () => {
      for (const definition of [plain.job(), arranged.job()]) {
        const blocks = await helpBlocks(definition)

        for (const command of ['start', 'retry']) {
          assert.equal(blockOf(blocks, command)?.split('\n').at(-1), '結果: job。渡せるコマンド: request-cancellation --job、retry --job', command)
        }
        assert.equal(blocks.filter((block) => block.includes(NOTE)).length, 2)
      }
    })

    test('渡せるコマンドが無い操作（その一覧を指す入力を持つ操作が無い）には、どの一覧の項目かだけが出て、先に実行するコマンドの行の後に続く', async () => {
      assert.equal(blockOf(await helpBlocks(shelved(undefined)), 'add'), 'add\n記録を足す\n先に実行するコマンド: open\n結果: entries の項目')
      assert.equal(blockOf(await helpBlocks(ledger({})), 'remove'), 'remove\n最後の記録を消す\n結果: entries の項目。渡せるコマンド: pick --entry')
      assert.equal(blockOf(await helpBlocks(plain.reservation()), 'slots')?.includes(NOTE), false, '状態には出ない')
    })

    test('実行の結果の出力は、変わらない（結果の値だけが出る）', async () => {
      const result = await runCli(cli, plain.reservation(), ['reserve', '--slot', 'morning', '--quantity', '1'], { identity: 'alpha' })

      assert.deepEqual(result, { stdout: '予約ID: hold-1\n枠: morning\n数量: 1\n状態: 仮予約中\n', stderr: '', exitCode: 0 })
    })
  })

  describe('特殊', () => {
    // 第5版までの期待に戻した（第6版では、結果のものの名前 entry と、渡せるコマンド pick --entry が出た）。定義は、第6版の形（記録は、もの）のまま。
    // その呼び出し元は、記録の一覧が見えないので、pick に渡しても、断られる（最後の行）。だから、ヘルプには出さない
    test('一覧が見えない呼び出し元（人に present していない一覧）のヘルプには、どの一覧の項目かも、渡せるコマンドも出ない', async () => {
      const definition = ledger({ listTo: ['agent'] })
      const help = (await runCli(cli, definition, [])).stdout

      assert.equal(help.includes(NOTE), false)
      assert.equal(help.includes('渡せるコマンド'), false)
      assert.equal(help.includes('entries'), false, '見えない一覧の名前も、出ない')
      assert.match(help, /^add --title <文字列>\n {4}記録を足す\n {4}--title: 件名\n\n/m, '操作そのものは、出ている')
      assert.deepEqual(await runCli(cli, definition, ['pick', '--entry', 'entry-1']), { stdout: '', stderr: '失敗（unresolved_reference）: 指定した項目は、一覧にありません\n', exitCode: 1 })
    })

    test('結果が一覧の項目である操作の無い題（misskey、csv）のヘルプには、その行が出ない', async () => {
      for (const definition of [plain.misskey(), arranged.misskey(), plain.csv()]) {
        assert.equal((await runCli(cli, definition, [])).stdout.includes(NOTE), false)
      }
    })
  })
})
