/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * テスト用のページの定義: プリンターの用紙トレイ。いつも折りたたむ選択肢（語彙の folded）と、開いた時の操作（onOpen）を持つ。通信しない。
 * 開くまで、トレイは「自動」だけ。開くと、一覧を取り直す。globalThis.pageOptions の trays（{ id, label } の並び）と、denied（初めの取り直しを 1 回だけ断る）を読む。
 * kit/misskey/choice.test.js が開く
 */
import { z } from 'zod'
import { app, derived, operation, present, refuse, refusalKind, state } from 'msie'
import { dom } from 'msie/adapter/dom.js'
import { choice, entity, fields, id, ref } from 'msie/schema/zod.js'
import { createFakeHost, fakeTooltip } from '../../host/misskey.fixture.js'
import { lendTo } from '../../kit/misskey/lent.js'
import { misskey as misskeyStyle } from '../../kit/misskey/style.js'
import { followTooltip } from '../../kit/misskey/tooltip.js'
import { misskey } from '../../kit/misskey/vocabulary.js'

const AUTO = '@auto'
const { trays: paperTrays = [], denied = false } = globalThis.pageOptions

// ホストの口の代わり
lendTo(document, createFakeHost({ origin: location.origin }).host)
followTooltip(fakeTooltip)

const printerThing = entity('printer', fields({ id: id('プリンターID') }))

const printer = app('printer', () => {
  /** @type {{ id: string, label: string }[]} 開くまで、空 */
  let listed = []
  let selected = AUTO
  let refusals = denied ? 1 : 0
  const trays = state('trays', z.object({ list: z.array(z.object({ id: z.string(), label: z.string() })), selected: z.string() }), {
    read: () => ({ list: listed, selected }),
  })
  const device = state('device', printerThing, { read: () => ({ id: 'p1' }) })
  const target = () => ref(printerThing, 'プリンター')

  const openTrays = operation('openTrays', {
    input: fields({ printer: target() }),
    changes: [trays],
    run: () => {
      if (refusals > 0) {
        refusals -= 1
        throw refuse(refusalKind.unavailable, { message: '用紙トレイを読めません' })
      }
      listed = paperTrays
    },
  })

  const selectTray = operation('selectTray', {
    input: derived([trays], ([current]) => {
      const { list, selected: chosen } = /** @type {{ list: { id: string, label: string }[], selected: string }} */ (current)
      const labels = { [AUTO]: '自動', ...Object.fromEntries(list.map((tray) => [tray.id, tray.label])) }
      return fields({ printer: target(), tray: choice('用紙トレイ', labels).meta({ ...misskey.folded(true), ...misskey.onOpen('openTrays') }).default(chosen) })
    }),
    changes: [trays],
    run: (input) => { selected = /** @type {string} */ (input.tray) },
  })

  present(device, { name: 'プリンター' })
  present(openTrays, { name: '用紙トレイを読み直す' })
  present(selectTray, { name: '用紙トレイ' })
})

globalThis.started = (async () => {
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  await dom({ identify: () => 'me', style: misskeyStyle }).mount(printer(undefined))
})()
