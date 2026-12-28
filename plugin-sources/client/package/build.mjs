// モゴモゴの画面側を足して、入れ物（manifest.json・WASM・client/・訳語）にする。`plugin-sources/build.mjs` が呼ぶ。
// 画面の木（plugin-sources/client）は読むだけ。esbuild と通話のライブラリは、plugin-sources/plugins に入れた物（node_modules）を読み、install はしない。
// zod・lit・画面のライブラリは束に入れない: 画面の木の取り次ぎと置き換えの表（tools/plugin-library/）で、ホストが置く globalThis.honiplugLibrary を読む。
// 通話のライブラリ mogomogo の client（MIT。組み立て済みの dist）は、束に入れる。
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const LANGUAGES = { 'ja-JP': 'ja', 'en-US': 'en' }
/** 実績（manifest の achievements）。絵・色・枠は、元の utility/achievements.ts の ACHIEVEMENT_BADGES のまま（色は #rrggbb にした） */
const ACHIEVEMENTS = [
  { name: 'mogomogo1', image: '/fluent-emoji/1f399.png', background: ['#ffa8fc', '#90e0ff'], frame: 'bronze' },
  { name: 'prickEars1', image: '/fluent-emoji/1f430.png', background: ['#ffa8fc', '#90e0ff'], frame: 'bronze' },
  { name: 'mogomogoListeners5', image: '/fluent-emoji/1f442.png', background: ['#ffe486', '#ffa8fc'], frame: 'silver' },
]
/** 管理画面の設定の欄の見出しと説明。鍵は、サーバー側の宣言の config の道筋。en は、元の .config/example.yml の mogomogo の節の英語から */
const CONFIG = {
  ja: {
    cloudflareRealtime: { title: 'Cloudflare Realtime', description: '音声を中継するサービスです。Cloudflare のダッシュボードの「Realtime」→「Serverless SFU」でアプリを作成して、App ID と App Token を設定します。' },
    'cloudflareRealtime.appId': { title: 'App ID' },
    'cloudflareRealtime.appToken': { title: 'App Token' },
    'cloudflareRealtime.baseUrl': { title: 'API の URL', description: '通常は変更する必要はありません。' },
    iceServers: { title: 'ICE サーバー', description: 'ブラウザーに渡す STUN/TURN サーバーの一覧です。ここに書いた値は、モゴモゴを使う人のブラウザーに送られます。TURN のパスワード（credential）は値を書かず、サーバーの環境変数を {"env": "HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD"} の形で指定します。' },
    audio: { title: '音声' },
    'audio.maxBitrate': { title: '最大ビットレート（bps）', description: '32000〜510000 の範囲で指定します。範囲の外の値は、近い方の端の値になります。' },
  },
  en: {
    cloudflareRealtime: { title: 'Cloudflare Realtime', description: 'The WebRTC server (SFU) that relays the audio. Create an SFU app at Cloudflare dashboard > Realtime > Serverless SFU and set its App ID and App Token.' },
    'cloudflareRealtime.appId': { title: 'App ID' },
    'cloudflareRealtime.appToken': { title: 'App Token' },
    'cloudflareRealtime.baseUrl': { title: 'API URL', description: 'You usually do not need to change this.' },
    iceServers: { title: 'ICE servers', description: 'STUN/TURN servers passed to browsers. The values written here are sent to the browsers of the people who use mogomogo. Do not write the TURN password (credential) itself: name an environment variable of the server, as {"env": "HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD"}.' },
    audio: { title: 'Audio' },
    'audio.maxBitrate': { title: 'Max bitrate (bps)', description: 'From 32000 to 510000. A value outside the range is treated as the nearest end.' },
  },
}
/** 管理画面・ロールの画面・モデログ・実績が引く名前。文は元の locales（_role._options と _moderationLogTypes と _achievements._types）のまま */
const MANIFEST_NAMES = {
  ja: {
    policies: { canMogomogo: 'モゴモゴを許可', canListenMogomogo: '聞き耳を許可' }, moderationLogTypes: { stopMogomogo: 'モゴモゴを止める' },
    permissions: { 'read:plugin:mogomogo': 'モゴモゴを見る', 'write:plugin:mogomogo': 'モゴモゴしたり、聞き耳を立てたりする', 'write:admin:plugin:mogomogo': 'ほかの人のモゴモゴを止める' },
    achievements: {
      mogomogo1: { title: 'はじめてのモゴモゴ', description: '初めてモゴモゴした', flavor: 'なにか聞こえる…？' },
      prickEars1: { title: '耳初め', description: '初めて聞き耳を立てた', flavor: '壁に耳あり' },
      mogomogoListeners5: { title: 'ひそひそ話のはずが', description: '一度に5人に聞き耳を立てられた' },
    },
  },
  en: {
    policies: { canMogomogo: 'Allow mogomogo', canListenMogomogo: 'Allow eavesdropping' }, moderationLogTypes: { stopMogomogo: 'Stop mogomogo' },
    permissions: { 'read:plugin:mogomogo': 'View mogomogo', 'write:plugin:mogomogo': 'Mogomogo and eavesdrop', 'write:admin:plugin:mogomogo': "Stop other people's mogomogos" },
    achievements: {
      mogomogo1: { title: 'My first mogomogo', description: 'Mogomogo-ed for the first time', flavor: 'Can you hear something...?' },
      prickEars1: { title: 'All ears', description: 'Pricked up your ears for the first time', flavor: 'The walls have ears.' },
      mogomogoListeners5: { title: 'Not so secret after all', description: 'Five people pricked up their ears to your mogomogo at once' },
    },
  },
}
/** 画面側のコードが宣言する、ホストの口とブラウザーの機能（サーバーの CLIENT_USES の名前）。実際に使うものだけ */
const USES = ['page', 'navigation', 'widget', 'timelineButton', 'persistent', 'place:avatar', 'place:user.header', 'place:user.popup', 'place:admin.user', 'api', 'stream', 'policies',
  'deviceStore', 'userSettings', 'onLeave', 'notifications', 'microphone', 'webrtc', 'audioPlayback']
/** プラグインの口（mogomogo/…）のほかに呼ぶ、本体の口 */
const CORE_API = ['i/plugin-settings/update']
/** ウィジェットの名前（manifest の client.widgets の titles の鍵）の文は、画面の状態の表示名のまま */
const namesOf = (/** @type {{ mogomogoingUsers: string }} */ text) => ({ 'widget.broadcasters': text.mogomogoingUsers })
/** 通話のライブラリの表示（package.json の author と license。木に LICENSE の file が無いので、MIT の本文はここに持つ） */
const licenseOf = (/** @type {{ name: string, version: string, author: string, license: string }} */ { name, version, author, license }) => {
  if (license !== 'MIT') throw new Error(`通話のライブラリのライセンスが MIT でない: ${license}`)
  return `/*! ${name} ${version} (client). ${license} License. Copyright (c) ${author}
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */`
}

const here = fileURLToPath(new URL('.', import.meta.url))
const NODE_MODULES = join(here, '../../plugins/node_modules')
/** 通話のライブラリ。package.json の版に固定した依存（`dist/` は install の時にできる） */
const LIBRARY = join(NODE_MODULES, 'mogomogo')
const sha256 = (/** @type {Buffer | string} */ content) => createHash('sha256').update(content).digest('hex')
const json = (/** @type {unknown} */ value) => `${JSON.stringify(value, null, '\t')}\n`

/** @param {string} tree 画面の木の根 @param {string} stage 束ねる前の写しを作る場所 */
function gather(tree, stage) {
  // 束に入れてよい物と、取り次ぎ・置き換えの表だけを写す。ほかを読んでいたら、置き換えの表か、解決できずに失敗する
  for (const part of ['app/mogomogo', 'tools/plugin-library']) cpSync(join(tree, part), join(stage, part), { recursive: true })
  cpSync(join(here, 'src'), join(stage, 'client'), { recursive: true })
  for (const part of ['client', 'util', 'error.js']) cpSync(join(LIBRARY, 'dist', part), join(stage, 'mogomogo', part), { recursive: true })
  writeFileSync(join(stage, 'package.json'), '{"type":"module"}\n')
}

/** @param {string} stage @param {string} outfile */
async function bundle(stage, outfile) {
  const esbuild = createRequire(join(NODE_MODULES, 'x.js'))('esbuild')
  const { libraryReplacement } = await import(`${pathToFileURL(join(stage, 'tools/plugin-library/replace.mjs')).href}?t=${Date.now()}`)
  const { metafile } = await esbuild.build({
    absWorkingDir: stage,
    entryPoints: ['client/entry.js'],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    charset: 'utf8',
    plugins: [libraryReplacement(stage)],
    metafile: true,
    logLevel: 'warning',
    banner: { js: `/*! mogomogo screen. AGPL-3.0-only (SPDX-FileCopyrightText: syuilo and misskey-project) */\n${licenseOf(JSON.parse(readFileSync(join(LIBRARY, 'package.json'), 'utf8')))}` },
  })
  const outside = Object.keys(metafile.inputs).filter((input) => !resolve(stage, input).startsWith(`${stage}/`))
  if (outside.length > 0) throw new Error(`束に、写しの外の file が入った: ${outside.join(', ')}`)
  return Object.keys(metafile.inputs).sort()
}

/** @param {string} stage @returns {Promise<Record<string, object>>} 言語の名前から、訳語の file の中身へ（texts.js の文と _manifest） */
async function locales(stage) {
  const { TEXTS } = await import(`${pathToFileURL(join(stage, 'app/mogomogo/texts.js')).href}?t=${Date.now()}`)
  return Object.fromEntries(Object.entries(LANGUAGES).map(([name, short]) => [name, { _manifest: { title: TEXTS[short].mogomogo, description: TEXTS[short].own.about, ...MANIFEST_NAMES[short], names: namesOf(TEXTS[short]), config: CONFIG[short] }, ...TEXTS[short] }]))
}

/** 画面側の記述（plugin.js）も版を持つので、manifest の版と同じでなければ止める @param {string} stage @param {string} version */
async function checkVersion(stage, version) {
  const { mogomogoPlugin } = await import(`${pathToFileURL(join(stage, 'app/mogomogo/plugin.js')).href}?t=${Date.now()}`)
  const screen = mogomogoPlugin('ja').version
  if (screen !== version) throw new Error(`版が合わない: manifest.json は ${version}、app/mogomogo/plugin.js は ${screen}`)
}

/**
 * @param {string} tree 画面の木の根
 * @param {string} server サーバー側の manifest.json と plugin.component.wasm がある所
 * @param {string} out 入れ物を書く所（中身は作り直す）
 */
export async function buildPackage(tree, server, out) {
  const stage = realpathSync(mkdtempSync(join(tmpdir(), 'mogomogo-screen-')))
  try {
    gather(resolve(tree), stage)
    const { description: _inLocaleFiles, ...manifest } = JSON.parse(readFileSync(join(server, 'manifest.json'), 'utf8'))
    await checkVersion(stage, manifest.version)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(join(out, 'client'), { recursive: true })
    const inputs = await bundle(stage, join(out, 'client/index.js'))
    writeFileSync(join(out, 'manifest.json'), json({
      ...manifest,
      icon: 'ti ti-microphone',
      achievements: ACHIEVEMENTS,
      // ログイン中は画面を開いた後、未ログインはページを開いた時に読む。ナビとウィジェットは、読む前に、許されている人にだけ出す（ウィジェットは聞ける人だけ = app.js の broadcasters を読む条件）
      client: {
        apiVersion: 1,
        entry: 'client/index.js',
        load: { signedIn: 'shown', signedOut: 'opened' },
        pages: [{ path: '/mogomogo', navigation: { before: 'games', policies: ['canMogomogo', 'canListenMogomogo'] } }],
        widgets: [{ name: 'broadcasters', titles: ['widget.broadcasters'], page: '/mogomogo', policies: ['canListenMogomogo'] }],
        // 配信できる人にだけ（窓は、自分のモゴモゴの区画）
        timelineButton: { policies: ['canMogomogo'] },
        uses: USES,
        coreApi: CORE_API,
      },
    }))
    cpSync(join(server, 'plugin.component.wasm'), join(out, 'plugin.component.wasm'))
    for (const [language, words] of Object.entries(await locales(stage))) writeFileSync(join(out, `locale.${language}.json`), json(words))
    const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => relative(out, join(entry.parentPath, entry.name))).sort()
      .map((name) => { const content = readFileSync(join(out, name)); return { name, bytes: content.length, sha256: sha256(content) } })
    const code = readFileSync(join(out, 'client/index.js'))
    return {
      out,
      inputs,
      bundle: { bytes: code.length, gzipBytes: gzipSync(code, { level: 9 }).length },
      digest: sha256(files.map((file) => `${file.sha256}  ${file.name}\n`).join('')),
      files,
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tree, server, out] = process.argv.slice(2)
  if (out === undefined) {
    console.error('使い方: node build.mjs <画面の木の根> <サーバー側の manifest.json と WASM がある所> <入れ物を書く所>（ふつうは ../../build.mjs から）')
    process.exit(2)
  }
  console.log(JSON.stringify(await buildPackage(tree, server, out), null, 2))
}
