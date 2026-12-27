/**
 * 自分で書いた Lit の要素（parts.js）を、要件に選ぶスタイル。
 * - ownLit: 既定のスタイルを元に、実行と、一行の入力を差し替える
 * - mixed: さらに、区画を、素の DOM の部品にする（親が素の DOM の部品で、子が自分で書いた Lit の要素、の組み合わせ）
 * 部品のクラスは、宣言に、関数で渡す。ここでは、mount のときに parts.js を遅れて読み込む（宣言を Node で読むだけなら、lit は読み込まれない）。
 * NOTE: 名前（ownLit・mixed）は仮
 */
import { standard } from '../../adapter/dom.parts.js'
import { always, field, line, on, part, run, style } from '../../adapter/dom.style.js'
import { plain } from '../plain/style.js'

/** 一行の入力の部品の CSS。面の影の木に入る。入力欄とラベルの見た目は、既定のスタイルの CSS（要素の名前で指している）が当たる */
const OWN_LIT_FIELD_CSS = `
.own-field { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.25rem; inline-size: 100%; min-inline-size: 0; }
.own-field-error { color: var(--error); font-weight: 600; }
.own-field-error::before { content: "! " / ""; }
`

export const ownLitRun = part(run, { tag: 'msie-own-lit-run', element: () => import('./parts.js').then((parts) => parts.ownLitRunElement()) })
export const ownLitField = part(field, {
  tag: 'msie-own-lit-field',
  css: OWN_LIT_FIELD_CSS,
  element: () => import('./parts.js').then((parts) => parts.ownLitFieldElement()),
})

const choose = [on(run, always, ownLitRun), on(field, line, ownLitField)]

/** 実行と、一行の入力を、自分で書いた Lit の要素にしたスタイル */
export const ownLit = style({ base: standard, choose })

/** 区画は素の DOM の部品（plain から）、実行と一行の入力は、自分で書いた Lit の要素にしたスタイル */
export const mixed = style({ base: plain, choose })
