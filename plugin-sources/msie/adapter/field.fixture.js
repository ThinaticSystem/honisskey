/**
 * テスト用の小さな定義: 入力の説明・文字の長さと形・既定の値と、時刻の値を、3つの検証ライブラリで、同じに書いたもの。題材を持たない。
 * スキーマの標準の書き方（description・minLength・maxLength・pattern・default、format が date-time の文字列）だけを使い、独自の語は足していない。
 * 書きとめる（save）は、受け取った入力を、JSON の文字にして返す（画面が、何を送ったかを確かめるため）。記録（entries）は、書きとめた題と時刻の一覧。
 * 読み直す（reload）は、記録を読み直す操作。gate が解決するまで終わらないので、実行の途中の様子を確かめられる。
 * 片づける（tidy）は、記録が2件以上になるまで実行できない。補助の説明を持たず、ものも指さない（説明を結び付けていない、押せないボタンになる）。
 */
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { app, derived, multiline, operation, present, reread, secret, state } from '../core/index.js'
import * as zodParts from '../schema/zod.js'
import * as valibotParts from '../schema/valibot.js'
import * as arktypeParts from '../schema/arktype.js'

const TEXTS = Object.freeze({
  title: '題', titleDescription: '一覧に出る短い題。20 字まで',
  memo: 'メモ', memoDescription: '自分だけが読む覚え書き',
  caption: '添え書き', captionDefault: '既定の文',
  count: '件数', countDescription: '1 から 10',
  level: '強さ', pinned: '留める', key: '合言葉', keyDefault: 'ひみつ',
  savedAt: '書きとめた時刻',
})
const LEVELS = Object.freeze({ low: '弱い', high: '強い' })
/** 改行を含まない、1文字以上 */
const ONE_LINE = /^[^\n]+$/
/** 既定の秘密は、arktype のメタデータの型に無い独自の印（writeOnly）を含むので、型を言い切って渡す */
const secretMeta = /** @type {import('arktype').TypeMeta.MappableInput} */ (/** @type {unknown} */ ({ title: TEXTS.key, ...secret }))

/**
 * ライブラリごとの、書きとめる入力と、記録の一覧のスキーマ。項目・表示名・説明・制約・既定の値は、3つとも同じ。
 * @type {Readonly<Record<'zod' | 'valibot' | 'arktype', () => { input: import('../core/standard.js').Schema, entries: import('../core/standard.js').Schema }>>}
 */
const SCHEMAS = Object.freeze({
  zod: () => ({
    input: zodParts.fields({
      title: z.string().min(1).max(20).regex(ONE_LINE).meta({ title: TEXTS.title, description: TEXTS.titleDescription }),
      memo: z.string().max(200).meta({ title: TEXTS.memo, description: TEXTS.memoDescription, ...multiline }).optional(),
      caption: z.string().default(TEXTS.captionDefault).meta({ title: TEXTS.caption }),
      count: z.int().min(1).max(10).default(3).meta({ title: TEXTS.count, description: TEXTS.countDescription }),
      level: zodParts.choice(TEXTS.level, LEVELS).default('high'),
      pinned: z.boolean().default(true).meta({ title: TEXTS.pinned }),
      key: z.string().default(TEXTS.keyDefault).meta({ title: TEXTS.key, ...secret }),
    }),
    entries: z.array(zodParts.fields({ title: z.string().meta({ title: TEXTS.title }), savedAt: z.iso.datetime().meta({ title: TEXTS.savedAt }) })),
  }),
  valibot: () => ({
    input: valibotParts.outermost(valibotParts.fields({
      title: v.pipe(v.string(), v.minLength(1), v.maxLength(20), v.regex(ONE_LINE), v.title(TEXTS.title), v.description(TEXTS.titleDescription)),
      memo: v.optional(v.pipe(v.string(), v.maxLength(200), v.title(TEXTS.memo), v.description(TEXTS.memoDescription), v.metadata(multiline))),
      caption: v.optional(v.pipe(v.string(), v.title(TEXTS.caption)), TEXTS.captionDefault),
      count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10), v.title(TEXTS.count), v.description(TEXTS.countDescription)), 3),
      level: v.optional(valibotParts.choice(TEXTS.level, LEVELS), 'high'),
      pinned: v.optional(v.pipe(v.boolean(), v.title(TEXTS.pinned)), true),
      key: v.optional(v.pipe(v.string(), v.title(TEXTS.key), v.metadata(secret)), TEXTS.keyDefault),
    })),
    entries: valibotParts.outermost(v.array(valibotParts.fields({ title: v.pipe(v.string(), v.title(TEXTS.title)), savedAt: v.pipe(v.string(), v.isoTimestamp(), v.title(TEXTS.savedAt)) }))),
  }),
  arktype: () => ({
    input: arktypeParts.fields({
      title: type('1 <= string <= 20').and(ONE_LINE).configure({ title: TEXTS.title, description: TEXTS.titleDescription }),
      'memo?': type('string <= 200').configure(/** @type {import('arktype').TypeMeta.MappableInput} */ (/** @type {unknown} */ ({ title: TEXTS.memo, description: TEXTS.memoDescription, ...multiline }))),
      caption: type('string').configure({ title: TEXTS.caption }).default(TEXTS.captionDefault),
      count: type('1 <= number.integer <= 10').configure({ title: TEXTS.count, description: TEXTS.countDescription }).default(3),
      // 選択肢の部品が返す型は、値の型の並びなので、既定の値を足す前に、型を言い切る
      level: /** @type {import('arktype').Type<'low' | 'high'>} */ (/** @type {unknown} */ (arktypeParts.choice(TEXTS.level, LEVELS))).default('high'),
      pinned: type('boolean').configure({ title: TEXTS.pinned }).default(true),
      key: type('string').configure(secretMeta).default(TEXTS.keyDefault),
    }),
    entries: arktypeParts.fields({ title: type('string').configure({ title: TEXTS.title }), savedAt: type('string.date.iso').configure({ title: TEXTS.savedAt }) }).array(),
  }),
})

/**
 * @typedef {object} FieldFactsInfra
 * @property {'zod' | 'valibot' | 'arktype'} library スキーマを書くライブラリ
 * @property {() => Promise<void>} [gate] 読み直す（reload）が、終わる前に待つもの。省くと、すぐ終わる
 */

export const fieldFacts = app('fieldFacts', (/** @type {FieldFactsInfra} */ { library, gate = async () => {} }) => {
  const schemas = SCHEMAS[library]()
  /** @type {{ title: string, savedAt: string }[]} */
  let saved = [{ title: 'はじめ', savedAt: '2026-01-02T03:04:05.000Z' }]
  const entries = state('entries', schemas.entries, { read: () => saved })

  present(operation('save', {
    input: schemas.input,
    changes: [entries],
    yields: z.string().meta({ title: '受け取った入力', ...multiline }),
    run: (input) => {
      saved = [...saved, { title: String(input.title), savedAt: '2026-01-02T03:04:06.000Z' }]
      return JSON.stringify(input)
    },
  }), { name: '書きとめる', purpose: '入力を確かめて、記録に足す' })
  present(entries, { name: '記録' })
  present(operation('reload', { changes: [reread(entries)], run: gate }), { name: '読み直す' })
  present(operation('tidy', { when: derived([entries], ([list]) => /** @type {unknown[]} */ (list).length > 1), changes: [], run: () => {} }), { name: '片づける' })
})
