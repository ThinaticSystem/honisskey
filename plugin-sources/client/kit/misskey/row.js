/**
 * Misskey の見た目の部品のうち、行（中身に、絵を持つもの）と、行を中身に持つ一覧の項目。要件の種類と、要件の事実だけで選ばれる（style.js）。
 * 操作の並びは actions.js、絵と名前は face.js。本家の Vue の部品は、動かしていない。
 *
 * - 行（もの）: 中身に、絵を持つもの。絵・呼び名・残りの項目・操作を、1 行に並べる。入力のある操作を持つものは、操作を、中身の下に、縦に並べる。記事（article）には、しない（本家の、利用者の行は、ただの箱）
 *   - 自分のページの場所（項目の役が url）を持つものは、絵を、そこへのリンクにする（名前は、見分ける名 = 項目の役が identifier。無ければ、ものの呼び名。face.js の avatar）
 * - 行の項目（一覧の項目）: 中身が、行（絵を持つもの）の項目。フォーカスを止めない（止まるのは、行の中の口）
 *   - 項目は、役（絵は、行の頭に。自分のページの場所は、絵のリンクに）と、値の種類で置く: 見分ける項目・呼び名と同じ文字・いまの側が操作に出ている事実は、出さない。
 *     値の無い項目は、出さない。真偽は、真のときだけ、表示名を、お知らせの箱で出す（調子が警告なら、注意の色）。アバターの印になる真偽（Misskey の語彙の avatarMark）は、絵の印が言うので、箱にしない。
 *     文字は、そのまま（表示名は、title）。
 *     見分ける名（役が identifier）は、書かれたまま（本家の MkAcct。呼び名と同じ文字でも、出す）。
 *     値を埋める文言を持つ数は、その文（Misskey の語彙の絵が付いていれば、文の手前に）。ほかは、表示名と値
 */
import { actionsOf } from './actions.js'
import { avatar, faceOf, handle, nameOf, userIdOf, userPictureAsText } from './face.js'
import { drawnIcon, notice } from './mark.js'
import { avatarMarkOf, waitOf } from './vocabulary.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').ThingRequirement} ThingRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * 行に出す、残りの項目。
 * @param {ThingRequirement} requirement
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @returns {unknown[]}
 */
export function factsOf(requirement, tools) {
  const { html } = tools
  if (requirement.content.form !== 'pairs') return []

  // いまの側が決まっている、排他な操作の組の事実は、操作が言っている
  const told = new Set((requirement.exclusive ?? []).flatMap((set) => (set.current === null ? [] : [set.label])))
  return requirement.content.pairs.flatMap((pair) => {
    const { content } = pair
    // 絵と、自分のページの場所は、行の頭の絵が持つ
    if (content.form === 'image' || content.form === 'link' || content.form === 'empty' || told.has(pair.term) || userPictureAsText(pair)) return []
    // アバターの印になる真偽は、行の頭の絵の印が言っている（文では、繰り返さない）。待ちの事実は、口が言う
    if (content.form === 'boolean') {
      return content.value && avatarMarkOf(pair) === null && !waitOf(pair) ? [notice(pair.tone === 'warning' ? 'warn' : 'info', pair.term, tools)] : []
    }

    // 値を埋める文言を持つ数は、その文。語彙の絵は、文の手前に
    if (pair.valueText !== undefined) return [html`<div class="mk-row-fact">${drawnIcon(pair, tools)}${pair.valueText}</div>`]
    // 見分ける名は、書かれたまま（本家の MkAcct）
    if (pair.itemprop === 'identifier' && content.form === 'text') return [html`<div class="mk-row-sub"><span>${handle(content.text, tools)}</span></div>`]

    // 文字（作者や、ほかの利用者が書いたもの）は、そのまま。見分ける項目と、呼び名と同じ文字は、繰り返さない
    if (content.form === 'text') return content.text === requirement.key || content.text === requirement.name
        ? []
        : [html`<div class="mk-row-sub" title=${pair.term}>${content.text}</div>`]

    // 数と、選択肢の表示名と、時刻は、表示名と値
    if (content.form === 'plain' || content.form === 'dateTime') {
      return [html`<div class="mk-row-fact"><span class="mk-row-term">${pair.term}</span> <span>${content.text}</span></div>`]
    }

    // NOTE: shortcut: 入れ子の値（組・並び・中のもの）は、行には出さない。そういう項目を持つ「絵のあるもの」を通すときに、出し方を決める
    return []
  })
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'thing'>} */
export const misskeyRow = {
  tag: 'honiplug-row',
  render: (requirement, tools) => {
    const { html, nothing } = tools
    const { name, content } = requirement
    const { drawn, stacked } = actionsOf(requirement, tools)
    return html`<div class=${stacked ? 'mk-row mk-row-stacked' : 'mk-row'}>
      ${avatar(faceOf(content), name, tools, { userId: userIdOf(requirement), preview: true })}
      <div class="mk-row-body">
        <div id=${requirement.id} class="mk-row-facts">
          ${name === undefined ? nothing : html`<div class="mk-row-name" title=${requirement.kind ?? nothing}><span>${nameOf(requirement, tools)}</span></div>`}
          ${factsOf(requirement, tools)}
        </div>
        ${stacked ? drawn : nothing}
      </div>
      ${stacked ? nothing : drawn}
    </div>`
  },
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'item'>} */
export const misskeyRowItem = {
  tag: 'honiplug-row-item',
  // 行（絵のあるもの）の項目には、フォーカスを止めない（本家の、利用者の行と同じ。止まるのは、行の中の口）
  render: (requirement, { html, nothing, draw }) =>
    html`<div class="mk-panel" aria-current=${requirement.current ? 'true' : nothing}>${draw(requirement.content)}</div>`,
}

/**
 * 面の影の木に入る CSS（行）。写した本家の決まり:
 * - 入力のある行の中の、縦に並べた部品のあいだ: style.scss の ._gaps_s（10px）
 * - 行: 絵は components/global/MkAvatar.vue の .root（絵のリンクが、絵と同じ大きさの箱。行の高さは 16px）。行の口は MkButton の rounded・small（幅の下限 100px）
 * - 行に並ぶ、入力の無い操作の口（本家に、相手のページの 1 つの口を超える並びは無い）: 同じ幅で、8px あける。行が置かれる箱（面）の幅が 500px 以上なら横 1 列、
 *   狭ければ縦 1 列（画面の幅ではなく、箱の幅。ウィジェットや小窓の中でも、同じ決まり）
 */
export const ROW_CSS = `
.mk-row { display: flex; align-items: center; gap: 12px; }
.mk-row-stacked { align-items: flex-start; gap: 16px; }
.mk-row > :is(.mk-avatar-link, .mk-avatar-box, .mk-lent-face) { margin-block-start: 8px; }
.mk-row-stacked > :is(.mk-avatar-link, .mk-avatar-box, .mk-lent-face) { margin: 16px 8px 0; }
.mk-row-stacked > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { inline-size: 64px; block-size: 64px; }
.mk-row-stacked > .mk-lent-face { inline-size: 64px; block-size: 64px; }
.mk-row-body { flex: 1; min-inline-size: 0; }
.mk-row-stacked > .mk-row-body, .mk-row-stacked .mk-row-facts, .mk-row-stacked .mk-row-actions { display: flex; flex-direction: column; gap: 10px; }
.mk-row .mk-row-facts:not(:has(> *)) { display: none; }
.mk-row:not(.mk-row-stacked) > .mk-row-actions { display: flex; flex-direction: column; align-items: stretch; gap: 8px; flex-shrink: 0; }
.mk-row:not(.mk-row-stacked) > .mk-row-actions > :not(.mk-away) { display: flex; }
.mk-row:not(.mk-row-stacked) > .mk-row-actions > :not(.mk-away) > * { flex: 1; display: flex; }
.mk-row:not(.mk-row-stacked) > .mk-row-actions form { flex: 1; }
.mk-row:not(.mk-row-stacked) > .mk-row-actions button { inline-size: 100%; box-sizing: border-box; }
@container (min-width: 500px) { .mk-row:not(.mk-row-stacked) > .mk-row-actions { flex-direction: row; align-items: center; } }
.mk-row-actions > .mk-away { position: absolute; }
.mk-row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-row-sub { font-size: 0.85em; opacity: 0.7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-row-fact { font-weight: bold; color: var(--MI_THEME-accent); }
.mk-row > .mk-row-actions button {
  display: block; inline-size: max-content; min-inline-size: 100px; min-block-size: 0; padding: 6px 12px; border: none; border-radius: 999px; font: inherit; \
font-size: 90%; text-align: center; cursor: pointer;
  color: var(--MI_THEME-fgOnPanel, inherit); background: var(--MI_THEME-buttonBg); transition: background 0.1s ease;
}
.mk-row > .mk-row-actions button:not(:disabled):hover { background: var(--MI_THEME-buttonHoverBg); }
.mk-row > .mk-row-actions button:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-row > .mk-row-actions button.mk-gradate { color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); font-weight: bold; }
.mk-row > .mk-row-actions button.mk-gradate:not(:disabled, [aria-disabled="true"]):is(:hover, :active) { \
background: hsl(from var(--MI_THEME-accent) h s calc(l + 5)); }
`
