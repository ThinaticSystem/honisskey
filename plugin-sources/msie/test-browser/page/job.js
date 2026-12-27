/**
 * テスト用のページ: job の宣言と、模擬ワーカー・決定的な ID。
 * 一歩は、テストが testControl.advance() を呼ぶまで終わらない。
 * pageOptions.library（zod / valibot / arktype。既定は zod）のスキーマで組み立てる。
 * pageOptions.cooperative が false のワーカーは、中断の要求に応じない。
 * pageOptions.arranged が真なら、関係を付けた組み立て関数（relations.js）で組み立てる。
 */
import { job } from '../../app/job/app.js'
import { jobArranged } from '../../app/job/relations.js'
import * as zod from '../../app/job/schema.zod.js'
import * as valibot from '../../app/job/schema.valibot.js'
import * as arktype from '../../app/job/schema.arktype.js'
import { start } from './observe.js'

const { library = 'zod', cooperative = true, arranged = false } = globalThis.pageOptions

/** @type {(() => void)[]} 待っている一歩を終わらせる関数。古い順 */
const pendingSteps = []
let lastId = 0

const definition = (arranged ? jobArranged : job)({
  nextId: () => `job-${lastId += 1}`,
  worker: {
    step: (_jobId, signal) => new Promise((resolve) => {
      if (cooperative && signal.aborted) {
        resolve('cancelled')
        return
      }
      const stop = () => {
        pendingSteps.splice(pendingSteps.indexOf(advance), 1)
        resolve('cancelled')
      }
      const advance = () => {
        signal.removeEventListener('abort', stop)
        resolve('advanced')
      }
      pendingSteps.push(advance)
      if (cooperative) signal.addEventListener('abort', stop, { once: true })
    }),
  },
  schemas: { zod, valibot, arktype }[library],
})

globalThis.testControl = {
  /** @returns {boolean} 待っている一歩があって、それを終わらせたか */
  advance: () => {
    const advance = pendingSteps.shift()
    advance?.()
    return advance !== undefined
  },
}
globalThis.started = start(definition)
