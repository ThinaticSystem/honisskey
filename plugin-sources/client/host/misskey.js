/**
 * Misskey プラグイン用のホスト。ホストの口（adapter/misskey.contract.js の MisskeyHost。本家の frontend の側が作る）を受け取り、
 * Misskey プラグインのアダプターを持つ入口を `globalThis.interactiveUi` へ置く。アプリ（プラグイン）のスクリプトより先に実行する。
 * 入口には、アプリのインフラ層へ差し出すもの（provided。接続の origin・token、言語、いまホストが見せているノート）を添える。
 * アプリの起動（core の start）が入口から読むのは、protocol と register だけなので、provided を読まないアプリは、ほかのホストに載ったときと同じに動く。
 * ホストが見せているノートは、メニューの差し込み口を通るときに控える（アダプターは、provided を知らない）。
 * ページと、操作の成り行き（待ち・済んだ印・誤りの窓）を描くスタイルは、Misskey の見た目の部品（kit/misskey）。組み立てるのは、ここ（アダプターは、見た目の部品を知らない）。
 * ホストが描くアバターの上の置き場所に、印を描くのも、Misskey の部品（kit/misskey/avatar-mark.js）。部品は、ホストの、動きの設定に従う（ここで、読む関数を渡す）。
 * 短い名前や絵だけの口の吹き出しは、ホストの口（tooltip）が在れば、ホストに出させる（kit/misskey/tooltip.js）。
 * 利用者の顔に乗せたときの紹介の窓も、ホストの口（userPreview）が在れば、ホストに出させる（kit/misskey/user-preview.js）。
 * ホストが描く、利用者のページの頭の置き場所に、ページへのリンクを描くのも、Misskey の部品（kit/misskey/attached.js）。
 * 端末の知らせと、通知の許可の求めも、Misskey の部品（kit/misskey/notification.js）。
 */
import { createHost } from '../core/index.js'
import { misskeyPlugin } from '../adapter/misskey.js'
import { placePageLink } from '../kit/misskey/attached.js'
import { placeAvatarMarks } from '../kit/misskey/avatar-mark.js'
import { followMotion } from '../kit/misskey/motion.js'
import { misskeyNotifications } from '../kit/misskey/notification.js'
import { misskey } from '../kit/misskey/style.js'
import { followTooltip } from '../kit/misskey/tooltip.js'
import { followUserPreview } from '../kit/misskey/user-preview.js'

/**
 * @typedef {import('../core/host.js').Host} Host
 * @typedef {import('../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {import('../adapter/misskey.contract.js').NotePointed} NotePointed
 * @typedef {import('../adapter/misskey.contract.js').Provided} Provided
 */

/**
 * 入口を作って `globalThis.interactiveUi` へ置く。すでに入口があれば置き換える。
 * @param {MisskeyHost} host ホストの口
 * @param {Pick<import('../adapter/misskey.js').Assembly, 'follow' | 'notifier'>} [ports] 成り行きを描くポートと、知らせのポートを、差し替えるとき（文書の無い所で動かすテスト）。省くと、Misskey の部品
 * @returns {Host & { readonly provided: Provided }}
 */
export function install(host, ports = {}) {
  /** @type {NotePointed | null} いちばん新しく、メニューで指されたノートと、その notes/state の答え */
  let pointed = null
  followMotion(host.animation)
  followTooltip(host.tooltip)
  followUserPreview(host.userPreview)
  const entry = Object.freeze({
    ...createHost([misskeyPlugin({
      ...host,
      noteMenu: (provide) => {
        host.noteMenu((opened) => {
          // 項目を求める前に控える（アプリのインフラ層が、項目を決める読みの中で、このノートと答えを使う）
          pointed = opened
          return provide(opened)
        })
      },
    }, { style: misskey, avatarMark: placeAvatarMarks, pageLink: placePageLink, notifier: misskeyNotifications(host.navigate), ...ports })]),
    provided: Object.freeze({
      origin: host.origin,
      token: host.token,
      language: host.language,
      shown: () => (pointed === null ? [] : [pointed]),
    }),
  })
  const globals = /** @type {Record<string, unknown>} */ (globalThis)
  globals.interactiveUi = entry
  return entry
}
