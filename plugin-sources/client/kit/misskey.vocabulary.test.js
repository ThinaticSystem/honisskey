/**
 * Misskey の語彙（kit/misskey/vocabulary.js）と、絵文字の絵の場所（kit/misskey/mark.js の twemojiPath）。
 * 語彙のファイルは、DOM も、部品も読み込まない（Node で、そのまま読める）
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present, shapeOf, state } from 'msie'
import { twemojiPath } from './misskey/mark.js'
import { AVATAR_MARKS_MAX, avatarMarksOf, spawnPicker } from './misskey/avatar-mark.js'
import { avatarMarkOf, iconOf, iconsOf, misskey } from './misskey/vocabulary.js'

describe('Misskey の語彙', () => {
  test('icon は、本家の書体の絵の名前（ti ti-…）か、絵文字 1 つ。ほかの文字は、印を作るときに断る', () => {
    assert.deepEqual(misskey.icon('ti ti-microphone'), { 'x-misskey-icon': 'ti ti-microphone' })
    assert.deepEqual(misskey.icon('🐰'), { 'x-misskey-icon': '🐰' })
    assert.deepEqual(misskey.icon('❤️'), { 'x-misskey-icon': '❤️' })
    const values = ['microphone', 'ti-microphone', 'ti ti-microphone big', '🐰🐶', 'red', '', 'ti ti-Mic', '<i>']
    for (const value of values) assert.throws(() => misskey.icon(value), /鍵の値の形に合いません/, value)
  })

  test('icons は、選択肢の値から、絵の名前への対応', () => {
    assert.deepEqual(misskey.icons({ home: 'ti ti-home', followers: 'ti ti-lock' }), { 'x-misskey-icons': { home: 'ti ti-home', followers: 'ti ti-lock' } })
    assert.throws(() => misskey.icons({ home: 'house' }), /鍵の値の形に合いません/)
  })

  test('項目に付けた印は、形の extensions から、操作に付けた印は、表現の extensions から、読む関数（iconOf・iconsOf）で読める。付いていなければ、null と、空', () => {
    const shape = shapeOf(/** @type {never} */ (z.toJSONSchema(z.object({
      count: z.int().meta({ ...misskey.icon('ti ti-ear') }).nullable(),
      scope: z.enum(['home', 'followers']).meta({ ...misskey.icons({ home: 'ti ti-home' }) }),
      plain: z.string(),
    }))))
    const [count, scope, plain] = shape.kind === 'object' ? shape.fields.map((field) => field.shape) : []
    assert.deepEqual([iconOf(count), iconOf(plain), iconsOf(scope), iconsOf(plain)], ['ti ti-ear', null, { home: 'ti ti-home' }, {}])
    const definition = app('misskeyVocabulary', () => {
      const total = state('total', z.int(), { read: () => 0 })
      const reset = operation('reset', { changes: [total], run: () => {} })
      present(reset, { name: '戻す', ...misskey.icon('🤐') })
    })({})
    const [view] = definition.connect({ kind: 'person', client: null, identity: null }).describe()
    assert.equal(iconOf(view), '🤐')
    assert.equal(definition.vocabularies?.misskey, 'https://honiplug.invalid/vocabulary/misskey/2026-12')
  })

  test('avatarMark は、絵文字 1 つ。書けるのは、真偽の項目だけ。書体の絵の名前・絵文字 2 つ・ほかの文字は、断る', () => {
    assert.deepEqual(misskey.avatarMark('🎶'), { 'x-misskey-avatarMark': '🎶' })
    for (const value of ['ti ti-music', '🎶🎶', 'note', '', '<i>']) assert.throws(() => misskey.avatarMark(value), /鍵の値の形に合いません/, value)
    const shape = shapeOf(/** @type {never} */ (z.toJSONSchema(z.object({ live: z.boolean().meta({ ...misskey.avatarMark('🎶') }), plain: z.boolean() }))))
    const [live, plain] = shape.kind === 'object' ? shape.fields.map((field) => field.shape) : []
    assert.deepEqual([avatarMarkOf(live), avatarMarkOf(plain)], ['🎶', null])
    assert.throws(
      () => shapeOf(/** @type {never} */ (z.toJSONSchema(z.object({ count: z.int().meta({ ...misskey.avatarMark('🎶') }) })))),
      /x-misskey-avatarMark は、ここ（integer）には書けません/,
    )
    assert.throws(() => app('misskeyVocabularyMark', () => {
      present(operation('reset', { changes: [state('total', z.int(), { read: () => 0 })], run: () => {} }), { name: '戻す', ...misskey.avatarMark('🎶') })
    })({}), /reset の present の x-misskey-avatarMark は、ここ（operation）には書けません/)
  })

  test('1 つのアバターに載せる絵文字は、同じものを 1 つにして、上限（2 種類）まで。印の無い項目は、数えない', () => {
    const marked = (/** @type {string} */ emoji) => ({ extensions: { misskey: { avatarMark: emoji } } })
    assert.equal(AVATAR_MARKS_MAX, 2)
    assert.deepEqual(avatarMarksOf([marked('🎶'), {}, marked('🎶'), { extensions: { misskey: { icon: '🐰' } } }, marked('⭐'), marked('🔥')]), ['🎶', '⭐'])
    assert.deepEqual(avatarMarksOf([]), [])
  })

  test('舞う印の湧く位置（-1〜1）は、直前の位置から、0.7 より離れた所だけ（乱数を、決まった並びにして確かめる）', () => {
    const fed = [0.5, 0.6, 0.0, 0.55, 0.99, 0.1, 0.5]
    const pick = spawnPicker(() => fed.shift() ?? 0)
    const picked = [pick(), pick(), pick(), pick()]
    // 0.5 → 0。0.6 → 0.2（近い）→ 残りの範囲 [-1, -0.7] と [0.7, 1] から、初めの方。0.55 → 0.1（-1 から 0.9 離れている）。0.99 → 0.98（0.88 離れている）
    assert.deepEqual(picked.map((value) => Math.round(value * 100) / 100), [0, -1, 0.1, 0.98])
    for (let index = 1; index < picked.length; index += 1) assert.equal(Math.abs(picked[index] - picked[index - 1]) >= 0.7, true)
  })

  test('書けない所（一覧・項目の決まった object・状態の present）に書くと、位置を言う例外', () => {
    assert.throws(
      () => shapeOf(/** @type {never} */ (z.toJSONSchema(z.array(z.string()).meta({ ...misskey.icon('ti ti-ear') })))),
      /# の x-misskey-icon は、ここ（list）には書けません/,
    )
    assert.throws(() => app('misskeyVocabularyState', () => {
      present(state('total', z.int(), { read: () => 0 }), { name: '数', ...misskey.icon('ti ti-ear') })
    })({}), /total の present の x-misskey-icon は、ここ（state）には書けません/)
  })
})

describe('絵文字の絵の場所（本家の char2twemojiFilePath と同じ決まり）', () => {
  test('符号位置を、16 進で、- でつなぐ。異体字の印（fe0f）は、つなぎの印（200d）が無ければ、除く', () => {
    assert.equal(twemojiPath('🐰'), '/twemoji/1f430.svg')
    assert.equal(twemojiPath('🤐'), '/twemoji/1f910.svg')
    assert.equal(twemojiPath('❤️'), '/twemoji/2764.svg')
    assert.equal(twemojiPath('👁️‍🗨️'), '/twemoji/1f441-fe0f-200d-1f5e8-fe0f.svg')
  })
})
