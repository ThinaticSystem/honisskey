/**
 * 要件に届いた事実を、既定の部品が、元の要素が持つ意味だけで出すことの仕様。実際のヘッドレス Chromium に描いた画面で確かめる。
 * - 入力の説明（title）、文字の長さと形（minlength・maxlength・pattern）。既定の値は、要件にあるだけで、部品は入れない
 * - 時刻（time 要素）
 * - 押せない理由（title と、説明）
 * - 読み込みの途中（要件にあるだけで、部品は何も出さない）と、実行の途中の入力（要件にあるだけで、部品は止めない）
 * 小さな定義（adapter/field.fixture.js と、adapter/condition.fixture.js の cabinet）を使う。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { accessibleNodes, openPage } from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

const LIBRARIES = /** @type {const} */ (['zod', 'valibot', 'arktype'])

/**
 * テスト用のページを開いて body を実行し、最後に、未捕捉のエラー・コンソールのエラー・外への要求が無いことを確かめる。
 * @param {string} title test-browser/page/<title>.js
 * @param {unknown} pageOptions ページへ渡す値
 * @param {(opened: Opened) => Promise<void>} body
 * @returns {(t: import('node:test').TestContext) => Promise<void>}
 */
const onPage = (title, pageOptions, body) => async (t) => {
  const opened = await openPage(t, title, { page: pageOptions })
  await body(opened)
  assert.deepEqual(
    { pageErrors: opened.pageErrors, consoleErrors: opened.consoleErrors, blockedRequests: opened.blockedRequests },
    { pageErrors: [], consoleErrors: [], blockedRequests: [] },
  )
}

/** @param {Page | Locator} scope @param {string} name */
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
/** @param {Page} page @param {string} name 見出しの文言 */
const region = (page, name) => page.getByRole('region', { name, exact: true })
/** @param {Page} page @param {string} label 入力のラベル */
const control = (page, label) => page.getByLabel(label, { exact: true })
/** @param {Page} page 描き直しが済むのを待つ */
const settle = (page) => page.evaluate(() => /** @type {{ updateComplete: Promise<unknown> }} */ (/** @type {unknown} */ (document.querySelector('interactive-ui-surface'))).updateComplete.then(() => null))
/** @param {Locator} located @param {readonly string[]} names @returns {Promise<(string | null)[]>} その要素の、属性の値 */
const attributes = (located, names) => located.evaluate((element, wanted) => wanted.map((name) => element.getAttribute(name)), names)
/** @param {Page} page @param {string} role @param {string} name @returns {Promise<string[]>} その役割と名前を持つ要素の、支援技術向けの説明 */
const descriptions = async (page, role, name) => (await accessibleNodes(page)).filter((node) => node.role === role && node.name === name).map((node) => node.description)
/** @param {Page} page @returns {Promise<Record<string, unknown>>} 書きとめる の結果の欄に出た、受け取った入力 */
const received = async (page) => JSON.parse(await page.getByRole('status').filter({ hasText: '{' }).first().innerText())

describe('既定の部品が、要件に届いた事実を、元の要素が持つ意味で出す', () => {
  describe('入力の説明・文字の長さと形・既定の値', () => {
    for (const library of LIBRARIES) {
      test(`${library}: 入力欄は、説明を title に、文字の長さと形を minlength・maxlength・pattern に持つ`, onPage('fieldFacts', { library }, async ({ page }) => {
        assert.deepEqual(await attributes(control(page, '題'), ['title', 'minlength', 'maxlength', 'pattern', 'value']), ['一覧に出る短い題。20 字まで', '1', '20', '[\\s\\S]*(?:^[^\\n]+$)[\\s\\S]*', null])
        assert.deepEqual(await attributes(control(page, 'メモ'), ['title', 'minlength', 'maxlength']), ['自分だけが読む覚え書き', null, '200'])
        assert.deepEqual(await attributes(control(page, '添え書き'), ['title', 'maxlength', 'pattern', 'value']), [null, null, null, null])
        assert.deepEqual(await attributes(control(page, '件数'), ['title', 'min', 'max', 'value']), ['1 から 10', '1', '10', null])
        // 説明は、見える文章にしない。ほかに説明を結び付けていない入力では、title が、支援技術に伝わる説明になる
        assert.equal(await page.getByText('一覧に出る短い題。20 字まで').filter({ visible: true }).count(), 0)
        assert.deepEqual(await descriptions(page, 'textbox', '題'), ['一覧に出る短い題。20 字まで'])
        assert.deepEqual(await descriptions(page, 'spinbutton', '件数'), ['1 から 10'])
      }))
    }

    test('pattern は、スキーマと同じ読み方（値のどこかに合えばよい。^ と $ を書けば、全体）で、入力欄の検査になる。上限を超える文字は、打てない', onPage('fieldFacts', {}, async ({ page }) => {
      const title = control(page, '題')
      /** @returns {Promise<{ pattern: boolean, short: boolean }>} */
      const validity = () => title.evaluate((element) => ({ pattern: /** @type {HTMLInputElement} */ (element).validity.patternMismatch, short: /** @type {HTMLInputElement} */ (element).validity.tooShort }))

      await title.pressSequentially('短い題')
      assert.deepEqual(await validity(), { pattern: false, short: false })

      await title.fill('')
      await title.pressSequentially('あ'.repeat(25))
      assert.equal((await title.inputValue()).length, 20, '21 文字目からは、入らない')
    }))

    test('不正があるあいだは、支援技術向けの説明は、不正の文言になる。入力の説明は、title にだけ残る', onPage('fieldFacts', {}, async ({ page }) => {
      await button(page, '書きとめる').click()
      await page.locator('[aria-invalid="true"]').first().waitFor()

      const [description] = await descriptions(page, 'textbox', '題')
      assert.notEqual(description, '')
      assert.equal(description.includes('一覧に出る短い題。20 字まで'), false)
      assert.equal(await control(page, '題').getAttribute('title'), '一覧に出る短い題。20 字まで')
    }))

    test('既定の値は、入力欄には入れていない（要件にだけある）。空のまま実行すると、検証が、既定の値で埋める。チェックボックスは、偽が届く', onPage('fieldFacts', {}, async ({ page }) => {
      const initials = await page.evaluate(() => {
        const fields = /** @type {{ requirement: { key: string, control: { initial: unknown } } }[]} */ (/** @type {unknown} */ ([.../** @type {ShadowRoot} */ (/** @type {Element} */ (document.querySelector('interactive-ui-surface')).shadowRoot).querySelectorAll('iu-field')]))
        return fields.map((field) => [field.requirement.key, field.requirement.control.initial])
      })
      assert.deepEqual(initials, [['title', null], ['memo', null], ['caption', '既定の文'], ['count', '3'], ['level', 'high'], ['pinned', true], ['key', null]], '部品の要素には、既定の値が、届いている')
      assert.deepEqual([await control(page, '添え書き').inputValue(), await control(page, '件数').inputValue(), await control(page, '強さ').inputValue(), await control(page, '留める').isChecked()], ['', '', '', false])

      await control(page, '題').fill('一つ目')
      await button(page, '書きとめる').click()
      await page.getByRole('status').filter({ hasText: '一つ目' }).first().waitFor()

      // 留める（既定の値は真）は、チェックの無い入力として、偽が届く。画面からは、既定の値を使えない
      assert.deepEqual(await received(page), { title: '一つ目', caption: '既定の文', count: 3, level: 'high', pinned: false, key: 'ひみつ' })
      assert.deepEqual([await control(page, '題').inputValue(), await control(page, '添え書き').inputValue()], ['', ''], '成功の後は、空に戻る')
    }))
  })

  describe('実行の途中', () => {
    test('実行の途中でも、入力は止めない（要件には、途中であることが届いているが、部品は、止め方を決めていない）', onPage('fieldFacts', {}, async ({ page }) => {
      await button(page, '読み直す').click()
      await page.locator('form[aria-busy="true"]').waitFor()

      assert.deepEqual(await page.locator('input:disabled, textarea:disabled, select:disabled, [readonly]').count(), 0)
      await control(page, '題').fill('途中でも打てる')
      assert.equal(await control(page, '題').inputValue(), '途中でも打てる')

      await page.evaluate(() => /** @type {{ testControl: { release: () => void } }} */ (/** @type {unknown} */ (globalThis)).testControl.release())
      await page.getByRole('status').filter({ hasText: '読み直す ✓' }).waitFor()
    }))

    test('読み直す操作の実行の途中、読み直される状態の区画は、見た目も、支援技術向けの木も、変わらない（読み込みの途中であることは、要件にだけある）', onPage('fieldFacts', {}, async ({ page }) => {
      /** @returns {Promise<string>} 記録の区画の、要素の木 */
      const markup = () => region(page, '記録').evaluate((element) => element.outerHTML)
      const before = await markup()

      await button(page, '読み直す').click()
      await page.locator('form[aria-busy="true"]').waitFor()
      const requirement = await page.evaluate(() => {
        const state = /** @type {{ requirement: { type: string, atom: string, loading: boolean } }} */ (/** @type {unknown} */ (/** @type {ShadowRoot} */ (/** @type {Element} */ (document.querySelector('interactive-ui-surface')).shadowRoot).querySelector('iu-state')))
        return [state.requirement.type, state.requirement.atom, state.requirement.loading]
      })

      assert.deepEqual(requirement, ['state', 'entries', true], '部品の要素には、読み込みの途中であることが、届いている')
      assert.equal(await markup(), before)

      await page.evaluate(() => /** @type {{ testControl: { release: () => void } }} */ (/** @type {unknown} */ (globalThis)).testControl.release())
      await page.getByRole('status').filter({ hasText: '読み直す ✓' }).waitFor()
    }))
  })

  describe('時刻', () => {
    for (const library of LIBRARIES) {
      test(`${library}: 時刻の値は、time 要素になる。見える文字は、値のまま`, onPage('fieldFacts', { library }, async ({ page }) => {
        const time = region(page, '記録').locator('time')

        assert.equal(await time.count(), 1)
        assert.deepEqual([await time.getAttribute('datetime'), await time.innerText()], ['2026-01-02T03:04:05.000Z', '2026-01-02T03:04:05.000Z'])
        assert.equal(await time.evaluate((element) => /** @type {HTMLTimeElement} */ (element).dateTime), '2026-01-02T03:04:05.000Z')
        assert.equal(await region(page, '記録').getByText('はじめ').locator('xpath=ancestor-or-self::time').count(), 0, '時刻でない文字は、time 要素にしない')
      }))
    }
  })

  describe('押せない理由', () => {
    test('押せないボタンは、理由を、title と説明に持つ（補助の説明があれば、そのあと）。見える文章にはしない。押せるボタンは、持たない', onPage('condition', {}, async ({ page }) => {
      const files = region(page, 'ファイル')
      const reason = '指したものは、条件「種類 が image/ で始まる」に合いません'
      const [shown, refused] = [button(files.getByRole('listitem').filter({ hasText: 'photo' }), '画像として見る'), button(files.getByRole('listitem').filter({ hasText: 'memo' }), '画像として見る')]

      assert.deepEqual([await shown.isEnabled(), await shown.getAttribute('title')], [true, null])
      assert.deepEqual([await refused.isEnabled(), await refused.getAttribute('title')], [false, reason])
      assert.equal(await page.getByText(reason).filter({ visible: true }).count(), 0)
      assert.deepEqual(await descriptions(page, 'button', '画像として見る'), ['ファイルID photo 種類 image/png 入っているフォルダー —', `ファイルID memo 種類 text/plain 入っているフォルダー — ${reason}`])
    }))

    test('説明を結び付けていない、押せないボタンは、title だけで、理由と、先に済ませる操作の表示名が、支援技術向けの説明になる（aria の属性は、足さない）。押せるようになると、消える', onPage('fieldFacts', {}, async ({ page }) => {
      const tidy = button(page, '片づける')

      assert.deepEqual(await attributes(tidy, ['title', 'aria-describedby']), ['いまはこの操作を実行できません\n先に実行する操作: 書きとめる、読み直す', null])
      assert.equal(await tidy.isDisabled(), true)
      assert.deepEqual(await descriptions(page, 'button', '片づける'), ['いまはこの操作を実行できません 先に実行する操作: 書きとめる、読み直す'])
      assert.equal(await page.getByText('先に実行する操作').filter({ visible: true }).count(), 0)

      await control(page, '題').fill('二つ目')
      await button(page, '書きとめる').click()
      await tidy.and(page.locator(':enabled')).waitFor()

      assert.deepEqual(await attributes(tidy, ['title', 'aria-describedby']), [null, null])
      assert.deepEqual(await descriptions(page, 'button', '片づける'), [''])
    }))
  })
})
