import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApi, createBrowserStorage, createFileStorage, createInfra } from './infra.js'

// テスト用の作り物の値。実在のサーバーにも鍵にも対応しない
const TOKEN = 'test-token'
const connection = { host: 'https://example.social', token: TOKEN }

/** 要求を記録し、決めた応答を返す偽の fetch */
const fakeFetch = (respond) => {
  const requests = []
  return {
    requests,
    fetch: async (url, init) => {
      requests.push({ url, init })
      return respond(url, init)
    },
  }
}
const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

describe('misskey のインフラ層', () => {
  describe('createApi（サーバーとの通信）', () => {
    test('要求は、POST の JSON、Bearer の Authorization、credentials omit で送り、転送には従わない', async () => {
      const fake = fakeFetch(() => json([]))

      await createApi(fake.fetch).timeline(connection)

      assert.equal(fake.requests.length, 1)
      assert.equal(fake.requests[0].url, 'https://example.social/api/notes/hybrid-timeline')
      assert.deepEqual(fake.requests[0].init, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        credentials: 'omit',
        redirect: 'error',
        body: '{"limit":20}',
      })
    })

    test('タイムラインの応答を、ノートのスキーマの形（本文は { text, images }）へ写す', async () => {
      const fake = fakeFetch(() => json([{
        id: 'note-1',
        text: 'hello :my_emoji:',
        emojis: { my_emoji: 'https://example.social/emoji/my_emoji.webp' },
        user: { username: 'alice', host: null },
        reactions: { ':my_emoji:': 2 },
        createdAt: '2026-12-01T00:00:00.000Z',
        visibility: 'public',
      }]))

      assert.deepEqual(await createApi(fake.fetch).timeline(connection), [{
        id: 'note-1',
        author: 'alice',
        text: { text: 'hello :my_emoji:', images: { my_emoji: 'https://example.social/emoji/my_emoji.webp' } },
        reactions: { ':my_emoji:': 2 },
      }])
    })

    test('通知は既読にしない指定で読み、通知のスキーマの形へ写す', async () => {
      const fake = fakeFetch(() => json([{ id: 'notification-1', type: 'reaction', user: { username: 'bob' }, note: { text: 'hello' } }]))

      const notices = await createApi(fake.fetch).notifications(connection)

      assert.equal(fake.requests[0].url, 'https://example.social/api/i/notifications')
      assert.equal(fake.requests[0].init.body, '{"limit":20,"markAsRead":false}')
      assert.deepEqual(notices, [{ id: 'notification-1', author: 'bob', type: 'reaction' }])
    })

    test('投稿とリアクションは、本文とノートのIDを送り、値を返さない', async () => {
      const fake = fakeFetch((url) => (url.endsWith('/notes/create') ? json({ createdNote: { id: 'note-2' } }) : { ok: true, status: 204, json: async () => { throw new Error('本文なし') } }))
      const api = createApi(fake.fetch)

      const posted = await api.post(connection, 'hello')
      const reacted = await api.react(connection, 'note-1', ':my_emoji:')

      assert.deepEqual([posted, reacted], [undefined, undefined])
      assert.deepEqual(fake.requests.map((request) => [request.url, request.init.body]), [
        ['https://example.social/api/notes/create', '{"text":"hello"}'],
        ['https://example.social/api/notes/reactions/create', '{"noteId":"note-1","reaction":":my_emoji:"}'],
      ])
    })

    test('応答に欠けた項目は既定の値で補い、形の合わない絵文字やリアクションは落とす', async () => {
      const fake = fakeFetch(() => json([{ id: 'note-1', emojis: { ok: 'https://example.social/a.webp', bad: 1 }, reactions: { '👍': 1, minus: -1, text: 'x' } }]))

      assert.deepEqual(await createApi(fake.fetch).timeline(connection), [{
        id: 'note-1',
        author: '?',
        text: { text: '', images: { ok: 'https://example.social/a.webp' } },
        reactions: { '👍': 1 },
      }])
    })

    describe('失敗は、鍵や応答の中身を含まない文言の例外にする', () => {
      const cases = [
        ['サーバーが断った', () => ({ ok: false, status: 403, json: async () => ({ error: TOKEN }) }), /HTTP 403/],
        ['通信できない', () => { throw new TypeError(`fetch failed ${TOKEN}`) }, /通信できません/],
        ['JSON として読めない', () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError(TOKEN) } }), /JSON/],
        ['一覧でない', () => json({ notes: [] }), /応答形式が不正/],
        ['ID の無いノート', () => json([{ text: 'x' }]), /応答形式が不正/],
      ]
      for (const [name, respond, pattern] of cases) {
        test(name, async () => {
          await assert.rejects(createApi(fakeFetch(respond).fetch).timeline(connection), (error) => {
            assert.match(error.message, pattern)
            assert.equal(error.message.includes(TOKEN), false)
            return true
          })
        })
      }

      test('作られたノートを返さない投稿の応答', async () => {
        await assert.rejects(createApi(fakeFetch(() => json({})).fetch).post(connection, 'hello'), /投稿の応答形式が不正/)
      })
    })
  })

  describe('createFileStorage（Node の設定ファイル）', () => {
    let root = ''
    before(() => { root = mkdtempSync(join(tmpdir(), 'msie-misskey-infra-')) })
    after(() => { rmSync(root, { recursive: true, force: true }) })
    const fresh = () => join(mkdtempSync(join(root, 'case-')), 'config')

    test('保存が無ければ null を返す', () => {
      assert.equal(createFileStorage(fresh()).load(), null)
    })

    test('保存した接続設定を、別の storage から読める', () => {
      const directory = fresh()

      createFileStorage(directory).save(connection)

      assert.deepEqual(createFileStorage(directory).load(), connection)
    })

    test('ディレクトリを 0700、ファイルを 0600 で作り、一時ファイルを残さない', () => {
      const directory = fresh()

      createFileStorage(directory).save(connection)

      assert.equal(statSync(directory).mode & 0o777, 0o700)
      assert.equal(statSync(join(directory, 'config.json')).mode & 0o777, 0o600)
      assert.deepEqual(readdirSync(directory), ['config.json'])
    })

    test('保存し直すと、前の内容を置き換え、ファイルは 0600 のままになる', () => {
      const directory = fresh()
      const storage = createFileStorage(directory)
      storage.save(connection)

      storage.save({ host: 'http://127.0.0.1:8765', token: 'another-placeholder' })

      assert.deepEqual(JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')), { host: 'http://127.0.0.1:8765', token: 'another-placeholder' })
      assert.equal(statSync(join(directory, 'config.json')).mode & 0o777, 0o600)
    })

    describe('中身の不正な設定ファイルは、中身を含まない文言の例外にする', () => {
      const cases = [
        ['JSON でない', 'not json'],
        ['受け付けない接続先', JSON.stringify({ host: 'http://example.social', token: TOKEN })],
        ['鍵が無い', JSON.stringify({ host: 'https://example.social' })],
        ['鍵が空白だけ', JSON.stringify({ host: 'https://example.social', token: '  ' })],
        ['object でない', '[]'],
      ]
      for (const [name, text] of cases) {
        test(name, () => {
          const directory = fresh()
          createFileStorage(directory).save(connection)
          writeFileSync(join(directory, 'config.json'), text)

          assert.throws(() => createFileStorage(directory).load(), (error) => {
            assert.equal(error.message, '設定ファイルが不正です')
            return true
          })
        })
      }
    })

    test('設定ファイルの場所がディレクトリで読めないときは、読めないことだけを伝える', () => {
      const directory = fresh()
      createFileStorage(join(directory, 'config.json')).save(connection)

      assert.throws(() => createFileStorage(directory).load(), (error) => {
        assert.equal(error.message, '設定ファイルを読めません')
        return true
      })
    })
  })

  describe('createBrowserStorage（ブラウザーの保存先）', () => {
    const fakeStore = () => {
      const items = new Map()
      return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) } }
    }

    test('保存が無ければ null を返し、保存した接続設定は読み戻せる', () => {
      const store = fakeStore()
      const storage = createBrowserStorage(store)

      assert.equal(storage.load(), null)
      storage.save(connection)
      assert.deepEqual(createBrowserStorage(store).load(), connection)
      assert.deepEqual([...store.items.keys()], ['msie-misskey-config'])
    })

    test('中身が不正なら、例外にせず null を返す', () => {
      const store = fakeStore()
      store.setItem('msie-misskey-config', JSON.stringify({ host: 'http://example.social', token: TOKEN }))

      assert.equal(createBrowserStorage(store).load(), null)
    })
  })

  describe('createInfra（実行環境に合ったインフラ層）', () => {
    // 利用者の実際の設定に触れないよう、設定ディレクトリを一時ディレクトリへ向け、終わったら元へ戻す
    const original = process.env.XDG_CONFIG_HOME
    let configHome = ''
    before(() => {
      configHome = mkdtempSync(join(tmpdir(), 'msie-misskey-xdg-'))
      process.env.XDG_CONFIG_HOME = configHome
    })
    after(() => {
      if (original === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = original
      rmSync(configHome, { recursive: true, force: true })
    })

    test('Node では、XDG の設定ディレクトリの下の msie-misskey/config.json に保存し、別に作ったインフラ層から読める', () => {
      const infra = createInfra()

      assert.equal(infra.storage.load(), null)
      infra.storage.save(connection)

      assert.deepEqual(JSON.parse(readFileSync(join(configHome, 'msie-misskey', 'config.json'), 'utf8')), connection)
      assert.deepEqual(createInfra().storage.load(), connection)
    })
  })
})
