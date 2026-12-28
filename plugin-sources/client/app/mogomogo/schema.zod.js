/**
 * モゴモゴのスキーマ（zod）。文言を受け取ってスキーマを返す関数の集まり（表示名が言語で変わるので、お気に入りと同じ書き方）。
 * 自分のモゴモゴも、モゴモゴ中の人も、もの。始める・止めるは、自分のモゴモゴを、聞く・聞くのをやめるは、モゴモゴ中の人を指す。
 * 絵（アイコン）は、URL の文字に、項目の役（itemprop.image）を、利用者のページの場所は、URL の文字に、役（itemprop.url）を添えて書く。
 * 利用者名（@ を付けた、元の MkAcct の出し方）は、見分ける名（itemprop.identifier）。
 * 人数は、値を埋める文言（valueText）と、その短い形（shortValueText）を添える。前に使った機器が無い知らせは、調子（tone.warning）を添える。
 * 配信中の自分のモゴモゴ（onAir）と、聞いている相手（listeningList）は、ほかのページへ移っても見せる分（元の、浮いたプレイヤーの中身）。音量の入力は、範囲ときざみのある数で、
 * いまの値の出どころ（current）を、聞いている相手の、音量の項目にする。
 * Misskey のレンダラーだけの、絵の名前は、Misskey の語彙の印（misskey.icon）で添える（ほかのレンダラーは、無視する）。
 * モゴモゴ中か（自分のモゴモゴと、モゴモゴ中の人の live）には、Misskey の語彙の、アバターの印（misskey.avatarMark）を添える（元の、アバターに舞う音符。描くのは、Misskey の部品）
 */
import { z } from 'zod'
import { current, itemprop, shortValueText, tone, unitText, valueText } from 'msie'
import { misskey } from '../../kit/misskey/vocabulary.js'
import { choice, entity, fields, id } from 'msie/schema/zod.js'
import { REMINDER_INTERVAL_MINUTES } from './port.js'

/**
 * @typedef {import('./texts.js').Texts} Texts
 * @typedef {import('./port.js').Inputs} Inputs
 */

/** 既定の機器を選ぶ選択肢の値。機器の id（ブラウザーが決める、長い文字）とは、重ならない */
export const DEFAULT_DEVICE = '@default'

/** @param {string} title 言語の名前は、その言語自身で書く */
export const language = (title) => choice(title, { ja: '日本語', en: 'English' })

/** @param {string} title 表示名 @returns 絵の URL（無ければ null） */
const picture = (title) => z.url().meta({ title, ...itemprop.image }).nullable()

/**
 * @param {string} title 表示名 @returns 利用者の絵の URL。顔と呼び名を本家の部品で出す印（見分ける項目が利用者の id）。
 * COMPAT: この印の無い古いホストのライブラリでも起こせるようにする（ただの絵と文字になるだけ）
 */
const userPicture = (title) => z.url().meta({ title, ...itemprop.image, ...misskey.user?.(true) }).nullable()

/** @param {Texts} t 聞いている人数。文（「3人が聞き耳を立てています」）と、短い形（「3人」）と、耳の絵 */
const listenerCount = (t) => z.int().min(0).meta({ title: t.own.listeners, ...valueText(t.listenersCount), ...shortValueText(t.listenersCountShort), ...misskey.icon('ti ti-ear') }).nullable()

/** @param {Texts} t モゴモゴ中か。真のあいだ、Misskey では、その利用者のアバターに、音符が舞う */
const mogomogoing = (t) => z.boolean().meta({ title: t.mogomogoing, ...misskey.avatarMark('🎶') })

/**
 * @param {Texts} t
 * @param {string} reconnecting つなぎ直しのあいだの文（配信と聞き耳で、違う）
 * @returns つながりの乱れの事実 2 つ。注意の調子で、真のあいだだけ出る（元の MkMogomogoPlayer.vue の、下の行の .warn と、絵）
 */
const trouble = (t, reconnecting) => ({
  reconnecting: z.boolean().meta({ title: reconnecting, ...tone.warning, ...misskey.icon('ti ti-refresh') }),
  unreachable: z.boolean().meta({ title: t.reconnecting, ...tone.warning, ...misskey.icon('ti ti-wifi-off') }),
})

/** @param {Texts} t 自分のモゴモゴ。見分ける項目は、利用者の id */
export const broadcast = (t) => entity('broadcast', fields({
  id: id(t.own.broadcastId),
  avatarUrl: userPicture(t.own.avatar),
  live: mogomogoing(t),
  // サーバーのモゴモゴ中の一覧に自分が居るか（ほかの端末で始めた分も）。アバターの印になるだけで、画面に文は出ない。live は、この画面で始めた分だけ
  listed: z.boolean().meta({ title: t.own.listed, ...misskey.avatarMark('🎶') }),
  listeners: listenerCount(t),
  deviceUnavailable: z.boolean().meta({ title: t.deviceUnavailable, ...tone.warning }),
}).meta({ title: t.mogomogo }))

/** @param {Texts} t 配信中の、自分のモゴモゴ（配信中でなければ null）。自分のモゴモゴの、別の形。自分のページの場所は、モゴモゴのページ */
export const onAir = (t) => entity(broadcast(t), fields({
  id: id(t.own.broadcastId),
  avatarUrl: userPicture(t.own.avatar),
  live: mogomogoing(t),
  ...trouble(t, t.reconnectingMutteringConnection),
  listeners: listenerCount(t),
  url: z.url().meta({ title: t.own.page, ...itemprop.url }),
}).meta({ title: t.mogomogo })).nullable()

/** @param {Texts} t 利用者の項目（モゴモゴ中の人の、だれにでも同じ分）。live は、モゴモゴ中か（一覧に居るあいだ、真） */
const person = (t) => ({
  id: id(t.own.userId),
  avatarUrl: userPicture(t.own.avatar),
  name: z.string().meta({ title: t.own.name }),
  acct: z.string().meta({ title: t.own.acct, ...itemprop.identifier }),
  url: z.url().meta({ title: t.own.page, ...itemprop.url }),
  live: mogomogoing(t),
})

/** @param {Texts} t モゴモゴ中の人。呼び名は、名前。自分が聞いているかは、持たない（サーバーの一覧にも無い。聞いていることは、だれにも知らされない） */
export const broadcaster = (t) => entity('broadcaster', fields(person(t)).meta({ title: t.own.user }), { name: (found) => found.name })

/** @param {Texts} t モゴモゴ中の人の、別の形。自分が、その人を聞いているか（見ている側の事実。手元で分かる） */
export const ears = (t) => entity(broadcaster(t), fields({ id: id(t.own.userId), listening: z.boolean().meta({ title: t.statusPrickingEarsTitle }) }))

/**
 * @param {Texts} t 聞き耳の再生の様子（止められているか）。聞いている相手の一覧の項目にも、同じ名前で持つ（一覧を読んだだけで、コアが、下の形の覚えに入れる）。
 *   文字の項目なので、面の行には出ない（口が言う）
 */
const playbackWord = (t) => z.enum(['playing', 'blocked']).meta({ title: t.tapToPlay })

/** @param {Texts} t 聞いている相手の、別の形（聞いていなければ null）。「タップして再生」の条件に使う */
export const playback = (t) => entity(broadcaster(t), fields({ id: id(t.own.userId), playback: playbackWord(t).nullable() }))

/**
 * @param {Texts} t モゴモゴ中の人の一覧。項目は、利用者の項目と、聞いているか（一覧を読んだだけで、コアが、その形の覚えに入れる）と、繋いでいる途中か。
 *   繋いでいる途中は、Misskey では、行の口を、待ちにする（元の MkMogomogoUserRow.vue の :wait="connecting"。Misskey の語彙の wait）
 */
export const broadcasterList = (t) => z.array(entity(broadcaster(t), fields({
  ...person(t),
  listening: z.boolean().meta({ title: t.statusPrickingEarsTitle }),
  connecting: z.boolean().meta({ title: t.connecting, ...misskey.wait(true) }),
}).meta({ title: t.own.user })))

/**
 * @param {Texts} t 自分が聞いている相手の一覧。項目は、利用者の項目と、繋いでいる途中か・つながりの乱れ・その人を聞いている人数（繋いでいる途中と、乱れているあいだは null）・音量（0〜1）。
 *   聞いているかは、持たない（この一覧に居ることが、聞いていること。聞くのをやめる操作の条件は、コアが、要るときに、別の形 = ears を読んで確かめる）。
 *   繋いでいる途中は、Misskey では、面の行の、やめる口を、待ちにする（元の MkMogomogoPlayer.vue の :disabled="ears.status === 'connecting'"。Misskey の語彙の wait）
 */
export const listeningList = (t) => z.array(entity(broadcaster(t), fields({
  ...person(t),
  connecting: z.boolean().meta({ title: t.connecting, ...misskey.wait(true) }),
  ...trouble(t, t.reconnectingConnection),
  listeners: listenerCount(t),
  // 動かせる音量が無い間（再生が止められている・ブラウザーが変えさせない）は null = つまみを出さない
  volume: z.number().min(0).max(1).meta({ title: t.own.volume }).nullable(),
  playback: playbackWord(t),
}).meta({ title: t.own.user })))

/**
 * @param {Texts} t 本家の画面が指した利用者（本家の形のまま。ミュートしているかは、詳しい形だけが持つ）。調べる操作の入力
 */
export const pointedUser = (t) => z.object({
  id: z.string(),
  username: z.string(),
  name: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  isMuted: z.boolean().optional(),
}).meta({ title: t.own.user })

/** @param {Texts} t 入力の機器が使えなくなった時の問い 1 回分（問うていなければ null）。呼び名が窓の題、本文が窓の文 */
export const inputLost = (t) => entity('inputLost', fields({
  id: id(t.own.noticeId),
  body: z.string().meta({ title: t.own.noticeBody, ...itemprop.content }),
}).meta({ title: t.inputEndedTitle }), { name: () => t.inputEndedTitle }).nullable()

/** @param {Texts} t 音量の入力。0〜1、0.01 きざみ。いまの値は、指した相手の、音量の項目 */
export const volumeInput = (t) => z.number().min(0).max(1).multipleOf(0.01).meta({ title: t.own.volume, ...current('volume') })

/** モゴモゴ出来るか・聞けるか（別々の真偽）。だれにも見せない状態の形（操作の実行条件に使う） */
export const availability = z.object({ speak: z.boolean(), listen: z.boolean() })

/** 聞き耳を立てている相手が居るか。だれにも見せない状態の形（操作の実行条件に使う） */
export const hearing = z.boolean()

/** モデレーターか管理者か。だれにも見せない状態の形（操作の実行条件に使う） */
export const moderation = z.boolean()

/** 入力の設定。だれにも見せない状態の形（入力のスキーマを決めるのに使う） */
export const inputSettings = z.object({
  devices: z.array(z.object({ id: z.string(), label: z.string() })),
  deviceId: z.string().nullable(),
  channelMode: z.enum(['left', 'right', 'mono', 'stereo']),
  monoInput: z.boolean(),
  locked: z.boolean(),
})

/**
 * @param {Texts} t
 * @param {Inputs} current いまの入力の設定
 * @returns 入力の機器の選択肢。実行時に決まる（機器の並びから作る）。既定の値は、いま選んでいる機器。名前の取れない機器は、「入力デバイス 番号」
 */
export function deviceChoice(t, current) {
  /** @type {Record<string, string>} 値 → 表示名。先頭は、既定の機器 */
  const labels = Object.fromEntries([
    [DEFAULT_DEVICE, t.defaultDevice],
    ...current.devices.map((device, index) => [device.id, device.label === '' ? `${t.inputDevice} ${index + 1}` : device.label]),
  ])
  // 機器の数と名前の長さは実行時に決まるので、いつも折りたたむ。開いた時に、マイクの許可を求めて一覧を取り直す。
  // `?.` は、古いライブラリでも起動できるように（利用者の絵の印と同じ）
  return choice(t.inputDevice, labels).meta({ ...misskey.folded?.(true), ...misskey.onOpen?.('loadInputDevices') }).default(current.deviceId ?? DEFAULT_DEVICE)
}

/**
 * @param {Texts} t
 * @param {Inputs} current いまの入力の設定
 * @returns 送るチャンネルの選択肢。既定の値は、いまの設定。機器がモノラルのあいだは、選択肢は「モノラル」1 つだけ（どれを選んでも、同じ音が送られる。元の pages/mogomogo.vue の isMonoInput）。
 *   選んでいたモード（current.channelMode）は、インフラ層が、覚えたまま: ステレオの機器に戻ると、元の選択肢と、元の値に戻る
 */
export const channelChoice = (t, current) => (current.monoInput
  ? choice(t.channelMode, { mono: t.channelModeMonoInput }).default('mono')
  : choice(t.channelMode, { left: t.channelModeLeft, right: t.channelModeRight, mono: t.channelModeMono, stereo: t.channelModeStereo }).default(current.channelMode))

/**
 * @param {Texts} t リマインドの設定（利用者ごと）。設定 1 組が、1 つだけの「もの」。間隔は、値を埋める文言（「15分ごと」）と、単位を持つ
 */
export const reminderSettings = (t) => entity('reminderSettings', fields({
  id: id(t.own.settingsId),
  enabled: z.boolean().meta({ title: t.own.on }),
  intervalMinutes: z.int().meta({ title: t.reminderInterval, ...valueText(t.reminderEvery), ...unitText(t.$minute) }),
}).meta({ title: t.reminder }))

/** @param {Texts} t 常時表示の通知の設定（利用者ごと）。notPermitted は、この端末の事実（通知が許可されていない） */
export const statusNotificationSettings = (t) => entity('statusNotificationSettings', fields({
  id: id(t.own.settingsId),
  enabled: z.boolean().meta({ title: t.own.on }),
  notPermitted: z.boolean().meta({ title: t.statusNotificationNotPermitted, ...tone.warning }),
}).meta({ title: t.statusNotification }))

/** @param {Texts} t 配信中のお知らせ 1 回分（鳴るたびに、新しいもの。配信中でなければ null）。呼び名が、知らせの題 */
export const reminderNotice = (t) => entity('reminderNotice', fields({
  id: id(t.own.noticeId),
  body: z.string().meta({ title: t.own.noticeBody, ...itemprop.content }),
  avatarUrl: picture(t.own.avatar),
  url: z.url().meta({ title: t.own.page, ...itemprop.url }),
}).meta({ title: t.own.notice }), { name: () => t.reminderTitle }).nullable()

/** @param {Texts} t 終わりの知らせ 1 回分（自分で止めたのでは、ないのに、終わった。無ければ null）。呼び名は持たない（本文の 1 文が、知らせの全部）。summary は、読み上げる文が本文と違う時だけ */
export const endedNotice = (t) => entity('endedNotice', fields({
  id: id(t.own.noticeId),
  body: z.string().meta({ title: t.own.noticeBody, ...itemprop.content }),
  summary: z.string().meta({ title: t.own.noticeSpoken, ...itemprop.summary }).nullable(),
}).meta({ title: t.own.endedNotice })).nullable()

/**
 * @param {Texts} t 続いていること（配信中か聞き耳中で、設定が入のあいだだけ在る）。常時表示の通知の中身。呼び名（通知の題）は、配信中なら「モゴモゴ中」、聞き耳だけなら「聞き耳を立てています」
 */
export const statusNotice = (t) => entity('statusNotice', fields({
  id: id(t.own.noticeId),
  heading: z.string().meta({ title: t.own.noticeTitle }),
  body: z.string().meta({ title: t.own.noticeBody, ...itemprop.content }),
  avatarUrl: picture(t.own.avatar),
  url: z.url().meta({ title: t.own.page, ...itemprop.url }),
}).meta({ title: t.statusNotification }), { name: (found) => found.heading }).nullable()

/** @param {Texts} t リマインドの入・切。いまの値は、指した設定の enabled */
export const reminderSwitch = (t) => z.boolean().meta({ title: t.$enable, ...current('enabled') })

/** @param {Texts} t 常時表示の通知の入・切 */
export const statusNotificationSwitch = (t) => z.boolean().meta({ title: t.$enable, description: t.statusNotificationDescription, ...current('enabled') })

/** @param {Texts} t リマインドの間隔の入力。整数でない・範囲の外は、どれも、元の同じ文で断る */
export const reminderIntervalInput = (t) => {
  const { min, max } = REMINDER_INTERVAL_MINUTES
  const error = t.reminderIntervalOutOfRange.replace('{min}', String(min)).replace('{max}', String(max))
  return z.int({ error }).min(min, { error }).max(max, { error }).meta({ title: t.reminderInterval, ...current('intervalMinutes'), ...unitText(t.$minute) })
}
