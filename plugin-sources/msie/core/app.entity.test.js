/**
 * 試し書き: もの（仮の名前 entity）。見分ける項目を持つ形に名前を付け、操作が、一覧ではなく、ものを指す。
 * 宣言、状態がどのものを含むか、ものを指す入力の解決、状態に依る条件との併記、changes と yields に書いたもの、describe への出し方を確かめる。
 * 指したものの条件（ref の3つ目）は、app.condition.test.js で確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { actor, app, check, derived, holdersOf, operation, present, reread, resultOf, state, subjectOf, takersOf } from './index.js'
import * as zodTools from '../schema/zod.js'
import * as valibotTools from '../schema/valibot.js'
import * as arktypeTools from '../schema/arktype.js'

const { entity, fields, id, ref } = zodTools

/** @typedef {{ id: string, text: string, liked: boolean, choices: { id: string, text: string }[] }} Note */

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('./app.js').Session} session @param {string} name @returns {import('./app.js').OperationView} */
function operationView(session, name) {
  const view = session.describe().find((candidate) => candidate.name === name)
  assert.ok(view?.type === 'operation', name)
  return view
}

/** 同じノートが3つの状態（一覧、1つの値、入れ子）に出る定義。選択肢は、ノートの中の入れ子のもの */
function assemble() {
  const choice = entity('choice', fields({ id: id('選択肢ID'), text: z.string().meta({ title: '文' }) }))
  const note = entity('note', fields({
    id: id('ノートID'),
    text: z.string().meta({ title: '本文' }),
    liked: z.boolean().meta({ title: 'お気に入り' }),
    choices: z.array(choice).meta({ title: '選択肢' }),
  }))
  const tag = entity('tag', fields({ id: id('タグID') }))
  /** @type {Note[]} */
  const stored = [
    { id: 'n1', text: '一', liked: false, choices: [{ id: 'n1:0', text: 'はい' }, { id: 'n1:1', text: 'いいえ' }] },
    { id: 'n2', text: '二', liked: true, choices: [] },
    { id: 'n3', text: '三', liked: false, choices: [] },
  ]
  /** @type {unknown[]} */
  const calls = []
  let open = false
  const definition = app('probe', () => {
    const gate = state('gate', z.boolean().meta({ title: '開いている' }), { read: () => open })
    const feed = state('feed', z.array(note), { read: () => stored.slice(0, 2) })
    const pinned = state('pinned', z.nullable(note), { read: () => stored[1] })
    const hidden = state('hidden', z.array(note), { read: () => stored })
    const board = state('board', fields({ title: z.string().meta({ title: '題' }), threads: z.array(fields({ head: note })).meta({ title: '木' }) }), {
      read: () => ({ title: '板', threads: [{ head: stored[0] }] }),
    })
    const tags = state('tags', z.array(tag), { read: () => [{ id: 't1' }, { id: 't2' }] })
    const opened = derived([gate], ([value]) => value === true)

    const unlock = operation('unlock', { changes: [gate], run: () => { open = true } })
    const like = operation('like', {
      input: fields({ note: ref(note, 'ノート', z.object({ liked: z.literal(false) })) }),
      when: opened,
      changes: [note],
      yields: note,
      run: (input) => {
        const target = /** @type {Note} */ (input.note)
        target.liked = true
        calls.push(['like', target.id])
        return target
      },
    })
    const label = operation('label', {
      input: fields({ note: ref(note, 'ノート'), tags: z.array(ref(tag, 'タグ')).meta({ title: 'タグ' }), second: ref(tag, '2つ目').optional() }),
      changes: [note, reread(tags)],
      run: (input) => { calls.push(['label', /** @type {Note} */ (input.note).id, /** @type {{ id: string }[]} */ (input.tags).map((found) => found.id)]) },
    })
    const pick = operation('pick', {
      input: fields({ choice: ref(choice, '選択肢') }),
      changes: [note],
      run: (input) => { calls.push(['pick', /** @type {{ id: string }} */ (input.choice).id]) },
    })
    const search = operation('search', { changes: [], yields: z.array(note), run: () => stored })

    present(gate, { name: '門' })
    present(unlock, { to: [actor.person], name: '開ける' })
    present(feed, { name: '流れ', where: check('n2 でない', (/** @type {Note} */ item) => item.id !== 'n2') })
    present(pinned, { name: '留めたノート' })
    present(hidden, { to: [actor.machine], name: '隠れた一覧' })
    present(board, { name: '板' })
    present(tags, { name: 'タグ' })
    present(like, { name: 'お気に入りに入れる' })
    present(label, { name: 'タグを付ける' })
    present(pick, { name: '選ぶ' })
    present(search, { name: '探す' })
  })(undefined)
  /** @param {'person' | 'agent' | 'machine'} kind */
  const as = (kind) => definition.connect({ kind, client: null, identity: null })
  return { person: as('person'), agent: as('agent'), machine: as('machine'), calls, stored }
}

describe('もの（仮の名前 entity）', () => {
  describe('基本: 状態が、どのものを含むか', () => {
    test('一覧の項目、1つの値、入れ子の、どこにあっても、その状態は、そのものを含む', () => {
      const { person } = assemble()

      const views = person.describe()

      assert.deepEqual(holdersOf(views, 'note'), [{ state: 'feed', key: 'id' }, { state: 'pinned', key: 'id' }, { state: 'board', key: 'id' }])
      assert.deepEqual(holdersOf(views, 'choice').map((holder) => holder.state), ['feed', 'pinned', 'board'], 'ノートの中の選択肢も、ものとして数える')
      assert.deepEqual(holdersOf(views, 'tag'), [{ state: 'tags', key: 'id' }])
      assert.deepEqual(holdersOf(views, 'missing'), [])
    })

    test('見えない状態は、その呼び出し元にとっては、ものを含む状態に入らない', () => {
      const { person, machine } = assemble()

      assert.equal(holdersOf(person.describe(), 'note').some((holder) => holder.state === 'hidden'), false)
      assert.equal(holdersOf(machine.describe(), 'note').some((holder) => holder.state === 'hidden'), true)
    })

    test('ものを指す入力は、表現の refs に、ものの名前と、複数かどうかで出て、JSON Schema には x-entity-ref が残る', () => {
      const view = operationView(assemble().person, 'label')

      assert.deepEqual(view.refs, { note: { entity: 'note', many: false }, tags: { entity: 'tag', many: true }, second: { entity: 'tag', many: false } }, '条件を書いていない入力は、condition の鍵を持たない')
      assert.equal(/** @type {any} */ (view.input).properties.note['x-entity-ref'], 'note')
      assert.equal(/** @type {any} */ (view.input).properties.tags.items['x-entity-ref'], 'tag')
      assert.deepEqual(subjectOf(view), { field: 'note', entity: 'note' }, 'ものの操作としては、最初に書いた、ものを1つ指す入力のもの')
    })
  })

  describe('ものを指す入力の解決', () => {
    test('同じものは、どの状態に出ていても指せて、run は、実体を受け取る', async () => {
      const { person, calls } = assemble()
      await finish(person, 'unlock')

      const fromFeed = await finish(person, 'like', { note: 'n1' })
      const fromBoard = await finish(person, 'label', { note: 'n1', tags: ['t2', 't1'] })

      assert.deepEqual(fromFeed, { last: true, value: { id: 'n1', text: '一', liked: true, choices: [{ id: 'n1:0', text: 'はい' }, { id: 'n1:1', text: 'いいえ' }] } })
      assert.deepEqual(fromBoard, { last: true, value: null })
      assert.deepEqual(calls, [['like', 'n1'], ['label', 'n1', ['t2', 't1']]])
    })

    test('一覧の絞り込みで見えないものでも、別の見える状態（1つの値）に出ていれば、指せる', async () => {
      const { person, calls } = assemble()

      await finish(person, 'label', { note: 'n2', tags: [] })

      assert.deepEqual(calls, [['label', 'n2', []]])
    })

    test('呼び出し元に見えている状態の、どれにも含まれないものは、断る', async () => {
      const { person, machine, calls } = assemble()

      const refused = await finish(person, 'label', { note: 'n3', tags: [] })
      const visible = await finish(machine, 'label', { note: 'n3', tags: [] })

      assert.deepEqual('error' in refused ? refused.error : null, { code: 'unresolved_reference', message: '指定した項目は、一覧にありません' })
      assert.deepEqual(visible, { last: true, value: null }, 'その状態が見えている呼び出し元は、指せる')
      assert.deepEqual(calls, [['label', 'n3', []]])
    })

    test('複数のものを指す入力は、1つでも見つからなければ、断る', async () => {
      const { person, calls } = assemble()

      const refused = await finish(person, 'label', { note: 'n1', tags: ['t1', 't9'] })

      assert.deepEqual('error' in refused ? refused.error.code : null, 'unresolved_reference')
      assert.deepEqual(calls, [])
    })

    test('入れ子のもの（ノートの中の選択肢）を、じかに指せる', async () => {
      const { person, calls } = assemble()

      const picked = await finish(person, 'pick', { choice: 'n1:1' })
      const refused = await finish(person, 'pick', { choice: 'n1:7' })

      assert.deepEqual(picked, { last: true, value: null })
      assert.deepEqual('error' in refused ? refused.error.code : null, 'unresolved_reference')
      assert.deepEqual(calls, [['pick', 'n1:1']])
    })
  })

  describe('実行条件（状態に依る条件と、指したものの条件）', () => {
    test('状態に依る条件が成り立たないと、先に済ませる操作を添えて断る', async () => {
      const { person } = assemble()

      const refused = await finish(person, 'like', { note: 'n1' })

      assert.deepEqual('error' in refused ? refused.error : null, { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['unlock'] })
      assert.deepEqual(operationView(person, 'like').first, ['unlock'])
    })

    test('状態に依る条件が成り立っていて、指したものが条件に合わないと、先に済ませる操作を添えずに断る', async () => {
      const { person } = assemble()
      await finish(person, 'unlock')

      const refused = await finish(person, 'like', { note: 'n2' })

      assert.ok('error' in refused)
      assert.deepEqual([refused.error.code, refused.error.message, 'first' in refused.error], ['unavailable', '指したものは、条件「お気に入り が false」に合いません', false])
      assert.deepEqual([person.can('like', { note: 'n1' }), person.can('like', { note: 'n2' })], [true, false])
    })

    test('前提の操作が見えない呼び出し元には、先に済ませる操作が出ない', async () => {
      const { agent } = assemble()

      const refused = await finish(agent, 'like', { note: 'n1' })

      assert.deepEqual('error' in refused ? refused.error : null, { code: 'unavailable', message: 'いまはこの操作を実行できません' })
    })

    test('実行条件を配列で書くと、書き方を言う例外になる', () => {
      const build = app('bad', () => { operation('act', { when: /** @type {any} */ ([() => true]), changes: [], run: () => {} }) })

      assert.throws(() => build(undefined), { message: 'operation act の when は、derived です（配列では書けません。状態の条件が2つ以上なら、1つの derived の依存先に並べ、指したものの条件は、ref の3つ目に書きます）' })
    })
  })

  describe('changes と yields に書いたもの', () => {
    test('changes にものを書くと、そのものを含む状態が、すべて、変わる対象になる（見えない状態も含む）', () => {
      const { person } = assemble()

      assert.deepEqual(operationView(person, 'like').changes, [
        { name: 'feed', how: 'change', entity: 'note' }, { name: 'pinned', how: 'change', entity: 'note' },
        { name: 'hidden', how: 'change', entity: 'note' }, { name: 'board', how: 'change', entity: 'note' },
      ])
      assert.deepEqual(operationView(person, 'label').changes.map((change) => [change.name, change.how]), [
        ['tags', 'reread'], ['feed', 'change'], ['pinned', 'change'], ['hidden', 'change'], ['board', 'change'],
      ])
    })

    test('yields にものを書くと、結果が、どのものかを読めて、そのものを指す操作が、結果を渡せる先になる', () => {
      const { person } = assemble()
      const views = person.describe()

      assert.deepEqual(resultOf(operationView(person, 'like')), { entity: 'note', key: 'id', many: false })
      assert.deepEqual(resultOf(operationView(person, 'search')), { entity: 'note', key: 'id', many: true }, '結果が、ものの配列でも読める')
      assert.equal(resultOf(operationView(person, 'pick')), null)
      assert.deepEqual(takersOf(views, operationView(person, 'search')), [{ operation: 'like', field: 'note' }, { operation: 'label', field: 'note' }])
    })

    test('同じものを changes に2回書くと、何番目かを言う例外になる', () => {
      const thing = entity('thing', fields({ id: id('ID') }))
      const build = app('bad', () => { operation('act', { changes: [thing, thing], run: () => {} }) })

      assert.throws(() => build(undefined), /operation act の changes\[1\] の もの thing は、changes\[0\] にも書かれています/)
    })
  })

  describe('種類ごとに形の違うもの、同じものの別の形', () => {
    test('種類で見分ける object の並びに名前を付けると、一覧の項目を、ものとして指せる', async () => {
      const notice = entity('notice', z.discriminatedUnion('type', [
        fields({ type: z.literal('follow'), id: id('通知ID'), user: z.string() }),
        fields({ type: z.literal('mention'), id: id('通知ID'), text: z.string() }),
      ]))
      /** @type {string[]} */
      const read = []
      const session = app('notices', () => {
        const notices = state('notices', z.array(notice), { read: () => [{ type: 'follow', id: 'a', user: 'x' }, { type: 'mention', id: 'b', text: 'y' }] })
        const mark = operation('mark', { input: fields({ notice: ref(notice, '通知') }), changes: [notice], run: (input) => { read.push(/** @type {{ type: string }} */ (input.notice).type) } })
        present(notices, { name: '通知' })
        present(mark, { name: '既読にする' })
      })(undefined).connect({ kind: 'person', client: null, identity: null })

      await finish(session, 'mark', { notice: 'b' })

      assert.deepEqual(read, ['mention'])
      assert.deepEqual(holdersOf(session.describe(), 'notice'), [{ state: 'notices', key: 'id' }])
    })

    test('すでに宣言したものを渡して、別の形を宣言すると、同じものになる（探した結果と、開いた詳細）', async () => {
      const user = entity('user', fields({ id: id('ユーザーID'), name: z.string() }))
      const detail = entity(user, fields({ id: id('ユーザーID'), name: z.string(), bio: z.string() }))
      /** @type {unknown[]} */
      const followed = []
      const session = app('users', () => {
        const found = state('found', z.array(user), { read: () => [{ id: 'u1', name: 'a' }] })
        const opened = state('opened', z.nullable(detail), { read: () => ({ id: 'u2', name: 'b', bio: 'c' }) })
        const follow = operation('follow', { input: fields({ user: ref(detail, 'ユーザー') }), changes: [user], run: (input) => { followed.push(input.user) } })
        present(found, { name: '探した結果' })
        present(opened, { name: '詳細' })
        present(follow, { name: 'フォローする' })
      })(undefined).connect({ kind: 'person', client: null, identity: null })

      await finish(session, 'follow', { user: 'u1' })
      await finish(session, 'follow', { user: 'u2' })

      assert.deepEqual(followed, [{ id: 'u1', name: 'a' }, { id: 'u2', name: 'b', bio: 'c' }])
      assert.deepEqual(holdersOf(session.describe(), 'user').map((holder) => holder.state), ['found', 'opened'])
    })
  })

  describe('誤り', () => {
    test('見分ける項目の無い形に名前を付けて、状態に置くと、場所を言う例外になる', () => {
      const keyless = entity('keyless', fields({ name: z.string() }))
      const build = app('bad', () => { state('rows', z.array(keyless), { read: () => [] }) })

      assert.throws(() => build(undefined), { message: 'state rows の schema の #/items のもの keyless には、見分ける項目（x-key を付けた、必須の文字列の項目）が、ちょうど1つ要ります' })
    })

    test('ものを指す入力を、入力の直下でも、直下の配列の要素でもない場所に書くと、場所を言う例外になる', () => {
      const thing = entity('deepThing', fields({ id: id('ID') }))
      const build = app('bad', () => { operation('act', { input: fields({ inner: fields({ thing: ref(thing, 'もの') }) }), changes: [], run: () => {} }) })

      assert.throws(() => build(undefined), /operation act の input の #\/properties\/inner\/properties\/thing に x-entity-ref は書けません/)
    })

    test('宣言していないものの名前を、じかに x-entity-ref に書くと、名前を言う例外になる', () => {
      const build = app('bad', () => { operation('act', { input: fields({ thing: z.string().meta({ 'x-entity-ref': 'undeclaredThing' }) }), changes: [], run: () => {} }) })

      assert.throws(() => build(undefined), /x-entity-ref（undeclaredThing）は、宣言したものの名前ではありません/)
    })

    test('object でも、種類で見分ける並びでもないスキーマに名前を付けて、状態に置くと、書ける場所を言う例外になる', () => {
      const text = entity('plainText', z.string())
      const build = app('bad', () => { state('value', text, { read: () => '' }) })

      assert.throws(() => build(undefined), /x-entity は、項目の決まった object か、種類で見分ける object の並びにだけ書けます/)
    })

    test('名前でも、宣言したものでもない値を、1つ目に渡すと、例外になる', () => {
      assert.throws(() => entity(/** @type {any} */ (z.string()), fields({ id: id('ID') })), { message: 'entity の1つ目には、名前か、すでに宣言したものを渡します' })
    })
  })

  describe('3つの検証ライブラリで、同じように書ける', () => {
    const libraries = [
      {
        library: 'zod',
        build: () => {
          const item = zodTools.entity('item', zodTools.fields({ id: zodTools.id('ID'), name: z.string() }))
          return { item, list: z.array(item), input: zodTools.fields({ item: zodTools.ref(item, '品') }), result: item }
        },
      },
      {
        library: 'valibot',
        build: () => {
          const item = valibotTools.entity('item', valibotTools.fields({ id: valibotTools.id('ID'), name: v.string() }))
          return { item, list: valibotTools.outermost(v.array(item)), input: valibotTools.outermost(valibotTools.fields({ item: valibotTools.ref(item, '品') })), result: valibotTools.outermost(item) }
        },
      },
      {
        library: 'arktype',
        build: () => {
          const item = arktypeTools.entity('item', arktypeTools.fields({ id: arktypeTools.id('ID'), name: 'string' }))
          return { item, list: item.array(), input: arktypeTools.fields({ item: arktypeTools.ref(item, '品') }), result: item }
        },
      },
    ]
    for (const { library, build } of libraries) {
      test(`${library}: JSON Schema に直しても、どのものかが残り、ものを指して実行できる`, async () => {
        const { item, list, input, result } = build()
        /** @type {unknown[]} */
        const taken = []
        const session = app('shop', () => {
          const items = state('items', list, { read: () => [{ id: 'i1', name: '皿' }] })
          const take = operation('take', { input, changes: [item], yields: result, run: (given) => { taken.push(given.item); return given.item } })
          present(items, { name: '品' })
          present(take, { name: '取る' })
        })(undefined).connect({ kind: 'person', client: null, identity: null })
        const views = session.describe()
        const view = operationView(session, 'take')

        const done = await finish(session, 'take', { item: 'i1' })

        assert.equal(/** @type {any} */ (views[0]).schema.items['x-entity'], 'item')
        assert.equal(/** @type {any} */ (view.input).properties.item['x-entity-ref'], 'item')
        assert.equal(/** @type {any} */ (view.yields)['x-entity'], 'item')
        assert.deepEqual([holdersOf(views, 'item'), view.refs, view.changes, resultOf(view)], [
          [{ state: 'items', key: 'id' }], { item: { entity: 'item', many: false } }, [{ name: 'items', how: 'change', entity: 'item' }], { entity: 'item', key: 'id', many: false },
        ])
        assert.deepEqual([done, taken], [{ last: true, value: { id: 'i1', name: '皿' } }, [{ id: 'i1', name: '皿' }]])
      })
    }

    test('type は、使っている検証ライブラリの印（テストが、3つとも読み込めていること）', () => {
      assert.equal(typeof type, 'function')
    })
  })
})
