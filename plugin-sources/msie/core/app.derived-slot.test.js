/**
 * スキーマの位置（state のスキーマ、操作の input、外から読む状態の input、操作の yields）に書いた derived を、コアが覚えることの仕様。
 * 依存先の値が変わらないあいだ、作者の関数は、位置ごとに 1 度だけ走る（JSON Schema への変換も、1 度だけ）。変われば、次に読むときに、計算し直す。
 * 鍵は、依存先の状態の値（読むたびに read を呼んで、比べる）。操作を通さずに変わった値（ホストの言語、など）も、見落とさない。値が object の依存先は、覚えない。
 * 計算の中の登録（ものの呼び名、check、ものの名前の表）は、覚えから返すときに、やり直す。あとから計算した別の位置の登録が、表に残らない。
 * 計算の例外は、覚えない。置いた場所ごとの検査は、覚えから返すときにも走る（app.shown.test.js の「derived の入力の中の条件」が確かめる）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as v from 'valibot'
import { z } from 'zod'
import { app, derived, operation, present, state } from './index.js'
import * as zod from '../schema/zod.js'
import * as valibot from '../schema/valibot.js'
import { desk, MEMOS, worldOf } from './derived-slot.fixture.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }
const [m1] = MEMOS

/** 言語に依る位置（作者の関数の回数を数える名前） */
const LOCALIZED = ['memos', 'drawer', 'trim', 'stamp', 'seal', 'quote']

/** @param {import('./derived-slot.fixture.js').World} world @returns {Record<string, number>} 言語に依る位置ごとの、作者の関数が走った回数 */
const countsOf = (world) => Object.fromEntries(LOCALIZED.map((position) => [position, world.counts[position] ?? 0]))
/** @param {number} times */
const each = (times) => Object.fromEntries(LOCALIZED.map((position) => [position, times]))

/** @param {import('./app.js').Session} session @param {string} name */
const viewOf = (session, name) => {
  const view = session.describe().find((found) => found.name === name)
  assert.ok(view !== undefined, `${name} が見えていない`)
  return view
}
/** @param {import('./app.js').Session} session @param {string} name @returns {import('./standard.js').JsonSchema} */
const schemaOf = (session, name) => {
  const view = viewOf(session, name)
  assert.ok(view.type === 'state')
  return view.schema
}
/** @param {import('./app.js').Session} session @param {string} name */
const operationOf = (session, name) => {
  const view = viewOf(session, name)
  assert.ok(view.type === 'operation')
  return view
}
/** @param {import('./app.js').Session} session @param {string} name @param {unknown} input */
const invoke = async (session, name, input) => {
  /** @type {import('./app.js').Element | undefined} */
  let last
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== undefined)
  return last
}

describe('スキーマの位置の derived の覚え', () => {
  describe('基本: 依存先が変わらないあいだ、作者の関数は、位置ごとに 1 度だけ走る', () => {
    test('表現（describe）を、何度作っても、1 度だけ', () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)

      session.describe()
      session.describe()
      session.describe()

      assert.deepEqual(countsOf(world), each(1))
    })

    test('状態を読む・実行できるかを聞く・断りを聞く・指せるものを聞く・呼び名を聞く、を繰り返しても、1 度だけ', () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)

      for (let round = 0; round < 3; round += 1) {
        session.read('memos')
        session.read('drawer')
        for (const operation of ['trim', 'stamp', 'seal', 'quote']) {
          session.can(operation, { memo: 'm1' })
          session.refusal(operation, { memo: 'm2' })
          session.candidates(operation, 'memo')
        }
        session.nameOf('deskMemo', m1)
      }

      assert.deepEqual(countsOf(world), each(1))
    })

    test('操作を、何度実行しても、1 度だけ（実行も、覚えを使う）', async () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)

      assert.deepEqual(await invoke(session, 'stamp', { memo: 'm1' }), { last: true, value: null })
      assert.deepEqual(await invoke(session, 'stamp', { memo: 'm1' }), { last: true, value: null })
      assert.equal((await invoke(session, 'stamp', { memo: 'm2' })).error?.code, 'unavailable')

      assert.equal(world.counts.stamp, 1)
      assert.equal(world.counts.memos, 1)
    })

    test('同じ定義の、別のセッションは、同じ覚えを使う（同期に読む状態は、定義に 1 つで、セッションごとの値を持たない）', () => {
      const world = worldOf()
      const definition = desk(world)

      definition.connect(alpha).describe()
      definition.connect({ kind: 'agent', client: null, identity: 'beta' }).describe()

      assert.deepEqual(countsOf(world), each(1))
    })

    test('返す JSON Schema は、読むたびに、同じもので、内側まで凍っている（呼び出す側は、書き換えられない）', () => {
      const session = desk(worldOf()).connect(alpha)
      const first = schemaOf(session, 'memos')
      const items = /** @type {{ properties: { body: { title: string } } }} */ (first.items)

      assert.throws(() => { first.title = '書き換えた' }, TypeError)
      assert.throws(() => { items.properties.body.title = '書き換えた' }, TypeError)
      assert.equal(schemaOf(session, 'memos'), first)
      assert.equal(items.properties.body.title, '本文')
    })
  })

  describe('通常: 依存先が変われば、次に読むときに、計算し直す', () => {
    test('依存先を変えると宣言した操作のあと、どの位置も、もう 1 度だけ計算して、新しい言語の形を返す', async () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)
      session.describe()

      await invoke(session, 'speak', { language: 'en' })
      session.describe()
      session.describe()

      assert.deepEqual(countsOf(world), each(2))
      assert.equal(/** @type {{ title: string }} */ (schemaOf(session, 'memos').items).title, 'Memo')
    })

    test('操作を通さずに、依存先の read が返す値が変わっても、計算し直す（鍵は、依存先の値。ホストの言語は、操作を通らずに変わる）', () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)
      session.describe()

      world.language = 'en'

      assert.equal(/** @type {{ title: string }} */ (schemaOf(session, 'memos').items).title, 'Memo')
      assert.equal(operationOf(session, 'trim').refs.memo.checks?.[0], 'Short (up to 8 letters)')
      assert.deepEqual(countsOf(world), each(2))
    })

    test('操作の実行は、依存先が、操作を通さずに変わっていても、その時の形で確かめる（覚えは、依存先の値を、読むたびに比べるので、実行のときに、作り直す決まりは、要らない）', async () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)
      assert.equal((await invoke(session, 'trim', { memo: 'm1' })).error?.code, 'unavailable')

      world.language = 'en'

      assert.deepEqual(await invoke(session, 'trim', { memo: 'm1' }), { last: true, value: null })
      assert.equal(world.counts.trim, 2)
    })

    test('同じ app の、別の定義（別の値を読む）は、覚えを取り違えない', () => {
      const japanese = worldOf('ja')
      const english = worldOf('en')
      const first = desk(japanese).connect(alpha)
      const second = desk(english).connect(alpha)

      const titles = [first, second, first, second].map((session) => /** @type {{ title: string }} */ (schemaOf(session, 'memos').items).title)

      assert.deepEqual(titles, ['メモ', 'Memo', 'メモ', 'Memo'])
      assert.equal(first.nameOf('deskMemo', m1), 'メモ「あいうえおか」')
      assert.equal(second.nameOf('deskMemo', m1), 'Memo「あいうえおか」')
      assert.deepEqual([countsOf(japanese), countsOf(english)], [each(1), each(1)])
    })
  })

  describe('言語を a → b → a と切り替えたあと、どれも、a のもの', () => {
    /** 切り替えのたびに、すべての位置を読む（表現を作る） */
    const backAndForth = () => {
      const world = worldOf('ja')
      const session = desk(world).connect(alpha)
      session.describe()
      world.language = 'en'
      session.describe()
      world.language = 'ja'
      return { world, session }
    }

    test('形の表示名（title）、ものの種類の表示名、ものの呼び名', () => {
      const { session } = backAndForth()

      const item = /** @type {{ title: string, properties: { body: { title: string } } }} */ (schemaOf(session, 'memos').items)
      assert.equal(item.title, 'メモ')
      assert.equal(item.properties.body.title, '本文')
      assert.equal(operationOf(session, 'stamp').refs.memo.label, 'メモ')
      assert.equal(session.nameOf('deskMemo', m1), 'メモ「あいうえおか」')
    })

    test('説明文が言語ごとに違う check は、a の説明文と、a の関数', () => {
      const { session } = backAndForth()

      assert.deepEqual(operationOf(session, 'trim').refs.memo.checks, ['短い（4 文字まで）'])
      // m1 は 6 文字。ja は 4 文字まで、en は 8 文字まで
      assert.equal(session.can('trim', { memo: 'm1' }), false)
      assert.equal(session.refusal('trim', { memo: 'm1' })?.message, '指したものは、条件「短い（4 文字まで）」に合いません')
    })

    test('同じ説明文の check は、a の関数', async () => {
      const { session } = backAndForth()

      // 印を押せるのは、ja は「あ」で始まるメモ（m1）、en は「h」で始まるメモ（m2）
      assert.deepEqual(session.candidates('stamp', 'memo'), ['m1'])
      assert.deepEqual(await invoke(session, 'stamp', { memo: 'm1' }), { last: true, value: null })
      assert.equal((await invoke(session, 'stamp', { memo: 'm2' })).error?.code, 'unavailable')
    })

    test('derived で決める条件は、a の条件（言語を、操作で切り替えたとき）', async () => {
      const world = worldOf('ja')
      const session = desk(world).connect(alpha)
      session.describe()
      await invoke(session, 'speak', { language: 'en' })
      assert.deepEqual(session.candidates('quote', 'memo'), ['m2'])
      await invoke(session, 'speak', { language: 'ja' })

      assert.deepEqual(session.candidates('quote', 'memo'), ['m1'])
      assert.deepEqual(operationOf(session, 'quote').refs.memo.condition, { type: 'object', properties: { written: { type: 'string', const: 'ja' } }, required: ['written'] })
      assert.equal((await invoke(session, 'quote', { memo: 'm2' })).error?.code, 'unavailable')
    })

    describe('b のあいだに、別の位置だけが読まれても（覚えから返すときに、計算の中の登録を、やり直す）', () => {
      test('ものの呼び名: b のあいだに、引き出しだけを読み、a に戻って、机の上だけを読むと、呼び名は、a のもの', () => {
        const world = worldOf('ja')
        const session = desk(world).connect(alpha)
        session.read('memos')
        session.read('drawer')

        world.language = 'en'
        session.read('drawer')
        world.language = 'ja'
        session.read('memos')

        assert.equal(session.nameOf('deskMemo', m1), 'メモ「あいうえおか」')
        // 机の上は、b のあいだ、読まれていない（a の覚えから返した）
        assert.equal(world.counts.memos, 1)
      })

      test('同じ説明文の check: b のあいだに、封をする（同じ説明文の check を持つ、別の操作）だけを確かめ、a に戻って、印を押すを確かめると、a の関数', () => {
        const world = worldOf('ja')
        const session = desk(world).connect(alpha)
        session.can('stamp', { memo: 'm1' })
        session.can('seal', { memo: 'm1' })

        world.language = 'en'
        assert.equal(session.can('seal', { memo: 'm2' }), true)
        world.language = 'ja'

        assert.equal(session.can('stamp', { memo: 'm1' }), true)
        assert.equal(session.can('stamp', { memo: 'm2' }), false)
        assert.equal(world.counts.stamp, 1)
      })

      test('ものの名前の表: 別の定義が、同じ名前のものを、別の検証ライブラリで計算したあとも、覚えから返した定義は、自分の道具で、where の条件を読む', async () => {
        /** @param {'zod' | 'valibot'} library 同じ名前のもの（slotCard）の一覧を、derived のスキーマで持つ定義。絞り込み（where の derived）は、もの（の名前の表）の道具で読む */
        const cards = (library) => app('cards', () => {
          const mode = state('mode', z.string(), { read: () => 'plain' })
          const list = library === 'zod'
            ? derived([mode], () => z.array(zod.entity('slotCard', zod.fields({ id: zod.id('札ID'), open: z.boolean() }))))
            : derived([mode], () => valibot.outermost(v.array(valibot.entity('slotCard', valibot.fields({ id: valibot.id('札ID'), open: v.boolean() })))))
          const narrowed = library === 'zod' ? z.object({ open: z.literal(true) }) : v.object({ open: v.literal(true) })
          present(mode, { name: '様子' })
          present(state('cards', list, { read: () => [{ id: 'c1', open: true }, { id: 'c2', open: false }] }), { name: '札', where: derived([mode], () => narrowed) })
          // 絞り込みの条件を、読み直させる（依存先を変えると宣言した操作。値は変えないので、スキーマは、覚えから返る）
          present(operation('touch', { changes: [mode], run: () => {} }), { name: '触る' })
        })(undefined).connect(alpha)
        const withValibot = cards('valibot')
        const withZod = cards('zod')
        const onlyOpen = { ok: true, value: [{ id: 'c1', open: true }] }
        assert.deepEqual(withValibot.read('cards'), onlyOpen)
        // ものの名前の表（プロセスに 1 つ）の slotCard は、ここで、zod の定義のものになる
        assert.deepEqual(withZod.read('cards'), onlyOpen)

        await invoke(withValibot, 'touch', {})
        assert.deepEqual(withValibot.read('cards'), onlyOpen)
        await invoke(withZod, 'touch', {})
        assert.deepEqual(withZod.read('cards'), onlyOpen)
      })
    })
  })

  describe('誤り・境界', () => {
    test('計算が例外を投げたら、覚えない。依存先が変わらなくても、次に読むときに、もう一度計算する（直る前と同じ）', () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)

      world.broken = true
      assert.deepEqual(session.read('shaky'), { ok: false, error: { code: 'failed', message: 'まだ作れません' } })
      assert.deepEqual(session.read('shaky'), { ok: false, error: { code: 'failed', message: 'まだ作れません' } })
      world.broken = false

      assert.deepEqual(session.read('shaky'), { ok: true, value: '' })
      assert.deepEqual(session.read('shaky'), { ok: true, value: '' })
      assert.equal(world.counts.shaky, 3)
    })

    test('置いた場所ごとの検査は、覚えから返すときにも走る: present の前に読まれた入力が、present のあと、見せていない状態に依ると分かる', () => {
      const crate = zod.entity('slotCrate', zod.fields({ id: zod.id('箱ID'), size: z.int().meta({ title: '大きさ' }) }))
      const session = app('crates', () => {
        const limit = state('limit', z.int().meta({ title: '上限' }), { read: () => 4 })
        const mode = state('mode', z.boolean(), { read: () => true })
        const fitting = derived([limit], ([max]) => z.object({ size: z.int().max(/** @type {number} */ (max)) }))
        present(mode, { name: '厳しさ' })
        present(state('crates', z.array(crate), { read: () => [{ id: 'a1', size: 3 }] }), { name: '箱' })
        const stack = operation('stack', { input: derived([mode], () => zod.fields({ crate: zod.ref(crate, '箱', fitting) })), changes: [], run: () => {} })
        // present の前に、内部から呼ぶ。だれにも見せていない操作の入力は、確かめないので、通り、入力の形が、覚えに入る
        void stack.invoke({ crate: 'a1' })
        present(stack, { name: '積む' })
      })(undefined).connect(alpha)

      assert.throws(() => session.describe(), { message: /^operation stack の入力 crate の条件（derived）は、状態 limit に依りますが、limit は、person・agent・machine に present していません/ })
      assert.equal(session.can('stack', { crate: 'a1' }), false)
    })

    test('依存先の値が object の derived は、覚えない（中身を書き換えても、同じ object でも、取り違えない）', () => {
      const world = worldOf()
      const session = desk(world).connect(alpha)
      assert.equal(schemaOf(session, 'label').maxLength, 3)

      world.settings.limit = 7

      assert.equal(schemaOf(session, 'label').maxLength, 7)
      assert.equal(Object.isFrozen(schemaOf(session, 'label')), true)
    })
  })
})
