/**
 * Misskey プラグイン用のホスト。ホストの口（adapter/misskey.contract.js の MisskeyHost。本家の frontend の側が作る）を受け取り、
 * Misskey プラグインのアダプターを持つ入口を `globalThis.msie` へ置く。アプリ（プラグイン）のスクリプトより先に実行する。
 * 入口には、アプリのインフラ層へ差し出すもの（provided。接続の origin・token、言語、いまホストが見せているノート）を添える。
 * アプリの起動（core の start）が入口から読むのは、protocol と register だけなので、provided を読まないアプリは、ほかのホストに載ったときと同じに動く。
 * ホストが見せているノートは、メニューの差し込み口を通るときに控える（アダプターは、provided を知らない）。
 * ページと、操作の成り行き（待ち・済んだ印・誤りの窓）を描くスタイルは、Misskey の見た目の部品（kit/misskey）。組み立てるのは、ここ（アダプターは、見た目の部品を知らない）。
 * ホストが描くアバターの上の置き場所に、印を描くのも、Misskey の部品（kit/misskey/avatar-mark.js）。部品は、ホストの、動きの設定に従う（ここで、読む関数を渡す）。
 * 短い名前や絵だけの口の吹き出しは、ホストの口（tooltip）が在れば、ホストに出させる（kit/misskey/tooltip.js）。
 * 利用者のアバターと名前は本家の部品を借り、確かめ・誤り・待ちの窓とトーストもホストに出させる（kit/misskey/lent.js）。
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
import { followWindows, lendTo } from '../kit/misskey/lent.js'

/**
 * @typedef {import('msie/core/host.js').Host} Host
 * @typedef {import('../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {import('../adapter/misskey.contract.js').NotePointed} NotePointed
 * @typedef {import('../adapter/misskey.contract.js').Provided} Provided
 */

/**
 * ホストの口のうち、置く先の要素を渡すものを包み、要素ごとに、このプラグインの部品の口（part）とヒントの保存（tips）を覚える。
 * ライブラリは、全部のプラグインで 1 つなので、どのプラグインの物かは、要素から決める
 * @param {MisskeyHost} host
 * @returns {MisskeyHost}
 */
function lending(host) {
  /** @template {{ mount: (container: Element) => () => void }} T @param {T} surface @returns {T} */
  const lent = (surface) => ({ ...surface, mount: (/** @type {Element} */ container) => {
    lendTo(container, host)
    return surface.mount(container)
  } })
  return {
    ...host,
    page: (page) => { host.page(lent(page)) },
    persistent: (surface) => host.persistent(lent(surface)),
    widget: (widget) => host.widget(lent(widget)),
    ...(host.timelineButton === undefined ? {} : { timelineButton: (button) => host.timelineButton(lent(button)) }),
  }
}

/**
 * 入口を作って `globalThis.msie` へ置く。すでに入口があれば置き換える。
 * @param {MisskeyHost} host ホストの口
 * @param {Pick<import('../adapter/misskey.js').Assembly, 'follow' | 'notifier'>} [ports] 成り行きを描くポートと、知らせのポートを、差し替えるとき（文書の無い所で動かすテスト）。省くと、Misskey の部品
 * @returns {Host & { readonly provided: Provided }}
 */
export function install(host, ports = {}) {
  /** @type {NotePointed | null} いちばん新しく、メニューで指されたノートと、その notes/state の答え */
  let pointed = null
  followMotion(host.animation)
  followTooltip(host.tooltip)
  followWindows(host.dialog, host.toast)
  const entry = Object.freeze({
    ...createHost([
      misskeyPlugin(
        {
          ...lending(host),
          noteMenu: (provide) => {
            host.noteMenu((opened) => {
              // 項目を求める前に控える（アプリのインフラ層が、項目を決める読みの中で、このノートと答えを使う）
              pointed = opened
              return provide(opened)
            })
          },
        },
        {
          style: misskey,
          avatarMark: placeAvatarMarks,
          pageLink: placePageLink,
          notifier: misskeyNotifications(host.navigate, () => host.user()?.id ?? null),
          ...ports,
        },
      ),
    ]),
    provided: Object.freeze({
      origin: host.origin,
      token: host.token,
      language: host.language,
      shown: () => (pointed === null ? [] : [pointed]),
    }),
  })
  const globals = /** @type {Record<string, unknown>} */ (globalThis)
  globals.msie = entry
  return entry
}
