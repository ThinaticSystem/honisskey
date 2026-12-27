/**
 * テスト用のページ: job・csv・probe のどれにも無い形だけを持つ、補いのアプリ。
 * 入力: 省けない選択肢、上下限のある省ける整数、小数、真偽、URL、複数行の省ける文字、複数行でないがファイルでも渡せる文字。
 * 操作: 入力を持つ項目の操作、項目を2つ指す操作、入力を持っていて作者の文言で失敗する操作、配列を入力に取る操作。
 * 状態: purpose を持つ一覧、入れ子の object・record・variant・真偽を持つ object。
 */
import { z } from 'zod'
import { app, multiline, operation, present, state } from '../../core/index.js'
import { choice, entity, fields, id, ref } from '../../schema/zod.js'
import { start } from './observe.js'

const GRADES = { low: '低い', high: '高い' }
const money = z.string().regex(/^\d+\.\d{2}$/, { error: '小数2桁の十進文字列が必要です' })

const supplement = app('supplement', () => {
  const quote = entity('quote', fields({
    id: id('見積もりID'),
    amount: money.meta({ title: '金額' }),
    grade: choice('等級', GRADES),
    count: z.int().meta({ title: '個数' }).nullable(),
    rate: z.number().meta({ title: '掛け率' }).nullable(),
    urgent: z.boolean().meta({ title: '至急' }),
    note: z.string().meta({ title: 'メモ', ...multiline }).nullable(),
  }))
  const change = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('none').meta({ title: '変更なし' }) }),
    z.object({ kind: z.literal('added').meta({ title: '追加' }), id: z.string().meta({ title: '足した見積もり' }) }),
  ])
  /** @type {{ id: string, amount: string, grade: string, count: number | null, rate: number | null, urgent: boolean, note: string | null }[]} */
  const quoteItems = []
  /** @type {{ kind: 'none' } | { kind: 'added', id: string }} */
  let lastChange = { kind: 'none' }
  let sequence = 0

  const quotes = state('quotes', z.array(quote), { read: () => quoteItems })
  const overview = state('overview', fields({
    size: fields({ total: z.int().meta({ title: '件数' }), urgent: z.int().meta({ title: '至急の件数' }) }).meta({ title: '規模' }),
    byGrade: z.record(z.string(), z.int()).meta({ title: '等級ごと' }),
    hasUrgent: z.boolean().meta({ title: '至急あり' }),
    last: change.meta({ title: '最後の変更' }),
  }), {
    read: () => ({
      size: { total: quoteItems.length, urgent: quoteItems.filter((item) => item.urgent).length },
      byGrade: Object.fromEntries(Object.keys(GRADES).map((grade) => [grade, quoteItems.filter((item) => item.grade === grade).length]).filter(([, count]) => count > 0)),
      hasUrgent: quoteItems.some((item) => item.urgent),
      last: lastChange,
    }),
  })

  const addQuote = operation('addQuote', {
    input: fields({
      amount: money.meta({ title: '金額' }),
      grade: choice('等級', GRADES),
      count: z.int().min(1, { error: '1以上にしてください' }).max(5, { error: '5以下にしてください' }).meta({ title: '個数' }).optional(),
      rate: z.number().min(0).max(1).meta({ title: '掛け率' }).optional(),
      urgent: z.boolean().meta({ title: '至急' }),
      site: z.url({ error: 'URL が必要です' }).meta({ title: '参考URL' }).optional(),
      note: z.string().meta({ title: 'メモ', ...multiline }).optional(),
      source: z.string().meta({ title: '出どころ', contentMediaType: 'text/plain' }).optional(),
    }),
    changes: [quotes, overview],
    yields: quote,
    run: ({ amount, grade, count, rate, urgent, note }) => {
      if (amount === '0.00') throw new Error('金額が0の見積もりは足せません')
      const item = {
        id: `quote-${sequence += 1}`,
        amount: /** @type {string} */ (amount),
        grade: /** @type {string} */ (grade),
        count: /** @type {number | undefined} */ (count) ?? null,
        rate: /** @type {number | undefined} */ (rate) ?? null,
        urgent: /** @type {boolean} */ (urgent),
        note: /** @type {string | undefined} */ (note) ?? null,
      }
      quoteItems.push(item)
      lastChange = { kind: 'added', id: item.id }
      return item
    },
  })
  const annotate = operation('annotate', {
    input: fields({ quote: ref(quote, '見積もり'), text: z.string().min(1, { error: '空でない文字列が必要です' }).meta({ title: '追記' }) }),
    changes: [quotes],
    yields: quote,
    run: ({ quote: found, text }) => {
      const item = /** @type {typeof quoteItems[number]} */ (found)
      if (text === '禁止') throw new Error('この追記は受け付けません')
      item.note = item.note === null ? /** @type {string} */ (text) : `${item.note}\n${text}`
      return item
    },
  })
  const discard = operation('discard', {
    // 至急でない見積もりだけ、捨てられる
    input: fields({ quote: ref(quote, '見積もり', z.object({ urgent: z.literal(false) })) }),
    changes: [quotes, overview],
    run: ({ quote: found }) => { quoteItems.splice(quoteItems.indexOf(/** @type {typeof quoteItems[number]} */ (found)), 1) },
  })
  const merge = operation('merge', {
    input: fields({ from: ref(quote, '移す元'), to: ref(quote, '移す先') }),
    changes: [quotes, overview],
    run: ({ from, to }) => {
      const [source, destination] = /** @type {typeof quoteItems} */ ([from, to])
      if (source === destination) throw new Error('同じ見積もりへは移せません')
      destination.count = (destination.count ?? 0) + (source.count ?? 0)
      quoteItems.splice(quoteItems.indexOf(source), 1)
    },
  })

  const label = operation('label', {
    input: fields({ tags: z.array(z.string()).meta({ title: '札' }) }),
    changes: [],
    yields: z.string(),
    run: ({ tags }) => /** @type {string[]} */ (tags).join('・'),
  })

  present(addQuote, { name: '見積もりを足す', purpose: '見積もりを一つ足す' })
  present(quotes, { name: '見積もり', purpose: '足した見積もりの一覧' })
  present(annotate, { name: '追記する' })
  present(discard, { name: '捨てる', purpose: '見積もりを捨てる' })
  present(merge, { name: 'まとめる' })
  present(overview, { name: '概況' })
  present(label, { name: '札を並べる' })
})

globalThis.started = start(supplement())
