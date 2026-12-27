/**
 * 役割ごとの比べの「歩」。元とこちらで、同じ関数を流し、場面ごとに、見える文・読み上げの木の役割と名前・絵・
 * ページの例外・4xx/5xx の応答・画面の絵を控える。違いを出すのは roles.report.js（ここでは比べない）。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { controlsOf, readerScript, USER_BAND, USER_BANNER, USER_POPUP, USER_PROFILE, ADMIN_MODERATION } from './walk.fixture.js'

export const WIDTHS = Object.freeze([390, 1280])
const GLYPH = /[\uE000-\uF8FF]/gu
const SURFACE = 'interactive-ui-surface:not([place])'
const PAGE = '._pageContainer'
const WIDGETS = { source: { panel: '.mkw-mogomogo', name: 'mogomogo' }, ours: { panel: '._panel:has(> div > div > div > interactive-ui-surface)', name: 'interactiveUi:mogomogo.broadcasters' } }
const MENU_ITEM = { source: 'mogomogo', ours: 'interactiveUi:/mogomogo' }
const SETTINGS = { source: '/settings/notifications', ours: '/settings/plugin' }
const MANAGEMENT = { source: '/admin/settings', ours: '/admin/plugins' }

/** @param {number} ms */
export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/** @param {string} origin @returns {Promise<string>} 検証を通ったサーバーの鍵の指紋 */
export async function verifiedKey(origin) {
  const { hostname } = new URL(origin)
  return new Promise((resolve, reject) => {
    const socket = connect({ host: hostname, port: 443, servername: hostname }, () => {
      const certificate = socket.getPeerX509Certificate()
      socket.end()
      if (certificate === undefined) reject(new Error('証明書が読めない'))
      else resolve(createHash('sha256').update(certificate.publicKey.export({ type: 'spki', format: 'der' })).digest('base64'))
    })
    socket.on('error', () => { reject(new Error(`${hostname} に検証つきの TLS で繋げない（NODE_EXTRA_CA_CERTS）`)) })
  })
}

/**
 * 控えの入れ物。場面ごとに、足して、すぐ書く（途中で落ちても残る）。
 * @param {string} directory @param {import('./roles.sides.fixture.js').Server} server @param {string} group
 */
export function recorder(directory, server, group) {
  /** @type {Record<string, unknown>} */
  const scenes = {}
  const file = join(directory, 'raw', `${group}-${server.side}.json`)
  const shots = join(directory, 'raw', server.side)
  mkdirSync(shots, { recursive: true })
  const save = () => writeFileSync(file, `${JSON.stringify({ side: server.side, group, aliases: server.aliases, scenes }, null, 1)}\n`)
  return {
    /** @param {string} key @param {unknown} value */
    put: (key, value) => {
      scenes[key] = JSON.parse(server.redact(JSON.stringify(value)))
      save()
    },
    shots,
  }
}
/** @typedef {ReturnType<typeof recorder>} Recorder */

/**
 * その利用者でログインした（null ならログインなし）ページを開く。
 * @param {import('playwright-core').Browser} browser @param {import('./roles.sides.fixture.js').Server} server
 * @param {import('./roles.sides.fixture.js').Role | null} role @param {number} width @param {string} path
 */
export async function openAs(browser, server, role, width, path, { prepare = async () => {}, permissions = [] } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' })
  await context.addInitScript(readerScript({ root: SURFACE, dialog: 'dialog[open], div:has(> ._modalBg)' }))
  if (permissions.length > 0) await context.grantPermissions(permissions, { origin: server.origin })
  await context.addInitScript({ content: NOTICE_SCRIPT })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  /** @type {Log} */
  const log = { errors: [], http: [], requests: [] }
  watch(page, server, log)
  await page.goto(`${server.origin}/robots.txt`)
  const me = role === null ? null : await server.api(role, 'i')
  await page.evaluate(([account]) => {
    if (account !== null) localStorage.setItem('account', account)
    localStorage.setItem('lang', 'ja-JP')
    localStorage.setItem('neverShowDonationInfo', 'true')
  }, [role === null ? null : JSON.stringify({ ...me, token: server.accounts[role].token })])
  await prepare(page)
  await page.goto(`${server.origin}${path}`)
  await settle(page)
  return { page, context, log }
}

/** 比べる要求。起動や画面の移動で本家が送る読み（i・meta・timeline…）は、版の事情で違うので入れない */
export const WATCHED = /mogomogo|claim-achievement|plugin-settings|^i\/update$|^i\/registry\/(set|remove)$/

/** 値は控えず、欄の名前だけ。配列は、初めの 1 つの欄の名前 */
export function shapeOf(value) {
  if (Array.isArray(value)) return `[${value.length === 0 ? '' : shapeOf(value[0])}]`
  if (value === null || typeof value !== 'object') return value === null ? 'null' : typeof value
  return `{${Object.keys(value).filter((key) => key !== 'i').sort().join(',')}}`
}

/** 要求 1 つの行。endpoint・送る欄の名前・応答の status と欄の名前 */
export const requestLine = (/** @type {Request} */ sent) => `${sent.endpoint} ${sent.params} → ${sent.status ?? '（応答なし）'} ${sent.response}`.trim()

/** 画面に新しく出た文のうち、知らせにあたる物（どのタイミングで消えても残る） */
const NOTICE_SCRIPT = `(() => {
  const seen = window.__rolesSeen = []
  const KEY = /止められました|止まりました|終えました|接続が切れ|有効になっていません|使えません|他のタブ|別の|途切れ|咳払い|耳の角度|られませんでした|経ちました|実績|はじめて|耳初め|ひそひそ|問題が発生|エラー|できません|許可されていない|接続できません|再接続|タップして再生/
  let have = new Set()
  const tick = () => {
    const now = new Set()
    const walk = (root) => {
      const it = document.createNodeIterator(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      let n
      while ((n = it.nextNode())) {
        if (n.nodeType === 1) { if (n.shadowRoot) walk(n.shadowRoot); continue }
        const s = n.textContent.trim()
        if (s && KEY.test(s) && !/^(SCRIPT|STYLE)$/.test(n.parentElement?.nodeName ?? '') && n.parentElement?.getClientRects().length) now.add(s.slice(0, 120))
      }
    }
    if (document.body) walk(document.body)
    for (const s of now) if (!have.has(s)) seen.push(s)
    have = now
  }
  setInterval(tick, 150)
})()`

/** 新しく出た知らせ（前の控えより後の分）。順は時刻に依るので、並べ替える */
export const notices = (page) => page.evaluate(() => (window.__rolesSeen ?? []).splice(0).sort()).catch(() => [])

/** 端末に出ている通知（出し続ける通知）の中身とボタン */
export const deviceNotifications = (page) => page.evaluate(async () => {
  const registrations = await navigator.serviceWorker?.getRegistrations().catch(() => []) ?? []
  const found = (await Promise.all(registrations.map((registration) => registration.getNotifications()))).flat()
  return found.map((n) => JSON.stringify({ title: n.title, body: n.body, actions: (n.actions ?? []).map((a) => `${a.action}:${a.title}`), requireInteraction: n.requireInteraction, silent: n.silent, renotify: n.renotify })).sort()
}).catch(() => [])

/** @typedef {{ endpoint: string, params: string, status: number | null, response: string }} Request */
/** @typedef {{ errors: string[], http: string[], requests: Request[] }} Log */

/** @param {import('playwright-core').Page} page @param {import('./roles.sides.fixture.js').Server} server @param {Log} log */
export function watch(page, server, log) {
  /** @type {WeakMap<object, Request>} */
  const pending = new WeakMap()
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (!pathname.startsWith('/api/') || !WATCHED.test(pathname.slice(5))) return
    let params = '（本文は読めない）'
    try { params = shapeOf(request.postDataJSON() ?? {}) } catch { /* beacon の Blob などは読めない */ }
    const sent = { endpoint: pathname.slice(5), params, status: null, response: '' }
    pending.set(request, sent)
    log.requests.push(sent)
  })
  page.on('response', (response) => {
    const sent = pending.get(response.request())
    if (sent === undefined) return
    sent.status = response.status()
    void response.text().then((text) => {
      const body = text === '' ? null : JSON.parse(text)
      sent.response = body === null ? '' : response.status() >= 400 ? `${body.error?.code ?? ''} ${shapeOf(body.error ?? {})}` : shapeOf(body)
    }).catch(() => {})
  })
  page.on('pageerror', (error) => log.errors.push(server.redact(`${error.name}: ${error.message}`).slice(0, 300)))
  page.on('console', (message) => { if (message.type() === 'error') log.errors.push(server.redact(`console: ${message.text()}`).slice(0, 300)) })
  page.on('response', (response) => {
    if (response.status() < 400) return
    const { pathname } = new URL(response.url())
    void response.json().then((body) => body?.error?.code ?? '', () => '').then((code) => { log.http.push(`${response.status()} ${pathname} ${code}`.trim()) })
  })
}

/** @param {import('playwright-core').Page} page */
export async function settle(page, extra = 1_200) {
  await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {})
  await page.waitForFunction(() => document.querySelector('#splash, ._splash') === null, null, { timeout: 15_000 }).catch(() => {})
  await sleep(extra)
}

/** 合成した木（影の木も）の、見えている文字。要素が直接持つ文字を 1 行にする */
const visibleText = (/** @type {Element} */ root) => {
  /** @type {string[]} */
  const lines = []
  const walk = (/** @type {Element} */ element) => {
    const style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || element.localName === 'style' || element.localName === 'script') return
    const own = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ').trim()
    if (own !== '' && (element.getClientRects().length > 0 || style.display === 'contents')) lines.push(own)
    for (const child of element.shadowRoot?.children ?? []) walk(child)
    for (const child of element.children) walk(child)
  }
  walk(root)
  return lines
}

/**
 * その所の控え。無ければ { found: false }。
 * @param {import('playwright-core').Page} page @param {string} selector
 */
export async function region(page, selector) {
  const target = page.locator(selector).filter({ visible: true }).first()
  if (await target.count() === 0) return { found: false, aria: [], controls: [], text: [], marks: [] }
  const snapshot = await target.ariaSnapshot()
  return {
    found: true,
    aria: snapshot.split('\n').map((line) => line.replace(GLYPH, '')).filter((line) => !/^\s*- \/url:/.test(line)),
    controls: controlsOf(snapshot),
    text: await target.evaluate(visibleText),
    marks: await page.evaluate((found) => Reflect.get(globalThis, 'iuWalk').marksIn(found), selector),
  }
}

/**
 * 場面を 1 つ控える。places は「呼び名 → セレクター」。
 * @param {Recorder} into @param {{ page: import('playwright-core').Page, log: { errors: string[], http: string[] } }} opened
 * @param {string} key @param {Record<string, string>} places @param {Record<string, unknown>} [more]
 */
export async function scene(into, opened, key, places, more = {}) {
  const { page, log } = opened
  /** @type {Record<string, unknown>} */
  const regions = {}
  for (const [name, selector] of Object.entries(places)) regions[name] = await region(page, selector).catch((error) => ({ found: false, failed: String(error.message).slice(0, 200) }))
  await page.screenshot({ path: join(into.shots, `${key}.png`) })
  const sent = (log.requests ?? []).splice(0)
  into.put(key, {
    // 合図（keep-alive）は時間で数が変わるので、出た形だけを、並びとは別に持つ
    requests: sent.filter((request) => !request.endpoint.endsWith('keep-alive')).map(requestLine),
    keepAlive: [...new Set(sent.filter((request) => request.endpoint.endsWith('keep-alive')).map(requestLine))].sort(),
    notices: await notices(page),
    notifications: await deviceNotifications(page),
    path: new URL(page.url()).pathname,
    title: await page.title(),
    regions,
    dialogs: await popups(page),
    errors: log.errors.splice(0),
    http: log.http.splice(0),
    ...more,
  })
}

/** 開いている窓・トースト・引き出しの文 */
export async function popups(page) {
  return page.evaluate((read) => {
    const visibleText = new Function(`return (${read})`)()
    return [...document.querySelectorAll('div:has(> ._modalBg), dialog[open], [data-iu-toast], [role="alertdialog"], [role="status"], [aria-live]')]
      .flatMap((element) => visibleText(element))
  }, visibleText.toString()).catch(() => [])
}

/** 全体に見えている文（ページの外の知らせ・面も） */
export const bodyText = (page) => page.locator('body').evaluate(visibleText)

/** @param {import('playwright-core').Page} page 画面の中の、モゴモゴへのリンクと、光る印 */
export const links = (page) => page.evaluate(() => {
  // プラグインの面は影の木に描くので、影の中の a も読む
  const anchors = (/** @type {Document | ShadowRoot} */ root) => [...root.querySelectorAll('*')].flatMap((element) => [...(element.matches('a[href]') ? [element] : []), ...(element.shadowRoot === null ? [] : anchors(element.shadowRoot))])
  return anchors(document).filter((link) => link.getClientRects().length > 0 && getComputedStyle(link).visibility !== 'hidden')
    // 同じ所への書き方（絶対と、道だけ）は、同じに数える
    .map((link) => ({ href: String(link.getAttribute('href')).replace(location.origin, ''), text: (link.textContent ?? '').replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ').trim(), indicator: link.querySelector('._indicatorCircle') !== null }))
})

/** 利用者のメニューの並び（この端末の設定）の終わりに、項目を足して、読み込み直す。サーバーへは書かない */
export async function addToMenu(page, side) {
  await page.waitForFunction(() => localStorage.getItem('preferences') !== null)
  await page.evaluate((item) => {
    const profile = JSON.parse(localStorage.getItem('preferences') ?? '')
    for (const record of profile.preferences.menu) record[1] = [...record[1].filter((/** @type {string} */ known) => known !== item), item]
    localStorage.setItem('preferences', JSON.stringify(profile))
  }, MENU_ITEM[side])
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.reload()
  await settle(page)
}

/** ウィジェットの並びを、モゴモゴ中の人のウィジェット 1 つにして、読み込み直す。サーバーへは書かない */
export async function placeWidget(page, side) {
  await page.waitForFunction(() => localStorage.getItem('preferences') !== null)
  await page.evaluate((widget) => {
    const profile = JSON.parse(localStorage.getItem('preferences') ?? '')
    for (const record of profile.preferences.widgets) record[1] = [{ name: widget, id: 'iuwalkwidget', place: 'right', data: {} }]
    localStorage.setItem('preferences', JSON.stringify(profile))
  }, WIDGETS[side].name)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.reload()
  await settle(page)
}

/** 幅の狭い画面では、下の帯の口から、ウィジェットの引き出しを開く */
export async function openWidgets(page, width) {
  if (width <= 500) await page.locator('button:has(i.ti-apps)').first().click().catch(() => {})
  await sleep(800)
}
export const widgetPanel = (side) => WIDGETS[side].panel
export const settingsPath = (side) => SETTINGS[side]
export const managementPath = (side) => MANAGEMENT[side]

/** ナビゲーション: 既定のメニューの帯（または引き出し）と、「もっと！」の一覧 */
export async function navigation(into, opened, key, width) {
  const { page } = opened
  if (width <= 500) {
    // 狭い画面: 下の帯の口で、引き出しを開く
    const menu = page.locator('button:has(i.ti-menu-2)').first()
    if (await menu.count() > 0) await menu.click().catch(() => {})
    await sleep(900)
  }
  const bar = await links(page)
  await page.screenshot({ path: join(into.shots, `${key}.png`) })
  const more = page.locator('button').filter({ hasText: 'もっと！' }).filter({ visible: true }).first()
  let launch = null
  if (await more.count() > 0) {
    await more.click().catch(() => {})
    await sleep(900)
    launch = await links(page)
    await page.screenshot({ path: join(into.shots, `${key}-more.png`) })
    await page.keyboard.press('Escape')
    await sleep(500)
  }
  into.put(key, {
    links: bar,
    moreIndicator: await page.locator('button').filter({ hasText: 'もっと！' }).evaluateAll((found) => found.some((button) => button.querySelector('._indicatorCircle') !== null)),
    launch: launch === null ? null : launch.slice(bar.length),
    mogomogo: (launch ?? bar).filter((link) => link.href === '/mogomogo'),
    errors: opened.log.errors.splice(0),
    http: opened.log.http.splice(0),
  })
}

/** 利用者のページの頭（操作の並び・帯・名前の箱）と、「…」のメニュー */
export const HEADER_PLACES = Object.freeze({ actions: USER_BANNER, profile: USER_PROFILE, band: USER_BAND })
export async function userMenu(into, opened, key) {
  const { page } = opened
  const button = page.locator(`${USER_BANNER} button.menu, ${USER_BANNER} button:has(i.ti-dots)`).first()
  if (await button.count() === 0) return into.put(key, { found: false })
  await button.click()
  await sleep(900)
  await scene(into, opened, key, { menu: 'div:has(> ._modalBg) ._popup, div:has(> ._modalBg)' })
  await page.keyboard.press('Escape')
  await sleep(500)
}

/** 小窓: Raw のタブのアバターに、マウスを乗せる */
export async function userPopup(into, opened, key, username) {
  const { page } = opened
  const avatar = page.locator(`._spacer a[href="/@${username}"]`).first()
  if (await avatar.count() === 0) return into.put(key, { found: false, why: 'アバターのリンクが無い', body: await bodyText(page), errors: opened.log.errors.splice(0), http: opened.log.http.splice(0) })
  await avatar.hover()
  await sleep(2_000)
  await scene(into, opened, key, { popup: USER_POPUP })
  await page.mouse.move(0, 0)
}

export { ADMIN_MODERATION, PAGE, USER_BANNER, USER_POPUP }
