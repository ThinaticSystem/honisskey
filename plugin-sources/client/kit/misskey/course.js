/**
 * Misskey の見た目の、操作のフォームと、成り行きの窓（待ち・済んだ印・誤り・実行の前の確かめ）。
 * 選ぶのは、要件の種類（フォーム）と、要件の事実（操作のフォームであること。読むフォームでないこと）だけ。どの定義の、どの操作にも、同じ部品が当たる。
 * 見た目は、本家の os.promiseDialog（MkWaitingDialog）と、誤りの窓（MkDialog）の寸法を写した。本家の Vue の部品は、動かしていない。
 *
 * - フォーム: 入力と、実行。実行の途中の経過と、値を返す操作の結果は、フォームの中に出す。済んだだけの結果と、失敗は、窓に出す
 * - ほかの所（ホストのメニューなど）で始められた操作（place が apart）で、入力が無ければ、フォームは出さず、窓だけを出す
 * - 窓は、dialog 要素を、モーダルで開く（フォーカスを窓の中に閉じ込めること、窓の外を押せなくすること、閉じたときに、フォーカスを元の所へ戻すことは、ブラウザーが持つ）
 * - 開く・閉じる動きは、本家の MkModal（種類 modal、0.2 秒。components/MkModal.vue の transition_modal）を写し、どの窓にも、同じに付ける。動きの設定が切なら、動かさない（motion.js）。
 *   閉じる動きは、窓の姿の写し（押せず、支援技術から隠す）が、上の層で行う。本物の窓は、待たずに、次の姿になる（閉じる・次の窓を出す）ので、答え・フォーカスの戻り先・済んだ印の長さは、動きの有無で、変わらない。
 *   本家は、確かめの窓が消えきる前に、待ちの窓を出す（MkDialog と MkWaitingDialog は、別の窓）。こちらも、確かめから待ち、待ちから誤りへは、別の窓として、重ねる
 *   - 待ち: 回る印。Esc では、閉じない（実行は、続いている）
 *   - 済んだ印: 1 秒で、自分で閉じる（本家と同じ長さ）。待ちの窓と、同じ窓の中で、印だけが替わる
 *   - 誤り: 誤りの印と、文言と、出どころの id（サーバーの断りのとき）と、閉じる口。役割は alertdialog。閉じる口に、フォーカスが移る。Esc でも閉じる。
 *     待てば通る断り（rate_limited）に、待つ秒数が添えてあれば、閉じる口の代わりに、「再試行」と「キャンセル」（再試行にフォーカス）。押したら、同じ入力で、もう 1 度送る
 *   - 確かめ: 注意の図（本家の os.confirm の type: 'warning'）と、問いの文と、実行する口・やめる口。やめる答えは、窓が閉じたときに、ANSWERED で返す（Esc は、やめる）。
 *     実行する答えは、窓を閉じずに返し、待ちの印の窓に替わる（窓の無い間を、作らない）
 * - 待ちを、口で示す所（もの の部品が、操作を置く箱に INLINE_WAIT のクラスを付けた所。行の、排他な操作の組）では、待ちと、済んだ印の窓を、出さない
 *   （待ちのあいだは、実行の部品が、口を薄くして、押せなくする。本家の MkButton の wait と同じで、待ちの印は、出さない）。
 *   済んだことは、宣言に、済んだことを知らせる文（done）があれば、読み上げへ知らせる。誤りと、確かめは、窓に出す
 * - 入力の不正は、ふつうは、入力の所に出る。部品が、不正の文を渡したとき（options.invalid）は、誤りの窓にも出す（設定の面の数の入力）
 * - 済んだことを知らせる文（done）を宣言した操作は、済んだ印の、読み上げの名前を、その文にする
 * - 窓の様子（いま、どれを出しているか）は、部品の要素ごとに持つ。要件が持つのは、実行の途中か・結果・失敗で、「いま届いたか」は持たないので、
 *   実行の途中から、途中でなくなった所を見て、窓を替える。前からあった結果や失敗では、窓を開かない
 * NOTE: 名前（misskey…）は仮
 */
import { ANSWERED, SUBMITTED } from 'msie/adapter/dom.contract.js'
import { announce } from './announce.js'
import { mark, spinner } from './mark.js'
import { moves } from './motion.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 * @typedef {'waiting' | 'done' | 'failed' | 'asking'} Phase 窓に出しているもの
 * @typedef {'waiting' | 'failed' | 'asking'} Shown 画面に出ている窓。待ちの印と済んだ印は、同じ窓（本家の MkWaitingDialog は、1 つ）
 * @typedef {{ wasBusy: boolean, phase: Phase | null, shown: Shown | null, raise: boolean, dialog: HTMLDialogElement | null }} Course
 *   窓の様子。wasBusy は、直近に描いたとき、実行の途中だったか。phase は、窓に出すもの（閉じていれば null）。shown は、画面に出ている窓。
 *   raise は、去る窓の写しを置いたので、次の窓を、その上に開き直すか。dialog は、描いた窓
 */

/** 待ちを、口で示す所（待ちの窓を、出さない所）の印。もの の部品（行）が、操作を置く箱に付けるクラス。操作のフォームの部品が、自分の先祖に、これが在るかを見る（部品どうしの約束） */
export const INLINE_WAIT = 'mk-inline-wait'

/** @param {HTMLElement} host 部品の要素 @returns {boolean} 待ちを、口で示す所に、置かれているか */
export const waitsInline = (host) => host.closest(`.${INLINE_WAIT}`) !== null

/** 済んだ印を出しておく長さ（本家の os.promiseDialog と同じ） */
const DONE_SHOWN_IN_MS = 1_000
/** 確かめの窓の、実行する口の値（窓の returnValue になる） */
const AGREED = 'agreed'
/** 誤りの窓の、やり直す口の値 */
const AGAIN = 'again'
/** 窓が消える動きの長さ（本家の MkModal の modal の transitionDuration） */
const LEAVE_IN_MS = 200

/** @param {Phase | null} phase @returns {Shown | null} その相を出す窓 */
const windowOf = (phase) => (phase === 'done' ? 'waiting' : phase)
/** @returns {Course} まだ何も出していない窓の様子 */
const newCourse = () => ({ wasBusy: false, phase: null, shown: null, raise: false, dialog: null })

/**
 * 出ている窓を、消える動きで去らせる: 窓の姿の写しを、上の層に置いて、動かし、除く。写しは、押せず（inert）、支援技術から隠し（aria-hidden。中の役割と id は、除く）、フォーカスを取らない。
 * 写しは、本物の窓の前（文書の順）に置く。動きの設定が切なら、置かない
 * @param {Course} course
 */
function leave(course) {
  const { dialog, shown } = course
  course.shown = null
  if (shown === null || dialog === null || !dialog.isConnected || !moves()) return
  const ghost = /** @type {HTMLDialogElement} */ (dialog.cloneNode(true))
  for (const name of ['open', 'data-enter', 'role', 'aria-label', 'aria-describedby']) ghost.removeAttribute(name)
  for (const element of ghost.querySelectorAll('[role], [id], [autofocus]')) for (const name of ['role', 'id', 'autofocus']) element.removeAttribute(name)
  ghost.classList.add('mk-window-leaving')
  ghost.inert = true
  ghost.setAttribute('aria-hidden', 'true')
  ghost.popover = 'manual'
  dialog.before(ghost)
  ghost.showPopover()
  // NOTE: open の属性は、上の層に置いたあとに付ける（開いている dialog は、popover として出せない）
  ghost.setAttribute('open', '')
  course.raise = true
  setTimeout(() => ghost.remove(), LEAVE_IN_MS)
}

/** @param {HTMLDialogElement} dialog 開いた窓を、出る動きで見せる（動きの設定が切なら、そのまま） */
function enter(dialog) {
  dialog.removeAttribute('data-enter')
  if (!moves()) return
  // NOTE: 同じ要素を続けて開き直すと、動きは始め直らないので、外した形を、一度、確定させる
  void dialog.offsetWidth
  dialog.setAttribute('data-enter', '')
}

/** @type {WeakMap<HTMLElement, Course>} フォームの部品の要素から、窓の様子へ */
const courses = new WeakMap()

/**
 * いまの要件から、窓に出すものを決めて、窓の様子に覚える。
 * @param {HTMLElement} host フォームの部品の要素
 * @param {FormRequirement} requirement
 * @param {boolean} quiet 待ちと、済んだ印を、窓に出さないか
 * @param {readonly string[]} invalid 窓に出す、入力の不正の文
 * @returns {Course}
 */
function courseOf(host, requirement, quiet, invalid) {
  // ほかの所で始められた操作（place が apart）は、面を置いたときには、もう、実行の途中。最初に描く前に済んでいても（描画の 1 コマより速く済む操作）、途中から済んだものとして、窓を出す
  const course = courses.get(host) ?? { ...newCourse(), wasBusy: requirement.place === 'apart' }
  courses.set(host, course)
  if ((requirement.confirm?.asking ?? null) !== null) {
    course.wasBusy = false
    course.phase = 'asking'
  } else if (requirement.busy) {
    course.wasBusy = true
    course.phase = 'waiting'
  } else if (course.wasBusy) {
    course.wasBusy = false
    // 入力の不正で、実行されなかったときは、結果も失敗も無い（不正は、入力の所に出る）。部品が不正の文を渡していなければ、窓は、閉じる
    course.phase = requirement.failure !== null || invalid.length > 0 ? 'failed' : requirement.result !== null ? 'done' : null
    // 窓を出さない所では、済んだことを、読み上げへ知らせる（知らせる文を、宣言した操作だけ）
    if (course.phase === 'done' && quiet && requirement.done !== undefined) announce(requirement.done)
    if (course.phase === 'done') {
      setTimeout(() => {
        if (course.phase !== 'done') return
        course.phase = null
        leave(course)
        course.dialog?.close()
      }, DONE_SHOWN_IN_MS)
    }
  } else if (course.phase === 'asking') {
    // 問いに、やめると答えたあと（フォームは、送信の前に戻る）
    course.phase = null
  }
  return course
}

/**
 * フォームの部品が、送信した直後に呼ぶ: 実行の途中の姿を、1 度も描かずに済んでも（すぐ終わる操作・入力の不正）、成り行きの窓を出す
 * @param {HTMLElement} host フォームの部品の要素
 */
export function expectCourse(host) {
  const course = courses.get(host) ?? newCourse()
  course.wasBusy = true
  courses.set(host, course)
}

/**
 * @param {NonNullable<FormRequirement['failure']>['refusal']} refusal
 * @returns {boolean} 待てば通る断りで、待つ秒数が添えてあるか（やり直す口を出す相手）。parts.js の、読めなかった状態も、同じ
 */
export const waitsOut = (refusal) => refusal?.code === 'rate_limited' && refusal.retryAfter !== null

/**
 * 窓の中身。
 * @param {FormRequirement} requirement
 * @param {Phase | null} phase
 * @param {Pick<Tools, 'html' | 'nothing' | 'host'>} tools
 * @param {(event: SubmitEvent) => void} answered 確かめの窓の口が、押された
 * @param {readonly string[]} invalid 入力の不正の文
 * @param {boolean} retryable 誤りの窓に、もう 1 度送る口を出してよいか（送る元のフォームが在る）
 * @returns {unknown}
 */
function windowContent(requirement, phase, tools, answered, invalid, retryable) {
  const { html, nothing, host } = tools
  const words = wordsFor(host)
  if (phase === 'waiting') return html`<div role="status" class="mk-window-status">${spinner(tools, words.waiting)}</div>`
  if (phase === 'done') return html`<div role="status" class="mk-window-status"><i class="ti ti-check mk-window-done" role="img" aria-label=${requirement.done ?? words.done}></i></div>`
  if (phase === 'failed' && (requirement.failure !== null || invalid.length > 0)) {
    // 部品が入力の不正の文を渡していれば、その文だけを出す（本家の設定の画面の誤りの窓と同じ）
    const { message, details, refusal } = invalid.length > 0 ? { message: invalid[0], details: invalid.slice(1), refusal: undefined } : /** @type {NonNullable<FormRequirement['failure']>} */ (requirement.failure)
    // 本家の誤りの窓（MkDialog）と同じ並び: 文言が何行かなら、1 行目が題で、残りが文。1 行だけなら、題は無い。文の次の行に、サーバーの断りの id
    const [first, ...rest] = message.split('\n')
    const lines = [rest.length === 0 ? first : rest.join('\n'), ...details, ...(refusal?.origin?.id == null ? [] : [refusal.origin.id])]
    return html`${mark('error', tools)}
      <div class="mk-window-text" id="${requirement.id}-window-text">${rest.length === 0 ? nothing : html`<div class="mk-window-title">${first}</div>`}${lines.map((line) => html`<div>${line}</div>`)}</div>
      <form method="dialog" class="mk-window-buttons" @submit=${answered}>${retryable && waitsOut(refusal)
        ? html`<button class="mk-button mk-primary" value=${AGAIN} autofocus>${words.retry}</button><button class="mk-button">${words.cancel}</button>`
        : html`<button class="mk-button mk-primary" autofocus>${words.gotIt}</button>`}</form>`
  }
  if (phase === 'asking') {
    // 本家の、確かめの窓と同じ並び: 注意の図（os.confirm の type: 'warning'。本家が、取り消せない操作・相手に効く操作を確かめるときの出し方）、問いの文、口
    return html`${mark('warn', tools)}
      <div class="mk-window-text" id="${requirement.id}-window-text">${requirement.confirm?.asking ?? nothing}</div>
      <form method="dialog" class="mk-window-buttons" @submit=${answered}>
        <button class="mk-button mk-primary" value=${AGREED} autofocus>${words.ok}</button>
        <button class="mk-button">${words.cancel}</button>
      </form>`
  }
  return nothing
}

/**
 * 成り行きの窓（dialog 要素）を描く。操作のフォームの部品が、自分の中に、1 つ置く。
 * @param {FormRequirement} requirement
 * @param {Pick<Tools, 'html' | 'nothing' | 'ref' | 'emit' | 'host'>} tools
 * @param {{ quiet?: boolean, invalid?: readonly string[], retry?: (() => void) | null }} [options] quiet が真なら、待ちと、済んだ印は、出さない（誤りと、確かめだけを出す。待ちを、自分の所に出す部品が使う）。
 *   invalid は、窓に出す、入力の不正の文。retry は、同じ操作を、もう 1 度送る関数（在れば、待てば通る断りの窓に、やり直す口を出す）
 * @returns {unknown}
 */
export function courseWindow(requirement, tools, { quiet = false, invalid = [], retry = null } = {}) {
  const { html, nothing, ref, emit, host } = tools
  const course = courseOf(host, requirement, quiet, invalid)
  if (quiet && (course.phase === 'waiting' || course.phase === 'done')) course.phase = null
  const { phase } = course
  // 出ている窓が、替わる・閉じる: 描き直す前（中身が、まだ前の窓のうち）に、去らせる
  if (course.shown !== windowOf(phase)) leave(course)
  const talking = phase === 'failed' || phase === 'asking'
  /** @param {Element | undefined} element 描いた dialog 要素。開閉を、いま出すものに合わせる */
  const sync = (element) => {
    if (!(element instanceof HTMLDialogElement)) return
    course.dialog = element
    // 描いた要素は、まだ文書に繋がっていないことがあるので、繋がって、中身も描かれたあとに、開く
    queueMicrotask(() => {
      if (!element.isConnected) return
      const window = windowOf(course.phase)
      if (window === null) {
        if (element.open) element.close()
        return
      }
      const entering = course.shown !== window
      // 去る窓の写しは、上の層の、いちばん上に在る。開き直して、次の窓を、その上にする（フォーカスの戻り先は、開き直しても、開いた口のまま）
      // 面の末尾へ付け直された dialog は、open のまま、上の層から落ちる（モーダルでなくなる）。開き直す。同じ窓なら、出る動きは、始め直さない
      const fallen = element.open && !element.matches(':modal')
      if (fallen && !entering) element.removeAttribute('data-enter')
      if (element.open && (course.raise || fallen)) element.close()
      course.raise = false
      if (!element.open) element.showModal()
      course.shown = window
      if (entering) enter(element)
      // 待ちの窓から、同じ窓のまま、誤りの窓に替わったときは、ブラウザーは、フォーカスを移さない。閉じる口へ移す
      if (course.phase === 'failed' || course.phase === 'asking') element.querySelector('button')?.focus()
    })
  }
  /** 窓が閉じた。確かめの窓なら、答えを返す。誤りの窓は、閉じたことを覚える */
  const closed = () => {
    // 開き直したあとに届く、閉じた知らせは、数えない
    if (course.dialog?.open) return
    const was = course.phase
    if (was === 'waiting') return
    leave(course)
    course.phase = null
    if (was === 'asking') emit(ANSWERED, { requirement, confirmed: course.dialog?.returnValue === AGREED })
  }
  /**
   * 確かめの窓の口が、押された。実行する口なら、窓を閉じずに、答えを返す（アダプターは、答えを受けると、すぐ、実行を始める。窓は、開いたまま、次に描くときに、待ちの印に替わる。
   * 本家も、確かめの窓が消えきる前に、待ちの窓を出す = 窓の無い間が、無い）。答えたあとの、もう 1 度の押しは、捨てる。やめる口は、そのまま、窓を閉じる（closed が、答えを返す）
   * @param {SubmitEvent} event
   */
  const answered = (event) => {
    // 誤りの窓の口: 閉じたことを、ここで覚える（閉じた知らせ close は、あとから届く。そのあいだに描き直すと、閉じた窓が、また開いた）
    if (course.phase === 'failed') {
      leave(course)
      course.phase = null
      // 窓が閉じきってから送る（次の待ちの窓を、閉じかけの窓に重ねない）
      if (event.submitter instanceof HTMLButtonElement && event.submitter.value === AGAIN && retry !== null) setTimeout(retry)
      return
    }
    if (course.phase !== 'asking') {
      event.preventDefault()
      return
    }
    if (!(event.submitter instanceof HTMLButtonElement) || event.submitter.value !== AGREED) {
      leave(course)
      return
    }
    event.preventDefault()
    course.phase = 'waiting'
    course.wasBusy = true
    emit(ANSWERED, { requirement, confirmed: true })
  }
  /** @param {Event} event 実行の途中と、済んだ印のあいだは、Esc で閉じない */
  const cancel = (event) => {
    if (course.phase === 'waiting' || course.phase === 'done') return event.preventDefault()
    leave(course)
    if (course.phase === 'failed') course.phase = null
  }
  return html`<dialog class=${talking ? 'mk-window mk-window-talk' : 'mk-window'} role=${phase === 'failed' ? 'alertdialog' : nothing} aria-label=${requirement.name}
        aria-describedby=${talking ? `${requirement.id}-window-text` : nothing} ${ref(sync)} @close=${closed} @cancel=${cancel}>${windowContent(requirement, phase, tools, answered, invalid, retry !== null)}</dialog>`
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeyAction = {
  tag: 'honiplug-action',
  render: (requirement, tools) => {
    const { html, nothing, draw, drawAll, emit, host } = tools
    /** @param {SubmitEvent} event */
    const submit = (event) => {
      event.preventDefault()
      // 口が、待ちを出しているあいだ（もの の部品が、組のほかの操作の待ちを、この口に出している）は、実行しない
      if (requirement.run.busy) return
      if (event.currentTarget instanceof HTMLFormElement) {
        // 通信も待ちも無く終わる操作は、実行の途中の姿が 1 度も描かれないので、先に「送った」ことを覚える（覚えないと、誤りの窓が出ない）
        expectCourse(host)
        emit(SUBMITTED, { requirement, form: event.currentTarget })
      }
    }
    const apart = requirement.place === 'apart' && requirement.fields.length === 0
    return html`${apart ? nothing : html`<form novalidate class="mk-action" aria-busy=${requirement.busy ? 'true' : nothing} @submit=${submit}>
        ${drawAll(requirement.fields)}
        ${draw(requirement.run)}
        ${requirement.progress === null ? nothing : html`<div role="group" aria-label=${requirement.name}>${draw(requirement.progress)}</div>`}
        ${requirement.yields === null ? nothing : html`<div role="status">${requirement.result === null ? nothing : draw(requirement.result)}</div>`}
      </form>`}
      ${courseWindow(requirement, tools, { quiet: !apart && waitsInline(host), retry: apart ? null : () => { host.querySelector(':scope > form.mk-action')?.requestSubmit() } })}`
  },
}

/** 面の影の木に入る CSS（窓と、操作のフォーム） */
export const COURSE_CSS = `
form.mk-action { display: block; margin: 0; }
dialog.mk-window {
  box-sizing: border-box; margin: auto; padding: 0; border: none; inline-size: 96px; block-size: 96px; overflow: visible;
  align-items: center; justify-content: center; text-align: center;
  color: var(--MI_THEME-fg, inherit); background: var(--MI_THEME-panel); border-radius: var(--MI-radius, 12px);
}
dialog.mk-window[open] { display: flex; }
dialog.mk-window:focus-visible { outline: none; }
dialog.mk-window::backdrop { background: var(--MI_THEME-modalBg, rgb(0 0 0 / 0.3)); backdrop-filter: var(--MI-modalBgFilter, none); }
dialog.mk-window .mk-loading { padding: 0; opacity: 0.7; }
dialog.mk-window .mk-loading > div, dialog.mk-window .mk-loading svg { inline-size: 32px; block-size: 32px; }
.mk-window-done { display: block; font-size: 32px; color: var(--MI_THEME-accent); }
dialog.mk-window .mk-window-status { margin: 0; padding: 0; border: none; background: none; }
dialog.mk-window.mk-window-talk { inline-size: fit-content; block-size: fit-content; min-inline-size: min(320px, 100vw - 32px); max-inline-size: min(480px, 100vw - 32px); padding: 32px; border-radius: 16px; }
dialog.mk-window.mk-window-talk[open] { display: block; }
dialog.mk-window .mk-mark { display: block; inline-size: 45px; block-size: 45px; }
.mk-window-text { margin: 16px 0 0; overflow-wrap: break-word; white-space: pre-line; }
.mk-window-text:has(> .mk-window-title) { margin-block-start: 8px; }
.mk-window-title { margin-block-end: 8px; font-size: 1.1em; font-weight: bold; }
.mk-window-buttons { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 16px 0 0; }
.mk-window-buttons button.mk-button { margin-inline: 0; }
dialog.mk-window[data-enter] { animation: mk-window-in 0.2s; }
dialog.mk-window[data-enter]::backdrop { animation: mk-fade-in 0.2s; }
dialog.mk-window.mk-window-leaving { pointer-events: none; animation: mk-window-out 0.2s forwards; }
dialog.mk-window.mk-window-leaving::backdrop { animation: mk-fade-out 0.2s forwards; }
@keyframes mk-window-in { from { opacity: 0; transform: scale(0.9); } }
@keyframes mk-window-out { to { opacity: 0; transform: scale(0.9); } }
@keyframes mk-fade-in { from { opacity: 0; } }
@keyframes mk-fade-out { to { opacity: 0; } }
`