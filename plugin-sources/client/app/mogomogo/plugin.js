/**
 * モゴモゴの、プラグインとしての記述（名前・表示名・説明・絵・新しく足すページの経路）。データだけ。版は、plugins/mogomogo/manifest.json だけに書く。
 * 読み込むのは、文言だけ（宣言も、ライブラリも、読み込まない）。
 */
import { TEXTS } from './texts.js'

/** @param {import('./texts.js').Language} language 表示名と説明の言語 */
export const mogomogoPlugin = (language) => Object.freeze({
  name: 'mogomogo', icon: 'ti ti-microphone', path: '/mogomogo', title: TEXTS[language].mogomogo, description: TEXTS[language].own.about,
})
