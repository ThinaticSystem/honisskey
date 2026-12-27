/**
 * WebMCP アダプターの仕様。登録先は、登録されたツールを溜めるだけの偽物で、ブラウザーは使わない。
 */
import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, derived, narrowingsOf, operation, present, reread, shapeOf, state, target } from '../core/index.js'
import { choice, fields } from '../schema/zod.js'
import { webmcp } from './webmcp.js'
import { VALID_CSV, instantJob, probe, settle } from './probe.fixture.js'
import * as zodSchemas from '../app/job/schema.zod.js'
import * as valibotSchemas from '../app/job/schema.valibot.js'
import * as arktypeSchemas from '../app/job/schema.arktype.js'
import { csv } from '../app/csv/app.js'

const LIBRARIES = [['zod', zodSchemas], ['valibot', valibotSchemas], ['arktype', arktypeSchemas]]
// テスト用の作り物の値。実在の鍵には対応しない
const SECRET = 'dummy-key-for-test'
// probe が agent に present する操作と状態の数（whisper は person にだけ）
const PROBE_TOOL_COUNT = 11

/**
 * 定義を、ツールを溜めるだけの登録先へ mount する。
 * @param {import('../core/app.js').Definition} definition
 * @param {object} [settings] このアダプター宛ての設定
 * @param {object} [options] webmcp のオプション
 */
async function mountTools(definition, settings = {}, options = {}) {
  /** @type {import('./webmcp.js').Tool[]} registerTool が受け取ったツール。登録し直しも、受け取った順に足される */
  const registrations = []
  /** @type {import('./webmcp.js').Diagnostic[]} */
  const diagnostics = []
  const adapter = webmcp({
    modelContext: { registerTool: async (tool) => { registrations.push(tool) } },
    report: (diagnostic) => { diagnostics.push(diagnostic) },
    ...options,
  })
  await adapter.mount(definition, settings)
  const mounted = registrations.length
  return {
    adapter,
    registrations,
    diagnostics,
    /** mount の時点で登録されたツールの名前 */
    names: registrations.map((tool) => tool.name),
    /** mount のあとで登録し直されたツールの名前 */
    reregistered: () => registrations.slice(mounted).map((tool) => tool.name),
    /** @param {string} name その名前で最後に登録されたツール */
    tool: (name) => {
      const found = registrations.findLast((tool) => tool.name === name)
      assert.ok(found, `${name} は登録されていません`)
      return found
    },
  }
}

/**
 * ツールが返す値の JSON Schema。ok に加えて、成功の value（と delivered）か、失敗の error を持つ。
 * @param {{ value: object, delivered?: object }} success
 */
const resultSchema = ({ value, delivered }) => ({
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    value,
    ...(delivered === undefined ? {} : { delivered }),
    error: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        issues: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'array', items: { type: ['string', 'integer'] } }, message: { type: 'string' }, narrowing: { type: 'object' }, check: { type: 'string' } },
            required: ['path', 'message'],
            additionalProperties: false,
          },
        },
      },
      required: ['code', 'message'],
      additionalProperties: false,
    },
  },
  required: ['ok'],
  additionalProperties: false,
})

const INTEGER = { type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }
const ECHO = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1, title: 'ID', 'x-key': true },
    sample: { type: 'string', title: '試験文字' },
    mode: { type: 'string', enum: ['plain', 'loud'], title: '返し方', 'x-labels': { plain: 'そのまま', loud: '大きく' } },
    memo: { type: ['string', 'null'] },
  },
  required: ['id', 'sample', 'mode', 'memo'],
  additionalProperties: false,
  'x-order': ['id', 'sample', 'mode', 'memo'],
}

/**
 * 言語で名前の変わる操作が1つだけある、小さなアプリ。言語を変えても、ほかのツールの内容は変わらない。
 * greet の名前は、言語の表に無い言語（xx）にすると文字列でなくなり、describe() が例外になる。
 */
const bilingual = app('bilingual', () => {
  let current = 'ja'
  const NAMES = { ja: 'あいさつ', en: 'Greet' }
  const language = state('language', choice('言語', { ja: '日本語', en: 'English', xx: '表に無い言語' }), { read: () => current })
  const greet = operation('greet', { changes: [], yields: z.string(), run: () => `${NAMES[current]}!` })
  const setLanguage = operation('setLanguage', {
    input: fields({ language: choice('言語', { ja: '日本語', en: 'English', xx: '表に無い言語' }) }),
    changes: [language],
    run: ({ language: chosen }) => { current = chosen },
  })
  const touch = operation('touch', { changes: [language], run: () => {} })
  present(greet, { name: derived([language], ([lang]) => NAMES[lang]) })
  present(language, { name: '言語' })
  present(setLanguage, { name: '言語を変える' })
  present(touch, { name: '何も変えずに通知する' })
})

/** mirror のどの操作も返す、10バイト（JSON にすると12バイト）の結果 */
const MIRROR_RESULT = '0123456789'

/**
 * 外の一覧の写し feed と、外の対象 outbox を持つ、小さなアプリ。
 * changes の4つの書き方（空、読み直しの項目だけ、変える項目だけ、混在）の操作が1つずつあり、どれも同じ結果を返す。
 */
const mirror = app('mirror', () => {
  /** @type {string[]} */
  let feedItems = []
  const feed = state('feed', z.array(z.string()), { read: () => feedItems })
  const outbox = target('outbox')
  const peek = operation('peek', { changes: [], yields: z.string(), run: () => MIRROR_RESULT })
  const refresh = operation('refresh', {
    changes: [reread(feed)],
    yields: z.string(),
    run: () => { feedItems = ['外から読んだ行']; return MIRROR_RESULT },
  })
  const clear = operation('clear', { changes: [feed], yields: z.string(), run: () => { feedItems = []; return MIRROR_RESULT } })
  const publish = operation('publish', {
    changes: [outbox, reread(feed)],
    yields: z.string(),
    run: () => { feedItems = [...feedItems, '送った行']; return MIRROR_RESULT },
  })
  present(feed, { name: '写し' })
  present(peek, { name: 'のぞく' })
  present(refresh, { name: '読み直す' })
  present(clear, { name: '消す' })
  present(publish, { name: '送る' })
})

describe('webmcp アダプター', () => {
  describe('使える環境の判定', () => {
    test('登録先を渡さず document も無い環境では、available は偽を返し、mount は拒否される', async () => {
      assert.equal(webmcp().available(), false)
      await assert.rejects(webmcp().mount(probe()), /WebMCP の登録先/)
    })

    test('registerTool を持つ登録先を渡すと、available は真を返す', () => {
      assert.equal(webmcp({ modelContext: { registerTool: async () => {} } }).available(), true)
    })

    test('registerTool を持たない登録先を渡すと、available は偽を返す', () => {
      assert.equal(webmcp({ modelContext: {} }).available(), false)
    })

    describe('既定の登録先（document と navigator を、テストのあいだだけ差し替える）', () => {
      /** @type {PropertyDescriptor | undefined} */
      let originalDocument
      /** @type {PropertyDescriptor | undefined} */
      let originalNavigator

      /** @param {{ document?: object, navigator?: object }} globals */
      const replaceGlobals = (globals) => {
        if (globals.document !== undefined) Object.defineProperty(globalThis, 'document', { configurable: true, value: globals.document })
        if (globals.navigator !== undefined) Object.defineProperty(globalThis, 'navigator', { configurable: true, value: globals.navigator })
      }
      /** @param {string[]} registered 登録されたツール名の溜め先 */
      const contextInto = (registered) => ({ registerTool: async (tool) => { registered.push(tool.name) } })

      beforeEach(() => {
        originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
        originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
      })
      afterEach(() => {
        for (const [name, original] of [['document', originalDocument], ['navigator', originalNavigator]]) {
          if (original === undefined) delete globalThis[name]
          else Object.defineProperty(globalThis, name, original)
        }
      })

      test('document.modelContext が無く navigator.modelContext があると、available は真で、そこへ登録される', async () => {
        const onNavigator = []
        replaceGlobals({ document: {}, navigator: { modelContext: contextInto(onNavigator) } })
        const adapter = webmcp()

        assert.equal(adapter.available(), true)
        await adapter.mount(probe())

        assert.equal(onNavigator.length, PROBE_TOOL_COUNT)
      })

      test('document.modelContext と navigator.modelContext の両方があると、document のほうへだけ登録される', async () => {
        const onDocument = []
        const onNavigator = []
        replaceGlobals({ document: { modelContext: contextInto(onDocument) }, navigator: { modelContext: contextInto(onNavigator) } })

        await webmcp().mount(probe())

        assert.deepEqual([onDocument.length, onNavigator.length], [PROBE_TOOL_COUNT, 0])
      })

      test('登録先を渡すと、document にも navigator にも登録されない', async () => {
        const given = []
        const onDocument = []
        const onNavigator = []
        replaceGlobals({ document: { modelContext: contextInto(onDocument) }, navigator: { modelContext: contextInto(onNavigator) } })

        await webmcp({ modelContext: contextInto(given) }).mount(probe())

        assert.deepEqual([given.length, onDocument.length, onNavigator.length], [PROBE_TOOL_COUNT, 0, 0])
      })

      test('document も navigator も modelContext を持たないと、available は偽を返す', () => {
        replaceGlobals({ document: {}, navigator: {} })

        assert.equal(webmcp().available(), false)
      })
    })
  })

  describe('ツールの登録', () => {
    test('定義を mount すると、agent に present された操作と状態が一つずつ、定義の名前をつないだ名前で、present の順に登録される', async () => {
      const { names } = await mountTools(probe())

      assert.deepEqual(names, [
        'probe_echoProbe', 'probe_echoes', 'probe_ownEchoes', 'probe_latestEcho', 'probe_forget', 'probe_countUp',
        'probe_whoAmI', 'probe_sign', 'probe_seal', 'probe_vault', 'probe_refuse',
      ])
    })

    test('ツールの title は present の name、description は purpose で、purpose が無ければ name を使う', async () => {
      const { tool } = await mountTools(probe())

      assert.equal(tool('probe_echoProbe').title, '試験を送る')
      assert.equal(tool('probe_echoProbe').description, '試験文字を返す')
      assert.equal(tool('probe_echoes').title, '試験の記録')
      assert.equal(tool('probe_echoes').description, '試験の記録')
    })

    test('操作のツールの inputSchema は、入力の JSON Schema そのままで、独自キー（x-ref、x-order、x-labels）が残り、$schema は無い', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(tool('probe_forget').inputSchema, {
        type: 'object',
        properties: { echo: { type: 'string', minLength: 1, title: '記録', 'x-entity-ref': 'ownEcho', description: '試験文字が keep でない', 'x-entity-check': ['試験文字が keep でない'] } },
        required: ['echo'],
        'x-order': ['echo'],
      })
      assert.deepEqual(tool('probe_echoProbe').inputSchema, {
        type: 'object',
        properties: {
          sample: { type: 'string', title: '試験文字' },
          mode: { type: 'string', enum: ['plain', 'loud'], title: '返し方', 'x-labels': { plain: 'そのまま', loud: '大きく' } },
          memo: { type: 'string' },
        },
        required: ['sample'],
        'x-order': ['sample', 'mode', 'memo'],
      })
    })

    test('どのツールの inputSchema にも outputSchema にも、$schema は残らない', async () => {
      const { registrations } = await mountTools(probe())

      assert.equal(JSON.stringify(registrations).includes('$schema'), false)
    })

    test('読むだけの操作の outputSchema は、成功の値（yields の JSON Schema）と失敗を一つの形で記述する', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(tool('probe_countUp').outputSchema, resultSchema({ value: INTEGER }))
    })

    test('変更を伴う操作の outputSchema は、結果を渡せなかったこと（delivered）も記述し、値を返さない操作の値は null', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(tool('probe_echoProbe').outputSchema, resultSchema({ value: ECHO, delivered: { const: false } }))
      assert.deepEqual(tool('probe_forget').outputSchema, resultSchema({ value: { type: 'null' }, delivered: { const: false } }))
    })

    test('状態の読取ツールは入力を取らず、outputSchema の値は、独自キー（x-key）を残した状態の JSON Schema になる', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(tool('probe_echoes').inputSchema, { type: 'object', properties: {}, required: [], additionalProperties: false })
      assert.deepEqual(tool('probe_echoes').outputSchema, resultSchema({ value: { type: 'array', items: ECHO } }))
    })

    test('入力の無い操作のツールの inputSchema は、項目の無い object になる', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(tool('probe_countUp').inputSchema, { type: 'object', properties: {}, required: [], additionalProperties: false })
    })

    test('readOnlyHint は、changes が空の操作と状態の読取ツールで真、変更を伴う操作で偽になる', async () => {
      const { tool } = await mountTools(probe())

      assert.equal(tool('probe_countUp').annotations.readOnlyHint, true)
      assert.equal(tool('probe_echoes').annotations.readOnlyHint, true)
      assert.equal(tool('probe_echoProbe').annotations.readOnlyHint, false)
    })

    test('設定が無いとき、consequentialHint と untrustedContentHint はどのツールでも偽になる', async () => {
      const { names, tool } = await mountTools(probe())

      for (const name of names) {
        assert.equal(tool(name).annotations.consequentialHint, false, name)
        assert.equal(tool(name).annotations.untrustedContentHint, false, name)
      }
    })

    test('設定の consequential と changes が重なる操作だけ consequentialHint が真、untrusted に名前がある操作・状態だけ untrustedContentHint が真になる', async () => {
      const { names, tool } = await mountTools(probe(), { consequential: ['archive'], untrusted: ['echoes', 'countUp'] })
      const hinted = (hint) => names.filter((name) => tool(name).annotations[hint])

      assert.deepEqual(hinted('consequentialHint'), ['probe_forget'])
      assert.deepEqual(hinted('untrustedContentHint'), ['probe_echoes', 'probe_countUp'])
    })

    describe('外から読み直すだけの項目（reread）のある操作', () => {
      /** @param {object} [settings] @returns {Promise<(hint: string) => string[]>} そのヒントが真のツールの名前 */
      const hintedWith = async (settings) => {
        const { names, tool } = await mountTools(mirror(), settings)
        return (hint) => names.filter((name) => tool(name).annotations[hint])
      }

      test('readOnlyHint は、changes が空の操作と、読み直しの項目だけの操作で真、変える項目が1つでもある操作で偽になる', async () => {
        const hinted = await hintedWith()

        assert.deepEqual(hinted('readOnlyHint'), ['mirror_feed', 'mirror_peek', 'mirror_refresh'])
      })

      test('outputSchema は、読み直しの項目だけの操作では delivered を持たず、変える項目のある操作（混在を含む）では持つ', async () => {
        const { tool } = await mountTools(mirror())
        const value = { type: 'string' }

        assert.deepEqual(tool('mirror_peek').outputSchema, resultSchema({ value }))
        assert.deepEqual(tool('mirror_refresh').outputSchema, resultSchema({ value }))
        assert.deepEqual(tool('mirror_clear').outputSchema, resultSchema({ value, delivered: { const: false } }))
        assert.deepEqual(tool('mirror_publish').outputSchema, resultSchema({ value, delivered: { const: false } }))
      })

      test('consequentialHint は、設定に名前のある対象を変える操作だけ真で、同じ対象を読み直すだけの操作では偽になる', async () => {
        const hinted = await hintedWith({ consequential: ['feed'] })

        assert.deepEqual(hinted('consequentialHint'), ['mirror_clear'])
      })

      test('consequentialHint は、読み直しの項目が混ざっていても、変える項目の名前が設定にあれば真になる', async () => {
        const hinted = await hintedWith({ consequential: ['outbox'] })

        assert.deepEqual(hinted('consequentialHint'), ['mirror_publish'])
      })

      test('untrustedContentHint は、changes の書き方に関わらず、設定に名前のある操作・状態だけ真になる', async () => {
        const hinted = await hintedWith({ untrusted: ['feed', 'refresh', 'publish'] })

        assert.deepEqual(hinted('untrustedContentHint'), ['mirror_feed', 'mirror_refresh', 'mirror_publish'])
      })
    })
  })

  describe('ツールの実行', () => {
    test('途中の要素を出す操作を実行すると、最後の要素まで待って、その値だけが { ok: true, value } で返る', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(await tool('probe_countUp').execute({}), { ok: true, value: 3 })
    })

    test('入力を取らないツールは、入力を渡さずに実行できる', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(await tool('probe_countUp').execute(), { ok: true, value: 3 })
      assert.deepEqual(await tool('probe_echoes').execute(), { ok: true, value: [] })
    })

    test('変更を伴う操作を実行すると、同じ形で値が返り、状態の読取ツールに変更が現れる。選択肢の値は表示名に置き換えない', async () => {
      const { tool } = await mountTools(probe())

      const result = await tool('probe_echoProbe').execute({ sample: 'hello', mode: 'loud' })

      assert.deepEqual(result, { ok: true, value: { id: 'echo-1', sample: 'HELLO', mode: 'loud', memo: null } })
      assert.deepEqual(await tool('probe_echoes').execute({}), { ok: true, value: [result.value] })
      assert.deepEqual(await tool('probe_latestEcho').execute({}), { ok: true, value: result.value })
    })

    test('値を返さない変更操作を実行すると、値が null の成功が返る', async () => {
      const { tool } = await mountTools(probe())
      await tool('probe_echoProbe').execute({ sample: '消す行' })

      const result = await tool('probe_forget').execute({ echo: 'echo-1' })

      assert.deepEqual(result, { ok: true, value: null })
      assert.deepEqual(await tool('probe_echoes').execute({}), { ok: true, value: [] })
    })

    test('呼び出し元の種類は agent で、identify が返した身元で実行され、その身元に見える項目だけが読める', async () => {
      const definition = probe()
      const alice = await mountTools(definition, {}, { identify: () => 'alice' })
      const bob = await mountTools(definition, {}, { identify: () => 'bob' })

      const sent = await alice.tool('probe_echoProbe').execute({ sample: 'mine' })

      assert.deepEqual(await alice.tool('probe_whoAmI').execute({}), { ok: true, value: { kind: 'agent', identity: 'alice' } })
      assert.deepEqual(await alice.tool('probe_ownEchoes').execute({}), { ok: true, value: [sent.value] })
      assert.deepEqual(await bob.tool('probe_ownEchoes').execute({}), { ok: true, value: [] })
    })

    test('writeOnly の項目は、入力として受け取られ、操作の結果にも状態の値にも出ない', async () => {
      const { tool } = await mountTools(probe())

      assert.equal(tool('probe_seal').inputSchema.properties.key.writeOnly, true)
      // 鍵が入力として届いたことは、その長さで分かる
      assert.deepEqual(await tool('probe_seal').execute({ key: SECRET }), { ok: true, value: { length: SECRET.length } })
      assert.deepEqual(await tool('probe_vault').execute({}), { ok: true, value: { owner: 'probe' } })
    })

    test('outputSchema の値の部分には writeOnly の項目が無く、実際に返る値の項目と同じになる', async () => {
      const { tool } = await mountTools(probe())

      const sealedSchema = tool('probe_seal').outputSchema.properties.value
      const vaultSchema = tool('probe_vault').outputSchema.properties.value
      const sealed = await tool('probe_seal').execute({ key: SECRET })
      const vault = await tool('probe_vault').execute({})

      assert.deepEqual([Object.keys(sealedSchema.properties), sealedSchema.required], [['length'], ['length']])
      assert.deepEqual([Object.keys(vaultSchema.properties), vaultSchema.required], [['owner'], ['owner']])
      assert.deepEqual(Object.keys(sealed.value), Object.keys(sealedSchema.properties))
      assert.deepEqual(Object.keys(vault.value), Object.keys(vaultSchema.properties))
      // 入力側は変わらない
      assert.deepEqual(tool('probe_seal').inputSchema.required, ['key'])
    })
  })

  describe('受け渡しの上限', () => {
    test('入力が上限ちょうどなら実行され、1バイトでも超えると実行されずに input_too_large が値で返り、状態は変わらない', async () => {
      const fits = { sample: 'あいう' }
      const maxInputBytes = new TextEncoder().encode(JSON.stringify(fits)).length
      const { tool } = await mountTools(probe(), {}, { maxInputBytes })

      const accepted = await tool('probe_echoProbe').execute(fits)
      const refused = await tool('probe_echoProbe').execute({ sample: 'あいうa' })

      assert.equal(accepted.value.sample, 'あいう')
      assert.deepEqual(refused, { ok: false, error: { code: 'input_too_large', message: `入力が上限（${maxInputBytes}バイト）を超えています。実行していません` } })
      assert.deepEqual((await tool('probe_echoes').execute({})).value.map((echo) => echo.id), ['echo-1'])
    })

    test('読むだけの操作の結果が上限ちょうどなら渡され、1バイトでも超えると result_too_large が値で返る', async () => {
      // whoAmI の結果 {"kind":"agent","identity":"…"} は、身元の長さでバイト数が決まる
      const sizeOf = (identity) => new TextEncoder().encode(JSON.stringify({ kind: 'agent', identity })).length
      const fits = await mountTools(probe(), {}, { identify: () => 'ab', maxResultBytes: sizeOf('ab') })
      const exceeds = await mountTools(probe(), {}, { identify: () => 'abc', maxResultBytes: sizeOf('ab') })

      assert.deepEqual(await fits.tool('probe_whoAmI').execute({}), { ok: true, value: { kind: 'agent', identity: 'ab' } })
      assert.deepEqual(await exceeds.tool('probe_whoAmI').execute({}), {
        ok: false, error: { code: 'result_too_large', message: `結果が上限（${sizeOf('ab')}バイト）を超えていて渡せません` },
      })
    })

    test('状態の読取の結果が上限を超えると、result_too_large が値で返る', async () => {
      const { tool } = await mountTools(probe(), {}, { maxResultBytes: 10 })
      await tool('probe_echoProbe').execute({ sample: 'x' })

      const read = await tool('probe_echoes').execute({})

      assert.deepEqual(read, { ok: false, error: { code: 'result_too_large', message: '結果が上限（10バイト）を超えていて渡せません' } })
    })

    test('変更を伴う操作の結果が上限を超えると、失敗にせず { ok: true, delivered: false } を返し、変更は一度だけ残る', async () => {
      const definition = probe()
      const limited = await mountTools(definition, {}, { maxResultBytes: 10 })
      const unlimited = await mountTools(definition)

      const result = await limited.tool('probe_echoProbe').execute({ sample: '上限を超える長さの行' })

      assert.deepEqual(result, { ok: true, delivered: false })
      assert.deepEqual((await unlimited.tool('probe_echoes').execute({})).value.map((echo) => echo.sample), ['上限を超える長さの行'])
    })

    describe('外から読み直すだけの項目（reread）のある操作', () => {
      const resultBytes = new TextEncoder().encode(JSON.stringify(MIRROR_RESULT)).length
      const tooLarge = { ok: false, error: { code: 'result_too_large', message: `結果が上限（${resultBytes - 1}バイト）を超えていて渡せません` } }

      test('結果が上限ちょうどなら、changes の書き方に関わらず、値が渡される', async () => {
        const { tool } = await mountTools(mirror(), {}, { maxResultBytes: resultBytes })

        for (const name of ['mirror_peek', 'mirror_refresh', 'mirror_clear', 'mirror_publish']) {
          assert.deepEqual(await tool(name).execute({}), { ok: true, value: MIRROR_RESULT }, name)
        }
      })

      test('読み直しの項目だけの操作の結果が上限を超えると、changes が空の操作と同じく result_too_large が値で返る', async () => {
        const { tool } = await mountTools(mirror(), {}, { maxResultBytes: resultBytes - 1 })

        assert.deepEqual(await tool('mirror_peek').execute({}), tooLarge)
        assert.deepEqual(await tool('mirror_refresh').execute({}), tooLarge)
      })

      test('変える項目と読み直しの項目が混ざる操作の結果が上限を超えると、失敗にせず { ok: true, delivered: false } を返す', async () => {
        const { tool } = await mountTools(mirror(), {}, { maxResultBytes: resultBytes - 1 })

        assert.deepEqual(await tool('mirror_clear').execute({}), { ok: true, delivered: false })
        assert.deepEqual(await tool('mirror_publish').execute({}), { ok: true, delivered: false })
      })
    })
  })

  describe('失敗（契約上の失敗は、拒否せずに値で返す）', () => {
    test('スキーマに合わない入力は、code が invalid_input で issues を持つ失敗として返り、状態は変わらない', async () => {
      const { tool } = await mountTools(probe())

      const result = await tool('probe_echoProbe').execute({ sample: 42 })

      assert.equal(result.ok, false)
      assert.deepEqual([result.error.code, result.error.message, result.error.issues.map((issue) => issue.path)], ['invalid_input', '入力が正しくありません', [['sample']]])
      assert.deepEqual(await tool('probe_echoes').execute({}), { ok: true, value: [] })
    })

    test('一覧に無い項目を指すと、code が unresolved_reference の失敗が返る', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(await tool('probe_forget').execute({ echo: 'echo-9' }), { ok: false, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
    })

    test('実行条件を満たさない項目を指すと、code が unavailable の失敗が返る', async () => {
      const { tool } = await mountTools(probe())
      await tool('probe_echoProbe').execute({ sample: 'keep' })

      assert.deepEqual(await tool('probe_forget').execute({ echo: 'echo-1' }), {
        ok: false,
        error: {
          code: 'unavailable',
          message: '指したものは、条件「試験文字が keep でない」に合いません',
          issues: [{ path: ['echo'], message: '条件「試験文字が keep でない」に合いません', check: '試験文字が keep でない' }],
        },
      })
    })

    test('操作が投げた失敗は、code が failed で作者の文言を持つ失敗として返る', async () => {
      const { tool } = await mountTools(probe())

      assert.deepEqual(await tool('probe_refuse').execute({}), { ok: false, error: { code: 'failed', message: '在庫が足りません' } })
    })

    test('身元が無いと、身元を求める操作は、呼び出し元のせいの断り（not_permitted。第6版: 前は unavailable）の失敗が返る', async () => {
      const { tool } = await mountTools(probe())

      const result = await tool('probe_sign').execute({})

      assert.deepEqual(result, { ok: false, error: { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' } })
    })

    test('登録先がツールを断ると、mount は拒否される', async () => {
      const adapter = webmcp({ modelContext: { registerTool: async () => { throw new Error('断られた') } } })

      await assert.rejects(adapter.mount(probe()), { message: '断られた' })
    })
  })

  describe('登録し直し（名前とスキーマは、状態で変わる）', () => {
    test('言語を切り替えると、job のどのツールも、同じ名前のまま、新しい言語の title・説明・スキーマで登録し直される', async () => {
      const { names, reregistered, tool } = await mountTools(instantJob(zodSchemas))
      // 結果が、もの（ジョブ）であることの添え書きは、アダプターの文言で、言語の状態では変わらない
      const ITEM_NOTE = '（結果は job。渡せるツール: job_requestCancellation の job、job_retry の job）'
      const facts = () => ({
        title: tool('job_start').title,
        description: tool('job_start').description,
        inputTitle: tool('job_start').inputSchema.properties.count.title,
        labels: tool('job_jobs').outputSchema.properties.value.items.properties.status['x-labels'],
      })

      const before = facts()
      const switched = await tool('job_setLanguage').execute({ language: 'en' })

      assert.deepEqual(switched, { ok: true, value: null })
      assert.deepEqual(before, {
        title: '開始', description: `模擬ジョブを開始する${ITEM_NOTE}`, inputTitle: '件数',
        labels: { running: '実行中', cancelling: '中断中', completed: '完了', failed: '失敗', cancelled: '中断済み' },
      })
      assert.deepEqual(facts(), {
        title: 'Start', description: `Start a simulated job${ITEM_NOTE}`, inputTitle: 'Count',
        labels: { running: 'Running', cancelling: 'Cancelling', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' },
      })
      assert.deepEqual(reregistered(), names)
    })

    test('登録し直されたツールは、そのまま実行できる', async () => {
      const { tool } = await mountTools(instantJob(zodSchemas))
      await tool('job_setLanguage').execute({ language: 'en' })

      assert.deepEqual(await tool('job_start').execute({ count: 1 }), { ok: true, value: { id: 'job-1', completed: 1, count: 1, status: 'completed' } })
      assert.deepEqual(await tool('job_language').execute({}), { ok: true, value: 'en' })
    })

    test('内容の変わったツールだけが登録し直され、変わっていないツールは触られない', async () => {
      const { reregistered, tool } = await mountTools(bilingual())

      await tool('bilingual_setLanguage').execute({ language: 'en' })

      assert.deepEqual(reregistered(), ['bilingual_greet'])
      assert.deepEqual([tool('bilingual_greet').title, tool('bilingual_greet').description], ['Greet', 'Greet'])
    })

    test('内容の変わらない通知では、どのツールも登録し直されない', async () => {
      const job = await mountTools(instantJob(zodSchemas))
      const quiet = await mountTools(bilingual())

      // start は要素を3つ出すので、通知も3回届く
      await job.tool('job_start').execute({ count: 2 })
      await quiet.tool('bilingual_touch').execute({})
      await quiet.tool('bilingual_setLanguage').execute({ language: 'ja' })

      assert.deepEqual(job.reregistered(), [])
      assert.deepEqual(quiet.reregistered(), [])
    })

    test('登録が終わる前に次の通知が来ても、同じ内容を二度は登録しない', async () => {
      const registrations = []
      let pending = false
      const adapter = webmcp({ modelContext: { registerTool: (tool) => {
        registrations.push(tool.name)
        // mount のあとの登録は、終わらせない
        return pending ? new Promise(() => {}) : Promise.resolve()
      } } })
      const definition = bilingual()
      await adapter.mount(definition)
      const session = definition.connect({ kind: 'agent', client: null, identity: null })
      pending = true

      for await (const _element of session.invoke('setLanguage', { language: 'en' })) { /* 最後まで読む */ }
      for await (const _element of session.invoke('touch')) { /* 最後まで読む */ }

      assert.deepEqual(registrations.slice(4), ['bilingual_greet'])
    })

    test('登録し直しを断られると、mount は済んでいるので report へ伝わり、次の通知でもう一度試す', async () => {
      const registrations = []
      const diagnostics = []
      let refusing = false
      const adapter = webmcp({
        modelContext: { registerTool: async (tool) => {
          if (refusing) throw new Error('同じ名前のツールがあります')
          registrations.push(tool.name)
        } },
        report: (diagnostic) => { diagnostics.push(diagnostic) },
      })
      const definition = bilingual()
      await adapter.mount(definition)
      const session = definition.connect({ kind: 'agent', client: null, identity: null })

      refusing = true
      for await (const _element of session.invoke('setLanguage', { language: 'en' })) { /* 最後まで読む */ }
      await settle()
      refusing = false
      for await (const _element of session.invoke('touch')) { /* 最後まで読む */ }
      await settle()

      assert.deepEqual(diagnostics, [{ adapter: 'webmcp', code: 'registration_failed', subject: 'greet', message: '同じ名前のツールがあります' }])
      assert.deepEqual(registrations.slice(4), ['bilingual_greet'])
    })

    test('通知のときに describe() が例外になると、定義の名前と理由が report へ伝わり、登録済みのツールはそのまま残る', async () => {
      const { diagnostics, reregistered, tool } = await mountTools(bilingual())

      await tool('bilingual_setLanguage').execute({ language: 'xx' })

      assert.deepEqual(diagnostics, [{ adapter: 'webmcp', code: 'registration_failed', subject: 'bilingual', message: 'greet の name の derived は文字列を返します' }])
      assert.deepEqual(reregistered(), [])
      assert.equal(tool('bilingual_greet').title, 'あいさつ')
    })

    /**
     * 草案どおりに振る舞う登録先。同じ名前の登録を断り、options.signal の abort で解除する。
     * @returns {{ modelContext: import('./webmcp.js').ModelContext, tools: Map<string, import('./webmcp.js').Tool> }} tools は、いま登録されているツール
     */
    const draftModelContext = () => {
      /** @type {Map<string, import('./webmcp.js').Tool>} */
      const tools = new Map()
      return {
        tools,
        modelContext: {
          registerTool: async (tool, { signal }) => {
            if (tools.has(tool.name)) throw new Error(`${tool.name} は登録済みです`)
            tools.set(tool.name, tool)
            signal.addEventListener('abort', () => { tools.delete(tool.name) })
          },
        },
      }
    }

    test('同じ名前の登録を断り、signal で解除する登録先でも、言語を切り替えると、新しい言語のツールに入れ替わる', async () => {
      const { modelContext, tools } = draftModelContext()
      const { diagnostics } = await mountTools(instantJob(zodSchemas), {}, { modelContext })
      const names = [...tools.keys()]

      const switched = await tools.get('job_setLanguage')?.execute({ language: 'en' })
      await settle()

      assert.deepEqual(switched, { ok: true, value: null })
      assert.deepEqual(diagnostics, [])
      assert.deepEqual([...tools.keys()].sort(), [...names].sort())
      assert.equal(tools.get('job_start')?.title, 'Start')
      assert.equal(tools.get('job_start')?.inputSchema.properties.count.title, 'Count')
    })

    test('close すると、登録したツールがすべて解除される', async () => {
      const { modelContext, tools } = draftModelContext()
      const { adapter } = await mountTools(bilingual(), {}, { modelContext })
      const mounted = tools.size

      adapter.close()

      assert.ok(mounted > 0)
      assert.equal(tools.size, 0)
    })

    test('close すると、そのあとの通知では登録し直さない', async () => {
      const { adapter, reregistered, tool } = await mountTools(bilingual())

      adapter.close()
      await tool('bilingual_setLanguage').execute({ language: 'en' })

      assert.deepEqual(reregistered(), [])
      assert.deepEqual(await tool('bilingual_language').execute({}), { ok: true, value: 'en' })
    })
  })

  describe('3つのライブラリで書いた job', () => {
    /** 検証エラーの文言はライブラリごとに違うので、失敗の種類と、どの項目かまでを残す */
    const comparable = (result) => (result.error?.issues === undefined
      ? result
      : { ok: false, error: { ...result.error, issues: result.error.issues.map((issue) => issue.path) } })

    /** 同じ手順でツールを実行して、結果を順に並べる */
    const play = async (schemas) => {
      const { tool } = await mountTools(instantJob(schemas))
      const results = [
        await tool('job_jobs').execute({}),
        await tool('job_runningCount').execute({}),
        await tool('job_start').execute({ count: 2 }),
        await tool('job_jobs').execute({}),
        await tool('job_start').execute({ count: 99 }),
        await tool('job_start').execute({}),
        await tool('job_start').execute({ count: 1, speed: 2 }),
        await tool('job_requestCancellation').execute({ job: 'job-9' }),
        await tool('job_requestCancellation').execute({ job: 'job-1' }),
        await tool('job_retry').execute({ job: 'job-1' }),
        await tool('job_setLanguage').execute({ language: 'fr' }),
        await tool('job_setLanguage').execute({ language: 'en' }),
        await tool('job_language').execute({}),
        await tool('job_jobs').execute({}),
      ]
      return results.map(comparable)
    }

    test('同じ手順でツールを実行すると、状態の値、操作の結果、失敗の種類が、3つで一致する', async () => {
      const [zodRun, valibotRun, arktypeRun] = await Promise.all(LIBRARIES.map(([, schemas]) => play(schemas)))
      const completed = { id: 'job-1', completed: 2, count: 2, status: 'completed' }
      const invalid = (paths) => ({ ok: false, error: { code: 'invalid_input', message: '入力が正しくありません', issues: paths } })
      // 条件に合わないときの文言は、コアが、項目と選択肢の表示名から作るので、3つのライブラリで同じ
      const unavailable = (/** @type {string} */ clause) => ({ ok: false, error: { code: 'unavailable', message: `指したものは、条件「${clause}」に合いません`, issues: [['job', 'status']] } })

      assert.deepEqual(zodRun, [
        { ok: true, value: [] },
        { ok: true, value: 0 },
        { ok: true, value: completed },
        { ok: true, value: [completed] },
        invalid([['count']]),
        invalid([['count']]),
        invalid([['speed']]),
        { ok: false, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } },
        unavailable('状態 が 実行中'),
        unavailable('状態 が 失敗・中断済み のどれか'),
        invalid([['language']]),
        { ok: true, value: null },
        { ok: true, value: 'en' },
        { ok: true, value: [completed] },
      ])
      assert.deepEqual(valibotRun, zodRun)
      assert.deepEqual(arktypeRun, zodRun)
    })

    /** 読んだ形の中の、ものの条件（JSON Schema）を、項目ごとの狭め方に読み替えた写し。条件の JSON Schema の書き方も、ライブラリごとに違う */
    const withReadConditions = (value) => {
      if (Array.isArray(value)) return value.map(withReadConditions)
      if (typeof value !== 'object' || value === null) return value
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => (key === 'condition'
        ? [key, narrowingsOf(inner).map((narrowing) => ('values' in narrowing ? { ...narrowing, values: narrowing.values.toSorted() } : narrowing))]
        : [key, withReadConditions(inner)])))
    }
    /** ツールのうち、ライブラリごとの JSON Schema の書き方に依らない部分。スキーマは shapeOf で読んだ形にする */
    const readable = (tool) => {
      const value = tool.outputSchema.properties.value
      return {
        name: tool.name,
        title: tool.title,
        description: tool.description,
        annotations: tool.annotations,
        input: withReadConditions(shapeOf(tool.inputSchema)),
        value: value.type === 'null' ? null : shapeOf(value),
        wrapper: Object.keys(tool.outputSchema.properties),
      }
    }

    test('登録されたツールを shapeOf で読んだ結果は、日本語でも、言語を切り替えて登録し直されたあとでも、3つで一致する', async () => {
      const mounted = await Promise.all(LIBRARIES.map(async ([, schemas]) => {
        const { names, tool } = await mountTools(instantJob(schemas))
        const ja = names.map((name) => readable(tool(name)))
        await tool('job_setLanguage').execute({ language: 'en' })
        return { ja, en: names.map((name) => readable(tool(name))), raw: tool('job_jobs').outputSchema }
      }))
      const [zodRead, valibotRead, arktypeRead] = mounted.map(({ ja, en }) => ({ ja, en }))

      assert.deepEqual(zodRead.ja.map((tool) => [tool.name, tool.title]), [
        ['job_start', '開始'], ['job_jobs', 'ジョブ一覧'], ['job_runningCount', '実行中の件数'], ['job_requestCancellation', '中断を要求'],
        ['job_retry', '再試行'], ['job_language', '表示の言語'], ['job_setLanguage', '言語を変更'],
      ])
      assert.deepEqual(zodRead.en.map((tool) => tool.title), ['Start', 'Jobs', 'Running jobs', 'Request cancellation', 'Retry', 'Display language', 'Change language'])
      assert.deepEqual(zodRead.ja[0].input.fields, [{ key: 'count', shape: { kind: 'integer', label: '件数', min: 1, max: 10 }, required: true, writeOnly: false, itemKey: false }])
      assert.deepEqual(valibotRead, zodRead)
      assert.deepEqual(arktypeRead, zodRead)
      // JSON Schema そのものは、ライブラリごとに書き方が違う
      assert.notDeepEqual(mounted[2].raw, mounted[0].raw)
    })
  })

  describe('csv', () => {
    test('import して rows を読み、export すると、取り込んだ行と、合計列を足した CSV が返る', async () => {
      const { names, tool } = await mountTools(csv(undefined))

      const imported = await tool('csv_import').execute({ csv: VALID_CSV })
      const rows = await tool('csv_rows').execute({})
      const exported = await tool('csv_export').execute({})

      assert.deepEqual(names, ['csv_import', 'csv_problems', 'csv_rows', 'csv_export'])
      assert.deepEqual(imported, { ok: true, value: { rowCount: 2, problemCount: 0 } })
      assert.deepEqual(rows, { ok: true, value: [
        { id: 'A1', name: 'りんご', quantity: 2, price: '120.50', total: '241.00' },
        { id: 'B2', name: '茶, 特選', quantity: 1, price: '330.00', total: '330.00' },
      ] })
      assert.deepEqual(exported, { ok: true, value: 'id,name,quantity,price,total\r\nA1,りんご,2,120.50,241.00\r\nB2,"茶, 特選",1,330.00,330.00\r\n' })
    })

    test('contentMediaType と x-multiline の付いた入力も、文字列のまま inputSchema に置かれ、取込の前の export は unavailable が値で返り、error.first に、先に呼ぶツールの名前が並ぶ', async () => {
      const { tool } = await mountTools(csv(undefined))

      assert.deepEqual(tool('csv_import').inputSchema.properties.csv, { type: 'string', title: 'CSV本文', contentMediaType: 'text/csv', 'x-multiline': true })
      assert.deepEqual(await tool('csv_export').execute({}), { ok: false, error: { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['csv_import'] } })
    })
  })
})
