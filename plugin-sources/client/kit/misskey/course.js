/**
 * Misskey の見た目の、操作のフォームと、成り行きの窓（待ち・済んだ印・誤り・実行の前の確かめ）。
 * 選ぶのは、要件の種類（フォーム）と、要件の事実（操作のフォームであること。読むフォームでないこと）だけ。どの定義の、どの操作にも、同じ部品が当たる。
 * 窓は、ホストの口（lent.js の dialog。本家の MkDialog と MkWaitingDialog）が、文書の body の側に出す。閉じ込め・見た目・開閉の動き・閉じた後のフォーカスは、ホストの持ち分。
 * ここが持つのは、どの窓をいつ出して、答えをどう返すかだけ。
 *
 * - フォーム: 入力と、実行。実行の途中の経過と、値を返す操作の結果は、フォームの中に出す。済んだだけの結果と、失敗は、窓に出す
 * - 行や、ものが、もう画面に無い操作（place が apart）で、入力が無ければ、フォームは出さず、窓だけを出す
 *   - 待ち: 回る印の窓。済んだら、同じ窓が、済んだ印に替わって、自分で閉じる
 *   - 誤り: 誤りの窓（役割は alertdialog）に、文言と、出どころの id（サーバーの断りのとき）。何行かの文言は、1 行目が題。
 *     待てば通る断り（rate_limited）に、待つ秒数が添えてあれば、「再試行」と「キャンセル」の確かめの窓にする。「再試行」を押したら、同じ入力で、もう 1 度送る
 *   - 確かめ: 注意の図の確かめの窓。実行する答えは、そのまま待ちの窓に替わる。やめる答え（Esc と窓の外の押下も）は、ANSWERED で返す
 * - 待ちを、口で示す所（もの の部品が、操作を置く箱に INLINE_WAIT のクラスを付けた所。行の、排他な操作の組）では、待ちと、済んだ印の窓を、出さない
 *   （待ちのあいだは、実行の部品が、口を薄くして、押せなくする。本家の MkButton の wait と同じで、待ちの印は、出さない）。
 *   済んだことは、宣言に、済んだことを知らせる文（done）があれば、読み上げへ知らせる。誤りと、確かめは、窓に出す
 * - 済んだが、済むと成り立つことが成り立っていない操作（要件の ensured: false）は、実行の途中ではなく、失敗でもない。待ちの窓を閉じるだけで、済んだ印も、読み上げも出さない
 * - 入力の不正は、ふつうは、入力の所に出る。部品が、不正の文を渡したとき（options.invalid）は、誤りの窓にも出す（設定の面の数の入力）
 * - 移した面が戻ると、フォームは始まりの状態に戻るが、実行は続いている。済むまで、口は押せない（courseWindow が、実行の途中の要件を返す）
 * - 窓の様子（いま、どれを出しているか）は、部品の要素ごとに持つ。要件が持つのは、実行の途中か・結果・失敗で、「いま届いたか」は持たないので、
 *   実行の途中から、途中でなくなった所を見て、窓を替える。前からあった結果や失敗では、窓を開かない。
 *   窓を出している間は、部品の要素に WINDOW_OPEN の属性を付ける（面を外す側が、窓の済むのを待てる）
 */
import { ANSWERED, SUBMITTED } from 'msie/adapter/dom.contract.js'
import { SURFACE_AWAY, SURFACE_KEPT, WINDOW_OPEN } from '../../adapter/misskey/parts.contract.js'
import { announce } from './announce.js'
import { lenderAt } from './lent.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 * @typedef {'waiting' | 'done' | 'failed' | 'asking'} Phase 窓に出すもの
 * @typedef {{ kind: 'waiting' | 'done' | 'failed' | 'asking', close: () => void, done?: (label?: string) => void, lasting?: boolean }} Shown ホストに出させた窓。
 *   待ちの印と済んだ印は、同じ窓
 * @typedef {{ wasBusy: boolean, phase: Phase | null, shown: Shown | null, dialog: import('../../adapter/misskey.contract.js').HostDialog | null }} Course
 *   窓の様子。wasBusy は、直近に描いたとき、実行の途中だったか。phase は、窓に出すもの（閉じていれば null）。shown は、いまホストに出させている窓。dialog は、窓を出すホストの口（部品が面から外れた後も使えるように、覚えておく）
 */

/** 待ちを、口で示す所（待ちの窓を、出さない所）の印。もの の部品（行）が、操作を置く箱に付けるクラス。操作のフォームの部品が、自分の先祖に、これが在るかを見る（部品どうしの約束） */
export const INLINE_WAIT = 'mk-inline-wait'

/**
 * @param {HTMLElement} host 部品の要素
 * @param {string} mark
 * @returns {boolean} 部品の在る面が、その属性の要素の中に在るか
 */
const within = (host, mark) => {
  const root = host.getRootNode()
  return root instanceof ShadowRoot && root.host.closest(`[${mark}]`) !== null
}

/** @param {HTMLElement} host 部品の要素 @returns {boolean} 面が、移されて生かされているか（移すと、フォームは一旦始まりの状態に戻る） */
const kept = (host) => within(host, SURFACE_KEPT)

/** 窓を出させた部品が、文書から外れたかを見に行く間隔 */
const GONE_POLL_IN_MS = 200
/** 済んだ印の窓が出ている長さ（本家の os.promiseDialog。ホストの窓は、自分で閉じる） */
const DONE_SHOWN_IN_MS = 1_000

/** @type {Map<HTMLElement, Course>} 窓を出させている部品 */
const windowed = new Map()
/** @type {ReturnType<typeof setInterval> | null} */
let watching = null

/**
 * @param {HTMLElement} host
 * @param {Course} course
 * @param {Shown | null} shown いま出させている窓を覚える
 */
function remember(host, course, shown) {
  course.shown = shown
  host.toggleAttribute(WINDOW_OPEN, shown !== null)
  if (shown === null) windowed.delete(host)
  else windowed.set(host, course)

  if (windowed.size > 0) watching ??= setInterval(sweep, GONE_POLL_IN_MS)
  else if (watching !== null) {
    clearInterval(watching)
    watching = null
  }
}

/**
 * 部品が文書から外れた（ページを離れた、行が消えた）ら、出させた窓を閉じる。待ちの窓は Esc で閉じられないので、残すと操作できなくなる。
 * 確かめと、やり直しの窓も、答えても何も起きないので閉じる。誤りを知らせるだけの窓は、本家と同じに、押されるまで残す。
 * 繋ぎ直されて、結果か失敗が届いていれば、また出る
 */
function sweep() {
  for (const [host, course] of windowed) {
    if (host.isConnected) continue
    const { shown } = course
    if (shown?.lasting === true) continue
    remember(host, course, null)
    shown?.close()
  }
}

/** @param {HTMLElement} host 部品の要素 @returns {boolean} 待ちを、口で示す所に、置かれているか */
const waitsInline = (host) => host.closest(`.${INLINE_WAIT}`) !== null

/** @returns {Course} まだ何も出していない窓の様子 */
const newCourse = () => ({ wasBusy: false, phase: null, shown: null, dialog: null })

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
  // 画面に無くなったものの操作（place が apart）は、面を置いたときには、もう、実行の途中。最初に描く前に済んでいても（描画の 1 コマより速く済む操作）、途中から済んだものとして、窓を出す
  const course = courses.get(host) ?? { ...newCourse(), wasBusy: requirement.place === 'apart' }
  course.dialog ??= lenderAt(host)?.dialog ?? null
  courses.set(host, course)

  if ((requirement.confirm?.asking ?? null) !== null) {
    course.wasBusy = false
    course.phase = 'asking'
  } else if (requirement.busy) {
    course.wasBusy = true
    course.phase = 'waiting'
  } else if (course.wasBusy) {
    const unensured = requirement.ensured === false
    // 移した面の、結果も失敗もまだ無い姿は、実行の途中。成り立たずに済んだ操作（値を返さないものは、結果が無い）は、除く
    if (kept(host) && !unensured && requirement.failure === null && requirement.result === null) {
      course.phase = 'waiting'
      return course
    }

    course.wasBusy = false
    // 入力の不正で、実行されなかったときは、結果も失敗も無い（不正は、入力の所に出る）。部品が不正の文を渡していなければ、窓は、閉じる
    // 成り立たずに済んだときは、値を返す操作でも、済んだ印を出さない（値は、フォームの中に出る）
    course.phase = requirement.failure !== null || invalid.length > 0 ? 'failed' : requirement.result !== null && !unensured ? 'done' : null

    // 窓を出さない所では、済んだことを、読み上げへ知らせる（知らせる文を、宣言した操作だけ）
    if (course.phase === 'done' && quiet && requirement.done !== undefined) announce(requirement.done)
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
 * 覚えた相に、ホストの窓を合わせる。
 * @param {HTMLElement} host フォームの部品の要素
 * @param {Course} course
 * @param {FormRequirement} requirement
 * @param {Pick<Tools, 'emit'>} tools
 * @param {{ invalid: readonly string[], retry: (() => void) | null, closed: (() => void) | null }} options
 */
function present(host, course, requirement, { emit }, { invalid, retry, closed }) {
  const { phase: kind, dialog } = course
  // 初めて描かれる前に、行ごと面から外れた部品には、窓を出す口が無い
  if (dialog === null) return

  /** @param {Shown | null} shown */
  const show = (shown) => { remember(host, course, shown) }

  /** @returns {Shown} 待ちの窓 */
  const waiting = () => {
    // 消えた部品の窓は、次の窓の前に閉じる（行が消えると、成り行きは別の部品が引き継ぐ）
    sweep()
    return { kind: 'waiting', ...dialog.waiting({ label: requirement.name }) }
  }

  if (kind === 'done') {
    // 実行の途中の姿を 1 度も出さずに済んだ操作も、済んだ印は出す
    const window = course.shown?.kind === 'waiting' ? course.shown : waiting()
    window.done?.(requirement.done)
    course.phase = null
    // 出ている間は、窓が在ることにしておく（面を外す側は、済むまで待つ）
    /** @type {Shown} */
    const done = { kind: 'done', close: window.close }
    show(done)
    setTimeout(() => { if (course.shown === done) show(null) }, DONE_SHOWN_IN_MS)
    return
  }

  // 済んだ印の窓は、自分で閉じる
  if (course.shown?.kind === kind || (kind === null && (course.shown === null || course.shown.kind === 'done'))) return

  course.shown?.close()
  show(null)

  if (kind === 'waiting') {
    show(waiting())
    return
  }

  if (kind === 'asking') {
    const window = dialog.confirm({ text: requirement.confirm?.asking ?? '' })
    /** @type {Shown} */
    const asking = { kind, close: window.close }
    show(asking)

    void window.answered.then((answer) => {
      if (course.shown !== asking) return

      show(null)
      if (answer === null) return

      course.phase = answer ? 'waiting' : null
      course.wasBusy = answer
      // 確かめの窓と待ちの窓の間を空けない
      if (answer && !waitsInline(host)) show(waiting())
      emit(ANSWERED, { requirement, confirmed: answer })
    })
    return
  }

  if (kind !== 'failed' || (requirement.failure === null && invalid.length === 0)) return

  const words = wordsFor(host)
  // 部品が入力の不正の文を渡していれば、その文だけを出す（本家の設定の画面の誤りの窓と同じ）
  const { message, details, refusal } =
    invalid.length > 0
      ? { message: invalid[0], details: invalid.slice(1), refusal: undefined }
      : /** @type {NonNullable<FormRequirement['failure']>} */ (requirement.failure)

  // 本家の誤りの窓と同じ並び: 文言が何行かなら、1 行目が題で、残りが文。1 行だけなら、題は無い。文の次の行に、サーバーの断りの id
  const [first, ...rest] = message.split('\n')
  const title = rest.length === 0 ? undefined : first
  const text = [rest.length === 0 ? first : rest.join('\n'), ...details, ...(refusal?.origin?.id == null ? [] : [refusal.origin.id])].join('\n')
  const again = retry !== null && waitsOut(refusal)
  const window = again
    ? dialog.confirm({ title, text, ok: words.retry, cancel: words.cancel })
    : dialog.alert({ title, text })

  /** @type {Shown} */
  const failed = { kind, close: window.close, lasting: !again }
  show(failed)

  void ('answered' in window ? window.answered : window.closed.then(() => false)).then((answer) => {
    if (course.shown !== failed) return

    course.phase = null
    if (answer === true && retry !== null) {
      // 送り直すまで、窓が在ることにしておく（面を外す側が、先に外さないように）
      course.shown = null
      windowed.delete(host)
      setTimeout(() => {
        retry()
        if (course.shown === null) host.removeAttribute(WINDOW_OPEN)
      })
    } else show(null)

    closed?.()
  })
}

/**
 * 成り行きの窓を、ホストに出させる。操作のフォームの部品が、描くたびに呼ぶ。
 * @param {FormRequirement} requirement
 * @param {Pick<Tools, 'emit' | 'host'>} tools
 * @param {{ quiet?: boolean, invalid?: readonly string[], retry?: (() => void) | null, closed?: (() => void) | null }} [options] quiet が真なら、待ちと、済んだ印は、
 *   出さない（誤りと、確かめだけを出す。待ちを、自分の所に出す部品が使う）。
 *   invalid は、窓に出す、入力の不正の文。retry は、同じ操作を、もう 1 度送る関数（在れば、待てば通る断りの窓を、やり直す口の在る窓にする）。closed は、誤りの窓が閉じた後に呼ぶ
 * @returns {FormRequirement} 部品が描くのに使う要件。移して生かした面が戻ると、要件は、始まりの状態に戻る。実行が済むまでは、実行の途中（口は押せない）にして返す
 */
export function courseWindow(requirement, tools, { quiet = false, invalid = [], retry = null, closed = null } = {}) {
  const { host } = tools
  // 閉じた小窓・離れたページの面は、待ちと済んだ印を、窓に出さない（誤りと、確かめは出す）
  const silent = quiet || within(host, SURFACE_AWAY)
  const course = courseOf(host, requirement, silent, invalid)
  const running = course.phase === 'waiting' && !requirement.busy
  if (silent && (course.phase === 'waiting' || course.phase === 'done')) course.phase = null
  // 描いている途中で、ホストの部品を作らない
  queueMicrotask(() => { present(host, course, requirement, tools, { invalid, retry, closed }) })

  return running ? { ...requirement, busy: true, run: { ...requirement.run, busy: true } } : requirement
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeyAction = {
  tag: 'honiplug-action',
  render: (given, tools) => {
    const { html, nothing, draw, drawAll, emit, host } = tools
    const apart = given.place === 'apart' && given.fields.length === 0
    const requirement = courseWindow(given, tools, {
      quiet: !apart && waitsInline(host),
      retry: apart
        ? null
        : () => {
            host.querySelector(':scope > form.mk-action')?.requestSubmit()
          },
    })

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

    return html`${apart ? nothing : html`<form novalidate class="mk-action" aria-busy=${requirement.busy ? 'true' : nothing} @submit=${submit}>
        ${drawAll(requirement.fields)}
        ${draw(requirement.run)}
        ${requirement.progress === null ? nothing : html`<div role="group" aria-label=${requirement.name}>${draw(requirement.progress)}</div>`}
        ${requirement.yields === null ? nothing : html`<div role="status">${requirement.result === null ? nothing : draw(requirement.result)}</div>`}
      </form>`}
      `
  },
}

/** 面の影の木に入る CSS（操作のフォーム） */
export const COURSE_CSS = `
form.mk-action { display: block; margin: 0; }
`
