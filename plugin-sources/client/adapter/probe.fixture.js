/**
 * rest と webmcp のテストが使う、試し用のアプリと、決定的な偽のインフラ層。
 * probe は、job と csv に無い形（省ける入力、選択肢、秘密の入出力、人にだけ見せる操作、身元で絞る一覧、
 * 呼び出し元をそのまま返す操作、作者の文言で失敗する操作、途中の要素を出す操作、変更の対象が target の操作）を持つ。
 */
import { z } from 'zod'
import { actor, app, caller, check, derived, operation, present, secret, state, target } from '../core/index.js'
import { choice, entity, fields, id, ref } from '../schema/zod.js'
import { job } from '../app/job/app.js'

export const VALID_CSV = 'id,name,quantity,price\nA1, りんご ,2,120.50\nB2,"茶, 特選",1,330.00\n'

/** 保留中の非同期処理を進める */
export const settle = () => new Promise((resolve) => { setImmediate(resolve) })

export const probe = app('probe', () => {
  /** @type {{ id: string, sample: string, mode: string, memo: string | null, owner: string | null }[]} */
  const echoItems = []
  const mode = choice('返し方', { plain: 'そのまま', loud: '大きく' })
  // owner は宣言に無い項目。作者の実体には持たせるが、外へは出ない
  const echo = fields({ id: id('ID'), sample: z.string().meta({ title: '試験文字' }), mode, memo: z.string().nullable() })
  // 自分の記録は、もの。持ち主で絞り込み、消す操作が指す。持ち主は、条件に書くので、形に要る（writeOnly の項目は、外へ出ない）
  const ownEcho = entity('ownEcho', fields({
    id: id('ID'), sample: z.string().meta({ title: '試験文字' }), mode, memo: z.string().nullable(), owner: z.string().nullable().meta({ writeOnly: true }),
  }))

  const echoes = state('echoes', z.array(echo), { read: () => echoItems })
  const ownEchoes = state('ownEchoes', z.array(ownEcho), { read: () => echoItems })
  const latestEcho = state('latestEcho', echo.nullable(), { read: () => echoItems.at(-1) ?? null })
  const vault = state('vault', z.object({ owner: z.string(), key: z.string().meta({ ...secret }) }), { read: () => ({ owner: 'probe', key: 'state-secret-value' }) })
  const archive = target('archive')

  const echoProbe = operation('echoProbe', {
    input: fields({ sample: z.string().meta({ title: '試験文字' }), mode: mode.optional(), memo: z.string().optional() }),
    changes: [echoes, ownEchoes],
    yields: echo,
    run: ({ sample, mode: chosen, memo }, caller) => {
      const text = /** @type {string} */ (sample)
      const item = {
        id: `echo-${echoItems.length + 1}`,
        sample: chosen === 'loud' ? text.toUpperCase() : text,
        mode: /** @type {string | undefined} */ (chosen) ?? 'plain',
        memo: /** @type {string | undefined} */ (memo) ?? null,
        owner: caller.identity,
      }
      echoItems.push(item)
      return item
    },
  })
  const forget = operation('forget', {
    input: fields({ echo: ref(ownEcho, '記録', check('試験文字が keep でない', (found) => found.sample !== 'keep')) }),
    changes: [echoes, ownEchoes, archive],
    run: ({ echo: item }) => { echoItems.splice(echoItems.indexOf(/** @type {typeof echoItems[number]} */ (item)), 1) },
  })
  const countUp = operation('countUp', {
    changes: [],
    yields: z.int(),
    async* run() {
      yield 1
      yield 2
      return 3
    },
  })
  const whoAmI = operation('whoAmI', {
    changes: [],
    yields: z.object({ kind: z.string(), identity: z.string().nullable() }),
    run: (_input, caller) => ({ kind: caller.kind, identity: caller.identity }),
  })
  const sign = operation('sign', {
    when: derived([caller], ([who]) => who.identity !== null),
    changes: [],
    yields: z.string(),
    run: (_input, { identity }) => identity,
  })
  const seal = operation('seal', {
    input: z.object({ key: z.string().min(1).meta({ title: '合い言葉', ...secret }) }),
    changes: [],
    yields: z.object({ key: z.string().meta({ ...secret }), length: z.int() }),
    run: ({ key }) => ({ key, length: /** @type {string} */ (key).length }),
  })
  const refuse = operation('refuse', {
    changes: [],
    yields: z.string(),
    run: () => { throw new Error('在庫が足りません') },
  })
  const whisper = operation('whisper', { changes: [], yields: z.string(), run: () => 'ここだけの話' })

  present(echoProbe, { name: '試験を送る', purpose: '試験文字を返す' })
  present(echoes, { name: '試験の記録' })
  // 身元の無い呼び出し元には、持ち主の無い記録が見える（null との「等しい」）
  present(ownEchoes, { name: '自分の記録', where: derived([caller], ([who]) => z.object({ owner: z.literal(who.identity) })) })
  present(latestEcho, { name: '最後の試験' })
  present(forget, { name: '記録を消す' })
  present(countUp, { name: '数える' })
  present(whoAmI, { name: '呼び出し元を確かめる' })
  present(sign, { name: '署名する' })
  present(seal, { name: '封をする' })
  present(vault, { name: '金庫' })
  present(refuse, { name: '断る' })
  present(whisper, { to: [actor.person], name: 'ささやく' })
})

/**
 * 一歩がテストの指示でだけ終わるワーカーで、job を組み立てる。
 * advance / fail は、アプリがその一歩を待ち始めていなければ例外にして、テストの手順の誤りを見つける。
 * @param {import('../app/job/app.js').JobSchemas} schemas 検証ライブラリごとのスキーマ
 */
export const assembleJob = (schemas) => {
  /** @type {Map<string, PromiseWithResolvers<'advanced' | 'cancelled'>>} */
  const waiting = new Map()
  /** @param {string} jobId */
  const take = (jobId) => {
    const step = waiting.get(jobId)
    if (step === undefined) throw new Error(`${jobId} は一歩を待っていません`)
    waiting.delete(jobId)
    return step
  }
  let sequence = 0
  return {
    definition: job({
      worker: {
        step: (jobId) => {
          /** @type {PromiseWithResolvers<'advanced' | 'cancelled'>} */
          const step = Promise.withResolvers()
          waiting.set(jobId, step)
          return step.promise
        },
      },
      nextId: () => `job-${++sequence}`,
      schemas,
    }),
    /** @param {string} jobId */
    isWaiting: (jobId) => waiting.has(jobId),
    /** @param {string} jobId */
    advance: (jobId) => { take(jobId).resolve('advanced') },
    /** @param {string} jobId */
    fail: (jobId) => { take(jobId).reject(new Error('模擬ワーカーが失敗しました')) },
  }
}

/**
 * 一歩がすぐ終わるワーカーの job。
 * @param {import('../app/job/app.js').JobSchemas} schemas 検証ライブラリごとのスキーマ
 */
export const instantJob = (schemas) => {
  let sequence = 0
  return job({ worker: { step: async () => 'advanced' }, nextId: () => `job-${++sequence}`, schemas })
}
