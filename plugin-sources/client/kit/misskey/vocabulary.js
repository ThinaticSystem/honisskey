/**
 * Misskey のレンダラーの語彙。作者が、宣言のそばに書く印を作る。ここは、印（ただのデータ）と、印を読む関数だけを持ち、部品も、DOM も、読み込まない
 * （宣言のファイルが読み込むのは、ここだけ。cli や webmcp で動かすときも、読み込める）。
 * 印は、「どの部品・どの見せ方を選ぶか」の手がかりで、意味（できる・できない、断り、変えるもの）は変えない。語彙を知らないレンダラーは、無視する。
 * 入れるのは、Misskey のレンダラーにしか意味の無いものだけ（どのアプリにも要るものは、コアの属性へ）。いま在るのは、絵の名前と、アバターの印:「操作や項目に絵が付く」ことは、どのアプリにもあるが、
 * ここで要るのは「本家の書体の、どの名前か・どの絵文字か」で、値が Misskey のもの。アバターの印も、「ものの絵に、状態の印を重ねる」ことは、ほかにもあるが、
 * ここで要るのは「Misskey のアバターの上に、どの絵文字を舞わせるか」。足すときの物差しと確かめは、木の直下の VOCABULARY.md
 * NOTE: 名前（misskey）と、id の URI は、仮（置き場所が、決まっていない）
 */
import { z } from 'zod'
import { keyword, vocabulary } from 'msie'

/** 絵の名前。本家の書体（Tabler Icons）のクラスの名前（ti ti-…）か、絵文字 1 つ（本家と同じく、Twemoji の絵にする） */
const iconName = z.string().regex(/^(ti ti-[a-z0-9-]+|\p{Extended_Pictographic}\uFE0F?)$/u)
/** 絵文字 1 つ */
const emoji = z.string().regex(/^\p{Extended_Pictographic}\uFE0F?$/u)
/** 操作の名前 */
const operationName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/)

export const misskey = vocabulary('misskey', {
  id: 'https://honiplug.invalid/vocabulary/misskey/2026-12',
  keywords: {
    /** 絵。操作（口の中・設定の見出し）と、値そのものの項目（値の手前）に付ける */
    icon: keyword(['operation', 'text', 'integer', 'number', 'boolean', 'choice'], iconName),
    /** 選択肢の値ごとの絵（値 → 絵の名前） */
    icons: keyword(['choice'], z.record(z.string(), iconName)),
    /**
     * アバターの印。真偽の項目に付ける。その項目が真のあいだ、そのもの（利用者）のアバターに、この絵文字を重ねる（動きの設定が入なら、舞う。切なら、右上に 1 つ）。
     * 描くのは、部品（avatar-mark.js）。作者が決めるのは、絵文字 1 つだけ（置き場所・大きさ・動き・数は、部品が持つ）。飾りで、読み上げず、押せない
     */
    avatarMark: keyword(['boolean'], emoji),
    /**
     * 待ちの事実。真偽の項目に付ける。その項目が真のあいだ、そのものの口を、待ちにする（本家の MkButton の wait: 薄くして、押せない）: 行と、ものに添えた面では、排他な操作の組の、出ている側の口。
     * どのページにも残る面の行では、入力の無い操作の口（つまみは、待ちにしない）。行では、事実そのものを、文にしない（口が言う）
     */
    wait: keyword(['boolean'], z.literal(true)),
    /**
     * 利用者の絵。絵の項目に付ける。そのもの（見分ける項目が、利用者の id）の行の顔に、乗せると利用者の紹介の窓が出る（本家の MkAvatar の preview）。
     * 出すのはホストの口（userPreview）。どのページにも残る面では出さない（本家のプレイヤーの顔と同じ）
     */
    userPreview: keyword(['text'], z.literal(true)),
    /**
     * 選択肢を、いつも折りたたみの中に並べる。実行時に決まる選択肢（機器など）のように、数も表示名の長さも、作者が言えないときに付ける。
     * 選択肢の項目に付ける。付けなければ、数と長さの決まりで、横に並べるか、折りたたむかを決める（page.js）
     */
    folded: keyword(['choice'], z.literal(true)),
    /**
     * 選択肢の折りたたみを開いた時に実行する操作（同じ「もの」の、入力の無い操作の名前）。開くたびに実行する。
     * その操作の口は描かない（誤りの窓のために、フォームだけを隠して置く）。折りたたみに並べる選択肢だけに効く
     */
    onOpen: keyword(['choice'], operationName),
  },
})

/**
 * 要件（実行）か、表示名と値の組に付いた、絵の名前を読む。部品は、ここを通して読む（印の鍵の名前を、部品に散らさない）。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {string | null} 無ければ null
 */
export function iconOf(marked) {
  const icon = marked.extensions?.misskey?.icon
  return typeof icon === 'string' ? icon : null
}

/**
 * 選択肢の形に付いた、値ごとの絵の名前を読む。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {Readonly<Record<string, string>>} 無ければ、空
 */
export function iconsOf(marked) {
  const icons = marked.extensions?.misskey?.icons
  return typeof icons === 'object' && icons !== null ? /** @type {Readonly<Record<string, string>>} */ (icons) : {}
}

/**
 * 表示名と値の組（真偽の項目）か、形に付いた、アバターの印の絵文字を読む。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {string | null} 無ければ null
 */
export function avatarMarkOf(marked) {
  const mark = marked.extensions?.misskey?.avatarMark
  return typeof mark === 'string' ? mark : null
}

/**
 * 表示名と値の組（真偽の項目）に付いた、待ちの事実の印を読む。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {boolean} 付いているか
 */
export function waitOf(marked) {
  return marked.extensions?.misskey?.wait === true
}

/**
 * 表示名と値の組（絵の項目）に付いた、利用者の絵の印を読む。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {boolean} 付いているか
 */
export function userPreviewOf(marked) {
  return marked.extensions?.misskey?.userPreview === true
}

/**
 * 選択肢の形に付いた、いつも折りたたむ印を読む。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {boolean} 付いているか
 */
export function foldedOf(marked) {
  return marked.extensions?.misskey?.folded === true
}

/**
 * 選択肢の形に付いた、折りたたみを開いた時の操作の名前を読む。
 * @param {{ readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }} marked
 * @returns {string | null} 無ければ null
 */
export function onOpenOf(marked) {
  const operation = marked.extensions?.misskey?.onOpen
  return typeof operation === 'string' ? operation : null
}
