/**
 * Misskey の見た目の部品。Misskey のページの枠の中に、宣言した状態（一覧）を、Misskey の見た目で描く。
 * 選ぶのは、要件の種類と、要件の事実（style.js）。ものの名前や、状態の名前では、選ばない（どの作者の、どの「もの」の一覧にも、同じ部品が当たる）。
 * 色と寸法は、本家の CSS の変数（--MI_THEME-… と --MI-…。影の木の境界を越えて、継がれる）と、本家の部品の寸法・余白を写した。
 * 文字（書体・大きさ・行の高さ・色）と、折り返しの決まり（overflow-wrap・line-break）は、ホストの文書のものを、そのまま継ぐ（既定のスタイルの、面の決まりを、当てない）。
 * 本家の Vue の部品は、動かしていない（読み込んでいない）。写した元: MkLoading・MkResult・MkError・MkSystemIcon・MkButton。
 * 部品は、Lit で短く書く形（render を持つ宣言）で書く。lit は読み込まない（要素は、mount のときに、レンダラーが作る）。
 * どの部品も、影の木を持たない（面の影の木に、じかに描く）。口の名前は、Misskey の言葉（words.js）。操作のフォームと、成り行きの窓は、course.js。
 *
 * - 状態: 見出しを出さない（ページの題は、ホストの枠が持つ）。外から読む状態は、本家の一覧と同じ並びにする
 *   - 読む前と、読んでいる途中で、まだ値が無いあいだは、回る印
 *   - 読めなかったら、サーバーの設定の絵（無ければ、誤りの印）と、文と、やり直す口。コアの文言（通信できない、など）は、文の title に持つ。
 *     待てば通る断り（rate_limited に、待つ秒数を添えたもの）は、決まった文の代わりに、作者の文言を、見える文にする（course.js の waitsOut）
 *   - 作者が「いまは通らない」と断った読み（断りの種類が unavailable）は、お知らせの箱（本家の MkInfo の、注意の色）に、作者の文言を出す。やり直す口は、出さない
 *   - 作者が「許されていない」と断った読み（断りの種類が not_permitted）は、お知らせの箱（お知らせの色）に、作者の文言を出す。やり直す口は、出さない
 *   - 右クリック（と、キーボードの、コンテキストメニューのキー）で、読み直す口だけのメニューが出る（本家の、一覧の枠のメニュー）。引数を入れてから読む状態では、出さない。
 *     ホストの枠が、自分のメニューを持つ所（面の部品が、HOST_MENU の印を付けた所 = ウィジェット）でも、出さない
 *   - 読んだ値が古くなっても、何も出さない（本家は、古くなったことを知らせず、出している一覧も、読み直さない。読み直すのは、上のメニューから）。
 *     見える読み直す口が出るのは、開いても、自分からは読み始めない状態が、まだ読まれていないあいだだけ
 * - 値: 空のときの文は、サーバーの設定の絵（無ければ、お知らせの印）と、文。ほかは、中身を、そのまま
 * - 一覧と項目: 間を空けて、縦に並べる。項目は、1 枚の箱で、Tab のキーで、フォーカスが止まる
 * - もの: 記事（article）。呼び名、中身、操作の順。排他な操作の組は、いまの側だけを見せる（反対の側は、フォームだけを隠して、置いたままにする。その操作の、済んだ印の窓を、閉じるまで出しておくため）。
 *   別の形を読む口は、出さない（読むのは、コアが、要るときに読む）
 */
import { SUBMITTED, refusalLines } from 'msie/adapter/dom.contract.js'
import { hiddenSides, openedByChoice } from './actions.js'
import { INLINE_WAIT, waitsOut } from './course.js'
import { nameOf } from './face.js'
import { mark, notice, spinner } from './mark.js'
import { hideMenu, moveInMenu, showMenu } from './menu.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').Content} Content
 * @typedef {import('msie/adapter/dom.requirement.js').Pair} Pair
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/**
 * 入力の無い、読む口（読み直す・やり直す）。本物の form 要素を 1 つ持ち、送信を SUBMITTED で返す。読んでいるあいだは、回る印に替わる。
 * 押せない理由は、約束の関数（refusalLines）で文にして、title に出す。その口で読めなかったときの文言は、口の次に出す。
 * 入力のある読む口（引数を入れてから読む状態）は、選ばれている部品に、そのまま描かせる。
 * @param {FormRequirement} form
 * @param {string} name 口の名前（Misskey の言葉）
 * @param {Pick<Tools, 'html' | 'nothing' | 'emit' | 'draw'>} tools
 * @param {{ primary?: boolean }} [look] primary は、主の色か
 * @returns {unknown}
 */
function reader(form, name, tools, { primary = false } = {}) {
  const { html, nothing, emit, draw } = tools
  if (form.fields.length > 0) return draw(form)

  const { run, failure } = form

  /** @param {SubmitEvent} event */
  const submit = (event) => {
    event.preventDefault()
    if (event.currentTarget instanceof HTMLFormElement) emit(SUBMITTED, { requirement: form, form: event.currentTarget })
  }

  const classes = primary ? 'mk-button mk-primary' : 'mk-button'
  const reason = run.refusal === null ? nothing : refusalLines(run.refusal).join('\n')
  const control = html`<form class="mk-read" @submit=${submit}>
      <button class=${classes} ?disabled=${!run.enabled} title=${reason}>${name}</button>
    </form>`

  return html`${form.busy ? spinner(tools) : control}
    ${failure === null ? nothing : html`<p class="mk-error" role="alert">${failure.message}</p>`}`
}

/**
 * サーバーの設定の絵（0 件のとき・読めなかったとき）の URL。本家のクライアントが、もう持っている値（保存場所の instance と、文書に埋めてある misskey_meta）から読む。要求は、送らない。
 * NOTE: shortcut: 本家のクライアントの、保存の鍵と、文書の要素の id に頼っている。本家が、置き場を変えたら、絵が出なくなる（印に戻る）。ホストの口に、絵を渡す道を足すかは、決めていない
 * @returns {{ info: string | null, error: string | null }} 無ければ null
 */
function serverImages() {
  /** @param {unknown} url */
  const urlOf = (url) => (typeof url === 'string' && url !== '' ? url : null)
  for (const read of [() => localStorage.getItem('instance'), () => document.getElementById('misskey_meta')?.textContent ?? null]) {
    try {
      const meta = /** @type {unknown} */ (JSON.parse(read() ?? 'null'))
      if (typeof meta === 'object' && meta !== null) {
        return { info: urlOf(Reflect.get(meta, 'infoImageUrl')), error: urlOf(Reflect.get(meta, 'serverErrorImageUrl')) }
      }
    } catch {
      // 読めない値（保存場所を使えない、JSON でない）は、無いものとして、次を見る
    }
  }

  return { info: null, error: null }
}

/**
 * 絵と文の箱（本家の MkResult）。絵は、飾り（意味は、文が持つ）。
 * @param {'info' | 'error'} type
 * @param {unknown} body 文と、口
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown}
 */
function resultBox(type, body, tools) {
  const { html } = tools
  const image = serverImages()[type]
  const picture = image === null ? mark(type, tools) : html`<img class="mk-result-image" src=${image} alt="" draggable="false">`
  return html`<div class="mk-result">${picture}${body}</div>`
}

/**
 * @param {import('msie/adapter/dom.contract.js').StateRequirement} requirement
 * @returns {boolean} 外から読む状態で、まだ値が無いあいだ（読む前で、すぐ読み始めるときと、読んでいる途中）か。このあいだは、値が無いことの印ではなく、回る印を出す
 */
export function stillWaiting({ reading, body }) {
  return (
    reading !== undefined &&
    body.type === 'value' &&
    body.empty === undefined &&
    body.content.form === 'empty' &&
    (reading.phase === 'loading' || (reading.phase === 'idle' && reading.auto))
  )
}

/**
 * @param {StateRequirement} state
 * @returns {boolean} 呼び出し元に、読むことが許されていない状態か（読める条件が、呼び出し元のせいで偽。コアが、読みに行かずに断っている）。作者が、読む所で断ったもの（文を持つ）は、偽
 */
export const forbidden = ({ reading }) => reading?.form.run.refusal?.code === 'not_permitted'

/**
 * 右クリックのメニューを、ホストが持つ所の印。面の部品が、中身を包む箱に、このクラスを付けると、その中の状態は、読み直すメニューを出さない（右クリックは、ホストへ届く）。
 * ホストの枠が、自分のメニューを持つ所（ウィジェット）の部品が付ける
 */
export const HOST_MENU = 'mk-host-menu'

/**
 * @param {import('msie/adapter/dom.contract.js').StateRequirement} requirement
 * @param {FormRequirement} form 読むフォーム
 * @param {import('./words.js').Words} words
 * @param {Tools} tools
 * @returns {unknown} 外から読む状態の、いまの姿
 */
function shownState(requirement, form, words, tools) {
  const { html, nothing, draw } = tools
  const { reading, body } = requirement
  if (stillWaiting(requirement)) return spinner(tools)

  if (body.type !== 'failure') {
    return html`<div class="mk-gaps">
          ${reading?.phase === 'idle' ? reader(form, words.reload, tools, { primary: true }) : nothing}
          ${draw(body)}
        </div>`
  }

  // 作者が「いまは通らない」と断った読み（サーバーで無効になっている、など）は、誤りではなく、お知らせ。やり直す口は、出さない
  if (body.refusal?.code === 'unavailable') return notice('warn', body.message, tools)
  // 作者が「この利用者には許されていない」と断った読み（ロールの決まり、など）も、誤りではなく、お知らせ（注意の色では、ない）。やり直す口は、出さない
  if (body.refusal?.code === 'not_permitted') return notice('info', body.message, tools)

  // 待てば通る断り: 作者の文言が見えているので、読む口の下には、同じ文を繰り返さない
  if (waitsOut(body.refusal)) {
    const retry = reader({ ...form, failure: null }, words.retry, tools)
    return resultBox('error', html`<div class="mk-result-text" role="alert">${body.message}</div>${retry}`, tools)
  }

  const said = [body.message, ...body.details].join('\n')
  return resultBox('error', html`<div class="mk-result-text" role="alert" title=${said}>${words.failed}</div>${reader(form, words.retry, tools)}`, tools)
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'state'>} */
export const misskeyState = {
  tag: 'honiplug-state',
  render: (requirement, tools) => {
    const { html, draw, emit, host } = tools
    const { reading, body } = requirement
    if (reading === undefined) return draw(body)

    const words = wordsFor(host)
    // 引数の無い状態だけ、メニューから、読み直せる（引数を入れてから読む状態は、その入力のフォームから読む）
    const reloadable = reading.form.fields.length === 0 && reading.form.run.enabled

    /** @param {MouseEvent} event 一覧の上の、右クリック。リンクの上と、文字を選んでいるときは、ブラウザーのメニューのまま（本家と同じ） */
    const openMenu = (event) => {
      const [target] = event.composedPath()
      const menu = event.currentTarget instanceof HTMLElement ? event.currentTarget.querySelector(':scope > [popover]') : null
      const onLink = target instanceof Element && target.closest('a[href]') !== null
      if (!(menu instanceof HTMLElement) || onLink || (getSelection()?.toString() ?? '') !== '') return

      event.preventDefault()
      event.stopPropagation()
      showMenu(menu, { x: event.clientX, y: event.clientY })
    }

    /** @param {MouseEvent} event メニューの「リロード」。初めから読む（入力の無い、読むフォームの送信と同じ） */
    const reload = (event) => {
      const menu = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('[popover]') : null
      if (menu instanceof HTMLElement) hideMenu(menu, true)
      emit(SUBMITTED, { requirement: reading.form, form: document.createElement('form') })
    }

    const content = shownState(requirement, reading.form, words, tools)
    if (!reloadable || host.closest(`.${HOST_MENU}`) !== null) return content
    return html`<div class="mk-state" @contextmenu=${openMenu}>${content}
      <div class="mk-menu" popover="manual" role="menu" @keydown=${moveInMenu}>
        <button class="mk-menu-item" role="menuitem" @click=${reload}><i class="ti ti-refresh" aria-hidden="true"></i>${words.reload}</button>
      </div>
    </div>`
  },
}

/**
 * 値の中身を描く。表示名と値の組は、表示名を薄く、値を続けて置く。もの（要件）は、選ばれている部品に描かせる。
 * @param {Content} content
 * @param {Pick<Tools, 'html' | 'nothing' | 'draw'>} tools
 * @returns {unknown}
 */
function drawn(content, tools) {
  const { html, nothing, draw } = tools
  switch (content.form) {
    case 'plain':
    case 'dateTime':
      return content.text
    case 'text':
      return html`<span class="mk-text">${content.text}</span>`
    case 'image':
      return html`<img class="mk-picture" src=${content.url} alt=${content.alt} referrerpolicy="no-referrer">`
    case 'link':
      return html`<a class="mk-link" href=${content.url} rel="noreferrer">${content.text}</a>`
    case 'richText':
      // SAFETY: 文字は文字列のまま Lit へ渡すので、中の HTML は要素にならず、文字として置かれる
      return html`<span class="mk-text">${
        content.parts.map((piece) => (typeof piece === 'string' ? piece : html`<img src=${piece.image} alt=${piece.alt}>`))
      }</span>`
    case 'boolean':
      // 真偽は、操作できないチェックの部品で表す（既定の部品と同じ。文字にすると、作者の書いていない語が、画面に出る）
      return html`<input type="checkbox" disabled aria-label=${content.label} ?checked=${content.value}>`
    case 'pairs':
      return pairsOf(content.pairs, tools)
    case 'list':
      return html`<ul class="mk-list">${content.items.map((entry) => html`<li>${drawn(entry, tools)}</li>`)}</ul>`
    case 'case':
      return [html`<span class="mk-text">${content.label}</span>`, content.rest === null ? nothing : drawn(content.rest, tools)]
    case 'thing':
      return draw(content.thing)
    default:
      return nothing
  }
}

/**
 * @param {readonly Pair[]} pairs
 * @param {Pick<Tools, 'html' | 'nothing' | 'draw'>} tools
 * @returns {unknown} 表示名と値の並び
 */
const pairsOf = (pairs, tools) =>
  tools.html`<dl class="mk-pairs">${pairs.map((pair) => tools.html`<div><dt>${pair.term}</dt><dd>${drawn(pair.content, tools)}</dd></div>`)}</dl>`

/** @type {import('msie/adapter/dom.lit.js').Declared<'value'>} */
export const misskeyValue = {
  tag: 'honiplug-value',
  render: (requirement, tools) => (requirement.empty === undefined
    ? drawn(requirement.content, tools)
    : resultBox('info', tools.html`<div class="mk-result-text">${requirement.empty}</div>`, tools)),
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'list'>} */
export const misskeyList = {
  tag: 'honiplug-list',
  render: (requirement, { html, drawAll }) => html`<div class="mk-gaps">${drawAll(requirement.items)}</div>`,
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'item'>} */
export const misskeyItem = {
  tag: 'honiplug-item',
  // 項目に、フォーカスが止まる（本家の一覧の、ノートと同じ。本家は、止まった項目の上で、キーの操作を受ける。ここは、止まるだけ）
  render: (requirement, { html, nothing, draw }) =>
    html`<div class="mk-panel" tabindex="0" aria-current=${requirement.current ? 'true' : nothing}>${draw(requirement.content)}</div>`,
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'thing'>} */
export const misskeyThing = {
  tag: 'honiplug-thing',
  render: (requirement, tools) => {
    const { html, nothing, repeat, draw } = tools
    const { name, actions } = requirement
    // 口を出さない操作は、隠して、置いたままにする（フォームだけを隠す。その操作の、成り行きの窓は、出せる）
    const away = hiddenSides(requirement.exclusive)
    const onOpen = openedByChoice(actions)

    /** @param {import('msie/adapter/dom.contract.js').FormRequirement} action */
    const slot = (action) =>
      [...(onOpen.has(action.atom) ? [INLINE_WAIT] : []), ...(away.has(action.atom) || onOpen.has(action.atom) ? ['mk-away'] : [])].join(' ')

    const footer =
      actions.length === 0
        ? nothing
        : html`<footer class="mk-thing-actions">${repeat(
            actions,
            (action) => action.key,
            (action) => html`<div class=${slot(action) || nothing} data-mk-operation=${action.atom}>${draw(action)}</div>`,
          )}</footer>`

    const { content } = requirement
    return html`<article class="mk-thing">
      ${name === undefined ? nothing : html`<header class="mk-thing-name" title=${requirement.kind ?? nothing}>${nameOf(requirement, tools)}</header>`}
      <div id=${requirement.id} class="mk-thing-body">${drawn(content, tools)}</div>
      ${footer}
    </article>`
  },
}

/** 面の影の木に入る CSS。既定のスタイルの CSS のあとに入り、面の箱と、上の部品の見た目を、Misskey のものにする */
export const PARTS_CSS = `
:host { max-inline-size: none; margin: 0; padding: 0; font: inherit; color: inherit; background: none; color-scheme: inherit; container-type: inline-size; \
overflow-wrap: inherit; line-break: inherit; }
.mk-gaps { display: flex; flex-direction: column; gap: var(--MI-margin, 16px); }
.mk-panel { background: var(--MI_THEME-panel); border-radius: var(--MI-radius, 12px); overflow: clip; }
.mk-panel:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: -2px; }
.mk-panel > honiplug-value { display: block; padding: 28px 32px; font-size: 1.05em; }
@container (max-width: 580px) { .mk-panel > honiplug-value { padding: 24px 26px; font-size: 0.95em; } }
@container (max-width: 500px) { .mk-panel > honiplug-value { padding: 20px 22px; font-size: 0.9em; } }
@container (max-width: 480px) { .mk-panel > honiplug-value { padding: 14px 16px; } }
.mk-pairs { display: block; margin: 0; }
.mk-pairs > div { display: block; margin: 0; }
.mk-pairs dt { display: inline; margin: 0; font-weight: normal; font-size: 0.85em; opacity: 0.7; }
.mk-pairs dt::after { content: ": " / ""; }
.mk-pairs dd { display: inline; margin: 0; overflow-wrap: break-word; }
.mk-pairs dd:has(> honiplug-thing) { display: block; }
.mk-list { margin: 0; padding-inline-start: 1.2em; }
.mk-text { white-space: pre-wrap; overflow-wrap: break-word; }
.mk-link { color: var(--MI_THEME-link, var(--MI_THEME-accent)); overflow-wrap: anywhere; }
.mk-picture { inline-size: 46px; block-size: 46px; border-radius: 100%; object-fit: cover; vertical-align: bottom; }
.mk-thing { display: block; }
.mk-thing-name { font-weight: bold; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-thing-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 8px; }
.mk-away form.mk-action { display: none; }
form.mk-read { display: block; margin: 0; }
.mk-result { display: flex; flex-direction: column; gap: var(--MI-margin, 16px); padding: 32px; text-align: center; }
.mk-result-text { opacity: 0.7; }
.mk-result-text[role="alert"] { color: inherit; font-weight: normal; }
.mk-result-image { block-size: 128px; margin: 0 auto; border-radius: 16px; vertical-align: bottom; }
.mk-error { margin: 0; text-align: center; color: var(--MI_THEME-error); }
`
