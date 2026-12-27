/**
 * 部品の約束（PART-CONTRACT.md）を、3通りの作り方の部品で確かめる。同じ画面（misskey。関係あり）を、部品だけを替えて描き、同じ観察をする。
 * - (a) part の宣言（既定のスタイル。Lit で短く書く形）
 * - (b) 素のカスタム要素（kit/plain。区画と、実行）
 * - (c) 自分で LitElement を継いで書いた要素（kit/lit。実行と、一行の入力）
 * - (b) の区画の中に、(c) の実行と入力を置いたもの
 * 画面は、役割と名前で探す（クラス・入れ子・部品の要素の名前では探さない）。実際のヘッドレス Chromium で確かめる。
 * 部品のファイルが読み込むもの（lit と、レンダラーの内部を読み込まないこと）は、ソースを読んで確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accessibleNodes, expandZone, layoutProblemsAtWidths, openPage } from '../test-browser/harness.js'
import { field, line, partFor, partsOf, run, zone } from '../adapter/dom.style.js'
import { standard } from '../adapter/dom.parts.js'
import { plain } from './plain/style.js'
import { mixed, ownLit } from './lit/style.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

const root = join(import.meta.dirname, '..')
/** 偽の鍵 */
const API_KEY = 'placeholder'
const HOST = 'https://example.social'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wn8AAAAASUVORK5CYII=', 'base64')
/** 保存済みの接続設定。ページを開き直した後の様子 */
const STORED = { connection: { host: HOST, token: API_KEY } }

/** 確かめる作り方。style は、test-browser/page/observe.js の STYLES の名前（既定のスタイルは、渡さない） */
const MAKINGS = [
  { name: '(a) part の宣言（既定のスタイル）', style: undefined, swapped: {} },
  { name: '(b) 素のカスタム要素（区画と実行）', style: 'plain', swapped: { 'msie-plain-run': 4, 'msie-plain-zone': 3 } },
  { name: '(c) 自分で書いた Lit の要素（実行と一行の入力）', style: 'ownLit', swapped: { 'msie-own-lit-field': 2, 'msie-own-lit-run': 4 } },
  { name: '(b) の区画の中に、(c) の実行と入力', style: 'mixed', swapped: { 'msie-own-lit-field': 2, 'msie-own-lit-run': 4, 'msie-plain-zone': 3 } },
]

/**
 * @param {Page} page
 * @returns {Promise<Record<string, number>>} 差し替えた部品（kit の部品）の要素の名前から、画面にある数へ。
 *   観察の相手が、確かに、その作り方の部品であることの確かめ（画面を探すのには、使わない）
 */
const swappedParts = (page) => page.evaluate(() => {
  /** @type {Record<string, number>} */
  const counts = {}
  for (const element of document.querySelector('msie-surface').shadowRoot.querySelectorAll('*')) {
    if (/^msie-(plain|own-lit)-/.test(element.localName)) counts[element.localName] = (counts[element.localName] ?? 0) + 1
  }
  return Object.fromEntries(Object.entries(counts).sort())
})

/**
 * @param {import('node:test').TestContext} t
 * @param {string | undefined} style
 * @param {Record<string, unknown>} [pageOptions]
 * @returns {Promise<Opened>} 幅 1280px で開いた misskey（関係あり）。絵文字の画像は、外へ出さずに、手元の PNG で答える
 */
async function open(t, style, pageOptions = {}) {
  const opened = await openPage(t, 'misskey', { page: { arranged: true, expectedToken: API_KEY, ...(style === undefined ? {} : { style }), ...pageOptions }, width: 1280 })
  await opened.context.route('https://emoji.invalid/my_emoji.png', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  return opened
}

/** @param {Opened} opened */
const assertClean = (opened) => assert.deepEqual(
  { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
  { pageErrors: [], consoleErrors: [], blockedRequests: [] },
)

const region = (/** @type {Page} */ page, /** @type {string} */ name) => page.getByRole('region', { name, exact: true })
const button = (/** @type {Page | Locator} */ page, /** @type {string} */ name) => page.getByRole('button', { name, exact: true })
const textbox = (/** @type {Page | Locator} */ page, /** @type {string} */ name) => page.getByRole('textbox', { name, exact: true })
const status = (/** @type {Page | Locator} */ page, /** @type {string} */ text) => page.getByRole('status').filter({ hasText: text })
const apiKey = (/** @type {Page} */ page) => textbox(page, 'APIキー')
const isFocused = (/** @type {Locator} */ control) => control.evaluate((element) => /** @type {ShadowRoot} */ (element.getRootNode()).activeElement === element)
const settle = (/** @type {Page} */ page) => page.evaluate(() => document.querySelector('msie-surface').updateComplete.then(() => null))
const invokeOutside = (/** @type {Page} */ page, /** @type {string} */ name, /** @type {unknown} */ input, kind = 'agent') => page.evaluate(([operation, value, caller]) => globalThis.testControl.invoke(operation, value, caller), [name, input, kind])

/** 支援技術向けの木のうち、比べる役割 */
const COMPARED = new Set(['region', 'heading', 'button', 'textbox', 'checkbox', 'list', 'listitem', 'status', 'alert', 'group', 'image', 'img', 'term', 'definition', 'DescriptionList'])

/** @param {Page} page @returns {Promise<string[]>} 支援技術向けの木の「役割 "名前" (説明)」。画面の順 */
async function outline(page) {
  await settle(page)
  return (await accessibleNodes(page)).filter((node) => COMPARED.has(node.role))
    .map((node) => `${node.role} ${JSON.stringify(node.name)}${node.description === '' ? '' : ` (${node.description})`}`)
}

/** @param {Page} page @param {string} role @param {string} name @returns {Promise<string[]>} その役割と名前の要素の、支援技術に伝わる説明 */
async function descriptions(page, role, name) {
  await settle(page)
  return (await accessibleNodes(page)).filter((node) => node.role === role && node.name === name).map((node) => node.description)
}

/** @param {Page} page 画面から、接続設定を保存して、ノートを読み込む */
async function connectAndLoad(page) {
  await textbox(page, 'インスタンスURL').fill(HOST)
  await apiKey(page).fill(API_KEY)
  await button(page, '接続設定').click()
  await status(page, '接続設定 ✓').waitFor()
  await button(page, '再読み込み').click()
  await page.getByRole('listitem').filter({ hasText: 'alice' }).waitFor()
}

describe('部品の約束を、3通りの作り方の部品で確かめる', () => {
  describe('どの作り方でも、同じ観察になる（名前・説明・無効・実行・キーボード・不正・空に戻すこと・描き直し）', () => {
    for (const { name, style, swapped } of MAKINGS) {
      describe(name, () => {
        test('入力は、ラベルが名前になる。実行は、表示名が名前に、補助の説明が説明になり、いま実行できない操作は、無効として伝わる', async (t) => {
          const opened = await open(t, style)
          const { page } = opened

          assert.deepEqual(await swappedParts(page), swapped, '区画が3つ、実行が4つ、一行の入力が2つ（本文は複数行なので、既定の部品）')
          assert.deepEqual((await accessibleNodes(page)).filter((node) => node.role === 'textbox').map((node) => node.name), ['インスタンスURL', 'APIキー', '本文'])
          assert.deepEqual(await descriptions(page, 'button', '接続設定'), ['接続先とAPIキーを保存する'])
          assert.deepEqual(await descriptions(page, 'button', '投稿する'), ['ノートを投稿する いまはこの操作を実行できません 先に実行する操作: 接続設定'], '押せない操作の説明には、押せない理由（コアの文言と、先に済ませる操作の表示名）が続く')
          assert.equal(await page.getByRole('button', { name: '接続設定', exact: true, disabled: false }).count(), 1)
          for (const unavailable of ['投稿する', '再読み込み', '通知を読む']) {
            assert.equal(await page.getByRole('button', { name: unavailable, exact: true, disabled: true }).count(), 1, unavailable)
          }
          assert.deepEqual(await layoutProblemsAtWidths(page), [])
          assertClean(opened)
        })

        test('ボタンを押すと実行され、入力の値が届く。成功の後は、入力が空に戻り、押せなかった操作が押せるようになる', async (t) => {
          const opened = await open(t, style)
          const { page } = opened

          await textbox(page, 'インスタンスURL').fill(HOST)
          await apiKey(page).fill(API_KEY)
          await button(page, '接続設定').click()
          await status(page, '接続設定 ✓').waitFor()
          await settle(page)

          assert.equal(await region(page, '接続先').filter({ hasText: HOST }).count(), 1, '入力の値が届いている')
          assert.deepEqual([await textbox(page, 'インスタンスURL').inputValue(), await apiKey(page).inputValue()], ['', ''])
          assert.equal(await page.getByRole('button', { name: '再読み込み', exact: true, disabled: false }).count(), 1)
          assertClean(opened)
        })

        test('キーボードだけで実行できる（入力欄での Enter、ボタンでの Enter、ボタンでの Space）', async (t) => {
          const opened = await open(t, style)
          const { page } = opened
          /** @param {string} host @param {() => Promise<void>} submit */
          const configureBy = async (host, submit) => {
            await textbox(page, 'インスタンスURL').fill(host)
            await apiKey(page).fill(API_KEY)
            await submit()
            await region(page, '接続先').filter({ hasText: host }).waitFor()
          }

          await configureBy('https://one.example', () => apiKey(page).press('Enter'))
          await configureBy('https://two.example', async () => {
            await apiKey(page).press('Tab')
            assert.equal(await isFocused(button(page, '接続設定')), true, 'Tab で、入力から実行へ移る')
            await page.keyboard.press('Enter')
          })
          await configureBy('https://three.example', async () => {
            await button(page, '接続設定').focus()
            await page.keyboard.press('Space')
          })
          assertClean(opened)
        })

        test('不正な入力で実行すると、その入力が不正として伝わり、不正の文言が説明になり、フォーカスが移る。入力は残る', async (t) => {
          const opened = await open(t, style)
          const { page } = opened
          const url = textbox(page, 'インスタンスURL')

          await apiKey(page).fill(API_KEY)
          await button(page, '接続設定').click()
          await page.getByRole('alert').first().waitFor()
          await settle(page)

          assert.equal(await url.getAttribute('aria-invalid'), 'true')
          assert.equal((await descriptions(page, 'textbox', 'インスタンスURL')).every((description) => description !== ''), true, '不正の文言が、説明として結び付いている')
          assert.equal(await isFocused(url), true)
          assert.equal(await apiKey(page).inputValue(), API_KEY, '失敗したら、直せるように入力を残す')
          assert.equal(await apiKey(page).getAttribute('aria-invalid'), null)
          assertClean(opened)
        })

        test('ものの操作の実行は、別の部品が描いた、ものの中身を説明に持つ。ものの所の入力で Enter を押すと、そのものを指して実行される', async (t) => {
          const opened = await open(t, style)
          const { page } = opened
          await connectAndLoad(page)
          const note = page.getByRole('listitem').filter({ hasText: 'alice' })

          assert.deepEqual((await descriptions(page, 'button', 'リアクションを付ける')).map((description) => description.includes('alice')), [true])
          await textbox(note, 'リアクション（絵文字または :shortcode:）').fill(':wave:')
          await textbox(note, 'リアクション（絵文字または :shortcode:）').press('Enter')
          await status(note, 'リアクションを付ける ✓').waitFor()

          assert.deepEqual((await page.evaluate(() => globalThis.testControl.calls)).filter((call) => call.endpoint === 'react').map((call) => call.detail), [{ noteId: 'note-1', reaction: ':wave:' }])
          assertClean(opened)
        })

        test('通知で描き直されても、打ちかけた値とフォーカスは残り、入力の要素は、同じ要素のまま。区画を畳んで開き直しても、値は残る', async (t) => {
          const opened = await open(t, style, STORED)
          const { page } = opened
          await button(page, '再読み込み').click()
          const note = page.getByRole('listitem').filter({ hasText: 'alice' })
          await note.waitFor()
          const host = textbox(page, 'インスタンスURL')
          const reaction = textbox(note, 'リアクション（絵文字または :shortcode:）')
          await reaction.fill(':wa')
          await host.fill('https://next.exa')
          await host.focus()
          // 描き直しの前の要素に、印を付ける。後で、同じ役割と名前で探した要素に、印が残っていれば、同じ要素
          for (const control of [host, reaction]) await control.evaluate((element) => { /** @type {any} */ (element).keptAcrossRender = true })
          const rendersBefore = await page.evaluate(() => globalThis.testControl.renderCount())

          await invokeOutside(page, 'post', { text: '画面の外からの投稿' })
          await page.getByRole('listitem').filter({ hasText: '画面の外からの投稿' }).waitFor()
          await settle(page)

          assert.ok(await page.evaluate(() => globalThis.testControl.renderCount()) > rendersBefore, '描き直しが起きている')
          assert.deepEqual([await host.inputValue(), await reaction.inputValue()], ['https://next.exa', ':wa'])
          assert.equal(await isFocused(host), true)
          for (const control of [host, reaction]) assert.equal(await control.evaluate((element) => /** @type {any} */ (element).keptAcrossRender === true), true, '同じ要素のまま')

          // 区画の名前のボタンで畳むと、中の入力は見えなくなる。開き直すと、打ちかけた値が残っている
          const toggle = page.getByRole('heading', { name: '接続', exact: true }).getByRole('button')
          await toggle.click()
          await page.getByRole('heading', { name: '接続', exact: true }).getByRole('button', { expanded: false }).waitFor()
          assert.equal(await isFocused(toggle), true, '押したボタンに、フォーカスが残る')
          assert.equal(await host.count(), 0)
          await expandZone(page, '接続')
          await host.waitFor()
          assert.equal(await host.inputValue(), 'https://next.exa')
          assertClean(opened)
        })
      })
    }
  })

  describe('差し替えた部品の画面は、既定のスタイルの画面と、支援技術向けの木（役割・名前・説明）が同じ', () => {
    /** @param {import('node:test').TestContext} t @param {string | undefined} style @returns {Promise<{ before: string[], after: string[] }>} 接続設定の前と、ノートを読み込んだ後 */
    const outlines = async (t, style) => {
      const opened = await open(t, style)
      const before = await outline(opened.page)
      await connectAndLoad(opened.page)
      await status(opened.page, '再読み込み ✓').waitFor()
      const after = await outline(opened.page)
      assertClean(opened)
      return { before, after }
    }

    for (const { name, style } of MAKINGS.slice(1)) {
      test(name, async (t) => {
        const [expected, actual] = await Promise.all([outlines(t, undefined), outlines(t, style)])

        assert.ok(expected.before.length > 10 && expected.after.length > expected.before.length, '比べる対象に、画面の中身が入っている')
        assert.deepEqual(actual, expected)
      })
    }
  })

  describe('スタイルが選ぶ部品', () => {
    /** @param {string} form @param {string | null} fileKey @returns {import('../adapter/dom.contract.js').FieldRequirement} 条件が読む事実だけを持つ、入力の要件 */
    const fieldOf = (form, fileKey) => /** @type {any} */ ({ type: 'field', id: 'f', atom: 'a', key: 'k', control: { form }, fileKey, place: 'block' })
    const runOf = /** @type {any} */ ({ type: 'run', id: 'r', atom: 'a', emphasized: false, place: 'block' })
    const zoneOf = /** @type {any} */ ({ type: 'zone', id: 'z', atom: null, key: 'k', emphasized: false, fulfilled: false, awaited: false })

    test('スタイルの宣言は、Node で読み込める（部品のクラスは、関数で遅らせて渡してある）。差し替えた種類のほかは、既定の部品が選ばれる', () => {
      assert.deepEqual([zoneOf, runOf, fieldOf('line', null)].map((requirement) => partFor(plain, requirement).tag), ['msie-plain-zone', 'msie-plain-run', 'msie-field'])
      assert.deepEqual([zoneOf, runOf, fieldOf('line', null)].map((requirement) => partFor(ownLit, requirement).tag), ['msie-zone', 'msie-own-lit-run', 'msie-own-lit-field'])
      assert.deepEqual([zoneOf, runOf, fieldOf('line', null)].map((requirement) => partFor(mixed, requirement).tag), ['msie-plain-zone', 'msie-own-lit-run', 'msie-own-lit-field'])
      assert.deepEqual([partsOf(standard).length, partsOf(plain).length, partsOf(ownLit).length, partsOf(mixed).length], [12, 14, 14, 16])
      assert.equal(partsOf(mixed).every((declared) => typeof declared.element === 'function'), true, 'どの部品の宣言も、作り方に依らず、同じ形（クラスを返す関数）')
    })

    test('条件 line は、一行の文字で受ける入力だけに合う（選択・真偽・複数行と、ファイルでも渡せる入力には、既定の部品が選ばれる）', () => {
      assert.deepEqual(
        [fieldOf('line', null), fieldOf('line', 'k:file'), fieldOf('multiline', null), fieldOf('boolean', null), fieldOf('choice', null), fieldOf('reference', null)]
          .map((requirement) => [line.test(requirement), partFor(ownLit, requirement).tag]),
        [[true, 'msie-own-lit-field'], [false, 'msie-field'], [false, 'msie-field'], [false, 'msie-field'], [false, 'msie-field'], [false, 'msie-field']],
      )
      assert.deepEqual(line.kinds, [field])
      assert.deepEqual([zone.name, run.name], ['zone', 'run'])
    })
  })

  describe('部品のファイルが読み込むもの（ソースの検査）', () => {
    const read = (/** @type {string[]} */ ...segments) => readFileSync(join(root, ...segments), 'utf8')
    /** @param {string} source @returns {string[]} 読み込んでいるもの（import 文と、動的な import と、型の import）。重なりは除く */
    const imported = (source) => [...new Set([...source.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)].map((match) => match[1]))].sort()

    test('(b) 素のカスタム要素のファイルが読み込むのは、公開した約束（adapter/dom.contract.js）だけ。lit も、レンダラーの内部も、読み込まない', () => {
      assert.deepEqual(imported(read('kit', 'plain', 'parts.js')), ['../../adapter/dom.contract.js'])
      assert.equal(/\blit\b/i.test(read('kit', 'plain', 'parts.js').replace(/^\s*\*.*$/gm, '').replace(/\/\*\*.*$/gm, '')), false)
    })

    test('(c) 自分で書いた Lit の要素のファイルが読み込むのは、lit と、公開した約束だけ。レンダラーの内部は、読み込まない', () => {
      assert.deepEqual(imported(read('kit', 'lit', 'parts.js')), ['../../adapter/dom.contract.js', 'lit'])
    })

    test('公開した約束（adapter/dom.contract.js）は、何も実行時に読み込まない（型だけを、要件の定義から読む）', () => {
      assert.equal(/^\s*(import|export)\s[^\n]*\bfrom\b/m.test(read('adapter', 'dom.contract.js')), false)
      assert.deepEqual(imported(read('adapter', 'dom.contract.js')), ['./dom.requirement.js'])
    })

    test('レンダラー（dom.js・dom.style.js・dom.requirement.js）と、既定の部品（dom.parts.js・dom.compact.js）は、lit を読み込まない。lit を読み込むのは、Lit で短く書く形を作る dom.lit.js だけで、それが読むのは、lit と、公開した約束だけ', () => {
      for (const name of ['dom.js', 'dom.style.js', 'dom.requirement.js', 'dom.parts.js', 'dom.compact.js', 'dom.contract.js']) {
        assert.deepEqual(imported(read('adapter', name)).filter((specifier) => /^lit\b/.test(specifier)), [], name)
      }
      // 語の一式・段 2: 確かめの窓（dialog 要素）を開くために、描いた要素を受け取る ref を足した
      assert.deepEqual(imported(read('adapter', 'dom.lit.js')), ['./dom.contract.js', 'lit', 'lit/directives/ref.js', 'lit/directives/repeat.js'])
      assert.equal(imported(read('adapter', 'dom.js')).includes('./dom.lit.js'), false, 'レンダラーは、Lit で書く形を知らない')
    })

    test('検査は、読み込みを見つけられる', () => {
      assert.deepEqual(imported("import { a } from 'x'\nimport 'y'\nconst b = await import('z')\n/** @typedef {import('./t.js').T} T */"), ['./t.js', 'x', 'y', 'z'])
    })
  })
})
