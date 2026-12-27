import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { isReadOnly, narrowingsOf, resultOf, shapeOf, takersOf } from '../../core/index.js'
import { job } from './app.js'
import * as zodSchemas from './schema.zod.js'
import * as valibotSchemas from './schema.valibot.js'
import * as arktypeSchemas from './schema.arktype.js'

/** 同じアプリの本体に渡す、ライブラリごとのスキーマ */
const LIBRARIES = [['zod', zodSchemas], ['valibot', valibotSchemas], ['arktype', arktypeSchemas]]

const person = { kind: 'person', client: null, identity: null }

const collect = async (elements) => {
  const all = []
  for await (const element of elements) all.push(element)
  return all
}
const lastOf = async (elements) => (await collect(elements)).at(-1)

/** 最初の要素だけを読む。拒否なら、それが唯一の要素になる */
const firstOf = async (elements) => {
  for await (const element of elements) return element
  return undefined
}

/** アプリ側の続きの処理（次の一歩の依頼まで）を進める */
const settle = () => new Promise((resolve) => { setImmediate(resolve) })

/**
 * 決定的な偽のワーカー。一歩は、テストが advance / acknowledgeCancellation / fail を呼ぶまで終わらない。
 * どれも、アプリがその一歩を待ち始めていなければ例外にして、テストの手順の誤りを見つける
 */
const manualWorker = () => {
  const waiting = new Map()
  const take = (jobId) => {
    const step = waiting.get(jobId)
    if (step === undefined) throw new Error(`${jobId} は一歩を待っていません`)
    waiting.delete(jobId)
    return step
  }
  return {
    worker: { step: (jobId, signal) => new Promise((resolve, reject) => { waiting.set(jobId, { resolve, reject, signal }) }) },
    advance: (jobId) => { take(jobId).resolve('advanced') },
    acknowledgeCancellation: (jobId) => { take(jobId).resolve('cancelled') },
    fail: (jobId) => { take(jobId).reject(new Error('模擬ワーカーが失敗しました')) },
    isSignalled: (jobId) => waiting.get(jobId)?.signal.aborted ?? null,
  }
}

const assembleWith = (schemas) => {
  const manual = manualWorker()
  let sequence = 0
  const definition = job({ worker: manual.worker, nextId: () => `job-${++sequence}`, schemas })
  return { ...manual, session: definition.connect(person) }
}

const viewOf = (session, name) => session.describe().find((view) => view.name === name)

/**
 * 読んだ値の中の、ものの条件（JSON Schema）を、項目ごとの狭め方に読み替えた写し。
 * 条件の JSON Schema の書き方は、ライブラリによって違う（const に type を付けるか、enum の順）ので、比べるときは、こちらを使う
 */
const withReadConditions = (value) => {
  if (Array.isArray(value)) return value.map(withReadConditions)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => (key === 'condition'
    ? [key, narrowingsOf(inner).map((narrowing) => ('values' in narrowing ? { ...narrowing, values: narrowing.values.toSorted() } : narrowing))]
    : [key, withReadConditions(inner)])))
}
const labelsOf = (jsonSchema) => Object.fromEntries(shapeOf(jsonSchema).fields.map((field) => [field.key, field.shape.label]))

for (const [library, schemas] of LIBRARIES) describe(`job アプリ（スキーマは ${library}）`, () => {
  const assemble = () => assembleWith(schemas)

  describe('宣言', () => {
    test('操作と状態が、present した順に、日本語の名前で並ぶ', () => {
      const views = assemble().session.describe()

      assert.deepEqual(views.map((view) => [view.type, view.name, view.text.name]), [
        ['operation', 'start', '開始'],
        ['state', 'jobs', 'ジョブ一覧'],
        ['state', 'runningCount', '実行中の件数'],
        ['operation', 'requestCancellation', '中断を要求'],
        ['operation', 'retry', '再試行'],
        ['state', 'language', '表示の言語'],
        ['operation', 'setLanguage', '言語を変更'],
      ])
    })

    test('ジョブ一覧の項目と状態の値には表示名が付き、開始と再試行の結果は同じ形になる', () => {
      const { session } = assemble()
      const item = viewOf(session, 'jobs').schema.items

      assert.deepEqual(labelsOf(item), { id: 'ジョブID', completed: '完了', count: '件数', status: '状態' })
      assert.deepEqual(shapeOf(item).fields[3].shape.choices, [
        { value: 'running', label: '実行中' }, { value: 'cancelling', label: '中断中' }, { value: 'completed', label: '完了' },
        { value: 'failed', label: '失敗' }, { value: 'cancelled', label: '中断済み' },
      ])
      assert.deepEqual(shapeOf(viewOf(session, 'start').yields), shapeOf(item))
      assert.deepEqual(shapeOf(viewOf(session, 'retry').yields), shapeOf(item))
    })

    test('ジョブ一覧の key は、要素の id（x-key を付けた項目）になる', () => {
      const { session } = assemble()

      assert.equal(viewOf(session, 'jobs').key, 'id')
      assert.deepEqual([viewOf(session, 'runningCount').key, viewOf(session, 'language').key], [null, null])
    })

    test('開始の入力は 1〜10 の整数で、中断の要求の入力は実行中のジョブを、再試行の入力は失敗したか中断済みのジョブを指す', () => {
      const { session } = assemble()

      assert.deepEqual(shapeOf(viewOf(session, 'start').input).fields, [{ key: 'count', shape: { kind: 'integer', label: '件数', min: 1, max: 10 }, required: true, writeOnly: false, itemKey: false }])
      assert.deepEqual(withReadConditions(viewOf(session, 'requestCancellation').refs), { job: { entity: 'job', many: false, condition: [{ key: 'status', kind: 'equals', value: 'running' }] } })
      assert.deepEqual(withReadConditions(viewOf(session, 'retry').refs), { job: { entity: 'job', many: false, condition: [{ key: 'status', kind: 'oneOf', values: ['cancelled', 'failed'] }] } })
      assert.equal(shapeOf(viewOf(session, 'retry').input).fields[0].shape.label, 'ジョブ')
      assert.deepEqual(viewOf(session, 'start').changes, [{ name: 'jobs', how: 'change' }, { name: 'runningCount', how: 'change' }])
    })
  })

  describe('開始と進捗', () => {
    test('start すると、開始時点、一歩ごとの進捗、完了の順に要素が出る', async () => {
      const { session, advance } = assemble()
      const elements = collect(session.invoke('start', { count: 2 }))
      await settle()
      advance('job-1')
      await settle()
      advance('job-1')

      assert.deepEqual(await elements, [
        { last: false, value: { id: 'job-1', completed: 0, count: 2, status: 'running' } },
        { last: false, value: { id: 'job-1', completed: 1, count: 2, status: 'running' } },
        { last: true, value: { id: 'job-1', completed: 2, count: 2, status: 'completed' } },
      ])
    })

    test('実行中のジョブは一覧に載り、実行中の件数に数えられ、終わると数えられなくなる', async () => {
      const { session, advance } = assemble()
      const first = session.invoke('start', { count: 1 })
      session.invoke('start', { count: 1 })
      await settle()

      assert.deepEqual(session.read('jobs').value.map((item) => [item.id, item.status]), [['job-1', 'running'], ['job-2', 'running']])
      assert.equal(session.read('runningCount').value, 2)

      advance('job-1')
      await lastOf(first)

      assert.equal(session.read('runningCount').value, 1)
    })

    test('ワーカーが失敗すると、最後の要素は failed になる', async () => {
      const { session, fail } = assemble()
      const elements = session.invoke('start', { count: 2 })
      await settle()
      fail('job-1')

      assert.deepEqual((await lastOf(elements)).value, { id: 'job-1', completed: 0, count: 2, status: 'failed' })
    })

    test('件数が範囲の外や整数でないと invalid_input になり、ジョブは作られない', async () => {
      const { session } = assemble()

      for (const count of [0, 11, 1.5, '2']) {
        const refused = await lastOf(session.invoke('start', { count }))
        assert.equal(refused.error.code, 'invalid_input')
        assert.deepEqual(refused.error.issues.map((issue) => issue.path), [['count']])
      }
      assert.deepEqual(session.read('jobs').value, [])
    })

    test('件数を省いても、宣言に無い項目を足しても invalid_input になり、ジョブは作られない', async () => {
      const { session } = assemble()

      assert.deepEqual((await lastOf(session.invoke('start', {}))).error.issues.map((issue) => issue.path), [['count']])
      assert.deepEqual((await lastOf(session.invoke('start', { count: 1, speed: 2 }))).error.issues, [{ path: ['speed'], message: '宣言されていない項目です' }])
      assert.deepEqual(session.read('jobs').value, [])
    })
  })

  describe('中断', () => {
    test('中断を要求すると cancelling になり、ワーカーが応じると cancelled で終わる', async () => {
      const { session, acknowledgeCancellation, isSignalled } = assemble()
      const elements = session.invoke('start', { count: 3 })
      await settle()

      assert.deepEqual(await lastOf(session.invoke('requestCancellation', { job: 'job-1' })), { last: true, value: null })
      assert.equal(session.read('jobs').value[0].status, 'cancelling')
      assert.equal(session.read('runningCount').value, 0)
      assert.equal(isSignalled('job-1'), true)

      acknowledgeCancellation('job-1')

      assert.deepEqual((await lastOf(elements)).value, { id: 'job-1', completed: 0, count: 3, status: 'cancelled' })
    })

    test('中断を要求されていても、作業が先に終われば completed になる', async () => {
      const { session, advance } = assemble()
      const elements = session.invoke('start', { count: 1 })
      await settle()
      await lastOf(session.invoke('requestCancellation', { job: 'job-1' }))
      advance('job-1')

      assert.equal((await lastOf(elements)).value.status, 'completed')
    })

    test('実行中でないジョブへの中断の要求は unavailable、無い ID は unresolved_reference になる', async () => {
      const { session, advance } = assemble()
      const elements = session.invoke('start', { count: 1 })
      await settle()
      advance('job-1')
      await lastOf(elements)

      assert.equal(session.can('requestCancellation', { job: 'job-1' }), false)
      assert.equal((await firstOf(session.invoke('requestCancellation', { job: 'job-1' }))).error.code, 'unavailable')
      assert.equal((await firstOf(session.invoke('requestCancellation', { job: 'job-9' }))).error.code, 'unresolved_reference')
    })
  })

  describe('再試行', () => {
    test('失敗したジョブを再試行すると、同じ件数の新しいジョブが始まる', async () => {
      const { session, fail } = assemble()
      const failed = session.invoke('start', { count: 4 })
      await settle()
      fail('job-1')
      await lastOf(failed)

      assert.equal(session.can('retry', { job: 'job-1' }), true)
      const first = await firstOf(session.invoke('retry', { job: 'job-1' }))

      assert.deepEqual(first, { last: false, value: { id: 'job-2', completed: 0, count: 4, status: 'running' } })
      assert.deepEqual(session.read('jobs').value.map((item) => item.status), ['failed', 'running'])
    })

    test('実行中や完了したジョブは再試行できない', async () => {
      const { session } = assemble()
      session.invoke('start', { count: 1 })
      await settle()

      assert.equal(session.can('retry', { job: 'job-1' }), false)
      assert.equal((await firstOf(session.invoke('retry', { job: 'job-1' }))).error.code, 'unavailable')
    })
  })

  describe('先に済ませる操作（状態に依る実行条件が無いので、無い）', () => {
    test('条件に合わないジョブを指した requestCancellation と retry のエラーには、先に済ませる操作が添えられず、合わない項目が添えられる', async () => {
      const { session, advance } = assemble()
      const elements = session.invoke('start', { count: 1 })
      await settle()
      const retried = await firstOf(session.invoke('retry', { job: 'job-1' }))
      advance('job-1')
      await lastOf(elements)
      const cancelled = await firstOf(session.invoke('requestCancellation', { job: 'job-1' }))

      // 文言は、コアが、項目と選択肢の表示名から作るので、3つのライブラリで同じ。狭め方の中の選択肢の順だけが、ライブラリで違うので、どの入力の、どの項目かを比べる
      const refusals = [retried, cancelled].map(({ last, error }) => ({ last, error: { ...error, issues: error.issues.map((issue) => [issue.path, issue.message, issue.narrowing.kind]) } }))
      const unavailable = (clause, kind) => ({ last: true, error: { code: 'unavailable', message: `指したものは、条件「${clause}」に合いません`, issues: [[['job', 'status'], `条件「${clause}」に合いません`, kind]] } })
      assert.deepEqual(refusals, [unavailable('状態 が 失敗・中断済み のどれか', 'oneOf'), unavailable('状態 が 実行中', 'equals')])
    })

    test('どの操作の表現も、先に済ませる操作を持たない', () => {
      const operations = assemble().session.describe().filter((view) => view.type === 'operation')

      assert.ok(operations.length >= 4)
      assert.deepEqual(operations.filter((view) => view.first.length > 0), [])
    })
  })

  describe('言語', () => {
    test('setLanguage で en にすると、名前・説明・項目・選択肢・入力の表示名が英語になる', async () => {
      const { session } = assemble()

      assert.deepEqual(await lastOf(session.invoke('setLanguage', { language: 'en' })), { last: true, value: null })

      assert.equal(session.read('language').value, 'en')
      assert.deepEqual(viewOf(session, 'start').text, { name: 'Start', purpose: 'Start a simulated job' })
      assert.deepEqual(labelsOf(viewOf(session, 'jobs').schema.items), { id: 'Job ID', completed: 'Completed', count: 'Count', status: 'Status' })
      assert.deepEqual(shapeOf(viewOf(session, 'start').yields).fields[3].shape.choices.map((choice) => choice.label), ['Running', 'Cancelling', 'Completed', 'Failed', 'Cancelled'])
      assert.equal(shapeOf(viewOf(session, 'start').input).fields[0].shape.label, 'Count')
      assert.equal(shapeOf(viewOf(session, 'requestCancellation').input).fields[0].shape.label, 'Job')
      assert.equal(shapeOf(viewOf(session, 'runningCount').schema).label, 'Running jobs')
      assert.deepEqual(shapeOf(viewOf(session, 'setLanguage').input).fields[0].shape, { kind: 'choice', label: 'Language', choices: [{ value: 'ja', label: '日本語' }, { value: 'en', label: 'English' }] })
    })

    test('言語を変えると、subscribe した関数が呼ばれる', async () => {
      const { session } = assemble()
      let notified = 0
      session.subscribe(() => { notified += 1 })

      await lastOf(session.invoke('setLanguage', { language: 'en' }))

      assert.equal(notified, 1)
    })

    test('言語を変えても、値（状態の元の値）は変わらない', async () => {
      const { session } = assemble()
      session.invoke('start', { count: 1 })
      await settle()
      await lastOf(session.invoke('setLanguage', { language: 'en' }))

      assert.deepEqual(session.read('jobs').value, [{ id: 'job-1', completed: 0, count: 1, status: 'running' }])
    })

    test('ja と en のほかの言語は invalid_input になり、言語は変わらない', async () => {
      const { session } = assemble()

      assert.equal((await lastOf(session.invoke('setLanguage', { language: 'fr' }))).error.code, 'invalid_input')
      assert.equal(session.read('language').value, 'ja')
    })

    test('定義ごとに言語は独立している', async () => {
      const first = assemble().session
      const second = assemble().session

      await lastOf(first.invoke('setLanguage', { language: 'en' }))

      assert.equal(viewOf(second, 'start').text.name, '開始')
    })
  })
})

describe('結果が、ものである操作（start と retry の結果は、ジョブ。3つのライブラリのどれでも同じ）', () => {
  for (const [library, schemas] of LIBRARIES) {
    test(`${library}: start と retry の表現は、結果がジョブ（もの）であることを読めて、結果を渡せる操作は、requestCancellation の job と、retry の job`, () => {
      const views = assembleWith(schemas).session.describe()
      const takers = [{ operation: 'requestCancellation', field: 'job' }, { operation: 'retry', field: 'job' }]
      const made = { entity: 'job', key: 'id', many: false }

      assert.deepEqual(views.filter((view) => view.type === 'operation').map((view) => [view.name, resultOf(view), view.itemOf]),
        [['start', made, null], ['requestCancellation', null, null], ['retry', made, null], ['setLanguage', null, null]])
      assert.deepEqual(takersOf(views, views.find((view) => view.name === 'start')), takers)
      assert.deepEqual(takersOf(views, views.find((view) => view.name === 'retry')), takers)
    })

    test(`${library}: start と retry の結果の JSON Schema は、ジョブ一覧の要素を、そのライブラリのスキーマとして渡したときと同じ文字列で、言語を切り替えると、結果の形の表示名も変わる`, async () => {
      const { session } = assembleWith(schemas)
      // 方言の印の位置は、ライブラリによって違う（一覧の JSON Schema での位置のまま付く）
      const elementOf = () => {
        const { items, ...list } = viewOf(session, 'jobs').schema
        return JSON.stringify(Object.keys(list)[0] === '$schema' ? { $schema: list.$schema, ...items } : { ...items, $schema: list.$schema })
      }

      const before = JSON.stringify(viewOf(session, 'start').yields)
      assert.equal(before, elementOf())
      assert.equal(JSON.stringify(viewOf(session, 'retry').yields), before)
      assert.equal(labelsOf(viewOf(session, 'start').yields).completed, '完了')

      await lastOf(session.invoke('setLanguage', { language: 'en' }))

      assert.equal(JSON.stringify(viewOf(session, 'start').yields), elementOf())
      assert.deepEqual(labelsOf(viewOf(session, 'start').yields), { id: 'Job ID', completed: 'Completed', count: 'Count', status: 'Status' })
      assert.deepEqual(labelsOf(viewOf(session, 'retry').yields), labelsOf(viewOf(session, 'start').yields))
    })
  }

  test('3つのスキーマファイルは、同じ名前を export し、使わなくなった受け渡し（progress）を持たない', () => {
    const names = LIBRARIES.map(([, schemas]) => Object.keys(schemas).toSorted())

    assert.deepEqual(names[0], ['cancelInput', 'jobList', 'jobResult', 'language', 'languageInput', 'retryInput', 'runningCount', 'startInput'])
    assert.deepEqual(names, [names[0], names[0], names[0]])
  })
})

describe('3つのライブラリで書いた job', () => {
  /**
   * describe() を、ライブラリごとの JSON Schema の書き方の差が残らない形に読む。
   * 操作と状態ごとに、表示名、shapeOf で読んだ形（項目の順、省けるか、選択肢の値と表示名と順）、key、refs、changes。
   * ものの条件は、項目ごとの狭め方に読み替える
   */
  const readingOf = (session) => withReadConditions(session.describe().map((view) => (view.type === 'state'
    ? { type: view.type, name: view.name, text: view.text, key: view.key, schema: shapeOf(view.schema) }
    : {
        type: view.type,
        name: view.name,
        text: view.text,
        input: view.input === null ? null : shapeOf(view.input),
        refs: view.refs,
        yields: view.yields === null ? null : shapeOf(view.yields),
        changes: view.changes,
      })))

  for (const language of ['ja', 'en']) {
    test(`describe() を読んだ結果（表示名、項目の順、省けるか、選択肢、key、refs）が、${language} で完全に一致する`, async () => {
      const readings = await Promise.all(LIBRARIES.map(async ([, schemas]) => {
        const { session } = assembleWith(schemas)
        await lastOf(session.invoke('setLanguage', { language }))
        return readingOf(session)
      }))

      assert.deepEqual(readings[1], readings[0])
      assert.deepEqual(readings[2], readings[0])
    })
  }

  test('読んだ結果には、書いた順の項目、x-labels の順の選択肢、key、refs が入っている', () => {
    const reading = readingOf(assembleWith(arktypeSchemas).session)
    const jobs = reading.find((view) => view.name === 'jobs')

    assert.equal(jobs.key, 'id')
    assert.deepEqual(jobs.schema.item.fields.map((field) => [field.key, field.shape.label, field.required, field.itemKey]), [
      ['id', 'ジョブID', true, true], ['completed', '完了', true, false], ['count', '件数', true, false], ['status', '状態', true, false],
    ])
    assert.deepEqual(jobs.schema.item.fields[3].shape.choices.map((choice) => [choice.value, choice.label]), [
      ['running', '実行中'], ['cancelling', '中断中'], ['completed', '完了'], ['failed', '失敗'], ['cancelled', '中断済み'],
    ])
    assert.deepEqual(reading.find((view) => view.name === 'retry').refs, { job: { entity: 'job', many: false, condition: [{ key: 'status', kind: 'oneOf', values: ['cancelled', 'failed'] }] } })
  })

  test('3つのどれで書いても、操作の changes は変える項目だけで、読むだけの操作は無い', () => {
    for (const [library, schemas] of LIBRARIES) {
      const operations = assembleWith(schemas).session.describe().filter((view) => view.type === 'operation')

      assert.deepEqual(operations.map((view) => [view.name, view.changes, isReadOnly(view)]), [
        ['start', [{ name: 'jobs', how: 'change' }, { name: 'runningCount', how: 'change' }], false],
        ['requestCancellation', [{ name: 'jobs', how: 'change' }, { name: 'runningCount', how: 'change' }], false],
        ['retry', [{ name: 'jobs', how: 'change' }, { name: 'runningCount', how: 'change' }], false],
        ['setLanguage', [{ name: 'language', how: 'change' }], false],
      ], library)
    }
  })
})
