/**
 * job のスキーマ（valibot）。文言を受け取ってスキーマを返す関数の集まり。
 * 3つのスキーマファイル（zod / valibot / arktype）は、同じ名前を export する。
 * valibot は、アプリへ渡す一番外側だけを outermost で包む。内側で使い回すもの（item）は包まない。
 */
import * as v from 'valibot'
import { choice, entity, fields, id, outermost, ref } from '../../schema/valibot.js'

/** @typedef {import('./app.js').Texts} Texts */

/** @param {string} title 表示名 */
const integer = (title) => v.pipe(v.number(), v.integer(), v.title(title))

/** @param {string} title 言語の名前は、その言語自身で書く */
const languageChoice = (title) => choice(title, { ja: '日本語', en: 'English' })

/** @param {Texts} t ジョブ1件。もの（表示名が言語で変わるので、言語ごとに、同じ名前のものの形を作る） */
const item = (t) => entity('job', fields({
  id: id(t.jobId),
  completed: integer(t.completed),
  count: integer(t.count),
  status: choice(t.status, { running: t.running, cancelling: t.cancelling, completed: t.done, failed: t.failed, cancelled: t.cancelled }),
}))

/** @param {string} title */
export const language = (title) => outermost(languageChoice(title))

/** @param {Texts} t */
export const jobList = (t) => outermost(v.array(item(t)))

/** @param {Texts} t */
export const jobResult = (t) => outermost(item(t))

/** @param {Texts} t */
export const runningCount = (t) => outermost(v.pipe(v.number(), v.integer(), v.minValue(0), v.title(t.runningCount)))

/** @param {Texts} t */
export const startInput = (t) => outermost(fields({ count: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10), v.title(t.count)) }))

/** @param {Texts} t 中断を要求できるのは、実行中のジョブ */
export const cancelInput = (t) => outermost(fields({ job: ref(item(t), t.job, v.object({ status: v.literal('running') })) }))

/** @param {Texts} t 再試行できるのは、失敗したか、中断済みのジョブ */
export const retryInput = (t) => outermost(fields({ job: ref(item(t), t.job, v.object({ status: v.picklist(['failed', 'cancelled']) })) }))

/** @param {Texts} t */
export const languageInput = (t) => outermost(fields({ language: languageChoice(t.language) }))
