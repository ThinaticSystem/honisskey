/**
 * 呼び出し元のせいの断り（not_permitted）の、cli・rest・webmcp での出方の仕様（試し書き 第6版）。
 * 実行条件（when）の derived が、caller に依っていて偽のとき、コアは、状態のせいの断り（unavailable）と分けて、not_permitted で断る（core/app.caller.test.js）。
 * cli と webmcp は、コアの code と文言を、そのまま伝える。rest は、利用者IDが無ければ 401、あれば 403 にする。
 * 相手は、この場で書いた小さな定義（窓口）だけ。待ち受けは 127.0.0.1。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, caller, derived, operation, present, state } from '../core/index.js'
import { cli } from './cli.js'
import { rest } from './rest.js'
import { webmcp } from './webmcp.js'
import { runCli } from './arranged.fixture.js'

const NOT_PERMITTED = { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' }

/**
 * 窓口。sign は、利用者IDのある呼び出し元だけ。audit は、エージェント（種類）だけ。stamp は、利用者IDがあって、門が開いているあいだ（caller と状態の両方）。
 * pass は、門が開いているあいだ（状態だけ）。unlock が、門を開ける
 */
const desk = app('desk', () => {
  let opened = false
  const gate = state('gate', z.boolean().meta({ title: '門' }), { read: () => opened })
  present(gate, { name: '門' })
  present(operation('sign', { when: derived([caller], ([who]) => who.identity !== null), changes: [], run: () => {} }), { name: '署名する' })
  present(operation('audit', { when: derived([caller], ([who]) => who.kind === 'agent'), changes: [], run: () => {} }), { name: '監査する' })
  present(operation('stamp', { when: derived([caller, gate], ([who, open]) => who.identity !== null && open === true), changes: [], run: () => {} }), { name: '押印する' })
  present(operation('pass', { when: derived([gate], ([open]) => open === true), changes: [], run: () => {} }), { name: '通る' })
  present(operation('unlock', { changes: [gate], run: () => { opened = true } }), { name: '開ける' })
})

/** 偽物と分かるトークンから、利用者IDへ */
const identify = ({ headers }) => (headers.authorization === 'Bearer placeholder-alpha' ? 'alpha' : null)
/**
 * @param {import('node:test').TestContext} t
 * @returns {Promise<(path: string, token?: string | null, accept?: string) => Promise<{ status: number, body: unknown }>>} 窓口を待ち受けて、POST する関数
 */
const served = async (t) => {
  const server = rest({ identify })
  await server.mount(desk(undefined))
  t.after(() => server.close())
  return async (path, token = null, accept = 'application/json') => {
    const response = await fetch(`${server.url()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept, ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
      body: '{}',
    })
    const text = await response.text()
    return { status: response.status, body: text === '' ? null : JSON.parse(text.trim().split('\n').at(-1)) }
  }
}
/** @param {string | null} identity @returns {Promise<(name: string) => Promise<unknown>>} その身元で登録した、窓口のツールを実行する関数 */
const tools = async (identity) => {
  /** @type {{ name: string, execute: (input: unknown) => Promise<unknown> }[]} */
  const registered = []
  await webmcp({ modelContext: { registerTool: async (tool) => { registered.push(tool) } }, identify: () => identity }).mount(desk(undefined))
  return (name) => /** @type {{ execute: (input: unknown) => Promise<unknown> }} */ (registered.find((tool) => tool.name === name)).execute({})
}

describe('呼び出し元のせいの断り（not_permitted）', () => {
  describe('基本: caller だけに依る実行条件が偽のとき', () => {
    test('rest は、利用者IDが無ければ 401、あっても種類が合わなければ 403 で、本文は、コアの code と文言のまま', async (t) => {
      const post = await served(t)

      assert.deepEqual(await post('/operations/sign'), { status: 401, body: { error: NOT_PERMITTED } })
      assert.deepEqual(await post('/operations/sign', 'placeholder-unknown'), { status: 401, body: { error: NOT_PERMITTED } }, '表に無いトークンは、利用者IDなし')
      assert.deepEqual(await post('/operations/sign', 'placeholder-alpha'), { status: 204, body: null })
      // rest の呼び出し元は machine。監査は、エージェントだけ
      assert.deepEqual(await post('/operations/audit', 'placeholder-alpha'), { status: 403, body: { error: NOT_PERMITTED } })
    })

    test('cli は、失敗の行に、code と文言を出して、終了コード 1 になる', async () => {
      assert.deepEqual(await runCli(cli, desk(undefined), ['sign']), { stdout: '', stderr: '失敗（not_permitted）: この呼び出し元は、この操作を実行できません\n', exitCode: 1 })
      assert.deepEqual(await runCli(cli, desk(undefined), ['audit'], { identity: 'alpha' }), { stdout: '', stderr: '失敗（not_permitted）: この呼び出し元は、この操作を実行できません\n', exitCode: 1 })
      assert.equal((await runCli(cli, desk(undefined), ['sign'], { identity: 'alpha' })).exitCode, 0)
    })

    test('webmcp は、拒否せずに、code と文言を持つ値を返す', async () => {
      assert.deepEqual(await (await tools(null))('desk_sign'), { ok: false, error: NOT_PERMITTED })
      assert.equal((/** @type {{ ok: boolean }} */ (await (await tools('alpha'))('desk_sign'))).ok, true)
      // webmcp の呼び出し元は agent なので、監査は、利用者IDが無くても通る
      assert.equal((/** @type {{ ok: boolean }} */ (await (await tools(null))('desk_audit'))).ok, true)
    })
  })

  describe('通常: 状態だけに依る実行条件が偽のときは、状態のせいの断り（unavailable）のまま', () => {
    test('rest は 409 で、先に済ませる操作を添える。cli と webmcp も、unavailable のまま', async (t) => {
      const post = await served(t)
      const refused = { code: 'unavailable', message: 'いまはこの操作を実行できません' }

      assert.deepEqual(await post('/operations/pass'), { status: 409, body: { error: { ...refused, first: ['unlock'] } } })
      assert.deepEqual(await post('/operations/pass', 'placeholder-alpha'), { status: 409, body: { error: { ...refused, first: ['unlock'] } } })
      assert.equal((await runCli(cli, desk(undefined), ['pass'])).stderr, '失敗（unavailable）: いまはこの操作を実行できません\n  先に実行するコマンド: unlock\n')
      assert.deepEqual(await (await tools(null))('desk_pass'), { ok: false, error: { ...refused, first: ['desk_unlock'] } })
    })
  })

  describe('特殊: caller と状態の両方に依る実行条件（どちらのせいかは、分けられない）', () => {
    test('rest は、利用者IDが無ければ 401、あれば 403 で、どちらにも、先に済ませる操作を添える。門を開けると、利用者IDのある要求は通る', async (t) => {
      const post = await served(t)

      assert.deepEqual(await post('/operations/stamp'), { status: 401, body: { error: { ...NOT_PERMITTED, first: ['unlock'] } } })
      // 困る例: 利用者IDはあり、足りないのは、門が開いていること（状態）だけ。それでも、呼び出し元のせいの断り（403）になる。第5版までは 409（unavailable）
      assert.deepEqual(await post('/operations/stamp', 'placeholder-alpha'), { status: 403, body: { error: { ...NOT_PERMITTED, first: ['unlock'] } } })
      await post('/operations/unlock')
      assert.deepEqual(await post('/operations/stamp', 'placeholder-alpha'), { status: 204, body: null })
      // 困る例: 門は開いている。足りないのは、利用者IDだけ。それでも、済んでいる操作（unlock）が、先に済ませる操作として添えられる
      assert.deepEqual(await post('/operations/stamp'), { status: 401, body: { error: { ...NOT_PERMITTED, first: ['unlock'] } } })
    })

    test('cli と webmcp は、not_permitted に、先に済ませる操作を添える', async () => {
      assert.equal((await runCli(cli, desk(undefined), ['stamp'], { identity: 'alpha' })).stderr, '失敗（not_permitted）: この呼び出し元は、この操作を実行できません\n  先に実行するコマンド: unlock\n')
      assert.deepEqual(await (await tools('alpha'))('desk_stamp'), { ok: false, error: { ...NOT_PERMITTED, first: ['desk_unlock'] } })
    })
  })

  describe('特殊: 結果を1行ずつ返す形（NDJSON）と、文書', () => {
    test('rest は、NDJSON でも、最初の要素が呼び出し元のせいの断りなら、401・403 にする', async (t) => {
      const post = await served(t)

      assert.deepEqual(await post('/operations/sign', null, 'application/x-ndjson'), { status: 401, body: { last: true, error: NOT_PERMITTED } })
      assert.deepEqual(await post('/operations/audit', 'placeholder-alpha', 'application/x-ndjson'), { status: 403, body: { last: true, error: NOT_PERMITTED } })
    })

    test('OpenAPI は、どの操作にも 401 と 403 の応答を持ち、失敗の code に not_permitted が入る', async (t) => {
      const server = rest({ identify })
      await server.mount(desk(undefined))
      t.after(() => server.close())

      const document = await (await fetch(`${server.url()}/openapi.json`)).json()

      for (const path of ['/operations/sign', '/operations/pass', '/operations/unlock']) {
        const { responses } = document.paths[path].post
        assert.deepEqual([responses[401].description, responses[403].description], ['利用者IDの無い呼び出し元には、実行できない', 'この利用者には、実行できない'], path)
      }
      assert.deepEqual(document.components.schemas.Failure.properties.code.enum, ['invalid_input', 'not_presented', 'unresolved_reference', 'unavailable', 'failed', 'not_permitted'])
    })
  })
})
