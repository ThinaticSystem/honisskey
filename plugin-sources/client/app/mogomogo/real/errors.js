/**
 * 通信と通話の失敗を、ポートの失敗（failure.js のわけ）にする。引き分けは、元の utility/mogomogo/api.ts の errorText と同じ順（API の誤り → マイク → 通話 → 届かない）。
 * 通話のライブラリの失敗は、cause をたどって見分ける（API の誤りは、TransportError に包まれて届く）。AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 */
import { failed, reasonOf } from '../failure.js'

/** @typedef {import('../failure.js').FailureReason} FailureReason */

/** 元の api.ts の API_ERRORS と同じ引き分け。ほかの API の誤りは internal（ポートに「問題が発生しました」に当たるわけが無い）
 * @type {Readonly<Record<string, FailureReason>>} */
const API = Object.freeze({
  NOT_MOGOMOGOING: 'notMogomogoing',
  MOGOMOGO_UNAVAILABLE: 'unavailable',
  MOGOMOGO_REPLACED: 'replaced',
  MOGOMOGO_DISABLED: 'disabled',
  MOGOMOGO_NOT_ALLOWED: 'notAllowed',
  MOGOMOGO_LISTEN_NOT_ALLOWED: 'listenNotAllowed',
  RATE_LIMIT_EXCEEDED: 'rateLimited',
  INTERNAL_ERROR: 'internal',
})
/** @type {Readonly<Record<string, FailureReason>>} */
const MEDIA = Object.freeze({
  notAllowed: 'micNotAllowed', notFound: 'micNotFound', notReadable: 'micNotReadable', notSupported: 'micNotSupported', processingFailed: 'audioProcessingFailed', unknown: 'micUnknown',
})
/** @type {Readonly<Record<string, FailureReason>>} */
const WEB_RTC = Object.freeze({
  connectionTimedOut: 'connectionTimedOut', connectionFailed: 'connectionFailed', connectionClosed: 'connectionFailed',
  trackNotReceived: 'trackNotReceived', tracksNotOffered: 'negotiationFailed', negotiationFailed: 'negotiationFailed',
})

/** @param {unknown} error @param {(found: any) => boolean} test @returns {any} cause をたどって、条件に合うもの（無ければ null） */
function find(error, test) {
  for (let current = /** @type {any} */ (error), depth = 0; current != null && depth < 8; depth += 1) {
    if (test(current)) return current
    current = current instanceof Error ? current.cause : null
  }
  return null
}

/** @param {unknown} error @returns {string | null} API の誤り（{ code, id, message }。Error ではない）の code */
export const apiCodeOf = (error) => find(error, (found) => typeof found === 'object' && !(found instanceof Error) && typeof found.code === 'string')?.code ?? null

/** @param {unknown} error 通信の部品か、通話のライブラリが投げた値 @returns {Error} ポートの失敗。code の無いものは、届かなかった */
export function failureOf(error) {
  if (reasonOf(error) !== null) return /** @type {Error} */ (error)
  const code = apiCodeOf(error)
  if (code !== null) return failed(Object.hasOwn(API, code) ? API[code] : 'internal')
  const media = find(error, (found) => found.code === 'MEDIA_INPUT_ERROR')
  if (media !== null) return failed(Object.hasOwn(MEDIA, media.reason) ? MEDIA[media.reason] : 'micUnknown')
  const webRtc = find(error, (found) => found.code === 'WEB_RTC_ERROR')
  if (webRtc !== null) return failed(Object.hasOwn(WEB_RTC, webRtc.reason) ? WEB_RTC[webRtc.reason] : 'negotiationFailed')
  // 通信の部品の例外（fetch の失敗は code が無い。ライブラリは TransportError に包む）
  const coded = find(error, (found) => typeof found.code === 'string')
  return failed(coded === null || coded.code === 'TRANSPORT_ERROR' ? 'network' : 'internal')
}
