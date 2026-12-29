/** 一覧の出入りと、ページの出し入れを繰り返しても、借りた部品・窓・見張りが増えないこと */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { openPage } from '../../test-browser/harness.js'
import { HOST_FILES } from './page.fixture.js'

const TIMES = 100

describe('借りた部品が残らない（偽のホスト）', () => {
  test(`一覧の出入りと、ページの出し入れを ${TIMES} 回繰り返しても、残る物が無い`, async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'mogomogoPlugin', { files: HOST_FILES, page: { path: '/mogomogo' } })
    await page.getByRole('button', { name: 'メニュー' }).first().waitFor()
    // 次に描く時から、本体の部品を借りる
    await page.evaluate(() => {
      globalThis.fakeHost.knowUsers(['me', 'popo', 'yuzuhara', 'nyanko'].map((id) => ({ id, username: id, name: id, host: null, avatarUrl: null })))
    })
    await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('nyanko', true))
    await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('nyanko', false))
    await page.getByText('nyanko').first().waitFor({ state: 'detached' }).catch(() => {})

    /** 影の木の中も数える。body の子（窓・トースト）と、借りた部品を入れる要素と、その置き先の span */
    const count = () => page.evaluate(() => {
      const all = (/** @type {Document | ShadowRoot} */ root) =>
        [...root.querySelectorAll('*')].flatMap((element) => [element, ...(element.shadowRoot === null ? [] : all(element.shadowRoot))])
      const elements = all(document)
      return {
        lent: elements.filter((element) => element.localName === 'honiplug-lent').length,
        spans: elements.filter((element) => element.localName === 'span' && element.slot.startsWith('honiplug-lent-')).length,
        watchers: elements.filter((element) => element.localName === 'honiplug-tip-watch').length,
        dialogs: elements.filter((element) => element.localName === 'dialog').length,
        body: document.body.children.length,
        ...globalThis.fakeHost.lent(),
      }
    })
    const settle = () =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              requestAnimationFrame(() => {
                requestAnimationFrame(resolve)
              })
            }, 0)
          }),
      )

    await settle()
    const before = await count()
    assert.ok(before.lent > 0 && before.spans > 0, JSON.stringify(before))

    for (let at = 0; at < TIMES; at += 1) {
      await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('nyanko', true))
      await page.getByText('nyanko', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('nyanko', false))
      await page.getByText('nyanko', { exact: true }).waitFor({ state: 'detached' })
    }
    await settle()
    assert.deepEqual(await count(), before, '一覧の出入り')

    for (let at = 0; at < TIMES; at += 1) {
      await page.evaluate(() => { globalThis.fakeHost.leavePage() })
      await page.evaluate(() => globalThis.fakeHost.openPage('/mogomogo'))
    }
    await settle()
    assert.deepEqual(await count(), before, 'ページの出し入れ')
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })
})
