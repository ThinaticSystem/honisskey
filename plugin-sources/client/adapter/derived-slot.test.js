/**
 * スキーマの位置の derived を、コアが覚えても、アダプターの出力が、いまの言語のものであることの仕様（core/app.derived-slot.test.js の、出力の側）。
 * 言語を a → b → a と切り替えたあとの、cli の文字と、webmcp のツールの一覧が、初めの a のものと、1 文字も違わない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cli } from './cli.js'
import { webmcp } from './webmcp.js'
import { runCli } from './arranged.fixture.js'
import { desk, worldOf } from '../core/derived-slot.fixture.js'

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string>} ヘルプと、机の上の一覧と、断りの文字 */
const cliTexts = async (definition) => {
  const outputs = [await runCli(cli, definition, []), await runCli(cli, definition, ['memos']), await runCli(cli, definition, ['trim', '--memo', 'm1'])]
  return outputs.map((output) => `${output.stdout}${output.stderr}`).join('\n---\n')
}

describe('スキーマの位置の derived の覚えと、アダプターの出力', () => {
  test('cli: 言語を a → b → a と切り替えたあと、ヘルプ・一覧・断りの文字は、初めの a と同じ（b のあいだは、b の文字）', async () => {
    const world = worldOf('ja')
    const definition = desk(world)
    const japanese = await cliTexts(definition)

    world.language = 'en'
    const english = await cliTexts(definition)
    world.language = 'ja'

    assert.equal(await cliTexts(definition), japanese)
    assert.match(japanese, /メモ「あいうえおか」/)
    assert.match(japanese, /短い（4 文字まで）/)
    assert.match(english, /Memo「あいうえおか」/)
    assert.doesNotMatch(english, /本文|メモID/)
  })

  test('webmcp: 言語を a → b → a と切り替えたあと、ツールの一覧（名前・説明・入力と出力のスキーマ）は、初めの a と同じ', async (t) => {
    const world = worldOf('ja')
    const definition = desk(world)
    const session = definition.connect({ kind: 'agent', client: null, identity: 'alpha' })
    /** @type {import('./webmcp.js').Tool[]} */
    const tools = []
    const adapter = webmcp({
      identify: () => 'alpha',
      modelContext: {
        registerTool: async (tool, { signal }) => {
          tools.push(tool)
          signal.addEventListener('abort', () => { tools.splice(tools.indexOf(tool), 1) })
        },
      },
    })
    await adapter.mount(definition)
    t.after(adapter.close)
    /** ツールの一覧を、名前の順に並べた JSON（execute は、関数なので、入らない） */
    const listed = () => JSON.stringify([...tools].sort((one, other) => one.name.localeCompare(other.name)))
    /** @param {'ja' | 'en'} language 言語を、操作で切り替える（通知が出て、webmcp が、変わったツールを登録し直す） */
    const speak = async (language) => {
      for await (const element of session.invoke('speak', { language })) assert.equal(element.error, undefined)
      // 登録し直しは、通知のあとの、非同期の続き
      await new Promise((resolve) => { setImmediate(resolve) })
    }
    const japanese = listed()

    await speak('en')
    const english = listed()
    await speak('ja')

    assert.equal(listed(), japanese)
    assert.match(japanese, /短い（4 文字まで）/)
    assert.match(english, /Short \(up to 8 letters\)/)
    assert.doesNotMatch(english, /本文|メモID/)
  })
})
