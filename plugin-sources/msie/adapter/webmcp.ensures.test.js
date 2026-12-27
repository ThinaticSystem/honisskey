/**
 * webmcp アダプターが、語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、導いたもの（排他な操作の組）を写すことの仕様。
 * 確かめ済みの印は、ツールの入力では受けない。印を作るのは、利用者に問うポート（options.confirm）だけ。
 * ポートが無ければ、確かめが要る操作は、実行せずに、問いの文を付けた断りを返す。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { webmcp } from './webmcp.js'
import { plain } from './arranged.fixture.js'
import { library, worldOf } from './ensures.fixture.js'

/**
 * @param {import('node:test').TestContext} t
 * @param {import('../core/app.js').Definition} definition
 * @param {import('./webmcp.js').Confirm | null} [confirm] 利用者に問うポート
 * @returns {Promise<(name: string) => import('./webmcp.js').Tool>} 登録されたツールを、名前で引く
 */
async function register(t, definition, confirm = null) {
  /** @type {import('./webmcp.js').Tool[]} */
  const tools = []
  const adapter = webmcp({
    confirm,
    modelContext: {
      registerTool: async (tool, { signal }) => {
        tools.push(tool)
        signal.addEventListener('abort', () => { tools.splice(tools.indexOf(tool), 1) })
      },
    },
  })
  await adapter.mount(definition, {})
  t.after(adapter.close)
  return (name) => {
    const found = tools.find((candidate) => candidate.name === name)
    assert.ok(found, `${name} が登録されていない`)
    return found
  }
}

const ASKED = { code: 'confirmation_required', message: '実行の前に、確かめが要ります', question: '本を返しますか？' }

describe('webmcp アダプターと、済むと成り立つこと・確かめ・重み', () => {
  describe('基本', () => {
    test('ツールの説明に、済むと成り立つことと、どちらか一方だけ呼べるツールと、重みを添える', async (t) => {
      const tool = await register(t, library(worldOf()))

      assert.equal(tool('library_borrow').description, '借りる（book は 本（book） の id（library_books が返すもの。条件: 貸し出し中 が false））'
        + '（済むと、book に指したものは、貸し出し中 が true。どちらか一方だけ呼べるツール: library_giveBack（貸し出し中 について）。主な操作）')
    })

    test('利用者に問うポートが無ければ、確かめが要る操作は、実行せずに、問いの文を付けた断りを返す', async (t) => {
      const world = worldOf()
      const tool = await register(t, library(world))
      await tool('library_books').execute({})

      const asked = await tool('library_giveBack').execute({ book: 'b2' })

      assert.deepEqual(asked, { ok: false, error: ASKED })
      assert.equal(world.lent.has('b2'), true)
    })

    test('ポートが、実行すると返したら、印を付けて呼び直し、実行する。ポートは、問いの文を受け取る', async (t) => {
      const world = worldOf()
      /** @type {string[]} */
      const questions = []
      const tool = await register(t, library(world), (question) => {
        questions.push(question)
        return true
      })
      await tool('library_books').execute({})

      const done = await tool('library_giveBack').execute({ book: 'b2' })

      assert.deepEqual(done, { ok: true, value: null })
      assert.deepEqual(questions, ['本を返しますか？'])
      assert.equal(world.lent.has('b2'), false)
    })
  })

  describe('通常', () => {
    test('ポートが、実行しないと返したら、実行せずに、同じ種類の断りを、利用者が答えたことを言う文言で返す', async (t) => {
      const world = worldOf()
      const tool = await register(t, library(world), async () => false)
      await tool('library_books').execute({})

      const declined = await tool('library_giveBack').execute({ book: 'b2' })

      assert.deepEqual(declined, { ok: false, error: { code: 'confirmation_required', message: '利用者が、実行しないと答えました。実行していません', question: '本を返しますか？' } })
      assert.equal(world.lent.has('b2'), true)
    })

    test('確かめを宣言した操作のツールの説明は、問いの文と、印を入力では渡せないことを言う。結果のスキーマの error は、問いの文を持てる', async (t) => {
      const tool = await register(t, library(worldOf()))
      const giveBack = tool('library_giveBack')

      assert.equal(giveBack.description.endsWith('（済むと、book に指したものは、貸し出し中 が false。どちらか一方だけ呼べるツール: library_borrow（貸し出し中 について）。実行の前に、利用者に確かめる: 本を返しますか？。確かめ済みの印は、入力では渡せない）'), true)
      assert.deepEqual(/** @type {{ properties: { error: { properties: Record<string, unknown> } } }} */ (giveBack.outputSchema).properties.error.properties.question, { type: 'string' })
      assert.equal(Object.hasOwn(/** @type {{ properties: { error: { properties: Record<string, unknown> } } }} */ (tool('library_borrow').outputSchema).properties.error.properties, 'question'), false)
      assert.equal(tool('library_discard').description.endsWith('（実行の前に、利用者に確かめることがある（入力による）。確かめ済みの印は、入力では渡せない。危険な操作）'), true)
    })

    test('草案の、利用者とのやり取りを求める口（client.requestUserInteraction）があれば、その中で問う', async (t) => {
      const world = worldOf()
      /** @type {string[]} */
      const order = []
      const tool = await register(t, library(world), () => {
        order.push('問う')
        return true
      })
      await tool('library_books').execute({})
      const client = {
        requestUserInteraction: async (/** @type {() => unknown} */ callback) => {
          order.push('やり取りの始まり')
          const answered = await callback()
          order.push('やり取りの終わり')
          return answered
        },
      }

      const done = await tool('library_giveBack').execute({ book: 'b2' }, client)

      assert.deepEqual(done, { ok: true, value: null })
      assert.deepEqual(order, ['やり取りの始まり', '問う', 'やり取りの終わり'])
    })

    test('断られる呼び出しには、問わない（もう済んでいる、が先）', async (t) => {
      let asked = 0
      const tool = await register(t, library(worldOf()), () => {
        asked += 1
        return true
      })
      await tool('library_books').execute({})

      const again = await tool('library_giveBack').execute({ book: 'b1' })

      assert.deepEqual(again, { ok: false, error: { code: 'already_done', message: '指したものは、もう「貸し出し中 が false」です' } })
      assert.equal(asked, 0)
    })
  })

  describe('特殊', () => {
    test('入力に、確かめ済みの印らしい項目を書いても、印にならない（宣言に無い項目として、入力の検証で断られる）', async (t) => {
      const world = worldOf()
      const tool = await register(t, library(world))
      await tool('library_books').execute({})

      const result = await tool('library_giveBack').execute({ book: 'b2', confirmed: true })

      assert.equal(result.ok === false && result.error.code, 'invalid_input')
      assert.equal(world.lent.has('b2'), true)
    })

    test('ポートが、真そのもの以外を返したら、実行しない', async (t) => {
      const world = worldOf()
      const tool = await register(t, library(world), /** @type {import('./webmcp.js').Confirm} */ (/** @type {unknown} */ (() => 'yes')))
      await tool('library_books').execute({})

      const result = await tool('library_giveBack').execute({ book: 'b2' })

      assert.equal(result.ok, false)
      assert.equal(world.lent.has('b2'), true)
    })

    test('語を書いていない定義のツールの定義は、足した文も、問いの文の項目も持たない', async (t) => {
      const tool = await register(t, plain.csv())
      const text = JSON.stringify([tool('csv_import'), tool('csv_export')])

      for (const word of ['済むと', 'どちらか一方', '確かめ', 'question', '主な操作', '危険な操作']) assert.equal(text.includes(word), false, word)
    })
  })
})
