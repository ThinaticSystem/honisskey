/**
 * webmcp アダプターが、結果が一覧の項目である操作（コアの describe の表現の itemOf と、結果を渡せる操作）を、ツールの説明に写すことの仕様。
 * 説明の最後に、どの一覧（を読むツール）の項目かと、渡せるツールと入力の項目を添える。ツールの名前への変換（アプリの名前を前に付ける）は webmcp が行う。
 * 結果のスキーマと、結果が一覧の項目でない操作のツールの定義は、変わらない。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { webmcp } from './webmcp.js'
import { ledger, plain, shelved, webmcpSettings } from './arranged.fixture.js'

/**
 * @param {import('node:test').TestContext} t
 * @param {import('../core/app.js').Definition} definition
 * @param {unknown} [settings]
 * @returns {Promise<{ tools: import('./webmcp.js').Tool[], tool: (name: string) => import('./webmcp.js').Tool }>} 登録されたツール
 */
async function register(t, definition, settings = {}) {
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

const NOTE = '結果は'

describe('webmcp アダプターと、結果が一覧の項目である操作', () => {
  describe('基本', () => {
    test('reservation: reserve のツールの説明に、結果が reservation（もの）であることと、reservation_cancel の reservation に渡せることが添えられる', async (t) => {
      const { tool } = await register(t, plain.reservation())

      // 試し書き: 枠と予約は、もの。ものを指す入力の添え書き（どのツールが返すものか、指すものの条件）が、結果の添え書きの前に出る
      assert.equal(tool('reservation_reserve').description, '仮予約する（slot は slot の id（reservation_slots が返すもの））（結果は reservation。渡せるツール: reservation_cancel の reservation）')
      assert.equal(tool('reservation_cancel').description, '自分の予約を取消（reservation は reservation の id（reservation_reservations が返すもの。条件: 状態 が 仮予約中、owner が alpha））（結果は reservation。渡せるツール: reservation_cancel の reservation）')
    })

    test('説明のとおりに、reserve の結果の id を、cancel の reservation に渡して実行できる', async (t) => {
      const { tool } = await register(t, plain.reservation())

      const reserved = /** @type {{ value: { id: string } }} */ (await tool('reservation_reserve').execute({ slot: 'morning', quantity: 1 }))

      assert.deepEqual(await tool('reservation_cancel').execute({ reservation: reserved.value.id }), { ok: true, value: { id: 'hold-1', slot: 'morning', quantity: 1, status: 'cancelled' } })
    })
  })

  describe('通常', () => {
    test('job: start と retry のツールの説明に、結果が job（もの）であることと、渡せるツールが present の順に並び、ほかのツールの説明は変わらない', async (t) => {
      const { tools, tool } = await register(t, plain.job())
      const note = '（結果は job。渡せるツール: job_requestCancellation の job、job_retry の job）'

      assert.equal(tool('job_start').description, `模擬ジョブを開始する${note}`)
      assert.equal(tool('job_retry').description, `失敗または中断済みのジョブと同じ件数で、新しいジョブを開始する（job は job の id（job_jobs が返すもの。条件: 状態 が 失敗・中断済み のどれか））${note}`)
      assert.deepEqual(tools.filter((candidate) => candidate.description.includes(NOTE)).map((candidate) => candidate.name), ['job_start', 'job_retry'])
    })

    test('結果のスキーマは変わらず、value は、一覧のツールの value の要素と同じ形になる', async (t) => {
      const { tool } = await register(t, plain.reservation())
      const reserve = /** @type {{ properties: Record<string, unknown> }} */ (tool('reservation_reserve').outputSchema)
      const list = /** @type {{ properties: { value: { items: unknown } } }} */ (tool('reservation_reservations').outputSchema)

      assert.deepEqual(Object.keys(reserve.properties), ['ok', 'value', 'delivered', 'error'])
      assert.deepEqual(reserve.properties.value, list.properties.value.items)
    })

    test('先に呼ぶツールと、結果が一覧の項目であることの両方がある操作は、先に呼ぶツール、結果の順に添えられ、渡せるツールが無ければ、どの一覧の項目かだけが出る', async (t) => {
      const { tool } = await register(t, shelved(undefined))

      assert.equal(tool('shelved_add').description, '記録を足す（先に呼ぶツール: shelved_open）（結果は shelved_entries の項目）')
    })
  })

  describe('特殊', () => {
    // 第5版までの期待に戻した（第6版では、結果のものの名前 entry と、渡せるツール ledger_pick が出た）。定義は、第6版の形（記録は、もの）のまま。
    // その呼び出し元は、記録の一覧が見えないので、渡しても、断られる（最後の行）。だから、ツールの説明には出さない
    test('一覧が見えない呼び出し元（agent に present していない一覧）のツールの説明には、どの一覧の項目かも、渡せるツールも出ない', async (t) => {
      const { tools, tool } = await register(t, ledger({ listTo: ['person'] }))

      assert.deepEqual(tools.map((candidate) => candidate.name), ['ledger_add', 'ledger_remove', 'ledger_pick'])
      assert.equal(tool('ledger_add').description, '記録を足す')
      assert.equal(JSON.stringify(tools).includes(NOTE), false)
      assert.equal(JSON.stringify(tools).includes('渡せるツール'), false)
      assert.equal(JSON.stringify(tools).includes('ledger_entries'), false, '見えない一覧を読むツールの名前も、出ない')
      assert.deepEqual(await tool('ledger_pick').execute({ entry: 'entry-1' }), { ok: false, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
    })

    test('結果が一覧の項目である操作の無い題（misskey、csv）のツールの定義には、その添え書きが出ない', async (t) => {
      for (const [definition, settings] of [[plain.misskey(), webmcpSettings.misskey], [plain.csv(), {}]]) {
        const { tools } = await register(t, definition, settings)

        assert.ok(tools.length >= 4)
        assert.equal(JSON.stringify(tools).includes(NOTE), false)
      }
    })
  })
})
