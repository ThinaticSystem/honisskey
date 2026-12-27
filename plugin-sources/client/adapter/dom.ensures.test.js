/**
 * dom アダプターが、語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、導いたもの（排他な操作の組・この種類には無い操作）を、
 * 要件の木と、既定の部品に写すことの仕様。要件の木は、Node だけで確かめる。確かめの窓（dialog 要素）は、実際のヘッドレス Chromium で確かめる。
 * 小さな定義（ensures.fixture.js の library）を使う。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present, state } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'
import { requirementsOf } from './dom.requirement.js'
import { library, worldOf } from './ensures.fixture.js'
import { openPage } from '../test-browser/harness.js'

/**
 * @typedef {import('./dom.requirement.js').StateRequirement} StateRequirement
 * @typedef {import('./dom.requirement.js').ThingRequirement} ThingRequirement
 * @typedef {import('./dom.requirement.js').FormState} FormState
 * @typedef {import('playwright-core').Page} Page
 */

const person = { kind: /** @type {const} */ ('person'), client: null, identity: 'me' }

/**
 * @param {import('../core/app.js').Session} session
 * @param {string} stateName
 * @param {Map<string, FormState>} [forms] フォームの様子
 * @returns {ThingRequirement[]} その状態の一覧の、項目の中の、もの
 */
function thingsIn(session, stateName, forms = new Map()) {
  const surface = requirementsOf({ ...session, appName: 'library', views: session.describe(), zones: session.arrange(), forms, isOpen: () => true })
  const found = /** @type {StateRequirement} */ (surface.children.find((child) => child.type === 'state' && child.atom === stateName))
  /** @type {ThingRequirement[]} */
  const things = []
  /** @param {unknown} node */
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (typeof node !== 'object' || node === null) return undefined
    if (/** @type {{ type?: unknown }} */ (node).type === 'thing') things.push(/** @type {ThingRequirement} */ (node))
    // ものの操作のフォームの中は、たどらない
    return Object.entries(node).forEach(([key, inner]) => { if (key !== 'actions' && key !== 'aspects') walk(inner) })
  }
  walk(found.body)
  return things
}

describe('dom の要件の木と、済むと成り立つこと・確かめ・重み', () => {
  describe('基本: 同じ事実についての、排他な操作の組', () => {
    test('ものの要件は、組（exclusive）を持ち、いまの側の操作の名前を持つ。actions は、組の操作を、すべて持つ', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books')

      const [b1, b2] = thingsIn(session, 'books')

      assert.deepEqual(b1.exclusive, [{ key: 'lent', label: '貸し出し中', members: ['borrow', 'giveBack'], current: 'borrow', undetermined: false }])
      assert.deepEqual(b2.exclusive, [{ key: 'lent', label: '貸し出し中', members: ['borrow', 'giveBack'], current: 'giveBack', undetermined: false }])
      assert.deepEqual(b1.actions.map((action) => [action.atom, action.run.enabled]), [['borrow', true], ['giveBack', false], ['discard', true]])
    })

    test('いまの側でない操作の、押せない理由は、もう済んでいる（already_done）', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books')

      const [b1] = thingsIn(session, 'books')

      assert.deepEqual(b1.actions[1].run.refusal, { code: 'already_done', message: '指したものは、もう「貸し出し中 が false」です', first: [], unmet: [] })
    })

    test('事実が、まだ分からないあいだは、組のまま、分からない、と渡す（いまの側は null）。読んだあとは、決まる', async () => {
      const session = library(worldOf(), { listed: false }).connect(person)
      await session.load('books')

      const unknown = thingsIn(session, 'books')[0].exclusive
      await session.load('lending', { book: 'b1' })
      const known = thingsIn(session, 'books')[0].exclusive

      assert.deepEqual(unknown, [{ key: 'lent', label: '貸し出し中', members: ['borrow', 'giveBack'], current: null, undetermined: true }])
      assert.deepEqual(known, [{ key: 'lent', label: '貸し出し中', members: ['borrow', 'giveBack'], current: 'borrow', undetermined: false }])
    })

    test('操作のあとは、読み直さずに、いまの側が替わる', async () => {
      const world = worldOf()
      const session = library(world, { listed: false }).connect(person)
      await session.load('books')
      for await (const element of session.invoke('borrow', { book: 'b1' })) assert.equal('error' in element, false)

      assert.equal(thingsIn(session, 'books')[0].exclusive?.[0].current, 'giveBack')
      assert.deepEqual(world.calls, ['books', 'lending b1', 'borrow b1'])
    })
  })

  describe('通常: 重みと、確かめ', () => {
    test('重みは、フォームと、実行の要件に載る。書いていない操作は、鍵ごと無い', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books')

      const [borrow, giveBack, discard] = thingsIn(session, 'books')[0].actions

      assert.deepEqual([borrow.weight, borrow.run.weight, discard.weight, discard.run.weight], ['primary', 'primary', 'danger', 'danger'])
      assert.deepEqual([Object.hasOwn(giveBack, 'weight'), Object.hasOwn(giveBack.run, 'weight')], [false, false])
    })

    test('確かめを宣言した操作のフォームは、confirm を持つ。問うていなければ、asking は null。宣言していない操作は、鍵ごと無い', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books')

      const [borrow, giveBack, discard] = thingsIn(session, 'books')[1].actions

      assert.deepEqual([giveBack.confirm, discard.confirm, Object.hasOwn(borrow, 'confirm')], [{ asking: null }, { asking: null }, false])
    })

    test('問うているあいだ（フォームの様子の asking）は、confirm.asking に、問いの文を持つ', async () => {
      const session = library(worldOf()).connect(person)
      await session.load('books')
      const forms = new Map([['giveBack:b2', { busy: false, element: null, issues: [], downloadUrl: null, asking: '本を返しますか？' }]])

      const giveBack = thingsIn(session, 'books', forms)[1].actions[1]

      assert.deepEqual([giveBack.confirm, giveBack.failure, giveBack.busy], [{ asking: '本を返しますか？' }, null, false])
    })
  })

  describe('通常: この種類には無い操作', () => {
    test('条件が、種類を分ける項目についてのものなら、合わない種類のものからは、操作を外す（押せない操作としても出さない）', () => {
      const session = library(worldOf()).connect(person)

      const [inquiry, news] = thingsIn(session, 'notices')

      assert.deepEqual(inquiry.actions.map((action) => action.atom), ['answer'])
      assert.deepEqual(news.actions, [])
    })

    test('段 2 の語を、1つも書いていない定義でも、条件から導いて、外す（段 3 の 追 5。段 2 では、語を書いた定義だけ、だった）', () => {
      const session = app('plainNotices', () => {
        const notice = entity('plainNotice', z.discriminatedUnion('kind', [
          z.object({ id: id('ID'), kind: z.literal('inquiry') }).meta({ title: '問い合わせ' }),
          z.object({ id: id('ID'), kind: z.literal('news') }).meta({ title: 'お知らせ' }),
        ]))
        const notices = state('notices', z.array(notice), { read: () => [{ id: 'n1', kind: /** @type {const} */ ('inquiry') }, { id: 'n2', kind: /** @type {const} */ ('news') }] })
        present(notices, { name: '知らせ' })
        present(operation('answer', { input: fields({ notice: ref(notice, '知らせ', z.object({ kind: z.literal('inquiry') })) }), changes: [], run: () => {} }), { name: '返事をする' })
      })(undefined).connect(person)

      const [inquiry, news] = thingsIn(session, 'notices')

      // 段 3 の 追 5 で、期待を変えた（前は [[true], [false]]。お知らせに、押せない「返事をする」が出ていた）
      assert.deepEqual([inquiry.actions.map((action) => action.run.enabled), news.actions.map((action) => action.run.enabled)], [[true], []])
    })
  })
})

/**
 * @param {(page: Page) => Promise<void>} body
 * @param {Record<string, unknown>} [pageOptions]
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (body, pageOptions = {}) => async (t) => {
  const opened = await openPage(t, 'ensures', { page: pageOptions })
  await opened.page.waitForFunction(() => (document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('li').length ?? 0) >= 3)
  await body(opened.page)
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
}

/** @param {Page} page @returns {Promise<string[][]>} 本ごとの、出ている操作のボタンの名前（別の形を読む口「貸し出しの様子」は除く）。画面の順 */
const buttonsByBook = (page) => page.evaluate(() => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('iu-state:first-of-type li') ?? [])]
  .map((item) => [...item.querySelectorAll('form[novalidate] button')].map((button) => button.textContent?.trim() ?? '').filter((name) => name !== '貸し出しの様子')))
/** @param {Page} page @returns {Promise<string[]>} 外の世界の、呼ばれた記録 */
const callsOf = (page) => page.evaluate(() => /** @type {{ world: { calls: string[] } }} */ (/** @type {unknown} */ (globalThis)).world.calls)
/** @param {Page} page @returns {Promise<{ open: boolean, modal: boolean, text: string, buttons: string[], focused: string } | null>} 開いている確かめの窓 */
const dialogOf = (page) => page.evaluate(() => {
  const root = document.querySelector('interactive-ui-surface')?.shadowRoot
  const dialog = root?.querySelector('dialog') ?? null
  if (dialog === null) return null
  return {
    open: dialog.open,
    modal: dialog.matches(':modal'),
    text: dialog.querySelector('p')?.textContent ?? '',
    buttons: [...dialog.querySelectorAll('button')].map((button) => button.textContent ?? ''),
    focused: root?.activeElement?.textContent ?? '',
  }
})

describe('dom の既定の部品と、済むと成り立つこと・確かめ・重み（実際のブラウザー）', () => {
  test('排他な操作の組は、いまの側の操作だけを出す。借りると、読み直しを待たずに、返すに替わる', onPage(async (page) => {
    assert.deepEqual(await buttonsByBook(page), [['借りる', '捨てる'], ['返す', '捨てる'], ['借りる', '捨てる']])

    await page.getByRole('button', { name: '借りる', exact: true }).first().click()
    await page.waitForFunction(() => [...(document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('iu-state li')?.querySelectorAll('button') ?? [])].some((button) => button.textContent?.trim() === '返す'))

    assert.deepEqual(await buttonsByBook(page), [['返す', '捨てる'], ['返す', '捨てる'], ['借りる', '捨てる']])
    assert.deepEqual((await callsOf(page)).filter((call) => call.startsWith('lending')), [], '貸し出しの様子は、読みに行かない')
  }))

  test('事実が、まだ分からないあいだは、組の操作を、すべて出す', onPage(async (page) => {
    assert.deepEqual((await buttonsByBook(page))[0], ['借りる', '返す', '捨てる'])
  }, { listed: false }))

  test('確かめを宣言した操作を押すと、dialog 要素の窓が、モーダルで開く。問いの文と、ボタン2つ（やめる・実行する）を持ち、フォーカスは、やめる', onPage(async (page) => {
    await page.getByRole('button', { name: '返す', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog')?.open === true)

    assert.deepEqual(await dialogOf(page), { open: true, modal: true, text: '本を返しますか？', buttons: ['やめる', '実行する'], focused: 'やめる' })
    assert.equal((await callsOf(page)).includes('giveBack b2'), false, 'まだ実行していない')
  }))

  test('窓で「実行する」を押すと、窓が閉じて、実行する', onPage(async (page) => {
    await page.getByRole('button', { name: '返す', exact: true }).click()
    await page.getByRole('button', { name: '実行する', exact: true }).click()
    await page.waitForFunction(() => /** @type {{ world: { calls: string[] } }} */ (/** @type {unknown} */ (globalThis)).world.calls.includes('giveBack b2'))
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog') === null)

    assert.deepEqual((await buttonsByBook(page))[1], ['借りる', '捨てる'])
  }))

  test('窓で「やめる」を押すと、窓が閉じて、実行しない。失敗の文言も出さない。もう1度押すと、もう1度問う', onPage(async (page) => {
    await page.getByRole('button', { name: '返す', exact: true }).click()
    await page.getByRole('button', { name: 'やめる', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog') === null)

    assert.equal((await callsOf(page)).includes('giveBack b2'), false)
    assert.equal(await page.evaluate(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelectorAll('[role="alert"]').length), 0)
    await page.getByRole('button', { name: '返す', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog')?.open === true)
  }))

  test('Esc で窓を閉じると、やめる（ネイティブの dialog の閉じ方）', onPage(async (page) => {
    await page.getByRole('button', { name: '返す', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog')?.open === true)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog') === null)

    assert.equal((await callsOf(page)).includes('giveBack b2'), false)
  }))

  test('入力による確かめ: 問いの文が返る入力のときだけ、窓が開く。入力に書いた値は、問うたときのまま、実行に渡る', onPage(async (page) => {
    // 本1 は、確かめない
    await page.getByRole('button', { name: '捨てる', exact: true }).first().click()
    await page.waitForFunction(() => /** @type {{ world: { calls: string[] } }} */ (/** @type {unknown} */ (globalThis)).world.calls.includes('discard b1'))
    assert.equal(await dialogOf(page), null)

    // 本3 は、珍しいので、確かめる
    await page.getByRole('button', { name: '捨てる', exact: true }).nth(2).click()
    await page.waitForFunction(() => document.querySelector('interactive-ui-surface')?.shadowRoot?.querySelector('dialog')?.open === true)
    assert.equal((await dialogOf(page))?.text, '珍しい本本3を捨てますか？')
    await page.getByRole('button', { name: '実行する', exact: true }).click()
    await page.waitForFunction(() => /** @type {{ world: { calls: string[] } }} */ (/** @type {unknown} */ (globalThis)).world.calls.includes('discard b3'))
  }))

  test('重みは、フォームのクラスに写る（主は primary、危険は danger）。この種類には無い操作は、ボタンが出ない', onPage(async (page) => {
    const facts = await page.evaluate(() => {
      const root = document.querySelector('interactive-ui-surface')?.shadowRoot
      /** @param {string} name */
      const classOf = (name) => [...(root?.querySelectorAll('form[novalidate]') ?? [])].find((form) => form.querySelector('button')?.textContent?.trim() === name)?.className ?? null
      const notices = [...(root?.querySelectorAll('iu-state') ?? [])].find((section) => section.querySelector('h2')?.textContent === '知らせ')
      return {
        classes: [classOf('借りる'), classOf('返す'), classOf('捨てる')],
        answers: [...(notices?.querySelectorAll('li') ?? [])].map((item) => [...item.querySelectorAll('button')].map((button) => button.textContent?.trim())),
      }
    })

    assert.deepEqual(facts, { classes: ['primary', '', 'danger'], answers: [['返事をする'], []] })
  }))
})
