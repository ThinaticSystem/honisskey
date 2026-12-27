/**
 * テスト用の小さな定義: スキーマの位置の derived を、コアが覚えることを確かめるためのもの。題材を持たない。
 * desk（机）は、メモ（もの）の一覧を 2 つ（机の上・引き出し）と、メモを指す操作を持つ。どのスキーマも、言語の状態に依る derived で書いてある。
 * 言語ごとに違うもの: 項目と、ものの種類の表示名。ものの呼び名（name の関数が、言語の文字を返す）。check の説明文と関数（trim の「短い」）。
 * 同じ説明文の check の関数（stamp と seal の「印を押せる」。同じ鍵に、2 つの位置が登録する）。derived で決める条件（quote。いまの言語で書いたメモだけを指せる）。
 * 状態は、渡された world（テストが、じかに書き換える）から読む。操作を通す切り替え（speak）と、通さない切り替え（world.language に書く）の、両方を試せる。
 * world.counts は、位置ごとの、作者の関数（derived の計算）が走った回数。
 */
import { z } from 'zod'
import { app, check, derived, operation, present, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

/**
 * @typedef {'ja' | 'en'} Language
 * @typedef {{ id: string, body: string, written: Language }} Memo
 * @typedef {typeof TEXTS[Language]} Texts
 * @typedef {{ language: Language, broken: boolean, settings: { limit: number }, counts: Record<string, number> }} World
 *   broken が真のあいだ、shaky のスキーマの計算は、例外を投げる。settings は、中身を書き換える object の状態
 */

export const TEXTS = Object.freeze({
  ja: { memo: 'メモ', id: 'メモID', body: '本文', written: '書いた言語', short: '短い（4 文字まで）', shortLength: 4, first: 'あ', memos: '机の上', drawer: '引き出し' },
  en: { memo: 'Memo', id: 'Memo ID', body: 'Body', written: 'Written in', short: 'Short (up to 8 letters)', shortLength: 8, first: 'h', memos: 'On the desk', drawer: 'Drawer' },
})

/** 机の上のメモ。m1 は、ja の「印を押せる」に合い、en の「短い」に合う。m2 は、en の「印を押せる」に合う */
export const MEMOS = Object.freeze([
  Object.freeze({ id: 'm1', body: 'あいうえおか', written: 'ja' }),
  Object.freeze({ id: 'm2', body: 'hello, desk', written: 'en' }),
])

/** @param {Language} [language] @returns {World} */
export const worldOf = (language = 'ja') => ({ language, broken: false, settings: { limit: 3 }, counts: {} })

export const desk = app('desk', (/** @type {World} */ world) => {
  const chosen = state('language', z.enum(['ja', 'en']).meta({ title: '言語 / Language' }), { read: () => world.language })
  /**
   * いまの言語の文言から決まる値。位置の名前で、計算の回数を数える。
   * @template TValue
   * @param {string} position
   * @param {(t: Texts) => TValue} pick
   */
  const localized = (position, pick) => derived([chosen], ([now]) => {
    world.counts[position] = (world.counts[position] ?? 0) + 1
    return pick(TEXTS[/** @type {Language} */ (now)])
  })
  /** @param {Texts} t */
  const memoOf = (t) => entity('deskMemo', fields({
    id: id(t.id), body: z.string().meta({ title: t.body }), written: z.enum(['ja', 'en']).meta({ title: t.written }),
  }).meta({ title: t.memo }), { name: (found) => `${t.memo}「${found.body}」` })
  /** @param {Texts} t 同じ説明文で、言語ごとに、別の関数 */
  const stampable = (t) => check('印を押せる', (/** @type {Memo} */ found) => found.body.startsWith(t.first))
  /** @param {Texts} t 説明文も、関数も、言語ごとに違う */
  const short = (t) => check(t.short, (/** @type {Memo} */ found) => found.body.length <= t.shortLength)
  const sameLanguage = derived([chosen], ([now]) => z.object({ written: z.literal(/** @type {Language} */ (now)) }))
  /**
   * @param {string} position
   * @param {(t: Texts) => import('./app.js').Check<Memo>} condition メモを指す入力に並べる、関数の条件
   */
  const pointing = (position, condition) => localized(position, (t) => fields({ memo: ref(memoOf(t), t.memo, condition(t)) }))

  present(chosen, { name: '言語' })
  present(state('memos', localized('memos', (t) => z.array(memoOf(t))), { read: () => MEMOS }), { name: derived([chosen], ([now]) => TEXTS[/** @type {Language} */ (now)].memos) })
  present(state('drawer', localized('drawer', (t) => z.array(memoOf(t))), { read: () => [] }), { name: derived([chosen], ([now]) => TEXTS[/** @type {Language} */ (now)].drawer) })
  present(state('shaky', derived([chosen], () => {
    world.counts.shaky = (world.counts.shaky ?? 0) + 1
    if (world.broken) throw new Error('まだ作れません')
    return z.string().meta({ title: '揺れるもの' })
  }), { read: () => '' }), { name: '揺れるもの' })
  const settings = state('settings', z.object({ limit: z.int() }).meta({ title: '設定' }), { read: () => world.settings })
  present(settings, { name: '設定' })
  present(state('label', derived([settings], ([current]) => {
    world.counts.label = (world.counts.label ?? 0) + 1
    return z.string().max(/** @type {World['settings']} */ (current).limit).meta({ title: '札' })
  }), { read: () => '' }), { name: '札' })

  present(operation('speak', {
    input: fields({ language: z.enum(['ja', 'en']).meta({ title: '言語 / Language' }) }),
    changes: [chosen],
    run: (input) => { world.language = /** @type {Language} */ (input.language) },
  }), { name: '言語を変える' })
  present(operation('trim', { input: pointing('trim', short), changes: [], run: () => {} }), { name: '切り詰める' })
  present(operation('stamp', { input: pointing('stamp', stampable), changes: [], run: () => {} }), { name: '印を押す' })
  present(operation('seal', { input: pointing('seal', stampable), changes: [], run: () => {} }), { name: '封をする' })
  present(operation('quote', { input: localized('quote', (t) => fields({ memo: ref(memoOf(t), t.memo, sameLanguage) })), changes: [], run: () => {} }), { name: '引く' })
})
