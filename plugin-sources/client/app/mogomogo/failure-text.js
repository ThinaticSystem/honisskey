/**
 * 失敗のわけ（failure.js）から、断りの種類と、利用者に見せる文へ
 */
import { refusalKind } from 'msie'

/**
 * @typedef {import('./failure.js').FailureReason} FailureReason
 * @typedef {import('./texts.js').Texts} Texts
 * @typedef {typeof refusalKind[keyof typeof refusalKind]} Kind
 */

/**
 * 失敗のわけから、断りの種類と、文言と、サーバーの断りの名前へ。種類が null のわけ（届かない・サーバーの中の誤り）は、断りではなく、ふつうの失敗にする。
 * 文言は、わけの種類で引き分ける。マイクの原因の分からない失敗は、ブラウザーのエラー名も添える
 * @type {Readonly<Record<FailureReason, readonly [Kind | null, (t: Texts) => string, string | null]>>}
 */
export const FAILURES = Object.freeze({
  disabled: [refusalKind.unavailable, (t) => t.disabled, 'MOGOMOGO_DISABLED'],
  notMogomogoing: [refusalKind.unavailable, (t) => t._errors.notMogomogoing, 'NOT_MOGOMOGOING'],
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
export const BUSY_RETRY_AFTER_IN_SEC = 2

/**
 * @param {Texts} t
 * @param {FailureReason} reason
 * @param {string | null} detail 添える言葉。無ければ null
 * @returns {string} 失敗の文。添える言葉は、次の行に
 */
export function failureText(t, reason, detail) {
  const text = FAILURES[reason][1](t)
  return detail === null ? text : `${text}\n${detail}`
}
