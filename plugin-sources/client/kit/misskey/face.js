/**
 * ものの顔（絵・自分のページの場所・見分ける名を、役で読んだもの）と、呼び名。行（row.js）と、どのページにも残る面（persistent.js）が使う。
 *
 * - 絵は、自分のページの場所へのリンク（本家の MkAvatar）。リンクの名前は、見分ける名（頭の @ は、除く。本家は acct(user) で、@ を付けない）。
 *   見分ける名の無いものは、呼び名。見分ける名の文字は、書かれたまま（本家の MkAcct。2 つめの @ から後ろ = リモートのホストは、薄く）。
 *   絵は、同じ大きさの箱（リンクか、ただの箱。本家の MkAvatar の根）に入れる。ものの中の、アバターの印（Misskey の語彙の avatarMark）の付いた真偽の項目が、真のあいだ、箱に、印を重ねる（avatar-mark.js）
 */
import { avatarMarksOf, drawAvatarMarks } from './avatar-mark.js'
import { lent } from './lent.js'
import { userOf } from './vocabulary.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').Content} Content
 * @typedef {import('msie/adapter/dom.requirement.js').Pair} Pair
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * @typedef {{ picture: string | null, page: string | null, identifier: string | null, marks: readonly string[] }} Face
 *   「もの」の顔。picture は、絵の URL（役 image）。page は、自分のページの場所（役 url）。identifier は、見分ける名（役 identifier）。無ければ null。
 *   marks は、絵に重ねる、アバターの印の絵文字（Misskey の語彙の avatarMark の付いた真偽の項目のうち、真のもの。無ければ、空）
 */

/**
 * 利用者の絵で、URL を絵として出せないもの（HTTPS でないサーバー）。URL は、文字にせず、本家の MkAvatar に任せる（絵は、ホストが持つ利用者の情報から描く）
 * @param {Pair} pair
 * @returns {boolean}
 */
export const userPictureAsText = (pair) => userOf(pair) && pair.content.form === 'text'

/** @param {Pair} pair @returns {boolean} 行の頭の絵になる項目か */
export const isPicture = (pair) => pair.content.form === 'image' || userPictureAsText(pair)

/**
 * 「もの」の中身から、顔を、役で読む（項目の名前は、見ない）。
 * @param {Content} content ものの中身
 * @returns {Face}
 */
export function faceOf(content) {
  const pairs = content.form === 'pairs' ? content.pairs : []
  const [picture, page, identifier] = [
    pairs.find((pair) => pair.content.form === 'image'),
    pairs.find((pair) => pair.content.form === 'link'),
    pairs.find((pair) => pair.itemprop === 'identifier' && pair.content.form === 'text'),
  ]

  return {
    picture: picture?.content.form === 'image' ? picture.content.url : null,
    page: page?.content.form === 'link' ? page.content.url : null,
    identifier: identifier?.content.form === 'text' ? identifier.content.text : null,
    marks: avatarMarksOf(pairs.filter((pair) => pair.content.form === 'boolean' && pair.content.value)),
  }
}

/**
 * 顔の絵（本家の MkAvatar）。絵と同じ大きさの箱に、絵と、アバターの印を入れる。自分のページの場所を持つものは、箱が、そこへのリンク。絵そのものは、飾り（名前は、リンクが持つ）。
 * リンクの名前（title と、読み上げの名前）は、見分ける名。頭の @ は、除く（本家の title は acct(user) で、@ を付けない）。見分ける名の無いものは、呼び名
 * @param {Face} face
 * @param {string | undefined} name ものの呼び名
 * @param {Pick<Tools, 'html' | 'nothing' | 'ref'>} tools
 * @param {{ userId?: string | null, preview?: boolean }} [user] userId は、利用者の絵（Misskey の語彙の user）の利用者。在れば、本家の MkAvatar を借りる
 *   （アバターの印は、借りた部品が出す）。preview は、乗せると紹介の窓を出すか
 * @returns {unknown} 絵の無いものは、何も（利用者の絵は、借りられれば出る）
 */
export function avatar({ picture, page, identifier, marks }, name, { html, nothing, ref }, { userId = null, preview = false } = {}) {
  if (userId !== null) {
    const label = identifier?.replace(/^@/, '') ?? name ?? page ?? ''
    return lent({ name: 'avatar', userId, link: page !== null, preview, picture, page, label, marks }, { html })
  }

  if (picture === null) return nothing

  // 印の箱の中は、avatar-mark.js が描く（Lit には、描かせない。動いている印を、描き直しのたびに、作り直さないため）
  const marked = marks.length === 0
    ? nothing
    : html`<div aria-hidden="true" ${ref((box) => { if (box instanceof HTMLElement) drawAvatarMarks(box, marks) })}></div>`
  const inside = html`<img class="mk-avatar" src=${picture} alt="" draggable="false" referrerpolicy="no-referrer">${marked}`
  if (page === null) return html`<span class="mk-avatar-box">${inside}</span>`

  const label = identifier?.replace(/^@/, '') ?? name ?? page
  return html`<a class="mk-avatar-link" href=${page} title=${label} aria-label=${label}>${inside}</a>`
}

/**
 * @param {{ content: Content, key?: string }} thing もの
 * @returns {string | null} 利用者の絵を持つものなら、その利用者の id（ものの鍵）
 */
export const userIdOf = ({ content, key }) => (content.form === 'pairs' && content.pairs.some(userOf) ? key ?? null : null)

/**
 * ものの呼び名。利用者のものは、本家の MkUserName を借りる
 * @param {{ content: Content, key?: string, name?: string }} thing
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @returns {unknown}
 */
export function nameOf(thing, tools) {
  const userId = userIdOf(thing)
  if (thing.name === undefined) return tools.nothing
  return userId === null ? thing.name : lent({ name: 'userName', userId, text: thing.name }, tools)
}

/**
 * 見分ける名の文字（本家の MkAcct）。書かれたまま出す。2 つめの @ から後ろ（リモートの利用者の、ホスト）は、薄く。
 * @param {string} identifier
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown}
 */
export function handle(identifier, { html }) {
  const host = identifier.indexOf('@', 1)
  return host === -1 ? identifier : html`${identifier.slice(0, host)}<span class="mk-handle-host">${identifier.slice(host)}</span>`
}

/** 面の影の木に入る CSS（顔） */
export const FACE_CSS = `
.mk-avatar-link, .mk-avatar-box { position: relative; flex-shrink: 0; display: block; border-radius: 100%; line-height: 16px; }
.mk-avatar-link:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-avatar { flex-shrink: 0; display: block; inline-size: 46px; block-size: 46px; border-radius: 100%; object-fit: cover; }
.mk-lent-face { display: block; flex-shrink: 0; inline-size: 46px; block-size: 46px; }
.mk-lent-face:empty { display: none; }
.mk-lent-face > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { inline-size: 100%; block-size: 100%; }
.mk-lent-face > :is(.mk-avatar-link, .mk-avatar-box) { inline-size: 100%; block-size: 100%; }
.mk-handle-host { opacity: 0.5; }
`
