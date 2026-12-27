/**
 * 試し書き: アダプターが、ものを指す入力の条件（コアの describe の表現の refs にある、宣言の条件と、関数の条件の説明文）を写すことの仕様。
 * cli は、ヘルプの、その引数の説明に、人が読める文で添える（宣言の条件の文のあとに、説明文）。webmcp は、ツールの説明に同じ文を添え、入力のスキーマは、そのまま載せる。
 * rest は、OpenAPI の入力のスキーマを、そのまま載せる（宣言の条件は x-entity-condition、説明文は description と x-entity-check）。
 * 条件に合わないものを指して断られたときは、どのアダプターも、コアのエラー（コアが作った文言と、どの入力のものが、どの条件に合わないか）を、そのまま伝える。待ち受けは 127.0.0.1 だけ。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, check, operation, present, state } from '../core/index.js'
import { choice, entity, fields, id, ref } from '../schema/zod.js'
import { cli } from './cli.js'
import { rest } from './rest.js'
import { webmcp } from './webmcp.js'
import { runCli } from './arranged.fixture.js'
import { conditionNote } from './condition.js'

const file = entity('file', fields({
  id: id('ファイルID'),
  kind: z.string().meta({ title: '種類' }),
  status: choice('状態', { ready: '使える', failed: '失敗', removed: '削除済み' }),
  owner: z.string().nullable().meta({ title: '持ち主' }),
  locked: z.boolean().meta({ title: '固定' }),
  sizeInBytes: z.int().min(0).meta({ title: '大きさ' }),
}))

/** ファイル（もの）の一覧と、条件の違う、ファイルを指す操作を持つ定義。listTo を空にすると、ファイルを含む状態が、だれにも見えない */
const shelf = app('shelf', (/** @type {{ listTo?: readonly ('person' | 'agent' | 'machine')[] | null }} */ { listTo = null } = {}) => {
  const stored = [
    { id: 'f1', kind: 'image/png', status: 'ready', owner: null, locked: false, sizeInBytes: 10 },
    { id: 'f2', kind: 'text/plain', status: 'failed', owner: 'alice', locked: true, sizeInBytes: 0 },
    { id: 'f3', kind: 'image/gif', status: 'ready', owner: null, locked: false, sizeInBytes: 0 },
    { id: 'f4', kind: 'image/gif', status: 'removed', owner: null, locked: false, sizeInBytes: 0 },
  ]
  /** @param {string} name @param {string} label @param {z.ZodType} pointing */
  const onFile = (name, label, pointing) => present(operation(name, { input: fields({ file: pointing }), changes: [file], run: () => {} }), { name: label })
  present(state('files', z.array(file), { read: () => stored }), { name: 'ファイル', to: listTo })
  onFile('show', '画像として見る', ref(file, 'ファイル', z.object({ kind: z.string().startsWith('image/') })))
  onFile('retry', 'やり直す', ref(file, 'ファイル', z.object({ status: z.enum(['failed', 'removed']) })))
  onFile('claim', '持ち主になる', ref(file, 'ファイル', z.object({ owner: z.null(), locked: z.literal(false) })))
  onFile('release', '手放す', ref(file, 'ファイル', z.object({ owner: z.string() })))
  onFile('shrink', '小さくする', ref(file, 'ファイル', z.object({ sizeInBytes: z.int().min(1) })))
  // 宣言の条件と、関数の条件（「〜なら、〜」は、形を狭めるだけでは書けない）
  onFile('publish', '公開する', ref(file, 'ファイル', z.object({ status: z.literal('ready') }), check('画像なら、中身がある', (found) => !found.kind.startsWith('image/') || found.sizeInBytes > 0)))
  onFile('rename', '名前を変える', ref(file, 'ファイル'))
})

/** @type {import('./rest.js').RestAdapter[]} */
const servers = []
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())) })

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string>} 待ち受けた URL */
async function serve(definition) {
  const server = rest()
  servers.push(server)
  await server.mount(definition)
  return /** @type {string} */ (server.url())
}

/** @param {import('node:test').TestContext} t @param {import('../core/app.js').Definition} definition @returns {Promise<import('./webmcp.js').Tool[]>} 登録されたツール */
async function register(t, definition) {
  /** @type {import('./webmcp.js').Tool[]} */
  const tools = []
  const adapter = webmcp({ modelContext: { registerTool: async (tool) => { tools.push(tool) } } })
  await adapter.mount(definition)
  t.after(adapter.close)
  return tools
}

/** @param {string} help @param {string} command @returns {string | undefined} ヘルプの、そのコマンドの、引数 --file の説明の行 */
const fileNoteOf = (help, command) => help.split('\n\n').find((block) => block.startsWith(`${command} `))?.split('\n').map((line) => line.trim()).find((line) => line.startsWith('--file:'))

describe('アダプターと、ものを指す入力の条件', () => {
  describe('cli: ヘルプの、ものを指す引数の説明', () => {
    test('条件が、項目の表示名と、選択肢の表示名で、人が読める文になって添えられる（等しい・どれか・ある・無い・〜で始まる）', async () => {
      const help = (await runCli(cli, shelf({}), [])).stdout

      assert.deepEqual(['show', 'retry', 'claim', 'release'].map((command) => fileNoteOf(help, command)), [
        '--file: ファイル（files にあるもの。条件: 種類 が image/ で始まる）',
        '--file: ファイル（files にあるもの。条件: 状態 が 失敗・削除済み のどれか）',
        '--file: ファイル（files にあるもの。条件: 持ち主 が無い、固定 が false）',
        '--file: ファイル（files にあるもの。条件: 持ち主 がある）',
      ])
    })

    test('条件の無い引数の説明は、変わらない', async () => {
      assert.equal(fileNoteOf((await runCli(cli, shelf({}), [])).stdout, 'rename'), '--file: ファイル（files にあるもの）')
    })

    test('数の範囲の条件も、文になる', async () => {
      assert.equal(fileNoteOf((await runCli(cli, shelf({}), [])).stdout, 'shrink'), '--file: ファイル（files にあるもの。条件: 大きさ が 1 以上）')
    })

    test('関数の条件は、宣言の条件の文のあとに、説明文が並ぶ', async () => {
      assert.equal(fileNoteOf((await runCli(cli, shelf({}), [])).stdout, 'publish'), '--file: ファイル（files にあるもの。条件: 状態 が 使える、画像なら、中身がある）')
    })

    test('そのものを含む状態が見えない呼び出し元には、項目の名前で、条件だけが添えられる', async () => {
      assert.equal(fileNoteOf((await runCli(cli, shelf({ listTo: ['machine'] }), [])).stdout, 'claim'), '--file: ファイル（条件: owner が無い、locked が false）')
    })

    test('条件に合わないものを指して実行すると、失敗の文言の次の行に、どの引数のものの、どの項目が合わないかが出て、終了コードは 1 になる', async () => {
      const result = await runCli(cli, shelf({}), ['show', '--file', 'f2'])

      assert.deepEqual([result.stdout, result.exitCode], ['', 1])
      assert.equal(result.stderr, '失敗（unavailable）: 指したものは、条件「種類 が image/ で始まる」に合いません\n  --file.kind: 条件「種類 が image/ で始まる」に合いません\n')
    })

    test('関数の条件に合わないもの、宣言の条件にも関数の条件にも合わないものを指すと、どの引数のものが、どの条件に合わないかが、1行ずつ出る', async () => {
      const checked = await runCli(cli, shelf({}), ['publish', '--file', 'f3'])
      const both = await runCli(cli, shelf({}), ['publish', '--file', 'f4'])

      assert.equal(checked.stderr, '失敗（unavailable）: 指したものは、条件「画像なら、中身がある」に合いません\n  --file: 条件「画像なら、中身がある」に合いません\n')
      assert.equal(both.stderr, '失敗（unavailable）: 指したものは、条件「状態 が 使える」「画像なら、中身がある」に合いません\n  --file.status: 条件「状態 が 使える」に合いません\n  --file: 条件「画像なら、中身がある」に合いません\n')
      assert.deepEqual([checked.exitCode, both.exitCode], [1, 1])
    })
  })

  describe('webmcp: ツールの説明と、入力のスキーマ', () => {
    test('説明の、ものを指す入力の所に、cli と同じ文の条件が添えられ、入力のスキーマには、条件の JSON Schema が、独自キーで載っている', async (t) => {
      const tools = await register(t, shelf({}))
      const tool = tools.find((candidate) => candidate.name === 'shelf_retry')

      assert.equal(tool?.description, 'やり直す（file は file の id（shelf_files が返すもの。条件: 状態 が 失敗・削除済み のどれか））')
      assert.deepEqual(/** @type {any} */ (tool?.inputSchema).properties.file, {
        type: 'string', minLength: 1, title: 'ファイル', 'x-entity-ref': 'file',
        'x-entity-condition': { type: 'object', properties: { status: { type: 'string', enum: ['failed', 'removed'] } }, required: ['status'] },
      })
    })

    test('関数の条件は、説明に、説明文が並び、入力のスキーマの、その項目の description と、目印の独自キー x-entity-check に、説明文が出る', async (t) => {
      const tool = (await register(t, shelf({}))).find((candidate) => candidate.name === 'shelf_publish')

      assert.equal(tool?.description, '公開する（file は file の id（shelf_files が返すもの。条件: 状態 が 使える、画像なら、中身がある））')
      assert.deepEqual(/** @type {any} */ (tool?.inputSchema).properties.file, {
        type: 'string', minLength: 1, title: 'ファイル', 'x-entity-ref': 'file',
        'x-entity-condition': { type: 'object', properties: { status: { type: 'string', const: 'ready' } }, required: ['status'] },
        description: '画像なら、中身がある', 'x-entity-check': ['画像なら、中身がある'],
      })
    })

    test('条件の無い入力の説明と、入力のスキーマは、変わらない', async (t) => {
      const tool = (await register(t, shelf({}))).find((candidate) => candidate.name === 'shelf_rename')

      assert.equal(tool?.description, '名前を変える（file は file の id（shelf_files が返すもの））')
      assert.deepEqual(Object.keys(/** @type {any} */ (tool?.inputSchema).properties.file), ['type', 'minLength', 'title', 'x-entity-ref'])
    })

    test('条件に合わないものを指して呼ぶと、コアのエラーが、合わない所（issues）と一緒に、そのまま返る', async (t) => {
      const tool = (await register(t, shelf({}))).find((candidate) => candidate.name === 'shelf_claim')

      const result = await tool?.execute({ file: 'f2' })

      assert.ok(result !== undefined && !result.ok)
      assert.deepEqual([result.error.code, result.error.message, result.error.issues?.map((issue) => issue.path)], [
        'unavailable', '指したものは、条件「持ち主 が無い」「固定 が false」に合いません', [['file', 'owner'], ['file', 'locked']],
      ])
    })

    test('関数の条件に合わないものを指して呼ぶと、どの入力の、どの説明文の条件かが、issues に入って返る', async (t) => {
      const tool = (await register(t, shelf({}))).find((candidate) => candidate.name === 'shelf_publish')

      assert.deepEqual(await tool?.execute({ file: 'f4' }), {
        ok: false,
        error: {
          code: 'unavailable',
          message: '指したものは、条件「状態 が 使える」「画像なら、中身がある」に合いません',
          issues: [
            { path: ['file', 'status'], message: '条件「状態 が 使える」に合いません', narrowing: { key: 'status', kind: 'equals', value: 'ready' } },
            { path: ['file'], message: '条件「画像なら、中身がある」に合いません', check: '画像なら、中身がある' },
          ],
        },
      })
    })
  })

  describe('rest: OpenAPI の入力のスキーマと、断るときの本文', () => {
    test('ものを指す入力の項目に、条件の JSON Schema が、独自キー x-entity-condition で載り、条件の無い入力には載らない', async () => {
      const document = await (await fetch(`${await serve(shelf({}))}/openapi.json`)).json()
      /** @param {string} name */
      const pointing = (name) => document.paths[`/operations/${name}`].post.requestBody.content['application/json'].schema.properties.file

      assert.deepEqual(pointing('show')['x-entity-condition'], { type: 'object', properties: { kind: { type: 'string', format: 'starts_with', pattern: '^image\\/.*' } }, required: ['kind'] })
      assert.deepEqual(pointing('claim')['x-entity-condition'], { type: 'object', properties: { owner: { type: 'null' }, locked: { type: 'boolean', const: false } }, required: ['owner', 'locked'] })
      assert.equal('x-entity-condition' in pointing('rename'), false)
    })

    test('関数の条件の説明文は、ものを指す入力の項目の description と、目印の独自キー x-entity-check に出る。条件の無い入力には、どちらも出ない', async () => {
      const document = await (await fetch(`${await serve(shelf({}))}/openapi.json`)).json()
      /** @param {string} name */
      const pointing = (name) => document.paths[`/operations/${name}`].post.requestBody.content['application/json'].schema.properties.file

      assert.deepEqual([pointing('publish').description, pointing('publish')['x-entity-check'], pointing('publish')['x-entity-condition'].properties], ['画像なら、中身がある', ['画像なら、中身がある'], { status: { type: 'string', const: 'ready' } }])
      assert.deepEqual(['description' in pointing('show'), 'x-entity-check' in pointing('show'), 'x-entity-check' in pointing('rename')], [false, false, false])
    })

    test('条件に合わないものを指すと、409 で、コアのエラーが、合わない所（issues）と一緒に、本文に返る', async () => {
      const url = await serve(shelf({}))

      const response = await fetch(`${url}/operations/release`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file: 'f1' }) })
      const body = await response.json()

      assert.equal(response.status, 409)
      assert.deepEqual([body.error.code, body.error.message, body.error.issues.map((/** @type {{ path: unknown }} */ issue) => issue.path)], [
        'unavailable', '指したものは、条件「持ち主 がある」に合いません', [['file', 'owner']],
      ])
    })

    test('関数の条件に合わないものを指すと、409 で、説明文を使った文言と、どの入力の、どの説明文の条件かが、本文に返る', async () => {
      const url = await serve(shelf({}))

      const response = await fetch(`${url}/operations/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file: 'f3' }) })

      assert.deepEqual([response.status, await response.json()], [409, {
        error: { code: 'unavailable', message: '指したものは、条件「画像なら、中身がある」に合いません', issues: [{ path: ['file'], message: '条件「画像なら、中身がある」に合いません', check: '画像なら、中身がある' }] },
      }])
    })
  })

  describe('条件を、人が読める文にする関数', () => {
    test('条件の無い入力は、空の文字になる', () => {
      assert.equal(conditionNote({ entity: 'file', many: false }, []), '')
    })

    test('関数の条件だけの入力は、説明文だけが並ぶ', () => {
      assert.equal(conditionNote({ entity: 'file', many: false, checks: ['期限の前', '空きがある'] }, []), '条件: 期限の前、空きがある')
    })

    test('空でない、という条件は、空でない、と読める', () => {
      const condition = { type: 'object', properties: { kind: { type: 'string', minLength: 1 } }, required: ['kind'] }

      assert.equal(conditionNote({ entity: 'file', many: false, condition }, shelf({}).connect({ kind: 'person', client: null, identity: null }).describe()), '条件: 種類 が空でない')
    })
  })
})
