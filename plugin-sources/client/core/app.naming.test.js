/**
 * ものの呼び名（entity の name）と、空のときの文（present の empty）の仕様。
 * 呼び名は、作者の関数を、コアが呼んで、文字にして運ぶ（セッションの nameOf。アダプターは、関数を見ない）。
 * ものの種類の表示名は、ものの形のスキーマの title を読む（呼び名を宣言したものだけ、表現の refs の label に出る）。
 * 空のときの文は、表現（describe）の状態の empty に出る（書いていなければ、鍵ごと無い）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, derived, operation, present, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/**
 * 掲示板。貼り紙（呼び名は、書いた人と、本文の頭）と、画びょう（呼び名を宣言していない）。
 * @param {{ language?: 'ja' | 'en' }} [options]
 */
const board = app('board', (/** @type {{ language?: 'ja' | 'en' } | undefined} */ { language = 'ja' } = {}) => {
  const poster = entity('namedPoster', fields({ id: id('貼り紙ID'), by: z.string().meta({ title: '書いた人' }), text: z.string().meta({ title: '本文' }) }).meta({ title: '貼り紙' }), {
    name: (found) => `${found.by}「${found.text.slice(0, 4)}」`,
  })
  const pin = entity('plainPin', fields({ id: id('画びょうID') }).meta({ title: '画びょう' }))
  const chosen = state('language', z.string(), { read: () => language })
  const posters = state('posters', z.array(poster), { read: () => [] })
  const pins = state('pins', z.array(pin), { read: () => [] })
  const plain = state('plain', z.array(pin), { read: () => [] })

  present(posters, { name: '貼り紙', empty: derived([chosen], ([now]) => (now === 'en' ? 'No posters' : '貼り紙はありません')) })
  present(pins, { name: '画びょう', empty: '画びょうはありません' })
  present(plain, { name: '文なし' })
  present(operation('remove', { input: fields({ poster: ref(poster, '貼り紙'), pin: ref(pin, '画びょう') }), changes: [], run: () => {} }), { name: 'はがす' })
})

/** @param {import('./app.js').Session} session @param {string} name */
const stateView = (session, name) => {
  const view = session.describe().find((found) => found.name === name)
  assert.ok(view?.type === 'state')
  return view
}

describe('ものの呼び名', () => {
  describe('基本', () => {
    test('セッションの nameOf は、作者の関数を呼んで、呼び名を、文字で返す', () => {
      const session = board(undefined).connect(alpha)

      assert.equal(session.nameOf('namedPoster', { id: 'p1', by: 'アリス', text: 'あしたは休みです' }), 'アリス「あしたは」')
    })

    test('呼び名を宣言していないものは、null', () => {
      const session = board(undefined).connect(alpha)

      assert.equal(session.nameOf('plainPin', { id: 'x' }), null)
      assert.equal(session.nameOf('unknownThing', { id: 'x' }), null)
    })
  })

  describe('通常', () => {
    test('表現（describe）の、ものを指す入力（refs）は、呼び名を宣言したものにだけ、種類の表示名（形の title）を label に持つ', () => {
      const view = board(undefined).connect(alpha).describe().find((found) => found.name === 'remove')

      assert.deepEqual(view?.type === 'operation' && view.refs, { poster: { entity: 'namedPoster', many: false, label: '貼り紙' }, pin: { entity: 'plainPin', many: false } })
    })

    test('同じものの別の形に書いた name は、あとに書いたものが使われる', () => {
      const base = entity('renamedThing', fields({ id: id('ID'), a: z.string() }), { name: (found) => `前 ${found.a}` })
      entity(base, fields({ id: id('ID'), a: z.string() }), { name: (found) => `後 ${found.a}` })
      const session = board(undefined).connect(alpha)

      assert.equal(session.nameOf('renamedThing', { id: 'x', a: 'いろは' }), '後 いろは')
    })
  })

  describe('特殊', () => {
    test('文字でない値を返したら、文字にする。空の文字・null・undefined を返したら、呼び名なし（null）', () => {
      entity('oddlyNamed', fields({ id: id('ID'), value: z.unknown() }), { name: (found) => /** @type {string} */ (found.value) })
      const session = board(undefined).connect(alpha)

      assert.deepEqual(
        [5, '', null, undefined].map((value) => session.nameOf('oddlyNamed', { id: 'x', value })),
        ['5', null, null, null],
      )
    })

    test('同じ名前のものを、2つの app が、別の呼び名で宣言しても、混ざらない（呼び名は、宣言した app が持つ）', () => {
      /** @param {string} prefix */
      const shop = (prefix) => app('shop', () => {
        present(state('goods', z.array(entity('sharedGood', fields({ id: id('ID') }), { name: (found) => `${prefix} ${found.id}` })), { read: () => [] }), { name: '品' })
      })(undefined).connect(alpha)
      const [east, west] = [shop('東'), shop('西')]

      assert.deepEqual([east.nameOf('sharedGood', { id: 'g1' }), west.nameOf('sharedGood', { id: 'g1' })], ['東 g1', '西 g1'])
    })

    test('ものの値が object でなければ、関数を呼ばずに、null', () => {
      const session = board(undefined).connect(alpha)

      assert.deepEqual([session.nameOf('namedPoster', 'p1'), session.nameOf('namedPoster', null), session.nameOf('namedPoster', ['p1'])], [null, null, null])
    })
  })

  describe('異常', () => {
    test('作者の関数が例外を投げても、nameOf は、例外にせず、null を返す（呼び名で、読むことや実行を止めない）', () => {
      const session = board(undefined).connect(alpha)

      assert.equal(session.nameOf('namedPoster', { id: 'p1', by: 'アリス' }), null)
    })

    test('name に、関数でないものを書くと、ものを宣言した所で例外', () => {
      assert.throws(() => entity('wronglyNamed', fields({ id: id('ID') }), { name: /** @type {never} */ ('題') }), /entity wronglyNamed の name は、ものの値を受け取って、呼び名を返す関数です/)
    })
  })
})

describe('空のときの文（present の empty）', () => {
  describe('基本', () => {
    test('文字で書いた文は、表現（describe）の状態の empty に、そのまま出る', () => {
      assert.equal(stateView(board(undefined).connect(alpha), 'pins').empty, '画びょうはありません')
    })

    test('書いていない状態の表現は、empty の鍵を持たない', () => {
      assert.equal('empty' in stateView(board(undefined).connect(alpha), 'plain'), false)
    })
  })

  describe('通常', () => {
    test('derived で書いた文は、読むたびに、依存先の値で決まる', () => {
      assert.equal(stateView(board({ language: 'ja' }).connect(alpha), 'posters').empty, '貼り紙はありません')
      assert.equal(stateView(board({ language: 'en' }).connect(alpha), 'posters').empty, 'No posters')
    })
  })

  describe('異常: 宣言の誤り（組み立てのときの例外）', () => {
    test('操作の present に書いた', () => {
      assert.throws(() => app('wrong', () => {
        present(operation('act', { changes: [], run: () => {} }), { name: 'する', empty: 'ありません' })
      })(undefined), /act は状態ではないので empty（空のときの文）を指定できません/)
    })

    test('文字でも derived でもないものを書いた', () => {
      assert.throws(() => app('wrong', () => {
        present(state('list', z.array(z.string()), { read: () => [] }), { name: '一覧', empty: /** @type {never} */ (5) })
      })(undefined), /list の empty は文字列か derived です/)
    })
  })
})
