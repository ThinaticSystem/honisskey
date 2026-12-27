/**
 * 種類ごとに形の違う項目の一覧に、続き（pages）を書けること（試し書き: 語の一式・段 3。通知の書き直しで要った）の仕様。
 * どの種類も、同じ名前の、見分ける項目を持てば、その項目を、続きの基準に使う。状態の表現の key は、前と同じ（種類ごとに形の違う項目の一覧は null）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { after, app, before, present, state } from './index.js'
import { entity, fields, id } from '../schema/zod.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/** @typedef {{ id: string, kind: 'news', text: string } | { id: string, kind: 'inquiry', from: string }} Notice */

/** @param {number} from @param {number} to @returns {Notice[]} 新しい順。偶数はお知らせ、奇数は問い合わせ */
const noticesBetween = (from, to) => Array.from({ length: from - to + 1 }, (_, index) => {
  const sequence = from - index
  const noticeId = `n${String(sequence).padStart(2, '0')}`
  return sequence % 2 === 0 ? { id: noticeId, kind: /** @type {const} */ ('news'), text: `知らせ${sequence}` } : { id: noticeId, kind: /** @type {const} */ ('inquiry'), from: `客${sequence}` }
})

/** @param {{ tell: ((change?: unknown) => void) | null }} world */
const board = (world) => app('board', () => {
  const notice = entity('boardNotice', z.discriminatedUnion('kind', [
    fields({ id: id('知らせID'), kind: z.literal('news'), text: z.string() }).meta({ title: 'お知らせ' }),
    fields({ id: id('知らせID'), kind: z.literal('inquiry'), from: z.string() }).meta({ title: '問い合わせ' }),
  ]))
  const all = noticesBetween(12, 1)
  const notices = state('notices', z.array(notice), {
    pages: [before, after],
    read: async (_input, page) => (page.after === null ? all.slice(0, 5) : all.slice(all.findIndex((one) => one.id === page.after) + 1).slice(0, 5)),
    watch: (_input, tell) => {
      world.tell = tell
      return () => { world.tell = null }
    },
  })
  present(notices, { name: '知らせ' })
})(undefined)

/** @param {unknown} value @returns {string[]} */
const idsOf = (value) => /** @type {{ id: string }[]} */ (value).map((one) => one.id)

describe('種類ごとに形の違う項目の一覧の、続き', () => {
  test('どの種類も、同じ名前の、見分ける項目を持てば、pages を書けて、続きの基準は、その項目の値になる', async () => {
    const session = board({ tell: null }).connect(alpha)

    const first = await session.load('notices')
    const second = await session.load('notices', {}, { after: 'n08' })

    assert.deepEqual([first.ok && idsOf(first.value), first.ok && first.next], [['n12', 'n11', 'n10', 'n09', 'n08'], { before: 'n12', after: 'n08' }])
    assert.deepEqual(second.ok && idsOf(second.value), ['n07', 'n06', 'n05', 'n04', 'n03'])
    assert.deepEqual(idsOf(session.loaded('notices').value), noticesBetween(12, 3).map((one) => one.id))
  })

  test('先頭の手前に届いた項目（tell({ before })）は、種類が違っても、見分ける項目で重なりを除いて、足される', async () => {
    const world = { tell: /** @type {((change?: unknown) => void) | null} */ (null) }
    const session = board(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('notices')

    world.tell?.({ before: [{ id: 'n13', kind: 'inquiry', from: '客13' }, { id: 'n12', kind: 'news', text: '知らせ12' }] })

    assert.deepEqual([idsOf(session.loaded('notices').value).slice(0, 3), session.loaded('notices').arrived], [['n13', 'n12', 'n11'], 1])
  })

  test('状態の表現の key は、前と同じく null（種類ごとに形の違う項目の一覧は、表現では、見分ける項目を持たない）', () => {
    const view = board({ tell: null }).connect(alpha).describe().find((found) => found.name === 'notices')

    assert.equal(view?.type === 'state' && view.key, null)
  })

  test('種類ごとに、見分ける項目の名前が違う一覧には、pages を書けない（組み立てのときの例外）', () => {
    const assemble = app('mixed', () => {
      const mixed = z.discriminatedUnion('kind', [
        fields({ id: id('ID'), kind: z.literal('a') }),
        fields({ code: id('符号'), kind: z.literal('b') }),
      ])
      present(state('mixedList', z.array(mixed), { pages: [after], read: async () => [] }), { name: '混ざった一覧' })
    })

    assert.throws(() => assemble(undefined), /state mixedList の pages は、見分ける項目（x-key）を持つ一覧にだけ書けます/)
  })
})
