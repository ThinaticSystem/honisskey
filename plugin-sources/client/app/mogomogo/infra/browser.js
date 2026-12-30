/**
 * ブラウザーの外への口（閉じる時の送信、端末ごとの保存、ページの離脱・機器の抜き差し、通知の事実、読み上げの依頼）。通話のマイクと接続は、通話のライブラリ。
 * API と知らせは、ここに無い: ホストの口（api・stream。本家の misskeyApi と、本体の WebSocket 1 本）を、session.js がそのまま使う。
 */
import { logError } from './errors.js'

/**
 * @typedef {object} Io 差し替えられる実行環境。省くと globalThis のもの
 * @property {any} [scope] ブラウザーの全体（window・navigator・localStorage・Notification の持ち主）
 * @typedef {object} BrowserEdges
 * @property {(endpoint: string, params: Record<string, unknown>) => void} beacon ページが閉じる時の送信。答えは読まない
 * @property {{ get: (key: string) => any, set: (key: string, value: unknown) => void }} device 端末ごとの保存（アカウントをまたぐ）
 * @property {(run: () => void) => () => void} onLeave ページが閉じる・離れる時に呼ぶ
 * @property {(run: () => void) => () => void} onDeviceChange 入力の機器が抜き差しされたら呼ぶ
 * @property {() => { supported: boolean, limited: boolean }} notificationFacts この端末の、通知の事実
 * @property {(text: string) => void} announce 画面のライブラリの読み上げの区画へ、文を頼む（出来事 honiplug:announce。受けるのは kit/misskey/announce.js）
 * @typedef {BrowserEdges & { api: (endpoint: string, params?: Record<string, unknown>) => Promise<any> }} Reaching ホストの api を足したもの（配信・聞き耳・設定が使う）
 */

/** 端末ごとの保存の鍵の頭（プラグインの名前） */
const DEVICE_KEY = 'mogomogo:'

/**
 * @param {{ origin: string, token: string | null } & Io} options origin は末尾に / を付けない。token が null なら、名乗らない
 * @returns {BrowserEdges}
 */
export function createBrowserEdges({ origin, token, scope = globalThis }) {
  /**
   * @param {any} target
   * @param {string} type
   * @param {() => void} run
   * @returns {() => void}
   */
  const listen = (target, type, run) => {
    target?.addEventListener?.(type, run)
    return () => { target?.removeEventListener?.(type, run) }
  }

  return Object.freeze({
    announce: (/** @type {string} */ text) => { scope.document?.dispatchEvent(new CustomEvent('honiplug:announce', { detail: text })) },
    beacon: (/** @type {string} */ endpoint, /** @type {Record<string, unknown>} */ params) => {
      const body = JSON.stringify(token === null ? params : { ...params, i: token })
      scope.navigator?.sendBeacon?.(`${origin}/api/${endpoint}`, new Blob([body], { type: 'application/json' }))
    },
    device: Object.freeze({
      // 保存が使えない端末（私的な閲覧など）では、覚えないだけ
      get: (/** @type {string} */ key) => {
        try {
          return JSON.parse(scope.localStorage?.getItem(`${DEVICE_KEY}${key}`) ?? 'null')
        } catch {
          return null
        }
      },
      set: (/** @type {string} */ key, /** @type {unknown} */ value) => {
        try {
          scope.localStorage?.setItem(`${DEVICE_KEY}${key}`, JSON.stringify(value))
        } catch (error) {
          logError('save to the device', error)
        }
      },
    }),
    onLeave: (/** @type {() => void} */ run) => listen(scope, 'pagehide', run),
    onDeviceChange: (/** @type {() => void} */ run) => listen(scope.navigator?.mediaDevices, 'devicechange', run),
    notificationFacts: () => {
      const notification = scope.Notification
      let worker = null

      try {
        worker = scope.navigator?.serviceWorker ?? null
      } catch {
        // サンドボックスの枠では、読むだけで例外になる
      }

      return {
        supported: notification !== undefined && worker !== null && 'actions' in notification.prototype && (notification.maxActions ?? 0) > 0,
        limited: notification === undefined || notification.permission !== 'granted',
      }
    },
  })
}
