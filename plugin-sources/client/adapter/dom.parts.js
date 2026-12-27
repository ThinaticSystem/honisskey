/**
 * dom アダプターの「部品」の、既定の集まり（12個）と、既定のスタイル standard（名前は仮）。いまの見た目を、そのまま部品に分けたもの。
 * 部品は、要件を受け取って描く。何を描くか（どの原子の、どんな値か）は要件が決めていて、部品は、要素と、支援技術向けの役割を決める。
 * 名前・説明・状態（実行の途中、直前の結果、開閉、不正、いま押せるか）は、要件に書かれた事実を、属性へ写すだけ。
 * 押せない理由、入力の説明・文字の長さと形、時刻は、元の要素が持つ意味（title、説明として結び付けた見えない文字、minlength・maxlength・pattern、time 要素）で出す。
 * 役割や aria の属性を、新しくは足さない。状態の loading、入力の busy、既定の値（control.initial）は、要件にあるだけで、ここでは何も出さない
 * （既定の値は、成功の後に、入力を、空へ戻すか、既定の値へ戻すかを、決めていないため。読むフォームの入力だけは、空に戻さないので、既定の値から始める）。
 * 外から読む状態（要件の reading）は、読むフォームと、続きを読む口と、溜めた項目を出す口を、どれも、ふつうのフォームとして、中身の前後に置く。
 * 相（読む前・途中・読めた・断られた）と、まだ分からないこと（実行の undetermined）は、要件にあるだけで、ここでは何も出さない。
 * 試し書き（語の一式・段 2）: 同じ事実についての、排他な操作の組（ものの exclusive）は、いまの側の操作だけを出す（事実が、まだ分からないあいだは、組の操作を、すべて出す）。
 * 実行の前の確かめ（フォームの confirm）は、dialog 要素の窓（showModal）で問う。窓の中は、method が dialog のフォームと、ボタン2つ。答えは、窓の returnValue で読む。
 * 操作の重み（フォームの weight）は、フォームのクラスに写す（主は、強調と同じ見た目。危険は、色を変える）。役割や aria は、足さない。
 *
 * どの部品も、影の木を持たない（部品の要素の子としてじかに描く）。ラベルと入力、説明の参照（id）、フォームの送信が、部品の境界をまたいで、そのまま働く。
 * 部品の要素は箱を作らないので、配置は、中の要素（section・form・li など）が、いままでどおり決める。
 *
 * どの部品も、Lit で短く書く形（render を持つ宣言）。約束どおりのカスタム要素は、mount のときに dom.lit.js が作る。ここは、lit を読み込まない。
 * tools.draw は、子の要件の、部品の要素（DOM の要素）を返す。Lit は、それをテンプレートにそのまま置ける。
 *
 * NOTE: 既定の CSS は、部品ごとに分けず、スタイルの css に1枚のまま置いている（仮）。部品をまたぐ選択子（見出しの行の中のフォーム、など）が多いため。
 * フォームの置き場所だけは、親の部品のクラスに頼らず、要件の事実（place）をフォームのクラスに写して選んでいる（ものの所のフォームには、クラスを付けない）
 */
import { originLines, refusalLines } from './dom.contract.js'
import { ANSWERED, SUBMITTED, TOGGLED, always, failure, field, form, item, list, on, part, result, run, state, style, surface, thing, value, zone } from './dom.style.js'

/**
 * @typedef {import('./dom.requirement.js').Content} Content
 * @typedef {import('./dom.requirement.js').FieldRequirement} FieldRequirement
 * @typedef {import('./dom.requirement.js').FormRequirement} FormRequirement
 * @typedef {import('./dom.lit.js').Tools} Tools
 */

/** 値が無いことの表示 */
const EMPTY_MARK = '—'
/** 読んだ値が古くなったことの説明（外から読む状態の、読む口に添える） */
const STALE_NOTE = '読んだあとに、変わっているかもしれません'
/** 値を返さない操作が終わったことの表示。操作の名前に添える */
const DONE_MARK = '✓'
/** 結果をファイルとして受け取れることの表示。操作の名前に添える */
const DOWNLOAD_MARK = '↓'
/** 確かめの窓の、ボタンの文字と、窓が閉じたときの値（dialog の returnValue）。実行する側だけが、値を持つ */
const CONFIRM_WORDS = Object.freeze({ decline: 'やめる', agree: '実行する', agreed: 'agreed' })

/**
 * 一行の入力の、input 要素の属性。step を付けないと、ブラウザーの上下の操作が整数ずつになる
 * @type {Readonly<Record<'text' | 'integer' | 'number' | 'secret' | 'uri', { type: string, inputmode?: string, autocomplete?: string, step?: string }>>}
 */
const LINE_INPUT = Object.freeze({
  text: { type: 'text' },
  integer: { type: 'number', inputmode: 'numeric' },
  number: { type: 'number', inputmode: 'decimal', step: 'any' },
  secret: { type: 'password', autocomplete: 'off' },
  uri: { type: 'url', inputmode: 'url' },
})

/**
 * 値の中身を描く。値の部品と、ものの部品と、結果の部品が使う。入れ子の値は、ここが続けて描く（入れ子の1つずつには、部品を選ばない）。
 * 値の中の、操作の付いたもの（thing）だけは、要件なので、スタイルが選んだ部品に描かせる。
 * @param {Content} content
 * @param {Pick<Tools, 'html' | 'nothing' | 'draw'>} tools
 * @param {string | null} [title] いちばん外の、表示名と値の組に付ける補助の説明
 * @returns {unknown} Lit が描けるもの
 */
export function drawContent(content, tools, title = null) {
  const { html, nothing } = tools
  switch (content.form) {
    case 'empty':
      return EMPTY_MARK
    case 'plain':
      return content.text
    case 'text':
      return html`<span class="text">${content.text}</span>`
    case 'dateTime':
      // 見える文字は、値のまま。時刻であることは、time 要素が持つ
      return html`<time datetime=${content.text}>${content.text}</time>`
    case 'image':
      // 絵。名前は、その項目の表示名
      return html`<img src=${content.url} alt=${content.alt} referrerpolicy="no-referrer">`
    case 'link':
      // 場所。見える文字は、値のまま
      return html`<a href=${content.url} rel="noreferrer">${content.text}</a>`
    case 'richText':
      // SAFETY: 文字は文字列のまま Lit へ渡すので、中の HTML は要素にならず、文字として置かれる
      return html`<span class="text">${content.parts.map((piece) => (typeof piece === 'string'
        ? piece
        : html`<img src=${piece.image} alt=${piece.alt} referrerpolicy="no-referrer">`))}</span>`
    case 'boolean':
      // 真偽は、操作できないチェックの部品で表す。文字にすると、作者の書いていない語（true / false）が画面に出る
      return html`<input type="checkbox" disabled aria-label=${content.label} ?checked=${content.value}>`
    case 'pairs':
      return html`<dl title=${title ?? nothing}>${content.pairs.map((pair) => html`<div><dt>${pair.term}</dt><dd>${drawContent(pair.content, tools)}</dd></div>`)}</dl>`
    case 'list':
      return html`<ul class="items">${content.items.map((entry) => html`<li>${drawContent(entry, tools)}</li>`)}</ul>`
    case 'case':
      return [html`<span class="text">${content.label}</span>`, content.rest === null ? nothing : drawContent(content.rest, tools)]
    case 'thing':
      return tools.draw(content.thing)
    default:
      return nothing
  }
}

/**
 * 入力の部品の中の、入力欄。形から決めた入力のしかた（control）を、要素にする。
 * @param {FieldRequirement} requirement
 * @param {Pick<Tools, 'html' | 'nothing' | 'repeat'>} tools
 * @param {string} classes 入力欄に付けるクラス
 * @returns {unknown}
 */
export function drawControl(requirement, { html, nothing, repeat }, classes = '') {
  const { id, key, control, fileKey, messages } = requirement
  const invalid = messages.length > 0 ? 'true' : nothing
  const error = messages.length > 0 ? `${id}-error` : nothing
  const named = classes === '' ? nothing : classes
  // 入力の説明は、title にする（見える文章にしない。ほかに説明を結び付けていないあいだは、支援技術に伝わる説明にもなる）
  const hint = requirement.description ?? nothing
  // 文字での入力とファイルの選択は、後から行ったほうが残る
  const clearFile = fileKey === null ? nothing : clearing(fileKey)
  // NOTE: 既定の値（control.initial）は、操作のフォームの入力欄には、入れていない。成功の後に、空へ戻すか、既定の値へ戻すかの、決めが要る。
  // 読むフォームの入力（prefilled）は、読んだあとも空に戻さないので、既定の値から始める
  const prefilled = requirement.prefilled === true
  switch (control.form) {
    case 'reference': {
      // 1つ選ぶ入力は、何も選んでいない状態から始める。いくつでも選べる入力は、選んだ数だけ、フォームの値に加わる。
      // 選択肢の文字は、ものの呼び名（宣言されていれば）。無ければ、見分ける値
      const { names } = control
      return html`<select id=${id} name=${key} class=${named} ?multiple=${control.many} title=${hint} aria-invalid=${invalid} aria-describedby=${error}>
        ${control.many ? nothing : html`<option value=""></option>`}
        ${repeat(control.options, (option) => option, (option) => html`<option value=${option} ?selected=${prefilled && control.initial.includes(option)}>${names !== undefined && Object.hasOwn(names, option) ? names[option] : option}</option>`)}
      </select>`
    }
    case 'choice':
      // 選択肢は値で使い回す
      return html`<select id=${id} name=${key} class=${named} title=${hint} aria-invalid=${invalid} aria-describedby=${error}>
        ${control.optional ? html`<option value=""></option>` : nothing}
        ${repeat(control.choices, (choice) => choice.value, (choice) => html`<option value=${choice.value} ?selected=${prefilled && control.initial === choice.value}>${choice.label}</option>`)}
      </select>`
    case 'boolean':
      return html`<input id=${id} name=${key} class=${named} type="checkbox" ?checked=${prefilled && control.initial} title=${hint} aria-invalid=${invalid} aria-describedby=${error}>`
    case 'multiline':
      return html`<textarea id=${id} name=${key} class=${named} minlength=${control.minLength ?? nothing} maxlength=${control.maxLength ?? nothing}
        title=${hint} aria-invalid=${invalid} aria-describedby=${error} @input=${clearFile}></textarea>`
    default: {
      const input = LINE_INPUT[control.input]
      // NOTE: 文字の長さの数え方は、スキーマ（Unicode の符号位置）と、属性（UTF-16 の符号単位）で違う。絵文字などでは、属性のほうが、先に上限に届く
      return html`<input id=${id} name=${key} class=${named} type=${input.type} inputmode=${input.inputmode ?? nothing}
        autocomplete=${input.autocomplete ?? nothing} min=${control.min ?? nothing} max=${control.max ?? nothing} step=${input.step ?? nothing}
        minlength=${control.minLength ?? nothing} maxlength=${control.maxLength ?? nothing} pattern=${control.pattern === null ? nothing : wholeValuePattern(control.pattern)}
        value=${prefilled && control.initial !== null ? control.initial : nothing}
        title=${hint} aria-invalid=${invalid} aria-describedby=${error} @input=${clearFile}>`
    }
  }
}

/**
 * スキーマの pattern を、input 要素の pattern 属性の書き方にする。
 * スキーマの pattern は、値のどこかに合えばよい。属性は、値の全体に合うことを求めるので、前後に、何文字でも合う部分を足す（^ と $ を書いた pattern は、そのまま全体に合うことを求める）。
 * @param {string} pattern スキーマの pattern（正規表現）
 * @returns {string}
 */
const wholeValuePattern = (pattern) => `[\\s\\S]*(?:${pattern})[\\s\\S]*`

/**
 * @param {string} other 同じフォームの、もう片方の入力の name
 * @returns {(event: Event) => void} 起きたら、もう片方の入力を空にする
 */
const clearing = (other) => (event) => {
  const control = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (event.currentTarget).form?.elements.namedItem(other)
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) control.value = ''
}

/**
 * 入力の部品の中の、ファイルを選ぶ入力。ファイルでも渡せる入力にだけ置く。
 * @param {FieldRequirement} requirement
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @param {string} labelId ラベルの要素の id。同じ名前を付ける
 * @returns {unknown}
 */
export function drawFileControl({ id, key, fileKey }, { html, nothing }, labelId) {
  return fileKey === null
    ? nothing
    : html`<input id=${`${id}-file`} name=${fileKey} type="file" aria-labelledby=${labelId} @change=${clearing(key)}>`
}

/** 面。区画（配置を持たない定義では、状態とフォーム）を、順に置く */
export const standardSurface = part(surface, {
  tag: 'msie-surface-view',
  render: (requirement, { drawAll }) => drawAll(requirement.children),
})

/**
 * 区画。見出し付きの区切り。役目を果たし終えた区画は、名前で開閉できる。
 * 区切りの要素は、開閉できるかに依らず同じにして、種類が変わっても、中の入力部品を作り直さない
 */
export const standardZone = part(zone, {
  tag: 'msie-zone',
  render: (requirement, { html, nothing, drawAll, emit }) => {
    if (requirement.name === null) return html`<div class="zone">${drawAll(requirement.children)}</div>`
    const headingId = `${requirement.id}-heading`
    const bodyId = `${requirement.id}-body`
    const title = requirement.foldable
      ? html`<button type="button" aria-expanded=${requirement.open ? 'true' : 'false'} aria-controls=${bodyId}
          @click=${() => { emit(TOGGLED, { key: requirement.key }) }}>${requirement.name}</button>`
      : requirement.name
    return html`<section class="zone" aria-labelledby=${headingId}>
      ${requirement.beside === null
        ? html`<h2 id=${headingId}>${title}</h2>`
        : html`<div class="heading-row"><h2 id=${headingId} title=${requirement.purpose ?? nothing}>${title}</h2>${requirement.open ? drawAll(requirement.beside) : nothing}</div>`}
      <div class="zone-body" id=${bodyId} ?hidden=${!requirement.open}>${drawAll(requirement.children)}</div>
    </section>`
  },
})

/** 状態。見出しと中身。title は、ほかに説明を結び付けていない要素では、支援技術に伝わる説明にもなる */
export const standardState = part(state, {
  tag: 'msie-state',
  render: (requirement, { html, nothing, draw, drawAll }) => {
    const headingId = `${requirement.id}-heading`
    const heading = requirement.level === 2
      ? html`<h2 id=${headingId} title=${requirement.purpose ?? nothing}>${requirement.name}</h2>`
      : html`<h3 id=${headingId} title=${requirement.purpose ?? nothing}>${requirement.name}</h3>`
    const { reading } = requirement
    if (reading === undefined) {
      return html`<section aria-labelledby=${headingId}>
      ${requirement.beside === null ? heading : html`<div class="heading-row">${heading}${drawAll(requirement.beside)}</div>`}
      ${draw(requirement.body)}
    </section>`
    }
    // 外から読む状態。読むフォーム（引数の入力と、読む口）を、見出しの次に置く。溜めた項目を出す口と、手前の続きを読む口は、中身の手前、続きを読む口は、中身のあとに置く。
    // 読んでいる途中は、読むフォームの busy（フォームの aria-busy と、ボタンの aria-disabled）で伝わる。区切りには、何も足さない。
    // 読んだ値が古くなったことは、読む口の title に出す（見える文章にはしない）
    const [earlier, later] = ['before', 'after'].map((toward) => reading.more.find((more) => more.toward === toward)?.form ?? null)
    return html`<section aria-labelledby=${headingId}>
      ${requirement.beside === null ? heading : html`<div class="heading-row">${heading}${drawAll(requirement.beside)}</div>`}
      <div class="reading" title=${reading.stale ? STALE_NOTE : nothing}>${draw(reading.form)}</div>
      ${reading.held === null ? nothing : draw(reading.held.form)}
      ${earlier === null ? nothing : draw(earlier)}
      ${draw(requirement.body)}
      ${later === null ? nothing : draw(later)}
    </section>`
  },
})

/** 一覧 */
export const standardList = part(list, {
  tag: 'msie-list',
  render: (requirement, { html, drawAll }) => html`<ul class="items">${drawAll(requirement.items)}</ul>`,
})

/** 一覧の項目。直前の操作の結果である項目は、aria-current で伝える */
export const standardItem = part(item, {
  tag: 'msie-item',
  render: (requirement, { html, nothing, draw }) => html`<li aria-current=${requirement.current ? 'true' : nothing}>${draw(requirement.content)}</li>`,
})

/** 操作の付いたもの。中身のあとに、操作のフォームを並べる。中身を包む要素に、要件の id を付けて、操作の説明として参照できるようにする */
export const standardThing = part(thing, {
  tag: 'msie-thing',
  render: (requirement, tools) => {
    const { name, aspects } = requirement
    // 排他な操作の組は、いまの側の操作だけを出す。事実が、まだ分からない組は、組の操作を、すべて出す。
    // いまの側でなくても、失敗の文言を出している操作は、残す（読み直しで、いまの側が替わっても、断りの文言を消さない）
    const away = new Set((requirement.exclusive ?? []).flatMap((set) => (set.current === null ? [] : set.members.filter((member) => member !== set.current))))
    const actions = away.size === 0 ? requirement.actions : requirement.actions.filter((action) => !away.has(action.atom) || action.failure !== null)
    if (name === undefined && aspects === undefined) {
      return tools.html`<div id=${requirement.id}>${drawContent(requirement.content, tools)}</div>
    <div class="actions">${tools.drawAll(actions)}</div>`
    }
    // 呼び名を宣言したものは、中身の手前に、呼び名を置く（種類の表示名は、その title）。別の形を読む口は、操作の手前に並べる
    return tools.html`<div id=${requirement.id}>
        ${name === undefined ? tools.nothing : tools.html`<p class="name" title=${requirement.kind ?? tools.nothing}>${name}</p>`}
        ${drawContent(requirement.content, tools)}
      </div>
      <div class="actions">${tools.drawAll(aspects ?? [])}${tools.drawAll(actions)}</div>`
  },
})

/** 値 */
export const standardValue = part(value, {
  tag: 'msie-value',
  // 空のときの文（宣言に書いてあって、読めて 0 件のときだけ、要件にある）は、値が無いことの印の代わりに、文として出す
  render: (requirement, tools) => (requirement.empty === undefined
    ? drawContent(requirement.content, tools, requirement.purpose)
    : tools.html`<p class="empty">${requirement.empty}</p>`),
})

/**
 * フォーム。本物の form 要素を1つ持ち、送信を SUBMITTED で返す。入力の値は、アダプターが、この form の FormData から読む。
 * 最後の結果を置く所（status）は、結果が無いあいだも、読み上げの領域として置いておく
 */
export const standardForm = part(form, { tag: 'msie-form', render: drawForm })

/**
 * 既定のフォームの描き方。影の木を持つフォーム（テスト用）も、同じ描き方を使う。
 * @param {FormRequirement} requirement
 * @param {Tools} tools
 * @returns {unknown}
 */
export function drawForm(requirement, tools) {
  const drawn = drawPlainForm(requirement, tools)
  // 確かめを宣言していない操作のフォームは、前と同じ（form 要素だけ）。宣言した操作のフォームは、form の次に、確かめの窓の場所を持つ
  return requirement.confirm === undefined ? drawn : [drawn, drawConfirm(requirement, requirement.confirm.asking, tools)]
}

/**
 * 実行の前の確かめの窓。問うているあいだだけ、dialog 要素を置いて、モーダルで開く。答えは、窓が閉じたときに、ANSWERED で返す。
 * 窓の中のフォーム（method が dialog）のボタンを押すと、窓が閉じて、押したボタンの値が、窓の returnValue になる。Esc で閉じたときは、値が無い（やめる）。
 * @param {FormRequirement} requirement
 * @param {string | null} asking 問いの文。問うていなければ null
 * @param {Pick<Tools, 'html' | 'nothing' | 'ref' | 'emit'>} tools
 * @returns {unknown}
 */
function drawConfirm(requirement, asking, { html, nothing, ref, emit }) {
  if (asking === null) return nothing
  /** @param {Element | undefined} element 描いた dialog 要素 */
  const open = (element) => {
    // 描いた要素は、まだ文書に繋がっていないことがあるので、繋がったあとに開く
    queueMicrotask(() => { if (element instanceof HTMLDialogElement && element.isConnected && !element.open) element.showModal() })
  }
  return html`<dialog ${ref(open)} @close=${(/** @type {Event} */ event) => {
    emit(ANSWERED, { requirement, confirmed: /** @type {HTMLDialogElement} */ (event.currentTarget).returnValue === CONFIRM_WORDS.agreed })
  }}>
      <form method="dialog">
        <p>${asking}</p>
        <button>${CONFIRM_WORDS.decline}</button>
        <button value=${CONFIRM_WORDS.agreed}>${CONFIRM_WORDS.agree}</button>
      </form>
    </dialog>`
}

/**
 * @param {FormRequirement} requirement
 * @param {Tools} tools
 * @returns {unknown} form 要素。ほかの所で始められた操作（place が apart）で、入力が無ければ、実行の口は、出さない（成り行きだけを出す）
 */
function drawPlainForm(requirement, { html, nothing, draw, drawAll, emit }) {
  // 重みは、クラスに写す。主は、強調する主な操作と同じ見た目
  const classes = [requirement.place === 'thing' ? '' : requirement.place, requirement.emphasized || requirement.weight === 'primary' ? 'primary' : '', requirement.weight === 'danger' ? 'danger' : '']
    .filter((name) => name !== '').join(' ')
  return html`<form novalidate class=${classes === '' ? nothing : classes} aria-busy=${requirement.busy ? 'true' : nothing}
      @submit=${(/** @type {SubmitEvent} */ event) => {
        event.preventDefault()
        emit(SUBMITTED, { requirement, form: event.currentTarget })
      }}>
      ${drawAll(requirement.fields)}
      ${requirement.place === 'apart' && requirement.fields.length === 0 ? nothing : draw(requirement.run)}
      ${requirement.progress === null ? nothing : html`<div role="group" aria-label=${requirement.name}>${draw(requirement.progress)}</div>`}
      <div role="status">${requirement.result === null ? nothing : draw(requirement.result)}</div>
      ${requirement.failure === null ? nothing : draw(requirement.failure)}
    </form>`
}

/** 入力。ラベルと、入力欄と、不正の文言。入力欄は、項目名を name に持ち、フォームの値に加わる */
export const standardField = part(field, {
  tag: 'msie-field',
  render: (requirement, tools) => {
    const { html, nothing } = tools
    const { id, label, messages } = requirement
    const labelId = `${id}-label`
    return html`<div class="field">
      <label id=${labelId} for=${id}>${label}</label>
      ${drawControl(requirement, tools)}
      ${drawFileControl(requirement, tools, labelId)}
      ${messages.length > 0 ? html`<p id=${`${id}-error`} class="error">${messages.join(' ')}</p>` : nothing}
    </div>`
  },
})

/**
 * 実行。フォームを送信するボタン。補助の説明は、見えない要素にして、ものの中身と一緒に、説明として結び付ける。
 * 押せない理由は、補助の説明と同じ出し方（title と、説明）にする。見える文章にはしない
 */
export const standardRun = part(run, {
  tag: 'msie-run',
  render: (requirement, { html, nothing }) => {
    const { name, purpose, refusal } = requirement
    const purposeId = `${requirement.id}-purpose`
    const refusalId = `${requirement.id}-refusal`
    const reason = refusal === null ? null : refusalLines(refusal).join('\n')
    // 説明を結び付けると title は説明に使われなくなるので、補助の説明も、一緒に結び付ける
    const described = [...requirement.describedBy, ...(purpose === null ? [] : [purposeId])]
    // 押せない理由は、説明を結び付けているボタンでは、そこへ足す。結び付けていないボタンでは、title が、そのまま説明になる（aria の属性を、新しくは足さない）
    const linked = reason !== null && described.length > 0
    const title = [...(purpose === null ? [] : [purpose]), ...(reason === null ? [] : [reason])].join('\n')
    return html`<button ?disabled=${!requirement.enabled} aria-disabled=${requirement.busy ? 'true' : nothing} title=${title || nothing}
        aria-describedby=${[...described, ...(linked ? [refusalId] : [])].join(' ') || nothing}>${name}</button>
      ${purpose === null ? nothing : html`<span id=${purposeId} hidden>${purpose}</span>`}
      ${linked ? html`<span id=${refusalId} hidden>${reason}</span>` : nothing}`
  },
})

/** 結果 */
export const standardResult = part(result, {
  tag: 'msie-result',
  render: (requirement, tools) => {
    const { name } = requirement
    if (requirement.show === 'done') return `${name} ${DONE_MARK}`
    if (requirement.show === 'download') return tools.html`<a href=${requirement.href ?? ''} download=${requirement.fileName ?? ''}>${name} ${DOWNLOAD_MARK}</a>`
    return requirement.content === null ? tools.nothing : drawContent(requirement.content, tools)
  },
})

/** 失敗 */
export const standardFailure = part(failure, {
  tag: 'msie-failure',
  render: (requirement, { html }) => {
    // 作者の断り（種類と、出どころと、待つ秒数を持つ）は、出どころと、待つ秒数を、文言の次の行に出す
    const origin = requirement.refusal === undefined ? [] : originLines(requirement.refusal)
    if (origin.length > 0) {
      return html`<div role="alert">
        <p>${requirement.message}</p>
        ${requirement.details.map((detail) => html`<p>${detail}</p>`)}
        ${origin.map((line) => html`<p class="origin">${line}</p>`)}
      </div>`
    }
    return requirement.of === 'read'
      ? html`<p role="alert">${requirement.message}</p>`
      : html`<div role="alert">
        <p>${requirement.message}</p>
        ${requirement.details.map((detail) => html`<p>${detail}</p>`)}
      </div>`
  },
})

const STANDARD_CSS = `
:host {
  --line: color-mix(in srgb, CanvasText 22%, Canvas);
  --muted: color-mix(in srgb, CanvasText 68%, Canvas);
  --error: light-dark(#a80000, #ffb3ab);
  --recent: CanvasText;
  display: block;
  box-sizing: border-box;
  max-inline-size: 44rem;
  margin-inline: auto;
  padding: 1rem;
  font: 1rem/1.6 system-ui, sans-serif;
  color: CanvasText;
  background: Canvas;
  color-scheme: light dark;
  overflow-wrap: anywhere;
  line-break: strict;
}
*, *::before, *::after { box-sizing: border-box; }
section, form.block { margin-block: 0 1.5rem; }
form.block { padding: 1rem; border: 1px solid var(--line); border-radius: 0.5rem; }
h2 { margin: 0 0 0.5rem; padding-block-end: 0.25rem; border-block-end: 2px solid var(--line); font-size: 1.25rem; line-height: 1.4; }
p { margin: 0; }
/* 列の幅を中身（ファイル選択の部品など）の幅で決めさせない。決めさせると、入力欄が親の箱からはみ出す */
form, .field { display: grid; grid-template-columns: minmax(0, 1fr); min-inline-size: 0; }
form { gap: 0.75rem; justify-items: start; }
.field { gap: 0.25rem; inline-size: 100%; }
label { font-size: 0.9375rem; font-weight: 600; }
input, select, textarea, button { max-inline-size: 100%; font: inherit; }
input:not([type="checkbox"], [type="file"]), select, textarea {
  inline-size: 100%;
  min-block-size: 2.75rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--muted);
  border-radius: 0.375rem;
  color: inherit;
  background: Canvas;
}
textarea { min-block-size: 7rem; resize: vertical; }
input[type="checkbox"] { inline-size: 1.125rem; block-size: 1.125rem; margin: 0; vertical-align: -0.125em; }
:is(input, select, textarea)[aria-invalid="true"] { border: 2px solid var(--error); }
button { min-block-size: 2.75rem; padding: 0.5rem 1rem; border: 1px solid var(--muted); border-radius: 0.375rem; font-weight: 600; cursor: pointer; }
button:disabled { cursor: not-allowed; }
button[aria-disabled="true"] { opacity: 0.6; cursor: progress; }
.error, [role="alert"] { color: var(--error); font-weight: 600; }
/* 印は見た目だけ。読み上げには、役割と結び付けで伝わる */
.error::before, [role="alert"] > p:first-child::before { content: "! " / ""; }
ul { margin: 0; padding: 0; list-style: none; }
/* 項目は、値の中の並びでは ul のじかの子、一覧の部品では、項目の部品の要素を1つ挟んだ子 */
.items > li, .items > * > li { display: grid; gap: 0.625rem; padding-block: 0.75rem; border-block-end: 1px solid var(--line); }
.items > li:first-child, .items > :first-child > li { padding-block-start: 0; }
.items > li:last-child, .items > :last-child > li { padding-block-end: 0; border-block-end: 0; }
/* 直前の操作の結果である項目は、行頭の線で見分ける。結果をボタンのそばに描くとき（status）と同じ置き方で、色だけを濃くする。支援技術には aria-current で伝わる */
.items > * > li[aria-current="true"] { padding-inline-start: 0.75rem; border-inline-start: 3px solid var(--recent); }
.actions { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0.75rem; }
.actions > * > form:has(.field) { flex: 1 1 100%; }
dl { display: flex; flex-wrap: wrap; gap: 0.125rem 1.25rem; margin: 0; }
dl > div { display: flex; gap: 0.5rem; min-inline-size: 0; }
dt { flex: none; color: var(--muted); }
dd { margin: 0; min-inline-size: 0; }
.text { white-space: pre-wrap; }
.text img { inline-size: auto; block-size: 1.25em; max-inline-size: 100%; vertical-align: -0.25em; }
form > [role="group"], [role="status"]:not(:empty) { padding-inline-start: 0.75rem; border-inline-start: 3px solid var(--line); }
/* 空の status は、読み上げの領域として残したまま、並びから外して隙間を作らせない */
[role="status"]:empty { position: absolute; }
/* ここから下は、配置を持つ定義だけに効く。区画どうしの間は、区画の中より広く空ける */
.zone { margin-block: 0 3.5rem; }
:is(.zone, .zone-body) > :last-child > :is(section, form) { margin-block-end: 0; }
.zone > h2 { margin: 0 0 1rem; padding: 0; border: 0; }
.zone > h2, .zone > .heading-row > h2 { font-size: 1.5rem; }
/* 畳める区画の名前は、押して開閉するボタンにする。見た目は見出しのまま。印は見た目だけで、開閉は aria-expanded で伝わる */
h2 > button { min-block-size: 2.75rem; padding: 0; border: 0; color: inherit; background: none; text-align: start; }
h2 > button::before { content: "▸ " / ""; }
h2 > button[aria-expanded="true"]::before { content: "▾ " / ""; }
h3 { margin: 0; font-size: 1.25rem; line-height: 1.4; }
.heading-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; margin-block-end: 0.5rem; padding-block-end: 0.25rem; border-block-end: 2px solid var(--line); }
.heading-row > :is(h2, h3) { flex: 1 1 auto; margin: 0; padding: 0; border: 0; }
/* 見出しの行のボタンは行の端に留め、実行の結果は、行を高くしないよう、ボタンの手前に並べる */
form.beside { display: flex; flex-flow: row-reverse wrap; align-items: center; gap: 0.5rem 0.75rem; }
/* 目立たせるのは、押せるあいだだけ。押せないボタンは、ほかの押せないボタンと同じに見せる */
form.primary > * > button:enabled { color: Canvas; background: CanvasText; border-color: CanvasText; }
/* ここから下は、外から読む状態と、呼び名を宣言したものにだけ効く */
.reading { margin-block-end: 0.75rem; }
.reading:not(:has(.field)) form { justify-items: end; }
.name { font-weight: 600; }
.empty, .origin { color: var(--muted); }
.origin { font-weight: 400; }
/* ここから下は、重みと、確かめを宣言した操作にだけ効く。危険な操作は、押せるあいだ、色で見分ける（意味は、色だけに持たせない。確かめは、別に宣言する） */
form.danger > * > button:enabled { color: var(--error); border-color: var(--error); }
dialog { max-inline-size: min(32rem, calc(100vw - 2rem)); padding: 1.25rem; border: 1px solid var(--muted); border-radius: 0.5rem; color: CanvasText; background: Canvas; }
dialog > form { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.75rem; }
dialog > form > p { flex: 1 1 100%; }
`

/**
 * 既定のスタイル。いまの見た目。どの種類の要件にも、既定の部品を選ぶ。
 * NOTE: 名前（standard）は仮
 */
export const standard = style({
  choose: [
    on(surface, always, standardSurface),
    on(zone, always, standardZone),
    on(state, always, standardState),
    on(list, always, standardList),
    on(item, always, standardItem),
    on(thing, always, standardThing),
    on(value, always, standardValue),
    on(form, always, standardForm),
    on(field, always, standardField),
    on(run, always, standardRun),
    on(result, always, standardResult),
    on(failure, always, standardFailure),
  ],
  css: STANDARD_CSS,
})
