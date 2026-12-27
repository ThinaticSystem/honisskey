/**
 * ホストの、プラグインの管理の画面（フォークの「コントロールパネル → プラグイン」。経路 /admin/plugins）を、本物のホストで動かす。実際のヘッドレス Chromium。
 * 載せるのは、お気に入りと、モゴモゴ（入口は test-browser/page/pluginsHosted.js。モゴモゴのインフラ層は、偽物）。設計は PLUGIN-MANAGEMENT.md、記録は、木の直下の MOGOMOGO.md「プラグインの管理の回」。
 * **このテストは、比べる相手（misskey-ref）の meta に、書く**: 管理者として、画面のスイッチを切って保存し（admin/update-meta の clientOptions.interactiveUi.disabled）、読み込み直して、プラグインが起きないことを見て、戻す。
 * 書くのは、その鍵だけ。落ちても、終わりに、どれも切っていない形（disabled: []）へ戻して、だれでも読める meta で確かめる。
 * meta を切っているあいだ、同じサーバーを見る、ほかの本物のホストのテスト（app/favorite/real.*・app/mogomogo/real.plugin.test.js・honisskey.test.js）は、プラグインが起きずに落ちる。**同時に流さない**。
 * 流すのは、環境変数 MISSKEY_REF=1・MISSKEY_CLIENT_FILES（フォークの出力）・MISSKEY_REF_META_WRITE=1 の 3 つが揃ったときだけ（無ければ skip で、どこへも通信しない）。
 * 流し方: `MISSKEY_REF=1 MISSKEY_REF_META_WRITE=1 MISSKEY_CLIENT_FILES=<フォークの出力> NODE_EXTRA_CA_CERTS=<内部 CA の証明書> node --test app/mogomogo/real.management.test.js`。
 * MISSKEY_REF_SHOTS=<ディレクトリ> を付けると、画面の画像（幅 1280 と 390。行を開いた所と、本家の「全般」）を、そこへ書く
 */
import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openUrl } from '../../test-browser/harness.js'
import { FORK_FILES } from '../favorite/compare.counterpart.fixture.js'
import { clientFiles, deliverFrom } from '../favorite/delivery.fixture.js'
import { callAs } from '../favorite/official.fixture.js'
import { ORIGIN, REAL, hide, tokenOf, trustingVerifiedKey } from '../favorite/real.fixture.js'
import { favoritePlugin } from '../favorite/plugin.js'
import { withoutSetupWizard } from './page.fixture.js'
import { mogomogoPlugin, mogomogoUsable } from './plugin.js'

/** @typedef {import('playwright-core').Page} Page */

const PATH = '/admin/plugins'
const PLUGIN_ENTRY = 'test-browser/page/pluginsHosted.js'
const SHOTS = process.env.MISSKEY_REF_SHOTS ?? null
/** 本家の言葉 */
const PLUGINS = 'プラグイン'
const ENABLE = '有効にする'
const DESCRIPTION = '説明'
const SAVE = '保存'
const RELOAD_NOTICE = '設定はページリロード後に反映されます。'
const RELOAD_SUGGESTION = '設定の反映にはリロードが必要です。'
const NOTHING = 'ありません'
const NOT_FOUND = '指定されたURLに該当するページはありませんでした。'
/** ホストが、切られたプラグインの経路に置く、知らせのページの文（{name} は、プラグインの記述の表示名） */
const NOT_ENABLED = (/** @type {string} */ name) => `このサーバーでは${name}が有効になっていません`
/** 偽のインフラ層の選択肢を置く、保存場所の鍵（入口 test-browser/page/pluginsHosted.js が読む） */
const FAKE_KEY = 'interactive-ui:mogomogo-fake'
/** サーバーが、設定で指している、よその絵（誤りの画面の絵）。テストの土台が止める */
const BLOCKED = /^https:\/\/xn--931a\.moe\/assets\/(error|info|not-found)\.jpg$/
/** 行（本家の MkFolder の、見出しの口） */
const ROW = '[data-testid="folder-header"]'
const SKIP = REAL === null ? 'MISSKEY_REF=1 のときだけ流す（本物へ通信する）'
  : FORK_FILES === null ? 'MISSKEY_CLIENT_FILES に、フォークの組み立ての出力を渡したときだけ流す'
    : process.env.MISSKEY_REF_META_WRITE !== '1' ? 'MISSKEY_REF_META_WRITE=1 のときだけ流す（比べる相手の meta に、書く）' : false

/** @returns {Promise<unknown>} だれでも読める meta の clientOptions */
const clientOptions = async () => (/** @type {{ clientOptions?: unknown }} */ (await callAs('alice')('meta', { detail: true }))).clientOptions
/** @param {readonly string[]} disabled 比べる相手の meta の、切ったプラグインの名前を、この並びにする（管理者として、じかに書く。ほかの鍵には、触らない） */
const writeDisabled = (disabled) => callAs('admin')('admin/update-meta', { clientOptions: { interactiveUi: { disabled } } })

/**
 * フォークのクライアントを、その利用者でログイン済みにして、開く。
 * @param {import('node:test').TestContext} t
 * @param {number} width
 * @param {string} path
 * @param {{ user?: 'alice' | 'admin', plugin?: boolean, claimed?: Record<string, unknown>, fake?: Record<string, unknown> }} [options]
 *   plugin が偽なら、プラグインを置かない。fake は、モゴモゴの、偽のインフラ層の選択肢（configured が偽なら、いま、有効にできないと答える）。claimed は、この端末の、ログインしている利用者の情報に、重ねる項目（サーバーには、書かない。モデレーターの利用者が、サーバーに居ないので、端末の側だけ、そう見せる）
 */
async function openClient(t, width, path, { user = 'admin', plugin = true, claimed = {}, fake = {} } = {}) {
  if (FORK_FILES === null) throw new Error('MISSKEY_CLIENT_FILES が要ります')
  const me = await callAs(user)('i', {})
  const opened = await openUrl(t, `${ORIGIN}/robots.txt`, { width, hosts: [new URL(ORIGIN).hostname], args: [await trustingVerifiedKey()] })
  const { page } = opened
  await page.evaluate(([account, key, options]) => {
    localStorage.setItem('account', account)
    localStorage.setItem('lang', 'ja-JP')
    localStorage.setItem('neverShowDonationInfo', 'true')
    localStorage.setItem(key, options)
  }, [JSON.stringify({ ...(typeof me === 'object' && me !== null ? me : {}), ...claimed, token: tokenOf(user) }), FAKE_KEY, JSON.stringify(fake)])
  await deliverFrom(page, await clientFiles(FORK_FILES), plugin ? PLUGIN_ENTRY : null, ['/', '/admin', PATH, '/admin/settings', '/mogomogo'])
  await withoutSetupWizard(page)
  /** @type {{ name: string, body: unknown }[]} サーバーへ届いた、管理の API（名前と、本文。トークンは、除く） */
  const adminCalls = []
  page.on('request', (request) => {
    const target = new URL(request.url())
    if (target.origin !== ORIGIN || !target.pathname.startsWith('/api/admin/')) return
    const { i: _token, ...body } = /** @type {Record<string, unknown>} */ (JSON.parse(request.postData() ?? '{}'))
    adminCalls.push({ name: target.pathname.slice('/api/'.length), body })
  })
  await page.goto(`${ORIGIN}${path}`)
  const assertQuiet = () => assert.deepEqual({ page: opened.pageErrors.map(hide), blocked: opened.blockedRequests.filter((url) => !BLOCKED.test(url)) }, { page: [], blocked: [] })
  return { ...opened, adminCalls, assertQuiet }
}

/** @param {Page} page @param {string} title 表示名 その行（見出しの口） */
const rowOf = (page, title) => page.locator(ROW).filter({ hasText: title })
/** @param {Page} page @param {string} title その行の折りたたみ（本家の MkFolder の根） */
const folderOf = (page, title) => page.locator('[role="group"]').filter({ has: rowOf(page, title) })
/**
 * @param {Page} page
 * @returns {Promise<{ icon: string, text: string[], state: string }[]>} 行ごとの、絵（書体のクラス）・文字（「名前 v版」と、説明）・右の印（有効なら play、無効なら pause）
 */
const rows = (page) => page.locator(ROW).evaluateAll((headers) => headers.map((header) => ({
  icon: [...(header.querySelector('i')?.classList ?? [])].filter((name) => name === 'ti' || name.startsWith('ti-')).join(' '),
  text: (header instanceof HTMLElement ? header.innerText : '').replace(/[\uE000-\uF8FF]/gu, '').split('\n').map((line) => line.trim()).filter((line) => line !== ''),
  state: header.querySelector('i.ti-player-play') !== null ? 'play' : header.querySelector('i.ti-player-pause') !== null ? 'pause' : 'none',
})))
/**
 * @param {import('playwright-core').Locator} folder 行の折りたたみ
 * @returns {Promise<{ on: boolean, disabled: boolean }>} スイッチが、入か（本家の MkSwitch は、つまみを、右へ寄せる。入力の要素の checked は、使っていない）と、押せないか
 */
const switchOf = async (folder) => ({
  on: await folder.locator('[data-testid="switch-toggle"]').evaluate((toggle) => {
    const [outer, knob] = [toggle.getBoundingClientRect(), toggle.firstElementChild?.getBoundingClientRect()]
    return knob !== undefined && knob.x + knob.width / 2 > outer.x + outer.width / 2
  }),
  disabled: await folder.locator('input[type="checkbox"]').isDisabled(),
})
/** @param {Page} page @returns {Promise<string[]>} 「いま、有効にできるか」を訊かれたプラグインの名前（入口が控える。この文書を開いてからの分） */
const usableAsked = (page) => page.evaluate(() => [...(Reflect.get(globalThis, 'interactiveUiUsableAsked') ?? [])])
/**
 * @param {Page} page @param {import('playwright-core').Locator} folder 行の折りたたみ @param {string} reason わけの文
 * @returns {Promise<number>} スイッチに、マウスを乗せたときに出る、その文の吹き出しの数（本家の v-tooltip。乗せて、出るのを待つ時間だけ待ってから、数える。数えたら、マウスを外す）
 */
async function tooltipOver(page, folder, reason) {
  await folder.locator('[data-testid="switch-toggle"]').hover({ force: true })
  await page.waitForTimeout(700)
  const count = await page.locator('._acrylic._shadow').filter({ hasText: reason }).count()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(500)
  return count
}
/** @param {Page} page @returns {Promise<boolean>} モゴモゴが、起こされたか（入口が、偽のインフラ層を、作ったか） */
const mogomogoLaunched = (page) => page.evaluate(() => typeof Reflect.get(globalThis, 'interactiveUiMogomogoFake') !== 'undefined')
/** @param {Page} page @param {string} name MISSKEY_REF_SHOTS が在るときだけ、画像を書く @param {boolean} [keepMouse] 真なら、マウスを、動かさない（乗せたときの吹き出しを、撮る） */
async function shot(page, name, keepMouse = false) {
  if (SHOTS === null) return
  mkdirSync(SHOTS, { recursive: true })
  if (!keepMouse) await page.mouse.move(0, 0)
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })
}

const FAVORITE = favoritePlugin('ja')
const MOGOMOGO = mogomogoPlugin('ja')
/** モゴモゴを、有効にできないわけの文（元の文言の写し。プラグインが、ホストへ渡す） */
const MOGOMOGO_REASON = (() => {
  const answer = mogomogoUsable('ja', false)
  if (answer.usable) throw new Error('設定されていなければ、有効にできないはず')
  return answer.reason
})()
/** どちらも有効のときの、行の中身 */
const BOTH = [
  { icon: FAVORITE.icon, text: [`${FAVORITE.title} v${FAVORITE.version}`, FAVORITE.description], state: 'play' },
  { icon: MOGOMOGO.icon, text: [`${MOGOMOGO.title} v${MOGOMOGO.version}`, MOGOMOGO.description], state: 'play' },
]

describe('ホストの、プラグインの管理の画面（本物のホスト。比べる相手の meta の clientOptions.interactiveUi に、書いて、戻す）', { skip: SKIP }, () => {
  // 落ちても、終わりに、どれも切っていない形へ戻して、確かめる
  after(async () => {
    await writeDisabled([])
    assert.deepEqual(await clientOptions(), { interactiveUi: { disabled: [] } }, '終わりに、比べる相手の meta は、どれも切っていない形')
  })

  test('初めに、比べる相手の meta は、どれも切っていない形（ほかのテストと、同じ前提）', async () => {
    assert.deepEqual(await clientOptions(), { interactiveUi: { disabled: [] } })
  })

  for (const width of [1280, 390]) {
    test(`管理者（幅 ${width}）: コントロールパネルに「プラグイン」の項目。開くと、載っているプラグインの行（絵・名前と版・説明・有効の印）と、読み込み直しの知らせ。行を開くと「有効にする」のスイッチ（入）`, async (t) => {
      const { page, adminCalls, assertQuiet } = await openClient(t, width, width < 500 ? '/admin' : PATH)
      const item = page.locator(`a[href="${PATH}"]`).filter({ hasText: PLUGINS })
      await item.first().waitFor()
      assert.equal(await item.first().locator('i.ti-plug').count(), 1, '項目の絵は、本家の「プラグイン」の絵')
      // 幅 390 では、コントロールパネルの目次から、項目を押して開く
      if (width < 500) await item.first().click()
      await page.locator(ROW).first().waitFor()
      assert.deepEqual(await rows(page), BOTH)
      assert.equal(await page.getByText(RELOAD_NOTICE, { exact: true }).count(), 1)
      await rowOf(page, MOGOMOGO.title).click()
      const folder = folderOf(page, MOGOMOGO.title)
      await folder.getByText(ENABLE, { exact: true }).waitFor()
      await page.waitForTimeout(500)
      assert.deepEqual([await switchOf(folder), await folder.getByRole('button', { name: SAVE }).count()], [{ on: true, disabled: false }, 0], '入・押せる。変えるまで、保存の口は、出ない')
      // 行の見出しの説明は、幅が足りないと、途中で切れる（本家の MkFolder）。開いた中に、全文を出す（本家の「設定 → プラグイン」と、同じ出し方）
      assert.deepEqual([await folder.getByText(DESCRIPTION, { exact: true }).count(), await folder.getByText(MOGOMOGO.description, { exact: true }).count()], [1, 2], '説明は、見出しと、開いた中の 2 か所')
      // 画像に、コントロールパネルの項目が入るように、目次を送る（幅 1280）
      if (width >= 500) await item.first().scrollIntoViewIfNeeded()
      assert.deepEqual(adminCalls.filter(({ name }) => name === 'admin/meta' || name === 'admin/update-meta'), [], '開いただけでは、管理の meta を、読まない・書かない')
      // 「いま、有効にできるか」: 画面を開いたときに、答える口を持つプラグイン（モゴモゴ）にだけ、1 度訊く。できると答えたので、乗せても、吹き出しは出ない
      assert.deepEqual([await usableAsked(page), await tooltipOver(page, folder, MOGOMOGO_REASON)], [[MOGOMOGO.name], 0])
      await shot(page, `admin-plugins-${width}`)
      if (SHOTS !== null) {
        await page.goto(`${ORIGIN}/admin/settings`)
        await page.locator(ROW).first().waitFor()
        await shot(page, `admin-settings-${width}`)
      }
      assertQuiet()
    })
  }

  for (const width of [1280, 390]) {
    test(`管理者、いま、有効にできないと答えるプラグイン（幅 ${width}。モゴモゴの、偽のインフラ層が、サーバーで設定されていないと答える）: 行は、前と同じ（記録は、変わらない）。開くと、スイッチは、切の表示で、押せない（元の「切ったまま、押せなくする」と同じ）。乗せると、プラグインが渡した、わけの文。押しても、変わらず、保存の口も出ない。お気に入り（答える口を持たない）は、押せて、乗せても、何も出ない`, async (t) => {
      // 起動のとき（管理の画面でないページ）には、訊かれない
      const home = await openClient(t, width, '/', { fake: { configured: false } })
      await home.page.waitForFunction(() => typeof Reflect.get(globalThis, 'interactiveUiMogomogoFake') !== 'undefined', null, { timeout: 15_000 })
      await home.page.waitForTimeout(1_000)
      assert.deepEqual([await usableAsked(home.page), await mogomogoLaunched(home.page)], [[], true], '起動のときには、訊かれない。有効にできないと答えるプラグインも、切られていなければ、起きる')

      const { page, adminCalls, assertQuiet } = await openClient(t, width, PATH, { fake: { configured: false } })
      await page.locator(ROW).first().waitFor()
      assert.deepEqual(await rows(page), BOTH)
      await rowOf(page, MOGOMOGO.title).click()
      const folder = folderOf(page, MOGOMOGO.title)
      await folder.getByText(ENABLE, { exact: true }).waitFor()
      await page.waitForTimeout(500)
      assert.deepEqual([await switchOf(folder), await usableAsked(page)], [{ on: false, disabled: true }, [MOGOMOGO.name]])
      assert.equal(await tooltipOver(page, folder, MOGOMOGO_REASON), 1, '乗せると、わけの文の吹き出しが、1 つ')
      assert.equal(await page.locator('._acrylic._shadow').filter({ hasText: MOGOMOGO_REASON }).count(), 0, '外すと、消える')
      await folder.locator('[data-testid="switch-toggle"]').click({ force: true })
      await page.waitForTimeout(500)
      assert.deepEqual([await switchOf(folder), await folder.getByRole('button', { name: SAVE }).count()], [{ on: false, disabled: true }, 0])
      await folder.locator('[data-testid="switch-toggle"]').hover({ force: true })
      await page.locator('._acrylic._shadow').filter({ hasText: MOGOMOGO_REASON }).waitFor()
      await shot(page, `admin-plugins-unusable-${width}`, true)
      await page.mouse.move(0, 0)
      // お気に入り: 答える口を持たない。押せて、乗せても、何も出ない
      await rowOf(page, FAVORITE.title).click()
      const favorite = folderOf(page, FAVORITE.title)
      await favorite.getByText(ENABLE, { exact: true }).waitFor()
      await page.waitForTimeout(500)
      assert.deepEqual([await switchOf(favorite), await tooltipOver(page, favorite, MOGOMOGO_REASON), await page.locator('._acrylic._shadow').count()], [{ on: true, disabled: false }, 0, 0])
      assert.deepEqual(adminCalls.filter(({ name }) => name === 'admin/meta' || name === 'admin/update-meta'), [], '管理の meta を、読まない・書かない')
      assertQuiet()
    })
  }

  test('管理者: モゴモゴのスイッチを切って保存すると、admin/meta を読み直してから、admin/update-meta に clientOptions.interactiveUi.disabled = [モゴモゴの名前] が届き、読み込み直しを勧められる。読み込み直すと、モゴモゴは起きず、行は、無効の印。モゴモゴの経路には、ホストの、知らせのページ。戻して保存すると、また起きる', async (t) => {
    const { page, adminCalls, assertQuiet } = await openClient(t, 1280, PATH)
    await page.locator(ROW).first().waitFor()
    assert.equal(await mogomogoLaunched(page), true)
    const folder = folderOf(page, MOGOMOGO.title)
    /** スイッチを押して、保存する。済んだ印が消えるまで待つ */
    const toggleAndSave = async () => {
      await rowOf(page, MOGOMOGO.title).click()
      await folder.locator('[data-testid="switch-toggle"]').click()
      await folder.getByRole('button', { name: SAVE }).click()
      await page.getByText(RELOAD_SUGGESTION, { exact: true }).waitFor()
    }
    await toggleAndSave()
    const written = adminCalls.filter(({ name }) => name === 'admin/meta' || name === 'admin/update-meta')
    assert.deepEqual(written, [{ name: 'admin/meta', body: {} }, { name: 'admin/update-meta', body: { clientOptions: { interactiveUi: { disabled: [MOGOMOGO.name] } } } }])
    assert.deepEqual(await clientOptions(), { interactiveUi: { disabled: [MOGOMOGO.name] } }, 'サーバーの meta に、残る')
    assert.equal(await folder.getByRole('button', { name: SAVE }).count(), 0, '保存したら、保存の口は、消える')
    assert.equal((await rows(page))[1].state, 'pause', '行の印は、保存した値')

    // 読み込み直す: モゴモゴは、起きない。お気に入りは、起きている。画面の行は、残る（切ったものも、並ぶ）
    await page.reload()
    await page.locator(ROW).first().waitFor()
    assert.equal(await mogomogoLaunched(page), false, '読み込み直すと、モゴモゴは、起こされない')
    assert.deepEqual(await rows(page), [BOTH[0], { ...BOTH[1], state: 'pause' }])
    await page.locator('a[href="/admin/plugins"]').first().waitFor()
    assert.equal(await page.locator('a[href="/mogomogo"]').count(), 0, 'ナビゲーションに、モゴモゴの項目は、無い')
    await shot(page, 'admin-plugins-disabled-1280')

    // 切られたプラグインの経路: ホストの、知らせのページ（題と絵は、記述のもの。文は、ホストの文に、記述の表示名を入れたものの、注意の箱）。本家の「見つかりません」では、ない
    await page.goto(`${ORIGIN}${MOGOMOGO.path}`)
    await page.locator('div:has(> i.ti-alert-triangle)').filter({ hasText: new RegExp(`^${NOT_ENABLED(MOGOMOGO.title)}$`, 'u') }).waitFor()
    await page.waitForFunction((title) => document.title.startsWith(title), MOGOMOGO.title, { timeout: 15_000 })
    assert.deepEqual([await page.getByText(NOT_FOUND).count(), await mogomogoLaunched(page)], [0, false])
    await shot(page, 'disabled-page-1280')
    await page.goto(`${ORIGIN}${PATH}`)
    await page.locator(ROW).first().waitFor()

    // 戻す
    adminCalls.length = 0
    await toggleAndSave()
    assert.deepEqual(adminCalls.filter(({ name }) => name === 'admin/update-meta'), [{ name: 'admin/update-meta', body: { clientOptions: { interactiveUi: { disabled: [] } } } }])
    assert.deepEqual(await clientOptions(), { interactiveUi: { disabled: [] } })
    await page.reload()
    await page.locator(ROW).first().waitFor()
    await page.waitForFunction(() => typeof Reflect.get(globalThis, 'interactiveUiMogomogoFake') !== 'undefined', null, { timeout: 15_000 })
    assert.deepEqual(await rows(page), BOTH)
    assertQuiet()
  })

  test('モデレーター（この端末でだけ、そう見せた、管理者でない利用者）: 画面は開けて、行は出るが、スイッチは、押せない（押しても、変わらず、保存の口も、出ない）。管理の meta は、読まない・書かない', async (t) => {
    const { page, adminCalls } = await openClient(t, 1280, PATH, { user: 'alice', claimed: { isModerator: true } })
    await page.locator(ROW).first().waitFor()
    assert.deepEqual(await rows(page), BOTH)
    await rowOf(page, MOGOMOGO.title).click()
    const folder = folderOf(page, MOGOMOGO.title)
    await folder.getByText(ENABLE, { exact: true }).waitFor()
    await page.waitForTimeout(500)
    assert.deepEqual(await switchOf(folder), { on: true, disabled: true })
    await folder.locator('[data-testid="switch-toggle"]').click({ force: true })
    await page.waitForTimeout(500)
    assert.deepEqual([await switchOf(folder), await folder.getByRole('button', { name: SAVE }).count()], [{ on: true, disabled: true }, 0])
    assert.deepEqual(adminCalls.filter(({ name }) => name === 'admin/meta' || name === 'admin/update-meta'), [])
    await shot(page, 'admin-plugins-moderator-1280')
  })

  test('管理者でも、モデレーターでもない利用者: 経路は、本家の「見つかりません」（本家の、管理の経路の決まり）', async (t) => {
    const { page, adminCalls, assertQuiet } = await openClient(t, 1280, PATH, { user: 'alice' })
    await page.getByText(NOT_FOUND).first().waitFor()
    assert.deepEqual([await page.locator(ROW).count(), adminCalls], [0, []])
    assertQuiet()
  })

  test('プラグインが載っていないホスト（決まった URL が 404）: 管理のページは、空の知らせだけ（行も、読み込み直しの知らせも、出ない）。コントロールパネルの項目は、出る', async (t) => {
    const { page, assertQuiet } = await openClient(t, 1280, PATH, { plugin: false })
    await page.getByText(NOTHING, { exact: true }).waitFor()
    assert.deepEqual([await page.locator(ROW).count(), await page.getByText(RELOAD_NOTICE, { exact: true }).count(), await page.locator(`a[href="${PATH}"]`).filter({ hasText: PLUGINS }).count() > 0], [0, 0, true])
    await shot(page, 'admin-plugins-empty-1280')
    assertQuiet()
  })
})
