/**
 * 実行の前の確かめ（operation の confirm）と、操作の重み（present の weight）の仕様。試し書き: 語の一式・段 2。
 * 確かめを宣言した操作は、確かめ済みの印（Session の invoke の3つ目の confirmed）なしで呼ぶと、実行せずに、問いの文を付けた断り（confirmation_required）を返す。
 * 重みは、コアの定数（weight.primary・weight.danger）で書き、表現（describe）に載る。危険は、確かめとは別。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { CONFIRMATION_REQUIRED, app, caller, derived, operation, present, state, weight } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @param {import('./app.js').InvokeOptions} [options] */
async function finish(session, name, input = {}, options = undefined) {
  let last = null
  for await (const element of session.invoke(name, input, options)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('./app.js').Element} element */
const errorOf = (element) => ('error' in element ? element.error : null)

/**
 * 棚。本を捨てる操作（discard）を、渡された confirm で宣言する。
 * @param {unknown} confirm 操作の confirm に書くもの（undefined なら、書かない）
 * @param {{ weight?: unknown, polite?: () => boolean }} [options] weight は、present の weight に書くもの。polite は、問いの文を変える状態の値
 */
const shelfOf = (confirm, options = {}) => {
  /** @type {string[]} */
  const calls = []
  /** @type {{ handle: import('./app.js').OperationHandle | null }} */
  const inner = { handle: null }
  const definition = app('shelf', () => {
    const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }), rare: z.boolean().meta({ title: '珍しい' }) }))
    const books = state('books', z.array(book), { read: () => [{ id: 'b1', title: '本1', rare: false }, { id: 'b2', title: '本2', rare: true }] })
    const polite = state('polite', z.boolean(), { read: options.polite ?? (() => false) })
    const discard = operation('discard', {
      input: fields({ book: ref(book, '本'), reason: z.string().min(1).optional() }),
      changes: [books],
      ...(confirm === undefined ? {} : { confirm: /** @type {never} */ (typeof confirm === 'function' && confirm.length === 2 ? confirm(polite, derived) : confirm) }),
      run: (input) => { calls.push(`discard ${/** @type {{ id: string }} */ (input.book).id}`) },
    })
    inner.handle = discard
    present(books, { name: '本' })
    present(polite, { name: '丁寧に聞くか' })
    present(discard, { name: '捨てる', ...(options.weight === undefined ? {} : { weight: /** @type {never} */ (options.weight) }) })
  })(undefined)
  return { calls, session: definition.connect(alpha), handle: () => /** @type {import('./app.js').OperationHandle} */ (inner.handle) }
}

/** @param {import('./app.js').Session} session @returns {import('./app.js').OperationView} */
function discardView(session) {
  const view = session.describe().find((candidate) => candidate.name === 'discard')
  assert.ok(view?.type === 'operation')
  return view
}

describe('実行の前の確かめ（confirm）', () => {
  describe('基本', () => {
    test('確かめを宣言した操作は、印なしで呼ぶと、実行せずに、問いの文を付けて断る。種類は confirmation_required', async () => {
      const { session, calls } = shelfOf('この本を捨てますか？')

      const asked = await finish(session, 'discard', { book: 'b1' })

      assert.equal(CONFIRMATION_REQUIRED, 'confirmation_required')
      assert.deepEqual(asked, { last: true, error: { code: 'confirmation_required', message: '実行の前に、確かめが要ります', question: 'この本を捨てますか？' } })
      assert.deepEqual(calls, [])
    })

    test('確かめ済みの印（confirmed）を付けて呼ぶと、実行する', async () => {
      const { session, calls } = shelfOf('この本を捨てますか？')

      const done = await finish(session, 'discard', { book: 'b1' }, { confirmed: true })

      assert.deepEqual(done, { last: true, value: null })
      assert.deepEqual(calls, ['discard b1'])
    })

    test('確かめを宣言していない操作は、印が無くても、実行する（前と同じ）。表現に、confirm の鍵は無い', async () => {
      const { session, calls } = shelfOf(undefined)

      const done = await finish(session, 'discard', { book: 'b1' })

      assert.deepEqual(done, { last: true, value: null })
      assert.deepEqual(calls, ['discard b1'])
      assert.equal(Object.hasOwn(discardView(session), 'confirm'), false)
    })
  })

  describe('通常: 問いの文の書き方', () => {
    test('文字で書いた問いは、表現（describe）の confirm に、そのまま載る', () => {
      const { session } = shelfOf('この本を捨てますか？')

      assert.deepEqual(discardView(session).confirm, { question: 'この本を捨てますか？' })
    })

    test('derived で書いた問いは、呼んだ時点の、状態の値で決まる', async () => {
      let polite = false
      const { session } = shelfOf((/** @type {import('./app.js').StateHandle} */ handle, /** @type {typeof derived} */ derive) => derive([handle], ([asked]) => (asked ? 'この本を、捨ててもよろしいですか？' : '捨てますか？')), { polite: () => polite })

      const plain = errorOf(await finish(session, 'discard', { book: 'b1' }))?.question
      polite = true
      const kind = errorOf(await finish(session, 'discard', { book: 'b1' }))?.question

      assert.deepEqual([plain, kind], ['捨てますか？', 'この本を、捨ててもよろしいですか？'])
      assert.deepEqual(discardView(session).confirm, { question: 'この本を、捨ててもよろしいですか？' })
    })

    test('関数で書いた問いは、検証と解決を済ませた入力（指したものの実体）を受け取る。表現では「入力による」', async () => {
      const { session } = shelfOf((/** @type {{ book: { title: string } }} */ input) => `「${input.book.title}」を捨てますか？`)

      const asked = await finish(session, 'discard', { book: 'b2' })

      assert.equal(errorOf(asked)?.question, '「本2」を捨てますか？')
      assert.deepEqual(discardView(session).confirm, { byInput: true })
    })

    test('関数が null を返したら、確かめない（印が無くても、実行する）', async () => {
      const { session, calls } = shelfOf((/** @type {{ book: { rare: boolean } }} */ input) => (input.book.rare ? '珍しい本です。捨てますか？' : null))

      const plain = await finish(session, 'discard', { book: 'b1' })
      const rare = await finish(session, 'discard', { book: 'b2' })

      assert.deepEqual(plain, { last: true, value: null })
      assert.equal(errorOf(rare)?.question, '珍しい本です。捨てますか？')
      assert.deepEqual(calls, ['discard b1'])
    })
  })

  describe('通常: ほかの確かめとの順', () => {
    test('入力の不正・指す先が無い、は、確かめより先に断る（断られる呼び出しに、確かめを求めない）', async () => {
      const { session } = shelfOf('この本を捨てますか？')

      const invalid = await finish(session, 'discard', { book: 'b1', reason: '' })
      const missing = await finish(session, 'discard', { book: 'b9' })

      assert.deepEqual([errorOf(invalid)?.code, errorOf(missing)?.code], ['invalid_input', 'unresolved_reference'])
    })

    test('実行できるか（can）と、いま呼ぶと返る断り（refusal）は、確かめを数えない', () => {
      const { session } = shelfOf('この本を捨てますか？')

      assert.deepEqual([session.can('discard', { book: 'b1' }), session.refusal('discard', { book: 'b1' })], [true, null])
    })

    test('印を付けても、ほかの確かめは、同じに行う（条件に合わなければ、断る）', async () => {
      const { session, calls } = shelfOf('この本を捨てますか？')

      const missing = await finish(session, 'discard', { book: 'b9' }, { confirmed: true })

      assert.equal(errorOf(missing)?.code, 'unresolved_reference')
      assert.deepEqual(calls, [])
    })
  })

  describe('特殊', () => {
    test('アプリ内部からの呼び出し（handle.invoke）は、確かめない', async () => {
      const { handle, calls } = shelfOf('この本を捨てますか？')

      const done = await handle().invoke({ book: 'b1' })

      assert.deepEqual(done, { last: true, value: null })
      assert.deepEqual(calls, ['discard b1'])
    })

    test('確かめの断りは、変更の通知を出さない（何も変えていない）', async () => {
      const { session } = shelfOf('この本を捨てますか？')
      let notified = 0
      session.subscribe(() => { notified += 1 })

      await finish(session, 'discard', { book: 'b1' })

      assert.equal(notified, 0)
    })
  })

  describe('異常', () => {
    test('confirm が、文字でも derived でも関数でもなければ、組み立てのときの例外。空の文字も', () => {
      assert.throws(() => shelfOf(5), /operation discard の confirm は、問いの文（空でない文字か、derived）か、入力を受けて、問いの文か null を返す関数です/)
      assert.throws(() => shelfOf(''), /operation discard の confirm は、/)
      assert.throws(() => shelfOf(true), /operation discard の confirm は、/)
    })

    test('呼び出し元（caller）に依る derived は、書けない', () => {
      assert.throws(() => shelfOf((/** @type {unknown} */ _handle, /** @type {typeof derived} */ derive) => derive([caller], ([who]) => `${String(who.identity)} さん、捨てますか？`)), /operation discard の confirm に、caller に依る derived は書けません/)
    })

    test('関数が、文字でも null でもないものを返したら、実行せずに、failed で断る', async () => {
      const { session, calls } = shelfOf(() => 5)

      const refused = await finish(session, 'discard', { book: 'b1' })

      assert.deepEqual(errorOf(refused), { code: 'failed', message: 'operation discard の confirm は、問いの文（空でない文字）か null を返します' })
      assert.deepEqual(calls, [])
    })

    test('関数が失敗したら、実行せずに、failed で断る', async () => {
      const { session, calls } = shelfOf(() => { throw new Error('聞けません') })

      assert.deepEqual(errorOf(await finish(session, 'discard', { book: 'b1' })), { code: 'failed', message: '聞けません' })
      assert.deepEqual(calls, [])
    })
  })
})

describe('操作の重み（weight）', () => {
  describe('基本', () => {
    test('present に書いた重みは、表現（describe）の weight に載る。主は primary、危険は danger', () => {
      assert.equal(discardView(shelfOf(undefined, { weight: weight.danger }).session).weight, 'danger')
      assert.equal(discardView(shelfOf(undefined, { weight: weight.primary }).session).weight, 'primary')
    })

    test('書かなければ、表現に、weight の鍵は無い（前と同じ）', () => {
      assert.equal(Object.hasOwn(discardView(shelfOf(undefined).session), 'weight'), false)
    })
  })

  describe('通常', () => {
    test('危険は、確かめとは別。危険と書いても、確かめは求めない', async () => {
      const { session, calls } = shelfOf(undefined, { weight: weight.danger })

      assert.deepEqual(await finish(session, 'discard', { book: 'b1' }), { last: true, value: null })
      assert.deepEqual(calls, ['discard b1'])
    })
  })

  describe('異常', () => {
    test('文字列では書けない（コアの定数で書く）', () => {
      assert.throws(() => shelfOf(undefined, { weight: 'danger' }), /discard の weight には、weight の値（weight\.primary か weight\.danger）を渡します（文字列では書けません）/)
    })

    test('状態の present には書けない', () => {
      assert.throws(() => app('wrong', () => {
        present(state('flag', z.boolean(), { read: () => true }), { name: '印', weight: weight.primary })
      })(undefined), /flag は操作ではないので weight（重み）を指定できません/)
    })
  })
})
