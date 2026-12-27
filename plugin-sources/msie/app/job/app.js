/**
 * 進行中ジョブの宣言。開始、進捗、中断の要求、再試行、表示の言語の切り替え。
 * 作業そのものはインフラ層のワーカーが担い、ここはジョブの状態の移り変わりだけを決める。
 * 表示名は言語の状態から決まるので、スキーマは「文言を受け取ってスキーマを返す関数」として受け取り、derived で宣言に置く。
 * スキーマの定義そのものは、検証ライブラリごとのファイル（schema.zod.js / schema.valibot.js / schema.arktype.js）にあり、ここはどのライブラリも知らない。
 * 試し書き: ジョブ1件は、もの（仮の名前 entity）。中断と再試行は、一覧ではなく、ジョブを指し、どの状態のジョブを指せるかは、
 * 入力のスキーマ（ものを指す入力の条件）に書いてある。条件は、検証ライブラリの語で書くので、スキーマのファイルにある。
 */
import { app, state, operation, present, derived } from '../../core/index.js'

/** @typedef {import('../../core/standard.js').Schema} Schema */

/**
 * @typedef {object} JobSchemas 文言を受け取ってスキーマを返す関数の集まり。3つのスキーマファイルが、同じ名前で export する
 * @property {(title: string) => Schema} language 言語の選択肢
 * @property {(t: Texts) => Schema} jobList ジョブの一覧。要素は、ジョブ（もの）
 * @property {(t: Texts) => Schema} jobResult ジョブ1件（もの）。start と retry の結果になる
 * @property {(t: Texts) => Schema} runningCount 実行中の件数
 * @property {(t: Texts) => Schema} startInput start の入力
 * @property {(t: Texts) => Schema} cancelInput 実行中のジョブを指す入力。requestCancellation が使う
 * @property {(t: Texts) => Schema} retryInput 失敗したか、中断済みのジョブを指す入力。retry が使う
 * @property {(t: Texts) => Schema} languageInput setLanguage の入力
 */

/**
 * @typedef {object} JobInfra
 * @property {object} worker
 * @property {(jobId: string, signal: AbortSignal) => Promise<'advanced' | 'cancelled'>} worker.step
 *   ジョブを一歩進める。signal は中断の要求で、応じて止めたら cancelled、応じずに一歩を終えたら advanced を返す。失敗は例外で伝える
 * @property {() => string} nextId ジョブごとに重ならない ID
 * @property {JobSchemas} schemas
 */

/**
 * @typedef {'ja' | 'en'} Language
 * @typedef {{ id: string, completed: number, count: number,
 *   status: 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' }} JobItem
 * @typedef {typeof TEXTS['ja']} Texts
 */

const TEXTS = Object.freeze({
  ja: {
    jobId: 'ジョブID', completed: '完了', count: '件数', status: '状態', job: 'ジョブ', language: '言語',
    running: '実行中', cancelling: '中断中', done: '完了', failed: '失敗', cancelled: '中断済み',
    start: '開始', startPurpose: '模擬ジョブを開始する',
    jobs: 'ジョブ一覧', runningCount: '実行中の件数',
    requestCancellation: '中断を要求',
    retry: '再試行', retryPurpose: '失敗または中断済みのジョブと同じ件数で、新しいジョブを開始する',
    languageState: '表示の言語', setLanguage: '言語を変更', setLanguagePurpose: '表示名の言語を切り替える',
  },
  en: {
    jobId: 'Job ID', completed: 'Completed', count: 'Count', status: 'Status', job: 'Job', language: 'Language',
    running: 'Running', cancelling: 'Cancelling', done: 'Completed', failed: 'Failed', cancelled: 'Cancelled',
    start: 'Start', startPurpose: 'Start a simulated job',
    jobs: 'Jobs', runningCount: 'Running jobs',
    requestCancellation: 'Request cancellation',
    retry: 'Retry', retryPurpose: 'Start a new job with the same count as a failed or cancelled one',
    languageState: 'Display language', setLanguage: 'Change language', setLanguagePurpose: 'Switch the language of display names',
  },
})

export const job = app('job', (/** @type {JobInfra} */ { worker, nextId, schemas }) => {
  /** @type {Language} */
  let currentLanguage = 'ja'
  /** @type {JobItem[]} */
  const jobItems = []
  /** @type {Map<string, AbortController>} 実行中のジョブへ中断の要求を伝える手段 */
  const stops = new Map()

  // 言語の状態のスキーマは、自分自身には依存できないので、表示名を固定にする
  const language = state('language', schemas.language('言語 / Language'), { read: () => currentLanguage })

  /**
   * いまの言語の文言から決まる値。
   * @template TValue
   * @param {(t: Texts) => TValue} pick
   */
  const localized = (pick) => derived([language], ([lang]) => pick(TEXTS[/** @type {Language} */ (lang)]))

  const jobs = state('jobs', localized(schemas.jobList), { read: () => jobItems })
  const runningCount = state('runningCount', localized(schemas.runningCount), {
    read: derived([jobs], ([items]) => /** @type {JobItem[]} */ (items).filter((item) => item.status === 'running').length),
  })

  /**
   * 新しいジョブを作り、終わるまで進める。start と retry が使う。
   * 途中の要素は開始時点と一歩ごとの進捗、最後の要素は completed / cancelled / failed のいずれか。
   * @param {number} count
   */
  async function* work(count) {
    /** @type {JobItem} */
    const item = { id: nextId(), completed: 0, count, status: 'running' }
    const stop = new AbortController()
    jobItems.push(item)
    stops.set(item.id, stop)
    try {
      // 中断を要求するには ID が要るので、最初の一歩を待たずに開始時点を出す
      yield { ...item }
      while (item.completed < count) {
        if (await worker.step(item.id, stop.signal) === 'cancelled') {
          item.status = 'cancelled'
          return { ...item }
        }
        item.completed += 1
        if (item.completed < count) yield { ...item }
      }
      // 中断を要求されていても、作業が先に終われば完了になる
      item.status = 'completed'
      return { ...item }
    } catch {
      item.status = 'failed'
      return { ...item }
    } finally {
      stops.delete(item.id)
    }
  }

  const start = operation('start', {
    input: localized(schemas.startInput),
    changes: [jobs, runningCount],
    yields: localized(schemas.jobResult),
    async* run({ count }) {
      return yield* work(/** @type {number} */ (count))
    },
  })
  const cancel = operation('requestCancellation', {
    input: localized(schemas.cancelInput),
    changes: [jobs, runningCount],
    run: ({ job }) => {
      const item = /** @type {JobItem} */ (job)
      item.status = 'cancelling'
      stops.get(item.id)?.abort()
    },
  })
  const retry = operation('retry', {
    input: localized(schemas.retryInput),
    changes: [jobs, runningCount],
    yields: localized(schemas.jobResult),
    async* run({ job }) {
      return yield* work(/** @type {JobItem} */ (job).count)
    },
  })
  const setLanguage = operation('setLanguage', {
    input: localized(schemas.languageInput),
    changes: [language],
    run: ({ language: chosen }) => {
      currentLanguage = /** @type {Language} */ (chosen)
    },
  })

  present(start, { name: localized((t) => t.start), purpose: localized((t) => t.startPurpose) })
  present(jobs, { name: localized((t) => t.jobs) })
  present(runningCount, { name: localized((t) => t.runningCount) })
  present(cancel, { name: localized((t) => t.requestCancellation) })
  present(retry, { name: localized((t) => t.retry), purpose: localized((t) => t.retryPurpose) })
  present(language, { name: localized((t) => t.languageState) })
  present(setLanguage, { name: localized((t) => t.setLanguage), purpose: localized((t) => t.setLanguagePurpose) })
})
