/**
 * モゴモゴ（1 対多の音声配信）の宣言。元は、honisskey の feature/mogomogo。
 * 言うのは、状態（自分のモゴモゴ、入力の設定、モゴモゴ中の人）と、操作（始める・止める・入力の機器を選ぶ・機器の一覧を取り直す・送るチャンネルを選ぶ・聞く・聞くのをやめる）だけ。
 * 音そのもの（マイク・通話・再生）と通信は、組み立てのときに渡されたポート（session）が担う。
 * 自分のモゴモゴと、モゴモゴ中の人は、外から読む状態。外で起きた変化（聞いている人数、だれかが始めた・止めた）は、受ける口（watch）で届く。
 * 始める・止めるは「配信中でない・配信中」の自分のモゴモゴだけを、聞く・聞くのをやめるは「聞いていない・聞いている」人だけを指せる。済むと、反対が成り立つ（ensures）。
 * サーバーで有効かは、ここでは見ない（ホストのプラグインの管理が、起こす前に決める。無効なら、この宣言は、組み立てられない）。
 * 動いている途中で、サーバーが断ったとき（MOGOMOGO_DISABLED = 管理の設定で切られた）は、その操作が、断られる（いまは通らない。文言は、元の「有効になっていません」）。
 * モゴモゴ出来るか・聞けるかは、別々の真偽（元の canMogomogo・canListen。サーバーで使えて、ロールの決まりが許す）。
 * ロールで制限された人に、できないことは、伝えない（元の版と同じ）: 自分のモゴモゴは、モゴモゴ出来る人にだけ、モゴモゴ中の人は、聞ける人にだけ、読める（読める条件。ほかの人には、状態ごと、見せない）。
 * どちらも出来ない利用者にだけ、自分のモゴモゴを、読む所で断る（許されていない。文言は、元の「このアカウントではモゴモゴを使えません」）。聞けない利用者は、聞く操作が、できない。
 * モデレーターか管理者は、モゴモゴ中の人のモゴモゴを、止められる（stopAsModerator。元の utility/mogomogo/users.ts の stopMogomogoAsModerator）。ほかの利用者には、許されていない。実行の前に、確かめる（元の、確かめの窓の文）。
 * 通知の設定（reminder・statusNotification）は、利用者ごとに保存する値。Misskey では、設定の面（本家の「設定 → HoniPlug」の、このプラグインの節）に出し、ページには出さない。
 * 配信中のお知らせ（reminderNotice）は、時計（ポートの向こう）が鳴るたびに、新しい値になる。出し方（画面の中か、端末の通知か）は、アダプターの設定 notification を受ける側が決める。
 * 自分で止めたのでは、ないのに、終わったとき（相手がやめた・ほかの所で始めた・モデレーターが止めた・通信が戻らなかった）は、終わりの知らせ（endedNotice）が、新しい値になる。
 * 続いていること（statusNotice。配信中か聞き耳中で、設定が入のあいだ）は、常時表示の通知の中身。聞き耳を全部畳む操作（foldAllEars）は、そのボタンのためのもの。
 * 入力の設定は、だれにも見せない状態。入力のスキーマ（機器の選択肢と、いまの値）を決めるのに使う。変わったことは、中だけの操作（sync）で、見ている側へ知らせる。
 * 配信中の自分のモゴモゴ（onAir。配信中でなければ、値が無い）と、聞いている相手（listening）は、ほかのページへ移っても見せる分（元の、浮いたプレイヤー MkMogomogoPlayer.vue）。
 * 音量（setEarsVolume）は、聞いている相手ごとの、範囲のある数の入力。いまの値から始まり、すぐ効く（通信しない）。音量の実際の効き（再生の音の大きさ）は、ポートの向こう
 */
import { z } from 'zod'
import { actor, app, caller, derived, operation, present, refuse, refusalKind, state, weight } from 'msie'
import { misskey } from '../../kit/misskey/vocabulary.js'
import { fields, ref } from 'msie/schema/zod.js'
import { detailOf, reasonOf } from './failure.js'
import { DEFAULT_DEVICE, availability as availabilityOf, broadcast as broadcastOf, broadcaster as broadcasterOf, broadcasterList, channelChoice, deviceChoice, ears as earsOf, playback as playbackOf, endedNotice as endedNoticeOf, inputSettings, hearing as hearingOf, language as languageOf, listeningList, moderation as moderationOf, onAir as onAirOf, inputLost as inputLostOf, pointedUser, reminderIntervalInput, reminderNotice as reminderNoticeOf, reminderSettings, reminderSwitch, statusNotice as statusNoticeOf, statusNotificationSettings, statusNotificationSwitch, volumeInput } from './schema.zod.js'
import { mogomogoPlugin } from './plugin.js'
import { TEXTS } from './texts.js'

/** @param {string} text 元の文言（相手の名前を {name} と書く） @returns {string} 済んだことを知らせる文（相手は、ものを指す入力の名前 {user}） */
const named = (text) => text.replace('{name}', '{user}')

/**
 * @typedef {import('./port.js').MogomogoInfra} MogomogoInfra
 * @typedef {import('./port.js').Inputs} Inputs
 * @typedef {import('./port.js').Availability} Availability
 * @typedef {import('./port.js').ChannelMode} ChannelMode
 * @typedef {import('./port.js').Ended} Ended
 * @typedef {import('./failure.js').FailureReason} FailureReason
 * @typedef {import('./texts.js').Language} Language
 * @typedef {import('./texts.js').Texts} Texts
 * @typedef {typeof refusalKind[keyof typeof refusalKind]} Kind
 */

/**
 * 失敗のわけから、断りの種類と、文言と、サーバーの断りの名前へ。種類が null のわけ（届かない・サーバーの中の誤り）は、断りではなく、ふつうの失敗にする。
 * 文言の引き分けは、元の errorText（utility/mogomogo/api.ts）と同じ
 * @type {Readonly<Record<FailureReason, readonly [Kind | null, (t: Texts) => string, string | null]>>}
 */
const FAILURES = Object.freeze({
  disabled: [refusalKind.unavailable, (t) => t.disabled, 'MOGOMOGO_DISABLED'],
  notMogomogoing: [refusalKind.unavailable, (t) => t._errors.notMogomogoing, 'NOT_MOGOMOGOING'],
  notInThisVersion: [refusalKind.unavailable, (t) => t.own.notInThisVersion, null],
  unavailable: [refusalKind.unavailable, (t) => t._errors.callServerUnavailable, 'MOGOMOGO_UNAVAILABLE'],
  replaced: [refusalKind.unavailable, (t) => t.endedReplaced, 'MOGOMOGO_REPLACED'],
  notAllowed: [refusalKind.notPermitted, (t) => t._errors.notAllowed, 'MOGOMOGO_NOT_ALLOWED'],
  listenNotAllowed: [refusalKind.notPermitted, (t) => t._errors.listenNotAllowed, 'MOGOMOGO_LISTEN_NOT_ALLOWED'],
  rateLimited: [refusalKind.rateLimited, (t) => t.$cannotPerformTemporaryDescription, 'RATE_LIMIT_EXCEEDED'],
  busy: [refusalKind.rateLimited, (t) => t.own.busy, 'PLUGIN_BUSY'],
  internal: [null, (t) => t.$internalServerErrorDescription, null],
  network: [null, (t) => t._errors.network, null],
  micNotAllowed: [refusalKind.unavailable, (t) => t._errors.micNotAllowed, null],
  micNotFound: [refusalKind.unavailable, (t) => t._errors.micNotFound, null],
  micNotReadable: [refusalKind.unavailable, (t) => t._errors.micNotReadable, null],
  micNotSupported: [refusalKind.unavailable, (t) => t._errors.micNotSupported, null],
  micUnknown: [refusalKind.unavailable, (t) => t._errors.micUnknown, null],
  audioProcessingFailed: [refusalKind.unavailable, (t) => t._errors.audioProcessingFailed, null],
  connectionTimedOut: [refusalKind.unavailable, (t) => t._errors.callServerConnectionTimedOut, null],
  connectionFailed: [refusalKind.unavailable, (t) => t._errors.connectionFailed, null],
  trackNotReceived: [refusalKind.unavailable, (t) => t._errors.trackNotReceived, null],
  negotiationFailed: [refusalKind.unavailable, (t) => t._errors.negotiationFailed, null],
})

/** 混んでいる断りに添える、待つ秒数。添えた断りには、画面が、やり直す口を出す（回数の制限は、添えない） */
const BUSY_RETRY_AFTER_IN_SEC = 2

/**
 * つながりが乱れているあいだに見せるもの: 人数の代わりに、わけを 1 つだけ（元の MkMogomogoPlayer.vue の v-if の順: つなぎ直し → 届かない → 人数）
 * @template {import('./port.js').Troubled & { listeners: number | null }} TFound
 * @param {TFound} found
 */
const troubleFirst = (found) => ({ ...found, unreachable: found.unreachable && !found.reconnecting, listeners: found.reconnecting || found.unreachable ? null : found.listeners })

/**
 * @param {Texts} t
 * @param {FailureReason} reason
 * @param {string | null} detail 添える言葉。無ければ null
 * @returns {string} 失敗の文。添える言葉は、次の行に（元の errorText）
 */
function failureText(t, reason, detail) {
  const text = FAILURES[reason][1](t)
  return detail === null ? text : `${text}\n${detail}`
}

/**
 * 終わったわけから、知らせの文へ。元の utility/mogomogo/muttering.ts の endReasonText・stopMogomogoBecauseOfModerator と、ears.ts の earsFoldedText と同じ引き分け
 * （聞き耳の moderator は、元に無い = 相手がやめたのと同じ）
 * @param {Texts} t
 * @param {Ended} ended
 * @returns {string}
 */
function endedText(t, { role, reason, name, failure = 'internal', detail = null }) {
  if (reason === 'restartFailed') return `${name}: ${failureText(t, failure, detail)}`
  if (role === 'speak') {
    return {
      sessionLost: t.endedSessionLost, replaced: t.endedReplaced, rejected: t._errors.notAllowed, backendUnreachable: t.endedBackendUnreachable,
      connectionFailed: t.connectionFailed, moderator: t.stoppedByModerator,
    }[reason]
  }
  const stopped = t.endedBy.replace('{name}', name ?? '')
  return {
    sessionLost: stopped, replaced: stopped, moderator: stopped, rejected: t._errors.listenNotAllowed,
    backendUnreachable: `${name}: ${t.earsFoldedBackendUnreachable}`, connectionFailed: `${name}: ${t.connectionFailed}`,
  }[reason]
}

export const mogomogo = app('mogomogo', (/** @type {MogomogoInfra} */ { session, language }) => {
  // だれにも present しない。表示名の derived の依存先に書くための状態
  const displayLanguage = state('displayLanguage', languageOf('言語 / Language'), { read: language })
  /**
   * いまの言語の文言から決まる値。
   * @template TValue
   * @param {(t: Texts) => TValue} pick
   */
  const localized = (pick) => derived([displayLanguage], ([chosen]) => pick(TEXTS[/** @type {Language} */ (chosen)]))
  const texts = () => TEXTS[language()]
  /** ログインしていること。元は、ログインしていないと、ページも、ナビゲーションの項目も出さない */
  const signedIn = derived([caller], ([who]) => who.identity !== null)
  // だれにも present しない。始めた時の読み上げの文（derived）の依存先
  const fellBack = state('fellBack', z.boolean(), { read: () => session.own().deviceUnavailable })

  /**
   * ポートの呼び出しを待ち、失敗を、コアの断り（か、ふつうの失敗）にして投げ直す。
   * @template TValue
   * @param {() => Promise<TValue>} work
   * @param {((t: Texts) => string) | null} [heading] 文言の手前に置く見出し（元の、誤りの窓の題）
   * @returns {Promise<TValue>}
   */
  const guarded = async (work, heading = null) => {
    try {
      return await work()
    } catch (error) {
      const reason = reasonOf(error)
      if (reason === null) throw error
      const [kind, , code] = FAILURES[reason]
      const t = texts()
      const text = failureText(t, reason, detailOf(error))
      const message = heading === null ? text : `${heading(t)}\n${text}`
      throw kind === null ? new Error(message) : refuse(kind, { message, code, retryAfter: reason === 'busy' ? BUSY_RETRY_AFTER_IN_SEC : null })
    }
  }

  // だれにも present しない。入力のスキーマ（機器の選択肢と、いまの値）と、設定を変えられるかの条件の、依存先
  const inputs = state('inputs', inputSettings, { read: () => session.inputs() })
  // だれにも present しない。モゴモゴ出来るか・聞けるか。操作の実行条件の、依存先
  const availability = state('availability', availabilityOf, { read: () => session.availability() })
  /** モゴモゴできること（元の canMogomogo） */
  const allowed = derived([caller, availability], ([who, policy]) => who.identity !== null && (/** @type {Availability} */ (policy)).speak)
  /** 聞けること（元の canListen） */
  const listenAllowed = derived([caller, availability], ([who, policy]) => who.identity !== null && (/** @type {Availability} */ (policy)).listen)
  /**
   * 自分のモゴモゴを、読みに行けること。モゴモゴ出来る人と、どちらも出来ない人（読む所で、作者の文で断る = 知らせになる）。
   * 聞くだけの人には、状態ごと、見せない（元は、話す節を出さず、できないことも、伝えない: pages/mogomogo.vue の v-if="$i && canMogomogo"）
   */
  const ownReadable = derived([caller, availability], ([who, policy]) => who.identity !== null && ((/** @type {Availability} */ (policy)).speak || !(/** @type {Availability} */ (policy)).listen))
  // 自分のモゴモゴ（この画面で始めた分）と、アバターの印のための「一覧に居るか」
  const mine = () => ({ ...session.own(), listed: session.listed() })
  const broadcast = state('broadcast', localized(broadcastOf), {
    when: ownReadable,
    read: async () => {
      // どちらも出来ない利用者には、知らせ 1 つ（元の v-if="$i && !canMogomogo && !canListen"）
      if (!session.availability().speak) throw refuse(refusalKind.notPermitted, { message: texts().notAvailableForThisAccount, code: 'MOGOMOGO_NOT_ALLOWED' })
      return mine()
    },
    watch: (_input, tell) => session.subscribe(() => {
      // 開いている間に、どちらも出来なくなったら、値を渡さずに古くする（読み直して、上の文で断る）
      const { speak, listen } = session.availability()
      tell(speak || listen ? { value: mine() } : undefined)
    }),
  })
  // モゴモゴ中の人は、聞ける人にだけ（元の v-if="canListen"。ページの節・ウィジェット・アバターの印。聞けない人には、だれがモゴモゴしているかを、見せない）
  const broadcasters = state('broadcasters', localized(broadcasterList), {
    when: listenAllowed,
    read: () => guarded(() => session.broadcasters()),
    watch: (_input, tell) => session.watchBroadcasters((users) => { tell({ value: users }) }),
  })

  const moderation = state('moderation', moderationOf, { read: () => session.moderator() })
  /**
   * 聞けないモデレーターが止める時の指す先。管理の利用者のページの口だけが読む（元の admin-user.vue は、聞く許可を見ない）。
   * ページの節・ウィジェット・アバターの印は、今までどおり聞ける人だけ（この状態は、そこに出さない）
   */
  const moderatable = state('moderatable', localized(broadcasterList), {
    when: derived([caller, moderation, availability], ([who, role, policy]) => who.identity !== null && role === true && !(/** @type {Availability} */ (policy)).listen),
    read: () => guarded(() => session.broadcasters()),
    watch: (_input, tell) => session.watchBroadcasters((users) => { tell({ value: users }) }),
  })

  /** @param {boolean} live 指せる、自分のモゴモゴの条件 */
  const own = (live) => localized((t) => fields({ broadcast: ref(broadcastOf(t), t.mogomogo, z.object({ live: z.literal(live) })) }))
  const start = operation('start', {
    input: own(false),
    when: allowed,
    changes: [broadcast, inputs],
    ensures: { broadcast: z.object({ live: z.literal(true) }) },
    run: () => guarded(() => session.start(), (t) => t.failedToStart),
  })
  const stop = operation('stop', {
    input: own(true),
    // 止めるのは、ログインしている本人ならいつでも（元の stopMogomogo は許可を見ない。配信中に許可が外れても、マイクを放せる）
    when: signedIn,
    changes: [broadcast, inputs],
    ensures: { broadcast: z.object({ live: z.literal(false) }) },
    run: () => guarded(() => session.stop()),
  })

  /** 入力の設定を変えられること（始めている・止めている・替えている途中は、変えられない） */
  // 状態だけに依る条件（呼び出し元は、書かない）: 偽のあいだは「いまは通らない」で断られ、口は、押せない口として残る。
  // 呼び出し元に依る条件にすると、「この呼び出し元には通らない」になり、Misskey の部品は、口を出さない（始める途中に、設定が消える）。
  // ログインしていない人と、ロールの決まりで使えない人は、指す先（自分のモゴモゴ）を読めないので、ここに書かなくても、実行できない
  const adjustable = derived([inputs], ([current]) => !(/** @type {Inputs} */ (current)).locked)
  /**
   * 自分のモゴモゴを指す入力と、いまの入力の設定から決まる入力 1 つ。
   * @param {(t: Texts, current: Inputs) => Record<string, import('zod').ZodType>} setting
   */
  const adjusting = (setting) => derived([displayLanguage, inputs], ([chosen, current]) => {
    const t = TEXTS[/** @type {Language} */ (chosen)]
    return fields({ broadcast: ref(broadcastOf(t), t.mogomogo), ...setting(t, /** @type {Inputs} */ (current)) })
  })
  // 入力の機器の欄を開いた時に呼ぶ（schema の onOpen）。許可の前は機器の名前も id も取れないので、ここでマイクの許可を求める（元の pages/mogomogo.vue の @opened）。
  // 始めている・止めている途中でも呼べる（読むだけ）。断られた・取れない時は、失敗の文を出す
  const loadInputDevices = operation('loadInputDevices', {
    input: localized((t) => fields({ broadcast: ref(broadcastOf(t), t.mogomogo) })),
    when: signedIn,
    changes: [inputs],
    run: () => guarded(() => session.loadDevices({ requestPermission: true })),
  })
  const selectInputDevice = operation('selectInputDevice', {
    input: adjusting((t, current) => ({ device: deviceChoice(t, current) })),
    when: adjustable,
    changes: [inputs, broadcast],
    run: (input) => guarded(() => session.selectInputDevice(input.device === DEFAULT_DEVICE ? null : /** @type {string} */ (input.device))),
  })
  const setChannelMode = operation('setChannelMode', {
    input: adjusting((t, current) => ({ mode: channelChoice(t, current) })),
    when: adjustable,
    changes: [inputs],
    run: (input) => guarded(() => session.setChannelMode(/** @type {ChannelMode} */ (input.mode))),
  })

  /** @param {unknown} input @returns {string} 入力が指した人の id（操作と、読む関数の入力には、型が付かないので、ここで言い切る） */
  const userIdOf = (input) => (/** @type {{ user: { id: string } }} */ (input)).user.id
  /** @param {string} userId @returns {{ id: string, listening: boolean }} その人を、自分が聞いているか */
  const earsFor = (userId) => ({ id: userId, listening: session.listeningTo(userId) })
  // モゴモゴ中の人の、別の形。聞いているかは、手元で分かる（通信しない）。聞く・聞くのをやめるが変えるのは、これだけで、モゴモゴ中の人の一覧（サーバーの一覧）は、変えない
  const ears = state('ears', localized(earsOf), {
    when: signedIn,
    input: localized((t) => fields({ user: ref(broadcasterOf(t), t.own.user) })),
    read: async (input) => earsFor(userIdOf(input)),
    watch: (input, tell) => session.subscribe(() => { tell({ value: earsFor(userIdOf(input)) }) }),
  })
  /** @param {boolean} listening 指せる人の条件 */
  const someone = (listening) => localized((t) => fields({ user: ref(earsOf(t), t.own.user, z.object({ listening: z.literal(listening) })) }))
  const prickEars = operation('prickEars', {
    input: someone(false),
    when: listenAllowed,
    changes: [ears],
    ensures: { user: z.object({ listening: z.literal(true) }) },
    run: (input) => guarded(() => session.listen(userIdOf(input)), (t) => t.failedToPrickEars),
  })
  const foldEars = operation('foldEars', {
    input: someone(true),
    when: signedIn,
    changes: [ears],
    ensures: { user: z.object({ listening: z.literal(false) }) },
    run: (input) => guarded(() => session.unlisten(userIdOf(input))),
  })

  /** @returns {import('./port.js').Own | null} 配信中の、自分のモゴモゴ。配信中でなければ、無い。止めている途中も、無い（元の MkMogomogoPlayer.vue は、status が live のあいだだけ、自分の行を出す） */
  const airing = () => {
    const own = session.own()
    return own.live && !own.stopping ? troubleFirst(own) : null
  }
  // 配信中の、自分のモゴモゴ。自分のモゴモゴの、別の形（手元で分かる。通信しない）。止める操作が、ここにも付く
  const onAir = state('onAir', localized(onAirOf), {
    when: signedIn,
    read: async () => airing(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: airing() }) }),
  })
  /**
   * 面の行に出す、聞いている相手。再生が止められている間は音量の代わりに「タップして再生」、ブラウザーが音量を変えさせなければ（iOS）音量を出さない
   * （元の MkMogomogoPlayer.vue の v-if・v-else-if）。どちらも、音量の項目を null にする
   */
  const heard = () => {
    const adjustable = session.volumeAdjustable()
    return session.listening().map(({ blocked, ...found }) => troubleFirst({ ...found, volume: adjustable && !blocked ? found.volume : null, playback: blocked ? 'blocked' : 'playing' }))
  }
  // 自分が聞いている相手（手元で分かる）。聞くのをやめる操作と、音量と、「タップして再生」が、ここに付く
  const listening = state('listening', localized(listeningList), {
    when: signedIn,
    read: async () => heard(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: heard() }) }),
  })
  /** @param {string} userId @returns {{ id: string, playback: 'playing' | 'blocked' | null }} その人への聞き耳の再生の様子（聞いていなければ null） */
  const playbackFor = (userId) => {
    const found = session.listening().find((listened) => listened.id === userId)
    return { id: userId, playback: found === undefined ? null : found.blocked ? 'blocked' : 'playing' }
  }
  // 聞いている相手の、別の形。再生の口の条件は、これを読む
  const playback = state('playback', localized(playbackOf), {
    when: signedIn,
    input: localized((t) => fields({ user: ref(broadcasterOf(t), t.own.user) })),
    read: async (input) => playbackFor(userIdOf(input)),
    watch: (input, tell) => session.subscribe(() => { tell({ value: playbackFor(userIdOf(input)) }) }),
  })
  const resumePlayback = operation('resumePlayback', {
    input: localized((t) => fields({ user: ref(playbackOf(t), t.own.user, z.object({ playback: z.literal('blocked') })) })),
    when: signedIn,
    // playback はここに書かない: 済んだ後に古くした印が付くと、知らせで届いた新しい値が「まだ分からない」に戻る
    changes: [listening],
    // 押した相手だけでなく、止められている全部を再生する（元の resumePlayback）
    run: () => guarded(() => session.resumePlayback()),
  })
  const setEarsVolume = operation('setEarsVolume', {
    input: localized((t) => fields({ user: ref(earsOf(t), t.own.user, z.object({ listening: z.literal(true) })), volume: volumeInput(t) })),
    when: signedIn,
    changes: [listening],
    run: (input) => { session.setVolume(userIdOf(input), /** @type {number} */ (input.volume)) },
  })

  // 一覧に出ない人（ミュートしている人）で、調べてモゴモゴ中と分かった人。アバターの印と、利用者の所の口だけが読む（ページにもウィジェットにも出さない）
  const lookedUp = state('lookedUp', localized(broadcasterList), {
    when: listenAllowed,
    read: async () => session.lookedUp(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: session.lookedUp() }) }),
  })
  // 本家の画面が利用者を出したら調べる（元の lookUpMogomogoing）。要るかどうか（ミュートしているか）は、インフラ層が決める
  const lookUp = operation('lookUp', {
    input: localized((t) => fields({ user: pointedUser(t) })),
    when: signedIn,
    changes: [lookedUp],
    run: (input) => guarded(() => session.lookUp(/** @type {import('./port.js').Pointed} */ (input.user))),
  })

  /** @returns {{ id: string, body: string } | null} 入力の機器が使えなくなった時の問い（問うていなければ、無い） */
  const asking = () => {
    const found = session.inputLost()
    return found === null ? null : { id: found.id, body: texts().inputEndedText }
  }
  const inputLost = state('inputLost', localized(inputLostOf), {
    when: signedIn,
    read: async () => asking(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: asking() }) }),
  })
  // 問いの「切り替える」の側（やめる側は stop）。問うていなければ、インフラ層が何もしない
  const switchToDefaultDevice = operation('switchToDefaultDevice', {
    when: allowed,
    // 入力の設定（inputs）は、下の sync が読み直させる。ここに書くと、入力を選ぶ操作の「先に実行する操作」に数えられる
    changes: [broadcast],
    run: () => guarded(() => session.switchToDefaultInput()),
  })

  // だれにも present しない。モデレーターか管理者か。操作の実行条件の、依存先
  /** モデレーターか管理者であること（元のサーバーの requireModerator。元の画面は、管理のページにだけ、口を置く） */
  const moderating = derived([caller, moderation], ([who, role]) => who.identity !== null && role === true)
  // モデレーターが、モゴモゴ中の人のモゴモゴを止める。済むと、その人は、モゴモゴ中の人では、なくなる（一覧から消える）
  const stopAsModerator = operation('stopAsModerator', {
    input: localized((t) => fields({ user: ref(broadcasterOf(t), t.own.user, z.object({ live: z.literal(true) })) })),
    when: moderating,
    changes: [broadcasters, moderatable],
    confirm: localized((t) => t.stopAsModeratorConfirm),
    run: (input) => guarded(() => session.stopAsModerator(userIdOf(input))),
  })

  // 通知の設定（利用者ごと。元の「設定 → 通知」の 2 つの折りたたみ）。設定 1 組を、1 つだけの「もの」の状態にする。ロールの決まりには依らない（元も、有効かだけを見る）
  const reminder = state('reminder', localized(reminderSettings), {
    when: signedIn,
    read: () => guarded(() => session.reminderSettings()),
    watch: (_input, tell) => session.watchSettings((next) => { tell({ value: next.reminder }) }),
  })
  // 値が無いのは、この端末が、通知のボタンに対応しないとき（元は、節ごと出さない）
  const statusNotification = state('statusNotification', localized((t) => statusNotificationSettings(t).nullable()), {
    when: signedIn,
    read: () => guarded(() => session.statusNotificationSettings()),
    watch: (_input, tell) => session.watchSettings((next) => { tell({ value: next.statusNotification }) }),
  })
  const setReminder = operation('setReminder', {
    input: localized((t) => fields({ settings: ref(reminderSettings(t), t.reminder), enabled: reminderSwitch(t) })),
    when: signedIn,
    changes: [reminder],
    run: (input) => guarded(() => session.updateSettings({ reminder: /** @type {boolean} */ (input.enabled) })),
  })
  const setReminderInterval = operation('setReminderInterval', {
    input: localized((t) => fields({ settings: ref(reminderSettings(t), t.reminder, z.object({ enabled: z.literal(true) })), minutes: reminderIntervalInput(t) })),
    when: signedIn,
    changes: [reminder],
    run: (input) => guarded(() => session.updateSettings({ reminderIntervalMinutes: /** @type {number} */ (input.minutes) })),
  })
  const setStatusNotification = operation('setStatusNotification', {
    input: localized((t) => fields({ settings: ref(statusNotificationSettings(t), t.statusNotification), enabled: statusNotificationSwitch(t) })),
    when: signedIn,
    changes: [statusNotification],
    run: (input) => guarded(() => session.updateSettings({ statusNotification: /** @type {boolean} */ (input.enabled) })),
  })

  /** @returns {{ id: string, body: string, avatarUrl: string | null, url: string } | null} いちばん新しいお知らせ（配信中でなければ、無い） */
  const noticed = () => {
    const rung = session.reminder()
    return rung === null ? null : { id: rung.id, body: texts().reminderBody.replace('{n}', String(rung.minutes)), avatarUrl: rung.avatarUrl, url: rung.url }
  }
  // 配信中のお知らせ（元の utility/mogomogo/reminder.ts の notifyStillMogomogoing の、題と本文）。時計は、インフラ層
  const reminderNotice = state('reminderNotice', localized(reminderNoticeOf), {
    when: signedIn,
    read: async () => noticed(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: noticed() }) }),
  })

  /**
   * @returns {{ id: string, body: string, summary: string | null } | null} いちばん新しい終わりの知らせ（まだ無ければ、無い）。
   *   summary は、読み上げる文が本文と違う時の、その文。自分の配信が自分で止めたのではないのに終わった時は、元の muttering.ts の end と同じく「やめました」を読む
   *   （モデレーターに止められた時だけは、止められたことの文を読む = 元の stopMogomogoBecauseOfModerator）
   */
  const finished = () => {
    const ended = session.ended()
    if (ended === null) return null
    const summary = ended.role === 'speak' && ended.reason !== 'moderator' ? texts().announceStopped : null
    return { id: ended.id, body: endedText(texts(), ended), summary }
  }
  const endedNotice = state('endedNotice', localized(endedNoticeOf), {
    when: signedIn,
    read: async () => finished(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: finished() }) }),
  })

  /** @returns {{ id: string, heading: string, body: string, avatarUrl: string | null, url: string } | null} 続いていること（元の utility/mogomogo/status.ts の currentStatus）。無ければ null */
  const staying = () => {
    const now = session.ongoing()
    if (now === null) return null
    const t = texts()
    const body = [
      ...(now.mogomogoing ? [t.listenersCount.replace('{n}', String(now.listeners))] : []),
      ...(now.hosts.length > 0 ? [t.statusPrickingEars.replace('{names}', now.hosts.join('、'))] : []),
    ].join('\n')
    return { id: 'status', heading: now.mogomogoing ? t.mogomogoing : t.statusPrickingEarsTitle, body, avatarUrl: now.avatarUrl, url: now.url }
  }
  const statusNotice = state('statusNotice', localized(statusNoticeOf), {
    when: signedIn,
    read: async () => staying(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: staying() }) }),
  })
  // だれにも present しない。聞き耳を立てている相手が居るか。全部を畳む操作の実行条件の、依存先
  const hearing = state('hearing', hearingOf, { read: () => session.listening().length > 0 })
  const foldAllEars = operation('foldAllEars', {
    when: derived([caller, hearing], ([who, any]) => who.identity !== null && any === true),
    changes: [ears, listening],
    run: () => guarded(() => session.unlistenAll()),
  })

  // 外で起きた変化（入力の機器が増えた・減った、始めている・止めている途中）を、見ている側へ知らせる。だれにも present しない
  const sync = operation('sync', { changes: [inputs, availability, hearing], run: () => {} })
  // NOTE: 知らせは、待たない。中だけの操作で、失敗しない
  session.subscribe(() => { void sync.invoke() })

  present(broadcast, { name: localized((t) => t.options), purpose: localized((t) => `${t.tip}\n${t.tipHeadphones}`) })
  present(selectInputDevice, { name: localized((t) => t.inputDevice), ...misskey.icon('ti ti-microphone') })
  // 画面では口を描かない（折りたたみを開くと実行する）。名前は、誤りの窓の読み上げの名前
  present(loadInputDevices, { to: [actor.person], name: localized((t) => t.inputDevice) })
  present(setChannelMode, { name: localized((t) => t.channelMode) })
  present(start, { name: localized((t) => t.start), weight: weight.primary, done: derived([displayLanguage, fellBack], ([chosen, unavailable]) => {
    const t = TEXTS[/** @type {Language} */ (chosen)]
    // 前に選んだ機器が使えず、既定の機器で始めた時は、続けて言う（元の muttering.ts の start の announce）
    return unavailable === true ? `${t.announceStarted} ${t.deviceUnavailable}` : t.announceStarted
  }), ...misskey.icon('ti ti-microphone') })
  present(stop, { name: localized((t) => t.stop), weight: weight.danger, done: localized((t) => t.announceStopped), ...misskey.icon('🤐') })
  present(broadcasters, { name: localized((t) => t.mogomogoingUsers), empty: localized((t) => t.noMogomogoingUsers) })
  present(ears, { name: localized((t) => t.statusPrickingEarsTitle) })
  present(playback, { name: localized((t) => t.tapToPlay) })
  present(prickEars, { name: localized((t) => t.prickEars), shortName: localized((t) => t.prickEarsShort), weight: weight.primary, done: localized((t) => named(t.announcePrickedEars)), ...misskey.icon('🐰') })
  present(foldEars, { name: localized((t) => t.foldEars), shortName: localized((t) => t.foldEarsShort), done: localized((t) => named(t.announceFoldedEars)), ...misskey.icon('🐶') })
  present(onAir, { name: localized((t) => t.mogomogoing) })
  present(listening, { name: localized((t) => t.own.listeningTo) })
  present(setEarsVolume, { name: localized((t) => t.own.setVolume) })
  present(resumePlayback, { to: [actor.person], name: localized((t) => t.tapToPlay), ...misskey.icon('ti ti-player-play') })
  present(lookedUp, { to: [actor.person], name: localized((t) => t.mogomogoingUsers) })
  present(moderatable, { to: [actor.person], name: localized((t) => t.mogomogoingUsers) })
  present(lookUp, { to: [actor.person], name: localized((t) => t.own.lookUp) })
  present(inputLost, { to: [actor.person], name: localized((t) => t.inputEndedTitle) })
  present(switchToDefaultDevice, { to: [actor.person], name: localized((t) => t.switchToDefaultDevice) })
  present(stopAsModerator, { name: localized((t) => t.stopAsModerator), weight: weight.danger, ...misskey.icon('ti ti-microphone-off') })
  present(reminder, { name: localized((t) => t.reminder) })
  present(setReminder, { name: localized((t) => t.own.setReminder) })
  present(setReminderInterval, { name: localized((t) => t.own.setReminderInterval) })
  present(foldAllEars, { name: localized((t) => t.foldEars) })
  // 知らせと常時表示の中身は、本人に向けたもの（エージェントには、出さない）
  present(statusNotice, { to: [actor.person], name: localized((t) => t.statusNotification) })
  present(reminderNotice, { to: [actor.person], name: localized((t) => t.own.notice) })
  present(endedNotice, { to: [actor.person], name: localized((t) => t.own.endedNotice) })
  present(statusNotification, { name: localized((t) => t.statusNotification) })
  present(setStatusNotification, { name: localized((t) => t.own.setStatusNotification) })
})

/** 本家の画面が利用者を出したら呼ぶ操作（利用者のページの頭・小窓・管理のページ。元は、どれも、開くたびに lookUpMogomogoing を呼ぶ） */
const SEEN = Object.freeze({ operation: 'lookUp', input: 'user', state: 'lookedUp' })

/**
 * アダプター宛ての設定。名前と絵は、第三者（ほかの利用者）が決めたもの。
 * Misskey のプラグインとして載るときは、宣言を、新しい経路のページに出し、ナビゲーションに、そのページへの項目を足す。
 * 項目は、モゴモゴ出来るか、聞ける利用者にだけ、出す（元の navbar.ts の show。始める操作か、聞く操作が、許されている）。
 * 項目に、印（点）は、付けない（元の版の navbar.ts にも、印は無い。続いていることは、どのページにも残る面が見せる）。絵は、本家の書体の名前。
 * 配信中の自分のモゴモゴと、聞いている相手は、どのページにも残る面に出す（置く操作は、止める・聞くのをやめる・音量。ページには、出さない）。
 * モゴモゴ中の利用者（自分と、モゴモゴ中の人）の、本家の画面のアバターには、印を出す（印の絵は、その項目に付けた、Misskey の語彙の avatarMark）。
 * 本家の画面の、利用者のページの頭と、利用者の小窓には、その利用者を聞く・聞くのをやめる口を出す（モゴモゴ中の人だけ。元の「KT」「kt」）。
 * 自分のページの頭には、モゴモゴのページへのリンクを出す（自分のモゴモゴを読める人 = ロールの決まりで、使える人だけ）。
 * 本家の画面の、管理の利用者のページ（「モデレーション」の、凍結のスイッチの下）には、その利用者のモゴモゴを止める口を出す（モゴモゴ中の人だけ。元の pages/admin-user.vue）。
 * その 3 つの所が利用者を出したら調べる操作を呼ぶ（seen。ミュートしている人は一覧に出ないので、モゴモゴ中かはここで分かる）。
 * 入力の機器が使えなくなったら、確かめの窓で問う（notification.question。元の askToSwitchInputDevice）
 * モゴモゴ中の人は、ウィジェットにもする（元の widgets/WidgetMogomogo.vue。題は、状態の表示名。題の帯の右に、ページへのリンク）。聞けない人には、出ない（その状態を、読めない）
 * 自分のモゴモゴの区画（ページの「モゴモゴオプション」）は、タイムラインの見出しのボタンの窓にも出す
 * 通知の設定は、設定の面（settings）に出す（元の「設定 → 通知」の折りたたみ。置き場所は、依頼主の決定で「設定 → HoniPlug」）
 * 配信中か聞き耳中は、端末の通知を 1 件出し続ける（notification.status。ボタンは、止めると、聞き耳を全部畳む = 元の status.ts の actions）
 * 終わりの知らせは、画面の中の知らせ（notification.toast。画面を見ていなくても、端末の通知にはしない = 元の announce.ts の notice）にする。
 * 配信中のお知らせは、知らせ（notification.alert）にする。始める前に、わけの文を添えて、通知の許可を求める（求めるのは、リマインドが入か、常時表示の通知に対応する端末 = 元の requestNotificationPermission と同じ条件）
 * ページの経路・題・絵は、プラグインの記述（plugin.js。ホストの、プラグインの管理の画面に出るもの）と、同じもの
 * @param {Language} language ページの題と、項目の名前の言語
 */
export const mogomogoSettings = (language) => Object.freeze({
  webmcp: { untrusted: ['broadcasters', 'moderatable'] },
  misskeyPlugin: {
    page: { path: mogomogoPlugin(language).path, title: mogomogoPlugin(language).title, icon: mogomogoPlugin(language).icon },
    navigation: { operations: ['start', 'prickEars'] },
    persistent: { title: TEXTS[language].mogomogo, states: ['onAir', 'listening'], operations: ['stop', 'resumePlayback', 'setEarsVolume', 'foldEars'], only: ['resumePlayback'] },
    avatarMark: { broadcast: 'listed', broadcasters: 'live', lookedUp: 'live' },
    userActions: { operations: ['prickEars', 'foldEars'], page: 'broadcast', seen: SEEN },
    adminUserActions: { operations: ['stopAsModerator'], seen: SEEN, only: ['moderatable'] },
    widget: { state: 'broadcasters', icon: 'ti ti-microphone' },
    timelineButton: { state: 'broadcast' },
    settings: ['reminder', 'statusNotification'],
    notification: {
      status: { state: 'statusNotice', operations: ['stop', 'foldAllEars'] },
      alert: { state: 'reminderNotice' },
      toast: { state: 'endedNotice' },
      question: { state: 'inputLost', accept: 'switchToDefaultDevice', decline: 'stop' },
      ask: { operations: ['start'], reason: TEXTS[language].pleaseAllowNotification, when: { reminder: 'enabled', statusNotification: 'id' } },
    },
  },
})
