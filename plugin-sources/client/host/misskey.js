/**
 * Misskey プラグイン用のホスト。ホストの口（adapter/misskey.contract.js の MisskeyHost。本家の frontend の側が作る）を受け取り、Misskey プラグインのアダプターを持つ入口を作る。
 * ページと、操作の成り行き（待ち・済んだ印・誤りの窓）を描くスタイルは、Misskey の見た目の部品（kit/misskey）。組み立てるのは、ここ（アダプターは、見た目の部品を知らない）。
 * ホストが描くアバターの上の置き場所に、印を描くのも、Misskey の部品（kit/misskey/avatar-mark.js）。部品は、ホストの、動きの設定に従う（ここで、読む関数を渡す）。
 * 短い名前や絵だけの口の吹き出しは、ホストの口（tooltip）が出す（kit/misskey/tooltip.js）。
 * 利用者のアバターと名前は本家の部品を借り、確かめ・誤り・待ちの窓もホストに出させる（kit/misskey/lent.js）。面を入れる要素に、どのプラグインの口かを覚えさせるのは、ここ。
 * ホストが描く、利用者のページの頭の置き場所に、ページへのリンクを描くのも、Misskey の部品（kit/misskey/attached.js）。
 * 端末の知らせと、通知の許可の求めも、Misskey の部品（kit/misskey/notification.js）。
 */
import { createHost } from 'msie'
import { misskeyPlugin } from '../adapter/misskey.js'
import { placePageLink } from '../kit/misskey/attached.js'
import { placeAvatarMarks } from '../kit/misskey/avatar-mark.js'
import { followMotion } from '../kit/misskey/motion.js'
import { misskeyNotifications } from '../kit/misskey/notification.js'
import { misskey } from '../kit/misskey/style.js'
import { followTooltip } from '../kit/misskey/tooltip.js'
import { lendTo } from '../kit/misskey/lent.js'

/**
 * @typedef {import('msie/core/host.js').Host} Host
 * @typedef {import('../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 */

/**
 * ホストの口から、入口を作る。アプリは、返った入口の register へ、定義と設定を渡す。
 * @param {MisskeyHost} host ホストの口
 * @returns {Host}
 */
export function install(host) {
  // この 2 つは、ホストが、どのプラグインにも同じ関数を渡すので、ライブラリに 1 つだけ持つ
  followMotion(host.animation)
  followTooltip(host.tooltip)
  return createHost([
    misskeyPlugin(host, {
      style: misskey,
      lend: (holder) => { lendTo(holder, host) },
      avatarMark: placeAvatarMarks,
      pageLink: placePageLink,
      notifier: misskeyNotifications(host),
    }),
  ])
}
