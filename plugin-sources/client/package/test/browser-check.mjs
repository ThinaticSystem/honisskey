// 束が起きるかを Chromium で確かめる。使い方: node test/browser-check.mjs（先に sh test/run.sh で ../work/tree と dist/ を作る）
// 束の側は、画面の木の tools/plugin-library/build.mjs が束ねた本物のライブラリを globalThis.interactiveUiLibrary に置いて束を読み込む。
// 束ねる前の側は今の入口（pluginsHostedReal.js。ライブラリは installFor が据える）のモゴモゴを起こす。偽のホストの口で /mogomogo を描き、画面の読み上げの形（ariaSnapshot）を比べる。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, freemem } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const work = resolve(root, '../work')
const NODE_MODULES = process.env.NODE_MODULES ?? '../node_modules'
const { chromium } = createRequire(join(NODE_MODULES, 'x.js'))('playwright-core')

const available = Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1]) / 1024
assert.ok(available >= 1200, `MemAvailable ${available} MiB < 1200（free ${freemem()}）`)

const cache = join(homedir(), '.cache/ms-playwright')
const executablePath = readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  .map((name) => join(cache, name, 'chrome-linux64/chrome')).find((path) => existsSync(path))

const ORIGIN = 'https://k4.test'
const SCREEN = process.env.SCREEN_TREE ?? '..'
const PICTURES = process.env.PICTURES ?? join(work, 'browser')
const { buildLibrary } = await import(join(SCREEN, 'tools/plugin-library/build.mjs'))
const library = await buildLibrary(join(work, 'library'))
const ROOTS = { '/tree/': join(work, 'tree'), '/dist/': join(root, 'dist'), '/library/': join(work, 'library') }
const PAGE = '<!doctype html><meta charset="utf-8"><title>k4</title><body><header></header><main></main></body>'

/** ページの中で動く。kind: 'bundle' は束、'tree' は束ねる前の今の入口 */
async function start({ kind, language }) {
  const { createFakeHost } = await import('/tree/host/misskey.fixture.js')
  const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'honi' }, token: 'fake-token', language, plugin: 'mogomogo' })
  const { fakePorts } = await import('/tree/app/mogomogo/real/host.fixture.js')
  Object.assign(fake.host, fakePorts({ origin: location.origin, token: 'fake-token', account: { policies: { canMogomogo: true, canListenMogomogo: true }, settings: null } }).ports)
  if (kind === 'bundle') {
    // ホストがする順: ライブラリを置いてから、束を読み込む
    globalThis.interactiveUiLibrary = await import('/library/index.js')
    const { launch } = await import('/dist/mogomogo/client/index.js')
    await launch(fake.host)
  } else {
    const { plugins } = await import('/tree/test-browser/page/pluginsHostedReal.js')
    await plugins(language)[1].launch(fake.host)
  }
  const pages = fake.pages.map(({ path, title, icon }) => ({ path, title, icon }))
  fake.openPage('/mogomogo', document.querySelector('main'))
  return { pages, navigations: fake.navigations.map(({ item }) => item.to ?? item.path ?? null), persistents: fake.persistents.length, widgets: fake.widgets.map(({ name }) => name) }
}

// ブラウザーの設定の置き場は work/ へ（今の試験の土台と同じ考え。TMPDIR は変えない: 長い path だと Chromium の socket が作れない）
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'], env: { ...process.env, XDG_CONFIG_HOME: join(work, 'config') } })
/** @param {'bundle' | 'tree'} kind @param {string} language @param {string} heading */
async function render(kind, language, heading) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const problems = []
  const requests = []
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()) })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== ORIGIN) { problems.push(`外への要求: ${url}`); return route.abort() }
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: PAGE })
    // 絵文字の画像は本家が配る物。偽のホストには無いので、空の絵を返す
    if (url.pathname.startsWith('/twemoji/')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' })
    if (url.pathname === '/api/i') { requests.push(url.pathname); return route.fulfill({ json: { avatarUrl: null, policies: { 'mogomogo:canMogomogo': true, 'mogomogo:canListenMogomogo': true } } }) }
    if (url.pathname === '/api/mogomogo/users') { requests.push(url.pathname); return route.fulfill({ json: [{ id: 'u1', username: 'mogu1', name: 'モゴ1（偽）' }] }) }
    const prefix = Object.keys(ROOTS).find((start) => url.pathname.startsWith(start))
    const file = prefix && join(ROOTS[prefix], url.pathname.slice(prefix.length))
    if (file && existsSync(file) && extname(file) === '.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(file) })
    problems.push(`無い物への要求: ${url.pathname}`)
    return route.fulfill({ status: 404, body: '' })
  })
  await page.routeWebSocket(/\/streaming/, (socket) => {
    socket.onMessage((message) => {
      const { type, body } = JSON.parse(String(message))
      if (type === 'connect') socket.send(JSON.stringify({ type: 'connected', body: { id: body.id } }))
    })
  })
  await page.goto(`${ORIGIN}/`)
  const hosted = await page.evaluate(start, { kind, language })
  await page.getByRole('heading', { name: heading }).waitFor({ timeout: 15_000 })
  await page.getByText('モゴ1（偽）').first().waitFor({ timeout: 15_000 })
  await page.waitForTimeout(500)
  const shown = await page.locator('main').ariaSnapshot()
  mkdirSync(PICTURES, { recursive: true })
  await page.screenshot({ path: join(PICTURES, `package-${kind}-${language}.png`) })
  await page.close()
  assert.deepEqual(problems, [], `${kind} ${language}`)
  return { hosted, shown, requests: [...new Set(requests)].sort() }
}

try {
  const report = {}
  for (const [language, heading] of [['ja-JP', 'モゴモゴしているユーザー'], ['en-US', /./]]) {
    const name = language === 'ja-JP' ? heading : (await import(join(work, 'tree/app/mogomogo/texts.js'))).TEXTS.en.mogomogoingUsers
    const unbundled = await render('tree', language, name)
    const bundled = await render('bundle', language, name)
    assert.deepEqual(bundled, unbundled)
    report[language] = { heading: name, same: true, ...bundled }
  }
  console.log(JSON.stringify({ library: { sha256: library.sha256, bytes: library.bytes, commit: library.commit, dirty: library.dirty }, ...report }, null, 2))
} finally {
  await browser.close()
}
