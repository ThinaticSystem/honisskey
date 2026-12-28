/**
 * ポート（port.js）を満たす本物。モゴモゴ中の人の一覧とモデレーターの「止める」はここ、配信は muttering.js、聞き耳は ears.js、通知の設定は settings.js。
 * API と知らせは、ホストの口（api・stream）。ロールの決まりと通知の設定は、ホストの口の account（起こす時に `i` を呼ばない）。ブラウザーの外への口は transport.js。
 * マイクと接続は、通話のライブラリ mogomogo/client（束の入口が `client` で渡す。ライブラリを持たない入口では、始める・聞くは
 * 「このブラウザーでは使えません」で断る）。振る舞いの元は、honisskey の feature/mogomogo の packages/frontend/src/utility/mogomogo/ の users.ts・init.ts・config.ts ほか。
 * AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 *
 * NOTE: 「自分が配信中か」は、この画面で始めた配信だけ（元の utility/mogomogo/muttering.ts の myMogomogo と同じ）。ほかの端末・タブ・API で始めた分は、
 * アバターの印（listed。元はサーバーの一覧で描く）だけに出る
 */
import { createTransport } from './transport.js'
import { createMuttering } from './muttering.js'
import { createEars } from './ears.js'
import { createSettings } from './settings.js'
import { apiCodeOf, failureOf } from './errors.js'
import { TEXTS } from '../texts.js'

/**
 * @typedef {import('../port.js').MogomogoInfra} MogomogoInfra
 * @typedef {import('../port.js').MogomogoSession} MogomogoSession
 * @typedef {import('../port.js').Availability} Availability
 * @typedef {import('../port.js').Broadcaster} Broadcaster
 * @typedef {import('../port.js').Listened} Listened
 * @typedef {import('../port.js').Ended} Ended
 * @typedef {import('./transport.js').Transport} Transport
 * @typedef {import('./ears.js').UserLite} UserLite
 * @typedef {import('../../../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {Required<Pick<MisskeyHost, 'api' | 'stream' | 'pollingIntervalInMs' | 'account' | 'watchAccount'>> & Pick<MisskeyHost, 'watchDisabled' | 'knowUsers'>} Ports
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

/** @param {unknown} value @returns {value is UserLite} */
const isUser = (value) => typeof Reflect.get(Object(value), 'id') === 'string' && typeof Reflect.get(Object(value), 'username') === 'string'

/**
 * @param {object} options
 * @param {Transport} options.transport
 * @param {Ports} options.ports ホストの通信の口
 * @param {string} options.origin
 * @param {{ id: string, avatarUrl: string | null } | null} options.me ログインしていなければ null（何も通信しない）
 * @param {Availability} options.availability 起こした時のロールの決まり
 * @param {boolean} options.moderator
 * @param {any} [options.client] 通話のライブラリ（mogomogo/client）
 * @param {unknown} [options.saved] 起こした時の、通知の設定の保存値
 * @param {(name: string) => void} [options.claim] 実績を付ける（ホストの claimAchievement）
 * @param {() => boolean} [options.visible] 画面が見えているか（見えていない間は、定期の取り直しをしない）
 * @param {Clock} [options.clock]
 * @param {(key: 'announceStopped' | 'announceFoldedEars' | 'announcePrickedEars' | 'deviceUnavailable', name?: string) => void} [options.say] 読み上げる文の鍵と、相手の名前
 * @returns {{ session: MogomogoSession, close: () => void }}
 */
export function createSession({
  transport,
  ports,
  origin,
  me,
  availability: initialAvailability,
  moderator,
  client = null,
  saved = undefined,
  claim = () => {},
  visible = () => globalThis.document?.visibilityState !== 'hidden',
  clock = { setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis) },
  say = () => {},
}) {
  let availability = initialAvailability
  /** 取り込んだ通知の設定の写し（同じ値は、取り込み直さない） */
  let settingsSeen = JSON.stringify(saved ?? null)
  const reaching = Object.freeze({ ...transport, api: /** @type {import('./transport.js').Reaching['api']} */ (ports.api) })
  /** @param {string} channel @param {import('../../../adapter/misskey.contract.js').HostChannelHandlers} handlers @returns {() => void} 出る関数。知らせを使わない人（stream が null）は、入らない（定期に取り直す） */
  const subscribe = (channel, handlers) => ports.stream?.subscribe(channel, handlers) ?? (() => {})
  /** @type {UserLite[]} モゴモゴ中の人（新しく始めた順。自分を含む） */
  let users = []
  /** @type {Map<string, UserLite>} 一覧に出ない人（ミュートしている人）で、調べてモゴモゴ中と分かった人（元の lookedUpUserIds） */
  const lookedUp = new Map()
  let fetched = false
  /** 取った一覧が、まだ古くないか（切れた・取れなかった・古いと分かった後は偽）。偽か、channel に入っていない間は、定期に取り直す */
  let synced = false
  /** 一覧の channel に入っているか */
  let joined = false
  /** 切れた回数（取っている間に切れたかを見る） */
  let drops = 0
  /** 取っている間に、取り直しが要ると分かったか */
  let outdated = false
  /** @type {Promise<void> | null} */
  let loading = null
  /** @type {((list: UserLite[]) => UserLite[])[] | null} 取っている間に起きた変化（取った一覧に、後から当てる） */
  let duringLoad = null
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
    return { id: user.id, name: user.name || user.username, acct, url: `${origin}/${acct}`, avatarUrl: user.avatarUrl ?? null, live: true }
  }
  const page = `${origin}/mogomogo`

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
  /** @param {Ended['role']} role @param {Ended['reason']} reason @param {string | null} name @param {Pick<Ended, 'failure' | 'detail'>} [more] */
  const finished = (role, reason, name, more = {}) => {
    ends += 1
    ended = { id: `ended-${ends}`, role, reason, name, ...more }
    tell()
  }
  const changed = () => tell()
  const settings = createSettings({
    transport: reaching,
    saved,
    changed: () => {
      // お知らせの設定は、配信中でも、すぐ反映する
      muttering.applyReminderInterval()
      tell()
    },
  })
  const muttering = createMuttering({
    client,
    transport: reaching,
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
    transport: reaching,
    loadOptions,
    changed,
    ended: (reason, name, more) => finished('listen', reason, name, more),
    say,
    claim,
    gone: (userId) => changeList(without(userId)),
  })

  /** サーバーの一覧に自分が居るか（どこで始めた分でも）か、この画面で配信中。アバターの印だけが使う */
  const listed = () => me !== null && (muttering.airing() || users.some((user) => user.id === me.id))

  const own = () => ({ id: me?.id ?? '', avatarUrl: me?.avatarUrl ?? null, url: page, ...muttering.own() })

  /** @param {UserLite} user @returns {Broadcaster} */
  const listedUser = (user) => ({ ...described(user), listening: ears.has(user.id), connecting: ears.connecting(user.id) })
  /** @returns {Broadcaster[]} */
  const list = () => users.filter((user) => user.id !== me?.id).map(listedUser)
  /** @returns {Broadcaster[]} */
  const found = () => [...lookedUp.values()].map(listedUser)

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
    const found = new Map([...users, ...lookedUp.values(), ...ears.list().map((ear) => ear.host)]
      // 一覧に居ない相手の、id だけの控えは、知らせない
      .filter((user) => user.avatarUrl !== undefined).map((user) => [user.id, user]))
    const all = [...found.values()]
    const next = JSON.stringify(all)
    if (next === knownUsers) return
    knownUsers = next
    ports.knowUsers?.(all)
  }

  const current = () => JSON.stringify([listed(), availability, own(), muttering.inputs(), listening(), muttering.reminder(), muttering.inputLost(), found(), ended, ongoing()])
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
    if (!fetched) return
    const next = JSON.stringify(list())
    if (next === toldList) return
    toldList = next
    for (const watcher of [...userWatchers]) watcher(list())
  }

  /** @param {(list: UserLite[]) => UserLite[]} change 一覧を変える */
  const apply = (change) => { users = change(users) }
  /** @param {(list: UserLite[]) => UserLite[]} change */
  const changeList = (change) => {
    duringLoad?.push(change)
    apply(change)
    tell()
  }
  /** @param {string} userId 一覧からも、調べた分からも外す（元の removeMogomogoingUser） @returns {(current: UserLite[]) => UserLite[]} */
  const without = (userId) => {
    lookedUp.delete(userId)
    return (current) => current.filter((user) => user.id !== userId)
  }

  const loadOnce = async () => {
    outdated = false
    duringLoad = []
    const dropsBefore = drops
    const answer = await reaching.api('mogomogo/users', { limit: 100 })
    if (!Array.isArray(answer)) throw { code: 'INTERNAL_ERROR' }
    const changes = duringLoad
    apply(() => changes.reduce((current, change) => change(current), answer.filter(isUser)))
    fetched = true
    synced = dropsBefore === drops
  }

  /** 一覧を取り直す。取っている間なら、同じ取得を待つ @returns {Promise<void>} */
  const load = () => {
    loading ??= (async () => {
      try {
        do await loadOnce()
        while (outdated && !closed)
        tell()
      } catch (error) {
        synced = false
        throw failureOf(error)
      } finally {
        duringLoad = null
        loading = null
      }
    })()
    return loading
  }
  /** いま取っている分が古いかもしれない時の取り直し。失敗は、次の定期の取り直しに任せる */
  const reload = () => {
    synced = false
    outdated = true
    load().catch(() => {})
  }

  /** この画面の管理で切られた（元の init.ts の watch(mogomogoEnabled)）。止める要求は断られるが、手元は止まる */
  const turnedOff = () => {
    muttering.turnOff()
    ears.unlistenAll()
  }

  const begin = () => {
    if (polling !== null || me === null || closed) return
    leaving = [
      subscribe(USERS_CHANNEL, {
        message: (type, body) => {
          if (type === 'started' && isUser(body)) {
            changeList((current) => [body, ...current.filter((user) => user.id !== body.id)])
            // 聞いていた相手が始め直したら、新しい方を聞き直す（元の init.ts の onMogomogoingUsersEvent）
            if (body.id !== me?.id) ears.relistenBecauseRestarted(body)
          } else if (type === 'stopped') {
            const userId = Reflect.get(Object(body), 'userId')
            if (typeof userId !== 'string') return
            changeList(without(userId))
            // 相手がやめたら、生きている知らせを待たずに畳む
            if (userId !== me?.id) ears.foldBecauseStopped(userId)
          }
        },
        connected: () => {
          joined = true
          // 起こしてすぐの 1 回目は、取り直さない（元の init.ts と同じく、切れた後につながった時だけ。取れていなければ取る）
          if (drops > 0 || (!synced && loading === null)) reload()
        },
        disconnected: () => {
          joined = false
          synced = false
          drops += 1
        },
      }),
      subscribe('main', {
        message: (type, body) => {
          if (type === 'mogomogo:mogomogoListenersCountUpdated') {
            const count = Reflect.get(Object(body), 'listenersCount')
            if (typeof count === 'number') muttering.setListeners(count)
          } else if (type === 'mogomogo:mogomogoStoppedByModerator') {
            muttering.stopBecauseOfModerator().catch(() => {})
          }
        },
      }),
      // ロールの決まりと、ほかのタブで保存した通知の設定（本家の $i が変わった）
      ports.watchAccount(() => {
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
      }),
      // 口の無いホストでは、次の合図で止まる
      ports.watchDisabled?.(turnedOff) ?? (() => {}),
      transport.onDeviceChange(() => { muttering.loadDevices() }),
      transport.onLeave(() => {
        // タブを閉じる時の後片付け（失敗しても、サーバーの時間切れで閉じる）
        const sessionId = muttering.sessionId()
        if (sessionId !== null) transport.beacon('mogomogo/speak/stop', { sessionId })
        for (const id of ears.sessionIds()) transport.beacon('mogomogo/listen/stop', { sessionId: id })
      }),
    ]
    polling = clock.setInterval(() => {
      if ((!synced || !joined) && visible()) load().catch(() => {})
    }, ports.pollingIntervalInMs())
    load().catch(() => {})
    // 許可を求めずに、機器の一覧を取る（元の pages/mogomogo.vue の loadDevices(false)。要求は無い）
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
      if (!synced) await load()
      return list()
    },
    watchBroadcasters: (changed) => {
      userWatchers.add(changed)
      begin()
      // 取れた後に見始めた相手（後から置かれた面）にも、いまの一覧を渡す。変化が無いと、知らせは来ない
      if (fetched) queueMicrotask(() => { if (userWatchers.has(changed)) changed(list()) })
      return () => { userWatchers.delete(changed) }
    },
    listeningTo: ears.has,
    listen: async (userId) => {
      if (me === null || userId === me.id) return
      begin()
      // 相手の名前と絵は、一覧から（元は、押した行の利用者を渡す）
      await ears.listen(users.find((user) => user.id === userId) ?? lookedUp.get(userId) ?? { id: userId, username: userId })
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
        if (apiCodeOf(error) === 'MOGOMOGO_DISABLED') reload()
        throw failureOf(error)
      }
      // サーバーの知らせを待たない（元の removeMogomogoingUser）
      changeList(without(userId))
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
    // ライブラリを持たない入口（聞けない）だけ、欄を出す。ライブラリが在るのに口が無い時は、createRealInfra が起こす時に断る
    volumeAdjustable: () => client === null || client.isVolumeAdjustable(),
    resumePlayback: ears.resume,
    inputLost: muttering.inputLost,
    switchToDefaultInput: muttering.switchToDefaultInput,
    lookUp: async (user) => {
      if (me === null || user.isMuted !== true || users.some((listedOne) => listedOne.id === user.id)) return
      begin()
      let answer
      try {
        answer = await reaching.api('mogomogo/show', { userId: user.id })
      } catch (error) {
        throw failureOf(error)
      }
      if (answer?.isMogomogoing === true) lookedUp.set(user.id, user)
      else lookedUp.delete(user.id)
      tell()
    },
    lookedUp: found,
  }

  return {
    session: Object.freeze(session),
    close: () => {
      closed = true
      muttering.stop()
      ears.unlistenAll()
      if (polling !== null) clock.clearInterval(polling)
      for (const leave of leaving) leave()
    },
  }
}

/** この画面が通話のライブラリから読む名前。渡し忘れは、黙って別の動きにせず、起こす時に断る */
const CLIENT_NAMES = Object.freeze(['MutteringSession', 'TappingSession', 'listAudioInputDevices', 'isAudioInputPermitted', 'isVolumeAdjustable'])

/**
 * ホストの口から、本物のインフラ層を作る。ロールの決まりと通知の設定は、ホストの account（通信しない）
 * @param {{ origin: string, token: () => string | null, user: () => { id: string, avatarUrl?: string | null, isAdmin?: boolean, isModerator?: boolean } | null, claimAchievement?: (name: string) => void } & Partial<Ports>} host
 * @param {object} options
 * @param {() => import('../texts.js').Language} options.language
 * @param {any} [options.client] 通話のライブラリ（mogomogo/client の MutteringSession・TappingSession・listAudioInputDevices・isAudioInputPermitted・isVolumeAdjustable）
 * @param {import('./transport.js').Io} [options.io]
 * @param {() => boolean} [options.visible]
 * @param {Clock} [options.clock]
 * @returns {Promise<MogomogoInfra & { close: () => void }>}
 * @throws ホストに通信の口が無い（古いホスト）。通話のライブラリを渡したのに、読む名前が欠けている
 */
export async function createRealInfra(host, { language, client, io, visible, clock }) {
  const { api, stream, pollingIntervalInMs, account: readAccount, watchAccount, watchDisabled, knowUsers } = host
  if (api === undefined || stream === undefined || pollingIntervalInMs === undefined || readAccount === undefined || watchAccount === undefined) throw new Error('mogomogo: このホストには、通信の口（api・stream・account）がありません')
  const missing = client === undefined || client === null ? [] : CLIENT_NAMES.filter((name) => client[name] === undefined)
  if (missing.length > 0) throw new Error(`mogomogo: 通話のライブラリに、要る物が渡されていません: ${missing.join(', ')}`)
  const user = host.user()
  const transport = createTransport({ ...io, origin: host.origin, token: user === null ? null : host.token() })
  const account = readAccount()
  const { session, close } = createSession({
    transport,
    ports: { api, stream, pollingIntervalInMs, account: readAccount, watchAccount, watchDisabled, knowUsers },
    origin: host.origin,
    me: user === null || account === null ? null : { id: user.id, avatarUrl: user.avatarUrl ?? null },
    availability: availabilityOf(account?.policies),
    moderator: user?.isAdmin === true || user?.isModerator === true,
    saved: account?.settings ?? undefined,
    claim: (name) => { host.claimAchievement?.(name) },
    say: (key, name = '') => { transport.announce(TEXTS[language()][key].replace('{name}', name)) },
    client: client ?? null,
    ...(visible === undefined ? {} : { visible }),
    ...(clock === undefined ? {} : { clock }),
  })
  return {
    session,
    language,
    close,
  }
}
