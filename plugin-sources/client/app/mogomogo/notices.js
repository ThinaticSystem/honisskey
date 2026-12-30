/**
 * 宣言のうち、通知の設定（reminder・statusNotification）と、知らせの中身（お知らせ・終わりの知らせ・常時表示の通知）。
 * app.js が、組み立てる途中で呼ぶ（状態と操作は、組み立てている宣言に、書いた順に入る）。見せ方（present）は、app.js
 */
import { z } from 'zod'
import { operation, state } from 'msie'
import { fields, ref } from 'msie/schema/zod.js'
import { failureText } from './failure-text.js'
import {
  endedNotice as endedNoticeOf,
  reminderIntervalInput,
  reminderNotice as reminderNoticeOf,
  reminderSettings,
  reminderSwitch,
  statusNotice as statusNoticeOf,
  statusNotificationSettings,
  statusNotificationSwitch,
} from './schema.zod.js'

/**
 * @typedef {import('./port.js').Ended} Ended
 * @typedef {import('./texts.js').Texts} Texts
 * @typedef {import('msie/core/app.js').Derived<boolean>} Condition
 */

/**
 * 終わったわけから、知らせの文へ。配信と聞き耳で、引き分けが違う。聞き耳では、相手がモデレーターに止められたのも、相手がやめたのと同じ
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

/**
 * @param {object} context 宣言の、ほかの所と共に使う物
 * @param {import('./port.js').MogomogoSession} context.session
 * @param {Condition} context.signedIn ログインしていること
 * @param {<TValue>(pick: (t: Texts) => TValue) => import('msie/core/app.js').Derived<TValue>} context.localized いまの言語の文言から決まる値
 * @param {() => Texts} context.texts いまの言語の文言
 * @param {<TValue>(work: () => Promise<TValue>) => Promise<TValue>} context.guarded ポートの失敗を、コアの断り（か、ふつうの失敗）にして投げ直す
 */
export function declareNotices({ session, signedIn, localized, texts, guarded }) {
  // 通知の設定（利用者ごと。折りたたみ 2 つ）。設定 1 組を、1 つだけの「もの」の状態にする。ロールの決まりには依らない（有効かだけを見る）
  const reminder = state('reminder', localized(reminderSettings), {
    when: signedIn,
    read: () => guarded(() => session.reminderSettings()),
    watch: (_input, tell) => session.watchSettings((next) => { tell({ value: next.reminder }) }),
  })

  // 値が無いのは、この端末が、通知のボタンに対応しないとき（節ごと出さない）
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
    input: localized((t) =>
      fields({ settings: ref(reminderSettings(t), t.reminder, z.object({ enabled: z.literal(true) })), minutes: reminderIntervalInput(t) }),
    ),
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

  // 配信中のお知らせの、題と本文。時計は、インフラ層
  const reminderNotice = state('reminderNotice', localized(reminderNoticeOf), {
    when: signedIn,
    read: async () => noticed(),
    watch: (_input, tell) => session.subscribe(() => { tell({ value: noticed() }) }),
  })

  /**
   * @returns {{ id: string, body: string, summary: string | null } | null} いちばん新しい終わりの知らせ（まだ無ければ、無い）。
   *   summary は、読み上げる文が本文と違う時の、その文。自分の配信が自分で止めたのではないのに終わった時は、「やめました」を読む
   *   （モデレーターに止められた時だけは、止められたことの文を読む）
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

  /** @returns {{ id: string, heading: string, body: string, avatarUrl: string | null, url: string } | null} 続いていること。無ければ null */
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

  return { reminder, statusNotification, setReminder, setReminderInterval, setStatusNotification, reminderNotice, endedNotice, statusNotice }
}
