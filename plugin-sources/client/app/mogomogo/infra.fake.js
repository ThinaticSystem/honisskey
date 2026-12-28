/**
 * モゴモゴの、偽のインフラ層。通信も、マイクも、通話も使わず、手元の値だけで、ポート（port.js の MogomogoSession）を満たす。Node でも、ブラウザーでも動く。
 * 出どころ: honisskey（ThinaticSystem/honisskey）の feature/mogomogo に在った、作者の操作感プレビュー（後で消えたので、在る最後の版）
 * packages/frontend/mogomogo-preview/fake/backend.ts（偽のサーバーの振る舞い: 呼ばれる API の名前、始めた・止めたの知らせ、聞いている人数）と
 * fake/users.ts（偽の利用者 4 人と、絵の作り方）を元に、書き直したもの。AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）。
 * 元と違う所: 元は、本物の mogomogo のサーバーのコアと、mogomogo/client を、偽の通話サーバーに繋いで動かす。ここは、それらを使わず、状態の移り変わりだけを写した。
 * 音は、出さない（元は、合成した曲を流す）。キープアライブ（mogomogo/speak/keep-alive・mogomogo/listen/keep-alive）は、送ったことにしない（聞いている人数は、control から変える）。
 * 元の画面の側の決まり（utility/mogomogo/ の muttering.ts・ears.ts・users.ts）のうち、ここが写しているもの: 前に選んだ機器が無ければ、既定の機器で始めて、知らせる。
 * 機器ごとに、送るチャンネルを覚える。聞いている相手が止めたら、聞くのをやめる。もう止めていた相手を聞こうとしたら、一覧から外して、断る。
 * ロールの決まり（モゴモゴ出来るか・聞けるか。別々の真偽）は、プレビューの偽物には無い。元のバックエンド（endpoints/mogomogo/speak/start.ts・mogomogo/listen/start.ts）が断る名前
 * （MOGOMOGO_NOT_ALLOWED・MOGOMOGO_LISTEN_NOT_ALLOWED）に合わせて、ここで足した（ソースの読み）
 */
import { failed, reasonOf } from './failure.js'
import { REMINDER_INTERVAL_MINUTES } from './port.js'

/**
 * @typedef {import('./port.js').MogomogoInfra} MogomogoInfra
 * @typedef {import('./port.js').Availability} Availability
 * @typedef {import('./port.js').Broadcaster} Broadcaster
 * @typedef {import('./port.js').Listened} Listened
 * @typedef {import('./port.js').Ended} Ended
 * @typedef {import('./port.js').EndReason} EndReason
 * @typedef {import('./port.js').ChannelMode} ChannelMode
 * @typedef {import('./port.js').NotificationSettings} NotificationSettings
 * @typedef {import('./port.js').Settings} Settings
 * @typedef {import('../../adapter/misskey.contract.js').HostStorage} Storage
 * @typedef {import('./port.js').InputDevice} InputDevice
 * @typedef {import('./failure.js').FailureReason} FailureReason
 * @typedef {import('./texts.js').Language} Language
 * @typedef {{ id: string, username: string, name: string, avatarUrl: string | null }} FakeUser
 * @typedef {{ now: () => number, setTimeout: (run: () => void, ms: number) => unknown, clearTimeout: (handle: unknown) => void }} Clock お知らせの時計
 * @typedef {'config' | 'start' | 'stop' | 'loadDevices' | 'selectInputDevice' | 'setChannelMode' | 'broadcasters' | 'listen' | 'unlisten' | 'stopAsModerator' | 'readSettings' | 'writeSettings'} Work ポートの口の名前
 */

/**
 * @typedef {object} FakeControl 偽のインフラ層を、外から動かす口（テストと、見せるための操作）
 * @property {string[]} requests 本物なら送る API の名前。送った順（キープアライブは、入らない）
 * @property {(count: number) => void} setListeners 自分を聞いている人数を変える（配信中だけ）
 * @property {(userId: string, on: boolean) => void} setBroadcasting 偽の利用者が、始める・止める（流れてくる更新の、started・stopped）
 * @property {(next: Availability) => void} setAvailability ロールの決まりを変える（管理者がロールを変えて、利用者の情報が届き直した）
 * @property {(work: Work, reason: FailureReason, detail?: string) => void} failNext 次の 1 回だけ、その口を、そのわけで失敗させる。detail は、わけに添える言葉（マイクの原因の分からない失敗のエラー名）
 * @property {(work: Work, reason: FailureReason | null) => void} failAlways その口を、null を渡すまで、毎回、そのわけで失敗させる
 * @property {(work: Work, ms: number) => void} holdNext 次の 1 回だけ、その口の答えを、その長さ（ミリ秒）遅らせる（要求が長引く）
 * @property {(devices: readonly (InputDevice & { channels?: number })[]) => void} setDevices 入力の機器を、差し替える（機器が、抜かれた・足された）
 * @property {() => void} endByServer
 *   サーバーが、続いている配信と、聞いているものを、終わらせる（本物なら、次のキープアライブの答えが MOGOMOGO_DISABLED = 管理の設定で、モゴモゴが切られた。元の muttering.ts・ears.ts は、
 *   終わった・相手がやめたのと、同じに畳む）。設定の読み直しは、しない（元も、ほかの画面では、meta を読み直すまで、使えるものとして出したまま）
 * @property {(userId: string | null, reason: EndReason, failure?: FailureReason, detail?: string | null) => void} end
 *   自分のモゴモゴ（userId が null）か、その人への聞き耳が、そのわけで終わる（本物なら、キープアライブの答えや、流れてくる更新で分かる）。配信中・聞いている所でなければ、何もしない
 * @property {(userId: string | null, trouble: Partial<import('./port.js').Troubled>) => void} setTrouble
 *   自分のモゴモゴ（userId が null）か、その人への聞き耳の、つながりの乱れを変える（言わなかった方は、そのまま）。配信中でないか、繋がった聞き耳でなければ、何もしない
 * @property {(userId: string) => number | null} volumeOf その相手の、いまの音量（0〜1）。聞いていなければ null。本物なら、再生の音の大きさになる値（偽物は、覚えるだけ）
 * @property {() => void} unplugInput
 *   配信中の入力の機器が抜ける（使っている機器が一覧から消える。勝手には切り替えず、切り替えるかの問いになる）。配信中でなければ、何もしない
 * @property {() => void} blockPlayback ブラウザーが、音の再生を止める（自動再生の制限）。聞いている相手と、このあと聞く相手が、止められる。resumePlayback で解ける
 */

/** @param {string} letter @param {string} from @param {string} to @returns {string} 文字 1 つの、色の付いた絵（SVG の data: の URL）。元の fake/users.ts の avatar と同じ */
const avatar = (letter, from, to) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/><text x="50" y="66" font-size="46" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`)}`

/** 偽の利用者（自分）。元の fake/users.ts の ME */
export const ME = Object.freeze({ id: 'me', username: 'honi', name: 'ほに', avatarUrl: avatar('ほ', '#86b300', '#3aa17e') })
/** 偽の利用者（モゴモゴする相手）。元の fake/users.ts の MOCK_HOSTS */
export const HOSTS = Object.freeze([
  Object.freeze({ id: 'popo', username: 'popo', name: 'ぽぽ', avatarUrl: avatar('ぽ', '#ff7eb3', '#ff758c') }),
  Object.freeze({ id: 'yuzu', username: 'yuzuhara', name: 'ゆずはら', avatarUrl: avatar('ゆ', '#f6d365', '#fda085') }),
  Object.freeze({ id: 'nyanko', username: 'nyanko_dj', name: 'にゃんこDJ', avatarUrl: avatar('に', '#7f7fd5', '#86a8e7') }),
])
/** 偽の入力の機器。channels は、チャンネルの数（省くと 2） */
export const DEVICES = Object.freeze([
  Object.freeze({ id: 'mic-built-in', label: '内蔵マイク', channels: 1 }),
  Object.freeze({ id: 'mic-usb', label: 'USB オーディオインターフェース（2 チャンネル入力）' }),
  Object.freeze({ id: 'mic-headset', label: 'ヘッドセット' }),
  Object.freeze({ id: 'mic-loopback', label: 'ループバック（配信ソフトの出力）' }),
])

/** @type {Clock} */
const systemClock = Object.freeze({
  now: () => Date.now(),
  setTimeout: (/** @type {() => void} */ run, /** @type {number} */ ms) => {
    const handle = globalThis.setTimeout(run, ms)
    // Node では、次のお知らせを待つことだけのために、プロセスを残さない（ブラウザーの timer は、数）
    if (typeof handle === 'object') /** @type {{ unref?: () => void }} */ (handle).unref?.()
    return handle
  },
  clearTimeout: (/** @type {unknown} */ handle) => { globalThis.clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (handle)) },
})

/** @returns {Storage} 手元だけの保存の置き場（ホストの置き場が無い所） */
function memoryStorage() {
  /** @type {unknown} */
  let kept
  /** @type {Set<(value: unknown) => void>} */
  const watching = new Set()
  return {
    read: async () => kept,
    write: async (value) => {
      kept = value
      for (const watcher of [...watching]) watcher(value)
    },
    watch: (watcher) => {
      watching.add(watcher)
      return () => { watching.delete(watcher) }
    },
  }
}

/** @returns {{ supported: boolean, limited: boolean }} この端末の事実。supported は、通知のボタンに対応するか（元の isStatusNotificationSupported）、limited は、通知が許可されていないか（元の isReminderLimitedToForeground）。ブラウザーの無い所では、対応する・許可の話は無い */
function browserNotificationFacts() {
  if (typeof window === 'undefined') return { supported: true, limited: false }
  const notification = /** @type {(typeof Notification & { maxActions?: number }) | undefined} */ (Reflect.get(window, 'Notification'))
  return {
    supported: notification !== undefined && navigator.serviceWorker != null && 'actions' in notification.prototype && (notification.maxActions ?? 0) > 0,
    limited: notification === undefined || notification.permission !== 'granted',
  }
}

/** @param {unknown} saved 保存されていた値 @returns {NotificationSettings} 欠けた値・形の違う値は、既定にする（黙って無効にしない。元の mogomogoNotificationSettings と同じ式） */
function settingsOf(saved) {
  const known = /** @type {Partial<Record<keyof NotificationSettings, unknown>>} */ (typeof saved === 'object' && saved !== null ? saved : {})
  const flag = (/** @type {unknown} */ value) => (typeof value === 'boolean' ? value : true)
  const { min, max, initial } = REMINDER_INTERVAL_MINUTES
  const minutes = known.reminderIntervalMinutes
  return {
    reminder: flag(known.reminder),
    reminderIntervalMinutes: typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= min && minutes <= max ? minutes : initial,
    statusNotification: flag(known.statusNotification),
  }
}

/** @template TValue @param {() => Promise<TValue>} work 保存の読み書き @returns {Promise<TValue>} @throws 失敗は、わけ（failure.js）にする */
async function stored(work) {
  try {
    return await work()
  } catch (error) {
    if (reasonOf(error) !== null) throw error
    const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
    throw failed(code === 'RATE_LIMIT_EXCEEDED' ? 'rateLimited' : typeof code === 'string' ? 'internal' : 'network')
  }
}

/**
 * @param {object} [options]
 * @param {Storage} [options.storage] 通知の設定を保存する置き場（ホストの storage）。省くと、手元だけの置き場
 * @param {() => { supported: boolean, limited: boolean }} [options.notificationFacts] この端末の、通知の事実。省くと、ブラウザーから読む
 * @param {FakeUser} [options.me] 自分
 * @param {() => Language} [options.language] 表示名の言語
 * @param {boolean} [options.enabled]
 *   サーバーが、モゴモゴを受けるか。偽なら、始める・聞く要求を、サーバーが断る（MOGOMOGO_DISABLED。プラグインは起きているのに、サーバーの側で切られている。元の endpoints/mogomogo/speak/start.ts・listen/start.ts）。
 *   起動のときの有効・無効では、ない（それは、ホストのプラグインの管理が決めて、無効なら、プラグインを起こさない）
 * @param {Availability} [options.availability] ロールの決まり（モゴモゴ出来るか・聞けるか）。省くと、どちらも出来る
 * @param {readonly string[]} [options.muted] 自分がミュートしている、偽の利用者の id（モゴモゴ中の一覧に出ない。lookUp で分かる）
 * @param {boolean} [options.volumeAdjustable] ブラウザーが音量を変えさせるか（偽なら iOS のように）
 * @param {boolean} [options.moderator] 自分が、モデレーターか管理者か。省くと、どちらでもない
 * @param {string} [options.origin] サーバーの origin（利用者のページの場所に使う。末尾に / を付けない）。省くと、どこにも無い origin
 * @param {readonly FakeUser[]} [options.hosts] 偽の利用者（モゴモゴする相手）。省くと HOSTS。本物のホストの上で、ホストが描くアバターと当てるときは、そのサーバーに居る利用者の id を持つ人を入れる
 * @param {readonly string[]} [options.broadcasting] 初めからモゴモゴ中の、偽の利用者の id（先頭が、いちばん新しく始めた人）。元のプレビューは、popo と yuzu
 * @param {readonly (InputDevice & { channels?: number })[]} [options.devices] 入力の機器
 * @param {string | null} [options.savedDeviceId] 前に選んだ機器（端末が覚えている値）
 * @param {'granted' | 'prompt'} [options.devicePermission] マイクの許可。'prompt' なら、許可を求める読み（loadDevices の requestPermission）が通るまで、機器の一覧は空（ブラウザーが、名前も id も出さない）
 * @param {number} [options.listenedBy] 自分が聞いている相手を、聞いている人数（自分を含む）。省くと、自分の 1 人
 * @param {() => Promise<void>} [options.wait] 通信と、機器の支度の待ち。省くと、待たない（次のマイクロタスク）
 * @param {Clock} [options.clock] お知らせの時計。省くと、実行環境の時刻とタイマー
 * @returns {MogomogoInfra & { control: FakeControl }}
 */
export function createFakeInfra({ me = ME, language = () => 'ja', enabled = true, availability = { speak: true, listen: true }, moderator = false, muted = [], volumeAdjustable = true, origin = 'https://honisskey.invalid', hosts = HOSTS, broadcasting = ['yuzu', 'popo'], devices = DEVICES, savedDeviceId = null, devicePermission = 'granted', listenedBy = 1, wait = () => Promise.resolve(), storage = memoryStorage(), notificationFacts = browserNotificationFacts, clock = systemClock } = {}) {
  /** @type {'idle' | 'starting' | 'live' | 'stopping'} */
  let status = 'idle'
  let listeners = 0
  /** @type {string | null} */
  let deviceId = savedDeviceId
  let deviceUnavailable = false
  let changingInput = false
  let known = devices
  let permitted = devicePermission === 'granted'
  /** @type {Map<string, ChannelMode>} 機器ごとの、送るチャンネル（鍵は、機器の id。既定の機器は、空の文字） */
  const modes = new Map()
  /** @type {string[]} モゴモゴ中の、偽の利用者の id（先頭が、いちばん新しい） */
  let open = [...broadcasting]
  /** @type {Set<string>} 調べて、モゴモゴ中と分かった、ミュートしている人の id */
  const lookedUp = new Set()
  /** ブラウザーが再生を止めているか */
  let playbackBlocked = false
  /** @type {{ id: string } | null} 既定の機器に切り替えるかの問い */
  let inputLost = null
  let losses = 0
  /** @type {Set<string>} 自分が聞いている相手の id（聞き始めた順） */
  const listening = new Set()
  /** @type {Set<string>} 聞いている相手のうち、繋いでいる途中の id */
  const connecting = new Set()
  /** @type {Map<string, number>} 聞いている相手の、音量（0〜1）。聞くのをやめたら、消える（元の ears.ts は、立て直しのときだけ、引き継ぐ） */
  const volumes = new Map()
  /** @type {Promise<void> | null} モゴモゴする・聞くための設定（mogomogo/config）の読み */
  let configured = null
  /** @type {Promise<void> | null} モゴモゴ中の人の一覧の読み（いちばん新しいもの） */
  let fetching = null
  let fetched = false
  /** つながりの乱れが無い */
  const CALM = Object.freeze({ reconnecting: false, unreachable: false })
  /** @type {Map<string | null, import('./port.js').Troubled>} 乱れているもの（鍵は、聞き耳の相手の id。自分のモゴモゴは null） */
  const troubles = new Map()
  /** @type {Ended | null} いちばん新しい終わり */
  let ended = null
  let ends = 0
  /** @type {Map<Work, number>} 次の 1 回だけ、遅らせる長さ */
  const holds = new Map()
  /** @type {Map<Work, { reason: FailureReason, detail: string | null }>} */
  const failures = new Map()
  /** @type {Map<Work, FailureReason>} */
  const lasting = new Map()
  /** @type {Set<() => void>} */
  const watchers = new Set()
  /** @type {Set<(users: Broadcaster[]) => void>} */
  const userWatchers = new Set()
  /** @type {string[]} */
  const requests = []

  const changed = () => { for (const watcher of [...watchers]) watcher() }
  /** @type {number} 配信を始めた時刻 */
  let startedAt = 0
  /** @type {unknown} 次のお知らせのタイマー */
  let timer = null
  /** @type {import('./port.js').Reminder | null} いちばん新しいお知らせ */
  let rung = null
  const silence = () => {
    if (timer !== null) clock.clearTimeout(timer)
    timer = null
  }
  /** 次のお知らせを、始めた時から数えた時刻に置き直す（元の mogomogo/client の setReminderInterval・#scheduleReminder） */
  const schedule = () => {
    silence()
    const { reminder, reminderIntervalMinutes } = settingsOf(saved)
    if (status !== 'live' || !reminder) return
    const interval = reminderIntervalMinutes * 60_000
    const passed = clock.now() - startedAt
    timer = clock.setTimeout(() => {
      timer = null
      // 裏のタブのタイマーは遅れるので、実際の経過を言う（次の時刻は、ずらさない）
      const at = clock.now() - startedAt
      rung = { id: `${startedAt}-${at}`, minutes: Math.round(at / 60_000), avatarUrl: me.avatarUrl, url: `${origin}/mogomogo` }
      changed()
      schedule()
    }, (Math.floor(passed / interval) + 1) * interval - passed)
  }
  /** 保存された設定を読み終えたか（読めなかったときも、真。既定で出す） */
  let settingsRead = false
  /** 保存されている設定を、待たせずに読む。読み終えたら、時計を置き直して、知らせる */
  const prepare = () => {
    void load().then(() => {}, () => {}).then(() => {
      settingsRead = true
      schedule()
      changed()
    })
  }
  /** 配信が終わった: 時計を止め、お知らせを消す */
  const hush = () => {
    silence()
    rung = null
    inputLost = null
    troubles.delete(null)
  }
  /** @type {unknown} 保存されている値の、手元の写し */
  let saved
  /** @type {Promise<void> | null} 保存の読み（1 度だけ。失敗したら、次に読み直す） */
  let loading = null
  let followed = false
  /** 保存の変化の知らせを、何度受けたか（読みより新しい値を、読みの答えで上書きしない） */
  let heard = 0
  /** @type {Set<(next: Settings) => void>} */
  const settingsWatchers = new Set()
  /** @returns {Settings} */
  const settings = () => {
    const { reminder, reminderIntervalMinutes, statusNotification } = settingsOf(saved)
    const device = notificationFacts()
    return {
      reminder: { id: 'reminder', enabled: reminder, intervalMinutes: reminderIntervalMinutes },
      statusNotification: device.supported ? { id: 'statusNotification', enabled: statusNotification, notPermitted: device.limited } : null,
    }
  }
  const settingsChanged = () => {
    // 設定が変わったら、配信中でも、すぐ反映する
    schedule()
    changed()
    for (const watcher of [...settingsWatchers]) watcher(settings())
  }
  const load = () => {
    if (!followed) {
      followed = true
      storage.watch((value) => {
        heard += 1
        saved = value
        settingsChanged()
      })
    }
    if (loading === null) {
      const reading = (async () => {
        requests.push('i/registry/get-all')
        await pass('readSettings')
        const before = heard
        const value = await stored(() => storage.read())
        if (heard === before) saved = value
      })()
      loading = reading
      reading.catch(() => { if (loading === reading) loading = null })
    }
    return loading
  }
  /** @param {Iterable<string>} ids @returns {Broadcaster[]} */
  const describedOf = (ids) => [...ids].flatMap((id) => {
    const user = hosts.find((host) => host.id === id)
    return user === undefined ? [] : [{ id: user.id, name: user.name, acct: `@${user.username}`, url: `${origin}/@${user.username}`, avatarUrl: user.avatarUrl, live: true, listening: listening.has(user.id), connecting: connecting.has(user.id) }]
  })
  /** モゴモゴ中の一覧（ミュートしている人は、サーバーが外す） @returns {Broadcaster[]} */
  const users = () => describedOf(open.filter((id) => !muted.includes(id)))
  const usersChanged = () => { for (const watcher of [...userWatchers]) watcher(users()) }
  /** @param {string} userId 聞くのをやめる（やめたか）。繋いでいる途中の印と、音量も、捨てる */
  const fold = (userId) => {
    connecting.delete(userId)
    volumes.delete(userId)
    troubles.delete(userId)
    return listening.delete(userId)
  }
  /** @param {Ended['role']} role @param {EndReason} reason @param {string | null} name @param {Pick<Ended, 'failure' | 'detail'>} [more] 終わりを 1 回控えて、知らせる */
  const finished = (role, reason, name, more = {}) => {
    ends += 1
    ended = { id: `ended-${ends}`, role, reason, name, ...more }
    changed()
  }
  /** @param {EndReason} reason 自分のモゴモゴが、自分で止めたのでは、ないのに、終わる（配信中でなければ、何もしない） */
  const lose = (reason) => {
    if (status !== 'live') return
    hush()
    status = 'idle'
    listeners = 0
    finished('speak', reason, null)
  }
  /** @param {string} userId @param {EndReason} reason @param {Pick<Ended, 'failure' | 'detail'>} [more] その人への聞き耳が、自分で畳んだのでは、ないのに、終わる（聞いていなければ、何もしない） */
  const drop = (userId, reason, more) => {
    const name = hosts.find((host) => host.id === userId)?.name ?? ''
    if (!fold(userId)) return
    finished('listen', reason, name, more)
    usersChanged()
  }
  /** @param {Work} work 通信の分を待つ。長引かせると決めた口は、その分も */
  const delay = async (work) => {
    await wait()
    const held = holds.get(work)
    if (held === undefined) return
    holds.delete(work)
    await new Promise((resolve) => { clock.setTimeout(() => { resolve(undefined) }, held) })
  }
  /** @param {Work} work 待ってから、仕込まれた失敗があれば、投げる */
  const pass = async (work) => {
    await delay(work)
    const next = failures.get(work)
    const reason = next?.reason ?? lasting.get(work)
    if (reason === undefined) return
    failures.delete(work)
    throw failed(reason, next?.detail)
  }
  const mode = () => modes.get(deviceId ?? '') ?? 'stereo'
  /** モゴモゴする・聞くための設定を読む（初めて、始める・聞くとき。何度呼んでも、通信は 1 度。読めなかったら、次に、読み直す。元の loadConfig と同じ） */
  const configure = () => {
    if (configured === null) {
      const reading = (async () => {
        requests.push('mogomogo/config')
        await pass('config')
      })()
      configured = reading
      reading.catch(() => { if (configured === reading) configured = null })
    }
    return configured
  }
  /** @param {string} request 送る要求の名前。サーバーが、モゴモゴを受けなければ、送ったうえで、断られる */
  const send = (request) => {
    requests.push(request)
    if (!enabled) throw failed('disabled')
  }

  return {
    language,
    session: {
      availability: () => availability,
      own: () => ({ id: me.id, avatarUrl: me.avatarUrl, live: status === 'live' || status === 'stopping', listeners: status === 'live' ? listeners : null, deviceUnavailable, stopping: status === 'stopping', url: `${origin}/mogomogo`, ...CALM, ...troubles.get(null) }),
      // この画面で始めた分のほかに、一覧に自分が居ることは、偽物には無い
      listed: () => status === 'live' || status === 'stopping',
      inputs: () => ({
        devices: permitted ? known.map(({ id, label }) => ({ id, label })) : [],
        deviceId,
        channelMode: mode(),
        monoInput: status === 'live' && (known.find((device) => device.id === deviceId) ?? known[0])?.channels === 1,
        locked: status === 'starting' || status === 'stopping' || changingInput,
      }),
      subscribe: (watcher) => {
        watchers.add(watcher)
        return () => { watchers.delete(watcher) }
      },
      start: async () => {
        if (status !== 'idle') return
        if (!availability.speak) throw failed('notAllowed')
        status = 'starting'
        changed()
        try {
          await configure()
          await pass('start')
          send('mogomogo/speak/start')
        } catch (error) {
          status = 'idle'
          changed()
          throw error
        }
        // 前に選んだ機器が、もう無ければ、既定の機器で始めて、知らせる
        if (deviceId !== null && !known.some((device) => device.id === deviceId)) {
          deviceId = null
          deviceUnavailable = true
        }
        listeners = 0
        status = 'live'
        startedAt = clock.now()
        schedule()
        changed()
        // 保存されている設定（お知らせの間隔と、常時表示の入・切）は、始めたことを待たせずに読む
        prepare()
      },
      stop: async () => {
        if (status !== 'live') return
        status = 'stopping'
        hush()
        changed()
        await delay('stop')
        requests.push('mogomogo/speak/stop')
        status = 'idle'
        listeners = 0
        changed()
      },
      loadDevices: async ({ requestPermission = false } = {}) => {
        if (!requestPermission) return
        await pass('loadDevices')
        permitted = true
        changed()
      },
      selectInputDevice: async (chosen) => {
        changingInput = true
        changed()
        try {
          await pass('selectInputDevice')
          deviceId = chosen
          deviceUnavailable = false
        } finally {
          changingInput = false
          changed()
        }
      },
      setChannelMode: async (chosen) => {
        changingInput = true
        changed()
        try {
          await pass('setChannelMode')
          modes.set(deviceId ?? '', chosen)
        } finally {
          changingInput = false
          changed()
        }
      },
      broadcasters: async () => {
        // 見ている相手がいるあいだは、読みを分け合う（元の useMogomogoingUsers が、ページとウィジェットで、取得元を 1 つにしているのと同じ）
        if (fetching === null || (fetched && userWatchers.size === 0)) {
          fetched = false
          const reading = (async () => {
            requests.push('mogomogo/users')
            await pass('broadcasters')
            fetched = true
          })()
          fetching = reading
          reading.catch(() => { if (fetching === reading) fetching = null })
        }
        await fetching
        return users()
      },
      watchBroadcasters: (watcher) => {
        userWatchers.add(watcher)
        return () => { userWatchers.delete(watcher) }
      },
      listeningTo: (userId) => listening.has(userId),
      listen: async (userId) => {
        if (!availability.listen) throw failed('listenNotAllowed')
        // 繋いでいる途中も、聞いている（元の ears.ts は、繋ぎ始めたときに、相手を prickedEars に入れる。繋げなければ、外す）
        listening.add(userId)
        connecting.add(userId)
        volumes.set(userId, 1)
        changed()
        usersChanged()
        prepare()
        try {
          await configure()
          send('mogomogo/listen/start')
          await pass('listen')
          // 繋いでいるあいだに、聞くのをやめたか、相手がやめた（終わりの知らせは、そちらで出る）
          if (!connecting.has(userId)) return
          // 一覧が古く、もう止めていた
          if (!open.includes(userId)) throw failed('notMogomogoing')
        } catch (error) {
          fold(userId)
          changed()
          usersChanged()
          throw error
        }
        connecting.delete(userId)
        changed()
        usersChanged()
      },
      unlisten: async (userId) => {
        if (!fold(userId)) return
        changed()
        usersChanged()
        await wait()
        requests.push('mogomogo/listen/stop')
      },
      // その人を聞いている人数は、繋がったあとに分かる
      listening: () => describedOf(listening)
        .map(({ listening: _listening, ...user }) => ({ ...user, ...CALM, ...troubles.get(user.id), listeners: connecting.has(user.id) ? null : listenedBy, volume: volumes.get(user.id) ?? 1, blocked: playbackBlocked && !connecting.has(user.id) })),
      volumeAdjustable: () => volumeAdjustable,
      resumePlayback: async () => {
        if (!playbackBlocked) return
        playbackBlocked = false
        changed()
      },
      inputLost: () => inputLost,
      switchToDefaultInput: async () => {
        if (inputLost === null) return
        deviceId = null
        deviceUnavailable = true
        inputLost = null
        changed()
      },
      lookUp: async (user) => {
        if (user.isMuted !== true || users().some((found) => found.id === user.id)) return
        requests.push('mogomogo/show')
        await wait()
        if (open.includes(user.id)) lookedUp.add(user.id)
        else lookedUp.delete(user.id)
        changed()
      },
      lookedUp: () => describedOf([...lookedUp].filter((id) => open.includes(id))),
      setVolume: (userId, volume) => {
        if (!listening.has(userId)) return
        volumes.set(userId, volume)
        changed()
      },
      ongoing: () => {
        const live = status === 'live'
        if (!settingsRead || !settingsOf(saved).statusNotification || (!live && listening.size === 0)) return null
        const names = [...listening].flatMap((id) => hosts.filter((host) => host.id === id).map((host) => host.name))
        return { mogomogoing: live, listeners, hosts: names, avatarUrl: me.avatarUrl, url: `${origin}/mogomogo` }
      },
      unlistenAll: async () => {
        const folded = [...listening].filter((userId) => fold(userId))
        if (folded.length === 0) return
        changed()
        usersChanged()
        await wait()
        requests.push(...folded.map(() => 'mogomogo/listen/stop'))
      },
      reminder: () => rung,
      ended: () => ended,
      reminderSettings: async () => {
        await load()
        return settings().reminder
      },
      statusNotificationSettings: async () => {
        await load()
        return settings().statusNotification
      },
      updateSettings: async (changes) => {
        await load()
        const next = { ...settingsOf(saved), ...changes }
        requests.push('i/registry/set')
        await pass('writeSettings')
        await stored(() => storage.write(next))
        saved = next
        settingsChanged()
      },
      watchSettings: (watcher) => {
        settingsWatchers.add(watcher)
        return () => { settingsWatchers.delete(watcher) }
      },
      moderator: () => moderator,
      stopAsModerator: async (userId) => {
        requests.push('admin/mogomogo/stop')
        await pass('stopAsModerator')
        // サーバーの知らせ（stopped）を待たずに、一覧から外す（元の removeMogomogoingUser）。聞いていたら、聞くのをやめる（相手が止めたときと、同じ）
        open = open.filter((id) => id !== userId)
        lookedUp.delete(userId)
        drop(userId, 'sessionLost')
        changed()
        usersChanged()
      },
    },
    control: {
      requests,
      setListeners: (count) => {
        if (status !== 'live') return
        listeners = count
        changed()
      },
      setAvailability: (next) => {
        availability = next
        changed()
      },
      setBroadcasting: (userId, on) => {
        open = [...(on ? [userId] : []), ...open.filter((id) => id !== userId)]
        if (!on) lookedUp.delete(userId)
        // 聞いている相手が止めたら、聞くのをやめる
        if (!on) drop(userId, 'sessionLost')
        changed()
        usersChanged()
      },
      failNext: (work, reason, detail) => { failures.set(work, { reason, detail: detail ?? null }) },
      failAlways: (work, reason) => {
        if (reason === null) lasting.delete(work)
        else lasting.set(work, reason)
      },
      holdNext: (work, ms) => { holds.set(work, ms) },
      setDevices: (next) => {
        known = next
        changed()
      },
      volumeOf: (userId) => volumes.get(userId) ?? null,
      blockPlayback: () => {
        playbackBlocked = true
        changed()
      },
      unplugInput: () => {
        if (status !== 'live') return
        const used = deviceId ?? known[0]?.id
        known = known.filter((device) => device.id !== used)
        inputLost ??= { id: `input-lost-${++losses}` }
        changed()
      },
      endByServer: () => {
        for (const userId of [...listening]) drop(userId, 'sessionLost')
        lose('sessionLost')
        changed()
        usersChanged()
      },
      setTrouble: (userId, trouble) => {
        if (userId === null ? status !== 'live' : !listening.has(userId) || connecting.has(userId)) return
        troubles.set(userId, { ...CALM, ...troubles.get(userId), ...trouble })
        changed()
      },
      end: (userId, reason, failure, detail = null) => {
        if (userId === null) lose(reason)
        else {
          // 相手がやめたと分かったら、一覧からも外す（元の ears.ts の removeMogomogoingUser）
          if (reason === 'sessionLost') open = open.filter((id) => id !== userId)
          drop(userId, reason, failure === undefined ? undefined : { failure, detail })
          usersChanged()
        }
      },
    },
  }
}
