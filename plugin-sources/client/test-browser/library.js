/**
 * ライブラリを束に入れずに配る形（tools/plugin-library/）を、偽のホストの画面で確かめる土台。
 * - 束ねた形: ホストの役のページが、束ねたライブラリを import() して globalThis.honiplugLibrary に置き、置き換えの表を通して束ねたプラグインの束を import() して launch を呼ぶ
 * - 束ねる前: 同じ入口を、置き換えの表なしで（ライブラリごと）1 つに束ねて launch を呼ぶ
 * 偽のホストは host/misskey.fixture.js。通信は、ページに渡した偽の fetch・WebSocket か、127.0.0.1 の模擬サーバーだけ
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { buildLibrary } from '../tools/plugin-library/build.mjs'
import { libraryReplacement } from '../tools/plugin-library/replace.mjs'
import { openUrl, serve } from './harness.js'

const ROOT = join(import.meta.dirname, '..')

/**
 * @param {string} entry 束の入口（木の根からの場所）
 * @param {boolean} replaced 置き換えの表を通すか
 * @returns {Promise<{ code: string, inputs: string[] }>}
 */
export async function bundleEntry(entry, replaced) {
  const { outputFiles, metafile } = await build({
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    metafile: true,
    charset: 'utf8',
    logLevel: 'warning',
    plugins: replaced ? [libraryReplacement(ROOT)] : [],
  })

  return { code: outputFiles[0].text, inputs: Object.keys(metafile.inputs).sort() }
}

/** 偽のホスト（host/misskey.fixture.js）を、ページが読める形にする */
const fakeHostModule = async () => (await bundleEntry('host/misskey.fixture.js', false)).code

/** @returns {Promise<string>} 束ねたライブラリ（build.mjs が出す file そのもの） */
export async function libraryModule() {
  const out = mkdtempSync(join(tmpdir(), 'honiplug-library-page-'))
  try {
    await buildLibrary(out)
    return readFileSync(join(out, 'index.js'), 'utf8')
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

/** ページの中で動く: ホストの役。setup は、ページごとの偽の通信を置くスクリプト（globalThis.pageOptions を読む） */
const HOST_SCRIPT = `
  const { createFakeHost } = await import('/host.js')
  const { host: hostOptions, library } = globalThis.pageOptions
  const fake = createFakeHost({ ...hostOptions, origin: hostOptions.origin ?? location.origin })
  globalThis.fakeHost = fake
  if (library) globalThis.honiplugLibrary = await import('/library.js')
  const { launch } = await import('/plugin.js')
  await launch(fake.host)
  const main = document.querySelector('main')
  for (const page of fake.pages) fake.openPage(page.path, main)
  const corner = document.querySelector('#persistent')
  fake.persistents.forEach((_surface, index) => fake.openPersistent(index, corner))
  for (const widget of fake.widgets) {
    const box = document.createElement('div')
    box.className = 'widget'
    box.style.inlineSize = '300px'
    document.body.append(box)
    fake.openWidget(widget.name, box)
  }
`

/** ホストの役のページ。置く先の要素だけを持つ */
const PAGE = [
  '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>library</title><link rel="icon" href="data:,"></head>',
  '<body><header></header><main></main><div id="persistent"></div><script type="module" src="/run.js"></script></body></html>',
].join('')

/**
 * @param {import('node:test').TestContext} t
 * @param {object} options
 * @param {string} options.entry プラグインの束の入口
 * @param {boolean} options.bundled ライブラリを別に束ねた形で起こすか
 * @param {Record<string, unknown>} options.host createFakeHost の引数（origin を省くと、ページの origin）
 * @param {string} [options.setup] ページの、ほかのスクリプトより先に動かすスクリプト（偽の通信を置く）
 * @param {number} [options.width]
 * @param {Record<string, { type: string, body: string }>} [options.files]
 */
export async function openHosted(t, { entry, bundled, host, setup, width = 1280, files = {} }) {
  const [hostModule, plugin, library] = await Promise.all([fakeHostModule(), bundleEntry(entry, bundled), bundled ? libraryModule() : ''])
  const script = 'text/javascript'
  const server = await serve({
    ...files,
    '/': { type: 'text/html', body: PAGE },
    '/run.js': { type: script, body: HOST_SCRIPT },
    '/host.js': { type: script, body: hostModule },
    '/plugin.js': { type: script, body: plugin.code },
    ...(bundled ? { '/library.js': { type: script, body: library } } : {}),
  })

  t.after(server.close)
  const opened = await openUrl(t, server.url, { width, page: { host, library: bundled }, ...(setup === undefined ? {} : { scripts: [setup] }) })
  await opened.page.waitForFunction(() => document.querySelector('main msie-surface') !== null)
  return { ...opened, inputs: plugin.inputs }
}

/**
 * @param {import('playwright-core').Page} page
 * @returns {Promise<{ registered: unknown, tree: string, picture: Buffer }>} 足された物・支援技術向けの木・画面の絵（動きを止めて撮る）
 */
export async function shownAll(page) {
  const registered = await page.evaluate(() => {
    const fake = globalThis.fakeHost
    return {
      pages: fake.pages.map(({ path, title, icon }) => ({ path, title, icon })),
      navigations: fake.navigations,
      persistents: fake.persistents.length,
      widgets: fake.widgets.map(({ name }) => name),
      settings: fake.settingsSurfaces.map(({ plugin }) => plugin),
      calls: fake.calls.map(([name]) => name).filter((name) => name !== 'readStorage').sort(),
    }
  })

  return { registered, tree: await page.locator('body').ariaSnapshot(), picture: await page.screenshot({ animations: 'disabled', fullPage: true }) }
}
