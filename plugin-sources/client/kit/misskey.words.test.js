/**
 * Misskey の言葉（kit/misskey/words.js）のうち、経過の時間の文（elapsed）。区切りと丸め方が、本家の MkTime と同じであること。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { WORDS, elapsed } from './misskey/words.js'

const MINUTE = 60
const HOUR = 3_600
const DAY = 86_400

describe('経過の時間の文', () => {
  describe('基本', () => {
    test('3 分 20 秒前は、日本語で「3分前」、英語で「3m ago」', () => {
      assert.deepEqual([elapsed(WORDS.ja, 200), elapsed(WORDS.en, 200)], ['3分前', '3m ago'])
    })
  })

  describe('通常', () => {
    for (const [agoInSeconds, expected] of /** @type {const} */ ([
      [45, '45秒前'], [5 * MINUTE, '5分前'], [2 * HOUR, '2時間前'], [3 * DAY, '3日前'], [14 * DAY, '2週間前'], [60 * DAY, '2ヶ月前'], [730 * DAY, '2年前'],
    ])) {
      test(`${agoInSeconds} 秒前は「${expected}」`, () => { assert.equal(elapsed(WORDS.ja, agoInSeconds), expected) })
    }
  })

  describe('境界', () => {
    for (const [agoInSeconds, expected, why] of /** @type {const} */ ([
      [0, 'たった今', 'いま'],
      [9.9, 'たった今', '10 秒より手前'],
      [10, '10秒前', '10 秒から、秒'],
      [59.9, '59秒前', '秒は、切り捨て'],
      [60, '1分前', '60 秒から、分'],
      [119, '1分前', '分は、切り捨て'],
      [HOUR - 1, '59分前', '1 時間の手前'],
      [HOUR, '1時間前', '1 時間から、時間'],
      [1.5 * HOUR, '2時間前', '時間から上は、四捨五入'],
      [DAY, '1日前', '1 日から、日'],
      [7 * DAY, '1週間前', '7 日から、週'],
      [30 * DAY, '1ヶ月前', '30 日から、月'],
      [365 * DAY, '1年前', '365 日から、年'],
      [-3, 'たった今', '3 秒先までは、時計のずれとして、いま'],
      [-3.1, '未来', '3 秒より先'],
    ])) {
      test(`${agoInSeconds} 秒前は「${expected}」（${why}）`, () => { assert.equal(elapsed(WORDS.ja, agoInSeconds), expected) })
    }
  })
})
