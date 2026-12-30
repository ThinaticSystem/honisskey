/**
 * 定義 1 つを登録する間に、差し込み口ごとの file が共に使う物の型。
 *
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {object} Assembly 組み立てる側（host/misskey.js）が渡すもの
 * @property {import('msie/adapter/dom.style.js').Style} [style] 面を描くスタイル。省くと、dom アダプターの既定
 * @property {(holder: Element) => void} [lend] 面を入れる要素に、ホストの口を覚えさせるポート（面の部品が、このプラグインの窓と部品を借りるため）
 * @property {(container: Element, marked: readonly import('./parts.contract.js').Marked[]) => () => void} [avatarMark]
 *   アバターの上の要素に、印を描くポート。返るのは、外す関数。省くと、置き場所へ登録しない
 * @property {(container: Element, link: import('./parts.contract.js').PageLink) => () => void} [pageLink] 置く先の要素の頭に、リンクを足すポート。返るのは、外す関数。省くと、描かない
 * @property {import('./parts.contract.js').Notifier} [notifier] 省くと、設定 notification は、確かめるだけ
 * @typedef {object} Registration
 * @property {Definition} definition
 * @property {readonly import('msie/core/app.js').View[]} views 登録のときの describe() の結果
 * @property {import('msie/core/app.js').Caller} who 登録のときの利用者。ログインしていなければ、identity が null
 * @property {() => string | null} identify いまの利用者の id
 * @property {import('./reading.js').Watch} watch 状態を、読んで、見続ける口
 * @property {(definition: Definition) => Definition} surfaced 面に出す定義に、操作の前の手順（通知の許可の求め）を挟む
 * @property {import('../misskey.contract.js').MisskeyHost} host
 * @property {Assembly} assembly
 */

export {}
