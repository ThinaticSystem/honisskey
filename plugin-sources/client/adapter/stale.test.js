/**
 * 古くなった覚えを、知らせるだけで、読み直さないこと（試し書き: 語の一式・段 4a の 減 2・減 4）の、cli の対話モードと、webmcp の仕様。
 * 読んだ状態が、古くなった（操作が変えた、外から知らされた）ら、cli は1行で知らせ、webmcp はツールの説明に添える。どちらも、状態を、読み直さない。
 * 画面（dom の面）は、いま出している状態を、古くなったら、自分で読む。それは、機能ごとの page.test.js（実際のブラウザー）で確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cli } from './cli.js'
import { webmcp } from './webmcp.js'
import { runCli } from './arranged.fixture.js'
import { warehouse, worldOf } from '../core/warehouse.fixture.js'

/**
 * @param {import('node:test').TestContext} t
 * @param {import('../core/app.js').Definition} definition
 * @returns {Promise<(name: string) => import('./webmcp.js').Tool>} 登録されたツール（登録し直しを含めた、いまのもの）を、名前で引く
 */
async function register(t, definition) {
  /** @type {import('./webmcp.js').Tool[]} */
  const tools = []
  const adapter = webmcp({
    modelContext: {
      registerTool: async (tool, { signal }) => {
        tools.push(tool)
        signal.addEventListener('abort', () => { tools.splice(tools.indexOf(tool), 1) })
      },
    },
    identify: () => 'alpha',
  })
  await adapter.mount(definition)
  t.after(adapter.close)
  return (name) => {
    const found = tools.find((candidate) => candidate.name === name)
    assert.ok(found, `${name} が登録されていない`)
    return found
  }
}

/** 待っている Promise と、then の続きを、進める */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0) })

const CHANGED = '（前に読んだあとに、値が変わっています。もう1度読むと、いまの値が返ります）'
const NOTICE = '知らせ: boxes が変わりました\n'

describe('古くなった覚えを、知らせるだけで、読み直さない', () => {
  describe('cli の対話モード', () => {
    test('読んだ一覧を変える操作のあと、1行で知らせる。一覧は、読み直さない。もう1度読むと、いまの値が出る', async () => {
      const world = worldOf()

      const result = await runCli(cli, warehouse(world), ['--interactive'], { stdin: 'boxes\nrename --box b1 --name 朱の箱\nboxes\n', identity: 'alpha' })

      assert.equal(result.stderr, '')
      assert.deepEqual(world.calls, ['boxes', 'rename b1', 'boxes'], '2回目の読みは、利用者が頼んだもの')
      assert.equal(result.stdout.split(NOTICE).length - 1, 1, '知らせは、1行')
      assert.equal(result.stdout.includes(`${NOTICE}完了しました\n- 朱の箱\n`), true)
    })

    test('読んでいない状態が古くなっても、知らせない', async () => {
      const world = worldOf()

      const result = await runCli(cli, warehouse(world), ['--interactive'], { stdin: 'slips\nrename --box b1 --name 朱の箱\n', identity: 'alpha' })

      assert.equal(result.stdout.includes('知らせ: '), false)
      assert.deepEqual(world.calls, ['slips', 'rename b1'])
    })

    test('断られた操作（作者の断り）のあとは、知らせない（何も古くなっていない）', async () => {
      const world = worldOf()
      world.failing = 'refuse'

      const result = await runCli(cli, warehouse(world), ['--interactive'], { stdin: 'boxes\nseal --box b1\n', identity: 'alpha' })

      assert.equal(result.stdout.includes('知らせ: '), false)
      assert.equal(result.stderr.startsWith('失敗（unavailable）: いまは、封をできません\n'), true)
      assert.deepEqual(world.calls, ['boxes', 'seal b1'])
    })
  })

  describe('webmcp', () => {
    test('読んだ一覧を変える操作のあと、読むツールの説明に、値が変わったことを添える。一覧は、読み直さない。もう1度読むと、添えた文が消える', async (t) => {
      const world = worldOf()
      const tool = await register(t, warehouse(world))
      await tool('warehouse_boxes').execute({})
      const before = tool('warehouse_boxes').description

      await tool('warehouse_rename').execute({ box: 'b1', name: '朱の箱' })
      await settle()
      const afterwards = { description: tool('warehouse_boxes').description, calls: [...world.calls] }
      const read = await tool('warehouse_boxes').execute({})
      await settle()

      assert.equal(before.includes(CHANGED), false)
      assert.deepEqual(afterwards, { description: `${before}${CHANGED}`, calls: ['boxes', 'rename b1'] })
      assert.equal(read.ok && 'value' in read && /** @type {{ name: string }[]} */ (read.value)[0].name, '朱の箱')
      assert.equal(tool('warehouse_boxes').description, before)
    })

    test('自分の操作で古くなった覚えに、外からの「古くなった」が重なっても、読まない。説明に添える文は、同じ1つ', async (t) => {
      const world = worldOf()
      const tool = await register(t, warehouse(world))
      await tool('warehouse_boxes').execute({})
      const before = tool('warehouse_boxes').description

      await tool('warehouse_rename').execute({ box: 'b1', name: '朱の箱' })
      world.tells.get('boxes')?.()
      await settle()

      assert.equal(tool('warehouse_boxes').description, `${before}${CHANGED}`)
      assert.deepEqual(world.calls, ['boxes', 'rename b1'])
    })
  })
})
