/**
 * dom アダプターの仕様。実際のヘッドレス Chromium で、描いた画面を操作して確かめる。
 * 画面の部品は、役割と名前（支援技術に見える形）で探す。
 * どのテストも、自分のブラウザーを起動して終わりに閉じ、最後に、未捕捉のエラー・コンソールのエラー・外への要求が無いことを確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dom } from './dom.js'
import {
  accessibleControls, accessibleNodes, deepContent, layoutProblemsAtWidths, linesOutsideNamesAndValues, openPage, structure, visibleLines,
} from '../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {import('playwright-core').Locator} Locator */
/** @typedef {import('../test-browser/harness.js').Opened} Opened */

/** 偽の鍵。実在の鍵ではなく、画面のどこにも現れないことを確かめるための目印 */
const SECRET = 'dom-test-key-7f3a9c'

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
/** @param {Page | Locator} scope @param {string} name */
const checkbox = (scope, name) => scope.getByRole('checkbox', { name, exact: true })
/** @param {Page | Locator} scope @param {string | RegExp} text その項目が含む文字 */
const listitem = (scope, text) => scope.getByRole('listitem').filter({ hasText: text })
/** @param {Page} page @param {string | RegExp} text 最後の要素を示す区画が含む文字 */
const status = (page, text) => page.getByRole('status').filter({ hasText: text })

/** @param {Locator} control @returns {Promise<string | null>} aria-describedby で結び付いた要素の文字 */
const describedBy = (control) => control.evaluate((element) => {
  const ids = element.getAttribute('aria-describedby')
  return ids === null ? null : ids.split(' ').map((id) => element.getRootNode().getElementById(id).textContent).join(' ')
})
/** @param {Locator} control */
const isFocused = (control) => control.evaluate((element) => element.getRootNode().activeElement === element)
/** @param {Locator} select @returns {Promise<{ values: string[], labels: string[] }>} 選択肢の、渡す値と見える文字 */
const optionsOf = (select) => select.evaluate((element) => ({
  values: [...element.options].map((option) => option.value),
  labels: [...element.options].map((option) => option.textContent.trim()),
}))
/** 画面の外の呼び出し元として操作を実行する @param {Page} page @param {string} name @param {unknown} [input] */
const invokeOutside = (page, name, input) => page.evaluate(([operation, value]) => globalThis.testControl.invoke(operation, value), [name, input])

/**
 * 幅390pxと900pxで、横にあふれず、どの要素も親の箱からはみ出していないこと。
 * @param {Page} page
 */
async function assertLayoutFits(page) {
  assert.deepEqual(await layoutProblemsAtWidths(page, [390, 900]), [])
}

/**
 * 画面に見える文字が、present の名前・スキーマの表示名と、値と、アダプターの決まった記号だけであること。purpose も見えていないこと。
 * @param {Page} page
 */
async function assertOnlyNamesAndValues(page) {
  const { unexpected, lineCount } = await linesOutsideNamesAndValues(page)
  assert.ok(lineCount > 0)
  assert.deepEqual(unexpected, [])
  const purposes = await page.evaluate(() => globalThis.testControl.displayable().purposes)
  const lines = await visibleLines(page)
  assert.deepEqual(purposes.filter((purpose) => lines.some((line) => line.includes(purpose))), [])
}

/**
 * @param {Page} page
 * @param {string} role
 * @param {string} name
 * @returns {Promise<string[]>} その役割と名前を持つ要素の、支援技術に伝わる説明
 */
async function accessibleDescriptions(page, role, name) {
  return (await accessibleNodes(page)).filter((node) => node.role === role && node.name === name).map((node) => node.description)
}

/** 入力部品とボタンとリンクが、すべて支援技術へ公開されていて、名前を持つこと @param {Page} page */
async function assertEveryControlIsNamed(page) {
  const { controls, elementCount } = await accessibleControls(page)
  assert.ok(elementCount > 0)
  assert.equal(controls.length, elementCount, '支援技術へ公開されていない入力部品がある')
  assert.deepEqual(controls.filter((control) => control.name.trim() === ''), [])
}

describe('dom アダプター', () => {
  describe('Node での読み込み', () => {
    test('document の無い Node で import しても落ちず、available は偽を返す', () => {
      assert.equal(dom().available(), false)
    })
  })

  describe('job', () => {
    /** 待っている一歩を一つ終わらせる。まだ待ちに入っていなければ、入るまで待つ @param {Page} page */
    const advance = (page) => page.waitForFunction(() => globalThis.testControl.advance())

    /** @param {Page} page @param {number} count */
    async function start(page, count) {
      await spinbutton(page, '件数').fill(String(count))
      await button(page, '開始').click()
    }

    test('3件のジョブを開始して一歩ずつ進めると、進捗は一覧の項目にだけ 0 → 1 → 2 と出て、ボタンのそばには途中の経過が出ず、最後に、済んだ印だけが status に示される', onPage('job', {}, async ({ page }) => {
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      const progress = page.getByRole('group', { name: '開始', exact: true })

      await start(page, 3)
      await item.filter({ hasText: /完了\s*0\s*件数\s*3\s*状態\s*実行中/ }).waitFor()
      assert.equal(await progress.count(), 0, '途中の経過は、ボタンのそばには描かない（一覧の項目が、同じ経過を示している）')
      assert.equal(await page.getByRole('status').filter({ hasText: /\S/ }).count(), 0, '途中の要素は status に出さない')
      assert.equal(await page.getByText('job-1', { exact: true }).count(), 1, '同じジョブの中身は、画面に1か所だけ')
      assert.match(await region(page, '実行中の件数').innerText(), /^実行中の件数\s*1$/)

      await advance(page)
      await item.filter({ hasText: /完了\s*1\s*件数\s*3\s*状態\s*実行中/ }).waitFor()
      assert.equal(await progress.count(), 0)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)

      await advance(page)
      await item.filter({ hasText: /完了\s*2\s*件数\s*3\s*状態\s*実行中/ }).waitFor()
      assert.equal(await progress.count(), 0)

      await advance(page)
      await item.filter({ hasText: /完了\s*3\s*件数\s*3\s*状態\s*完了/ }).waitFor()
      await status(page, '開始 ✓').waitFor()
      assert.deepEqual(await page.getByRole('status').filter({ hasText: /\S/ }).allInnerTexts(), ['開始 ✓'], 'ボタンのそばは、済んだ印だけ')
      assert.equal(await page.getByText('job-1', { exact: true }).count(), 1, '同じジョブの中身は、画面に1か所だけ')
      assert.equal(await progress.count(), 0)
      assert.match(await region(page, '実行中の件数').innerText(), /^実行中の件数\s*0$/)
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('実行中は、開始のボタンが実行中として示され、もう一度押しても二つ目のジョブは始まらない', onPage('job', {}, async ({ page }) => {
      await start(page, 1)
      await listitem(region(page, 'ジョブ一覧'), 'job-1').waitFor()
      assert.equal(await button(page, '開始').getAttribute('aria-disabled'), 'true')
      await spinbutton(page, '件数').fill('1')
      await spinbutton(page, '件数').press('Enter')
      await advance(page)
      await status(page, '開始 ✓').waitFor()

      assert.equal(await region(page, 'ジョブ一覧').getByRole('listitem').count(), 1)
      assert.equal(await button(page, '開始').getAttribute('aria-disabled'), null)
    }))

    test('実行中のジョブの項目で中断を要求すると、応じるワーカーでは中断済みになり、再試行だけが有効になる', onPage('job', {}, async ({ page }) => {
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await start(page, 3)
      await advance(page)
      await item.filter({ hasText: /完了\s*1/ }).waitFor()
      assert.equal(await button(item, '再試行').isDisabled(), true)
      assert.equal(await button(item, '中断を要求').isEnabled(), true)

      await button(item, '中断を要求').click()

      await item.filter({ hasText: /完了\s*1\s*件数\s*3\s*状態\s*中断済み/ }).waitFor()
      await status(page, '開始 ✓').waitFor()
      await item.getByRole('status').filter({ hasText: '中断を要求 ✓' }).waitFor()
      assert.equal(await button(item, '中断を要求').isDisabled(), true)
      assert.equal(await button(item, '再試行').isEnabled(), true)
      await assertOnlyNamesAndValues(page)
    }))

    test('中断済みのジョブを再試行すると、同じ件数の新しいジョブが始まる', onPage('job', {}, async ({ page }) => {
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await start(page, 2)
      await item.waitFor()
      await button(item, '中断を要求').click()
      await item.filter({ hasText: /状態\s*中断済み/ }).waitFor()

      await button(item, '再試行').click()

      // 再試行の結果（新しいジョブ）は元の項目のフォームにも出るので、項目は先頭の ID で見分ける
      await listitem(region(page, 'ジョブ一覧'), /^\s*ジョブID\s*job-2\s*完了\s*0\s*件数\s*2\s*状態\s*実行中/).waitFor()
    }))

    test('中断の要求に応じないワーカーでは、中断中のまま進み、作業が終われば完了になる', onPage('job', { cooperative: false }, async ({ page }) => {
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await start(page, 2)
      await item.waitFor()

      await button(item, '中断を要求').click()
      await item.filter({ hasText: /完了\s*0\s*件数\s*2\s*状態\s*中断中/ }).waitFor()
      await advance(page)
      await item.filter({ hasText: /完了\s*1\s*件数\s*2\s*状態\s*中断中/ }).waitFor()
      await advance(page)

      await item.filter({ hasText: /完了\s*2\s*件数\s*2\s*状態\s*完了/ }).waitFor()
      await status(page, '開始 ✓').waitFor()
    }))

    test('項目の操作の purpose は見えず、ボタンの title になり、支援技術には項目の中身に続けて伝わる', onPage('job', {}, async ({ page }) => {
      await start(page, 2)
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await item.waitFor()

      const purpose = '失敗または中断済みのジョブと同じ件数で、新しいジョブを開始する'
      assert.equal(await page.getByText(purpose).filter({ visible: true }).count(), 0)
      // 実行中のジョブの「再試行」は、押せない。title と説明には、補助の説明のあとに、押せない理由（コアの文言）が続く
      const reason = '指したものは、条件「状態 が 失敗・中断済み のどれか」に合いません'
      assert.equal(await page.getByText(reason).filter({ visible: true }).count(), 0)
      assert.equal(await button(item, '再試行').getAttribute('title'), `${purpose}\n${reason}`)
      assert.match((await accessibleDescriptions(page, 'button', '再試行'))[0], new RegExp(`^ジョブID job-1 .*状態 実行中 ${purpose} ${reason}$`))
      // 押せる「中断を要求」には、補助の説明も、押せない理由も無いので、title が付かない
      assert.equal(await button(item, '中断を要求').getAttribute('title'), null)
      assert.match(await describedBy(button(item, '中断を要求')), /ジョブID\s*job-1/)
    }))

    test('件数が上限を超えると、開始されず、ライブラリの検証の文言が件数の入力に結び付いて、フォーカスが移る', onPage('job', {}, async ({ page }) => {
      const count = spinbutton(page, '件数')
      assert.deepEqual([await count.getAttribute('min'), await count.getAttribute('max')], ['1', '10'])

      await start(page, 11)
      await page.locator('.error').waitFor()

      const message = await page.locator('.error').innerText()
      assert.match(message, /10/)
      assert.equal(await count.getAttribute('aria-invalid'), 'true')
      assert.equal(await describedBy(count), message)
      assert.equal(await isFocused(count), true)
      assert.equal(await count.inputValue(), '11', '失敗したら入力を残す')
      assert.equal((await region(page, 'ジョブ一覧').innerText()).trim(), 'ジョブ一覧\n—')
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('件数を空のまま開始すると、実行されず、不正の内容が件数の入力に結び付く', onPage('job', {}, async ({ page }) => {
      await button(page, '開始').click()
      await page.getByText('整数を十進表記で渡します').waitFor()

      assert.equal(await describedBy(spinbutton(page, '件数')), '整数を十進表記で渡します')
      assert.equal(await isFocused(spinbutton(page, '件数')), true)
    }))

    test('言語を English に切り替えると、操作と状態の名前・項目の表示名・選択肢の表示名・purpose が英語になり、値はそのまま残る', onPage('job', {}, async ({ page }) => {
      await start(page, 2)
      await listitem(region(page, 'ジョブ一覧'), 'job-1').filter({ hasText: /状態\s*実行中/ }).waitFor()
      const language = combobox(page, '言語')
      assert.deepEqual(await optionsOf(language), { values: ['ja', 'en'], labels: ['日本語', 'English'] })

      await language.selectOption({ label: 'English' })
      await button(page, '言語を変更').click()

      const item = listitem(region(page, 'Jobs'), 'job-1')
      await item.filter({ hasText: /Job ID\s*job-1\s*Completed\s*0\s*Count\s*2\s*Status\s*Running/ }).waitFor()
      assert.equal(await spinbutton(page, 'Count').count(), 1)
      assert.equal(await button(page, 'Start').getAttribute('title'), 'Start a simulated job')
      assert.equal(await button(item, 'Request cancellation').isEnabled(), true)
      assert.equal(await button(item, 'Retry').isDisabled(), true)
      assert.match(await region(page, 'Running jobs').innerText(), /^Running jobs\s*1$/)
      assert.match(await region(page, 'Display language').innerText(), /^Display language\s*English$/)
      assert.equal(await page.getByRole('group', { name: 'Start', exact: true }).count(), 0, '途中の経過は、一覧の項目にだけ出る')
      await status(page, 'Change language ✓').waitFor()
      assert.deepEqual(await optionsOf(combobox(page, 'Language')), { values: ['ja', 'en'], labels: ['日本語', 'English'] })
      assert.equal(await page.getByText('ジョブ一覧').count(), 0)
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('途中経過の通知で描き直されても、件数に打ちかけた値・フォーカス・選択範囲は残り、完了しても消えない', onPage('job', {}, async ({ page }) => {
      const count = spinbutton(page, '件数')
      await start(page, 2)
      const item = listitem(region(page, 'ジョブ一覧'), 'job-1')
      await item.waitFor()

      await count.fill('7')
      await count.focus()
      await advance(page)
      await item.filter({ hasText: /完了\s*1/ }).waitFor()
      assert.equal(await count.inputValue(), '7')
      assert.equal(await isFocused(count), true)

      await advance(page)
      await status(page, '開始 ✓').waitFor()
      assert.equal(await count.inputValue(), '7', '実行を待つあいだに打った値は、完了しても空に戻さない')
      assert.equal(await isFocused(count), true)
    }))

    test('画面の外から言語が切り替わっても（スキーマが変わる通知）、件数に打ちかけた値とフォーカスは残り、表示名だけが変わる', onPage('job', {}, async ({ page }) => {
      const count = spinbutton(page, '件数')
      await count.fill('4')
      await count.focus()
      await combobox(page, '言語').selectOption('en')
      await count.focus()

      await invokeOutside(page, 'setLanguage', { language: 'en' })

      const renamed = spinbutton(page, 'Count')
      await renamed.waitFor()
      assert.equal(await renamed.inputValue(), '4')
      assert.equal(await isFocused(renamed), true)
      assert.equal(await combobox(page, 'Language').inputValue(), 'en', '選びかけた選択肢も残る')
    }))

    test('zod・valibot・arktype のどのスキーマで書いた job も、開始前・途中・完了後・英語への切り替え後の画面の文字と要素の木が一致する', async (t) => {
      /** @param {string} library */
      const snapshots = async (library) => {
        const opened = await openPage(t, 'job', { page: { library } })
        const { page } = opened
        /** @type {Record<string, { lines: string[], tree: string[] }>} */
        const taken = {}
        /** @param {string} name */
        const take = async (name) => { taken[name] = { lines: await visibleLines(page), tree: await structure(page) } }
        const item = listitem(region(page, 'ジョブ一覧'), 'job-1')

        await take('開始前')
        await start(page, 2)
        await item.filter({ hasText: /完了\s*0/ }).waitFor()
        await advance(page)
        await item.filter({ hasText: /完了\s*1/ }).waitFor()
        await take('途中')
        await advance(page)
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

      assert.ok(zod['途中'].lines.includes('実行中') && zod['英語'].lines.includes('Completed'), '比べる中身に、状態の表示名が入っている')
      assert.ok(zod['開始前'].tree.some((line) => line.includes('max="10"')), '比べる中身に、入力の上下限が入っている')
      assert.deepEqual(valibot, zod)
      assert.deepEqual(arktype, zod)
    })
  })

  describe('csv', () => {
    const VALID = 'id,name,quantity,price\nA1,りんご,2,1.50\nB2,"<script>bad</script>",1,10.00\n'
    const DUPLICATED = 'id,name,quantity,price\nX1,one,1,1.00\nX1,two,2,2.00\n'

    test('取り込む前は、検証エラーも変換プレビューも空の表示で、出力は無効になっている', onPage('csv', {}, async ({ page }) => {
      assert.equal((await region(page, '検証エラー').innerText()).trim(), '検証エラー\n—')
      assert.equal((await region(page, '変換プレビュー').innerText()).trim(), '変換プレビュー\n—')
      assert.equal(await button(page, 'CSVを出力').isDisabled(), true)
      assert.equal(await button(page, 'CSVを検証').isEnabled(), true)
    }))

    test('本文の入力は、宣言が複数行なので複数行の入力欄になり、ファイル選択と並んで、どちらも親の箱に収まる', onPage('csv', {}, async ({ page }) => {
      assert.equal(await textbox(page, 'CSV本文').evaluate((element) => element.localName), 'textarea')
      assert.equal(await button(page, 'CSV本文').getAttribute('type'), 'file')
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
    }))

    test('本文を文字で入れて検証すると、変換プレビューに合計付きの行が並び、件数が status に示される', onPage('csv', {}, async ({ page }) => {
      await textbox(page, 'CSV本文').fill(VALID)
      await button(page, 'CSVを検証').click()

      const preview = region(page, '変換プレビュー')
      await listitem(preview, 'A1').waitFor()
      assert.match(await listitem(preview, 'A1').innerText(), /名前\s*りんご\s*数量\s*2\s*単価\s*1\.50\s*合計\s*3\.00/)
      assert.match(await listitem(preview, 'B2').innerText(), /<script>bad<\/script>/)
      assert.match(await status(page, '有効な行数').innerText(), /有効な行数\s*2\s*検証エラー数\s*0/)
      assert.equal((await region(page, '検証エラー').innerText()).trim(), '検証エラー\n—')
      assert.equal(await page.evaluate(() => document.querySelector('interactive-ui-surface').shadowRoot.querySelectorAll('script').length), 0)
      assert.equal(await textbox(page, 'CSV本文').inputValue(), '', '成功したら入力を空に戻す')
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('ファイルを選んで検証すると、ファイルの中身が取り込まれる', onPage('csv', {}, async ({ page }) => {
      // ファイル選択の部品は、支援技術には項目の表示名を持つボタンとして見える
      await button(page, 'CSV本文').setInputFiles({ name: 'import.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name,quantity,price\r\nF1,ファイルから,3,2.00\r\n') })
      await button(page, 'CSVを検証').click()

      const row = listitem(region(page, '変換プレビュー'), 'F1')
      await row.waitFor()
      assert.match(await row.innerText(), /名前\s*ファイルから\s*数量\s*3\s*単価\s*2\.00\s*合計\s*6\.00/)
    }))

    test('文字の入力とファイルの選択は後から行ったほうだけが残り、どちらを取り込むかが一つに決まる', onPage('csv', {}, async ({ page }) => {
      const text = textbox(page, 'CSV本文')
      const file = button(page, 'CSV本文')
      const selectedFileCount = () => file.evaluate((input) => input.files.length)

      await text.fill('先に文字を入れる')
      await file.setInputFiles({ name: 'import.csv', mimeType: 'text/csv', buffer: Buffer.from(VALID) })
      assert.equal(await text.inputValue(), '')
      assert.equal(await selectedFileCount(), 1)

      await text.fill(DUPLICATED)
      assert.equal(await selectedFileCount(), 0)
      await button(page, 'CSVを検証').click()
      await listitem(region(page, '検証エラー'), 'X1').waitFor()
    }))

    test('問題の無い取込のあと出力すると、操作の名前に ↓ を添えたリンクが status に出て、合計列付きの本文をダウンロードできる', onPage('csv', {}, async ({ page }) => {
      await textbox(page, 'CSV本文').fill(VALID)
      await button(page, 'CSVを検証').click()
      await listitem(region(page, '変換プレビュー'), 'A1').waitFor()

      await button(page, 'CSVを出力').click()
      const link = page.getByRole('status').getByRole('link', { name: 'CSVを出力 ↓', exact: true })
      await link.waitFor()
      await assertOnlyNamesAndValues(page)
      await assertEveryControlIsNamed(page)
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()])

      assert.equal(download.suggestedFilename(), 'csv-export.txt')
      assert.equal(
        await readFile(await download.path(), 'utf8'),
        'id,name,quantity,price,total\r\nA1,りんご,2,1.50,3.00\r\nB2,<script>bad</script>,1,10.00,10.00\r\n',
      )
      assert.equal(await page.getByText('id,name,quantity,price,total').count(), 0, '本文は画面に出さない')
      await download.delete()
    }))

    test('問題のある本文を検証すると、検証エラーに行番号と内容が並び、出力は無効のままになる', onPage('csv', {}, async ({ page }) => {
      await textbox(page, 'CSV本文').fill(DUPLICATED)
      await button(page, 'CSVを検証').click()

      const problem = listitem(region(page, '検証エラー'), 'X1')
      await problem.waitFor()
      assert.match(await problem.innerText(), /行\s*3\s*内容\s*ID「X1」は2行目と重複しています/)
      assert.match(await status(page, '有効な行数').innerText(), /有効な行数\s*1\s*検証エラー数\s*1/)
      assert.equal(await button(page, 'CSVを出力').isDisabled(), true)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('問題のある取込のあとに問題の無い本文を取り込み直すと、検証エラーが空に戻り、出力が有効になる', onPage('csv', {}, async ({ page }) => {
      await textbox(page, 'CSV本文').fill(DUPLICATED)
      await button(page, 'CSVを検証').click()
      await listitem(region(page, '検証エラー'), 'X1').waitFor()

      await textbox(page, 'CSV本文').fill(VALID)
      await button(page, 'CSVを検証').click()
      await listitem(region(page, '変換プレビュー'), 'B2').waitFor()

      assert.equal((await region(page, '検証エラー').innerText()).trim(), '検証エラー\n—')
      assert.equal(await button(page, 'CSVを出力').isEnabled(), true)
    }))
  })

  describe('試し用のアプリ（adapter/probe.fixture.js。アダプターを編集せずに現れること）', () => {
    /** @param {Page} page @param {{ sample: string, mode?: string, memo?: string }} echo */
    async function sendEcho(page, { sample, mode = '', memo = '' }) {
      await textbox(page, '試験文字').fill(sample)
      await combobox(page, '返し方').selectOption(mode)
      await textbox(page, 'memo').fill(memo)
      await button(page, '試験を送る').click()
    }

    test('スクリプトが head にあって body がまだ無いときに mount しても、body ができてから描かれる', onPage('probe', {}, async ({ page }) => {
      assert.equal(await page.evaluate(() => globalThis.bodyExistedAtStart), false)
      assert.equal(await page.evaluate(() => document.querySelector('interactive-ui-surface').parentElement === document.body), true)
      assert.equal(await button(page, '試験を送る').count(), 1)
    }))

    test('入力部品は形から決まり、省ける選択肢は空の選択を持って表示名で並び、表示名の無い項目は項目名を名前にし、秘密は伏せ字の入力になる', onPage('probe', {}, async ({ page }) => {
      assert.equal(await textbox(page, '試験文字').evaluate((element) => `${element.localName}:${element.type}`), 'input:text')
      assert.deepEqual(await optionsOf(combobox(page, '返し方')), { values: ['', 'plain', 'loud'], labels: ['', 'そのまま', '大きく'] })
      assert.equal(await textbox(page, 'memo').evaluate((element) => element.localName), 'input')
      assert.deepEqual(await textbox(page, '合い言葉').evaluate((element) => [element.type, element.autocomplete]), ['password', 'off'])
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('省ける入力を空のまま試験を送ると、一覧と「最後の試験」と結果に表示名で現れる。表示名の無い項目は項目名で出て、省いた項目は空の表示になる', onPage('probe', {}, async ({ page }) => {
      assert.equal((await region(page, '最後の試験').innerText()).trim(), '最後の試験\n—')

      await sendEcho(page, { sample: 'こんにちは' })

      const item = listitem(region(page, '試験の記録'), 'echo-1')
      await item.waitFor()
      const shown = /ID\s*echo-1\s*試験文字\s*こんにちは\s*返し方\s*そのまま\s*memo\s*—/
      assert.match(await item.innerText(), shown)
      assert.match(await region(page, '最後の試験').innerText(), shown)
      assert.match(await status(page, 'echo-1').innerText(), shown)
      assert.equal(await textbox(page, '試験文字').inputValue(), '', '成功したら入力を空に戻す')
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('選択肢を表示名で選び、省ける文字を入れて試験を送ると、元の値が渡って実行される', onPage('probe', {}, async ({ page }) => {
      await textbox(page, '試験文字').fill('abc')
      await combobox(page, '返し方').selectOption({ label: '大きく' })
      await textbox(page, 'memo').fill('覚え書き')
      await button(page, '試験を送る').click()

      const item = listitem(region(page, '試験の記録'), 'echo-1')
      await item.waitFor()
      // 大文字になっているのは、元の値 loud が渡ったから
      assert.match(await item.innerText(), /試験文字\s*ABC\s*返し方\s*大きく\s*memo\s*覚え書き/)
      assert.equal(await page.getByRole('alert').count(), 0)
    }))

    test('<script> やイベント属性を含む文字は、文字として表示され、要素にも実行にもならない', onPage('probe', {}, async ({ page }) => {
      const markup = '<script>globalThis.injected = true</script><img src=x onerror="globalThis.injected = true">'

      await sendEcho(page, { sample: markup })

      const item = listitem(region(page, '試験の記録'), 'echo-1')
      await item.waitFor()
      assert.equal((await item.innerText()).includes(markup), true)
      assert.equal(await page.evaluate(() => document.querySelector('interactive-ui-surface').shadowRoot.querySelectorAll('script, img, [onerror]').length), 0)
      assert.equal(await page.evaluate(() => globalThis.injected), undefined)
    }))

    test('項目ごとの「記録を消す」を押すと、その項目だけが一覧から消える', onPage('probe', {}, async ({ page }) => {
      await sendEcho(page, { sample: '残す' })
      await listitem(region(page, '自分の記録'), 'echo-1').waitFor()
      await sendEcho(page, { sample: '消す' })
      const doomed = listitem(region(page, '自分の記録'), 'echo-2')
      await doomed.waitFor()

      await button(doomed, '記録を消す').click()

      await doomed.waitFor({ state: 'detached' })
      assert.equal(await region(page, '自分の記録').getByRole('listitem').count(), 1)
      assert.match(await region(page, '自分の記録').innerText(), /残す/)
      assert.equal(await region(page, '試験の記録').getByRole('listitem').count(), 1)
    }))

    test('実行条件を満たさない項目の操作は、その項目でだけ無効になる', onPage('probe', {}, async ({ page }) => {
      await sendEcho(page, { sample: 'keep' })
      await listitem(region(page, '自分の記録'), 'echo-1').waitFor()
      await sendEcho(page, { sample: 'other' })
      await listitem(region(page, '自分の記録'), 'echo-2').waitFor()

      assert.equal(await button(listitem(region(page, '自分の記録'), 'echo-1'), '記録を消す').isDisabled(), true)
      assert.equal(await button(listitem(region(page, '自分の記録'), 'echo-2'), '記録を消す').isEnabled(), true)
      assert.equal(await button(region(page, '試験の記録'), '記録を消す').count(), 0, '操作は、指している一覧の項目にだけ描く')
    }))

    test('人にだけ見せる、入力を取らない読むだけの操作は、ボタンだけで描かれ、押すと値が status に示される', onPage('probe', {}, async ({ page }) => {
      await button(page, 'ささやく').click()

      await status(page, /^ここだけの話$/).waitFor()
    }))

    test('途中の要素を出す操作を実行すると、最後の値が status に示される', onPage('probe', {}, async ({ page }) => {
      await button(page, '数える').click()

      await status(page, /^3$/).waitFor()
      assert.equal(await page.getByRole('group', { name: '数える', exact: true }).count(), 0)
    }))

    test('作者の文言で失敗する操作を実行すると、その文言が alert として示され、status には何も出ない', onPage('probe', {}, async ({ page }) => {
      await button(page, '断る').click()

      const alert = page.getByRole('alert')
      await alert.waitFor()
      assert.equal((await alert.innerText()).trim(), '在庫が足りません')
      assert.equal(await page.getByRole('status').filter({ hasText: /./ }).count(), 0)
      await assertOnlyNamesAndValues(page)
    }))

    test('秘密の入力で実行すると、結果には秘密の項目が出ず、値は画面のどこにも残らない', onPage('probe', {}, async ({ page }) => {
      await textbox(page, '合い言葉').fill(SECRET)
      await button(page, '封をする').click()

      await status(page, /^length\s*19$/).waitFor()
      assert.equal(await textbox(page, '合い言葉').inputValue(), '')
      const content = await deepContent(page)
      assert.equal(content.includes('封をする'), true, '検査の対象に、描いた中身が入っている')
      assert.equal(content.includes(SECRET), false)
    }))

    test('writeOnly の項目を持つ状態は、その項目を出さず、ほかの項目だけを表示する', onPage('probe', {}, async ({ page }) => {
      assert.equal((await region(page, '金庫').innerText()).trim().replace(/\s+/g, ' '), '金庫 owner probe')
      assert.equal((await deepContent(page)).includes('state-secret-value'), false)
    }))

    test('秘密の入力を空のまま実行すると、実行されず、不正の内容がその入力に結び付いて、フォーカスが移る', onPage('probe', {}, async ({ page }) => {
      const key = textbox(page, '合い言葉')

      await button(page, '封をする').click()
      await page.locator('.error').waitFor()

      assert.equal(await key.getAttribute('aria-invalid'), 'true')
      assert.equal(await describedBy(key), await page.locator('.error').innerText())
      assert.equal(await isFocused(key), true)
      assert.equal(await page.getByRole('status').filter({ hasText: /./ }).count(), 0)
    }))

    test('身元のあるページでは、操作は人として、その身元で実行され、身元を求める操作が有効になる', onPage('probe', { identity: 'alice' }, async ({ page }) => {
      await button(page, '呼び出し元を確かめる').click()
      await status(page, /kind\s*person\s*identity\s*alice/).waitFor()

      assert.equal(await button(page, '署名する').isEnabled(), true)
      await button(page, '署名する').click()
      await status(page, /^alice$/).waitFor()
    }))

    test('身元の無いページでは、身元は空の表示になり、身元を求める操作は無効になる', onPage('probe', {}, async ({ page }) => {
      await button(page, '呼び出し元を確かめる').click()

      await status(page, /kind\s*person\s*identity\s*—/).waitFor()
      assert.equal(await button(page, '署名する').isDisabled(), true)
    }))

    test('操作の purpose は画面に見えず、ボタンの title と、支援技術に伝わる説明になっている', onPage('probe', {}, async ({ page }) => {
      assert.equal(await page.getByText('試験文字を返す').filter({ visible: true }).count(), 0)
      assert.equal(await button(page, '試験を送る').getAttribute('title'), '試験文字を返す')
      assert.deepEqual(await accessibleDescriptions(page, 'button', '試験を送る'), ['試験文字を返す'])
      assert.deepEqual(await accessibleDescriptions(page, 'button', '数える'), [''], 'purpose の無い操作は、説明を持たない')
    }))
  })

  describe('補いのアプリ（job・csv・probe に無い形）', () => {
    /** @param {Page} page @param {{ amount: string, grade?: string, count?: string, note?: string, urgent?: boolean }} quote */
    async function addQuote(page, { amount, grade = 'low', count = '', note = '', urgent = false }) {
      await textbox(page, '金額').fill(amount)
      await combobox(page, '等級').selectOption(grade)
      await spinbutton(page, '個数').fill(count)
      // 一覧と結果にも同じ名前のチェックの部品（操作できない値の表示）が出るので、入力のほうを選ぶ
      await page.getByRole('checkbox', { name: '至急', exact: true, disabled: false }).setChecked(urgent)
      await textbox(page, 'メモ').fill(note)
      await button(page, '見積もりを足す').click()
    }
    /** @param {Page} page @param {string} id */
    const quoteItem = (page, id) => listitem(region(page, '見積もり'), new RegExp(`見積もりID\\s*${id}\\b`))

    test('省けない選択肢は空の選択を持たず表示名で並び、整数と小数は上下限を持つ数の入力、真偽はチェック、URL は url の入力、複数行の文字は複数行の入力欄になる', onPage('supplement', {}, async ({ page }) => {
      assert.deepEqual(await optionsOf(combobox(page, '等級')), { values: ['low', 'high'], labels: ['低い', '高い'] })
      const attributes = (/** @type {Locator} */ control) => control.evaluate((element) => ['type', 'inputmode', 'min', 'max', 'step'].map((name) => element.getAttribute(name)))
      assert.deepEqual(await attributes(spinbutton(page, '個数')), ['number', 'numeric', '1', '5', null])
      assert.deepEqual(await attributes(spinbutton(page, '掛け率')), ['number', 'decimal', '0', '1', 'any'])
      assert.equal(await checkbox(page, '至急').getAttribute('type'), 'checkbox')
      assert.deepEqual(await attributes(textbox(page, '参考URL')), ['url', 'url', null, null, null])
      assert.equal(await textbox(page, 'メモ').evaluate((element) => element.localName), 'textarea')
      assert.deepEqual(await attributes(textbox(page, '金額')), ['text', null, null, null, null])
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('ファイルでも渡せる文字でも、宣言が複数行でなければ一行の入力のままで、ファイル選択が並ぶ', onPage('supplement', {}, async ({ page }) => {
      assert.equal(await textbox(page, '出どころ').evaluate((element) => `${element.localName}:${element.type}`), 'input:text')
      assert.equal(await button(page, '出どころ').getAttribute('type'), 'file')
    }))

    // 第6版で変わった所（結果の出し方）: 見積もりが、ものになったので、足した結果は、一覧の中の項目として見えているあいだ、フォームの結果の欄には重ねて描かれない
    // （前は、結果の欄にも、同じ中身が、表示名で出た）。結果の欄は、済んだ印だけになり、一覧の項目に、直前の結果の印（aria-current）が付く
    test('表示名の付いた選択肢を選ぶと、元の値が渡って受け付けられ、一覧に表示名で出る。結果の欄は、済んだ印だけで、一覧の項目に、直前の結果の印が付く', onPage('supplement', {}, async ({ page }) => {
      await textbox(page, '金額').fill('3.00')
      await combobox(page, '等級').selectOption({ label: '高い' })
      await button(page, '見積もりを足す').click()

      const item = quoteItem(page, 'quote-1')
      await item.waitFor()
      assert.match(await item.innerText(), /金額\s*3\.00\s*等級\s*高い\s*個数/)
      assert.equal((await status(page, '見積もりを足す').first().innerText()).trim(), '見積もりを足す ✓')
      assert.equal(await status(page, 'quote-1').count(), 0, '結果の中身は、結果の欄に重ねて描かれない')
      assert.equal(await item.getAttribute('aria-current'), 'true')
      // 元の値 high が渡ったことは、値をそのまま鍵にする「等級ごと」で分かる
      assert.match(await region(page, '概況').innerText(), /等級ごと\s*high\s*1/)
      assert.equal(await page.getByRole('alert').count(), 0)
      await assertOnlyNamesAndValues(page)
    }))

    test('見積もりを足すと一覧に現れ、複数行のメモは改行を保ち、省いた数は空の表示、真偽はチェックの部品で示される', onPage('supplement', {}, async ({ page }) => {
      await spinbutton(page, '掛け率').fill('0.25')
      await addQuote(page, { amount: '12.50', grade: 'high', note: '一行目\n二行目', urgent: true })

      const item = quoteItem(page, 'quote-1')
      await item.waitFor()
      assert.match(await item.innerText(), /見積もりID\s*quote-1\s*金額\s*12\.50\s*等級\s*高い\s*個数\s*—\s*掛け率\s*0\.25\s*至急\s*メモ\s*一行目\n二行目/)
      const urgent = checkbox(item.locator('dl').first(), '至急')
      assert.deepEqual([await urgent.isChecked(), await urgent.isDisabled()], [true, true])
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('入れ子の object は表示名の下に項目が並び、record は鍵と値、variant はパターンの表示名と項目、真偽はチェックの部品で示される', onPage('supplement', {}, async ({ page }) => {
      const overview = region(page, '概況')
      assert.match(await overview.innerText(), /^概況\s*規模\s*件数\s*0\s*至急の件数\s*0\s*等級ごと\s*—\s*至急あり\s*最後の変更\s*変更なし$/)
      assert.equal(await checkbox(overview, '至急あり').isChecked(), false)

      await addQuote(page, { amount: '1.00', grade: 'low', urgent: true })
      await quoteItem(page, 'quote-1').waitFor()

      assert.match(await overview.innerText(), /^概況\s*規模\s*件数\s*1\s*至急の件数\s*1\s*等級ごと\s*low\s*1\s*至急あり\s*最後の変更\s*追加\s*足した見積もり\s*quote-1$/)
      assert.equal(await checkbox(overview, '至急あり').isChecked(), true)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('複数の入力が不正なとき、それぞれの入力に内容が結び付き、最初の不正な入力へフォーカスが移り、何も足されない', onPage('supplement', {}, async ({ page }) => {
      await textbox(page, '参考URL').fill('これはURLではない')
      await addQuote(page, { amount: '12.5', count: '9' })
      await page.getByText('小数2桁の十進文字列が必要です').waitFor()

      assert.equal(await describedBy(textbox(page, '金額')), '小数2桁の十進文字列が必要です')
      assert.equal(await describedBy(spinbutton(page, '個数')), '5以下にしてください')
      assert.equal(await describedBy(textbox(page, '参考URL')), 'URL が必要です')
      assert.equal(await textbox(page, '金額').getAttribute('aria-invalid'), 'true')
      assert.equal(await isFocused(textbox(page, '金額')), true)
      assert.equal(await textbox(page, 'メモ').getAttribute('aria-invalid'), null)
      assert.equal(await textbox(page, 'メモ').getAttribute('aria-describedby'), null)
      assert.equal((await region(page, '見積もり').innerText()).trim(), '見積もり\n—')
      assert.equal(await textbox(page, '金額').inputValue(), '12.5', '失敗したら入力を残す')
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('不正を直して実行し直すと、不正の表示が消えて見積もりが足される', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '12.5', count: '2' })
      await page.getByText('小数2桁の十進文字列が必要です').waitFor()

      await textbox(page, '金額').fill('12.50')
      await button(page, '見積もりを足す').click()

      await quoteItem(page, 'quote-1').waitFor()
      assert.equal(await page.getByText('小数2桁の十進文字列が必要です').count(), 0)
      assert.equal(await textbox(page, '金額').getAttribute('aria-invalid'), null)
    }))

    test('入力のある操作が作者の文言で失敗すると、その文言が alert として示され、入力は残る', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '0.00', note: '残るはず' })

      const alert = page.getByRole('alert')
      await alert.waitFor()
      assert.equal((await alert.innerText()).trim(), '金額が0の見積もりは足せません')
      assert.equal(await textbox(page, '金額').inputValue(), '0.00')
      assert.equal(await textbox(page, 'メモ').inputValue(), '残るはず')
      assert.equal(await textbox(page, '金額').getAttribute('aria-invalid'), null)
    }))

    test('状態の purpose は画面に見えず、見出しの title と、支援技術に伝わる説明になっている', onPage('supplement', {}, async ({ page }) => {
      const heading = page.getByRole('heading', { name: '見積もり', exact: true })

      assert.equal(await page.getByText('足した見積もりの一覧').filter({ visible: true }).count(), 0)
      assert.equal(await heading.getAttribute('title'), '足した見積もりの一覧')
      assert.deepEqual(await accessibleDescriptions(page, 'heading', '見積もり'), ['足した見積もりの一覧'])
      assert.deepEqual(await accessibleDescriptions(page, 'button', '見積もりを足す'), ['見積もりを一つ足す'])
      assert.equal(await page.getByRole('heading', { name: '概況', exact: true }).getAttribute('title'), null)
      await assertOnlyNamesAndValues(page)
    }))

    // 第6版で変わった所: 見積もりを、ものとして指す。操作の付き方は、前と同じ（各項目の中のフォーム）。結果の出し方は、済んだ印だけになった（前は、結果の欄に、追記したあとの見積もりの中身が出た）
    test('ものを一つ指す、入力のある操作は、各項目の中にフォームとして描かれ、ボタンはその項目の中身に結び付き、実行するとその項目に効く', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00' })
      await addQuote(page, { amount: '2.00' })
      const second = quoteItem(page, 'quote-2')
      await second.waitFor()
      assert.equal(await combobox(page, '見積もり').count(), 0, '項目を指す入力は、入力部品にしない')
      assert.match(await describedBy(button(second, '追記する')), /見積もりID\s*quote-2\s*金額\s*2\.00/)

      await textbox(second, '追記').fill('二つ目だけ')
      await button(second, '追記する').click()

      await second.locator('dl').first().filter({ hasText: /メモ\s*二つ目だけ/ }).waitFor()
      assert.equal((await second.getByRole('status').filter({ hasText: '追記する' }).innerText()).trim(), '追記する ✓')
      assert.equal(await second.getByRole('status').filter({ hasText: 'quote-2' }).count(), 0, '結果の中身は、結果の欄に重ねて描かれない')
      assert.equal(await second.getAttribute('aria-current'), 'true')
      assert.match(await quoteItem(page, 'quote-1').locator('dl').first().innerText(), /メモ\s*—/)
      await assertEveryControlIsNamed(page)
      await assertLayoutFits(page)
      await assertOnlyNamesAndValues(page)
    }))

    test('項目の操作が作者の文言で失敗すると、その項目の中に alert が示され、入力は残る', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00' })
      const item = quoteItem(page, 'quote-1')
      await item.waitFor()

      await textbox(item, '追記').fill('禁止')
      await button(item, '追記する').click()

      const alert = item.getByRole('alert')
      await alert.waitFor()
      assert.equal((await alert.innerText()).trim(), 'この追記は受け付けません')
      assert.equal(await textbox(item, '追記').inputValue(), '禁止')
      await assertLayoutFits(page)
    }))

    test('項目の操作の入力を空のまま実行すると、実行されず、不正の内容がその項目の入力に結び付いて、フォーカスが移る', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00' })
      await addQuote(page, { amount: '2.00' })
      const second = quoteItem(page, 'quote-2')
      await second.waitFor()

      await button(second, '追記する').click()
      await second.getByText('空でない文字列が必要です').waitFor()

      assert.equal(await describedBy(textbox(second, '追記')), '空でない文字列が必要です')
      assert.equal(await isFocused(textbox(second, '追記')), true)
      assert.equal(await textbox(quoteItem(page, 'quote-1'), '追記').getAttribute('aria-invalid'), null)
    }))

    // 第6版: 「至急でない見積もりだけ、捨てられる」を、ものの条件（ref の3つ目）に戻した。第4版で、関数の when と一緒に外していた（そのあいだ、このテストは
    // 「項目の操作を押すと、その項目が消える」で、至急の見積もりの操作も押せた）。第3版までの期待（条件に合わない項目の操作は無効）に、戻った
    test('条件に合わないもの（至急の見積もり）の操作は無効になり、合う項目では押すとその項目が消える', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00', urgent: true })
      await addQuote(page, { amount: '2.00' })
      await quoteItem(page, 'quote-2').waitFor()
      assert.equal(await button(quoteItem(page, 'quote-1'), '捨てる').isDisabled(), true)
      assert.equal(await button(quoteItem(page, 'quote-2'), '捨てる').isDisabled(), false)

      await button(quoteItem(page, 'quote-2'), '捨てる').click()

      await quoteItem(page, 'quote-2').waitFor({ state: 'detached' })
      assert.equal(await region(page, '見積もり').getByRole('listitem').count(), 1)
    }))

    // 第6版で変わった所（操作の付き方）: 前は、一覧の外に、フォームが1つあり、移す元と移す先を、どちらも、一覧の項目の key から選んだ。
    // いまは、ものの操作として、各項目の中にフォームが付く。移す元は、その項目（1つ目の入力）で、選ぶのは、移す先だけ。
    // 悪くなったと見える所: 済んだ印（まとめる ✓）は、移す元の項目のフォームの中に出るので、その項目と一緒に消える（前は、一覧の外のフォームに残った）。
    // 移す先の選択肢に、その項目自身も出る（前も、同じ見積もりを2つ選べた）。項目ごとに、同じ名前（移す先）の入力が並ぶ
    test('ものを二つ指す操作は、1つ目の入力のものの中にフォームとして描かれ、2つ目は、いま指せるものから選ぶ入力になり、選んだ値が渡って実行される', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00', count: '2' })
      await addQuote(page, { amount: '2.00', count: '3' })
      await quoteItem(page, 'quote-2').waitFor()
      const first = quoteItem(page, 'quote-1')
      assert.equal(await combobox(page, '移す元').count(), 0, '移す元は、入力部品にしない（その項目を指す）')
      assert.deepEqual([await button(page, 'まとめる').count(), await combobox(page, '移す先').count()], [2, 2], '項目ごとに、フォームが1つ')
      assert.deepEqual(await optionsOf(combobox(first, '移す先')), { values: ['', 'quote-1', 'quote-2'], labels: ['', 'quote-1', 'quote-2'] })
      assert.equal(await combobox(first, '移す先').inputValue(), '', '何も選んでいない状態から始まる')

      await combobox(first, '移す先').selectOption('quote-2')
      await button(first, 'まとめる').click()

      await first.waitFor({ state: 'detached' })
      assert.equal(await region(page, '見積もり').getByRole('listitem').count(), 1)
      assert.match(await quoteItem(page, 'quote-2').innerText(), /個数\s*5/)
      assert.equal(await status(page, 'まとめる ✓').count(), 0, '済んだ印は、移す元の項目と一緒に消える')
      assert.deepEqual((await optionsOf(combobox(page, '移す先'))).values, ['', 'quote-2'])
      await assertEveryControlIsNamed(page)
    }))

    // 第6版で変わった所: 前は、移す元を選ばないまま実行して、不正が、移す元の入力に結び付くことを確かめた。移す元は、入力部品でなくなった（その項目を指す）ので、
    // 選ぶ入力として残った、移す先で確かめる
    test('ものを選ぶ入力を、選ばないまま実行すると、実行されず、不正の内容がその入力に結び付く', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00' })
      const item = quoteItem(page, 'quote-1')
      await item.waitFor()

      await button(item, 'まとめる').click()
      await item.locator('.error').waitFor()

      const to = combobox(item, '移す先')
      assert.equal(await to.getAttribute('aria-invalid'), 'true')
      assert.equal(await describedBy(to), await item.locator('.error').innerText())
      assert.equal(await isFocused(to), true)
      assert.equal(await region(page, '見積もり').getByRole('listitem').count(), 1)
    }))

    test('配列の入力は JSON を書く複数行の入力欄になり、JSON として読めない文字は実行されずにその入力に結び付き、読めれば値が渡る', onPage('supplement', {}, async ({ page }) => {
      const tags = textbox(page, '札')
      assert.equal(await tags.evaluate((element) => element.localName), 'textarea')

      await tags.fill('a, b')
      await button(page, '札を並べる').click()
      await page.getByText('JSON として読めません').waitFor()
      assert.equal(await describedBy(tags), 'JSON として読めません')
      assert.equal(await isFocused(tags), true)

      await tags.fill('["甲", "乙"]')
      await button(page, '札を並べる').click()

      await status(page, /^甲・乙$/).waitFor()
      assert.equal(await tags.getAttribute('aria-invalid'), null)
    }))

    test('キーボードだけで、入力・実行・項目の操作までを行える', onPage('supplement', {}, async ({ page }) => {
      // 最初の描画は次の描画フレームまで待つので、入力欄ができてから Tab を押す（できる前に押すと、フォーカスの移る先が無い）
      await textbox(page, '金額').waitFor()
      await page.keyboard.press('Tab')
      assert.equal(await isFocused(textbox(page, '金額')), true)
      await page.keyboard.type('1.00')
      await page.keyboard.press('Enter')
      const item = quoteItem(page, 'quote-1')
      await item.waitFor()

      // 金額 → 等級 → 個数 → 掛け率 → 至急 → 参考URL → メモ → 出どころ → 出どころのファイル → 見積もりを足す → 追記 → 追記する → 捨てる
      for (let count = 0; count < 12; count += 1) await page.keyboard.press('Tab')
      assert.equal(await isFocused(button(item, '捨てる')), true)
      await page.keyboard.press('Space')

      await item.waitFor({ state: 'detached' })
    }))

    test('項目のフォームに打ちかけた値とフォーカスは、ほかの項目が画面の外から消されても、その項目に残る', onPage('supplement', {}, async ({ page }) => {
      await addQuote(page, { amount: '1.00' })
      await addQuote(page, { amount: '2.00' })
      await addQuote(page, { amount: '3.00' })
      await quoteItem(page, 'quote-3').waitFor()
      const typing = textbox(quoteItem(page, 'quote-2'), '追記')
      await typing.fill('二つ目に書きかけ')
      await typing.focus()

      await invokeOutside(page, 'discard', { quote: 'quote-1' })
      await quoteItem(page, 'quote-1').waitFor({ state: 'detached' })

      assert.equal(await typing.inputValue(), '二つ目に書きかけ')
      assert.equal(await isFocused(typing), true)
      assert.equal(await textbox(quoteItem(page, 'quote-3'), '追記').inputValue(), '')
    }))
  })

  describe('描き直しと入力途中の値（状態で入力のスキーマが変わるアプリ）', () => {
    /** 題名・種類・単位を打ちかけて、題名の一部を選んだ状態にする @param {Page} page */
    async function typeHalfway(page) {
      await textbox(page, '題名').fill('書きかけの題名')
      await combobox(page, '種類').selectOption('c')
      await textbox(page, '単位').fill('kg')
      await textbox(page, '題名').focus()
      await textbox(page, '題名').evaluate((element) => { element.setSelectionRange(1, 3) })
    }
    /** @param {Locator} control */
    const selection = (control) => control.evaluate((element) => [element.selectionStart, element.selectionEnd])

    test('一つの描画フレームのあいだに通知が20回続いても、そのあいだは描き直さず、次のフレームで一回だけ描き直して、最後の値を示す', onPage('reshape', {}, async ({ page }) => {
      // 一回ずつ待ちながら実行するので、通知は別々のマイクロタスクで届く（同じ同期の処理の中の通知なら、Lit がもともと一回にまとめる）
      const renders = await page.evaluate(async () => {
        const before = globalThis.testControl.renderCount()
        for (let count = 0; count < 20; count += 1) await globalThis.testControl.invoke('tick')
        const whileNotified = globalThis.testControl.renderCount() - before
        await new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) })
        return { whileNotified, afterNextFrames: globalThis.testControl.renderCount() - before }
      })

      assert.deepEqual(renders, { whileNotified: 0, afterNextFrames: 1 })
      assert.match(await region(page, '変更の回数').innerText(), /変更の回数\s*20/)
    }))

    test('スキーマを変えない通知で何度描き直されても、打ちかけた値・選んだ選択肢・フォーカス・選択範囲は残る', onPage('reshape', {}, async ({ page }) => {
      await typeHalfway(page)

      for (let count = 0; count < 3; count += 1) await invokeOutside(page, 'tick')
      await region(page, '変更の回数').filter({ hasText: /変更の回数\s*3/ }).waitFor()

      assert.equal(await textbox(page, '題名').inputValue(), '書きかけの題名')
      assert.equal(await combobox(page, '種類').inputValue(), 'c')
      assert.equal(await textbox(page, '単位').inputValue(), 'kg')
      assert.equal(await isFocused(textbox(page, '題名')), true)
      assert.deepEqual(await selection(textbox(page, '題名')), [1, 3])
    }))

    test('項目が前に増え、選択肢が増え、表示名が変わる通知でも、同じ名前の項目の値・選んだ選択肢・フォーカス・選択範囲は残る', onPage('reshape', {}, async ({ page }) => {
      await typeHalfway(page)

      await invokeOutside(page, 'setLayout', { layout: 'long' })

      const title = textbox(page, '題名（長い形）')
      await title.waitFor()
      assert.equal(await title.inputValue(), '書きかけの題名')
      assert.equal(await isFocused(title), true)
      assert.deepEqual(await selection(title), [1, 3])
      assert.deepEqual(await optionsOf(combobox(page, '種類')), { values: ['a', 'b', 'c'], labels: ['甲', '乙', '丙'] })
      assert.equal(await combobox(page, '種類').inputValue(), 'c')
      assert.equal(await textbox(page, '追加').inputValue(), '')
      assert.equal(await page.locator('label').first().innerText(), '追加', '増えた項目は、宣言の順の位置に入る')
    }))

    test('入力部品の種類が変わった項目は、打ちかけた値が消える', onPage('reshape', {}, async ({ page }) => {
      await typeHalfway(page)

      await invokeOutside(page, 'setLayout', { layout: 'long' })

      const unit = combobox(page, '単位')
      await unit.waitFor()
      assert.equal(await unit.inputValue(), 'piece', '文字の入力欄が選択肢になり、先頭の選択肢が選ばれた状態になる')
      assert.equal(await textbox(page, '単位').count(), 0)
    }))

    test('選んでいた選択肢が無くなる通知では、先頭の選択肢に戻る', onPage('reshape', {}, async ({ page }) => {
      await invokeOutside(page, 'setLayout', { layout: 'long' })
      await combobox(page, '種類').selectOption('a')

      await invokeOutside(page, 'setLayout', { layout: 'short' })

      await textbox(page, '題名').waitFor()
      assert.deepEqual((await optionsOf(combobox(page, '種類'))).values, ['b', 'c'])
      assert.equal(await combobox(page, '種類').inputValue(), 'b')
    }))

    test('項目の順が入れ替わる通知では、値と選んだ選択肢は残り、動かされた入力部品のフォーカスは外れる', onPage('reshape', {}, async ({ page }) => {
      await typeHalfway(page)

      await invokeOutside(page, 'setLayout', { layout: 'swapped' })
      await region(page, 'いまの形').filter({ hasText: '入れ替え' }).waitFor()

      assert.deepEqual(await page.locator('label').allInnerTexts(), ['種類', '題名', '単位'])
      assert.equal(await textbox(page, '題名').inputValue(), '書きかけの題名')
      assert.equal(await combobox(page, '種類').inputValue(), 'c')
      assert.equal(await textbox(page, '単位').inputValue(), 'kg')
      assert.equal(await isFocused(textbox(page, '題名')), false)
    }))

    test('打ちかけた値は、描き直しのあとに実行すると、そのまま渡る', onPage('reshape', {}, async ({ page }) => {
      await typeHalfway(page)
      await invokeOutside(page, 'tick')
      await invokeOutside(page, 'setLayout', { layout: 'swapped' })
      await region(page, 'いまの形').filter({ hasText: '入れ替え' }).waitFor()

      await button(page, '送る').click()

      await status(page, '書きかけの題名').waitFor()
      assert.deepEqual(JSON.parse(await status(page, '書きかけの題名').innerText()), { kind: 'c', title: '書きかけの題名', unit: 'kg' })
    }))
  })

  describe('スタイルと描く先', () => {
    test('styles を渡さないと、既定のスタイルで描かれる', onPage('probe', {}, async ({ page }) => {
      const padding = await page.evaluate(() => getComputedStyle(document.querySelector('interactive-ui-surface')).paddingLeft)

      assert.equal(padding, '16px')
    }))

    test('styles を渡すと、既定のスタイルと差し替わる', onPage('probe', { styles: ':host { display: block; outline: 3px solid rgb(255, 0, 0); }' }, async ({ page }) => {
      const style = await page.evaluate(() => {
        const computed = getComputedStyle(document.querySelector('interactive-ui-surface'))
        return { outlineColor: computed.outlineColor, paddingLeft: computed.paddingLeft }
      })

      assert.deepEqual(style, { outlineColor: 'rgb(255, 0, 0)', paddingLeft: '0px' })
    }))

    test('container を渡すと、document.body ではなく、その要素の中に描かれる', onPage('probe', { container: true }, async ({ page }) => {
      assert.equal(await page.evaluate(() => document.querySelector('interactive-ui-surface').parentElement.localName), 'main')
      assert.equal(await button(page, '試験を送る').count(), 1)
    }))
  })
})
