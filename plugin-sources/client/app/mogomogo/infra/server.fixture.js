/**
 * 試験の道具: 偽の fetch・WebSocket・タイマー。サーバーの形は、manifest と upstream の stream の約束に合わせる
 */

import { fakePorts } from './host.fixture.js'

export const ORIGIN = 'https://misskey.invalid'
export const USERS_CHANNEL = 'mogomogo:mogomogoingUsers'

/** @param {string} id @param {Record<string, unknown>} [more] */
export const lite = (id, more = {}) => ({ id, username: id, name: id.toUpperCase(), host: null, avatarUrl: `${ORIGIN}/avatar/${id}.png`, ...more })

/** 待っている約束を全部進める（タイマーは偽物なので、時間は進まない） */
export const settle = async () => {
  for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

export function fakeTimers() {
  let next = 0
  /** @type {Map<number, { run: () => void, delayInMs: number }>} */
  const waiting = new Map()
  /** @type {Map<number, { run: () => void, intervalInMs: number }>} */
  const every = new Map()

  return {
    /** @param {() => void} run @param {number} delayInMs */
    setTimeout: (run, delayInMs) => { waiting.set(++next, { run, delayInMs }); return next },
    /** @param {number} handle */
    clearTimeout: (handle) => { waiting.delete(handle) },
    /** @param {() => void} run @param {number} intervalInMs */
    setInterval: (run, intervalInMs) => { every.set(++next, { run, intervalInMs }); return next },
    /** @param {number} handle */
    clearInterval: (handle) => { every.delete(handle) },
    delays: () => [...waiting.values()].map((timer) => timer.delayInMs),
    intervals: () => [...every.values()].map((timer) => timer.intervalInMs),
    /** 待っているものを 1 回ずつ鳴らす */
    fire: () => {
      const due = [...waiting.values()]
      waiting.clear()
      for (const timer of due) timer.run()
    },
    tick: () => { for (const timer of [...every.values()]) timer.run() },
  }
}

/**
 * @typedef {{ url: string, endpoint: string, init: RequestInit, params: Record<string, unknown> }} Request
 * @typedef {(params: Record<string, unknown>) => unknown} Route 本文を返す（undefined は 204）。{ status, error } を投げると、その誤りで答える
 */

/** 偽の WebSocket。作られた順に、made へ入る。サーバーの側の操作（accept・drop・emit）は、試験が呼ぶ */
class FakeSocket {
  static OPEN = 1

  /** @param {string} url @param {FakeSocket[]} made */
  constructor(url, made) {
    this.url = url
    this.readyState = 0
    /** @type {{ type: string, body: { id: string, channel?: string, pong?: boolean } }[]} 画面が送ったもの */
    this.sent = []

    /** @type {(() => void) | null} */
    this.onopen = null
    /** @type {(() => void) | null} */
    this.onclose = null

    /** @type {((event: { data: string }) => void) | null} */
    this.onmessage = null
    made.push(this)
  }

  /** @param {string} data */
  send(data) { this.sent.push(JSON.parse(data)) }

  close() { this.drop() }

  /** サーバー側: 開いて、入った channel すべてに connected を返す */
  accept() {
    this.readyState = 1
    this.onopen?.()
    for (const { type, body } of this.sent) if (type === 'connect') this.receive({ type: 'connected', body: { id: body.id } })
  }

  drop() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.()
  }

  /** @param {unknown} message */
  receive(message) { this.onmessage?.({ data: JSON.stringify(message) }) }

  /**
   * サーバー側: その channel に知らせを流す
   * @param {string} channel
   * @param {string} type
   * @param {unknown} body
   */
  emit(channel, type, body) {
    const joined = this.sent.find((message) => message.type === 'connect' && message.body.channel === channel)
    if (joined === undefined) throw new Error(`not joined: ${channel}`)
    this.receive({ type: 'channel', body: { id: joined.body.id, type, body } })
  }
}

/** 通話のライブラリが投げる、マイクの失敗 @param {string} reason @param {Error} [cause] ブラウザーの誤り */
export const mediaError = (reason, cause) => Object.assign(new Error(`Audio input failed: ${reason}`, { cause }), { code: 'MEDIA_INPUT_ERROR', reason })

/** 通話のライブラリが投げる、接続の失敗 @param {string} reason */
export const webRtcError = (reason) => Object.assign(new Error(`WebRTC failed: ${reason}`), { code: 'WEB_RTC_ERROR', reason })

export const CONFIG = Object.freeze({ iceServers: [{ urls: 'stun:x' }], keepAliveIntervalSec: 20, maxBitrate: 128_000 })

/**
 * @param {object} [options]
 * @param {ReturnType<typeof lite>[]} [options.users] 一覧に居る人
 * @param {Record<string, boolean>} [options.policies] `i` の policies
 * @param {boolean} [options.accepts] WebSocket を、すぐ開くか（偽なら、試験が socket.accept を呼ぶ）
 */
export function fakeServer({ users = [], policies = { 'mogomogo:canMogomogo': true, 'mogomogo:canListenMogomogo': true }, accepts = false } = {}) {
  /** @type {Request[]} */
  const requests = []
  let speaking = 0
  let tapping = 0
  /** @type {Map<string, PromiseWithResolvers<void>>} 答えを止めている API */
  const held = new Map()

  /** @type {Map<string, string | null>} 断っている API と、誤りの名前（null なら、届かない） */
  const refused = new Map()
  /** @type {FakeSocket[]} */
  const sockets = []

  /** @type {Record<string, Route>} */
  const routes = {
    i: () => ({ id: 'me', avatarUrl: `${ORIGIN}/avatar/me.png`, policies }),
    'mogomogo/users': () => server.users,
    'mogomogo/config': () => CONFIG,
    'mogomogo/speak/start': () => ({ sessionId: `speak-${++speaking}`, sessionDescription: { type: 'answer', sdp: 'answer' } }),
    'mogomogo/speak/stop': () => undefined,
    'mogomogo/listen/start': ({ userId }) => ({ sessionId: `tap-${userId}-${++tapping}`, tracks: [], requiresImmediateRenegotiation: false }),
    'mogomogo/listen/stop': () => undefined,
    'i/plugin-settings/update': () => undefined,
    'admin/mogomogo/stop': () => ({ wasMogomogoing: true }),
  }

  const server = {
    users: [...users],
    requests,
    sockets,
    routes,
    /** @type {typeof globalThis.fetch} */
    fetch: async (input, init = {}) => {
      const url = String(input)
      const endpoint = url.slice(`${ORIGIN}/api/`.length)
      const params = JSON.parse(String(init.body))
      requests.push({ url, endpoint, init, params })
      await held.get(endpoint)?.promise
      const code = refused.get(endpoint)
      if (code === null) throw new TypeError('Failed to fetch')
      if (code !== undefined) return Response.json({ error: { code, id: 'x' } }, { status: 400 })

      const route = routes[endpoint]
      try {
        if (route === undefined) throw { status: 404, error: { code: 'NO_SUCH_ENDPOINT', id: 'x' } }
        const body = await route(params)
        return body === undefined ? new Response(null, { status: 204 }) : Response.json(body)
      } catch (thrown) {
        const { status, error } = /** @type {{ status?: number, error?: unknown }} */ (thrown)
        if (status === undefined) throw thrown
        return Response.json({ error }, { status })
      }
    },
    /** 本物の WebSocket の代わり（使う口だけを持つ） */
    WebSocket: /** @type {any} */ (class extends FakeSocket {
      /** @param {string} url */
      constructor(url) {
        super(url, sockets)
        if (accepts) queueMicrotask(() => { this.accept() })
      }
    }),
    /** release を呼ぶまで、その API に答えない @param {string} endpoint */
    hold: (endpoint) => { held.set(endpoint, Promise.withResolvers()) },
    release: () => {
      for (const { resolve } of held.values()) resolve()
      held.clear()
    },
    /** accept を呼ぶまで、その API を断る @param {string} endpoint @param {string | null} code 誤りの名前。null なら、届かない */
    refuse: (endpoint, code) => { refused.set(endpoint, code) },
    /** @param {string} endpoint */
    accept: (endpoint) => { refused.delete(endpoint) },
    /** @param {string} endpoint */
    count: (endpoint) => requests.filter((request) => request.endpoint === endpoint).length,
    /** いちばん新しいつながり @returns {FakeSocket} */
    get socket() { return /** @type {FakeSocket} */ (sockets.at(-1)) },
  }

  return server
}

/** 偽の通話のライブラリ（mogomogo/client の、この画面が使う所）。要求は、渡された transport でサーバーへ出す。知らせは、試験が emit する */
export function fakeClient({ devices = [{ deviceId: 'mic-a', label: 'A' }, { deviceId: 'mic-b', label: 'B' }], channels = 2, permitted = true } = {}) {
  /** @type {any[]} 作られたセッション */
  const sessions = []
  const state = {
    devices: devices.map((device) => ({ kind: 'audioinput', ...device })),
    /** マイクの許可が在るか。無い間は、機器の名前も id も空 */
    permitted,
    /** @type {unknown} 次の 1 回の始めで投げる値 */
    failStart: null,
    /** @type {string | undefined} 前に選んだ機器が無かったと答える id */
    unavailable: undefined,
  }

  const listed = () => (state.permitted ? state.devices : [{ kind: 'audioinput', deviceId: '', label: '' }])
  const channelsOf = (/** @type {string | undefined} */ id) =>
    (id === undefined ? state.devices[0] : state.devices.find((device) => device.deviceId === id))?.channels ?? channels

  /** @returns {any} */
  const base = (/** @type {any} */ transport, /** @type {string} */ id, /** @type {any} */ options) => {
    /** @type {Map<string, ((...args: any[]) => void)[]>} */
    const listeners = new Map()
    const session = {
      transport, options, mogomogoSessionId: id, tappersCount: 0, playbackBlocked: false, ended: false,
      on: (/** @type {string} */ name, /** @type {(...args: any[]) => void} */ run) => { listeners.set(name, [...(listeners.get(name) ?? []), run]) },
      emit: (/** @type {string} */ name, /** @type {unknown[]} */ ...args) => { for (const run of listeners.get(name) ?? []) run(...args) },
      /** サーバーの答えで終わる（自分の stop ではない） */
      end: async (/** @type {string} */ reason) => {
        if (session.ended) return
        session.ended = true
        await transport.stop({ mogomogoSessionId: session.mogomogoSessionId }).catch(() => {})
        session.emit('end', reason)
      },
      stop: () => session.end('stopped'),
    }

    sessions.push(session)
    return session
  }

  return {
    sessions,
    state,
    listAudioInputDevices: async ({ requestPermission = false } = {}) => {
      if (requestPermission) state.permitted = true
      return listed()
    },
    isVolumeAdjustable: () => true,
    isAudioInputPermitted: (/** @type {{ label: string }[]} */ list) => list.some((device) => device.label !== ''),
    MutteringSession: {
      start: async (/** @type {any} */ options) => {
        const failure = state.failStart
        state.failStart = null
        if (failure !== null) throw failure

        state.permitted = true
        const { mogomogoSessionId } = await options.transport.start({ sessionDescription: { type: 'offer', sdp: 'offer' }, tracks: [] })
        const session = base(options.transport, mogomogoSessionId, options)
        return Object.assign(session, {
          startedAt: 1000,
          channelMode: options.channelMode,
          inputChannelCount: channelsOf(options.deviceId),
          unavailableDeviceId: state.unavailable,
          reminderInterval: options.reminderInterval,
          switched: /** @type {(string | undefined)[]} */ ([]),
          switchInputDevice: async (/** @type {string | undefined} */ id) => {
            session.switched.push(id)
            session.inputChannelCount = channelsOf(id)
          },
          setChannelMode: async (/** @type {string} */ mode) => { session.channelMode = mode },
          setReminderInterval: (/** @type {number | undefined} */ interval) => { session.reminderInterval = interval },
        })
      },
    },
    TappingSession: {
      start: async (/** @type {any} */ options) => {
        const answer = await options.transport.start()
        if (answer.requiresImmediateRenegotiation) {
          await options.transport.renegotiate({ mogomogoSessionId: answer.mogomogoSessionId, sessionDescription: { type: 'answer', sdp: 'answer' } })
        }
        const session = base(options.transport, answer.mogomogoSessionId, options)

        return Object.assign(session, { answer, volume: options.volume, tappersCount: 1, resumed: 0, resume: async () => { session.resumed += 1 } })
      },
    },
  }
}

/** 偽の端末（ブラウザーの全体のうち、browser.js が使う所） */
export function fakeScope({ notification = undefined } = {}) {
  /** @type {Map<string, string>} */
  const stored = new Map()
  /** @type {Map<string, Set<(event?: unknown) => void>>} */
  const listeners = new Map()

  const target = {
    addEventListener: (/** @type {string} */ type, /** @type {() => void} */ run) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(run)) },
    removeEventListener: (/** @type {string} */ type, /** @type {() => void} */ run) => { listeners.get(type)?.delete(run) },
  }

  /** @type {{ url: string, body: Blob }[]} */
  const beacons = []
  return {
    ...target,
    /** 読み上げの依頼（honiplug:announce）の出し先 */
    document: new EventTarget(),
    stored,
    beacons,
    fire: (/** @type {string} */ type) => {
      for (const run of [...(listeners.get(type) ?? [])]) run()
    },
    localStorage: {
      getItem: (/** @type {string} */ key) => stored.get(key) ?? null,
      setItem: (/** @type {string} */ key, /** @type {string} */ value) => {
        stored.set(key, value)
      },
    },
    navigator: {
      serviceWorker: {},
      mediaDevices: target,
      sendBeacon: (/** @type {string} */ url, /** @type {Blob} */ body) => {
        beacons.push({ url, body })
        return true
      },
    },
    Notification: notification,
  }
}

/** @param {Record<string, unknown>} policies `i` の形（頭が `mogomogo:`） @returns {Record<string, unknown>} ホストの account の形 */
const ownPolicies = (policies) =>
  Object.fromEntries(Object.entries(policies).flatMap(([name, value]) => (name.startsWith('mogomogo:') ? [[name.slice('mogomogo:'.length), value]] : [])))

/**
 * ホストの通信の口。利用者の分は、本家の $i と同じ物を、偽のサーバーの `i` の答えから作る（要求には数えない）
 * @param {ReturnType<typeof fakeServer>} server
 * @param {ReturnType<typeof fakeTimers>} timers
 * @param {string | null} token
 * @param {{ realtime?: boolean, pollingInMs?: number }} [options]
 */
export function hostPorts(server, timers, token, options = {}) {
  const me = token === null ? null : /** @type {any} */ (server.routes.i({}))
  const account = me === null ? null : { policies: ownPolicies(me.policies), settings: me.pluginSettings?.mogomogo ?? null }
  return fakePorts({ origin: ORIGIN, token, account, fetch: server.fetch, WebSocket: server.WebSocket, setTimeout: timers.setTimeout, ...options })
}
