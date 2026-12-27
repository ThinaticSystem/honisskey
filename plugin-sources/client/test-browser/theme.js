/**
 * 偽のホストのページに、本家の明るい配色に近い CSS の変数と地を足すスクリプト。画面の絵を人に見せるときだけ使う（偽のホストには本家の CSS の変数が無く、素のままだと、口の地も窓の箱も描かれない）。
 * 本家の値そのものではない。本家の見え方の確かめは、本物のホストの試験が持つ
 */
export const LIGHT_THEME = `
document.addEventListener('DOMContentLoaded', () => {
  const style = document.createElement('style')
  style.textContent = ':root { --MI_THEME-bg: #f9f9f9; --MI_THEME-panel: #fff; --MI_THEME-fg: #5f5f5f; --MI_THEME-fgOnPanel: #5f5f5f; --MI_THEME-accent: #86b300; --MI_THEME-fgOnAccent: #fff; --MI_THEME-buttonBg: rgba(0, 0, 0, 0.05); --MI_THEME-buttonHoverBg: rgba(0, 0, 0, 0.1); --MI_THEME-divider: rgba(0, 0, 0, 0.1); --MI_THEME-error: #ec4137; --MI_THEME-infoBg: #e5f5ff; --MI_THEME-infoFg: #72818a; --MI_THEME-modalBg: rgba(0, 0, 0, 0.3); --MI-radius: 12px; --MI-margin: 14px; } body { margin: 0; padding: 14px; background: var(--MI_THEME-bg); color: var(--MI_THEME-fg); font-family: sans-serif; }'
  document.head.append(style)
})
`
