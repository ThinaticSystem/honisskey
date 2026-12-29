/**
 * 動きの設定（本家の「アニメーション」）。組み立てる側（host/misskey.js）が、ホストの口（animation）を渡す。
 * 読むのは、部品が、動きを付けるとき（描くとき・窓を開閉するとき）
 */

/** @type {() => boolean} 動きの設定を読む関数。渡されるまでは、動かす */
let moving = () => true

/**
 * 動きの設定を読む関数を、受け取る。
 * @param {() => boolean} read 真なら、動かす
 */
export function followMotion(read) {
  moving = read
}

/** @returns {boolean} 動かすか */
export const moves = () => moving()
