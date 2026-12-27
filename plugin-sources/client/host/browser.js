/**
 * ブラウザー用のホスト。dom と webmcp のアダプターを持つ入口を `globalThis.interactiveUi` へ置く。
 * アプリのスクリプトより先（document の開始時）に実行する。body がまだ無くても登録を受けられ、描くのは文書の準備ができてから（待つのは dom アダプター）。
 * 二つのアダプターは同じ定義へ接続するので、画面で操作した結果は、ツールからも読める。
 * `document.modelContext` も `navigator.modelContext` も無いブラウザーでは、webmcp を飛ばして画面だけを描く。
 */
import { createHost } from '../core/index.js'
import { dom } from '../adapter/dom.js'
import { webmcp } from '../adapter/webmcp.js'

/**
 * @typedef {import('../core/host.js').Host} Host
 * @typedef {import('../adapter/webmcp.js').Diagnostic} Diagnostic
 * @typedef {import('../adapter/webmcp.js').ModelContext} ModelContext
 */

/**
 * 入口を作って `globalThis.interactiveUi` へ置く。すでに入口があれば置き換える。
 * @param {object} [options]
 * @param {(() => string | null) | null} [options.identify] 身元を返すポート。画面とツールの両方に使う。無ければ身元なし
 * @param {(diagnostic: Diagnostic) => void} [options.report] ツールの登録し直しの失敗の報告先。無ければコンソールの警告
 * @param {Element | null} [options.container] 描く先。無ければ document.body
 * @param {string} [options.styles] 既定のスタイルと差し替える CSS
 * @param {ModelContext | null} [options.modelContext] ツールの登録先。無ければ document.modelContext、それも無ければ navigator.modelContext
 * @param {number} [options.maxInputBytes] ツールの入力の上限（JSON の UTF-8 のバイト数）
 * @param {number} [options.maxResultBytes] ツールの結果の上限（JSON の UTF-8 のバイト数）
 * @returns {Host}
 */
export function install({
  identify = null,
  report = (diagnostic) => { console.warn(`[interactive-ui] ${diagnostic.adapter}: ${diagnostic.subject}: ${diagnostic.message}`) },
  container = null,
  styles,
  modelContext = null,
  maxInputBytes,
  maxResultBytes,
} = {}) {
  const host = createHost([
    dom({ container, identify, styles }),
    webmcp({ modelContext, identify, report, maxInputBytes, maxResultBytes }),
  ])
  const globals = /** @type {Record<string, unknown>} */ (globalThis)
  globals.interactiveUi = host
  return host
}
