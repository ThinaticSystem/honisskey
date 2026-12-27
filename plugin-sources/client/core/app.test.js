import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { toStandardJsonSchema } from '@valibot/to-json-schema'
import { type } from 'arktype'
import { app, caller as callerHandle, changedNames, check, derived, isReadOnly, itemKey, operation, present, refTo, reread, secret, state, target } from './index.js'
import { entity, ref } from '../schema/zod.js'

const person = { kind: 'person', client: null, identity: null }
const agent = { kind: 'agent', client: null, identity: null }

const lastOf = async (elements) => {
  let last
  for await (const element of elements) last = element
  return last
}

/** build の中身だけを書いて、person のセッションを得る */
const sessionOf = (build, caller = person) => app('probe', build)(undefined).connect(caller)
const viewOf = (session, name) => session.describe().find((view) => view.name === name)

/** 一覧の要素。id が、項目を見分ける項目 */
const item = z.object({ id: z.string().meta({ ...itemKey }), owner: z.string() })
/** 同じ形を、ものとして宣言したもの。項目を指す入力は、これを指す（第6版: 指すのは、必ず、もの） */
const listed = entity('listed', item)

describe('derived', () => {
  describe('宣言', () => {
    test('依存先が配列でないと、宣言時に例外になる', () => {
      assert.throws(() => sessionOf(() => {
        const language = state('language', z.string(), { read: () => 'ja' })
        derived(language, (lang) => lang)
      }), /derived の依存先は配列で渡します（1つでも配列）/)
    })

    test('依存先に、この app の state でないものがあると、宣言時に例外になる', () => {
      assert.throws(() => sessionOf(() => { derived([target('outside')], () => 1) }), /derived の依存先には、この app の state か、caller を並べます/)
      assert.throws(() => sessionOf(() => { derived([{ type: 'state', name: 'x' }], () => 1) }), /この app の state/)
    })

    test('app の build の外で呼ぶと例外になる', () => {
      assert.throws(() => derived([], () => 1), /app の build の中でだけ呼べます/)
    })
  })

  describe('計算', () => {
    test('複数の依存先の値を、依存先と同じ順の配列で受け取る', () => {
      const session = sessionOf(() => {
        const first = state('first', z.string(), { read: () => 'A' })
        const second = state('second', z.int(), { read: () => 2 })
        present(state('joined', z.string(), { read: derived([second, first], ([count, name]) => `${count}:${name}`) }), { name: '連結' })
      })

      assert.deepEqual(session.read('joined'), { ok: true, value: '2:A' })
    })

    test('受け取るのは read が返した元の値で、where の絞り込みも project も通っていない', () => {
      const items = [{ id: '1', owner: 'a', internal: true }, { id: '2', owner: 'b', internal: true }]
      /** @type {unknown} */
      let received
      const session = sessionOf(() => {
        const list = state('list', z.array(item), { read: () => items })
        present(list, { name: '一覧', where: z.object({ owner: z.literal('a') }) })
        present(state('count', z.int(), { read: derived([list], ([all]) => { received = all; return all.length }) }), { name: '件数' })
      })

      assert.deepEqual(session.read('list').value, [{ id: '1', owner: 'a' }])
      assert.deepEqual(session.read('count'), { ok: true, value: 2 })
      assert.equal(received, items)
    })

    test('同じ配列を書き換えたあとに読むと、新しい結果になる', () => {
      const items = [{ id: '1', owner: 'a' }]
      const session = sessionOf(() => {
        const list = state('list', z.array(item), { read: () => items })
        present(state('count', z.int(), { read: derived([list], ([all]) => all.length) }), { name: '件数' })
      })

      assert.equal(session.read('count').value, 1)
      items.push({ id: '2', owner: 'b' })
      assert.equal(session.read('count').value, 2)
    })

    test('依存先の read が derived なら、その結果を受け取る', () => {
      const session = sessionOf(() => {
        const base = state('base', z.int(), { read: () => 2 })
        const doubled = state('doubled', z.int(), { read: derived([base], ([value]) => value * 2) })
        present(state('quadrupled', z.int(), { read: derived([doubled], ([value]) => value * 2) }), { name: '4倍' })
      })

      assert.equal(session.read('quadrupled').value, 8)
    })
  })

  describe('置ける場所', () => {
    /** 言語の状態と、それに依存する宣言を持つアプリ。setLanguage で言語が変わる */
    const localized = () => sessionOf(() => {
      let current = 'ja'
      const titles = { ja: { amount: '金額', pay: '支払う', why: '代金を払う', done: '済み' }, en: { amount: 'Amount', pay: 'Pay', why: 'Pay the price', done: 'Done' } }
      const language = state('language', z.enum(['ja', 'en']), { read: () => current })
      const text = (key) => derived([language], ([lang]) => titles[lang][key])
      const amount = (lang) => z.int().meta({ title: titles[lang].amount })
      present(state('total', derived([language], ([lang]) => amount(lang)), { read: () => 100 }), { name: text('amount') })
      present(operation('pay', {
        input: derived([language], ([lang]) => z.object({ amount: amount(lang) })),
        changes: [],
        yields: derived([language], ([lang]) => z.object({ paid: z.boolean().meta({ title: titles[lang].done }) })),
        run: () => ({ paid: true }),
      }), { name: text('pay'), purpose: text('why') })
      present(operation('setLanguage', { input: z.object({ language: z.enum(['ja', 'en']) }), changes: [language], run: (input) => { current = input.language } }), { name: '言語を変更' })
    })

    test('state の schema・input・yields・present の name と purpose に置くと、describe はその時点の値で解決したデータを返す', () => {
      const session = localized()

      assert.deepEqual(viewOf(session, 'total').text, { name: '金額', purpose: null })
      assert.equal(viewOf(session, 'total').schema.title, '金額')
      assert.deepEqual(viewOf(session, 'pay').text, { name: '支払う', purpose: '代金を払う' })
      assert.equal(viewOf(session, 'pay').input.properties.amount.title, '金額')
      assert.equal(viewOf(session, 'pay').yields.properties.paid.title, '済み')
    })

    test('依存先の状態を操作で変えると、次の describe は新しい値で解決される', async () => {
      const session = localized()

      await lastOf(session.invoke('setLanguage', { language: 'en' }))

      assert.deepEqual(viewOf(session, 'pay').text, { name: 'Pay', purpose: 'Pay the price' })
      assert.equal(viewOf(session, 'pay').input.properties.amount.title, 'Amount')
      assert.equal(viewOf(session, 'pay').yields.properties.paid.title, 'Done')
      assert.equal(viewOf(session, 'total').schema.title, 'Amount')
    })

    test('describe が返すのは、関数を含まない、ただのデータ', () => {
      const views = localized().describe()

      assert.deepEqual(JSON.parse(JSON.stringify(views)), views)
    })

    test('入力の derived が返すスキーマで、入力を検証する', async () => {
      const session = sessionOf(() => {
        let limit = 1
        const max = state('max', z.int(), { read: () => limit })
        present(operation('raise', { changes: [max], run: () => { limit = 5 } }), { name: '上げる' })
        present(operation('take', { input: derived([max], ([value]) => z.object({ count: z.int().max(value) })), changes: [], run: () => {} }), { name: '取る' })
      })

      assert.equal((await lastOf(session.invoke('take', { count: 3 }))).error.code, 'invalid_input')
      await lastOf(session.invoke('raise'))
      assert.deepEqual(await lastOf(session.invoke('take', { count: 3 })), { last: true, value: null })
    })

    test('スキーマの位置の derived がスキーマを返さないと、読んだときに失敗になる', () => {
      const session = sessionOf(() => {
        const base = state('base', z.int(), { read: () => 1 })
        present(state('broken', derived([base], () => 'not a schema'), { read: () => 1 }), { name: '壊れ' })
      })

      assert.deepEqual(session.read('broken'), { ok: false, error: { code: 'failed', message: "state broken の schema はスキーマではありません（'~standard' がありません）。Standard Schema と Standard JSON Schema の両方を実装したスキーマを渡します" } })
    })

    test('present の name の derived が文字列を返さないと、describe が例外になる', () => {
      const session = sessionOf(() => {
        const base = state('base', z.int(), { read: () => 1 })
        present(base, { name: derived([base], ([value]) => value) })
      })

      assert.throws(() => session.describe(), /base の name の derived は文字列を返します/)
    })
  })
})

describe('x-key（一覧の項目を見分ける項目）', () => {
  test('一覧の要素の項目に x-key を付けると、describe の状態の key になる', () => {
    const session = sessionOf(() => { present(state('list', z.array(item), { read: () => [] }), { name: '一覧' }) })

    assert.equal(viewOf(session, 'list').key, 'id')
  })

  test('x-key を付けた項目が無い一覧と、一覧でない状態の key は null になる', () => {
    const session = sessionOf(() => {
      present(state('plain', z.array(z.object({ id: z.string() })), { read: () => [] }), { name: '鍵なし' })
      present(state('one', z.int(), { read: () => 1 }), { name: '一つ' })
    })

    assert.deepEqual([viewOf(session, 'plain').key, viewOf(session, 'one').key], [null, null])
  })

  test('x-key を付けた項目が2つ以上あると、状態名と項目名を言う例外になる', () => {
    const twoKeys = z.array(z.object({ id: z.string().meta({ ...itemKey }), code: z.string().meta({ ...itemKey }) }))

    assert.throws(() => sessionOf(() => { state('list', twoKeys, { read: () => [] }) }), (error) => error.message === 'state list の要素に、x-key を付けた項目が2つ以上あります: id、code')
  })

  test('x-key を付けた項目が文字列でないと、状態名と項目名を言う例外になる', () => {
    const numbered = z.array(z.object({ no: z.int().meta({ ...itemKey }) }))

    assert.throws(() => sessionOf(() => { state('list', numbered, { read: () => [] }) }), /state list の x-key を付けた項目 no は、必須の文字列でなければなりません/)
  })

  describe('省けるか、null を許す項目に付けた x-key', () => {
    const message = 'state list の x-key を付けた項目 id は、省けるか null を許す項目です。見分ける項目は、省けず null も許さない文字列にします'
    // null を許す書き方では、3つのライブラリとも、x-key は項目そのものではなく anyOf の内側のノードに付く
    const nullable = [
      ['zod', () => z.array(z.object({ id: z.string().meta({ ...itemKey }).nullable() }))],
      ['valibot', () => toStandardJsonSchema(v.array(v.object({ id: v.nullable(v.pipe(v.string(), v.metadata(itemKey))) })))],
      ['arktype', () => type({ id: type('string').configure({ title: 'ID', ...itemKey }).or('null') }).array()],
    ]
    for (const [library, schema] of nullable) {
      test(`${library} で、一覧の要素の null を許す項目に x-key を付けると、黙って無視せず、状態名と項目名を言う例外になる`, () => {
        assert.throws(() => sessionOf(() => { state('list', schema(), { read: () => [] }) }), (error) => error.message === message)
      })
    }

    test('一覧の要素の省ける項目と、省けて null も許す項目に x-key を付けても、同じ例外になる', () => {
      const optional = z.array(z.object({ id: z.string().meta({ ...itemKey }).optional() }))
      const nullish = z.array(z.object({ id: z.string().meta({ ...itemKey }).nullish() }))

      assert.throws(() => sessionOf(() => { state('list', optional, { read: () => [] }) }), (error) => error.message === message)
      assert.throws(() => sessionOf(() => { state('list', nullish, { read: () => [] }) }), (error) => error.message === message)
    })

    test('derived のスキーマなら、宣言時ではなく describe が、同じ例外になる', () => {
      const session = sessionOf(() => {
        const flag = state('flag', z.boolean(), { read: () => true })
        present(state('list', derived([flag], () => nullable[0][1]()), { read: () => [] }), { name: '一覧' })
      })

      assert.throws(() => session.describe(), (error) => error.message === message)
    })

    test('一覧の要素の直下でない場所（一覧でない状態、入れ子の object、操作の結果）なら、これまで通り例外にならず、key にもならない', async () => {
      const loose = z.object({ id: z.string().meta({ ...itemKey }).nullable() })
      const session = sessionOf(() => {
        present(state('single', loose, { read: () => ({ id: null }) }), { name: '1件' })
        present(state('nested', z.array(z.object({ inner: loose })), { read: () => [] }), { name: '入れ子' })
        present(operation('make', { changes: [], yields: z.array(loose), run: () => [{ id: null }] }), { name: '作る' })
      })

      assert.deepEqual([viewOf(session, 'single').key, viewOf(session, 'nested').key], [null, null])
      assert.deepEqual(await lastOf(session.invoke('make')), { last: true, value: [{ id: null }] })
    })
  })

  test('一覧でない状態・操作の結果・入力・入れ子の object にあっても例外にならず、key にもならない', async () => {
    const session = sessionOf(() => {
      present(state('single', item, { read: () => ({ id: 'a', owner: 'me' }) }), { name: '1件' })
      present(state('nested', z.array(z.object({ inner: z.object({ a: z.string().meta({ ...itemKey }), b: z.string().meta({ ...itemKey }) }) })), { read: () => [] }), { name: '入れ子' })
      present(operation('make', { input: z.object({ seed: item }), changes: [], yields: item, run: ({ seed }) => seed }), { name: '作る' })
    })

    assert.deepEqual([viewOf(session, 'single').key, viewOf(session, 'nested').key], [null, null])
    assert.deepEqual(await lastOf(session.invoke('make', { seed: { id: 'a', owner: 'me' } })), { last: true, value: { id: 'a', owner: 'me' } })
  })

  test('derived のスキーマの key は、解決のたびに決まり、2つ以上なら describe が例外になる', () => {
    let keys = ['id']
    const session = sessionOf(() => {
      const mode = state('mode', z.array(z.string()), { read: () => keys })
      const schema = derived([mode], ([marked]) => z.array(z.object({
        id: z.string().meta(marked.includes('id') ? { ...itemKey } : {}),
        code: z.string().meta(marked.includes('code') ? { ...itemKey } : {}),
      })))
      present(state('list', schema, { read: () => [] }), { name: '一覧' })
    })

    assert.equal(viewOf(session, 'list').key, 'id')
    keys = ['code']
    assert.equal(viewOf(session, 'list').key, 'code')
    keys = ['id', 'code']
    assert.throws(() => session.describe(), /state list の要素に、x-key を付けた項目が2つ以上あります: id、code/)
  })
})

// 第6版: 一覧の状態を指す書き方（ref(状態)、独自キー x-ref）は、無くなった。前は、この describe が、その書き方を確かめていた。
// ものを指す入力の詳しい仕様は、app.entity.test.js。ここは、前の書き方から残したテスト（同じ振る舞い）と、状態を渡したときの例外
describe('一覧の項目を指す入力（指すのは、必ず、もの。状態は渡せない）', () => {
  const items = () => [{ id: 'a', owner: 'me' }, { id: 'b', owner: 'you' }]

  const withRef = (caller = person) => {
    const stored = items()
    /** @type {unknown[]} */
    const received = []
    const session = sessionOf(() => {
      const list = state('list', z.array(listed), { read: () => stored })
      // 人には、すべて見える。ほかの呼び出し元には、持ち主が me のものだけ
      present(list, { name: '一覧', where: derived([callerHandle], ([who]) => (who.kind === 'person' ? null : z.object({ owner: z.literal('me') }))) })
      present(operation('remove', {
        input: z.object({ target: ref(listed, '対象'), reason: z.string().optional() }),
        changes: [list],
        run: (input) => { received.push(input) },
      }), { name: '削除' })
    }, caller)
    return { session, stored, received }
  }

  test('refTo は、ものの名前を x-entity-ref に入れた鍵を返す。状態を渡すと、ものを宣言して、それを指すように言う例外になる', () => {
    sessionOf(() => {
      const guide = '一覧の項目を指すには、項目の形を entity(名前, 形) で宣言して、状態のスキーマに置き、ref(もの, 表示名, ...条件) で、そのものを指します'
      assert.deepEqual(refTo(listed), { 'x-entity-ref': 'listed' })
      assert.throws(() => refTo(state('list', z.array(listed), { read: () => [] })), { message: `ref の1つ目には、もの（entity が返した値）を渡します（渡されたのは、状態 list）。${guide}` })
      assert.throws(() => ref(state('plain', z.array(item), { read: () => [] }), '対象'), { message: `ref の1つ目には、もの（entity が返した値）を渡します（渡されたのは、状態 plain）。${guide}` })
      // ものでも状態でもない値（ものとして宣言していない形、target、ただの値）
      for (const given of [item, target('outside'), { type: 'state', name: 'list' }, 'list', null]) {
        assert.throws(() => refTo(given), { message: `ref の1つ目には、もの（entity が返した値）を渡します。${guide}` })
      }
    })
  })

  test('独自キー x-ref を、じかに書くと、知らない鍵として、例外になる', () => {
    assert.throws(() => sessionOf(() => {
      state('list', z.array(item), { read: () => [] })
      operation('bad', { input: z.object({ target: z.string().meta({ 'x-ref': 'list' }) }), changes: [], run: () => {} })
    }), /operation bad の input の JSON Schema が読めません: #\/properties\/target の x-ref は知らない鍵です/)
  })

  test('describe は、入力の直下の x-entity-ref を、refs（ものの名前と、複数を指すか）で表す', () => {
    const view = viewOf(withRef().session, 'remove')

    assert.deepEqual(view.input.properties.target, { type: 'string', minLength: 1, title: '対象', 'x-entity-ref': 'listed' })
    // 第6版で変わった所: 前は { state: 'list', key: 'id' }（指す先の一覧の名前と、見分ける項目）。指す先の一覧は、表現の状態の形から読む（holdersOf）
    assert.deepEqual(view.refs, { target: { entity: 'listed', many: false } })
  })

  test('ID を渡して実行すると、run は作者の実体を受け取る', async () => {
    const { session, stored, received } = withRef()

    assert.deepEqual(await lastOf(session.invoke('remove', { target: 'a' })), { last: true, value: null })
    assert.equal(received[0].target, stored[0])
  })

  test('指した項目に依る条件は、関数の when では書けない（組み立てのときに、書き方を言う例外になる。項目を、ものにして、ref の条件に書く）', () => {
    assert.throws(() => sessionOf(() => {
      const list = state('list', z.array(listed), { read: items })
      operation('remove', { input: z.object({ target: ref(listed, '対象') }), when: ({ target: found }) => found.owner === 'me', changes: [list], run: () => {} })
    }), { message: 'operation remove の when は、derived です（関数では書けません。呼び出し元に依る条件は、derived([caller], …) で、指したものの条件は、ref の3つ目に書きます）' })
  })

  test('where で見えない項目と、一覧に無い ID は unresolved_reference になる', async () => {
    assert.equal((await lastOf(withRef(agent).session.invoke('remove', { target: 'b' }))).error.code, 'unresolved_reference')
    assert.equal((await lastOf(withRef().session.invoke('remove', { target: 'zzz' }))).error.code, 'unresolved_reference')
  })

  test('ものを指す入力が空文字列なら、ライブラリの検証で invalid_input になる', async () => {
    const element = await lastOf(withRef().session.invoke('remove', { target: '' }))

    assert.equal(element.error.code, 'invalid_input')
    assert.deepEqual(element.error.issues.map((issue) => issue.path), [['target']])
  })

  test('省ける、ものを指す項目を省くと、解決せずに実行し、run にその項目は届かない', async () => {
    /** @type {unknown[]} */
    const received = []
    const session = sessionOf(() => {
      const list = state('list', z.array(listed), { read: items })
      present(list, { name: '一覧' })
      present(operation('pick', { input: z.object({ target: ref(listed, '対象').optional() }), changes: [], run: (input) => { received.push(input) } }), { name: '選ぶ' })
    })

    await lastOf(session.invoke('pick'))
    await lastOf(session.invoke('pick', { target: 'b' }))

    assert.deepEqual(received, [{}, { target: { id: 'b', owner: 'you' } }])
  })

  // 第6版: 前は、ここに、状態を指す入力だけの例外（x-key の無い状態を指す、この app の state でない名前を指す、直下の配列の要素に書く）のテストがあった。
  // 指す先が状態でなくなったので、無くなった。見分ける項目の無いものは、宣言したときの例外で、直下の配列の要素は、複数のものを指す入力として書ける（app.entity.test.js）
  describe('書けない場所', () => {
    /** list を宣言したうえで、build の続きを書く */
    const declaring = (rest) => () => sessionOf(() => { rest(state('list', z.array(listed), { read: () => [] })) })

    test('入力の直下（と、直下の配列の要素）より深い場所に書くと、場所を言う例外になる', () => {
      assert.throws(declaring(() => {
        operation('bad', { input: z.object({ wrap: z.object({ target: ref(listed, '対象') }) }), changes: [], run: () => {} })
      }), { message: 'operation bad の input の #/properties/wrap/properties/target に x-entity-ref は書けません。書けるのは、入力の直下の項目か、直下の配列の要素だけです' })
    })

    test('state の schema と yields に書くと、場所を言う例外になる', () => {
      assert.throws(declaring(() => {
        state('other', z.object({ target: ref(listed, '対象') }), { read: () => ({}) })
      }), { message: 'state other の schema の #/properties/target に x-entity-ref は書けません。書けるのは、操作の input の直下の項目だけです' })
      assert.throws(declaring(() => {
        operation('bad', { changes: [], yields: ref(listed, '対象'), run: () => '' })
      }), /operation bad の yields の # に x-entity-ref は書けません/)
    })

    test('derived の入力の中で、状態を渡すと、宣言時ではなく解決時（describe・実行）に、同じ例外になる', async () => {
      const session = sessionOf(() => {
        const plain = state('plain', z.array(item), { read: () => [] })
        present(operation('bad', { input: derived([plain], () => z.object({ target: ref(plain, '対象') })), changes: [], run: () => {} }), { name: '壊れ' })
      })

      assert.throws(() => session.describe(), /ref の1つ目には、もの（entity が返した値）を渡します（渡されたのは、状態 plain）/)
      assert.equal((await lastOf(session.invoke('bad', { target: 'a' }))).error.code, 'failed')
    })
  })
})

describe('スキーマの宣言', () => {
  test('valibot の素のスキーマを書くと、宣言時に、jsonSchema が足りないと言う例外になる', () => {
    assert.throws(() => sessionOf(() => { state('a', v.string(), { read: () => '' }) }), /state a の schema のスキーマに '~standard'\.jsonSchema の input \/ output（Standard JSON Schema） がありません/)
  })

  test('JSON Schema に変換できないスキーマと、読める範囲の外のスキーマは、宣言時に例外になる', () => {
    assert.throws(() => sessionOf(() => { operation('a', { changes: [], yields: z.date(), run: () => {} }) }), /operation a の yields のスキーマを JSON Schema（output）に変換できません/)
    assert.throws(() => sessionOf(() => { operation('a', { input: z.object({ pair: z.tuple([z.string(), z.int()]) }), changes: [], run: () => {} }) }), /operation a の input の JSON Schema が読めません: #\/properties\/pair の prefixItems は読めません/)
  })

  test('知らない x- 鍵のあるスキーマは、宣言時に、場所と鍵の名前を言う例外になる', () => {
    assert.throws(() => sessionOf(() => { state('a', z.object({ status: z.enum(['x']).meta({ 'x-label': { x: 'X' } }) }), { read: () => ({}) }) }),
      /state a の schema の JSON Schema が読めません: #\/properties\/status の x-label は知らない鍵です/)
  })

  test('input の JSON Schema が項目の決まった object でないと、何が違うかを言う例外になる', () => {
    const declare = (input) => () => sessionOf(() => { operation('a', { input, changes: [], run: () => {} }) })

    assert.throws(declare(z.string()), /operation a の input は、JSON Schema が項目の決まった object になるスキーマ1つにします（渡されたスキーマは text）/)
    assert.throws(declare(z.array(z.object({ n: z.int() }))), /渡されたスキーマは list/)
    assert.throws(declare(z.record(z.string(), z.int())), /渡されたスキーマは record/)
    assert.throws(declare(z.object({ n: z.int() }).nullable()), /渡されたスキーマは optional/)
  })

  test('input に、項目ごとのスキーマの並び（以前の書き方）を渡すと、スキーマではないと言う例外になる', () => {
    assert.throws(() => sessionOf(() => { operation('a', { input: { n: z.int() }, changes: [], run: () => {} }) }), /operation a の input はスキーマではありません（'~standard' がありません）/)
  })

  test('名前の検査は、input の直下の項目名にだけ行う', () => {
    assert.throws(() => sessionOf(() => { operation('a', { input: z.object({ 'bad-name': z.string() }), changes: [], run: () => {} }) }), /operation a の input の項目の名前は、英小文字で始まる英数字にします: bad-name/)
    assert.doesNotThrow(() => sessionOf(() => { operation('a', { input: z.object({ outer: z.object({ 'inner-name': z.string() }) }), changes: [], run: () => {} }) }))
    assert.throws(() => sessionOf(() => { state('Bad', z.string(), { read: () => '' }) }), /state の名前は/)
  })

  test('describe の操作は、入力全体の JSON Schema・refs・結果の JSON Schema・changes・先に済ませる操作（first）・結果が項目である一覧（itemOf）を持ち、入力の無い操作の input は null になる', () => {
    const session = sessionOf(() => {
      const list = state('list', z.array(listed), { read: () => [] })
      present(operation('rename', {
        input: z.object({ target: ref(listed, '対象'), name: z.string().optional() }),
        changes: [list],
        yields: z.boolean(),
        run: () => true,
      }), { name: '改名', purpose: '名前を変える' })
      present(operation('clear', { changes: [list], run: () => {} }), { name: '消去' })
    })

    assert.deepEqual(viewOf(session, 'rename'), {
      type: 'operation',
      name: 'rename',
      text: { name: '改名', purpose: '名前を変える' },
      input: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { target: { type: 'string', minLength: 1, title: '対象', 'x-entity-ref': 'listed' }, name: { type: 'string' } },
        required: ['target'],
      },
      refs: { target: { entity: 'listed', many: false } },
      yields: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'boolean' },
      changes: [{ name: 'list', how: 'change' }],
      first: [],
      itemOf: null,
    })
    assert.deepEqual(viewOf(session, 'clear'), { type: 'operation', name: 'clear', text: { name: '消去', purpose: null }, input: null, refs: {}, yields: null, changes: [{ name: 'list', how: 'change' }], first: [], itemOf: null })
  })
})

describe('changes（操作が変える対象と、外から読み直すだけの状態）', () => {
  /**
   * 一覧の状態 list と feed、外の対象 outside を持ち、declare が返した changes の操作 act を present する。
   * @param {(subjects: { list: object, feed: object, outside: object }) => unknown} declare
   */
  const actWith = (declare) => sessionOf(() => {
    const list = state('list', z.array(item), { read: () => [] })
    const feed = state('feed', z.array(item), { read: () => [] })
    const outside = target('outside')
    present(operation('act', { changes: declare({ list, feed, outside }), run: () => {} }), { name: '行う' })
  })
  const changesOf = (declare) => viewOf(actWith(declare), 'act').changes

  describe('describe の形', () => {
    test('state と target をそのまま書くと、書いた順の { name, how: change } になる', () => {
      assert.deepEqual(changesOf(({ list, outside }) => [outside, list]), [{ name: 'outside', how: 'change' }, { name: 'list', how: 'change' }])
    })

    test('reread(state) と書いた項目は、how が reread になる', () => {
      assert.deepEqual(changesOf(({ feed }) => [reread(feed)]), [{ name: 'feed', how: 'reread' }])
    })

    test('そのままの項目と reread の項目を混ぜて書くと、書いた順のまま、項目ごとの how になる', () => {
      assert.deepEqual(
        changesOf(({ list, feed, outside }) => [reread(feed), outside, reread(list)]),
        [{ name: 'feed', how: 'reread' }, { name: 'outside', how: 'change' }, { name: 'list', how: 'reread' }],
      )
    })

    test('空の配列を書くと、空の配列になる', () => {
      assert.deepEqual(changesOf(() => []), [])
    })

    test('describe が返す changes は写しで、書き換えても次の describe に残らない', () => {
      const session = actWith(({ list, feed }) => [list, reread(feed)])
      const first = viewOf(session, 'act').changes
      first[1].how = 'change'
      first.pop()

      assert.deepEqual(viewOf(session, 'act').changes, [{ name: 'list', how: 'change' }, { name: 'feed', how: 'reread' }])
    })
  })

  describe('読むだけかの判定（isReadOnly）と、変える対象の名前（changedNames）', () => {
    const cases = [
      ['空の changes', () => [], true, []],
      ['読み直しの項目だけの changes', ({ list, feed }) => [reread(feed), reread(list)], true, []],
      ['変える項目だけの changes', ({ list, outside }) => [list, outside], false, ['list', 'outside']],
      ['変える項目と読み直しの項目が混ざった changes', ({ feed, outside }) => [reread(feed), outside], false, ['outside']],
    ]
    for (const [name, declare, readOnly, changed] of cases) {
      test(`${name} の操作は、isReadOnly が ${readOnly}、changedNames が [${changed.join(', ')}] になる`, () => {
        const view = viewOf(actWith(declare), 'act')

        assert.equal(isReadOnly(view), readOnly)
        assert.deepEqual(changedNames(view), changed)
      })
    }
  })

  describe('検査しないこと', () => {
    test('読み直しだけと宣言した操作の run が状態を変えても、断らずに実行し、宣言のとおり読むだけと判定する', async () => {
      let count = 0
      const session = sessionOf(() => {
        const counter = state('counter', z.int(), { read: () => count })
        present(counter, { name: '回数' })
        present(operation('bump', { changes: [reread(counter)], run: () => { count += 1 } }), { name: '増やす' })
      })

      assert.deepEqual(await lastOf(session.invoke('bump')), { last: true, value: null })
      assert.equal(session.read('counter').value, 1)
      assert.equal(isReadOnly(viewOf(session, 'bump')), true)
    })

    test('reread は app の build の外で呼んでも例外にならない（確かめるのは、書いた先の operation）', () => {
      assert.doesNotThrow(() => reread({ type: 'state', name: 'nowhere' }))
    })
  })

  describe('書けないもの（どの操作の changes の何番目かを言う例外になる）', () => {
    test('reread に target を渡すと、読む関数を持たないと言う例外になる', () => {
      assert.throws(
        () => actWith(({ list, outside }) => [list, reread(outside)]),
        { message: 'operation act の changes[1] の reread(…) には、この app の state を渡します（渡されたのは target outside）。読み直せるのは、読む関数を持つ state だけです' },
      )
    })

    test('reread に、この app のものでない値（別の app の state、ただのオブジェクト、文字列、reread の戻り値）を渡すと例外になる', () => {
      /** @type {object | undefined} */
      let foreign
      sessionOf(() => { foreign = state('feed', z.array(item), { read: () => [] }) })
      const message = 'operation act の changes[0] の reread(…) には、この app の state を渡します（渡されたのは この app で宣言していない値）。読み直せるのは、読む関数を持つ state だけです'

      assert.throws(() => actWith(() => [reread(foreign)]), { message })
      assert.throws(() => actWith(() => [reread({ type: 'state', name: 'feed' })]), { message })
      assert.throws(() => actWith(() => [reread('feed')]), { message })
      assert.throws(() => actWith(({ feed }) => [reread(reread(feed))]), { message })
    })

    test('reread に operation を渡すと例外になる', () => {
      assert.throws(() => sessionOf(() => {
        const other = operation('other', { changes: [], run: () => {} })
        operation('act', { changes: [reread(other)], run: () => {} })
      }), /operation act の changes\[0\] の reread\(…\) には、この app の state を渡します（渡されたのは operation other）/)
    })

    test('そのままの項目に、この app の state でも target でもない値（operation、別の app の state、名前の文字列）を書くと例外になる', () => {
      /** @type {object | undefined} */
      let foreign
      sessionOf(() => { foreign = state('feed', z.array(item), { read: () => [] }) })
      const message = 'operation act の changes[1] には、この app の state か target、または reread(state) を書きます'

      assert.throws(() => actWith(({ list }) => [list, foreign]), { message })
      assert.throws(() => actWith(({ list }) => [list, 'feed']), { message })
      assert.throws(() => sessionOf(() => {
        const list = state('list', z.array(item), { read: () => [] })
        const other = operation('other', { changes: [], run: () => {} })
        operation('act', { changes: [list, other], run: () => {} })
      }), { message })
    })

    test('同じ対象を、そのままで2回書くと、先に書いた位置も言う例外になる', () => {
      assert.throws(
        () => actWith(({ list, outside }) => [list, outside, list]),
        { message: 'operation act の changes[2] の list は、changes[0] にも書かれています。同じ対象は一度だけ書きます（変える対象は、そのまま書くだけにします）' },
      )
    })

    test('同じ状態を、そのままと reread の両方で書くと、順に関わらず例外になる', () => {
      assert.throws(() => actWith(({ feed }) => [feed, reread(feed)]), /operation act の changes\[1\] の feed は、changes\[0\] にも書かれています/)
      assert.throws(() => actWith(({ feed }) => [reread(feed), feed]), /operation act の changes\[1\] の feed は、changes\[0\] にも書かれています/)
    })

    test('同じ状態を reread で2回書くと例外になる', () => {
      assert.throws(() => actWith(({ feed, list }) => [reread(feed), list, reread(feed)]), /operation act の changes\[2\] の feed は、changes\[0\] にも書かれています/)
    })

    test('changes を配列にせず、項目を1つだけ渡すと例外になる', () => {
      const message = 'operation act には changes（state / target / reread(state) の配列）が必要です'

      assert.throws(() => actWith(({ list }) => list), { message })
      assert.throws(() => actWith(({ feed }) => reread(feed)), { message })
      assert.throws(() => actWith(() => undefined), { message })
    })
  })
})

describe('入力の検証', () => {
  /** 必須の count（1以上の整数）と、省ける note を持つ入力を、各ライブラリの本来の書き方で書いたもの */
  const libraries = [
    ['zod', z.object({ count: z.int().min(1), note: z.string().optional() })],
    ['valibot', toStandardJsonSchema(v.object({ count: v.pipe(v.number(), v.integer(), v.minValue(1)), note: v.optional(v.string()) }))],
    ['arktype', type({ count: 'number.integer >= 1', 'note?': 'string' })],
  ]
  for (const [library, input] of libraries) {
    describe(library, () => {
      const probing = () => {
        /** @type {unknown[]} */
        const received = []
        const session = sessionOf(() => { present(operation('take', { input, changes: [], run: (value) => { received.push(value) } }), { name: '取る' }) })
        return { session, received }
      }

      test('正しい入力は run に届き、省ける項目は省いて実行できる', async () => {
        const { session, received } = probing()

        assert.deepEqual(await lastOf(session.invoke('take', { count: 2 })), { last: true, value: null })
        assert.deepEqual(await lastOf(session.invoke('take', { count: 3, note: 'メモ' })), { last: true, value: null })
        assert.deepEqual(received, [{ count: 2 }, { count: 3, note: 'メモ' }])
      })

      test('不正な値と、必須の項目の省略は、項目名を先頭にした path の invalid_input になり、run は呼ばれない', async () => {
        const { session, received } = probing()

        for (const value of [{ count: 0 }, {}, { note: 'だけ' }]) {
          const refused = await lastOf(session.invoke('take', value))
          assert.equal(refused.error.code, 'invalid_input')
          assert.deepEqual(refused.error.issues.map((issue) => issue.path), [['count']])
        }
        assert.deepEqual(received, [])
      })

      test('宣言に無い項目は、ライブラリの挙動に関わらず invalid_input になり、run は呼ばれない', async () => {
        const { session, received } = probing()

        const refused = await lastOf(session.invoke('take', { count: 1, extra: true }))

        assert.deepEqual(refused.error, { code: 'invalid_input', message: '入力が正しくありません', issues: [{ path: ['extra'], message: '宣言されていない項目です' }] })
        assert.deepEqual(received, [])
      })
    })
  }

  test('省ける項目を渡さなくても、ライブラリが付けた既定値は run に届く', async () => {
    /** @type {unknown[]} */
    const received = []
    const session = sessionOf(() => {
      present(operation('go', { input: z.object({ note: z.string().optional(), size: z.int().default(3) }), changes: [], run: (input) => { received.push(input) } }), { name: '行く' })
    })

    await lastOf(session.invoke('go'))

    assert.deepEqual(received, [{ size: 3 }])
  })

  test('宣言に無い項目と不正な値が両方あると、両方を issues に並べる', async () => {
    const session = sessionOf(() => { present(operation('go', { input: z.object({ n: z.int({ error: '整数です' }) }), changes: [], run: () => {} }), { name: '行く' }) })

    const refused = await lastOf(session.invoke('go', { n: 'x', extra: 1 }))

    assert.deepEqual(refused.error.issues, [{ path: ['extra'], message: '宣言されていない項目です' }, { path: ['n'], message: '整数です' }])
  })

  test('入力の無い操作に項目を渡すと invalid_input になる', async () => {
    const session = sessionOf(() => { present(operation('go', { changes: [], run: () => {} }), { name: '行く' }) })

    assert.deepEqual(await lastOf(session.invoke('go')), { last: true, value: null })
    assert.deepEqual((await lastOf(session.invoke('go', { n: 1 }))).error.issues, [{ path: ['n'], message: '宣言されていない項目です' }])
  })

  test('項目名から値への対応でない入力は invalid_input になる', async () => {
    const session = sessionOf(() => { present(operation('go', { input: z.object({ n: z.int() }), changes: [], run: () => {} }), { name: '行く' }) })

    for (const input of [[1], 'n', null]) assert.equal((await lastOf(session.invoke('go', input))).error.code, 'invalid_input')
  })

  test('項目をまたぐ検査（入力全体への refine）が効き、path の無い issue は入力全体のものになる', async () => {
    let ran = 0
    const session = sessionOf(() => {
      const range = z.object({ from: z.int(), to: z.int() }).refine((value) => value.from <= value.to, { error: 'from は to 以下にします' })
      present(operation('scan', { input: range, changes: [], run: () => { ran += 1 } }), { name: '走査' })
    })

    assert.deepEqual(await lastOf(session.invoke('scan', { from: 1, to: 2 })), { last: true, value: null })
    const refused = await lastOf(session.invoke('scan', { from: 3, to: 2 }))

    assert.deepEqual(refused.error, { code: 'invalid_input', message: '入力が正しくありません', issues: [{ path: [], message: 'from は to 以下にします' }] })
    assert.equal(ran, 1)
  })

  test('入れ子の不正は、項目名に続けてライブラリの path を並べる', async () => {
    const session = sessionOf(() => {
      present(operation('save', { input: toStandardJsonSchema(v.object({ rows: v.array(v.object({ n: v.number() })) })), changes: [], run: () => {} }), { name: '保存' })
    })

    const refused = await lastOf(session.invoke('save', { rows: [{ n: 1 }, { n: 'x' }] }))

    assert.deepEqual(refused.error.issues.map((issue) => issue.path), [['rows', 1, 'n']])
  })

  test('validate が Promise を返すスキーマでも、検証を待ってから run を呼ぶ', async () => {
    /** @type {unknown[]} */
    const received = []
    const session = sessionOf(() => {
      const input = z.object({ name: z.string().refine(async (text) => text !== 'taken', { error: '使われています' }) })
      present(operation('register', { input, changes: [], yields: z.string(), run: ({ name }) => { received.push(name); return `ok:${name}` } }), { name: '登録' })
    })

    assert.deepEqual(await lastOf(session.invoke('register', { name: 'free' })), { last: true, value: 'ok:free' })
    const refused = await lastOf(session.invoke('register', { name: 'taken' }))
    assert.deepEqual(refused.error, { code: 'invalid_input', message: '入力が正しくありません', issues: [{ path: ['name'], message: '使われています' }] })
    assert.deepEqual((await lastOf(session.invoke('register', { name: 'free', extra: 1 }))).error.issues, [{ path: ['extra'], message: '宣言されていない項目です' }])
    assert.deepEqual(received, ['free'])
  })

  test('同期のスキーマだけなら、invoke を呼んだ時点で run まで済んでいる', () => {
    let ran = false
    const session = sessionOf(() => {
      present(operation('go', { input: z.object({ n: z.int() }), changes: [], run: () => { ran = true } }), { name: '行く' })
    })

    session.invoke('go', { n: 1 })

    assert.equal(ran, true)
  })
})

describe('読取と結果の整形', () => {
  test('状態の値は、宣言に無い項目と writeOnly の項目を落として返す', () => {
    const session = sessionOf(() => {
      const account = z.object({ user: z.string(), token: z.string().meta({ ...secret }) })
      present(state('account', account, { read: () => ({ user: 'u', token: 't', internal: 1 }) }), { name: 'アカウント' })
    })

    assert.deepEqual(session.read('account'), { ok: true, value: { user: 'u' } })
  })

  test('describe() の出力側の JSON Schema（状態の schema と操作の yields）には writeOnly の項目が無く、入力側には残る', async () => {
    const session = sessionOf(() => {
      const account = z.object({ user: z.string(), token: z.string().min(1).meta({ ...secret }) })
      present(state('account', account, { read: () => ({ user: 'u', token: 't' }) }), { name: 'アカウント' })
      present(state('accounts', derived([], () => z.array(account)), { read: () => [{ user: 'u', token: 't' }] }), { name: 'アカウントの一覧' })
      present(operation('login', { input: account, changes: [], yields: account, run: (input) => input }), { name: 'ログイン' })
    })

    const [accountView, accountsView, loginView] = session.describe()

    assert.deepEqual([Object.keys(accountView.schema.properties), accountView.schema.required], [['user'], ['user']])
    assert.deepEqual([Object.keys(accountsView.schema.items.properties), accountsView.schema.items.required], [['user'], ['user']])
    assert.deepEqual([Object.keys(loginView.yields.properties), loginView.yields.required], [['user'], ['user']])
    assert.deepEqual([Object.keys(loginView.input.properties), loginView.input.required], [['user', 'token'], ['user', 'token']])
    // 実際の出力の項目は、出力側のスキーマの項目と同じ
    assert.deepEqual(Object.keys((await lastOf(session.invoke('login', { user: 'u', token: 't' }))).value), Object.keys(loginView.yields.properties))
    assert.deepEqual(Object.keys(session.read('account').value), Object.keys(accountView.schema.properties))
  })

  test('操作の結果も、yields の宣言に無い項目を落とす', async () => {
    const session = sessionOf(() => {
      present(operation('make', { changes: [], yields: type({ id: 'string' }), run: () => ({ id: 'x', internal: 1 }) }), { name: '作る' })
    })

    assert.deepEqual(await lastOf(session.invoke('make')), { last: true, value: { id: 'x' } })
  })

  test('present していない名前と、相手に見せていない名前は、どちらも「ありません」になる', async () => {
    const session = sessionOf(() => {
      state('hidden', z.int(), { read: () => 1 })
      present(state('forPerson', z.int(), { read: () => 1 }), { name: '人向け', to: ['person'] })
      present(operation('forPersonOnly', { changes: [], run: () => {} }), { name: '人向けの操作', to: ['person'] })
    }, agent)

    assert.deepEqual(session.read('hidden'), { ok: false, error: { code: 'not_presented', message: 'その名前の状態はありません' } })
    assert.deepEqual(session.read('forPerson').error.code, 'not_presented')
    assert.deepEqual((await lastOf(session.invoke('forPersonOnly'))).error, { code: 'not_presented', message: 'その名前の操作はありません' })
    assert.deepEqual(session.describe(), [])
  })

  test('一覧でない状態に where（check）を付けると、読んだときに失敗になる', () => {
    const session = sessionOf(() => { present(state('one', z.int(), { read: () => 1 }), { name: '一つ', where: check('いつでも', () => true) }) })

    assert.deepEqual(session.read('one'), { ok: false, error: { code: 'failed', message: 'one は一覧状態ではないので where で絞り込めません' } })
  })

  test('where を関数で書くと、組み立てのときに、書き方を言う例外になる', () => {
    assert.throws(() => sessionOf(() => { present(state('list', z.array(item), { read: () => [] }), { name: '一覧', where: () => true }) }), {
      message: 'list の where は、関数では書けません。形を狭めたスキーマか、それを返す derived か、check(説明文, 関数) で書きます',
    })
  })

  test('操作が要素を出すたびに、subscribe した関数が呼ばれる', async () => {
    let notified = 0
    const session = sessionOf(() => {
      present(operation('steps', { changes: [], yields: z.int(), * run() { yield 1; return 2 } }), { name: '段階' })
    })
    const unsubscribe = session.subscribe(() => { notified += 1 })

    await lastOf(session.invoke('steps'))
    unsubscribe()
    await lastOf(session.invoke('steps'))

    assert.equal(notified, 2)
  })
})
