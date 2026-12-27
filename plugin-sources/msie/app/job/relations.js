/**
 * job の、原子（present した状態と操作）どうしの関係。3つの検証ライブラリの入口が、同じものを使う。
 * まとまりの名前は、表示の言語の状態から決まる。表は「行は、列を（マスの観点）する」と読む。言語の設定は、ジョブの作業のためにある。
 */
import { relations, group, relate, supports, derived } from '../../core/index.js'
import { job } from './app.js'

/**
 * @typedef {import('../../core/app.js').StateHandle} StateHandle
 * @typedef {typeof NAMES['ja']} Names
 */

const NAMES = Object.freeze({
  ja: { work: 'ジョブの作業', language: '言語の設定' },
  en: { work: 'Job work', language: 'Language settings' },
})

export const jobArranged = relations(job, (a) => {
  /** @param {(names: Names) => string} pick いまの言語の名前から決まる値 */
  const localized = (pick) => derived([/** @type {StateHandle} */ (a.language)], ([language]) => pick(NAMES[/** @type {keyof typeof NAMES} */ (language)]))

  const work = group([a.start, a.jobs, a.runningCount, a.requestCancellation, a.retry], { name: localized((names) => names.work) })
  const language = group([a.language, a.setLanguage], { name: localized((names) => names.language) })

  relate`        | ${work}
   _____________ + ___________
   ${language}   | ${supports}
  `
})
