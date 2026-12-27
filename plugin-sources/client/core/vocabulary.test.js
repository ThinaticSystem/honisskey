/**
 * レンダラーごとの語彙（core/vocabulary.js）の仕様。語彙の宣言、印、歯止め、書き間違いの例外、語彙を知らない読み手。
 * 語彙の表は、束に 1 つなので、このファイルの語彙の名前は、ほかのテストと重ならないものにする（t で始める）
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, createHost, keyword, operation, present, shapeOf, state, vocabulary } from './index.js'
import { declaredVocabularies, extensionsOf, foreignPrefixes, withoutForeignMarks } from './vocabulary.js'

/** @param {import('zod').ZodType} schema @returns {import('./standard.js').JsonSchema} */
const json = (schema) => /** @type {never} */ (z.toJSONSchema(schema))
/** @param {() => unknown} work @returns {string} 例外の文言。例外にならなければ、その旨 */
const thrown = (work) => {
  try {
    work()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return '（例外にならない）'
}

const ICON = z.string().regex(/^(ti ti-[a-z0-9-]+|\p{Extended_Pictographic}\uFE0F?)$/u)
const tone = vocabulary('ttone', {
  id: 'urn:example:ttone:1',
  keywords: {
    icon: keyword(['operation', 'state', 'integer', 'text'], ICON),
    dense: keyword(['list'], z.boolean()),
    marks: keyword(['choice'], z.record(z.string(), z.enum(['dot', 'none']))),
  },
})

describe('語彙を宣言すると、鍵ごとに、印を作る関数が返る', () => {
  test('印は、鍵 x-<語彙の名前>-<鍵> を 1 つ持つ、ただの object（凍結済み）', () => {
    assert.deepEqual(tone.icon('ti ti-ear'), { 'x-ttone-icon': 'ti ti-ear' })
    assert.deepEqual(tone.dense(true), { 'x-ttone-dense': true })
    assert.equal(Object.isFrozen(tone.icon('🐰')), true)
    assert.deepEqual(Object.keys(tone), ['icon', 'dense', 'marks'])
  })

  test('スキーマのメタデータに展開して書いた印は、形の extensions（語彙の名前 → 鍵 → 値）に入る。null を許す項目は、外側にも、内側にも', () => {
    const shape = shapeOf(json(z.object({ count: z.int().meta({ title: '人数', ...tone.icon('ti ti-ear') }).nullable(), names: z.array(z.string()).meta({ ...tone.dense(true) }) })))
    assert.equal(shape.kind, 'object')
    const [count, names] = shape.kind === 'object' ? shape.fields : []
    assert.deepEqual(count.shape.extensions, { ttone: { icon: 'ti ti-ear' } })
    assert.deepEqual(count.shape.kind === 'optional' ? count.shape.inner.extensions : null, { ttone: { icon: 'ti ti-ear' } })
    assert.deepEqual(names.shape.extensions, { ttone: { dense: true } })
  })

  test('印の無い形は、extensions の鍵を持たない', () => {
    assert.deepEqual(shapeOf(json(z.boolean())), { kind: 'boolean', label: null })
  })

  test('present の options に展開して書いた印は、表現（describe）の extensions に入る。操作にも、状態にも', () => {
    const definition = app('vocabularyPresent', () => {
      const count = state('count', z.int(), { read: () => 1 })
      const reset = operation('reset', { changes: [count], run: () => {} })
      present(count, { name: '数', ...tone.icon('ti ti-ear') })
      present(reset, { name: '戻す', ...tone.icon('🐰') })
    })({})
    const views = definition.connect({ kind: 'person', client: null, identity: null }).describe()
    assert.deepEqual(views.map((view) => [view.name, view.extensions]), [['count', { ttone: { icon: 'ti ti-ear' } }], ['reset', { ttone: { icon: '🐰' } }]])
  })

  test('2 つの語彙が、同じ名前の鍵を持っても、1 つの項目に、並べて付く', () => {
    const other = vocabulary('tother', { id: 'urn:example:tother:1', keywords: { icon: keyword(['integer'], z.enum(['dot', 'none'])) } })
    const shape = shapeOf(json(z.int().meta({ ...tone.icon('ti ti-ear'), ...other.icon('dot') })))
    assert.deepEqual(shape.extensions, { ttone: { icon: 'ti ti-ear' }, tother: { icon: 'dot' } })
  })

  test('定義は、組み立てた束で宣言されていた語彙の、名前 → id を持つ', () => {
    const definition = app('vocabularyIds', () => {})({})
    assert.equal(definition.vocabularies?.ttone, 'urn:example:ttone:1')
    assert.deepEqual(definition.vocabularies, declaredVocabularies())
  })

  test('同じ名前を、同じ id で、もう 1 度宣言できる（同じモジュールが、2 回読み込まれたとき）。別の id なら、例外', () => {
    vocabulary('tsame', { id: 'urn:example:tsame:1', keywords: {} })
    vocabulary('tsame', { id: 'urn:example:tsame:1', keywords: {} })
    assert.throws(() => vocabulary('tsame', { id: 'urn:example:tsame:2', keywords: {} }), /vocabulary tsame は、別の id（urn:example:tsame:1）で、もう宣言されています/)
  })
})

describe('書き間違いは、組み立てのときに、位置を言う例外になる', () => {
  /** @param {(build: { count: import('./app.js').StateHandle, reset: import('./app.js').OperationHandle }) => void} presenting */
  const assembling = (presenting) => () => app('vocabularyMistake', () => {
    const count = state('count', z.int(), { read: () => 1 })
    presenting({ count, reset: operation('reset', { changes: [count], run: () => {} }) })
  })({})

  test('語彙に無い鍵（印を使わず、鍵をじかに書いて、綴りを誤った）', () => {
    assert.equal(thrown(() => shapeOf(json(z.object({ n: z.int().meta({ 'x-ttone-icn': 'ti ti-ear' }) })))),
      '#/properties/n の x-ttone-icn は、vocabulary ttone に無い鍵です（在る鍵は icon / dense / marks）')
    assert.equal(thrown(assembling(({ reset }) => { present(reset, { name: '戻す', 'x-ttone-icn': '🐰' }) })), 'reset の present の x-ttone-icn は、vocabulary ttone に無い鍵です（在る鍵は icon / dense / marks）')
  })

  test('値が、鍵の値の形に合わない（印を作るとき。鍵をじかに書いたときは、形を読むとき）', () => {
    assert.match(thrown(() => tone.icon('big red')), /^ttone\.icon\(…\) の値 "big red" は、鍵の値の形に合いません: /)
    assert.match(thrown(() => shapeOf(json(z.int().meta({ 'x-ttone-icon': 'big red' })))), /^# の x-ttone-icon の値 "big red" は、鍵の値の形に合いません: /)
    assert.match(thrown(() => tone.marks(/** @type {never} */ ({ home: 'star' }))), /鍵の値の形に合いません/)
  })

  test('その鍵を書けない場所', () => {
    assert.equal(thrown(() => shapeOf(json(z.array(z.string()).meta({ ...tone.icon('ti ti-ear') })))), '# の x-ttone-icon は、ここ（list）には書けません（書けるのは operation / state / integer / text）')
    assert.equal(thrown(() => shapeOf(json(z.record(z.string(), z.string()).meta({ ...tone.dense(true) })))), '# の x-ttone-dense は、ここ（語彙を書けない場所）には書けません（書けるのは list）')
    assert.equal(thrown(assembling(({ reset }) => { present(reset, { name: '戻す', ...tone.dense(true) }) })), 'reset の present の x-ttone-dense は、ここ（operation）には書けません（書けるのは list）')
  })

  test('present の、知らない鍵（綴りの誤り）と、読み込まれていない語彙の鍵', () => {
    assert.match(thrown(assembling(({ reset }) => { present(reset, /** @type {never} */ ({ name: '戻す', shortNam: '戻' })) })), /^reset の present に、知らない鍵 shortNam があります（読み込まれている語彙の鍵の頭は .*x-ttone-.*）$/)
    assert.match(thrown(assembling(({ reset }) => { present(reset, { name: '戻す', 'x-tnever-icon': 'a' }) })), /^reset の present に、知らない鍵 x-tnever-icon があります/)
    assert.match(thrown(() => shapeOf(json(z.string().meta({ 'x-tnever-icon': 'a' })))), /^# の x-tnever-icon は知らない鍵です（使える独自キーは .*。読み込まれている語彙の鍵の頭は .*x-ttone-.*）$/)
  })
})

describe('歯止め: 語彙で言えるのは、閉じた値の、見せ方の手がかりまで', () => {
  test('値の形が閉じていない鍵（自由な文字・数・配列・項目の決まった object・両端を留めていない pattern）は、宣言できない', () => {
    for (const [word, schema] of /** @type {[string, import('zod').ZodType][]} */ ([
      ['label', z.string()], ['width', z.number()], ['size', z.int()], ['names', z.array(z.enum(['a']))], ['box', z.object({ a: z.boolean() })], ['loose', z.string().regex(/ti-[a-z]+/)],
      ['texts', z.record(z.string(), z.string())],
    ])) {
      assert.match(thrown(() => vocabulary('tloose', { id: 'urn:example:tloose:1', keywords: { [word]: keyword(['operation'], schema) } })), /の値の形は、閉じた形/, word)
    }
  })

  test('閉じた形（選択肢・定数・真偽・両端を留めた pattern の文字・それらの対応・候補の並び）は、宣言できる', () => {
    vocabulary('tclosed', {
      id: 'urn:example:tclosed:1',
      keywords: {
        choice: keyword(['operation'], z.enum(['a', 'b'])), fixed: keyword(['operation'], z.literal('a')), flag: keyword(['operation'], z.boolean()),
        name: keyword(['operation'], z.string().regex(/^[a-z]+$/)), table: keyword(['choice'], z.record(z.string(), z.enum(['a']))), either: keyword(['operation'], z.union([z.boolean(), z.enum(['a'])])),
      },
    })
  })

  test('見た目・ARIA・部品の名前を書く鍵は、宣言できない', () => {
    for (const word of ['class', 'style', 'css', 'html', 'role', 'ariaLabel', 'aria', 'tag', 'part', 'element', 'component', 'Class']) {
      assert.match(thrown(() => vocabulary('tlook', { id: 'urn:example:tlook:1', keywords: { [word]: keyword(['operation'], z.enum(['a'])) } })), /は使えません/, word)
    }
  })

  test('語彙の名前は、小文字で始まる、小文字と数字。コアの独自キーの頭とは、重ねられない（コアの鍵と、読み違えない）', () => {
    for (const name of ['Misskey', 'my-kit', '1st', '']) assert.match(thrown(() => vocabulary(name, { id: 'urn:example:x:1', keywords: {} })), /は使えません/, name)
    // コアの独自キーの一覧は、知らない鍵の例外の文言から取る（コアに鍵を足して、語彙の側の表に足し忘れたら、ここで落ちる）
    const listed = /使える独自キーは (.*?)。/.exec(thrown(() => shapeOf({ type: 'string', 'x-unknown': true })))?.[1].split(' / ') ?? []
    assert.equal(listed.length >= 13, true)
    for (const key of listed) {
      const head = key.split('-')[1]
      assert.match(thrown(() => vocabulary(head, { id: 'urn:example:x:1', keywords: {} })), /コアの独自キーの頭/, key)
    }
  })

  test('id は、URI。書ける場所は、決まった集合から', () => {
    assert.match(thrown(() => vocabulary('tid', { id: 'not a uri', keywords: {} })), /id は、語彙と版を見分ける URI/)
    assert.match(thrown(() => vocabulary('tsite', { id: 'urn:example:tsite:1', keywords: { icon: keyword(/** @type {never} */ (['button']), z.boolean()) } })), /書ける場所は、.* から選びます（知らない場所: button）/)
    assert.match(thrown(() => vocabulary('tsite', { id: 'urn:example:tsite:1', keywords: { icon: keyword([], z.boolean()) } })), /書ける場所は/)
  })

  test('コアは、印を読まない: 印を付けても、できる・できない、断り、実行の結果、読んだ値は、変わらない', async () => {
    /** @param {boolean} marked */
    const build = (marked) => app(marked ? 'vocabularyMarked' : 'vocabularyPlain', () => {
      let total = 0
      const count = state('count', z.object({ total: z.int().meta(marked ? { ...tone.icon('ti ti-ear') } : {}) }), { read: () => ({ total }) })
      const add = operation('add', { input: z.object({ by: z.int().min(1).meta(marked ? { ...tone.icon('🐰') } : {}) }), changes: [count], run: ({ by }) => { total += by } })
      present(count, { name: '数', ...(marked ? tone.icon('ti ti-ear') : {}) })
      present(add, { name: '足す', ...(marked ? tone.icon('🐰') : {}) })
    })({})
    /** @param {boolean} marked */
    const observed = async (marked) => {
      const session = build(marked).connect({ kind: 'person', client: null, identity: null })
      const seen = [session.can('add', {}), JSON.stringify(session.refusal('add', {}))]
      for await (const element of session.invoke('add', { by: 0 })) seen.push(JSON.stringify(element))
      for await (const element of session.invoke('add', { by: 2 })) seen.push(JSON.stringify(element))
      seen.push(JSON.stringify(session.read('count')))
      return seen
    }
    assert.deepEqual(await observed(true), await observed(false))
  })
})

describe('語彙を知らない読み手は、印を無視する', () => {
  test('読む側が、宣言していない語彙と、版（id）の違う語彙の、鍵の頭が分かる', () => {
    assert.deepEqual(foreignPrefixes({ ttone: 'urn:example:ttone:1' }), [])
    assert.deepEqual(foreignPrefixes({ ttone: 'urn:example:ttone:2', tabsent: 'urn:example:tabsent:1' }), ['x-ttone-', 'x-tabsent-'])
    assert.deepEqual(foreignPrefixes(undefined), [])
  })

  test('その頭の鍵を、深さを問わず外す。外す鍵が無ければ、元の値のまま。記号の鍵は、残る', () => {
    const mark = Symbol('first')
    const view = { name: 'a', schema: { type: 'object', properties: { n: { anyOf: [{ type: 'integer', 'x-tabsent-icon': 'x', 'x-key': true }, { type: 'null' }] } } }, [mark]: ['b'] }
    const stripped = withoutForeignMarks(view, ['x-tabsent-'])
    assert.deepEqual(stripped, { name: 'a', schema: { type: 'object', properties: { n: { anyOf: [{ type: 'integer', 'x-key': true }, { type: 'null' }] } } }, [mark]: ['b'] })
    assert.equal(withoutForeignMarks(view, ['x-tnone-']), view)
    assert.deepEqual(extensionsOf({ 'x-tabsent-icon': 'x' }, 'integer', '#'), {}, '宣言していない語彙の鍵は、読まない')
  })

  /**
   * 別の束で組み立てられた定義の代わり: 表現のスキーマに、この束の知らない鍵を持ち、使っている語彙を言う定義。
   * @param {Readonly<Record<string, string>> | undefined} vocabularies
   */
  const foreign = (vocabularies) => {
    const inner = app('vocabularyForeign', () => {
      const count = state('count', z.object({ total: z.int().meta({ ...tone.icon('ti ti-ear') }) }), { read: () => ({ total: 1 }) })
      present(count, { name: '数' })
    })({})
    return Object.freeze({
      ...inner,
      ...(vocabularies === undefined ? { vocabularies: undefined } : { vocabularies }),
      connect: (/** @type {import('./app.js').Caller} */ caller) => {
        const session = inner.connect(caller)
        return Object.freeze({ ...session, describe: () => session.describe().map((view) => (view.type === 'state' ? { ...view, schema: { ...view.schema, 'x-tabsent-icon': 'star' } } : view)) })
      },
    })
  }
  /** 登録を受けて、表現の形を読むアダプター。読んだ形を、控える */
  const reading = () => {
    /** @type {import('./shape.js').Shape[]} */
    const shapes = []
    /** @type {import('./host.js').Adapter} */
    const adapter = {
      name: 'reader',
      available: () => true,
      mount: (definition) => { for (const view of definition.connect({ kind: 'person', client: null, identity: null }).describe()) if (view.type === 'state') shapes.push(shapeOf(view.schema)) },
    }
    return { adapter, shapes }
  }

  test('定義が「使っている」と言った語彙のうち、読む側が宣言していないものの印は、登録を受けた所で外れて、アダプターは、落ちずに読める。読む側も宣言している語彙の印は、残る', async () => {
    const { adapter, shapes } = reading()
    await createHost([adapter]).register(foreign({ ttone: 'urn:example:ttone:1', tabsent: 'urn:example:tabsent:1' }))
    assert.equal(shapes.length, 1)
    assert.equal(shapes[0].extensions, undefined)
    assert.deepEqual(shapes[0].kind === 'object' ? shapes[0].fields[0].shape.extensions : null, { ttone: { icon: 'ti ti-ear' } })
  })

  test('読む側が宣言している語彙でも、定義の言う版（id）が違えば、その語彙の印は、外れる（例外にしない）', async () => {
    const { adapter, shapes } = reading()
    await createHost([adapter]).register(foreign({ ttone: 'urn:example:ttone:9', tabsent: 'urn:example:tabsent:1' }))
    assert.equal(shapes[0].kind === 'object' ? shapes[0].fields[0].shape.extensions : null, undefined)
  })

  test('定義が言っていない語彙の鍵は、綴りの誤りとして、例外のまま', async () => {
    const { adapter } = reading()
    await assert.rejects(() => createHost([adapter]).register(foreign(undefined)), /# の x-tabsent-icon は知らない鍵です/)
  })

  test('語彙を使っていない定義と、同じ束の定義は、そのまま、アダプターへ渡る', async () => {
    /** @type {unknown[]} */
    const received = []
    const definition = app('vocabularySame', () => {})({})
    await createHost([{ name: 'keeper', available: () => true, mount: (given) => { received.push(given) } }]).register(definition)
    assert.equal(received[0], definition)
  })
})
