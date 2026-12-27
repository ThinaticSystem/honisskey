/**
 * Misskey クライアントの宣言。接続設定、ソーシャルTL、投稿、リアクション、通知。
 * 通信と保存はインフラ層のポートが担い、ここは状態・操作・present だけを書く。
 */
import { z } from 'zod'
import { app, state, target, operation, present, actor, derived, multiline, reread, secret } from '../../core/index.js'
import { entity, fields, id, ref, richText } from '../../schema/zod.js'
import { instanceOrigin } from './origin.js'

/**
 * @typedef {{ host: string, token: string }} Connection host は origin、token はAPIキー
 * @typedef {{ id: string, author: string, text: { text: string, images: Record<string, string> }, reactions: Record<string, number> }} Note
 * @typedef {{ id: string, author: string, type: string }} Notice
 */

/**
 * @typedef {object} MisskeyInfra
 * @property {{ load: () => Connection | null, save: (connection: Connection) => void }} storage
 *   接続設定の保存先。load は保存が無ければ null
 * @property {object} api サーバーとの通信。応答を上の Note / Notice の形へ直して返すのはこのポートの責務。失敗は例外で伝える
 * @property {(connection: Connection) => Promise<Note[]>} api.timeline
 * @property {(connection: Connection) => Promise<Notice[]>} api.notifications 既読にしない
 * @property {(connection: Connection, text: string) => Promise<void>} api.post
 * @property {(connection: Connection, noteId: string, reaction: string) => Promise<void>} api.react
 */

export const misskey = app('misskey', (/** @type {MisskeyInfra} */ { storage, api }) => {
  const note = entity('note', fields({
    id: id('ノートID'),
    author: z.string().meta({ title: '投稿者' }),
    text: richText('本文'),
    reactions: z.record(z.string(), z.int().min(0)).meta({ title: 'リアクション' }),
  }))
  const notice = fields({
    id: id('通知ID'),
    author: z.string().meta({ title: '相手' }),
    type: z.string().meta({ title: '種類' }),
  })
  const host = z.url().meta({ title: 'インスタンスURL' })

  let connection = storage.load()
  /** @type {Note[]} */
  let timelineItems = []
  /** @type {Notice[]} */
  let notificationItems = []

  // 未設定のあいだは値が無い。秘密の値は出力に出ないので、APIキーが設定済みであることは、別の真偽の項目で見せる
  const configuration = state('clientConfiguration', z.nullable(fields({ host, tokenSet: z.boolean().meta({ title: 'APIキー' }) })), {
    read: () => (connection === null ? null : { host: connection.host, tokenSet: true }),
  })
  const timeline = state('timeline', z.array(note), { read: () => timelineItems })
  const notifications = state('notifications', z.array(notice), { read: () => notificationItems })

  const ownPosts = target('ownPosts')
  const reactions = target('reactions')

  // 接続設定が済んでいること。状態に依る実行条件なので derived で書く（接続設定の状態を変える操作が、先に済ませる操作として読まれる）
  const configured = derived([configuration], ([value]) => value !== null)
  /** @returns {Connection} 実行条件（configured）を通った操作の中でだけ呼ぶ */
  const connected = () => {
    if (connection === null) throw new Error('接続設定がありません')
    return connection
  }
  const refreshTimeline = async () => { timelineItems = await api.timeline(connected()) }
  // 変更は済んでいるので、読み直しの失敗をそのまま返すと再実行で二重になる。再実行しないよう伝える
  const refreshAfterChange = async () => {
    try {
      await refreshTimeline()
    } catch {
      throw new Error('操作は完了しましたが再読み込みに失敗しました。再実行せずTLを確認してください')
    }
  }

  const configure = operation('configure', {
    input: fields({ host, token: z.string().min(1).meta({ title: 'APIキー', ...secret }) }),
    changes: [configuration, reread(timeline), reread(notifications)],
    run: (input) => {
      const checked = instanceOrigin(/** @type {string} */ (input.host))
      if (!checked.ok) throw new Error(checked.message)
      const next = { host: checked.origin, token: nonBlank(input.token, 'APIキー') }
      storage.save(next)
      connection = next
      // 前の接続先から読んだ写しを残さない
      timelineItems = []
      notificationItems = []
    },
  })
  const reload = operation('reload', {
    when: configured,
    changes: [reread(timeline)],
    run: refreshTimeline,
  })
  const post = operation('post', {
    input: fields({ text: z.string().meta({ title: '本文', ...multiline }) }),
    when: configured,
    changes: [ownPosts, reread(timeline)],
    run: async ({ text }) => {
      await api.post(connected(), nonBlank(text, '本文'))
      await refreshAfterChange()
    },
  })
  const react = operation('react', {
    input: fields({ note: ref(note, 'ノート'), reaction: z.string().meta({ title: 'リアクション（絵文字または :shortcode:）' }) }),
    when: configured,
    changes: [reactions, reread(timeline)],
    run: async (input) => {
      await api.react(connected(), /** @type {Note} */ (input.note).id, nonBlank(input.reaction, 'リアクション'))
      await refreshAfterChange()
    },
  })
  const readNotifications = operation('readNotifications', {
    when: configured,
    changes: [reread(notifications)],
    run: async () => { notificationItems = await api.notifications(connected()) },
  })

  present(configure, { to: [actor.person], name: '接続設定', purpose: '接続先とAPIキーを保存する' })
  present(configuration, { to: [actor.person], name: '接続先' })
  present(post, { name: '投稿する', purpose: 'ノートを投稿する' })
  // 操作のあとに、その操作が更新する状態を並べる
  present(reload, { name: '再読み込み', purpose: 'ソーシャルTLを読み直す' })
  present(timeline, { name: 'ソーシャルTL' })
  present(react, { name: 'リアクションを付ける' })
  present(readNotifications, { name: '通知を読む', purpose: '通知を既読化せず読む' })
  present(notifications, { name: '通知' })
})

/** アダプター宛ての設定。定義に添えて運び、各アダプターは自分宛てだけを読む */
export const misskeySettings = Object.freeze({
  webmcp: { consequential: ['ownPosts'], untrusted: ['timeline', 'notifications'] },
})

/**
 * @param {unknown} value スキーマの検証を通った、文字列の入力
 * @param {string} label 利用者に見せる項目名
 * @returns {string} 前後の空白を除いた値
 * @throws 空白だけのとき。操作の失敗として利用者へ伝わる
 */
function nonBlank(value, label) {
  const trimmed = String(value).trim()
  if (trimmed === '') throw new Error(`${label}が必要です`)
  return trimmed
}
