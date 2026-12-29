/**
 * Misskey の見た目の部品。Misskey のページの枠の中に、宣言した状態（一覧）を、Misskey の見た目で描く。
 * 選ぶのは、要件の種類と、要件の事実（style.js）。ものの名前や、状態の名前では、選ばない（どの作者の、どの「もの」の一覧にも、同じ部品が当たる）。
 * 色と寸法は、本家の CSS の変数（--MI_THEME-… と --MI-…。影の木の境界を越えて、継がれる）と、本家の部品の寸法・余白を写した。
 * 文字（書体・大きさ・行の高さ・色）と、折り返しの決まり（overflow-wrap・line-break）は、ホストの文書のものを、そのまま継ぐ（既定のスタイルの、面の決まりを、当てない）。
 * 本家の Vue の部品は、動かしていない（読み込んでいない）。写した元: MkLoading・MkResult・MkError・MkSystemIcon・MkButton・MkPagination・MkTime・MkMenu・MkNote の箱。
 * 部品は、Lit で短く書く形（render を持つ宣言）で書く。lit は読み込まない（要素は、mount のときに、レンダラーが作る）。
 * どの部品も、影の木を持たない（面の影の木に、じかに描く）。口の名前と、経過の時間の文は、Misskey の言葉（words.js）。操作のフォームと、成り行きの窓は、course.js。
 *
 * - 状態: 見出しを出さない（ページの題は、ホストの枠が持つ）。外から読む状態は、本家の一覧と同じ並びにする
 *   - 読む前と、読んでいる途中で、まだ値が無いあいだは、回る印
 *   - 読めなかったら、サーバーの設定の絵（無ければ、誤りの印）と、文と、やり直す口。コアの文言（通信できない、など）は、文の title に持つ。
 *     待てば通る断り（rate_limited に、待つ秒数を添えたもの）は、決まった文の代わりに、作者の文言を、見える文にする（course.js の waitsOut）
 *   - 作者が「いまは通らない」と断った読み（断りの種類が unavailable）は、お知らせの箱（本家の MkInfo の、注意の色）に、作者の文言を出す。やり直す口は、出さない
 *   - 作者が「許されていない」と断った読み（断りの種類が not_permitted）は、お知らせの箱（お知らせの色）に、作者の文言を出す。やり直す口は、出さない
 *   - 先の続きを読む口は、一覧のあと。画面に入ったら、押されなくても、読む（本家の、スクロールで続きを読む動き）。読んでいるあいだは、回る印に替わる
 *   - 右クリック（と、キーボードの、コンテキストメニューのキー）で、読み直す口だけのメニューが出る（本家の、一覧の枠のメニュー）。引数を入れてから読む状態では、出さない。
 *     ホストの枠が、自分のメニューを持つ所（面の部品が、HOST_MENU の印を付けた所 = ウィジェット）でも、出さない
 *   - 読んだ値が古くなっても、何も出さない（本家は、古くなったことを知らせず、出している一覧も、読み直さない。読み直すのは、上のメニューから）。
 *     見える読み直す口が出るのは、開いても、自分からは読み始めない状態が、まだ読まれていないあいだだけ
 * - 値: 空のときの文は、サーバーの設定の絵（無ければ、お知らせの印）と、文。ほかは、中身を、そのまま
 * - 一覧と項目: 間を空けて、縦に並べる。項目は、1 枚の箱で、Tab のキーで、フォーカスが止まる
 * - 値の中の、包むだけのもの（役を書いた項目が 1 つも無く、中に、主の中身を持つ「もの」が、ちょうど 1 つ在る、表示名と値の組）は、中のものだけを、1 件として描く
 *   （お気に入りの記録が、ノートを包む形。包む側の、ほかの項目は、出さない）
 * - 主の中身を持つもの（項目の役 content を書いたもの）: 記事（article）。頭に、だれが（役 author）と、いつ（役 published）。本体に、前置き（役 summary）と、主の中身（役 content）。
 *   呼び名は、見出しに出さない（主の中身が、そのものを表す）。見分ける項目と、排他な操作が言っている事実（いまの側）は、出さない。残りの項目は、本体の終わりに、表示名と値
 *   - だれが、が「もの」（か、表示名と値の組）のときは、本家の MkNote・MkNoteHeader の並び: 記事の頭に、その絵（自分のページの場所へのリンク）、見出しの行に、呼び名（同じ場所へのリンク）と、見分ける名
 *   - 自分のページの場所（役 url）を持つものは、いつ（役 published）を、そこへのリンクにする（本家: 経過の時間が、ノートの詳細へのリンク）
 * - 顔（絵・自分のページの場所・見分ける名を、役で読んだもの）: 絵は、自分のページの場所へのリンク（本家の MkAvatar）。リンクの名前は、見分ける名（頭の @ は、除く。本家は acct(user) で、@ を付けない）。
 *   見分ける名の無いものは、呼び名。見分ける名の文字は、書かれたまま（本家の MkAcct。2 つめの @ から後ろ = リモートのホストは、薄く）。行（page.js）と、主の中身を持つものが、同じ関数を使う。
 *   絵は、同じ大きさの箱（リンクか、ただの箱。本家の MkAvatar の根）に入れる。ものの中の、アバターの印（Misskey の語彙の avatarMark）の付いた真偽の項目が、真のあいだ、箱に、印を重ねる（avatar-mark.js）
 * - もの: 記事（article）。呼び名、中身、操作の順。排他な操作の組は、いまの側だけを見せる（反対の側は、フォームだけを隠して、置いたままにする。その操作の、済んだ印の窓を、閉じるまで出しておくため）。
 *   別の形を読む口は、出さない（読むのは、コアが、要るときに読む）
 * - 時刻: 経過の時間（本家の MkTime と同じ区切り）。10 秒ごとに、書き換える。値そのものは、title と datetime に持つ
 * NOTE: 名前（misskey…）は仮
 */
import { SUBMITTED, refusalLines } from 'msie/adapter/dom.contract.js'
import { avatarMarksOf, drawAvatarMarks } from './avatar-mark.js'
import { INLINE_WAIT, waitsOut } from './course.js'
import { lent } from './lent.js'
import { MARK_CSS, mark, notice, spinner } from './mark.js'
import { onOpenOf, userOf } from './vocabulary.js'
import { elapsed, wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').Content} Content
 * @typedef {import('msie/adapter/dom.requirement.js').Pair} Pair
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/** @type {WeakMap<HTMLElement, (button?: Element) => void>} 状態の部品の要素から、続きを読む口が画面に入るのを見張る関数へ（描き直しのたびに、見張り直さないよう、同じ関数を使う） */
const watchers = new WeakMap()

/**
 * 続きを読む口が、画面に入ったら、押されたことにする関数。口の要素が替わるたびに（読み終わって、口が、また出たとき）、見張り直す。
 * 見張りは、始めたときにも、いまの重なりを知らせるので、口が、画面に入ったまま出たときも、読む（本家の v-appear と同じ）。
 * @param {HTMLElement} host 状態の部品の要素
 * @returns {(button?: Element) => void} Lit の ref に渡す関数
 */
function pressWhenAppears(host) {
  const known = watchers.get(host)
  if (known !== undefined) return known
  /** @type {IntersectionObserver | null} */
  let observer = null
  /** @param {Element} [button] */
  const watch = (button) => {
    observer?.disconnect()
    observer = null
    if (!(button instanceof HTMLButtonElement)) return
    observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) button.form?.requestSubmit()
    })
    observer.observe(button)
  }
  watchers.set(host, watch)
  return watch
}

/**
 * 入力の無い、読む口（読み直す・続きを読む・やり直す）。本物の form 要素を 1 つ持ち、送信を SUBMITTED で返す。読んでいるあいだは、回る印に替わる。
 * 押せない理由は、約束の関数（refusalLines）で文にして、title に出す。その口で読めなかったときの文言は、口の次に出す。
 * 入力のある読む口（引数を入れてから読む状態）は、選ばれている部品に、そのまま描かせる。
 * @param {FormRequirement} form
 * @param {string} name 口の名前（Misskey の言葉）
 * @param {Pick<Tools, 'html' | 'nothing' | 'ref' | 'emit' | 'draw'>} tools
 * @param {{ primary?: boolean, appear?: ((button?: Element) => void) | null }} [look] primary は、主の色か。appear は、口の要素を受け取る関数（画面に入ったら読む口だけ）
 * @returns {unknown}
 */
function reader(form, name, tools, { primary = false, appear = null } = {}) {
  const { html, nothing, ref, emit, draw } = tools
  if (form.fields.length > 0) return draw(form)
  const { run, failure } = form
  /** @param {SubmitEvent} event */
  const submit = (event) => {
    event.preventDefault()
    if (event.currentTarget instanceof HTMLFormElement) emit(SUBMITTED, { requirement: form, form: event.currentTarget })
  }
  return html`${form.busy ? spinner(tools) : html`<form class="mk-read" @submit=${submit}>
      <button class=${primary ? 'mk-button mk-primary' : 'mk-button'} ?disabled=${!run.enabled} title=${run.refusal === null ? nothing :
        refusalLines(run.refusal).join('\n')} ${appear === null ? nothing : ref(appear)}>${name}</button>
    </form>`}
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
  const image = serverImages()[type]
  return tools.html`<div class="mk-result">${image === null ? mark(type, tools) : tools.html`<img class="mk-result-image" src=${image} \
alt="" draggable="false">`}${body}</div>`
}

/** @type {WeakMap<HTMLElement, { opener: Element | null, listening: AbortController }>} 開いているメニューから、開く前にフォーカスのあった要素と、閉じるきっかけの見張りへ */
const openMenus = new WeakMap()

/**
 * メニューを、その位置に開いて、最初の項目へ、フォーカスを移す。メニューの外を押すか、フォーカスが外へ出たら、閉じる。
 * NOTE: popover は manual。auto は、右クリックの、ボタンを離した所で、ブラウザーが「外を押した」と見て、すぐ閉じる
 * @param {HTMLElement} menu
 * @param {{ x: number, y: number }} at 表示領域の中の位置（px）
 */
export function showMenu(menu, { x, y }) {
  hideMenu(menu, false)
  const root = menu.getRootNode()
  const listening = new AbortController()
  openMenus.set(menu, { opener: root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null, listening })
  menu.style.setProperty('--mk-menu-x', `${x}px`)
  menu.style.setProperty('--mk-menu-y', `${y}px`)
  menu.showPopover()
  menu.querySelector('button')?.focus()
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.composedPath().includes(menu)) hideMenu(menu, false)
    },
    { capture: true, signal: listening.signal },
  )
  menu.addEventListener(
    'focusout',
    (event) => {
      if (!(event.relatedTarget instanceof Node && menu.contains(event.relatedTarget))) hideMenu(menu, false)
    },
    { signal: listening.signal },
  )
}

/**
 * @param {HTMLElement} menu
 * @param {boolean} restoring 開く前にフォーカスのあった要素へ、フォーカスを戻すか（キーで閉じたときと、項目を選んだとき）
 */
export function hideMenu(menu, restoring) {
  const open = openMenus.get(menu)
  if (open === undefined) return
  openMenus.delete(menu)
  open.listening.abort()
  menu.hidePopover()
  if (restoring && open.opener instanceof HTMLElement) open.opener.focus()
}

/** @param {KeyboardEvent} event メニューの中の、キーの動き。上下の矢印と Home・End で、項目を移る。Esc と Tab は、メニューを閉じる */
export function moveInMenu(event) {
  const menu = event.currentTarget
  if (!(menu instanceof HTMLElement)) return
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.stopPropagation()
    hideMenu(menu, true)
    return
  }
  const items = [...menu.querySelectorAll('[role=menuitem]')].flatMap((item) => (item instanceof HTMLElement ? [item] : []))
  const at = items.findIndex((item) => item === event.target)
  /** @type {Record<string, number>} */
  const targets = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }
  if (!Object.hasOwn(targets, event.key)) return
  event.preventDefault()
  items[targets[event.key]]?.focus()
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
 * 右クリックのメニューを、ホストが持つ所の印。面の部品が、中身を包む箱に、このクラスを付けると、その中の状態は、読み直すメニューを出さない（右クリックは、ホストへ届く）。
 * ホストの枠が、自分のメニューを持つ所（ウィジェット）の部品が付ける
 */
export const HOST_MENU = 'mk-host-menu'

/** @type {import('msie/adapter/dom.lit.js').Declared<'state'>} */
export const misskeyState = {
  tag: 'honiplug-state',
  render: (requirement, tools) => {
    const { html, nothing, draw, emit, host } = tools
    const { reading, body } = requirement
    if (reading === undefined) return draw(body)
    const words = wordsFor(host)
    const [earlier, later] = ['before', 'after'].map((toward) => reading.more.find((more) => more.toward === toward)?.form ?? null)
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
    const content = stillWaiting(requirement)
      ? spinner(tools)
      : // 作者が「いまは通らない」と断った読み（サーバーで無効になっている、など）は、誤りではなく、お知らせ。やり直す口は、出さない
        body.type === 'failure' && body.refusal?.code === 'unavailable'
        ? notice('warn', body.message, tools)
        : // 作者が「この利用者には許されていない」と断った読み（ロールの決まり、など）も、誤りではなく、お知らせ（注意の色では、ない）。やり直す口は、出さない
          body.type === 'failure' && body.refusal?.code === 'not_permitted'
          ? notice('info', body.message, tools)
          : // 待てば通る断り: 作者の文言が見えているので、読む口の下には、同じ文を繰り返さない
            body.type === 'failure' && waitsOut(body.refusal)
            ? resultBox(
                'error',
                html`<div class="mk-result-text" role="alert">${body.message}</div>${reader({ ...reading.form, failure: null }, words.retry, tools)}`,
                tools,
              )
            : body.type === 'failure'
              ? resultBox(
                  'error',
                  html`<div class="mk-result-text" role="alert" title=${[body.message, ...body.details].join('\n')}>${words.failed}</div>${reader(reading.form,
                    words.retry, tools)}`,
                  tools,
                )
              : html`<div class="mk-gaps">
          ${reading.phase === 'idle' ? reader(reading.form, words.reload, tools, { primary: true }) : nothing}
          ${reading.held === null ? nothing : reader(reading.held.form, reading.held.form.run.name, tools, { primary: true })}
          ${earlier === null ? nothing : reader(earlier, words.more, tools, { primary: true })}
          ${draw(body)}
          ${later === null ? nothing : reader(later, words.more, tools, { primary: true, appear: pressWhenAppears(host) })}
        </div>`
    if (!reloadable || host.closest(`.${HOST_MENU}`) !== null) return content
    return html`<div class="mk-state" @contextmenu=${openMenu}>${content}
      <div class="mk-menu" popover="manual" role="menu" @keydown=${moveInMenu}>
        <button class="mk-menu-item" role="menuitem" @click=${reload}><i class="ti ti-refresh" aria-hidden="true"></i>${words.reload}</button>
      </div>
    </div>`
  },
}

/** 経過の時間を書き換える間隔（本家の MkTime と同じ） */
const TICK_IN_MS = 10_000
/** @type {Set<WeakRef<HTMLTimeElement>>} 経過の時間を出している time 要素 */
const clocks = new Set()
/** @type {WeakSet<HTMLTimeElement>} clocks に、もう入れた要素 */
const clocked = new WeakSet()
/** @type {ReturnType<typeof setInterval> | null} */
let ticker = null

/** @param {HTMLTimeElement} element 経過の時間を、いまの時刻で書く。時刻として読めない値は、そのまま出す */
function writeElapsed(element) {
  const at = Date.parse(element.dateTime)
  element.textContent = Number.isNaN(at) ? element.dateTime : elapsed(wordsFor(element), (Date.now() - at) / 1_000)
}

/**
 * time 要素に、経過の時間を書いて、書き換えの相手に入れる。Lit の ref に渡す（同じ要素で、何度呼ばれてもよい）。
 * 要素が、もう使われなくなったら（回収されたら）、相手から外れる。文書から外れているだけの要素（ホストが、ページを生かしているあいだ）は、残す。
 * @param {Element} [element]
 */
function keepElapsed(element) {
  if (!(element instanceof HTMLTimeElement)) return
  writeElapsed(element)
  if (clocked.has(element)) return
  clocked.add(element)
  clocks.add(new WeakRef(element))
  ticker ??= setInterval(() => {
    for (const clock of clocks) {
      const alive = clock.deref()
      if (alive === undefined) clocks.delete(clock)
      else if (alive.isConnected) writeElapsed(alive)
    }
    if (clocks.size === 0 && ticker !== null) {
      clearInterval(ticker)
      ticker = null
    }
  }, TICK_IN_MS)
}

/** @param {string} iso @returns {string | null} その土地の書き方の時刻（本家の MkTime の title と同じ項目）。時刻として読めなければ null */
function absoluteOf(iso) {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return null
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).format(at)
}

/**
 * 値の中身を描く。表示名と値の組は、表示名を薄く、値を続けて置く。もの（要件）は、選ばれている部品に描かせる。
 * @param {Content} content
 * @param {Pick<Tools, 'html' | 'nothing' | 'ref' | 'draw'>} tools
 * @returns {unknown}
 */
function drawn(content, tools) {
  const { html, nothing, ref, draw } = tools
  switch (content.form) {
    case 'plain':
      return content.text
    case 'text':
      return html`<span class="mk-text">${content.text}</span>`
    case 'dateTime':
      // 中の文字は、keepElapsed が書く（Lit には、描かせない。あとから、書き換えるため）
      return html`<time datetime=${content.text} title=${absoluteOf(content.text) ?? nothing} ${ref(keepElapsed)}></time>`
    case 'image':
      return html`<img class="mk-picture" src=${content.url} alt=${content.alt} referrerpolicy="no-referrer">`
    case 'link':
      return html`<a class="mk-link" href=${content.url} rel="noreferrer">${content.text}</a>`
    case 'richText':
      // SAFETY: 文字は文字列のまま Lit へ渡すので、中の HTML は要素にならず、文字として置かれる
      return html`<span class="mk-text">${content.parts.map((piece) => (typeof piece === 'string' ? piece :
        html`<img src=${piece.image} alt=${piece.alt}>`))}</span>`
    case 'boolean':
      // 真偽は、操作できないチェックの部品で表す（既定の部品と同じ。文字にすると、作者の書いていない語が、画面に出る）
      return html`<input type="checkbox" disabled aria-label=${content.label} ?checked=${content.value}>`
    case 'pairs': {
      const wrapped = wrappedThing(content.pairs)
      return wrapped === null ? pairsOf(content.pairs, tools) : draw(wrapped)
    }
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
  const inside = html`<img class="mk-avatar" src=${picture} alt="" draggable="false" referrerpolicy="no-referrer">${marks.length === 0 ? nothing
    : html`<div aria-hidden="true" ${ref((box) => { if (box instanceof HTMLElement) drawAvatarMarks(box, marks) })}></div>`}`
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

/**
 * @param {readonly Pair[]} pairs
 * @param {Pick<Tools, 'html' | 'nothing' | 'ref' | 'draw'>} tools
 * @returns {unknown} 表示名と値の並び
 */
const pairsOf = (pairs, tools) =>
  tools.html`<dl class="mk-pairs">${pairs.map((pair) => tools.html`<div><dt>${pair.term}</dt><dd>${drawn(pair.content, tools)}</dd></div>`)}</dl>`

/** @param {Content} content @returns {boolean} 主の中身（項目の役 content）を持つ、表示名と値の組か */
const hasMainContent = (content) => content.form === 'pairs' && content.pairs.some((pair) => pair.itemprop === 'content')

/**
 * @param {readonly Pair[]} pairs
 * @returns {import('msie/adapter/dom.contract.js').ThingRequirement | null}
 *   包むだけのもの（役を書いた項目が 1 つも無く、中に、主の中身を持つ「もの」が、ちょうど 1 つ在る）なら、その、中のもの。ほかは null
 */
function wrappedThing(pairs) {
  if (pairs.some((pair) => pair.itemprop !== undefined)) return null
  const things = pairs.flatMap((pair) => (pair.content.form === 'thing' && hasMainContent(pair.content.thing.content) ? [pair.content.thing] : []))
  return things.length === 1 ? things[0] : null
}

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
    // 排他な操作の組は、いまの側の操作だけを見せる。事実が、まだ分からない組は、組の操作を、すべて見せる。
    // 反対の側は、隠して、置いたままにする（フォームだけを隠す。その操作の、成り行きの窓は、出せる）
    const away = new Set((requirement.exclusive ?? []).flatMap((set) => (set.current === null ? [] : set.members.filter((member) => member !== set.current))))
    // 選択肢の折りたたみを開いた時に実行する操作は、口を出さずに、隠して置く（行 = page.js の actionsOf と同じ）
    const onOpen = new Set(actions.flatMap((action) => action.fields.flatMap((field) => onOpenOf(field.shape) ?? [])))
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
    if (content.form === 'pairs' && hasMainContent(content)) {
      /** @param {import('msie/core/shape.js').Itemprop} role @returns {Pair | undefined} その役の項目（値が在るものだけ） */
      const roled = (role) => content.pairs.find((pair) => pair.itemprop === role && pair.content.form !== 'empty')
      const [author, published, summary, main, page] = [roled('author'), roled('published'), roled('summary'), roled('content'), roled('url')]
      // だれが、が「もの」（か、表示名と値の組）なら、その顔と、呼び名を読む。文字なら、文字のまま
      // NOTE: shortcut: だれが、の「もの」の操作は、ここには出さない（頭の行に、口を置く決まりが無い）。そういう宣言を通すときに、置き場所を決める
      const who = author?.content.form === 'thing' ? author.content.thing : null
      const whoContent = who?.content ?? author?.content
      const face = whoContent?.form === 'pairs' ? faceOf(whoContent) : null
      const called = who?.name ?? face?.identifier ?? null
      const byline = author === undefined ? nothing
        : face === null || called === null ? html`<span class="mk-note-author" title=${author.term}>${drawn(author.content, tools)}</span>`
          : html`${face.page === null ? html`<span class="mk-note-author">${called}</span>` : html`<a class="mk-note-author" href=${face.page}>${called}</a>`}
            ${face.identifier === null ? nothing : html`<span class="mk-note-handle">${handle(face.identifier, tools)}</span>`}`
      const time = published === undefined ? nothing : drawn(published.content, tools)
      const when = published === undefined ? nothing
        : page?.content.form === 'link' ? html`<a class="mk-note-time" href=${page.content.url}>${time}</a>` : html`<span class="mk-note-time">${time}</span>`
      // 排他な操作の組の事実は、操作が言っている（いまの側が、まだ分からないあいだ（読み直している途中）も、出さない: 出たり消えたりさせない）。見分ける項目は、利用者に見せる値では、ない
      const told = new Set((requirement.exclusive ?? []).map((set) => set.label))
      const rest = content.pairs.filter(
        (pair) =>
          pair.itemprop === undefined &&
          pair.content.form !== 'empty' &&
          !told.has(pair.term) &&
          !userPictureAsText(pair) &&
          !((pair.content.form === 'text' || pair.content.form === 'plain') && pair.content.text === requirement.key),
      )
      return html`<article class="mk-thing mk-note">
        ${face === null ? nothing : avatar(face, who?.name, tools)}
        <div class="mk-note-main">
          ${author === undefined && published === undefined ? nothing : html`<header class="mk-note-header">${byline}${when}</header>`}
          <div id=${requirement.id} class="mk-thing-body">
            ${summary === undefined ? nothing : html`<div class="mk-note-summary">${drawn(summary.content, tools)}</div>`}
            ${main === undefined ? nothing : html`<div class="mk-note-text">${drawn(main.content, tools)}</div>`}
            ${rest.length === 0 ? nothing : pairsOf(rest, tools)}
          </div>
          ${footer}
        </div>
      </article>`
    }
    return html`<article class="mk-thing">
      ${name === undefined ? nothing : html`<header class="mk-thing-name" title=${requirement.kind ?? nothing}>${nameOf(requirement, tools)}</header>`}
      <div id=${requirement.id} class="mk-thing-body">${drawn(content, tools)}</div>
      ${footer}
    </article>`
  },
}

/** 面の影の木に入る CSS。既定のスタイルの CSS のあとに入り、面の箱と、上の部品の見た目を、Misskey のものにする */
export const MISSKEY_CSS = `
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
.mk-avatar-link, .mk-avatar-box { position: relative; flex-shrink: 0; display: block; border-radius: 100%; line-height: 16px; }
.mk-avatar-link:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-avatar { flex-shrink: 0; display: block; inline-size: 46px; block-size: 46px; border-radius: 100%; object-fit: cover; }
.mk-lent-face { display: block; flex-shrink: 0; inline-size: 46px; block-size: 46px; }
.mk-lent-face:empty { display: none; }
honiplug-tip-watch { display: none; }
.mk-lent-face > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { inline-size: 100%; block-size: 100%; }
.mk-lent-face > :is(.mk-avatar-link, .mk-avatar-box) { inline-size: 100%; block-size: 100%; }
.mk-handle-host { opacity: 0.5; }
.mk-thing { display: block; }
.mk-note { display: flex; }
.mk-note > :is(.mk-avatar-link, .mk-avatar-box, .mk-lent-face) { margin-inline-end: 14px; }
.mk-note > .mk-lent-face { inline-size: 58px; block-size: 58px; }
.mk-note > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { display: block; inline-size: 58px; block-size: 58px; }
@container (max-width: 450px) {
  .mk-note > :is(.mk-avatar-link, .mk-avatar-box, .mk-lent-face) { margin-inline-end: 10px; }
  .mk-note > .mk-lent-face { inline-size: 46px; block-size: 46px; }
  .mk-note > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { inline-size: 46px; block-size: 46px; }
}
.mk-note-main { flex: 1; min-inline-size: 0; }
.mk-note-header { display: flex; align-items: baseline; margin-block-end: 4px; white-space: nowrap; }
.mk-note-author { flex-shrink: 1; display: block; margin-inline-end: 0.5em; font-weight: bold; color: inherit; text-decoration: none; overflow: hidden; \
text-overflow: ellipsis; }
a.mk-note-author:hover { text-decoration: underline; }
.mk-note-handle { flex-shrink: 9999999; margin-inline-end: 0.5em; overflow: hidden; text-overflow: ellipsis; }
.mk-note-time { flex-shrink: 0; margin-inline-start: auto; font-size: 0.9em; color: inherit; text-decoration: none; }
a.mk-note-time:hover { text-decoration: underline; }
.mk-note-author:focus-visible, .mk-note-time:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-note-summary { margin-block-end: 4px; opacity: 0.7; }
.mk-note .mk-pairs { margin-block-start: 8px; }
.mk-thing-name { font-weight: bold; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-thing-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 8px; }
.mk-away form.mk-action { display: none; }
form.mk-read { display: block; margin: 0; }
.mk-result { display: flex; flex-direction: column; gap: var(--MI-margin, 16px); padding: 32px; text-align: center; }
.mk-result-text { opacity: 0.7; }
.mk-result-text[role="alert"] { color: inherit; font-weight: normal; }
.mk-result-image { block-size: 128px; margin: 0 auto; border-radius: 16px; vertical-align: bottom; }
.mk-error { margin: 0; text-align: center; color: var(--MI_THEME-error); }
.mk-menu {
  position: fixed; inset: auto; inset-block-start: var(--mk-menu-y, 0); inset-inline-start: var(--mk-menu-x, 0); margin: 0; padding: 8px 0; border: none;
  min-inline-size: 200px; max-inline-size: calc(100vw - 16px); box-sizing: border-box;
  color: var(--MI_THEME-fg, inherit); background: var(--MI_THEME-popup, var(--MI_THEME-panel)); border-radius: var(--MI-radius, 12px); \
box-shadow: 0 3px 12px rgb(0 0 0 / 0.2);
}
.mk-menu-item {
  display: flex; align-items: center; gap: 12px; inline-size: 100%; box-sizing: border-box; padding: 5px 16px; border: none; background: none;
  font: inherit; font-size: 0.9em; line-height: 20px; text-align: start; color: inherit; cursor: pointer;
}
.mk-menu-item:hover, .mk-menu-item:focus-visible { outline: none; color: var(--MI_THEME-accent); background: var(--MI_THEME-accentedBg, rgb(0 0 0 / 0.05)); }
${MARK_CSS}`
