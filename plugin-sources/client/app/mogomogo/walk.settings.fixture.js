/**
 * 歩 L: 利用者ごとの設定の画面（元: 「設定 → 通知」の中の、モゴモゴの折りたたみ 2 つ。こちら: 「設定 → HoniPlug → モゴモゴ」のページの中の折りたたみ 2 つ）。
 * walk.fixture.js と同じ形の控え（「場面／取ったもの」から、文字の並びへ）を取る。側ごとの事情（折りたたみの探し方・保存の要求の読み方）は、Side の settings。
 * 対にするのは、折りたたみの要素から内側。道・節の題・前後の行は、置き場所が違う（依頼主の決定）ので、「道」の行にまとめて控える。
 * 場面: 閉じた所・開いた所・リマインドを切った所・間隔を打った所・保存した所・範囲の外（0・1441・1.5・空）の誤りの窓・常時表示を切った所。
 * 別に開く場面: 通知が許可されていない端末・通知のボタンに対応しない端末・設定の検索
 */
import { TEXTS } from './texts.js'
import { controlsOf } from './walk.fixture.js'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {import('playwright-core').Locator} Locator
 * @typedef {import('./walk.fixture.js').Side} Side
 * @typedef {import('./walk.fixture.js').Walked} Walked
 * @typedef {(name: string, root?: string, options?: Record<string, unknown>) => Promise<void>} Shot
 * @typedef {object} SettingsSide
 * @property {(page: Page, label: string) => Locator} folder その題の折りたたみ（根の要素）
 * @property {(page: Page) => Promise<string[]>} saved その文書が開いてから、設定の保存のために送った要求の名前（送った順）
 */

/** 設定の画面の経路（元・こちら）。依頼主の決定（2026-12-25）で、置き場所が違う */
export const SETTINGS_PATHS = Object.freeze({ source: '/settings/notifications', ours: '/settings/honiplug/mogomogo' })

const T = TEXTS.ja
/** 2 つの折りたたみ（控えの呼び名と、題） */
const FOLDERS = Object.freeze(/** @type {const} */ ([{ key: 'reminder', label: T.reminder }, { key: 'status', label: T.statusNotification }]))
const GLYPH = /[\uE000-\uF8FF]/gu
/** スイッチのつまみ（本家の MkSwitch.button・こちらの部品） */
const TOGGLE = '[data-testid="switch-toggle"], .mk-switch-toggle'
/** 打って、断られる値 */
const REFUSED = Object.freeze(['0', '1441', '1.5', ''])

/** @param {string} key @returns {string} 印を付けた折りたたみのセレクター */
const marked = (key) => `[data-honiplug-settings="${key}"]`
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/** @param {Page} page */
function tools(page) {
  /** @template TValue @param {string} name @param {unknown[]} args @returns {Promise<TValue>} */
  const evaluate = (name, ...args) => page.evaluate(([method, given]) => Reflect.get(globalThis, 'honiplugWalk')[method](...given), /** @type {[string, unknown[]]} */ ([name, args]))
  const dialogs = () => /** @type {Promise<number>} */ (evaluate('dialogCount'))
  /** 開いている窓が、消えて、少し経っても、出ていないこと */
  const settle = async () => {
    await sleep(1_400)
    for (let waited = 0; await dialogs() !== 0; waited += 1) {
      if (waited > 100) throw new Error('窓が、消えません')
      await sleep(200)
    }
  }
  return { evaluate, dialogs, settle }
}

/**
 * 折りたたみを待ち、印を付ける。
 * @param {Page} page
 * @param {SettingsSide} settings
 * @returns {Promise<Locator[]>} 在る折りたたみ（FOLDERS の順）
 */
async function foundFolders(page, settings) {
  await settings.folder(page, FOLDERS[0].label).waitFor({ timeout: 60_000 })
  // 2 つめは、同じ描き直しで出る。出ない端末の場面もあるので、待ちは、短く区切る
  await settings.folder(page, FOLDERS[1].label).waitFor({ timeout: 3_000 }).catch(() => {})
  const found = []
  for (const { key, label } of FOLDERS) {
    const folder = settings.folder(page, label)
    if (await folder.count() === 0) continue
    await folder.evaluate((element, name) => { element.setAttribute('data-honiplug-settings', name) }, key)
    found.push(page.locator(marked(key)))
  }
  return found
}

/**
 * 折りたたみ 1 つを控える。
 * @param {Page} page
 * @param {Side} side
 * @param {Walked} walked
 * @param {Shot} shot
 * @param {string} name 場面の名前
 * @param {string} key 折りたたみ
 * @param {string} shotName 画像の名前
 */
async function scene(page, side, walked, shot, name, key, shotName) {
  const { evaluate } = tools(page)
  const selector = marked(key)
  await evaluate('lookAt', selector)
  await side.settledAt?.(page, selector)
  const folder = page.locator(selector)
  const snapshot = await folder.ariaSnapshot()
  walked.trees[name] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
  walked.channels[`${name}／口`] = controlsOf(snapshot)
  walked.channels[`${name}／口の文字`] = await evaluate('placeTexts')
  walked.channels[`${name}／文字`] = await evaluate('placeLines')
  walked.channels[`${name}／絵`] = await evaluate('placePictures')
  // 見えている入力だけ（こちらは、閉じた折りたたみの中身も、描いて隠している）
  walked.channels[`${name}／入力の値`] = await folder.locator('input[type="number"]:visible').evaluateAll((inputs) => inputs.map((input) => (input instanceof HTMLInputElement ? input.value : '')))
  await shot(shotName, selector, { deep: true, centered: selector })
}

/** @param {Locator} folder 折りたたみの見出し */
const header = (folder) => folder.locator('button[data-testid="folder-header"], button.mk-folder-header')

/**
 * 場面の歩（通知を許した端末で）。終わりに、間隔は 30 分のまま（側の後始末が、既定へ戻す）。
 * @param {Page} page 設定の画面を開いたページ
 * @param {Side & { settings: SettingsSide }} side
 * @param {Shot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkSettings(page, side, shot = async () => {}) {
  const { evaluate, dialogs, settle } = tools(page)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const [reminder, status] = await foundFolders(page, side.settings)
  if (status === undefined) throw new Error('常時表示の通知の折りたたみが、ありません')
  await sleep(700)
  // 道: 経路・文書の題と、設定の画面の、折りたたみと節の並びの中の位置
  channels['設定の口／道'] = [`経路: ${new URL(page.url()).pathname}`, `文書の題: ${(await page.title()).split(' | ')[0]}`, ...await reminder.evaluate(surroundings)]

  await scene(page, side, walked, shot, '設定・閉じた・リマインド', 'reminder', 'settings-closed-reminder')
  await scene(page, side, walked, shot, '設定・閉じた・常時表示', 'status', 'settings-closed-status')
  await header(reminder).click()
  await sleep(700)
  await scene(page, side, walked, shot, '設定・開いた・リマインド', 'reminder', 'settings-open-reminder')
  await header(status).click()
  await sleep(700)
  await scene(page, side, walked, shot, '設定・開いた・常時表示', 'status', 'settings-open-status')
  // Tab の止まる所（リマインドの見出しから、3 つ先まで）
  await evaluate('lookAt', marked('reminder'))
  await header(reminder).focus()
  const stops = [(/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text]
  for (let pressed = 0; pressed < 3; pressed += 1) {
    await page.keyboard.press('Tab')
    const found = /** @type {{ text: string, inside: boolean }} */ (await evaluate('placeFocus'))
    if (!found.inside) break
    stops.push(found.text)
  }
  channels['設定・Tab の止まる所／リマインドの見出しから'] = stops

  /** @param {string} name @param {string} key @param {() => Promise<unknown>} act 押したあとの移り変わりと、フォーカスを控える */
  const pressed = async (name, key, act) => {
    await evaluate('lookAt', marked(key))
    await evaluate('startSampling', [], 'place')
    await act()
    await settle()
    channels[`${name}／移り変わり`] = await evaluate('stopSampling')
    channels[`${name}／フォーカス`] = [(/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text]
  }
  await pressed('設定・スイッチを切る', 'reminder', () => reminder.locator(TOGGLE).click())
  await scene(page, side, walked, shot, '設定・リマインドを切った', 'reminder', 'settings-reminder-off')
  await pressed('設定・スイッチを入れる', 'reminder', () => reminder.locator(TOGGLE).click())

  const number = reminder.locator('input[type="number"]')
  const save = reminder.locator('button').filter({ hasText: /^\s*保存\s*$/ })
  await number.fill('30')
  await sleep(500)
  await scene(page, side, walked, shot, '設定・間隔を打った', 'reminder', 'settings-typed')
  await pressed('設定・保存', 'reminder', () => save.click())
  await scene(page, side, walked, shot, '設定・保存した', 'reminder', 'settings-saved')

  for (const typed of REFUSED) {
    const name = `設定・断られる値「${typed}」`
    await number.fill(typed)
    await number.press('Enter')
    await sleep(500)
    channels[`${name}／Enter のあとの窓`] = [String(await dialogs())]
    await save.click()
    for (let waited = 0; await dialogs() !== 1; waited += 1) {
      if (waited > 100) throw new Error(`${name}: 窓が出ません`)
      await sleep(100)
    }
    await sleep(700)
    const dialog = page.locator(side.dialog)
    const snapshot = await dialog.ariaSnapshot()
    walked.trees[name] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
    channels[`${name}／窓の文字`] = await evaluate('dialogLines')
    channels[`${name}／窓の口`] = controlsOf(snapshot)
    channels[`${name}／窓の絵`] = await evaluate('dialogPictures')
    // 窓の寸法は、どの値でも同じ文なので、初めの 1 つで測る
    // ほかの設定の場面と同じに deep（待つのは、その所の絵。設定の画面には、モゴモゴのページの区画が無い）
    if (typed === REFUSED[0]) await shot('settings-refused', side.dialog, { deep: true })
    await dialog.getByRole('button').last().click()
    await settle()
    channels[`${name}／閉じたあと`] = [
      `欄: ${await number.inputValue()}`, `保存の口: ${await save.count() > 0 ? '在る' : '無い'}`,
      `フォーカス: ${(/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text}`,
    ]
  }

  await pressed('設定・常時表示を切る', 'status', () => status.locator(TOGGLE).click())
  await scene(page, side, walked, shot, '設定・常時表示を切った', 'status', 'settings-status-off')
  channels['設定・要求／保存の要求'] = await side.settings.saved(page)
  return walked
}

/**
 * ページの中で動く: 折りたたみの要素から、設定の画面の中の位置（節の題と、直前・直後の行）を読む。影の木の中なら、ホストの要素から数える。
 * @param {Element} folder
 * @returns {string[]}
 */
function surroundings(folder) {
  const tidy = (/** @type {string | null | undefined} */ text) => (text ?? '').replace(/[\uE000-\uF8FF]/gu, '').replace(/\s+/g, ' ').trim()
  const root = folder.getRootNode()
  const anchor = root instanceof ShadowRoot ? root.host : folder
  // 本家の FormSection の根: 子が 3 つ（題・説明・中身）で、中身の中に、この折りたたみがある
  let section = anchor.parentElement
  while (section !== null && !(section.children.length === 3 && section.children[2].contains(anchor))) section = section.parentElement
  if (section === null) return ['節: 見つからない']
  const rows = [...section.children[2].querySelectorAll('[data-testid="folder-header"]')].filter((head) => head.closest('[data-honiplug-settings]') === null && head.closest('[role="group"] [role="group"]') === null)
  const before = rows.filter((head) => (head.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).at(-1)
  const after = rows.find((head) => (head.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
  return [`節の題: ${tidy(section.children[0].textContent)}`, `直前の行: ${tidy(before?.textContent) || '無い'}`, `直後の行: ${tidy(after?.textContent) || '無い'}`]
}

/**
 * 通知が許可されていない端末で、常時表示の折りたたみを開く（知らせの箱）。
 * @param {Page} page
 * @param {Side & { settings: SettingsSide }} side
 * @param {Shot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkSettingsLimited(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const [, status] = await foundFolders(page, side.settings)
  if (status === undefined) throw new Error('常時表示の通知の折りたたみが、ありません')
  await header(status).click()
  await sleep(900)
  await scene(page, side, walked, shot, '設定・通知が未許可・常時表示', 'status', 'settings-limited')
  return walked
}

/**
 * 通知のボタンに対応しない端末（常時表示の折りたたみが無い）。
 * @param {Page} page
 * @param {Side & { settings: SettingsSide }} side
 * @returns {Promise<Walked>}
 */
export async function walkSettingsUnsupported(page, side) {
  const found = await foundFolders(page, side.settings)
  return { channels: { '設定・対応しない端末／折りたたみ': [`${found.length} つ`] }, trees: {} }
}

/**
 * 設定の検索で「モゴモゴ」を探す。
 * @param {Page} page 設定の目次を開いたページ
 * @returns {Promise<Walked>}
 */
export async function walkSettingsSearch(page) {
  const search = page.locator('input[type="search"]')
  await search.waitFor({ timeout: 60_000 })
  await sleep(700)
  await search.fill(T.mogomogo)
  await sleep(1_500)
  const found = await search.evaluate((input, word) => {
    let menu = input.parentElement
    while (menu !== null && menu.querySelector('a') === null) menu = menu.parentElement
    return [...(menu?.querySelectorAll('a') ?? [])].map((link) => (link.textContent ?? '').replace(/[\uE000-\uF8FF]/gu, '').replace(/\s+/g, ' ').trim()).filter((text) => text.includes(word))
  }, T.mogomogo)
  return { channels: { '設定の検索／モゴモゴの結果': found }, trees: {} }
}

/**
 * 管理者が切ったサーバー: 利用者の設定の画面に、モゴモゴの折りたたみが無い。画面が描き終わるのを、節の並びで待つ。
 * @param {Page} page 設定の画面を開いたページ
 * @returns {Promise<Walked>}
 */
export async function walkSettingsDisabled(page) {
  // 描き終わったページの目印（元: 通知の受け取り設定の折りたたみ。こちら: 本体の空の見せ方）
  await page.locator('[data-testid="folder-header"]').or(page.getByText('ありません', { exact: true })).first().waitFor({ timeout: 60_000 })
  await sleep(3_000)
  const counts = await Promise.all(FOLDERS.map(({ label }) => page.getByRole('button', { name: label }).count()))
  return { channels: { '設定の口・無効／折りたたみ': FOLDERS.map(({ key }, index) => `${key}: ${counts[index] > 0 ? '在る' : '無い'}`) }, trees: {} }
}

