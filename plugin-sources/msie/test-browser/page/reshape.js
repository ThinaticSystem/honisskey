/**
 * テスト用のページ: 状態によって入力のスキーマが変わるアプリ。描き直しで、入力途中の値とフォーカスがどうなるかを確かめるために使う。
 * 形は3通り。short を基準に、long は項目が前に増え、選択肢が増え、unit の入力部品の種類が変わる。swapped は title と kind の順が入れ替わる。
 * 形を変える操作（setLayout）と、スキーマを変えない変更（tick）は、agent にだけ見せる。テストは testControl.invoke で、画面の外から実行する。
 */
import { z } from 'zod'
import { actor, app, derived, operation, present, state } from '../../core/index.js'
import { choice, fields } from '../../schema/zod.js'
import { start } from './observe.js'

const LAYOUTS = { short: '短い', long: '長い', swapped: '入れ替え' }

const reshape = app('reshape', () => {
  let current = 'short'
  let ticks = 0
  const layout = state('layout', choice('形', LAYOUTS), { read: () => current })
  const tickCount = state('tickCount', z.int().meta({ title: '回数' }), { read: () => ticks })

  const title = z.string().meta({ title: '題名' })
  const kinds = { b: '乙', c: '丙' }
  const input = derived([layout], ([now]) => {
    if (now === 'long') {
      return fields({
        extra: z.string().meta({ title: '追加' }).optional(),
        title: z.string().meta({ title: '題名（長い形）' }),
        kind: choice('種類', { a: '甲', ...kinds }),
        unit: choice('単位', { piece: '個', box: '箱' }),
      })
    }
    const unit = z.string().meta({ title: '単位' })
    return now === 'swapped' ? fields({ kind: choice('種類', kinds), title, unit }) : fields({ title, kind: choice('種類', kinds), unit })
  })

  const send = operation('send', { input, changes: [], yields: z.string(), run: (values) => JSON.stringify(values) })
  const setLayout = operation('setLayout', {
    input: fields({ layout: choice('形', LAYOUTS) }),
    changes: [layout],
    run: ({ layout: chosen }) => { current = /** @type {string} */ (chosen) },
  })
  const tick = operation('tick', { changes: [tickCount], run: () => { ticks += 1 } })

  present(send, { name: '送る' })
  present(layout, { name: 'いまの形' })
  present(tickCount, { name: '変更の回数' })
  present(setLayout, { to: [actor.agent], name: '形を変える' })
  present(tick, { to: [actor.agent], name: '数える' })
})

globalThis.started = start(reshape())
