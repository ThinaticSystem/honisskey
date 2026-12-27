// 束そのもの（dist/mogomogo/client/index.js。通話のライブラリ入り）が、Chromium で話して聞けるかを確かめる。使い方:
//   SCREEN_TREE=<画面の木> node test/audio-check.mjs（先に sh test/run.sh <画面の木> で dist/ を作る）
// サーバーと通話の相手は、画面の木の試験の道具（app/mogomogo/real/audio.server.fixture.js と tools/honisskey-ref/loopback.mjs）。ホストは偽のホスト、画面のライブラリは本物の束
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const SCREEN = resolve(process.env.SCREEN_TREE ?? '..')
const NODE_MODULES = process.env.NODE_MODULES ?? join(SCREEN, 'node_modules')
const require_ = createRequire(join(NODE_MODULES, 'x.js'))
const { chromium } = require_('playwright-core')
const esbuild = require_('esbuild')
const from = (/** @type {string} */ path) => import(pathToFileURL(join(SCREEN, path)).href)
const { chromiumExecutablePath } = await from('test-browser/harness.js')
const { installPeers } = await from('tools/honisskey-ref/loopback.mjs')
const { startServer, USERS } = await from('app/mogomogo/real/audio.server.fixture.js')
const { buildLibrary } = await from('tools/plugin-library/build.mjs')
const { HOST_FILES } = await from('app/mogomogo/page.fixture.js')
const { TEXTS } = await from('app/mogomogo/texts.js')
const T = TEXTS.ja

const temporary = mkdtempSync(join(tmpdir(), 'mogomogo-bundle-'))
const libraryOut = join(temporary, 'library')
await buildLibrary(libraryOut)
const page_ = (await esbuild.build({
  stdin: {
    contents: `
      import { createFakeHost } from './host/misskey.fixture.js'
      import { hostStandIn } from './app/mogomogo/real/host.fixture.js'
      const { token, user } = globalThis.pageOptions
      const fake = createFakeHost({ origin: location.origin, user, token, language: 'ja-JP', plugin: 'mogomogo' })
      globalThis.started = (async () => {
        globalThis.honiplugLibrary = await import('/library/index.js')
        Object.assign(fake.host, (await hostStandIn({ origin: location.origin, token })).ports)
        const { launch } = await import('/dist/index.js')
        await launch(fake.host)
        if (document.body === null) await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
        document.body.append(document.createElement('main'))
        fake.openPage('/mogomogo', document.querySelector('main'))
        // 聞いている行（音量の欄がある）は、どのページにも残る面
        fake.persistents.forEach((_placed, index) => { const box = document.createElement('aside'); document.body.append(box); fake.openPersistent(index, box) })
        globalThis.calls = () => fake.calls
      })()
    `,
    resolveDir: SCREEN,
    loader: 'js',
  },
  bundle: true, format: 'iife', platform: 'browser', target: 'es2022', write: false, external: ['/library/*', '/dist/*'], logOverride: { 'empty-import-meta': 'silent' }, logLevel: 'warning',
})).outputFiles[0].text

const browser = await chromium.launch({
  executablePath: chromiumExecutablePath(), headless: true,
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  env: { ...process.env, XDG_CONFIG_HOME: join(temporary, 'config') },
})
let server
try {
  const peers = await (await browser.newContext()).newPage()
  await peers.evaluate(installPeers)
  server = await startServer({
    peers: (method, ...args) => peers.evaluate(([name, given]) => Reflect.get(globalThis, 'honiplugLoopback')[name](...given), [method, args]),
    files: {
      ...HOST_FILES,
      '/': { type: 'text/html', body: '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>bundle</title><link rel="icon" href="data:,"><script src="/page.js"></script></head><body></body></html>' },
      '/page.js': { type: 'text/javascript', body: page_ },
      '/library/index.js': { type: 'text/javascript', body: readFileSync(join(libraryOut, 'index.js'), 'utf8') },
      '/dist/index.js': { type: 'text/javascript', body: readFileSync(join(root, 'dist/mogomogo/client/index.js'), 'utf8') },
    },
  })
  const problems = []
  const open = async (token) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await context.grantPermissions(['microphone'], { origin: server.origin })
    await context.addInitScript((options) => { globalThis.pageOptions = options }, { token, user: { id: USERS[token].id, username: USERS[token].username, avatarUrl: USERS[token].avatarUrl } })
    await context.routeWebSocket(/\/streaming/, server.stream)
    const page = await context.newPage()
    page.on('pageerror', (error) => problems.push(String(error)))
    await page.goto(server.origin)
    await page.evaluate(() => globalThis.started)
    return page
  }
  const a = await open('token-a')
  const b = await open('token-b')
  await a.getByRole('button', { name: T.start, exact: true }).click()
  await a.getByRole('button', { name: T.stop, exact: true }).first().waitFor({ timeout: 30_000 })
  await b.getByRole('button', { name: T.prickEarsShort }).first().click()
  await b.getByRole('button', { name: T.foldEarsShort }).first().waitFor({ timeout: 30_000 })
  await a.getByText(T.listenersCount.replace('{n}', '1')).first().waitFor({ timeout: 30_000 })
  // 音量を変えさせないブラウザー（iOS）では、聞いている行に音量の欄を出さない。まず、変えられるブラウザーでは在ること
  const volume = b.getByRole('slider')
  await volume.first().waitFor({ timeout: 10_000 })
  await b.context().addInitScript(() => { Object.defineProperty(HTMLMediaElement.prototype, 'volume', { configurable: true, get: () => 1, set: () => {} }) })
  await b.reload()
  await b.evaluate(() => globalThis.started)
  await b.getByRole('button', { name: T.prickEarsShort }).first().click()
  await b.getByRole('button', { name: T.foldEarsShort }).first().waitFor({ timeout: 30_000 })
  await b.getByText(T.listenersCount.replace('{n}', '1')).first().waitFor({ timeout: 30_000 })
  assert.equal(await volume.count(), 0, '音量を変えられないブラウザーなのに、音量の欄が出ている')
  await a.getByRole('button', { name: T.stop, exact: true }).first().click()
  await b.getByRole('button', { name: T.prickEarsShort }).first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
  await b.getByText(T.endedBy.replace('{name}', USERS['token-a'].name)).first().waitFor({ timeout: 30_000 })
  const achievements = async (page) => (await page.evaluate(() => globalThis.calls())).filter(([name]) => name === 'claimAchievement').map((call) => call[1])
  const report = {
    requestsA: [...new Set(server.state.requests.filter((request) => request.user === 'usera').map((request) => request.endpoint))],
    requestsB: [...new Set(server.state.requests.filter((request) => request.user === 'userb').map((request) => request.endpoint))],
    achievementsA: await achievements(a),
    achievementsB: await achievements(b),
  }
  assert.deepEqual(problems, [])
  assert.deepEqual(report.achievementsA, ['mogomogo1'])
  assert.deepEqual(report.achievementsB, ['prickEars1'])
  console.log(JSON.stringify({ ok: true, ...report }, null, 2))
} finally {
  await browser.close()
  await server?.close()
  rmSync(temporary, { recursive: true, force: true })
}
