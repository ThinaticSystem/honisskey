/**
 * Misskey の見た目の、利用者ごとの設定の面の部品（kit/misskey/settings.js）が、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/settingsPanel.js。印刷機の設定の、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない。
 * モゴモゴの宣言での様子は、app/mogomogo/plugin.page.test.js と、本物のホストのテストが確かめる。
 * 確かめること: 状態 1 つが折りたたみ 1 つで、右の要約（なし・数の文・有効）。値の無い状態は出ないこと。スイッチは、すぐ実行。数は、書き換えたあいだの「保存」で、
 * 不正は、誤りの窓にスキーマの文（読めない数・空も同じ文）。条件が偽の入力は、押せないこと。外で変わった値が届くこと
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const SURFACE = 'msie-surface'
const RANGE = '1 から 20 までの整数にしてください'

/** @param {Page} page @returns {Promise<string[][]>} 折りたたみの見出し（題と、右の要約と、開いているか） */
const headers = (page) =>
  page
    .locator(`${SURFACE} .mk-folder-header`)
    .evaluateAll((buttons) =>
      buttons.map((button) => [
        (button.querySelector('.mk-folder-label')?.textContent ?? '').trim(),
        (button.querySelector('.mk-folder-suffix')?.textContent ?? '').trim(),
        button.getAttribute('aria-expanded') ?? '',
      ]),
    )

/** @param {Page} page @returns {Promise<{ duplex: boolean, pages: number, sound: boolean, monthly: number, calls: string[] }>} */
const worldOf = (page) => page.evaluate(() => globalThis.testControl.world())

/**
 * @param {Page} page
 * @param {string} title
 * @returns その折りたたみを開いて、中身を返す
 */
const opened = async (page, title) => {
  await page.locator(`${SURFACE} .mk-folder-header`, { hasText: title }).click()
  return page.locator(`${SURFACE} .mk-settings-folder`).filter({ has: page.locator('.mk-folder-label', { hasText: title }) })
}

/** @param {() => Promise<unknown>} read @param {unknown} expected 値が、期待になるまで待つ（5 秒まで） */
async function eventually(read, expected) {
  const until = Date.now() + 5_000
  for (;;) {
    const value = await read()
    try {
      assert.deepEqual(value, expected)
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, 50) })
    }
  }
}

describe('Misskey の見た目の、利用者ごとの設定の面を、印刷機の設定の宣言で（ヘッドレス Chromium）', () => {
  test('状態 1 つが、折りたたみ 1 つ（初めは閉じる）。右の要約は、入・切が切なら「なし」、数の文があれば、その文、真偽だけで入なら「有効」。値の無い状態は、出ない', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'settingsPanel')

    await eventually(() => headers(page), [['両面印刷', '3枚まで', 'false'], ['終わりの音', 'なし', 'false'], ['月の上限', '月 100枚', 'false']])
    await page.evaluate(() => globalThis.testControl.change({ sound: true, duplex: false }))
    await eventually(() => headers(page), [['両面印刷', 'なし', 'false'], ['終わりの音', '有効', 'false'], ['月の上限', '月 100枚', 'false']])
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('中身は、真の知らせの事実と、操作の口だけ。入力がいまの値にする項目は、事実として出さない', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)

    const sound = await opened(page, '終わりの音')
    assert.deepEqual(
      (await sound.locator('.mk-folder-body').innerText())
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== ''),
      ['この端末は、音が出ません', '鳴らす', '印刷が終わったら、鳴らします'],
    )

    const toggle = sound.getByRole('checkbox', { name: '鳴らす' })
    assert.equal(await toggle.isChecked(), false)
    assert.deepEqual(
      await toggle.evaluate((input) =>
        (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => input.getRootNode().getElementById(id)?.textContent),
      ),
      ['印刷が終わったら、鳴らします'],
    )

    assert.equal(await sound.locator('.mk-switch-toggle').getAttribute('title'), 'オフになっています')

    const duplex = await opened(page, '両面印刷')
    const number = duplex.getByRole('spinbutton', { name: '枚数の上限' })
    assert.deepEqual(await number.evaluate((input) => ['type', 'min', 'max', 'step', 'inputmode'].map((name) => input.getAttribute(name))), [
      'number',
      '1',
      '20',
      '1',
      'numeric',
    ])

    assert.equal(await number.inputValue(), '3')
    assert.equal(await duplex.locator('.mk-input-suffix').innerText(), '枚')
    assert.equal(await duplex.getByRole('button', { name: '保存' }).count(), 0)
  })

  test('スイッチは、切り替えるとすぐ実行する。切にすると、条件の合わない数の入力は、押せない', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)
    const duplex = await opened(page, '両面印刷')

    await duplex.locator('.mk-switch-toggle').click()
    await eventually(async () => (await worldOf(page)).calls, ['setDuplex false'])
    await eventually(async () => (await headers(page))[0], ['両面印刷', 'なし', 'true'])
    await eventually(() => duplex.getByRole('spinbutton').isDisabled(), true)

    assert.equal(await duplex.getByRole('checkbox').isChecked(), false)

    // 済んだ印の窓は、自分で閉じる。そのあと、キーボードでも切り替えられる
    await eventually(() => page.locator('dialog[open]').count(), 0)
    await duplex.getByRole('checkbox').focus()
    await page.keyboard.press('Space')
    await eventually(async () => (await worldOf(page)).calls, ['setDuplex false', 'setDuplex true'])
    await eventually(() => duplex.getByRole('spinbutton').isDisabled(), false)
  })

  test('数は、書き換えると「保存」が出て、押したときだけ実行する（Enter では、しない）。範囲の外・小数・空は、スキーマの同じ文の誤りの窓で断り、欄の値は、残る', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)
    const duplex = await opened(page, '両面印刷')
    const number = duplex.getByRole('spinbutton')
    const save = duplex.getByRole('button', { name: '保存' })
    const alert = page.getByRole('alertdialog')

    for (const typed of ['0', '21', '1.5', '']) {
      await number.fill(typed)
      await number.press('Enter')
      assert.equal(await alert.count(), 0, `Enter（${typed}）`)

      await save.click()
      await alert.waitFor()
      assert.equal((await alert.locator('.mk-window-text').innerText()).trim(), RANGE, typed)

      await alert.getByRole('button', { name: 'わかった' }).click()
      await eventually(() => alert.count(), 0)
      assert.equal(await number.inputValue(), typed)
      assert.equal(await save.count(), 0, '押したら、「保存」は消える')

      await eventually(() => number.evaluate((input) => input.matches(':focus')), true)
    }

    assert.deepEqual((await worldOf(page)).calls, [])

    await number.fill('5')
    await save.click()
    await eventually(async () => (await worldOf(page)).calls, ['setPages 5'])
    await eventually(async () => (await headers(page))[0], ['両面印刷', '5枚まで', 'true'])
    await eventually(() => number.inputValue(), '5')

    assert.equal(await save.count(), 0)
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('誤りの窓を閉じた直後（閉じた知らせ close が届く前）に描き直しても、窓は、開き直さない', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)
    const duplex = await opened(page, '両面印刷')
    await duplex.getByRole('spinbutton').fill('0')
    await duplex.getByRole('button', { name: '保存' }).click()
    const alert = page.getByRole('alertdialog')
    await alert.waitFor()

    // 同じ仕事の中で、「わかった」を押し、欄を書き換える（書き換えは、部品を描き直させる。描き直しは、close より先に走る）
    const number = await duplex.locator('honiplug-number').elementHandle()
    await alert.getByRole('button', { name: 'わかった' }).evaluate((button, host) => {
      button.click()
      const input = /** @type {HTMLInputElement} */ (/** @type {HTMLElement} */ (host).querySelector('input'))
      input.value = '5'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, number)

    await duplex.getByRole('button', { name: '保存' }).waitFor()
    await new Promise((resolve) => { setTimeout(resolve, 500) })

    assert.equal(await page.locator('dialog[open]').count(), 0)
  })

  test('折りたたみを閉じて開いても、書きかけの値と「保存」は残る（部品は、同じ要素を使い続ける）', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)
    const duplex = await opened(page, '両面印刷')
    await duplex.getByRole('spinbutton').fill('7')
    const header = duplex.locator('.mk-folder-header')
    await header.click()
    await eventually(async () => (await headers(page))[0][2], 'false')
    await header.click()
    await eventually(async () => (await headers(page))[0][2], 'true')

    assert.equal(await duplex.getByRole('spinbutton').inputValue(), '7')

    await duplex.getByRole('button', { name: '保存' }).click()
    await eventually(async () => (await worldOf(page)).calls, ['setPages 7'])
  })

  test('真偽の無い設定（数だけ）も、同じに保存できる。外で変わった値は、欄と要約に届く', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)
    const quota = await opened(page, '月の上限')

    await quota.getByRole('spinbutton').fill('30')
    await quota.getByRole('button', { name: '保存' }).click()
    await eventually(async () => (await worldOf(page)).calls, ['setMonthly 30'])
    await page.evaluate(() => globalThis.testControl.change({ monthly: 7 }))
    await eventually(() => quota.getByRole('spinbutton').inputValue(), '7')
    await eventually(async () => (await headers(page))[2], ['月の上限', '月 7枚', 'true'])
  })
})

describe('保存の途中で離れた設定の面（ヘッドレス Chromium）', () => {
  /** @param {Page} page @param {'hold' | 'release' | 'failNext' | 'takeOut' | 'putBack' | 'discard'} command */
  const control = (page, command) => page.evaluate((name) => { globalThis.testControl[name]() }, command)
  const kept = (/** @type {Page} */ page) => page.locator('[data-surface-kept], [data-surface-away]').count()

  for (const [how, leaving] of /** @type {const} */ ([['面を外して取っておかれても', 'takeOut'], ['面を捨てられても', 'discard']])) {
    test(`保存の答えの前に${how}、失敗は、その場で出る`, async (t) => {
      const { page, pageErrors, consoleErrors } = await openPage(t, 'settingsPanel')
      await eventually(async () => (await headers(page)).length, 3)
      const duplex = await opened(page, '両面印刷')
      await control(page, 'hold')
      await control(page, 'failNext')
      await duplex.locator('.mk-switch-toggle').click()
      await page.locator('dialog[open]').waitFor()
      await control(page, leaving)
      await control(page, 'release')

      const alert = page.getByRole('alertdialog')
      await alert.waitFor({ timeout: 3_000 })
      assert.match(await alert.innerText(), /保存できませんでした/)

      await alert.getByRole('button', { name: 'わかった' }).click()
      await eventually(() => page.locator('dialog').count(), 0)
      await eventually(() => kept(page), 0)
      // 片付いた面は、文書に残らない。取っておかれた面は、戻せば、また在って、値は変わっていない
      assert.equal(await page.locator(SURFACE).count(), 0)

      if (leaving === 'takeOut') {
        await control(page, 'putBack')
        await page.locator(SURFACE).waitFor()
        assert.equal(await duplex.getByRole('checkbox').isChecked(), true)
      }

      assert.deepEqual([pageErrors, consoleErrors], [[], []])
    })
  }
})

describe('保存の途中で戻った設定の面（ヘッドレス Chromium）', () => {
  test('済むまで、スイッチは実行中で、もう一度の切り替えは実行しない', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)
    const duplex = await opened(page, '両面印刷')
    const form = duplex.locator('form.mk-switch')
    await page.evaluate(() => { globalThis.testControl.hold() })
    await duplex.locator('.mk-switch-toggle').click()
    await page.locator('dialog[open]').waitFor()
    await page.evaluate(() => { globalThis.testControl.takeOut() })
    await page.evaluate(() => { globalThis.testControl.putBack() })

    await eventually(() => form.getAttribute('aria-busy'), 'true')
    await duplex.getByRole('checkbox').evaluate((input) => { input.click() })
    await page.evaluate(() => { globalThis.testControl.release() })
    await eventually(async () => (await worldOf(page)).calls, ['setDuplex false'])
    await eventually(() => form.getAttribute('aria-busy'), null)
    await eventually(() => page.locator('dialog').count(), 0)

    assert.deepEqual((await worldOf(page)).calls, ['setDuplex false'])
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })
})

describe('設定の検索で選ばれた項目（ヘッドレス Chromium）', () => {
  test('項目の並びは、状態（折りたたみ）の表示名と、その中の、初めのスイッチでない入力の表示名。説明は、探す文', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)

    assert.deepEqual(await page.evaluate(() => globalThis.testItems), [
      { key: 'duplex', label: '両面印刷', texts: [] },
      { key: 'setPages.pages', label: '枚数の上限', texts: [], parent: 'duplex' },
      { key: 'sound', label: '終わりの音', texts: ['印刷が終わったら、鳴らします'] },
      { key: 'tray', label: '遠くのトレイ', texts: [] },
      { key: 'quota', label: '月の上限', texts: [] },
      { key: 'setMonthly.limit', label: '月の枚数', texts: [], parent: 'quota' },
    ])
  })

  /** @param {Page} page @returns {Promise<{ what: string, ms: string, times: string }[]>} いま光っている所（題か、欄の名前）と、動きの 1 回の長さと回数 */
  const marked = (page) => page.locator(`${SURFACE} .mk-marked`).evaluateAll((elements) => elements.map((element) => {
    const after = getComputedStyle(element, '::after')
    return {
      what: (element.querySelector('.mk-folder-label, .mk-input-label, .mk-switch-label')?.textContent ?? '').trim(),
      ms: after.animationDuration,
      times: after.animationIterationCount,
    }
  }))

  const BLINK = { ms: '1s', times: '3.5' }

  test('折りたたみを選ぶと、その折りたたみが、本家と同じ光り方で光り、見える所まで送る。開いても、光ったまま', async (t) => {
    const { page } = await openPage(t, 'settingsPanel', { page: { marked: 'quota' } })
    await eventually(async () => (await headers(page)).length, 3)

    await eventually(() => marked(page), [{ what: '月の上限', ...BLINK }])
    await opened(page, '月の上限')
    await eventually(() => marked(page), [{ what: '月の上限', ...BLINK }])
  })

  test('折りたたみの中の入力を選ぶと、閉じているあいだは折りたたみが、開くと入力が光る（本家の SearchMarker と同じ）', async (t) => {
    const { page } = await openPage(t, 'settingsPanel', { page: { marked: 'setMonthly.limit' } })
    await eventually(async () => (await headers(page)).length, 3)

    await eventually(() => marked(page).then((found) => found.filter((one) => one.what === '月の上限')), [{ what: '月の上限', ...BLINK }])
    await opened(page, '月の上限')
    await eventually(() => marked(page), [{ what: '月の枚数', ...BLINK }])
  })

  test('項目が選ばれていなければ、何も光らない', async (t) => {
    const { page } = await openPage(t, 'settingsPanel')
    await eventually(async () => (await headers(page)).length, 3)

    assert.equal(await page.locator(`${SURFACE} .mk-marked`).count(), 0)
  })
})
