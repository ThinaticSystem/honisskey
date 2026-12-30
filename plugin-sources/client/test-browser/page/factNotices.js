/**
 * テスト用のページ: 事実だけの状態（値の形が、真偽の項目だけの組）を持つ、小さな定義。題材は、プリンター。通信しない。
 * 消耗品（supplies）は、真偽の項目 2 つだけの組（用紙が無い = 調子が警告、トナーが少ない）。様子（condition）は、真偽の項目 1 つと、数 1 つの組（事実だけでは、ない）。
 * 消耗品は、外から読む状態。pageOptions.supplies で、その値を渡す。pageOptions.pending が真なら、消耗品の読みは、終わらない（まだ読めていない）。
 * pageOptions.maintenance（真偽）を渡すと、3 つめの状態（保守の記録）を足す。読めるのは、保守の係だけ（読める条件が、呼び出し元と、係かどうかに依る）。偽なら、いまの呼び出し元には、許されていない。
 *   pageOptions.maintenanceTip が真なら、その状態に、補助の説明を付ける
 * Misskey のスタイルで描く（状態が 2 つ在るので、節に分ける部品が当たる）
 */
import { z } from 'zod'
import { app, caller, derived, present, state, tone } from 'msie'
import { dom } from 'msie/adapter/dom.js'
import { createFakeHost, fakeTooltip } from '../../host/misskey.fixture.js'
import { lendTo } from '../../kit/misskey/lent.js'
import { misskey } from '../../kit/misskey/style.js'
import { followTooltip } from '../../kit/misskey/tooltip.js'

const { supplies = { paperOut: false, tonerLow: false }, pending = false, maintenance, maintenanceTip = false } = globalThis.pageOptions

const printer = app('printer', () => {
  present(state('supplies', z.object({
    paperOut: z.boolean().meta({ title: '用紙がありません', ...tone.warning }),
    tonerLow: z.boolean().meta({ title: 'トナーが少なくなっています' }),
  }).meta({ title: '消耗品' }), {
    read: async () => {
      if (pending) await new Promise(() => {})
      return supplies
    },
  }), { name: '消耗品' })

  present(state('condition', z.object({
    online: z.boolean().meta({ title: 'つながっています' }),
    queued: z.int().meta({ title: '待っている印刷' }),
  }).meta({ title: '様子' }), { read: () => ({ online: true, queued: 2 }) }), { name: '様子' })

  if (maintenance === undefined) return

  // だれにも present しない。保守の係かどうか（読める条件の、依存先）
  const staff = state('staff', z.boolean(), { read: () => maintenance === true })
  present(state('maintenance', z.object({ cleaned: z.int().meta({ title: '掃除した回数' }) }).meta({ title: '保守の記録' }), {
    when: derived([caller, staff], ([, serving]) => serving === true),
    read: () => ({ cleaned: 3 }),
  }), { name: '保守の記録', ...(maintenanceTip ? { purpose: '保守の記録は、係だけが見られます' } : {}) })
})

// ホストの口の代わり
lendTo(document, createFakeHost({ origin: location.origin }).host)
followTooltip(fakeTooltip)
globalThis.started = dom({ style: misskey }).mount(printer(undefined))
