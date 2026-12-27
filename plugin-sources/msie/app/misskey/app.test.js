import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { isReadOnly, shapeOf } from '../../core/index.js'
import { misskey, misskeySettings } from './app.js'

// テスト用の作り物の値。実在のサーバーにも鍵にも対応しない
const HOST = 'https://example.social'
const TOKEN = 'test-token'

const person = { kind: 'person', client: null, identity: null }
const agent = { kind: 'agent', client: null, identity: null }
const machine = { kind: 'machine', client: null, identity: null }

const collect = async (elements) => {
  const all = []
  for await (const element of elements) all.push(element)
  return all
}
const lastOf = async (elements) => (await collect(elements)).at(-1)

/**
 * 決定的な偽のインフラ層。api は呼び出しを calls に記録し、手元のノートを返す。
 * failing に操作名を入れると、その呼び出しを失敗させる
 */
const fakeInfra = ({ saved = null } = {}) => {
  let stored = saved
  const calls = []
  const failing = new Set()
  let notes = [{
    id: 'note-1',
    author: 'alice',
    text: { text: 'hello :my_emoji: <script>evil</script>', images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } },
    reactions: { ':my_emoji:': 2 },
    // api が余分な項目を返しても外へ出ないことを確かめるための項目
    visibility: 'followers',
  }]
  const called = async (name, ...args) => {
    calls.push([name, ...args])
    if (failing.has(name)) throw new Error(`模擬APIの失敗: ${name}`)
  }
  const api = {
    timeline: async (connection) => {
      await called('timeline', connection)
      return notes
    },
    notifications: async (connection) => {
      await called('notifications', connection)
      return [{ id: 'notification-1', author: 'bob', type: 'reaction' }]
    },
    post: async (connection, text) => {
      await called('post', connection, text)
      notes = [{ id: `note-${notes.length + 1}`, author: 'me', text: { text, images: {} }, reactions: {} }, ...notes]
    },
    react: async (connection, noteId, reaction) => {
      await called('react', connection, noteId, reaction)
      notes = notes.map((note) => (note.id === noteId
        ? { ...note, reactions: { ...note.reactions, [reaction]: (note.reactions[reaction] ?? 0) + 1 } }
        : note))
    },
  }
  const storage = { load: () => stored, save: (value) => { stored = value } }
  return { infra: { storage, api }, calls, failing, stored: () => stored }
}

/** 接続設定を済ませた person のセッションを作る */
const configured = async () => {
  const fake = fakeInfra()
  const definition = misskey(fake.infra)
  const session = definition.connect(person)
  await collect(session.invoke('configure', { host: HOST, token: TOKEN }))
  return { ...fake, definition, session }
}

describe('misskey アプリ', () => {
  describe('基本', () => {
    test('person には、接続設定を含むすべての操作と状態がpresent される', () => {
      const views = misskey(fakeInfra().infra).connect(person).describe()

      assert.deepEqual(views.map((view) => [view.type, view.name, view.text.name]), [
        ['operation', 'configure', '接続設定'],
        ['state', 'clientConfiguration', '接続先'],
        ['operation', 'post', '投稿する'],
        ['operation', 'reload', '再読み込み'],
        ['state', 'timeline', 'ソーシャルTL'],
        ['operation', 'react', 'リアクションを付ける'],
        ['operation', 'readNotifications', '通知を読む'],
        ['state', 'notifications', '通知'],
      ])
    })

    test('操作は、変える対象をそのまま、外から読み直すだけの状態を reread で、changes に宣言している', () => {
      const views = misskey(fakeInfra().infra).connect(person).describe()
      const change = (name) => ({ name, how: 'change' })
      const rereadOf = (name) => ({ name, how: 'reread' })

      assert.deepEqual(
        Object.fromEntries(views.filter((view) => view.type === 'operation').map((view) => [view.name, view.changes])),
        {
          configure: [change('clientConfiguration'), rereadOf('timeline'), rereadOf('notifications')],
          post: [change('ownPosts'), rereadOf('timeline')],
          reload: [rereadOf('timeline')],
          react: [change('reactions'), rereadOf('timeline')],
          readNotifications: [rereadOf('notifications')],
        },
      )
    })

    test('読むだけの操作は、再読み込みと通知を読むの2つで、接続設定・投稿・リアクションは読むだけではない', () => {
      const views = misskey(fakeInfra().infra).connect(person).describe()

      assert.deepEqual(
        Object.fromEntries(views.filter((view) => view.type === 'operation').map((view) => [view.name, isReadOnly(view)])),
        { configure: false, post: false, reload: true, react: false, readNotifications: true },
      )
    })

    test('configure すると、接続先がインフラ層に保存され、状態には host と、APIキーが設定済みであることだけが出る', async () => {
      const fake = fakeInfra()
      const session = misskey(fake.infra).connect(person)

      const elements = await collect(session.invoke('configure', { host: HOST, token: TOKEN }))

      assert.deepEqual(elements, [{ last: true, value: null }])
      assert.deepEqual(fake.stored(), { host: HOST, token: TOKEN })
      assert.deepEqual(session.read('clientConfiguration'), { ok: true, value: { host: HOST, tokenSet: true } })
    })

    test('reload すると、ソーシャルTLが読める。本文は { text, images }、リアクションは件数の対応になる', async () => {
      const { session, calls } = await configured()

      const elements = await collect(session.invoke('reload'))

      assert.deepEqual(elements, [{ last: true, value: null }])
      assert.deepEqual(calls, [['timeline', { host: HOST, token: TOKEN }]])
      assert.deepEqual(session.read('timeline'), {
        ok: true,
        value: [{
          id: 'note-1',
          author: 'alice',
          text: { text: 'hello :my_emoji: <script>evil</script>', images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } },
          reactions: { ':my_emoji:': 2 },
        }],
      })
    })

    test('post すると、本文が api へ渡り、TLが読み直される', async () => {
      const { session, calls } = await configured()

      const elements = await collect(session.invoke('post', { text: 'hello :my_emoji:' }))

      assert.deepEqual(elements, [{ last: true, value: null }])
      assert.deepEqual(calls.map(([name]) => name), ['post', 'timeline'])
      assert.equal(calls[0][2], 'hello :my_emoji:')
      assert.deepEqual(session.read('timeline').value.map((note) => note.id), ['note-2', 'note-1'])
    })

    test('react すると、TLの項目として指したノートのIDとリアクションが api へ渡り、TLが読み直される', async () => {
      const { session, calls } = await configured()
      await collect(session.invoke('reload'))

      const elements = await collect(session.invoke('react', { note: 'note-1', reaction: ':my_emoji:' }))

      assert.deepEqual(elements, [{ last: true, value: null }])
      assert.deepEqual(calls.slice(1).map(([name]) => name), ['react', 'timeline'])
      assert.deepEqual(calls[1].slice(2), ['note-1', ':my_emoji:'])
      assert.deepEqual(session.read('timeline').value[0].reactions, { ':my_emoji:': 3 })
    })

    test('readNotifications すると、通知が読める', async () => {
      const { session, calls } = await configured()

      const elements = await collect(session.invoke('readNotifications'))

      assert.deepEqual(elements, [{ last: true, value: null }])
      assert.deepEqual(calls.map(([name]) => name), ['notifications'])
      assert.deepEqual(session.read('notifications'), { ok: true, value: [{ id: 'notification-1', author: 'bob', type: 'reaction' }] })
    })

    test('接続設定の入力のAPIキーは秘密（writeOnly）で、接続先の状態のスキーマにはAPIキーの項目が無く、設定済みかどうかの真偽だけがある', () => {
      const views = misskey(fakeInfra().infra).connect(person).describe()
      const input = shapeOf(views.find((view) => view.name === 'configure').input)
      const shown = shapeOf(views.find((view) => view.name === 'clientConfiguration').schema).inner

      assert.deepEqual(input.fields.map((field) => [field.key, field.shape.label, field.shape.kind, field.writeOnly]), [
        ['host', 'インスタンスURL', 'text', false],
        ['token', 'APIキー', 'text', true],
      ])
      assert.deepEqual([input.fields[0].shape.format, input.fields[1].shape.secret], ['uri', true])
      assert.deepEqual(shown.fields.map((field) => [field.key, field.shape.label, field.shape.kind]), [
        ['host', 'インスタンスURL', 'text'],
        ['tokenSet', 'APIキー', 'boolean'],
      ])
    })

    test('ノートの本文は richText、リアクションは名前から0以上の整数への record、投稿の本文は複数行として読める', () => {
      const views = misskey(fakeInfra().infra).connect(person).describe()
      const note = shapeOf(views.find((view) => view.name === 'timeline').schema).item
      const post = shapeOf(views.find((view) => view.name === 'post').input)

      assert.deepEqual(note.fields.map((field) => [field.key, field.shape.label, field.shape.kind, field.itemKey]), [
        ['id', 'ノートID', 'text', true],
        ['author', '投稿者', 'text', false],
        ['text', '本文', 'richText', false],
        ['reactions', 'リアクション', 'record', false],
      ])
      assert.deepEqual(note.fields[3].shape.value, { kind: 'integer', label: null, min: 0, max: null })
      assert.deepEqual([post.fields[0].shape.label, post.fields[0].shape.multiline], ['本文', true])
      // 第6版: ノートを、ものとして宣言して指す（前は { state: 'timeline', key: 'id' }）
      assert.deepEqual(views.find((view) => view.name === 'react').refs, { note: { entity: 'note', many: false } })
    })

    test('misskeySettings は、重大な変更の対象と第三者由来の状態を、アダプター宛ての設定として持つ', () => {
      assert.deepEqual(misskeySettings, {
        webmcp: { consequential: ['ownPosts'], untrusted: ['timeline', 'notifications'] },
      })
    })
  })

  describe('接続設定', () => {
    test('保存済みの設定がある状態で組み立てると、configure なしで操作できる', async () => {
      const fake = fakeInfra({ saved: { host: HOST, token: TOKEN } })
      const session = misskey(fake.infra).connect(agent)

      assert.equal(session.can('reload', {}), true)
      assert.deepEqual(await collect(session.invoke('reload')), [{ last: true, value: null }])
      assert.equal(session.read('timeline').value.length, 1)
    })

    test('接続先は origin に揃えて保存する', async () => {
      const fake = fakeInfra()
      const session = misskey(fake.infra).connect(person)

      await collect(session.invoke('configure', { host: 'https://example.social/', token: TOKEN }))

      assert.equal(fake.stored().host, 'https://example.social')
      assert.equal(session.read('clientConfiguration').value.host, 'https://example.social')
    })

    test('ループバックの接続先は HTTP でも保存できる', async () => {
      const fake = fakeInfra()
      const session = misskey(fake.infra).connect(person)

      const last = await lastOf(session.invoke('configure', { host: 'http://127.0.0.1:8765', token: TOKEN }))

      assert.deepEqual(last, { last: true, value: null })
      assert.equal(fake.stored().host, 'http://127.0.0.1:8765')
    })

    test('接続先を設定し直すと、前の接続先のTLと通知は空に戻る', async () => {
      const { session } = await configured()
      await collect(session.invoke('reload'))
      await collect(session.invoke('readNotifications'))

      await collect(session.invoke('configure', { host: 'https://other.example', token: TOKEN }))

      assert.deepEqual(session.read('timeline').value, [])
      assert.deepEqual(session.read('notifications').value, [])
    })

    test('未設定のあいだ、接続先の状態は値なし（null）になり、スキーマも値が無いことを許している', () => {
      const session = misskey(fakeInfra().infra).connect(person)

      assert.deepEqual(session.read('clientConfiguration'), { ok: true, value: null })
      assert.equal(shapeOf(session.describe().find((view) => view.name === 'clientConfiguration').schema).kind, 'optional')
    })

    for (const [name, caller] of [['agent', agent], ['machine', machine]]) {
      test(`${name} には接続設定の操作も接続先の状態もpresent されず、呼んでも not_presented になって保存されない`, async () => {
        const fake = fakeInfra()
        const session = misskey(fake.infra).connect(caller)

        assert.deepEqual(session.describe().map((view) => view.name), ['post', 'reload', 'timeline', 'react', 'readNotifications', 'notifications'])
        assert.equal((await lastOf(session.invoke('configure', { host: HOST, token: TOKEN }))).error.code, 'not_presented')
        assert.equal(session.read('clientConfiguration').error.code, 'not_presented')
        assert.equal(fake.stored(), null)
      })
    }
  })

  describe('APIキーの秘匿', () => {
    test('どの種類の呼び出し元から見ても、describe・状態・操作の結果に token の値が現れない', async () => {
      const fake = fakeInfra()
      const definition = misskey(fake.infra)
      const seen = []
      seen.push(await collect(definition.connect(person).invoke('configure', { host: HOST, token: TOKEN })))

      for (const caller of [person, agent, machine]) {
        const session = definition.connect(caller)
        seen.push(session.describe())
        seen.push(await collect(session.invoke('reload')))
        seen.push(await collect(session.invoke('post', { text: 'hello' })))
        seen.push(await collect(session.invoke('react', { note: 'note-1', reaction: '👍' })))
        seen.push(await collect(session.invoke('readNotifications')))
        seen.push(await collect(session.invoke('configure', { host: HOST, token: TOKEN })))
        for (const name of ['clientConfiguration', 'timeline', 'notifications']) seen.push(session.read(name))
      }

      assert.equal(JSON.stringify(seen).includes(TOKEN), false)
      assert.equal(fake.calls.length > 0, true)
    })

    test('検証で拒否された configure の結果にも、入力した token の値が現れない', async () => {
      const session = misskey(fakeInfra().infra).connect(person)

      const refused = [
        await collect(session.invoke('configure', { host: 'not a url', token: TOKEN })),
        await collect(session.invoke('configure', { host: 'http://example.social', token: TOKEN })),
        await collect(session.invoke('configure', { host: HOST, token: TOKEN, extra: TOKEN })),
      ]

      assert.deepEqual(refused.map((elements) => elements.at(-1).error.code), ['invalid_input', 'failed', 'invalid_input'])
      assert.equal(JSON.stringify(refused).includes(TOKEN), false)
    })
  })

  describe('項目の参照', () => {
    test('TLに無いノートへの react は unresolved_reference になり、api を呼ばない', async () => {
      const { session, calls } = await configured()
      await collect(session.invoke('reload'))

      const last = await lastOf(session.invoke('react', { note: 'note-999', reaction: '👍' }))

      assert.equal(last.error.code, 'unresolved_reference')
      assert.deepEqual(calls.map(([name]) => name), ['timeline'])
    })

    test('TLを読み込む前は、どのノートへの react も unresolved_reference になる', async () => {
      const { session, calls } = await configured()

      assert.equal((await lastOf(session.invoke('react', { note: 'note-1', reaction: '👍' }))).error.code, 'unresolved_reference')
      assert.equal(session.can('react', { note: 'note-1' }), false)
      assert.deepEqual(calls, [])
    })
  })

  describe('未設定のとき', () => {
    for (const [name, input] of [['reload', {}], ['post', { text: 'hello' }], ['readNotifications', {}]]) {
      test(`${name} は unavailable になり、api を呼ばない`, async () => {
        const fake = fakeInfra()
        const session = misskey(fake.infra).connect(person)

        const elements = await collect(session.invoke(name, input))

        assert.equal(elements.length, 1)
        assert.equal(elements[0].error.code, 'unavailable')
        assert.equal(session.can(name, {}), false)
        assert.deepEqual(fake.calls, [])
      })
    }

    test('人には、断るときのエラーに、先に済ませる操作として configure が添えられる', async () => {
      const session = misskey(fakeInfra().infra).connect(person)

      for (const [name, input] of [['reload', {}], ['post', { text: 'hello' }], ['readNotifications', {}]]) {
        assert.deepEqual(await lastOf(session.invoke(name, input)), { last: true, error: { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['configure'] } }, name)
      }
    })

    test('人には、接続設定が済むまで使えない4つの操作（reload・post・react・readNotifications）の表現に、先に済ませる操作として configure が出て、configure 自身には出ない', () => {
      const views = misskey(fakeInfra().infra).connect(person).describe().filter((view) => view.type === 'operation')

      assert.deepEqual(views.map((view) => [view.name, view.first]), [['configure', []], ['post', ['configure']], ['reload', ['configure']], ['react', ['configure']], ['readNotifications', ['configure']]])
    })

    for (const caller of [agent, machine]) {
      test(`${caller.kind} には configure が見えないので、断るときのエラーにも、操作の表現にも、先に済ませる操作は出ない`, async () => {
        const session = misskey(fakeInfra().infra).connect(caller)

        for (const [name, input] of [['reload', {}], ['post', { text: 'hello' }], ['readNotifications', {}]]) {
          assert.deepEqual(await lastOf(session.invoke(name, input)), { last: true, error: { code: 'unavailable', message: 'いまはこの操作を実行できません' } }, name)
        }
        assert.deepEqual(session.describe().filter((view) => view.type === 'operation').map((view) => view.first), [[], [], [], []])
        assert.equal(JSON.stringify(session.describe()).includes('configure'), false)
      })
    }

    test('設定すると、同じ操作が実行できるようになる', async () => {
      const fake = fakeInfra()
      const session = misskey(fake.infra).connect(person)
      assert.equal(session.can('post', {}), false)

      await collect(session.invoke('configure', { host: HOST, token: TOKEN }))

      assert.equal(session.can('post', {}), true)
    })
  })

  describe('不正な入力と失敗', () => {
    describe('受け付けない接続先の configure は failed になり、保存も状態の変更もしない', () => {
      const hosts = [
        ['ループバックでない HTTP', 'http://example.social'],
        ['ユーザー名とパスワードを含む', 'https://user:password@example.social'],
        ['パスを含む', 'https://example.social/path'],
        ['HTTP(S) でないスキーム', 'javascript:alert(1)'],
      ]
      for (const [name, host] of hosts) {
        test(name, async () => {
          const fake = fakeInfra()
          const session = misskey(fake.infra).connect(person)

          const last = await lastOf(session.invoke('configure', { host, token: TOKEN }))

          assert.equal(last.error.code, 'failed')
          assert.equal(fake.stored(), null)
          assert.deepEqual(session.read('clientConfiguration'), { ok: true, value: null })
          assert.equal(session.can('reload', {}), false)
        })
      }
    })

    test('URL として読めない接続先と空の token は、実行前に invalid_input で拒否される', async () => {
      const fake = fakeInfra()
      const session = misskey(fake.infra).connect(person)

      const badHost = await lastOf(session.invoke('configure', { host: 'example', token: TOKEN }))
      const emptyToken = await lastOf(session.invoke('configure', { host: HOST, token: '' }))

      assert.equal(badHost.error.code, 'invalid_input')
      assert.deepEqual(badHost.error.issues.map((issue) => issue.path), [['host']])
      assert.equal(emptyToken.error.code, 'invalid_input')
      assert.deepEqual(emptyToken.error.issues.map((issue) => issue.path), [['token']])
      assert.equal(fake.stored(), null)
    })

    test('空白だけの token は failed になり、保存しない', async () => {
      const fake = fakeInfra()

      const last = await lastOf(misskey(fake.infra).connect(person).invoke('configure', { host: HOST, token: '   ' }))

      assert.equal(last.error.code, 'failed')
      assert.equal(fake.stored(), null)
    })

    test('空白だけの本文の post と、空白だけのリアクションの react は failed になり、api を呼ばない', async () => {
      const { session, calls } = await configured()
      await collect(session.invoke('reload'))

      const post = await lastOf(session.invoke('post', { text: '  ' }))
      const react = await lastOf(session.invoke('react', { note: 'note-1', reaction: '' }))

      assert.equal(post.error.code, 'failed')
      assert.equal(react.error.code, 'failed')
      assert.deepEqual(calls.map(([name]) => name), ['timeline'])
    })

    test('api が失敗した reload は failed になり、前のTLを保つ', async () => {
      const { session, failing } = await configured()
      await collect(session.invoke('reload'))
      failing.add('timeline')

      const last = await lastOf(session.invoke('reload'))

      assert.deepEqual(last, { last: true, error: { code: 'failed', message: '模擬APIの失敗: timeline' } })
      assert.equal(session.read('timeline').value.length, 1)
    })

    test('api が失敗した post は failed になり、TLを読み直さない', async () => {
      const { session, calls, failing } = await configured()
      failing.add('post')

      const last = await lastOf(session.invoke('post', { text: 'hello' }))

      assert.equal(last.error.code, 'failed')
      assert.deepEqual(calls.map(([name]) => name), ['post'])
    })

    test('投稿は通ったがTLの読み直しに失敗したときは、再実行しないよう伝える failed になる', async () => {
      const { session, calls, failing } = await configured()
      failing.add('timeline')

      const last = await lastOf(session.invoke('post', { text: 'hello' }))

      assert.equal(last.error.code, 'failed')
      assert.match(last.error.message, /再実行せず/)
      assert.deepEqual(calls.map(([name]) => name), ['post', 'timeline'])
    })
  })
})
