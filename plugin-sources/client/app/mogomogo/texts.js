/**
 * モゴモゴの文言。日本語と英語。
 * 元（honisskey の feature/mogomogo）の locales から取り込んだもの（texts.imported.js。道具は tools/mogomogo/import-texts.mjs）に、この書き直しで要った分（own）を足す。
 * 元に無い語は、own の下にだけ置く（元の文言と混ぜない。元が同じ意味の語を持ったら、ここから消して、元のものを使う）。
 * 足した語は、項目・状態・操作の表示名（元は、絵や並びで伝えていて、文字を持たないもの。音量は、元の文言が「{name}の音量」だけで、相手の名前の無い語を持たない）と、
 * プラグインとしての説明（about。ホストの、プラグインの管理の画面に出る。元は、本体の機能で、説明を持たない）
 */
import { IMPORTED } from './texts.imported.js'

/**
 * @typedef {'ja' | 'en'} Language
 * @typedef {typeof IMPORTED['ja'] & { own: typeof OWN['ja'] }} Texts
 */

const OWN = Object.freeze({
  ja: { broadcastId: '利用者ID', avatar: 'アイコン', listed: 'どこかでモゴモゴ中', listeners: '聞き耳を立てている人数', userId: '利用者ID', name: '名前', acct: '利用者名', user: '利用者', page: 'ページ', listeningTo: '聞き耳を立てている相手', volume: '音量', setVolume: '音量を変える', settingsId: '設定ID', on: '有効', setReminder: 'リマインドを切り替える', setReminderInterval: 'お知らせの間隔を変える', setStatusNotification: 'モゴモゴ中/聞き耳中の通知を切り替える', about: 'ユーザーに1対多の音声配信機能を提供する', notInThisVersion: 'この版では、まだ使えません', notice: 'お知らせ', noticeId: 'お知らせID', noticeBody: '本文', noticeTitle: '見出し', noticeSpoken: '読み上げる文', endedNotice: '終わりの知らせ', lookUp: 'モゴモゴ中か調べる', busy: '混み合っています。少し待ってから、もう一度お試しください' },
  en: { broadcastId: 'User ID', avatar: 'Avatar', listed: 'Mogomogo-ing somewhere', listeners: 'Listeners', userId: 'User ID', name: 'Name', acct: 'Username', user: 'User', page: 'Page', listeningTo: 'Eavesdropping on', volume: 'Volume', setVolume: 'Change volume', settingsId: 'Settings ID', on: 'On', setReminder: 'Turn the reminder on or off', setReminderInterval: 'Change how often to remind', setStatusNotification: 'Turn the status notification on or off', about: 'Provides users with one-to-many voice broadcasting', notInThisVersion: 'Not available in this version yet', notice: 'Notice', noticeId: 'Notice ID', noticeBody: 'Text', noticeTitle: 'Heading', noticeSpoken: 'Spoken text', endedNotice: 'Ended', lookUp: 'Check whether mogomogo-ing', busy: 'The server is busy. Please wait a moment and try again.' },
})

/** @type {Readonly<Record<Language, Texts>>} */
export const TEXTS = Object.freeze({
  ja: Object.freeze({ ...IMPORTED.ja, own: OWN.ja }),
  en: Object.freeze({ ...IMPORTED.en, own: OWN.en }),
})
