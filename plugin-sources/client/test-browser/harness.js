/**
 * ブラウザーのテストの土台。実際のヘッドレス Chromium を起動し、ページを開く。
 * 開き方は三通り。
 * - テスト用のページ（openPage）: 空の body と、test-browser/page/<題>.js（アプリの宣言・偽のインフラ層・mount）を束ねたスクリプトを、127.0.0.1 の一時サーバーで配る
 * - 出来上がった HTML（openFile）: file:// でそのまま開く
 * - ほかのサーバーが配るページ（openUrl）: 通すホスト名を渡して、そのまま開く（比べる相手の、本家のクライアント）
 * ブラウザーは開くたびに起動し、テストの終わりに必ず閉じる。127.0.0.1 と file: 以外へ向かう要求は止めて記録する
 * （本物のサーバーに向けるテストだけが、通すホスト名を、開くときに渡す）。
 */
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * @typedef {import('playwright-core').BrowserContext} BrowserContext
 * @typedef {import('playwright-core').Page} Page
 * @typedef {{ after: (cleanup: () => unknown) => void }} Cleanup 後始末の登録先。node:test の TestContext が合う
 */

const pageDirectory = join(import.meta.dirname, 'page')

/** 幅390pxで横にあふれないことを、どのテストでも確かめられるようにする */
const VIEWPORT = { width: 390, height: 844 }

const SURFACE = 'msie-surface'

/**
 * @returns {string} Chromium の実行ファイル。環境変数、playwright-core の既定、取得済みのうち最も新しいもの、の順に探す
 */
export function chromiumExecutablePath() {
  const cache = join(homedir(), '.cache', 'ms-playwright')
  const installed = existsSync(cache)
    ? readdirSync(cache)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((left, right) => Number(right.split('-')[1]) - Number(left.split('-')[1]))
      .map((name) => join(cache, name, 'chrome-linux64', 'chrome'))
    : []
  const candidates = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, chromium.executablePath(), ...installed]
  const found = candidates.find((path) => path !== undefined && existsSync(path))
  if (found === undefined) throw new Error('Chromium の実行ファイルが見つかりません')
  return found
}

/** @type {Map<string, Promise<string>>} 題から、束ねたページのスクリプトへ */
const pageScripts = new Map()

/** @param {string} title test-browser/page/<title>.js @param {boolean} moduleUrl モジュールの場所（import.meta.url）を、ページの場所にするか */
function pageScript(title, moduleUrl) {
  const key = `${title}${moduleUrl ? ' (moduleUrl)' : ''}`
  if (!pageScripts.has(key)) {
    pageScripts.set(key, build({
      entryPoints: [join(pageDirectory, `${title}.js`)],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      write: false,
      logLevel: 'warning',
      // 束ねた形（iife）には、モジュールの場所（import.meta.url）が無い。moduleUrl が真なら、ページの場所にする
      // （通知の Service Worker を、そこからの相対で登録する部品を、偽の Service Worker で試すページだけ。kit/misskey/notification.js）。
      // 偽なら、登録できないので、ページから出す通知の道を通る
      ...(moduleUrl ? { define: { 'import.meta.url': 'location.href' } } : { logOverride: { 'empty-import-meta': 'silent' } }),
    }).then((result) => result.outputFiles[0].text))
  }
  return pageScripts.get(key)
}

/**
 * 一時サーバーを 127.0.0.1 の空いているポートで起動する。
 * @param {Readonly<Record<string, { type: string, body: string }>>} files パスから、配る中身へ。無いパスは 404
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export async function serve(files) {
  const server = createServer((request, response) => {
    const file = Object.hasOwn(files, request.url) ? files[request.url] : null
    if (file !== null) response.writeHead(200, { 'Content-Type': `${file.type}; charset=utf-8` }).end(file.body)
    else response.writeHead(404).end()
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    }),
  }
}

/**
 * 127.0.0.1 の別のサーバーの前に立って、CORS の応答ヘッダーを足す中継を、127.0.0.1 の空いているポートで起動する。
 * file:// で開いたページは、どのサーバーとも別オリジンになるので、CORS のヘッダーを返さないサーバーの応答を読めない。
 * @param {string} target 中継先の `http://127.0.0.1:<port>`
 * @returns {Promise<{ url: string, close: () => Promise<void> }>} url は末尾に / の無い origin
 * @throws 中継先が 127.0.0.1 でないとき（外へは中継しない）
 */
export async function startCorsRelay(target) {
  if (new URL(target).hostname !== '127.0.0.1') throw new Error('中継先は 127.0.0.1 だけです')
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST' }
  const server = createServer((request, response) => {
    // 事前の確認（preflight）は、中継先へ渡さずにここで答える
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors).end()
      return
    }
    /** @type {Buffer[]} */
    const chunks = []
    request.on('data', (chunk) => { chunks.push(chunk) }).on('end', async () => {
      try {
        const upstream = await fetch(`${target}${request.url}`, {
          method: request.method,
          headers: { 'content-type': request.headers['content-type'] ?? '', authorization: request.headers.authorization ?? '' },
          body: Buffer.concat(chunks),
        })
        response
          .writeHead(upstream.status, { ...cors, 'content-type': upstream.headers.get('content-type') ?? 'text/plain' })
          .end(Buffer.from(await upstream.arrayBuffer()))
      } catch {
        response.writeHead(502, cors).end()
      }
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    }),
  }
}

/**
 * @typedef {object} OpenOptions
 * @property {unknown} [page] ページへ渡す値（globalThis.pageOptions）。テスト用のページは、identity（身元）と styles（差し替える CSS）と、題ごとの値を読む
 * @property {number} [width] 表示領域の幅。既定は 390
 * @property {readonly string[]} [scripts] 文書の開始時に、ページのスクリプトより先に、この順で実行するスクリプト（ホストや、偽の登録先を置く）
 * @property {readonly string[]} [args] Chromium へ足す起動の引数
 * @property {readonly string[]} [hosts] 127.0.0.1 のほかに、要求を通すホスト名。既定は、無し
 * @property {Readonly<Record<string, { type: string, body: string }>>} [files] openPage だけ: ページと同じ所から、追加で配るもの（パスから、中身へ。ホストが配る絵など）
 * @property {boolean} [moduleUrl] openPage だけ: 束ねるとき、モジュールの場所（import.meta.url）を、ページの場所にする（偽の Service Worker を登録するページ）。省くと、無いまま
 * @property {readonly string[]} [permissions] 開く前に許す、ブラウザーの許可（`notifications` など）。省くと、何も許さない（通知は「まだ答えていない」）
 */

/**
 * @typedef {object} Opened
 * @property {Page} page
 * @property {BrowserContext} context
 * @property {string[]} pageErrors ページの未捕捉エラーの文言
 * @property {string[]} consoleErrors ページがコンソールへ出したエラー
 * @property {string[]} blockedRequests 127.0.0.1 と file: と、通すと渡されたホスト以外へ向かったので止めた要求の URL
 * @property {() => Promise<string[]>} policyViolations いまの文書で起きた CSP 違反。「違反した指定 止められたもの」の並び
 */

/**
 * @param {Cleanup} t
 * @param {string} url
 * @param {OpenOptions} options
 * @returns {Promise<Opened>}
 */
async function open(t, url, { page: pageOptions = {}, width = VIEWPORT.width, scripts = [], args = [], hosts = [], permissions }) {
  // ブラウザーの設定の置き場は、起動ごとの一時の場所にする。呼び出す側が XDG_CONFIG_HOME を向け忘れても、利用者の ~/.config を変えない
  const configHome = mkdtempSync(join(tmpdir(), 'honiplug-browser-config-'))
  /** @type {Record<string, string>} */
  const env = { XDG_CONFIG_HOME: configHome }
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== 'XDG_CONFIG_HOME') env[name] = value
  const browser = await chromium.launch({ executablePath: chromiumExecutablePath(), headless: true, args: ['--no-sandbox', ...args], env })
  t.after(async () => {
    await browser.close()
    rmSync(configHome, { recursive: true, force: true })
  })
  const context = await browser.newContext({ viewport: { ...VIEWPORT, width }, acceptDownloads: true })
  if (permissions !== undefined) await context.grantPermissions([...permissions])

  /** @type {string[]} */
  const blockedRequests = []
  await context.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.hostname === '127.0.0.1' || target.protocol === 'file:' || hosts.includes(target.hostname)) return route.continue()
    blockedRequests.push(target.href)
    return route.abort()
  })
  await context.addInitScript((options) => {
    globalThis.pageOptions = options
    globalThis.policyViolations = []
    document.addEventListener('securitypolicyviolation', (event) => { globalThis.policyViolations.push(`${event.effectiveDirective} ${event.blockedURI}`) })
  }, pageOptions)
  for (const content of scripts) await context.addInitScript({ content })

  const page = await context.newPage()
  /** @type {string[]} */
  const pageErrors = []
  page.on('pageerror', (error) => { pageErrors.push(error.message) })
  /** @type {string[]} */
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  await page.goto(url)
  return { page, context, pageErrors, consoleErrors, blockedRequests, policyViolations: () => page.evaluate(() => globalThis.policyViolations) }
}

/**
 * テスト用のページを開き、mount が解決して、最初の描画が終わるのを待つ。サーバーとブラウザーは、テストの終わりに必ず閉じる。
 * スクリプトは head に置くので、アプリは body ができる前に mount を呼ぶ。
 * @param {Cleanup} t
 * @param {string} title test-browser/page/<title>.js
 * @param {OpenOptions} [options]
 * @returns {Promise<Opened>}
 */
export async function openPage(t, title, options = {}) {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="icon" href="data:,"><script src="/page.js"></script></head><body></body></html>`
  const server = await serve({
    ...options.files,
    '/': { type: 'text/html', body: html },
    '/page.js': { type: 'text/javascript', body: await pageScript(title, options.moduleUrl === true) },
  })
  t.after(server.close)
  const opened = await open(t, server.url, options)
  // ページのスクリプトが mount まで進まなかったら、ここで失敗する
  await opened.page.evaluate(() => globalThis.started.then(() => null))
  await firstRender(opened.page)
  return opened
}

/**
 * 画面の最初の描画が終わるのを待つ。mount が解決した時点では、要素は置かれているが、中身は次の描画フレームまで描かれない。
 * 待たずに、自分では待たない読み方（evaluate、count、キーボード）をすると、空の画面を相手にする。
 * @param {Page} page
 */
async function firstRender(page) {
  await page.evaluate((selector) => document.querySelector(selector).updateComplete.then(() => null), SURFACE)
}

/**
 * 出来上がった HTML を file:// で開き、画面の最初の描画が終わるのを待つ。ブラウザーは、テストの終わりに必ず閉じる。
 * @param {Cleanup} t
 * @param {string} htmlPath
 * @param {OpenOptions} [options]
 * @returns {Promise<Opened>}
 */
export async function openFile(t, htmlPath, options = {}) {
  const opened = await open(t, pathToFileURL(htmlPath).href, options)
  await opened.page.locator(SURFACE).waitFor({ state: 'attached' })
  await firstRender(opened.page)
  return opened
}

/**
 * ほかのサーバーが配るページ（本家のクライアントなど）を、そのまま開く。ページの中身は、待たない。ブラウザーは、テストの終わりに必ず閉じる。
 * 127.0.0.1 と file: のほかは、options.hosts で渡したホストだけを通す（渡さなければ、url そのものも止まる）。
 * @param {Cleanup} t
 * @param {string} url
 * @param {OpenOptions} [options]
 * @returns {Promise<Opened>}
 */
export function openUrl(t, url, options = {}) {
  return open(t, url, options)
}

/**
 * 区画が畳まれていれば、区画の名前を押して開く。開いていれば（開閉できない区画も）何もしない。
 * @param {Page} page
 * @param {string} name 区画の名前（見出しの文言）
 */
export async function expandZone(page, name) {
  const toggle = page.getByRole('heading', { name, exact: true }).getByRole('button', { expanded: false })
  if (await toggle.count() > 0) await toggle.click()
}

/**
 * @param {Page} page
 * @returns {Promise<string[]>} 配置の乱れ。文書の横スクロールと、親の箱（内容領域）から左右にはみ出した要素（流れの外の飾り = 隠してあって、押せない、重ねた要素は、除く）
 */
export function layoutProblems(page) {
  return page.evaluate((selector) => {
    const surface = document.querySelector(selector)
    /** @param {globalThis.Element} element */
    const contentBox = (element) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return {
        left: rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
        right: rect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      }
    }
    /**
     * 箱を作る、いちばん近い親。部品の要素は箱を作らない（display: contents）ことがあり、影の木の中の要素の親は、その影の木の持ち主。
     * @param {globalThis.Element} element
     * @returns {globalThis.Element}
     */
    const boxParent = (element) => {
      const parent = element.parentElement ?? /** @type {ShadowRoot} */ (element.getRootNode()).host
      return getComputedStyle(parent).display === 'contents' ? boxParent(parent) : parent
    }
    /**
     * 流れの外の飾りか: 支援技術から隠した箱（aria-hidden）の中に在って、押せず（pointer-events: none）、重ねて置いてある（position: absolute）要素。
     * 親の箱からはみ出すのが、その見た目（アバターから舞い上がる印）で、ほかの要素を押しのけない。文書の横スクロールを生めば、上の検査で、乱れとして出る
     * @param {globalThis.Element} element
     */
    const floatingDecoration = (element) => {
      const style = getComputedStyle(element)
      if (style.position !== 'absolute' || style.pointerEvents !== 'none') return false
      for (let node = /** @type {globalThis.Element | null} */ (element); node !== null; node = node.parentElement ?? /** @type {ShadowRoot} */ (node.getRootNode()).host ?? null) {
        if (node.getAttribute('aria-hidden') === 'true') return true
      }
      return false
    }
    /** @param {ParentNode} root @returns {globalThis.Element[]} 中の要素。影の木の中も */
    const within = (root) => [...root.querySelectorAll('*')].flatMap((element) => [element, ...(element.shadowRoot === null ? [] : within(element.shadowRoot))])
    const problems = []
    if (document.documentElement.scrollWidth > globalThis.innerWidth) {
      problems.push(`文書の幅 ${document.documentElement.scrollWidth}px が、表示領域 ${globalThis.innerWidth}px を超えている`)
    }
    for (const element of [surface, ...within(surface.shadowRoot)]) {
      const rect = element.getBoundingClientRect()
      // 描かれていない要素と、選択肢（部品の中に描かれる）と、流れの外の飾りは見ない
      if (rect.width === 0 || element.localName === 'option' || floatingDecoration(element)) continue
      const parent = contentBox(boxParent(element))
      if (rect.left < parent.left - 0.5 || rect.right > parent.right + 0.5) {
        const name = `${element.localName}${element.id === '' ? '' : `#${element.id}`}`
        problems.push(`${name} ${Math.round(rect.left)}..${Math.round(rect.right)} が、親 ${Math.round(parent.left)}..${Math.round(parent.right)} からはみ出している`)
      }
    }
    return problems
  }, SURFACE)
}

/**
 * 幅を変えながら配置の乱れを集め、幅を元へ戻す。
 * @param {Page} page
 * @param {readonly number[]} [widths]
 * @returns {Promise<string[]>} 「幅: 乱れ」の並び
 */
export async function layoutProblemsAtWidths(page, widths = [390, 900]) {
  const original = page.viewportSize()
  const problems = []
  for (const width of widths) {
    await page.setViewportSize({ ...original, width })
    problems.push(...(await layoutProblems(page)).map((problem) => `${width}px: ${problem}`))
  }
  await page.setViewportSize(original)
  return problems
}

/**
 * @param {Page} page
 * @returns {Promise<string>} 影の木と入力部品の値まで含めた、文書の中身
 */
export function deepContent(page) {
  return page.evaluate(() => {
    const walk = (root) => [...root.querySelectorAll('*')].map((element) => [
      element.shadowRoot === null ? '' : `${element.shadowRoot.innerHTML}\n${walk(element.shadowRoot)}`,
      'value' in element ? String(element.value) : '',
    ].join('\n')).join('\n')
    return `${document.documentElement.outerHTML}\n${walk(document)}`
  })
}

/**
 * @param {Page} page
 * @returns {Promise<string[]>} 画面に見えている文字を、行ごとに
 */
export function visibleLines(page) {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector).shadowRoot
    const text = [...root.children].map((child) => child.innerText).join('\n')
    return text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  }, SURFACE)
}

/**
 * 描かれた要素の木を、比べられる文字列の並びにする。要素は名前と全部の属性、文字は前後の空白を除いた中身。
 * 結果のファイルの Blob URL は、開くたびに変わるので、決まった文字に置き換える。
 * @param {Page} page
 * @returns {Promise<string[]>} 1行に1つの要素か文字。深さは字下げで表す
 */
export function structure(page) {
  return page.evaluate((selector) => {
    /** @type {string[]} */
    const lines = []
    /** @param {Node} node @param {number} depth */
    const walk = (node, depth) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent.trim()
        if (text !== '') lines.push(`${'  '.repeat(depth)}"${text}"`)
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return
      const attributes = [...node.attributes]
        .map(({ name, value }) => `${name}=${JSON.stringify(value.startsWith('blob:') ? 'blob:' : value)}`)
        .sort()
      lines.push(`${'  '.repeat(depth)}<${[node.localName, ...attributes].join(' ')}>`)
      for (const child of node.childNodes) walk(child, depth + 1)
    }
    for (const child of document.querySelector(selector).shadowRoot.childNodes) walk(child, 0)
    return lines
  }, SURFACE)
}

/**
 * テスト用のページ（observe.js を通したもの）で、画面に見えている行のうち、
 * present の名前、スキーマの表示名、値、失敗の文言、アダプターが出す決まった記号のどれでもないものを返す。
 * @param {Page} page
 * @returns {Promise<{ unexpected: string[], lineCount: number }>}
 */
export async function linesOutsideNamesAndValues(page) {
  const displayable = await page.evaluate(() => globalThis.testControl.displayable())
  const allowed = new Set([
    '—',
    ...displayable.names,
    ...displayable.labels,
    ...displayable.values.map((value) => value.trim()),
    ...displayable.messages,
    // 値を返さない操作の完了と、ファイルとして受け取れる結果は、操作の名前に記号を添えて示す
    ...displayable.operationNames.flatMap((name) => [`${name} ✓`, `${name} ↓`]),
  ])
  const lines = await visibleLines(page)
  return { unexpected: lines.filter((line) => !allowed.has(line)), lineCount: lines.length }
}

const CONTROL_ROLES = new Set(['textbox', 'button', 'combobox', 'spinbutton', 'checkbox', 'listbox', 'link'])

/**
 * @param {Page} page
 * @returns {Promise<{ role: string, name: string, description: string }[]>} 支援技術へ公開されている要素
 */
export async function accessibleNodes(page) {
  const session = await page.context().newCDPSession(page)
  const { nodes } = await session.send('Accessibility.getFullAXTree')
  await session.detach()
  return nodes
    .filter((node) => !node.ignored)
    .map((node) => ({ role: node.role?.value ?? '', name: node.name?.value ?? '', description: node.description?.value ?? '' }))
}

/**
 * @param {Page} page
 * @returns {Promise<{ controls: { role: string, name: string }[], elementCount: number }>}
 *   controls は、支援技術へ公開されている入力部品の役割と名前。elementCount は、文書にある入力部品の要素の数
 */
export async function accessibleControls(page) {
  const elementCount = await page.evaluate((selector) => document.querySelector(selector)
    .shadowRoot.querySelectorAll('input, select, textarea, button, a[href]').length, SURFACE)
  const controls = (await accessibleNodes(page)).filter((node) => CONTROL_ROLES.has(node.role))
  return { controls, elementCount }
}

/**
 * 偽の WebMCP の登録先を `document.modelContext` へ置くスクリプト。OpenOptions.scripts に渡して、ページのスクリプトより先に実行する。
 * 草案と同じく、同じ名前の登録は断り、options.signal の abort で解除する。ブラウザーの実物の WebMCP ではない。
 * いま登録されているツールは `globalThis.registeredTools`（名前 → ツール）に、断った登録の名前は `globalThis.refusedRegistrations` に残る。
 */
export const FAKE_MODEL_CONTEXT = `
globalThis.registeredTools = new Map()
globalThis.refusedRegistrations = []
Object.defineProperty(document, 'modelContext', { value: {
  registerTool: async (tool, { signal }) => {
    if (globalThis.registeredTools.has(tool.name)) {
      globalThis.refusedRegistrations.push(tool.name)
      throw new DOMException('同じ名前のツールが登録されています', 'InvalidStateError')
    }
    globalThis.registeredTools.set(tool.name, tool)
    signal.addEventListener('abort', () => {
      if (globalThis.registeredTools.get(tool.name) === tool) globalThis.registeredTools.delete(tool.name)
    })
  },
} })
`

/**
 * @param {Page} page FAKE_MODEL_CONTEXT を置いたページ
 * @returns {Promise<{ tools: { name: string, title: string, annotations: Record<string, boolean> }[], refused: string[] }>}
 *   tools は、いま登録されているツールの、関数を除いた部分（登録の順）。refused は、同じ名前のために断った登録
 */
export function registeredTools(page) {
  return page.evaluate(() => ({
    tools: [...globalThis.registeredTools.values()].map(({ execute, ...rest }) => rest),
    refused: globalThis.refusedRegistrations,
  }))
}

/**
 * 偽の登録先へ登録されたツールを実行する。
 * @param {Page} page
 * @param {string} name
 * @param {unknown} [input]
 * @returns {Promise<import('msie/adapter/webmcp.js').ToolResult>}
 * @throws その名前のツールが登録されていないとき
 */
export function executeTool(page, name, input = {}) {
  return page.evaluate(([toolName, value]) => {
    const tool = globalThis.registeredTools.get(toolName)
    if (tool === undefined) throw new Error(`${toolName} というツールは登録されていません`)
    return tool.execute(value)
  }, [name, input])
}
