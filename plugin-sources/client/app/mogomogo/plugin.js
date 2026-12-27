/**
 * モゴモゴの、プラグインとしての記述（名前・版・表示名・説明・絵・新しく足すページの経路）。データだけ。Misskey のホストが、載っているプラグインの一覧（管理の画面）に出し、有効・無効の記録の鍵にする
 * （約束は adapter/misskey.contract.js の HostedPlugin。起こす口は、配る側の入口のファイルが添える）。
 * 読み込むのは、文言だけ（宣言も、ライブラリも、読み込まない。無効のあいだも、ホストは、この記述だけを読む）。
 * 「いま、有効にできるか」の答え（mogomogoUsable）は、事実（サーバーで、設定されているか。ポートの configured）と、できないわけの文（元の文言の写し）だけ。押せない形と、文の出し方は、ホストが決める
 */
import { TEXTS } from './texts.js'

/** @param {import('./texts.js').Language} language 表示名と説明の言語 */
export const mogomogoPlugin = (language) => Object.freeze({
  name: 'mogomogo', version: '0.12.0', icon: 'ti ti-microphone', path: '/mogomogo', title: TEXTS[language].mogomogo, description: TEXTS[language].own.about,
})

/**
 * @param {import('./texts.js').Language} language わけの文の言語
 * @param {boolean} configured サーバーで、モゴモゴが設定されているか（ポートの configured。元の admin/meta の mogomogoConfigured）
 * @returns {{ usable: true } | { usable: false, reason: string }} いま、有効にできるか（元の pages/admin/settings.vue の、スイッチの disabled と、乗せたときの文）
 */
export const mogomogoUsable = (language, configured) => (configured ? { usable: true } : { usable: false, reason: TEXTS[language].notConfigured })
