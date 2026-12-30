/**
 * モゴモゴを、Misskey のプラグインとして載せたときの、ページの仕様。テスト用のページ（test-browser/page/mogomogoPlugin.js）を、実際のヘッドレス Chromium で開く。幅 390 と 1280、マウスとキーボード。
 * ホストは、ホストの口を持ち、呼ばれたことを控えるだけの偽物（host/misskey.fixture.js）。インフラ層は本物（infra/）で、端だけが偽物（world.fixture.js）。どこへも通信しない。マイクにも、触らない。
 * 置く先の要素の中は、全部、dom アダプターが、要件から選んだ部品（kit/misskey）で描く。偽のホストには、本家の CSS の変数と書体が無いので、色と絵は、ここでは見ない
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutProblemsAtWidths, openPage } from '../../test-browser/harness.js'
import { HOST_FILES, shownScene } from './page.fixture.js'
import { TEXTS } from './texts.js'
import { DEVICES, HOSTS, ME } from './world.fixture.js'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {import('../../test-browser/harness.js').Opened} Opened
 */

const T = TEXTS.ja
const PATH = '/mogomogo'
/** Misskey の見た目の部品が持つ、Misskey の言葉 */
const GOT_IT = 'わかった'
const RETRY = '再試行'
const CANCEL = 'キャンセル'
const MENU = 'メニュー'
const TIP = 'ヒントとコツ:'
const LISTENERS = (/** @type {number} */ count) => T.listenersCount.replace('{n}', String(count))

/**
 * @param {import('node:test').TestContext} t
 * @param {{ width?: number, user?: typeof ME, moderator?: boolean, fake?: Record<string, unknown> }} [options]
 * @returns {Promise<Opened>} モゴモゴの経路を描いた所
 */
// 通知は、許してある端末にする。許可を求める出方は、kit/misskey/notification.test.js と、本物のホストのテストが見る
const open = (t, { width = 390, ...page } = {}) =>
  openPage(t, 'mogomogoPlugin', { width, files: HOST_FILES, page: { path: PATH, ...page }, permissions: ['notifications'] })
/** release を呼ぶまで、その API の答えを止める（「読み込み中」「実行の途中」の姿を、機械の速さに左右されずに見るため） @param {Page} page @param {string} endpoint */
const hold = (page, endpoint) => page.evaluate((name) => { globalThis.mogomogoFake.server.hold(name) }, endpoint)
/** @param {Page} page */
const release = (page) => page.evaluate(() => { globalThis.mogomogoFake.server.release() })
/**
 * @param {Page} page
 * @param {string} endpoint
 * @param {string | null} code 誤りの名前。null なら、届かない
 */
const refuse = (page, endpoint, code) => page.evaluate((given) => { globalThis.mogomogoFake.server.refuse(...given) }, /** @type {const} */ ([endpoint, code]))

/** @param {Page} page @returns {Promise<string[]>} 面に出ている文字 */
const lines = async (page) => (await shownScene(page)).lines

/**
 * 値が、期待になるまで待つ（5 秒まで）。
 * @template TValue
 * @param {() => Promise<TValue>} read
 * @param {TValue} expected
 * @param {string} [message]
 */
async function eventually(read, expected, message) {
  const until = Date.now() + 5_000
  for (;;) {
    const value = await read()
    try {
      assert.deepEqual(value, expected, message)
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, 50) })
    }
  }
}

/** @param {Page} page @returns {Promise<{ path: string, title: string, icon?: string }[]>} ホストに足したナビゲーションの項目 */
const navigations = (page) => page.evaluate(() => globalThis.fakeHost.navigations())
/** @param {Page} page @returns {Promise<string[]>} 送った API */
const requests = (page) => page.evaluate(() => [...globalThis.mogomogoFake.requests])
/** ページの面（どのページにも残る面は、place 属性を持つ） */
const SURFACE = 'msie-surface:not([place])'
/** どのページにも残る面 */
const PERSISTENT = 'msie-surface[place="persistent"]'
/**
 * @param {Page} page
 * @param {string} name
 * @returns {import('playwright-core').Locator} ページの面の口（どのページにも残る面にも、同じ名前の口が在る）
 */
const button = (page, name) => page.locator(SURFACE).getByRole('button', { name, exact: true })
/**
 * @param {Page} page
 * @param {string} user 名前
 * @returns {import('playwright-core').Locator} その人の行（名前は本体の部品が描くので、利用者名で探す）
 */
const row = (page, user) => page.locator('msie-surface .mk-row').filter({ hasText: `@${HOSTS.find(({ name }) => name === user)?.username}` })
/** @param {Page} page @returns {import('playwright-core').Locator} どのページにも残る面 */
const player = (page) => page.locator(PERSISTENT)
/** @param {Page} page @returns {Promise<string[]>} どのページにも残る面の、支援技術向けの木（1 行ずつ。リンクの行き先は、除く） */
const playerTree = async (page) =>
  (await player(page).count()) === 0 ? [] : (await player(page).ariaSnapshot()).split('\n').filter((line) => line !== '' && !/^\s*- \/url:/.test(line))
/** @param {Page} page 面の「聞くのをやめる」口が、繋いでいる途中の姿でなくなるまで待つ（描かれた直後は、まだ繋いでいる途中） */
const connected = (page) => eventually(() => player(page).getByRole('button', { name: T.foldEars, exact: true }).getAttribute('aria-disabled'), null)

/** @param {Page} page @returns {Promise<string>} フォーカスのある口（「役割 名前」。ラジオボタンは、選ばれていれば ✓）。どこにも無ければ body */
const focused = (page) => page.evaluate(() => {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  if (active === null || active === document.body) return 'body'
  if (active instanceof HTMLInputElement) return `${active.type} ${active.closest('label')?.textContent?.trim() ?? ''}${active.checked ? ' ✓' : ''}`
  if (active instanceof HTMLButtonElement) return `button ${(active.getAttribute('aria-label') ?? active.textContent ?? '').replace(/\s+/g, ' ').trim()}`
  if (active instanceof HTMLAnchorElement) return `link ${active.getAttribute('aria-label') ?? active.getAttribute('title') ?? ''}`

  return active.localName
})

/** ページの誤り・止めた要求が無く、コンソールの誤りは、初めの文が logged のものだけであること @param {Opened} opened @param {string[]} [logged] */
const assertQuiet = ({ pageErrors, consoleErrors, blockedRequests }, logged = []) =>
  assert.deepEqual(
    { page: pageErrors, console: consoleErrors.map((text) => logged.find((start) => text.startsWith(start)) ?? text), blocked: blockedRequests },
    { page: [], console: logged, blocked: [] },
  )

/** 本物のインフラ層が、失敗のわけを開発者ツールに出す文の、初め */
const NOT_STARTED = '[mogomogo] Failed to start mogomogo'
const NOT_PRICKED = '[mogomogo] Failed to prick ears'

const USERS = [{ name: 'ゆずはら', acct: '@yuzuhara' }, { name: 'ぽぽ', acct: '@popo' }]
const HEAD = [TIP, T.tip, T.tipHeadphones, GOT_IT, T.options]
const SETTINGS = [T.inputDevice, T.defaultDevice, T.channelMode, T.channelModeLeft, T.channelModeRight, T.channelModeMono, T.channelModeStereo]
/** 止まっているときの、こちらのページの文字 */
const IDLE = [...HEAD, ...SETTINGS, T.start, T.mogomogoingUsers, ...USERS.flatMap((user) => [user.name, user.acct, T.prickEarsShort])]

for (const width of [390, 1280]) {
  describe(`モゴモゴのページ（偽のホスト、幅 ${width}）`, () => {
    test('マウス: 開く → 入力を選ぶ → 始める → 配信中（人数が変わる）→ 止める → 聞く → やめる。だれかが始めた・止めたが、届く', async (t) => {
      const opened = await open(t, { width })
      const { page } = opened
      // 利用者の設定: ホストの置き場へ、設定の面を 1 つ足すのが、初めに増えた（起こしただけでは、保存を読まない）
      assert.deepEqual(await page.evaluate(() => globalThis.fakeHost.calls()), [
        ['settings', 'mogomogo'],
        ['persistent'],
        ['page', PATH],
        ['navigation', PATH],
        ['place', 'avatar'],
        ['place', 'user.header'],
        ['place', 'user.popup'],
        ['place', 'admin.user'],
        ['widget', 'broadcasters'],
        ['timelineButton', T.options],
      ])

      assert.deepEqual(await navigations(page), [{ path: PATH, title: T.mogomogo, icon: 'ti ti-microphone' }])

      await eventually(() => lines(page), IDLE)

      // 入力の機器: 折りたたみを開いて、選ぶ。見出しの下の 1 行が、選んだ機器になる
      await button(page, `${T.inputDevice} ${T.defaultDevice}`).click()
      assert.deepEqual(await page.getByRole('radiogroup', { name: T.inputDevice }).getByRole('radio').count(), 5)

      await page.getByText('ヘッドセット', { exact: true }).click()
      await button(page, `${T.inputDevice} ヘッドセット`).waitFor()
      assert.equal(await page.getByRole('radio', { name: 'ヘッドセット' }).isChecked(), true)

      await button(page, `${T.inputDevice} ヘッドセット`).click()

      // 始める: 口が、薄くなって押せない → 配信中（窓は、出ない）。聞いている人数は、外から届く
      await button(page, T.start).click()
      await button(page, T.stop).waitFor()
      await eventually(async () => (await lines(page)).slice(5, 6), [LISTENERS(0)])
      await page.evaluate(() => globalThis.mogomogoFake.setListeners(3))
      await eventually(async () => (await lines(page)).slice(5, 6), [LISTENERS(3)])

      assert.equal(await button(page, T.start).count(), 0)

      // 止める
      await button(page, T.stop).click()
      await button(page, T.start).waitFor()
      await eventually(async () => (await lines(page)).includes(LISTENERS(3)), false)

      // 聞く → 聞くのをやめる
      await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
      await row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).waitFor()
      assert.equal(await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).count(), 1, 'ほかの人の行は、変わらない')

      await row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).click()
      await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).waitFor()

      // だれかが始めた・止めた
      await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('nyanko', true))
      await eventually(
        async () => (await lines(page)).slice(-9),
        ['にゃんこDJ', '@nyanko_dj', T.prickEarsShort, ...USERS.flatMap((user) => [user.name, user.acct, T.prickEarsShort])],
      )

      await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('popo', false))
      await eventually(async () => (await lines(page)).includes('ぽぽ'), false)

      assert.deepEqual(await requests(page), [
        'mogomogo/users',
        'mogomogo/config',
        'mogomogo/speak/start',
        'mogomogo/speak/stop',
        'mogomogo/listen/start',
        'mogomogo/listen/stop',
      ])

      assert.deepEqual(await layoutProblemsAtWidths(page, [width]), [])

      assertQuiet(opened)
    })

    test('キーボード: Tab と矢印と Enter・Space だけで、同じ流れ。フォーカスは、選んだ口・反対の側の口に残る', async (t) => {
      const opened = await open(t, { width })
      const { page } = opened
      await eventually(() => lines(page), IDLE)

      /** @param {string} key @param {string} expected 押したあと、フォーカスのある口 */
      const press = async (key, expected) => {
        await page.keyboard.press(key)
        await eventually(() => focused(page), expected, `${key} のあと`)
      }

      await press('Tab', `button ${GOT_IT}`)
      // ヒントの「…」（文字は、無い。読み上げの名前は「メニュー」）
      await press('Tab', `button ${MENU}`)
      await press('Tab', `button ${T.inputDevice} ${T.defaultDevice}`)
      await press('Enter', `button ${T.inputDevice} ${T.defaultDevice}`)
      await press('Tab', `radio ${T.defaultDevice} ✓`)

      /** 選んだ機器の名前が出て、設定の組の鍵（aria-disabled）が外れるまで待つ。鍵が外れるのは、名前が出た、少しあと（10〜16 ms。測った）で、そのあいだに選ぶと、戻される */
      const chosen = async (/** @type {string} */ device) => {
        await button(page, `${T.inputDevice} ${device}`).waitFor()
        await eventually(() => page.locator('[role=radiogroup][aria-disabled="true"]').count(), 0, `${device} を選んだあと、設定の鍵が外れる`)
      }

      // 矢印で選ぶと、すぐ実行される。フォーカスは、選んだ口に残る
      await press('ArrowDown', 'radio 内蔵マイク ✓')
      await chosen('内蔵マイク')
      await press('ArrowDown', 'radio USB オーディオインターフェース（2 チャンネル入力） ✓')
      await chosen('USB オーディオインターフェース（2 チャンネル入力）')
      await press('Tab', `radio ${T.channelModeStereo} ✓`)
      await press('ArrowLeft', `radio ${T.channelModeMono} ✓`)
      await press('Tab', `button ${T.start}`)

      // 始めると、「始める」の口は、「止める」に替わる。フォーカスは、そこへ移る
      await press('Enter', `button ${T.stop}`)
      await eventually(async () => (await lines(page)).includes(LISTENERS(0)), true)
      await press('Space', `button ${T.start}`)

      // 一覧の行には、止まらない。その行の絵（利用者のページへのリンク）と、口へ
      await press('Tab', 'link yuzuhara')
      await press('Tab', `button ${T.prickEars}`)
      // 聞くと、すぐ、「聞くのをやめる」の口に替わる（繋いでいる途中は、その口に、待ちの印。押しても、実行されない）。フォーカスは、そこへ移る
      await press('Enter', `button ${T.foldEars}`)
      await eventually(() => row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).getAttribute('aria-disabled'), null, '繋ぎ終わると、押せるようになる')
      await press('Enter', `button ${T.prickEars}`)

      // 口は、やめた時に、すぐ替わる。やめる要求は、そのあとに出る
      await eventually(
        () => requests(page),
        [
          'mogomogo/users',
          'mogomogo/config',
          'mogomogo/speak/start',
          'mogomogo/speak/stop',
          'mogomogo/listen/start',
          'mogomogo/listen/stop',
        ],
      )

      assertQuiet(opened)
    })
  })
}

describe('モゴモゴのページの、ほかの場面（偽のホスト、幅 390）', () => {
  test('読み込み中: 自分のモゴモゴ（手元で分かる）は、待たずに出る。モゴモゴ中の人は、読めるまで、節の題と、待ちの印 1 つ。読めたら、中身に替わる', async (t) => {
    // どの状態も、まだ読めていないあいだは、待ちの印 1 つだけ、という決まり（kit/misskey/sections.js）は、そのまま（kit/misskey/sections.test.js）。モゴモゴは、起動で、設定を読まなくなったので、その相が無い
    const { page } = await open(t, { fake: { held: ['mogomogo/users'] } })
    assert.deepEqual(await lines(page), [...HEAD, ...SETTINGS, T.start, T.mogomogoingUsers])
    assert.equal(await page.locator('.mk-loading').count(), 1, '待ちの印（本家の MkLoading と同じく、読み上げには出さない絵）')
    await release(page)
    await eventually(() => lines(page), IDLE)

    assert.equal(await page.locator('.mk-loading').count(), 0)
  })

  test('止まっている: 区画と見出し、ヒントの絵。Tab は、ヒントの口 → 機器の見出し → 選ばれているチャンネル → 始める → 利用者の絵と口の順。チャンネルは、Space でも選べる', async (t) => {
    const { page } = await open(t)
    await eventually(() => lines(page), IDLE)
    const surface = page.locator(SURFACE)
    assert.deepEqual(await surface.getByRole('heading').allInnerTexts(), [T.options, T.mogomogoingUsers])

    for (const name of [T.options, T.mogomogoingUsers]) assert.equal(await surface.getByRole('region', { name, exact: true }).count(), 1, name)
    assert.deepEqual(
      await surface.locator('i.ti').evaluateAll((icons) => icons.slice(0, 3).map((icon) => [...icon.classList].find((name) => name.startsWith('ti-')))), [
      'ti-bulb',
      'ti-check',
      'ti-dots',
    ])

    for (const stop of [
      `button ${GOT_IT}`,
      `button ${MENU}`,
      `button ${T.inputDevice} ${T.defaultDevice}`,
      `radio ${T.channelModeStereo} ✓`,
      `button ${T.start}`,
      'link yuzuhara',
      `button ${T.prickEars}`,
      'link popo',
      `button ${T.prickEars}`,
    ]) {
      await page.keyboard.press('Tab')
      await eventually(() => focused(page), stop)
    }

    await surface.getByRole('radio', { name: T.channelModeLeft, exact: true }).focus()
    await page.keyboard.press('Space')
    await eventually(() => focused(page), `radio ${T.channelModeLeft} ✓`)
  })

  test('0 件: 「いまモゴモゴしているユーザーはいません」', async (t) => {
    const { page } = await open(t, { fake: { broadcasting: [] } })
    await eventually(() => lines(page), [...HEAD, ...SETTINGS, T.start, T.mogomogoingUsers, T.noMogomogoingUsers])
  })

  test('プラグインは起きているのに、サーバーが、モゴモゴを断る（管理の設定で切られた）: ページは、ふつうに出て、始めると、誤りの窓（「始められませんでした」と「有効になっていません」）。ナビゲーションの項目は、出たまま', async (t) => {
    // サーバーで無効のときは、ホストが、プラグインを起こさない（この、偽のホストのページは、起こしたあとの場面だけを見る）
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    assert.deepEqual(await requests(page), ['mogomogo/users'], '起動のときに、設定（mogomogo/config）は、読まない')

    await refuse(page, 'mogomogo/speak/start', 'MOGOMOGO_DISABLED')
    await button(page, T.start).click()
    const dialog = page.locator('dialog[open]')
    await dialog.waitFor()

    assert.deepEqual((await dialog.innerText()).split('\n').map((line) => line.trim()).filter((line) => line !== ''), [T.failedToStart, T.disabled, GOT_IT])
    assert.equal(await page.evaluate((path) => globalThis.fakeHost.navigationShown(path), PATH), true)
    assert.deepEqual(await requests(page), ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start'])
  })

  test('ロールの決まりで「聞くだけ」: 自分のモゴモゴの節は、出ない（知らせも、出ない。できないことは、伝えない）。ヒントは、出る。モゴモゴ中の人は、聞ける', async (t) => {
    const opened = await open(t, { fake: { availability: { speak: false, listen: true } } })
    const { page } = opened
    await eventually(
      () => lines(page),
      [TIP, T.tip, T.tipHeadphones, GOT_IT, T.mogomogoingUsers, ...USERS.flatMap((user) => [user.name, user.acct, T.prickEarsShort])],
    )

    assert.equal(await page.getByRole('heading', { name: T.options }).count(), 0)
    assert.equal(await page.locator('msie-surface .mk-info').count(), 0, 'お知らせの箱は、無い')
    assert.equal(await page.locator('msie-surface').getByRole('status').count(), 0, '待ちの印は、残らない')
    assert.equal(await page.evaluate((path) => globalThis.fakeHost.navigationShown(path), PATH), true)

    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    await row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).waitFor()
    assertQuiet(opened)
  })

  test('ロールの決まりで「使えない」（どちらも出来ない）: ヒントの次に、お知らせの箱 1 つ（「このアカウントではモゴモゴを使えません」。注意の色では、ない）だけ。自分のモゴモゴの節も、モゴモゴ中の人の節も、出ない', async (t) => {
    const opened = await open(t, { fake: { availability: { speak: false, listen: false } } })
    const { page } = opened
    await eventually(() => lines(page), [TIP, T.tip, T.tipHeadphones, GOT_IT, T.notAvailableForThisAccount])
    assert.deepEqual((await shownScene(page)).controls, [`button ${GOT_IT}`, `button ${MENU}`])
    assert.equal(await page.locator('msie-surface .mk-info i.ti-info-circle').count(), 1, 'お知らせの箱の絵')
    assert.equal(await page.locator('msie-surface .mk-info').count(), 1, 'お知らせの箱は 1 つ')
    assert.equal(await page.locator('msie-surface .mk-info-warn').count(), 0)
    assert.equal(await page.locator('msie-surface').getByRole('status').count(), 0, '待ちの印は、残らない')
    assert.deepEqual(await requests(page), ['mogomogo/users'])
    assert.equal(await page.evaluate((path) => globalThis.fakeHost.navigationShown(path), PATH), false, 'モゴモゴも、聞くことも、出来ない利用者には、ナビゲーションの項目を出さない')

    assertQuiet(opened)
  })

  test('ロールの決まりで「話すだけ」（モゴモゴは出来るが、聞けない）: 自分のモゴモゴの節は、そのまま。モゴモゴ中の人の節は、出ない（知らせも、出ない。できないことは、伝えない）', async (t) => {
    const opened = await open(t, { fake: { availability: { speak: true, listen: false } } })
    const { page } = opened
    await eventually(() => lines(page), [TIP, T.tip, T.tipHeadphones, GOT_IT, T.options, ...SETTINGS, T.start], '話すだけの場面の行')
    assert.equal(await page.locator('msie-surface .mk-info').count(), 0, 'お知らせの箱は、無い')
    assert.equal(await page.getByRole('heading', { name: T.mogomogoingUsers }).count(), 0)
    assert.equal(await page.locator('msie-surface').getByRole('status').count(), 0, '待ちの印は、残らない')
    assert.equal(await page.getByRole('button', { name: T.prickEars }).count(), 0)
    assert.equal(await page.evaluate((path) => globalThis.fakeHost.navigationShown(path), PATH), true)

    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    assertQuiet(opened)
  })

  test('口の、見える文字は、短い名前。読み上げの名前と吹き出しは、正式な名前。口の中に、Misskey の語彙の絵（書体の絵か、絵文字の絵）', async (t) => {
    const { page } = await open(t)
    await eventually(() => lines(page), IDLE)

    /** @param {import('playwright-core').Locator} found 口の、見える文字・読み上げの名前・吹き出し・中の絵 */
    const look = (found) =>
      found.evaluate((element) => ({
        text: (element.textContent ?? '').trim(),
        label: element.getAttribute('aria-label'),
        title: element.tooltipText?.() ?? null,
        pictures: [...element.querySelectorAll('i, img')].map((picture) =>
          picture instanceof HTMLImageElement ? new URL(picture.src).pathname : picture.className,
        ),
        hidden: [...element.querySelectorAll('i, img')].every((picture) => picture.getAttribute('aria-hidden') === 'true'),
      }))

    assert.deepEqual(await look(row(page, 'ぽぽ').getByRole('button', { name: T.prickEars })), {
      text: T.prickEarsShort,
      label: T.prickEars,
      title: T.prickEars,
      pictures: ['/twemoji/1f430.svg'],
      hidden: true,
    })

    assert.deepEqual(await look(button(page, T.start)), { text: T.start, label: null, title: null, pictures: ['ti ti-microphone mk-glyph'], hidden: true })
    assert.deepEqual((await look(button(page, `${T.inputDevice} ${T.defaultDevice}`))).pictures, ['ti ti-microphone mk-glyph', 'ti ti-chevron-down'])

    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    await eventually(() => row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).getAttribute('aria-disabled'), null)
    assert.deepEqual(await look(row(page, 'ぽぽ').getByRole('button', { name: T.foldEars })), {
      text: T.foldEarsShort,
      label: T.foldEars,
      title: T.foldEars,
      pictures: ['/twemoji/1f436.svg'],
      hidden: true,
    })

    await button(page, T.start).click()
    assert.deepEqual((await look(button(page, T.stop))).pictures, ['/twemoji/1f910.svg'])

    await eventually(async () => (await lines(page)).includes(LISTENERS(0)), true)
    assert.equal(await page.locator('msie-surface .mk-row-fact .ti-ear').count(), 1, '人数の文の手前に、耳の絵')
  })

  test('絵文字の絵には、0.25px の白いふち取り。絵を描いた影の木ごとに、フィルターが 1 つ', async (t) => {
    const { page } = await open(t)
    await eventually(() => lines(page), IDLE)
    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()

    /** @returns {Promise<{ filter: string, radius: string | null | undefined, filters: number }[]>} 全部の影の木の、絵文字の絵 */
    const pictures = () => page.evaluate(() => {
      /** @param {Document | ShadowRoot} root @returns {(Document | ShadowRoot)[]} */
      const roots = (root) => [root, ...[...root.querySelectorAll('*')].flatMap((element) => (element.shadowRoot === null ? [] : roots(element.shadowRoot)))]
      return roots(document).flatMap((root) => [...root.querySelectorAll('img.mk-emoji')].map((img) => ({
        filter: getComputedStyle(img).filter,
        radius: root.querySelector('filter#mk-emoji-outline > feMorphology')?.getAttribute('radius'),
        filters: root.querySelectorAll('filter#mk-emoji-outline').length,
      })))
    })

    const expected = { filter: 'url("#mk-emoji-outline")', radius: '0.25', filters: 1 }
    await eventually(async () => [...new Set((await pictures()).map((picture) => JSON.stringify(picture)))], [JSON.stringify(expected)])
    assert.ok((await pictures()).length >= 3, '行の 🐶・自分の 🤐・どのページにも残る面')
  })

  test('待ちのあいだは、口が、薄くなって、押せない（本家の MkButton の wait と同じ。待ちの印も、窓も、出ない）。済んだことは、読み上げへ、作者の文で知らせる', async (t) => {
    const { page } = await open(t)
    await eventually(() => lines(page), IDLE)
    const live = page.locator('body > [aria-live="polite"]')
    await hold(page, 'mogomogo/speak/start')
    await button(page, T.start).click()

    // 口は disabled にしない（フォーカスを失わせない）。実行の途中であることは、操作のフォームの aria-busy が持つ
    await eventually(
      () =>
        button(page, T.start).evaluate((element) => [
          element.getAttribute('aria-disabled'),
          element.closest('form')?.getAttribute('aria-busy'),
          element.querySelectorAll('.mk-loading').length,
          element.matches(':disabled'),
          getComputedStyle(element).opacity,
          getComputedStyle(element).cursor,
        ]),
      ['true', 'true', 0, false, '0.5', 'wait'],
    )

    assert.equal(await page.locator('dialog[open]').count(), 0)

    await eventually(() => page.getByRole('radiogroup', { name: T.channelMode }).getAttribute('aria-disabled'), 'true', '始めている途中は、選択肢も変えられない')
    await release(page)
    await button(page, T.stop).waitFor()
    await eventually(() => live.innerText(), T.announceStarted)

    assert.equal(await page.locator('dialog[open]').count(), 0, '済んだ印の窓も、出ない')

    // 聞く: すぐ、「聞くのをやめる」の口に替わり、繋いでいるあいだ、その口は、押せない
    await hold(page, 'mogomogo/listen/start')
    await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).click()

    await eventually(
      () =>
        row(page, 'ゆずはら')
          .getByRole('button', { name: T.foldEars })
          .evaluate((element) => [element.getAttribute('aria-disabled'), element.querySelectorAll('.mk-loading').length]),
      ['true', 0],
    )

    await release(page)
    await eventually(() => live.innerText(), T.announcePrickedEars.replace('{name}', 'ゆずはら'))
    await eventually(() => row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).getAttribute('aria-disabled'), null)
    // 幅 390 では、配信中・聞いているあいだ、どのページにも残る面が、この行の口の上に重なる。ここは、口へ、じかに click を送る
    await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).dispatchEvent('click')
    await eventually(() => live.innerText(), T.announceFoldedEars.replace('{name}', 'ゆずはら'))
    await button(page, T.stop).click()
    await eventually(() => live.innerText(), T.announceStopped)
  })

  test('聞き耳を繋いでいる途中に、相手がやめて始め直したら、口は「聞き耳を立てる」に戻り、「立てました」とは読み上げない', async (t) => {
    const { page } = await open(t)
    const prick = row(page, 'ゆずはら').getByRole('button', { name: T.prickEars })
    await prick.waitFor()
    await hold(page, 'mogomogo/listen/start')

    // 読み上げの区画に出た文を、すべて覚える（後の文に書き換わっても、残る）
    await page.evaluate(() => {
      const said = []
      Object.assign(globalThis, { said })
      new MutationObserver(() => {
        const text = document.querySelector('body > [aria-live="polite"]')?.textContent
        if (text) said.push(text)
      }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })

    await prick.click()
    await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).waitFor()
    await page.evaluate(() => {
      globalThis.mogomogoFake.setBroadcasting('yuzu', false)
      globalThis.mogomogoFake.setBroadcasting('yuzu', true)
    })

    await prick.waitFor()
    await release(page)
    // 読み上げは、済んだ少し後（kit/misskey/announce.js の SETTLE_IN_MS = 500ms）に出る。出ないことを見るので、それより長く待つ
    await new Promise((resolve) => { setTimeout(resolve, 1_500) })

    // 終わりの知らせ（画面の知らせ）は、同じ区画で読まれることがある。出てはいけないのは、「立てました」
    assert.equal((await page.evaluate(() => globalThis.said)).includes(T.announcePrickedEars.replace('{name}', 'ゆずはら')), false)
    assert.equal(await prick.getAttribute('aria-disabled'), null)
  })

  test('前に選んだ機器が使えないまま始めたら、そのことも続けて読み上げる。プラグインの依頼（honiplug:announce）も、同じ 1 つの区画で読む', async (t) => {
    const { page } = await open(t, { fake: { saved: { inputDevice: { id: 'gone', label: '' } } } })
    await button(page, T.start).waitFor()
    const live = page.locator('body > [aria-live="polite"]')
    await button(page, T.start).click()
    await eventually(() => live.innerText(), `${T.announceStarted} ${T.deviceUnavailable}`)
    await page.evaluate((text) => { document.dispatchEvent(new CustomEvent('honiplug:announce', { detail: text })) }, T.announceStopped)
    await eventually(() => live.innerText(), T.announceStopped)

    assert.equal(await live.count(), 1)
  })

  test('行の絵は、利用者のページへのリンク（名前は、見分ける名。頭の @ は、付かない）。押すと、ページを読み込み直さずに、ホストの口で移る', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    const link = page.locator(SURFACE).getByRole('link', { name: 'popo', exact: true })

    assert.equal(await link.getAttribute('title'), 'popo')
    assert.equal(
      await row(page, 'ぽぽ')
        .locator('.mk-row-sub')
        .evaluate((line) => `${line.textContent}|${line.getAttribute('title')}`),
      '@popo|null',
      '行の中の利用者名は、書かれたまま（本家の MkAcct と同じ。吹き出しは、無い）',
    )

    assert.equal(new URL(await link.evaluate((element) => (element instanceof HTMLAnchorElement ? element.href : ''))).pathname, '/@popo')

    await link.click()
    assert.deepEqual((await page.evaluate(() => globalThis.fakeHost.calls())).at(-1), ['navigate', '/@popo'])

    await eventually(() => lines(page), IDLE)
    assertQuiet(opened)
  })

  test('前に選んだ機器が無い: 配信中に、知らせが出る', async (t) => {
    const { page } = await open(t, { fake: { saved: { inputDevice: { id: 'gone', label: '' } } } })
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await eventually(async () => (await lines(page)).slice(5, 7), [LISTENERS(0), T.deviceUnavailable])
  })

  test('モノラルの入力の機器で配信中: 送るチャンネルの選びは「モノラル」1 つだけ（選んである）。止めると、4 つに戻り、選んでいたモードが、選ばれたまま', async (t) => {
    const { page } = await open(t, { fake: { saved: { inputDevice: { id: 'mic-built-in', label: '' } } } })
    const group = page.getByRole('radiogroup', { name: T.channelMode })

    /** @returns {Promise<(number | string)[]>} 選びの数と、出ている選びの名前（選んであるものに ✓） */
    const shown = async () => {
      /** @type {(number | string)[]} */
      const found = [await group.getByRole('radio').count()]
      for (const name of [T.channelModeLeft, T.channelModeRight, T.channelModeMono, T.channelModeStereo, T.channelModeMonoInput]) {
        const radio = group.getByRole('radio', { name, exact: true })
        if (await radio.count() > 0) found.push(`${name}${await radio.isChecked() ? ' ✓' : ''}`)
      }

      return found
    }

    const ALL = (/** @type {string} */ chosen) => [
      4,
      ...[T.channelModeLeft, T.channelModeRight, T.channelModeMono, T.channelModeStereo].map((name) => (name === chosen ? `${name} ✓` : name)),
    ]

    await eventually(shown, ALL(T.channelModeStereo))
    await group.getByText(T.channelModeLeft, { exact: true }).click()
    await eventually(shown, ALL(T.channelModeLeft))
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await eventually(shown, [1, `${T.channelModeMonoInput} ✓`], 'モノラルの機器で配信中')
    await button(page, T.stop).click()
    await button(page, T.start).waitFor()
    await eventually(shown, ALL(T.channelModeLeft), '止めると、選んでいたモードに戻る')
  })

  test('ヒントの「…」から、全てのヒントを隠せる（キーボード）。開き直しても、出ない', async (t) => {
    const { page } = await open(t)
    await button(page, MENU).focus()
    await page.keyboard.press('Enter')
    const item = page.getByRole('menuitem', { name: '全ての「ヒントとコツ」を非表示' })
    await eventually(() => item.evaluate((found) => found.matches(':focus')), true, 'メニューが開いて、項目に、フォーカスが移る')
    await page.keyboard.press('Escape')
    await eventually(() => focused(page), `button ${MENU}`, 'Esc で閉じると、「…」へ戻る')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await eventually(() => lines(page), IDLE.slice(4))
    await page.reload()
    await page.evaluate(() => globalThis.started)
    await eventually(() => lines(page), IDLE.slice(4))
  })

  test('ヒントは、「わかった」で閉じると、開き直しても、出ない', async (t) => {
    const { page } = await open(t)
    await button(page, GOT_IT).click()
    await eventually(() => lines(page), IDLE.slice(4))
    await page.reload()
    await page.evaluate(() => globalThis.started)
    await eventually(() => lines(page), IDLE.slice(4))
  })

  /** @type {[string, string | null, string | null, string, string][]} 題、断る API（null は、マイク）、誤りの名前（null は、届かない）、押す口、窓に出る文字 */
  const FAILURES = [
    ['始められない（マイクが許可されない）', null, null, T.start, `${T.failedToStart}\n${T._errors.micNotAllowed}`],
    ['始められない（通信できない）', 'mogomogo/speak/start', null, T.start, `${T.failedToStart}\n${T._errors.network}`],
    ['始められない（回数の制限）', 'mogomogo/speak/start', 'RATE_LIMIT_EXCEEDED', T.start, `${T.failedToStart}\n${T.$cannotPerformTemporaryDescription}`],
    ['聞けない（サーバーの中の誤り）', 'mogomogo/listen/start', 'INTERNAL_ERROR', T.prickEars, `${T.failedToPrickEars}\n${T.$internalServerErrorDescription}`],
  ]

  for (const [title, endpoint, code, pressed, text] of FAILURES) {
    test(`誤り: ${title}。誤りの窓に、文言。閉じると、押した口へ戻り、もう 1 度押せば、通る`, async (t) => {
      const opened = await open(t)
      const { page } = opened
      await eventually(() => lines(page), IDLE)

      await page.evaluate(([name, why]) => {
        const { client, server, mediaError } = globalThis.mogomogoFake
        if (name === null) client.state.failStart = mediaError('notAllowed')
        else server.refuse(name, why)
      }, [endpoint, code])

      await button(page, pressed).first().click()
      const dialog = page.getByRole('alertdialog')
      await dialog.waitFor()
      assert.equal((await dialog.locator('.mk-window-text').innerText()).trim(), text)

      await eventually(() => focused(page), `button ${GOT_IT}`, '窓が開いたとき')
      // マイクの失敗は Esc で、ほかは口で閉じる
      if (endpoint === null) await page.keyboard.press('Escape')
      else await dialog.getByRole('button', { name: GOT_IT }).click()
      await eventually(() => dialog.count(), 0)
      await eventually(() => focused(page), `button ${pressed}`)
      await page.evaluate((name) => { globalThis.mogomogoFake.server.accept(name) }, endpoint)
      await button(page, pressed).first().click()
      await button(page, pressed === T.start ? T.stop : T.foldEars).waitFor()
      assertQuiet(opened, [pressed === T.start ? NOT_STARTED : NOT_PRICKED])
    })
  }

  // 回数の制限（上の表）には、やり直す口は無い。混んでいる断りだけが持つ
  for (const [title, endpoint, pressed, heading, done] of [
    ['始められない', 'mogomogo/speak/start', T.start, T.failedToStart, T.stop],
    ['聞けない', 'mogomogo/listen/start', T.prickEars, T.failedToPrickEars, T.foldEars],
  ]) {
    test(`混んでいる: ${title}。誤りの窓に、文と「再試行」。押すと、同じ操作が通る`, async (t) => {
      const opened = await open(t)
      const { page } = opened
      await eventually(() => lines(page), IDLE)
      await refuse(page, endpoint, 'PLUGIN_BUSY')
      await button(page, pressed).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()

      assert.equal((await dialog.locator('.mk-window-text').innerText()).trim(), `${heading}\n${T.own.busy}`)
      assert.deepEqual(await dialog.getByRole('button').allInnerTexts(), [RETRY, CANCEL])

      await eventually(() => focused(page), `button ${RETRY}`)
      await page.evaluate((name) => { globalThis.mogomogoFake.server.accept(name) }, endpoint)
      await dialog.getByRole('button', { name: RETRY }).click()
      await button(page, done).waitFor()
      await eventually(() => dialog.count(), 0)
      assertQuiet(opened, [pressed === T.start ? NOT_STARTED : NOT_PRICKED])
    })
  }

  test('混んでいる: 「キャンセル」と Esc は、窓を閉じるだけ（送り直さない）', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)

    for (const close of [() => page.getByRole('dialog').getByRole('button', { name: CANCEL }).click(), () => page.keyboard.press('Escape')]) {
      await refuse(page, 'mogomogo/speak/start', 'PLUGIN_BUSY')
      await button(page, T.start).click()
      await page.getByRole('dialog').waitFor()
      const sent = (await requests(page)).filter((name) => name === 'mogomogo/speak/start').length
      await close()
      await eventually(() => page.getByRole('dialog').count(), 0)
      await eventually(() => focused(page), `button ${T.start}`)

      assert.equal((await requests(page)).filter((name) => name === 'mogomogo/speak/start').length, sent)
    }

    assert.equal(await button(page, T.stop).count(), 0)

    assertQuiet(opened, [NOT_STARTED, NOT_STARTED])
  })

  test('混んでいる: 一覧が読めなければ、決まった文の代わりに、混み合っている文と「再試行」。押すと、一覧が出る', async (t) => {
    const opened = await open(t, { fake: { refused: { 'mogomogo/users': 'PLUGIN_BUSY' } } })
    const { page } = opened
    const alert = page.locator(SURFACE).getByRole('alert')
    await alert.waitFor()

    assert.equal((await alert.innerText()).trim(), T.own.busy)
    assert.equal(await page.locator(SURFACE).getByText(T.own.busy, { exact: true }).count(), 1)

    await page.evaluate(() => { globalThis.mogomogoFake.server.accept('mogomogo/users') })
    const sent = (await requests(page)).length
    await button(page, RETRY).click()
    await row(page, 'ゆずはら').waitFor()

    assert.equal(await alert.count(), 0)
    assert.ok((await requests(page)).length > sent, '「再試行」で、もう 1 度、読みに行く')

    assertQuiet(opened)
  })

  test('誤り: 配信中に、入力の機器を替えられない。誤りの窓のあと、選ばれている印は、元の機器へ戻る', async (t) => {
    const { page } = await open(t)
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await button(page, `${T.inputDevice} ${T.defaultDevice}`).click()

    await page.evaluate(() => {
      const { session, mediaError } = globalThis.mogomogoFake
      session(null).switchInputDevice = async () => { throw mediaError('notReadable') }
    })

    await page.getByText('ヘッドセット', { exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.waitFor()
    assert.equal((await dialog.locator('.mk-window-text').innerText()).trim(), T._errors.micNotReadable)

    await dialog.getByRole('button', { name: GOT_IT }).click()
    await eventually(() => page.getByRole('radio', { name: T.defaultDevice }).isChecked(), true)
    assert.equal(await button(page, `${T.inputDevice} ${T.defaultDevice}`).count(), 1)
  })
})

for (const width of [390, 1280]) {
  describe(`どのページにも残る面（偽のホスト、幅 ${width}）`, () => {
    /** 配信中で、自分を 3 人が聞いていて、ゆずはらを聞いている所 */
    const LIVE_AND_LISTENING = [
      `- region "${T.mogomogo}":`,
      `  - link "${T.mogomogoing} ${LISTENERS(3)}":`,
      `  - button "${T.stop}"`,
      '  - separator',
      '  - link "yuzuhara":',
      `  - text: ゆずはら ${LISTENERS(1)}`,
      '  - group "ゆずはらの音量":',
      '    - slider "ゆずはらの音量": "1"',
      `  - button "${T.foldEars}"`,
    ]

    /** @param {import('node:test').TestContext} t 配信中で、ゆずはらを聞いている所まで、ページの口で進める */
    async function openLive(t) {
      const opened = await open(t, { width })
      const { page } = opened
      await eventually(() => lines(page), IDLE)
      await button(page, T.start).click()
      await button(page, T.stop).waitFor()
      await page.evaluate(() => globalThis.mogomogoFake.setListeners(3))
      await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).click()
      await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).waitFor()
      await eventually(() => playerTree(page), LIVE_AND_LISTENING)

      return opened
    }

    test('見せるものが無いあいだは、消えている（置く先の要素ごと、隠れる）。始めると、名前の付いた区画として出て、止めると、消える。人数は、外から届く', async (t) => {
      const opened = await open(t, { width })
      const { page } = opened
      await eventually(() => lines(page), IDLE)
      const hidden = () => page.evaluate(() => [globalThis.fakeHost.persistents(), document.querySelector('#persistent')?.hasAttribute('hidden')])

      assert.deepEqual(await hidden(), [[false], true])
      assert.deepEqual(await playerTree(page), [])

      await button(page, T.start).click()
      await eventually(() => playerTree(page), [`- region "${T.mogomogo}":`, `  - link "${T.mogomogoing} ${LISTENERS(0)}":`, `  - button "${T.stop}"`])
      assert.deepEqual(await hidden(), [[true], false])

      await page.evaluate(() => globalThis.mogomogoFake.setListeners(3))
      await eventually(async () => (await playerTree(page))[1], `  - link "${T.mogomogoing} ${LISTENERS(3)}":`)
      // 見える文字は、短い形（耳の絵と「3人」）。正式な文は、読み上げにだけ
      assert.deepEqual(
        await player(page)
          .locator('.mk-persistent-sub')
          .first()
          .evaluate((line) =>
            [...line.children].map((part) => [
              part.getAttribute('aria-hidden'),
              (part.textContent ?? '').trim(),
              part.querySelectorAll('.ti-ear').length,
              part.getBoundingClientRect().width > 2,
            ]),
          ),
        [
          ['true', '3人', 1, true],
          [null, LISTENERS(3), 0, false],
        ],
      )

      await button(page, T.stop).click()
      await eventually(() => hidden(), [[false], true])
      // ホストは、先に、置く先の要素ごと隠す。面の中身が消えるのは、面の描き直しのあと（待ってから見る）
      await eventually(() => playerTree(page), [])
      assertQuiet(opened)
    })

    test('配信中の自分の行（絵・題と人数のリンク・やめる口）、区切りの線、聞いている相手の行（絵のリンク・名前と人数・音量のつまみ・聞くのをやめる口）。口は、絵だけで、名前を、読み上げと吹き出しに持つ', async (t) => {
      const opened = await openLive(t)
      const { page } = opened

      const look = (/** @type {string} */ name) =>
        player(page)
          .getByRole('button', { name, exact: true })
          .evaluate((element) => ({
            text: (element.textContent ?? '').trim(),
            label: element.getAttribute('aria-label'),
            title: element.tooltipText?.() ?? null,
            pictures: [...element.querySelectorAll('i, img')].map((picture) =>
              picture instanceof HTMLImageElement ? new URL(picture.src).pathname : picture.className,
            ),
            size: [element.getBoundingClientRect().width, element.getBoundingClientRect().height],
          }))

      assert.deepEqual(await look(T.stop), { text: '', label: T.stop, title: T.stop, pictures: ['/twemoji/1f910.svg'], size: [32, 32] })
      assert.deepEqual(await look(T.foldEars), { text: '', label: T.foldEars, title: T.foldEars, pictures: ['/twemoji/1f436.svg'], size: [32, 32] })

      // 自分の行の絵は、リンクでない。題と人数の箱が、モゴモゴのページへのリンク。相手の行の絵は、その利用者のページへのリンク
      const links = await player(page)
        .getByRole('link')
        .evaluateAll((found) => found.map((link) => [new URL(/** @type {HTMLAnchorElement} */ (link).href).pathname, link.querySelectorAll('img').length]))

      assert.deepEqual(links, [['/@yuzuhara', 1], [PATH, 0]])
      assert.equal(await player(page).locator('img.fake-avatar').count(), 2)

      // 箱は、幅 324px（中身 300px。画面が狭ければ、置く先の要素の幅まで）。画面の中に、収まっている
      const box = await player(page)
        .locator('.mk-persistent')
        .evaluate((element) => {
          const rect = element.getBoundingClientRect()
          return { width: rect.width, inside: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight }
        })

      assert.deepEqual(box, { width: 324, inside: true })

      assertQuiet(opened)
    })

    test('音量のつまみ: いまの値（1）から始まり、キーボードで動かすたびに、すぐ効く（要求は、送らない。窓も、出ない）。値の読み上げは、%。聞き直すと、初めの値に戻る', async (t) => {
      const opened = await openLive(t)
      const { page } = opened
      const slider = player(page).getByRole('slider', { name: 'ゆずはらの音量' })

      assert.deepEqual(
        await slider.evaluate((element) => [
          /** @type {HTMLInputElement} */ (element).type,
          element.getAttribute('min'),
          element.getAttribute('max'),
          element.getAttribute('step'),
          /** @type {HTMLInputElement} */ (element).value,
          element.getAttribute('aria-valuetext'),
        ]),
        ['range', '0', '1', '0.01', '1', '100%'],
      )

      const sent = await requests(page)
      await slider.focus()
      for (let pressed = 0; pressed < 5; pressed += 1) await page.keyboard.press('ArrowLeft')
      await eventually(() => page.evaluate(() => globalThis.mogomogoFake.session('yuzu').volume), 0.95)

      assert.deepEqual([await slider.inputValue(), await slider.getAttribute('aria-valuetext')], ['0.95', '95%'])

      // マウスや指で、一気に動かしても、終わりの値が効く
      await slider.fill('0.3')
      await eventually(() => page.evaluate(() => globalThis.mogomogoFake.session('yuzu').volume), 0.3)
      assert.deepEqual([await slider.inputValue(), await slider.getAttribute('aria-valuetext')], ['0.3', '30%'])
      assert.equal(await focused(page), 'range ', 'つまみを動かしても、フォーカスは、つまみのまま')
      assert.deepEqual(await requests(page), sent, '音量は、要求を送らない')
      assert.equal(await page.locator('dialog[open]').count(), 0)

      // 聞くのをやめて、聞き直すと、音量は、初めの値
      await player(page).getByRole('button', { name: T.foldEars, exact: true }).click()
      await eventually(async () => (await playerTree(page)).length, 3)
      await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).click()
      await eventually(() => playerTree(page), LIVE_AND_LISTENING)
      assertQuiet(opened)
    })

    test('聞くのをやめて、すぐ聞き直す: 止め終わるのを待たずに、行の口が押せて、効く。やめた時に、すぐ、聞く口に替わって、押せる', async (t) => {
      const opened = await openLive(t)
      const { page } = opened
      await hold(page, 'mogomogo/listen/stop')
      await player(page).getByRole('button', { name: T.foldEars, exact: true }).click()
      const again = row(page, 'ゆずはら').getByRole('button', { name: T.prickEars })
      await again.waitFor()

      assert.equal(await again.getAttribute('aria-disabled'), null, '替わった口は、すぐ押せる')

      await again.click()
      await release(page)
      await eventually(() => playerTree(page), LIVE_AND_LISTENING)
      await hold(page, 'mogomogo/listen/stop')
      await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).waitFor()

      // ページの行でやめて、すぐ押し直しても、同じ（幅 390 では、行の口が、面の下に在るので、キーで押す）
      await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).press('Enter')
      await again.waitFor()
      assert.equal(await again.getAttribute('aria-disabled'), null, '替わった口は、すぐ押せる（行でやめたとき）')

      await again.press('Enter')
      await release(page)
      await eventually(() => playerTree(page), LIVE_AND_LISTENING)
      await new Promise((resolve) => { setTimeout(resolve, 300) })

      assert.deepEqual(await playerTree(page), LIVE_AND_LISTENING, '遅れて済んだ「やめる」が、聞き直した様子を、書き戻さない')

      await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).waitFor()
      assert.equal(await page.locator('dialog[open]').count(), 0)

      assertQuiet(opened)
    })

    test('面で、聞くのをやめたあと（済む前も、済んだ時も）、ページの行の「聞く」口は、いちども、押せなくならない（押したことが、捨てられない）', async (t) => {
      const opened = await openLive(t)
      const { page } = opened
      // 描画の 1 コマごとに、行の中の、押せない口（aria-disabled・disabled）を控える
      await page.evaluate(() => {
        /** @type {string[]} */
        const seen = []
        Object.assign(globalThis, { unpressable: seen })

        /** @param {Document | ShadowRoot} root @returns {Element[]} */
        const rows = (root) =>
          [...root.querySelectorAll('*')].flatMap((element) => [
            ...(element.matches('.mk-row') ? [element] : []),
            ...(element.shadowRoot === null ? [] : rows(element.shadowRoot)),
          ])

        /** @param {Element} element @returns {HTMLButtonElement[]} */
        const buttons = (element) =>
          [...element.querySelectorAll('*')].flatMap((inner) => [
            ...(inner instanceof HTMLButtonElement ? [inner] : []),
            ...(inner.shadowRoot === null ? [] : buttons(/** @type {never} */ (inner.shadowRoot))),
          ])

        const watch = () => {
          for (const found of rows(document).filter((candidate) => candidate.textContent?.includes('@yuzuhara'))) {
            for (const pressed of buttons(found)) {
              if (
                pressed.closest('.mk-away') === null &&
                pressed.getRootNode() instanceof ShadowRoot &&
                /** @type {ShadowRoot} */ (pressed.getRootNode()).host.closest('.mk-away') === null &&
                (pressed.disabled || pressed.getAttribute('aria-disabled') === 'true')
              ) seen.push(pressed.getAttribute('aria-label') ?? '')
            }
          }

          requestAnimationFrame(watch)
        }

        watch()
      })

      await hold(page, 'mogomogo/listen/stop')
      await player(page).getByRole('button', { name: T.foldEars, exact: true }).click()
      await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).waitFor()
      await release(page)
      await new Promise((resolve) => { setTimeout(resolve, 300) })

      assert.deepEqual(await page.evaluate(() => [...new Set(/** @type {{ unpressable: string[] }} */ (/** @type {unknown} */ (globalThis)).unpressable)]), [])

      assertQuiet(opened)
    })

    test('面の口で、聞くのをやめる・止める。待ちと、済んだ印の窓は、出ない（口で示す）。ページの口も、いっしょに替わる。済んだことは、読み上げへ知らせる', async (t) => {
      const opened = await openLive(t)
      const { page } = opened
      const live = page.locator('body > [aria-live="polite"]')
      await player(page).getByRole('button', { name: T.foldEars, exact: true }).click()
      await eventually(() => playerTree(page), [`- region "${T.mogomogo}":`, `  - link "${T.mogomogoing} ${LISTENERS(3)}":`, `  - button "${T.stop}"`])

      assert.equal(await page.locator('dialog[open]').count(), 0)

      await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).waitFor()
      await eventually(() => live.innerText(), T.announceFoldedEars.replace('{name}', 'ゆずはら'))

      await player(page).getByRole('button', { name: T.stop, exact: true }).click()
      await eventually(() => playerTree(page), [])
      assert.equal(await page.locator('dialog[open]').count(), 0)

      await button(page, T.start).waitFor()
      assertQuiet(opened)
    })

    test('ページを離れても、残る。ほかのページでも、面の口が効く。ページへ戻ると、ページも、いまの様子', async (t) => {
      const opened = await openLive(t)
      const { page } = opened
      await page.evaluate(() => globalThis.fakeHost.leavePage())
      assert.equal(await page.locator(SURFACE).count(), 0, 'ページの面は、外れた')
      assert.deepEqual(await playerTree(page), LIVE_AND_LISTENING)

      await page.evaluate(() => globalThis.mogomogoFake.setListeners(5))
      await eventually(async () => (await playerTree(page))[1], `  - link "${T.mogomogoing} ${LISTENERS(5)}":`)
      await player(page).getByRole('button', { name: T.foldEars, exact: true }).click()
      await eventually(async () => (await playerTree(page)).length, 3)

      // 題と人数のリンクは、ページを読み込み直さずに、ホストの口で、モゴモゴのページへ移る
      await player(page).getByRole('link').click()
      assert.deepEqual((await page.evaluate(() => globalThis.fakeHost.calls())).at(-1), ['navigate', PATH])

      await page.evaluate((path) => globalThis.fakeHost.openPage(path), PATH)
      await button(page, T.stop).waitFor()
      await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).waitFor()
      assertQuiet(opened)
    })

    test('キーボード: Tab は、ページのあとに、題と人数のリンク → やめる口 → 相手の絵のリンク → つまみ → 聞くのをやめる口。口は、Enter で効く', async (t) => {
      const opened = await openLive(t)
      const { page } = opened
      await player(page).getByRole('link', { name: new RegExp(T.mogomogoing) }).focus()
      /** @type {string[]} */
      const stops = [await focused(page)]

      for (let pressed = 0; pressed < 4; pressed += 1) {
        await page.keyboard.press('Tab')
        stops.push(await focused(page))
      }

      assert.deepEqual(stops, ['link ', `button ${T.stop}`, 'link yuzuhara', 'range ', `button ${T.foldEars}`])

      await page.keyboard.press('Enter')
      await eventually(async () => (await playerTree(page)).length, 3)
      await player(page).getByRole('button', { name: T.stop, exact: true }).focus()
      await page.keyboard.press('Enter')
      await eventually(() => playerTree(page), [])
      assertQuiet(opened)
    })
  })
}

describe('タイムラインの見出しのボタンの窓の中身（偽のホスト、幅 390）', () => {
  test('ページの「モゴモゴオプション」と同じ口だけ（ヒントと、モゴモゴ中の人は、出ない）。窓で始めると、面も「やめる」になる', async (t) => {
    const opened = await openPage(t, 'mogomogoPlugin', { width: 390, files: HOST_FILES, page: {}, permissions: ['notifications'] })
    const { page } = opened
    await page.evaluate(() => globalThis.fakeHost.openTimelineButton())
    await eventually(() => lines(page), [...SETTINGS, T.start])
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await player(page).getByRole('button', { name: T.stop, exact: true }).waitFor()
    await button(page, T.stop).click()
    await eventually(() => lines(page), [...SETTINGS, T.start])

    assert.deepEqual((await requests(page)).filter((name) => name === 'mogomogo/speak/start'), ['mogomogo/speak/start'])

    assertQuiet(opened)
  })
})

describe('利用者の小窓の面（偽のホスト、幅 390）', () => {
  test('答えの来ない要求の途中で小窓が閉じると、面は見えない所に残る。プラグインが切られると、外れる', async (t) => {
    const opened = await openPage(t, 'mogomogoPlugin', { width: 390, files: HOST_FILES, page: {}, permissions: ['notifications'] })
    const { page } = opened
    await eventually(() => page.evaluate(() => {
      globalThis.fakeHost.closePopup?.()
      const placed = globalThis.fakeHost.openPopup('popo')
      return placed
    }), 1)

    await page.evaluate(() => { globalThis.mogomogoFake.server.hold('mogomogo/listen/start') })
    await page.locator('#popup').getByRole('button', { name: T.prickEars }).click()
    await eventually(async () => (await requests(page)).includes('mogomogo/listen/start'), true)
    await page.evaluate(() => { globalThis.fakeHost.closePopup() })
    const kept = () => page.evaluate(() => document.querySelectorAll('[data-surface-kept]').length)

    assert.equal(await kept(), 1)

    await page.evaluate(() => { globalThis.fakeHost.turnOff() })
    await eventually(kept, 0)
    assertQuiet(opened)
  })
})

describe('本家が外して取っておく面で始めたモゴモゴの失敗（偽のホスト、幅 390）', () => {
  for (const [where, path] of /** @type {const} */ ([['ページ', PATH], ['タイムラインの小窓', null]])) {
    test(`${where}: 始める要求の答えの前に外れても、誤りの窓が、その場で出る`, async (t) => {
      const opened = await openPage(t, 'mogomogoPlugin', { width: 390, files: HOST_FILES, page: { path } })
      const { page } = opened
      if (path === null) await page.evaluate(() => globalThis.fakeHost.openTimelineButton())
      await button(page, T.start).waitFor()
      await refuse(page, 'mogomogo/speak/start', 'MOGOMOGO_DISABLED')
      await hold(page, 'mogomogo/config')
      await button(page, T.start).click()

      // 始める前の、設定の読みを、止めてある（始める要求は、まだ出ていない）
      await eventually(async () => (await requests(page)).includes('mogomogo/config'), true)
      await page.evaluate(() => { globalThis.fakeHost.takeOutMain() })
      await release(page)

      const dialog = page.locator('dialog[open]')
      await dialog.waitFor({ timeout: 3_000 })
      assert.match(await dialog.innerText(), new RegExp(T.failedToStart))

      await dialog.getByRole('button', { name: GOT_IT }).click()
      await eventually(() => page.locator('[data-surface-kept], [data-surface-away]').count(), 0)
      assertQuiet(opened, [NOT_STARTED])
    })
  }
})

describe('始めている間に戻った面（偽のホスト、幅 390）', () => {
  for (const [where, path] of /** @type {const} */ ([['ページ', PATH], ['タイムラインの小窓', null]])) {
    test(`${where}: 始める要求の答えの前に離れて戻ると、済むまで「モゴモゴする」は押せず、失敗が出る`, async (t) => {
      const settings = { width: 390, files: HOST_FILES, page: { path }, permissions: ['notifications'] }
      const opened = await openPage(t, 'mogomogoPlugin', settings)
      const { page } = opened
      if (path === null) await page.evaluate(() => globalThis.fakeHost.openTimelineButton())
      const start = button(page, T.start)
      await start.waitFor()
      await page.evaluate(() => { globalThis.kept = document.querySelector('main') })
      await refuse(page, 'mogomogo/speak/start', null)
      await hold(page, 'mogomogo/speak/start')
      await start.click()
      await eventually(async () => (await requests(page)).includes('mogomogo/speak/start'), true)
      await page.evaluate(() => { globalThis.fakeHost.takeOutMain() })
      await page.evaluate(() => { document.body.append(globalThis.kept) })

      await eventually(() => start.getAttribute('aria-disabled'), 'true')
      await start.evaluate((element) => { element.click() })
      await release(page)
      const dialog = page.locator('dialog[open]')
      await dialog.waitFor({ timeout: 3_000 })

      assert.match(await dialog.innerText(), new RegExp(T.failedToStart))

      await dialog.getByRole('button', { name: GOT_IT }).click()
      await eventually(() => start.getAttribute('aria-disabled'), null)
      assert.equal((await requests(page)).filter((name) => name === 'mogomogo/speak/start').length, 1, '戻ってから押した分は、始めていない')

      assertQuiet(opened, [NOT_STARTED])
    })
  }
})

describe('ウィジェットで聞き始めた失敗（偽のホスト、幅 390）', () => {
  for (const [how, removed] of /** @type {const} */ ([
    ['ページを移って面が取っておかれても', () => { globalThis.fakeHost.takeOutMain() }],
    ['ウィジェットを外しても（列を消しても）', () => {
      globalThis.fakeHost.leavePage()
      globalThis.fakeHost.takeOutMain()
    }],
  ])) {
    test(`答えの前に${how}、誤りの窓が、その場で出る`, async (t) => {
      const opened = await openPage(t, 'mogomogoPlugin', { width: 390, files: HOST_FILES })
      const { page } = opened
      await page.evaluate(() => globalThis.fakeHost.openWidget())
      await refuse(page, 'mogomogo/listen/start', 'MOGOMOGO_DISABLED')
      await hold(page, 'mogomogo/listen/start')
      await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
      await eventually(async () => (await requests(page)).includes('mogomogo/listen/start'), true)
      await page.evaluate(removed)
      await release(page)

      const dialog = page.locator('dialog[open]')
      await dialog.waitFor({ timeout: 3_000 })
      assert.match(await dialog.innerText(), new RegExp(T.failedToPrickEars))

      await dialog.getByRole('button', { name: GOT_IT }).click()
      await eventually(() => page.locator('[data-surface-kept], [data-surface-away]').count(), 0)
      assertQuiet(opened, [NOT_PRICKED])
    })
  }
})

describe('どのページにも残る面の、ほかの場面（偽のホスト、幅 390）', () => {
  test('ログインしていなければ、面を足さない', async (t) => {
    const opened = await openPage(t, 'mogomogoPlugin', { width: 390, files: HOST_FILES, page: { user: null, path: PATH }, permissions: ['notifications'] })
    assert.deepEqual(
      await opened.page.evaluate(
        (selector) => [globalThis.fakeHost.calls(), globalThis.fakeHost.persistents(), document.querySelectorAll(selector).length],
        PERSISTENT,
      ),
      [
        [
          ['page', PATH],
          ['navigation', PATH],
          ['widget', 'broadcasters'],
        ],
        [],
        0,
      ],
    )

    assertQuiet(opened)
  })

  test('繋いでいる途中の相手は、人数の代わりに「接続中」。そのあいだ、面の「聞くのをやめる」口は、薄くなって、押せない（音量のつまみは、動かせる）。繋がると、人数が出て、押せる', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    await hold(page, 'mogomogo/listen/start')
    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    await eventually(async () => (await playerTree(page))[2], `  - text: ぽぽ ${T.connecting}`)
    const fold = player(page).getByRole('button', { name: T.foldEars })

    const look = () =>
      fold.evaluate((button) => [
        button.getAttribute('aria-disabled'),
        /** @type {HTMLButtonElement} */ (button).disabled,
        getComputedStyle(button).opacity,
        getComputedStyle(button).cursor,
      ])

    assert.deepEqual(await look(), ['true', false, '0.5', 'wait'], '繋いでいる途中の、面の口')
    assert.deepEqual((await playerTree(page)).slice(3), ['  - group "ぽぽの音量":', '    - slider "ぽぽの音量": "1"', `  - button "${T.foldEars}" [disabled]`])

    await fold.click({ force: true })
    assert.equal(await player(page).getByRole('slider').isDisabled(), false, '音量のつまみは、繋いでいる途中も、動かせる')

    await release(page)
    await eventually(async () => (await playerTree(page))[2], `  - text: ぽぽ ${LISTENERS(1)}`)
    assert.deepEqual(await look(), [null, false, '1', 'pointer'], '繋がったあとの、面の口')

    assert.deepEqual(
      await requests(page),
      ['mogomogo/users', 'mogomogo/config', 'mogomogo/listen/start'],
      '繋いでいる途中に押した分は、捨てられる（やめる要求は、出ない）',
    )

    await fold.click()
    await eventually(() => playerTree(page), [])
    assertQuiet(opened)
  })

  test('続いている配信と、聞いているものを、サーバーが終わらせたら（管理の設定で切られた）、面は、消える。ページは、止まっている形に戻る（ほかの画面では、ページを出したままでよい）', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await row(page, 'ゆずはら').getByRole('button', { name: T.prickEars }).click()
    await row(page, 'ゆずはら').getByRole('button', { name: T.foldEars }).waitFor()
    await eventually(() => page.evaluate(() => globalThis.fakeHost.persistents()), [true])

    // 続いている聞き耳を終わらせる（繋いでいる途中の終わりは、app.misskey.test.js）
    await connected(page)
    await page.evaluate(() => { globalThis.mogomogoFake.endByServer() })

    await eventually(
      () => page.evaluate(() => [globalThis.fakeHost.persistents(), document.querySelector('#persistent')?.hasAttribute('hidden')]),
      [[false], true],
    )

    await eventually(() => playerTree(page), [])
    await button(page, T.start).waitFor()
    await row(page, 'ゆずはら').waitFor({ state: 'detached' })
    assertQuiet(opened)
  })

  test('つながりが乱れているあいだは、面の行の下の行が、人数の代わりに、わけになる（配信中は「咳払い中…」、聞き耳は「耳の角度を変更しています…」、届かないのは、どちらも同じ文）。口は、押せるまま。戻ると、人数', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    await eventually(async () => (await playerTree(page)).some((line) => line.includes('slider')), true)

    // 乱れは、繋がった聞き耳にだけ起こせる
    await connected(page)
    const calm = await playerTree(page)
    const notices = () => player(page).getByRole('status').allInnerTexts().then((texts) => texts.map((text) => text.trim()))
    const enabled = () => Promise.all([T.stop, T.foldEars].map((name) => player(page).getByRole('button', { name, exact: true }).isEnabled()))

    await page.evaluate(() => {
      globalThis.mogomogoFake.session(null).emit('reconnecting')
      globalThis.mogomogoFake.session('popo').emit('reconnecting')
    })

    await eventually(notices, [T.reconnectingMutteringConnection, T.reconnectingConnection])
    assert.deepEqual(await enabled(), [true, true])

    await page.evaluate(() => {
      globalThis.mogomogoFake.session(null).emit('reconnected')
      globalThis.mogomogoFake.session(null).emit('backendReachable', false)
      globalThis.mogomogoFake.session('popo').emit('reconnected')
      globalThis.mogomogoFake.session('popo').emit('backendReachable', false)
    })

    await eventually(notices, [T.reconnecting, T.reconnecting])
    assert.deepEqual(
      await player(page)
        .locator('[role="status"] i')
        .evaluateAll((icons) => icons.map((found) => found.classList[1])),
      ['ti-wifi-off', 'ti-wifi-off'],
    )

    await page.evaluate(() => {
      globalThis.mogomogoFake.session(null).emit('backendReachable', true)
      globalThis.mogomogoFake.session('popo').emit('backendReachable', true)
    })

    await eventually(() => playerTree(page), calm)
    assert.deepEqual(await notices(), [])

    assertQuiet(opened)
  })

  test('自分で止めたのではないのに配信が終わったら、わけはトースト、読み上げは「モゴモゴをやめました」', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    const live = page.locator('body > [aria-live="polite"]')
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    await eventually(() => live.innerText(), T.announceStarted)
    await page.evaluate(() => globalThis.mogomogoFake.session(null).end('replaced'))
    await eventually(() => page.locator('.mk-toast').allInnerTexts(), [T.endedReplaced])
    await eventually(() => live.innerText(), T.announceStopped)
    assertQuiet(opened)
  })

  test('http: の絵（HTTPS でないサーバー）でも、行の形のまま、本体のアバターを借りる。利用者の id や絵の URL は、文字に出さない', async (t) => {
    const plain = (user) => ({ ...user, avatarUrl: `http://localhost:3000/${user.id}.png` })
    const opened = await open(t, { user: plain(ME), fake: { hosts: HOSTS.map(plain) } })
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('nyanko', true))
    await eventually(() => page.locator('msie-surface .fake-avatar').count(), 4, '自分と、一覧の 3 人の絵は、本体の部品が描く')

    assert.equal(await page.locator('img.mk-avatar').count(), 0, 'プラグインが、絵の URL を、そのまま絵にはしない')
    // 絵そのものは、どこにも無い（本体の部品の要求が失敗する）ので、ページの誤りだけを見る
    assert.deepEqual(opened.pageErrors, [])
  })

  test('聞いている相手が止めたら、その行は消える。だれも聞いていなければ、面も消える。終えたことは、トーストと読み上げで知らせる', async (t) => {
    const opened = await open(t)
    const { page } = opened
    await eventually(() => lines(page), IDLE)
    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    await eventually(async () => (await playerTree(page)).length, 6)
    await page.evaluate(() => globalThis.mogomogoFake.setBroadcasting('popo', false))
    await eventually(() => playerTree(page), [])
    const ended = T.endedBy.replace('{name}', 'ぽぽ')
    await eventually(() => page.locator('.mk-toast').allInnerTexts(), [ended])
    await eventually(() => page.locator('body > [aria-live="polite"]').allInnerTexts().then((texts) => texts.includes(ended)), true)

    assert.deepEqual(await page.evaluate(() => globalThis.fakeHost.persistents()), [false])

    assertQuiet(opened)
  })
})

describe('行に並ぶ、入力の無い操作の口（偽のホスト。モデレーターは、行に口が 2 つ）', () => {
  /** @param {Page} page @returns {Promise<{ x: number, y: number, width: number, height: number }[]>} その人の行の口の箱（出ている順） */
  const boxes = async (page) => {
    const found = []
    for (const name of [T.prickEarsShort, T.stopAsModerator]) found.push(await row(page, 'ゆずはら').getByRole('button', { name: new RegExp(name) }).boundingBox())
    return /** @type {{ x: number, y: number, width: number, height: number }[]} */ (found)
  }

  /** @param {{ x: number, y: number, width: number, height: number }[]} pair 2 つの口 */
  const assertStacked = ([one, other]) => {
    assert.equal(Math.round(other.y - (one.y + one.height)), 8, '縦の間')
    assert.equal(Math.round(one.width), Math.round(other.width), '幅が同じ')
    assert.equal(Math.round(one.x), Math.round(other.x), '左がそろう')
  }

  /** @param {{ x: number, y: number, width: number, height: number }[]} pair 2 つの口 */
  const assertInline = ([one, other]) => {
    assert.equal(Math.round(other.x - (one.x + one.width)), 8, '横の間')
    assert.equal(Math.round(one.y + one.height / 2), Math.round(other.y + other.height / 2), '高さの中心がそろう')
  }

  test('狭い箱では、縦に、同じ幅で、8px あけて並ぶ', async (t) => {
    const { page } = await open(t, { width: 390, moderator: true })
    assertStacked(await boxes(page))
  })

  test('広い箱では、横 1 列に、8px あけて並ぶ', async (t) => {
    const { page } = await open(t, { width: 1280, moderator: true })
    assertInline(await boxes(page))
  })

  test('画面が広くても、行が置かれる箱が狭ければ、縦に並ぶ。箱を広げると、横に並ぶ（画面の幅では、決まらない）', async (t) => {
    const { page } = await open(t, { width: 1280, moderator: true })
    await page.locator('main').evaluate((main) => { main.style.inlineSize = '360px' })
    await eventually(async () => (await boxes(page)).map((box) => Math.round(box.x)).every((x, _, all) => x === all[0]), true)
    assertStacked(await boxes(page))
    await page.locator('main').evaluate((main) => { main.style.inlineSize = '720px' })
    await eventually(async () => new Set((await boxes(page)).map((box) => Math.round(box.x))).size, 2)
    assertInline(await boxes(page))
  })
})

describe('変えられないあいだに、選んだ口（偽のホスト）', () => {
  test('配信中に、入力の機器を替えている途中に、送信するチャンネルを矢印で選んでも、印もフォーカスも、いまの値に残る（次の Tab は、組の外へ出る）', async (t) => {
    const opened = await open(t, { width: 1280, fake: { saved: { inputDevice: { id: 'mic-usb', label: '' } } } })
    const { page } = opened
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()

    // 機器の切り替えは、このテストのあいだは終わらない（遅さに頼ると、混んだ機械で、切り替えが先に終わる）
    await page.evaluate(() => { globalThis.mogomogoFake.session(null).switchInputDevice = () => new Promise(() => {}) })
    const group = page.getByRole('radiogroup', { name: T.channelMode })
    const radio = (/** @type {string} */ name) => page.getByRole('radio', { name })

    // 鍵の掛かる所までは、押すたびに、フォーカスの移った先を待つ（描く前に次のキーを押すと、機器が選ばれず、鍵が掛からない。混んだ機械で落ちた）
    const press = async (/** @type {string} */ key, /** @type {string} */ expected) => {
      await page.keyboard.press(key)
      await eventually(() => focused(page), expected, `${key} のあと`)
    }

    await page.getByRole('button', { name: new RegExp(`^${T.inputDevice}`) }).focus()
    await press('Enter', `button ${T.inputDevice} ${DEVICES[1].label}`)
    await press('Tab', `radio ${DEVICES[1].label} ✓`)
    await press('ArrowDown', 'radio ヘッドセット ✓')
    await press('Tab', `radio ${T.channelModeStereo} ✓`)

    // 切り替えているあいだの姿が、描かれるのを待つ（キーの後の描き直しは、すぐとは限らない）
    await eventually(() => group.getAttribute('aria-disabled'), 'true', '替えている途中')
    await page.keyboard.press('ArrowLeft')
    const state = (/** @type {string} */ name) => radio(name).evaluate((input) => [input.matches(':focus'), /** @type {HTMLInputElement} */ (input).checked])

    assert.deepEqual([await state(T.channelModeStereo), await state(T.channelModeMono)], [[true, true], [false, false]])

    await page.keyboard.press('Tab')
    assert.equal(await button(page, T.stop).evaluate((found) => found.matches(':focus')), true)

    assertQuiet(opened)
  })
})

describe('モゴモゴの入力の機器の折りたたみ（偽のホスト、幅 390）', () => {
  const FOLDER = `${T.inputDevice} ${T.defaultDevice}`

  /** @param {Page} page */
  const folder = (page) => page.locator(SURFACE).getByRole('button', { name: new RegExp(`^${T.inputDevice}`) })
  /** @param {Page} page */
  const radios = (page) => page.getByRole('radiogroup', { name: T.inputDevice }).getByRole('radio')

  /** @param {Page} page @returns {Promise<string>} フォーカスのある要素の、役と文字 */
  const focusedText = (page) => page.evaluate(() => {
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    return active instanceof HTMLButtonElement ? `button ${(active.textContent ?? '').replace(/\s+/g, ' ').trim()}` : active?.localName ?? ''
  })

  test('機器が 1 つで、名前が短くても、折りたたみになる。開いた時の操作の口は、描かない。見出しの下は、選んでいる機器の全文', async (t) => {
    const { page, pageErrors } = await open(t, { fake: { devices: [{ deviceId: 'mic', label: 'マイク' }] } })

    await folder(page).waitFor()
    assert.equal(await folder(page).getAttribute('aria-expanded'), 'false')
    assert.equal(await radios(page).count(), 0)
    assert.equal(await page.getByRole('button', { name: T.inputDevice, exact: true }).count(), 0)
    assert.equal(await page.locator('.mk-folder-caption').evaluate((caption) => caption.tooltipText()), T.defaultDevice)
    assert.deepEqual(pageErrors, [])
  })

  test('許可の前に開くと、許可を求めて、機器が並ぶ（待ちの窓も、済んだ印も、出ない）。キーボードだけで開いて、全文の機器を選べる', async (t) => {
    const { page, pageErrors } = await open(t, { fake: { permitted: false } })

    await folder(page).waitFor()
    assert.equal(await radios(page).count(), 0)

    await folder(page).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('radio', { name: DEVICES[1].label, exact: true }).waitFor()
    assert.equal(await radios(page).count(), DEVICES.length + 1)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await focusedText(page), `button ${FOLDER}`)

    // 既定の次の次が、長い名前の機器。選ぶたびに、実行が済むのを待つ
    await page.keyboard.press('Tab')

    for (const device of [DEVICES[0].label, DEVICES[1].label]) {
      await page.keyboard.press('ArrowDown')
      await folder(page).filter({ hasText: device }).waitFor()
      // どの選択肢の並びも、実行中でなくなるまで
      await page.locator('[role=radiogroup][aria-disabled="true"]').first().waitFor({ state: 'detached' })
    }

    assert.equal(await page.getByRole('radio', { name: DEVICES[1].label, exact: true }).isChecked(), true)

    // 長い名前でも、丸は縮まない（どの選択肢も、同じ大きさの丸）
    await page.setViewportSize({ width: 320, height: 700 })
    const marks = await page
      .locator('.mk-radio-mark')
      .evaluateAll((elements) => elements.map((element) => `${element.getBoundingClientRect().width}x${element.getBoundingClientRect().height}`))

    assert.deepEqual([...new Set(marks)], [marks[0]])
    assert.deepEqual(pageErrors, [])
  })

  test('開くたびに、求め直す。断られると、同じ誤りの窓が出て、閉じると、フォーカスは見出しに残る。折りたたみは開いたまま', async (t) => {
    const { page, pageErrors } = await open(t, { fake: { permitted: false } })
    const alert = page.getByRole('alertdialog', { name: T._errors.micNotAllowed })

    await folder(page).waitFor()
    await page.evaluate(() => {
      const { client, mediaError } = globalThis.mogomogoFake
      Object.assign(globalThis, { askAgain: client.listAudioInputDevices })
      client.listAudioInputDevices = async () => { throw mediaError('notAllowed') }
    })

    await folder(page).focus()
    await page.keyboard.press('Enter')
    await alert.getByText(T._errors.micNotAllowed, { exact: true }).waitFor()
    await page.keyboard.press('Enter')
    await alert.waitFor({ state: 'hidden' })

    assert.equal(await focusedText(page), `button ${FOLDER}`)
    assert.equal(await folder(page).getAttribute('aria-expanded'), 'true')

    // 閉じて、開き直すと、もう 1 度求める（今度は通る）
    await page.evaluate(() => { globalThis.mogomogoFake.client.listAudioInputDevices = globalThis.askAgain })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.getByRole('radio', { name: DEVICES[1].label, exact: true }).waitFor()

    assert.deepEqual(pageErrors, [])
  })
})
