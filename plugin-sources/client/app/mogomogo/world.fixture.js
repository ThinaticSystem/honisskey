/**
 * 試験の道具: 本物のインフラ層（infra/session.js）を、端の偽物（サーバー・通話のライブラリ・時計。infra/server.fixture.js）に繋ぐ。Node でも、試験のページでも動く
 */
import { createInfra } from './infra/session.js'
import { USERS_CHANNEL, fakeClient, fakeServer, fakeTimers, hostPorts } from './infra/server.fixture.js'

/** @param {string} color @returns {string} 1 色の絵（SVG の data: の URL） */
const avatar = (color) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="${color}"/></svg>`)}`

/** 自分 */
export const ME = Object.freeze({ id: 'me', username: 'honi', name: 'ほに', avatarUrl: avatar('#86b300') })
/** モゴモゴする人 */
export const HOSTS = Object.freeze([
  Object.freeze({ id: 'popo', username: 'popo', name: 'ぽぽ', avatarUrl: avatar('#ff758c') }),
  Object.freeze({ id: 'yuzu', username: 'yuzuhara', name: 'ゆずはら', avatarUrl: avatar('#fda085') }),
  Object.freeze({ id: 'nyanko', username: 'nyanko_dj', name: 'にゃんこDJ', avatarUrl: avatar('#7f7fd5') }),
])
/** 入力の機器。channels は、チャンネルの数（省くと 2） */
export const DEVICES = Object.freeze([
  Object.freeze({ deviceId: 'mic-built-in', label: '内蔵マイク', channels: 1 }),
  Object.freeze({ deviceId: 'mic-usb', label: 'USB オーディオインターフェース（2 チャンネル入力）' }),
  Object.freeze({ deviceId: 'mic-headset', label: 'ヘッドセット' }),
  Object.freeze({ deviceId: 'mic-loopback', label: 'ループバック（配信ソフトの出力）' }),
])

/**
 * ホストに通信の口を足して、本物のインフラ層を作る
 * @param {import('../../adapter/misskey.contract.js').MisskeyHost} host 偽のホスト（host/misskey.fixture.js）の口
 * @param {object} [options]
 * @param {() => import('./texts.js').Language} [options.language]
 * @param {readonly (typeof HOSTS)[number][]} [options.hosts] モゴモゴする人
 * @param {readonly string[]} [options.broadcasting] 初めからモゴモゴ中の人の id（新しく始めた順）
 * @param {import('./port.js').Availability} [options.availability] ロールの決まり
 * @param {unknown} [options.settings] 保存されている通知の設定
 * @param {typeof DEVICES} [options.devices]
 * @param {boolean} [options.permitted] マイクの許可が、もう在るか
 * @param {Record<string, unknown>} [options.saved] 端末に覚えた値（inputDevice・channelModes）
 * @param {readonly string[]} [options.held] 初めから答えを止めておく API の名前
 * @param {Record<string, string>} [options.refused] 初めから断る API の名前と、誤りの名前
 * @param {any} [options.scope] 端末
 */
export async function connectToFakes(host, {
  language = () => 'ja',
  hosts = HOSTS,
  broadcasting = ['yuzu', 'popo'],
  availability = { speak: true, listen: true },
  settings = null,
  devices = DEVICES,
  permitted = true,
  saved = {},
  held = [],
  refused = {},
  scope = globalThis,
} = {}) {
  const policiesOf = (/** @type {import('./port.js').Availability} */ { speak, listen }) => ({ canMogomogo: speak, canListenMogomogo: listen })
  const personOf = (/** @type {string} */ id) => hosts.find((person) => person.id === id)
  for (const [key, value] of Object.entries(saved)) scope.localStorage.setItem(`mogomogo:${key}`, JSON.stringify(value))
  const client = fakeClient({ devices, permitted })
  const server = fakeServer({ users: broadcasting.map(personOf), accepts: true })
  for (const endpoint of held) server.hold(endpoint)
  for (const [endpoint, code] of Object.entries(refused)) server.refuse(endpoint, code)
  const timers = fakeTimers()
  const token = host.token()
  const { ports, update } = hostPorts(server, timers, token, { account: token === null ? null : { policies: policiesOf(availability), settings } })
  const { api, stream, pollingIntervalInMs, account, watchAccount } = ports
  Object.assign(host, { api, stream, pollingIntervalInMs, account, watchAccount })

  /** だれかが始めた・止めた @param {string} userId @param {boolean} on */
  const setBroadcasting = (userId, on) => {
    const others = server.users.filter((user) => user.id !== userId)
    server.users = on ? [personOf(userId), ...others] : others
    server.socket.emit(USERS_CHANNEL, on ? 'started' : 'stopped', on ? personOf(userId) : { userId })
  }

  Object.assign(server.routes, {
    'admin/mogomogo/stop': (/** @type {{ userId: string }} */ { userId }) => {
      setBroadcasting(userId, false)
      return { wasMogomogoing: true }
    },
    // 保存した値は、本家の $i に入って、戻って来る
    'i/plugin-settings/update': (/** @type {{ value: unknown }} */ { value }) => { update({ settings: value }) },
  })

  const infra = await createInfra(host, { language, client, io: { scope }, clock: timers })
  return {
    infra,
    control: {
      server,
      client,
      setBroadcasting,
      /** @returns {string[]} 受けた要求の API の名前。受けた順 */
      get requests() { return server.requests.map(({ endpoint }) => endpoint) },
      /** @param {number} count 自分を聞いている人数 */
      setListeners: (count) => { server.socket.emit('main', 'mogomogo:mogomogoListenersCountUpdated', { listenersCount: count }) },
      /** @param {import('./port.js').Availability} next */
      setAvailability: (next) => { update({ policies: policiesOf(next) }) },
      /** ほかの端末・タブが、通知の設定を保存した @param {unknown} next */
      setSettings: (next) => { update({ settings: next }) },
      /** @param {string | null} userId @returns {any} 続いている通話（userId が null なら、自分の配信） */
      session: (userId) =>
        client.sessions.findLast((session) => !session.ended && session.mogomogoSessionId.startsWith(userId === null ? 'speak-' : `tap-${userId}-`)),
      /** キープアライブの答えで、続いている通話が全部終わる（管理の設定で切られた） */
      endByServer: () => Promise.all(client.sessions.map((session) => session.end('sessionLost'))),
    },
  }
}
