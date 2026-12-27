/**
 * cli・rest・webmcp のアダプターを、reservation と misskey の定義で確かめる。
 * 身元ごとの見える範囲、人にだけ present した操作と状態、秘密の値、第三者の文章、最後の在庫の取り合い。
 * 通信はしない（misskey は偽の api、rest は 127.0.0.1 だけ）。dom は apps.dom.test.js が確かめる。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cli } from './cli.js'
import { rest } from './rest.js'
import { webmcp } from './webmcp.js'
import { reservation } from '../app/reservation/app.js'
import { misskey, misskeySettings } from '../app/misskey/app.js'

// テスト用の作り物の値。実在のサーバーにも鍵にも対応しない
const TOKEN = 'test-token'
const HOST = 'https://example.social'
const THIRD_PARTY_TEXT = 'hello :my_emoji: <script>evil</script>'

/** reservation の定義。時計は固定、タイマーは動かさない */
const assembleReservation = () => {
  let sequence = 0
  return reservation({ clock: () => 1_000, nextId: () => `hold-${++sequence}`, every: () => {} })
}

/**
 * misskey の定義と、偽のインフラ層。api は手元のノートを返し、変更の呼び出しを calls に記録する。
 * @param {{ configured?: boolean, rejecting?: boolean }} [options]
 *   configured が真なら、接続設定を保存済みにして始める。rejecting が真なら、api が鍵を含まない文言で失敗する
 */
const assembleMisskey = ({ configured = false, rejecting = false } = {}) => {
  let stored = configured ? { host: HOST, token: TOKEN } : null
  const calls = []
  let notes = [{
    id: 'note-1',
    author: 'alice',
    text: { text: THIRD_PARTY_TEXT, images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } },
    reactions: { ':my_emoji:': 2 },
  }]
  const refuse = () => { throw new Error('Misskey APIが拒否しました (HTTP 401)') }
  const definition = misskey({
    storage: { load: () => stored, save: (value) => { stored = value } },
    api: {
      timeline: async () => (rejecting ? refuse() : notes),
      notifications: async () => [{ id: 'notification-1', author: 'bob', type: 'reaction' }],
      post: async (_connection, text) => {
        calls.push(['post', text])
        notes = [{ id: `note-${notes.length + 1}`, author: 'me', text: { text, images: {} }, reactions: {} }, ...notes]
      },
      react: async (_connection, noteId, reaction) => {
        calls.push(['react', noteId, reaction])
        notes = notes.map((note) => (note.id === noteId ? { ...note, reactions: { ...note.reactions, [reaction]: (note.reactions[reaction] ?? 0) + 1 } } : note))
      },
    },
  })
  return { definition, calls, stored: () => stored }
}

/** 偽のポートで、cli のコマンドを最後まで実行する。stdin は、はじめから text の内容で閉じた標準入力 */
const runCli = async (definition, argv, { stdin = '', identity = null } = {}) => {
  let buffer = stdin
  const result = { stdout: '', stderr: '', exitCode: 0, hidden: [] }
  await cli({
    argv,
    stdin: {
      readLine: async (options = {}) => {
        result.hidden.push(options.hidden === true)
        if (buffer === '') return null
        const index = buffer.indexOf('\n')
        const line = index === -1 ? buffer : buffer.slice(0, index)
        buffer = index === -1 ? '' : buffer.slice(index + 1)
        return line
      },
      readAll: async () => buffer,
    },
    stdout: { write: (text) => { result.stdout += text } },
    stderr: { write: (text) => { result.stderr += text } },
    readFile: async () => { throw new Error('ファイルがありません') },
    writeFile: async () => {},
    identify: () => identity,
    setExitCode: (code) => { result.exitCode = code },
  }).mount(definition)
  return result
}

/** 固定の対応表（トークン → 身元）で身元を決める。自己申告の値は信じない */
const identities = { 'token-alpha': 'alpha', 'token-beta': 'beta' }
const identify = (request) => {
  const match = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')
  return match !== null && Object.hasOwn(identities, match[1]) ? identities[match[1]] : null
}
const as = (token) => ({ authorization: `Bearer ${token}` })

const servers = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((adapter) => adapter.close()))
})

/** 定義を rest アダプターへ mount し、待ち受けた URL を返す。サーバーはテストのあとで必ず止める */
const serve = async (definition, options = {}) => {
  const adapter = rest({ port: 0, ...options })
  servers.push(adapter)
  await adapter.mount(definition)
  return adapter.url()
}
const read = async (response) => {
  const text = await response.text()
  return { status: response.status, body: text === '' ? undefined : JSON.parse(text), text }
}
const get = async (url, path, headers = {}) => read(await fetch(`${url}${path}`, { headers }))
const post = async (url, path, input, headers = {}) => read(await fetch(`${url}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(input),
}))

/** 定義を、ツールを溜めるだけの登録先へ mount する。返す関数は、名前でツールを実行する */
const mountTools = async (definition, settings = {}, identity = null) => {
  const tools = []
  await webmcp({ modelContext: { registerTool: async (tool) => { tools.push(tool) } }, identify: () => identity }).mount(definition, settings)
  return {
    tools,
    names: tools.map((tool) => tool.name),
    execute: (name, input) => {
      const found = tools.findLast((tool) => tool.name === name)
      assert.ok(found, `${name} は登録されていません`)
      return found.execute(input)
    },
  }
}

describe('reservation と misskey を、cli・rest・webmcp で動かす', () => {
  describe('cli と reservation', () => {
    test('ヘルプに、空き枠・自分の予約・仮予約・取消が present の順に出て、期限切れの操作は出ない', async () => {
      const { stdout, exitCode } = await runCli(assembleReservation(), [])

      assert.equal(exitCode, 0)
      assert.deepEqual(stdout.split('\n').filter((line) => /^[a-z-]/.test(line)).map((line) => line.split(' ')[0]), ['reservation', 'slots', 'reservations', 'reserve', 'cancel', '--interactive'])
      assert.match(stdout, /reserve --slot <slot の id> --quantity <整数 1以上>\n {4}仮予約する\n {4}--slot: 枠（slots にあるもの）\n {4}--quantity: 数量/)
      assert.equal(stdout.includes('expire'), false)
    })

    test('身元のある利用者が仮予約すると、結果が表示名と選択肢の表示名で出て、持ち主と期限は出ない', async () => {
      const { stdout, stderr, exitCode } = await runCli(assembleReservation(), ['reserve', '--slot', 'morning', '--quantity', '2'], { identity: 'alpha' })

      assert.deepEqual([stdout, stderr, exitCode], ['予約ID: hold-1\n枠: morning\n数量: 2\n状態: 仮予約中\n', '', 0])
    })

    test('同じ定義を別の身元で見ると、他人の予約は一覧に出ず、取消は unresolved_reference になり、本人の一覧と取消は通る', async () => {
      const definition = assembleReservation()
      await runCli(definition, ['reserve', '--slot', 'morning', '--quantity', '2'], { identity: 'alpha' })

      const othersList = await runCli(definition, ['reservations'], { identity: 'beta' })
      const othersCancel = await runCli(definition, ['cancel', '--reservation', 'hold-1'], { identity: 'beta' })
      const ownList = await runCli(definition, ['reservations'], { identity: 'alpha' })
      const slotsAfterRefusal = await runCli(definition, ['slots'], { identity: 'beta' })
      const ownCancel = await runCli(definition, ['cancel', '--reservation', 'hold-1'], { identity: 'alpha' })

      assert.equal(othersList.stdout, '（0件）\n')
      assert.deepEqual([othersCancel.stdout, othersCancel.exitCode], ['', 1])
      assert.match(othersCancel.stderr, /^失敗（unresolved_reference）/)
      assert.equal(ownList.stdout, '- 予約ID: hold-1\n  枠: morning\n  数量: 2\n  状態: 仮予約中\n')
      assert.match(slotsAfterRefusal.stdout, /時間枠: 午前\n {2}空き: 1\n/)
      assert.deepEqual([ownCancel.stdout, ownCancel.exitCode], ['予約ID: hold-1\n枠: morning\n数量: 2\n状態: 取消済み\n', 0])
    })

    test('身元の無い利用者の仮予約は、呼び出し元のせいの断り（not_permitted。第6版: 前は unavailable）になり、空きは変わらない', async () => {
      const definition = assembleReservation()

      const refused = await runCli(definition, ['reserve', '--slot', 'morning', '--quantity', '1'])
      const slots = await runCli(definition, ['slots'])

      assert.equal(refused.exitCode, 1)
      assert.equal(refused.stderr, '失敗（not_permitted）: この呼び出し元は、この操作を実行できません\n')
      assert.match(slots.stdout, /時間枠: 午前\n {2}空き: 3\n/)
    })
  })

  describe('cli と misskey', () => {
    test('人として動くので、ヘルプに接続設定と接続先が出て、APIキーは引数ではなく標準入力から読むと書かれる', async () => {
      const { stdout } = await runCli(assembleMisskey().definition, [])

      assert.match(stdout, /configure --host <URL>\n {4}接続設定 — 接続先とAPIキーを保存する\n {4}--host: インスタンスURL\n {4}APIキー は、標準入力の次の1行から読む/)
      assert.match(stdout, /client-configuration\n {4}接続先（状態）/)
      assert.equal(stdout.includes('--token'), false)
    })

    test('対話モードで、接続設定 → 接続先 → 投稿 → 再読み込み → TL → リアクション → 通知 を続けて行うと、それぞれの結果が出て、APIキーはどこにも出ない', async () => {
      const { definition, calls, stored } = assembleMisskey()
      const script = [
        `configure --host ${HOST}`, TOKEN, 'client-configuration', 'post --text "CLI からの投稿"', 'reload', 'timeline',
        'react --note note-1 --reaction :my_emoji:', 'timeline', 'read-notifications', 'notifications',
      ].join('\n')

      const { stdout, stderr, exitCode, hidden } = await runCli(definition, ['--interactive'], { stdin: `${script}\n` })

      assert.deepEqual([stderr, exitCode], ['', 0])
      assert.deepEqual(stored(), { host: HOST, token: TOKEN })
      assert.equal(hidden.filter(Boolean).length, 1, 'APIキーの1行だけを、表示しない指定で読む')
      assert.match(stdout, /インスタンスURL: https:\/\/example\.social\nAPIキー: true\n/)
      assert.match(stdout, /- ノートID: note-2\n {2}投稿者: me\n {2}本文: CLI からの投稿\n {2}リアクション:\n {4}（なし）\n/)
      assert.match(stdout, /- ノートID: note-1\n {2}投稿者: alice\n {2}本文: hello :my_emoji: <script>evil<\/script>\n {2}リアクション:\n {4}:my_emoji:: 3\n/)
      assert.match(stdout, /- 通知ID: notification-1\n {2}相手: bob\n {2}種類: reaction\n/)
      assert.deepEqual(calls, [['post', 'CLI からの投稿'], ['react', 'note-1', ':my_emoji:']])
      assert.equal(`${stdout}${stderr}`.includes(TOKEN), false)
      assert.equal(stdout.includes('my_emoji.webp'), false, '画像の URL は出さない')
    })

    test('APIキーを引数で渡すと、使い方の誤りとして断り、値を出力に写さず、保存もしない', async () => {
      const { definition, stored } = assembleMisskey()

      const { stdout, stderr, exitCode } = await runCli(definition, ['configure', '--host', HOST, '--token', TOKEN])

      assert.equal(exitCode, 1)
      assert.match(stderr, /--token は引数では渡せません/)
      assert.equal(`${stdout}${stderr}`.includes(TOKEN), false)
      assert.equal(stored(), null)
    })

    test('受け付けない接続先を渡した失敗にも、読めない接続先の検証エラーにも、APIキーは出ない', async () => {
      const { definition, stored } = assembleMisskey()

      const refused = await runCli(definition, ['configure', '--host', 'http://example.social'], { stdin: `${TOKEN}\n` })
      const invalid = await runCli(definition, ['configure', '--host', 'example'], { stdin: `${TOKEN}\n` })

      assert.match(refused.stderr, /^失敗（failed）: HTTPSのインスタンスURLを指定してください/)
      assert.match(invalid.stderr, /^失敗（invalid_input）: 入力が正しくありません\n {2}--host: /)
      assert.equal(`${refused.stdout}${refused.stderr}${invalid.stdout}${invalid.stderr}`.includes(TOKEN), false)
      assert.equal(stored(), null)
    })

    test('接続設定の前は、再読み込みが unavailable になる', async () => {
      const { stderr, exitCode } = await runCli(assembleMisskey().definition, ['reload'])

      assert.equal(exitCode, 1)
      assert.match(stderr, /^失敗（unavailable）/)
    })
  })

  describe('rest と reservation', () => {
    test('2人が同じ最後の1枠を同時に取り合うと、片方だけが成立し、敗者は 422 で、空きは 0 になって負にならない', async () => {
      const url = await serve(assembleReservation(), { identify })
      await post(url, '/operations/reserve', { slot: 'afternoon', quantity: 1 }, as('token-alpha'))

      const results = await Promise.all([
        post(url, '/operations/reserve', { slot: 'afternoon', quantity: 1 }, as('token-alpha')),
        post(url, '/operations/reserve', { slot: 'afternoon', quantity: 1 }, as('token-beta')),
      ])

      assert.deepEqual(results.map((result) => result.status).sort(), [200, 422])
      assert.deepEqual(results.find((result) => result.status === 422).body, { error: { code: 'failed', message: '在庫が足りません' } })
      assert.equal(results.find((result) => result.status === 200).body.status, 'held')
      assert.deepEqual((await get(url, '/states/slots')).body[1], { id: 'afternoon', label: '午後', available: 0 })
    })

    test('身元ごとに見える予約が違い、他人の予約の取消は 409（unresolved_reference）になって、予約は保たれる', async () => {
      const url = await serve(assembleReservation(), { identify })
      const reserved = await post(url, '/operations/reserve', { slot: 'morning', quantity: 2 }, as('token-alpha'))

      const othersList = await get(url, '/states/reservations', as('token-beta'))
      const othersCancel = await post(url, '/operations/cancel', { reservation: 'hold-1' }, as('token-beta'))
      const ownList = await get(url, '/states/reservations', as('token-alpha'))

      assert.deepEqual(reserved.body, { id: 'hold-1', slot: 'morning', quantity: 2, status: 'held' })
      assert.deepEqual([othersList.status, othersList.body], [200, []])
      assert.deepEqual([othersCancel.status, othersCancel.body.error.code], [409, 'unresolved_reference'])
      assert.deepEqual(ownList.body, [{ id: 'hold-1', slot: 'morning', quantity: 2, status: 'held' }])
      assert.equal(`${othersList.text}${othersCancel.text}`.includes('alpha'), false, '他人の身元は応答に出ない')
    })

    test('身元の無い要求と、対応表に無いトークンの要求は、仮予約が 401（not_permitted。第6版: 前は 409 unavailable）になり、自分の予約は空になる', async () => {
      const url = await serve(assembleReservation(), { identify })
      await post(url, '/operations/reserve', { slot: 'morning', quantity: 1 }, as('token-alpha'))

      const anonymous = await post(url, '/operations/reserve', { slot: 'morning', quantity: 1 })
      const unknown = await post(url, '/operations/reserve', { slot: 'morning', quantity: 1 }, { ...as('token-unknown'), 'x-identity': 'alpha' })

      assert.deepEqual([anonymous.status, unknown.status], [401, 401])
      assert.deepEqual([anonymous.body.error, unknown.body.error], Array(2).fill({ code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' }))
      assert.deepEqual((await get(url, '/states/reservations')).body, [])
      assert.equal((await get(url, '/states/slots')).body[0].available, 2)
    })

    test('OpenAPI に、期限切れの操作は現れず、仮予約の入力の x-entity-ref と、状態の選択肢の表示名（x-labels）が、そのまま出る', async () => {
      const url = await serve(assembleReservation(), { identify })

      const document = (await get(url, '/openapi.json')).body

      assert.deepEqual(Object.keys(document.paths), ['/states/slots', '/states/reservations', '/operations/reserve', '/operations/cancel'])
      const input = document.paths['/operations/reserve'].post.requestBody.content['application/json'].schema
      assert.equal(input.properties.slot['x-entity-ref'], 'slot')
      // 予約は、もの。形は、components に1回だけ置かれ、状態の要素は、そこを指す
      assert.deepEqual(document.paths['/states/reservations'].get.responses[200].content['application/json'].schema.items, { $ref: '#/components/schemas/reservation' })
      assert.deepEqual(document.components.schemas.reservation.properties.status['x-labels'], { held: '仮予約中', cancelled: '取消済み', expired: '期限切れ' })
      assert.equal((await post(url, '/operations/expire', {})).status, 404)
    })
  })

  describe('rest と misskey', () => {
    test('人にだけ present した接続設定と接続先は、OpenAPI にも経路にも現れず、未知の名前と同じ 404 になって、保存もされない', async () => {
      const { definition, stored } = assembleMisskey()
      const url = await serve(definition)

      const document = (await get(url, '/openapi.json')).body
      const configure = await post(url, '/operations/configure', { host: HOST, token: TOKEN })
      const configuration = await get(url, '/states/clientConfiguration')
      const unknown = await get(url, '/states/unknown')

      assert.deepEqual(Object.keys(document.paths), [
        '/operations/post', '/operations/reload', '/states/timeline', '/operations/react', '/operations/readNotifications', '/states/notifications',
      ])
      assert.deepEqual([configure.status, configuration.status], [404, 404])
      assert.deepEqual(configure.body, unknown.body)
      assert.deepEqual(configuration.body, unknown.body)
      assert.equal(stored(), null)
    })

    test('保存済みの接続設定で、再読み込み → TL → リアクション → 投稿 → 通知 を行うと、本文は { text, images } のまま返り、どの応答にも文書にもAPIキーが出ない', async () => {
      const { definition, calls } = assembleMisskey({ configured: true })
      const url = await serve(definition)

      const seen = [
        await get(url, '/openapi.json'),
        await post(url, '/operations/reload', {}),
        await get(url, '/states/timeline'),
        await post(url, '/operations/react', { note: 'note-1', reaction: '👍' }),
        await post(url, '/operations/post', { text: 'REST からの投稿' }),
        await get(url, '/states/timeline'),
        await post(url, '/operations/readNotifications', {}),
        await get(url, '/states/notifications'),
        await post(url, '/operations/react', { note: 'note-999', reaction: '👍' }),
        await post(url, '/operations/post', { text: 1 }),
        await post(url, '/operations/configure', { host: HOST, token: TOKEN }),
      ]

      assert.deepEqual(seen.map((response) => response.status), [200, 204, 200, 204, 204, 200, 204, 200, 409, 400, 404])
      assert.deepEqual(seen[2].body, [{
        id: 'note-1',
        author: 'alice',
        text: { text: THIRD_PARTY_TEXT, images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } },
        reactions: { ':my_emoji:': 2 },
      }])
      assert.deepEqual(seen[5].body.map((note) => [note.id, note.reactions]), [['note-2', {}], ['note-1', { ':my_emoji:': 2, '👍': 1 }]])
      assert.deepEqual(seen[7].body, [{ id: 'notification-1', author: 'bob', type: 'reaction' }])
      assert.deepEqual(calls, [['react', 'note-1', '👍'], ['post', 'REST からの投稿']])
      // 第6版: ノートが、ものになったので、文書では、一覧の要素は、components の note を参照する（前は、その場に、形が書かれていた）
      assert.deepEqual(seen[0].body.paths['/states/timeline'].get.responses[200].content['application/json'].schema.items, { $ref: '#/components/schemas/note' })
      const { note } = seen[0].body.components.schemas
      assert.equal(note.properties.text['x-rich-text'], true)
      assert.deepEqual(note.properties.reactions.additionalProperties.type, 'integer')
      assert.equal(seen.map((response) => response.text).join('\n').includes(TOKEN), false)
    })

    test('api が断った再読み込みは 422 になり、作者の文言だけが返って、APIキーは出ない', async () => {
      const url = await serve(assembleMisskey({ configured: true, rejecting: true }).definition)

      const refused = await post(url, '/operations/reload', {})

      assert.deepEqual([refused.status, refused.body], [422, { error: { code: 'failed', message: 'Misskey APIが拒否しました (HTTP 401)' } }])
      assert.equal(refused.text.includes(TOKEN), false)
    })

    test('接続設定の前は、再読み込みと投稿が 409（unavailable）になる', async () => {
      const url = await serve(assembleMisskey().definition)

      const results = [await post(url, '/operations/reload', {}), await post(url, '/operations/post', { text: 'hello' })]

      assert.deepEqual(results.map((result) => [result.status, result.body.error.code]), [[409, 'unavailable'], [409, 'unavailable']])
    })
  })

  describe('webmcp と misskey', () => {
    test('agent に present されない接続設定と接続先は登録されず、ほかの操作と状態が present の順に登録される', async () => {
      const { names } = await mountTools(assembleMisskey().definition, misskeySettings.webmcp)

      assert.deepEqual(names, ['misskey_post', 'misskey_reload', 'misskey_timeline', 'misskey_react', 'misskey_readNotifications', 'misskey_notifications'])
    })

    test('アプリが添えた設定のとおり、投稿だけが consequential、TL と通知の読取だけが untrusted になる', async () => {
      const { tools } = await mountTools(assembleMisskey().definition, misskeySettings.webmcp)

      assert.deepEqual(tools.filter((tool) => tool.annotations.consequentialHint).map((tool) => tool.name), ['misskey_post'])
      assert.deepEqual(tools.filter((tool) => tool.annotations.untrustedContentHint).map((tool) => tool.name), ['misskey_timeline', 'misskey_notifications'])
      assert.deepEqual(tools.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name), ['misskey_reload', 'misskey_timeline', 'misskey_readNotifications', 'misskey_notifications'])
    })

    test('ツールごとの3つのヒントと delivered の有無は、changes を reread で書き直す前に実際に登録された一覧と同じになる', async () => {
      const { tools } = await mountTools(assembleMisskey().definition, misskeySettings.webmcp)

      // 書き直す前の宣言（reload と readNotifications は changes: []、post は [ownPosts]、react は [reactions]）で登録して写した一覧
      assert.deepEqual(tools.map((tool) => [tool.name, tool.annotations, 'delivered' in tool.outputSchema.properties]), [
        ['misskey_post', { readOnlyHint: false, untrustedContentHint: false, consequentialHint: true }, true],
        ['misskey_reload', { readOnlyHint: true, untrustedContentHint: false, consequentialHint: false }, false],
        ['misskey_timeline', { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false }, false],
        ['misskey_react', { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false }, true],
        ['misskey_readNotifications', { readOnlyHint: true, untrustedContentHint: false, consequentialHint: false }, false],
        ['misskey_notifications', { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false }, false],
      ])
    })

    test('TL と通知を consequential に指定しても、それを読み直すだけの操作（再読み込み・投稿・リアクション・通知を読む）は consequential にならない', async () => {
      const { tools } = await mountTools(assembleMisskey().definition, { consequential: ['timeline', 'notifications'] })

      assert.deepEqual(tools.filter((tool) => tool.annotations.consequentialHint).map((tool) => tool.name), [])
    })

    test('設定を渡さなければ、どのツールも consequential にも untrusted にもならない', async () => {
      const { tools } = await mountTools(assembleMisskey().definition)

      assert.deepEqual(tools.filter((tool) => tool.annotations.consequentialHint || tool.annotations.untrustedContentHint), [])
    })

    test('保存済みの接続設定で、再読み込み → TL → リアクション → 投稿 → 通知 のツールを実行すると、本文は文字のまま返り、ツールの定義にも結果にもAPIキーが出ない', async () => {
      const { definition, calls } = assembleMisskey({ configured: true })
      const { tools, execute } = await mountTools(definition, misskeySettings.webmcp)

      const results = [
        await execute('misskey_reload'),
        await execute('misskey_timeline'),
        await execute('misskey_react', { note: 'note-1', reaction: ':my_emoji:' }),
        await execute('misskey_post', { text: 'ツールからの投稿' }),
        await execute('misskey_timeline'),
        await execute('misskey_readNotifications'),
        await execute('misskey_notifications'),
        await execute('misskey_react', { note: 'note-999', reaction: '👍' }),
      ]

      assert.deepEqual(results[0], { ok: true, value: null })
      assert.deepEqual(results[1].value[0].text, { text: THIRD_PARTY_TEXT, images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } })
      assert.deepEqual(results[4].value.map((note) => [note.id, note.reactions]), [['note-2', {}], ['note-1', { ':my_emoji:': 3 }]])
      assert.deepEqual(results[6], { ok: true, value: [{ id: 'notification-1', author: 'bob', type: 'reaction' }] })
      assert.deepEqual([results[7].ok, results[7].error.code], [false, 'unresolved_reference'])
      assert.deepEqual(calls, [['react', 'note-1', ':my_emoji:'], ['post', 'ツールからの投稿']])
      assert.equal(tools.find((tool) => tool.name === 'misskey_timeline').outputSchema.properties.value.items.properties.text['x-rich-text'], true)
      assert.equal(JSON.stringify([tools, results]).includes(TOKEN), false)
    })

    test('api が断った再読み込みは、作者の文言を持つ失敗の値で返り、APIキーは出ない', async () => {
      const { execute } = await mountTools(assembleMisskey({ configured: true, rejecting: true }).definition, misskeySettings.webmcp)

      const refused = await execute('misskey_reload')

      assert.deepEqual(refused, { ok: false, error: { code: 'failed', message: 'Misskey APIが拒否しました (HTTP 401)' } })
    })
  })

  describe('webmcp と reservation', () => {
    test('身元ごとに登録したツールでは、他人の予約は読めず、取消は unresolved_reference の値になり、本人は取り消せる', async () => {
      const definition = assembleReservation()
      const alpha = await mountTools(definition, {}, 'alpha')
      const beta = await mountTools(definition, {}, 'beta')

      const reserved = await alpha.execute('reservation_reserve', { slot: 'morning', quantity: 2 })
      const othersList = await beta.execute('reservation_reservations')
      const othersCancel = await beta.execute('reservation_cancel', { reservation: 'hold-1' })
      const ownCancel = await alpha.execute('reservation_cancel', { reservation: 'hold-1' })

      assert.deepEqual(alpha.names, ['reservation_slots', 'reservation_reservations', 'reservation_reserve', 'reservation_cancel'])
      assert.deepEqual(reserved, { ok: true, value: { id: 'hold-1', slot: 'morning', quantity: 2, status: 'held' } })
      assert.deepEqual(othersList, { ok: true, value: [] })
      assert.deepEqual([othersCancel.ok, othersCancel.error.code], [false, 'unresolved_reference'])
      assert.deepEqual(ownCancel.value.status, 'cancelled')
    })

    test('2人が同じ最後の1枠を同時に取り合うと、片方だけが成立し、敗者には作者の文言の失敗が値で返る', async () => {
      const definition = assembleReservation()
      const alpha = await mountTools(definition, {}, 'alpha')
      const beta = await mountTools(definition, {}, 'beta')
      await alpha.execute('reservation_reserve', { slot: 'afternoon', quantity: 1 })

      const results = await Promise.all([
        alpha.execute('reservation_reserve', { slot: 'afternoon', quantity: 1 }),
        beta.execute('reservation_reserve', { slot: 'afternoon', quantity: 1 }),
      ])

      assert.deepEqual(results.map((result) => result.ok).sort(), [false, true])
      assert.deepEqual(results.find((result) => !result.ok).error, { code: 'failed', message: '在庫が足りません' })
      assert.equal((await beta.execute('reservation_slots')).value[1].available, 0)
    })

    test('身元の無い登録では、仮予約のツールは、呼び出し元のせいの断り（not_permitted。第6版: 前は unavailable）の値を返す', async () => {
      const { execute } = await mountTools(assembleReservation())

      const refused = await execute('reservation_reserve', { slot: 'morning', quantity: 1 })

      assert.deepEqual(refused, { ok: false, error: { code: 'not_permitted', message: 'この呼び出し元は、この操作を実行できません' } })
    })
  })
})
