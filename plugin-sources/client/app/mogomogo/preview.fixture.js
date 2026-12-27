/**
 * 元（honisskey の feature/mogomogo）の、作者の操作感プレビュー（packages/frontend/mogomogo-preview の、組み立ての出力）を、テストの中だけの 127.0.0.1 の一時のサーバーで配り、
 * 実際のヘッドレス Chromium で開いて、歩（walk.fixture.js）を流す道具と、取ってある控え（木の直下の plugin-mogomogo/preview/record.json）を読む道具。
 * 出力の場所は、環境変数 MOGOMOGO_PREVIEW_FILES（tools/mogomogo-preview/build.sh の OUTPUT）。無ければ、プレビューは開けない（控えを読むことは、できる）。
 * 場面の起こし方は、プレビューのソース（App.vue と fake/）に合わせた:
 * - だれかが始める・止める、自分を聞いている人数: 「デモ操作」のタブの口を押す（fake/backend.ts の setMockMogomogoing・changeVirtualListeners）
 * - 知らせの許し: プレビューは、始めるときに、本物の Notification.requestPermission() を呼ぶ。ヘッドレスでは、答える人がいないので、ブラウザーの側で、先に許しておく
 * - マイクが許可されない: プレビューに、切り替えは無い（fake/webrtc.ts の getUserMedia は、いつも通す）。プレビューが置いた navigator.mediaDevices.getUserMedia を、
 *   ブラウザーが断ったときと同じ誤り（NotAllowedError）で断る関数に、歩のあいだだけ、差し替える
 * - サーバーで無効: プレビューに、切り替えは無い（fake/backend.ts の mogomogo/config は、いつも enabled: true）。配るときに、出力の、その 1 か所だけを false に差し替える
 * - 聞くだけ・使えない（ロールの決まり）: プレビューに、切り替えは無い。配るときに、偽の利用者（shims/i.ts の $i）に、決まり（policies.mogomogoAvailability）を足す
 * プレビューが在る最後のコミット（d9be77287）の出力は、そのままでは、動かない（作者は、ページを変えたあと、プレビューを直さずに、次のコミットで消した）。配るときに、2 か所を足す（SUBSTITUTIONS）:
 * - 組み立ての定数 _DEV_（プレビューの vite.config.ts が、定義していない。本体の製品の組み立てでは false）。無いと、起動のときに ReferenceError で止まる
 * - 偽の利用者のロールの決まり（上と同じ所。ふつうの場面では available）。無いと、ページが canMogomogo を読む所で TypeError になる
 * どちらも、ページ・部品のソース（packages/frontend/src）には、触らない。差し替える所が、出力の中に、ちょうど 1 つずつ在ることを、配るときに確かめる
 * このコミットのページは、始めたとき・聞いたときに、実績（i/claim-achievement）を送る。プレビューの偽のバックエンドは、その名前を知らず、断る（NO_SUCH_ENDPOINT。だれも受けない拒否になる）。
 * 画面には出ないので、そのまま通す（ほかのページの誤りが 1 つでもあれば、落ちる）。数は、控えの「取り方」に書く
 */
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { TEXTS } from './texts.js'
import { NAMES, STILL_SCENES, readerScript, walkFailure, walkKeyboard, walkScenes, walkStill } from './walk.fixture.js'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {import('./walk.fixture.js').Side} Side
 * @typedef {import('./walk.fixture.js').Channels} Channels
 * @typedef {{ after: (cleanup: () => unknown) => void }} Cleanup 後始末の登録先
 * @typedef {{ page: Page, context: import('playwright-core').BrowserContext, pageErrors: string[], blockedRequests: string[] }} Opened 土台の openUrl が返すもののうち、ここで使う分
 * @typedef {(t: Cleanup, url: string, options: { width: number, scripts: string[] }) => Promise<Opened>} OpenUrl 土台の openUrl（ここからは、読み込まない。土台は、型の検査の対象の外）
 * @typedef {{ '元': Record<string, string>, '取り方': Record<string, string | string[]>, widths: Record<string, { channels: Channels, trees: Record<string, string[]> }> }} PreviewRecord
 */

export const PREVIEW_DIRECTORY = join(import.meta.dirname, '..', '..', 'plugin-mogomogo', 'preview')
export const PREVIEW_RECORD = join(PREVIEW_DIRECTORY, 'record.json')
/** 組み立ての出力の場所。無ければ null */
export const PREVIEW_FILES = process.env.MOGOMOGO_PREVIEW_FILES !== undefined && existsSync(join(process.env.MOGOMOGO_PREVIEW_FILES, 'index.html')) ? process.env.MOGOMOGO_PREVIEW_FILES : null
/** プレビューが、外（jsdelivr）から読む、絵の書体。同じ版の写しが、出力の隣に在れば、テストの中で返す（無ければ、止まるだけで、絵が出ない。文字と口は、変わらない） */
const ICONS_URL = 'https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.35.0/dist/'
const ICONS_FILES = PREVIEW_FILES === null ? null : join(PREVIEW_FILES, '..', 'tabler-icons-webfont-3.35.0')
/**
 * @typedef {'available' | 'listenOnly' | 'unavailable'} Availability ロールの決まり（元の $i.policies.mogomogoAvailability）
 * @typedef {{ enabled?: boolean, availability?: Availability }} Served 配り方。enabled が偽なら、無効のサーバーとして配る。availability は、偽の利用者の、ロールの決まり（省くと available）
 */

/**
 * 配るときに、出力（JS）の中で差し替える所。どれも、ちょうど 1 つ在ること（無ければ、配らずに落ちる）。
 * @param {Required<Served>} served
 * @returns {readonly (readonly [string, RegExp, string])[]} 名前、探す形、置き換え
 */
const substitutions = ({ enabled, availability }) => [
  ['組み立ての定数 _DEV_', /\nif \(_DEV_\) window\.unlockAllAchievements = /g, '\nif (false) window.unlockAllAchievements = '],
  ['偽の利用者の、ロールの決まり', /(\nvar \$i = \{\n\t\.\.\.ME,\n\ttoken: "preview-token")\n\};/g, `$1,\n\tpolicies: { mogomogoAvailability: ${JSON.stringify(availability)} }\n};`],
  ...(enabled ? [] : [/** @type {const} */ (['mogomogo/config の enabled', /(\n\t\t\tenabled: )true(,\n\t\t\ticeServers: )/g, '$1false$2'])]),
]
const TYPES = /** @type {Record<string, string>} */ ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })
/** 幅ごとの、画像の高さ（最初に見える範囲） */
const WIDTHS = Object.freeze([390, 1280])

/** だれも受けなかった拒否の、わけ（偽のバックエンドの断りの名前。無ければ、文字にしたもの）を、ページの中に控える（文書の開始時に入れる） */
const REJECTIONS_SCRIPT = `addEventListener('unhandledrejection', (event) => { (globalThis.honiplugRejections ??= []).push(String(event.reason?.code ?? event.reason)) })`
/** 通してよい拒否: 偽のバックエンドが、知らない名前の要求（実績）を断ったもの */
const UNKNOWN_ENDPOINT = 'NO_SUCH_ENDPOINT'

/** プレビューの、ページの区画（1 つめのタブの中身）と、窓 */
const ROOT = 'main > div:first-child'
const DIALOG = '[role="dialog"]'
/** ページのタブの名前 */
const PAGE_TAB = 'モゴモゴ'

/** @returns {PreviewRecord} 取ってある控え */
export const readPreviewRecord = () => JSON.parse(readFileSync(PREVIEW_RECORD, 'utf8'))

/**
 * @param {Cleanup} t
 * @param {Served} [options]
 * @returns {Promise<string>} 配っている所の URL（末尾は /）
 */
async function serve(t, { enabled = true, availability = 'available' } = {}) {
  if (PREVIEW_FILES === null) throw new Error('MOGOMOGO_PREVIEW_FILES が要ります')
  const files = PREVIEW_FILES
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    if (path === '/blank') return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>blank</title>')
    const file = normalize(join(files, path === '/' ? 'index.html' : path))
    if (!file.startsWith(files) || !existsSync(file)) return response.writeHead(404).end()
    let body = readFileSync(file)
    if (extname(file) === '.js') {
      let text = body.toString('utf8')
      for (const [name, pattern, replacement] of substitutions({ enabled, availability })) {
        if ((text.match(pattern) ?? []).length !== 1) throw new Error(`プレビューの出力の中の、差し替える所（${name}）が、ちょうど 1 つではありません`)
        text = text.replace(pattern, replacement)
      }
      body = Buffer.from(text)
    }
    return response.writeHead(200, { 'Content-Type': `${TYPES[extname(file)] ?? 'application/octet-stream'}; charset=utf-8` }).end(body)
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => { resolve(null) }) })
  t.after(() => new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('一時のサーバーを、起動できませんでした')
  return `http://127.0.0.1:${address.port}/`
}

/**
 * プレビューを開く。読む道具（READER）を、文書の開始時に入れる。
 * @param {Cleanup} t
 * @param {OpenUrl} openUrl 土台の openUrl
 * @param {number} width
 * @param {Served} [options]
 * @returns {Promise<Opened & { icons: boolean }>}
 */
export async function openPreview(t, openUrl, width, options = {}) {
  const url = await serve(t, options)
  const opened = await openUrl(t, `${url}blank`, { width, scripts: [readerScript({ root: ROOT, dialog: DIALOG }), REJECTIONS_SCRIPT] })
  await opened.context.grantPermissions(['notifications'])
  const icons = ICONS_FILES !== null && existsSync(join(ICONS_FILES, 'tabler-icons.min.css'))
  if (icons && ICONS_FILES !== null) {
    const directory = ICONS_FILES
    await opened.context.route(`${ICONS_URL}**`, (route) => {
      const file = normalize(join(directory, new URL(route.request().url()).pathname.slice(new URL(ICONS_URL).pathname.length)))
      if (!file.startsWith(directory) || !existsSync(file)) return route.abort()
      return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file), headers: { 'access-control-allow-origin': '*' } })
    })
  }
  await opened.page.goto(url)
  return { ...opened, icons }
}

/** @param {Page} page @param {string} tab タブの名前。押して、移る。ページのタブへ戻るときは、区画が、また見えるまで待つ */
async function goTab(page, tab) {
  await page.getByRole('navigation').getByRole('link', { name: tab }).click()
  await page.locator(ROOT).waitFor({ state: tab === PAGE_TAB ? 'visible' : 'hidden' })
}

/** @type {Side} プレビューの側の、場面の起こし方 */
export const previewSide = {
  root: ROOT,
  dialog: DIALOG,
  setListeners: async (page, count) => {
    await goTab(page, 'デモ操作')
    // 「あなたに聞き耳を立てている人」の箱の、2 つめの口（＋）
    const add = page.locator('main ._panel').filter({ hasText: 'あなたに聞き耳を立てている人' }).getByRole('button').nth(1)
    for (let added = 0; added < count; added += 1) await add.click()
    await goTab(page, PAGE_TAB)
  },
  setBroadcasting: async (page, name, on) => {
    await goTab(page, 'デモ操作')
    const toggle = page.locator('main ._panel').filter({ hasText: 'ほかのモゴモゴしているユーザー' }).getByText(name, { exact: true }).locator('xpath=ancestor::*[.//button][1]').getByRole('button').last()
    if (((await toggle.innerText()).trim() === NAMES.start) === on) await toggle.click()
    await page.waitForTimeout(400)
    await goTab(page, PAGE_TAB)
  },
  denyMicrophone: (page, denied) => page.evaluate((deny) => {
    const devices = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (navigator.mediaDevices))
    if (deny) {
      devices.allowed ??= devices.getUserMedia
      devices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    } else if (devices.allowed !== undefined) devices.getUserMedia = devices.allowed
  }, denied),
}

/**
 * プレビューで、歩の全部を流す（幅ごとに、ページを 6 回開く: 場面、キーボード、誤り、無効、聞くだけ、使えない）。
 * @param {Cleanup} t
 * @param {OpenUrl} openUrl 土台の openUrl
 * @param {{ shots?: boolean }} [options] shots が真なら、場面ごとの画像を、控えのディレクトリに書く
 * @returns {Promise<{ widths: PreviewRecord['widths'], chromium: string, blocked: string[], icons: boolean, unknownEndpoints: number }>}
 *   unknownEndpoints は、偽のバックエンドが断った、知らない名前の要求（実績）の数
 */
export async function walkPreview(t, openUrl, { shots = false } = {}) {
  /** @type {PreviewRecord['widths']} */
  const widths = {}
  /** @type {Set<string>} */
  const blocked = new Set()
  let chromium = ''
  let icons = false
  let unknownEndpoints = 0
  for (const width of WIDTHS) {
    /** @param {Page} page @returns {(name: string) => Promise<void>} */
    const shooter = (page) => async (name) => {
      if (!shots) return
      mkdirSync(PREVIEW_DIRECTORY, { recursive: true })
      await page.screenshot({ path: join(PREVIEW_DIRECTORY, `${name}-${width}.png`), fullPage: true })
    }
    /** @type {{ channels: Channels, trees: Record<string, string[]> }} */
    const all = { channels: {}, trees: {} }
    /** @param {import('./walk.fixture.js').Walked} walked */
    const add = (walked) => {
      Object.assign(all.channels, walked.channels)
      Object.assign(all.trees, walked.trees)
    }
    /** @param {Opened} opened ページの誤りは、偽のバックエンドが、知らない名前の要求を断ったもの（だれも受けない拒否）だけを、通す */
    const noted = async (opened) => {
      for (const url of opened.blockedRequests) blocked.add(url)
      const rejections = /** @type {string[]} */ (await opened.page.evaluate(() => Reflect.get(globalThis, 'honiplugRejections') ?? []))
      if (opened.pageErrors.length !== rejections.length || rejections.some((reason) => reason !== UNKNOWN_ENDPOINT)) {
        throw new Error(`プレビューのページの誤り: ${opened.pageErrors.join(' / ')}（だれも受けなかった拒否: ${rejections.join(' / ') || '無し'}）`)
      }
      unknownEndpoints += rejections.length
    }
    const scenes = await openPreview(t, openUrl, width)
    chromium = scenes.context.browser()?.version() ?? ''
    icons = scenes.icons
    add(await walkScenes(scenes.page, previewSide, shooter(scenes.page)))
    await noted(scenes)
    const keyboard = await openPreview(t, openUrl, width)
    add(await walkKeyboard(keyboard.page, previewSide))
    await noted(keyboard)
    const failure = await openPreview(t, openUrl, width)
    add(await walkFailure(failure.page, previewSide, shooter(failure.page)))
    await noted(failure)
    for (const still of STILL_SCENES) {
      const opened = await openPreview(t, openUrl, width, still.served)
      add(await walkStill(opened.page, previewSide, { name: still.name, shown: 'previewShown' in still ? still.previewShown : still.shown(TEXTS.ja), shot: still.shot }, shooter(opened.page)))
      await noted(opened)
    }
    widths[String(width)] = all
  }
  return { widths, chromium, blocked: [...blocked], icons, unknownEndpoints }
}