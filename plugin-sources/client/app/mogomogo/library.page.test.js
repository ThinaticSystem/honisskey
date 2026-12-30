/**
 * モゴモゴを、ライブラリを別に束ねた形（tools/plugin-library/）で起こすと、束ねる前と同じ画面になる（偽のホスト。ヘッドレス Chromium）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openHosted, shownAll } from '../../test-browser/library.js'
import { HOST_FILES } from './page.fixture.js'
import { ME } from './world.fixture.js'

/** 2 回とも同じサーバーの場所にする（リンクの行き先に入る）。どこへも通信しない */
const HOST = Object.freeze({ origin: 'https://mogomogo.invalid', token: 'fake-token', user: ME, plugin: 'mogomogo' })

/** 開いて、画面が落ち着く（一覧が出る）のを待つ @param {import('node:test').TestContext} t @param {boolean} bundled */
async function open(t, bundled) {
  const opened = await openHosted(t, { entry: 'app/mogomogo/library.entry.fixture.js', bundled, host: HOST, files: HOST_FILES })
  await opened.page.locator('main msie-surface').getByText('ゆずはら', { exact: true }).first().waitFor()
  await opened.page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) }))
  assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })

  return opened
}

test('ライブラリを別に束ねた形でも、ページ・足す物・画面は、束ねる前と同じ。束に入るのは、プラグインの file と取り次ぎだけ', async (t) => {
  const before = await open(t, false)
  const after = await open(t, true)
  const [one, other] = [await shownAll(before.page), await shownAll(after.page)]
  assert.deepEqual(other.registered, one.registered)
  assert.equal(other.tree, one.tree)
  assert.ok(other.picture.equals(one.picture), '画面の絵が違う')
  assert.ok(after.inputs.every((input) => /^(app\/mogomogo\/|tools\/plugin-library\/shim\.js$)/.test(input)), after.inputs.join('\n'))
})
