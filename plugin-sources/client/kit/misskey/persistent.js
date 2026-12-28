/**
 * Misskey の見た目の部品のうち、どのページにも残る面（面の置かれる所が persistent）のものと、つまみ（範囲のある数の入力 1 つの、いまの値を変える操作）。
 * どちらも、要件の種類と、要件の事実だけで選ばれる（style.js。ものの名前・状態の名前・操作の名前は、見ない。どの作者の、どの宣言にも、同じ部品が当たる）。
 * 本家には、浮いた面の、共通の部品が無い。寸法と余白は、元の画面（honisskey の feature/mogomogo、ab3aa584f）の、ただ 1 つの実物
 * components/MkMogomogoPlayer.vue の CSS と、そこが使う共通の決まり（style.scss の ._acrylic・._button・hr・a、components/global/MkAvatar.vue の箱）から写した。
 * つまみの見た目は、本家の components/MkMediaRange.vue（動画・音声の再生と同じつまみ）から写した。
 * 本家の Vue の部品は、動かしていない。置き場所（どの層に、どの角に）は、ホストが決める（ここは、置く先の要素の中を、箱ごと描く）。
 *
 * - 面（箱）: 名前の付いた区画（region。名前は、面の名前）。幅 324px（中身 300px）の、半透明の箱（影・角丸・余白）。状態ごとに、行を並べ、状態と状態のあいだに、区切りの線。
 *   値が無い（null・0 件）・読めていない・読めない状態は、行を持たない。どの状態にも行が無ければ、何も描かない（箱も、区画も、無い）
 * - 行（もの 1 つ）: 絵・題と下の行・操作。題は、ものの呼び名。呼び名の無いものは、最初の事実。残りの事実は、下の行に、小さく
 *   - 事実として出すのは、文になる項目だけ: 真の真偽（表示名。絵（Misskey の語彙の絵）を持てば、絵を前に。注意の調子なら、注意の色の、状態 = role="status" の箱）、値を埋める文言を持つ数（短い形が在れば、見えるのは、絵と短い形。読み上げは、正式な文）。
 *     アバターの印になる真偽（Misskey の語彙の avatarMark）は、呼び名を持つものでは、文にしない（絵の印が言っている）。呼び名の無いものでは、文にする（題になる）
 *     ほかの項目（見分ける名・文字・ただの数・偽の真偽・値の無い項目）は、出さない（狭い行。見分ける名は、絵のリンクの名前にだけ使う）
 *   - 名前（見分ける名か、呼び名）を持つものの絵は、自分のページの場所へのリンク（parts.js の avatar）。名前を持たないものは、絵をリンクにせず、題と下の行の箱を、リンクにする
 *     （リンクの名前を、中の文字が持つ）
 *   - ものの事実の条件に合わない口（排他な操作の組でないもの）と、動かす値の無いつまみ（項目が null）は、場所を取らない
 *   - 操作: 絵（Misskey の語彙の絵）を持つ口は、絵だけの、丸い口（名前は、読み上げと、吹き出しに持つ。page.js の ICON_ONLY）。待ちは、口で示す（待ちと、済んだ印の窓を、ほかのページの上に被せない。
 *     誤りと、確かめは、窓）。呼び出し元に許されていない操作の口は、出さない。排他な操作の組は、いまの側だけ
 *   - ものが、待ちの事実（Misskey の語彙の wait を付けた真偽が、真）を持つあいだ（繋いでいる途中）は、その行の、入力の無い操作の口を、薄くして、押せなくする
 *     （元の .button の :disabled と .wait）。つまみ（入力のある操作）は、待ちにしない（元も、繋いでいる途中に、音量を変えられる）。事実そのものは、下の行の文にも出る
 *   - 実行の途中の操作のフォームが、行ごと消えたとき（操作の結果、そのものが、ここに出なくなった: 止めた・やめた）は、済んだことを、面の部品が、読み上げへ知らせる
 *     （知らせる文を宣言した操作だけ。フォームの部品は、もう無いので、そちらからは、知らせられない）
 * - つまみ（操作のフォーム）: 入力が、いまの値の出どころ（x-current）を宣言した、範囲のある数 1 つだけの操作。動かすたびに、すぐ実行する（実行の口は、出さない。窓も、出さない）。
 *   見た目は、本家の MkMediaRange（ブラウザーの部品 input type="range" に、線とつまみの見た目を付けたもの。キーボードで動かせる。本家の MkRange は、マウスと指だけの、自前の部品）。
 *   名前は、元と同じく、つまみを包む、まとまり（group）に付ける。つまみにも、同じ名前を付ける（元のつまみは、名前が無い）。ものの所では「〈ものの呼び名〉の〈入力の表示名〉」（words.js の of）。
 *   値の読み上げは、範囲の中の割合（%。元のつまみには、無い）。
 *   実行の途中に動かした分は、済んでから、いちばん新しい値だけを送る
 * NOTE: 名前（misskey…）は仮
 */
import { SUBMITTED } from 'msie/adapter/dom.contract.js'
import { announce } from './announce.js'
import { INLINE_WAIT } from './course.js'
import { icon } from './mark.js'
import { ICON_ONLY, hasWaitingFact } from './page.js'
import { avatar, faceOf, nameOf, userIdOf } from './parts.js'
import { avatarMarkOf, iconOf } from './vocabulary.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').Content} Content
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.contract.js').StateRequirement} StateRequirement
 * @typedef {import('msie/adapter/dom.requirement.js').ExclusiveSet} ExclusiveSet
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 * @typedef {{ id: string, key?: string, content: Content, name?: string, actions: readonly FormRequirement[], exclusive?: readonly ExclusiveSet[] }} Shown 行にするもの（操作も呼び名も無いものは、中身だけ）
 */

/** 行の操作を置く箱が、そのものの呼び名を持つ属性。つまみの部品が、読み上げの名前に使う（部品どうしの約束） */
const OF = 'data-mk-of'

/**
 * @param {StateRequirement} state
 * @returns {Shown[]} その状態の値のうち、行にするもの（もの 1 つか、ものの一覧）。値が無い・読めていない・読めない状態と、ものでない値は、空
 */
function shownIn({ body }) {
  /** @param {Content} content @param {string} id @returns {Shown[]} */
  const of = (content, id) => (content.form === 'thing' ? [content.thing] : content.form === 'pairs' ? [{ id, content, actions: [] }] : [])
  if (body.type === 'value') return of(body.content, body.id)
  return body.type === 'list' ? body.items.flatMap((item) => of(item.content.content, item.content.id)) : []
}

/**
 * 行に出す事実（文になる項目だけ）。
 * @param {Content} content
 * @param {boolean} named ものが、呼び名を持つか。持つものでは、アバターの印になる真偽を、文にしない（絵の印が言っている）。持たないものでは、文にする（題になる）
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @returns {unknown[]}
 */
function factsOf(content, named, tools) {
  const { html, nothing } = tools
  if (content.form !== 'pairs') return []
  return content.pairs.flatMap(/** @returns {unknown[]} */ (pair) => {
    const name = iconOf(pair)
    const picture = name === null ? nothing : html`${icon(name, tools)} `
    if (pair.content.form === 'boolean') {
      if (!pair.content.value || (named && avatarMarkOf(pair) !== null)) return []
      // 絵を持つ事実は、絵を前に。注意の調子の事実は、注意の色の、状態の箱にする（出たことを、読み上げに伝える。元の浮いたプレイヤーの .warn と role="status"）
      if (pair.tone === 'warning') return [html`<span class="mk-persistent-warn" role="status">${picture}${pair.term}</span>`]
      return [name === null ? pair.term : html`${picture}${pair.term}`]
    }
    if (pair.valueText === undefined) return []
    // 短い形が在れば、見えるのは、絵と短い形。読み上げは、正式な文（元の MkMogomogoPlayer.vue: aria-hidden の箱と、見た目だけ隠した文）
    return [pair.shortValueText === undefined ? html`${picture}${pair.valueText}` : html`<span aria-hidden="true">${picture}${pair.shortValueText}</span><span class="mk-persistent-spoken">${pair.valueText}</span>`]
  })
}

/**
 * @param {FormRequirement} action
 * @returns {boolean} 動かす値の無いつまみか（範囲のある数 1 つの入力で、始める値が無い = 指したものの項目が null）。出すと、数を書く欄になるので、出さない
 */
function idle({ fields }) {
  const [only, more] = fields
  return only !== undefined && more === undefined && only.control.form === 'line' && only.control.min !== null && only.control.max !== null && only.control.initial === null
}

/**
 * @param {Shown} shown
 * @param {Pick<Tools, 'html' | 'nothing' | 'repeat' | 'draw' | 'ref'>} tools
 * @returns {unknown} 行
 */
function row(shown, tools) {
  const { html, nothing, repeat, draw } = tools
  const { name, content } = shown
  const face = faceOf(content)
  const userId = userIdOf(shown)
  const lines = [...(name === undefined ? [] : [html`<span>${nameOf(shown, tools)}</span>`]), ...factsOf(content, name !== undefined, tools)]
  const text = html`${lines.length === 0 ? nothing : html`<div class="mk-persistent-title">${lines[0]}</div>`}${lines.slice(1).map((line) => html`<div class="mk-persistent-sub">${line}</div>`)}`
  // 名前（見分ける名か、呼び名）を持つものは、絵が、自分のページの場所へのリンク。持たないものは、題と下の行の箱が、リンク
  const named = face.identifier !== null || name !== undefined
  // ものの事実の条件に合わない口も出さない（排他な操作の組は別: 下で、いまの側だけを見せて、もう片方は場所を取らせない）
  const paired = new Set((shown.exclusive ?? []).flatMap((set) => set.members))
  const actions = shown.actions.filter((action) => action.run.refusal?.code !== 'not_permitted' && (paired.has(action.atom) || (action.run.refusal?.unmet.length ?? 0) === 0) && !idle(action))
  const away = new Set((shown.exclusive ?? []).flatMap((set) => (set.current === null ? [] : set.members.filter((member) => member !== set.current))))
  // ものが、待ちの事実を持つあいだは、入力の無い操作の口を、実行の途中として描かせる（薄くして、押せない。フォームそのものは、そのまま）。つまみは、待ちにしない
  const waiting = hasWaitingFact(content)
  /** @param {FormRequirement} action @returns {FormRequirement} */
  const settled = (action) => (waiting && action.fields.length === 0 && !action.run.busy ? { ...action, run: { ...action.run, busy: true } } : action)
  return html`<div class="mk-persistent-row">
    ${avatar(named ? face : { ...face, page: null }, name, tools, { userId })}
    ${!named && face.page !== null ? html`<a class="mk-persistent-body" id=${shown.id} href=${face.page}>${text}</a>` : html`<div class="mk-persistent-body" id=${shown.id}>${text}</div>`}
    ${repeat(actions, (action) => action.key, (action) => html`<div class=${away.has(action.atom) ? 'mk-persistent-action mk-away' : 'mk-persistent-action'} data-mk-of=${name ?? nothing}>${draw(settled(action))}</div>`)}
  </div>`
}

/** @type {WeakMap<HTMLElement, Map<string, string>>} 面の部品の要素から、送信されて、まだ見届けていない操作（フォームの鍵）の、済んだことを知らせる文へ */
const leaving = new WeakMap()

/**
 * 送信された操作のフォームが、行ごと消えていたら、済んだことを、読み上げへ知らせる。フォームが残っていて、実行が終わっていれば、見届けた（知らせるのは、フォームの部品）。
 * 送信は、面の部品の要素を通る出来事（SUBMITTED）で知る（レンダラーは、送信と同時に、フォームを、実行の途中にする。次に描くときに、フォームが無ければ、行が消えている）。
 * NOTE: shortcut: 実行の途中に、行が、ほかのわけで消えたとき（外から届いた変化で、そのものが無くなった）も、知らせる。断られたかは、フォームが無いので、分からない
 * @param {HTMLElement} host 面の部品の要素
 * @param {readonly FormRequirement[]} actions いま出ている行の、操作
 */
function announceLeft(host, actions) {
  const known = leaving.get(host)
  if (known === undefined) {
    /** @type {Map<string, string>} */
    const pending = new Map()
    leaving.set(host, pending)
    host.addEventListener(SUBMITTED, (event) => {
      const { requirement } = /** @type {CustomEvent<{ requirement: FormRequirement }>} */ (event).detail
      if (requirement.done !== undefined) pending.set(requirement.key, requirement.done)
    })
    return
  }
  for (const [key, done] of known) {
    const form = actions.find((action) => action.key === key)
    if (form === undefined) announce(done)
    if (form === undefined || !form.busy) known.delete(key)
  }
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'surface'>} */
export const misskeyPersistent = {
  tag: 'honiplug-persistent',
  render: (requirement, tools) => {
    const { html, nothing, repeat } = tools
    const groups = requirement.children.flatMap((child) => (child.type === 'state' ? [{ id: child.id, rows: shownIn(child) }] : [])).filter((group) => group.rows.length > 0)
    announceLeft(tools.host, groups.flatMap((group) => group.rows.flatMap((shown) => shown.actions)))
    if (groups.length === 0) return nothing
    return html`<div class="mk-persistent ${INLINE_WAIT} ${ICON_ONLY}" role="region" aria-label=${requirement.name ?? nothing}>
      ${repeat(groups, (group) => group.id, (group, index) => html`${index === 0 ? nothing : html`<hr class="mk-persistent-divider">`}${repeat(group.rows, (shown) => shown.id, (shown) => row(shown, tools))}`)}
    </div>`
  },
}

/**
 * @typedef {{ wanted: string | null, flying: boolean, requirement: FormRequirement, emit: Tools['emit'] }} Flight
 *   つまみの、送りの様子。wanted は、動かされて、まだ送っていない値（無ければ null）。flying は、送った実行が、まだ終わっていないか。requirement と emit は、いちばん新しく描いたときのもの
 */
/** @type {WeakMap<HTMLElement, Flight>} つまみの部品の要素から、送りの様子へ */
const flights = new WeakMap()

/**
 * いちばん新しい値を、1 つ送る。値は、文書に繋がない form 要素で渡す（実行のあと、レンダラーが form を空に戻しても、つまみの位置は、動かない）。
 * 送った実行が終わるまで、次は送らない（レンダラーは、実行の途中の送信を、受けない）。終わったら、そのあいだに動かされた、いちばん新しい値を送る
 * @param {HTMLElement} host つまみの部品の要素
 */
function fly(host) {
  const flight = flights.get(host)
  if (flight === undefined || flight.flying || flight.wanted === null) return
  const { requirement, wanted } = flight
  flight.wanted = null
  flight.flying = true
  const form = document.createElement('form')
  const input = document.createElement('input')
  input.name = requirement.fields[0].key
  input.value = wanted
  form.append(input)
  flight.emit(SUBMITTED, { requirement, form })
  // 実行の途中かは、描き直された要件で見る（描画の 1 コマより速く済む実行も、ある）。レンダラーの描き直しのあとに、見る
  const land = () => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (flight.requirement.busy) return land()
      flight.flying = false
      fly(host)
    }))
  }
  land()
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeyRange = {
  tag: 'honiplug-range',
  render: (requirement, tools) => {
    const { html, nothing, ref, emit, host } = tools
    const [field] = requirement.fields
    const { control } = field
    if (control.form !== 'line' || control.min === null || control.max === null || control.initial === null) return nothing
    const { min, max } = control
    const flight = flights.get(host) ?? { wanted: null, flying: false, requirement, emit }
    flights.set(host, flight)
    flight.requirement = requirement
    flight.emit = emit
    // ものの所では、読み上げの名前に、ものの呼び名を入れる（同じ面に、同じ名前のつまみが、いくつも並ぶ）
    const owner = host.closest(`[${OF}]`)?.getAttribute(OF) ?? null
    const label = owner === null || owner === '' ? field.label : wordsFor(host).of(owner, field.label)
    /** @param {string | number} value @returns {number} 範囲の中の割合（%） */
    const percent = (value) => ((Number(value) - min) / (max - min)) * 100
    /** @param {string | number} value @returns {string} 値の読み上げ。範囲の中の割合 */
    const spoken = (value) => `${Math.round(percent(value))}%`
    /** @param {HTMLInputElement} input 値の読み上げと、線の、塗る長さ（本家の MkMediaRange の --value）を、つまみの位置に合わせる */
    const follow = (input) => {
      input.setAttribute('aria-valuetext', spoken(input.value))
      input.style.setProperty('--value', `${percent(input.value)}%`)
    }
    /** @param {Event} event 動かすたびに、実行する */
    const moved = (event) => {
      if (!(event.currentTarget instanceof HTMLInputElement)) return
      follow(event.currentTarget)
      flight.wanted = event.currentTarget.value
      fly(host)
    }
    /** @param {Element | undefined} input 描いたつまみ。送っている途中・送る前の値が無ければ、位置を、いまの値に合わせる（ほかの所で変わった値、断られて戻った値） */
    const settle = (input) => {
      if (!(input instanceof HTMLInputElement)) return
      if (!flight.flying && flight.wanted === null && Number(input.value) !== Number(control.initial)) input.value = control.initial ?? ''
      follow(input)
    }
    // 名前は、まとまりに（元の MkMogomogoPlayer.vue の role="group"）。つまみにも、同じ名前と、値の読み上げ
    return html`<div class="mk-range" role="group" aria-label=${label}><input type="range" min=${min} max=${max} step=${control.step ?? (control.input === 'integer' ? 1 : 'any')} value=${control.initial}
      aria-label=${label} aria-valuetext=${spoken(control.initial)} aria-describedby=${requirement.run.describedBy.join(' ') || nothing} ?disabled=${!requirement.run.enabled}
      title=${requirement.failure?.message ?? nothing} @input=${moved} ${ref(settle)}></div>`
  },
}

/**
 * 面の影の木に入る CSS（どのページにも残る面と、つまみ）。写した元（元の木の packages/frontend/src/ から）:
 * - 箱: components/MkMogomogoPlayer.vue の .root（幅 300px・padding 8px 12px・角丸 16px・影 0 4px 16px・中の間 8px。置き場所の決まり = position・z-index・left/right/bottom は、ホストの側）と、
 *   元の幅 300px は、中身の幅（余白は、その外）。箱の幅は、左右の余白 12px ずつを足した 324px。
 *   style.scss の ._acrylic（半透明の panel と、ぼかし）。画面に収める上限（幅・高さ）は、ホストの、置く先の要素が持つ（箱は、その内に収まり、はみ出す分は、箱の中で送る）
 * - 行: 同じファイルの .row（間 10px）・.avatar（36px）・.body・.title（太字 0.9em）・.sub（0.8em・薄く 0.8）・.warn（注意の色）・.volume（幅 64px）・.button（32px の丸。乗せると buttonHoverBg）・.divider と、
 *   style.scss の hr（高さ 1px・区切りの色）・a（下線なし・色は継ぐ）・._button（余白・枠線・背景を持たない）、components/global/MkAvatar.vue の .root（行の高さ 16px）
 * - 見た目だけ隠す文（読み上げには残す）: 同じファイルの .srOnly
 * - つまみ: 本家の components/MkMediaRange.vue の .controlsSeekbar（--sliderBg・--thumbSize 17px）と .seek（高さ 24px・幅いっぱい・色は accent・線 5px（つまみまでを、色で塗る = --value）・
 *   つまみは、白い丸 17px と、細い影）。幅は、元の .volume（64px・縮まない）。既定のスタイルが、入力に足した見た目（幅・高さ・余白・枠線・色・書体）は、ブラウザーの既定へ戻してから（all: revert）、写した決まりを当てる
 */
export const PERSISTENT_CSS = `
:host([place="persistent"]) { display: flex; flex-direction: column; min-block-size: 0; container-type: normal; }
.mk-persistent {
  display: grid; gap: 8px; box-sizing: border-box; inline-size: 324px; max-inline-size: 100%; min-block-size: 0; max-block-size: 100%; padding: 8px 12px; overflow-y: auto;
  border-radius: 16px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  background: color(from var(--MI_THEME-panel) srgb r g b / 0.5); -webkit-backdrop-filter: var(--MI-blur, blur(15px)); backdrop-filter: var(--MI-blur, blur(15px));
}
hr.mk-persistent-divider { box-sizing: content-box; inline-size: auto; block-size: 1px; margin: 0; border: none; border-block-start: solid 0.5px var(--MI_THEME-divider); border-radius: 999px; background: var(--MI_THEME-divider); }
.mk-persistent-row { display: flex; align-items: center; gap: 10px; }
.mk-persistent-row > :is(.mk-avatar-link, .mk-avatar-box, .mk-lent-face) { flex-shrink: 0; display: inline-block; vertical-align: bottom; }
.mk-persistent-row > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { inline-size: 36px; block-size: 36px; }
.mk-persistent-row > .mk-lent-face { inline-size: 36px; block-size: 36px; }
.mk-persistent-body { display: block; flex: 1; min-inline-size: 0; overflow: hidden; color: inherit; text-decoration: none; }
a.mk-persistent-body:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: -2px; }
.mk-persistent-title { font-weight: bold; font-size: 0.9em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mk-persistent-sub { font-size: 0.8em; opacity: 0.8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* NOTE: 汎用の描き（adapter/dom.parts.js）の [role="status"]:not(:empty) が、左の線と余白を付けるので、打ち消す（course.js の窓と、同じ） */
span.mk-persistent-warn[role="status"] { display: block; margin: 0; padding: 0; border: none; background: none; overflow: hidden; text-overflow: ellipsis; color: var(--MI_THEME-warn); }
.mk-persistent-spoken { position: absolute; clip-path: inset(50%); overflow: hidden; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; border: 0; white-space: nowrap; }
.mk-persistent-action { flex-shrink: 0; }
.mk-persistent-action.mk-away { position: absolute; }
.mk-persistent .mk-persistent-action button.mk-run {
  display: inline-block; inline-size: auto; min-inline-size: 0; min-block-size: 0; margin: 0; padding: 6px 12px; border: none; border-radius: 999px;
  font: inherit; font-size: 90%; color: inherit; background: var(--MI_THEME-buttonBg); cursor: pointer; transition: none;
}
.mk-persistent .mk-persistent-action button.mk-run.mk-run-bare { inline-size: 32px; block-size: 32px; padding: 0; border-radius: 100%; font-size: 1em; background: none; }
.mk-persistent .mk-persistent-action button.mk-run:not(:disabled, [aria-disabled="true"]):hover { background: var(--MI_THEME-buttonHoverBg); }
.mk-persistent .mk-persistent-action button.mk-run:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-range { position: relative; --mk-slider-bg: light-dark(rgba(0, 0, 0, 0.05), rgba(0, 0, 0, 0.15)); --mk-thumb-size: 17px; }
.mk-range > input {
  all: revert; position: relative; -webkit-appearance: none; appearance: none; display: block; inline-size: 100%; min-inline-size: 0; block-size: 24px; margin: 0; padding: 0; border: 0; border-radius: 26px;
  color: var(--MI_THEME-accent); background: transparent; transition: box-shadow .3s ease;
}
.mk-range > input::-webkit-slider-runnable-track {
  block-size: 5px; border: 0; border-radius: 99rem; background-color: var(--mk-slider-bg); background-image: linear-gradient(to right, currentColor var(--value, 0), transparent var(--value, 0));
  transition: box-shadow .3s ease; user-select: none; -webkit-user-select: none;
}
.mk-range > input::-moz-range-track { block-size: 5px; border: 0; border-radius: 99rem; background: transparent; background-color: var(--mk-slider-bg); transition: box-shadow .3s ease; user-select: none; }
.mk-range > input::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none; position: relative; inline-size: var(--mk-thumb-size); block-size: var(--mk-thumb-size); margin-block-start: calc((5px - var(--mk-thumb-size)) / 2);
  border: 0; border-radius: 100%; background: #fff; box-shadow: 0 1px 1px rgba(35, 40, 47, .15), 0 0 0 1px rgba(35, 40, 47, .2); transition: all .2s ease;
}
.mk-range > input::-webkit-slider-thumb:active { box-shadow: 0 1px 1px rgba(35, 40, 47, .15), 0 0 0 1px rgba(35, 40, 47, .15), 0 0 0 3px rgba(255, 255, 255, .5); }
.mk-range > input::-moz-range-thumb {
  position: relative; inline-size: var(--mk-thumb-size); block-size: var(--mk-thumb-size); border: 0; border-radius: 100%; background: #fff;
  box-shadow: 0 1px 1px rgba(35, 40, 47, .15), 0 0 0 1px rgba(35, 40, 47, .2); transition: all .2s ease;
}
.mk-range > input::-moz-range-thumb:active { box-shadow: 0 1px 1px rgba(35, 40, 47, .15), 0 0 0 1px rgba(35, 40, 47, .15), 0 0 0 3px rgba(255, 255, 255, .5); }
.mk-range > input::-moz-range-progress { block-size: 5px; border-radius: 99rem; background: currentColor; }
.mk-persistent .mk-range { inline-size: 64px; flex-shrink: 0; }
`
