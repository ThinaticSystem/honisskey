/**
 * Misskey の見た目の部品のうち、ホストのウィジェットの枠の中に置かれた面（面の site が widget）のもの。
 * 要件の種類と、要件の事実だけで選ばれる（style.js。ものの名前・状態の名前・操作の名前は、見ない。どの作者の、どの宣言にも、同じ部品が当たる）。
 * 枠（題の帯・設定・並べ替え・外す・箱の高さと、はみ出した中身の送り）は、ホストが描く（約束は adapter/misskey.contract.js の HostWidget）。ここは、置く先の要素の中だけを描く。
 * 本家には、ウィジェットの中身の、共通の部品が無い（ウィジェットごとに、自分の余白を持つ）。寸法と余白は、元の画面（honisskey の feature/mogomogo、0a570c577）の、利用者の一覧のウィジェット
 * widgets/WidgetMogomogo.vue の CSS から写した。本家の Vue の部品は、動かしていない。
 *
 * - 面: 余白のある箱に、状態を、そのまま並べる（題は、ホストの枠が持つ。節にも、しない）。状態・一覧・行・口は、ページと同じ部品が描く（行は page.js の misskeyRow。同じ口・同じ待ち・同じフォーカスの移り方）。
 *   ページとの違いは、箱の中での見た目だけ（下の WIDGET_CSS）: 行のあいだが狭い（8px）。0 件の文と、作者の断り（いまは通らない・許されていない）の文は、絵も、お知らせの箱も持たない、
 *   小さく薄い、まん中の文（元は、どれも、同じ .empty の文）
 * - 右クリックのメニューは、ホストのもの（ウィジェットの名前と、設定）。状態の部品の、読み直すメニューは、出さない（parts.js の HOST_MENU）。リンクの上では、ブラウザーのメニューのまま（ホストへは、渡さない）
 * NOTE: 名前（misskey…）は仮
 */
import { HOST_MENU } from './parts.js'

/** @param {Event} event リンクの上の、右クリックは、ホストへ渡さない（ブラウザーの、リンクのメニューが出る。ホストの画面も、リンクの上では、ウィジェットのメニューを出さない） */
const keepLinkMenu = (event) => {
  if (event.composedPath().some((node) => node instanceof HTMLAnchorElement && node.hasAttribute('href'))) event.stopPropagation()
}

/** @type {import('../../adapter/dom.lit.js').Declared<'surface'>} */
export const misskeyWidget = {
  tag: 'iu-misskey-widget',
  render: (requirement, { html, repeat, draw }) => html`<div class="mk-widget ${HOST_MENU}" @contextmenu=${keepLinkMenu}>${repeat(requirement.children, (child) => child.id, (child) => draw(child))}</div>`,
}

/**
 * 面の影の木に入る CSS（ウィジェットの中）。写した元（元の木の packages/frontend/src/ から）:
 * - 箱: widgets/WidgetMogomogo.vue の .root（padding 4px 16px 16px）・.users（行のあいだ 8px）
 * - 0 件の文と、断りの文: 同じファイルの .empty（上に 12px・文字 0.9em・薄く 0.8・まん中）。絵（印・サーバーの設定の絵）と、お知らせの箱の色は、持たない
 * - 待ちの印: 本家の MkLoading の既定（mark.js の .mk-loading のまま）
 * - 行の箱: 背景・角丸・余白を持たず、文字の大きさを変えない（箱は、ホストの枠 = 本家の MkContainer が持つ。ページの節の中の行と、同じ扱い）
 */
export const WIDGET_CSS = `
.mk-widget { padding: 4px 16px 16px; }
.mk-widget .mk-gaps { gap: 8px; }
.mk-widget .mk-panel { background: none; border-radius: 0; overflow: visible; }
.mk-widget .mk-panel > iu-misskey-value { padding: 0; font-size: 1em; }
.mk-widget .mk-result { display: block; padding: 0; font-size: 0.9em; text-align: center; }
.mk-widget .mk-result > :is(.mk-mark, .mk-result-image) { display: none; }
.mk-widget .mk-result-text { padding-block-start: 12px; opacity: 0.8; }
.mk-widget .mk-info { display: block; padding: 12px 0 0; border-radius: 0; font-size: 0.9em; text-align: center; color: inherit; background: none; opacity: 0.8; }
.mk-widget .mk-info > .ti { display: none; }
`
