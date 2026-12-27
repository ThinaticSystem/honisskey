/**
 * 4題の定義を、偽のインフラ層で組み立てる、テスト用の道具。
 * plain は app.js の組み立て関数をそのまま使った定義（関係なし）、arranged は relations.js の組み立て関数を使った定義（関係あり）。
 * csv は関係を書かないので、plain だけ。通信も、時計も、ファイルも使わない。
 * unconfiguredMisskey は接続設定の前の misskey、gated は、区画の順が状態で入れ替わることを、どの呼び出し元でも確かめるための小さな定義。
 * chain（連なり）・diamond（ひし形）・flow（流れ）は、まとまりだけを書いた定義（表は無い）で、宣言から読む前提を、つながりとして読む規則を確かめる。
 * ledger（記録）と shelved（棚）は、結果が一覧の項目である操作（yields: itemOf(一覧)）を、4題に無い形（一覧が見えない呼び出し元、消す操作、
 * changes に一覧を書かない操作、畳まれた区画の中の一覧）で確かめるための小さな定義。
 * derivedHolder は、ものを含む一覧が、別の状態に付いている形を、4つのターゲットで確かめるための小さな定義。
 */
import { z } from 'zod'
import { app, derived, group, itemOf, operation, present, relate, relations, state, supports } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'
import { misskey, misskeySettings } from '../app/misskey/app.js'
import { misskeyArranged } from '../app/misskey/relations.js'
import { reservation } from '../app/reservation/app.js'
import { reservationArranged } from '../app/reservation/relations.js'
import { job } from '../app/job/app.js'
import { jobArranged } from '../app/job/relations.js'
import { csv } from '../app/csv/app.js'
import * as jobSchemas from '../app/job/schema.zod.js'

/** @typedef {import('../core/app.js').Definition} Definition */

/**
 * misskey のインフラ層。api は、手元のノートと通知を返す。
 * @param {{ host: string, token: string } | null} [stored] はじめから保存済みの接続設定（鍵は、偽物と分かる値）。null なら、接続設定の前から始める
 */
const misskeyInfra = (stored = { host: 'https://example.social', token: 'placeholder' }) => {
  let notes = [{ id: 'note-1', author: 'alice', text: { text: 'hello', images: {} }, reactions: {} }]
  return {
    storage: { load: () => stored, save: () => {} },
    api: {
      timeline: async () => notes,
      notifications: async () => [{ id: 'notification-1', author: 'bob', type: 'reaction' }],
      post: async (/** @type {unknown} */ _connection, /** @type {string} */ text) => {
        notes = [{ id: `note-${notes.length + 1}`, author: 'me', text: { text, images: {} }, reactions: {} }, ...notes]
      },
      react: async () => {},
    },
  }
}

const reservationInfra = () => {
  let sequence = 0
  return { clock: () => 1_000, nextId: () => `hold-${sequence += 1}`, every: () => {} }
}

/** 一歩が、すぐに終わるワーカー */
const jobInfra = () => {
  let sequence = 0
  return { worker: { step: async () => /** @type {const} */ ('advanced') }, nextId: () => `job-${sequence += 1}`, schemas: jobSchemas }
}

/** @type {Readonly<Record<string, () => Definition>>} 関係を付けない組み立て */
export const plain = {
  misskey: () => misskey(misskeyInfra()),
  reservation: () => reservation(reservationInfra()),
  job: () => job(jobInfra()),
  csv: () => csv(undefined),
}

/** @type {Readonly<Record<string, () => Definition>>} 関係を付けた組み立て */
export const arranged = {
  misskey: () => misskeyArranged(misskeyInfra()),
  reservation: () => reservationArranged(reservationInfra()),
  job: () => jobArranged(jobInfra()),
}

/** 接続設定の前から始める misskey に、関係を付けた定義 */
export const unconfiguredMisskey = () => misskeyArranged(misskeyInfra(null))

/**
 * 関係を付けた、小さな定義。作業（work・result）は、準備（prepare）が済むまで使えず（work の実行条件が、prepare の変える状態に依る）、
 * 準備は作業のためにある（表）。
 * どの呼び出し元にも見えるので、人にだけ見える区画を持つ misskey では確かめられない呼び出し元でも、順の入れ替わりを確かめられる
 */
export const gated = relations(app('gated', () => {
  let prepared = false
  const result = state('result', z.string(), { read: () => '' })
  const readiness = state('readiness', z.boolean(), { read: () => prepared })
  const work = operation('work', { when: derived([readiness], ([ready]) => ready), changes: [result], run: () => {} })
  const prepare = operation('prepare', { changes: [readiness], run: () => { prepared = true } })
  present(work, { name: '作業する' })
  present(result, { name: '結果' })
  present(prepare, { name: '準備する' })
  present(readiness, { name: '準備の様子' })
}), (a) => {
  const working = group([a.work, a.result], { name: '作業' })
  const preparation = group([a.prepare, a.readiness], { name: '準備' })

  relate`           | ${working}
   ________________ + ___________
   ${preparation}   | ${supports}
  `
})

/**
 * 段を順に済ませていく、小さな定義の組み立て関数を作る。段ごとに、操作1つと、その段が済んだかの状態1つを持つ。
 * 操作は、needs の段がすべて済むまで実行できず（実行条件が、needs の段の状態に依る）、実行すると、その段が済む。
 * 宣言も present も、stages の順。どの呼び出し元にも見える。
 * @param {string} id
 * @param {readonly { operation: string, label: string, state: string, stateLabel: string, needs: readonly string[] }[]} stages
 *   operation と state は宣言の名前、label と stateLabel は present の名前。needs は、先に済ませる段の operation
 */
const staged = (id, stages) => app(id, () => {
  /** @type {Set<string>} 済んだ段の operation */
  const done = new Set()
  // 実行条件が、後ろの段の状態にも依るので、状態を先にすべて宣言する
  const finished = new Map(stages.map((stage) => [stage.operation, state(stage.state, z.boolean(), { read: () => done.has(stage.operation) })]))
  /** @param {string} name 段の operation @returns {ReturnType<typeof state>} その段が済んだかの状態 */
  const finishedOf = (name) => {
    const found = finished.get(name)
    if (found === undefined) throw new Error(`${id}: ${name} という段はありません`)
    return found
  }
  for (const stage of stages) {
    const step = operation(stage.operation, {
      // 前提の無い段は、いつでも実行できる（実行条件を書かない）
      when: stage.needs.length === 0 ? null : derived(stage.needs.map(finishedOf), (values) => values.every(Boolean)),
      changes: [finishedOf(stage.operation)],
      run: () => { done.add(stage.operation) },
    })
    present(step, { name: stage.label })
    present(finishedOf(stage.operation), { name: stage.stateLabel })
  }
})

/**
 * 連なり。公開は審査が、審査は下書きが済むまで使えない（前提が2段つながる）。present は 公開・審査・下書き の順で、済ませる順の逆。
 * 前提は、操作の実行条件から読まれるので、関係には、まとまりだけを書く
 */
export const chain = relations(staged('chain', [
  { operation: 'publish', label: '公開する', state: 'published', stateLabel: '公開の様子', needs: ['review'] },
  { operation: 'review', label: '審査する', state: 'reviewed', stateLabel: '審査の様子', needs: ['draft'] },
  { operation: 'draft', label: '下書きする', state: 'drafted', stateLabel: '下書きの様子', needs: [] },
]), (a) => {
  group([a.publish, a.published], { name: '公開' })
  group([a.review, a.reviewed], { name: '審査' })
  group([a.draft, a.drafted], { name: '下書き' })
})

/**
 * ひし形。集計は 取込A と 取込B の両方が、取込A と 取込B は、それぞれ接続が済むまで使えない（前提が分かれて、合流する）。
 * present は 集計・取込A・取込B・接続 の順
 */
export const diamond = relations(staged('diamond', [
  { operation: 'report', label: '集計する', state: 'reported', stateLabel: '集計の様子', needs: ['loadA', 'loadB'] },
  { operation: 'loadA', label: 'Aを取り込む', state: 'loadedA', stateLabel: '取込Aの様子', needs: ['connect'] },
  { operation: 'loadB', label: 'Bを取り込む', state: 'loadedB', stateLabel: '取込Bの様子', needs: ['connect'] },
  { operation: 'connect', label: '接続する', state: 'connected', stateLabel: '接続の様子', needs: [] },
]), (a) => {
  group([a.report, a.reported], { name: '集計' })
  group([a.loadA, a.loadedA], { name: '取込A' })
  group([a.loadB, a.loadedB], { name: '取込B' })
  group([a.connect, a.connected], { name: '接続' })
})

/**
 * 流れ。csv の宣言に、まとまりを2つ（取り込み、出力）書いただけの定義（表は書かない）。
 * 出力が、取り込みが済むまで使えないことは、csv の宣言（export の実行条件が、import の変える状態に依る）から読まれる。
 * テスト用で、csv の題そのもの（app/csv）には、関係を書かない
 */
export const flow = relations(csv, (a) => {
  group([a.import, a.problems], { name: '取り込み' })
  group([a.rows, a.export], { name: '出力' })
})

/** 記録1件。ledger と shelved の一覧の要素 */
const entry = () => fields({ id: id('記録ID'), title: z.string().meta({ title: '件名' }) })

/**
 * 記録の一覧（entries）と、足す（add）・最後の1件を消す（remove）・1件を読むだけ（pick）の操作を持つ、小さな定義。
 * どの操作も、結果は一覧の項目（yields: itemOf(entries)）。remove の結果は、一覧にはもう無い。pick は、changes に一覧を書かない。
 * 関係は付けない。listTo は、一覧を見せる相手（省くと全種類）。見せない呼び出し元には、結果がどの一覧の項目かが、出ない
 */
export const ledger = app('ledger', (/** @type {{ listTo?: readonly ('person' | 'agent' | 'machine')[] | null }} */ { listTo = null } = {}) => {
  let sequence = 1
  let items = [{ id: 'entry-1', title: '最初の記録' }]
  // 指すのは、必ず、もの。1件を読む操作（pick）のために、記録を、ものとして宣言する
  const record = entity('entry', entry())
  const entries = state('entries', z.array(record), { read: () => items })
  const add = operation('add', {
    input: fields({ title: z.string().min(1).meta({ title: '件名' }) }),
    changes: [entries],
    yields: itemOf(entries),
    run: ({ title }) => {
      const added = { id: `entry-${sequence += 1}`, title: /** @type {string} */ (title) }
      items = [...items, added]
      return added
    },
  })
  const remove = operation('remove', {
    changes: [entries],
    yields: itemOf(entries),
    run: () => {
      const removed = items.at(-1)
      if (removed === undefined) throw new Error('記録がありません')
      items = items.slice(0, -1)
      return removed
    },
  })
  const pick = operation('pick', { input: fields({ entry: ref(record, '記録') }), changes: [], yields: itemOf(entries), run: ({ entry: found }) => found })
  present(add, { name: '記録を足す' })
  present(entries, { name: '記録', to: listTo })
  present(remove, { name: '最後の記録を消す' })
  present(pick, { name: '記録を読む' })
})

/**
 * 関係を付けた、小さな定義。作業（add）は、棚（open・readiness・entries）が開くまで使えず、棚は作業のためにある（表）。
 * add の結果は、棚の中の一覧（entries）の項目。棚を開けたあとの棚は、役目を果たし終えた区画になり、狭い幅では、畳んだ状態から始まる
 * （結果の項目が、画面に描かれていない一覧の中にある形を作る）
 */
export const shelved = relations(app('shelved', () => {
  let opened = false
  let items = [{ id: 'entry-1', title: '最初の記録' }]
  const readiness = state('readiness', z.boolean(), { read: () => opened })
  const entries = state('entries', z.array(entry()), { read: () => items })
  const add = operation('add', {
    when: derived([readiness], ([ready]) => ready),
    changes: [entries],
    yields: itemOf(entries),
    run: () => {
      const added = { id: `entry-${items.length + 1}`, title: '足した記録' }
      items = [...items, added]
      return added
    },
  })
  const open = operation('open', { changes: [readiness], run: () => { opened = true } })
  present(add, { name: '記録を足す' })
  present(open, { name: '棚を開ける' })
  present(readiness, { name: '棚の様子' })
  present(entries, { name: '記録' })
}), (a) => {
  const working = group([a.add], { name: '作業' })
  const shelf = group([a.open, a.readiness, a.entries], { name: '棚' })

  relate`       | ${working}
   ____________ + ___________
   ${shelf}     | ${supports}
  `
})

/**
 * 関係を付けた（まとまりは書かない）小さな定義。ものを含む一覧（kept）が、元の一覧（stock）1つから derived で決まるので、元の一覧に付く。
 * ものの操作（choose）は、指すもの（kept の項目）が、じかに置かれた状態の中に無い形になる
 */
export const derivedHolder = relations(app('derivedHolder', () => {
  const items = [{ id: 'row-1' }, { id: 'row-2' }]
  /** @type {string[]} */
  const chosen = []
  const stock = state('stock', z.array(fields({ id: id('在庫ID') })), { read: () => items })
  const keptRow = entity('keptRow', fields({ id: id('行ID') }))
  const kept = state('kept', z.array(keptRow), { read: derived([stock], ([found]) => found) })
  const picked = state('picked', z.array(z.string()), { read: () => chosen })
  const choose = operation('choose', { input: fields({ row: ref(keptRow, '行') }), changes: [picked], run: ({ row }) => { chosen.push(/** @type {{ id: string }} */ (row).id) } })
  present(stock, { name: '在庫' })
  present(kept, { name: '残す行' })
  present(choose, { name: '選ぶ' })
  present(picked, { name: '選んだ行' })
}), () => {})

/** @type {Readonly<Record<string, unknown>>} 題ごとの、webmcp アダプター宛ての設定 */
export const webmcpSettings = { misskey: misskeySettings.webmcp, reservation: {}, job: {}, csv: {} }

/**
 * 偽のポートで、cli のコマンドを最後まで実行する。
 * @param {typeof import('./cli.js').cli} cli
 * @param {Definition} definition
 * @param {readonly string[]} argv
 * @param {{ stdin?: string, identity?: string | null }} [options] stdin は、はじめからこの内容で閉じた標準入力
 * @returns {Promise<{ stdout: string, stderr: string, exitCode: number }>}
 */
export async function runCli(cli, definition, argv, { stdin = '', identity = null } = {}) {
  let buffer = stdin
  const result = { stdout: '', stderr: '', exitCode: 0 }
  await cli({
    argv,
    stdin: {
      readLine: async () => {
        if (buffer === '') return null
        const index = buffer.indexOf('\n')
        const line = index === -1 ? buffer : buffer.slice(0, index)
        buffer = index === -1 ? '' : buffer.slice(index + 1)
        return line
      },
      readAll: async () => buffer,
    },
    stdout: { write: (text) => { result.stdout += text } },
    stderr: { write: (text) => { result.stderr += text } },
    readFile: async () => { throw new Error('ファイルがありません') },
    writeFile: async () => {},
    identify: () => identity,
    setExitCode: (code) => { result.exitCode = code },
  }).mount(definition)
  return result
}
