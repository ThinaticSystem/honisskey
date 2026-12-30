/**
 * Misskey の見た目の、どのページにも残る面の部品と、つまみ（kit/misskey/persistent.js）が、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/persistentJukebox.js。音楽の再生と、送っている途中のファイルの、小さな定義）を、実際のヘッドレス Chromium で開く。通信しない。
 * モゴモゴの宣言での様子（ホストの口・ページとの行き来・読み上げへの知らせ）は、app/mogomogo/plugin.page.test.js が確かめる。
 * 確かめること: 面が、名前の付いた区画になること。状態ごとの行と、あいだの区切り。つまみが、いまの値から始まり、動かすと、すぐ実行されること。
 * 絵を宣言した口は、絵だけ、宣言していない口は、名前のまま。見せるものが無くなると、何も描かないこと。
 * ものが、待ちの事実（Misskey の語彙の wait）を持つあいだ、その行の、入力の無い操作の口が、薄くなって、押せないこと。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const SURFACE = 'msie-surface[place="persistent"]'

/** @param {Page} page @returns {Promise<string[]>} 面の、支援技術向けの木（1 行ずつ） */
const treeOf = async (page) => (await page.locator(SURFACE).ariaSnapshot()).split('\n').filter((line) => line !== '')
/** @param {Page} page @returns {Promise<{ playing: boolean, volume: number, uploads: { id: string }[], calls: string[] }>} 外の世界 */
const worldOf = (page) => page.evaluate(() => globalThis.testControl.world())

/**
 * 値が、期待になるまで待つ（5 秒まで）。
 * @template TValue
 * @param {() => Promise<TValue>} read
 * @param {TValue} expected
 */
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

const FULL = [
  '- region "再生と送信":',
  '  - text: 朝 3人が聞いています',
  '  - group "朝の音量":',
  '    - slider "朝の音量": "40"',
  '  - button "止める"',
  '  - separator',
  '  - text: photo.png 60% 送りました',
  '  - button "送るのをやめる"',
]

describe('Misskey の見た目の、どのページにも残る面を、音楽の再生と、送っている途中のファイルの宣言で（ヘッドレス Chromium）', () => {
  test('面は、面の名前の付いた区画。状態ごとに、行を並べ、あいだに、区切りの線。題は、ものの呼び名。値を埋める文言の、短い形が在れば、見えるのは、絵と短い形で、正式な文は、読み上げにだけ', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'persistentJukebox')

    assert.deepEqual(await treeOf(page), FULL)

    const subs = await page
      .locator(`${SURFACE} .mk-persistent-sub`)
      .evaluateAll((lines) =>
        lines.map((line) =>
          [...line.childNodes]
            .filter((node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== ''))
            .map((node) =>
              node instanceof Element
                ? [node.getAttribute('aria-hidden'), (node.textContent ?? '').trim(), node.querySelectorAll('i').length, node.getBoundingClientRect().width > 2]
                : (node.textContent ?? '').trim(),
            ),
        ),
      )

    assert.deepEqual(subs, [[['true', '3人', 1, true], [null, '3人が聞いています', 0, false]], ['60% 送りました']])
    assert.equal(await page.locator(`${SURFACE} .mk-persistent`).evaluate((box) => box.getBoundingClientRect().width), 324)
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('絵を宣言した口は、絵だけ（名前は、読み上げと吹き出し）。宣言していない口は、名前のまま', async (t) => {
    const { page } = await openPage(t, 'persistentJukebox')

    const look = (/** @type {string} */ name) =>
      page
        .locator(SURFACE)
        .getByRole('button', { name, exact: true })
        .evaluate((button) => [
          (button.textContent ?? '').trim(),
          button.getAttribute('aria-label'),
          button.tooltipText?.() ?? null,
          button.querySelectorAll('i.ti-x').length,
          button.getBoundingClientRect().width,
        ])

    assert.deepEqual(await look('送るのをやめる'), ['', '送るのをやめる', '送るのをやめる', 1, 32])
    assert.deepEqual((await look('止める')).slice(0, 4), ['止める', null, null, 0])
  })

  test('つまみの見た目は、本家の MkMediaRange: 名前の付いた、まとまりの中の、高さ 24px・幅いっぱいの入力。線は、つまみまでを、色で塗る。名前は、まとまりにも、つまみにも', async (t) => {
    const { page } = await openPage(t, 'persistentJukebox')
    const group = page.locator(SURFACE).getByRole('group', { name: '朝の音量' })
    const slider = group.getByRole('slider', { name: '朝の音量' })

    const look = () => slider.evaluate((input) => {
      const style = getComputedStyle(input)
      const [box, holder] = [input.getBoundingClientRect(), /** @type {Element} */ (input.parentElement).getBoundingClientRect()]
      return {
        width: box.width,
        holder: holder.width,
        height: box.height,
        appearance: style.appearance,
        margin: style.margin,
        radius: style.borderRadius,
        background: style.backgroundColor,
        color: style.color,
        value: input.style.getPropertyValue('--value'),
      }
    })

    assert.deepEqual(await look(), {
      width: 64,
      holder: 64,
      height: 24,
      appearance: 'none',
      margin: '0px',
      radius: '26px',
      background: 'rgba(0, 0, 0, 0)',
      color: await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('span'))
        probe.style.color = 'var(--MI_THEME-accent)'
        const color = getComputedStyle(probe).color
        probe.remove()

        return color
      }),
      value: '40%',
    })

    await slider.focus()
    await page.keyboard.press('ArrowRight')
    await eventually(async () => (await look()).value, '45%')
  })

  test('ものが、待ちの事実を持つあいだ、その行の、入力の無い操作の口は、薄くなって、押せない（フォーカスは、失わない）。事実が偽に戻ると、押せる', async (t) => {
    const { page } = await openPage(t, 'persistentJukebox')
    const cancel = page.locator(SURFACE).getByRole('button', { name: '送るのをやめる', exact: true })
    const look = () =>
      cancel.evaluate((button) => [button.getAttribute('aria-disabled'), button.disabled, getComputedStyle(button).opacity, getComputedStyle(button).cursor])

    assert.deepEqual(await look(), [null, false, '1', 'pointer'])

    await cancel.focus()
    await page.evaluate(() => globalThis.testControl.setPreparing(true))
    await eventually(look, ['true', false, '0.5', 'wait'])
    assert.deepEqual((await treeOf(page)).slice(-2), ['  - text: photo.png 60% 送りました 支度中…', '  - button "送るのをやめる" [disabled]'])
    assert.equal(await cancel.evaluate((button) => button.matches(':focus')), true, 'フォーカスは、口のまま')

    await cancel.click({ force: true })
    await page.keyboard.press('Enter')
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    assert.equal((await worldOf(page)).uploads.length, 1, '押しても、実行されない')

    // ほかの行（待ちの事実を持たないもの）の口は、押せるまま
    assert.equal(await page.locator(SURFACE).getByRole('button', { name: '止める', exact: true }).getAttribute('aria-disabled'), null)

    await page.evaluate(() => globalThis.testControl.setPreparing(false))
    await eventually(look, [null, false, '1', 'pointer'])
    await cancel.click()
    await eventually(async () => (await worldOf(page)).uploads.length, 0)
  })

  test('真の真偽の事実: 絵を持てば、絵を前に。注意の調子なら、注意の色の、状態（role="status"）の箱。ふつうの事実は、状態にしない。偽に戻ると、消える', async (t) => {
    const { page } = await openPage(t, 'persistentJukebox')

    const facts = () => page.locator(`${SURFACE} .mk-persistent-sub`).evaluateAll((lines) => lines.map((line) => {
      const box = line.querySelector('[role="status"]')
      const warn = document.body.appendChild(document.createElement('span'))
      warn.style.color = 'var(--MI_THEME-warn)'
      const expected = getComputedStyle(warn).color
      warn.remove()
      const style = box === null ? null : getComputedStyle(box)

      // 状態の箱は、汎用の描きの、左の線と余白を持たない（文の始まりが、ほかの行と、そろう）
      return [
        (line.textContent ?? '').trim(),
        line.querySelector('i')?.classList[1] ?? null,
        style === null ? null : [style.display, style.color === expected, style.borderInlineStartWidth, style.paddingInlineStart],
      ]
    }))

    const before = await facts()

    await page.evaluate(() => globalThis.testControl.setFacts({ stalled: true, shared: true }))
    await eventually(
      async () => (await facts()).slice(before.length),
      [
        ['送れていません', 'ti-alert-triangle', ['block', true, '0px', '0px']],
        ['共有中', 'ti-users', null],
      ],
    )

    assert.equal(await page.locator(SURFACE).getByRole('status').count(), 1)

    await page.evaluate(() => globalThis.testControl.setFacts({ stalled: false, shared: false }))
    await eventually(facts, before)
  })

  test('つまみ: 範囲ときざみは、宣言のまま。いまの値から始まり、キーボードで動かすたびに、実行される（実行の口も、窓も、出ない）。値の読み上げは、範囲の中の割合', async (t) => {
    const { page } = await openPage(t, 'persistentJukebox')
    const slider = page.locator(SURFACE).getByRole('slider', { name: '朝の音量' })

    assert.deepEqual(await slider.evaluate((input) => ['min', 'max', 'step', 'value', 'aria-valuetext'].map((name) => input.getAttribute(name))), [
      '0',
      '100',
      '5',
      '40',
      '40%',
    ])

    await slider.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await eventually(async () => (await worldOf(page)).volume, 50)

    assert.deepEqual([await slider.inputValue(), await slider.getAttribute('aria-valuetext')], ['50', '50%'])

    await slider.fill('15')
    await eventually(async () => (await worldOf(page)).volume, 15)
    assert.deepEqual((await worldOf(page)).calls.at(-1), 'setVolume 15')
    assert.equal(await slider.evaluate((input) => input.matches(':focus')), true, 'フォーカスは、つまみのまま')
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await page.locator(SURFACE).getByRole('button', { name: '音量を変える' }).count(), 0, '実行の口は、出さない')
  })

  test('操作で、ものが無くなると、その行と、区切りの線は、消える。見せるものが、1 つも無くなると、何も描かない（箱も、区画も、無い）。待ちと、済んだ印の窓は、出ない', async (t) => {
    const { page } = await openPage(t, 'persistentJukebox')

    await page.locator(SURFACE).getByRole('button', { name: '止める', exact: true }).click()
    await eventually(() => treeOf(page), ['- region "再生と送信":', '  - text: photo.png 60% 送りました', '  - button "送るのをやめる"'])
    assert.equal(await page.locator('dialog[open]').count(), 0)

    await page.locator(SURFACE).getByRole('button', { name: '送るのをやめる', exact: true }).click()
    await eventually(() => page.locator(`${SURFACE} [role="region"]`).count(), 0)
    assert.deepEqual(
      await page.locator(SURFACE).evaluate((surface) => [surface.getBoundingClientRect().height, (surface.shadowRoot?.textContent ?? '').trim()]),
      [0, ''],
    )

    assert.deepEqual(await worldOf(page).then((world) => [world.playing, world.uploads]), [false, []])
  })
})
