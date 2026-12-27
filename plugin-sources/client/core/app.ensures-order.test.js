/**
 * 済むと成り立つこと（operation の ensures）と、実行の順の仕様。
 * 同じものの、同じ形について、実行が重なったとき、覚えに書くのは、いちばん新しく始まった実行の ensures だけ。
 * 先に始まった実行は、済んでも、書かない（古くなった印だけが残り、読み手が、読み直す）。どちらが先に済んでも、同じ。
 * 題: やめる（遅い）→ すぐ、聞き直す。先に始めた「やめる」が、あとから済んでも、「聞いていない」を、書き戻さない
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/** 待っている Promise と、then の続きを、進める */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0) })

/**
 * 灯り。点ける・消すは、外（world.on）を、すぐ変えて、門（world.gates）が開くまで、済まない。
 * @param {{ on: Set<string>, gates: (() => void)[], reads: number }} world
 */
const lampsOf = (world) => app('lamps', () => {
  const lamp = entity('lamp', fields({ id: id('灯りID') }))
  const lit = entity(lamp, fields({ id: id('灯りID'), on: z.boolean().meta({ title: '点いている' }) }))
  const lamps = state('lamps', z.array(lamp), { read: () => [{ id: 'l1' }] })
  const litState = state('lit', lit, {
    input: fields({ lamp: ref(lamp, '灯り') }),
    read: async ({ lamp: pointed }) => {
      world.reads += 1
      return { id: pointed.id, on: world.on.has(pointed.id) }
    },
  })
  /** @param {boolean} on */
  const pointing = (on) => fields({ lamp: ref(lit, '灯り', z.object({ on: z.literal(on) })) })
  const gate = () => /** @type {Promise<void>} */ (new Promise((resolve) => { world.gates.push(resolve) }))
  const turnOn = operation('turnOn', {
    input: pointing(false),
    changes: [litState],
    ensures: { lamp: z.object({ on: z.literal(true) }) },
    run: async (input) => {
      world.on.add(/** @type {{ id: string }} */ (input.lamp).id)
      await gate()
    },
  })
  const turnOff = operation('turnOff', {
    input: pointing(true),
    changes: [litState],
    ensures: { lamp: z.object({ on: z.literal(false) }) },
    run: async (input) => {
      world.on.delete(/** @type {{ id: string }} */ (input.lamp).id)
      await gate()
    },
  })
  present(lamps, { name: '灯り' })
  present(litState, { name: '点いているか' })
  present(turnOn, { name: '点ける' })
  present(turnOff, { name: '消す' })
})(undefined)

/** @param {import('./app.js').Session} session @param {string} name @returns {Promise<void>} 最後の結果まで読む */
const drain = async (session, name) => {
  for await (const element of session.invoke(name, { lamp: 'l1' })) assert.ok(!('error' in element), JSON.stringify(element))
}

describe('ensures と、重なった実行の順', () => {
  for (const first of /** @type {const} */ (['先に始めた実行が、先に済む', '先に始めた実行が、あとに済む'])) {
    test(`消す → すぐ、点ける（${first}）: 先に始めた「消す」は、済んでも、「点いていない」を書かない。覚えは、古くなった印が付くだけで、読み直せば、いまの様子`, async () => {
      const world = { on: new Set(['l1']), gates: /** @type {(() => void)[]} */ ([]), reads: 0 }
      const session = lampsOf(world).connect(alpha)
      session.subscribe(() => {})
      await session.load('lit', { lamp: 'l1' })
      const off = drain(session, 'turnOff')
      await settle()
      // 外は、もう消えている。読み直して、点ける（押し直す）
      await session.load('lit', { lamp: 'l1' })
      const on = drain(session, 'turnOn')
      await settle()
      const [offGate, onGate] = world.gates
      const order = first === '先に始めた実行が、先に済む' ? [[offGate, off], [onGate, on]] : [[onGate, on], [offGate, off]]
      /** @type {unknown[]} */
      const seen = []
      for (const [open, done] of /** @type {[() => void, Promise<void>][]} */ (order)) {
        open()
        await done
        await settle()
        const loaded = session.loaded('lit', { lamp: 'l1' })
        seen.push(loaded.stale ? 'stale' : loaded.value)
      }
      // 「消す」が済んだ時: 書かない（古い）。「点ける」が済んだ時: 点いている、と覚える
      const lit = { id: 'l1', on: true }
      assert.deepEqual(seen, first === '先に始めた実行が、先に済む' ? ['stale', lit] : [lit, 'stale'])
      await session.load('lit', { lamp: 'l1' })
      assert.deepEqual([session.loaded('lit', { lamp: 'l1' }).value, session.can('turnOff', { lamp: 'l1' })], [lit, true])
    })
  }

  test('重ならない実行は、前と同じ: 済んだら、ensures の値を、読んだのと同じに覚える（読み直さない）', async () => {
    const world = { on: new Set(['l1']), gates: /** @type {(() => void)[]} */ ([]), reads: 0 }
    const session = lampsOf(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('lit', { lamp: 'l1' })
    const off = drain(session, 'turnOff')
    await settle()
    world.gates[0]()
    await off
    const on = drain(session, 'turnOn')
    await settle()
    world.gates[1]()
    await on
    assert.deepEqual([session.loaded('lit', { lamp: 'l1' }).value, session.loaded('lit', { lamp: 'l1' }).stale, world.reads], [{ id: 'l1', on: true }, false, 1])
  })
})
