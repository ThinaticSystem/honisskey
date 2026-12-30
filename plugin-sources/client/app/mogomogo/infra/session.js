/**
 * ポート（port.js）を満たす本物。知らせの受け口と、見ている側へ伝えることと、組み立ては、ここ。モゴモゴ中の人は broadcasters.js、配信は muttering.js、聞き耳は ears.js、通知の設定は notification-settings.js。
 * API と知らせは、ホストの口（api・stream）。ロールの決まりと通知の設定は、ホストの口の account（起こす時に `i` を呼ばない）。ブラウザーの外への口は browser.js。
 * マイクと接続は、通話のライブラリ mogomogo/client（束の入口が `client` で渡す）。
 * AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 *
 * NOTE: 「自分が配信中か」は、この画面で始めた配信だけ。ほかの端末・タブ・API で始めた分は、
 * アバターの印（listed。サーバーの一覧で描く）だけに出る
 */
import { PAGE_PATH } from '../placement.js'
import { TEXTS } from '../texts.js'
import { createBroadcasters, isUser } from './broadcasters.js'
import { createBrowserEdges } from './browser.js'
import { createEars, nameOf } from './ears.js'
import { apiCodeOf, failureOf, logError } from './errors.js'
import { createMuttering } from './muttering.js'
import { createNotificationSettings } from './notification-settings.js'

/**
 * @typedef {import('../port.js').MogomogoInfra} MogomogoInfra
 * @typedef {import('../port.js').MogomogoSession} MogomogoSession
 * @typedef {import('../port.js').Availability} Availability
 * @typedef {import('../port.js').Broadcaster} Broadcaster
 * @typedef {import('../port.js').Listened} Listened
 * @typedef {import('../port.js').Ended} Ended
 * @typedef {import('./browser.js').BrowserEdges} BrowserEdges
 * @typedef {import('./ears.js').UserLite} UserLite
 * @typedef {import('../../../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {Pick<MisskeyHost, 'api' | 'stream' | 'pollingIntervalInMs' | 'account' | 'watchAccount' | 'watchDisabled' | 'knowUsers'>} Ports
 * @typedef {object} Clock
 * @property {(run: () => void, intervalInMs: number) => unknown} setInterval
 * @property {(handle: any) => void} clearInterval
 */

const USERS_CHANNEL = 'mogomogo:mogomogoingUsers'

/** @param {unknown} policies ホストの account の policies（このプラグインの分。頭の `mogomogo:` は取れている） @returns {Availability} */
const availabilityOf = (policies) => ({
  speak: Reflect.get(Object(policies), 'canMogomogo') === true,
  listen: Reflect.get(Object(policies), 'canListenMogomogo') === true,
})

/**
 * @param {object} options
 * @param {BrowserEdges} options.browser
 * @param {Ports} options.ports ホストの通信の口
 * @param {string} options.origin
 * @param {{ id: string, avatarUrl: string | null } | null} options.me ログインしていなければ null（何も通信しない）
 * @param {Availability} options.availability 起こした時のロールの決まり
 * @param {boolean} options.moderator
 * @param {any} options.client 通話のライブラリ（mogomogo/client）
 * @param {unknown} [options.saved] 起こした時の、通知の設定の保存値
 * @param {(name: string) => void} options.claim 実績を付ける（ホストの claimAchievement）
 * @param {() => boolean} [options.visible] 画面が見えているか（見えていない間は、定期の取り直しをしない）
 * @param {Clock} [options.clock]
 * @param {(key: 'announceStopped' | 'announceFoldedEars' | 'announcePrickedEars' | 'deviceUnavailable', name?: string) => void} options.say 読み上げる文の鍵と、相手の名前
 * @returns {{ session: MogomogoSession, close: () => void }}
 */
function createSession({
  browser,
  ports,
  origin,
  me,
  availability: initialAvailability,
  moderator,
  client,
  saved = undefined,
  claim,
  visible = () => globalThis.document?.visibilityState !== 'hidden',
  clock = { setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis) },
  say,
}) {
  let availability = initialAvailability
  /** 取り込んだ通知の設定の写し（同じ値は、取り込み直さない） */
  let settingsSeen = JSON.stringify(saved ?? null)

  const reaching = Object.freeze({ ...browser, api: /** @type {import('./browser.js').Reaching['api']} */ (ports.api) })

  /**
   * @param {string} channel
   * @param {import('../../../adapter/misskey.contract.js').HostChannelHandlers} handlers
   * @returns {() => void} 出る関数。
   *   知らせを使わない人（stream が null）は、入らない（定期に取り直す）
   */
  const subscribe = (channel, handlers) => ports.stream?.subscribe(channel, handlers) ?? (() => {})
  let closed = false

  /** @type {unknown} */
  let polling = null
  /** @type {(() => void)[]} */
  let leaving = []

  /** @type {Set<() => void>} */
  const watchers = new Set()
  /** @type {Set<(list: Broadcaster[]) => void>} */
  const userWatchers = new Set()

  /** @param {UserLite} user */
  const described = (user) => {
    const acct = `@${user.username}${user.host ? `@${user.host}` : ''}`
    return { id: user.id, name: nameOf(user), acct, url: `${origin}/${acct}`, avatarUrl: user.avatarUrl ?? null, live: true }
  }

  const page = `${origin}${PAGE_PATH}`

  /** @type {Promise<Record<string, any>> | null} モゴモゴする・聞くための設定（mogomogo/config）。初めて、始める・聞く時に読む。読めなかったら、次に読み直す */
  let configured = null

  const loadOptions = () => {
    configured ??= reaching.api('mogomogo/config', {}).then(
      (config) => ({
        maxBitrate: config.maxBitrate,
        rtcConfiguration: { iceServers: config.iceServers, bundlePolicy: 'max-bundle' },
        keepAliveInterval: config.keepAliveIntervalSec * 1000,
      }),
      (error) => {
        configured = null
        throw error
      },
    )

    return configured
  }

  /** @type {Ended | null} いちばん新しい終わり */
  let ended = null
  let ends = 0

  /**
   * @param {Ended['role']} role
   * @param {Ended['reason']} reason
   * @param {string | null} name
   * @param {Pick<Ended, 'failure' | 'detail'>} [more]
   */
  const finished = (role, reason, name, more = {}) => {
    ends += 1
    ended = { id: `ended-${ends}`, role, reason, name, ...more }
    tell()
  }

  const changed = () => tell()
  const broadcasters = createBroadcasters({ api: reaching.api, changed, isClosed: () => closed })
  const settings = createNotificationSettings({
    reaching,
    saved,
    changed: () => {
      // お知らせの設定は、配信中でも、すぐ反映する
      muttering.applyReminderInterval()
      tell()
    },
  })

  const muttering = createMuttering({
    client,
    reaching,
    loadOptions,
    reminderIntervalInMs: settings.reminderIntervalInMs,
    changed,
    ended: (reason) => finished('speak', reason, null),
    say,
    claim,
    avatarUrl: me?.avatarUrl ?? null,
    url: page,
  })

  const ears = createEars({
    client,
    reaching,
    loadOptions,
    changed,
    ended: (reason, name, more) => finished('listen', reason, name, more),
    say,
    claim,
    gone: broadcasters.stopped,
  })

  /** サーバーの一覧に自分が居るか（どこで始めた分でも）か、この画面で配信中。アバターの印だけが使う */
  const listed = () => me !== null && (muttering.airing() || broadcasters.has(me.id))

  const own = () => ({ id: me?.id ?? '', avatarUrl: me?.avatarUrl ?? null, url: page, ...muttering.own() })

  /** @param {UserLite} user @returns {Broadcaster} */
  const listedUser = (user) => ({ ...described(user), listening: ears.has(user.id), connecting: ears.connecting(user.id) })
  /** @returns {Broadcaster[]} */
  const list = () => broadcasters.all().filter((user) => user.id !== me?.id).map(listedUser)
  /** @returns {Broadcaster[]} */
  const found = () => broadcasters.lookedUp().map(listedUser)

  /** @returns {Listened[]} */
  const listening = () => ears.list().map((ear) => ({
    ...described(ear.host),
    connecting: ear.session === null,
    listeners: ear.session === null ? null : ear.listeners,
    volume: ear.volume,
    blocked: ear.blocked,
    reconnecting: ear.session !== null && ear.reconnecting,
    unreachable: ear.session !== null && !ear.reachable,
  }))

  const ongoing = () => {
    const live = muttering.live()
    if (!settings.statusEnabled() || (!live && ears.size() === 0)) return null
    return { mogomogoing: live, listeners: muttering.listeners(), hosts: ears.names(), avatarUrl: me?.avatarUrl ?? null, url: page }
  }

  /** @type {string} ホストに知らせた利用者（同じ中身では、呼ばない） */
  let knownUsers = '[]'

  /** 画面に出しうる利用者の全部を、本家の部品（顔と名前）のために知らせる。一覧・調べた人・聞いている相手の和（自分はホストが足す） */
  const know = () => {
    const found = new Map([...broadcasters.all(), ...broadcasters.lookedUp(), ...ears.list().map((ear) => ear.host)]
      // 一覧に居ない相手の、id だけの控えは、知らせない
      .filter((user) => user.avatarUrl !== undefined).map((user) => [user.id, user]))
    const all = [...found.values()]
    const next = JSON.stringify(all)
    if (next === knownUsers) return

    knownUsers = next
    ports.knowUsers(all)
  }

  const current = () =>
    JSON.stringify([listed(), availability, own(), muttering.inputs(), listening(), muttering.reminder(), muttering.inputLost(), found(), ended, ongoing()])
  /** @type {string | null} */
  let toldState = null

  /** @type {string | null} */
  let toldList = null

  const tell = () => {
    // 描き直しの前に知らせる
    know()
    const state = current()
    if (state !== toldState) {
      toldState = state
      for (const watcher of [...watchers]) watcher()
    }

    // NOTE: 一度も取れていないあいだは、知らせだけで作った欠けた一覧を渡さない
    if (!broadcasters.fetched()) return

    const next = JSON.stringify(list())
    if (next === toldList) return

    toldList = next
    for (const watcher of [...userWatchers]) watcher(list())
  }

  /** 全部を片付ける。この画面の管理で切られた時も呼ぶ（止める要求は断られるが、手元は止まる） */
  const close = () => {
    closed = true
    muttering.turnOff()
    ears.unlistenAll()
    if (polling !== null) clock.clearInterval(polling)
    for (const leave of leaving) leave()
  }

  /** 一覧の channel の知らせ @param {string} type @param {unknown} body */
  const onUsersMessage = (type, body) => {
    if (type === 'started' && isUser(body)) {
      broadcasters.started(body)
      // 聞いていた相手が始め直したら、新しい方を聞き直す
      if (body.id !== me?.id) ears.relistenBecauseRestarted(body)
    } else if (type === 'stopped') {
      const userId = Reflect.get(Object(body), 'userId')
      if (typeof userId !== 'string') return
      broadcasters.stopped(userId)
      // 相手がやめたら、生きている知らせを待たずに畳む
      if (userId !== me?.id) ears.foldBecauseStopped(userId)
    }
  }

  /** 自分あての知らせ @param {string} type @param {unknown} body */
  const onMainMessage = (type, body) => {
    if (type === 'mogomogo:mogomogoListenersCountUpdated') {
      const count = Reflect.get(Object(body), 'listenersCount')
      if (typeof count === 'number') muttering.setListeners(count)
    } else if (type === 'mogomogo:mogomogoStoppedByModerator') {
      muttering.stopBecauseOfModerator().catch((error) => { logError('stop mogomogo-ing because of a moderator', error) })
    }
  }

  /** ロールの決まりと、ほかのタブで保存した通知の設定（本家の $i が変わった） */
  const onAccountChanged = () => {
    const account = ports.account()
    if (account === null) return

    // NOTE: 設定は、変わった時だけ取り込む（決まりだけの知らせで、この画面で保存した値を、古い写しに戻さない）
    const next = JSON.stringify(account.settings)
    if (next !== settingsSeen) settings.receive(account.settings)
    settingsSeen = next

    const spoke = availability.speak
    availability = availabilityOf(account.policies)
    // 開いた後に「話す」が許された時は、ここで機器の一覧を読む（起こした時は読んでいない）
    if (!spoke && availability.speak) muttering.loadDevices()
    tell()
  }

  /** タブを閉じる時の後片付け（失敗しても、サーバーの時間切れで閉じる） */
  const onPageLeave = () => {
    const sessionId = muttering.sessionId()
    if (sessionId !== null) browser.beacon('mogomogo/speak/stop', { sessionId })
    for (const id of ears.sessionIds()) browser.beacon('mogomogo/listen/stop', { sessionId: id })
  }

  const begin = () => {
    if (polling !== null || me === null || closed) return

    leaving = [
      subscribe(USERS_CHANNEL, { message: onUsersMessage, connected: broadcasters.connected, disconnected: broadcasters.disconnected }),
      subscribe('main', { message: onMainMessage }),
      ports.watchAccount(onAccountChanged),
      ports.watchDisabled(close),
      browser.onDeviceChange(() => { muttering.loadDevices() }),
      browser.onLeave(onPageLeave),
    ]

    polling = clock.setInterval(() => {
      if (broadcasters.stale() && visible()) broadcasters.load().catch(() => {})
    }, ports.pollingIntervalInMs())
    broadcasters.load().catch(() => {})

    // 許可を求めずに、機器の一覧を取る（要求は無い）
    if (availability.speak) muttering.loadDevices()
  }

  /** @type {MogomogoSession} */
  const session = {
    availability: () => availability,
    own,
    listed,
    inputs: muttering.inputs,

    subscribe: (changed) => {
      watchers.add(changed)
      begin()
      return () => { watchers.delete(changed) }
    },

    start: async () => {
      if (me === null) return
      begin()
      await muttering.start()
    },

    stop: muttering.stop,

    loadDevices: async (options) => {
      if (me === null) return
      begin()
      await muttering.loadDevices(options)
    },

    selectInputDevice: muttering.selectInputDevice,
    setChannelMode: muttering.setChannelMode,

    broadcasters: async () => {
      begin()
      if (!broadcasters.synced()) await broadcasters.load()
      return list()
    },

    watchBroadcasters: (changed) => {
      userWatchers.add(changed)
      begin()
      // 取れた後に見始めた相手（後から置かれた面）にも、いまの一覧を渡す。変化が無いと、知らせは来ない
      if (broadcasters.fetched()) queueMicrotask(() => { if (userWatchers.has(changed)) changed(list()) })

      return () => { userWatchers.delete(changed) }
    },

    listeningTo: ears.has,

    listen: async (userId) => {
      if (me === null || userId === me.id) return
      begin()
      // 相手の名前と絵は、一覧から
      await ears.listen(broadcasters.find(userId) ?? { id: userId, username: userId })
    },

    unlisten: ears.unlisten,
    listening,

    moderator: () => moderator,

    stopAsModerator: async (userId) => {
      try {
        // 済んでいた（wasMogomogoing: false）も、失敗にしない
        await reaching.api('admin/mogomogo/stop', { userId })
      } catch (error) {
        // 管理の設定で切られた。取り直すと、一覧は空になる
        if (apiCodeOf(error) === 'MOGOMOGO_DISABLED') broadcasters.reload()
        throw failureOf(error)
      }

      // サーバーの知らせを待たない
      broadcasters.stopped(userId)
    },

    reminderSettings: async () => settings.reminder(),
    statusNotificationSettings: async () => settings.statusNotification(),
    updateSettings: settings.update,
    watchSettings: settings.watch,

    ongoing,
    unlistenAll: ears.unlistenAll,

    reminder: muttering.reminder,
    ended: () => ended,

    setVolume: ears.setVolume,
    volumeAdjustable: () => client.isVolumeAdjustable(),
    resumePlayback: ears.resume,

    inputLost: muttering.inputLost,
    switchToDefaultInput: muttering.switchToDefaultInput,

    lookUp: async (user) => {
      if (me === null || user.isMuted !== true || broadcasters.has(user.id)) return
      begin()
      await broadcasters.lookUp(user)
    },

    lookedUp: found,
  }

  return {
    session: Object.freeze(session),
    close,
  }
}

/**
 * ホストの口から、本物のインフラ層を作る。ロールの決まりと通知の設定は、ホストの account（通信しない）
 * @param {Pick<MisskeyHost, 'origin' | 'token' | 'user' | 'claimAchievement'> & Ports} host
 * @param {object} options
 * @param {() => import('../texts.js').Language} options.language
 * @param {any} options.client 通話のライブラリ（mogomogo/client の MutteringSession・TappingSession・listAudioInputDevices・isAudioInputPermitted・isVolumeAdjustable）
 * @param {import('./browser.js').Io} [options.io]
 * @param {() => boolean} [options.visible]
 * @param {Clock} [options.clock]
 * @returns {Promise<MogomogoInfra & { close: () => void }>}
 */
export async function createInfra(host, { language, client, io, visible, clock }) {
  const { api, stream, pollingIntervalInMs, account: readAccount, watchAccount, watchDisabled, knowUsers } = host
  const user = host.user()
  const browser = createBrowserEdges({ ...io, origin: host.origin, token: user === null ? null : host.token() })
  const account = readAccount()

  const { session, close } = createSession({
    browser,
    ports: { api, stream, pollingIntervalInMs, account: readAccount, watchAccount, watchDisabled, knowUsers },
    origin: host.origin,
    me: user === null || account === null ? null : { id: user.id, avatarUrl: user.avatarUrl ?? null },
    availability: availabilityOf(account?.policies),
    moderator: user?.isAdmin === true || user?.isModerator === true,
    saved: account?.settings ?? undefined,
    claim: (name) => { host.claimAchievement(name) },
    say: (key, name = '') => { browser.announce(TEXTS[language()][key].replace('{name}', name)) },
    client,
    ...(visible === undefined ? {} : { visible }),
    ...(clock === undefined ? {} : { clock }),
  })

  return {
    session,
    language,
    close,
  }
}
