/**
 * Misskey の見た目の部品のうち、利用者ごとの設定の面（面の site が settings。本家の「設定 → HoniPlug」の中の、プラグインの節）のもの。
 * 要件の種類と、要件の事実だけで選ばれる（style.js。ものの名前・状態の名前・操作の名前は、見ない。どの作者の、どの宣言にも、同じ部品が当たる）。
 * 寸法と色は、本家の MkFolder・MkSwitch（MkSwitch.button）・MkInput（manualSave）の CSS を写した。本家の Vue の部品は、動かしていない。
 *
 * - 面: 状態 1 つを、折りたたみ 1 つにして、縦に並べる（題は、状態の表示名。節の題は、ホストが持つ）。初めは閉じている。
 *   値が「もの」でない状態（無い = null を含む）のうち、値の無いものは、何も描かない。呼び出し元に読むことが許されていない状態も、出さない。
 *   どの状態も、まだ読めていないあいだは、待ちの印 1 つだけ
 *   - 見出しの右の要約: 調子の無い初めの真偽が偽なら「なし」。真なら（真偽が無ければ、そのまま）、値を埋める文言を持つ初めの数の文。どちらも無く、真偽が真なら「有効」
 *   - 中身: 入力のいまの値の出どころになった項目は、事実としては出さない（スイッチと入力欄が言う）。残りの事実は、行と同じ決まり（真の真偽は、知らせの箱）。そのあとに、操作の口（書いた順。
 *     呼び出し元に許されていない操作は、出さない）
 * - スイッチ: 入力が真偽 1 つの操作。切り替えると、すぐ実行する。つまみの位置は、事実に従う（済むまで、動かない。本家の MkSwitch と同じ）。入力の説明は、下に小さく
 * - 数: 入力が数 1 つの操作。入力欄（単位は、右に重ねる）と、書き換えたあいだの「保存」の口。Enter では、保存しない（本家の MkInput の manualSave と同じ）。
 *   入力の不正は、誤りの窓で出す（文は、スキーマの文。読めない数・空も、スキーマが判断する）
 * - 実行の途中は、口を disabled にしない（フォーカスを失わせない）。指せる条件が偽のあいだは、disabled
 * - ホストの設定の検索で選ばれた項目（面を置く要素の属性 MARKED）は、本家の SearchMarker と同じに、光らせて、見える所まで送る。閉じた折りたたみの中の項目は、開くまで、折りたたみを光らせる
 */
import { MARKED, SUBMITTED, refusalLines } from 'msie/adapter/dom.contract.js'
import { courseWindow, expectCourse } from './course.js'
import { redraw } from './element.js'
import { folder } from './folder.js'
import { spinner } from './mark.js'
import { forbidden, stillWaiting } from './parts.js'
import { factsOf } from './row.js'
import { wordsFor } from './words.js'

/**
 * @typedef {import('msie/adapter/dom.contract.js').StateRequirement} StateRequirement
 * @typedef {import('msie/adapter/dom.contract.js').ThingRequirement} ThingRequirement
 * @typedef {import('msie/adapter/dom.contract.js').FormRequirement} FormRequirement
 * @typedef {import('msie/adapter/dom.lit.js').Tools} Tools
 * @typedef {import('./words.js').Words} Words
 */

/** 面の部品が、中の操作のフォームに付ける印（部品どうしの約束。style.js が、スイッチと数の部品を選ぶのに読む） */
export const IN_SETTINGS = 'settings'

/**
 * @param {ThingRequirement} thing
 * @param {Words} words
 * @returns {string} 折りたたみの見出しの右の要約
 */
function summaryOf(thing, words) {
  const pairs = thing.content.form === 'pairs' ? thing.content.pairs : []
  const flag = pairs.find((pair) => pair.content.form === 'boolean' && pair.tone === undefined)
  if (flag?.content.form === 'boolean' && !flag.content.value) return words.none
  return pairs.find((pair) => pair.valueText !== undefined)?.valueText ?? (flag === undefined ? '' : words.enabled)
}

/** @param {HTMLElement} host 部品の要素 @returns {string | null} 面で示す項目の鍵（面を置く要素の属性。影の木の外へ、遡って読む） */
function markedOf(host) {
  /** @type {Element | null} */
  let element = host
  while (element !== null) {
    const found = element.closest(`[${MARKED}]`)
    if (found !== null) return found.getAttribute(MARKED)
    const tree = element.getRootNode()
    element = tree instanceof ShadowRoot ? tree.host : null
  }

  return null
}

/** @type {WeakSet<Element>} 見える所まで送るのを、待ち始めた所 */
const revealing = new WeakSet()

/** @param {Element | undefined} element 示す所かもしれない要素。示す所なら、見えるようになったとき、1 度だけ、まん中へ送る（本家の SearchMarker は、描いたときに送る） */
function reveal(element) {
  if (!(element instanceof HTMLElement) || revealing.has(element)) return

  revealing.add(element)
  const watcher = new ResizeObserver(() => {
    if (element.offsetHeight === 0) return
    watcher.disconnect()
    if (element.classList.contains('mk-marked')) element.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })

  watcher.observe(element)
}

/** @type {WeakMap<HTMLElement, Set<string>>} 面の部品の要素から、開いている折りたたみ（状態の名前）へ */
const openFolders = new WeakMap()
/** @type {WeakMap<object, FormRequirement>} 操作の要件から、面の印を付けた要件へ */
const marked = new WeakMap()

/**
 * @param {FormRequirement} action
 * @returns {FormRequirement} 面の印を付けた要件。同じ操作の要件には、同じものを返す（部品が自分で描き直しても、同じ子の要素が使われる = 入力の途中の値と、部品の覚えが残る）
 */
function inPanel(action) {
  const found = marked.get(action) ?? /** @type {FormRequirement} */ ({ ...action, panel: IN_SETTINGS })
  marked.set(action, found)
  return found
}

/**
 * @param {StateRequirement} state
 * @param {ThingRequirement} thing
 * @param {Tools} tools
 * @returns {unknown}
 */
function settingsFolder(state, thing, tools) {
  const { html, repeat, draw, ref, host } = tools
  const opened = openFolders.get(host) ?? new Set()
  openFolders.set(host, opened)
  const open = opened.has(state.atom)

  const toggle = () => {
    if (!opened.delete(state.atom)) opened.add(state.atom)
    redraw(host)
  }

  // 入力のいまの値の出どころになった項目は、事実として出さない
  const facts =
    thing.content.form === 'pairs' ? factsOf({ ...thing, content: { form: 'pairs', pairs: thing.content.pairs.filter((pair) => !pair.edited) } }, tools) : []
  const actions = thing.actions.filter((action) => action.run.refusal?.code !== 'not_permitted')
  const marked = markedOf(host)
  const inside = actions.some((action) => action.fields.some((field) => `${action.atom}.${field.key}` === marked))
  const shown = marked === state.atom || (inside && !open)

  const drawn = folder({
    open,
    toggle,
    bodyId: `${thing.id}-settings`,
    text: html`<span class="mk-folder-label">${state.name}</span>`,
    suffix: html`<span class="mk-folder-suffix">${summaryOf(thing, wordsFor(host))}</span>`,
    content: html`
        ${facts}
        ${repeat(actions, (action) => action.key, (action) => html`<div>${draw(inPanel(action))}</div>`)}
      `,
    contentClass: 'mk-settings-body',
  }, tools)

  return html`<div class=${shown ? 'mk-settings-folder mk-marked' : 'mk-settings-folder'} role="group" ${ref(reveal)}>
    ${drawn}
  </div>`
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'surface'>} */
export const misskeySettingsPanel = {
  tag: 'honiplug-settings',
  render: (requirement, tools) => {
    const { html, nothing, repeat, draw } = tools
    const states = requirement.children.flatMap((child) => (child.type === 'state' && !forbidden(child) ? [child] : []))
    if (states.length > 0 && states.every(stillWaiting)) return spinner(tools)
    return html`<div class="mk-settings">${repeat(states, (state) => state.atom, (state) => {
      const { body } = state
      if (stillWaiting(state)) return nothing
      if (body.type !== 'value' || body.empty !== undefined) return draw(state)
      if (body.content.form === 'empty') return nothing

      return body.content.form === 'thing' ? settingsFolder(state, body.content.thing, tools) : draw(state)
    })}</div>`
  },
}

/**
 * @param {string} name 部品のクラス
 * @param {FormRequirement['run']} run
 * @param {boolean} shown 示す項目か
 * @returns {string} フォームのクラス
 */
const formClasses = (name, run, shown) => `${name}${run.enabled ? '' : ' mk-disabled'}${shown ? ' mk-marked' : ''}`

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeySwitch = {
  tag: 'honiplug-switch',
  render: (given, tools) => {
    const { html, nothing, ref, emit, host } = tools
    const requirement = courseWindow(given, tools)
    const [field] = requirement.fields
    const shown = markedOf(host) === `${requirement.atom}.${field.key}`
    const checked = field.control.form === 'boolean' && field.control.initial
    const { run, busy } = requirement
    const words = wordsFor(host)
    const inputId = `${requirement.id}-switch`
    const labelId = `${requirement.id}-label`
    const captionId = `${requirement.id}-caption`

    /** @param {Event} event 切り替えは、すぐ実行。つまみと入力の印は、事実のまま（済んで、状態が変わったら、描き直しで変わる） */
    const change = (event) => {
      const input = event.target
      if (!(input instanceof HTMLInputElement) || !(event.currentTarget instanceof HTMLFormElement)) return

      if (!busy && !run.busy) {
        expectCourse(host)
        // NOTE: 送信を受ける側（dom アダプター）は、この呼び出しの中で、フォームの値を読み終える。そのあとで、印を戻す
        emit(SUBMITTED, { requirement, form: event.currentTarget })
      }

      input.checked = checked
    }

    const submit = (/** @type {SubmitEvent} */ event) => { event.preventDefault() }
    const press = () => { host.querySelector('input')?.click() }
    return html`<form
        novalidate
        class=${formClasses('mk-switch', run, shown)}
        ${ref(reveal)}
        aria-busy=${busy ? 'true' : nothing}
        title=${run.refusal === null ? nothing : refusalLines(run.refusal).join('\n')}
        @change=${change}
        @submit=${submit}
      >
        <input
          type="checkbox"
          class="mk-switch-input"
          id=${inputId}
          name=${field.key}
          aria-labelledby=${labelId}
          aria-describedby=${field.description === null ? nothing : captionId}
          ?checked=${checked}
          .checked=${checked}
          ?disabled=${!run.enabled}
        >
        <span
          class=${checked ? 'mk-switch-toggle mk-checked' : 'mk-switch-toggle'}
          aria-hidden="true"
          title=${checked ? words.on : words.off}
          @click=${press}
        ><span class="mk-switch-knob"></span></span>
        <div class="mk-switch-body">
          <label class="mk-switch-label" for=${inputId} id=${labelId}>${field.label}</label>
          ${field.description === null ? nothing : html`<p class="mk-switch-caption" id=${captionId}>${field.description}</p>`}
        </div>
      </form>`
  },
}

/** @type {WeakMap<HTMLElement, boolean>} 数の部品の要素から、書き換えて、まだ保存を押していないかへ */
const changedInputs = new WeakMap()
/** @type {WeakSet<Element>} 右の単位の幅を、見張り始めた所 */
const measured = new WeakSet()

/** @param {Element | undefined} suffix 右に重ねる単位。その幅を、入力欄の右の余白にする（本家の MkInput と同じ。折りたたみが閉じていると、幅が分からないので、見張る） */
function padForSuffix(suffix) {
  if (!(suffix instanceof HTMLElement) || measured.has(suffix)) return

  measured.add(suffix)
  new ResizeObserver(() => {
    const input = suffix.previousElementSibling
    if (input instanceof HTMLInputElement && suffix.offsetWidth > 0) input.style.paddingInlineEnd = `${suffix.offsetWidth}px`
  }).observe(suffix)
}

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeyNumber = {
  tag: 'honiplug-number',
  render: (given, tools) => {
    const { html, nothing, ref, emit, host } = tools
    const [field] = given.fields
    const { control, shape } = field
    if (control.form !== 'line') return nothing

    const messages = [...new Set(field.messages)]
    /** 誤りの窓が閉じたら、直す入力欄へ戻す */
    const closed = () => { if (messages.length > 0) requestAnimationFrame(() => { host.querySelector('input')?.focus() }) }
    const requirement = courseWindow(given, tools, { invalid: messages, closed })
    const { run, busy } = requirement
    const words = wordsFor(host)
    const value = control.initial ?? ''
    const shown = markedOf(host) === `${requirement.atom}.${field.key}`
    const inputId = `${requirement.id}-number`
    const changed = changedInputs.get(host) ?? false

    const change = () => {
      changedInputs.set(host, true)
      redraw(host)
    }

    /** @param {SubmitEvent} event */
    const submit = (event) => {
      event.preventDefault()
      if (busy || run.busy || !(event.currentTarget instanceof HTMLFormElement)) return

      changedInputs.set(host, false)
      expectCourse(host)
      // 読めない数（空・小数）も、スキーマに判断させる（誤りの文を、作者の 1 つにする）
      // ここで描き直さない（送信を受ける側が、描き直させる。古い要件のまま描くと、窓を出す前に、実行が済んだとみなしてしまう）。「保存」は、その描き直しで消える
      emit(SUBMITTED, { requirement, form: event.currentTarget, judgedBySchema: true })
    }

    /** @param {KeyboardEvent} event Enter では、保存しない（本家と同じ） */
    const keydown = (event) => { if (event.key === 'Enter') event.preventDefault() }
    const unit = shape.unitText === undefined
      ? nothing
      : html`<span class="mk-input-suffix" id=${`${inputId}-unit`} ${ref(padForSuffix)}>${shape.unitText}</span>`
    const save = html`<button type="submit" class="mk-button mk-primary mk-input-save"><i class="ti ti-check" aria-hidden="true"></i> ${words.save}</button>`

    return html`<form novalidate class=${formClasses('mk-input-form', run, shown)} ${ref(reveal)} aria-busy=${busy ? 'true' : nothing} @submit=${submit}>
        <label class="mk-input-label" for=${inputId}>${field.label}</label>
        <div class="mk-input">
          <input
            id=${inputId}
            class="mk-input-core"
            type="number"
            inputmode=${control.input === 'integer' ? 'numeric' : 'decimal'}
            name=${field.key}
            min=${control.min ?? nothing}
            max=${control.max ?? nothing}
            step=${control.step ?? (control.input === 'integer' ? 1 : 'any')}
            value=${value}
            .value=${value}
            ?disabled=${!run.enabled}
            title=${run.refusal === null ? nothing : refusalLines(run.refusal).join('\n')}
            aria-invalid=${messages.length > 0 ? 'true' : nothing}
            aria-describedby=${shape.unitText === undefined ? nothing : `${inputId}-unit`}
            @input=${change}
            @keydown=${keydown}
          >
          ${unit}
        </div>
        ${field.description === null ? nothing : html`<div class="mk-setting-caption">${field.description}</div>`}
        ${changed ? save : nothing}
      </form>`
  },
}

/**
 * 面の影の木に入る CSS（利用者ごとの設定の面）。折りたたみの見出しと中身の箱は、folder.js。写した本家の決まり:
 * - 折りたたみのあいだ: style.scss の ._gaps_s（10px）。中身の部品のあいだ: ._gaps_m（21px）
 * - 見出しの右の要約: components/MkFolder.vue の .headerRightText（空でなければ、右に 0.75em）
 * - スイッチ: components/MkSwitch.vue と MkSwitch.button.vue。数の入力: components/MkInput.vue（保存の口は、MkButton の primary。丸くしない。上に 8px）。
 *   入力欄の枠の色は、directives/adaptive-border.ts（親の背景 = 折りたたみの中身の箱と同じなら、区切りの色）
 */
export const SETTINGS_CSS = `
.mk-settings { display: flex; flex-direction: column; gap: 10px; }
button.mk-folder-header { min-block-size: 0; }
.mk-settings-body { display: flex; flex-direction: column; gap: 21px; }
.mk-folder-suffix:not(:empty) { margin-inline-end: 0.75em; }
form.mk-switch { position: relative; display: flex; gap: 0; margin: 0; user-select: none; }
form.mk-switch.mk-disabled { opacity: 0.6; cursor: not-allowed; }
input.mk-switch-input { position: absolute; inline-size: 0; block-size: 0; min-block-size: 0; margin: 0; padding: 0; opacity: 0; font: revert; }
input.mk-switch-input:focus-visible ~ .mk-switch-toggle { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: 2px; }
.mk-switch-toggle { --height: 21px; position: relative; display: inline-flex; flex-shrink: 0; box-sizing: border-box; inline-size: calc(var(--height) * 1.6); \
block-size: calc(var(--height) + 2px);
  background: var(--MI_THEME-switchOffBg); background-clip: content-box; border: solid 1px var(--MI_THEME-switchOffBg); border-radius: 999px; cursor: pointer; }
.mk-switch:hover > .mk-switch-toggle { border-color: var(--MI_THEME-inputBorderHover); }
.mk-switch-toggle.mk-checked { background-color: var(--MI_THEME-switchOnBg); border-color: var(--MI_THEME-switchOnBg); }
.mk-disabled > .mk-switch-toggle { cursor: not-allowed; }
.mk-switch-knob { position: absolute; box-sizing: border-box; inset-block-start: 3px; inset-inline-start: 3px; inline-size: calc(var(--height) - 6px); \
block-size: calc(var(--height) - 6px);
  border-radius: 999px; background: var(--MI_THEME-switchOffFg); transition: all 0.2s ease; }
.mk-checked > .mk-switch-knob { inset-inline-start: calc(100% - var(--height) + 3px); background: var(--MI_THEME-switchOnFg); }
.mk-switch-body { display: block; margin-block-start: 2px; margin-inline-start: 12px; color: var(--MI_THEME-fg, inherit); }
label.mk-switch-label { display: block; margin: 0; padding: 0; font-size: 1em; font-weight: normal; line-height: 20px; cursor: pointer; }
p.mk-switch-caption { display: block; margin: 8px 0 0; padding: 0; font-size: 0.85em; color: color(from var(--MI_THEME-fg, currentColor) srgb r g b / 0.75); }
form.mk-input-form { display: block; margin: 0; justify-items: normal; }
label.mk-input-label { display: block; margin: 0; padding: 0 0 8px; font-size: 0.85em; font-weight: normal; user-select: none; }
.mk-input { position: relative; }
input.mk-input-core { appearance: none; display: block; box-sizing: border-box; inline-size: 100%; block-size: 36px; min-block-size: 0; margin: 0; \
padding: 0 12px; font: inherit; font-size: 1em;
  color: var(--MI_THEME-fg, inherit); background: var(--MI_THEME-panel); border: solid 1px var(--MI_THEME-divider); border-radius: 6px; outline: none; \
box-shadow: none; transition: border-color 0.1s ease-out; }
input.mk-input-core:hover { border-color: var(--MI_THEME-inputBorderHover); }
input.mk-input-core:focus { border-color: var(--MI_THEME-accent); }
.mk-disabled .mk-input { opacity: 0.7; }
.mk-disabled input.mk-input-core { cursor: not-allowed; }
.mk-input-suffix { position: absolute; z-index: 1; inset-block-start: 0; inset-inline-end: 0; display: flex; align-items: center; box-sizing: border-box; \
min-inline-size: 16px; max-inline-size: 150px; block-size: 36px;
  padding: 0 12px 0 6px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; pointer-events: none; }
button.mk-button.mk-input-save { margin: 8px 0 0; border-radius: 5px; }
/* 本家の SearchMarker の光り方（components/global/SearchMarker.vue の .highlighted） */
.mk-marked { position: relative; }
.mk-marked::after { content: ''; position: absolute; box-sizing: border-box; top: -8px; left: -8px; width: calc(100% + 16px); height: calc(100% + 16px); \
border-radius: 6px; animation: mk-blink 1s 3.5; pointer-events: none; }
@keyframes mk-blink {
  0%, 100% { background: color(from var(--MI_THEME-accent) srgb r g b / 0.1); border: 1px solid color(from var(--MI_THEME-accent) srgb r g b / 0.75); }
  50% { background: transparent; border: 1px solid transparent; }
}
`
