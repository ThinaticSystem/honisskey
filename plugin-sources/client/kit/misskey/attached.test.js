/**
 * Misskey の見た目の、ホストが描く画面の中の、1 つの「もの」に添えた面の部品と、同じ置き場所の、ページへのリンク（kit/misskey/attached.js）が、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/attachedLibrary.js。本棚の、小さな定義を、偽のホストに載せたもの）を、実際のヘッドレス Chromium で開く。通信しない。
 * モゴモゴの宣言での様子は、app/mogomogo/plugin.page.test.js が確かめる。
 * 確かめること: 置く先の要素に、指された「もの」の、いま押せる側の口だけが出ること（ものの中身は、描かない）。見えるのは、絵と短い名前で、正式な名前は、読み上げと吹き出し。
 * 置き場所ごとの見た目（頭は、高さ 31px の、半透明の口。小窓は、高さ 28px の、主題の色の枠つきの口で、主の操作が済んでいる側は、塗る）。押すと、反対の側に替わり、フォーカスが移ること。
 * 断られたら、誤りの窓。指せない利用者の所には、置く先の要素が作られないこと。自分の所の頭には、ページへのリンク（押すと、読み込み直さずに移る）。小窓には、出ないこと。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

/**
 * @param {Page} page
 * @param {'user.header' | 'user.popup' | 'admin.user'} site
 * @param {string} userId 本家が、その利用者の所を描く
 * @returns {import('playwright-core').Locator} その箱
 */
async function draw(page, site, userId) {
  await page.evaluate(([name, user]) => { globalThis.testControl.draw(name, user) }, [site, userId])
  return page.locator(`[data-site="${site}"][data-user="${userId}"]`)
}

/** @param {import('playwright-core').Locator} box @returns {Promise<string[]>} 箱の、支援技術向けの木（1 行ずつ） */
const treeOf = async (box) => (await box.ariaSnapshot()).split('\n').filter((line) => line !== '')

/** @param {import('playwright-core').Locator} button @returns {Promise<Record<string, string>>} 口の、計算された見た目 */
const lookOf = (button) => button.evaluate((element) => {
  const style = getComputedStyle(element)
  return {
    height: style.height,
    padding: style.padding,
    radius: style.borderTopLeftRadius,
    border: `${style.borderTopWidth} ${style.borderTopStyle}`,
    weight: style.fontWeight,
    color: style.color,
    background: style.backgroundColor,
  }
})

describe('Misskey の見た目の、ものに添えた面を、本棚の宣言で（ヘッドレス Chromium）', () => {
  test('頭（user.header）: 指された人の、いま押せる側の口だけが、「…」の口の手前に、同じ高さで並ぶ。見えるのは、絵と短い名前。正式な名前は、読み上げと吹き出し。人の名前は、描かない', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'attachedLibrary')
    const [lender, borrower] = [await draw(page, 'user.header', 'u1'), await draw(page, 'user.header', 'u2')]
    await lender.getByRole('button', { name: '本を貸す' }).waitFor()
    await borrower.getByRole('button', { name: '本を返してもらう' }).waitFor()

    assert.deepEqual([await treeOf(lender), await treeOf(borrower)], [['- button "本を貸す": 貸', '- button "…"'], ['- button "本を返してもらう": 返', '- button "…"']])

    const lend = lender.getByRole('button', { name: '本を貸す' })
    assert.deepEqual(
      await lend.evaluate((button) => [(button.textContent ?? '').trim(), button.tooltipText?.() ?? null, button.querySelectorAll('i.ti-book').length]),
      ['貸', '本を貸す', 1],
    )

    assert.deepEqual(await lookOf(lend), {
      height: '31px',
      padding: '0px 10px',
      radius: '16px',
      border: '0px none',
      weight: '700',
      color: 'rgb(255, 255, 255)',
      background: 'rgba(255, 255, 255, 0.15)',
    })

    const [mine, menu] = await Promise.all(
      [lend, lender.getByRole('button', { name: '…' })].map((button) => button.evaluate((element) => element.getBoundingClientRect().toJSON())),
    )
    assert.deepEqual([mine.right + 4 <= menu.left + 0.5, Math.abs(mine.bottom - menu.bottom) <= 0.5, mine.height], [true, true, 31], '「…」の左に、4px 空けて、下の端を揃える')
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('口を押すと、実行されて、反対の側の口に替わり、フォーカスが、替わった口へ移る。待ちと、済んだ印の窓は、出ない', async (t) => {
    const { page } = await openPage(t, 'attachedLibrary')
    const box = await draw(page, 'user.header', 'u1')

    await box.getByRole('button', { name: '本を貸す' }).focus()
    await page.keyboard.press('Enter')
    await box.getByRole('button', { name: '本を返してもらう' }).waitFor()

    assert.deepEqual(await page.evaluate(() => globalThis.testControl.calls()), ['lend u1'])
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await box.getByRole('button', { name: '本を返してもらう' }).evaluate((button) => button.matches(':focus')), true)
    assert.deepEqual(await treeOf(box), ['- button "本を返してもらう": 返', '- button "…"'])
  })

  for (const site of /** @type {const} */ (['user.header', 'user.popup'])) {
    test(`ものが、待ちの事実を持つあいだ、出ている側の口は、薄くなって、押せない（${site}）。フォーカスは、失わない。事実が偽に戻ると、押せる`, async (t) => {
      const { page } = await openPage(t, 'attachedLibrary')
      const box = await draw(page, site, 'u2')
      const back = box.getByRole('button', { name: '本を返してもらう' })

      const look = () =>
        back.evaluate((button) => [
          button.getAttribute('aria-disabled'),
          /** @type {HTMLButtonElement} */ (button).disabled,
          getComputedStyle(button).opacity,
          getComputedStyle(button).cursor,
          button.matches(':focus'),
        ])

      await back.focus()
      assert.deepEqual(await look(), [null, false, '1', 'pointer', true])

      await page.evaluate(() => globalThis.testControl.setHandling('u2', true))
      await back.and(page.locator('[aria-disabled="true"]')).waitFor()
      assert.deepEqual(await look(), ['true', false, '0.5', 'wait', true])

      await page.keyboard.press('Enter')
      await back.click({ force: true })
      await new Promise((resolve) => { setTimeout(resolve, 200) })
      assert.deepEqual(await page.evaluate(() => globalThis.testControl.calls()), [], '押しても、実行されない')

      await page.evaluate(() => globalThis.testControl.setHandling('u2', false))
      await back.and(page.locator(':not([aria-disabled])')).waitFor()
      assert.deepEqual(await look(), [null, false, '1', 'pointer', true])

      await page.keyboard.press('Enter')
      await box.getByRole('button', { name: '本を貸す' }).waitFor()
      assert.deepEqual(await page.evaluate(() => globalThis.testControl.calls()), ['takeBack u2'])
    })
  }

  test('断られたら、誤りの窓が出る。閉じると、フォーカスは、押した口へ戻り、口は、そのまま', async (t) => {
    const { page } = await openPage(t, 'attachedLibrary')
    const box = await draw(page, 'user.header', 'u1')
    await page.evaluate(() => { globalThis.testControl.failNext() })

    await box.getByRole('button', { name: '本を貸す' }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.waitFor()

    assert.match(await dialog.innerText(), /貸せる本が、ありません/)

    await dialog.getByRole('button').last().click()
    await dialog.waitFor({ state: 'detached' }).catch(() => dialog.waitFor({ state: 'hidden' }))
    assert.equal(await box.getByRole('button', { name: '本を貸す' }).evaluate((button) => button.matches(':focus')), true)
    assert.deepEqual(await page.evaluate(() => globalThis.testControl.calls()), [])
  })

  test('隠した側の口（いま押せない側。押せない理由の文を、吹き出しと説明に持つ）は、フォームごと描かれない（display: none）。支援技術向けの木にも、Tab の止まる所にも、出ない', async (t) => {
    const { page } = await openPage(t, 'attachedLibrary')
    const box = await draw(page, 'user.header', 'u1')
    await box.getByRole('button', { name: '本を貸す' }).waitFor()

    const hidden = await box.evaluate((holder) => {
      /** @param {ParentNode} tree @returns {Element[]} */
      const deep = (tree) => [...tree.querySelectorAll('*')].flatMap((element) => [element, ...(element.shadowRoot === null ? [] : deep(element.shadowRoot))])
      return deep(holder)
        .filter((element) => element.localName === 'button' && element.getAttribute('aria-label') === '本を返してもらう')
        .map((button) => [
          button.getAttribute('title'),
          getComputedStyle(/** @type {Element} */ (button.closest('form'))).display,
          button.getClientRects().length,
          button.closest('.mk-away') !== null,
        ])
    })

    assert.deepEqual(hidden, [['本を返してもらう\n指したものは、もう「借りている が false」です', 'none', 0, true]])

    // 支援技術向けの木（ブラウザーが作るもの。無視される節も、数える）に、隠した側の口の名前も、押せない理由の文も、無い
    const session = await page.context().newCDPSession(page)
    const { nodes } = await session.send('Accessibility.getFullAXTree')
    assert.deepEqual(nodes.map((node) => `${node.name?.value ?? ''} ${node.description?.value ?? ''}`).filter((text) => /本を返してもらう|指したものは/.test(text)), [])

    // Tab は、押せる側の口から、次（「…」）へ進む
    await box.getByRole('button', { name: '本を貸す' }).focus()
    await page.keyboard.press('Tab')
    assert.equal(await box.getByRole('button', { name: '…' }).evaluate((button) => button.matches(':focus')), true)
  })

  test('小窓（user.popup）: 主題の色の枠つきの、丸い口（高さ 28px）。主の操作（貸す）が、もう済んでいる側（返してもらう）の口は、主題の色で塗る', async (t) => {
    const { page } = await openPage(t, 'attachedLibrary')
    // ホストの主題の色（本家の画面では、文書の根に在る）
    await page.evaluate(() => {
      for (const [name, value] of Object.entries({
        accent: 'rgb(134, 179, 0)',
        fg: 'rgb(103, 103, 103)',
        panel: 'rgb(255, 255, 255)',
        fgOnAccent: 'rgb(250, 250, 250)',
      })) document.documentElement.style.setProperty(`--MI_THEME-${name}`, value)
    })

    const [lender, borrower] = [await draw(page, 'user.popup', 'u1'), await draw(page, 'user.popup', 'u2')]

    const shape = { height: '28px', padding: '0px 10px', radius: '999px', border: '1px solid', weight: '700' }
    assert.deepEqual(await lookOf(lender.getByRole('button', { name: '本を貸す' })), { ...shape, color: 'rgb(103, 103, 103)', background: 'rgb(255, 255, 255)' })
    assert.deepEqual(await lookOf(borrower.getByRole('button', { name: '本を返してもらう' })), {
      ...shape,
      color: 'rgb(250, 250, 250)',
      background: 'rgb(134, 179, 0)',
    })
  })

  test('管理の利用者のページ（admin.user）: 本家の MkButton inline と同じ、角の丸い四角の口（幅の下限 100px・padding 7px 14px・角丸 5px。危険の重みは、太字で、誤りの色）。絵と、正式な名前。指せない人の所には、置く先の要素が、作られない',
    async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'attachedLibrary')
    await page.evaluate(() => {
      const colors = { error: 'rgb(236, 65, 55)', buttonBg: 'rgba(0, 0, 0, 0.05)' }
      for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--MI_THEME-${name}`, value)
    })

    const [borrower, lender] = [await draw(page, 'admin.user', 'u2'), await draw(page, 'admin.user', 'u1')]
    await borrower.getByRole('button', { name: '本を取り上げる' }).waitFor()

    assert.deepEqual(
      [await treeOf(borrower), await treeOf(lender), await lender.evaluate((box) => box.children.length)],
      [['- button "本を取り上げる"', '- button "…"'], ['- button "…"'], 1],
    )

    const recall = borrower.getByRole('button', { name: '本を取り上げる' })
    assert.deepEqual(
      await recall.evaluate((button) => [
        (button.textContent ?? '').trim(),
        button.querySelectorAll('i.ti-book-off').length,
        getComputedStyle(button).minWidth,
        getComputedStyle(button).fontSize,
      ]),
      ['本を取り上げる', 1, '100px', '15.2px'],
    )

    assert.deepEqual(await lookOf(recall), {
      height: `${await recall.evaluate((button) => button.getBoundingClientRect().height)}px`,
      padding: '7px 14px',
      radius: '5px',
      border: '0px none',
      weight: '700',
      color: 'rgb(236, 65, 55)',
      background: 'rgba(0, 0, 0, 0.05)',
    })

    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('管理の利用者のページ（admin.user）: 押すと、確かめの窓（問いの文と「OK」「キャンセル」）。「キャンセル」なら、実行しない。「OK」なら、待ちの窓。済むと、もう指せない。置く先の要素は、済んだ印の窓が閉じるまで残り（口は、押せない）、そのあと、置く先の要素ごと消える',
    async (t) => {
    const { page } = await openPage(t, 'attachedLibrary')
    const box = await draw(page, 'admin.user', 'u2')
    const asked = page.getByRole('dialog', { name: 'この人から、本を取り上げますか？', exact: true })
    const done = page.getByRole('dialog', { name: '完了', exact: true })

    await box.getByRole('button', { name: '本を取り上げる' }).click()
    await asked.getByText('この人から、本を取り上げますか？', { exact: true }).waitFor()
    assert.deepEqual(await asked.getByRole('button').allInnerTexts(), ['OK', 'キャンセル'])

    await asked.getByRole('button', { name: 'キャンセル', exact: true }).click()
    await asked.waitFor({ state: 'detached' })
    assert.deepEqual([await page.evaluate(() => globalThis.testControl.calls()), await treeOf(box)], [[], ['- button "本を取り上げる"', '- button "…"']])

    await box.getByRole('button', { name: '本を取り上げる' }).click()
    await asked.getByRole('button', { name: 'OK', exact: true }).click()
    await done.getByRole('img', { name: '完了' }).waitFor()

    assert.deepEqual(
      [await box.getByRole('button', { name: '本を取り上げる', includeHidden: true }).isDisabled(), await box.evaluate((found) => found.children.length)],
      [true, 2],
      '済んだ印のあいだ、置く先の要素は在る（この定義では、人は、一覧に残るので、口は、押せない口として残る）',
    )

    await done.waitFor({ state: 'detached' })

    assert.deepEqual(
      [await page.evaluate(() => globalThis.testControl.calls()), await treeOf(box), await box.evaluate((found) => found.children.length)],
      [['recall u2'], ['- button "…"'], 1],
    )
  })

  test('済むと、その人が一覧から消える（操作が画面から消える）場合も、待ちと済んだ印の窓は、ずっとモーダルで開いていて、フォーカスは窓の中。終わった後に、窓も写しも残らない', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'attachedLibrary')
    await page.evaluate(() => { globalThis.testControl.leaveOnRecall('u2') })
    const box = await draw(page, 'admin.user', 'u2')
    const asked = page.getByRole('dialog', { name: 'この人から、本を取り上げますか？', exact: true })
    const done = page.getByRole('dialog', { name: '完了', exact: true })
    await box.getByRole('button', { name: '本を取り上げる' }).click()
    await asked.getByRole('button', { name: 'OK', exact: true }).waitFor()

    // 描くたびに、開いている窓（去っていく写しは、数えない）の種類・モーダルか・フォーカスの在りかを控える
    await page.evaluate(() => {
      const seen = new Set()
      Reflect.set(globalThis, 'seen', seen)

      const dialogs = (node, found = []) => {
        for (const element of node.querySelectorAll('*')) {
          if (element.localName === 'dialog') found.push(element)
          if (element.shadowRoot !== null) dialogs(element.shadowRoot, found)
        }

        return found
      }

      const step = () => {
        for (const dialog of dialogs(document)) {
          if (!dialog.open || dialog.classList.contains('mk-window-leaving')) continue
          const phase = dialog.querySelector('.mk-loading') !== null ? '待ち' : dialog.querySelector('.mk-window-done') !== null ? '済んだ印' : '確かめ'
          let focused = document.activeElement
          while (focused?.shadowRoot?.activeElement != null) focused = focused.shadowRoot.activeElement
          seen.add(`${phase} modal=${dialog.matches(':modal')} focus=${focused !== null && (focused === dialog || dialog.contains(focused))}`)
        }

        requestAnimationFrame(step)
      }

      step()
    })

    await asked.getByRole('button', { name: 'OK', exact: true }).click()
    await done.getByRole('img', { name: '完了' }).waitFor()
    await done.waitFor({ state: 'detached' })
    await page.waitForTimeout(500)

    const seen = await page.evaluate(() => [...Reflect.get(globalThis, 'seen')])
    assert.deepEqual(seen.filter((line) => !line.startsWith('確かめ')).toSorted(), ['待ち modal=true focus=true', '済んだ印 modal=true focus=true'].toSorted())
    assert.equal(await page.locator('dialog').count(), 0, '窓も、去る窓の写しも、残らない')
    assert.deepEqual([await treeOf(box), await box.evaluate((found) => found.children.length)], [['- button "…"'], 1])
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('どの操作でも指せない利用者の所には、置く先の要素が、作られない', async (t) => {
    const { page } = await openPage(t, 'attachedLibrary')
    const stranger = await draw(page, 'user.header', 'stranger')

    assert.deepEqual([await treeOf(stranger), await stranger.evaluate((box) => box.children.length)], [['- button "…"'], 1])
  })

  test('自分の所の頭には、ページへのリンク（絵と、ページの題。説明は、吹き出し）。押すと、ホストの口で、読み込み直さずに移る。小窓には、出ない', async (t) => {
    const { page, pageErrors } = await openPage(t, 'attachedLibrary')
    const [header, popup] = [await draw(page, 'user.header', 'me'), await draw(page, 'user.popup', 'me')]
    const link = header.getByRole('link', { name: '自分の棚の設定' })

    assert.deepEqual([await treeOf(header), await treeOf(popup)], [['- link "自分の棚の設定":', '  - /url: /library', '- button "…"'], ['- button "…"']])
    assert.deepEqual(await link.evaluate((anchor) => [anchor.tooltipText?.() ?? null, anchor.querySelectorAll('i.ti-books').length]), ['自分の棚の設定', 1])
    assert.deepEqual(await lookOf(link), {
      height: '31px',
      padding: '0px 10px',
      radius: '16px',
      border: '0px none',
      weight: '700',
      color: 'rgb(255, 255, 255)',
      background: 'rgba(255, 255, 255, 0.15)',
    })

    const before = page.url()
    await link.click()

    assert.deepEqual([await page.evaluate(() => globalThis.testControl.navigated()), page.url()], [['/library'], before])
    assert.deepEqual(pageErrors, [])
  })
})
