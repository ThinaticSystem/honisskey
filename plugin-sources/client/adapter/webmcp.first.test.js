/**
 * webmcp アダプターが、先に済ませる操作（コアの describe の表現と、断るときのエラーの first）を写すことの仕様。
 * ツールの説明に、先に呼ぶツールを添える。断るときは、コアのエラーの形のまま返し、error.first だけを、先に呼ぶツールの名前に直す（結果の直下には、first を持たない）。
 * ツールの名前への変換（アプリの名前を前に付ける）は webmcp が行う。先に済ませる操作の無い操作のツールの定義は、変わらない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { webmcp } from './webmcp.js'
import { arranged, chain, diamond, plain, unconfiguredMisskey, webmcpSettings } from './arranged.fixture.js'

/**
 * @param {import('node:test').TestContext} t
 * @param {import('../core/app.js').Definition} definition
 * @param {unknown} [settings]
 * @returns {Promise<{ tools: import('./webmcp.js').Tool[], tool: (name: string) => import('./webmcp.js').Tool }>} 登録されたツール（登録し直しを含めた、いまのもの）
 */
async function register(t, definition, settings = {}) {
  /** @type {import('./webmcp.js').Tool[]} */
  const tools = []
  const adapter = webmcp({
    modelContext: {
      registerTool: async (tool, { signal }) => {
        tools.push(tool)
        signal.addEventListener('abort', () => { tools.splice(tools.indexOf(tool), 1) })
      },
    },
  })
  await adapter.mount(definition, settings)
  t.after(adapter.close)
  return {
    tools,
    tool: (name) => {
      const found = tools.find((candidate) => candidate.name === name)
      assert.ok(found, `${name} が登録されていない`)
      return found
    },
  }
}

const UNAVAILABLE = { code: 'unavailable', message: 'いまはこの操作を実行できません' }
const NAMES = { type: 'array', items: { type: 'string' } }

describe('webmcp アダプターと、先に済ませる操作', () => {
  describe('基本', () => {
    test('csv: export のツールの説明に、先に呼ぶツールとして csv_import が添えられ、import のツールの説明は変わらない', async (t) => {
      const { tool } = await register(t, plain.csv())

      assert.equal(tool('csv_export').description, '検証済みの変換結果をCSV本文として出力する（先に呼ぶツール: csv_import）')
      assert.equal(tool('csv_import').description, 'CSV本文を取り込み、行番号付きで検証する')
    })

    test('csv: 取り込みの前に export のツールを呼ぶと、コアのエラーの形のまま返り、error.first に、先に呼ぶツールの名前が並ぶ（結果の直下に first は無い）', async (t) => {
      const { tool } = await register(t, plain.csv())

      assert.deepEqual(await tool('csv_export').execute({}), { ok: false, error: { ...UNAVAILABLE, first: ['csv_import'] } })
    })
  })

  describe('通常', () => {
    test('先に済ませる操作を持つ操作のツールだけ、結果のスキーマが、error の first（名前の並び）を持ち、どのツールも、結果の直下には first を持たない', async (t) => {
      const { tool } = await register(t, plain.csv())
      const exported = /** @type {{ properties: Record<string, { properties: Record<string, unknown> }> }} */ (tool('csv_export').outputSchema)
      const imported = /** @type {{ properties: Record<string, { properties: Record<string, unknown> }> }} */ (tool('csv_import').outputSchema)

      assert.deepEqual(exported.properties.error.properties.first, NAMES)
      assert.deepEqual([Object.keys(exported.properties), Object.keys(exported.properties.error.properties)], [['ok', 'value', 'error'], ['code', 'message', 'issues', 'first']])
      assert.deepEqual([Object.keys(imported.properties), Object.keys(imported.properties.error.properties)], [['ok', 'value', 'delivered', 'error'], ['code', 'message', 'issues']])
    })

    test('返した結果は、ツールの結果のスキーマの項目だけでできている', async (t) => {
      const { tool } = await register(t, plain.csv())
      const schema = /** @type {{ properties: Record<string, { properties: Record<string, unknown> }> }} */ (tool('csv_export').outputSchema)

      const refused = /** @type {{ error: object }} */ (await tool('csv_export').execute({}))

      assert.deepEqual(Object.keys(refused).filter((key) => !(key in schema.properties)), [])
      assert.deepEqual(Object.keys(refused.error).filter((key) => !(key in schema.properties.error.properties)), [])
    })

    test('ひし形: 先に済ませる操作が2つあると、説明にも、断る結果の error.first にも、ツールの名前にして、宣言の順に並べる', async (t) => {
      const { tool } = await register(t, diamond(undefined))

      assert.equal(tool('diamond_report').description, '集計する（先に呼ぶツール: diamond_loadA、diamond_loadB）')
      assert.deepEqual(await tool('diamond_report').execute({}), { ok: false, error: { ...UNAVAILABLE, first: ['diamond_loadA', 'diamond_loadB'] } })
    })

    test('連なり: 断る結果の error.first に並んだツールを呼んでいくと、元のツールが実行できる', async (t) => {
      const { tool } = await register(t, chain(undefined))

      const refused = /** @type {{ error: { first: string[] } }} */ (await tool('chain_review').execute({}))
      await tool(refused.error.first[0]).execute({})

      assert.deepEqual(refused.error.first, ['chain_draft'])
      assert.deepEqual(await tool('chain_review').execute({}), { ok: true, value: null })
    })

    test('取り込んだ後も、export のツールの説明は、状態に依らず同じままで、ツールは実行できる', async (t) => {
      const { tool } = await register(t, plain.csv())

      await tool('csv_import').execute({ csv: 'id,name,quantity,price\n1,apple,2,1.50\n' })

      assert.equal(tool('csv_export').description, '検証済みの変換結果をCSV本文として出力する（先に呼ぶツール: csv_import）')
      assert.equal(/** @type {{ ok: boolean }} */ (await tool('csv_export').execute({})).ok, true)
    })
  })

  describe('特殊（先に済ませる操作の無い操作のツールは、変わらない）', () => {
    test('misskey（agent、接続設定の前）: configure が見えないので、post のツールを断る結果に first は無く、どのツールの定義にも、先に呼ぶツールが出ない', async (t) => {
      const { tools, tool } = await register(t, unconfiguredMisskey(), webmcpSettings.misskey)

      assert.deepEqual(await tool('misskey_post').execute({ text: 'x' }), { ok: false, error: UNAVAILABLE })
      assert.ok(tools.length >= 6)
      assert.equal(JSON.stringify(tools).includes('先に呼ぶツール'), false)
      assert.equal(JSON.stringify(tools).includes('first'), false)
      assert.equal(JSON.stringify(tools).includes('configure'), false)
    })

    test('job と reservation（関係の有無に依らず）のツールの定義には、先に呼ぶツールも、first も出ない', async (t) => {
      for (const definition of [plain.job(), plain.reservation(), arranged.job(), arranged.reservation()]) {
        const { tools } = await register(t, definition)

        assert.ok(tools.length >= 4)
        assert.equal(JSON.stringify(tools).includes('先に呼ぶツール'), false)
        assert.equal(JSON.stringify(tools).includes('first'), false)
      }
    })
  })
})
