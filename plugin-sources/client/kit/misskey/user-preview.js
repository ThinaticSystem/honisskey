/**
 * 顔に乗せると出る、利用者の紹介の窓。出すのはホストの口（userPreview。本家の v-user-preview と同じ窓・同じ間・同じ触り方）で、
 * ここは顔の根の要素に付け、描き直しで増やさず、利用者が替われば付け替える。行ごと消えた要素の窓は、ホストが閉じる（要素が文書に在るかを、ホストが見る）
 */

/** @typedef {(element: HTMLElement, userId: string) => () => void} UserPreviewPort */

/** @type {UserPreviewPort | null} */
let port = null
/** @type {WeakMap<HTMLElement, { userId: string, detach: () => void }>} */
const attached = new WeakMap()

/**
 * 組み立てる側（host/misskey.js）が、ホストの口を渡す。
 * @param {UserPreviewPort | undefined} attach
 */
export function followUserPreview(attach) {
  port = attach ?? null
}

/**
 * lit の ref に渡せる形（要素でない値は無視する）。
 * @param {Element | undefined} element 顔の根の要素
 * @param {string | null} userId 利用者でない顔は null（付いていれば外す）
 */
export function attachUserPreview(element, userId) {
  if (!(element instanceof HTMLElement)) return
  const now = attached.get(element)
  if (now?.userId === userId) return
  now?.detach()
  attached.delete(element)
  if (port !== null && userId !== null) attached.set(element, { userId, detach: port(element, userId) })
}
