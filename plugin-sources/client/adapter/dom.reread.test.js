/**
 * dom アダプターが、古くなった状態を、自分から読み直すか、利用者が求めるまで待つかの仕様。
 * どの状態が待つ側かは、表現から導く（dom.requirement.js の rereadWhenAsked。作者は、何も足さない）。導く所は、Node だけで確かめる。
 * 面のふるまい（読み直さない・古くなった印を出す・「読み直す」で読む）は、実際のヘッドレス Chromium で、小さな定義（ensures.fixture.js の library）を描いて確かめる。
 * お気に入りの一覧での確かめは、app/favorite/page.test.js と plugin.page.test.js。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, operation, present, reread, state } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'
import { rereadWhenAsked } from './dom.requirement.js'
import { library, worldOf } from './ensures.fixture.js'
import { openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const person = { kind: /** @type {const} */ ('person'), client: null, identity: 'me' }

/**
 * 照明の一覧（外から読む。項目は、点いているかを持つ）と、点いているか（照明ごとに、あとから読む）と、点けた記録の一覧（照明を、中に持たない）。
 * 点ける（turnOn）と消す（turnOff）は、点いているかについての、排他な操作の組で、照明の一覧と、記録の一覧を変えると宣言している。
 * @param {object} [options]
 * @param {boolean} [options.removable] 真なら、照明を外す操作（remove）がある。排他な操作の組ではなく、照明の一覧を変えると宣言している
 * @param {boolean} [options.reloadable] 真なら、照明の一覧を、外から読み直すだけの操作（reload）がある
 * @param {boolean} [options.watched] 真なら、照明の一覧が、外から届く変化を受ける口（watch）を持つ
 * @param {boolean} [options.aspect] 偽なら、点いているかを読む状態が無い（事実を、一覧の項目だけが持つ）
 * @returns {import('../core/app.js').View[]} 人に見える表現
 */
const lighting = ({ removable = false, reloadable = false, watched = false, aspect = true } = {}) => app('lighting', () => {
  const lamp = entity('lamp', fields({ id: id('照明ID'), name: z.string().meta({ title: '名前' }) }).meta({ title: '照明' }))
  const listedLamp = entity(lamp, fields({ id: id('照明ID'), name: z.string().meta({ title: '名前' }), on: z.boolean().meta({ title: '点いている' }) }).meta({ title: '照明' }))
  const lit = entity(lamp, fields({ id: id('照明ID'), on: z.boolean().meta({ title: '点いている' }) }))
  const record = entity('record', fields({ id: id('記録ID'), text: z.string().meta({ title: '中身' }) }).meta({ title: '記録' }))

  const lamps = state('lamps', z.array(listedLamp), { read: async () => [], ...(watched ? { watch: () => () => {} } : {}) })
  const litState = aspect ? state('lit', lit, { input: fields({ lamp: ref(lamp, '照明') }), read: async ({ lamp: pointed }) => ({ id: pointed.id, on: false }) }) : null
  const records = state('records', z.array(record), { read: async () => [] })
  const idle = state('idle', z.array(record), { read: async () => [] })

  /** @param {boolean} on 指せる照明の条件 */
  const pointing = (on) => fields({ lamp: ref(aspect ? lit : listedLamp, '照明', z.object({ on: z.literal(on) })) })
  const changed = [...(litState === null ? [] : [litState]), lamps, records]
  present(lamps, { name: '照明の一覧' })
  if (litState !== null) present(litState, { name: '点いているか' })
  present(records, { name: '点けた記録' })
  present(idle, { name: 'どの操作も変えない一覧' })
  present(operation('turnOn', { input: pointing(false), changes: changed, ensures: { lamp: z.object({ on: z.literal(true) }) }, run: () => {} }), { name: '点ける' })
  present(operation('turnOff', { input: pointing(true), changes: changed, ensures: { lamp: z.object({ on: z.literal(false) }) }, run: () => {} }), { name: '消す' })
  if (removable) present(operation('remove', { input: fields({ lamp: ref(lamp, '照明') }), changes: [lamps], run: () => {} }), { name: '外す' })
  if (reloadable) present(operation('reload', { changes: [reread(lamps)], run: () => {} }), { name: '読み込む' })
})(undefined).connect(person).describe()

describe('古くなった状態を、利用者が求めるまで読み直さないかを、表現から導く（rereadWhenAsked）', () => {
  describe('基本', () => {
    test('一覧を変えると宣言した操作が、どれも、一覧の中のものの事実を決める操作（排他な操作の組）で、その事実を、別の形を読む状態が持つなら、その一覧が入る', () => {
      assert.deepEqual(rereadWhenAsked(lighting()), ['lamps'])
    })

    test('同じ操作が変えると宣言していても、指したものを中に持たない一覧と、別の形を読む状態そのものは、入らない。どの操作も変えない一覧も、入らない', () => {
      const names = rereadWhenAsked(lighting())

      assert.deepEqual(['records', 'lit', 'idle'].map((name) => names.includes(name)), [false, false, false])
    })
  })

  describe('通常', () => {
    test('排他な操作の組でない操作（項目を外す）も、その一覧を変えると宣言していれば、入らない', () => {
      assert.deepEqual(rereadWhenAsked(lighting({ removable: true })), [])
    })

    test('その一覧を、外から読み直すだけの操作（reread）があっても、入らない（その操作のあとも、覚えは古くなる）', () => {
      assert.deepEqual(rereadWhenAsked(lighting({ reloadable: true })), [])
    })

    test('図書室の定義（借りる・返すのほかに、捨てるが、本の一覧を変える）では、空。捨てるが無ければ、本の一覧が入る', () => {
      const viewsOf = (/** @type {{ discardable: boolean }} */ options) => library(worldOf(), options).connect(person).describe()

      assert.deepEqual([rereadWhenAsked(viewsOf({ discardable: true })), rereadWhenAsked(viewsOf({ discardable: false }))], [[], ['books']])
    })
  })

  describe('特殊', () => {
    test('外から届く変化を受ける口（watch）を持つ一覧は、入らない（外から、古くなったと知らされうる）', () => {
      assert.deepEqual(rereadWhenAsked(lighting({ watched: true })), [])
    })

    test('事実を、一覧の項目だけが持ち、別の形を読む状態が無ければ、入らない（読み直さないと、側が分からない）', () => {
      assert.deepEqual(rereadWhenAsked(lighting({ aspect: false })), [])
    })
  })
})

/** 読んだ値が古くなったことを、読む口の title に出す文（既定の部品の言葉） */
const STALE_NOTE = '読んだあとに、変わっているかもしれません'

/**
 * @param {(page: Page) => Promise<void>} body
 * @param {Record<string, unknown>} [pageOptions]
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (body, pageOptions = {}) => async (t) => {
  const opened = await openPage(t, 'ensures', { page: pageOptions })
  await opened.page.getByRole('region', { name: '本の一覧', exact: true }).getByRole('listitem').nth(2).waitFor()
  await body(opened.page)
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
}

/** @param {Page} page @returns {import('playwright-core').Locator} 本の一覧の区画 */
const books = (page) => page.getByRole('region', { name: '本の一覧', exact: true })
/** @param {Page} page @param {number} index @returns {import('playwright-core').Locator} 本の一覧の、その番目の本 */
const bookAt = (page, index) => books(page).getByRole('listitem').nth(index)
/** @param {Page} page @returns {import('playwright-core').Locator} 本の一覧の読む口の、古くなった印 */
const staleMark = (page) => books(page).getByTitle(STALE_NOTE, { exact: true })
/** @param {Page} page @returns {Promise<string[]>} 外の世界の、呼ばれた記録 */
const callsOf = (page) => page.evaluate(() => /** @type {{ world: { calls: string[] } }} */ (/** @type {unknown} */ (globalThis)).world.calls)
/** 読み直しが、続けて始まらないことを確かめるために、少し待つ */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 300) })

describe('dom の面が、古くなった状態を、自分から読み直すか（実際のブラウザー）', () => {
  describe('基本', () => {
    test('利用者が求めるまで読み直さない一覧は、操作のあと、読み直されない。いまの側は、読まずに替わり、読む口に、古くなった印が付く', onPage(async (page) => {
      await bookAt(page, 0).getByRole('button', { name: '借りる', exact: true }).click()
      await bookAt(page, 0).getByRole('button', { name: '返す', exact: true }).waitFor()
      await staleMark(page).waitFor()
      await settle()

      assert.deepEqual(await callsOf(page), ['books', 'borrow b1'])
      assert.equal(await bookAt(page, 0).getByRole('button', { name: '借りる', exact: true }).count(), 0)
    }, { discardable: false }))

    test('古くなった印の付いた一覧の「読み直す」を押すと、初めから読んで、印が消える', onPage(async (page) => {
      await bookAt(page, 0).getByRole('button', { name: '借りる', exact: true }).click()
      await staleMark(page).waitFor()

      await books(page).getByRole('button', { name: '読み直す', exact: true }).click()
      await staleMark(page).waitFor({ state: 'detached' })

      assert.deepEqual(await callsOf(page), ['books', 'borrow b1', 'books'])
    }, { discardable: false }))
  })

  describe('文書から外れた面', () => {
    test('描き直しの待ちがあるうちに外れた面は、外れている間は読まず（古くなった印を、読んで消さない）、戻した時に読み直す', onPage(async (page) => {
      await settle()
      const before = (await callsOf(page)).length

      await page.evaluate(async () => {
        const { testControl } = /** @type {{ testControl: { invoke: (name: string, input: unknown) => Promise<unknown> } }} */ (/** @type {unknown} */ (globalThis))
        await testControl.invoke('borrow', { book: 'b1' })
        const surface = /** @type {Element} */ (document.querySelector('interactive-ui-surface'))
        surface.remove()
        Reflect.set(globalThis, '__surface', surface)
      })
      await settle()
      const whileAway = (await callsOf(page)).slice(before)
      await page.evaluate(() => { document.body.append(Reflect.get(globalThis, '__surface')) })
      await bookAt(page, 0).getByRole('button', { name: '返す', exact: true }).waitFor()
      await settle()

      // 'books' は、操作したセッションが、指す本を探すために読んだ分。外れた面は、何も読まない
      assert.deepEqual(whileAway, ['books', 'borrow b1'])
      assert.ok((await callsOf(page)).slice(before).includes('books'), '戻した面は読み直す')
    }))
  })

  describe('通常', () => {
    test('ほかのセッションの操作で古くなったときも、一覧は、読み直されない。指された本の、貸し出しの様子だけが、読み直されて、いまの側が替わる', onPage(async (page) => {
      await page.evaluate(() => /** @type {{ testControl: { invoke: (name: string, input: unknown) => Promise<unknown> } }} */ (/** @type {unknown} */ (globalThis)).testControl.invoke('borrow', { book: 'b1' }))
      await bookAt(page, 0).getByRole('button', { name: '返す', exact: true }).waitFor()
      await staleMark(page).waitFor()
      await settle()

      // 2つ目の books は、操作したセッション（まだ、何も読んでいない）が、指した本を探すために、操作の前に読んだもの。操作のあとに、面が読み直したのは、lending b1 だけ
      assert.deepEqual(await callsOf(page), ['books', 'books', 'borrow b1', 'lending b1'])
    }, { discardable: false }))

    test('ほかの操作（捨てる）も変えると宣言している一覧は、操作のあと、面が、自分から読み直す（前からのふるまい）', onPage(async (page) => {
      await bookAt(page, 0).getByRole('button', { name: '借りる', exact: true }).click()
      await bookAt(page, 0).getByRole('button', { name: '返す', exact: true }).waitFor()
      await page.waitForFunction(() => /** @type {{ world: { calls: string[] } }} */ (/** @type {unknown} */ (globalThis)).world.calls.filter((call) => call === 'books').length === 2)
      await settle()

      assert.deepEqual(await callsOf(page), ['books', 'borrow b1', 'books'])
      assert.equal(await staleMark(page).count(), 0)
    }))
  })
})
