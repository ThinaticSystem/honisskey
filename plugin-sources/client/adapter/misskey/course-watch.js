/**
 * 面で始めた操作の成り行き（実行と、それが出させた窓）が、まだ残っているかを見る。
 * 置く先の要素が消えた面を、成り行きが終わるまで生かすのに使う（user-surface.js・kept-surface.js）。
 */
import { WINDOW_OPEN } from './parts.contract.js'

/** @typedef {import('msie/core/app.js').Session} Session */

/** 成り行きが終わったかを、見に行く間隔 */
const COURSE_POLL_IN_MS = 100

/** @param {HTMLElement} holder 面を入れる要素 */
export function watchCourse(holder) {
  /** 実行の途中の操作の数 */
  let flights = 0
  const running = () => flights > 0
  const remains = () => running() || hasOpenWindow(holder)
  return {
    running,
    remains,
    /**
     * 実行を、数えるセッション（読みと覚えは、同じ）
     * @param {Session} session
     * @param {{ began?: () => void, landed?: () => void }} [told] 始まりと、最後の答えが来たことを聞く関数
     * @returns {Session}
     */
    counted: (session, { began, landed } = {}) => ({
      ...session,
      invoke: (...given) => (async function* following() {
        flights += 1
        began?.()
        let arrived = false

        const arrive = () => {
          if (arrived) return
          arrived = true
          flights -= 1
          landed?.()
        }

        try {
          for await (const element of session.invoke(...given)) {
            // 最後の答えは、面が描く前に、途中でなくす
            if (element.last) arrive()
            yield element
          }
        } finally {
          arrive()
        }
      })(),
    }),
    /** @param {() => void} settled 成り行きが終わったときに、1 度呼ぶ @returns {() => void} 待つのをやめる関数 */
    whenSettled: (settled) => {
      const polling = setInterval(() => {
        // 面が描き直しを控えている間は、まだ出ていない窓が在りうる
        if (remains() || /** @type {{ isUpdatePending?: boolean } | null} */ (holder.firstElementChild)?.isUpdatePending === true) return
        clearInterval(polling)
        settled()
      }, COURSE_POLL_IN_MS)

      return () => { clearInterval(polling) }
    },
  }
}

/**
 * @param {Element | ShadowRoot} root
 * @returns {boolean} その中（影の木の中も）に、出させている窓が在るか
 */
function hasOpenWindow(root) {
  for (const element of root.querySelectorAll('*')) {
    if (element.hasAttribute(WINDOW_OPEN) || (element instanceof HTMLDialogElement && element.open)) return true
    if (element.shadowRoot !== null && hasOpenWindow(element.shadowRoot)) return true
  }

  return false
}
