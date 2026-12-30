/**
 * テスト用のページ: 押した瞬間に（通信も待ちもなく）断る操作を、Misskey のスタイルで描く。成り行きの窓が、実行の途中の姿を 1 度も描けないうちに終わる操作にも出ることを、確かめるためのもの。
 */
import { z } from 'zod'
import { app, operation, present, refuse, refusalKind, start, state } from 'msie'
import { dom } from 'msie/adapter/dom.js'
import { misskey } from '../../kit/misskey/style.js'
import { createFakeHost, fakeTooltip } from '../../host/misskey.fixture.js'
import { lendTo } from '../../kit/misskey/lent.js'
import { followTooltip } from '../../kit/misskey/tooltip.js'

// ホストの口の代わり
lendTo(document, createFakeHost({ origin: location.origin }).host)
followTooltip(fakeTooltip)

export const REFUSED = 'この操作は、いまは使えません'
/** 何行かの文言（1 行目が題） */
export const TITLED = '始められませんでした\n接続の準備に失敗しました'

const definition = app('instantRefusal', () => {
  const count = z.object({ pressed: z.number().int().meta({ title: '押した数' }) }).meta({ title: '状態' })
  const counter = state('counter', count, { read: async () => ({ pressed: 0 }) })
  const press = operation('press', {
    changes: [counter],
    run: () => { throw refuse(refusalKind.unavailable, { message: REFUSED, code: 'NOT_AVAILABLE' }) },
  })

  const pressTitled = operation('pressTitled', {
    changes: [counter],
    run: () => { throw refuse(refusalKind.unavailable, { message: TITLED, code: 'NOT_AVAILABLE' }) },
  })

  present(counter, { name: '状態' })
  present(press, { name: '押す' })
  present(pressTitled, { name: '始める' })
})()

globalThis.started = start(definition, {}, { embedded: [dom({ style: misskey })] })
