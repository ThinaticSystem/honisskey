/**
 * Misskey の API を模したサーバー。127.0.0.1 だけで待ち受け、受けた要求を記録する。
 * 応答はサーバー側の形（user.username、emojis、reactions）で返すので、インフラ層の写像も通る。
 */
import { createServer } from 'node:http'

/**
 * @typedef {{ path: string, authorization: string | undefined, body: Record<string, unknown> }} RecordedRequest
 * @typedef {{ id: string, text: string, emojis?: Record<string, string>, user: { username: string }, reactions: Record<string, number> }} ServerNote
 */

/**
 * @param {object} [options]
 * @param {number | null} [options.rejectWith] 指定すると、すべての要求をこの状態コードで断る
 * @returns {Promise<{ url: string, requests: RecordedRequest[], close: () => Promise<void> }>}
 */
export async function startMockServer({ rejectWith = null } = {}) {
  /** @type {RecordedRequest[]} */
  const requests = []
  /** @type {ServerNote[]} */
  let notes = [{
    id: 'note-1',
    text: 'hello :my_emoji: <script>evil</script>',
    emojis: { my_emoji: 'https://example.social/emoji/my_emoji.webp' },
    user: { username: 'alice' },
    reactions: { ':my_emoji:': 2 },
  }]
  /**
   * @param {string} path
   * @param {Record<string, unknown>} body
   * @returns {unknown} 応答の JSON。本文なしで成功なら null、知らないパスなら undefined
   */
  const respond = (path, body) => {
    if (path === '/api/notes/hybrid-timeline') return notes
    if (path === '/api/i/notifications') return [{ id: 'notification-1', type: 'reaction', user: { username: 'bob' }, note: { text: 'hello' } }]
    if (path === '/api/notes/create') {
      const createdNote = { id: `note-${notes.length + 1}`, text: String(body.text), user: { username: 'me' }, reactions: {} }
      notes = [createdNote, ...notes]
      return { createdNote }
    }
    if (path === '/api/notes/reactions/create') {
      const reaction = String(body.reaction)
      notes = notes.map((note) => (note.id === body.noteId ? { ...note, reactions: { ...note.reactions, [reaction]: (note.reactions[reaction] ?? 0) + 1 } } : note))
      return null
    }
    return undefined
  }
  const server = createServer((request, response) => {
    let text = ''
    request.setEncoding('utf8').on('data', (chunk) => { text += chunk }).on('end', () => {
      const path = request.url ?? ''
      /** @type {Record<string, unknown>} */
      const body = JSON.parse(text)
      requests.push({ path, authorization: request.headers.authorization, body })
      const result = rejectWith === null ? respond(path, body) : undefined
      if (result === undefined) {
        // 断るときの本文に鍵を写して、クライアントがそれを表示しないことを確かめられるようにする
        response.writeHead(rejectWith ?? 404, { 'content-type': 'text/plain' }).end(`rejected ${request.headers.authorization}`)
      } else if (result === null) {
        response.writeHead(204).end()
      } else {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
      }
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => { resolve(null) }) })
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('模擬サーバーが待ち受けていません')
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.close(() => { resolve() })
      server.closeAllConnections()
    }),
  }
}
