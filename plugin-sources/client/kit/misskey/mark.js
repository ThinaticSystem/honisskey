/**
 * Misskey の印（回る印・お知らせと誤りの印・書体の絵・語彙の絵）と、ボタンの CSS。どの部品も使う。
 * 図は、本家の MkLoading・MkSystemIcon の SVG を写した。書体の絵（ti-…）は、本家のページが、もう読み込んでいる書体（tabler-icons）の字を、そのまま使う。
 */
import { iconOf } from './vocabulary.js'

/**
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * 回る印（本家の MkLoading の図）。
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @param {string | null} [label] 読み上げの名前。省くと、飾りとして、支援技術から隠す（意味は、まわりが持つ）
 * @returns {unknown}
 */
export const spinner = (
  { html, nothing },
  label = null,
) => html`<div class="mk-loading" role=${label === null ? nothing : 'img'} aria-label=${label ?? nothing} aria-hidden=${label === null ? 'true' : nothing}><div>
  <svg class="mk-loading-bg" viewBox="0 0 168 168"><g transform="matrix(1.125,0,0,1.125,12,12)"><circle cx="64" cy="64" r="64" fill="none" \
stroke="currentColor" stroke-width="21.33"/></g></svg>
  <svg class="mk-loading-fg" viewBox="0 0 168 168"><g transform="matrix(1.125,0,0,1.125,12,12)"><path d="M128,64C128,28.654 99.346,0 64,0C99.346,0 128,28.654 \
128,64Z" fill="none" stroke="currentColor" stroke-width="21.33"/></g></svg>
</div></div>`

/**
 * 印（本家の MkSystemIcon の図）。飾りなので、支援技術からは隠す（意味は、隣の文が持つ）。
 * @param {'info' | 'warn' | 'error'} type
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown}
 */
export const mark = (type, { html }) =>
  type === 'info'
    ? html`<svg class="mk-mark mk-mark-info" viewBox="0 0 160 160" aria-hidden="true"><path d="M80,108L80,72"/><path d="M80,52L80,52"/><circle cx="80" \
cy="80" r="56"/></svg>`
    : type === 'warn'
      ? html`<svg class="mk-mark mk-mark-warn" viewBox="0 0 160 160" aria-hidden="true"><path d="M80,64L80,88"/><path d="M80,108L80,108"/><path \
d="M92,28L144,116C148.709,124.65 144.083,135.82 136,136L24,136C15.917,135.82 11.291,124.65 16,116L68,28C73.498,19.945 86.771,19.945 92,28Z"/></svg>`
      : html`<svg class="mk-mark mk-mark-error" viewBox="0 0 160 160" aria-hidden="true"><path d="M63,63L96,96"/><path d="M96,63L63,96"/><circle cx="80" \
cy="80" r="56"/></svg>`

/**
 * お知らせの箱（本家の MkInfo）。絵は、飾り（意味は、文が持つ）。役割は、付けない（本家と同じ。読み上げは、文字として読まれる）。
 * @param {'info' | 'warn'} type
 * @param {unknown} body 文
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown}
 */
export const notice = (type, body, { html }) => html`<div class=${type === 'warn' ? 'mk-info mk-info-warn' : 'mk-info'}>
  <i class=${type === 'warn' ? 'ti ti-alert-triangle' : 'ti ti-info-circle'} aria-hidden="true"></i><div>${body}</div>
</div>`

/** @type {Map<string, string>} 書体の絵の名前（ti-…）から、その字（CSS の content の値）へ。空の文字は、文書の CSS に、その名前が無かったこと */
const glyphs = new Map()

/**
 * 書体の絵の名前から、その字を引く。本家のページが、もう読み込んでいる CSS（tabler-icons）に聞く（面の影の木には、文書の CSS の、クラスの決まりは届かないので、字を、こちらで置く）。
 * @param {string} name `ti-…`
 * @returns {string} CSS の content の値（引用符つきの文字）。文書の CSS に、その名前が無ければ、空の文字
 */
function glyphOf(name) {
  const known = glyphs.get(name)
  if (known !== undefined) return known

  const probe = document.createElement('i')
  probe.className = `ti ${name}`
  // 描かれない要素（display: none）には、::before が作られず、字を聞けない。見えない所に、置く
  probe.style.cssText = 'position: absolute; visibility: hidden; pointer-events: none;'
  document.body.append(probe)
  const content = getComputedStyle(probe, '::before').content
  probe.remove()
  const glyph = /^(["']).+\1$/.test(content) ? content : ''
  glyphs.set(name, glyph)

  return glyph
}

/**
 * 絵文字 1 つの、Twemoji の絵の場所（本家の char2twemojiFilePath と同じ決まり。本家のサーバーが配っている絵）。
 * @param {string} emoji
 * @returns {string} 文書の origin からのパス
 */
export function twemojiPath(emoji) {
  const codes = Array.from(emoji, (char) => char.codePointAt(0)?.toString(16) ?? '')
  return `/twemoji/${(codes.includes('200d') ? codes : codes.filter((code) => code !== 'fe0f')).join('-')}.svg`
}

/** 絵文字の絵の白いふち取りの太さ（CSS の px） */
const OUTLINE_WIDTH = 0.25
const OUTLINE_ID = 'mk-emoji-outline'

/**
 * 絵を描いた木に、ふち取りの SVG フィルターを 1 つだけ置く。
 * NOTE: `url(#…)` は、同じ木の中しか引けないので、文書ではなく、影の木ごとに置く（絵が読み込まれた時に。面の影の木は、外からは、分からない）
 * @param {Event} event 絵の load
 */
function ensureOutline(event) {
  const root = /** @type {Document | ShadowRoot} */ (/** @type {Node} */ (event.target).getRootNode())
  const holder = root instanceof Document ? root.body : root
  if (holder.querySelector(`#${OUTLINE_ID}`) !== null) return

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')

  // 定義を置くだけで、何も描かない（visibility が hidden でも、フィルターは効く）。見えている絵の数に入れない
  svg.style.cssText = 'position: absolute; visibility: hidden;'
  // drop-shadow を 8 方向に重ねるやり方は、1px 未満だと影のずれが整数に丸められて左上に偏るので、形を太らせる feMorphology で全方向に同じ太さのふちを付ける
  svg.innerHTML = `<filter id="${OUTLINE_ID}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" \
operator="dilate" radius="${OUTLINE_WIDTH}" result="outline"/><feFlood flood-color="#fff"/><feComposite in2="outline" \
operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
  holder.append(svg)
}

/**
 * Misskey の語彙の絵（kit/misskey/vocabulary.js の icon の値）。本家の書体の絵の名前（ti ti-…）か、絵文字 1 つ（本家と同じく、Twemoji の絵にする）。
 * 飾りなので、支援技術からは隠す（意味は、隣の文字か、口の名前が持つ）。
 * @param {string} name
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown}
 */
export function icon(name, { html }) {
  // 緑のボタンの上でも見分けられるよう、絵文字の絵には白いふち取りを付ける
  if (!name.startsWith('ti ')) {
    return html`<img class="mk-emoji" src=${twemojiPath(name)} alt="" decoding="async" draggable="false" aria-hidden="true" @load=${ensureOutline}>`
  }

  const glyph = glyphOf(name.slice(3))
  // 字が分かれば、その字を置く。分からなければ（文書に、書体の CSS が無い）、名前だけを持つ、空の箱（字 1 つ分の幅を取る）
  return html`<i class="${name} mk-glyph" style=${glyph === '' ? '' : `--mk-glyph: ${glyph}`} aria-hidden="true"></i>`
}

/**
 * @param {{ readonly extensions?: import('msie/adapter/dom.requirement.js').Extensions }} marked 要件（実行）か、表示名と値の組
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @returns {unknown} Misskey の語彙の絵と、あとの空き。付いていなければ、何も
 */
export function drawnIcon(marked, tools) {
  const name = iconOf(marked)
  return name === null ? tools.nothing : tools.html`${icon(name, tools)} `
}

/** 見た目は隠し、読み上げには残す決まり */
export const SPOKEN_ONLY =
  'position: absolute; clip-path: inset(50%); overflow: hidden; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; border: 0; white-space: nowrap;'

/**
 * 印と、ボタンと、書体の絵の CSS。写した本家の決まり:
 * - ボタン: components/MkButton.vue の .root（幅の下限 100px・padding 7px 14px・文字 95%・角丸 5px）。.rounded は 999px。:disabled は、薄く（0.5）
 * - 書体の絵: style.scss の .ti（幅 1.28em・縦の位置 -12%・字は 128%）。面の影の木には、文書の CSS が届かないので、ここに書く
 * - お知らせの箱: components/MkInfo.vue の .root と .i（絵の右に 4px）
 */
export const MARK_CSS = `
button.mk-button, .mk-thing-actions button {
  display: block; inline-size: max-content; min-inline-size: 100px; min-block-size: 0; padding: 7px 14px;
  border: none; border-radius: 5px; font: inherit; font-size: 95%; text-align: center; cursor: pointer;
  color: var(--MI_THEME-fgOnPanel, inherit); background: var(--MI_THEME-buttonBg); transition: background 0.1s ease;
}
button.mk-button:not(:disabled):hover, .mk-thing-actions button:not(:disabled):hover { background: var(--MI_THEME-buttonHoverBg); }
button.mk-button { margin-inline: auto; border-radius: 999px; }
button.mk-button.mk-primary { font-weight: bold; color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); }
button.mk-button.mk-primary:not(:disabled):hover { background: hsl(from var(--MI_THEME-accent) h s calc(l + 5)); }
button.mk-button:disabled, .mk-thing-actions button:disabled, .mk-thing-actions button[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; }
button.mk-button:focus-visible, .mk-thing-actions button:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-loading { padding: 32px; text-align: center; cursor: wait; color: var(--MI_THEME-accent); }
.mk-loading > div { position: relative; inline-size: 38px; block-size: 38px; margin: 0 auto; }
.mk-loading svg { position: absolute; inset-block-start: 0; inset-inline-start: 0; inline-size: 38px; block-size: 38px; stroke-linecap: round; \
stroke-linejoin: round; }
.mk-loading-bg { opacity: 0.275; }
.mk-loading-fg { animation: mk-spin 0.5s linear infinite; }
@keyframes mk-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.mk-mark { inline-size: 65px; block-size: 65px; margin: 0 auto; fill: none; stroke: currentColor; stroke-width: 8px; stroke-linecap: round; \
stroke-linejoin: round; }
.mk-mark-info { color: var(--MI_THEME-accent); }
.mk-mark-warn { color: var(--MI_THEME-warn); }
.mk-mark-error { color: var(--MI_THEME-error); }
.ti { inline-size: 1.28em; vertical-align: -12%; font-family: "tabler-icons"; font-style: normal; font-weight: normal; font-variant: normal; line-height: 1; \
text-transform: none; -webkit-font-smoothing: antialiased; }
.ti::before { font-size: 128%; }
.mk-glyph::before { content: var(--mk-glyph, ""); }
.mk-glyph:not([style*="--mk-glyph"]) { display: inline-block; }
.mk-emoji { block-size: 1.25em; vertical-align: -0.25em; pointer-events: none; user-select: none; -webkit-user-select: none; filter: url(#${OUTLINE_ID}); }
.ti-check::before { content: "\\ea5e"; }
.ti-refresh::before { content: "\\eb13"; }
.ti-alert-triangle::before { content: "\\ea06"; }
.ti-info-circle::before { content: "\\eac5"; }
.ti-bulb::before { content: "\\ea51"; }
.ti-bulb-off::before { content: "\\ea50"; }
.ti-dots::before { content: "\\ea95"; }
.ti-chevron-down::before { content: "\\ea5f"; }
.ti-chevron-up::before { content: "\\ea62"; }
.ti-circle::before { content: "\\ea6b"; }
.ti-circle-check::before { content: "\\ea67"; }
.mk-info { display: flex; align-items: center; padding: 12px 14px; font-size: 90%; color: var(--MI_THEME-infoFg); background: var(--MI_THEME-infoBg); \
border-radius: var(--MI-radius, 12px); }
.mk-info > .ti { margin-inline-end: 4px; }
.mk-info-warn { color: var(--MI_THEME-infoWarnFg); background: var(--MI_THEME-infoWarnBg); }
@media (prefers-reduced-motion: reduce) { .mk-loading-fg { animation: none; } }
`
