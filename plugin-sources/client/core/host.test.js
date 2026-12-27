import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHost, start } from './host.js'

const definition = Object.freeze({ protocol: 1, name: 'fixture', connect: () => { throw new Error('このテストでは接続しない') } })

/** mount の呼び出しを記録する偽アダプター */
const fakeAdapter = (name, { available = true, mount = () => {} } = {}) => {
  const mounted = []
  return {
    name,
    mounted,
    available: () => available,
    mount: (mountedDefinition, settings) => {
      mounted.push([mountedDefinition, settings])
      return mount()
    },
  }
}

describe('createHost（アダプターを持つ入口を作る）', () => {
  test('入口は { protocol: 1, register } の形をしている', () => {
    const host = createHost([])

    assert.equal(host.protocol, 1)
    assert.equal(typeof host.register, 'function')
  })

  test('register は、available が真のアダプターだけに mount する', async () => {
    const usable = fakeAdapter('usable')
    const unusable = fakeAdapter('unusable', { available: false })

    await createHost([unusable, usable]).register(definition, { usable: { a: 1 }, unusable: { b: 2 } })

    assert.deepEqual(usable.mounted, [[definition, { a: 1 }]])
    assert.deepEqual(unusable.mounted, [])
  })

  test('register は、使えるアダプターすべてに定義を mount する', async () => {
    const first = fakeAdapter('first')
    const second = fakeAdapter('second')

    await createHost([first, second]).register(definition, {})

    assert.deepEqual(first.mounted, [[definition, {}]])
    assert.deepEqual(second.mounted, [[definition, {}]])
  })

  test('register は、settings のうち各アダプターの名前の分だけを、そのアダプターへ渡す', async () => {
    const first = fakeAdapter('first')
    const second = fakeAdapter('second')
    const settings = { first: { consequential: ['outbox'] }, second: { port: 0 }, unknown: { ignored: true } }

    await createHost([first, second]).register(definition, settings)

    assert.deepEqual(first.mounted, [[definition, { consequential: ['outbox'] }]])
    assert.deepEqual(second.mounted, [[definition, { port: 0 }]])
  })

  test('自分宛ての設定が無いアダプターと、settings を省いた登録には、空の設定を渡す', async () => {
    const first = fakeAdapter('first')
    const host = createHost([first])

    await host.register(definition, { other: { x: 1 } })
    await host.register(definition)

    assert.deepEqual(first.mounted, [[definition, {}], [definition, {}]])
  })

  test('register は、非同期の mount が終わるまで待つ', async () => {
    let finished = false
    const slow = fakeAdapter('slow', {
      mount: async () => {
        await new Promise((resolve) => { setImmediate(resolve) })
        finished = true
      },
    })

    await createHost([slow]).register(definition, {})

    assert.equal(finished, true)
  })

  test('一つのアダプターの mount が失敗しても、ほかのアダプターには mount し、register は失敗を伝える', async () => {
    const broken = fakeAdapter('broken', { mount: () => { throw new Error('描けない') } })
    const healthy = fakeAdapter('healthy')

    await assert.rejects(createHost([broken, healthy]).register(definition, {}), /描けない/)

    assert.equal(healthy.mounted.length, 1)
  })

  test('protocol が合わない定義の register は例外になり、どのアダプターにも mount しない', () => {
    const first = fakeAdapter('first')

    assert.throws(() => createHost([first]).register({ ...definition, protocol: 2 }, {}), /protocol/)
    assert.deepEqual(first.mounted, [])
  })
})

describe('start（アプリ側の起動）', () => {
  // テストが入口を置き換えるので、もとの状態を控えて必ず戻す
  const hadEntry = Object.hasOwn(globalThis, 'interactiveUi')
  const originalEntry = globalThis.interactiveUi
  beforeEach(() => { delete globalThis.interactiveUi })
  afterEach(() => {
    if (hadEntry) globalThis.interactiveUi = originalEntry
    else delete globalThis.interactiveUi
  })

  describe('入口 globalThis.interactiveUi があるとき', () => {
    test('定義と設定を入口へ register し、組み込みのアダプターには mount しない', async () => {
      const registered = []
      globalThis.interactiveUi = { protocol: 1, register: (...args) => { registered.push(args) } }
      const embedded = fakeAdapter('embedded')
      const settings = { webmcp: { consequential: ['outbox'] } }

      await start(definition, settings, { embedded: [embedded] })

      assert.deepEqual(registered, [[definition, settings]])
      assert.deepEqual(embedded.mounted, [])
    })

    test('createHost で作った入口なら、ホストのアダプターへ自分宛ての設定だけが届く', async () => {
      const hosted = fakeAdapter('hosted')
      globalThis.interactiveUi = createHost([hosted])

      await start(definition, { hosted: { a: 1 }, other: { b: 2 } }, { embedded: [] })

      assert.deepEqual(hosted.mounted, [[definition, { a: 1 }]])
    })

    test('embedded を省いても登録できる', async () => {
      const hosted = fakeAdapter('hosted')
      globalThis.interactiveUi = createHost([hosted])

      await start(definition, {})

      assert.equal(hosted.mounted.length, 1)
    })

    test('入口の protocol が合わなければ例外になり、組み込みのアダプターへも mount しない', () => {
      const registered = []
      globalThis.interactiveUi = { protocol: 2, register: (...args) => { registered.push(args) } }
      const embedded = fakeAdapter('embedded')

      assert.throws(() => start(definition, {}, { embedded: [embedded] }), /protocol/)
      assert.deepEqual(registered, [])
      assert.deepEqual(embedded.mounted, [])
    })
  })

  describe('入口が無いとき', () => {
    test('組み込みのアダプターのうち available が真のものだけに、自分宛ての設定で mount する', async () => {
      const usable = fakeAdapter('usable')
      const unusable = fakeAdapter('unusable', { available: false })

      await start(definition, { usable: { a: 1 }, unusable: { b: 2 } }, { embedded: [unusable, usable] })

      assert.deepEqual(usable.mounted, [[definition, { a: 1 }]])
      assert.deepEqual(unusable.mounted, [])
    })

    test('available なアダプターが一つも無ければ例外になる', () => {
      const unusable = fakeAdapter('unusable', { available: false })

      assert.throws(() => start(definition, {}, { embedded: [unusable] }), /入口/)
      assert.deepEqual(unusable.mounted, [])
    })

    test('組み込みのアダプターを渡さなければ例外になる', () => {
      assert.throws(() => start(definition, {}), /入口/)
      assert.throws(() => start(definition, {}, { embedded: [] }), /入口/)
    })
  })
})
