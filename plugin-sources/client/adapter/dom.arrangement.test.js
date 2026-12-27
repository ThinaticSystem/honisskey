/**
 * dom アダプターが、配置（session.arrange()）を写すことの仕様。関係を付けた misskey・job・reservation の定義と、
 * どの呼び出し元にも見える小さな定義（arranged.fixture.js の gated と chain と derivedHolder）で、実際のヘッドレス Chromium に描いた画面を確かめる。
 * 関係を付けない定義の画面は、dom.test.js と apps.dom.test.js が確かめる。
 * どのテストも、最後に、未捕捉のエラー・コンソールのエラー・外へ向かって止めた要求が無いことを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { accessibleNodes, expandZone, layoutProblemsAtWidths, linesOutsideNamesAndValues, openPage, structure, visibleLines } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

/** 偽の鍵。実在の鍵ではなく、偽の api が、合ったかどうかだけを見る */
const API_KEY = 'placeholder'
const HOST = 'https://example.social'
const SURFACE = 'interactive-ui-surface'
const NARROW = 390
const WIDE = 1280
/** 接続設定の直後にスクロールが動かないことを確かめるとき、先にスクロールしておく量（px） */
const PRESCROLL = 60

/** 1×1 の PNG。ノートが指す絵文字の画像の要求を、外へ出さずに、これで答える */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wn8AAAAASUVORK5CYII=', 'base64')
/** @param {Opened} opened */
const serveEmoji = (opened) => opened.context.route('https://emoji.invalid/my_emoji.png', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))

/** @param {Page} page @returns {Promise<{ betweenZones: number, insideZone: number }>} 区画どうしの間と、最初の区画の中の、縦の空き（px） */
const gaps = (page) => page.evaluate((selector) => {
  const [first, second] = document.querySelector(selector).shadowRoot.querySelectorAll('.zone')
  // 区画の中身のじかの子は、箱を作らない部品の要素。その中の、箱を作る要素どうしを比べる
  const [upper, lower] = first.querySelectorAll(':scope > .zone-body > * > :is(section, form)')
  return {
    betweenZones: second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
    insideZone: lower.getBoundingClientRect().top - upper.getBoundingClientRect().bottom,
  }
}, SURFACE)

/** @param {Page} page @returns {Promise<string>} フォーカスのある要素の「要素名 文字」 */
const focused = (page) => page.evaluate((selector) => {
  const active = document.querySelector(selector).shadowRoot.activeElement
  return active === null ? '' : `${active.localName} ${active.textContent.trim()}`
}, SURFACE)

/** @param {Page} page @returns {Promise<{ y: number, room: number }>} 文書のスクロールの位置と、スクロールできる量（px） */
const scrolled = (page) => page.evaluate(() => ({ y: scrollY, room: document.documentElement.scrollHeight - innerHeight }))

/** @param {Page} page 画面から接続設定を保存する。接続の区画は、開いていること */
async function configure(page) {
  await textbox(page, 'インスタンスURL').fill(HOST)
  await apiKeyInput(page).fill(API_KEY)
  await button(page, '接続設定').click()
  await status(page, '接続設定 ✓').waitFor()
}

/** 保存済みの接続設定。ページを開き直した後の様子を作るために、テスト用のページへ渡す */
const STORED = { connection: { host: HOST, token: API_KEY } }

/**
 * 関係を付けた組み立てのテスト用のページを開いて body を実行し、最後に、エラーと外への要求が無いことを確かめる。
 * misskey の偽のノートが指す絵文字の画像は、どのテストでも、外へ出さずに手元の PNG で答える。
 * @param {string} title test-browser/page/<title>.js
 * @param {number} width 表示領域の幅
 * @param {(opened: Opened) => Promise<void>} body
 * @param {Record<string, unknown>} [pageOptions]
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onArranged = (title, width, body, pageOptions = {}) => async (t) => {
  const opened = await openPage(t, title, { page: { arranged: true, expectedToken: API_KEY, ...pageOptions }, width })
  await serveEmoji(opened)
  await body(opened)
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
}

/** @param {Page} page @param {string} name 見出しの文言 */
const region = (page, name) => page.getByRole('region', { name, exact: true })
/** @param {Page | Locator} scope @param {string} name */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
/** @param {Page | Locator} scope @param {string} name */
const textbox = (scope, name) => scope.getByRole('textbox', { name, exact: true })
/** @param {Page | Locator} scope @param {string} name */
const spinbutton = (scope, name) => scope.getByRole('spinbutton', { name, exact: true })
/** @param {Page | Locator} scope @param {string} name */
const combobox = (scope, name) => scope.getByRole('combobox', { name, exact: true })
/** @param {Page | Locator} scope @param {string | RegExp} text その項目が含む文字 */
const listitem = (scope, text) => scope.getByRole('listitem').filter({ hasText: text })
/** @param {Page} page @param {string | RegExp} text */
const status = (page, text) => page.getByRole('status').filter({ hasText: text })
/** @param {Page} page APIキーの入力部品。password の入力は textbox の役割を持たないので、型で探す */
const apiKeyInput = (page) => page.locator('input[type="password"]')
/** @param {Locator} control */
const isFocused = (control) => control.evaluate((element) => element.getRootNode().activeElement === element)
/** 画面の外の呼び出し元（既定は agent）として操作を実行する @param {Page} page @param {string} name @param {unknown} [input] @param {string} [kind] */
const invokeOutside = (page, name, input, kind = 'agent') => page.evaluate(([operation, value, caller]) => globalThis.testControl.invoke(operation, value, caller), [name, input, kind])

/**
 * @param {Page} page
 * @returns {Promise<{ element: string, open: boolean | null, headings: string[] }[]>}
 *   区画ごとの、区切りの要素の名前、開閉（区画の名前で開閉できなければ null、できるなら開いているか）、中の見出しを「階層 文言」で並べたもの。
 *   開閉できる区画は、開閉のボタンが伝える状態と、中身が実際に見えているかが食い違えば、例外にする
 */
const outline = (page) => page.evaluate(async (selector) => {
  // 押した直後に読んでも、描き直しが済んだ画面を読む
  await document.querySelector(selector).updateComplete
  return [...document.querySelector(selector).shadowRoot.querySelectorAll('.zone')].map((zone) => {
  const toggle = zone.querySelector(':scope > h2 > button, :scope > .heading-row > h2 > button')
  const body = zone.querySelector(':scope > .zone-body')
  const shown = body === null || body.getClientRects().length > 0
  const open = toggle === null ? null : toggle.getAttribute('aria-expanded') === 'true'
  if (open !== null && toggle.getAttribute('aria-controls') !== body.id) throw new Error('開閉のボタンが、中身を指していない')
  if ((open ?? true) !== shown) throw new Error(`開閉の状態（${open}）と、中身が見えているか（${shown}）が食い違う`)
    return {
      element: zone.localName,
      open,
      headings: [...zone.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) => `${heading.localName.slice(1)} ${heading.textContent.trim()}`),
    }
  })
}, SURFACE)

/** @param {Page} page @returns {Promise<string[]>} 区画の名前。画面の順 */
const zoneNames = async (page) => (await outline(page)).map((zone) => zone.headings[0].slice(2))

/**
 * @param {Page} page
 * @param {string} headingName 見出しの行にある見出しの文言
 * @returns {Promise<{ beside: string[], sameLine: boolean }>}
 *   beside は、見出しと同じ行の箱にある、見出し以外のものの文字。sameLine は、それらが見出しと縦に重なっている（同じ行に見える）か
 */
const headingRow = (page, headingName) => page.evaluate(([selector, name]) => {
  const headings = [...document.querySelector(selector).shadowRoot.querySelectorAll('.heading-row > :is(h2, h3)')]
  const heading = headings.find((candidate) => candidate.textContent.trim() === name)
  const others = [...heading.parentElement.children].filter((child) => child !== heading)
  const { top, bottom } = heading.getBoundingClientRect()
  return {
    beside: others.map((other) => other.innerText.trim().replace(/\s+/g, ' ')),
    sameLine: others.every((other) => {
      const rect = other.querySelector('button, dt')?.getBoundingClientRect() ?? other.getBoundingClientRect()
      return rect.top < bottom && rect.bottom > top
    }),
  }
}, [SURFACE, headingName])

/** @param {Locator} control @returns {Promise<boolean>} 表示領域の中に、全体が入っているか */
const inViewport = (control) => control.evaluate((element) => {
  const rect = element.getBoundingClientRect()
  return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
})

/**
 * @param {Page} page
 * @returns {Promise<string[][]>} 区画ごとの、目立つ実行ボタン（地の色が、画面の文字の色で塗られているボタン）の名前
 */
const prominentButtons = (page) => page.evaluate((selector) => {
  const surface = document.querySelector(selector)
  const ink = getComputedStyle(surface).color
  return [...surface.shadowRoot.querySelectorAll('.zone')].map((zone) => [...zone.querySelectorAll('button')]
    .filter((element) => getComputedStyle(element).backgroundColor === ink)
    .map((element) => element.textContent.trim()))
}, SURFACE)

describe('dom アダプターと配置', () => {
  describe('基本（misskey、接続設定の前。区画は 接続・タイムライン・通知）', () => {
    test('区画が、配置の順に、見出し付きの区切りとして描かれ、見出しの階層は区画が2・中の状態が3になり、名前を借りた通知の区画は見出しが1つになる', onArranged('misskey', WIDE, async ({ page }) => {
      assert.deepEqual(await outline(page), [
        { element: 'section', open: null, headings: ['2 接続', '3 接続先'] },
        { element: 'section', open: null, headings: ['2 タイムライン', '3 ソーシャルTL'] },
        { element: 'section', open: null, headings: ['2 通知'] },
      ])
      for (const name of ['接続', 'タイムライン', '通知']) assert.equal(await region(page, name).count(), 1, `${name} は、名前を持つ region が1つ`)
      // 支援技術へ公開される木の並びは、文書の順とは限らないので、そろえてから比べる
      const headings = (await accessibleNodes(page)).filter((node) => node.role === 'heading').map((node) => node.name)
      assert.deepEqual(headings.toSorted(), ['接続', '接続先', 'タイムライン', 'ソーシャルTL', '通知'].toSorted(), '通知の見出しは1つだけ')
    }))

    test('幅390pxでも、待たれている接続の区画は開いていて、畳まれた区画も、開閉できる区画も無い', onArranged('misskey', NARROW, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', null], ['2 タイムライン', null], ['2 通知', null]])
      assert.equal(await textbox(page, 'インスタンスURL').isVisible(), true)
      assert.equal(await button(page, '接続設定').isVisible(), true)
      assert.equal(await textbox(page, '本文').isVisible(), true)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW]), [])
    }))

    test('読み直すだけの操作は、読み直す状態の見出しの行に、ボタンとして置かれ、名前を借りた区画では、区画の見出しの行に置かれる', onArranged('misskey', WIDE, async ({ page }) => {
      assert.deepEqual(await headingRow(page, 'ソーシャルTL'), { beside: ['再読み込み'], sameLine: true })
      assert.deepEqual(await headingRow(page, '通知'), { beside: ['通知を読む'], sameLine: true })
      assert.deepEqual(await headingRow(page, '接続先'), { beside: [], sameLine: true })
    }))

    test('強調する主な操作だけが目立つ実行ボタンになる。接続設定の前は接続設定だけで、同じ画面で接続設定をすると、区画の順はそのままで、投稿だけに移る', onArranged('misskey', WIDE, async ({ page }) => {
      assert.deepEqual(await zoneNames(page), ['接続', 'タイムライン', '通知'])
      assert.deepEqual(await prominentButtons(page), [['接続設定'], [], []])

      await configure(page)

      assert.deepEqual(await zoneNames(page), ['接続', 'タイムライン', '通知'])
      assert.deepEqual(await prominentButtons(page), [[], ['投稿する'], []], '接続設定は、主な操作のままでも、強調されなくなる')
    }))

    test('区画どうしの間は、区画の中の原子どうしの間より広く空く', onArranged('misskey', WIDE, async ({ page }) => {
      const { betweenZones, insideZone } = await gaps(page)

      assert.ok(insideZone > 0 && betweenZones > insideZone, `区画の間 ${betweenZones}px、区画の中 ${insideZone}px`)
    }))

    test('画面に見える文字は、区画の名前のほかは、present の名前・スキーマの表示名・値だけで、幅390pxでも1280pxでも箱に収まる', onArranged('misskey', WIDE, async ({ page }) => {
      const { unexpected, lineCount } = await linesOutsideNamesAndValues(page)

      assert.ok(lineCount > 0)
      assert.deepEqual(unexpected, ['接続', 'タイムライン'], '通知は、状態の名前と同じ文言')
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))
  })

  describe('接続設定をした直後（misskey、同じ画面のまま。区画の順は入れ替えず、強調だけを移す）', () => {
    /** @type {readonly (readonly [string, (page: Page) => Promise<void>, (page: Page) => Locator])[]} 実行のしかた、その操作、実行のあともフォーカスが残る要素 */
    const ways = [
      ['マウスで接続設定のボタンを押す', (page) => button(page, '接続設定').click(), (page) => button(page, '接続設定')],
      // 直前に APIキー の入力欄を埋めたので、フォーカスはそこにある
      ['APIキーの入力欄で Enter を押す', (page) => page.keyboard.press('Enter'), apiKeyInput],
    ]
    for (const width of [NARROW, WIDE]) {
      for (const [way, run, keepsFocus] of ways) {
        test(`幅${width}pxで、${way}と、区画の順は 接続・タイムライン・通知 のままで、接続は畳まれず、接続設定の結果の表示は残り、塗ったボタンは投稿するだけになり、スクロールの位置は動かず、フォーカスは失われない`, onArranged('misskey', width, async ({ page }) => {
          await textbox(page, '本文').fill('先に書きかけた本文')
          await textbox(page, 'インスタンスURL').fill(HOST)
          await apiKeyInput(page).fill(API_KEY)
          // 少しスクロールした所から始める（押すボタンと、打っている入力欄は、表示領域の中に残る）。0 から動かないことだけを見ない
          await page.evaluate((top) => { scrollTo(0, top) }, PRESCROLL)
          const before = await scrolled(page)
          assert.deepEqual([before.y, before.room > PRESCROLL, await inViewport(button(page, '接続設定')), await inViewport(apiKeyInput(page))], [PRESCROLL, true, true, true], `スクロールできる量 ${before.room}px`)

          await run(page)
          // 結果が見えているかは、下で確かめる。ここでは、畳まれていても先へ進めるよう、接続が開閉できる区画になったことだけを待つ
          await button(page, '接続').waitFor()

          assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', true], ['2 タイムライン', null], ['2 通知', null]], '順は入れ替わらない。接続は、区画の名前で開閉できるようになるが、開いたまま')
          assert.deepEqual(await prominentButtons(page), [[], ['投稿する'], []], '強調は、その場で投稿へ移る')
          assert.equal(await textbox(page, 'インスタンスURL').isVisible(), true)
          assert.equal(await status(page, '接続設定 ✓').isVisible(), true)
          assert.equal(await region(page, '接続先').filter({ hasText: HOST }).isVisible(), true)
          assert.equal((await scrolled(page)).y, before.y, 'スクロールの位置は動かない')
          assert.equal(await isFocused(keepsFocus(page)), true, 'フォーカスは、実行のときにあった要素に残る')
          assert.deepEqual([await inViewport(button(page, '接続設定')), await inViewport(status(page, '接続設定 ✓'))], [true, true], '押したボタンと結果は、表示領域の中にある')
          assert.equal(await textbox(page, '本文').inputValue(), '先に書きかけた本文', '別の区画に書きかけた値は残る')
          // 成功した実行のフォームは、秘密の入力を残さないよう、空に戻る（区画の層より前からの振る舞い）
          assert.deepEqual([await textbox(page, 'インスタンスURL').inputValue(), await apiKeyInput(page).inputValue()], ['', ''])
          assert.deepEqual(await layoutProblemsAtWidths(page, [width]), [])
        }))
      }
    }

    test('画面の外から接続設定が済んでも、区画の順は入れ替わらず、接続の区画に打ちかけた値と、そこにあるフォーカスは残り、区画は畳まれず、強調は投稿へ移る', onArranged('misskey', NARROW, async ({ page }) => {
      const host = textbox(page, 'インスタンスURL')
      await host.fill('https://exa')
      await host.focus()
      const before = await scrolled(page)

      await invokeOutside(page, 'configure', { host: HOST, token: API_KEY }, 'person')
      await button(page, '接続').waitFor()

      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', true], ['2 タイムライン', null], ['2 通知', null]])
      assert.deepEqual(await prominentButtons(page), [[], ['投稿する'], []])
      assert.equal(await host.inputValue(), 'https://exa')
      assert.equal(await isFocused(host), true)
      assert.equal((await scrolled(page)).y, before.y, 'スクロールの位置は動かない')
    }))

    test('接続設定をしたあと、キーボードだけで、接続の区画を区画の名前から畳み、開き直せて、順は入れ替わらない', onArranged('misskey', NARROW, async ({ page }) => {
      await configure(page)
      const toggle = button(page, '接続')

      await toggle.focus()
      await page.keyboard.press('Enter')
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', false], ['2 タイムライン', null], ['2 通知', null]])
      assert.equal(await textbox(page, 'インスタンスURL').isVisible(), false)
      assert.equal(await focused(page), 'button 接続', '畳んでも、フォーカスは区画の名前に残る')

      await page.keyboard.press('Space')
      assert.deepEqual((await outline(page))[0].open, true)
      assert.equal(await textbox(page, 'インスタンスURL').isVisible(), true)
    }))

    test('同じ画面のまま、接続設定のあとに 投稿 → 再読み込み → 通知 と状態が変わり続けても、区画の順は、最初に描いた 接続・タイムライン・通知 のまま', onArranged('misskey', NARROW, async ({ page }) => {
      await configure(page)
      await textbox(page, '本文').fill('順を確かめる投稿')
      await button(page, '投稿する').click()
      await listitem(region(page, 'ソーシャルTL'), '順を確かめる投稿').waitFor()
      await button(page, '再読み込み').click()
      await status(page, '再読み込み ✓').waitFor()
      await button(page, '通知を読む').click()
      await listitem(region(page, '通知'), 'bob').waitFor()

      assert.deepEqual(await zoneNames(page), ['接続', 'タイムライン', '通知'])
      assert.deepEqual(await prominentButtons(page), [[], ['投稿する'], []])
    }))
  })

  describe('開き直したとき（misskey、接続設定を保存済みで始まる）', () => {
    test('幅390pxでは、役目を果たし終えた接続の区画は、畳んだ状態から始まって、区画の名前だけが見え、ほかの区画は開いていて、強調は投稿だけになる', onArranged('misskey', NARROW, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 タイムライン', null], ['2 通知', null], ['2 接続', false]])
      assert.equal(await page.getByRole('heading', { name: '接続', exact: true }).isVisible(), true)
      assert.equal(await textbox(page, 'インスタンスURL').isVisible(), false)
      assert.equal(await button(page, '接続設定').isVisible(), false)
      assert.equal(await textbox(page, '本文').isVisible(), true)
      assert.deepEqual(await prominentButtons(page), [['投稿する'], [], []])
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW]), [])
    }, STORED))

    test('幅1280pxでは、役目を果たし終えた接続の区画も、開いた状態から始まる', onArranged('misskey', WIDE, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 タイムライン', null], ['2 通知', null], ['2 接続', true]])
      assert.equal(await textbox(page, 'インスタンスURL').isVisible(), true)
    }, STORED))

    test('幅390pxで、キーボードだけで、畳まれた接続の区画を区画の名前から開き、中の入力を埋めて実行できる', onArranged('misskey', NARROW, async ({ page }) => {
      for (let presses = 0; presses < 12 && await focused(page) !== 'button 接続'; presses += 1) await page.keyboard.press('Tab')
      assert.equal(await focused(page), 'button 接続')

      await page.keyboard.press('Enter')
      await textbox(page, 'インスタンスURL').waitFor()
      await page.keyboard.press('Tab')
      assert.equal(await isFocused(textbox(page, 'インスタンスURL')), true)
      await page.keyboard.type('https://next.example')
      await page.keyboard.press('Tab')
      await page.keyboard.type(API_KEY)
      await page.keyboard.press('Enter')

      await status(page, '接続設定 ✓').waitFor()
      assert.equal(await region(page, '接続先').filter({ hasText: 'https://next.example' }).isVisible(), true)
    }, STORED))

    test('幅を390pxから1280pxへ広げると、畳まれていた接続の区画が開き、390pxへ戻すと畳まれ、打ちかけた値は残る', onArranged('misskey', NARROW, async ({ page }) => {
      await textbox(page, '本文').fill('書きかけ')

      await page.setViewportSize({ width: WIDE, height: 844 })
      await textbox(page, 'インスタンスURL').waitFor()
      await textbox(page, 'インスタンスURL').fill('https://exa')
      await page.setViewportSize({ width: NARROW, height: 844 })
      await textbox(page, 'インスタンスURL').waitFor({ state: 'hidden' })

      assert.deepEqual((await outline(page)).map((zone) => zone.open), [null, null, false])
      assert.equal(await textbox(page, '本文').inputValue(), '書きかけ')
      await expandZone(page, '接続')
      assert.equal(await textbox(page, 'インスタンスURL').inputValue(), 'https://exa')
    }, STORED))
  })

  describe('畳んだ状態から始まるのは、最初に描くときと、幅が境をまたいだときだけ', () => {
    test('幅390pxで、接続設定をした直後は開いたままの接続の区画が、幅を1280pxへ広げてから390pxへ戻すと、畳まれるが、区画の順は入れ替わらない', onArranged('misskey', NARROW, async ({ page }) => {
      await configure(page)
      assert.deepEqual((await outline(page))[0].open, true)

      await page.setViewportSize({ width: WIDE, height: 844 })
      await page.waitForFunction(() => !matchMedia('(max-width: 40rem)').matches)
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', true], ['2 タイムライン', null], ['2 通知', null]], '広い幅へまたいでも、順は入れ替わらない')
      await page.setViewportSize({ width: NARROW, height: 844 })
      await textbox(page, 'インスタンスURL').waitFor({ state: 'hidden' })

      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', false], ['2 タイムライン', null], ['2 通知', null]], '狭い幅へまたいでも、順は入れ替わらない')
      assert.deepEqual(await prominentButtons(page), [[], ['投稿する'], []])
    }))

    test('接続設定の前に幅が境をまたいでも、待たれている接続の区画は開いたままで、そのあと接続設定をしても、その場では畳まれない', onArranged('misskey', WIDE, async ({ page }) => {
      await page.setViewportSize({ width: NARROW, height: 844 })
      await page.waitForFunction(() => matchMedia('(max-width: 40rem)').matches)
      assert.equal(await textbox(page, 'インスタンスURL').isVisible(), true)

      await configure(page)

      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 接続', true], ['2 タイムライン', null], ['2 通知', null]])
    }))
  })

  describe('どの呼び出し元にも見える区画（gated。作業は、準備が済むまで使えず、準備は作業のためにある）', () => {
    test('幅390pxで、画面から 準備する を押すと、区画の順は 準備・作業 のままで、準備は畳まれず、結果の表示は残り、塗ったボタンは 作業する だけになり、スクロールの位置は動かず、フォーカスは押したボタンに残る', onArranged('gated', NARROW, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 準備', null], ['2 作業', null]])
      assert.deepEqual(await prominentButtons(page), [['準備する'], []])
      const before = await scrolled(page)

      await button(page, '準備する').click()
      await button(page, '準備').waitFor()

      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 準備', true], ['2 作業', null]])
      assert.deepEqual(await prominentButtons(page), [[], ['作業する']])
      assert.equal(await status(page, '準備する ✓').isVisible(), true)
      assert.equal((await scrolled(page)).y, before.y)
      assert.equal(await focused(page), 'button 準備する')
    }))

    for (const kind of ['person', 'agent', 'machine']) {
      test(`画面の外の呼び出し元（${kind}）が準備を済ませても、区画の順は 準備・作業 のままで、準備は畳まれず、強調だけが 作業する へ移り、フォーカスは残る`, onArranged('gated', NARROW, async ({ page }) => {
        await button(page, '準備する').focus()

        await invokeOutside(page, 'prepare', {}, kind)
        await button(page, '準備').waitFor()

        assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 準備', true], ['2 作業', null]])
        assert.deepEqual(await prominentButtons(page), [[], ['作業する']])
        assert.equal(await focused(page), 'button 準備する')
      }))
    }

    test('準備が済んだ状態で開くと、区画の順は 作業・準備 になり、幅390pxでは、準備は畳んだ状態から始まり、強調は 作業する だけになる', onArranged('gated', NARROW, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 作業', null], ['2 準備', false]])
      assert.deepEqual(await prominentButtons(page), [['作業する'], []])
    }, { prepared: true }))

    test('準備が済んだ状態で、幅1280pxで開くと、区画の順は 作業・準備 で、準備は開いた状態から始まる', onArranged('gated', WIDE, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 作業', null], ['2 準備', true]])
    }, { prepared: true }))
  })

  describe('前提が連なる区画（chain。公開は審査が、審査は下書きが済むまで使えない。present は 公開・審査・下書き の順）', () => {
    test('最初に描くと、区画は、先に済ませる側から 下書き・審査・公開 の順に並び、塗ったボタンは 下書きする だけになり、画面から 下書きする、審査する と押していくと、区画の順はそのままで、塗ったボタンだけが 審査する、公開する へ移る', onArranged('chain', NARROW, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 下書き', null], ['2 審査', null], ['2 公開', null]])
      assert.deepEqual(await prominentButtons(page), [['下書きする'], [], []], '待たれていても、まだ使えない審査は、塗られない')

      await button(page, '下書きする').click()
      await status(page, '下書きする ✓').waitFor()

      assert.deepEqual(await zoneNames(page), ['下書き', '審査', '公開'], '順は、最初に描いたときのまま（いまの配置の順は 審査・公開・下書き）')
      assert.deepEqual(await prominentButtons(page), [[], ['審査する'], []], '強調は、その場で審査へ移る')

      await button(page, '審査する').click()
      await status(page, '審査する ✓').waitFor()

      assert.deepEqual(await zoneNames(page), ['下書き', '審査', '公開'])
      assert.deepEqual(await prominentButtons(page), [[], [], ['公開する']], '前提にされている下書きと審査は、塗られない')
    }))
  })

  describe('通常', () => {
    test('misskey: 接続設定 → 投稿 → 再読み込み → 項目ごとのリアクション → 通知 を、区画に分かれた画面から行える', onArranged('misskey', WIDE, async ({ page }) => {
      await configure(page)
      await textbox(page, '本文').fill('区画からの投稿')
      await button(page, '投稿する').click()
      await listitem(region(page, 'ソーシャルTL'), '区画からの投稿').waitFor()
      await button(page, '再読み込み').click()
      await status(page, '再読み込み ✓').waitFor()
      const note = listitem(region(page, 'ソーシャルTL'), 'alice')
      await textbox(note, 'リアクション（絵文字または :shortcode:）').fill(':wave:')
      await button(note, 'リアクションを付ける').click()
      await note.filter({ hasText: /:wave:\s*1/ }).waitFor()
      await button(page, '通知を読む').click()
      await listitem(region(page, '通知'), 'bob').waitFor()

      const calls = await page.evaluate(() => globalThis.testControl.calls)
      assert.deepEqual(calls.map((call) => call.endpoint), ['post', 'timeline', 'timeline', 'react', 'timeline', 'notifications'])
      assert.equal(calls.every((call) => call.authorized), true)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))

    test('job: 区画は ジョブの作業・言語の設定 の順で、実行中の件数はジョブ一覧の見出しの行に添えられ、強調は開始だけになり、項目の操作は各項目に付く', onArranged('job', WIDE, async ({ page }) => {
      assert.deepEqual(await outline(page), [
        { element: 'section', open: null, headings: ['2 ジョブの作業', '3 ジョブ一覧'] },
        { element: 'section', open: null, headings: ['2 言語の設定', '3 表示の言語'] },
      ])
      assert.deepEqual(await headingRow(page, 'ジョブ一覧'), { beside: ['実行中の件数 0'], sameLine: true })
      assert.deepEqual(await prominentButtons(page), [['開始'], []], 'ためにある区画（言語の設定）の主な操作は、強調されない')

      await spinbutton(page, '件数').fill('2')
      await button(page, '開始').click()
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await item.waitFor()

      assert.deepEqual((await headingRow(page, 'ジョブ一覧')).beside, ['実行中の件数 1'])
      assert.equal(await button(item, '中断を要求').count(), 1)
      assert.equal(await button(item, '再試行').count(), 1)
      await page.waitForFunction(() => globalThis.testControl.advance())
      await page.waitForFunction(() => globalThis.testControl.advance())
      await status(page, '開始 ✓').waitFor()
      assert.deepEqual((await headingRow(page, 'ジョブ一覧')).beside, ['実行中の件数 0'])
    }))

    test('job: 幅390pxでも、言語の設定の区画は畳まれず、開閉もできず、言語を English に切り替えると、区画の名前も切り替わる', onArranged('job', NARROW, async ({ page }) => {
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 ジョブの作業', null], ['2 言語の設定', null]])
      await combobox(page, '言語').selectOption('en')
      await button(page, '言語を変更').click()
      await status(page, 'Change language ✓').waitFor()

      assert.deepEqual(await outline(page), [
        { element: 'section', open: null, headings: ['2 Job work', '3 Jobs'] },
        { element: 'section', open: null, headings: ['2 Language settings', '3 Display language'] },
      ])
      assert.equal(await region(page, 'Job work').count(), 1)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))

    test('reservation: 区画は 空き枠・自分の予約 の順で、見出しはそれぞれ1つだけになり、仮予約と取消は各項目に付き、目立つボタンは無い', onArranged('reservation', WIDE, async ({ page }) => {
      assert.deepEqual(await outline(page), [
        { element: 'section', open: null, headings: ['2 空き枠'] },
        { element: 'section', open: null, headings: ['2 自分の予約'] },
      ])
      assert.deepEqual([await region(page, '空き枠').count(), await region(page, '自分の予約').count()], [1, 1])
      const morning = listitem(page, '午前')
      await spinbutton(morning, '数量').fill('2')
      await button(morning, '仮予約する').click()
      const held = listitem(region(page, '自分の予約'), 'hold-1')
      await held.filter({ hasText: /状態\s*仮予約中/ }).waitFor()

      assert.equal(await button(held, '自分の予約を取消').count(), 1)
      assert.deepEqual(await prominentButtons(page), [[], []])
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }, { identity: 'alpha' }))

    test('zod・valibot・arktype のどのスキーマで書いた job も、関係を付けた画面の、開始前・完了後・英語への切り替え後の文字と要素の木が一致する', async (t) => {
      /** @param {string} library */
      const snapshots = async (library) => {
        const opened = await openPage(t, 'job', { page: { arranged: true, library }, width: WIDE })
        const { page } = opened
        /** @type {Record<string, { lines: string[], tree: string[] }>} */
        const taken = {}
        /** @param {string} name */
        const take = async (name) => { taken[name] = { lines: await visibleLines(page), tree: await structure(page) } }

        await take('開始前')
        await spinbutton(page, '件数').fill('1')
        await button(page, '開始').click()
        await page.waitForFunction(() => globalThis.testControl.advance())
        await status(page, '開始 ✓').waitFor()
        await take('完了後')
        await combobox(page, '言語').selectOption('en')
        await button(page, '言語を変更').click()
        await status(page, 'Change language ✓').waitFor()
        await take('英語')
        assert.deepEqual([opened.pageErrors, opened.consoleErrors, opened.blockedRequests], [[], [], []])
        return taken
      }

      const zod = await snapshots('zod')
      const valibot = await snapshots('valibot')
      const arktype = await snapshots('arktype')

      assert.ok(zod['開始前'].lines.includes('ジョブの作業') && zod['英語'].lines.includes('Language settings'), '比べる中身に、区画の名前が入っている')
      assert.equal(zod['開始前'].tree.filter((line) => /^\s*<section .*class="zone"/.test(line)).length, 2, '比べる中身に、区画の区切りが入っている')
      assert.deepEqual(valibot, zod)
      assert.deepEqual(arktype, zod)
    })
  })

  describe('描き直しと、入力途中の値・フォーカス・開閉', () => {
    test('通知で描き直されても、別々の区画に打ちかけた値と、フォーカスと、利用者が開いた区画は、そのまま残る', onArranged('misskey', NARROW, async ({ page }) => {
      await expandZone(page, '接続')
      await button(page, '再読み込み').click()
      const note = listitem(region(page, 'ソーシャルTL'), 'alice')
      await note.waitFor()
      await textbox(page, '本文').fill('書きかけの本文')
      await textbox(note, 'リアクション（絵文字または :shortcode:）').fill(':wa')
      const host = textbox(page, 'インスタンスURL')
      await host.fill('https://next.exa')
      await host.focus()
      const rendersBefore = await page.evaluate(() => globalThis.testControl.renderCount())

      await invokeOutside(page, 'post', { text: '画面の外からの投稿' })
      await listitem(region(page, 'ソーシャルTL'), '画面の外からの投稿').waitFor()

      assert.ok(await page.evaluate(() => globalThis.testControl.renderCount()) > rendersBefore, '描き直しが起きている')
      assert.equal(await host.inputValue(), 'https://next.exa')
      assert.equal(await isFocused(host), true)
      assert.equal(await textbox(page, '本文').inputValue(), '書きかけの本文')
      assert.equal(await textbox(note, 'リアクション（絵文字または :shortcode:）').inputValue(), ':wa')
      assert.deepEqual((await outline(page)).map((zone) => zone.open), [null, null, true])
    }, STORED))

    test('幅390pxで、開いてから畳み直した区画は、通知で描き直されても、畳まれたまま残る', onArranged('misskey', NARROW, async ({ page }) => {
      await expandZone(page, '接続')
      await button(page, '接続').click()
      assert.deepEqual((await outline(page)).map((zone) => zone.open), [null, null, false])

      await invokeOutside(page, 'post', { text: '画面の外からの投稿' })
      await listitem(region(page, 'ソーシャルTL'), '画面の外からの投稿').waitFor()

      assert.deepEqual((await outline(page)).map((zone) => zone.open), [null, null, false])
    }, STORED))

    test('幅1280pxで、利用者が畳んだ区画は、通知で描き直されても、勝手に開かない', onArranged('misskey', WIDE, async ({ page }) => {
      await button(page, '接続').click()

      await invokeOutside(page, 'post', { text: '画面の外からの投稿' })
      await listitem(region(page, 'ソーシャルTL'), '画面の外からの投稿').waitFor()

      assert.deepEqual((await outline(page)).map((zone) => zone.open), [null, null, false])
    }, STORED))

    test('job: 画面の外から言語が切り替わって区画の名前が変わっても、別の区画に打ちかけた件数とフォーカスと、選びかけた選択肢は残る', onArranged('job', NARROW, async ({ page }) => {
      await combobox(page, '言語').selectOption('en')
      const count = spinbutton(page, '件数')
      await count.fill('4')
      await count.focus()

      await invokeOutside(page, 'setLanguage', { language: 'en' })

      const renamed = spinbutton(page, 'Count')
      await renamed.waitFor()
      assert.equal(await renamed.inputValue(), '4')
      assert.equal(await isFocused(renamed), true)
      assert.equal(await combobox(page, 'Language').inputValue(), 'en', 'ためにある区画で選びかけた選択肢も残る')
      assert.deepEqual((await outline(page)).map((zone) => [zone.headings[0], zone.open]), [['2 Job work', null], ['2 Language settings', null]])
    }))
  })

  describe('ものを含む一覧が、別の状態に付いている定義（derivedHolder。残す行は、在庫1つから決まるので、在庫に付く）', () => {
    test('ものの操作（選ぶ）は、付く先のものが、じかに置かれないので、区画に、ふつうのフォームとして描かれ、指すものは、いま指せるものから選ぶ入力になり、選んで実行できる', onArranged('derivedHolder', NARROW, async ({ page }) => {
      const row = combobox(page, '行')
      await button(page, '選ぶ').waitFor()
      assert.equal(await button(page, '選ぶ').count(), 1)
      assert.deepEqual(await row.evaluate((element) => [...element.options].map((option) => option.value)), ['', 'row-1', 'row-2'])

      await row.selectOption('row-2')
      await button(page, '選ぶ').click()
      await status(page, '選ぶ ✓').waitFor()

      assert.match(await region(page, '選んだ行').innerText(), /^選んだ行\s*row-2$/)
      assert.deepEqual(await layoutProblemsAtWidths(page, [NARROW, WIDE]), [])
    }))
  })

  describe('関係を付けない定義', () => {
    test('csv の画面には、区画の区切りも、開閉のボタンも、3 の見出しも現れない', async (t) => {
      const opened = await openPage(t, 'csv', { width: WIDE })

      assert.deepEqual(await outline(opened.page), [])
      assert.equal((await structure(opened.page)).some((line) => /^\s*<h3\b|aria-expanded|class="zone/.test(line)), false)
      assert.equal((await structure(opened.page)).some((line) => /^\s*<section/.test(line)), true, '検査の対象に、描いた中身が入っている')
    })
  })
})
