/**
 * モゴモゴを、ライブラリを別に束ねた形（tools/plugin-library/）で起こすと、束ねる前と同じ画面になる（偽のホスト。ヘッドレス Chromium）。
 * インフラ層は、偽物（infra.fake.js）と、本物の通信の部品（real/。相手は、ページの中の偽の fetch と WebSocket）の 2 つ。
 * 本物の部品の版は、通話のライブラリを持たない入口なので、「話す」「聞く」を押すと、このブラウザーでは使えない文の窓が出る
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openHosted, shownAll } from '../../test-browser/library.js'
import { LIGHT_THEME } from '../../test-browser/theme.js'
import { HOST_FILES } from './page.fixture.js'
import { TEXTS } from './texts.js'

const T = TEXTS.ja
const FAKE = 'app/mogomogo/library.entry.fixture.js'
const REAL = 'app/mogomogo/library.entry.real.fixture.js'
/** 窓の画面の絵を残す directory（依頼した人に見せる絵）。省くと残さない */
const PICTURES = process.env.MOGOMOGO_PICTURES

/** 利用者の絵の代わり（色の付いた丸）。絵の無い利用者は、行ではなく項目の並びで描かれるので、入れる */
const face = (/** @type {string} */ color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`)}`

/** 2 回とも同じサーバーの場所にする（リンクの行き先に入る）。どこへも通信しない（本物の部品の相手は、ページの中の偽の fetch） */
const HOST = Object.freeze({ origin: 'https://mogomogo.invalid', token: 'fake-token', user: { id: 'me', username: 'honi', avatarUrl: face('#86b300') }, plugin: 'mogomogo' })
/** 本物の部品の相手: ページの中の、偽の API と偽の stream。通信はしない。配信中の人が 2 人 */
const FAKE_SERVER = `
  const answers = {
    'i': { avatarUrl: ${JSON.stringify(face('#86b300'))}, policies: { 'mogomogo:canMogomogo': true, 'mogomogo:canListenMogomogo': true } },
    'mogomogo/users': [{ id: 'u1', username: 'mogu1', name: 'モゴ1', avatarUrl: ${JSON.stringify(face('#ff758c'))} }, { id: 'u2', username: 'mogu2', name: 'モゴ2', avatarUrl: ${JSON.stringify(face('#7f7fd5'))} }],
  }
  const real = globalThis.fetch
  globalThis.requested = []
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (!url.pathname.startsWith('/api/')) return real(input, init)
    const endpoint = url.pathname.slice('/api/'.length)
    globalThis.requested.push(endpoint)
    return new Response(JSON.stringify(answers[endpoint] ?? {}), { status: endpoint in answers ? 200 : 404, headers: { 'content-type': 'application/json' } })
  }
  globalThis.WebSocket = class {
    static OPEN = 1
    constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0) }
    send(data) {
      const { type, body } = JSON.parse(data)
      if (type === 'connect') setTimeout(() => { this.onmessage?.({ data: JSON.stringify({ type: 'connected', body: { id: body.id } }) }) }, 0)
    }
    close() {}
  }
`

/** @param {import('node:test').TestContext} t @param {string} entry @param {boolean} bundled @param {string} [setup] */
const open = (t, entry, bundled, setup) => openHosted(t, { entry, bundled, host: HOST, files: HOST_FILES, ...(setup === undefined ? {} : { setup }) })

/** @param {import('playwright-core').Page} page @param {string} name */
const button = (page, name) => page.locator('main interactive-ui-surface').getByRole('button', { name, exact: true })

/** 画面が落ち着くのを待つ（一覧が出た後） @param {Awaited<ReturnType<typeof open>>} opened @param {string} name */
async function settled(opened, name) {
  await opened.page.locator('main interactive-ui-surface').getByText(name, { exact: true }).first().waitFor()
  await opened.page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) }))
  assert.deepEqual({ pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors }, { pageErrors: [], consoleErrors: [] })
}

/** @param {{ inputs: string[] }} opened 束の入口から読んだ file */
const onlyPlugin = ({ inputs }) => assert.ok(inputs.every((input) => /^(app\/mogomogo\/|shared\/|tools\/plugin-library\/shim\.js$)/.test(input)), inputs.join('\n'))

for (const [label, entry, setup, name] of [['偽のインフラ層', FAKE, undefined, 'ゆずはら'], ['本物の通信の部品', REAL, FAKE_SERVER, 'モゴ1']]) {
  describe(`モゴモゴ（${label}）`, () => {
    test('ライブラリを別に束ねた形でも、ページ・足す物・画面は、束ねる前と同じ。束に入るのは、プラグインの file と取り次ぎだけ', async (t) => {
      const before = await open(t, entry, false, setup)
      await settled(before, name)
      const after = await open(t, entry, true, setup)
      await settled(after, name)
      const [one, other] = [await shownAll(before.page), await shownAll(after.page)]
      assert.deepEqual(other.registered, one.registered)
      assert.equal(other.tree, one.tree)
      assert.ok(other.picture.equals(one.picture), '画面の絵が違う')
      onlyPlugin(after)
    })
  })
}

describe('通話のライブラリを持たない入口で「話す」「聞く」を押す（本物の通信の部品。ライブラリを別に束ねた形）', () => {
  // 口の読み上げの名前は、短い名前の口でも、正式な名前
  for (const [label, name, heading] of [['話す', T.start, T.failedToStart], ['聞く', T.prickEars, T.failedToPrickEars]]) {
    test(`「${label}」を押すと、誤りの窓に「${heading}」と、このブラウザーでは使えない文。閉じると、窓が消え、サーバーには何も送らない`, async (t) => {
      const opened = await open(t, REAL, true, `${FAKE_SERVER}${PICTURES === undefined ? '' : LIGHT_THEME}`)
      await settled(opened, 'モゴ1')
      const { page } = opened
      const sent = await page.evaluate(() => globalThis.requested.length)
      await button(page, name).first().click()
      const window = page.getByRole('alertdialog')
      await window.getByText(T._errors.micNotSupported).waitFor()
      assert.equal(await window.locator('.mk-window-text').innerText(), `${heading}\n${T._errors.micNotSupported}`)
      if (PICTURES !== undefined) {
        mkdirSync(PICTURES, { recursive: true })
        writeFileSync(join(PICTURES, `without-call-library-${label === '話す' ? 'speak' : 'listen'}.png`), await page.screenshot({ animations: 'disabled' }))
      }
      await window.getByRole('button', { name: 'わかった' }).click()
      await window.waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => globalThis.requested.length), sent)
      // 失敗は、元と同じ文で、開発者ツールに 1 件だけ出る（元の logMogomogoError）
      const logged = label === '話す' ? 'start mogomogo' : 'prick ears'
      assert.deepEqual(
        { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors.map((text) => text.split(' Error: ')[0]) },
        { pageErrors: [], consoleErrors: [`[mogomogo] Failed to ${logged}`] },
      )
    })
  }
})
