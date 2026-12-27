/**
 * 語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、導くもの2つ（排他な操作の組・この種類には無い操作）を、アダプターのテストで使う定義。
 * 図書室。本の一覧（外から読む。項目は、貸し出し中かを持つ）と、本の貸し出しの様子（本ごとに、あとから読む）、知らせの一覧（種類ごとに形が違う）。
 * 題材の機能ではなく、テストのための小さな定義。
 */
import { z } from 'zod'
import { after, app, operation, present, state, weight } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

/**
 * @typedef {object} World 外の世界
 * @property {string[]} calls 読む関数と、操作の run が、呼ばれた記録
 * @property {Set<string>} lent 貸し出し中の本の id
 */

/** @returns {World} */
export const worldOf = () => ({ calls: [], lent: new Set(['b2']) })

/**
 * 図書室。借りる（borrow）と返す（giveBack）は、貸し出し中かについての、排他な操作の組。返すは、確かめる。捨てる（discard）は、危険で、珍しい本だけ確かめる。
 * 知らせ（notice）は、種類ごとに形が違う。返事をする（answer）は、問い合わせの知らせにだけある。
 * @param {World} world
 * @param {{ listed?: boolean, discardable?: boolean }} [options] listed が偽なら、本の一覧の項目が、貸し出し中かを持たない（操作の前に、まだ分からない）。
 *   discardable が偽なら、捨てる操作が無い（本の一覧を変えると宣言した操作が、借りると返すだけになる）
 */
export const library = (world, { listed = true, discardable = true } = {}) => app('library', () => {
  const book = entity('book', fields({ id: id('本ID'), title: z.string().meta({ title: '題' }) }).meta({ title: '本' }), { name: (found) => `「${found.title}」` })
  const lending = entity(book, fields({ id: id('本ID'), lent: z.boolean().meta({ title: '貸し出し中' }) }))
  const listedBook = entity(book, fields({ id: id('本ID'), title: z.string().meta({ title: '題' }), lent: z.boolean().meta({ title: '貸し出し中' }) }).meta({ title: '本' }))
  const notice = entity('notice', z.discriminatedUnion('kind', [
    z.object({ id: id('知らせID'), kind: z.literal('inquiry'), text: z.string().meta({ title: '問い' }) }).meta({ title: '問い合わせ' }),
    z.object({ id: id('知らせID'), kind: z.literal('news'), text: z.string().meta({ title: '本文' }) }).meta({ title: 'お知らせ' }),
  ]).meta({ title: '知らせ' }))

  const books = state('books', z.array(listed ? listedBook : book), {
    pages: [after],
    read: async (_input, page) => {
      world.calls.push('books')
      return page.after === null ? ['b1', 'b2', 'b3'].map((bookId, index) => ({ id: bookId, title: `本${index + 1}`, ...(listed ? { lent: world.lent.has(bookId) } : {}) })) : []
    },
  })
  const lendingState = state('lending', lending, {
    input: fields({ book: ref(book, '本') }),
    read: async ({ book: pointed }) => {
      world.calls.push(`lending ${pointed.id}`)
      return { id: pointed.id, lent: world.lent.has(pointed.id) }
    },
  })
  const notices = state('notices', z.array(notice), {
    read: () => [{ id: 'n1', kind: /** @type {const} */ ('inquiry'), text: '開いていますか' }, { id: 'n2', kind: /** @type {const} */ ('news'), text: '休みます' }],
  })

  /** @param {unknown} pointed @returns {{ id: string, title: string }} 指した本 */
  const bookOf = (pointed) => /** @type {{ id: string, title: string }} */ (pointed)
  const borrow = operation('borrow', {
    input: fields({ book: ref(lending, '本', z.object({ lent: z.literal(false) })) }),
    changes: [lendingState, books],
    ensures: { book: z.object({ lent: z.literal(true) }) },
    run: (input) => {
      world.calls.push(`borrow ${bookOf(input.book).id}`)
      world.lent.add(bookOf(input.book).id)
    },
  })
  const giveBack = operation('giveBack', {
    input: fields({ book: ref(lending, '本', z.object({ lent: z.literal(true) })) }),
    changes: [lendingState, books],
    ensures: { book: z.object({ lent: z.literal(false) }) },
    confirm: '本を返しますか？',
    run: (input) => {
      world.calls.push(`giveBack ${bookOf(input.book).id}`)
      world.lent.delete(bookOf(input.book).id)
    },
  })
  const discard = !discardable ? null : operation('discard', {
    input: fields({ book: ref(book, '本'), reason: z.string().min(1).optional().meta({ title: '理由' }) }),
    changes: [books],
    confirm: (input) => (bookOf(input.book).id === 'b3' ? `珍しい本${bookOf(input.book).title}を捨てますか？` : null),
    run: (input) => { world.calls.push(`discard ${bookOf(input.book).id}`) },
  })
  const answer = operation('answer', {
    input: fields({ notice: ref(notice, '知らせ', z.object({ kind: z.literal('inquiry') })), text: z.string().min(1).meta({ title: '返事' }) }),
    changes: [],
    run: (input) => { world.calls.push(`answer ${/** @type {{ id: string }} */ (input.notice).id}`) },
  })

  present(books, { name: '本の一覧' })
  present(lendingState, { name: '貸し出しの様子' })
  present(notices, { name: '知らせ' })
  present(borrow, { name: '借りる', weight: weight.primary })
  present(giveBack, { name: '返す' })
  if (discard !== null) present(discard, { name: '捨てる', weight: weight.danger })
  present(answer, { name: '返事をする' })
})(undefined)
