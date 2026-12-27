/**
 * job のインフラ層。一歩ごとに一定の時間がかかり、中断の要求に応じる模擬ワーカーと、ID。
 */

/**
 * @typedef {import('./app.js').JobInfra} JobInfra
 */

const DEFAULT_STEP_DURATION_IN_MS = 400

/**
 * @param {object} [options]
 * @param {number} [options.stepDurationInMs] 一歩にかかる時間
 * @returns {Omit<JobInfra, 'schemas'>} スキーマは、起動する側が検証ライブラリを選んで足す
 */
export function createInfra({ stepDurationInMs = DEFAULT_STEP_DURATION_IN_MS } = {}) {
  let sequence = 0
  return {
    nextId: () => `job-${++sequence}`,
    worker: {
      step: (_jobId, signal) => new Promise((resolve) => {
        if (signal.aborted) {
          resolve('cancelled')
          return
        }
        const stop = () => {
          clearTimeout(timer)
          resolve('cancelled')
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', stop)
          resolve('advanced')
        }, stepDurationInMs)
        signal.addEventListener('abort', stop, { once: true })
      }),
    },
  }
}
