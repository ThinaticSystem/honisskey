/**
 * 通信と通話の失敗を、ポートの失敗（failure.js のわけ）にする。引き分けは、元の utility/mogomogo/api.ts の errorText と同じ順（API の誤り → マイク → 通話 → 届かない）。
 * 通話のライブラリの失敗は、cause をたどって見分ける（API の誤りは、TransportError に包まれて届く）。AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 *
 * 画面には、わけだけを出す。調べるための詳しいことは、ここで、元の utility/mogomogo/logger.ts と同じ文で、開発者ツールに出す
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
  // 元に無い。ホストがプラグインを動かせないほど混んでいる（ホストの口が、送り直した後の断り）
  PLUGIN_BUSY: 'busy',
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

/** @param {unknown} error @returns {FailureReason} code の無いものは、届かなかった */
function reasonFor(error) {
  const code = apiCodeOf(error)
  if (code !== null) return Object.hasOwn(API, code) ? API[code] : 'internal'
  const media = find(error, (found) => found.code === 'MEDIA_INPUT_ERROR')
  if (media !== null) return Object.hasOwn(MEDIA, media.reason) ? MEDIA[media.reason] : 'micUnknown'
  const webRtc = find(error, (found) => found.code === 'WEB_RTC_ERROR')
  if (webRtc !== null) return Object.hasOwn(WEB_RTC, webRtc.reason) ? WEB_RTC[webRtc.reason] : 'negotiationFailed'
  // 通信の部品の例外（fetch の失敗は code が無い。ライブラリは TransportError に包む）
  const coded = find(error, (found) => typeof found.code === 'string')
  return coded === null || coded.code === 'TRANSPORT_ERROR' ? 'network' : 'internal'
}

/** @param {unknown} error 通信の部品か、通話のライブラリが投げた値 @returns {Error} ポートの失敗。元の値は cause に持つ */
export function failureOf(error) {
  if (reasonOf(error) !== null) return /** @type {Error} */ (error)
  const reason = reasonFor(error)
  return Object.assign(failed(reason, reason === 'micUnknown' ? mediaCauseName(error) : null), { cause: error })
}

/** 元の api.ts の errorText は、原因の分からないマイクの失敗に、ブラウザーのエラー名（DOMException の name）も添える @param {unknown} error @returns {string | null} */
function mediaCauseName(error) {
  const cause = find(error, (found) => found.code === 'MEDIA_INPUT_ERROR')?.cause
  return cause instanceof Error && cause.name !== '' ? cause.name : null
}

/** 文に混ざる秘密の値。前の部分（1 つ目の括弧）を残して、値だけを伏せる: SDP の ICE の合言葉と鍵・Bearer・URL の i=・名前と値の組 */
const SECRETS = Object.freeze([
  /(ice-(?:ufrag|pwd):)[^\s"'\\]+/gi,
  /(a=crypto:)[^\r\n"\\]+/gi,
  /(Bearer\s+)[^\s"',;]+/gi,
  /([?&]i=)[^&\s"']+/g,
  /("i"\s*:\s*")[^"]*/g,
  /((?:token|credential|password|secret|api_?key)["']?\s*[:=]\s*["']?)(?!Bearer)[^\s"',;&}\]]+/gi,
])

/** @param {string} text */
const redact = (text) => SECRETS.reduce((shown, secret) => shown.replace(secret, '$1***'), text)

/** ログに写す、失敗の名札（文字のものだけ）。ほかの項目（API の info・要求の中身など）は、写さない */
const LABELS = Object.freeze(['code', 'reason', 'operation', 'kind', 'id'])

/**
 * ログに出してよい写し。元の値は、書き換えない。
 * @param {unknown} error
 * @param {number} [depth]
 * @returns {unknown}
 */
function printable(error, depth = 0) {
  if (typeof error === 'string') return redact(error)
  if (typeof error !== 'object' || error === null) return error
  const found = /** @type {Record<string, unknown>} */ (error)
  const labels = Object.fromEntries(LABELS.flatMap((name) => (typeof found[name] === 'string' ? [[name, redact(found[name])]] : [])))
  const message = typeof found.message === 'string' ? redact(found.message) : ''
  // API の誤りは、Error ではなく { code, id, message } で届く
  if (!(error instanceof Error)) return { ...labels, message }
  const copy = Object.assign(new Error(message, found.cause === undefined || depth >= 8 ? undefined : { cause: printable(found.cause, depth + 1) }), labels)
  copy.name = error.name
  if (error.stack !== undefined) copy.stack = redact(error.stack)
  return copy
}

const PREFIX = '[mogomogo]'

/** 失敗を記録する。何をしていて失敗したかを添える @param {string} action @param {unknown} error */
export function logError(action, error) {
  console.error(`${PREFIX} Failed to ${action}`, printable(error))
}

/** 失敗したが続けられるもの（キープアライブが一度失敗したなど） @param {string} message @param {unknown} [error] */
export function logWarning(message, error) {
  if (error === undefined) console.warn(`${PREFIX} ${message}`)
  else console.warn(`${PREFIX} ${message}`, printable(error))
}
