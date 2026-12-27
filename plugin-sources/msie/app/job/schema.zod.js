/**
 * job のスキーマ（zod）。文言を受け取ってスキーマを返す関数の集まり。
 * 3つのスキーマファイル（zod / valibot / arktype）は、同じ名前を export する。
 */
import { z } from 'zod'
import { choice, entity, fields, id, ref } from '../../schema/zod.js'

/** @typedef {import('./app.js').Texts} Texts */

/** @param {string} title 言語の名前は、その言語自身で書く */
export const language = (title) => choice(title, { ja: '日本語', en: 'English' })

/** @param {Texts} t ジョブ1件。もの（表示名が言語で変わるので、言語ごとに、同じ名前のものの形を作る） */
const item = (t) => entity('job', fields({
  id: id(t.jobId),
  completed: z.int().meta({ title: t.completed }),
  count: z.int().meta({ title: t.count }),
  status: choice(t.status, { running: t.running, cancelling: t.cancelling, completed: t.done, failed: t.failed, cancelled: t.cancelled }),
}))

/** @param {Texts} t */
export const jobList = (t) => z.array(item(t))

/** @param {Texts} t */
export const jobResult = (t) => item(t)

/** @param {Texts} t */
export const runningCount = (t) => z.int().min(0).meta({ title: t.runningCount })

/** @param {Texts} t */
export const startInput = (t) => fields({ count: z.int().min(1).max(10).meta({ title: t.count }) })

/** @param {Texts} t 中断を要求できるのは、実行中のジョブ */
export const cancelInput = (t) => fields({ job: ref(item(t), t.job, z.object({ status: z.literal('running') })) })

/** @param {Texts} t 再試行できるのは、失敗したか、中断済みのジョブ */
export const retryInput = (t) => fields({ job: ref(item(t), t.job, z.object({ status: z.enum(['failed', 'cancelled']) })) })

/** @param {Texts} t */
export const languageInput = (t) => fields({ language: language(t.language) })
