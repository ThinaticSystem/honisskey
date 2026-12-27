/**
 * 操作の結果が、一覧の項目であること（yields に書く itemOf）の仕様。
 * 結果の形は、その一覧の要素の形（同じスキーマを yields に渡したときと、同じ JSON）。describe の操作の表現は、どの一覧の項目かを、
 * 状態の名前で持つ（その呼び出し元に見えない一覧なら null）。結果をそのまま入力に渡せる操作は、takersOf で読む。
 * アダプターの写し方は adapter/*.item.test.js が、4題の宣言は app/<題>/app.test.js が確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { ITEM_OF, actor, app, derived, itemKey, itemOf, operation, present, state, takersOf, target } from './index.js'
import { entity, ref } from '../schema/zod.js'

const person = { kind: 'person', client: null, identity: null }
const agent = { kind: 'agent', client: null, identity: null }

const lastOf = async (elements) => (await Array.fromAsync(elements)).at(-1)
/** @param {import('./app.js').Session} session @param {string} name */
const viewOf = (session, name) => session.describe().find((view) => view.name === name)
/** @param {import('./app.js').Session} session @param {string} name その操作の結果を渡せる操作を「操作.項目」の並びで */
const takers = (session, name) => takersOf(session.describe(), viewOf(session, name)).map((taker) => `${taker.operation}.${taker.field}`)

// 第6版: 指すのは、必ず、もの。メモを、ものとして宣言する（前は、ただの形で、入力は、一覧の状態を指していた）
const note = entity('memo', z.object({ id: z.string().meta({ ...itemKey, title: 'メモID' }), body: z.string().meta({ title: '本文' }) }))
/** @param {typeof note} thing ものを1つ指す入力 */
const pointing = (thing) => z.object({ note: ref(thing, 'メモ') })

/**
 * メモの一覧と、メモを足す操作（write）を持つアプリ。write の結果を、declare が返したもの（既定は itemOf(notes)）で宣言する。
 * @param {object} [options]
 * @param {(handles: { notes: import('./app.js').StateHandle }) => unknown} [options.declare] write の yields
 * @param {readonly string[] | null} [options.listTo] 一覧を見せる相手（省くと全種類）
 * @param {(handles: { notes: import('./app.js').StateHandle }) => void} [options.more] ほかの宣言
 */
const notebook = ({ declare = ({ notes }) => itemOf(notes), listTo = null, more = () => {} } = {}) => app('notebook', () => {
  /** @type {{ id: string, body: string, owner: string }[]} owner はスキーマに書かないので、外へ出ない */
  const items = []
  const notes = state('notes', z.array(note), { read: () => items })
  const write = operation('write', {
    input: z.object({ body: z.string() }),
    changes: [notes],
    yields: declare({ notes }),
    run: ({ body }) => {
      const added = { id: `note-${items.length + 1}`, body, owner: 'someone' }
      items.push(added)
      return added
    },
  })
  present(notes, { name: 'メモ', to: listTo })
  present(write, { name: '書く' })
  more({ notes })
})(undefined)

describe('結果が一覧の項目である操作（yields: itemOf(一覧の状態)）', () => {
  describe('基本', () => {
    test('yields に itemOf(一覧) を書くと、describe の yields は、要素のスキーマを渡したときと同じ JSON になり、表現は、その一覧の名前を持つ', () => {
      const written = viewOf(notebook().connect(person), 'write')
      const given = viewOf(notebook({ declare: () => note }).connect(person), 'write')

      assert.equal(JSON.stringify(written.yields), JSON.stringify(given.yields))
      assert.equal(JSON.stringify(written.yields).startsWith('{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"id":'), true)
      assert.equal(written[ITEM_OF], 'notes')
      assert.equal(ITEM_OF, 'itemOf', '項目の名前（仮）')
    })

    test('実行の流れと、値の整え方は、要素のスキーマを渡したときと変わらない（スキーマに無い項目は、結果から落ちる）', async () => {
      const written = await Array.fromAsync(notebook().connect(person).invoke('write', { body: 'a' }))
      const given = await Array.fromAsync(notebook({ declare: () => note }).connect(person).invoke('write', { body: 'a' }))

      assert.deepEqual(written, [{ last: true, value: { id: 'note-1', body: 'a' } }])
      assert.deepEqual(written, given)
    })

    test('結果を渡せる操作は、同じ一覧を入力の項目が指している操作で、操作の名前と項目の名前の組になる', () => {
      const session = notebook({ more: ({ notes }) => {
        present(operation('erase', { input: pointing(note), changes: [notes], run: () => {} }), { name: '消す' })
      } }).connect(person)

      assert.deepEqual(takersOf(session.describe(), viewOf(session, 'write')), [{ operation: 'erase', field: 'note' }])
    })
  })

  describe('通常', () => {
    test('渡せる操作が複数あれば、present の順に並び、1つの操作の2つの項目が同じ一覧を指していれば、入力の項目の順に並ぶ', () => {
      const session = notebook({ more: ({ notes }) => {
        const merge = operation('merge', { input: z.object({ from: ref(note, '元'), into: ref(note, '先') }), changes: [notes], run: () => {} })
        const erase = operation('erase', { input: pointing(note), changes: [notes], run: () => {} })
        present(erase, { name: '消す' })
        present(merge, { name: 'まとめる' })
      } }).connect(person)

      assert.deepEqual(takers(session, 'write'), ['erase.note', 'merge.from', 'merge.into'])
    })

    test('自分自身も、入力の項目が同じ一覧を指していれば、渡せる操作に入る', () => {
      const session = notebook({ more: ({ notes }) => {
        present(operation('revise', { input: pointing(note), changes: [notes], yields: itemOf(notes), run: ({ note: found }) => found }), { name: '直す' })
      } }).connect(person)

      assert.deepEqual(takers(session, 'revise'), ['revise.note'])
      assert.deepEqual(takers(session, 'write'), ['revise.note'])
    })

    test('その呼び出し元に見えない操作は、渡せる操作に入らない', () => {
      const definition = notebook({ more: ({ notes }) => {
        present(operation('erase', { input: pointing(note), changes: [notes], run: () => {} }), { name: '消す', to: [actor.person] })
        present(operation('pin', { input: pointing(note), changes: [notes], run: () => {} }), { name: '留める' })
      } })

      assert.deepEqual(takers(definition.connect(person), 'write'), ['erase.note', 'pin.note'])
      assert.deepEqual(takers(definition.connect(agent), 'write'), ['pin.note'])
    })

    // 第6版: 「この一覧の項目だけ」は、書けない。同じ形の、別の一覧の項目は、別の名前のものとして宣言する（同じものにすると、archive も、渡せる操作に入る）
    test('同じものを指す入力を持つ操作が無ければ、渡せる操作は無い（別のものを指す操作は、入らない）', () => {
      const session = notebook({ more: () => {
        const other = entity('otherMemo', z.object({ id: z.string().meta({ ...itemKey, title: 'メモID' }), body: z.string().meta({ title: '本文' }) }))
        const others = state('others', z.array(other), { read: () => [] })
        present(others, { name: '別のメモ' })
        present(operation('archive', { input: pointing(other), changes: [others], run: () => {} }), { name: 'しまう' })
      } }).connect(person)

      assert.equal(viewOf(session, 'write')[ITEM_OF], 'notes')
      assert.deepEqual(takers(session, 'write'), [])
    })

    test('changes にその一覧を書いていなくても、書ける（項目を読んで返すだけの操作）', async () => {
      const session = notebook({ more: ({ notes }) => {
        present(operation('peek', { input: pointing(note), changes: [], yields: itemOf(notes), run: ({ note: found }) => found }), { name: '読む' })
      } }).connect(person)
      await lastOf(session.invoke('write', { body: 'a' }))

      assert.equal(viewOf(session, 'peek')[ITEM_OF], 'notes')
      assert.deepEqual(await lastOf(session.invoke('peek', { note: 'note-1' })), { last: true, value: { id: 'note-1', body: 'a' } })
    })

    // 第6版で変わった所: 前は、メモが、ただの形だったので、渡せる操作は無かった。メモが、ものになったので、yields に、ものを書いても、itemOf(一覧) を書いても、渡せる操作は同じ
    test('yields に、もの（スキーマ）を渡す書き方は、いまのまま使えて、表現の itemOf は null。渡せる操作は、itemOf(一覧) と同じ', () => {
      const session = notebook({ declare: () => note, more: ({ notes }) => {
        present(operation('erase', { input: pointing(note), changes: [notes], run: () => {} }), { name: '消す' })
      } }).connect(person)

      assert.equal(viewOf(session, 'write')[ITEM_OF], null)
      assert.equal(viewOf(session, 'erase')[ITEM_OF], null, '結果の無い操作')
      assert.deepEqual(takers(session, 'write'), ['erase.note'])
    })
  })

  describe('特殊', () => {
    // 第5版までの期待に戻した（第6版では、渡せる操作 erase が出た）。定義は、第6版の形（指すのは、もの）のまま。
    // その呼び出し元は、そのものを含む一覧が見えないので、渡しても、指す先を探せずに断られる（最後の行）。だから、渡せる操作として出さない
    test('一覧が、その呼び出し元に present されていなければ、表現の itemOf は null で（見えないものの名前を出さない）、渡せる操作も無い。結果の形と実行は、変わらない', async () => {
      const definition = notebook({ listTo: [actor.person], more: ({ notes }) => {
        present(operation('erase', { input: pointing(note), changes: [notes], run: () => {} }), { name: '消す' })
      } })
      const hidden = definition.connect(agent)

      assert.equal(viewOf(definition.connect(person), 'write')[ITEM_OF], 'notes')
      assert.equal(viewOf(hidden, 'write')[ITEM_OF], null)
      assert.deepEqual(takers(hidden, 'write'), [])
      assert.equal(JSON.stringify(viewOf(hidden, 'write').yields), JSON.stringify(viewOf(definition.connect(person), 'write').yields))
      assert.deepEqual(await lastOf(hidden.invoke('write', { body: 'a' })), { last: true, value: { id: 'note-1', body: 'a' } })
      assert.deepEqual(await lastOf(hidden.invoke('erase', { note: 'note-1' })), { last: true, error: { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' } })
    })

    test('一覧のスキーマが derived なら、結果の形は、読むたびに、そのときの要素の形になる', async () => {
      const definition = app('labelled', () => {
        let english = false
        const flag = state('flag', z.boolean(), { read: () => english })
        const noteIn = (/** @type {boolean} */ inEnglish) => z.object({ id: z.string().meta({ ...itemKey, title: inEnglish ? 'Note ID' : 'メモID' }) })
        const notes = state('notes', derived([flag], ([inEnglish]) => z.array(noteIn(inEnglish))), { read: () => [] })
        present(notes, { name: 'メモ' })
        present(operation('write', { changes: [notes], yields: itemOf(notes), run: () => ({ id: 'note-1' }) }), { name: '書く' })
        present(operation('switch', { changes: [flag], run: () => { english = true } }), { name: '切り替える' })
      })(undefined)
      const session = definition.connect(person)
      const titleOf = () => viewOf(session, 'write').yields.properties.id.title

      const before = titleOf()
      await lastOf(session.invoke('switch'))

      assert.deepEqual([before, titleOf()], ['メモID', 'Note ID'])
      assert.equal(JSON.stringify(viewOf(session, 'write').yields), JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...viewOf(session, 'notes').schema.items }))
    })

    test('一覧そのものに付いた項目（一覧の表示名、件数の制限）は、結果の形に入らない', () => {
      const session = app('titled', () => {
        const notes = state('notes', z.array(note).min(1).meta({ title: 'メモの一覧' }), { read: () => [] })
        present(notes, { name: 'メモ' })
        present(operation('write', { changes: [notes], yields: itemOf(notes), run: () => ({ id: 'note-1', body: 'a' }) }), { name: '書く' })
        present(operation('copy', { changes: [notes], yields: note, run: () => ({ id: 'note-1', body: 'a' }) }), { name: '写す' })
      })(undefined).connect(person)

      assert.deepEqual([viewOf(session, 'notes').schema.title, viewOf(session, 'notes').schema.minItems], ['メモの一覧', 1], '一覧の側には、付いている')
      assert.equal(JSON.stringify(viewOf(session, 'write').yields), JSON.stringify(viewOf(session, 'copy').yields))
    })

    test('方言の印（$schema）を最後に置くライブラリの一覧でも、印は、要素のスキーマを渡したときと同じく、最後に付く', () => {
      /** @param {Record<string, unknown>} json JSON Schema。変換の結果として、そのまま返す @returns {import('./standard.js').Schema} */
      const schemaOf = (json) => ({ '~standard': { validate: (value) => ({ value }), jsonSchema: { input: () => json, output: () => json } } })
      const DIALECT = 'https://json-schema.org/draft/2020-12/schema'
      const item = { type: 'object', properties: { id: { type: 'string', 'x-key': true } }, required: ['id'] }
      const session = app('trailing', () => {
        const notes = state('notes', schemaOf({ type: 'array', items: item, $schema: DIALECT }), { read: () => [] })
        present(notes, { name: 'メモ' })
        present(operation('write', { changes: [notes], yields: itemOf(notes), run: () => ({ id: 'note-1' }) }), { name: '書く' })
        present(operation('copy', { changes: [notes], yields: schemaOf({ ...item, $schema: DIALECT }), run: () => ({ id: 'note-1' }) }), { name: '写す' })
      })(undefined).connect(person)

      assert.equal(JSON.stringify(viewOf(session, 'write').yields), JSON.stringify(viewOf(session, 'copy').yields))
      assert.equal(Object.keys(viewOf(session, 'write').yields).at(-1), '$schema')
    })
  })

  describe('異常（渡せないものは、宣言の時点で、どの操作の yields かを言う例外になる）', () => {
    /** @param {(handles: { notes: import('./app.js').StateHandle }) => unknown} declare */
    const declaring = (declare) => () => notebook({ declare })

    test('状態でないもの（target、operation、ただの値）を渡すと、渡されたものを言う例外になる', () => {
      const outside = () => app('other', () => { present(operation('act', { changes: [target('outside')], yields: itemOf(target('printer')), run: () => {} }), { name: '行う' }) })(undefined)

      assert.throws(outside, { message: 'operation act の yields の itemOf(…) には、この app の state を渡します（渡されたのは target printer）' })
      assert.throws(declaring(() => itemOf(operation('other', { changes: [], run: () => {} }))), { message: 'operation write の yields の itemOf(…) には、この app の state を渡します（渡されたのは operation other）' })
      assert.throws(declaring(() => itemOf('notes')), { message: 'operation write の yields の itemOf(…) には、この app の state を渡します（渡されたのは この app で宣言していない値）' })
    })

    test('別の app の状態を渡すと、この app で宣言していない値として、例外になる', () => {
      /** @type {import('./app.js').StateHandle | null} */
      let foreign = null
      app('first', () => { foreign = state('notes', z.array(note), { read: () => [] }) })(undefined)

      assert.throws(declaring(() => itemOf(foreign)), { message: 'operation write の yields の itemOf(…) には、この app の state を渡します（渡されたのは この app で宣言していない値）' })
    })

    test('一覧（object の配列）でない状態を渡すと、状態の名前を言う例外になる', () => {
      const withState = (/** @type {import('./standard.js').Schema} */ schema) => () => app('plain', () => {
        const single = state('single', schema, { read: () => null })
        operation('act', { changes: [], yields: itemOf(single), run: () => {} })
      })(undefined)

      assert.throws(withState(z.string()), { message: 'operation act の yields の itemOf(single): state single は、一覧（object の配列）ではありません' })
      assert.throws(withState(z.array(z.string())), { message: 'operation act の yields の itemOf(single): state single は、一覧（object の配列）ではありません' })
      assert.throws(withState(note), { message: 'operation act の yields の itemOf(single): state single は、一覧（object の配列）ではありません' })
    })

    test('key（要素の項目に付ける x-key）の無い一覧を渡すと、key が無いことを言う例外になる', () => {
      const keyless = () => app('keyless', () => {
        const rows = state('rows', z.array(z.object({ id: z.string() })), { read: () => [] })
        operation('act', { changes: [rows], yields: itemOf(rows), run: () => {} })
      })(undefined)

      assert.throws(keyless, { message: 'operation act の yields の itemOf(rows): state rows には key（要素の項目に付ける x-key）がありません' })
    })

    test('derived の一覧が、あとで一覧でなくなると、表現を読むときに、同じ文言の例外になる', async () => {
      const session = app('shifting', () => {
        let listed = true
        const flag = state('flag', z.boolean(), { read: () => listed })
        const notes = state('notes', derived([flag], ([asList]) => (asList ? z.array(note) : z.string())), { read: () => [] })
        present(operation('write', { changes: [notes], yields: itemOf(notes), run: () => ({}) }), { name: '書く' })
        present(operation('switch', { changes: [flag], run: () => { listed = false } }), { name: '切り替える' })
      })(undefined).connect(person)

      await lastOf(session.invoke('switch'))

      assert.throws(() => session.describe(), { message: 'operation write の yields の itemOf(notes): state notes は、一覧（object の配列）ではありません' })
    })
  })
})
