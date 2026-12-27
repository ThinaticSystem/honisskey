/**
 * 通知の設定（利用者ごと。サーバーの pluginSettings.mogomogo）。元は utility/mogomogo/notification-settings.ts（保存の先は、元の i/update の mogomogoNotificationSettings から、
 * プラグインの利用者の設定 i/plugin-settings/update に変わる。丸ごと置き換える）。読みは、ホストの account の settings（本家の $i。要求は無い）と、watchAccount。
 * AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 */
import { REMINDER_INTERVAL_MINUTES } from '../port.js'
import { failureOf } from './errors.js'

/**
 * @typedef {import('../port.js').NotificationSettings} NotificationSettings
 * @typedef {import('../port.js').Settings} Settings
 * @typedef {import('./transport.js').Reaching} Transport
 */

/** @param {unknown} minutes @returns {minutes is number} */
const isInterval = (minutes) => typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= REMINDER_INTERVAL_MINUTES.min && minutes <= REMINDER_INTERVAL_MINUTES.max

/** @param {unknown} saved @returns {NotificationSettings} 欠けた値・形の違う値は、既定にする（黙って無効にしない） */
function settingsOf(saved) {
  const known = /** @type {Partial<Record<keyof NotificationSettings, unknown>>} */ (Object(saved))
  const flag = (/** @type {unknown} */ value) => (typeof value === 'boolean' ? value : true)
  return {
    reminder: flag(known.reminder),
    reminderIntervalMinutes: isInterval(known.reminderIntervalMinutes) ? known.reminderIntervalMinutes : REMINDER_INTERVAL_MINUTES.initial,
    statusNotification: flag(known.statusNotification),
  }
}

/**
 * @param {object} options
 * @param {Transport} options.transport
 * @param {unknown} options.saved 起こした時の値
 * @param {() => void} options.changed 値が変わった
 */
export function createSettings({ transport, saved, changed }) {
  let current = settingsOf(saved)
  /** @type {Set<(next: Settings) => void>} */
  const watchers = new Set()

  /** @returns {Settings} */
  const shape = () => {
    const device = transport.notificationFacts()
    return {
      reminder: { id: 'reminder', enabled: current.reminder, intervalMinutes: current.reminderIntervalMinutes },
      statusNotification: device.supported ? { id: 'statusNotification', enabled: current.statusNotification, notPermitted: device.limited } : null,
    }
  }
  /** @param {unknown} next 保存された値 */
  const receive = (next) => {
    const settled = settingsOf(next)
    if (JSON.stringify(settled) === JSON.stringify(current)) return
    current = settled
    changed()
    for (const watcher of [...watchers]) watcher(shape())
  }

  return Object.freeze({
    receive,
    statusEnabled: () => current.statusNotification,
    /** @returns {number | undefined} お知らせの間隔（ミリ秒）。切ってあれば undefined */
    reminderIntervalInMs: () => (current.reminder ? current.reminderIntervalMinutes * 60_000 : undefined),
    reminder: () => shape().reminder,
    statusNotification: () => shape().statusNotification,
    /** @param {Partial<NotificationSettings>} changes */
    update: async (changes) => {
      if (changes.reminderIntervalMinutes !== undefined && !isInterval(changes.reminderIntervalMinutes)) return
      const next = { ...current, ...changes }
      try {
        await transport.api('i/plugin-settings/update', { name: 'mogomogo', value: next })
      } catch (error) {
        throw failureOf(error)
      }
      receive(next)
    },
    /** @param {(next: Settings) => void} watcher @returns {() => void} */
    watch: (watcher) => {
      watchers.add(watcher)
      return () => { watchers.delete(watcher) }
    },
  })
}
