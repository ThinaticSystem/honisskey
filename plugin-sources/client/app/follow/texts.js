/**
 * フォローの文言。日本語と英語。
 * 本家（Misskey 2026.9.0 の locales）の文言と同じにしたのは、follow・unfollow・sideRequested（followRequestPending）・sideFollowing（youFollowing）・
 * isFollowed（followsYou）・received（_followRequest.recieved）・noRequests（noFollowRequests）・accept・reject と、確かめの問いの4つ
 * （followConfirm・unfollowConfirm・cancelFollowRequestConfirm・rejectFollowRequestConfirm。名前が入る）。ほかは、この試作で書いた。
 */

/**
 * @typedef {'ja' | 'en'} Language
 * @typedef {typeof TEXTS['ja']} Texts
 */

export const TEXTS = Object.freeze({
  ja: {
    userId: 'ユーザーID',
    name: '名前',
    username: '利用者名',
    isLocked: '鍵つき',
    isFollowed: 'フォローされています',
    side: 'フォローの側',
    sideNotFollowing: 'フォローしていない',
    sideRequested: 'フォロー許可待ち',
    sideFollowing: 'フォロー中',
    requestId: '申請ID',
    follower: '申請したユーザー',
    request: 'フォロー申請',
    user: 'ユーザー',
    users: 'ユーザー',
    usersPurpose:
      'いま見えているユーザー。フォローする相手は、ここか、受け取った申請から指す。関係の項目は、見せ始めたときの値（短い形で届いたユーザーには、無い）',
    relation: 'ユーザーとの関係',
    relationPurpose: 'ユーザーとの、いまの関係（フォローの側・フォローされているか）と、鍵つきか。サーバーから読む',
    follow: 'フォロー',
    followPurpose:
      'フォローしていないユーザーを、フォローする。鍵つきのユーザーには、申請になる（相手が、すぐに受ける設定なら、フォローになる。どちらになったかは、サーバーの応答に無い）',
    /** @param {string} name 相手の名前 */
    followConfirm: (name) => `${name}をフォローしますか？`,
    unfollow: 'フォロー解除',
    unfollowPurpose: 'フォロー中のユーザーの、フォローを外す',
    /** @param {string} name 相手の名前 */
    unfollowConfirm: (name) => `${name}のフォローを解除しますか？`,
    cancel: 'フォロー申請の取り消し',
    cancelPurpose: 'フォロー許可待ちのユーザーへ出した、フォロー申請を取り消す',
    /** @param {string} name 相手の名前 */
    cancelConfirm: (name) => `${name}へのフォロー申請をキャンセルしますか？`,
    received: '受け取った申請',
    receivedPurpose: '届いたフォロー申請。新しい順',
    noRequests: 'フォロー申請はありません',
    accept: '許可',
    acceptPurpose: '届いたフォロー申請を受ける',
    reject: '拒否',
    rejectPurpose: '届いたフォロー申請を断る',
    /** @param {string} name 申請したユーザーの名前 */
    rejectConfirm: (name) => `${name}からのフォロー申請を拒否しますか？`,
  },
  en: {
    userId: 'User ID',
    name: 'Name',
    username: 'Username',
    isLocked: 'Locked',
    isFollowed: 'Follows you',
    side: 'Follow side',
    sideNotFollowing: 'Not following',
    sideRequested: 'Follow request pending',
    sideFollowing: 'Followed',
    requestId: 'Request ID',
    follower: 'Requester',
    request: 'Follow request',
    user: 'User',
    users: 'Users',
    usersPurpose:
      'Users currently shown. Point at a user here, or in the received requests, to follow. The relation fields are the values from when each user was ' +
        'first shown (absent for users received in the short form)',
    relation: 'Relation with the user',
    relationPurpose: 'The current relation with the user (the follow side, whether they follow you) and whether they are locked, read from the server',
    follow: 'Follow',
    followPurpose:
      'Follow a user you do not follow. For a locked user this becomes a request (or a follow, if they accept at once; the server response does not say which)',
    /** @param {string} name 相手の名前 */
    followConfirm: (name) => `Are you sure that you want to follow ${name}?`,
    unfollow: 'Unfollow',
    unfollowPurpose: 'Unfollow a followed user',
    /** @param {string} name 相手の名前 */
    unfollowConfirm: (name) => `Are you sure you want to unfollow ${name}?`,
    cancel: 'Cancel follow request',
    cancelPurpose: 'Cancel the follow request you sent to a user with a pending request',
    /** @param {string} name 相手の名前 */
    cancelConfirm: (name) => `Are you sure that you want to cancel your follow request to ${name}?`,
    received: 'Received request',
    receivedPurpose: 'The follow requests sent to you, newest first',
    noRequests: 'You don\'t have any pending follow requests',
    accept: 'Accept',
    acceptPurpose: 'Accept the follow request',
    reject: 'Reject',
    rejectPurpose: 'Reject the follow request',
    /** @param {string} name 申請したユーザーの名前 */
    rejectConfirm: (name) => `Are you sure that you want to reject the follow request from ${name}?`,
  },
})
