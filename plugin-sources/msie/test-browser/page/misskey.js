/**
 * テスト用のページ: misskey の宣言と、偽の api・storage。通信はしない。
 * APIキーの値は記録せず、テストが渡した期待値（pageOptions.expectedToken）と合ったかどうかだけを残す。
 * pageOptions.arranged が真なら、関係を付けた組み立て関数（relations.js）で組み立てる。
 * pageOptions.connection を渡すと、その接続設定を保存済みにして始める（ページを開き直した後の様子）。
 */
import { misskey } from '../../app/misskey/app.js'
import { misskeyArranged } from '../../app/misskey/relations.js'
import { start } from './observe.js'

const { expectedToken, arranged = false, connection = null } = globalThis.pageOptions

/** @type {{ endpoint: string, host: string, authorized: boolean, detail: unknown }[]} */
const calls = []
const record = (endpoint, connection, detail = null) => {
  calls.push({ endpoint, host: connection.host, authorized: connection.token === expectedToken, detail })
}

// 本文は第三者由来を模す。画像にしてよい対応（my_emoji）と、してはいけない対応、HTML として解釈されてはいけない文字を含む
const notes = [{
  id: 'note-1',
  author: 'alice',
  text: {
    text: 'hello :my_emoji: :missing: :unsafe: :http_emoji: :with_credentials: <script>globalThis.injected = true</script><img src=x onerror="globalThis.injected = true">',
    images: {
      my_emoji: 'https://emoji.invalid/my_emoji.png',
      unsafe: 'javascript:globalThis.injected = true',
      http_emoji: 'http://emoji.invalid/insecure.png',
      with_credentials: 'https://user:password@emoji.invalid/private.png',
    },
  },
  reactions: { ':my_emoji:': 2 },
}]

let stored = connection

const definition = (arranged ? misskeyArranged : misskey)({
  storage: { load: () => stored, save: (connection) => { stored = connection } },
  api: {
    timeline: async (connection) => {
      record('timeline', connection)
      return structuredClone(notes)
    },
    notifications: async (connection) => {
      record('notifications', connection)
      return [{ id: 'notification-1', author: 'bob', type: 'reaction' }]
    },
    post: async (connection, text) => {
      record('post', connection, text)
      notes.unshift({ id: `note-${notes.length + 1}`, author: 'me', text: { text, images: {} }, reactions: {} })
    },
    react: async (connection, noteId, reaction) => {
      record('react', connection, { noteId, reaction })
      const note = notes.find((candidate) => candidate.id === noteId)
      note.reactions[reaction] = (note.reactions[reaction] ?? 0) + 1
    },
  },
})

globalThis.testControl = { calls }
globalThis.started = start(definition)
