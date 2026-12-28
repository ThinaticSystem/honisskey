/**
 * Misskey の見た目の部品のうち、設定や操作を並べたページのもの。どれも、要件の種類と、要件の事実だけで選ばれる（style.js。ものの名前・状態の名前・操作の名前は、見ない）。
 * 色と寸法は、本家の CSS の変数と、本家の部品（MkTip・MkInfo・MkRadios・MkFolder・MkButton・MkAvatar）と、共通の決まり（style.scss の _gaps_s・_panel・.ti）の寸法・余白を写した
 * （どの決まりを、どこから写したかは、終わりの PAGE_CSS の手前と、PART-CONTRACT.md の表）。本家の Vue の部品は、動かしていない。
 * 部品の約束（PART-CONTRACT.md）を、Lit で短く書く形で守る。どの部品も、影の木を持たない。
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
 * - 行（もの）: 中身に、絵を持つもの。絵・呼び名・残りの項目・操作を、1 行に並べる。入力のある操作を持つものは、操作を、中身の下に、縦に並べる。記事（article）には、しない（本家の、利用者の行は、ただの箱）
 *   - 自分のページの場所（項目の役が url）を持つものは、絵を、そこへのリンクにする（名前は、見分ける名 = 項目の役が identifier。無ければ、ものの呼び名。parts.js の avatar）
 *   - 呼び出し元に許されていない操作（断りの種類が not_permitted）の口は、出さない（本家は、できない人には、口を見せない）
 *   - 排他な操作の組（済むと、反対の側に替わる操作）は、待ちの窓を、出さない（済んだ印も、出さない）。待ちのあいだは、口を薄くして、押せなくするだけ（本家の MkButton の wait。待ちの印は、出さない）。
 *     済んだことは、読み上げへ知らせる（宣言の done の文）。口が、反対の側に替わったら、フォーカスを、替わった口へ移す
 *   - 組の口は、事実に従う（実行の途中かでは、決めない）: 実行の途中に、事実が先に替わったら（状態の持ち主が、外から届く変化で、先に知らせた）、替わった側の口は、すぐ押せる
 *     （やめて、すぐ押し直す。繋いでいる途中に、やめる）。待ちになるのは、実行している操作そのものの口と、その操作が済んだのに、いまの側が、まだ分からないあいだの、同じ口と、
 *     ものが、待ちの事実（Misskey の語彙の wait を付けた真偽が、真）を持つあいだの、出ている側の口（ものに添えた面 attached.js も、同じ）
 *   - 出していない側の操作の箱は、並びの空きを取らない（置いたままにするのは、その操作の、誤りの窓を出すため）。中身（呼び名・項目）が 1 つも無い箱も、空きを取らない
 * - 行の項目（一覧の項目）: 中身が、行（絵を持つもの）の項目。フォーカスを止めない（止まるのは、行の中の口）
 *   - 項目は、役（絵は、行の頭に。自分のページの場所は、絵のリンクに）と、値の種類で置く: 見分ける項目・呼び名と同じ文字・いまの側が操作に出ている事実は、出さない。
 *     値の無い項目は、出さない。真偽は、真のときだけ、表示名を、お知らせの箱で出す（調子が警告なら、注意の色）。アバターの印になる真偽（Misskey の語彙の avatarMark）は、絵の印が言うので、箱にしない。
 *     文字は、そのまま（表示名は、title）。
 *     見分ける名（役が identifier）は、書かれたまま（本家の MkAcct。呼び名と同じ文字でも、出す）。
 *     値を埋める文言を持つ数は、その文（Misskey の語彙の絵が付いていれば、文の手前に）。ほかは、表示名と値
 * - 設定（操作のフォーム）: 入力が、選択肢 1 つだけで、その既定の値（いまの値）が分かっている操作。ラジオボタンの組にして、選んだら、すぐ実行する（実行の口は、出さない）
 *   - 選択肢が 4 つまでで、どの表示名も短ければ（12 字まで）、横に並べる（本家の MkRadios）。5 つ以上か、長い表示名があるか、Misskey の語彙の folded が付いていれば、折りたたみ（本家の MkFolder）の中に、縦に並べ（本家の MkRadios の vertical。
 *     選択肢の箱・丸・文字は、横に並べるときと同じ）、見出しの下に、いま選んでいるものを 1 行で出す（全文は、ホストの吹き出し。開けば、全部の表示名が並ぶ）
 *   - 語彙の onOpen が付いていれば、折りたたみを開くたびに、同じ「もの」のその操作を実行する（口は出さない）
 *   - 待ちは、組を薄くして示す（窓は、出さない。口は disabled にしない: フォーカスを失わせない）。待ちのあいだの変更は、戻す。誤りは、窓で出す
 * - 設定の見出しの絵: 操作に、Misskey の語彙の絵が付いていれば、折りたたみの見出しの頭に出す（本家の MkFolder の icon）。選択肢ごとの絵（icons）は、選択肢の名前の手前に出す
 * - 実行（操作の口）: 主は、主の色の、丸いボタン。危険は、誤りの色の文字の、丸いボタン。重みの無いものは、ただのボタン。
 *   短い名前を宣言した操作は、見える文字を、短い名前に、読み上げの名前と吹き出しを、正式な名前にする。Misskey の語彙の絵は、口の中の、文字の手前に出す。
 *   実行の途中は、口を薄くして、押せなくし、マウスの形を「待ち」にする（本家の MkButton の wait と同じ。口の中に、待ちの印は、出さない。口は disabled にしない: フォーカスを失わせない）
 * NOTE: 名前（misskey…）は仮
 */
import { SUBMITTED, refusalLines } from 'msie/adapter/dom.contract.js'
import { INLINE_WAIT, courseWindow, expectCourse } from './course.js'
import { icon, notice, spinner } from './mark.js'
import { avatar, faceOf, handle, hideMenu, moveInMenu, showMenu, stillWaiting } from './parts.js'
import { attachTooltip, hostHasTooltip } from './tooltip.js'
import { avatarMarkOf, foldedOf, iconOf, iconsOf, onOpenOf, userPreviewOf, waitOf } from './vocabulary.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').Content} Content
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.contract.js').ThingRequirement} ThingRequirement
 * @typedef {import('msie/adapter/dom.contract.js').StateRequirement} StateRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 */

/** 横に並べるラジオボタンの、選択肢の数の上限。これより多ければ、折りたたみの中に、縦に並べる */
export const INLINE_CHOICES_MAX = 4
/**
 * 横に並べるラジオボタンの、表示名の長さの上限（字）。これより長い表示名が 1 つでもあれば、折りたたみの中に、縦に並べる
 * （本家の MkRadios の箱は、短い語に使われている。長い表示名は、幅 390 で、1 つが 1 行を取り、横並びにならない）。
 * NOTE: shortcut: 字の数で見ている（描いた幅では、ない）。実行時に決まる選択肢（機器など）は、作者が語彙の folded で、折りたたみにする
 */
export const INLINE_LABEL_MAX = 12
/** 閉じたヒントを覚える、保存場所の鍵の頭 */
const TIP_KEY = 'honiplug:tip:'

/** @param {HTMLElement} host 部品の要素。描き直させる（部品の中だけの様子が変わったとき） */
const redraw = (host) => { if ('requestUpdate' in host && typeof host.requestUpdate === 'function') host.requestUpdate() }

/** 「全てのヒントを隠す」を選んだことを覚える、保存場所の鍵 */
const ALL_TIPS_KEY = `${TIP_KEY}*`

/** @param {string} key @returns {boolean} そのヒントを、この端末で、もう閉じたか（全てのヒントを隠したときも）。保存場所を使えなければ、閉じていないものとして扱う */
function tipClosed(key) {
  try {
    return localStorage.getItem(`${TIP_KEY}${key}`) !== null || localStorage.getItem(ALL_TIPS_KEY) !== null
  } catch {
    return false
  }
}

/**
 * ヒントの箱（本家の MkTip）。閉じる口を押すと、その端末では、もう出さない。「…」の口は、全てのヒントを隠す項目だけのメニューを開く（本家と同じ項目）。
 * NOTE: 本家の「…」の口には、読み上げの名前が無い。ここは、名前（メニュー）を付ける。本家は、隠したあとに、済んだ印の窓を出すが、ここは、箱が消えるだけ
 * @param {StateRequirement} state 補助の説明を持つ状態
 * @param {Pick<Tools, 'html' | 'nothing' | 'host'>} tools
 * @returns {unknown}
 */
function tip(state, { html, nothing, host }) {
  const key = `${location.pathname}:${state.atom}`
  if (state.purpose === null || tipClosed(key)) return nothing
  const words = wordsFor(host)
  /** @param {string} stored 覚える鍵 */
  const close = (stored) => {
    try {
      localStorage.setItem(stored, '1')
    } catch {
      // 保存場所を使えなければ、覚えずに、次に描くとき、また出す
    }
    redraw(host)
  }
  /** @param {MouseEvent} event 「…」の口。メニューを、口の下に開く */
  const openMenu = (event) => {
    const button = event.currentTarget
    const menu = button instanceof HTMLElement ? button.parentElement?.querySelector('[popover]') : null
    if (!(button instanceof HTMLElement) || !(menu instanceof HTMLElement)) return
    const box = button.getBoundingClientRect()
    showMenu(menu, { x: box.left, y: box.bottom })
  }
  /** @param {MouseEvent} event メニューの項目。全てのヒントを隠す */
  const hideAll = (event) => {
    const menu = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('[popover]') : null
    if (menu instanceof HTMLElement) hideMenu(menu, false)
    close(ALL_TIPS_KEY)
  }
  return html`<div class="mk-tip">
    <div class="mk-tip-title"><i class="ti ti-bulb" aria-hidden="true"></i> ${words.tip}:</div>
    <div class="mk-tip-text">${state.purpose.split('\n').map((line) => html`<div>${line}</div>`)}</div>
    <div class="mk-tip-buttons">
      <button type="button" class="mk-button mk-primary mk-small" @click=${() => { close(`${TIP_KEY}${key}`) }}><i class="ti ti-check" aria-hidden="true"></i> ${words.gotIt}</button>
      <button type="button" class="mk-tip-more" aria-label=${words.menu} aria-haspopup="menu" @click=${openMenu}><i class="ti ti-dots" aria-hidden="true"></i></button>
      <div class="mk-menu" popover="manual" role="menu" @keydown=${moveInMenu}>
        <button type="button" class="mk-menu-item mk-menu-danger" role="menuitem" @click=${hideAll}><i class="ti ti-bulb-off" aria-hidden="true"></i>${words.hideAllTips}</button>
      </div>
    </div>
  </div>`
}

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
 * @returns {boolean} 呼び出し元に、読むことが許されていない状態か（読める条件が、呼び出し元のせいで偽。コアが、読みに行かずに断っている）。作者が、読む所で断ったもの（文を持つ）は、偽
 */
export const forbidden = ({ reading }) => reading?.form.run.refusal?.code === 'not_permitted'

/**
 * @param {StateRequirement} state
 * @returns {boolean} 事実だけの状態（値の形が、真偽の項目だけを持つ組）か。形で決める（まだ読めていないあいだも、同じ答え）。一覧・もの・文字や数を持つ組は、偽
 */
function factsOnly({ body }) {
  if (body.type !== 'value') return false
  /** @param {import('msie/core/shape.js').Shape} shape @returns {import('msie/core/shape.js').Shape} 省ける値の、中の形 */
  const inner = (shape) => (shape.kind === 'optional' ? inner(shape.inner) : shape)
  const shape = inner(body.shape)
  return shape.kind === 'object' && shape.entity === undefined && shape.fields.length > 0 && shape.fields.every((field) => inner(field.shape).kind === 'boolean')
}

/**
 * 事実だけの状態の、真の事実。表示名を、お知らせの箱で出す（行の、真偽の項目と同じ出し方。調子が警告なら、注意の色）。
 * @param {StateRequirement} state 事実だけの状態
 * @param {Pick<Tools, 'html'>} tools
 * @returns {unknown[]} 真の事実が無いか、まだ読めていなければ、空
 */
function factNotices({ body }, tools) {
  if (body.type !== 'value' || body.content.form !== 'pairs') return []
  return body.content.pairs.flatMap((pair) => (pair.content.form === 'boolean' && pair.content.value ? [notice(pair.tone === 'warning' ? 'warn' : 'info', pair.term, tools)] : []))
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
      ${states.map((state) => tip(state, tools))}
      ${repeat(requirement.children.filter((child) => child.type !== 'state' || !forbidden(child)), (child) => child.id, (child) => (child.type !== 'state' || authoredRefusal(child) !== null ? draw(child)
        // 事実だけの状態は、題の付いた箱にせず、真の事実の表示名を、お知らせの箱で出す。真の事実が無ければ（まだ読めていないあいだも）、何も出さない
        : factsOnly(child) ? factNotices(child, tools)
          : html`<section class="mk-panel mk-section" aria-labelledby="${child.id}-title">
        <h2 class="mk-section-title" id="${child.id}-title">${child.name}</h2>
        ${draw(child)}
      </section>`))}
    </div>`
  },
}

/**
 * @param {{ readonly extensions?: import('msie/adapter/dom.requirement.js').Extensions }} marked 要件（実行）か、表示名と値の組
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @returns {unknown} Misskey の語彙の絵と、あとの空き。付いていなければ、何も
 */
function drawnIcon(marked, tools) {
  const name = iconOf(marked)
  return name === null ? tools.nothing : tools.html`${icon(name, tools)} `
}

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
    if (content.form === 'image' || content.form === 'link' || content.form === 'empty' || told.has(pair.term)) return []
    // アバターの印になる真偽は、行の頭の絵の印が言っている（文では、繰り返さない）。待ちの事実は、口が言う
    if (content.form === 'boolean') return content.value && avatarMarkOf(pair) === null && !waitOf(pair) ? [notice(pair.tone === 'warning' ? 'warn' : 'info', pair.term, tools)] : []
    // 値を埋める文言を持つ数は、その文。語彙の絵は、文の手前に
    if (pair.valueText !== undefined) return [html`<div class="mk-row-fact">${drawnIcon(pair, tools)}${pair.valueText}</div>`]
    // 見分ける名は、書かれたまま（本家の MkAcct）
    if (pair.itemprop === 'identifier' && content.form === 'text') return [html`<div class="mk-row-sub"><span>${handle(content.text, tools)}</span></div>`]
    // 文字（作者や、ほかの利用者が書いたもの）は、そのまま。見分ける項目と、呼び名と同じ文字は、繰り返さない
    if (content.form === 'text') return content.text === requirement.key || content.text === requirement.name ? [] : [html`<div class="mk-row-sub" title=${pair.term}>${content.text}</div>`]
    // 数と、選択肢の表示名と、時刻は、表示名と値
    if (content.form === 'plain' || content.form === 'dateTime') return [html`<div class="mk-row-fact"><span class="mk-row-term">${pair.term}</span> <span>${content.text}</span></div>`]
    // NOTE: shortcut: 入れ子の値（組・並び・中のもの）は、行には出さない。そういう項目を持つ「絵のあるもの」を通すときに、出し方を決める
    return []
  })
}

/**
 * 行の中の、成り行きの窓が閉じたあと、窓を開いた口が、もう出ていなければ（排他な組の、反対の側に替わった）、フォーカスを、いちばん近い、いま出ている口へ移す
 * （排他な組の操作は、続けて並ぶ）。移さないと、フォーカスは、文書の頭へ戻る（キーボードでは、続きの操作まで、ページの頭から、たどり直すことになる）
 */
export const handOver = {
  capture: true,
  /** @param {Event} event 窓（dialog）の close。泡立たないので、行が、捕まえる側で聞く */
  handleEvent: (event) => {
    const closed = event.target
    const slot = closed instanceof HTMLDialogElement ? closed.closest('.mk-row-actions > *') : null
    if (!(closed instanceof HTMLDialogElement) || slot === null) return
    requestAnimationFrame(() => {
      const root = slot.getRootNode()
      const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement
      // フォーカスが、どこにも無いか、閉じた窓（か、その中の口）に残っている（ブラウザーは、次の描画で、文書の頭へ戻す）か、もう出ていない側の口に戻されたときだけ
      if (active !== null && active !== document.body && !closed.contains(active) && active.closest('.mk-row-actions > .mk-away') === null) return
      // 窓を開いた口が、もう出ていなければ、いちばん近い、出ている口へ。出ていて、フォーカスが戻らなかった（開く前の口が、もう出ていない）なら、その口へ
      const own = slot.querySelector('button:not(:disabled)')
      if (slot.classList.contains('mk-away')) focusNearest(slot)
      else if (own instanceof HTMLElement) own.focus()
    })
  },
}

/**
 * 行の操作の並びを描いたあと、フォーカスのある口が、もう出ていない側（排他な組の、反対の側に替わった）に在れば、フォーカスを、いちばん近い、いま出ている口へ移す。
 * 待ちを、口で示す操作は、窓を開かないので、窓が閉じたとき（handOver）ではなく、描いたときに見る。
 * Lit の ref には、描くたびに、新しい関数で包んで渡す（同じ関数のままだと、初めの 1 度しか、呼ばれない）
 * @param {Element | undefined} holder 操作の並び
 */
function keepFocus(holder) {
  if (!(holder instanceof HTMLElement)) return
  const root = holder.getRootNode()
  if (!(root instanceof ShadowRoot || root instanceof Document)) return
  // 描く前に、フォーカスのある口の箱を覚える（この関数は、箱のクラスが書き換わる前に、呼ばれる）
  const slot = root.activeElement?.closest('.mk-row-actions > *') ?? null
  if (slot === null || slot.parentElement !== holder) return
  // 箱の中の部品（反対の側の口）が描き終わってから、見る。覚えた箱が、もう出ていない側になっていて、フォーカスが、ほかへ移っていなければ、移す
  requestAnimationFrame(() => {
    const active = root.activeElement
    if (slot.classList.contains('mk-away') && (active === null || slot.contains(active))) focusNearest(slot)
  })
}

/** @param {Element} slot もう出ていない側の箱。いちばん近い、いま出ている箱の口へ、フォーカスを移す */
function focusNearest(slot) {
  const slots = [...(slot.parentElement?.children ?? [])]
  const here = slots.indexOf(slot)
  const next = slots.filter((other) => !other.classList.contains('mk-away'))
    .sort((one, other) => Math.abs(slots.indexOf(one) - here) - Math.abs(slots.indexOf(other) - here))
    .map((other) => other.querySelector('button:not(:disabled)')).find((button) => button !== null)
  if (next instanceof HTMLElement) next.focus()
}

/**
 * @param {Content} content ものの中身
 * @returns {boolean} ものが、待ちの事実（Misskey の語彙の wait を付けた真偽の項目が、真）を持つか。行・ものに添えた面・どのページにも残る面（persistent.js）が、同じ読みで、口を待ちにする
 */
export const hasWaitingFact = (content) => content.form === 'pairs' && content.pairs.some((pair) => pair.content.form === 'boolean' && pair.content.value && waitOf(pair))

/** @type {WeakMap<HTMLElement, Map<string, string>>} ものの操作を並べる部品の要素から、排他な組（事実の名前）ごとの、最後に分かっていた側（操作の名前）へ */
const lastSides = new WeakMap()
/** @type {WeakMap<HTMLElement, Map<string, string>>} ものの操作を並べる部品の要素から、排他な組（事実の名前）ごとの、ここで実行した操作（いまの側が、また分かるまで、覚える）へ */
const lastRan = new WeakMap()

/**
 * ものの操作の並び。行（もの）と、ものに添えた面（attached.js）が、同じ決まりで出す: 呼び出し元に許されていない操作の口は、出さない。排他な操作の組は、いまの側だけを出し、
 * 待ちは、口で示す（窓は、出さない）。口は、事実に従う（組のほかの操作が、実行の途中でも、替わった側の口は、押せる）。口が、反対の側に替わったら、フォーカスを、替わった口へ移す（並びを包む要素が、窓の close を handOver で聞くこと）。
 * @param {ThingRequirement} requirement
 * @param {Pick<Tools, 'html' | 'nothing' | 'repeat' | 'ref' | 'draw' | 'host'>} tools
 * @param {(action: FormRequirement) => readonly string[]} [more] 操作を置く箱に、足すクラス（置かれる所ごとの見た目のため）
 * @returns {{ drawn: unknown, stacked: boolean }} drawn は、操作の並び（出す操作が無ければ、何も）。stacked は、入力のある操作を持つか（行は、操作を、中身の下に、縦に並べる）
 */
export function actionsOf(requirement, tools, more = () => []) {
  const { html, nothing, repeat, ref, draw, host } = tools
  // 呼び出し元に許されていない操作の口は、出さない
  const actions = requirement.actions.filter((action) => action.run.refusal?.code !== 'not_permitted')
  const sets = requirement.exclusive ?? []
  const known = lastSides.get(host) ?? new Map()
  lastSides.set(host, known)
  /** @type {Map<string, string | null>} 組ごとの、出す側。いまの側が、まだ分からないあいだ（済んだあと、事実を読み直している途中）は、前に分かっていた側のまま */
  const sides = new Map(sets.map((set) => {
    if (set.current !== null) known.set(set.key, set.current)
    return [set.key, set.current ?? (set.undetermined ? known.get(set.key) ?? null : null)]
  }))
  const away = new Set(sets.flatMap((set) => (sides.get(set.key) == null ? [] : set.members.filter((member) => member !== sides.get(set.key)))))
  // 選択肢の折りたたみを開いた時に実行する操作（語彙の onOpen）は、口を出さない。フォームは、誤りの窓のために置き、setting の部品が送る
  const onOpen = new Set(requirement.actions.flatMap((action) => action.fields.flatMap((field) => onOpenOf(field.shape) ?? [])))
  // 排他な操作の組（済むと、反対の側に替わる）は、待ちの窓を出さない（口を、押せなくするだけ）
  const flipping = new Set(sets.flatMap((set) => set.members))
  // 口は、事実に従う（実行の途中かでは、決めない）: 実行の途中に、事実が先に替わったら、替わった側の口は、すぐ押せる。いまの側を、読み直している途中も、前に分かっていた側の口を、押せる
  // （実行のときに、コアが、読んでから確かめる）。待ちを出すのは、実行している操作そのものの口（フォームの busy）と、次の 2 つの、出ている側の口:
  // - その口の操作を、ここで実行して、済んだのに、いまの側が、まだ分からない（事実が替わるのを、1 度も見ていない。もう 1 度押させない）
  // - ものが、待ちの事実（Misskey の語彙の wait。真の真偽）を持つ
  const ran = lastRan.get(host) ?? new Map()
  lastRan.set(host, ran)
  for (const set of sets) {
    const running = requirement.actions.find((action) => action.busy && set.members.includes(action.atom))
    if (running !== undefined) ran.set(set.key, running.atom)
    else if (set.current !== null) ran.delete(set.key)
  }
  const waiting = hasWaitingFact(requirement.content)
  const settling = new Set(sets.flatMap((set) => {
    const side = sides.get(set.key)
    return side != null && (waiting || (set.current === null && ran.get(set.key) === side)) ? [side] : []
  }))
  // いまの側が、まだ分からない組があるあいだ（この「もの」の事実を、読み直している途中）は、組の外の操作（設定など）も、押せなくする
  const rereading = sets.some((set) => set.current === null && sides.get(set.key) != null)
  /** @param {FormRequirement} action @returns {FormRequirement} 待ちを出す口と、押せなくする口は、実行の途中として描かせる（フォームそのものは、そのまま: 成り行きは、実行した操作のフォームが持つ） */
  const settled = (action) => ((settling.has(action.atom) || (rereading && !flipping.has(action.atom))) && !action.run.busy ? { ...action, run: { ...action.run, busy: true } } : action)
  // 入力のある操作を持つものは、操作を、中身の下に、縦に並べる
  const stacked = actions.some((action) => action.fields.length > 0)
  /** @param {FormRequirement} action @returns {string} 操作を置く箱のクラス */
  const slot = (action) => [...(flipping.has(action.atom) || onOpen.has(action.atom) ? [INLINE_WAIT] : []), ...(away.has(action.atom) || onOpen.has(action.atom) ? ['mk-away'] : []), ...more(action)].join(' ')
  const drawn = actions.length === 0 ? nothing : html`<div class="mk-row-actions" ${ref((holder) => { keepFocus(holder) })}>${repeat(actions, (action) => action.key, (action) => html`<div class=${slot(action)} data-mk-operation=${action.atom}>${draw(settled(action))}</div>`)}</div>`
  return { drawn, stacked }
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'thing'>} */
export const misskeyRow = {
  tag: 'honiplug-row',
  render: (requirement, tools) => {
    const { html, nothing } = tools
    const { name, content } = requirement
    const { drawn, stacked } = actionsOf(requirement, tools)
    return html`<div class=${stacked ? 'mk-row mk-row-stacked' : 'mk-row'} @close=${handOver}>
      ${avatar(faceOf(content), name, tools, content.form === 'pairs' && content.pairs.some(userPreviewOf) ? requirement.key : null)}
      <div class="mk-row-body">
        <div id=${requirement.id} class="mk-row-facts">
          ${name === undefined ? nothing : html`<div class="mk-row-name" title=${requirement.kind ?? nothing}><span>${name}</span></div>`}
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
  render: (requirement, { html, nothing, draw }) => html`<div class="mk-panel" aria-current=${requirement.current ? 'true' : nothing}>${draw(requirement.content)}</div>`,
}

/** @type {WeakMap<HTMLElement, boolean>} 設定の部品の要素から、折りたたみが開いているかへ */
const opened = new WeakMap()

/**
 * 折りたたみを開いた時の操作を、同じ「もの」の、隠してあるフォームから送る。断られた時の誤りの窓は、そのフォームの部品が出す。
 * @param {HTMLElement} host 設定の部品の要素
 * @param {string} operation 操作の名前
 */
function submitHidden(host, operation) {
  const form = host.closest('.mk-row-actions')?.querySelector(`:scope > [data-mk-operation="${CSS.escape(operation)}"] form.mk-action`)
  if (form instanceof HTMLFormElement) form.requestSubmit()
}

/**
 * 折りたたみの見出しの下の文（いまの値）に、ホストの吹き出しを付ける。文は、出すたびに、要素から読む（値が替わる）
 * @param {Element | undefined} element
 */
const captionTooltip = (element) => { attachTooltip(element, () => element?.textContent?.trim() || null) }

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeySetting = {
  tag: 'honiplug-setting',
  render: (requirement, tools) => {
    const { html, nothing, ref, emit, host } = tools
    const [field] = requirement.fields
    const { control } = field
    if (control.form !== 'choice') return nothing
    const { run, busy } = requirement
    const current = control.initial
    // 口が、実行の途中として渡されたとき（もの の部品が、ものの事実を読み直しているあいだ、押せなくしている）も、変えられない
    const locked = busy || run.busy || !run.enabled
    const labelId = `${requirement.id}-label`
    const captionId = `${requirement.id}-caption`
    const reason = run.refusal === null ? nothing : refusalLines(run.refusal).join('\n')
    /**
     * 選んだら、すぐ実行する。変えられないあいだ（実行の途中・実行できない）は、選ばれている印を、いまの値へ戻し、フォーカスも、そこへ戻す
     * （印の無いラジオに、フォーカスを残すと、次の Tab は、組の外へ出ずに、印のある選択肢へ行く）
     * @param {Event} event
     */
    const change = (event) => {
      if (!(event.currentTarget instanceof HTMLFormElement)) return
      if (locked) {
        for (const input of event.currentTarget.querySelectorAll('input')) {
          input.checked = input.value === current
          if (input.checked) input.focus()
        }
        return
      }
      // 通信も待ちも無く終わる実行でも、誤りの窓が出るように、先に「送った」ことを覚える（course.js の操作のフォームと同じ）
      expectCourse(host)
      emit(SUBMITTED, { requirement, form: event.currentTarget })
    }
    /** @param {SubmitEvent} event Enter での送信は、しない（選ぶことが、実行） */
    const submit = (event) => { event.preventDefault() }
    /** @param {Element | undefined} group 描いた組。実行の途中でなければ、選ばれている印を、いまの値に合わせる（断られたあと、選んだままの印を、戻す） */
    const settle = (group) => {
      if (!(group instanceof HTMLElement) || busy) return
      for (const input of group.querySelectorAll('input')) input.checked = input.value === current
    }
    const folded = foldedOf(field.shape) || control.choices.length > INLINE_CHOICES_MAX || control.choices.some((choice) => [...choice.label].length > INLINE_LABEL_MAX)
    const pictures = iconsOf(field.shape)
    const options = control.choices.map((choice) => {
      const chosen = choice.value === current
      const picture = Object.hasOwn(pictures, choice.value) ? html`${icon(pictures[choice.value], tools)} ` : nothing
      // 変えられないあいだも、disabled にはしない（選んだ口が、実行の途中で disabled になると、フォーカスを失う）。組に、aria-disabled を付けて、変更を戻す
      const input = html`<input type="radio" class="mk-sr-only" name=${field.key} value=${choice.value} ?checked=${chosen}>`
      // 横に並べるときも、折りたたみの中に縦に並べるときも、選択肢は、同じ箱（本家の MkRadios の .optionRoot）
      return html`<label class=${chosen ? 'mk-radio mk-radio-checked' : 'mk-radio'}>${input}<span class="mk-radio-mark" aria-hidden="true"></span><span class="mk-radio-content">${picture}${choice.label}</span></label>`
    })
    const caption = field.description === null ? nothing : html`<div class="mk-setting-caption" id=${captionId}>${field.description}</div>`
    const group = (/** @type {string} */ classes) => html`<div class=${locked ? `${classes} mk-locked` : classes} role="radiogroup" aria-labelledby=${labelId} aria-disabled=${locked ? 'true' : nothing}
      aria-describedby=${field.description === null ? nothing : captionId} aria-busy=${busy ? 'true' : nothing} title=${reason} ${ref(settle)}>${options}</div>`
    if (!folded) {
      return html`<form novalidate class="mk-setting" @change=${change} @submit=${submit}>
          <div class="mk-setting-label" id=${labelId}>${field.label}</div>
          ${group('mk-radios')}
          ${caption}
        </form>
        ${courseWindow(requirement, tools, { quiet: true })}`
    }
    const open = opened.get(host) ?? false
    const bodyId = `${requirement.id}-body`
    const toggle = () => {
      opened.set(host, !open)
      redraw(host)
      const operation = onOpenOf(field.shape)
      if (!open && operation !== null) submitHidden(host, operation)
    }
    const chosenLabel = control.choices.find((choice) => choice.value === current)?.label ?? ''
    return html`<form novalidate class="mk-setting mk-folder" @change=${change} @submit=${submit}>
        <button type="button" class=${open ? 'mk-folder-header mk-folder-opened' : 'mk-folder-header'} aria-expanded=${open ? 'true' : 'false'} aria-controls=${bodyId} @click=${toggle}>
          ${iconOf(run) === null ? nothing : html`<span class="mk-folder-icon">${drawnIcon(run, tools)}</span>`}
          <span class="mk-folder-text">
            <span class="mk-folder-label" id=${labelId}>${field.label}</span>
            <span class="mk-folder-caption" title=${hostHasTooltip() ? nothing : chosenLabel} ${ref(captionTooltip)}>${chosenLabel}</span>
          </span>
          <span class="mk-folder-right"><i class=${open ? 'ti ti-chevron-up' : 'ti ti-chevron-down'} aria-hidden="true"></i></span>
        </button>
        <div class="mk-folder-body" id=${bodyId} ?hidden=${!open}>
          <div class="mk-folder-spacer">
            ${group('mk-radios mk-radios-vertical')}
            ${caption}
          </div>
        </div>
      </form>
      ${courseWindow(requirement, tools, { quiet: true })}`
  },
}

/**
 * 絵だけの口の所の印。操作を置く箱に、このクラスを付けると、その中の、絵（Misskey の語彙の絵）を持つ実行の口は、絵だけを見せる（名前は、読み上げの名前と、吹き出しに持つ）。
 * 場所の狭い所の部品（どのページにも残る面の行）が付ける。絵を持たない口は、名前のまま
 */
export const ICON_ONLY = 'mk-icon-only'

/** 吹き出しを付けない口の ref（同じ所に、付ける口と付けない口が来るので、関数を入れ替える） */
const ignore = () => {}

/** @type {import('msie/adapter/dom.lit.js').Declared<'run'>} */
export const misskeyRun = {
  tag: 'honiplug-run',
  render: (requirement, tools) => {
    const { html, nothing } = tools
    const { name, purpose, refusal, weight, shortName } = requirement
    const purposeId = `${requirement.id}-purpose`
    const refusalId = `${requirement.id}-refusal`
    const reason = refusal === null ? null : refusalLines(refusal).join('\n')
    // 説明の結び付け方は、既定の実行の部品と同じ（押せない理由は、説明を結び付けているボタンでは、そこへ足す。結び付けていないボタンでは、title）
    const described = [...requirement.describedBy, ...(purpose === null ? [] : [purposeId])]
    const linked = reason !== null && described.length > 0
    // 絵だけの口の所（部品が、操作を置く箱に ICON_ONLY のクラスを付けた所）では、絵を持つ口は、絵だけを見せる（重みの見た目も、付けない）
    const pictured = iconOf(requirement)
    const bare = pictured !== null && tools.host.closest(`.${ICON_ONLY}`) !== null
    // 短い名前を見せる口と、絵だけの口は、正式な名前を、吹き出し（title）と、読み上げの名前に持つ
    const renamed = shortName !== undefined || bare
    const title = [...(renamed ? [name] : []), ...(purpose === null ? [] : [purpose]), ...(reason === null ? [] : [reason])].join('\n')
    // 正式な名前だけを言う吹き出しは、ホストが出せるなら、ホストの物にする（ほかの文があるときは title のまま）
    const hosted = renamed && purpose === null && reason === null && hostHasTooltip()
    const classes = bare ? 'mk-run mk-run-bare' : weight === 'danger' ? 'mk-button mk-run mk-danger' : weight === 'primary' ? 'mk-button mk-run mk-gradate' : 'mk-run'
    // 実行の途中は、押せないことだけを伝える（aria-disabled。見た目は、薄くして、マウスの形を「待ち」に = 本家の MkButton の wait。待ちの印は、出さない）。
    // 口は disabled にしない（フォーカスを失わせない）。実行の途中であることは、操作のフォームの aria-busy が持つ
    return html`<button class=${classes} ?disabled=${!requirement.enabled} aria-disabled=${requirement.busy ? 'true' : nothing}
        aria-label=${renamed ? name : nothing} title=${hosted ? nothing : title || nothing} ${tools.ref(hosted ? attachTooltip : ignore)} aria-describedby=${[...described, ...(linked ? [refusalId] : [])].join(' ') || nothing}>${bare ? icon(pictured, tools) : html`${drawnIcon(requirement, tools)}${shortName ?? name}`}</button>
      ${purpose === null ? nothing : html`<span id=${purposeId} hidden>${purpose}</span>`}
      ${linked ? html`<span id=${refusalId} hidden>${reason}</span>` : nothing}`
  },
}

/**
 * 面の影の木に入る CSS（節・ヒント・行・設定・重みのある実行）。写した本家の決まり（ファイルは、本家の packages/frontend/src/ から）:
 * - 縦に並べた部品のあいだ（ヒントの中・入力のある行の中）: style.scss の ._gaps_s（10px）。節どうしのあいだは ._gaps（--MI-margin。parts.js の .mk-gaps）
 * - ヒントの箱: components/global/MkTip.vue（padding 12px 14px・文字 90%・中は _gaps_s）。「わかった」は MkButton の inline・primary・rounded・small（幅の下限 100px・padding 6px 12px・文字 90%）。
 *   「…」は style.scss の ._button（padding・枠線・背景・角丸・高さの下限を持たない）に、padding 8px と、左の空き 4px
 * - 行: 絵は components/global/MkAvatar.vue の .root（絵のリンクが、絵と同じ大きさの箱。行の高さは 16px）。行の口は MkButton の rounded・small（幅の下限 100px）
 * - 行に並ぶ、入力の無い操作の口（本家に、相手のページの 1 つの口を超える並びは無い。依頼主の直し）: 同じ幅で、8px あける。行が置かれる箱（面）の幅が 500px 以上なら横 1 列、
 *   狭ければ縦 1 列（画面の幅ではなく、箱の幅。ウィジェットや小窓の中でも、同じ決まり）
 * - 横に並べる選択肢: components/MkRadios.vue の .optionRoot（中身の幅の下限 60px + padding 8px 10px + 枠線 1px = 箱の幅の下限 82px。背景は、枠線の下へ塗らない）、
 *   .optionButton（丸。中身 14px + 枠線 2px = 18px）、.optionContent（丸との間 8px）。枠線の色は directives/adaptive-border.ts（自分の背景が、親の背景と同じなら、区切りの色）
 * - 折りたたみ: components/MkFolder.vue の .header・.headerIcon・.headerText（絵が無いときだけ、左に 4px）・.headerRight。中身の箱の余白は、MkFolder の既定の _spacer（14px。箱の幅が 450px を越えたら 22px）。
 *   中身の箱の地は、panel。折りたたみが、panel の箱の中に在るときは、ページの地の色（.body の .bgSame: 自分の背景が、親の背景と同じなら、bg）
 * - 縦に並べる選択肢（折りたたみの中）: components/MkRadios.vue の .vertical > .body（flex-direction: column。選択肢の箱は、横に並べるときと同じ .optionRoot で、幅いっぱいに伸びる）。
 *   枠線の色は、横に並べるときと同じ directives/adaptive-border.ts（親 = 折りたたみの中身の箱の地が、自分の背景と違えば、自分の背景の色）
 * - 設定のフォームの中の箱は、幅いっぱい（既定のスタイルの form の justify-items: start を、継がせない）
 * - 待ちの口: components/MkButton.vue の :disabled（薄く 0.5）と .wait（マウスの形を「待ち」に。本家と同じく、置かれる所ごとの口の決まりより、強く）
 */
export const PAGE_CSS = `
.mk-section { margin: 0; padding: 20px; overflow: visible; }
.mk-section-title { margin: 0 0 16px; padding: 0; border: 0; font-size: 1em; font-weight: bold; line-height: inherit; }
.mk-section .mk-gaps { gap: 12px; }
.mk-section .mk-panel { background: none; border-radius: 0; overflow: visible; }
.mk-section .mk-panel > honiplug-value { padding: 0; font-size: 1em; }
.mk-section .mk-loading { padding: 16px; }
.mk-section .mk-result { padding: 0; text-align: start; font-size: 0.9em; }
.mk-section .mk-result .mk-mark { display: none; }
.mk-tip { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; font-size: 90%; color: var(--MI_THEME-infoFg); background: var(--MI_THEME-infoBg); border-radius: var(--MI-radius, 12px); }
.mk-tip-title { font-weight: bold; }
.mk-tip-buttons { display: flex; align-items: center; }
.mk-tip-more { display: inline-block; min-block-size: 0; margin: 0 0 0 4px; padding: 8px; border: none; border-radius: 0; background: none; font: inherit; color: inherit; cursor: pointer; }
.mk-tip-more:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-menu-danger { color: var(--MI_THEME-error); }
.mk-tip-text { display: flex; flex-direction: column; gap: 10px; }
button.mk-button.mk-small { display: inline-block; inline-size: auto; margin: 0; padding: 6px 12px; font-size: 90%; }
.mk-row { display: flex; align-items: center; gap: 12px; }
.mk-row-stacked { align-items: flex-start; gap: 16px; }
.mk-row > :is(.mk-avatar-link, .mk-avatar-box) { margin-block-start: 8px; }
.mk-row-stacked > :is(.mk-avatar-link, .mk-avatar-box) { margin: 16px 8px 0; }
.mk-row-stacked > :is(.mk-avatar-link, .mk-avatar-box) > .mk-avatar { inline-size: 64px; block-size: 64px; }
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
  display: block; inline-size: max-content; min-inline-size: 100px; min-block-size: 0; padding: 6px 12px; border: none; border-radius: 999px; font: inherit; font-size: 90%; text-align: center; cursor: pointer;
  color: var(--MI_THEME-fgOnPanel, inherit); background: var(--MI_THEME-buttonBg); transition: background 0.1s ease;
}
.mk-row > .mk-row-actions button:not(:disabled):hover { background: var(--MI_THEME-buttonHoverBg); }
.mk-row > .mk-row-actions button:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
button.mk-button.mk-run { margin: 0; }
button.mk-run[aria-disabled="true"] { opacity: 0.5; cursor: wait !important; }
.mk-folder-icon { flex-shrink: 0; margin-inline-end: 0.75em; text-align: center; opacity: 0.8; }
button.mk-button.mk-gradate { font-weight: bold; color: var(--MI_THEME-fgOnAccent); background: linear-gradient(90deg, var(--MI_THEME-buttonGradateA, var(--MI_THEME-accent)), var(--MI_THEME-buttonGradateB, var(--MI_THEME-accent))); }
.mk-row > .mk-row-actions button.mk-gradate { color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); font-weight: bold; }
/* 主の色の口に乗せる・押すと、本家の MkButton と同じに、少し明るくする（gradate は両端の色を同じだけ）。実行の途中の口は、変えない */
button.mk-button.mk-gradate:not(:disabled, [aria-disabled="true"]):is(:hover, :active) { background: linear-gradient(90deg, hsl(from var(--MI_THEME-buttonGradateA, var(--MI_THEME-accent)) h s calc(l + 5)), hsl(from var(--MI_THEME-buttonGradateB, var(--MI_THEME-accent)) h s calc(l + 5))); }
.mk-row > .mk-row-actions button.mk-gradate:not(:disabled, [aria-disabled="true"]):is(:hover, :active) { background: hsl(from var(--MI_THEME-accent) h s calc(l + 5)); }
button.mk-button.mk-danger { font-weight: bold; color: var(--MI_THEME-error); }
form.mk-setting { display: block; margin: 0; justify-items: normal; }
.mk-setting-label { padding: 0 0 8px; font-size: 0.85em; }
.mk-setting-caption { padding: 8px 0 0; font-size: 0.85em; color: color(from var(--MI_THEME-fg, currentColor) srgb r g b / 0.75); }
.mk-radios { display: flex; flex-wrap: wrap; gap: 10px; }
.mk-radio { position: relative; display: inline-flex; align-items: center; box-sizing: content-box; min-inline-size: 60px; padding: 8px 10px; font-size: 90%; text-align: start; cursor: pointer;
  border: solid 1px var(--MI_THEME-panel, transparent); border-radius: 6px; background-color: var(--MI_THEME-panel); background-clip: padding-box; transition: all 0.2s; }
.mk-panel .mk-radio { border-color: var(--MI_THEME-divider, transparent); }
.mk-radio:hover { border-color: var(--MI_THEME-inputBorderHover, currentColor); }
.mk-radio:has(:focus-visible) { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: -2px; }
.mk-radio.mk-radio-checked { color: var(--MI_THEME-accent); border-color: var(--MI_THEME-accentedBg); background-color: var(--MI_THEME-accentedBg); cursor: default; }
.mk-radio-mark { position: relative; display: inline-block; flex: none; box-sizing: content-box; inline-size: 14px; block-size: 14px; border: solid 2px var(--MI_THEME-inputBorder, currentColor); border-radius: 100%; }
.mk-radio-content { display: flex; align-items: center; gap: 6px; margin-inline-start: 8px; }
.mk-radio-checked .mk-radio-mark { border-color: var(--MI_THEME-accent); }
.mk-radio-checked .mk-radio-mark::after { content: ""; position: absolute; inset: 3px; border-radius: 100%; background: var(--MI_THEME-accent); }
.mk-locked > label { opacity: 0.6; cursor: not-allowed; }
input.mk-sr-only { position: absolute; clip-path: inset(50%); overflow: hidden; inline-size: 1px; block-size: 1px; min-block-size: 0; margin: 0; padding: 0; border: 0; white-space: nowrap; }
.mk-radio { font-weight: normal; }
.mk-folder-header { display: flex; align-items: center; inline-size: 100%; box-sizing: border-box; padding: 9px 12px; border: none; border-radius: 6px; font: inherit; text-align: start;
  color: inherit; background: var(--MI_THEME-folderHeaderBg); cursor: pointer; }
.mk-folder-header:hover { background: var(--MI_THEME-folderHeaderHoverBg); }
.mk-folder-header:focus-visible { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-folder-opened { border-radius: 6px 6px 0 0; }
.mk-folder-text { flex: 1; min-inline-size: 0; padding-inline-end: 12px; overflow: hidden; }
.mk-folder-header > .mk-folder-text:first-child { padding-inline-start: 4px; }
.mk-folder-label, .mk-folder-caption { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-folder-caption { font-size: 0.85em; color: color(from var(--MI_THEME-fg, currentColor) srgb r g b / 0.75); }
.mk-folder-right { margin-inline-start: auto; white-space: nowrap; color: color(from var(--MI_THEME-fg, currentColor) srgb r g b / 0.75); }
.mk-folder-body { container-type: inline-size; border-radius: 0 0 6px 6px; background: var(--MI_THEME-panel); }
.mk-folder-body[hidden] { display: none; }
.mk-folder-spacer { padding: 22px; }
@container (max-width: 450px) { .mk-folder-spacer { padding: 14px; } }
.mk-radios-vertical { flex-direction: column; }
.mk-panel .mk-folder-body { background: var(--MI_THEME-bg); }
.mk-panel .mk-folder-body .mk-radio:not(.mk-radio-checked, :hover) { border-color: var(--MI_THEME-panel, transparent); }
`