/**
 * モゴモゴのポート（port.js）が投げる失敗。わけ（reason）を持つ例外。文言は、持たない（宣言が、わけから、いまの言語の文言を選ぶ）。
 * わけの集まりは、元（honisskey の feature/mogomogo の packages/frontend/src/utility/mogomogo/api.ts の errorText）が、文言を引き分けている種類
 */

/**
 * notInThisVersion は、元に無い。通信の部品がこの版で出来ない操作（話す・聞くなど、音が要るもの）の答え
 * busy も、元に無い。サーバーが混んでいて、何もせずに断った（どの操作も、もう 1 度送ってよい）
 * @typedef {'disabled' | 'notMogomogoing' | 'notInThisVersion' | 'unavailable' | 'replaced' | 'notAllowed' | 'listenNotAllowed' | 'rateLimited' | 'busy' | 'internal' | 'network'
 *   | 'micNotAllowed' | 'micNotFound' | 'micNotReadable' | 'micNotSupported' | 'micUnknown' | 'audioProcessingFailed'
 *   | 'connectionTimedOut' | 'connectionFailed' | 'trackNotReceived' | 'negotiationFailed'} FailureReason
 */

/** @type {WeakMap<object, FailureReason>} failed(…) が作った例外から、わけへ */
const reasons = new WeakMap()

/** @type {WeakMap<object, string>} failed(…) が作った例外から、わけに添える言葉へ */
const details = new WeakMap()

/** @param {FailureReason} reason @param {string | null} [detail] 文言に添える言葉（マイクの原因の分からない失敗の、ブラウザーのエラー名） @returns {Error} 投げる値 */
export function failed(reason, detail = null) {
  const thrown = new Error(reason)
  reasons.set(thrown, reason)
  if (detail !== null) details.set(thrown, detail)
  return thrown
}

/** @param {unknown} error ポートが投げた値 @returns {FailureReason | null} failed(…) で作った例外でなければ null */
export const reasonOf = (error) => (typeof error === 'object' && error !== null ? reasons.get(error) ?? null : null)

/** @param {unknown} error ポートが投げた値 @returns {string | null} 文言に添える言葉。無ければ null */
export const detailOf = (error) => (typeof error === 'object' && error !== null ? details.get(error) ?? null : null)
