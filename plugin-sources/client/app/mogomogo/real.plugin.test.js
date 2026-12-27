/**
 * モゴモゴを、Misskey のプラグインとして、本物のホスト（本家の frontend に、差し込み口を足したフォーク）に載せて動かす。実際のヘッドレス Chromium、幅 390 と 1280。
 * 環境変数 MISSKEY_REF=1 で、MISSKEY_CLIENT_FILES に、フォークの組み立ての出力（tools/misskey-fork/build.sh の OUTPUT）を渡したときだけ流す（無ければ skip で、どこへも通信しない）。
 * 流し方: `MISSKEY_REF=1 MISSKEY_CLIENT_FILES=<フォークの出力> NODE_EXTRA_CA_CERTS=<内部 CA の証明書> node --test app/mogomogo/real.plugin.test.js`
 * （お気に入りの real.*・official.*・compare.*・delivery.* と、同時には流さない。同じ利用者を使う）。記録は、木の直下の MOGOMOGO.md。
 * サーバーは、公式のまま（Misskey 2026.9.0。モゴモゴの API は、無い）。文書と `/vite/**` は、フォークの出力から返し、フォークが起動のときに読む、決まった URL（/interactive-ui/boot.js）は、
 * 本体の木の、プラグインの入口（test-browser/page/pluginsHosted.js。お気に入りと、モゴモゴの両方を登録する）へ向ける。
 * モゴモゴのインフラ層は、偽物（app/mogomogo/infra.fake.js）。サーバーへ、モゴモゴの要求は、送らない。このテストがサーバーに書き込むのは、終わりの「利用者ごとの設定」の、alice の保存の置き場だけ（終わりに、消す）
 * （利用者は、alice。クライアントが、起動と画面の移動で送る、読むだけの要求と、流れてくる更新の接続だけが、サーバーへ届く）。
 * ホストが描くアバターの印（ホストの口 place の avatar）は、偽のインフラ層の相手に、サーバーに居る利用者（bob。alice のタイムラインに、ノートが並んでいる）を入れて、確かめる
 * （bob の id は、このテストが、Node から、読むだけの API で引く）。
 * 既定では、木の直下の plugin-mogomogo/ を書かない。MOGOMOGO_WRITE=1 を付けた回だけ、場面の画像を、書き直す
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openUrl } from '../../test-browser/harness.js'
import { FORK_FILES } from '../favorite/compare.counterpart.fixture.js'
import { PLUGIN_URL, clientFiles, deliverFrom } from '../favorite/delivery.fixture.js'
import { callAs } from '../favorite/official.fixture.js'
import { ORIGIN, REAL, hide, tokenOf, trustingVerifiedKey } from '../favorite/real.fixture.js'
import { shownScene, withoutSetupWizard } from './page.fixture.js'
import { TEXTS } from './texts.js'

/** @typedef {import('playwright-core').Page} Page */

const T = TEXTS.ja
const USER = 'alice'
const PATH = '/mogomogo'
const PLUGIN_ENTRY = 'test-browser/page/pluginsHosted.js'
/** ページの面（どのページにも残る面は、place 属性を持つ） */
const SURFACE = 'interactive-ui-surface:not([place])'
/** 本家の言葉 */
const MORE = 'もっと！'
const GOT_IT = 'わかった'
const MENU = 'メニュー'
const FAKE_KEY = 'interactive-ui:mogomogo-fake'
const DIRECTORY = join(import.meta.dirname, '..', '..', 'plugin-mogomogo')
const WRITING = process.env.MOGOMOGO_WRITE === '1'
/** サーバーが、設定で指している、よその絵（誤りの画面の絵）。テストの土台が止める。お気に入りの歩でも、同じものが止まる */
const BLOCKED = /^https:\/\/xn--931a\.moe\/assets\/(error|info|not-found)\.jpg$/
/** クライアントが、起動と画面の移動で送ってよい要求（どれも、読むだけ）。これ以外が届いたら、落ちる */
// notes/show は、経過の時間のリンクで移った先（本家のノートの詳細のページ）が読む。移ってから確かめるまでの間に、届くことも、届かないこともある（読むだけ）
// 終わりの 3 つは、本家の、利用者のページと小窓が読む（利用者の頭と小窓の確かめ）
const READS = new Set(['emojis', 'hashtags/trend', 'i', 'i/favorites', 'i/notifications-grouped', 'i/registry/get-all', 'i/registry/keys', 'notes/timeline', 'meta', 'announcements', 'notes/state', 'notes/show',
  'users/show', 'users/notes', 'charts/user/notes'])
const SKIP = REAL === null ? 'MISSKEY_REF=1 のときだけ流す（本物へ通信する）'
  : FORK_FILES === null ? 'MISSKEY_CLIENT_FILES に、フォークの組み立ての出力を渡したときだけ流す' : false

/**
 * 値が、期待になるまで待つ（10 秒まで）。
 * @template TValue
 * @param {() => Promise<TValue>} read
 * @param {TValue} expected
 * @param {string} [message]
 */
async function eventually(read, expected, message) {
  const until = Date.now() + 10_000
  for (;;) {
    const value = await read()
    try {
      assert.deepEqual(value, expected, message)
      return
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, 100) })
    }
  }
}

/** 通知の許可を、まだ答えていない状態にする（grantPermissions は、言わなかった許可を、断った扱いにするので、戻す） @param {import('playwright-core').BrowserContext} context @param {Page} page */
async function undecidedNotifications(context, page) {
  const { targetInfo } = await (await context.newCDPSession(page)).send('Target.getTargetInfo')
  const browser = context.browser()
  if (browser === null) throw new Error('ブラウザーが要ります')
  await (await browser.newBrowserCDPSession()).send('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'prompt', origin: ORIGIN, browserContextId: targetInfo.browserContextId })
}

/**
 * フォークのクライアントを、USER でログイン済みにして開く。ログインは、パスワードを打たずに、/api/i の答えとトークンを、クライアントの保存場所に置く（お気に入りの歩と、同じ手順。書き込みは、しない）。
 * @param {import('node:test').TestContext} t
 * @param {number} width
 * @param {string} path 開く経路
 * @param {Record<string, unknown>} [fake] 偽のインフラ層の選択肢
 * @param {{ guest?: boolean, plugin?: boolean, user?: 'alice' | 'admin', reads?: readonly string[], disabledPlugins?: readonly string[] | null, entry?: string }} [options]
 *   guest が真なら、ログインせずに開く。plugin が偽なら、プラグインを置かない（決まった URL は 404）。user は、開く利用者（省くと USER）。reads は、その場面で、足して許す、読むだけの要求。
 *   disabledPlugins は、サーバーで切ったことにするプラグインの名前（文書に埋まった meta に重ねる。サーバーには、書かない。省くと、meta には、触らない）。entry は、プラグインの入口のモジュール（省くと PLUGIN_ENTRY）。
 *   notifications が偽なら、通知の許可を、まだ答えていない端末のまま開く
 */
async function openClient(t, width, path, fake = {}, { guest = false, plugin = true, user = USER, reads = [], disabledPlugins = null, entry = PLUGIN_ENTRY, notifications = true } = {}) {
  if (FORK_FILES === null) throw new Error('MISSKEY_CLIENT_FILES が要ります')
  const me = await callAs(user)('i', {})
  const opened = await openUrl(t, `${ORIGIN}/robots.txt`, { width, hosts: [new URL(ORIGIN).hostname], args: [await trustingVerifiedKey()] })
  const { page } = opened
  await page.evaluate(([account, key, options]) => {
    if (account !== null) localStorage.setItem('account', account)
    localStorage.setItem('lang', 'ja-JP')
    // 寄付のお願い（アカウントを作って 3 日たつと、ブラウザーごとに 1 度出る）を、出さない。この端末の保存場所だけの印
    localStorage.setItem('neverShowDonationInfo', 'true')
    localStorage.setItem(key, options)
  }, [guest ? null : JSON.stringify({ ...(typeof me === 'object' && me !== null ? me : {}), token: tokenOf(user) }), FAKE_KEY, JSON.stringify(fake)])
  const delivered = await deliverFrom(page, await clientFiles(FORK_FILES), plugin ? entry : null, ['/', '/my/favorites', PATH, '/@bob', '/@bob/raw', '/@carol', `/@${USER}`, ...(path.startsWith('/admin/') || path.startsWith('/settings/') ? [path] : [])], disabledPlugins)
  // 通知は、ふつうは、許してある端末にする（渡し直すと、前の許しは消えるので、手元のネットワークの分も言う）
  if (notifications) await opened.context.grantPermissions(['local-network-access', 'notifications'], { origin: ORIGIN })
  else await undecidedNotifications(opened.context, page)
  // admin は、サーバーに「初期設定」の窓を済ませた印が無い（ほかの利用者は、お気に入りの歩が、前に済ませた）。サーバーには書かずに、この端末でだけ、出さない
  if (user !== USER) await withoutSetupWizard(page)
  /** @type {string[]} サーバーへ届いた API の名前 */
  const apis = []
  page.on('request', (request) => {
    const target = new URL(request.url())
    if (target.origin === ORIGIN && target.pathname.startsWith('/api/')) apis.push(target.pathname.slice('/api/'.length))
  })
  await page.goto(`${ORIGIN}${path}`)
  await page.locator('#misskey_app, body > div').first().waitFor()
  /** ページの誤りが無く、サーバーへ届いたのが、読むだけの要求だけで、プラグインの入口を読めていること */
  const assertClean = () => {
    assert.deepEqual({ page: opened.pageErrors.map(hide), blocked: opened.blockedRequests.filter((url) => !BLOCKED.test(url)) }, { page: [], blocked: [] })
    assert.deepEqual([...new Set(apis)].filter((name) => !READS.has(name) && !reads.includes(name)), [], 'サーバーへ届くのは、読むだけの要求だけ（モゴモゴの要求は、無い）')
    assert.equal(delivered.plugin.filter((served) => served === PLUGIN_URL).length, delivered.documents, '文書を開くたびに、入口を 1 回読む')
    assert.deepEqual({ missing: delivered.missing, pluginMissing: delivered.pluginMissing, unrouted: delivered.unrouted }, { missing: [], pluginMissing: [], unrouted: [] })
  }
  return { ...opened, assertClean, delivered }
}

/** @param {Page} page @param {string} name */
const button = (page, name) => page.locator(SURFACE).getByRole('button', { name, exact: true })
/** @param {Page} page @param {string} user */
const row = (page, user) => page.locator(`${SURFACE} .mk-row`).filter({ hasText: user })
/** @param {Page} page @returns {Promise<string[]>} */
const lines = async (page) => (await shownScene(page)).lines
/** @param {Page} page @param {number} width 「もっと！」の窓を開く（幅 390 では、先に、下の帯から、ナビゲーションの引き出しを開く） */
async function openMore(page, width) {
  if (width < 500) await page.locator('button:has(i.ti-menu-2)').first().click()
  await page.getByText(MORE).first().click()
  await moreItem(page).waitFor()
}
/** @param {Page} page 「もっと！」の窓の中の、モゴモゴの項目 */
const moreItem = (page) => page.locator(`a[href="${PATH}"]`).filter({ hasText: T.mogomogo })
/** @param {Page} page @param {string} name MOGOMOGO_WRITE=1 のときだけ、画像を書く */
async function shot(page, name) {
  if (!WRITING) return
  mkdirSync(DIRECTORY, { recursive: true })
  await page.screenshot({ path: join(DIRECTORY, `${name}.png`), fullPage: true })
}
/** 本家が描く、タイムラインのノートの、bob のアバター（本家の MkAvatar の根。リンク） */
const HOST_AVATAR = 'article a._noSelect[title="bob"]'
/**
 * 偽のインフラ層の選択肢: 相手は、サーバーに居る bob だけ。
 * @param {readonly string[]} broadcasting 初めからモゴモゴ中の人の id
 */
async function withBob(broadcasting = []) {
  const bob = /** @type {{ id: string, name: string | null, avatarUrl: string | null }} */ (await callAs(USER)('users/show', { username: 'bob' }))
  return { id: bob.id, fake: { hosts: [{ id: bob.id, username: 'bob', name: bob.name ?? 'bob', avatarUrl: bob.avatarUrl }], broadcasting: broadcasting.map((name) => (name === 'bob' ? bob.id : name)) } }
}
/**
 * @typedef {{ avatars: number, containers: number, boxes: string[], items: string[] }} HostMarks
 *   本家が描く、bob のアバターの数と、その中の、置く先の要素の数。boxes は、置く先の要素ごとの「アバターの箱からの、左・上のずれと、幅・高さの差、隠してあるか、押せるか」（同じものは、1 つ）。
 *   items は、印ごとの「種類 絵 読めたか 動きの長さ 遅れ」（同じ並びは、1 つ）
 * @param {Page} page
 * @returns {Promise<HostMarks>}
 */
const hostMarks = (page) => page.evaluate((selector) => {
  const avatars = [...document.querySelectorAll(selector)]
  const containers = avatars.flatMap((avatar) => [...avatar.children].filter((child) => child.localName === 'div' && child.getAttribute('aria-hidden') === 'true' && child.firstElementChild?.shadowRoot != null).map((container) => ({ avatar, container })))
  const round = (/** @type {number} */ value) => Math.round(value * 10) / 10 + 0
  return {
    avatars: avatars.length,
    containers: containers.length,
    boxes: [...new Set(containers.map(({ avatar, container }) => {
      const [outer, inner] = [avatar.getBoundingClientRect(), container.getBoundingClientRect()]
      return `${round(inner.x - outer.x)} ${round(inner.y - outer.y)} ${round(inner.width - outer.width)} ${round(inner.height - outer.height)} ${container.getAttribute('aria-hidden')} ${getComputedStyle(container).pointerEvents}`
    }))],
    items: [...new Set(containers.map(({ container }) => [...(container.firstElementChild?.shadowRoot?.children ?? [])].map((item) => {
      const image = item.querySelector('img')
      const style = getComputedStyle(item)
      return `${item.className} ${image === null ? '' : new URL(image.src).pathname} ${image !== null && image.complete && image.naturalWidth > 0} ${style.animationDuration} ${style.animationDelay}`
    }).join(' | ')))],
  }
}, HOST_AVATAR)
/** @param {Page} page @param {string} id @param {boolean} on 偽のインフラ層で、その人が、始める・止める（流れてくる更新として、届く） */
const setBroadcasting = (page, id, on) => page.evaluate(([user, broadcasting]) => { Reflect.get(globalThis, 'interactiveUiMogomogoFake').setBroadcasting(user, broadcasting) }, /** @type {[string, boolean]} */ ([id, on]))

/** 本家が描く、利用者のページの頭の、操作の並び（pages/user/home.vue の .actions）と、利用者の小窓（components/MkUserPopup.vue の根）、どのページにも残る面 */
const USER_HEADER = '.banner-container .actions'
const USER_POPUP = '._popup._shadow'
const PLAYER = 'interactive-ui-surface[place="persistent"]'
/** @param {Page} page @returns {Promise<string[]>} 偽のインフラ層が、本物なら送る API（送った順） */
const fakeRequests = (page) => page.evaluate(() => [...(Reflect.get(globalThis, 'interactiveUiMogomogoFake')?.requests ?? [])])
/** 起動のときの読み（アバターの印・利用者の頭の口・ウィジェットのための読みと、同じ 1 つ。サーバーで有効かは、ホストが、起こす前に決めるので、設定 mogomogo/config は、読まない） */
const BOOT = ['mogomogo/users']
/**
 * @param {Page} page @param {string} selector
 * @returns {Promise<string[]>} その所の、子の要素（「名前.初めのクラス」。こちらの口が在る、置く先の要素は「置く先」）。ホストは、描くものが無ければ、置く先の要素を作らない
 */
const childrenOf = (page, selector) => page.locator(selector).evaluate((box) => [...box.children].map((child) => (child.querySelector('interactive-ui-surface') !== null || [...child.children].some((inner) => inner.shadowRoot !== null) ? '置く先' : `${child.localName}.${child.classList[0] ?? ''}`)))

/** 本家が描く、管理の利用者のページの「モデレーション」の並び（pages/admin-user.vue の、凍結のスイッチを持つ ._gaps）と、その中の、本家の言葉 */
const MODERATION = 'div._gaps:has(> div > button i.ti-key)'
const RESET_PASSWORD = 'パスワードをリセット'
/** 管理の利用者のページが、開くときに読む要求（どれも、読むだけ） */
const ADMIN_READS = Object.freeze(['admin/show-user', 'admin/get-user-ips', 'ap/get'])
/**
 * @param {Page} page
 * @returns {Promise<string[]>} 「モデレーション」の並びの、子（こちらの面を持つ、置く先の要素は「置く先」。本家の、スイッチ・口の行・折りたたみ）
 */
const moderationRows = (page) => page.locator(MODERATION).evaluate((box) => [...box.children].map((child) => (child.querySelector('interactive-ui-surface') !== null ? '置く先'
  : child.querySelector(':scope > button') !== null ? '口の行' : child.querySelector('input, [role="switch"]') !== null && child.querySelector('[data-testid="folder-header"]') === null ? 'スイッチ' : '折りたたみ')))

/** ホストが描く、ウィジェットの枠（本家の MkContainer の根。中身の箱 > 置く先の要素 > 入れ物 > こちらの面）と、ホストが、頭に印を付けた、保存される名前 */
const WIDGET = '._panel:has(> div > div > div > interactive-ui-surface)'
const WIDGET_NAME = 'interactiveUi:mogomogo.broadcasters'
/** 本家の言葉（ウィジェットの編集） */
const EXIT_EDIT = '編集を終了'
const SETTINGS = '設定'
const SHOW_HEADER = 'ヘッダーを表示'
const DONE = '完了'
/** @param {Page} page @param {number} width 「ウィジェットを編集」を押す（幅 390 では、引き出しが閉じていれば、先に、下の帯から開く） */
async function editWidgets(page, width) {
  const edit = page.locator('[data-testid="widget-edit"]')
  if (width < 500 && !(await edit.isVisible())) await page.locator('button:has(i.ti-apps)').first().click()
  await edit.click()
}
/** @param {Page} page @returns {Promise<string[]>} この端末の、クライアントの設定の、ウィジェットの並び（この利用者の分。名前だけ） */
const savedWidgets = (page) => page.evaluate(() => {
  const records = /** @type {[Record<string, unknown>, { name: string }[]][]} */ (JSON.parse(localStorage.getItem('preferences') ?? '{}').preferences?.widgets ?? [])
  return (records.find(([scope]) => 'account' in scope) ?? records[0])?.[1].map((widget) => widget.name) ?? []
})

/**
 * この端末の、クライアントの設定の、ウィジェットの並びの先頭に、その名前のウィジェットを足して、読み込み直す（サーバーへは、書かない。「ウィジェットを編集」で足したときと、同じ値）。
 * @param {Page} page クライアントを開いたページ
 * @param {string} name
 */
async function saveWidget(page, name) {
  await page.waitForFunction(() => localStorage.getItem('preferences') !== null, null, { timeout: 15_000 })
  await page.evaluate((widget) => {
    const profile = JSON.parse(localStorage.getItem('preferences') ?? '')
    for (const record of profile.preferences.widgets) record[1] = [{ name: widget, id: 'iusaved', place: 'right', data: {} }, ...record[1]]
    localStorage.setItem('preferences', JSON.stringify(profile))
  }, name)
  await page.waitForLoadState('networkidle', { timeout: 15_000 })
  await page.reload()
}

/** @param {Page} page @returns {Promise<string>} 面の中の、フォーカスのある口の文字。面の中に無ければ、空 */
const focusedInSurface = (page) => page.evaluate((selector) => {
  const active = document.querySelector(selector)?.shadowRoot?.activeElement
  return active === null || active === undefined ? '' : (active.closest('label')?.textContent ?? active.textContent ?? '').replace(/[\uE000-\uF8FF]/gu, '').replace(/\s+/g, ' ').trim()
}, SURFACE)

for (const width of [390, 1280]) {
  describe(`モゴモゴを、プラグインとして、フォークに載せる（幅 ${width}）`, { skip: SKIP }, () => {
    test('ナビゲーションの「もっと！」から開く → 始める → 配信中（人数が変わる。項目に、印は、付かない）→ 止める → 聞く → やめる（マウス）', async (t) => {
      const { page, assertClean } = await openClient(t, width, '/')
      await openMore(page, width)
      assert.equal(await moreItem(page).locator('i.ti-microphone').count(), 1, '項目の絵は、マイク')
      assert.equal(await moreItem(page).locator('i._indicatorCircle').count(), 0, '初めは、印が無い')
      await moreItem(page).click()
      await button(page, T.start).waitFor()
      assert.equal(new URL(page.url()).pathname, PATH)
      assert.match(await page.title(), new RegExp(`^${T.mogomogo} \\| `), 'ページの題（ホストの枠）')
      assert.deepEqual((await lines(page)).slice(0, 5), ['ヒントとコツ:', T.tip, T.tipHeadphones, GOT_IT, T.options])
      // 行の口: 見える文字は、短い名前。絵は、本家のサーバーが配る、絵文字の絵（Twemoji）。設定の見出しと、始める口の絵は、本家の書体の字
      const listen = row(page, 'ぽぽ').getByRole('button', { name: T.prickEars })
      assert.equal((await listen.innerText()).trim(), T.prickEarsShort)
      await eventually(() => listen.locator('img').evaluate((image) => (image instanceof HTMLImageElement ? [new URL(image.src).pathname, image.naturalWidth > 0] : [])), ['/twemoji/1f430.svg', true], '絵文字の絵が、読める')
      const glyph = await button(page, T.start).locator('i.ti-microphone').evaluate((drawn) => ({
        content: getComputedStyle(drawn, '::before').content,
        asked: (() => {
          const probe = document.createElement('i')
          probe.className = 'ti ti-microphone'
          document.body.append(probe)
          const found = getComputedStyle(probe, '::before').content
          probe.remove()
          return found
        })(),
      }))
      assert.match(glyph.content, /^"[\uE000-\uF8FF]"$/u, `書体の絵の字は、本家の CSS から引く（文書の CSS の答え: ${glyph.asked}）`)
      assert.equal(glyph.content, glyph.asked)
      assert.equal(new URL(await row(page, 'ぽぽ').getByRole('link', { name: 'popo', exact: true }).evaluate((link) => (link instanceof HTMLAnchorElement ? link.href : ''))).pathname, '/@popo')
      await shot(page, `idle-${width}`)

      await button(page, T.start).click()
      await button(page, T.stop).waitFor()
      await page.evaluate(() => Reflect.get(globalThis, 'interactiveUiMogomogoFake').setListeners(3))
      await eventually(async () => (await lines(page)).includes(T.listenersCount.replace('{n}', '3')), true)
      await eventually(() => page.locator(`${SURFACE} dialog[open]`).count(), 0)
      await shot(page, `live-${width}`)
      await openMore(page, width)
      assert.equal(await moreItem(page).locator('i._indicatorCircle').count(), 0, '配信中でも、項目に、印（点）は、付かない（元の ab3aa584f で、消えた）')
      await page.keyboard.press('Escape')
      await eventually(() => moreItem(page).count(), 0)
      // 幅 390 では、ナビゲーションの引き出しが、まだ開いている。外（右の端）を押して、閉じる
      if (width < 500) await page.mouse.click(width - 5, 300)

      await button(page, T.stop).click()
      await button(page, T.start).waitFor()
      await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
      await row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).waitFor()
      // 繋いでいるあいだは、口が、押せない印（aria-disabled）を持っていて、押しても、実行されない
      await eventually(() => row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).getAttribute('aria-disabled'), null)
      await row(page, 'ぽぽ').getByRole('button', { name: T.foldEars }).click()
      await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).waitFor()
      await eventually(() => page.evaluate(() => [...Reflect.get(globalThis, 'interactiveUiMogomogoFake').requests]),
        ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start', 'i/registry/get-all', 'mogomogo/speak/stop', 'mogomogo/listen/start', 'mogomogo/listen/stop'], '偽のインフラ層が、本物なら送る API')
      assertClean()
    })

    test('新しい経路を、じかに開く → 入力を選ぶ → 始める → 止める（キーボード）→ 読み込み直しても、同じページ', async (t) => {
      const { page, assertClean } = await openClient(t, width, PATH)
      await button(page, T.start).waitFor()
      /** @param {string} key @param {string} expected */
      const press = async (key, expected) => {
        await page.keyboard.press(key)
        await eventually(() => focusedInSurface(page), expected, `${key} のあと`)
      }
      // ヒントの「わかった」の次は、「…」（読み上げの名前は「メニュー」）。その次が、入力の機器の見出し
      await button(page, GOT_IT).focus()
      await page.keyboard.press('Tab')
      await eventually(() => button(page, MENU).evaluate((found) => found.matches(':focus')), true, 'Tab のあと')
      await press('Tab', `${T.inputDevice} ${T.defaultDevice}`)
      await press('Enter', `${T.inputDevice} ${T.defaultDevice}`)
      await press('Tab', T.defaultDevice)
      await press('ArrowDown', '内蔵マイク')
      await button(page, `${T.inputDevice} 内蔵マイク`).waitFor()
      await press('Tab', T.channelModeStereo)
      // 機器を替え終わるまで、チャンネルは、変えられない（元も同じ）。その間に押した矢印は、捨てられる（plugin.page.test.js が確かめる）ので、変えられるようになってから押す
      await eventually(() => page.getByRole('radiogroup', { name: T.channelMode }).getAttribute('aria-disabled'), null, '機器を替え終わる')
      await press('ArrowLeft', T.channelModeMono)
      await press('Tab', T.start)
      await press('Enter', T.stop)
      await press('Space', T.start)
      await page.reload()
      await button(page, T.start).waitFor()
      assert.equal(new URL(page.url()).pathname, PATH)
      assertClean()
    })

    test('同じ入口から、お気に入りのページも載っている（/my/favorites は、こちらの面）。一覧の 1 件の、経過の時間のリンクを押すと、ページを読み込み直さずに、ノートの詳細へ移る', async (t) => {
      const { page, assertClean } = await openClient(t, width, '/my/favorites')
      await page.locator(SURFACE).waitFor()
      assert.match(await page.title(), /^お気に入り \| /)
      // alice のお気に入りは、お気に入りの本物のテストの用意（real.fixture.js の prepare）が、土台の 10 件を、残してある。ここは、読むだけ
      const time = page.locator(`${SURFACE} article a.mk-note-time`).first()
      await time.waitFor()
      const to = new URL(await time.evaluate((link) => (link instanceof HTMLAnchorElement ? link.href : ''))).pathname
      assert.match(to, /^\/notes\/[a-z0-9]+$/)
      await page.evaluate(() => { Reflect.set(globalThis, 'stayedInClient', true) })
      await time.click()
      await eventually(async () => new URL(page.url()).pathname, to)
      assert.equal(await page.evaluate(() => Reflect.get(globalThis, 'stayedInClient')), true, '文書は、読み込み直されていない')
      assertClean()
    })

    test('ホストが描くアバター（タイムラインのノート）: モゴモゴ中でない人には、置く先の要素が無い。始めたことが届くと、読み込み直さずに、どのアバターにも、印（🎶 が 2 つ舞う）が付き、止めると、消える。印のための要求は、無い', async (t) => {
      const bob = await withBob()
      const { page, assertClean } = await openClient(t, width, '/', bob.fake)
      await page.locator(HOST_AVATAR).first().waitFor()
      await eventually(() => page.evaluate(() => [...(Reflect.get(globalThis, 'interactiveUiMogomogoFake')?.requests ?? [])]), ['mogomogo/users'], '起動のときの読みは、アバターの印・ウィジェットのための読みと、同じ 2 つ')
      const idle = await hostMarks(page)
      assert.equal(idle.avatars > 1, true, `タイムラインに、bob のアバターが、いくつも出ている（${idle.avatars}）`)
      assert.deepEqual({ containers: idle.containers, items: idle.items }, { containers: 0, items: [] })
      await page.evaluate(() => { Reflect.set(globalThis, 'stayedInClient', true) })

      await setBroadcasting(page, bob.id, true)
      // 置く先の要素は、アバターと同じ大きさで重なり、支援技術から隠れ、押せない（ホストの決まり）。中の印は、こちらの部品
      await eventually(async () => {
        const found = await hostMarks(page)
        return { all: found.containers === found.avatars, boxes: found.boxes, items: found.items }
      }, { all: true, boxes: ['0 0 0 0 true none'], items: ['note /twemoji/1f3b6.svg true 3.6s 0s | note /twemoji/1f3b6.svg true 3.6s 1.8s'] })
      // アバターは、押せるまま（印は、押すことを、妨げない）
      assert.equal(await page.locator(HOST_AVATAR).first().evaluate((avatar) => {
        const rect = avatar.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return hit !== null && avatar.contains(hit) && hit.closest('[aria-hidden="true"]') === null
      }), true)
      // 画像には、舞っている途中の印を写す（付いた直後は、湧き始めで、小さく、薄い）
      if (WRITING) await page.waitForTimeout(1_300)
      await shot(page, `host-avatar-${width}`)

      await setBroadcasting(page, bob.id, false)
      await eventually(async () => (await hostMarks(page)).containers, 0)
      assert.equal(await page.evaluate(() => Reflect.get(globalThis, 'stayedInClient')), true, '文書は、読み込み直されていない')
      assert.deepEqual(await page.evaluate(() => [...Reflect.get(globalThis, 'interactiveUiMogomogoFake').requests]), ['mogomogo/users'], '印のための要求は、増えていない')
      assertClean()
    })

    test('ホストが描くアバター、聞けない人（話すだけ）: モゴモゴ中の人が居ても、印は、付かない（置く先の要素が無い。元の components/global/MkAvatar.vue の canListen）。一覧の要求も、送らない', async (t) => {
      const bob = await withBob(['bob'])
      const { page, assertClean } = await openClient(t, width, '/', { ...bob.fake, availability: { speak: true, listen: false } })
      await page.locator(HOST_AVATAR).first().waitFor()
      await page.waitForTimeout(1_000)
      const found = await hostMarks(page)
      assert.equal(found.avatars > 1, true, `タイムラインに、bob のアバターが、いくつも出ている（${found.avatars}）`)
      assert.deepEqual({ containers: found.containers, items: found.items }, { containers: 0, items: [] })
      assert.deepEqual(await page.evaluate(() => [...Reflect.get(globalThis, 'interactiveUiMogomogoFake').requests]), [])
      assertClean()
    })

    test('ホストが描くアバター、話すだけの人が配信中: 自分のアバターにも、印は、付かない（聞ける人なら、付く。元の MkAvatar の canListen は、自分かどうかを問わない）', async (t) => {
      for (const listen of [true, false]) {
        const { page, assertClean } = await openClient(t, width, PATH, { availability: { speak: true, listen } })
        await button(page, T.start).click()
        await button(page, T.stop).waitFor()
        // 読み込み直さずに（配信を保ったまま）、自分の利用者のページへ移る（本家のルーターは、履歴の移動を受ける）
        await page.evaluate((path) => { history.pushState(null, '', path); window.dispatchEvent(new PopStateEvent('popstate')) }, `/@${USER}`)
        /** @returns {Promise<string[]>} 印の置き先の付いた、ホストのアバター（どの大きさの、どこのものでも）の、持ち主の呼び名 */
        const marked = () => page.evaluate(() => [...new Set([...document.querySelectorAll('._noSelect > div[aria-hidden="true"]')].filter((box) => box.firstElementChild?.shadowRoot != null).map((box) => box.parentElement?.getAttribute('title') ?? ''))])
        const own = page.locator(`._noSelect[title="${USER}"]`).first()
        await own.waitFor()
        if (listen) {
          await eventually(marked, [USER], '聞ける人には、自分のアバターに、印が付く')
        } else {
          await page.waitForTimeout(1_000)
          assert.deepEqual(await marked(), [], '話すだけの人')
        }
        assertClean()
      }
    })

    test('ホストが描くアバター、動きの設定（本家の「アニメーション」）が切: 印は、アバターの右上に、止まった 🎶 が 1 つ', async (t) => {
      const bob = await withBob(['bob'])
      const { page, assertClean } = await openClient(t, width, '/', bob.fake)
      await page.locator(HOST_AVATAR).first().waitFor()
      // この端末の、クライアントの設定（保存場所の preferences）の「アニメーション」を切って、読み込み直す。サーバーへは、書かない
      await eventually(() => page.evaluate(() => localStorage.getItem('preferences') !== null), true)
      await page.evaluate(() => {
        const profile = JSON.parse(localStorage.getItem('preferences') ?? '')
        for (const record of profile.preferences.animation) record[1] = false
        localStorage.setItem('preferences', JSON.stringify(profile))
      })
      await page.reload()
      await page.locator(HOST_AVATAR).first().waitFor()

      await eventually(async () => {
        const found = await hostMarks(page)
        return { all: found.containers === found.avatars, items: found.items }
      }, { all: true, items: ['badge /twemoji/1f3b6.svg true 0s 0s'] })
      // 絵の右上に、字の 0.2 倍はみ出す。字は、アバターの短い辺の 40%（8px〜20px）
      const placed = await page.locator(HOST_AVATAR).first().evaluate((avatar) => {
        const image = avatar.querySelector(':scope > div[aria-hidden="true"]')?.firstElementChild?.shadowRoot?.querySelector('img')
        if (image == null) return null
        const [outer, inner] = [avatar.getBoundingClientRect(), image.getBoundingClientRect()]
        const round = (/** @type {number} */ value) => Math.round(value * 10) / 10 + 0
        const size = Math.min(20, Math.max(8, Math.min(outer.width, outer.height) * 0.4))
        return { right: round(inner.right - outer.right - size * 0.2), top: round(outer.y - inner.y - size * 0.2), width: round(inner.width - size), height: round(inner.height - size) }
      })
      assert.deepEqual(placed, { right: 0, top: 0, width: 0, height: 0 })
      await shot(page, `host-avatar-still-${width}`)
      assertClean()
    })

    test('ホストが描く、利用者のページの頭: モゴモゴ中の人の所に、聞く口が、「…」の手前に、同じ高さで出る。押すと、聞けて、どのページにも残る面が出る。やめると、面が消える。止めたことが届くと、読み込み直さずに、置く先の要素ごと、消える。要求は、聞く・やめるの 2 つだけ', async (t) => {
      const bob = await withBob(['bob'])
      const { page, assertClean } = await openClient(t, width, '/@bob', bob.fake)
      const header = page.locator(USER_HEADER)
      const [listen, fold] = [T.prickEars, T.foldEars].map((name) => header.getByRole('button', { name, exact: true }))
      await listen.waitFor()
      assert.deepEqual((await childrenOf(page, USER_HEADER)).slice(0, 2), ['置く先', 'button.menu'])
      assert.deepEqual(await listen.evaluate((found) => [(found.textContent ?? '').trim(), found.getAttribute('title'), found.querySelectorAll('img[src$="/twemoji/1f430.svg"]').length]), [T.prickEarsShort, null, 1])
      await hint(page, listen, T.prickEars)
      const [mine, menu] = await Promise.all([listen, header.locator('button.menu')].map((found) => found.evaluate((element) => element.getBoundingClientRect().toJSON())))
      assert.deepEqual([Math.round((menu.left - mine.right) * 10) / 10, mine.top === menu.top, mine.height, menu.height], [4, true, 31, 31], '「…」の左に、4px 空けて、同じ高さ')
      assert.deepEqual(await fakeRequests(page), BOOT, '頭を開くための要求は、無い')
      await page.evaluate(() => { Reflect.set(globalThis, 'stayedInClient', true) })

      await listen.click()
      await fold.waitFor()
      await page.locator(PLAYER).getByRole('slider').waitFor()
      // 繋いでいる途中は、面の「聞くのをやめる」口が、押せない（[disabled] が付く）。繋がるのを待ってから、見る
      await eventually(async () => (await page.locator(PLAYER).ariaSnapshot()).split('\n').map((line) => line.trim()).filter((line) => /^- (region|button|slider)/.test(line)).map((line) => line.replace(/:.*$/, '')),
        [`- region "${T.mogomogo}"`, '- slider "bobの音量"', `- button "${T.foldEars}"`], '聞いたあと、どのページにも残る面が出る')
      await shot(page, `user-header-${width}`)
      await fold.click()
      await listen.waitFor()
      await eventually(() => page.locator(`${PLAYER} [role="region"]`).count(), 0, '聞くのをやめると、面は消える')
      await eventually(() => fakeRequests(page), [...BOOT, 'i/registry/get-all', 'mogomogo/config', 'mogomogo/listen/start', 'mogomogo/listen/stop'])

      await setBroadcasting(page, bob.id, false)
      await eventually(async () => (await childrenOf(page, USER_HEADER))[0], 'button.menu', '止めた人の所には、置く先の要素が無い（場所を取らない）')
      await setBroadcasting(page, bob.id, true)
      await listen.waitFor()
      assert.equal(await page.evaluate(() => Reflect.get(globalThis, 'stayedInClient')), true, '文書は、読み込み直されていない')
      assertClean()
    })

    test('ホストが描く、利用者の小窓（アバターに、マウスを乗せる）: モゴモゴ中の人の小窓の右上、「…」の左に、聞く口が出る。押すと、聞けて、口は、塗られた「kt」に替わり、どのページにも残る面が出る。モゴモゴ中でない人の小窓には、置く先の要素が無い', async (t) => {
      const bob = await withBob(['bob'])
      const { page, assertClean } = await openClient(t, width, '/@bob/raw', bob.fake)
      const popup = page.locator(USER_POPUP)
      const avatar = page.locator('._spacer a._noSelect[href="/@bob"]').first()
      await avatar.hover()
      const listen = popup.getByRole('button', { name: T.prickEars, exact: true })
      await listen.waitFor()
      /** @param {import('playwright-core').Locator} found @returns {Promise<number[]>} 小窓の、右上の角からの、右・上の距離と、高さ */
      const cornerOf = async (found) => {
        const [outer, inner] = await Promise.all([popup, found].map((element) => element.evaluate((box) => box.getBoundingClientRect().toJSON())))
        return [outer.right - inner.right, inner.top - outer.top, inner.height].map((value) => Math.round(value * 10) / 10)
      }
      // 小窓は、出るときに、大きさが動く（本家の、0.15 秒の移り変わり）。終わってから、測る
      await eventually(async () => (await cornerOf(listen)).join(' '), '76 8 28', '右から 76px、上から 8px（「…」の左）、高さ 28px')
      assert.deepEqual(await fakeRequests(page), BOOT, '小窓を開くための要求は、無い')

      await listen.click()
      const fold = popup.getByRole('button', { name: T.foldEars, exact: true })
      await fold.waitFor()
      await page.locator(PLAYER).getByRole('slider').waitFor()
      const accent = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.color = 'var(--MI_THEME-accent)'
        document.body.append(probe)
        const found = getComputedStyle(probe).color
        probe.remove()
        return found
      })
      await page.mouse.move(0, 0)
      assert.equal(await fold.evaluate((found) => getComputedStyle(found).backgroundColor), accent, '聞いているあいだの口は、主題の色で塗る')
      await shot(page, `user-popup-${width}`)
      await popup.waitFor({ state: 'detached' })

      // 止めたあとに、開き直した小窓には、置く先の要素が無い（「…」の口より前に、絶対配置の箱が無い）
      await setBroadcasting(page, bob.id, false)
      await avatar.hover()
      await popup.locator('button:has(i.ti-dots)').waitFor()
      await page.waitForTimeout(500)
      assert.equal(await popup.locator('interactive-ui-surface').count(), 0)
      assert.equal(await popup.evaluate((box) => [...box.querySelectorAll('div')].filter((found) => found.style.position === 'absolute' && found.style.right === '76px').length), 0, '置く先の要素を包む箱も、無い')
      assertClean()
    })

    test('ホストが描く、利用者のページの頭: モゴモゴ中でない人の所には、置く先の要素が無い。自分のページの頭には、モゴモゴのページへのリンク（押すと、読み込み直さずに移る）。聞くだけの人の、自分のページには、出ない', async (t) => {
      const bob = await withBob(['bob'])
      const { page, assertClean } = await openClient(t, width, '/@carol', bob.fake)
      await page.locator(`${USER_HEADER} button.menu`).waitFor()
      await eventually(() => fakeRequests(page), BOOT, 'プラグインが、起動し終わる')
      await page.waitForTimeout(500)
      assert.deepEqual(await childrenOf(page, USER_HEADER), ['button.menu', 'button._button'], '「…」と、フォローの口だけ')
      assertClean()

      // 人ごとに、新しく開く（同じページで、文書を開き直すと、ブラウザーが、手元に残したスクリプトを使い回して、配る道具の数えが、回ごとに変わる）
      const own = await openClient(t, width, `/@${USER}`, bob.fake)
      const link = own.page.locator(USER_HEADER).getByRole('link', { name: T.mogomogo, exact: true })
      await link.waitFor()
      assert.deepEqual(await childrenOf(own.page, USER_HEADER), ['置く先', 'button.menu'])
      assert.deepEqual(await link.evaluate((found) => [found.getAttribute('href'), found.getAttribute('title'), found.querySelectorAll('i.ti-microphone').length]), [PATH, null, 1])
      await hint(own.page, link, T.options)
      await shot(own.page, `user-header-own-${width}`)
      await own.page.evaluate(() => { Reflect.set(globalThis, 'stayedInClient', true) })
      await link.click()
      await eventually(async () => new URL(own.page.url()).pathname, PATH)
      await button(own.page, T.start).waitFor()
      assert.equal(await own.page.evaluate(() => Reflect.get(globalThis, 'stayedInClient')), true, '文書は、読み込み直されていない')
      own.assertClean()

      const limited = await openClient(t, width, `/@${USER}`, { ...bob.fake, availability: { speak: false, listen: true } })
      await limited.page.locator(`${USER_HEADER} button.menu`).waitFor()
      await eventually(async () => (await fakeRequests(limited.page)).includes('mogomogo/users'), true, 'プラグインが、起動し終わる')
      await limited.page.waitForTimeout(500)
      assert.deepEqual(await childrenOf(limited.page, USER_HEADER), ['button.menu'], '聞くだけの人の、自分のページの頭には、何も置かない')
      limited.assertClean()
    })

    test('ホストが描く、管理の利用者のページ（管理者）: モゴモゴ中でない人のページには、置く先の要素が無い。始めたことが届くと、読み込み直さずに、凍結のスイッチの下に、止める口（本家の、隣の口と、同じ形。太字で、誤りの色）。押すと、確かめの窓。キャンセルなら、要求は無い。OK なら、admin/mogomogo/stop を送り、済んだ印のあと、置く先の要素ごと、消える', async (t) => {
      const bob = await withBob([])
      const { page, assertClean } = await openClient(t, width, `/admin/user/${bob.id}`, { ...bob.fake, moderator: true }, { user: 'admin', reads: ADMIN_READS })
      const stop = page.locator(MODERATION).getByRole('button', { name: T.stopAsModerator, exact: true })
      await page.locator(MODERATION).getByText(RESET_PASSWORD).waitFor()
      assert.deepEqual([(await moderationRows(page)).slice(0, 2), (await moderationRows(page)).includes('置く先')], [['スイッチ', '口の行'], false], 'モゴモゴ中でない人の所には、置く先の要素が無い（凍結のスイッチの次は、パスワードのリセットの行）')
      await page.evaluate(() => { Reflect.set(globalThis, 'stayedInClient', true) })

      await setBroadcasting(page, bob.id, true)
      await stop.waitFor()
      assert.deepEqual((await moderationRows(page)).slice(0, 3), ['スイッチ', '置く先', '口の行'], '凍結のスイッチの下、パスワードのリセットの行の上')
      const reset = page.locator(MODERATION).locator('button').filter({ hasText: RESET_PASSWORD })
      /** @param {import('playwright-core').Locator} found 口の、計算された見た目 */
      const lookOf = (found) => found.evaluate((element) => {
        const style = getComputedStyle(element)
        return { height: Math.round(element.getBoundingClientRect().height * 10) / 10, padding: style.padding, radius: style.borderTopLeftRadius, size: style.fontSize, minWidth: style.minWidth, background: style.backgroundColor, border: `${style.borderTopWidth} ${style.borderTopStyle}` }
      })
      assert.deepEqual(await lookOf(stop), await lookOf(reset), '隣の、本家の口（MkButton inline）と、同じ形')
      assert.deepEqual(await stop.evaluate((found) => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--MI_THEME-error)'
        document.body.append(probe)
        const error = getComputedStyle(probe).color
        probe.remove()
        return [(found.textContent ?? '').replace(/[\uE000-\uF8FF]/gu, '').trim(), found.querySelectorAll('i.ti-microphone-off').length, getComputedStyle(found).fontWeight, getComputedStyle(found).color === error]
      }), [T.stopAsModerator, 1, '700', true], '絵と名前。太字で、誤りの色（本家の MkButton の danger）')
      const gaps = await page.locator(MODERATION).evaluate((box) => {
        const rows = [...box.children].map((child) => child.getBoundingClientRect())
        return [Math.round((rows[1].top - rows[0].bottom) * 10) / 10, Math.round((rows[2].top - rows[1].bottom) * 10) / 10]
      })
      assert.equal(gaps[0], gaps[1], '行のあいだは、並びのもの（上と下で、同じ）')
      await shot(page, `admin-user-${width}`)

      const window = page.getByRole('dialog', { name: T.stopAsModerator, exact: true })
      await stop.click()
      await window.getByText(T.stopAsModeratorConfirm, { exact: true }).waitFor()
      await window.getByRole('button', { name: 'キャンセル', exact: true }).click()
      await window.waitFor({ state: 'hidden' })
      assert.deepEqual(await fakeRequests(page), BOOT, 'キャンセルなら、要求は無い')
      await stop.click()
      await window.getByRole('button', { name: 'OK', exact: true }).click()
      await window.getByRole('img', { name: '完了' }).waitFor()
      await eventually(() => fakeRequests(page), [...BOOT, 'admin/mogomogo/stop'])
      await eventually(async () => (await moderationRows(page)).includes('置く先'), false, '止めた人の所には、置く先の要素が無い（済んだ印が閉じたあと）')
      assert.equal(await page.evaluate(() => Reflect.get(globalThis, 'stayedInClient')), true, '文書は、読み込み直されていない')
      assertClean()
    })

    test('ホストが描く、管理の利用者のページ: モデレーターでも管理者でもないと、インフラ層が答える利用者には、モゴモゴ中の人のページでも、置く先の要素が無い（操作が、許されていない）。プラグインが載っていないときも、ページは、そのまま出る', async (t) => {
      const bob = await withBob(['bob'])
      const ordinary = await openClient(t, width, `/admin/user/${bob.id}`, { ...bob.fake, moderator: false }, { user: 'admin', reads: ADMIN_READS })
      await ordinary.page.locator(MODERATION).getByText(RESET_PASSWORD).waitFor()
      await eventually(() => fakeRequests(ordinary.page), BOOT)
      assert.deepEqual((await moderationRows(ordinary.page)).slice(0, 2), ['スイッチ', '口の行'])
      ordinary.assertClean()

      // 偽の選択肢に、書いていなければ、入口のファイルは、ホストの利用者（ホストの口 user() の isAdmin・isModerator）から決める: 管理者には、止める口が出る
      const byHost = await openClient(t, width, `/admin/user/${bob.id}`, bob.fake, { user: 'admin', reads: ADMIN_READS })
      await byHost.page.locator(MODERATION).getByRole('button', { name: T.stopAsModerator, exact: true }).waitFor()
      byHost.assertClean()

      const bare = await openClient(t, width, `/admin/user/${bob.id}`, {}, { user: 'admin', reads: ADMIN_READS, plugin: false })
      await bare.page.locator(MODERATION).getByText(RESET_PASSWORD).waitFor()
      assert.deepEqual((await moderationRows(bare.page)).slice(0, 2), ['スイッチ', '口の行'])
      assert.deepEqual(bare.pageErrors.map(hide), [])
    })

    test('ウィジェット: 「ウィジェットを編集」の一覧に、名前が出て、足すと、本家の枠（題の帯に、絵・題・ページへのリンク）の中に、モゴモゴ中の人の行が出る。行から聞けて、どのページにも残る面が出る。右クリックのメニュー・設定（題の帯を隠す・高さ）・並べ替え・外すが、本家のウィジェットと同じに効く。置いても、要求は、起動の 2 つのまま', async (t) => {
      const { page, assertClean } = await openClient(t, width, '/')
      await eventually(() => fakeRequests(page), BOOT, 'プラグインが、起動し終わる')
      await editWidgets(page, width)
      await page.locator('[data-testid="widget-select"] [tabindex="0"]').click()
      await page.getByText(T.mogomogoingUsers, { exact: true }).last().click()
      await page.locator('[data-testid="widget-add"]').click()
      const containers = page.locator('[data-testid="customize-container"]')
      await eventually(async () => [await containers.count(), await containers.first().locator(WIDGET).count()], [4, 1], '足したウィジェットは、並びの先頭（本家と同じ）。編集の箱（取っ手・設定の口・外す口）の中に、枠ごと入る')
      assert.deepEqual(await savedWidgets(page), [WIDGET_NAME, 'calendar', 'notifications', 'trends'])

      // 並べ替え: 本家の、取っ手の箱を、次のウィジェットの下へ、引く
      // 本家の MkDraggable は、引き始めて 10 ミリ秒あとに、落とす所（相手の、上の半分・下の半分）を出す。下の半分に落とすと、その後ろへ入る
      const [from, to] = await Promise.all([containers.first().boundingBox(), containers.nth(1).boundingBox()])
      if (from === null || to === null) throw new Error('編集の箱が、ありません')
      await page.mouse.move(from.x + 60, from.y + 16)
      await page.mouse.down()
      await page.mouse.move(from.x + 70, from.y + 30, { steps: 3 })
      await page.waitForTimeout(200)
      await page.mouse.move(to.x + 60, to.y + to.height - 8, { steps: 5 })
      await page.waitForTimeout(200)
      await page.mouse.move(to.x + 62, to.y + to.height - 8)
      await page.mouse.up()
      await eventually(async () => (await savedWidgets(page)).indexOf(WIDGET_NAME), 1, '引くと、並びが替わって、保存される')
      await page.getByText(EXIT_EDIT).first().click()

      const widget = page.locator(WIDGET)
      await widget.getByRole('button', { name: T.prickEars, exact: true }).first().waitFor()
      const framed = () => widget.evaluate((panel) => {
        const header = panel.querySelector(':scope > header')
        const link = header?.querySelector('a[href]')
        const text = (/** @type {Element | null | undefined} */ element) => (element?.textContent ?? '').replace(/[\uE000-\uF8FF]/gu, '').trim()
        return { title: text(header), icon: header?.querySelector('i')?.className ?? null, link: link == null ? null : [link.getAttribute('href'), link.getAttribute('aria-label'), link.querySelector('i')?.className], height: Math.round(panel.getBoundingClientRect().height) }
      })
      assert.deepEqual(await framed(), { title: T.mogomogoingUsers, icon: 'ti ti-microphone', link: ['/mogomogo', T.mogomogo, 'ti ti-arrow-right'], height: 300 }, '題の帯（絵・題・ページへのリンク）と、既定の高さ')
      const rows = () => widget.locator('interactive-ui-surface .mk-row').evaluateAll((found) => found.map((row) => (row instanceof HTMLElement ? row.innerText : '').replace(/\s+/g, ' ').trim()))
      assert.deepEqual(await rows(), [`ゆずはら @yuzuhara ${T.prickEarsShort}`, `ぽぽ @popo ${T.prickEarsShort}`])
      assert.deepEqual(await fakeRequests(page), BOOT, '置いても、要求は、増えない')
      await shot(page, `widget-${width}`)

      // 行から聞く → どのページにも残る面 → やめる
      const yuzu = widget.locator('.mk-row').filter({ hasText: 'ゆずはら' })
      await yuzu.getByRole('button', { name: T.prickEars, exact: true }).click()
      await yuzu.getByRole('button', { name: T.foldEars, exact: true }).waitFor()
      await page.locator(PLAYER).getByRole('slider').waitFor()
      await yuzu.getByRole('button', { name: T.foldEars, exact: true }).click()
      await yuzu.getByRole('button', { name: T.prickEars, exact: true }).waitFor()
      await eventually(() => page.locator(PLAYER).getByRole('slider').count(), 0, 'やめると、面は消える')
      // 口は、やめた時に、すぐ替わる。要求は、そのあとに出る
      await eventually(() => fakeRequests(page), [...BOOT, 'i/registry/get-all', 'mogomogo/config', 'mogomogo/listen/start', 'mogomogo/listen/stop'])

      // 中身の上の、右クリックは、ホストのメニュー（ウィジェットの名前と、設定）。こちらの、読み直すメニューは、出ない
      await widget.locator('.mk-row-name').first().click({ button: 'right' })
      const settings = page.getByText(SETTINGS, { exact: true }).last()
      await settings.waitFor()
      assert.equal(await widget.locator('interactive-ui-surface [popover]:popover-open').count(), 0)
      await settings.click()
      // 設定の窓: 題は、ウィジェットの名前。「ヘッダーを表示」を切って、高さを変える
      const dialog = page.locator('div:has(> ._modalBg)').last()
      await dialog.getByText(SHOW_HEADER, { exact: true }).waitFor()
      assert.equal(await dialog.getByText(T.mogomogoingUsers, { exact: true }).count() >= 1, true, '設定の窓の題と、見本の題の帯')
      await dialog.getByText(SHOW_HEADER, { exact: true }).click()
      await dialog.locator('input[type="number"]').fill('200')
      await dialog.getByText(DONE, { exact: false }).first().click()
      // 窓の中の見本（同じウィジェットの、もう 1 つ）が、窓ごと消えるまで
      await eventually(() => page.locator(WIDGET).count(), 1, '設定の窓が閉じる')
      await eventually(async () => [await widget.locator(':scope > header').count(), Math.round((await widget.boundingBox())?.height ?? 0)], [0, 200], '題の帯が消えて、高さが替わる')
      assert.deepEqual(await rows(), [`ゆずはら @yuzuhara ${T.prickEarsShort}`, `ぽぽ @popo ${T.prickEarsShort}`], '中身は、そのまま')

      // 外す
      await editWidgets(page, width)
      await containers.filter({ has: page.locator(WIDGET) }).locator('[data-testid="customize-container-remove"]').click()
      await eventually(async () => [await page.locator(WIDGET).count(), await savedWidgets(page)], [0, ['calendar', 'notifications', 'trends']])
      await eventually(() => fakeRequests(page), [...BOOT, 'i/registry/get-all', 'mogomogo/config', 'mogomogo/listen/start', 'mogomogo/listen/stop'], '設定・並べ替え・外すでも、要求は、増えない')
      assertClean()
    })

    test('ウィジェットの場面: サーバーで無効（置いてあっても、出ない。一覧にも、出ない。編集のときは、ホストの、代わりの枠）・聞けない人（置いてあっても、出ない。一覧にも、出ない。並びからは、消えない）・聞くだけの人（出て、聞ける）・0 件', async (t) => {
      /** @param {Record<string, unknown>} fake @returns {Promise<{ page: Page, assertClean: () => void, widget: import('playwright-core').Locator }>} ウィジェットを置いて開いた画面 */
      const placed = async (fake) => {
        const opened = await openClient(t, width, '/', fake)
        await saveWidget(opened.page, WIDGET_NAME)
        if (width < 500) await opened.page.locator('button:has(i.ti-apps)').first().click()
        const widget = opened.page.locator(WIDGET)
        await widget.waitFor()
        return { ...opened, widget }
      }
      /** @param {import('playwright-core').Locator} widget @param {string} text @returns {Promise<string[]>} その文の、揃え・文字の大きさ（箱の文字との比）・濃さ（祖先の分も掛けたもの）・背景・絵が見えているか */
      const looksOf = (widget, text) => widget.getByText(text, { exact: true }).evaluate((found) => {
        const base = parseFloat(getComputedStyle(found.getRootNode() instanceof ShadowRoot ? /** @type {ShadowRoot} */ (found.getRootNode()).host : document.body).fontSize)
        let opacity = 1
        let background = 'none'
        for (let holder = /** @type {Element | null} */ (found); holder !== null && !holder.classList.contains('mk-widget'); holder = holder.parentElement) {
          opacity *= Number(getComputedStyle(holder).opacity)
          if (getComputedStyle(holder).backgroundColor !== 'rgba(0, 0, 0, 0)') background = 'painted'
        }
        const box = found.closest('.mk-info, .mk-result')
        const pictures = [...(box?.querySelectorAll('i, svg, img') ?? [])].filter((picture) => picture.getClientRects().length > 0).length
        return [getComputedStyle(found).textAlign, String(Math.round(parseFloat(getComputedStyle(found).fontSize) / base * 100) / 100), String(Math.round(opacity * 100) / 100), background, `絵 ${pictures}`]
      })
      // サーバーで無効（ホストが、プラグインを起こさない）: 置いてあるウィジェットは、出ない。「ウィジェットを編集」の一覧にも、名前が出ない（元の MkWidgets.vue）。並びからは、消えない。
      // 編集のときは、ホストの、代わりの枠（プラグインが載っていないときと、同じ）になり、外せる
      const disabled = await openClient(t, width, '/', {}, { disabledPlugins: ['mogomogo'] })
      await saveWidget(disabled.page, WIDGET_NAME)
      if (width < 500) await disabled.page.locator('button:has(i.ti-apps)').first().click()
      await disabled.page.locator('[data-testid="widget-edit"]').waitFor()
      await disabled.page.waitForTimeout(1_000)
      assert.equal(await disabled.page.locator(WIDGET).count(), 0, '使えないサーバーでは、置いてあるウィジェットを、出さない')
      assert.deepEqual(await savedWidgets(disabled.page), [WIDGET_NAME, 'calendar', 'notifications', 'trends'], '並びからは、消えない')
      await shot(disabled.page, `widget-disabled-${width}`)
      await editWidgets(disabled.page, width)
      const containers = disabled.page.locator('[data-testid="customize-container"]')
      await eventually(() => containers.count(), 4, '編集のときは、代わりの枠が 1 つ増える')
      assert.deepEqual(await containers.first().locator('._panel').evaluate((panel) => (panel instanceof HTMLElement ? panel.innerText : '').replace(/[\uE000-\uF8FF]/gu, '').split('\n').map((line) => line.trim()).filter((line) => line !== '')),
        ['プラグイン', '利用できません', 'mogomogo.broadcasters'])
      const titled = () => disabled.page.getByText(T.mogomogoingUsers, { exact: true }).count()
      await disabled.page.locator('[data-testid="widget-select"] [tabindex="0"]').click()
      await disabled.page.getByText('カレンダー', { exact: true }).last().waitFor()
      assert.equal(await titled(), 0, '選ぶ一覧に、名前が出ない')
      disabled.assertClean()
      // 聞けない人（どちらも出来ない・話すだけ）: 置いてあるウィジェットは、出ない。「ウィジェットを編集」の一覧にも、名前が出ない（元の MkWidgets.vue の canListen）。並びからは、消えない
      for (const availability of [{ speak: false, listen: false }, { speak: true, listen: false }]) {
        const hidden = await openClient(t, width, '/', { availability })
        await saveWidget(hidden.page, WIDGET_NAME)
        if (width < 500) await hidden.page.locator('button:has(i.ti-apps)').first().click()
        await hidden.page.locator('[data-testid="widget-edit"]').waitFor()
        await hidden.page.waitForTimeout(1_000)
        assert.equal(await hidden.page.locator(WIDGET).count(), 0, `聞けない人（${JSON.stringify(availability)}）には、置いてあるウィジェットを、出さない`)
        assert.deepEqual(await savedWidgets(hidden.page), [WIDGET_NAME, 'calendar', 'notifications', 'trends'], '並びからは、消えない')
        await editWidgets(hidden.page, width)
        await eventually(() => hidden.page.locator('[data-testid="customize-container"]').count(), 4, '編集のときは、枠ごと出る（外せる）')
        const named = () => hidden.page.getByText(T.mogomogoingUsers, { exact: true }).count()
        const before = await named()
        await hidden.page.locator('[data-testid="widget-select"] [tabindex="0"]').click()
        await hidden.page.getByText('カレンダー', { exact: true }).last().waitFor()
        assert.equal(await named(), before, '選ぶ一覧に、名前が出ない')
        hidden.assertClean()
      }
      const listenOnly = await placed({ availability: { speak: false, listen: true } })
      await listenOnly.widget.getByText('ゆずはら', { exact: true }).waitFor()
      assert.equal(await listenOnly.widget.getByRole('button').count(), 2, '聞くだけの人には、出て、行に、聞く口が在る')
      listenOnly.assertClean()
      const empty = await placed({ broadcasting: [] })
      await empty.widget.getByText(T.noMogomogoingUsers, { exact: true }).waitFor()
      assert.deepEqual(await looksOf(empty.widget, T.noMogomogoingUsers), ['center', '0.9', '0.8', 'none', '絵 0'])
      empty.assertClean()
    })

    test('ウィジェット、プラグインが載っていないとき: 保存された並びに残ったウィジェットは、出ない（ほかのウィジェットは、そのまま出る）。並びからは、消えない。編集のときは、ホストの、代わりの枠（「プラグイン」「利用できません」と、名前）になり、設定の口を押しても、何も起きず、外せる。ページの誤りは、無い', async (t) => {
      const { page, pageErrors } = await openClient(t, width, '/', {}, { plugin: false })
      await saveWidget(page, WIDGET_NAME)
      const edit = page.locator('[data-testid="widget-edit"]')
      if (width < 500) await page.locator('button:has(i.ti-apps)').first().click()
      await edit.waitFor()
      await page.waitForTimeout(1_000)
      // 本家の 3 つは、出ている（本家の MkContainer の根）。残ったウィジェットは、出ない（要素も、無い）
      const shown = () => edit.locator('xpath=..').evaluate((column) => [column.querySelectorAll('._panel').length, [...column.querySelectorAll('*')].filter((element) => element.localName.startsWith('widget-')).length])
      assert.deepEqual(await shown(), [3, 0])
      assert.deepEqual(await savedWidgets(page), [WIDGET_NAME, 'calendar', 'notifications', 'trends'], '並びからは、消えない（プラグインが戻れば、また出る）')
      await shot(page, `widget-without-plugin-${width}`)
      await edit.click()
      const containers = page.locator('[data-testid="customize-container"]')
      await eventually(() => containers.count(), 4, '編集のときは、代わりの枠が 1 つ増える')
      const leftover = containers.first()
      assert.deepEqual(await leftover.locator('._panel').evaluate((panel) => [(panel instanceof HTMLElement ? panel.innerText : '').replace(/[\uE000-\uF8FF]/gu, '').split('\n').map((line) => line.trim()).filter((line) => line !== ''), panel.getBoundingClientRect().height > 60]),
        [['プラグイン', '利用できません', 'mogomogo.broadcasters'], true], '何のウィジェットかが分かる、高さのある箱（設定の口・外す口が、次のウィジェットの口と重ならない）')
      await shot(page, `widget-without-plugin-edit-${width}`)
      // 設定の口: 設定できるものが無いので、何も起きない（窓も、誤りも、出ない）
      await leftover.locator('button:has(i.ti-settings)').click()
      await page.waitForTimeout(300)
      assert.equal(await page.locator('div:has(> ._modalBg)').filter({ hasText: SHOW_HEADER }).count(), 0)
      await leftover.locator('[data-testid="customize-container-remove"]').click()
      await eventually(async () => [await containers.count(), await savedWidgets(page)], [3, ['calendar', 'notifications', 'trends']], '外せる')
      assert.deepEqual(pageErrors.map(hide), [])
    })

    test('ログインしていないとき: モゴモゴ中の人のページの頭にも、置く先の要素は無い（ホストが、置き場所を作らない）', async (t) => {
      const bob = await withBob(['bob'])
      const { page, pageErrors } = await openClient(t, width, '/@bob', bob.fake, { guest: true })
      await page.locator(`${USER_HEADER} button.menu`).waitFor()
      await page.waitForTimeout(1_500)
      assert.deepEqual([(await childrenOf(page, USER_HEADER)).includes('置く先'), await page.locator(`${USER_HEADER} interactive-ui-surface`).count()], [false, 0])
      assert.deepEqual(pageErrors.map(hide), [])
    })

    test('場面: 0 件。プラグインは起きているのに、サーバーが、モゴモゴを断る（始めると、誤りの窓）', async (t) => {
      const empty = await openClient(t, width, PATH, { broadcasting: [] })
      await eventually(async () => (await lines(empty.page)).includes(T.noMogomogoingUsers), true)
      await shot(empty.page, `empty-${width}`)
      empty.assertClean()
      const refused = await openClient(t, width, PATH, { enabled: false })
      await button(refused.page, T.start).click()
      await refused.page.locator(`${SURFACE} dialog[open]`).getByText(T.disabled).waitFor()
      assert.deepEqual(await fakeRequests(refused.page), ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start'])
      refused.assertClean()
    })

    test('サーバーで、モゴモゴを切る（文書に埋まった meta の clientOptions.interactiveUi.disabled）: ホストは、モゴモゴを起こさない。ナビゲーションの項目・アバターの印・どのページにも残る面・ウィジェットが、初めから無く、経路には、ホストの知らせのページ。モゴモゴの要求は 0（束も、読み込まれない）。「いま、有効にできるか」も、訊かれない。お気に入りは、動く', async (t) => {
      // 起きていれば、bob のアバターに印が出て、頭に口が出る場面
      const bob = await withBob(['bob'])
      const { page, assertClean, delivered } = await openClient(t, width, '/', bob.fake, { disabledPlugins: ['mogomogo'] })
      await page.locator(HOST_AVATAR).first().waitFor()
      await page.waitForTimeout(1_500)
      assert.deepEqual(await hostMarks(page).then(({ containers }) => containers), 0, 'アバターの印の、置く先の要素は、無い')
      assert.equal(await page.locator(PLAYER).count(), 0, 'どのページにも残る面は、無い')
      assert.equal(await page.evaluate(() => typeof Reflect.get(globalThis, 'interactiveUiMogomogoFake')), 'undefined', '起こす口は、呼ばれていない（偽のインフラ層も、作られていない）')
      const served = () => [...new Set(delivered.plugin)]
      assert.deepEqual([served().includes('/interactive-ui/app/mogomogo/plugin.js'), served().filter((path) => path.startsWith('/interactive-ui/app/mogomogo/') && path !== '/interactive-ui/app/mogomogo/plugin.js' && !path.endsWith('/texts.js') && !path.endsWith('/texts.imported.js'))],
        [true, []], '読み込まれるのは、記述と文言だけ（宣言・インフラ層は、読み込まれない）')
      // ナビゲーション: 「もっと！」の窓に、ほかの項目は出ていて、モゴモゴの項目は、無い
      if (width < 500) await page.locator('button:has(i.ti-menu-2)').first().click()
      await page.getByText(MORE).first().click()
      await page.locator('a[href="/announcements"]').first().waitFor()
      assert.equal(await page.locator(`a[href="${PATH}"]`).count(), 0)
      await page.keyboard.press('Escape')
      // 経路: ホストの、知らせのページ（題と絵は、プラグインの記述のもの。文は、ホストの文「このサーバーでは{name}が有効になっていません」の、注意の箱。{name} は、記述の表示名 = 元の文と、同じ文になる）。本家の「見つかりません」では、ない
      await page.goto(`${ORIGIN}${PATH}`)
      await page.locator('div:has(> i.ti-alert-triangle)').filter({ hasText: new RegExp(`^このサーバーでは${T.mogomogo}が有効になっていません$`, 'u') }).waitFor()
      assert.equal(`このサーバーでは${T.mogomogo}が有効になっていません`, T.disabled, '元の文と、同じ')
      await page.waitForFunction((title) => document.title.startsWith(title), T.mogomogo, { timeout: 15_000 })
      assert.deepEqual([await page.locator(SURFACE).count(), await page.getByText('指定されたURLに該当するページはありませんでした。').count(), await page.locator('i.ti-microphone').count() > 0], [0, 0, true], 'こちらの面も、本家の「見つかりません」も、無い。題の帯に、記述の絵')
      assert.equal(await page.evaluate(() => typeof Reflect.get(globalThis, 'interactiveUiMogomogoFake')), 'undefined', '知らせのページを開いても、起こす口は、呼ばれない')
      // 利用者のページの頭: 口の、置く先の要素は、無い
      await page.goto(`${ORIGIN}/@bob`)
      await page.locator(`${USER_HEADER} button.menu`).waitFor()
      await page.waitForTimeout(1_000)
      assert.equal((await childrenOf(page, USER_HEADER)).includes('置く先'), false)
      // お気に入りは、起きている（ページは、こちらの面）
      await page.goto(`${ORIGIN}/my/favorites`)
      await page.locator(SURFACE).waitFor()
      assert.equal(await page.evaluate(() => typeof Reflect.get(globalThis, 'interactiveUiMogomogoFake')), 'undefined')
      assert.deepEqual(await page.evaluate(() => Reflect.get(globalThis, 'interactiveUiUsableAsked')), [], '「いま、有効にできるか」は、訊かれていない（訊くのは、管理の画面だけ）')
      assertClean()
    })

    test('場面: ロールの決まりで、聞くだけ・使えない・話すだけ（できないことの知らせは、どちらも出来ない人にだけ。話す節は、話せる人に、モゴモゴ中の人の節は、聞ける人にだけ）', async (t) => {
      const listenOnly = await openClient(t, width, PATH, { availability: { speak: false, listen: true } })
      await eventually(async () => (await lines(listenOnly.page)).slice(4), [T.mogomogoingUsers, 'ゆずはら', '@yuzuhara', T.prickEarsShort, 'ぽぽ', '@popo', T.prickEarsShort])
      await shot(listenOnly.page, `listen-only-${width}`)
      listenOnly.assertClean()
      const notAvailable = await openClient(t, width, PATH, { availability: { speak: false, listen: false } })
      await eventually(async () => (await lines(notAvailable.page)).slice(4), [T.notAvailableForThisAccount])
      await shot(notAvailable.page, `not-available-${width}`)
      notAvailable.assertClean()
      const speakOnly = await openClient(t, width, PATH, { availability: { speak: true, listen: false } })
      await button(speakOnly.page, T.start).waitFor()
      await speakOnly.page.waitForTimeout(500)
      const shown = (await lines(speakOnly.page)).slice(4)
      assert.deepEqual([shown[0], shown.at(-1), shown.includes(T.mogomogoingUsers), shown.includes('ゆずはら')], [T.options, T.start, false, false])
      await shot(speakOnly.page, `speak-only-${width}`)
      speakOnly.assertClean()
    })

    test('場面: モノラルの入力の機器で配信中（送るチャンネルの選びは「モノラル」1 つだけで、選んである。止めると、4 つに戻る。元の pages/mogomogo.vue の isMonoInput）', async (t) => {
      const { page, assertClean } = await openClient(t, width, PATH, { savedDeviceId: 'mic-built-in' })
      const group = page.getByRole('radiogroup', { name: T.channelMode })
      const count = () => group.getByRole('radio').count()
      await button(page, T.start).waitFor()
      await eventually(count, 4)
      await button(page, T.start).click()
      await button(page, T.stop).waitFor()
      await eventually(count, 1)
      assert.equal(await group.getByRole('radio', { name: T.channelModeMonoInput, exact: true }).isChecked(), true)
      await button(page, T.stop).click()
      await button(page, T.start).waitFor()
      await eventually(count, 4)
      assertClean()
    })
  })
}

/**
 * 吹き出しは、ブラウザーの title ではなく、本家の吹き出し（v-tooltip と同じ箱）で出る。乗せて、文が出るのを見て、離して、消えるのを待つ
 * @param {import('playwright-core').Page} page @param {import('playwright-core').Locator} target @param {string} text
 */
async function hint(page, target, text) {
  const shown = page.getByText(text, { exact: true }).filter({ visible: true })
  const before = await shown.count()
  await target.hover()
  await eventually(() => shown.count(), before + 1, '吹き出し')
  await page.mouse.move(0, 0)
  await eventually(() => shown.count(), before, '離すと消える')
}

describe('起動の門: お気に入りを切る・起こせないプラグインが混ざる・古い形の入口（幅 1280）', { skip: SKIP }, () => {
  const width = 1280
  /** @param {Page} page モゴモゴが、起きている（ページに、始める口が出る） */
  const mogomogoWorks = async (page) => {
    await page.goto(`${ORIGIN}${PATH}`)
    await button(page, T.start).waitFor()
  }
  /** @param {Page} page お気に入りが、起きている（お気に入りのページが、こちらの面） */
  const favoriteWorks = async (page) => {
    await page.goto(`${ORIGIN}/my/favorites`)
    await page.locator(SURFACE).waitFor()
  }

  test('サーバーで、お気に入りを切る: お気に入りのページと、ノートのメニューの項目は、本家のものに戻る（こちらの束は、読み込まれない）。モゴモゴは、動く', async (t) => {
    const { page, assertClean, delivered } = await openClient(t, width, '/my/favorites', {}, { disabledPlugins: ['favorite'] })
    // 本家のページ: 題の帯が出て、こちらの面は、無い
    await page.waitForFunction(() => document.title.startsWith('お気に入り'), null, { timeout: 15_000 })
    await page.waitForLoadState('networkidle', { timeout: 15_000 })
    assert.equal(await page.locator(SURFACE).count(), 0, 'お気に入りのページは、本家のもの')
    assert.deepEqual([...new Set(delivered.plugin)].filter((path) => path.startsWith('/interactive-ui/app/favorite/') && !path.endsWith('/plugin.js') && !path.endsWith('/texts.js')), [], '読み込まれるのは、記述と文言だけ')
    // ノートのメニュー: 本家の項目が出る（ホストは、項目を出す関数を、登録されていない）
    await page.goto(`${ORIGIN}/`)
    await page.locator('article footer button:has(i.ti-dots)').first().click()
    await page.getByRole('menu').getByRole('menuitem').filter({ hasText: /^お気に入り(解除)?$/ }).waitFor()
    await page.keyboard.press('Escape')
    await mogomogoWorks(page)
    assert.deepEqual(await page.evaluate(() => Reflect.get(globalThis, 'interactiveUiUsableAsked')), [], '起動のとき・ページを開いたときに、「いま、有効にできるか」は、訊かれない')
    assertClean()
  })

  test('起こす口が投げるプラグインが、並びの先頭に在っても、お気に入りと、モゴモゴは、起きる', async (t) => {
    const { page, assertClean, consoleErrors } = await openClient(t, width, '/', {}, { entry: 'test-browser/page/pluginsHostedBroken.js' })
    await eventually(() => fakeRequests(page), BOOT, 'プラグインが、起動し終わる')
    await mogomogoWorks(page)
    await favoriteWorks(page)
    assert.equal(consoleErrors.some((text) => text.includes('Failed to launch interactive-ui plugin') && text.includes('broken')), true, `ホストは、投げたわけを、残す: ${consoleErrors.join(' / ')}`)
    assertClean()
  })

  test('古い形の入口（並びを出さず、起こす口 1 つだけ）でも、お気に入りと、モゴモゴは、起きる（切った名前の記録は、効かない）', async (t) => {
    const { page, assertClean } = await openClient(t, width, '/', {}, { entry: 'test-browser/page/pluginsHostedLegacy.js', disabledPlugins: ['mogomogo'] })
    await eventually(() => fakeRequests(page), BOOT, 'プラグインが、起動し終わる')
    await mogomogoWorks(page)
    await favoriteWorks(page)
    assertClean()
  })
})

/** ホストの storage の置き場（アカウントのレジストリ） */
const SCOPE = Object.freeze(['client', 'interactiveUi'])
/** 利用者の「設定 → プラグイン」 */
const SETTINGS_PATH = '/settings/plugin'

describe('利用者ごとの設定（本家の「設定 → プラグイン」の、モゴモゴの節。保存は、本物のレジストリ）', { skip: SKIP }, () => {
  /** @returns {Promise<Record<string, unknown>>} いま保存されている値（API で、じかに読む） */
  const registry = async () => /** @type {Record<string, unknown>} */ (await callAs(USER)('i/registry/get-all', { scope: SCOPE }))
  const forget = async () => {
    if (Object.hasOwn(await registry(), 'mogomogo')) await callAs(USER)('i/registry/remove', { scope: SCOPE, key: 'mogomogo' })
  }
  /** @param {Page} page @returns {Promise<string[]>} 折りたたみの「題／右の要約」 */
  const folders = (page) => page.locator(`${SURFACE} .mk-folder-header`).evaluateAll((headers) => headers.map((header) => `${header.querySelector('.mk-folder-label')?.textContent?.trim()}／${header.querySelector('.mk-folder-suffix')?.textContent?.trim()}`))
  /** @param {Page} page @param {string} title @returns その題の折りたたみ */
  const folder = (page, title) => page.locator(`${SURFACE} .mk-settings-folder`).filter({ has: page.locator('.mk-folder-label', { hasText: title }) })
  /** @param {Page} page @returns {string[]} この後、そのページが、置き場へ送る要求の名前を、足していく並び */
  const storageRequests = (page) => {
    /** @type {string[]} */
    const sent = []
    page.on('request', (request) => {
      const name = new URL(request.url()).pathname.slice('/api/'.length)
      if (name.startsWith('i/registry/') && (request.postData() ?? '').includes('"interactiveUi"')) sent.push(name)
    })
    return sent
  }
  const DEFAULTS = [`${T.reminder}／15分ごと`, `${T.statusNotification}／有効`]

  test('何も保存していなければ、既定で出る。変えると、読み込み直しにも、別に開いたクライアントにも届く。範囲の外は、保存しない。起動からは、読まない', async (t) => {
    await forget()
    t.after(forget)
    const writes = { reads: ['i/registry/set'] }
    // 起動の要求も数えるために、開いたあと、プラグインが起きるのを待ってから、読み込み直して、数える
    const started = (/** @type {Page} */ page) => page.waitForFunction(() => Reflect.get(globalThis, 'interactiveUiMogomogoFake') !== undefined)
    const home = await openClient(t, 1280, '/')
    await started(home.page)
    const atBoot = storageRequests(home.page)
    await home.page.waitForLoadState('networkidle')
    await home.page.reload()
    await started(home.page)
    await home.page.locator('article').first().waitFor()
    await home.page.waitForTimeout(1_000)
    assert.deepEqual(atBoot, [], '起動と、タイムラインでは、置き場を読まない')
    home.assertClean()

    const first = await openClient(t, 1280, SETTINGS_PATH, {}, writes)
    await started(first.page)
    // 読み込みの途中の要求が、済んでから、数え始めて、読み込み直す（途中で捨てた要求は、配り方の数えに残る）
    await first.page.waitForLoadState('networkidle')
    const sent = storageRequests(first.page)
    await first.page.reload()
    await eventually(() => folders(first.page), DEFAULTS)
    assert.equal(await first.page.getByText(T.mogomogo, { exact: true }).count() > 0, true, '節の題')
    assert.equal(await first.page.locator(SURFACE).count(), 1, '設定を持たないプラグイン（お気に入り）に、節は無い')
    const second = await openClient(t, 390, SETTINGS_PATH, {}, writes)
    await eventually(() => folders(second.page), DEFAULTS)

    const reminder = folder(first.page, T.reminder)
    await reminder.locator('.mk-folder-header').click()
    await reminder.locator('.mk-switch-toggle').click()
    const off = [`${T.reminder}／なし`, `${T.statusNotification}／有効`]
    await eventually(() => folders(first.page), off)
    await eventually(() => folders(second.page), off, '別に開いたクライアントに、読み込み直さずに届く')
    await eventually(() => reminder.locator('input[type="number"]').isDisabled(), true)
    await eventually(() => first.page.locator(`${SURFACE} dialog[open]`).count(), 0)

    await reminder.locator('.mk-switch-toggle').click()
    await eventually(() => folders(first.page), DEFAULTS)
    await eventually(() => first.page.locator(`${SURFACE} dialog[open]`).count(), 0)
    const number = reminder.locator('input[type="number"]')
    const save = reminder.getByRole('button', { name: '保存', exact: true })
    await number.fill('0')
    await save.click()
    const alert = first.page.locator(SURFACE).getByRole('alertdialog')
    await alert.waitFor()
    assert.equal((await alert.locator('.mk-window-text').innerText()).trim(), T.reminderIntervalOutOfRange.replace('{min}', '1').replace('{max}', '1440'))
    await alert.getByRole('button', { name: GOT_IT }).click()
    await eventually(() => alert.count(), 0)
    assert.deepEqual(await registry(), { mogomogo: { reminder: true, reminderIntervalMinutes: 15, statusNotification: true } })

    await number.fill('30')
    await save.click()
    const changed = [`${T.reminder}／30分ごと`, `${T.statusNotification}／有効`]
    await eventually(() => folders(first.page), changed)
    await eventually(() => folders(second.page), changed)
    assert.deepEqual(await registry(), { mogomogo: { reminder: true, reminderIntervalMinutes: 30, statusNotification: true } })
    assert.deepEqual(sent.filter((name) => name === 'i/registry/get-all'), ['i/registry/get-all'], '読みは、2 つの設定で分け合って、1 度')

    await first.page.waitForLoadState('networkidle')
    await first.page.reload()
    await eventually(() => folders(first.page), changed, '読み込み直しても、残る')
    first.assertClean()
    second.assertClean()
  })

  test('保存されている値の形が違えば、項目ごとに、既定で出る', async (t) => {
    await forget()
    t.after(forget)
    await callAs(USER)('i/registry/set', { scope: SCOPE, key: 'mogomogo', value: { reminder: 'off', reminderIntervalMinutes: 5000 } })
    const opened = await openClient(t, 390, SETTINGS_PATH)
    await eventually(() => folders(opened.page), DEFAULTS)
    opened.assertClean()
  })

  test('管理者が切ったプラグインに、節は無い。どのプラグインも置かなければ、ページは、本家と同じ', async (t) => {
    /** @param {Page} page @returns {Promise<string>} ページの中身の文字（置き場所の並びが、出そろってから） */
    const content = async (page) => {
      await page.locator('a[href="/settings/plugin/install"]').first().waitFor()
      await page.waitForTimeout(3_000)
      return page.locator('._pageContainer').first().innerText()
    }
    const disabled = await openClient(t, 1280, SETTINGS_PATH, {}, { disabledPlugins: ['mogomogo'] })
    const without = await content(disabled.page)
    assert.equal(await disabled.page.locator(SURFACE).count(), 0)
    assert.equal(without.includes(T.mogomogo), false, without)
    disabled.assertClean()
    const bare = await openClient(t, 1280, SETTINGS_PATH, {}, { plugin: false })
    assert.equal(await content(bare.page), without)
  })
})

/** 通知の Service Worker の範囲（本体の木の kit/misskey/ を、/interactive-ui/ の下で配る） */
const WORKER_SCOPE = '/interactive-ui/kit/misskey/'
/** @param {Page} page @returns {Promise<{ title: string, body: string, tag: string, silent: boolean | null, renotify: boolean, actions: string[], data: any }[]>} ライブラリの Service Worker の登録に、いま出ている通知 */
const shownNotifications = (page) => page.evaluate(async (scope) => {
  const registration = await navigator.serviceWorker.getRegistration(scope)
  return ((await registration?.getNotifications()) ?? []).map((/** @type {any} */ found) => ({ title: found.title, body: found.body, tag: found.tag, silent: found.silent, renotify: found.renotify === true, actions: found.actions.map((/** @type {any} */ action) => action.title), data: found.data }))
}, WORKER_SCOPE)
/** @param {Page} page @param {boolean} looking 画面を見ているか（裏に在るかを、差し替えて作る） */
const look = (page, looking) => page.evaluate((visible) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
  document.hasFocus = () => visible
}, looking)
/** 時計が鳴るのを待つ（eventually より長く） @param {() => Promise<boolean>} happened @param {number} timeoutInMs */
async function until(happened, timeoutInMs) {
  const end = Date.now() + timeoutInMs
  while (!await happened()) {
    if (Date.now() > end) assert.fail(`${timeoutInMs} ミリ秒のあいだに、起こりませんでした`)
    await new Promise((resolve) => { setTimeout(resolve, 500) })
  }
}
/** ライブラリの Service Worker の中で、出ている通知の押下の出来事を作って流す（本物の押下は、ヘッドレスでは起こせない） */
const clickNotification = async (/** @type {Page} */ page, /** @type {(tag: string) => boolean} */ wanted, /** @type {string} */ action) => {
  const worker = page.context().serviceWorkers().find((found) => found.url().includes(WORKER_SCOPE))
  if (worker === undefined) throw new Error('通知の Service Worker が、動いていません')
  const tags = (await shownNotifications(page)).map((found) => found.tag).filter(wanted)
  assert.equal(tags.length, 1)
  await worker.evaluate(async ([tag, chosen]) => {
    const self = /** @type {any} */ (globalThis)
    const [notification] = await self.registration.getNotifications({ tag })
    self.dispatchEvent(new (self.NotificationEvent)('notificationclick', { notification, action: chosen }))
  }, [tags[0], action])
}

describe('モゴモゴ中のお知らせと、通知の許可の求め（本物のレジストリと、ライブラリの Service Worker）', { skip: SKIP }, () => {
  const SCOPE = ['client', 'interactiveUi']
  const forget = async () => {
    const kept = /** @type {Record<string, unknown>} */ (await callAs(USER)('i/registry/get-all', { scope: SCOPE }))
    if (Object.hasOwn(kept, 'mogomogo')) await callAs(USER)('i/registry/remove', { scope: SCOPE, key: 'mogomogo' })
  }

  test('始める前に、わけの窓を出して許可を求める。間隔（1 分）ごとに、見ていればトースト、裏にあれば端末の通知。通知の本文を押すと、モゴモゴのページへ移る', { timeout: 300_000 }, async (t) => {
    await forget()
    t.after(forget)
    await callAs(USER)('i/registry/set', { scope: SCOPE, key: 'mogomogo', value: { reminder: true, reminderIntervalMinutes: 1, statusNotification: false } })
    const { page, context, assertClean, delivered } = await openClient(t, 1280, PATH, {}, { notifications: false })
    await button(page, T.start).waitFor()
    await page.evaluate(() => {
      const request = Notification.requestPermission.bind(Notification)
      /** @type {boolean[]} 求めたとき、利用者の操作の中だったか */
      const asked = []
      Reflect.set(globalThis, 'interactiveUiAsked', asked)
      Notification.requestPermission = () => {
        asked.push(navigator.userActivation.isActive)
        // ヘッドレスは、すぐ答える。人が答えるまでの間を作る
        const answered = request()
        return new Promise((resolve) => { setTimeout(() => { resolve(answered) }, 2_000) })
      }
    })
    await button(page, T.start).click()
    const ask = page.getByRole('dialog', { name: T.pleaseAllowNotification })
    await ask.waitFor()
    assert.equal(await button(page, T.stop).count(), 0, '答える前は、始まらない')
    await button(page, T.stop).waitFor()
    assert.equal(await ask.count(), 0, '答え（ヘッドレスは、答えずに閉じる）のあと、窓は閉じる')
    assert.deepEqual(await page.evaluate(() => Reflect.get(globalThis, 'interactiveUiAsked')), [true])

    // 1 分後: 許可が無いので、見ていなくても、トースト
    const text = `${T.reminderTitle} ${T.reminderBody.replace('{n}', '1')}`
    await page.locator('.mk-toast').waitFor({ timeout: 90_000 })
    assert.equal((await page.locator('.mk-toast').innerText()).trim(), text)

    // 2 分後: 許可して、裏にすると、端末の通知
    await context.grantPermissions(['local-network-access', 'notifications'], { origin: ORIGIN })
    await look(page, false)
    await page.locator(`a[href="/"]`).first().click()
    await eventually(async () => new URL(page.url()).pathname, '/')
    await until(async () => (await shownNotifications(page)).length > 0, 90_000)
    const [shown, ...others] = await shownNotifications(page)
    assert.deepEqual([others.length, shown.title, shown.body, shown.tag, shown.renotify, shown.actions, shown.data.url], [
      0, T.reminderTitle, T.reminderBody.replace('{n}', '2'), 'interactive-ui:mogomogo.reminderNotice', true, [], `${ORIGIN}${PATH}`,
    ])

    await clickNotification(page, () => true, '')
    await eventually(async () => new URL(page.url()).pathname, PATH)
    assert.ok(delivered.plugin.includes('/interactive-ui/kit/misskey/notification.js'))
    assertClean()
  })

  test('常時表示の通知: モゴモゴ中と聞き耳中のあいだ 1 件（ボタンは、やめる・聞き耳を畳む）。変わると置き換え、お知らせは、これを鳴らす。ボタンで操作を実行し、設定を切ると消え、残った分は、次に開いたページが消す', { timeout: 300_000 }, async (t) => {
    await forget()
    t.after(forget)
    const settings = (/** @type {boolean} */ statusNotification) => callAs(USER)('i/registry/set', { scope: SCOPE, key: 'mogomogo', value: { reminder: true, reminderIntervalMinutes: 1, statusNotification } })
    await settings(true)
    const { page, assertClean } = await openClient(t, 1280, PATH)
    await button(page, T.start).waitFor()
    await button(page, T.start).click()
    await button(page, T.stop).waitFor()
    /** @returns {Promise<unknown[]>} 出ている通知の、題・本文・ボタン */
    const now = async () => (await shownNotifications(page)).map((found) => [found.title, found.body, found.actions])
    const listeners = (/** @type {number} */ n) => T.listenersCount.replace('{n}', String(n))
    await eventually(now, [[T.mogomogoing, listeners(0), [T.stop]]])
    const [shown] = await shownNotifications(page)
    assert.match(shown.tag, /^interactive-ui:pinned:mogomogo\.statusNotice:[0-9a-z]+$/)
    assert.deepEqual([shown.silent, shown.renotify, Object.keys(shown.data).sort(), shown.data.url], [true, false, ['keep', 'tabId', 'type', 'url'], `${ORIGIN}${PATH}`])

    await page.evaluate(() => Reflect.get(globalThis, 'interactiveUiMogomogoFake').setListeners(1))
    await eventually(now, [[T.mogomogoing, listeners(1), [T.stop]]])
    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).click()
    const both = `${listeners(1)}\n${T.statusPrickingEars.replace('{names}', 'ぽぽ')}`
    await eventually(now, [[T.mogomogoing, both, [T.stop, T.foldEars]]])

    // 1 分後、裏にあれば、常時表示を、見出しを替えて鳴らす（2 件にしない）
    await look(page, false)
    const reminder = `${T.reminderTitle} ${T.reminderBody.replace('{n}', '1')}`
    await until(async () => (await shownNotifications(page))[0]?.title === reminder, 90_000)
    const rung = await shownNotifications(page)
    assert.deepEqual([rung.length, rung[0].body, rung[0].silent, rung[0].renotify], [1, both, false, true])
    await look(page, true)

    // ボタン: 聞き耳を全部畳む
    await clickNotification(page, (tag) => tag === shown.tag, 'foldAllEars')
    await eventually(now, [[T.mogomogoing, listeners(1), [T.stop]]])
    await row(page, 'ぽぽ').getByRole('button', { name: T.prickEars }).waitFor()
    // 本文: ほかの画面からは、モゴモゴのページへ移る。常時表示は、閉じない
    await page.locator(`a[href="/"]`).first().click()
    await eventually(async () => new URL(page.url()).pathname, '/')
    await clickNotification(page, (tag) => tag === shown.tag, '')
    await eventually(async () => new URL(page.url()).pathname, PATH)
    assert.equal((await shownNotifications(page)).length, 1)
    // ボタン: やめる
    await clickNotification(page, (tag) => tag === shown.tag, 'stop')
    await button(page, T.start).waitFor()
    await eventually(now, [])

    // 設定を、別の所（別のタブ・端末）で切ると、消える
    await button(page, T.start).click()
    await eventually(async () => (await now()).length, 1)
    await settings(false)
    await eventually(now, [])
    await settings(true)
    await eventually(async () => (await now()).length, 1)

    // 落ちたタブが残した分は、次に開いたページが、生きているタブに問い合わせて消す。自分の分は、ページを離れるときに消す
    await page.evaluate((scope) => navigator.serviceWorker.getRegistration(scope).then((registration) => registration?.showNotification('残り', { tag: 'interactive-ui:pinned:mogomogo.statusNotice:deadtab' })), WORKER_SCOPE)
    await eventually(async () => (await now()).length, 2)
    await page.reload()
    await button(page, T.start).waitFor()
    await eventually(now, [])
    assertClean()
  })
})
