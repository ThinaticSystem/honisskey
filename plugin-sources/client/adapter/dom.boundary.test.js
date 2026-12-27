/**
 * 部品の境界（カスタム要素、影の木）で起きることの記録。実際のヘッドレス Chromium で、misskey（関係なし）の画面を相手に確かめる。
 * 同じ画面を、3通りの部品で描いて、同じ観察をする。
 * - 影の木なし: 既定の部品（部品の要素の子としてじかに描く）
 * - 影の木あり・手当てなし: 入力と実行を、影の木の中に描くだけ
 * - 影の木あり・手当てあり: フォームに加わるカスタム要素にし、送信の求めと、説明の参照を、部品の中で補う
 * 期待値は、決めごとではなく、観察した事実。ブラウザーの挙動が変われば、ここが変わる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { accessibleNodes, openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

/** 偽の鍵 */
const API_KEY = 'placeholder'
const HOST = 'https://example.social'
/** 観察の待ち時間（ms）。起きないことを確かめるときは、これだけ待って、起きなかったと見なす */
const WAIT = 1_500

/**
 * @param {import('node:test').TestContext} t
 * @param {string} style test-browser/page/observe.js の STYLES の名前
 * @param {Record<string, unknown>} [pageOptions]
 * @returns {Promise<Opened>}
 */
const open = (t, style, pageOptions = {}) => openPage(t, 'misskey', { page: { expectedToken: API_KEY, style, ...pageOptions } })

/** @param {Opened} opened */
const assertClean = (opened) => assert.deepEqual(
  { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
  { pageErrors: [], consoleErrors: [], blockedRequests: [] },
)

/** @param {Page} page @returns {Promise<string>} フォーカスのある要素（影の木の中まで）の「要素名[type] 文字」 */
const focused = (page) => page.evaluate(() => {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  if (active === null || active === document.body) return ''
  const type = active.getAttribute('type')
  return `${active.localName}${type === null ? '' : `[${type}]`} ${active.textContent.trim()}`.trim()
})

/** @param {Page} page @param {() => Promise<unknown>} waiting @returns {Promise<boolean>} 待ち時間のうちに起きたか */
const happens = (page, waiting) => waiting().then(() => true, () => false)

const url = (/** @type {Page} */ page) => page.getByRole('textbox', { name: 'インスタンスURL', exact: true })
const key = (/** @type {Page} */ page) => page.locator('input[type="password"]')
const submitted = (/** @type {Page} */ page) => page.getByRole('status').filter({ hasText: '接続設定 ✓' })

/**
 * @param {Page} page
 * @param {string} role
 * @param {string} name
 * @returns {Promise<string[]>} その役割と名前の要素の、支援技術に伝わる説明
 */
async function descriptions(page, role, name) {
  return (await accessibleNodes(page)).filter((node) => node.role === role && node.name === name).map((node) => node.description)
}

/**
 * ラベルと入力、フォームの送信、入力の値、フォーカスを観察する。
 * @param {import('node:test').TestContext} t
 * @param {string} style
 */
async function observeForm(t, style) {
  // Enter での送信
  const first = await open(t, style)
  const labelled = await url(first.page).count()
  await first.page.getByText('インスタンスURL', { exact: true }).click()
  const labelClickFocuses = await focused(first.page)
  await url(first.page).fill(HOST)
  await key(first.page).fill(API_KEY)
  await key(first.page).press('Enter')
  const enterSubmits = await happens(first.page, () => submitted(first.page).waitFor({ timeout: WAIT }))
  assertClean(first)

  // ボタンでの送信と、入力の値と、送信の後
  const second = await open(t, style)
  await url(second.page).fill(HOST)
  await key(second.page).fill(API_KEY)
  await url(second.page).focus()
  await second.page.keyboard.press('Tab')
  const afterOneTab = await focused(second.page)
  await second.page.keyboard.press('Tab')
  const afterTwoTabs = await focused(second.page)
  await second.page.getByRole('button', { name: '接続設定', exact: true }).click()
  const clickSubmits = await happens(second.page, () => submitted(second.page).waitFor({ timeout: WAIT }))
  const valueReaches = clickSubmits && await second.page.getByRole('region', { name: '接続先', exact: true }).filter({ hasText: HOST }).count() === 1
  const afterSubmit = clickSubmits
    ? { focus: await focused(second.page), urlIsEmpty: await url(second.page).inputValue() === '', keyIsEmpty: await key(second.page).inputValue() === '' }
    : null
  assertClean(second)

  // 不正な入力（インスタンスURL を空のまま）。ボタンで送信できない部品でも同じ観察になるよう、フォームに直接、送信を求める
  const third = await open(t, style)
  await key(third.page).fill(API_KEY)
  await third.page.evaluate(() => {
    /** @param {ParentNode} root @returns {HTMLFormElement | null} */
    const find = (root) => {
      for (const element of root.querySelectorAll('*')) {
        if (element instanceof HTMLFormElement) return element
        const inner = element.shadowRoot === null ? null : find(element.shadowRoot)
        if (inner !== null) return inner
      }
      return null
    }
    find(document)?.requestSubmit()
  })
  await third.page.locator('[aria-invalid="true"]').first().waitFor()
  await third.page.evaluate(() => document.querySelector('interactive-ui-surface').updateComplete)
  const invalid = {
    described: (await descriptions(third.page, 'textbox', 'インスタンスURL')).map((description) => description !== ''),
    focusMoves: (await focused(third.page)).startsWith('input[url]'),
  }
  assertClean(third)

  return { labelled, labelClickFocuses, enterSubmits, afterOneTab, afterTwoTabs, clickSubmits, valueReaches, afterSubmit, invalid }
}

/**
 * 部品をまたぐ説明の参照を観察する。ものの操作のボタン（実行の部品）は、ものの中身（ものの部品が描く）を、説明として指す。
 * @param {import('node:test').TestContext} t
 * @param {string} style
 * @returns {Promise<boolean[]>} 「リアクションを付ける」のボタンごとに、説明に、ものの中身（ノートの書き手）が入っているか
 */
async function observeCrossReference(t, style) {
  const opened = await open(t, style, { connection: { host: HOST, token: API_KEY } })
  await opened.context.route('https://emoji.invalid/my_emoji.png', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wn8AAAAASUVORK5CYII=', 'base64') }))
  await opened.page.evaluate(() => globalThis.testControl.invoke('reload', undefined, 'person'))
  await opened.page.getByRole('listitem').filter({ hasText: 'alice' }).waitFor()
  await opened.page.evaluate(() => document.querySelector('interactive-ui-surface').updateComplete)
  const found = (await descriptions(opened.page, 'button', 'リアクションを付ける')).map((description) => description.includes('alice'))
  assertClean(opened)
  return found
}

/**
 * CSS の届き方を観察する。
 * @param {import('node:test').TestContext} t
 * @param {string} style
 */
async function observeStyles(t, style) {
  const opened = await open(t, style)
  const observed = await opened.page.evaluate(() => {
    const outsider = document.body.appendChild(document.createElement('label'))
    /** @param {ParentNode} root @param {string} selector @returns {globalThis.Element | null} */
    const find = (root, selector) => {
      const direct = root.querySelector(selector)
      if (direct !== null) return direct
      for (const element of root.querySelectorAll('*')) {
        const inner = element.shadowRoot === null ? null : find(element.shadowRoot, selector)
        if (inner !== null) return inner
      }
      return null
    }
    const surface = document.querySelector('interactive-ui-surface')
    const label = find(surface.shadowRoot, 'label')
    const input = find(surface.shadowRoot, 'input[type="url"]')
    const host = find(surface.shadowRoot, 'iu-field, iu-shadow-field, iu-bare-shadow-field, iu-compact-field')
    return {
      // 面の CSS の、要素を名指しした規則（label { text-decoration: underline }）
      ruleReachesInside: getComputedStyle(label).textDecorationLine === 'underline',
      // 面の CSS の、部品の要素そのものを指す規則（outline）
      ruleReachesHost: getComputedStyle(host).outlineStyle === 'dashed',
      // 面の CSS の ::part(label)（部品が part で出した要素）
      partReaches: getComputedStyle(label).color === 'rgb(0, 128, 0)',
      // 面が決めた変数（部品の CSS が var() で使っていれば効く）
      variableReaches: getComputedStyle(input).backgroundColor === 'rgb(255, 250, 205)',
      // 継がれる値（書体）
      fontInherits: getComputedStyle(label).fontFamily === getComputedStyle(surface).fontFamily,
      // 面の CSS は、面の外へは出ない
      leaksOutside: getComputedStyle(outsider).textDecorationLine === 'underline',
    }
  })
  assertClean(opened)
  return observed
}

describe('部品の境界（カスタム要素と影の木）で起きること', () => {
  describe('影の木なし（既定の部品）', () => {
    test('ラベルは入力の名前になり、Enter でもボタンでも送信でき、値は届き、送信の後は空に戻り、不正は入力に結び付いてフォーカスが移る', async (t) => {
      assert.deepEqual(await observeForm(t, 'reach'), {
        labelled: 1,
        labelClickFocuses: 'input[url]',
        enterSubmits: true,
        afterOneTab: 'input[password]',
        afterTwoTabs: 'button 接続設定',
        clickSubmits: true,
        valueReaches: true,
        afterSubmit: { focus: 'button 接続設定', urlIsEmpty: true, keyIsEmpty: true },
        invalid: { described: [true], focusMoves: true },
      })
    })

    test('ものの操作のボタンは、別の部品が描いた、ものの中身を、id の参照で説明にできる', async (t) => {
      assert.deepEqual(await observeCrossReference(t, 'reach'), [true])
    })

    test('面の CSS は、部品の中の要素にも、部品の要素にも届く。面の外へは出ない', async (t) => {
      assert.deepEqual(await observeStyles(t, 'reach'), {
        ruleReachesInside: true, ruleReachesHost: true, partReaches: false, variableReaches: false, fontInherits: true, leaksOutside: false,
      })
    })
  })

  describe('影の木あり・手当てなし', () => {
    test('ラベルは入力の名前になり、Tab も進むが、Enter でもボタンでも送信できない。不正の結び付けと、フォーカスの移動は働く', async (t) => {
      assert.deepEqual(await observeForm(t, 'shadowedBare'), {
        labelled: 1,
        labelClickFocuses: 'input[url]',
        enterSubmits: false,
        afterOneTab: 'input[password]',
        afterTwoTabs: 'button 接続設定',
        clickSubmits: false,
        valueReaches: false,
        afterSubmit: null,
        invalid: { described: [true], focusMoves: true },
      })
    })

    test('ものの操作のボタンは、影の木の外の、ものの中身を、id の参照では説明にできない', async (t) => {
      assert.deepEqual(await observeCrossReference(t, 'shadowedBare'), [false])
    })
  })

  describe('影の木あり・手当てあり（フォームに加わるカスタム要素、送信の求め、要素そのものを指す説明）', () => {
    test('影の木なしと同じに働く', async (t) => {
      assert.deepEqual(await observeForm(t, 'shadowed'), {
        labelled: 1,
        labelClickFocuses: 'input[url]',
        enterSubmits: true,
        afterOneTab: 'input[password]',
        afterTwoTabs: 'button[button] 接続設定',
        clickSubmits: true,
        valueReaches: true,
        afterSubmit: { focus: 'button[button] 接続設定', urlIsEmpty: true, keyIsEmpty: true },
        invalid: { described: [true], focusMoves: true },
      })
    })

    test('ものの操作のボタンは、影の木の外の、ものの中身を、要素そのものを指して説明にできる', async (t) => {
      assert.deepEqual(await observeCrossReference(t, 'shadowed'), [true])
    })

    test('面の CSS は、部品の中の要素には届かない。届くのは、部品の要素、part で出した要素、変数、継がれる値', async (t) => {
      assert.deepEqual(await observeStyles(t, 'shadowed'), {
        ruleReachesInside: false, ruleReachesHost: true, partReaches: true, variableReaches: true, fontInherits: true, leaksOutside: false,
      })
    })
  })

  describe('複数のものを指す入力（いくつでも選べる選択。値は、選んだ数だけ、フォームの値に加わる）', () => {
    /** @param {Page} page @returns {Promise<unknown[]>} 実行に届いた入力（指した札の、見分ける値の並び。項目ごと省かれたら omitted） */
    const received = (page) => page.evaluate(() => globalThis.testControl.received())

    test('2つ選んで実行すると、選んだ2つが、配列で届く。成功の後は、何も選んでいない状態に戻る', async (t) => {
      const opened = await openPage(t, 'several')
      const { page } = opened
      const bundled = page.getByRole('listbox', { name: '束ねる札', exact: true })

      assert.deepEqual(await bundled.locator('option').allTextContents(), ['red', 'green', 'blue'], '選択肢は、いま指せるもの。空の選択肢は無い')
      await bundled.selectOption(['red', 'blue'])
      await page.getByRole('button', { name: '束ねる', exact: true }).click()
      await page.getByRole('status').filter({ hasText: '束ねる ✓' }).waitFor()

      assert.deepEqual(await received(page), [['red', 'blue']])
      assert.deepEqual(await bundled.evaluate((/** @type {HTMLSelectElement} */ select) => [...select.selectedOptions].map((option) => option.value)), [])
      assertClean(opened)
    })

    test('何も選ばずに実行すると、省けない入力には空の配列が届き、省ける入力は項目ごと省かれる', async (t) => {
      const opened = await openPage(t, 'several')
      const { page } = opened

      await page.getByRole('button', { name: '束ねる', exact: true }).click()
      await page.getByRole('status').filter({ hasText: '束ねる ✓' }).waitFor()
      await page.getByRole('button', { name: '添える', exact: true }).click()
      await page.getByRole('status').filter({ hasText: '添える ✓' }).waitFor()

      assert.deepEqual(await received(page), [[], 'omitted'])
      assertClean(opened)
    })
  })

  describe('影の木を持つ部品の中に、影の木を持たない部品を入れたとき（フォームだけを影の木にする）', () => {
    test('中の部品の CSS（面の影の木に入っている）は届かず、箱を作らない指定も外れる。送信と値は働く', async (t) => {
      const opened = await open(t, 'shadowedForm')
      const { page } = opened
      const styles = await page.evaluate(() => {
        const form = document.querySelector('interactive-ui-surface').shadowRoot.querySelector('iu-shadow-form')
        const label = form.shadowRoot.querySelector('label')
        return { labelWeight: getComputedStyle(label).fontWeight, fieldHostDisplay: getComputedStyle(form.shadowRoot.querySelector('iu-field')).display }
      })
      await url(page).fill(HOST)
      await key(page).fill(API_KEY)
      await key(page).press('Enter')
      const enterSubmits = await happens(page, () => submitted(page).waitFor({ timeout: WAIT }))

      // 既定の CSS では、ラベルの太さは 600、入力の部品の要素は display: contents
      assert.deepEqual({ styles, enterSubmits }, { styles: { labelWeight: '400', fieldHostDisplay: 'block' }, enterSubmits: true })
      assertClean(opened)
    })
  })
})
