/**
 * フォローの宣言が、外に求めるもの（ポート）の形。
 * 宣言は、接続の設定（サーバーの場所・トークン）を持たない。API を呼ぶ関数と、ユーザーとの関係が変わったことを受ける口は、利用者とトークンを持つ側（ホスト）が作って、組み立てのときに渡す。
 * 実装は api.js（Misskey の7つの API を呼ぶ）。テストは、それを 127.0.0.1 の模擬サーバーへ向ける。
 */

/**
 * @typedef {import('./texts.js').Language} Language
 */

/**
 * @typedef {'notFollowing' | 'requested' | 'following'} Side
 *   自分から見た、フォローの側。していない・自分からの申請が待ちになっている・している。本家の2つの真偽（isFollowing・hasPendingFollowRequestFromYou）を、1つにしたもの
 * @typedef {{ id: string, name: string, username: string }} User
 *   この1本で見せる分だけ。name は、表示の名前（無ければ、利用者名）
 * @typedef {{ id: string, side: Side, isFollowed: boolean, isLocked: boolean }} Relation
 *   ユーザーの、別の形。自分との関係と、鍵つきか。本家の詳しい形（UserDetailed）にだけ入る。id は、ユーザーの id
 * @typedef {User & Partial<Omit<Relation, 'id'>>} ShownUser
 *   ホストが見せているユーザー。詳しい形で受け取ったユーザーは、関係の項目を持つ。短い形（UserLite）のユーザーは、持たない（まだ分からない）
 * @typedef {{ id: string, follower: User }} FollowRequest
 *   届いたフォロー申請。id は、申請の id（ユーザーの id ではない）。follower は、申請したユーザー（短い形）
 */

/**
 * @typedef {object} Api サーバーとの通信。サーバーが断ったら、コアの断り（種類と、出どころの code・id）を投げる。通信できない・応答の形が違うときは、ふつうの例外
 * @property {(userId: string) => Promise<void>} follow following/create。鍵つきのユーザーには、申請になる（どちらになったかは、応答に無い）
 * @property {(userId: string) => Promise<void>} unfollow following/delete
 * @property {(userId: string) => Promise<void>} cancelRequest following/requests/cancel。自分が出した申請を取り消す
 * @property {(userId: string) => Promise<void>} acceptRequest following/requests/accept。userId は、申請したユーザー
 * @property {(userId: string) => Promise<void>} rejectRequest following/requests/reject。userId は、申請したユーザー
 * @property {(range: { limit: number, untilId: string | null }) => Promise<FollowRequest[]>} receivedRequests
 *   following/requests/list。新しい順。untilId は、申請の id で、それより古い分だけを返す
 * @property {(userId: string) => Promise<Relation>} relation users/show。詳しい形のユーザーから、関係と、鍵つきかを読む
 */

/**
 * @typedef {object} FollowInfra
 * @property {Api} api
 * @property {() => readonly ShownUser[]} shown ホストが、いま見せているユーザー（ユーザーの表示は、ホストから借りる）。詳しい形も、短い形も混ざる
 * @property {(userId: string, changed: () => void) => () => void} watch
 *   そのユーザーとの関係が変わった（フォローが成り立った・無くなった）と、サーバーから届いたら、changed を呼ぶ。返す関数で、やめる。
 *   いつ受け始め、いつやめるかは、コアが決める（見ているセッションが、そのユーザーとの関係を読んでいるあいだ）。受けない実行環境では、何もしない関数を返す
 * @property {() => boolean} alwaysConfirmFollow 利用者の設定「フォローの際常に確認する」（本家の alwaysConfirmFollow。既定は偽）
 * @property {() => Language} language 表示名の言語
 */

export {}
