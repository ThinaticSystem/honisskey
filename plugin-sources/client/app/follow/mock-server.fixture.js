/**
 * Misskey の、フォローの8つの API を模したサーバー。127.0.0.1 だけで待ち受け、受けた要求を記録する。
 * 応答の形は、本家（Misskey 2026.9.0）のソースの読みに合わせた。本家を動かして確かめた形ではない。
 * - POST /api/following/create・following/delete・following/requests/cancel・following/requests/accept・following/requests/reject・
 *   following/requests/list・users/relation・users/show。GET は 405（本文なし）
 * - トークンは、Authorization: Bearer か、本文の i。確かめる順は、トークン → 回数の制限 → 認証 → 入力 → 本体
 * - 断りの本文は { error: { message, code, id, kind } }。成功で返すものが無ければ 204（本文なし）
 * - 流れてくる更新（本家は WebSocket の main の経路）は、通信にしない。溜めておき、deliverStream を呼んだときに、onMainStream の相手へ、じかに渡す
 * 合わせていない所: ユーザーは、本家の UserLite のうち id・name・username・host だけ、UserDetailed は、それに isLocked と、関係の項目だけ。
 * users/relation の following（フォローの記録）は、id・followerId・followeeId・withReplies・notify だけ。users/show は userId だけを読む（userIds・username・host は読まない）。
 * 一覧の sinceDate・untilDate は、読まない。相手が遠くのサーバーのユーザーの場合（必ず申請になる）と、移行済みのアカウント・ロール・トークンの権限は、無い。
 * 断りの info は、INVALID_PARAM だけに付ける。INVALID_PARAM の info の文言（ajv の文言）は、本家で確かめていない。
 */
import { createServer } from 'node:http'

/**
 * @typedef {{ id: string, name: string | null, username: string, host: string | null }} ServerUserLite
 * @typedef {{ isFollowing: boolean, isFollowed: boolean, hasPendingFollowRequestFromYou: boolean, hasPendingFollowRequestToYou: boolean,
 *   isBlocking: boolean, isBlocked: boolean, isMuted: boolean, isRenoteMuted: boolean }} ServerRelation
 * @typedef {ServerUserLite & { isLocked: boolean } & Partial<ServerRelation & { notify: string, withReplies: boolean }>} ServerUserDetailed
 *   関係の項目は、トークンの持ち主が、ほかのユーザーを見たときにだけ入る
 * @typedef {{ id: string, name: string, username: string, isLocked: boolean, autoAcceptFollowed: boolean }} StoredUser
 * @typedef {{ id: string, followerId: string, followeeId: string }} StoredLink フォローの記録か、申請の記録
 * @typedef {{ method: string, path: string, credential: 'header' | 'body' | 'none', body: Record<string, unknown> }} RecordedRequest
 *   credential は、トークンが、どこに付いていたか。値は記録しない。body は、本文から i を除いたもの
 * @typedef {{ message: string, code: string, id: string, kind?: string, status: number }} ApiError
 * @typedef {{ status: number, headers?: Record<string, string>, body?: unknown }} Reply
 * @typedef {'follow' | 'unfollow'} StreamType
 */

/** 模擬サーバーが受け付ける、ただ1つのトークン。実在の鍵ではない */
export const TOKEN = 'placeholder'

/** トークンの持ち主。鍵つき（フォローは、申請として届く） */
export const ME = 'user001'
const ID = /^[a-zA-Z0-9]+$/
const RETRY_AFTER_IN_SECONDS = 3_600

/**
 * 初めから居るユーザー。ME から見た関係を、名前の右に書く。
 * alice: 関係なし。bob: 鍵つきで、関係なし。carol: フォローしていて、されている。dave: 鍵つきで、申請が待ち。
 * erin: ME をブロックしている。frank: ME がブロックしている。grace: 鍵つきだが、ME をフォローしていて、フォローしている相手は自動で通す。
 * heidi・judy・ken: 関係なし。ivan: 鍵つきで、関係なし
 */
const NAMED = Object.freeze([
  { id: 'user002', name: 'アリス', username: 'alice', isLocked: false, autoAcceptFollowed: false },
  { id: 'user003', name: 'ボブ', username: 'bob', isLocked: true, autoAcceptFollowed: false },
  { id: 'user004', name: 'キャロル', username: 'carol', isLocked: false, autoAcceptFollowed: false },
  { id: 'user005', name: 'デイブ', username: 'dave', isLocked: true, autoAcceptFollowed: false },
  { id: 'user006', name: 'エリン', username: 'erin', isLocked: false, autoAcceptFollowed: false },
  { id: 'user007', name: 'フランク', username: 'frank', isLocked: false, autoAcceptFollowed: false },
  { id: 'user008', name: 'グレース', username: 'grace', isLocked: true, autoAcceptFollowed: true },
  { id: 'user009', name: 'ハイジ', username: 'heidi', isLocked: false, autoAcceptFollowed: false },
  { id: 'user010', name: 'イワン', username: 'ivan', isLocked: true, autoAcceptFollowed: false },
  { id: 'user011', name: 'ジュディ', username: 'judy', isLocked: false, autoAcceptFollowed: false },
  { id: 'user012', name: 'ケン', username: 'ken', isLocked: false, autoAcceptFollowed: false },
])
/** 申請してくるユーザーの、id の番号の始まり（user101 から） */
const REQUESTER_BASE = 100

/** 本家と同じ code・id・message・状態（ApiCallService.ts・error.ts） */
const ERRORS = Object.freeze({
  noSuchUserOnCreate: { message: 'No such user.', code: 'NO_SUCH_USER', id: 'fcd2eef9-a9b2-4c4f-8624-038099e90aa5', status: 400 },
  followeeIsYourselfOnCreate: { message: 'Followee is yourself.', code: 'FOLLOWEE_IS_YOURSELF', id: '26fbe7bb-a331-4857-af17-205b426669a9', status: 400 },
  alreadyFollowing: { message: 'You are already following that user.', code: 'ALREADY_FOLLOWING', id: '35387507-38c7-4cb9-9197-300b93783fa0', status: 400 },
  blocking: { message: 'You are blocking that user.', code: 'BLOCKING', id: '4e2206ec-aa4f-4960-b865-6c23ac38e2d9', status: 400 },
  blocked: { message: 'You are blocked by that user.', code: 'BLOCKED', id: 'c4ab57cc-4e41-45e9-bfd9-584f61e35ce0', status: 400 },
  noSuchUserOnDelete: { message: 'No such user.', code: 'NO_SUCH_USER', id: '5b12c78d-2b28-4dca-99d2-f56139b42ff8', status: 400 },
  followeeIsYourselfOnDelete: { message: 'Followee is yourself.', code: 'FOLLOWEE_IS_YOURSELF', id: 'd9e400b9-36b0-4808-b1d8-79e707f1296c', status: 400 },
  notFollowing: { message: 'You are not following that user.', code: 'NOT_FOLLOWING', id: '5dbf82f5-c92b-40b1-87d1-6c8c0741fd09', status: 400 },
  noSuchUserOnCancel: { message: 'No such user.', code: 'NO_SUCH_USER', id: '4e68c551-fc4c-4e46-bb41-7d4a37bf9dab', status: 400 },
  followRequestNotFound: { message: 'Follow request not found.', code: 'FOLLOW_REQUEST_NOT_FOUND', id: '089b125b-d338-482a-9a09-e2622ac9f8d4', status: 400 },
  noSuchUserOnAccept: { message: 'No such user.', code: 'NO_SUCH_USER', id: '66ce1645-d66c-46bb-8b79-96739af885bd', status: 400 },
  noFollowRequest: { message: 'No follow request.', code: 'NO_FOLLOW_REQUEST', id: 'bcde4f8b-0913-4614-8881-614e522fb041', status: 400 },
  noSuchUserOnReject: { message: 'No such user.', code: 'NO_SUCH_USER', id: 'abc2ffa6-25b2-4380-ba99-321ff3a94555', status: 400 },
  noSuchUserOnShow: { message: 'No such user.', code: 'NO_SUCH_USER', id: '4362f8dc-731f-4ad8-a694-be5a88922a24', status: 404 },
  invalidParam: { message: 'Invalid param.', code: 'INVALID_PARAM', id: '3d81ceae-475f-4600-b2a8-2bc116157532', status: 400 },
  credentialRequired: { message: 'Credential required.', code: 'CREDENTIAL_REQUIRED', id: '1384574d-a912-4b81-8601-c7b1c4085df1', status: 401 },
  authenticationFailed: {
    message: 'Authentication failed. Please ensure your token is correct.',
    code: 'AUTHENTICATION_FAILED',
    id: 'b0a7f5f8-dc2f-4171-b91f-de88ad238e14',
    status: 401,
  },
  rateLimitExceeded: {
    message: 'Rate limit exceeded. Please try again later.',
    code: 'RATE_LIMIT_EXCEEDED',
    id: 'd5826d14-3982-4d2e-8011-b9e9f02499ef',
    status: 429,
  },
  unknownEndpoint: { message: 'Unknown API endpoint.', code: 'UNKNOWN_API_ENDPOINT', id: '2ca3b769-540a-4f08-9dd5-b5a825b6d0f1', status: 404 },
})

/** @param {string} prefix @param {number} sequence @returns {string} 文字として比べた順が、作った順になる id */
const idOf = (prefix, sequence) => `${prefix}${String(sequence).padStart(3, '0')}`

/**
 * @param {object} [options]
 * @param {number} [options.requestCount] 初めから届いている申請の数（申請は req001 から、申請したユーザーは user101 から）
 * @returns {Promise<{ url: string, requests: RecordedRequest[], limitRate: (limited: boolean) => void,
 *   pack: (userId: string, form: 'lite' | 'detailed') => ServerUserLite | ServerUserDetailed,
 *   onMainStream: (listener: (type: StreamType, body: ServerUserDetailed) => void) => void, deliverStream: () => number,
 *   elsewhere: (endpoint: string, body: Record<string, unknown>) => number, theyAccept: (userId: string) => void, theyReject: (userId: string) => void,
 *   relationOf: (userId: string) => ServerRelation, receivedRequestIds: () => string[], close: () => Promise<void> }>}
 *   limitRate は、create と delete を回数の制限で断る（429）かを切り替える。pack は、ME から見たユーザーを、本家の短い形か詳しい形で返す。
 *   onMainStream は、流れてくる更新の相手を足す。deliverStream は、溜まっている更新を、いま渡して、渡した数を返す。
 *   elsewhere は、ME の、ほかの端末からの要求として、API の本体を動かす（要求の記録には残さない）。応答の状態を返す。
 *   theyAccept・theyReject は、相手が、ME の申請を受けた・断ったことにする。relationOf は、サーバーにある、ME と相手の関係。
 *   receivedRequestIds は、サーバーに残っている、届いた申請の id（新しい順）
 */
export async function startMockServer({ requestCount = 25 } = {}) {
  /** @type {RecordedRequest[]} */
  const requests = []
  /** @type {Map<string, StoredUser>} */
  const users = new Map([
    { id: ME, name: 'ミー', username: 'me', isLocked: true, autoAcceptFollowed: false },
    ...NAMED,
    ...Array.from({ length: requestCount }, (_, index) => ({
      id: idOf('user', REQUESTER_BASE + index + 1), name: `申請者 ${index + 1}`, username: `requester${index + 1}`, isLocked: false, autoAcceptFollowed: false,
    })),
  ].map((user) => [user.id, user]))
  /** @type {StoredLink[]} フォローの記録。古い順 */
  const followings = [
    { id: 'fol001', followerId: ME, followeeId: 'user004' },
    { id: 'fol002', followerId: 'user004', followeeId: ME },
    { id: 'fol003', followerId: 'user008', followeeId: ME },
  ]
  /** @type {StoredLink[]} 申請の記録。古い順 */
  const followRequests = [
    ...Array.from({ length: requestCount }, (_, index) => ({
      id: idOf('req', index + 1),
      followerId: idOf('user', REQUESTER_BASE + index + 1),
      followeeId: ME,
    })),
    { id: idOf('req', requestCount + 1), followerId: ME, followeeId: 'user005' },
  ]
  /** ブロック。blockerId が followerId の位置、blockeeId が followeeId の位置 */
  const blockings = [{ followerId: 'user006', followeeId: ME }, { followerId: ME, followeeId: 'user007' }]
  let followingSequence = followings.length
  let requestSequence = followRequests.length
  let rateLimited = false
  /** @type {{ type: StreamType, body: ServerUserDetailed }[]} */
  const queued = []
  /** @type {((type: StreamType, body: ServerUserDetailed) => void)[]} */
  const listeners = []

  /** @param {readonly { followerId: string, followeeId: string }[]} links @param {string} from @param {string} to */
  const linked = (links, from, to) => links.some((link) => link.followerId === from && link.followeeId === to)
  /** @param {{ followerId: string, followeeId: string }[]} links @param {string} from @param {string} to */
  const unlink = (links, from, to) => {
    const index = links.findIndex((link) => link.followerId === from && link.followeeId === to)
    if (index !== -1) links.splice(index, 1)
  }
  /** @param {string} userId @returns {ServerRelation} */
  const relationOf = (userId) => ({
    isFollowing: linked(followings, ME, userId),
    isFollowed: linked(followings, userId, ME),
    hasPendingFollowRequestFromYou: linked(followRequests, ME, userId),
    hasPendingFollowRequestToYou: linked(followRequests, userId, ME),
    isBlocking: linked(blockings, ME, userId),
    isBlocked: linked(blockings, userId, ME),
    isMuted: false,
    isRenoteMuted: false,
  })
  /** @param {StoredUser} user @returns {ServerUserLite} */
  const lite = ({ id, name, username }) => ({ id, name, username, host: null })
  /** @param {StoredUser} user @param {boolean} signedIn @returns {ServerUserDetailed} */
  const detailed = (user, signedIn) => ({
    ...lite(user),
    isLocked: user.isLocked,
    ...(signedIn && user.id !== ME ? { ...relationOf(user.id), notify: 'none', withReplies: false } : {}),
  })
  /** @param {string} userId @returns {StoredUser} */
  const stored = (userId) => {
    const user = users.get(userId)
    if (user === undefined) throw new Error(`模擬サーバーに ${userId} は居ません`)
    return user
  }
  /** @param {string} from @param {string} to フォローを成り立たせる。同じ向きの申請は消す。from が ME なら、follow の更新を溜める */
  const insertFollowing = (from, to) => {
    unlink(followRequests, from, to)
    followingSequence += 1
    followings.push({ id: idOf('fol', followingSequence), followerId: from, followeeId: to })
    if (from === ME) queued.push({ type: 'follow', body: detailed(stored(to), true) })
  }
  /** @param {string} userId ME から見て、相手の更新 unfollow を溜める */
  const queueUnfollow = (userId) => { queued.push({ type: 'unfollow', body: detailed(stored(userId), true) }) }

  /**
   * 相手のユーザーを指す API の、入力と相手の確かめ。
   * @param {Record<string, unknown>} body
   * @param {ApiError} noSuchUser
   * @returns {{ reply: Reply } | { user: StoredUser }}
   */
  const pointed = (body, noSuchUser) => {
    const invalid = invalidId(body, 'userId', true)
    if (invalid !== null) return { reply: invalid }
    const user = users.get(String(body.userId))
    return user === undefined ? { reply: refusal(noSuchUser) } : { user }
  }

  /** @type {Record<string, { limited: boolean, requireCredential: boolean, run: (body: Record<string, unknown>, signedIn: boolean) => Reply }>} */
  const endpoints = {
    '/api/following/create': {
      limited: true,
      requireCredential: true,
      run: (body) => {
        const invalid =
          invalidId(body, 'userId', true) ??
          (body.withReplies === undefined || typeof body.withReplies === 'boolean'
            ? null
            : refusal(ERRORS.invalidParam, {}, { param: '#/properties/withReplies/type', reason: 'must be boolean' }))
        if (invalid !== null) return invalid
        // 本家の順: 自分自身 → 相手が居るか → ブロックしている → されている → すでにフォローしている
        if (body.userId === ME) return refusal(ERRORS.followeeIsYourselfOnCreate)
        const followee = users.get(String(body.userId))
        if (followee === undefined) return refusal(ERRORS.noSuchUserOnCreate)
        if (linked(blockings, ME, followee.id)) return refusal(ERRORS.blocking)
        if (linked(blockings, followee.id, ME)) return refusal(ERRORS.blocked)
        if (linked(followings, ME, followee.id)) return refusal(ERRORS.alreadyFollowing)
        // 鍵つきの相手には、申請になる。フォローしている相手を自動で通す設定の相手に、フォローされていれば、すぐ成り立つ
        const autoAccept = followee.autoAcceptFollowed && linked(followings, followee.id, ME)
        if (followee.isLocked && !autoAccept) {
          // 本家は、古い申請を消してから、作り直す（すでに申請が待ちでも、断らない）
          unlink(followRequests, ME, followee.id)
          requestSequence += 1
          followRequests.push({ id: idOf('req', requestSequence), followerId: ME, followeeId: followee.id })
        } else {
          insertFollowing(ME, followee.id)
        }
        // 応答は、短い形のユーザー。関係は、入っていない
        return { status: 200, body: lite(followee) }
      },
    },
    '/api/following/delete': {
      limited: true,
      requireCredential: true,
      run: (body) => {
        const invalid = invalidId(body, 'userId', true)
        if (invalid !== null) return invalid
        if (body.userId === ME) return refusal(ERRORS.followeeIsYourselfOnDelete)
        const followee = users.get(String(body.userId))
        if (followee === undefined) return refusal(ERRORS.noSuchUserOnDelete)
        if (!linked(followings, ME, followee.id)) return refusal(ERRORS.notFollowing)
        unlink(followings, ME, followee.id)
        queueUnfollow(followee.id)
        return { status: 200, body: lite(followee) }
      },
    },
    '/api/following/requests/cancel': {
      limited: false,
      requireCredential: true,
      run: (body) => {
        const found = pointed(body, ERRORS.noSuchUserOnCancel)
        if ('reply' in found) return found.reply
        if (!linked(followRequests, ME, found.user.id)) return refusal(ERRORS.followRequestNotFound)
        unlink(followRequests, ME, found.user.id)
        return { status: 200, body: lite(found.user) }
      },
    },
    '/api/following/requests/accept': {
      limited: false,
      requireCredential: true,
      run: (body) => {
        const found = pointed(body, ERRORS.noSuchUserOnAccept)
        if ('reply' in found) return found.reply
        if (!linked(followRequests, found.user.id, ME)) return refusal(ERRORS.noFollowRequest)
        insertFollowing(found.user.id, ME)
        return { status: 204 }
      },
    },
    '/api/following/requests/reject': {
      limited: false,
      requireCredential: true,
      run: (body) => {
        const found = pointed(body, ERRORS.noSuchUserOnReject)
        if ('reply' in found) return found.reply
        // 本家は、申請が無くても、断らない
        unlink(followRequests, found.user.id, ME)
        return { status: 204 }
      },
    },
    '/api/following/requests/list': {
      limited: false,
      requireCredential: true,
      run: (body) => {
        const { limit = 10, sinceId, untilId } = body
        const invalid = invalidLimit(limit) ?? invalidId(body, 'sinceId', false) ?? invalidId(body, 'untilId', false)
        if (invalid !== null) return invalid
        // 本家の makePaginationQuery: sinceId だけなら古い順、ほかは新しい順。絞るのは、申請の id
        const ascending = typeof sinceId === 'string' && typeof untilId !== 'string'
        const page = followRequests
          .filter((request) => request.followeeId === ME)
          .filter((request) => (typeof sinceId !== 'string' || request.id > sinceId) && (typeof untilId !== 'string' || request.id < untilId))
          .toSorted((left, right) => (ascending ? left.id.localeCompare(right.id) : right.id.localeCompare(left.id)))
          .slice(0, Number(limit))
        return {
          status: 200,
          body: page.map((request) => ({ id: request.id, follower: lite(stored(request.followerId)), followee: lite(stored(request.followeeId)) })),
        }
      },
    },
    '/api/users/relation': {
      limited: false,
      requireCredential: true,
      run: (body) => {
        const { userId } = body
        const ids = Array.isArray(userId) ? userId : [userId]
        if (userId === undefined) return refusal(ERRORS.invalidParam, {}, { param: '#/required', reason: 'must have required property \'userId\'' })
        if (!ids.every((id) => typeof id === 'string' && ID.test(id))) {
          return refusal(ERRORS.invalidParam, {}, { param: '#/properties/userId/oneOf', reason: 'must match exactly one schema in oneOf' })
        }
        // 本家は、相手が居るかを確かめない（居なければ、すべて偽）。1人でも、長さ 1 の配列で返す
        return {
          status: 200,
          body: ids.map((id) => {
            const following = followings.find((link) => link.followerId === ME && link.followeeId === id)
            return { id, following: following === undefined ? null : { ...following, withReplies: false, notify: null }, ...relationOf(String(id)) }
          }),
        }
      },
    },
    '/api/users/show': {
      limited: false,
      requireCredential: false,
      run: (body, signedIn) => {
        const found = pointed(body, ERRORS.noSuchUserOnShow)
        return 'reply' in found ? found.reply : { status: 200, body: detailed(found.user, signedIn) }
      },
    },
  }

  /**
   * @param {string} method
   * @param {string} path
   * @param {string | undefined} authorization
   * @param {string} text 要求の本文
   * @returns {Reply}
   */
  const respond = (method, path, authorization, text) => {
    const endpoint = endpoints[path]
    if (endpoint === undefined) return refusal(ERRORS.unknownEndpoint)
    if (method === 'GET') return { status: 405 }
    /** @type {unknown} */
    let parsed
    try {
      parsed = text === '' ? {} : JSON.parse(text)
    } catch {
      return { status: 400 }
    }
    const { i, ...body } = /** @type {Record<string, unknown>} */ (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : {})
    const fromHeader = authorization?.startsWith('Bearer ') === true
    const token = fromHeader ? authorization.slice('Bearer '.length) : i
    requests.push({ method, path, credential: fromHeader ? 'header' : token === undefined || token === null ? 'none' : 'body', body })
    if (token !== undefined && token !== null && typeof token !== 'string') return { status: 400 }
    const signedIn = token === TOKEN
    if (typeof token === 'string' && !signedIn) return refusal(ERRORS.authenticationFailed, {
        'WWW-Authenticate': 'Bearer realm="Misskey", error="invalid_token", error_description="Authentication failed. Please ensure your token is correct."',
      })
    // 本家の回数の制限は、利用者ごと。利用者が分からない要求には、（IP での制限を有効にしていなければ）掛からない
    if (endpoint.limited && signedIn && rateLimited) return refusal(ERRORS.rateLimitExceeded, { 'Retry-After': String(RETRY_AFTER_IN_SECONDS) })
    if (endpoint.requireCredential && !signedIn) return refusal(ERRORS.credentialRequired, { 'WWW-Authenticate': 'Bearer realm="Misskey"' })
    return endpoint.run(body, signedIn)
  }

  const server = createServer((request, response) => {
    let text = ''
    request.setEncoding('utf8').on('data', (chunk) => { text += chunk }).on('end', () => {
      const reply = respond(request.method ?? '', request.url ?? '', request.headers.authorization, text)
      if (reply.body === undefined) response.writeHead(reply.status, reply.headers).end()
      else response.writeHead(reply.status, { 'content-type': 'application/json; charset=utf-8', ...reply.headers }).end(JSON.stringify(reply.body))
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => { resolve(null) }) })
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('模擬サーバーが待ち受けていません')
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    limitRate: (limited) => { rateLimited = limited },
    pack: (userId, form) => (form === 'lite' ? lite(stored(userId)) : detailed(stored(userId), true)),
    onMainStream: (listener) => { listeners.push(listener) },
    deliverStream: () => {
      const delivered = queued.splice(0)
      for (const { type, body } of delivered) for (const listener of listeners) listener(type, body)
      return delivered.length
    },
    elsewhere: (endpoint, body) => {
      const found = endpoints[`/api/${endpoint}`]
      if (found === undefined) throw new Error(`模擬サーバーに ${endpoint} はありません`)
      return found.run(body, true).status
    },
    theyAccept: (userId) => {
      if (!linked(followRequests, ME, userId)) throw new Error(`${userId} への申請は、ありません`)
      insertFollowing(ME, userId)
    },
    theyReject: (userId) => {
      if (!linked(followRequests, ME, userId)) throw new Error(`${userId} への申請は、ありません`)
      unlink(followRequests, ME, userId)
      queueUnfollow(userId)
    },
    relationOf,
    receivedRequestIds: () => followRequests.filter((request) => request.followeeId === ME).map((request) => request.id).toReversed(),
    close: () => new Promise((resolve) => {
      server.close(() => { resolve() })
      server.closeAllConnections()
    }),
  }
}

/**
 * @param {ApiError} error
 * @param {Record<string, string>} [headers]
 * @param {{ param: string, reason: string }} [info]
 * @returns {Reply} 本家の断りの本文。kind は、指定が無ければ client
 */
function refusal({ message, code, id, kind = 'client', status }, headers = {}, info) {
  return { status, headers, body: { error: { message, code, id, kind, ...(info === undefined ? {} : { info }) } } }
}

/**
 * @param {Record<string, unknown>} body
 * @param {string} key misskey:id の項目
 * @param {boolean} required
 * @returns {Reply | null} 定義に合えば null
 */
function invalidId(body, key, required) {
  const value = body[key]
  /** @param {string} param @param {string} reason */
  const invalid = (param, reason) => refusal(ERRORS.invalidParam, {}, { param, reason })
  if (value === undefined) return required ? invalid('#/required', `must have required property '${key}'`) : null
  if (typeof value !== 'string') return invalid(`#/properties/${key}/type`, 'must be string')
  return ID.test(value) ? null : invalid(`#/properties/${key}/format`, 'must match format "misskey:id"')
}

/** @param {unknown} limit @returns {Reply | null} 1〜100 の整数なら null */
function invalidLimit(limit) {
  /** @param {string} keyword @param {string} reason */
  const invalid = (keyword, reason) => refusal(ERRORS.invalidParam, {}, { param: `#/properties/limit/${keyword}`, reason })
  if (typeof limit !== 'number' || !Number.isInteger(limit)) return invalid('type', 'must be integer')
  if (limit < 1) return invalid('minimum', 'must be >= 1')
  return limit > 100 ? invalid('maximum', 'must be <= 100') : null
}
