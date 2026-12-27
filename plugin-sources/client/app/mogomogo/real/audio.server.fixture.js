/**
 * 試験の道具: 本物の HTTP で答える、偽のモゴモゴのサーバー（状態を持つ）。流れてくる更新は、ブラウザーの WebSocket を Playwright で受ける（stream）。
 * 通話サーバーの代わりは、tools/honisskey-ref/loopback.mjs の相手（同じブラウザーの中の RTCPeerConnection）。サーバーの形は manifest と stream の約束に合わせる
 */
import { createServer } from 'node:http'

/** @param {string} color @returns {string} 利用者の絵（本家の利用者には、必ずアイコンがある） */
const avatar = (color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`)}`

/** 利用者。token は、この道具だけの値（秘密ではない） */
export const USERS = Object.freeze({
  'token-a': Object.freeze({ id: 'usera', username: 'alice', name: 'アリス', host: null, avatarUrl: avatar('#86b300') }),
  'token-b': Object.freeze({ id: 'userb', username: 'bob', name: 'ボブ', host: null, avatarUrl: avatar('#f6a35b') }),
  'token-m': Object.freeze({ id: 'userm', username: 'mod', name: 'モデ', host: null, avatarUrl: avatar('#7f7fd5') }),
})

/**
 * @param {object} options
 * @param {(method: 'answer' | 'offer' | 'accept' | 'drop', ...args: string[]) => Promise<any>} options.peers 通話の相手
 * @param {Readonly<Record<string, { type: string, body: string }>>} options.files
 */
export async function startServer({ peers, files }) {
  let next = 0
  const state = {
    /** @type {Map<string, string>} 利用者の id → 配信のセッション */
    speaking: new Map(),
    /** @type {Set<string>} 取って代わられたセッション */
    replaced: new Set(),
    /** @type {Map<string, { listener: string, host: string }>} 聞き耳のセッション */
    tapping: new Map(),
    disabled: false,
    /** @type {Set<string>} 「ミュートする人 ミュートされる人」の id の組。一覧と始めた知らせから外れる */
    muted: new Set(),
    /** @type {Set<string>} ロールの決まりで、話すことも聞くことも許されていない人 */
    denied: new Set(),
    /** 配信の始めの答えを、遅らせる長さ（つなぎ直しの途中を見せる） */
    delayStartInMs: 0,
    /** @type {string | null} speak/start と listen/start が、この code で失敗する */
    refuse: null,
    /** @type {Map<string, unknown>} 利用者の設定 */
    settings: new Map(),
    /** @type {{ user: string, endpoint: string, params: Record<string, unknown> }[]} */
    requests: [],
  }
  /** @type {Set<{ user: string, channels: Map<string, string>, send: (text: string) => void }>} */
  const sockets = new Set()
  /** @param {string} channel @param {string} type @param {unknown} body @param {string | null} [user] その利用者だけ */
  const emit = (channel, type, body, user = null) => {
    for (const socket of sockets) {
      if (user !== null && socket.user !== user) continue
      // 本物のサーバーは、ミュートしている人が始めたことを、知らせない
      if (type === 'started' && state.muted.has(`${socket.user} ${Reflect.get(Object(body), 'id')}`)) continue
      for (const [id, name] of socket.channels) {
        if (name === channel) socket.send(JSON.stringify({ type: 'channel', body: { id, type, body } }))
      }
    }
  }
  const listenersOf = (/** @type {string} */ host) => [...state.tapping.values()].filter((tap) => tap.host === host).length
  const policiesOf = (/** @type {string} */ userId) => ({ 'mogomogo:canMogomogo': !state.denied.has(userId), 'mogomogo:canListenMogomogo': !state.denied.has(userId) })
  const counted = (/** @type {string} */ host) => emit('main', 'mogomogo:mogomogoListenersCountUpdated', { listenersCount: listenersOf(host) }, host)
  const fail = (/** @type {string} */ code, status = 400) => ({ status, body: { error: { code, id: 'x', message: code } } })
  const userOf = (/** @type {string} */ id) => Object.values(USERS).find((user) => user.id === id)

  /** @param {string} userId */
  const stopSpeaking = (userId) => {
    if (!state.speaking.delete(userId)) return false
    emit('mogomogo:mogomogoingUsers', 'stopped', { userId })
    for (const [id, tap] of state.tapping) if (tap.host === userId) state.tapping.delete(id)
    return true
  }

  /** @param {string} token @param {string} endpoint @param {any} params @returns {Promise<{ status: number, body?: unknown }>} */
  const answer = async (token, endpoint, params) => {
    const me = USERS[/** @type {keyof typeof USERS} */ (token)]
    if (me === undefined) return fail('AUTHENTICATION_FAILED', 401)
    const { i: _token, ...given } = params
    state.requests.push({ user: me.id, endpoint, params: given })
    const off = state.disabled && !endpoint.endsWith('/stop') && endpoint.startsWith('mogomogo/') && endpoint !== 'mogomogo/users'
    if (off) return fail('MOGOMOGO_DISABLED')
    switch (endpoint) {
      case 'i': return { status: 200, body: { id: me.id, avatarUrl: me.avatarUrl, policies: policiesOf(me.id), pluginSettings: { mogomogo: state.settings.get(me.id) } } }
      case 'i/plugin-settings/update': {
        state.settings.set(me.id, params.value)
        emit('main', 'meUpdated', { id: me.id, pluginSettings: { mogomogo: params.value } }, me.id)
        return { status: 204 }
      }
      case 'mogomogo/users': return { status: 200, body: state.disabled ? [] : [...state.speaking.keys()].reverse().filter((id) => !state.muted.has(`${me.id} ${id}`)).map(userOf) }
      case 'mogomogo/show': return { status: 200, body: { isMogomogoing: state.speaking.has(params.userId) } }
      case 'mogomogo/config': return { status: 200, body: { iceServers: [], keepAliveIntervalSec: 1, maxBitrate: 128_000 } }
      case 'mogomogo/speak/start': {
        if (state.refuse !== null) return fail(state.refuse)
        await new Promise((resolve) => { setTimeout(resolve, state.delayStartInMs) })
        const sessionId = `speak-${++next}`
        const sdp = await peers('answer', sessionId, params.sdp)
        const previous = state.speaking.get(me.id)
        if (previous !== undefined) state.replaced.add(previous)
        state.speaking.delete(me.id)
        state.speaking.set(me.id, sessionId)
        emit('mogomogo:mogomogoingUsers', 'started', me)
        return { status: 200, body: { sessionId, sessionDescription: { type: 'answer', sdp } } }
      }
      case 'mogomogo/speak/keep-alive': {
        if (state.speaking.get(me.id) === params.sessionId) return { status: 200, body: { listenersCount: listenersOf(me.id) } }
        return fail(state.replaced.has(params.sessionId) ? 'MOGOMOGO_REPLACED' : 'NOT_MOGOMOGOING')
      }
      case 'mogomogo/speak/stop': {
        if (state.speaking.get(me.id) === params.sessionId) stopSpeaking(me.id)
        return { status: 204 }
      }
      case 'mogomogo/listen/start': {
        if (state.refuse !== null) return fail(state.refuse)
        if (!state.speaking.has(params.userId)) return fail('NOT_MOGOMOGOING')
        const sessionId = `tap-${++next}`
        const offered = await peers('offer', sessionId)
        state.tapping.set(sessionId, { listener: me.id, host: params.userId })
        counted(params.userId)
        return { status: 200, body: { sessionId, tracks: [{ mid: offered.mid }], requiresImmediateRenegotiation: true, sessionDescription: { type: 'offer', sdp: offered.sdp } } }
      }
      case 'mogomogo/listen/renegotiate': {
        await peers('accept', params.sessionId, params.sdp)
        return { status: 204 }
      }
      case 'mogomogo/listen/keep-alive': {
        const tap = state.tapping.get(params.sessionId)
        if (tap === undefined) return fail('NO_SUCH_LISTEN_SESSION')
        return { status: 200, body: { isMogomogoing: state.speaking.has(tap.host), listenersCount: listenersOf(tap.host) } }
      }
      case 'mogomogo/listen/stop': {
        const tap = state.tapping.get(params.sessionId)
        state.tapping.delete(params.sessionId)
        if (tap !== undefined) counted(tap.host)
        return { status: 204 }
      }
      case 'admin/mogomogo/stop': {
        const was = stopSpeaking(params.userId)
        if (was) emit('main', 'mogomogo:mogomogoStoppedByModerator', {}, params.userId)
        return { status: 200, body: { wasMogomogoing: was } }
      }
      default: return fail('NO_SUCH_ENDPOINT', 404)
    }
  }

  const server = createServer((request, response) => {
    const url = String(request.url)
    if (request.method === 'GET') {
      const file = Object.hasOwn(files, url) ? files[url] : null
      if (file === null) response.writeHead(404).end()
      else response.writeHead(200, { 'Content-Type': `${file.type}; charset=utf-8` }).end(file.body)
      return
    }
    /** @type {Buffer[]} */
    const chunks = []
    request.on('data', (chunk) => { chunks.push(chunk) }).on('end', async () => {
      try {
        const params = JSON.parse(Buffer.concat(chunks).toString() || '{}')
        const { status, body } = await answer(params.i, url.slice('/api/'.length), params)
        response.writeHead(status, { 'content-type': 'application/json' }).end(body === undefined ? undefined : JSON.stringify(body))
      } catch (error) {
        console.error(error)
        response.writeHead(500).end()
      }
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(undefined)) })
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())

  /** ロールを付けて、許可を外す（本物のサーバーは、本人の main へ meUpdated を流す） */
  const deny = (/** @type {string} */ userId) => {
    state.denied.add(userId)
    emit('main', 'meUpdated', { id: userId, policies: policiesOf(userId) }, userId)
  }

  return {
    deny,
    origin: `http://127.0.0.1:${port}`,
    state,
    /** @param {string} endpoint @param {string} [user] */
    paramsOf: (endpoint, user) => state.requests.filter((request) => request.endpoint === endpoint && (user === undefined || request.user === user)).map((request) => request.params),
    /** 流れてくる更新の接続を受ける（context.routeWebSocket に渡す） @param {any} route */
    stream: (route) => {
      const token = new URL(route.url()).searchParams.get('i') ?? ''
      const socket = { user: USERS[/** @type {keyof typeof USERS} */ (token)]?.id ?? '', channels: new Map(), send: (/** @type {string} */ text) => route.send(text) }
      sockets.add(socket)
      route.onMessage((/** @type {string | Buffer} */ data) => {
        const { type, body } = JSON.parse(String(data))
        if (type === 'connect') {
          socket.channels.set(body.id, body.channel)
          route.send(JSON.stringify({ type: 'connected', body: { id: body.id } }))
        } else if (type === 'disconnect') socket.channels.delete(body.id)
      })
      route.onClose(() => { sockets.delete(socket) })
    },
    /** 状態を、初めに戻す */
    reset: () => {
      state.speaking.clear()
      state.replaced.clear()
      state.tapping.clear()
      state.settings.clear()
      state.disabled = false
      state.muted.clear()
      state.denied.clear()
      state.delayStartInMs = 0
      state.refuse = null
      state.requests.length = 0
    },
    close: () => new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    }),
  }
}
