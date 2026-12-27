/**
 * Misskey の API に、要求を送る所と、サーバーの断りを、コアの断りの種類に直す所。機能ごとの api.js が、これを使う（機能ごとに写さない）。
 * サーバーの断り（{ error: { message, code, id, kind } } と、HTTP の状態）は、コアの語（refuse）で作った断りにして、投げる。
 * 文言は、サーバーの message のまま。code と id は、出どころとして添える。待つ秒数は、Retry-After のヘッダーから添える。
 * 通信できない・応答の形が違うときと、サーバーの側の誤り（HTTP 500 番台）は、ふつうの例外（コアは、failed として運ぶ）。
 * どの機能から、どのターゲットから呼ばれたかは、知らない。
 */
import { refusalKind, refuse } from '../../core/index.js'

/**
 * @typedef {{ method: 'POST', headers: Record<string, string>, credentials: 'omit', redirect: 'error', body: string }} ApiRequest
 * @typedef {{ ok: boolean, status: number, headers: { get: (name: string) => string | null }, json: () => Promise<unknown> }} ApiResponse
 * @typedef {(url: string, init: ApiRequest) => Promise<ApiResponse>} Send 通信のポート。globalThis.fetch が合う
 * @typedef {{ send: Send, origin: string, token: string | null }} Connection
 *   接続の設定。持つのは、利用者とトークンを持つ側（ホスト）。origin は、サーバーの origin（`https://example.social`）。
 *   token は、利用者のトークン。null なら、付けずに呼ぶ（認証の要る API は、サーバーが CREDENTIAL_REQUIRED で断る）
 * @typedef {{ alreadyDone?: readonly string[], fieldOf?: (code: string, param: string | null) => string | null }} CallOptions
 *   alreadyDone は、その API で「もう済んでいる」を意味する、サーバーの断りの code（ALREADY_ で始まる code は、書かなくても、そう読む）。
 *   fieldOf は、サーバーの断りの code と、入力の検査の断りに添えられた項目の位置（info.param。無ければ null）から、宣言の入力の項目名を返す（分からなければ null）。
 *   項目名が返った断りは、入力を直す断り（invalidInput）にして、その項目の不正として添える
 * @typedef {(endpoint: string, body: object, options?: CallOptions) => Promise<unknown>} Call
 *   API を1回呼ぶ。返すのは、応答の JSON。本文の無い応答（204）は null。サーバーが断ったら、コアの断り（refuse で作った値）を投げる
 */

const MAX_MESSAGE_LENGTH = 300
const STATUS_TOO_MANY_REQUESTS = 429
const STATUS_UNAUTHORIZED = 401
const STATUS_FORBIDDEN = 403
const STATUS_SERVER_ERROR = 500

/**
 * @param {Connection} connection
 * @returns {Call}
 * @throws 返した関数は、サーバーが断ったとき（コアの断り）、通信できないとき、断りの本文が決まった形でないとき、成功の本文が JSON でないとき、
 *   サーバーの側の誤りのとき（ふつうの例外。文言に、応答の本文の中身は含めない）に、投げる
 */
export function createCall({ send, origin, token }) {
  return async (endpoint, body, options = {}) => {
    /** @type {ApiResponse} */
    let response
    try {
      response = await send(`${origin}/api/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { Authorization: `Bearer ${token}` }) },
        credentials: 'omit',
        // 転送先へトークンを送らない
        redirect: 'error',
        body: JSON.stringify(body),
      })
    } catch {
      throw new Error('サーバーと通信できません')
    }
    if (response.status === 204) return null
    /** @type {unknown} */
    let json
    try {
      json = await response.json()
    } catch {
      throw new Error(`サーバーの応答を読めません (HTTP ${response.status})`)
    }
    if (response.ok) return json
    throw refusalFrom(json, response.status, response.headers.get('retry-after'), options) ?? new Error(`サーバーが断りました (HTTP ${response.status})`)
  }
}

/**
 * サーバーの断りを、コアの断り（投げる値）に直す。種類は、次の順に決める。
 * - HTTP 429: 待てば通る（rateLimited）。Retry-After が秒数なら、待つ秒数を添える
 * - HTTP 401・403: この呼び出し元には通らない（notPermitted）
 * - code が ALREADY_ で始まるか、その API の「もう済んでいる」の code: もう済んでいる（alreadyDone）
 * - その API の fieldOf が、入力の項目名を返した断り: 入力を直す（invalidInput）。その項目の不正として添える
 * - code が INVALID_PARAM: 入力を直す（invalidInput）。fieldOf を渡していなければ、どの項目かは、添えない
 * - HTTP 500 番台: 断りにしない（サーバーの側の誤り。code・id・状態を文言に並べた、ふつうの例外にする）
 * - ほか（NO_SUCH_NOTE など）: いまは通らない（unavailable）
 * @param {unknown} json 応答の本文
 * @param {number} status 応答の状態
 * @param {string | null} retryAfter Retry-After のヘッダー（回数の制限のとき、秒）
 * @param {CallOptions} [options]
 * @returns {Error | null} 投げる値。本文が { error: { message, code, id } } の形でなければ null
 */
export function refusalFrom(json, status, retryAfter, { alreadyDone = [], fieldOf } = {}) {
  const error = isRecord(json) ? json.error : null
  if (!isRecord(error)) return null
  const { code, id, message } = error
  // NOTE: 80 字まで。本家の、最も長い code（CANNOT_REPLY_TO_SPECIFIED_VISIBILITY_NOTE_WITH_EXTENDED_VISIBILITY）は 66 字（段 3 で、64 字から広げた。投稿フォームの前の api.js と同じ値）
  if (typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{0,79}$/.test(code)) return null
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return null
  if (typeof message !== 'string' || message === '' || message.length > MAX_MESSAGE_LENGTH) return null
  if (status === STATUS_TOO_MANY_REQUESTS) {
    return refuse(refusalKind.rateLimited, { message, code, id, retryAfter: retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null })
  }
  if (status === STATUS_UNAUTHORIZED || status === STATUS_FORBIDDEN) return refuse(refusalKind.notPermitted, { message, code, id })
  if (status >= STATUS_SERVER_ERROR) return new Error(`${code}: ${message} (id ${id}, HTTP ${status})`)
  if (code.startsWith('ALREADY_') || alreadyDone.includes(code)) return refuse(refusalKind.alreadyDone, { message, code, id })
  const param = isRecord(error.info) && typeof error.info.param === 'string' && /^#[\w/]{0,120}$/.test(error.info.param) ? error.info.param : null
  const field = fieldOf?.(code, param) ?? null
  if (field !== null) return refuse(refusalKind.invalidInput, { message, code, id, issues: [{ path: [field], message }] })
  if (code === 'INVALID_PARAM') return refuse(refusalKind.invalidInput, { message, code, id })
  return refuse(refusalKind.unavailable, { message, code, id })
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
