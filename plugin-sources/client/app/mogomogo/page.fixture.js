/**
 * モゴモゴのページ（こちらのレンダラーが描いたもの）から、出ている文字と、口（役割と名前）を読む道具と、
 * 元（作者の操作感プレビュー）と同じ歩（walk.fixture.js）を、こちらのページで流す道具、元の控えとの違いを数える道具。
 * plugin.page.test.js（偽のホスト）と real.plugin.test.js（フォーク）が使う。
 * ブラウザーを開く口は、テストから受け取る（土台の test-browser/harness.js は、型の検査の対象の外なので、ここからは、読み込まない）
 */
import { asRealComponents } from './shims.fixture.js'
import { STILL_SCENES, differencesBetween, readerScript, walkFailure, walkKeyboard, walkScenes, walkStill } from './walk.fixture.js'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {{ lines: string[], controls: string[] }} Scene 出ている文字（上から）と、口（「役割 名前」。上から）
 * @typedef {{ after: (cleanup: () => unknown) => void }} Cleanup 後始末の登録先
 * @typedef {(t: Cleanup, title: string, options: { width: number, scripts: string[], page: unknown, files: typeof HOST_FILES, permissions: string[] }) => Promise<{ page: Page }>} OpenPage 土台の openPage
 */

/** ページの面（どのページにも残る面は、place 属性を持つ） */
const SURFACE = 'interactive-ui-surface:not([place])'
/** 比べる口の役割 */
const ROLES = new Set(['button', 'checkbox', 'radio', 'radiogroup', 'link', 'alertdialog'])
/** 書体の絵の字（私用の領域）。名前に混ざるので、除く */
const GLYPH = /[\uE000-\uF8FF]/gu

/** @param {string} text @returns {string} 絵の字を除いて、空白を詰めたもの */
const tidy = (text) => text.replace(GLYPH, '').replace(/\s+/g, ' ').trim()

/**
 * 本家の「初期設定」の窓（アカウントを作ったあと、済ませるまで、起動のたびに出る。画面の口を覆う）を、この端末でだけ、出さない。サーバーには、書かない:
 * クライアントが、起動のときに読む、クライアントの保存場所（i/registry/get-all の、scope が client・base の答え）に、済ませた印（accountSetupWizard: -1。画面で済ませたときと、同じ値）を、
 * ページの中で、足して渡す（ページの fetch を包む。要求は、そのまま、サーバーへ届き、答えの、その 1 項目だけを、足す）。サーバーに、済ませた印の無い利用者（管理者）で、画面を開くときに使う。
 * クライアントを開く（goto）前に呼ぶ
 * @param {Page} page
 */
export async function withoutSetupWizard(page) {
  await page.addInitScript(() => {
    const send = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const response = await send(input, init)
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      if (!url.endsWith('/api/i/registry/get-all') || !response.ok || typeof init?.body !== 'string') return response
      const { scope = [] } = /** @type {{ scope?: unknown[] }} */ (JSON.parse(init.body))
      if (scope[0] !== 'client' || scope[1] !== 'base') return response
      return new Response(JSON.stringify({ ...await response.clone().json(), accountSetupWizard: -1 }), { status: response.status, headers: { 'content-type': 'application/json' } })
    }
  })
}

/**
 * その API の答えに、この端末でだけ、項目を重ねる。サーバーには、書かない（ページの fetch を包む。要求は、そのまま、サーバーへ届き、答えの、渡した項目だけを、替える）。
 * サーバーの設定を変えないと出ない場面を、クライアントの中でだけ作るときに使う（元の側の「設定ファイルで、設定されていない」= admin/meta の mogomogoConfigured が偽）。
 * クライアントを開く（goto）前に呼ぶ
 * @param {Page} page
 * @param {string} endpoint API の名前（`admin/meta` の形）
 * @param {Record<string, unknown>} patch 答えに重ねる項目
 */
export async function withAnswerPatched(page, endpoint, patch) {
  await page.addInitScript(([name, patched]) => {
    const send = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const response = await send(input, init)
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
      if (!url.endsWith(`/api/${name}`) || !response.ok) return response
      return new Response(JSON.stringify({ ...await response.clone().json(), ...patched }), { status: response.status, headers: { 'content-type': 'application/json' } })
    }
  }, /** @type {[string, Record<string, unknown>]} */ ([endpoint, patch]))
}

/**
 * @param {Page} page
 * @returns {Promise<Scene>} 面に出ている文字（上から。1 行ずつ）と、支援技術へ公開されている口（「役割 名前」。上から）
 */
export async function shownScene(page) {
  const lines = await page.evaluate((selector) => {
    const surface = document.querySelector(selector)
    return surface === null || !(surface instanceof HTMLElement) ? [] : (surface.shadowRoot?.firstElementChild instanceof HTMLElement ? surface.shadowRoot.firstElementChild.innerText : '').split('\n')
  }, SURFACE)
  // 面の中だけの、支援技術向けの木（影の木の中も）。1 行に 1 つ、`- 役割 "名前" [状態]` の形で返る
  const snapshot = await page.locator(SURFACE).ariaSnapshot()
  const controls = snapshot.split('\n').flatMap((line) => {
    const found = /^\s*- (\w+)(?: "((?:[^"\\]|\\.)*)")?/.exec(line)
    return found === null || !ROLES.has(found[1]) ? [] : [`${found[1]} ${tidy((found[2] ?? '').replace(/\\(.)/g, '$1'))}`]
  })
  return { lines: lines.map(tidy).filter((line) => line !== ''), controls }
}

/** 違いの、わけ。a 部品・見た目（レンダラーの仕事）、b 宣言の語、c ホストの入口の枠、d 元の側の事情 */
export const REASONS = Object.freeze(['a', 'b', 'c', 'd'])

/** 絵文字の絵の代わり（中身の無い SVG） */
const EMPTY_SVG = Object.freeze({ type: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"/>' })
/**
 * 偽のホストが配るもの。本家のサーバーが配っている、絵文字の絵（Twemoji）の代わり。宣言が、Misskey の語彙の絵に使う 3 つ（🐰 🐶 🤐）と、アバターの印（🎶）だけ。
 * 土台の openPage の files に渡す（無いと、絵の要求が 404 になり、コンソールに誤りが出る）
 */
export const HOST_FILES = Object.freeze({ '/twemoji/1f430.svg': EMPTY_SVG, '/twemoji/1f436.svg': EMPTY_SVG, '/twemoji/1f910.svg': EMPTY_SVG, '/twemoji/1f3b6.svg': EMPTY_SVG })

/** 歩（walk.fixture.js）を流すときの、こちらの側の、ページの区画と、窓 */
const WALK_ROOT = SURFACE
const WALK_DIALOG = 'dialog[open]'
/** 元のプレビューの偽の機器（fake/webrtc.ts の PREVIEW_DEVICES）。どれも 2 チャンネル。比べるときは、こちらの偽のインフラ層にも、同じ機器を渡す */
const PREVIEW_DEVICES = Object.freeze([
  { id: 'tone', label: 'テスト音（マイクの代わり）' },
  { id: 'lofi', label: 'オーディオインターフェース（ローファイ曲）' },
  { id: 'arp', label: 'ループバック（シンセ曲）' },
])
/** 元のプレビューで、聞いている相手を、聞いている人数（控えの「配信中」の場面の値。偽のバックエンドが、仮の聞き手を 1 人、足している）。こちらの偽のインフラ層にも、同じ数を渡す */
const PREVIEW_LISTENED_BY = 2
/** 元のプレビューの偽のバックエンドの、通信の待ち（fake/backend.ts の LATENCY_MS） */
const PREVIEW_LATENCY_IN_MS = 120
/**
 * 場面の歩（読み込みの移り変わりを取るページ）だけは、こちらの通信の待ちを、長くする。
 * 移り変わりは、相の並びで取る（長さでは、取らない）ので、並びは変わらない。機械が重くて、ページの支度が、通信の待ちより長くかかると、初めの相（待ちの印だけ）が、出る前に過ぎるので、それを避ける
 */
const SCENES_LATENCY_IN_MS = 400
/** 偽の利用者の、名前から id へ（infra.fake.js の HOSTS） */
const USER_IDS = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({ ゆずはら: 'yuzu', ぽぽ: 'popo', にゃんこDJ: 'nyanko' }))

/** @type {import('./walk.fixture.js').Side} こちらの側（偽のホストと、偽のインフラ層）の、場面の起こし方 */
export const ourSide = {
  root: WALK_ROOT,
  dialog: WALK_DIALOG,
  setListeners: (page, count) => page.evaluate((listeners) => { Reflect.get(globalThis, 'mogomogoFake').setListeners(listeners) }, count),
  setBroadcasting: (page, name, on) => page.evaluate(([id, broadcasting]) => { Reflect.get(globalThis, 'mogomogoFake').setBroadcasting(id, broadcasting) }, /** @type {[string, boolean]} */ ([USER_IDS[name], on])),
  // 偽のインフラ層の失敗は、次の 1 回だけ。許す側は、何もしなくてよい
  denyMicrophone: (page, denied) => page.evaluate((deny) => { if (deny) Reflect.get(globalThis, 'mogomogoFake').failNext('start', 'micNotAllowed') }, denied),
}

/**
 * こちらのページ（偽のホスト）で、歩の全部を流す（ページを 5 回開く: 場面、キーボード、誤り、聞くだけ、使えない）。元のプレビューで流すもの（preview.fixture.js の walkPreview）と、同じ歩。
 * 「無効」は、開かない: サーバーで無効のとき、ホストは、プラグインを起こさないので、こちらには、この場面のページが、無い（控えは、どれも、空。元の控えに在るものは、全部、違いに出る）。
 * @param {Cleanup} t
 * @param {OpenPage} openPage 土台の openPage
 * @param {number} width
 * @param {import('./texts.js').Texts} texts 何も押さない場面で、出るはずの文を取る文言
 * @returns {Promise<import('./walk.fixture.js').Channels>}
 */
export async function walkOurs(t, openPage, width, texts) {
  /** @param {Record<string, unknown>} [fake] @param {number} [latencyInMs] */
  const open = async (fake = {}, latencyInMs = PREVIEW_LATENCY_IN_MS) => (await openPage(t, 'mogomogoPlugin', {
    width,
    scripts: [readerScript({ root: WALK_ROOT, dialog: WALK_DIALOG })],
    files: HOST_FILES,
    // 元の側（プレビュー）の歩と同じに、通知は、許してある端末にする
    permissions: ['notifications'],
    page: { path: '/mogomogo', fake: { devices: PREVIEW_DEVICES, listenedBy: PREVIEW_LISTENED_BY, ...fake }, latencyInMs },
  })).page
  /** @type {import('./walk.fixture.js').Channels} */
  const channels = {
    ...(await walkScenes(await open({}, SCENES_LATENCY_IN_MS), ourSide)).channels,
    ...(await walkKeyboard(await open(), ourSide)).channels,
    ...(await walkFailure(await open(), ourSide)).channels,
  }
  for (const still of STILL_SCENES) {
    if (still.fake === null) for (const kind of ['文字', '口', '絵', 'ページの外']) channels[`${still.name}／${kind}`] = []
    else Object.assign(channels, (await walkStill(await open(still.fake), ourSide, { name: still.name, shown: still.shown(texts) })).channels)
  }
  return channels
}

/**
 * @typedef {Omit<import('./walk.fixture.js').Difference, 'side'> & { side: 'source' | 'ours' | 'both' | 'preview' | 'real', basis: 'measured' | 'component' | 'shim' }} Counted
 *   数えた違い 1 つ。basis は、何と何を比べて出た違いか。
 *   - measured: こちらと、元。動かして取った控えとも、本家の部品への読み替え（shims.fixture.js）とも、違う
 *   - component: こちらと、元。控え（プレビューの代わりの部品）とは同じだが、本家の部品への読み替えとは、違う（代わりの部品に隠れていた違い。ソースの読みで数えた）
 *   - shim: プレビューの控えと、本家の部品への読み替え（元の側の事情。こちらは、関わらない）。side は、preview（控えにだけ在る）か real（本家の部品にだけ在る）
 */

/**
 * 元の控えと、こちらの歩の、違いを数える。こちらと比べる相手は、控えを、本家の部品の出方に読み替えたもの。読み替えた所そのもの（プレビューの側の事情）も、別に数える。
 * @param {import('./walk.fixture.js').Channels} preview 元のプレビューを動かして取った控え
 * @param {import('./walk.fixture.js').Channels} ours こちらの歩
 * @returns {Counted[]}
 */
export function countedDifferences(preview, ours) {
  const key = (/** @type {import('./walk.fixture.js').Difference} */ difference) => JSON.stringify([difference.scene, difference.kind, difference.side, difference.text])
  const real = asRealComponents(preview)
  /** @type {Map<string, number>} こちらと、控えそのものの違い（違いごとの数） */
  const measured = new Map()
  for (const difference of differencesBetween(preview, ours)) measured.set(key(difference), (measured.get(key(difference)) ?? 0) + 1)
  return [
    ...differencesBetween(real, ours).map((difference) => {
      const left = measured.get(key(difference)) ?? 0
      if (left > 0) measured.set(key(difference), left - 1)
      return /** @type {Counted} */ ({ ...difference, basis: left > 0 ? 'measured' : 'component' })
    }),
    ...differencesBetween(preview, real).map((difference) => /** @type {Counted} */ ({ ...difference, side: difference.side === 'source' ? 'preview' : difference.side === 'ours' ? 'real' : 'both', basis: 'shim' })),
  ]
}