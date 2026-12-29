/**
 * Misskey の、フォローの7つの API を呼ぶ所。following/create・following/delete・following/requests/cancel・following/requests/accept・
 * following/requests/reject・following/requests/list・users/show。
 * 要求を送ることと、サーバーの断りを、コアの断りの種類に直すことは、機能をまたいで1か所（shared/misskey/request.js）が持つ。
 * ここは、どの API を呼ぶかと、応答を、宣言の形へ写すことだけを持つ（本家の2つの真偽を、フォローの側1つに）。どのターゲットから呼ばれたかは、知らない。
 */
import { createCall, isRecord } from '../../shared/misskey/request.js'

/**
 * @typedef {import('./port.js').Api} Api
 * @typedef {import('./port.js').User} User
 * @typedef {import('./port.js').ShownUser} ShownUser
 * @typedef {import('./port.js').Relation} Relation
 * @typedef {import('./port.js').FollowRequest} FollowRequest
 * @typedef {import('../../shared/misskey/request.js').Connection} Connection
 */

/**
 * @param {Connection} connection 接続の設定。持つのは、利用者とトークンを持つ側（ホスト）
 * @returns {Api}
 */
export function createApi(connection) {
  const call = createCall(connection)
  return {
    // もうフォローしている相手の断り（ALREADY_FOLLOWING）は、「もう済んでいる」（request.js が、ALREADY_ で始まる code を、そう読む）
    follow: async (userId) => { await call('following/create', { userId }) },
    // フォローしていない相手を外そうとした断りは、「もう済んでいる」（外れている）
    unfollow: async (userId) => { await call('following/delete', { userId }, { alreadyDone: ['NOT_FOLLOWING'] }) },
    // 出していない申請を取り消そうとした断りは、「もう済んでいる」（申請は無い）
    cancelRequest: async (userId) => { await call('following/requests/cancel', { userId }, { alreadyDone: ['FOLLOW_REQUEST_NOT_FOUND'] }) },
    // 済んだ申請を、もう一度、受ける・断るときの断りは、「もう済んでいる」
    acceptRequest: async (userId) => { await call('following/requests/accept', { userId }, { alreadyDone: ['NO_FOLLOW_REQUEST'] }) },
    rejectRequest: async (userId) => { await call('following/requests/reject', { userId }, { alreadyDone: ['NO_FOLLOW_REQUEST'] }) },
    receivedRequests: async ({ limit, untilId }) => {
      const found = await call('following/requests/list', { limit, ...(untilId === null ? {} : { untilId }) })
      if (!Array.isArray(found)) throw new Error('following/requests/list の応答の形が違います')
      return found.map(toFollowRequest)
    },
    relation: async (userId) => {
      const { id, side, isFollowed, isLocked } = toShownUser(await call('users/show', { userId }))
      // 自分自身は、詳しい形でも、関係の項目を持たない
      if (side === undefined || isFollowed === undefined || isLocked === undefined) throw new Error('このユーザーとの関係は、サーバーの応答にありません')
      return { id, side, isFollowed, isLocked }
    },
  }
}

/**
 * @param {unknown} user サーバーの応答のユーザー（短い形）
 * @returns {User}
 * @throws 見分ける項目か、利用者名が無いとき
 */
export function toUser(user) {
  if (!isRecord(user) || typeof user.id !== 'string' || user.id === '' || typeof user.username !== 'string') throw new Error('ユーザーの応答の形が違います')
  return { id: user.id, name: typeof user.name === 'string' && user.name !== '' ? user.name : user.username, username: user.username }
}

/**
 * @param {unknown} user サーバーの応答のユーザー。短い形でも、詳しい形でもよい
 * @returns {ShownUser} 関係の項目（フォローの側・フォローされているか・鍵つきか）は、詳しい形で、3つとも揃っているときだけ持つ
 * @throws 見分ける項目か、利用者名が無いとき
 */
export function toShownUser(user) {
  const base = toUser(user)
  const { isFollowing, hasPendingFollowRequestFromYou, isFollowed, isLocked } = /** @type {Record<string, unknown>} */ (user)
  if (
    typeof isFollowing !== 'boolean' ||
    typeof hasPendingFollowRequestFromYou !== 'boolean' ||
    typeof isFollowed !== 'boolean' ||
    typeof isLocked !== 'boolean'
  ) return base
  return { ...base, side: isFollowing ? 'following' : hasPendingFollowRequestFromYou ? 'requested' : 'notFollowing', isFollowed, isLocked }
}

/**
 * @param {unknown} request サーバーの応答の、フォロー申請
 * @returns {FollowRequest}
 * @throws 見分ける項目か、申請したユーザーが無いとき
 */
function toFollowRequest(request) {
  if (!isRecord(request) || typeof request.id !== 'string' || request.id === '') throw new Error('フォロー申請の応答の形が違います')
  return { id: request.id, follower: toUser(request.follower) }
}
