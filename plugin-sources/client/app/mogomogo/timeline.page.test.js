/**
 * タイムラインのボタンの小窓の中の見た目が、ページと同じであること（偽のホスト、実際のヘッドレス Chromium）。小窓には、ページの節の箱が無い
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'
import { TEXTS } from './texts.js'

/** 枠線の色が、地の色と見分けられる配色 */
const THEME = `:root {
  --MI_THEME-bg: rgb(249, 249, 249); --MI_THEME-panel: rgb(255, 255, 255); --MI_THEME-divider: rgb(1, 2, 3);
  --MI_THEME-accent: rgb(134, 179, 0); --MI_THEME-accentedBg: rgb(230, 240, 200);
}`

/**
 * @param {import('node:test').TestContext} t
 * @param {'page' | 'window'} where
 * @returns {Promise<[string, string][]>} 選んでいないチャンネルモードの口と、その枠線の色
 */
async function uncheckedBorders(t, where) {
  const { page } = await openPage(t, 'mogomogoPlugin', { page: where === 'page' ? { path: '/mogomogo' } : {} })
  await page.addStyleTag({ content: THEME })
  if (where === 'window') await page.evaluate(() => globalThis.fakeHost.openTimelineButton())
  const options = page.getByRole('radiogroup', { name: TEXTS.ja.channelMode }).locator('label.mk-radio:not(.mk-radio-checked)')
  await options.first().waitFor()

  // 色は 0.2 秒かけて変わる
  await page.waitForTimeout(500)
  return options.evaluateAll((labels) => labels.map((label) => (
    /** @type {[string, string]} */ ([(label.textContent ?? '').trim(), getComputedStyle(label).borderTopColor])
  )))
}

test('選んでいない L・R・モノラルの枠線は、小窓の中でも、ページと同じ', async (t) => {
  const expected = [TEXTS.ja.channelModeLeft, TEXTS.ja.channelModeRight, TEXTS.ja.channelModeMono].map((name) => [name, 'rgb(1, 2, 3)'])

  assert.deepEqual(await uncheckedBorders(t, 'page'), expected)
  assert.deepEqual(await uncheckedBorders(t, 'window'), expected)
})
