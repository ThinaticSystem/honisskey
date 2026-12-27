/**
 * Misskey の見た目の部品のうち、ホストが描く画面の中の、1 つの「もの」に添えた面（面の置かれる所が attached）のものと、同じ置き場所に描く、ページへのリンク。
 * 面の部品は、要件の種類と、要件の事実だけで選ばれる（style.js。ものの名前・状態の名前・操作の名前は、見ない。どの作者の、どの宣言にも、同じ部品が当たる）。
 * 置き場所（どの画面の、どこに）は、ホストが決める。ここは、置く先の要素の中の、口だけを描く。見た目は、ホストの置き場所の名前（面の site。約束は adapter/misskey.contract.js の Places）ごとに選ぶ:
 * - user.header（利用者のページの頭。写真の上の、半透明の帯の中）: 白い文字の、半透明の口。本家の、同じ並びの「…」の口（pages/user/home.vue の .actions > .menu）と、高さ（31px）と、文字の影を揃える。
 *   帯の中に、絵と短い名前を持つ口は、本家には無い（「…」は絵だけ、フォローは MkFollowButton）。寸法は、元の画面（honisskey の feature/mogomogo、ab3aa584f）が、この並びに足した口
 *   （pages/user/home.vue の .actions > .mogomogo）から写した
 * - user.popup（利用者の小窓の右上）: 枠つきの、丸い口。本家の、同じ並びの「…」の口（components/MkUserPopup.vue の .menu。panel の色の丸）に、主題の色の枠を足した形。
 *   排他な操作の組の、主の操作（重みが primary）の反対の側（主の操作が、もう済んでいる = 入っている）は、主題の色で塗る。寸法は、元の画面が、この並びに足した口（components/MkUserPopup.vue の .mogomogo・.mogomogoListening）から写した
 * - admin.user（管理の、利用者のページの「モデレーション」の並び）: 本家の、同じ並びの口（pages/admin-user.vue の、パスワードのリセットなどの MkButton inline）と同じ、角の丸い四角の口
 *   （components/MkButton.vue の .root と .inline: 幅の下限 100px・padding 7px 14px・文字 95%・角丸 5px。重みが danger なら、太字で、誤りの色 = .danger。primary なら、主題の色 = .primary）。
 *   排他でない操作の、待ち・済んだ印・確かめは、窓（course.js。本家の os.confirm・os.apiWithDialog と同じ出方）
 * - ほかの置き場所の名前（か、名前なし）: 行の口と同じ、ただの口
 * 本家の Vue の部品は、動かしていない。
 *
 * - 面: そのものの、操作の口だけを、横に並べる（ものの中身 = 名前・絵は、まわりの画面が、もう見せているので、描かない）。出す口の決まりは、行（page.js の actionsOf）と同じ:
 *   呼び出し元に許されていない操作の口は、出さない。排他な操作の組は、いまの側だけ。待ちは、口で示す（窓は、出さない）。誤りと、確かめは、窓。口が、反対の側に替わったら、フォーカスを、替わった口へ移す。
 *   ものが、待ちの事実（Misskey の語彙の wait）を持つあいだ（繋いでいる途中）は、出ている側の口を、薄くして、押せなくする（元の画面の、この 2 つの置き場所の口: pages/user/home.vue の
 *   .mogomogo の :disabled と .wait、components/MkUserPopup.vue の .mogomogoConnecting。薄く 0.5・マウスの形は「待ち」= page.js の、待ちの口の決まりと同じ）。口は disabled にしない（フォーカスを失わせない）
 *   排他でない操作（待ち・済んだ印を、窓に出す）が済んで、ものが、指せなくなったら、口は消えて、成り行きの窓だけが、閉じるまで残る（本家の os.apiWithDialog の、済んだ印と、同じ長さ）
 *   短い名前と、Misskey の語彙の絵は、実行の部品（page.js の misskeyRun）が出す（見える文字は、短い名前。読み上げの名前と吹き出しは、正式な名前）
 * - ページへのリンク（placePageLink）: 絵（本家の書体の名前）と、題。説明は、吹き出し（title）。面の外（要件を持たない、行き先だけのもの）なので、自分の影の木と CSS を持つ
 * NOTE: 名前（misskey…）は仮
 */
import { html, nothing, render } from 'lit'
import { MARK_CSS, icon } from './mark.js'
import { actionsOf, handOver } from './page.js'
import { attachTooltip, hostHasTooltip } from './tooltip.js'

/**
 * @typedef {import('../../adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('../../adapter/dom.contract.js').ThingRequirement} ThingRequirement
 */

/** ホストの置き場所の名前から、見た目のクラスへ。無い名前は、行の口と同じ見た目 */
const LOOKS = Object.freeze({ 'user.header': 'mk-attached-banner', 'user.popup': 'mk-attached-popup', 'admin.user': 'mk-attached-form' })

/** @param {string | undefined} site ホストの置き場所の名前 @returns {string} 面の箱のクラス */
const lookOf = (site) => (site !== undefined && Object.hasOwn(LOOKS, site) ? `mk-attached ${LOOKS[/** @type {keyof typeof LOOKS} */ (site)]}` : 'mk-attached')

/**
 * 排他な操作の組の、主の操作（重みが primary）の反対の側の操作か（主の操作が、もう済んでいる = 入っている側）。
 * @param {ThingRequirement} thing
 * @param {FormRequirement} action
 * @returns {boolean}
 */
const isOn = (thing, action) => action.weight !== 'primary' && (thing.exclusive ?? []).some((set) => set.members.includes(action.atom)
  && thing.actions.some((other) => other.weight === 'primary' && set.members.includes(other.atom)))

/** @type {import('../../adapter/dom.lit.js').Declared<'surface'>} */
export const misskeyAttached = {
  tag: 'iu-misskey-attached',
  render: (requirement, tools) => {
    const thing = requirement.children.find((child) => child.type === 'thing')
    // ものが、もう見えないとき（操作が済んで、指せなくなった）: この面で実行した操作の、成り行きの窓だけ（待ち・済んだ印・誤り。口は、描かない）
    if (thing?.type !== 'thing') return tools.html`${requirement.children.map((child) => (child.type === 'form' ? tools.draw(child) : tools.nothing))}`
    const { drawn } = actionsOf(thing, tools, (action) => (isOn(thing, action) ? ['mk-attached-on'] : []))
    return tools.html`<div class=${lookOf(requirement.site)} @close=${handOver}>${drawn}</div>`
  },
}

/**
 * 口の見た目（面の中の口と、ページへのリンクが、同じ決まりを使う）。写した元は、ファイルの頭。本家の ._button（style.scss）は、余白・枠線・背景を持たず、文字は、まわりから継ぐ
 * @param {string} banner 写真の上の口のセレクター
 * @param {string} popup 小窓の口のセレクター
 * @param {string} on 小窓の、入っている側の口のセレクター
 * @returns {string}
 */
const looks = (banner, popup, on) => `
${banner}, ${popup} { appearance: none; inline-size: auto; min-inline-size: 0; max-inline-size: 100%; min-block-size: 0; margin: 0; font: inherit; line-height: inherit; text-align: center; text-decoration: none; cursor: pointer; user-select: none; -webkit-user-select: none; transition: none; }
${banner} {
  display: inline-flex; align-items: center; gap: 4px; vertical-align: bottom; box-sizing: border-box; block-size: 31px; padding: 0 10px; border: none; border-radius: 16px;
  color: #fff; text-shadow: 0 0 8px #000; font-size: 14px; font-weight: bold; background: rgba(255, 255, 255, 0.15);
}
${popup} {
  display: inline-block; box-sizing: border-box; block-size: 28px; padding: 0 10px; border: solid 1px var(--MI_THEME-accent); border-radius: 999px;
  color: var(--MI_THEME-fg); font-size: 0.9em; font-weight: bold; background: var(--MI_THEME-panel);
}
${on} { color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); }
:is(${banner}, ${popup}):focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
`

/** 面の影の木に入る CSS（ものに添えた面）。面は、置く先の要素（ホストが、横に並べる箱）の中で、中身の幅だけを取る */
export const ATTACHED_CSS = `
:host([place="attached"]) { display: flex; container-type: normal; }
.mk-attached, .mk-attached > .mk-row-actions { display: flex; align-items: center; gap: 4px; }
.mk-attached .mk-row-actions > div:not(.mk-away) > iu-misskey-action > form.mk-action { display: flex; }
${looks('.mk-attached.mk-attached-banner .mk-row-actions button.mk-run', '.mk-attached.mk-attached-popup .mk-row-actions button.mk-run', '.mk-attached.mk-attached-popup .mk-row-actions > .mk-attached-on button.mk-run')}
.mk-attached:not(.mk-attached-banner, .mk-attached-popup, .mk-attached-form) .mk-row-actions button.mk-run {
  display: block; inline-size: max-content; min-inline-size: 0; min-block-size: 0; margin: 0; padding: 6px 12px; border: none; border-radius: 999px; font: inherit; font-size: 90%; cursor: pointer;
  color: var(--MI_THEME-fgOnPanel, inherit); background: var(--MI_THEME-buttonBg);
}
.mk-attached.mk-attached-form, .mk-attached.mk-attached-form > .mk-row-actions { flex-wrap: wrap; gap: 8px; }
.mk-attached.mk-attached-form .mk-row-actions button.mk-run {
  display: inline-block; box-sizing: border-box; inline-size: auto; min-inline-size: 100px; min-block-size: 0; margin: 0; padding: 7px 14px; border: none; border-radius: 5px; font: inherit; font-size: 95%; text-align: center; cursor: pointer;
  color: var(--MI_THEME-fg, inherit); background: var(--MI_THEME-buttonBg); transition: background 0.1s ease;
}
.mk-attached.mk-attached-form .mk-row-actions button.mk-run:not(:disabled):hover { background: var(--MI_THEME-buttonHoverBg); }
.mk-attached.mk-attached-form .mk-row-actions button.mk-run.mk-danger { font-weight: bold; color: var(--MI_THEME-error); }
.mk-attached.mk-attached-form .mk-row-actions button.mk-run.mk-gradate { font-weight: bold; color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); }
.mk-attached.mk-attached-form .mk-row-actions button.mk-run.mk-gradate:not(:disabled, [aria-disabled="true"]):is(:hover, :active) { background: hsl(from var(--MI_THEME-accent) h s calc(l + 5)); }
.mk-attached.mk-attached-form .mk-row-actions button.mk-run:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
`

/** @type {WeakMap<Document, CSSStyleSheet>} 文書ごとの、リンクの箱の CSS */
const sheets = new WeakMap()

/** @param {Document} document @returns {CSSStyleSheet} */
function sheetFor(document) {
  const known = sheets.get(document)
  if (known !== undefined) return known
  const Sheet = document.defaultView?.CSSStyleSheet ?? CSSStyleSheet
  const sheet = new Sheet()
  sheet.replaceSync(`:host { display: flex; }\n${MARK_CSS}\n${looks('a.mk-attached-banner', 'a.mk-attached-popup', 'a.mk-attached-on')}`)
  sheets.set(document, sheet)
  return sheet
}

/**
 * ホストの、名前つきの置き場所の、置く先の要素に、ページへのリンクを描く（組み立てる側が、アダプターのポート pageLink に渡す）。見た目は、同じ置き場所の、操作の口と同じ。
 * 絵は、飾り（名前は、題が持つ）。押されたあとの移り方（読み込み直さずに移る）は、置く先の要素で、click を聞く側が持つ
 * @param {Element} container 置く先の要素
 * @param {import('../../adapter/misskey.js').PageLink} link
 * @returns {() => void} 外す関数
 */
export function placePageLink(container, { site, path, title, icon: picture, hint }) {
  const box = container.ownerDocument.createElement('span')
  const root = box.attachShadow({ mode: 'open' })
  root.adoptedStyleSheets = [sheetFor(container.ownerDocument)]
  const look = Object.hasOwn(LOOKS, site) ? LOOKS[/** @type {keyof typeof LOOKS} */ (site)] : nothing
  render(html`<a class=${look} href=${path} title=${hostHasTooltip() ? nothing : hint}>${picture === undefined ? nothing : html`${icon(picture, { html })} `}${title}</a>`, root)
  attachTooltip(root.querySelector('a') ?? undefined, () => hint)
  container.prepend(box)
  return () => { box.remove() }
}
