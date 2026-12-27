/**
 * Misskey プラグイン用のホスト（host/misskey.js）の仕様。ホストの口は、呼ばれたことを控えるだけの偽物（misskey.fixture.js）で、ブラウザーは使わない。
 * 宣言は、アダプターのテスト用の小さな定義（図書室。adapter/ensures.fixture.js）。お気に入りを載せた確かめは、app/favorite/plugin.test.js。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from '../core/index.js'
import { library, worldOf } from '../adapter/ensures.fixture.js'
import { install } from './misskey.js'
import { createFakeHost, disabledPluginNames, launchHosted, unusableReason } from './misskey.fixture.js'

const globals = /** @type {Record<string, unknown>} */ (globalThis)
afterEach(() => { delete globals.interactiveUi })

/** 借りる・返す（排他な操作の組）を、ノートのメニューに出す設定 */
const SETTINGS = Object.freeze({ misskeyPlugin: { noteMenu: { borrow: {}, giveBack: {} } } })
const ALPHA = Object.freeze({ id: 'alpha', username: 'alpha' })

describe('Misskey プラグイン用のホスト（偽のホストの口を渡す）', () => {
  describe('基本', () => {
    test('install は、入口を globalThis.interactiveUi へ置いて、同じものを返す。入口は、protocol と register のほかに、provided を持つ', () => {
      const entry = install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      assert.equal(globals.interactiveUi, entry)
      assert.deepEqual([entry.protocol, typeof entry.register, typeof entry.provided], [1, 'function', 'object'])
    })

    test('provided は、ホストの origin・トークン・言語を、そのまま差し出す', () => {
      const { provided } = install(createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA, token: 'placeholder', language: 'en-US' }).host)

      assert.deepEqual([provided.origin, provided.token(), provided.language()], ['http://127.0.0.1:1', 'placeholder', 'en-US'])
    })

    test('アプリが start で登録すると、設定のうち、このホストのアダプター宛ての分が届いて、ホストの口が呼ばれる。アプリに組み込んだアダプターは、使われない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      install(fake.host)
      let embeddedMounts = 0

      await start(library(worldOf()), SETTINGS, { embedded: [{ name: 'embedded', available: () => true, mount: () => { embeddedMounts += 1 } }] })

      assert.deepEqual(fake.calls, [['noteMenu']])
      assert.equal(embeddedMounts, 0)
    })
  })

  describe('通常', () => {
    test('ホストが見せているノートは、メニューが組み立てられるまでは、空。組み立てられると、指されたノートと、その答えの 1 組になり、次に組み立てられると、入れ替わる', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      const { provided } = install(fake.host)
      await start(library(worldOf()), SETTINGS)
      const [first, second] = [{ note: { id: 'b1' }, state: Promise.resolve('一つ目の答え') }, { note: { id: 'b2' }, state: Promise.resolve('二つ目の答え') }]
      const before = provided.shown()

      // 図書室の定義は、ホストの答えを使わない。項目が決まるか（拒否されるか）は、ここでは問わない
      await Promise.allSettled(fake.openNoteMenu(first.note, first.state))
      const afterFirst = provided.shown()
      await Promise.allSettled(fake.openNoteMenu(second.note, second.state))

      assert.deepEqual(before, [])
      assert.deepEqual([afterFirst.length, afterFirst[0].note, afterFirst[0].state], [1, first.note, first.state])
      assert.deepEqual([provided.shown().length, provided.shown()[0].note, provided.shown()[0].state], [1, second.note, second.state])
    })
  })

  describe('特殊', () => {
    test('このホストのアダプター宛ての設定を持たないアプリは、登録だけされて、ホストの口は、どれも呼ばれない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1' })
      install(fake.host)

      await start(library(worldOf()), { webmcp: { untrusted: ['books'] } })

      assert.deepEqual(fake.calls, [])
    })
  })

  describe('異常', () => {
    test('設定に書いた名前が、定義に無いと、登録（start）が拒否される', async () => {
      install(createFakeHost({ origin: 'http://127.0.0.1:1' }).host)

      await assert.rejects(start(library(worldOf()), { misskeyPlugin: { page: { path: '/shelf', state: 'shelf' } } }), /設定 page\.state の shelf という状態が、定義 library にありません/)
    })
  })
})

describe('起動の門（載っているプラグインの一覧を読んで、サーバーで切られていないものを起こす。偽のホストの、本物と同じ決まり）', () => {
  /**
   * 入口のモジュールの代わり。起こされたプラグインの名前を、順に控える。
   * @param {readonly { name: string, fails?: boolean, path?: string, usable?: true | string }[]} listed
   *   載せるプラグイン。usable は、「いま、有効にできるか」の答え（真なら、できる。文なら、できないわけ。'throws' なら、投げる。省くと、口を持たない）
   */
  const entryOf = (listed) => {
    /** @type {string[]} */
    const launched = []
    /** @type {[string, unknown][]} 「いま、有効にできるか」を訊かれたプラグインの名前と、渡されたもの */
    const asked = []
    /** @type {string[]} */
    const languages = []
    return {
      launched,
      languages,
      asked,
      plugins: (/** @type {string} */ language) => {
        languages.push(language)
        return listed.map(({ name, fails = false, path, usable }) => ({
          name, version: '1.2.3', title: `${name} の表示名`, description: `${name} の説明`, icon: 'ti ti-plug',
          ...(path === undefined ? {} : { path }),
          launch: async () => {
            launched.push(name)
            if (fails) throw new Error(`${name} は、起こせない`)
          },
          ...(usable === undefined ? {} : {
            usable: async (/** @type {unknown} */ given) => {
              asked.push([name, given])
              if (usable === 'throws') throw new Error(`${name} は、答えられない`)
              return usable === true ? { usable: /** @type {const} */ (true) } : { usable: /** @type {const} */ (false), reason: usable }
            },
          }),
        }))
      },
    }
  }
  const host = () => createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA, language: 'en-US' }).host

  describe('基本', () => {
    test('記録が無ければ、並びの順に、全部を起こす。並びは、ホストの表示の言語で求める。結果は、記述（起こす口を除く）と、起こせたこと', async () => {
      const entry = entryOf([{ name: 'one' }, { name: 'two' }])

      const states = await launchHosted(entry, host())

      assert.deepEqual([entry.launched, entry.languages], [['one', 'two'], ['en-US']])
      assert.deepEqual(states, [
        { name: 'one', version: '1.2.3', title: 'one の表示名', description: 'one の説明', icon: 'ti ti-plug', status: 'launched', error: null },
        { name: 'two', version: '1.2.3', title: 'two の表示名', description: 'two の説明', icon: 'ti ti-plug', status: 'launched', error: null },
      ])
    })

    test('サーバーで切られたプラグインは、起こさない（起こす口を、呼ばない）。一覧には、切られたものとして残る。ほかは、起こす', async () => {
      const entry = entryOf([{ name: 'one' }, { name: 'two' }, { name: 'three' }])

      const states = await launchHosted(entry, host(), { entrancePageStyle: 'classic', interactiveUi: { disabled: ['two', 'unknown'] } })

      assert.deepEqual(entry.launched, ['one', 'three'])
      assert.deepEqual(states.map(({ name, status }) => [name, status]), [['one', 'launched'], ['two', 'disabled'], ['three', 'launched']])
    })
  })

  describe('例外', () => {
    test('1 つの起こす口が投げても、ほかは、起こす。投げたわけは、結果に控える', async () => {
      const entry = entryOf([{ name: 'one', fails: true }, { name: 'two' }])

      const states = await launchHosted(entry, host())

      assert.deepEqual(entry.launched, ['one', 'two'])
      assert.deepEqual(states.map(({ name, status, error }) => [name, status, error]), [['one', 'failed', 'one は、起こせない'], ['two', 'launched', null]])
    })

    test('古い形の入口（並びを出さず、起こす口 1 つだけ）は、名前の無いプラグイン 1 つとして、いつも起こす（切られた名前の記録は、効かない）。一覧は、空', async () => {
      /** @type {unknown[]} */
      const given = []
      const target = host()

      const states = await launchHosted({ launch: async (received) => { given.push(received) } }, target, { interactiveUi: { disabled: ['one'] } })

      assert.deepEqual([given.length, given[0] === target, states], [1, true, []])
    })

    test('名前の形が違うもの（空・空白や / を含む）と、名前の重なった 2 つめは、載せない（起こさない）', async () => {
      const entry = entryOf([{ name: 'one' }, { name: '' }, { name: 'a b' }, { name: 'a/b' }, { name: 'one' }, { name: 'a.b-c_d' }])

      const states = await launchHosted(entry, host())

      assert.deepEqual([entry.launched, states.map(({ name }) => name)], [['one', 'a.b-c_d'], ['one', 'a.b-c_d']])
    })
  })

  describe('境界値', () => {
    test('切られた名前の記録は、名前の並びとして読めなければ、記録なし（どれも有効）として扱う', () => {
      const cases = /** @type {[unknown, string[]][]} */ ([
        [null, []], [undefined, []], [{}, []], [{ interactiveUi: null }, []], [{ interactiveUi: {} }, []], [{ interactiveUi: { disabled: 'one' } }, []], [{ interactiveUi: { disabled: ['one', 2] } }, []],
        [{ interactiveUi: 'one' }, []], [{ interactiveUi: { disabled: [] } }, []], [{ interactiveUi: { disabled: ['one', 'two'] } }, ['one', 'two']],
      ])

      for (const [clientOptions, expected] of cases) assert.deepEqual(disabledPluginNames(clientOptions), expected, JSON.stringify(clientOptions))
    })

    test('載っているプラグインが 1 つも無ければ、何も起こさず、一覧は、空', async () => {
      assert.deepEqual(await launchHosted(entryOf([]), host()), [])
    })
  })

  describe('いま、有効にできるか（usable。訊くのは、管理の画面を開いたときだけ）', () => {
    describe('基本', () => {
      test('起動のときには、訊かない（有効のプラグインにも、切られたプラグインにも）。結果は、記述（起こす口と、訊く口を除く。新しく足す経路は、入る）', async () => {
        const entry = entryOf([{ name: 'one', usable: 'いまは、有効にできない' }, { name: 'two', usable: true, path: '/two' }])

        const states = await launchHosted(entry, host(), { interactiveUi: { disabled: ['two'] } })

        assert.deepEqual([entry.asked, entry.launched], [[], ['one']])
        assert.deepEqual(states, [
          { name: 'one', version: '1.2.3', title: 'one の表示名', description: 'one の説明', icon: 'ti ti-plug', status: 'launched', error: null },
          { name: 'two', version: '1.2.3', title: 'two の表示名', description: 'two の説明', icon: 'ti ti-plug', path: '/two', status: 'disabled', error: null },
        ])
      })

      test('管理の画面を開いたときに訊くと、できないと答えたプラグインは、わけの文。できると答えたプラグインは、わけが無い。訊く口には、ホストの口が渡る', async () => {
        const entry = entryOf([{ name: 'one', usable: 'いまは、有効にできない' }, { name: 'two', usable: true }])
        const target = host()

        const reasons = [await unusableReason(entry, target, 'one'), await unusableReason(entry, target, 'two')]

        assert.deepEqual(reasons, ['いまは、有効にできない', null])
        assert.deepEqual([entry.asked.map(([name]) => name), entry.asked.every(([, given]) => given === target), entry.launched], [['one', 'two'], true, []])
      })
    })

    describe('例外', () => {
      test('訊く口を持たないプラグイン・訊いたら投げたプラグイン・載っていない名前は、わけが無い（有効にできるものとして扱う）', async () => {
        const entry = entryOf([{ name: 'one' }, { name: 'two', usable: 'throws' }])
        const target = host()

        const reasons = [await unusableReason(entry, target, 'one'), await unusableReason(entry, target, 'two'), await unusableReason(entry, target, 'unknown')]

        assert.deepEqual([reasons, entry.asked.map(([name]) => name)], [[null, null, null], ['two']])
      })
    })
  })
})
