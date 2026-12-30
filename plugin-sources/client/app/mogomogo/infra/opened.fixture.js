/**
 * 試験の道具: 本物のインフラ層（session.js の createInfra）を、偽の端（server.fixture.js）に繋いで、見続けている姿。この directory の試験が使う
 */
import assert from 'node:assert/strict'
import { reasonOf } from '../failure.js'
import { ORIGIN, USERS_CHANNEL, fakeClient, fakeScope, fakeServer, fakeTimers, hostPorts, lite, settle } from './server.fixture.js'
import { createInfra } from './session.js'

/**
 * @param {object} [options]
 * @param {ReturnType<typeof lite>[]} [options.users] 一覧に居る人
 * @param {Record<string, boolean>} [options.policies] `i` の policies
 * @param {unknown} [options.pluginSettings] `i` の pluginSettings
 * @param {Record<string, any> | null} [options.user] null なら、ログインしていない
 * @param {string | null} [options.token]
 * @param {Record<string, (params: any) => unknown>} [options.routes] 差し替える API の答え
 * @param {boolean} [options.accept] WebSocket を開くか
 * @param {boolean} [options.realtime]
 * @param {number} [options.pollingInMs]
 * @param {Record<string, unknown>} [options.saved] 端末に覚えた値
 * @param {any} [options.client]
 * @param {ReturnType<typeof fakeScope>} [options.scope] 端末
 */
export async function opened({
  users = [lite('a'), lite('b')],
  policies,
  pluginSettings,
  user = { id: 'me', avatarUrl: `${ORIGIN}/avatar/me.png` },
  token = 'test-token',
  routes = {},
  accept = true,
  realtime,
  pollingInMs,
  saved = {},
  client = fakeClient(),
  scope = fakeScope(),
} = {}) {
  const server = fakeServer({ users, ...(policies === undefined ? {} : { policies }) })
  const { i } = server.routes
  Object.assign(server.routes, { i: () => ({ .../** @type {object} */ (i({})), pluginSettings }), ...routes })
  for (const [key, value] of Object.entries(saved)) scope.localStorage.setItem(`mogomogo:${key}`, JSON.stringify(value))

  const timers = fakeTimers()
  const screen = { visible: true }
  const host = hostPorts(server, timers, token, { realtime, pollingInMs })
  /** @type {string[]} 付けた実績 */
  const claims = []

  const infra = await createInfra(
    {
      origin: ORIGIN,
      token: () => token,
      user: () => user,
      claimAchievement: (name) => { claims.push(name) },
      knowUsers: () => {},
      ...host.ports,
    },
    { language: () => 'ja', client, io: { scope }, visible: () => screen.visible, clock: timers },
  )

  const { session } = infra
  /** 見ている側に届いた物: 自分のモゴモゴ、一覧の人の id、通知の設定 */
  const owns = []
  const lists = []
  const settingsSeen = []
  session.subscribe(() => { owns.push(session.own()) })
  session.watchBroadcasters((list) => { lists.push(list.map((found) => found.id)) })
  session.watchSettings((next) => { settingsSeen.push(next) })
  if (accept) server.socket?.accept()
  await settle()

  return {
    server,
    timers,
    screen,
    host,
    infra,
    session,
    client,
    scope,
    claims,
    owns,
    lists,
    settingsSeen,
    /** 受けた要求の API の名前。受けた順 */
    names: () => server.requests.map((request) => request.endpoint),
    paramsOf: (/** @type {string} */ endpoint) =>
      server.requests.filter((request) => request.endpoint === endpoint).map(({ params: { i: _token, ...params } }) => params),
    /** サーバーの知らせ: main と、一覧の channel */
    main: (/** @type {string} */ type, /** @type {unknown} */ body) => server.socket.emit('main', type, body),
    channel: (/** @type {string} */ type, /** @type {unknown} */ body) => server.socket.emit(USERS_CHANNEL, type, body),
    ids: async () => (await session.broadcasters()).map((found) => found.id),
  }
}

/** @param {Promise<unknown>} promise @param {import('../failure.js').FailureReason} reason ポートの失敗の、わけ */
export const rejectsWith = (promise, reason) => assert.rejects(promise, (error) => {
  assert.equal(reasonOf(error), reason)
  return true
})

/** @param {string} code @returns {() => never} その誤りで断る、API の答え */
export const apiError = (code, status = 400) => () => { throw { status, error: { code, id: 'x' } } }
