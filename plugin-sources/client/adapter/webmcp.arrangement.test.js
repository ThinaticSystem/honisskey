/**
 * webmcp アダプターは、配置を写さない（ツールの定義に、区画や順を表す場所が無い）ことの仕様。
 * 関係を付けた定義で登録されるツールが、関係を付けない定義のものと、定義も実行の結果も同じであることを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { webmcp } from './webmcp.js'
import { arranged, plain, webmcpSettings } from './arranged.fixture.js'

/**
 * @param {import('../core/app.js').Definition} definition
 * @param {unknown} settings
 * @returns {Promise<{ tools: import('./webmcp.js').Tool[], close: () => void }>} 登録されたツール（登録の順）
 */
async function register(definition, settings) {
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
  return { tools, close: adapter.close }
}
/** @param {readonly import('./webmcp.js').Tool[]} tools 関数を除いた、ツールの定義 */
const definitionsOf = (tools) => tools.map(({ execute: _execute, ...tool }) => tool)

describe('webmcp アダプターと配置', () => {
  for (const title of ['misskey', 'job', 'reservation']) {
    test(`${title}: 関係を付けた定義で登録されるツールは、名前・表示名・説明・スキーマ・注記・登録の順のすべてが、関係を付けない定義と同じになる`, async (t) => {
      const withRelations = await register(arranged[title](), webmcpSettings[title])
      const without = await register(plain[title](), webmcpSettings[title])
      t.after(() => {
        withRelations.close()
        without.close()
      })

      assert.ok(without.tools.length >= 4, '比べる中身に、ツールが入っている')
      assert.deepEqual(definitionsOf(withRelations.tools), definitionsOf(without.tools))
    })
  }

  test('ツールの定義に、区画の名前が現れない', async (t) => {
    const { tools, close } = await register(arranged.misskey(), webmcpSettings.misskey)
    t.after(close)

    const text = JSON.stringify(definitionsOf(tools))
    assert.equal(text.includes('ソーシャルTL'), true, '検査の対象に、状態の名前が入っている')
    assert.equal(text.includes('タイムライン'), false)
  })

  test('job: 言語を切り替えたあとに登録し直されるツールも、関係を付けない定義と同じになる', async (t) => {
    const withRelations = await register(arranged.job(), {})
    const without = await register(plain.job(), {})
    t.after(() => {
      withRelations.close()
      without.close()
    })
    /** @param {readonly import('./webmcp.js').Tool[]} tools */
    const switchLanguage = (tools) => tools.find((tool) => tool.name === 'job_setLanguage')?.execute({ language: 'en' })

    assert.deepEqual(await switchLanguage(withRelations.tools), await switchLanguage(without.tools))
    await new Promise((resolve) => { setTimeout(resolve, 50) })

    /** @param {readonly import('./webmcp.js').Tool[]} tools 登録し直しで順が変わるので、名前でそろえる */
    const sorted = (tools) => definitionsOf(tools).toSorted((left, right) => left.name.localeCompare(right.name))
    assert.equal(sorted(without.tools).find((tool) => tool.name === 'job_start')?.title, 'Start')
    assert.deepEqual(sorted(withRelations.tools), sorted(without.tools))
  })

  test('misskey: ツールを実行した結果も、関係を付けない定義と同じになる', async (t) => {
    const withRelations = await register(arranged.misskey(), webmcpSettings.misskey)
    const without = await register(plain.misskey(), webmcpSettings.misskey)
    t.after(() => {
      withRelations.close()
      without.close()
    })
    /** @param {readonly import('./webmcp.js').Tool[]} tools */
    const scenario = async (tools) => {
      /** @param {string} name @param {unknown} [input] */
      const execute = (name, input) => tools.find((tool) => tool.name === name)?.execute(input)
      return [await execute('misskey_reload'), await execute('misskey_timeline'), await execute('misskey_post', { text: 'ツールからの投稿' }), await execute('misskey_timeline')]
    }

    const results = await scenario(withRelations.tools)

    assert.equal(JSON.stringify(results).includes('ツールからの投稿'), true)
    assert.deepEqual(results, await scenario(without.tools))
  })
})
