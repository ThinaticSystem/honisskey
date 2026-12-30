/**
 * テスト用のページ: 利用者ごとの設定の面の部品（kit/misskey/settings.js）を、モゴモゴでない宣言（印刷機の設定）で描く。
 * 偽のホスト（host/misskey.fixture.js）に、Misskey のプラグインとして載せ、ホストの置き場の口へ足された面を、main に置く。通信しない。
 * 宣言の中身: 両面印刷（入・切と、枚数の上限）、終わりの音（入・切だけ。説明つき。音が出ない端末の知らせ）、遠くのトレイ（この端末には無い = 値が null）、月の上限（数だけ）。
 * 外の世界は `globalThis.testControl`: world() で値と呼んだ操作、change(変化) で、ほかの端末が書き換えたことにする。leave() で、ホストが面を外す。
 * `hold()` は両面印刷の切り替えを止め、`release()` は放す。`failNext()` は、次の 1 回を失敗させる。`takeOut()` はホストが面を外して取っておき、`putBack()` は戻す。`discard()` は外して捨てる
 */
import { z } from 'zod'
import { app, current, operation, present, state, tone, unitText, valueText } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { install } from '../../host/misskey.js'
import { createFakeHost } from '../../host/misskey.fixture.js'

const world = { duplex: true, pages: 3, sound: false, monthly: 100, calls: /** @type {string[]} */ ([]) }
/** @type {Set<() => void>} */
const watchers = new Set()
let throwing = false
/** @type {Promise<void>} */
let gate = Promise.resolve()
let open = () => {}
/** @type {HTMLElement | null} 置く先の要素 */
let kept = null
const changed = () => { for (const watcher of [...watchers]) watcher() }

const watch = (/** @type {() => unknown} */ read) => (/** @type {unknown} */ _input, /** @type {(update: { value: any }) => void} */ tell) => {
  const watcher = () => tell({ value: read() })
  watchers.add(watcher)
  return () => { watchers.delete(watcher) }
}

const printer = app('printer', () => {
  const duplex = entity('duplex', fields({
    id: id('設定ID'),
    enabled: z.boolean().meta({ title: '両面' }),
    pages: z.int().meta({ title: '枚数の上限', ...valueText('{n}枚まで'), ...unitText('枚') }),
  }).meta({ title: '両面印刷' }))

  const sound = entity('sound', fields({
    id: id('設定ID'),
    enabled: z.boolean().meta({ title: '鳴らす' }),
    muted: z.boolean().meta({ title: 'この端末は、音が出ません', ...tone.warning }),
  }).meta({ title: '終わりの音' }))

  const tray = entity('tray', fields({ id: id('設定ID'), enabled: z.boolean().meta({ title: '使う' }) }).meta({ title: '遠くのトレイ' }))
  const quota = entity('quota', fields({ id: id('設定ID'), limit: z.int().meta({ title: '月の枚数', ...valueText('月 {n}枚') }) }).meta({ title: '月の上限' }))

  const duplexNow = () => ({ id: 'duplex', enabled: world.duplex, pages: world.pages })
  const soundNow = () => ({ id: 'sound', enabled: world.sound, muted: true })
  const quotaNow = () => ({ id: 'quota', limit: world.monthly })
  const duplexState = state('duplex', duplex, { read: duplexNow, watch: watch(duplexNow) })
  const soundState = state('sound', sound, { read: soundNow, watch: watch(soundNow) })
  const trayState = state('tray', tray.nullable(), { read: () => null })
  const quotaState = state('quota', quota, { read: quotaNow, watch: watch(quotaNow) })

  const done = (/** @type {string} */ call) => {
    world.calls.push(call)
    changed()
  }

  const setDuplex = operation('setDuplex', {
    input: fields({ setting: ref(duplex, '両面印刷'), enabled: z.boolean().meta({ title: '両面にする', ...current('enabled') }) }),
    changes: [duplexState],
    run: async (input) => {
      await gate
      if (throwing) {
        throwing = false
        throw new Error('保存できませんでした')
      }

      world.duplex = /** @type {boolean} */ (input.enabled)
      done(`setDuplex ${world.duplex}`)
    },
  })

  const error = '1 から 20 までの整数にしてください'
  const setPages = operation('setPages', {
    input: fields({
      setting: ref(duplex, '両面印刷', z.object({ enabled: z.literal(true) })),
      pages: z.int({ error }).min(1, { error }).max(20, { error }).meta({ title: '枚数の上限', ...current('pages'), ...unitText('枚') }),
    }),
    changes: [duplexState],
    run: (input) => {
      world.pages = /** @type {number} */ (input.pages)
      done(`setPages ${world.pages}`)
    },
  })

  const setSound = operation('setSound', {
    input: fields({ setting: ref(sound, '終わりの音'), enabled: z.boolean().meta({ title: '鳴らす', description: '印刷が終わったら、鳴らします', ...current('enabled') }) }),
    changes: [soundState],
    run: (input) => {
      world.sound = /** @type {boolean} */ (input.enabled)
      done(`setSound ${world.sound}`)
    },
  })

  const setTray = operation('setTray', {
    input: fields({ setting: ref(tray, '遠くのトレイ'), enabled: z.boolean().meta({ title: '使う', ...current('enabled') }) }),
    changes: [trayState],
    run: () => {},
  })

  const setMonthly = operation('setMonthly', {
    input: fields({ setting: ref(quota, '月の上限'), limit: z.int().min(0).meta({ title: '月の枚数', ...current('limit') }) }),
    changes: [quotaState],
    run: (input) => {
      world.monthly = /** @type {number} */ (input.limit)
      done(`setMonthly ${world.monthly}`)
    },
  })

  present(duplexState, { name: '両面印刷' })
  present(setDuplex, { name: '両面を切り替える' })
  present(setPages, { name: '枚数の上限を変える' })
  present(soundState, { name: '終わりの音' })
  present(setSound, { name: '終わりの音を切り替える' })
  present(trayState, { name: '遠くのトレイ' })
  present(setTray, { name: '遠くのトレイを切り替える' })
  present(quotaState, { name: '月の上限' })
  present(setMonthly, { name: '月の上限を変える' })
})

const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'me' }, plugin: 'printer' })
/** @type {(() => void) | null} */
let leave = null
globalThis.testControl = {
  world: () => ({ ...world, calls: [...world.calls] }),

  change: (/** @type {Partial<typeof world>} */ next) => {
    Object.assign(world, next)
    changed()
  },

  leave: () => { leave?.() },
  hold: () => { gate = new Promise((resolve) => { open = resolve }) },
  release: () => { open() },
  failNext: () => { throwing = true },
  takeOut: () => { document.querySelector('main')?.remove() },

  putBack: () => {
    if (kept !== null) document.body.append(kept)
  },

  discard: () => {
    leave?.()
    kept?.remove()
  },
}
globalThis.started = (async () => {
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  document.documentElement.lang = 'ja-JP'
  await install(fake.host).register(printer(undefined), { misskeyPlugin: { settings: ['duplex', 'sound', 'tray', 'quota'] } })
  const main = document.body.appendChild(document.createElement('main'))
  kept = main
  // ホストの設定の検索で、項目が選ばれて開いたことにする（pageOptions.marked）。項目の並びは、テストが読む
  globalThis.testItems = fake.settingsSurfaces[0].settings.items
  leave = fake.settingsSurfaces[0].settings.mount(main, globalThis.pageOptions?.marked ?? null)
})()
