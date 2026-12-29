/**
 * 試験の道具: ホストの通信の口（api・stream・pollingIntervalInMs・account・watchAccount。約束は adapter/misskey.contract.js）の代わり。
 * 本物はホスト（本家の misskeyApi と WebSocket 1 本）。ここは、偽のサーバーへ fetch と WebSocket で送る。Node と、試験のページの両方で読む
 */

/**
 * @param {object} options
 * @param {string} options.origin
 * @param {string | null} options.token null なら、名乗らない（account も null）
 * @param {{ policies: Record<string, unknown>, settings: unknown } | null} [options.account] 起こした時の、利用者の分
 * @param {boolean} [options.realtime] リアルタイムモードが入か。切なら stream は null
 * @param {number} [options.pollingInMs]
 * @param {typeof globalThis.fetch} [options.fetch]
 * @param {typeof globalThis.WebSocket} [options.WebSocket]
 * @param {(run: () => void, delayInMs: number) => unknown} [options.setTimeout]
 */
export function fakePorts({
  origin,
  token,
  account = null,
  realtime = true,
  pollingInMs = 15_000,
  fetch = globalThis.fetch,
  WebSocket = globalThis.WebSocket,
  setTimeout = globalThis.setTimeout.bind(globalThis),
}) {
  let current = token === null ? null : account
  /** @type {Set<() => void>} */
  const watchers = new Set()
  /** @type {Set<() => void>} */
  const disabled = new Set()
  /** @type {Map<string, { channel: string, handlers: any }>} */
  const joined = new Map()
  let lastId = 0
  /** @type {WebSocket | null} */
  let socket = null

  /** @param {string} type @param {Record<string, unknown>} body */
  const send = (type, body) => {
    if (socket?.readyState === 1) socket.send(JSON.stringify({ type, body }))
  }
  const open = () => {
    const opening = new WebSocket(`${origin.replace(/^http/, 'ws')}/streaming${token === null ? '' : `?i=${token}`}`)
    socket = opening
    opening.onopen = () => { for (const [id, { channel }] of joined) send('connect', { channel, id, pong: true }) }
    opening.onmessage = (event) => {
      const message = JSON.parse(String(event.data))
      const to = joined.get(message.body?.id)
      if (message.type === 'connected') to?.handlers.connected?.()
      else if (message.type === 'channel') to?.handlers.message?.(message.body.type, message.body.body)
    }
    opening.onclose = () => {
      socket = null
      for (const { handlers } of joined.values()) handlers.disconnected?.()
      if (joined.size > 0) setTimeout(open, 1_000)
    }
  }

  return {
    ports: {
      /** @param {string} endpoint @param {Record<string, unknown>} [params] */
      api: async (endpoint, params = {}) => {
        const response = await fetch(`${origin}/api/${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(token === null ? params : { ...params, i: token }),
        })
        if (response.status === 204) return null
        const body = await response.json()
        if (response.ok) return body
        throw { code: body.error.code, id: body.error.id ?? null, message: body.error.message ?? '' }
      },
      stream: realtime
        ? {
            /** @param {string} channel @param {any} handlers */
            subscribe: (channel, handlers) => {
              const id = String(++lastId)
              joined.set(id, { channel, handlers })
              if (socket === null) open()
              else send('connect', { channel, id, pong: true })
              return () => {
                if (!joined.delete(id)) return
                send('disconnect', { id })
                if (joined.size === 0) socket?.close()
              }
            },
          }
        : null,
      pollingIntervalInMs: () => pollingInMs,
      account: () => (current === null ? null : structuredClone(current)),
      /** @param {() => void} changed */
      watchAccount: (changed) => {
        watchers.add(changed)
        return () => { watchers.delete(changed) }
      },
      /** @param {() => void} turnedOff */
      watchDisabled: (turnedOff) => {
        disabled.add(turnedOff)
        return () => { disabled.delete(turnedOff) }
      },
    },
    /** この画面の管理で、無効にする・取り消すを、サーバーが受け付けた */
    disable: () => { for (const turnedOff of [...disabled]) turnedOff() },
    /** 本家の $i が変わった（meUpdated など） @param {Partial<{ policies: Record<string, unknown>, settings: unknown }>} next */
    update: (next) => {
      if (current === null) return
      current = { ...current, ...next }
      for (const watcher of [...watchers]) watcher()
    },
    watching: () => watchers.size,
  }
}

/** @param {Record<string, unknown>} policies `i` の形（頭が `mogomogo:`） @returns {Record<string, unknown>} ホストの account の形 */
export const ownPolicies = (policies) =>
  Object.fromEntries(Object.entries(policies).flatMap(([name, value]) => (name.startsWith('mogomogo:') ? [[name.slice('mogomogo:'.length), value]] : [])))

/**
 * 試験のページのための、ホストの代わり。利用者の分は、本家の $i と同じく、起こす時の `i` と、main の meUpdated で持つ（どちらも、ホストの仕事で、プラグインは呼ばない）
 * @param {{ origin: string, token: string | null }} options
 */
export async function hostStandIn({ origin, token }) {
  const me = /** @type {any} */ (token === null ? null : await fakePorts({ origin, token }).ports.api('i'))
  const host = fakePorts({ origin, token, account: me === null ? null : { policies: ownPolicies(me.policies), settings: me.pluginSettings?.mogomogo ?? null } })
  host.ports.stream?.subscribe('main', {
    /** @param {string} type @param {any} body */
    message: (type, body) => {
      if (type !== 'meUpdated') return
      host.update({
        ...(body.policies === undefined ? {} : { policies: ownPolicies(body.policies) }),
        ...(body.pluginSettings === undefined ? {} : { settings: body.pluginSettings.mogomogo ?? null }),
      })
    },
  })
  return host
}
