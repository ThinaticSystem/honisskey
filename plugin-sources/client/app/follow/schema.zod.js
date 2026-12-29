/**
 * フォローのスキーマ（zod）。文言を受け取ってスキーマを返す関数の集まり（表示名が言語で変わるので、favorite と同じ書き方）。
 * ユーザーは、もの。届いたフォロー申請も、もの で、中に、申請したユーザーを持つ（ものの中のもの）。
 * 自分との関係（フォローの側・フォローされているか）と、鍵つきかは、ユーザーの、別の形（relation）。ユーザーごとに、あとから読めて、外から変わる。
 * ホストが、詳しい形で見せているユーザーは、はじめから、その値を持っている（shownUser。関係の項目を、持つことも、持たないこともある形）。
 */
import { z } from 'zod'
import { choice, entity, fields, id } from 'msie/schema/zod.js'

/** @typedef {import('./texts.js').Texts} Texts */

/** @param {string} title 言語の名前は、その言語自身で書く */
export const language = (title) => choice(title, { ja: '日本語', en: 'English' })

/** @param {Texts} t ユーザーの項目（関係を除く） */
const userFields = (t) => ({
  id: id(t.userId),
  name: z.string().meta({ title: t.name }),
  username: z.string().meta({ title: t.username }),
})

/** @param {Texts} t ユーザーの、関係の項目。フォローの側は、3つの値のどれか1つ（真偽ではない） */
const relationFields = (t) => ({
  side: choice(t.side, { notFollowing: t.sideNotFollowing, requested: t.sideRequested, following: t.sideFollowing }),
  isFollowed: z.boolean().meta({ title: t.isFollowed }),
  isLocked: z.boolean().meta({ title: t.isLocked }),
})

/** @param {Texts} t ユーザー。呼び名は、名前と、利用者名 */
export const user = (t) => entity('user', fields(userFields(t)).meta({ title: t.user }), { name: (found) => `${found.name}（@${found.username}）` })

/** @param {Texts} t ユーザーの、別の形。自分との関係と、鍵つきか */
export const relation = (t) => entity(user(t), fields({ id: id(t.userId), ...relationFields(t) }))

/** @param {Texts} t ホストが見せているユーザー。関係の項目は、詳しい形で受け取ったユーザーだけが持つ */
export const shownUser = (t) => {
  const { side, isFollowed, isLocked } = relationFields(t)
  return entity(
    user(t),
    fields({ ...userFields(t), side: side.optional(), isFollowed: isFollowed.optional(), isLocked: isLocked.optional() }).meta({ title: t.user }),
  )
}

/** @param {Texts} t 届いたフォロー申請の一覧。見分ける項目は、申請の id（ユーザーの id ではない）。呼び名は、申請したユーザーの名前 */
export const followRequestList = (t) =>
  z.array(
    entity('followRequest', fields({ id: id(t.requestId), follower: user(t).meta({ title: t.follower }) }).meta({ title: t.request }), {
      name: (found) => `${found.follower.name}（@${found.follower.username}）`,
    }),
  )
