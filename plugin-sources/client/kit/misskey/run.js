/**
 * Misskey の見た目の部品のうち、操作の実行の口。どの面の、どの操作のフォームも、これを使う。要件の種類と、要件の事実だけで選ばれる（style.js）。
 * 本家の MkButton の寸法と色を写した。本家の Vue の部品は、動かしていない。
 *
 * - 実行（操作の口）: 主は、主の色の、丸いボタン。危険は、誤りの色の文字の、丸いボタン。重みの無いものは、ただのボタン。
 *   短い名前を宣言した操作は、見える文字を、短い名前に、読み上げの名前と吹き出しを、正式な名前にする。Misskey の語彙の絵は、口の中の、文字の手前に出す。
 *   実行の途中は、口を薄くして、押せなくし、マウスの形を「待ち」にする（本家の MkButton の wait と同じ。口の中に、待ちの印は、出さない。口は disabled にしない: フォーカスを失わせない）
 */
import { refusalLines } from 'msie/adapter/dom.contract.js'
import { drawnIcon, icon } from './mark.js'
import { attachTooltip } from './tooltip.js'
import { iconOf } from './vocabulary.js'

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
    // 正式な名前だけを言う吹き出しは、ホストの物にする（ほかの文があるときは title のまま）
    const hosted = renamed && purpose === null && reason === null

    const classes = bare
      ? 'mk-run mk-run-bare'
      : weight === 'danger'
        ? 'mk-button mk-run mk-danger'
        : weight === 'primary'
          ? 'mk-button mk-run mk-gradate'
          : 'mk-run'

    // 実行の途中は、押せないことだけを伝える（aria-disabled。見た目は、薄くして、マウスの形を「待ち」に = 本家の MkButton の wait。待ちの印は、出さない）。
    // 口は disabled にしない（フォーカスを失わせない）。実行の途中であることは、操作のフォームの aria-busy が持つ
    return html`<button
        class=${classes}
        ?disabled=${!requirement.enabled}
        aria-disabled=${requirement.busy ? 'true' : nothing}
        aria-label=${renamed ? name : nothing}
        title=${hosted ? nothing : title || nothing}
        ${tools.ref(hosted ? attachTooltip : ignore)}
        aria-describedby=${[...described, ...(linked ? [refusalId] : [])].join(' ') || nothing}
      >${bare ? icon(pictured, tools) : html`${drawnIcon(requirement, tools)}${shortName ?? name}`}</button>
      ${purpose === null ? nothing : html`<span id=${purposeId} hidden>${purpose}</span>`}
      ${linked ? html`<span id=${refusalId} hidden>${reason}</span>` : nothing}`
  },
}

/**
 * 面の影の木に入る CSS（実行の口）。写した本家の決まり:
 * - 待ちの口: components/MkButton.vue の :disabled（薄く 0.5）と .wait（マウスの形を「待ち」に。本家と同じく、置かれる所ごとの口の決まりより、強く）
 */
export const RUN_CSS = `
button.mk-button.mk-run { margin: 0; }
button.mk-run[aria-disabled="true"] { opacity: 0.5; cursor: wait !important; }
button.mk-button.mk-gradate { font-weight: bold; color: var(--MI_THEME-fgOnAccent); background: linear-gradient(90deg, var(--MI_THEME-buttonGradateA, \
var(--MI_THEME-accent)), var(--MI_THEME-buttonGradateB, var(--MI_THEME-accent))); }
/* 主の色の口に乗せる・押すと、本家の MkButton と同じに、少し明るくする（gradate は両端の色を同じだけ）。実行の途中の口は、変えない */
button.mk-button.mk-gradate:not(:disabled, [aria-disabled="true"]):is(:hover, :active) { background: linear-gradient(90deg, \
hsl(from var(--MI_THEME-buttonGradateA, var(--MI_THEME-accent)) h s calc(l + 5)), hsl(from var(--MI_THEME-buttonGradateB, \
var(--MI_THEME-accent)) h s calc(l + 5))); }
button.mk-button.mk-danger { font-weight: bold; color: var(--MI_THEME-error); }
`
