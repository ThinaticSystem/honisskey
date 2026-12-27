/**
 * 2つ目のスタイル compact（名前は仮）と、その部品。既定のスタイルを元に、6つの部品を差し替える。
 * 入力（ラベルと入力欄を1行に並べる）、真偽の切り替え（スイッチ）、主な操作のボタン（丸く、色を付ける）、区画（枠で囲む）、一覧の項目（詰めて置く）、
 * 操作の付いたもの（中身と操作を1行に並べる）。
 * app の宣言は、このファイルを知らない。組み立て（ホスト）が、dom({ style: compact }) と渡す。
 *
 * 同じ対応を、2通りの書き方で書いている（compact は並び、compactByTable は表）。どちらも同じ対応になる（dom.style.test.js が確かめる）。
 * NOTE: 部品の寸法は、詰めて見せるための試し。押せる大きさ（44px）を下回る所がある
 */
import { refusalLines } from './dom.contract.js'
import { drawContent, drawControl, drawFileControl, standard } from './dom.parts.js'
import { TOGGLED, always, emphasized, field, item, on, part, run, style, table, thing, trueOrFalse, zone } from './dom.style.js'

/** 入力。ラベルと入力欄を、1行に並べる */
export const compactField = part(field, {
  tag: 'msie-compact-field',
  css: `
.c-field { display: grid; grid-template-columns: minmax(5rem, 32%) minmax(0, 1fr); align-items: center; gap: 0.25rem 0.5rem; inline-size: 100%; }
.c-field > label { font-weight: 400; color: var(--muted); }
.c-field > .c-control { min-block-size: 2rem; padding: 0.125rem 0.5rem; }
.c-field > textarea.c-control { min-block-size: 4rem; }
.c-field > :is(input[type="file"], .error) { grid-column: 2; }
`,
  render: (requirement, tools) => {
    const { html, nothing } = tools
    const { id, label, messages } = requirement
    const labelId = `${id}-label`
    return html`<div class="c-field">
      <label id=${labelId} for=${id}>${label}</label>
      ${drawControl(requirement, tools, 'c-control')}
      ${drawFileControl(requirement, tools, labelId)}
      ${messages.length > 0 ? html`<p id=${`${id}-error`} class="error">${messages.join(' ')}</p>` : nothing}
    </div>`
  },
})

/** 真偽の切り替え。スイッチにする。役割は switch になる（既定の部品では checkbox） */
export const compactSwitch = part(field, {
  tag: 'msie-compact-switch',
  css: `
.c-switch { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.5rem; inline-size: 100%; }
.c-switch > input { appearance: none; position: relative; inline-size: 2.5rem; block-size: 1.5rem; margin: 0; border: 1px solid var(--muted); border-radius: 1rem; background: Canvas; cursor: pointer; }
.c-switch > input::before { content: ""; position: absolute; inset-block: 2px; inset-inline-start: 2px; aspect-ratio: 1; border-radius: 50%; background: var(--muted); transition: translate 0.15s; }
.c-switch > input:checked { border-color: var(--accent); background: var(--accent); }
.c-switch > input:checked::before { translate: 1rem 0; background: Canvas; }
.c-switch > label { font-weight: 400; }
.c-switch > .error { flex: 1 1 100%; }
@media (prefers-reduced-motion: reduce) { .c-switch > input::before { transition: none; } }
`,
  render: (requirement, { html, nothing }) => {
    const { id, key, label, messages } = requirement
    return html`<div class="c-switch">
      <input id=${id} name=${key} type="checkbox" role="switch" aria-invalid=${messages.length > 0 ? 'true' : nothing}
        aria-describedby=${messages.length > 0 ? `${id}-error` : nothing}>
      <label for=${id}>${label}</label>
      ${messages.length > 0 ? html`<p id=${`${id}-error`} class="error">${messages.join(' ')}</p>` : nothing}
    </div>`
  },
})

/** 主な操作のボタン。丸く、色を付ける。色を付けるのは、押せるあいだだけ */
export const compactRun = part(run, {
  tag: 'msie-compact-run',
  css: `
.c-run { min-block-size: 2.25rem; padding: 0.25rem 1.25rem; border-radius: 999px; }
form.primary > * > button.c-run:enabled { border-color: var(--accent); background: var(--accent); }
`,
  render: (requirement, { html, nothing }) => {
    const { name, purpose, refusal } = requirement
    const purposeId = `${requirement.id}-purpose`
    const refusalId = `${requirement.id}-refusal`
    // 押せない理由の出し方は、既定の実行の部品と同じ（title と、説明を結び付けているボタンでは、その説明）
    const reason = refusal === null ? null : refusalLines(refusal).join('\n')
    const described = [...requirement.describedBy, ...(purpose === null ? [] : [purposeId])]
    const linked = reason !== null && described.length > 0
    const title = [...(purpose === null ? [] : [purpose]), ...(reason === null ? [] : [reason])].join('\n')
    return html`<button class="c-run" ?disabled=${!requirement.enabled} aria-disabled=${requirement.busy ? 'true' : nothing} title=${title || nothing}
        aria-describedby=${[...described, ...(linked ? [refusalId] : [])].join(' ') || nothing}>${name}</button>
      ${purpose === null ? nothing : html`<span id=${purposeId} hidden>${purpose}</span>`}
      ${linked ? html`<span id=${refusalId} hidden>${reason}</span>` : nothing}`
  },
})

/** 区画。枠で囲み、名前は小さく出す。中のフォームは、枠を重ねない */
export const compactZone = part(zone, {
  tag: 'msie-compact-zone',
  css: `
.c-zone { margin-block: 0 1rem; padding: 0.75rem; border: 1px solid var(--line); border-radius: 0.75rem; }
.c-zone-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75rem; margin-block-end: 0.5rem; }
.c-zone-head > h2 { flex: 1 1 auto; margin: 0; padding: 0; border: 0; font-size: 0.9375rem; color: var(--muted); }
.c-zone-body > :last-child > :is(section, form) { margin-block-end: 0; }
.c-zone section, .c-zone form.block { margin-block-end: 0.75rem; }
.c-zone form.block { padding: 0; border: 0; }
`,
  render: (requirement, { html, nothing, drawAll, emit }) => {
    if (requirement.name === null) return html`<div class="c-zone"><div class="c-zone-body">${drawAll(requirement.children)}</div></div>`
    const headingId = `${requirement.id}-heading`
    const bodyId = `${requirement.id}-body`
    const title = requirement.foldable
      ? html`<button type="button" aria-expanded=${requirement.open ? 'true' : 'false'} aria-controls=${bodyId}
          @click=${() => { emit(TOGGLED, { key: requirement.key }) }}>${requirement.name}</button>`
      : requirement.name
    return html`<section class="c-zone" aria-labelledby=${headingId}>
      <div class="c-zone-head">
        <h2 id=${headingId} title=${requirement.purpose ?? nothing}>${title}</h2>
        ${requirement.beside === null || !requirement.open ? nothing : drawAll(requirement.beside)}
      </div>
      <div class="c-zone-body" id=${bodyId} ?hidden=${!requirement.open}>${drawAll(requirement.children)}</div>
    </section>`
  },
})

/** 一覧の項目。上下を詰めて置く */
export const compactItem = part(item, {
  tag: 'msie-compact-item',
  css: `
.items > * > li.c-item { padding-block: 0.375rem; }
`,
  render: (requirement, { html, nothing, draw }) => html`<li class="c-item" aria-current=${requirement.current ? 'true' : nothing}>${draw(requirement.content)}</li>`,
})

/** 操作の付いたもの。中身と操作を、1行に並べる（収まらなければ折り返す）。中身を包む要素に、要件の id を付ける（操作の説明の参照先） */
export const compactThing = part(thing, {
  tag: 'msie-compact-thing',
  css: `
.c-thing { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75rem; }
.c-thing-content { flex: 1 1 12rem; min-inline-size: 0; }
.c-thing-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; max-inline-size: 100%; }
.c-thing-actions > * > form:has(.c-field, .c-switch) { flex: 1 1 100%; }
.c-thing-actions button { min-block-size: 2rem; padding: 0.125rem 0.75rem; }
`,
  // 別の形を読む口（aspects）は、操作の手前に並べる。呼び名は、出していない（中身の項目で、見分けられる）
  render: (requirement, tools) => tools.html`<div class="c-thing">
    <div class="c-thing-content" id=${requirement.id}>${drawContent(requirement.content, tools)}</div>
    <div class="c-thing-actions">${requirement.aspects === undefined ? tools.nothing : tools.drawAll(requirement.aspects)}${tools.drawAll(requirement.actions)}</div>
  </div>`,
})

/**
 * 逃げ道の CSS。部品を作らずに、見た目の一部だけを変える。
 * 色を1つ足し（部品の CSS が var(--accent) で使う）、直前の結果である項目の線を、その色にする
 */
const COMPACT_CSS = `
:host { --accent: light-dark(#0b57d0, #a8c7fa); --recent: var(--accent); max-inline-size: 36rem; }
`

/** 2つ目のスタイル。対応を、並びで書いたもの */
export const compact = style({
  base: standard,
  choose: [
    on(field, trueOrFalse, compactSwitch),
    on(field, always, compactField),
    on(run, emphasized, compactRun),
    on(zone, always, compactZone),
    on(item, always, compactItem),
    on(thing, always, compactThing),
  ],
  css: COMPACT_CSS,
})

/** 2つ目のスタイル。同じ対応を、表で書いたもの。行が要件の種類、列が条件、マスが部品。同じ行では、左の列から先に見る */
export const compactByTable = style({
  base: standard,
  choose: table`
              | ${trueOrFalse}   : ${emphasized} : ${always}
    __________+__________________+_______________+_________________
    ${field}  | ${compactSwitch} :               : ${compactField}
    ${run}    |                  : ${compactRun} :
    ${zone}   |                  :               : ${compactZone}
    ${item}   |                  :               : ${compactItem}
    ${thing}  |                  :               : ${compactThing}
  `,
  css: COMPACT_CSS,
})
