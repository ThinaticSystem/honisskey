/**
 * Misskey プラグインのアダプター。設定（MisskeyPluginSettings）に書いた差し込み口へ、定義を出す。呼び出し元の種類は person。題材を知らない。
 * 差し込み口ごとの決まりは adapter/misskey/ の file に、ホストの口の形は misskey.contract.js に書く。組み立てるのは host/misskey.js。
 */
import { avatarMarksOn, registerAvatarMarks } from './misskey/avatar-mark.js'
import { registerNavigation } from './misskey/navigation.js'
import { notificationOnly, registerNotification } from './misskey/notification.js'
import { drawnStatesOf, pageOf } from './misskey/page.js'
import { askingFirst } from './misskey/permission.js'
import { registerPersistent } from './misskey/persistent.js'
import { watcherOf } from './misskey/reading.js'
import { registerSettings } from './misskey/settings.js'
import { ADMIN_USER_SITES, registerUserActions, USER_SITES } from './misskey/user-actions.js'
import { registerTimelineButton, registerWidget } from './misskey/widget.js'

/**
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {object} MisskeyPluginSettings このアダプター宛ての設定。書いていない差し込み口へは、何も出さない
 * @property {import('./misskey/page.js').PageSettings} [page]
 * @property {import('./misskey/navigation.js').NavigationSettings} [navigation] page の設定が要る
 * @property {import('./misskey/persistent.js').PersistentSettings} [persistent]
 * @property {import('./misskey/avatar-mark.js').AvatarMarkSettings} [avatarMark]
 * @property {import('./misskey/user-actions.js').UserActionsSettings} [userActions]
 * @property {import('./misskey/user-actions.js').AdminUserActionsSettings} [adminUserActions]
 * @property {import('./misskey/widget.js').WidgetSettings} [widget]
 * @property {{ state: string }} [timelineButton]
 * @property {readonly string[]} [settings] 利用者ごとの設定の面に描く状態の名前（書いた順）
 * @property {import('./misskey/notification.js').NotificationSettings} [notification]
 * @typedef {{ name: 'misskeyPlugin', available: () => boolean, mount: (definition: Definition, settings?: MisskeyPluginSettings) => void }}
 *   MisskeyPluginAdapter
 */

/**
 * @param {import('./misskey.contract.js').MisskeyHost} host ホストの口
 * @param {import('./misskey/registration.js').Assembly} [assembly] 組み立てる側が渡すもの
 * @returns {MisskeyPluginAdapter}
 *   mount は、設定に書いた状態か操作の名前が、定義に無ければ、投げる
 */
export function misskeyPlugin(host, assembly = {}) {
  /** @returns {import('msie/core/app.js').Caller} いまの利用者。ログインしていなければ、身元なし */
  const person = () => ({ kind: 'person', client: null, identity: host.user()?.id ?? null })
  const addMarks = avatarMarksOn(host, assembly.avatarMark)
  return {
    name: 'misskeyPlugin',
    // ホストの口を受け取っているので、動ける。文書（DOM）が要るのは、ホストが、ページの置く先の要素を渡したときだけ
    available: () => true,
    mount: (definition, settings = {}) => {
      const who = person()
      const views = definition.connect(who).describe()
      /** @type {import('./misskey/registration.js').Registration} */
      const registration = {
        definition,
        views,
        who,
        identify: () => person().identity,
        watch: watcherOf(definition, who),
        surfaced: askingFirst(views, settings.notification?.ask, assembly.notifier),
        host,
        assembly,
      }

      const elsewhere = [
        ...drawnElsewhere(views, settings),
        ...(settings.settings === undefined ? [] : registerSettings(registration, settings.settings)),
      ]

      const page = settings.page === undefined ? null : pageOf(registration, settings.page, elsewhere)
      if (settings.persistent !== undefined) registerPersistent(registration, settings.persistent)
      if (settings.notification !== undefined) registerNotification(registration, settings.notification)
      if (page !== null) host.page(page)
      if (settings.navigation !== undefined) {
        registerNavigation(registration, settings.navigation, page, drawnStatesOf(registration, settings.page?.state, elsewhere))
      }
      if (settings.avatarMark !== undefined) registerAvatarMarks(registration, settings.avatarMark, addMarks)

      /** @type {WeakSet<object>} */
      const looked = new WeakSet()
      if (settings.userActions !== undefined) registerUserActions(registration, settings.userActions, USER_SITES, page, looked)
      if (settings.adminUserActions !== undefined) registerUserActions(registration, settings.adminUserActions, ADMIN_USER_SITES, page, looked)
      const persistentOnly = settings.persistent?.only ?? []
      if (settings.widget !== undefined) registerWidget(registration, settings.widget, page, persistentOnly)
      if (settings.timelineButton !== undefined) registerTimelineButton(registration, settings.timelineButton, persistentOnly)
    },
  }
}

/**
 * @param {readonly import('msie/core/app.js').View[]} views
 * @param {MisskeyPluginSettings} settings
 * @returns {string[]} 定義の全体を描くページには描かないものの名前（設定の面の分は、registerSettings が返す）
 */
function drawnElsewhere(views, { persistent, notification, userActions, adminUserActions }) {
  const seen = [userActions?.seen, adminUserActions?.seen].flatMap((settings) => (settings === undefined ? [] : [settings.operation, settings.state]))
  return [
    ...(persistent?.states ?? []),
    ...(persistent?.only ?? []),
    ...(adminUserActions?.only ?? []),
    ...(notification === undefined ? [] : notificationOnly(views, notification)),
    ...seen,
  ]
}
