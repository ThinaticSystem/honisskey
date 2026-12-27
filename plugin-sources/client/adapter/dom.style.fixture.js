/**
 * スタイルの試作を確かめるための、テスト用の部品とスタイル。既定のスタイルにも、compact にも入れない。
 * - 影の木（shadow DOM）を持つ部品: 入力と、実行。手当てをしないもの（bare）と、したもの
 * - 影の木を持つフォームの部品: 中に、影の木を持たない既定の部品が入る
 * - 逃げ道の CSS が届く範囲を確かめるスタイル
 * - アンチパターンの実演: 原子の名前で、1つの操作だけに別の部品を当てる対応
 */
import { drawControl, drawForm, standard } from './dom.parts.js'
import { always, field, form, named, on, part, run, style } from './dom.style.js'

/**
 * @typedef {import('./dom.requirement.js').FieldRequirement} FieldRequirement
 * @typedef {import('./dom.requirement.js').RunRequirement} RunRequirement
 * @typedef {import('./dom.lit.js').Tools} Tools
 */

/** 影の木の中には、面の CSS が届かないので、部品が自分で持つ。色は、面が決めた変数を使う */
const SHADOW_FIELD_CSS = `
:host { display: block; inline-size: 100%; }
.field { display: grid; gap: 0.25rem; }
label { font-size: 0.9375rem; font-weight: 600; }
input:not([type="checkbox"]), select, textarea {
  box-sizing: border-box; inline-size: 100%; min-block-size: 2.75rem; padding: 0.5rem 0.625rem;
  border: 1px solid var(--muted); border-radius: 0.375rem; font: inherit; color: inherit; background: var(--probe-field-background, Canvas);
}
[aria-invalid="true"] { border: 2px solid var(--error); }
.error { margin: 0; color: var(--error); font-weight: 600; }
`

/**
 * ラベルと、入力欄と、不正の文言を、1つの影の木の中に描く。
 * @param {FieldRequirement} requirement
 * @param {Tools} tools
 * @param {{ report: ((event: Event) => void) | null, submitOnEnter: ((event: KeyboardEvent) => void) | null }} handlers
 */
const shadowFieldBody = (requirement, tools, { report, submitOnEnter }) => {
  const { html, nothing } = tools
  const { id, label, messages } = requirement
  return html`<div class="field" @input=${report ?? nothing} @change=${report ?? nothing} @keydown=${submitOnEnter ?? nothing}>
    <label part="label" for=${id}>${label}</label>
    ${drawControl(requirement, tools)}
    ${messages.length > 0 ? html`<p id=${`${id}-error`} class="error">${messages.join(' ')}</p>` : nothing}
  </div>`
}

/** 影の木を持つ入力。手当てをしない。入力欄は、外のフォームに加わらない */
export const bareShadowField = part(field, {
  tag: 'msie-bare-shadow-field',
  shadow: true,
  css: SHADOW_FIELD_CSS,
  render: (requirement, tools) => shadowFieldBody(requirement, tools, { report: null, submitOnEnter: null }),
})

/**
 * 影の木を持つ入力。フォームに加わるカスタム要素にして、手当てをしたもの。
 * 値は、入力のたびに、項目名でフォームへ出す。Enter は、フォームの送信を求める。空に戻されたら、入力欄も空にする
 */
export const shadowField = part(field, {
  tag: 'msie-shadow-field',
  shadow: true,
  formAssociated: true,
  css: SHADOW_FIELD_CSS,
  render: (requirement, tools) => {
    const { host, internals } = tools
    // NOTE: 部品の宣言には、部品の要素そのものの属性を書く口が無いので、描くときに付けている
    host.setAttribute('name', requirement.key)
    return shadowFieldBody(requirement, tools, {
      report: (event) => {
        const control = /** @type {HTMLInputElement} */ (event.target)
        internals?.setFormValue(control.type === 'checkbox' ? (control.checked ? 'on' : null) : control.value)
      },
      submitOnEnter: (event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) internals?.form?.requestSubmit()
      },
    })
  },
  reset: (host, internals) => {
    for (const control of host.shadowRoot?.querySelectorAll('input, select, textarea') ?? []) {
      if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = false
      else /** @type {HTMLInputElement} */ (control).value = ''
    }
    internals?.setFormValue(null)
  },
})

const SHADOW_RUN_CSS = `
button { min-block-size: 2.75rem; padding: 0.5rem 1rem; border: 1px solid var(--muted); border-radius: 0.375rem; font: inherit; font-weight: 600; cursor: pointer; }
`

/** 影の木を持つ実行。手当てをしない。ボタンは、外のフォームに属さず、説明の参照（id）は、影の木の外を指せない */
export const bareShadowRun = part(run, {
  tag: 'msie-bare-shadow-run',
  shadow: true,
  css: SHADOW_RUN_CSS,
  render: (requirement, { html, nothing }) => html`<button ?disabled=${!requirement.enabled} title=${requirement.purpose ?? nothing}
    aria-describedby=${requirement.describedBy.join(' ') || nothing}>${requirement.name}</button>`,
})

/**
 * 影の木を持つ実行。手当てをしたもの。押されたら、外のフォームの送信を求める。
 * 説明は、id ではなく、要素そのものを指す（ariaDescribedByElements）。影の木の中から、外の木の要素は指せる
 */
export const shadowRun = part(run, {
  tag: 'msie-shadow-run',
  shadow: true,
  css: SHADOW_RUN_CSS,
  render: (requirement, { html, nothing, host }) => {
    const outside = /** @type {Document | ShadowRoot} */ (host.getRootNode())
    const describing = requirement.describedBy.flatMap((id) => outside.getElementById(id) ?? [])
    return html`<button type="button" ?disabled=${!requirement.enabled} title=${requirement.purpose ?? nothing}
      .ariaDescribedByElements=${describing.length > 0 ? describing : null}
      @click=${() => { host.closest('form')?.requestSubmit() }}>${requirement.name}</button>`
  },
})

/** 影の木を持つフォーム。描き方は既定のフォームと同じ。中の入力と実行は、既定の（影の木を持たない）部品のまま、この影の木の中に入る */
export const shadowForm = part(form, {
  tag: 'msie-shadow-form',
  shadow: true,
  css: 'form { display: grid; gap: 0.75rem; justify-items: start; }',
  render: drawForm,
})

/** 逃げ道の CSS が届く範囲を確かめるための CSS。変数、部品の中の要素、部品の要素そのもの、部品が part で出した要素 */
const REACH_CSS = `
:host { --probe-field-background: rgb(255, 250, 205); }
label { text-decoration: underline; }
msie-field, msie-shadow-field { outline: 1px dashed rgb(0, 0, 255); }
msie-shadow-field::part(label) { color: rgb(0, 128, 0); }
`

/** 入力と実行を、影の木を持つ部品（手当てなし）にしたスタイル */
export const shadowedBare = style({ base: standard, choose: [on(field, always, bareShadowField), on(run, always, bareShadowRun)] })

/** 入力と実行を、影の木を持つ部品（手当てあり）にしたスタイル。逃げ道の CSS が届く範囲も確かめる */
export const shadowed = style({ base: standard, choose: [on(field, always, shadowField), on(run, always, shadowRun)], css: REACH_CSS })

/** フォームを、影の木を持つ部品にしたスタイル */
export const shadowedForm = style({ base: standard, choose: [on(form, always, shadowForm)] })

/** 部品は既定のまま（影の木なし）で、逃げ道の CSS だけを足したスタイル */
export const reach = style({ base: standard, choose: [], css: REACH_CSS })

/** アンチパターンの実演に使う部品。横いっぱいのボタン */
export const bannerRun = part(run, {
  tag: 'msie-banner-run',
  css: '.banner-run { inline-size: 100%; border-style: double; border-width: 4px; }',
  render: (requirement, { html, nothing }) => html`<button class="banner-run" ?disabled=${!requirement.enabled} title=${requirement.purpose ?? nothing}>${requirement.name}</button>`,
})

/**
 * アンチパターンの実演: 原子の名前（misskey の操作 post）で、1つの操作だけに別の部品を当てる。
 * NOTE: 真似しない。名前は文字列でしか書けず、app の側で名前が変わると、誤りにならずに外れる（pinnedStale）
 */
export const pinned = style({ base: standard, choose: [on(run, named('post'), bannerRun)] })

/** app の側で、操作の名前が post から変わったあとの様子を模す（app は変えられないので、スタイルの側の名前をずらす）。読み込みも型検査も通り、どの要件にも合わない */
export const pinnedStale = style({ base: standard, choose: [on(run, named('postNote'), bannerRun)] })
