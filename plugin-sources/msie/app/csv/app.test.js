import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { shapeOf } from '../../core/index.js'
import { csv } from './app.js'

const person = { kind: 'person', client: null, identity: null }

const HEADER = 'id,name,quantity,price'
const VALID = `${HEADER}\nA1, りんご ,2,120.50\nB2,"茶, 特選",1,330.00\n`
const MAX_BYTES = 1_000_000

const lastOf = async (elements) => {
  let last
  for await (const element of elements) last = element
  return last
}

const connect = () => csv(undefined).connect(person)

/** 本文を取り込み、その時点の検証エラーの一覧を返す */
const problemsOf = async (text) => {
  const session = connect()
  await lastOf(session.invoke('import', { csv: text }))
  return session.read('problems').value
}

describe('csv アプリ', () => {
  describe('宣言', () => {
    test('検証と出力の操作、検証エラーと変換プレビューの状態が、present した順に並ぶ', () => {
      assert.deepEqual(connect().describe().map((view) => [view.type, view.name, view.text.name]), [
        ['operation', 'import', 'CSVを検証'],
        ['state', 'problems', '検証エラー'],
        ['state', 'rows', '変換プレビュー'],
        ['operation', 'export', 'CSVを出力'],
      ])
    })

    test('取込の入力は、複数行で、ファイルでも渡せる text/csv の文字列', () => {
      const [importView, exportView] = connect().describe().filter((view) => view.type === 'operation')

      assert.deepEqual(shapeOf(importView.input).fields, [{
        key: 'csv', required: true, writeOnly: false, itemKey: false,
        shape: { kind: 'text', label: 'CSV本文', multiline: true, mediaType: 'text/csv', secret: false, format: null, minLength: null, maxLength: null, pattern: null },
      }])
      assert.equal(exportView.input, null)
      assert.deepEqual(shapeOf(exportView.yields), { kind: 'text', label: null, multiline: false, mediaType: 'text/csv', secret: false, format: null, minLength: null, maxLength: null, pattern: null })
      assert.deepEqual(importView.changes, [{ name: 'rows', how: 'change' }, { name: 'problems', how: 'change' }])
      assert.deepEqual(exportView.changes, [])
    })

    test('変換プレビューの key は行の id で、検証エラーには key が無い', () => {
      const views = connect().describe()

      assert.deepEqual([views[2].name, views[2].key, views[1].name, views[1].key], ['rows', 'id', 'problems', null])
    })

    test('結果の件数と、行の項目には表示名が付いている', () => {
      const views = connect().describe()
      const labels = (jsonSchema) => shapeOf(jsonSchema).fields.map((field) => field.shape.label)

      assert.deepEqual(labels(views[0].yields), ['有効な行数', '検証エラー数'])
      assert.deepEqual(labels(views[2].schema.items), ['ID', '名前', '数量', '単価', '合計'])
      assert.deepEqual(labels(views[1].schema.items), ['行', '内容'])
    })
  })

  describe('取込', () => {
    test('有効なCSVを import すると、結果は件数だけで、中身は状態 rows として読める', async () => {
      const session = connect()

      assert.deepEqual(await lastOf(session.invoke('import', { csv: VALID })), { last: true, value: { rowCount: 2, problemCount: 0 } })
      assert.deepEqual(session.read('rows').value, [
        { id: 'A1', name: 'りんご', quantity: 2, price: '120.50', total: '241.00' },
        { id: 'B2', name: '茶, 特選', quantity: 1, price: '330.00', total: '330.00' },
      ])
      assert.deepEqual(session.read('problems').value, [])
    })

    test('見出しが違う、データ行が無い、列数が違うと、行番号付きの検証エラーになる', async () => {
      assert.deepEqual(await problemsOf('a,b\n'), [{ line: 1, message: `見出しは ${HEADER} が必要です` }, { line: 1, message: 'データ行が必要です' }])
      assert.deepEqual(await problemsOf(`${HEADER}\nA1,x,1\n`), [{ line: 2, message: '列数は4列です' }])
    })

    test('ID の重複、空の名前、式になる名前、数量と価格の形の誤りを、行ごとに報告する', async () => {
      const problems = await problemsOf(`${HEADER}\nA1,x,1,1.00\nA1, ,x,1\nB1,=SUM(1),1,1.00\n`)

      assert.deepEqual(problems, [
        { line: 3, message: 'ID「A1」は2行目と重複しています' },
        { line: 3, message: '名前が空です' },
        { line: 3, message: '数量は安全な非負整数です' },
        { line: 3, message: '価格は非負の小数2桁です' },
        { line: 4, message: '表計算で式として実行される名前は出力できません' },
      ])
    })

    test('閉じていない引用符は、その行が始まった行番号で報告する', async () => {
      assert.deepEqual((await problemsOf(`${HEADER}\nA1,"x,1,1.00\n`))[0], { line: 2, message: '引用符が閉じられていません' })
    })

    test('上限ちょうどのバイト数は受け付け、1バイトでも超えると invalid_input になって状態は変わらない', async () => {
      const session = connect()
      const sized = `${HEADER}\n`.padEnd(MAX_BYTES, 'x')
      assert.equal(new TextEncoder().encode(sized).length, MAX_BYTES)

      assert.equal('value' in await lastOf(session.invoke('import', { csv: sized })), true)
      const refused = await lastOf(session.invoke('import', { csv: `${sized}x` }))

      assert.deepEqual(refused.error, { code: 'invalid_input', message: '入力が正しくありません', issues: [{ path: ['csv'], message: '1000000バイト以下にしてください' }] })
    })

    test('文字数は上限以下でも、バイト数が超える本文は invalid_input になる', async () => {
      const refused = await lastOf(connect().invoke('import', { csv: 'あ'.repeat(400_000) }))

      assert.equal(refused.error.code, 'invalid_input')
    })

    test('文字列でない本文は invalid_input になる', async () => {
      assert.equal((await lastOf(connect().invoke('import', { csv: 1 }))).error.code, 'invalid_input')
      assert.equal((await lastOf(connect().invoke('import', {}))).error.code, 'invalid_input')
    })
  })

  describe('出力', () => {
    test('検証エラーの無い取込のあとで export すると、合計列を足した CRLF の CSV になる', async () => {
      const session = connect()
      await lastOf(session.invoke('import', { csv: VALID }))

      assert.equal(session.can('export'), true)
      assert.deepEqual(await lastOf(session.invoke('export')), {
        last: true,
        value: `${HEADER},total\r\nA1,りんご,2,120.50,241.00\r\nB2,"茶, 特選",1,330.00,330.00\r\n`,
      })
    })

    test('取込の前と、検証エラーのある取込のあとは、export できない', async () => {
      const session = connect()

      assert.equal(session.can('export'), false)
      assert.equal((await lastOf(session.invoke('export'))).error.code, 'unavailable')
      await lastOf(session.invoke('import', { csv: `${HEADER}\nA1,x,1\n` }))
      assert.equal(session.can('export'), false)
    })

    test('有効な行と、検証エラーのある行が混ざった CSV を取り込んだあとは、有効な行があっても、export できない', async () => {
      const session = connect()
      await lastOf(session.invoke('import', { csv: `${HEADER}\nA1,りんご,2,120.50\nB2,茶,many,330.00\n` }))

      assert.deepEqual([session.read('rows').value.length, session.read('problems').value.length, session.can('export')], [1, 1, false])
      assert.deepEqual((await lastOf(session.invoke('export'))).error, { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['import'] })
    })

    test('見出しだけの CSV や、空の CSV を取り込んだあとも、有効な行が無く検証エラーがあるので、export できない', async () => {
      for (const text of [`${HEADER}\n`, '']) {
        const session = connect()
        await lastOf(session.invoke('import', { csv: text }))

        assert.deepEqual([session.read('rows').value.length, session.read('problems').value.length > 0, session.can('export')], [0, true, false], JSON.stringify(text))
      }
    })

    test('export できるかは、取り込むたびに決まり直す（有効 → 検証エラーあり → 有効）', async () => {
      const session = connect()
      /** @type {boolean[]} */
      const seen = []
      for (const text of [VALID, `${HEADER}\nA1,x,1\n`, VALID]) {
        await lastOf(session.invoke('import', { csv: text }))
        seen.push(session.can('export'))
      }

      assert.deepEqual(seen, [true, false, true])
    })
  })

  describe('先に済ませる操作', () => {
    for (const kind of ['person', 'agent', 'machine']) {
      test(`${kind} が、取込の前に export を呼ぶと、unavailable のエラーに、先に済ませる操作として import が添えられる`, async () => {
        const session = csv(undefined).connect({ kind, client: null, identity: null })

        assert.deepEqual(await lastOf(session.invoke('export')), { last: true, error: { code: 'unavailable', message: 'いまはこの操作を実行できません', first: ['import'] } })
      })
    }

    test('検証エラーのある取込のあとに export を呼んでも、先に済ませる操作は import のまま', async () => {
      const session = connect()
      await lastOf(session.invoke('import', { csv: `${HEADER}\nA1,x,1\n` }))

      assert.deepEqual((await lastOf(session.invoke('export'))).error.first, ['import'])
    })

    test('export の表現は、先に済ませる操作として import を持ち、import の表現は、何も持たない', () => {
      assert.deepEqual(connect().describe().filter((view) => view.type === 'operation').map((view) => [view.name, view.first]), [['import', []], ['export', ['import']]])
    })
  })
})
