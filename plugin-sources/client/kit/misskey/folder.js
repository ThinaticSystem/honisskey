/**
 * 折りたたみ（本家の MkFolder）の、見出しと、中身の箱。選択肢 1 つの設定（choice.js）と、利用者ごとの設定の面（settings.js）が使う
 */

/** @typedef {import('msie/adapter/dom.lit.js').Tools} Tools */

/**
 * @param {object} folder
 * @param {boolean} folder.open
 * @param {() => void} folder.toggle 見出しが押された
 * @param {string} folder.bodyId 中身の箱の id
 * @param {unknown} [folder.picture] 見出しの頭の絵
 * @param {unknown} folder.text 見出しの文字（mk-folder-label と、下の行の mk-folder-caption）
 * @param {unknown} [folder.suffix] 見出しの右の文
 * @param {unknown} folder.content 中身
 * @param {string} [folder.contentClass] 中身の箱に足すクラス
 * @param {Pick<Tools, 'html' | 'nothing'>} tools
 * @returns {unknown}
 */
export function folder({ open, toggle, bodyId, picture, text, suffix, content, contentClass }, { html, nothing }) {
  const headerClasses = open ? 'mk-folder-header mk-folder-opened' : 'mk-folder-header'
  const spacerClasses = contentClass === undefined ? 'mk-folder-spacer' : `mk-folder-spacer ${contentClass}`
  const arrow = open ? 'ti ti-chevron-up' : 'ti ti-chevron-down'
  return html`<button type="button" class=${headerClasses} aria-expanded=${open ? 'true' : 'false'} aria-controls=${bodyId} @click=${toggle}>
          ${picture ?? nothing}
          <span class="mk-folder-text">${text}</span>
          <span class="mk-folder-right">${suffix ?? nothing}<i class=${arrow} aria-hidden="true"></i></span>
        </button>
        <div class="mk-folder-body" id=${bodyId} ?hidden=${!open}>
          <div class=${spacerClasses}>${content}</div>
        </div>`
}

/**
 * 面の影の木に入る CSS（折りたたみ）。写した本家の決まり:
 * - 折りたたみ: components/MkFolder.vue の .header・.headerIcon・.headerText（絵が無いときだけ、左に 4px）・.headerRight。中身の箱の余白は、MkFolder の既定の _spacer（14px。箱の幅が 450px を越えたら 22px）。
 *   中身の箱の地は、panel。折りたたみが、panel の箱の中に在るときは、ページの地の色（.body の .bgSame: 自分の背景が、親の背景と同じなら、bg）
 */
export const FOLDER_CSS = `
.mk-folder-header { display: flex; align-items: center; inline-size: 100%; box-sizing: border-box; padding: 9px 12px; border: none; border-radius: 6px; \
font: inherit; text-align: start;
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
.mk-folder-icon { flex-shrink: 0; margin-inline-end: 0.75em; text-align: center; opacity: 0.8; }
.mk-panel .mk-folder-body { background: var(--MI_THEME-bg); }
`
