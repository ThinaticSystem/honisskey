/**
 * フォローの宣言。
 * 自分との関係（フォローの側・フォローされているか）と、鍵つきかは、ユーザーの、別の形（ユーザーごとに、あとから読める状態）。
 * ホストが、詳しい形で見せているユーザーは、はじめから、その値を持っている。短い形のユーザーは、コアが、操作の前に読む。
 * フォローの側は、真偽ではなく、3つの値のどれか（していない・許可待ち・フォロー中）。フォロー・解除・申請の取り消しは、それぞれ、1つの側のユーザーだけを指せる、排他な操作の組。
 * フォローが済むと、側は「フォロー中」か「許可待ち」のどちらかになる（鍵つきの相手は、申請になる。相手が、すぐに受ける設定なら、フォローになる）。
 * どちらになったかは、サーバーの応答に無いので、どちらか、とだけ書く（コアは、まだ分からない、に戻して、読み直す）。解除と、取り消しが済むと「していない」。
 * 解除・取り消し・拒否は、実行の前に、確かめる（本家と同じ）。フォローは、利用者の設定が真のときだけ、確かめる。
 * 届いた申請の一覧は、続きのある、外から読む状態。
 * 通信は、組み立てのときに渡された関数（api）が担い、ここは、もの・状態・操作・present だけを書く。
 */
import { z } from 'zod'
import { after, app, caller, derived, operation, present, state, weight } from 'msie'
import { fields, ref } from 'msie/schema/zod.js'
import { followRequestList, language as languageOf, relation as relationOf, shownUser, user } from './schema.zod.js'
import { TEXTS } from './texts.js'

/**
 * @typedef {import('./port.js').FollowInfra} FollowInfra
 * @typedef {import('./port.js').User} User
 * @typedef {import('./port.js').FollowRequest} FollowRequest
 * @typedef {import('./texts.js').Language} Language
 * @typedef {import('./texts.js').Texts} Texts
 */

/** @param {Record<string, unknown>} input @returns {User} 入力が指したユーザー（操作の run の入力には、型が付かないので、ここで言い切る） */
const userOf = (input) => /** @type {User} */ (input.user)
/** @param {Record<string, unknown>} input @returns {FollowRequest} 入力が指した申請 */
const requestOf = (input) => /** @type {FollowRequest} */ (input.request)

/** 届いた申請の一覧の、最初に読む数と、続きで読む数。本家（follow-requests.vue の Paginator）に合わせた */
const FIRST_PAGE_SIZE = 10
const NEXT_PAGE_SIZE = 30

export const follow = app('follow', (/** @type {FollowInfra} */ { api, shown, watch, alwaysConfirmFollow, language }) => {
  // だれにも present しない。表示名の derived の依存先に書くための状態（言語の状態のスキーマは、自分自身には依存できないので、表示名を固定にする）
  const displayLanguage = state('displayLanguage', languageOf('言語 / Language'), { read: language })
  /**
   * いまの言語の文言から決まる値。
   * @template TValue
   * @param {(t: Texts) => TValue} pick
   */
  const localized = (pick) => derived([displayLanguage], ([chosen]) => pick(TEXTS[/** @type {Language} */ (chosen)]))
  /** ログインしていること。身元の無い呼び出し元は、どの操作も実行できない */
  const signedIn = derived([caller], ([who]) => who.identity !== null)
  /** 身元の無い呼び出し元には、ユーザーを見せない（見せているユーザーが、トークンの持ち主との関係を持つため） */
  const forSignedIn = derived([caller], ([who]) => (who.identity === null ? z.never() : null))
  /** @returns {Texts} 確かめの問いの文に使う、いまの言語の文言 */
  const texts = () => TEXTS[language()]

  const users = state('users', localized((t) => z.array(shownUser(t))), { read: shown })
  const relation = state('relation', localized(relationOf), {
    when: signedIn,
    input: localized((t) => fields({ user: ref(user(t), t.user) })),
    read: ({ user: pointed }) => api.relation(pointed.id),
    // フォローが成り立った・無くなった、と届いたら、古くなった、とだけ知らせる（コアが、読み直す）
    watch: ({ user: pointed }, tell) => watch(pointed.id, () => { tell() }),
  })
  const receivedRequests = state('receivedRequests', localized(followRequestList), {
    when: signedIn,
    pages: [after],
    read: (_input, page) => api.receivedRequests({ limit: page.after === null ? FIRST_PAGE_SIZE : NEXT_PAGE_SIZE, untilId: page.after }),
  })

  /**
   * ユーザーを1人指す入力。指せるのは、フォローの側が、その値のユーザーだけ。
   * @param {'notFollowing' | 'requested' | 'following'} side
   */
  const pointing = (side) => localized((t) => fields({ user: ref(relationOf(t), t.user, z.object({ side: z.literal(side) })) }))
  const followUser = operation('follow', {
    input: pointing('notFollowing'),
    when: signedIn,
    changes: [relation],
    // どちらになるかは、サーバーが決める。どちらか、としか言えない
    ensures: { user: z.object({ side: z.enum(['following', 'requested']) }) },
    confirm: (input) => (alwaysConfirmFollow() ? texts().followConfirm(userOf(input).name) : null),
    run: (input) => api.follow(userOf(input).id),
  })
  const unfollow = operation('unfollow', {
    input: pointing('following'),
    when: signedIn,
    changes: [relation],
    ensures: { user: z.object({ side: z.literal('notFollowing') }) },
    confirm: (input) => texts().unfollowConfirm(userOf(input).name),
    run: (input) => api.unfollow(userOf(input).id),
  })
  const cancelFollowRequest = operation('cancelFollowRequest', {
    input: pointing('requested'),
    when: signedIn,
    changes: [relation],
    ensures: { user: z.object({ side: z.literal('notFollowing') }) },
    confirm: (input) => texts().cancelConfirm(userOf(input).name),
    run: (input) => api.cancelRequest(userOf(input).id),
  })
  /** 申請を1つ指す入力 */
  const pointingRequest = localized((t) => fields({ request: ref(followRequestList(t).element, t.request) }))
  const acceptRequest = operation('acceptRequest', {
    input: pointingRequest,
    when: signedIn,
    // 受けると、申請したユーザーは、自分をフォローしている（関係が変わる）
    changes: [receivedRequests, relation],
    run: (input) => api.acceptRequest(requestOf(input).follower.id),
  })
  const rejectRequest = operation('rejectRequest', {
    input: pointingRequest,
    when: signedIn,
    changes: [receivedRequests],
    confirm: (input) => texts().rejectConfirm(requestOf(input).follower.name),
    run: (input) => api.rejectRequest(requestOf(input).follower.id),
  })

  present(users, { name: localized((t) => t.users), purpose: localized((t) => t.usersPurpose), where: forSignedIn })
  present(relation, { name: localized((t) => t.relation), purpose: localized((t) => t.relationPurpose) })
  present(followUser, { name: localized((t) => t.follow), purpose: localized((t) => t.followPurpose), weight: weight.primary })
  present(unfollow, { name: localized((t) => t.unfollow), purpose: localized((t) => t.unfollowPurpose), weight: weight.danger })
  present(cancelFollowRequest, { name: localized((t) => t.cancel), purpose: localized((t) => t.cancelPurpose) })
  present(receivedRequests, { name: localized((t) => t.received), purpose: localized((t) => t.receivedPurpose), empty: localized((t) => t.noRequests) })
  present(acceptRequest, { name: localized((t) => t.accept), purpose: localized((t) => t.acceptPurpose), weight: weight.primary })
  present(rejectRequest, { name: localized((t) => t.reject), purpose: localized((t) => t.rejectPurpose), weight: weight.danger })
})

/** アダプター宛ての設定。ユーザーの名前は、第三者が書いたもの */
export const followSettings = Object.freeze({
  webmcp: { untrusted: ['users', 'receivedRequests'] },
})
