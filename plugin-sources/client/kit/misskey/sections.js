/**
 * Misskey の見た目の部品のうち、節の並び。要件の種類と、要件の事実だけで選ばれる（style.js）。
 * 本家の MkInfo と、共通の決まり（style.scss の _panel・_gaps）の寸法・余白を写した。本家の Vue の部品は、動かしていない。
 *
 * - 節の並び（面）: 面に、状態が 2 つ以上あるとき。状態ごとに、題の付いた箱（節）にして、縦に並べる。状態の補助の説明は、箱の手前に、ヒントの箱として出す
 *   （閉じると、その端末では、もう出さない。「…」の口から、全てのヒントを隠せる）。どの状態も、まだ読めていないあいだは、待ちの印 1 つだけを出す。
 *   状態が 1 つだけの面は、ここでは描かない（題は、ホストのページの枠が持つ）
 *   - どの状態も、作者の、同じ出どころの断りで読めないとき（機能の全体が、いまは使えない）は、面の全部を、その断りの知らせ 1 つに替える（ヒントも、節の題も、出さない）
 *   - 作者の断りで読めない状態は、題の付いた箱にせず、その知らせだけを出す（本家は、節を、お知らせの箱 1 つに替える）
 *   - 呼び出し元に、読むことが許されていない状態（読める条件が、呼び出し元のせいで偽。コアが、読みに行かずに断る = 断りの種類が not_permitted）は、節ごと、出さない
 *     （本家は、できない人には、その節を見せない。できないことも、伝えない。行の、許されていない操作の口を出さないのと、同じ決まり）。補助の説明のヒントは、出す
 *   - 事実だけの状態（値の形が、真偽の項目だけを持つ組）は、題の付いた箱にせず、真の事実の表示名を、お知らせの箱で出す（本家の MkInfo。行の、真偽の項目と、同じ出し方）。
 *     真の事実が無ければ、何も出さない（場所も取らない）
 */
import { tip, tipWatch } from './tip.js'
import { notice, spinner } from './mark.js'
import { forbidden, stillWaiting } from './parts.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').StateRequirement} StateRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * @param {StateRequirement} state
 * @returns {string | null} 作者の断りで読めない状態なら、その断りの出どころ（サーバーの断りの名前。無ければ、断りの種類と文言）。読めているか、ほかの失敗なら null
 */
function authoredRefusal({ body }) {
  if (body.type !== 'failure' || body.refusal === undefined || (body.refusal.code !== 'unavailable' && body.refusal.code !== 'not_permitted')) return null
  return body.refusal.origin?.code ?? `${body.refusal.code}:${body.message}`
}

/**
 * @param {StateRequirement} state
 * @returns {boolean} 事実だけの状態（値の形が、真偽の項目だけを持つ組）か。形で決める（まだ読めていないあいだも、同じ答え）。一覧・もの・文字や数を持つ組は、偽
 */
function factsOnly({ body }) {
  if (body.type !== 'value') return false

  /** @param {import('msie/core/shape.js').Shape} shape @returns {import('msie/core/shape.js').Shape} 省ける値の、中の形 */
  const inner = (shape) => (shape.kind === 'optional' ? inner(shape.inner) : shape)
  const shape = inner(body.shape)
  return (
    shape.kind === 'object' && shape.entity === undefined && shape.fields.length > 0 && shape.fields.every((field) => inner(field.shape).kind === 'boolean')
  )
}

/**
 * 事実だけの状態の、真の事実。表示名を、お知らせの箱で出す（行の、真偽の項目と同じ出し方。調子が警告なら、注意の色）。
 * @param {StateRequirement} state 事実だけの状態
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown[]} 真の事実が無いか、まだ読めていなければ、空
 */
function factNotices({ body }, tools) {
  if (body.type !== 'value' || body.content.form !== 'pairs') return []
  return body.content.pairs.flatMap((pair) =>
    pair.content.form === 'boolean' && pair.content.value ? [notice(pair.tone === 'warning' ? 'warn' : 'info', pair.term, tools)] : [],
  )
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'surface'>} */
export const misskeySections = {
  tag: 'honiplug-sections',
  render: (requirement, tools) => {
    const { html, repeat, draw } = tools
    const states = requirement.children.flatMap((child) => (child.type === 'state' ? [child] : []))
    // どの状態も、まだ読めていないあいだは、ヒントも、節の題も出さずに、待ちの印 1 つ（本家のページは、設定が読めるまで、MkLoading だけを出す）。
    // 呼び出し元に許されていない状態は、読まれないので、数えない（どれも許されていなければ、待たずに、ヒントだけ）
    const readable = states.filter((state) => !forbidden(state))
    if (readable.length > 0 && readable.every(stillWaiting)) return spinner(tools)

    // どの状態も、作者の、同じ出どころの断りで読めないとき（機能の全体が、いまは使えない）は、その知らせ 1 つだけ（描くのは、状態の部品。同じ知らせなので、1 つめを出す）
    const [first] = states
    if (first !== undefined && authoredRefusal(first) !== null && states.every((state) => authoredRefusal(state) === authoredRefusal(first))) return draw(first)
    return html`<div class="mk-gaps">
      ${tipWatch(tools)}
      ${states.map((state) => tip(state, tools))}
      ${repeat(
        requirement.children.filter((child) => child.type !== 'state' || !forbidden(child)),
        (child) => child.id,
        (child) =>
          child.type !== 'state' || authoredRefusal(child) !== null
            ? draw(child)
            : // 事実だけの状態は、題の付いた箱にせず、真の事実の表示名を、お知らせの箱で出す。真の事実が無ければ（まだ読めていないあいだも）、何も出さない
              factsOnly(child)
              ? factNotices(child, tools)
              : html`<section class="mk-panel mk-section" aria-labelledby="${child.id}-title">
        <h2 class="mk-section-title" id="${child.id}-title">${child.name}</h2>
        ${draw(child)}
      </section>`,
      )}
    </div>`
  },
}

/** 面の影の木に入る CSS（節）。節どうしのあいだは、style.scss の ._gaps（--MI-margin。parts.js の .mk-gaps） */
export const SECTIONS_CSS = `
.mk-section { margin: 0; padding: 20px; overflow: visible; }
.mk-section-title { margin: 0 0 16px; padding: 0; border: 0; font-size: 1em; font-weight: bold; line-height: inherit; }
.mk-section .mk-gaps { gap: 12px; }
.mk-section .mk-panel { background: none; border-radius: 0; overflow: visible; }
.mk-section .mk-panel > honiplug-value { padding: 0; font-size: 1em; }
.mk-section .mk-loading { padding: 16px; }
.mk-section .mk-result { padding: 0; text-align: start; font-size: 0.9em; }
.mk-section .mk-result .mk-mark { display: none; }
`
