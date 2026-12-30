/**
 * Misskey の見た目の部品のうち、選択肢 1 つの設定。要件の種類と、要件の事実だけで選ばれる（style.js）。
 * 本家の MkRadios・MkFolder の寸法と色を写した。本家の Vue の部品は、動かしていない。
 *
 * - 設定（操作のフォーム）: 入力が、選択肢 1 つだけで、その既定の値（いまの値）が分かっている操作。ラジオボタンの組にして、選んだら、すぐ実行する（実行の口は、出さない）
 *   - 選択肢が 4 つまでで、どの表示名も短ければ（12 字まで）、横に並べる（本家の MkRadios）。5 つ以上か、長い表示名があるか、Misskey の語彙の folded が付いていれば、折りたたみ（本家の MkFolder）の中に、縦に並べ（本家の MkRadios の vertical。
 *     選択肢の箱・丸・文字は、横に並べるときと同じ）、見出しの下に、いま選んでいるものを 1 行で出す（全文は、ホストの吹き出し。開けば、全部の表示名が並ぶ）
 *   - 語彙の onOpen が付いていれば、折りたたみを開くたびに、同じ「もの」のその操作を実行する（口は出さない）
 *   - 待ちは、組を薄くして示す（窓は、出さない。口は disabled にしない: フォーカスを失わせない）。待ちのあいだの変更は、戻す。誤りは、窓で出す
 * - 設定の見出しの絵: 操作に、Misskey の語彙の絵が付いていれば、折りたたみの見出しの頭に出す（本家の MkFolder の icon）。
 */
import { SUBMITTED, refusalLines } from 'msie/adapter/dom.contract.js'
import { courseWindow, expectCourse } from './course.js'
import { redraw } from './element.js'
import { folder } from './folder.js'
import { SPOKEN_ONLY, drawnIcon } from './mark.js'
import { attachTooltip } from './tooltip.js'
import { foldedOf, iconOf, onOpenOf } from './vocabulary.js'

/** 横に並べるラジオボタンの、選択肢の数の上限。これより多ければ、折りたたみの中に、縦に並べる */
const INLINE_CHOICES_MAX = 4
/**
 * 横に並べるラジオボタンの、表示名の長さの上限（字）。これより長い表示名が 1 つでもあれば、折りたたみの中に、縦に並べる
 * （本家の MkRadios の箱は、短い語に使われている。長い表示名は、幅 390 で、1 つが 1 行を取り、横並びにならない）。
 * NOTE: shortcut: 字の数で見ている（描いた幅では、ない）。実行時に決まる選択肢（機器など）は、作者が語彙の folded で、折りたたみにする
 */
const INLINE_LABEL_MAX = 12

/** @type {WeakMap<HTMLElement, boolean>} 設定の部品の要素から、折りたたみが開いているかへ */
const opened = new WeakMap()

/**
 * 折りたたみを開いた時の操作を、同じ「もの」の、隠してあるフォームから送る。断られた時の誤りの窓は、そのフォームの部品が出す。
 * @param {HTMLElement} host 設定の部品の要素
 * @param {string} operation 操作の名前
 */
function submitHidden(host, operation) {
  const form = host.closest('.mk-row-actions, .mk-thing-actions')?.querySelector(`:scope > [data-mk-operation="${CSS.escape(operation)}"] form.mk-action`)
  if (form instanceof HTMLFormElement) form.requestSubmit()
}

/**
 * 折りたたみの見出しの下の文（いまの値）に、ホストの吹き出しを付ける。文は、出すたびに、要素から読む（値が替わる）
 * @param {Element | undefined} element
 */
const captionTooltip = (element) => { attachTooltip(element, () => element?.textContent?.trim() || null) }

/** @type {import('msie/adapter/dom.lit.js').Declared<'form'>} */
export const misskeyChoice = {
  tag: 'honiplug-setting',
  render: (given, tools) => {
    const { html, nothing, ref, emit, host } = tools
    const [field] = given.fields
    const { control } = field
    if (control.form !== 'choice') return nothing

    const requirement = courseWindow(given, tools, { quiet: true })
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

    const folded =
      foldedOf(field.shape) || control.choices.length > INLINE_CHOICES_MAX || control.choices.some((choice) => [...choice.label].length > INLINE_LABEL_MAX)
    const options = control.choices.map((choice) => {
      const chosen = choice.value === current
      // 変えられないあいだも、disabled にはしない（選んだ口が、実行の途中で disabled になると、フォーカスを失う）。組に、aria-disabled を付けて、変更を戻す
      const input = html`<input type="radio" class="mk-sr-only" name=${field.key} value=${choice.value} ?checked=${chosen}>`
      const mark = html`<span class="mk-radio-mark" aria-hidden="true"></span>`
      const label = html`<span class="mk-radio-content">${choice.label}</span>`

      // 横に並べるときも、折りたたみの中に縦に並べるときも、選択肢は、同じ箱（本家の MkRadios の .optionRoot）
      return html`<label class=${chosen ? 'mk-radio mk-radio-checked' : 'mk-radio'}>${input}${mark}${label}</label>`
    })

    const caption = field.description === null ? nothing : html`<div class="mk-setting-caption" id=${captionId}>${field.description}</div>`

    const group = (/** @type {string} */ classes) => html`<div
        class=${locked ? `${classes} mk-locked` : classes}
        role="radiogroup"
        aria-labelledby=${labelId}
        aria-disabled=${locked ? 'true' : nothing}
        aria-describedby=${field.description === null ? nothing : captionId}
        aria-busy=${busy ? 'true' : nothing}
        title=${reason}
        ${ref(settle)}
      >${options}</div>`

    if (!folded) {
      return html`<form novalidate class="mk-setting" @change=${change} @submit=${submit}>
          <div class="mk-setting-label" id=${labelId}>${field.label}</div>
          ${group('mk-radios')}
          ${caption}
        </form>`
    }

    const open = opened.get(host) ?? false

    const toggle = () => {
      opened.set(host, !open)
      redraw(host)
      const operation = onOpenOf(field.shape)
      if (!open && operation !== null) submitHidden(host, operation)
    }

    const chosenLabel = control.choices.find((choice) => choice.value === current)?.label ?? ''
    const drawn = folder({
      open,
      toggle,
      bodyId: `${requirement.id}-body`,
      picture: iconOf(run) === null ? nothing : html`<span class="mk-folder-icon">${drawnIcon(run, tools)}</span>`,
      text: html`
            <span class="mk-folder-label" id=${labelId}>${field.label}</span>
            <span class="mk-folder-caption" ${ref(captionTooltip)}>${chosenLabel}</span>
          `,
      content: html`
            ${group('mk-radios mk-radios-vertical')}
            ${caption}
          `,
    }, tools)

    return html`<form novalidate class="mk-setting mk-folder" @change=${change} @submit=${submit}>
        ${drawn}
      </form>`
  },
}

/**
 * 面の影の木に入る CSS（選択肢 1 つの設定）。写した本家の決まり:
 * - 横に並べる選択肢: components/MkRadios.vue の .optionRoot（中身の幅の下限 60px + padding 8px 10px + 枠線 1px = 箱の幅の下限 82px。背景は、枠線の下へ塗らない）、
 *   .optionButton（丸。中身 14px + 枠線 2px = 18px）、.optionContent（丸との間 8px）。枠線の色は directives/adaptive-border.ts（自分の背景が、親の背景と同じなら、区切りの色）。
 *   置き先の地は、節の箱でもタイムラインの小窓でも panel なので、いつも区切りの色
 * - 縦に並べる選択肢（折りたたみの中）: components/MkRadios.vue の .vertical > .body（flex-direction: column。選択肢の箱は、横に並べるときと同じ .optionRoot で、幅いっぱいに伸びる）。
 *   枠線の色は、横に並べるときと同じ directives/adaptive-border.ts（親 = 折りたたみの中身の箱の地が、自分の背景と違えば、自分の背景の色）
 * - 設定のフォームの中の箱は、幅いっぱい（既定のスタイルの form の justify-items: start を、継がせない）
 */
export const CHOICE_CSS = `
form.mk-setting { display: block; margin: 0; justify-items: normal; }
.mk-setting-label { padding: 0 0 8px; font-size: 0.85em; }
.mk-setting-caption { padding: 8px 0 0; font-size: 0.85em; color: color(from var(--MI_THEME-fg, currentColor) srgb r g b / 0.75); }
.mk-radios { display: flex; flex-wrap: wrap; gap: 10px; }
.mk-radio { position: relative; display: inline-flex; align-items: center; box-sizing: content-box; min-inline-size: 60px; padding: 8px 10px; font-size: 90%; \
text-align: start; cursor: pointer;
  border: solid 1px var(--MI_THEME-divider, transparent); border-radius: 6px; background-color: var(--MI_THEME-panel); background-clip: padding-box; \
transition: all 0.2s; }
.mk-radio:hover { border-color: var(--MI_THEME-inputBorderHover, currentColor); }
.mk-radio:has(:focus-visible) { outline: 2px solid var(--MI_THEME-focus, currentColor); outline-offset: -2px; }
.mk-radio.mk-radio-checked { color: var(--MI_THEME-accent); border-color: var(--MI_THEME-accentedBg); background-color: var(--MI_THEME-accentedBg); \
cursor: default; }
.mk-radio-mark { position: relative; display: inline-block; flex: none; box-sizing: content-box; inline-size: 14px; block-size: 14px; \
border: solid 2px var(--MI_THEME-inputBorder, currentColor); border-radius: 100%; }
.mk-radio-content { display: flex; align-items: center; gap: 6px; margin-inline-start: 8px; }
.mk-radio-checked .mk-radio-mark { border-color: var(--MI_THEME-accent); }
.mk-radio-checked .mk-radio-mark::after { content: ""; position: absolute; inset: 3px; border-radius: 100%; background: var(--MI_THEME-accent); }
.mk-locked > label { opacity: 0.6; cursor: not-allowed; }
input.mk-sr-only { ${SPOKEN_ONLY} min-block-size: 0; margin: 0; }
.mk-radio { font-weight: normal; }
.mk-radios-vertical { flex-direction: column; }
.mk-panel .mk-folder-body .mk-radio:not(.mk-radio-checked, :hover) { border-color: var(--MI_THEME-panel, transparent); }
`
