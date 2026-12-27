#!/usr/bin/env node
// モゴモゴの入れ物（dist/mogomogo/）を作る。使い方: node build.mjs <画面の木の根>
// 画面の木は読むだけ。esbuild は NODE_MODULES（既定は画面の木）を読むだけで、install はしない。zod・lit・画面のライブラリは束に入れない:
// 画面の木の取り次ぎと置き換えの表（tools/plugin-library/）で、ホストが置く globalThis.interactiveUiLibrary を読む。
// 通話のライブラリ mogomogo の client（MIT。MOGOMOGO_LIB、既定は ../lib/mogomogo。読むだけ）は、束に入れる。
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const VERSION = '0.12.0'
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
    iceServers: { title: 'ICE サーバー', description: 'ブラウザーに渡す STUN/TURN サーバーの一覧です。ここに書いた値は、モゴモゴを使う人のブラウザーに送られます。' },
    sessionTimeoutSec: { title: '応答のないモゴモゴを終了するまでの時間（秒）', description: '10 以上で指定します。' },
    audio: { title: '音声' },
    'audio.maxBitrate': { title: '最大ビットレート（bps）', description: '32000〜510000 の範囲で指定します。範囲の外の値は、近い方の端の値になります。' },
  },
  en: {
    cloudflareRealtime: { title: 'Cloudflare Realtime', description: 'The WebRTC server (SFU) that relays the audio. Create an SFU app at Cloudflare dashboard > Realtime > Serverless SFU and set its App ID and App Token.' },
    'cloudflareRealtime.appId': { title: 'App ID' },
    'cloudflareRealtime.appToken': { title: 'App Token' },
    'cloudflareRealtime.baseUrl': { title: 'API URL', description: 'You usually do not need to change this.' },
    iceServers: { title: 'ICE servers', description: 'STUN/TURN servers passed to browsers. The values written here are sent to the browsers of the people who use mogomogo.' },
    sessionTimeoutSec: { title: 'Time before a mogomogo without keep-alive is closed (seconds)', description: '10 or more.' },
    audio: { title: 'Audio' },
    'audio.maxBitrate': { title: 'Max bitrate (bps)', description: 'From 32000 to 510000. A value outside the range is treated as the nearest end.' },
  },
}
/** 管理画面・ロールの画面・モデログ・実績が引く名前。文は元の locales（_role._options と _moderationLogTypes と _achievements._types）のまま */
const MANIFEST_NAMES = {
  ja: {
    policies: { canMogomogo: 'モゴモゴを許可', canListenMogomogo: '聞き耳を許可' }, moderationLogTypes: { stopMogomogo: 'モゴモゴを止める' },
    achievements: {
      mogomogo1: { title: 'はじめてのモゴモゴ', description: '初めてモゴモゴした', flavor: 'なにか聞こえる…？' },
      prickEars1: { title: '耳初め', description: '初めて聞き耳を立てた', flavor: '壁に耳あり' },
      mogomogoListeners5: { title: 'ひそひそ話のはずが', description: '一度に5人に聞き耳を立てられた' },
    },
  },
  en: {
    policies: { canMogomogo: 'Allow mogomogo', canListenMogomogo: 'Allow eavesdropping' }, moderationLogTypes: { stopMogomogo: 'Stop mogomogo' },
    achievements: {
      mogomogo1: { title: 'My first mogomogo', description: 'Mogomogo-ed for the first time', flavor: 'Can you hear something...?' },
      prickEars1: { title: 'All ears', description: 'Pricked up your ears for the first time', flavor: 'The walls have ears.' },
      mogomogoListeners5: { title: 'Not so secret after all', description: 'Five people pricked up their ears to your mogomogo at once' },
    },
  },
}
/** 画面側のコードが宣言する、ホストの口とブラウザーの機能（サーバーの CLIENT_USES の名前）。実際に使うものだけ */
const USES = ['page', 'navigation', 'widget', 'persistent', 'place:avatar', 'place:user.header', 'place:user.popup', 'place:admin.user', 'api', 'stream', 'policies',
  'deviceStore', 'userSettings', 'onLeave', 'notifications', 'microphone', 'webrtc', 'audioPlayback']
/** プラグインの口（mogomogo/…）のほかに呼ぶ、本体の口 */
const CORE_API = ['i/plugin-settings/update']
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
const NODE_MODULES = process.env.NODE_MODULES ?? '../node_modules'
const LIBRARY = resolve(process.env.MOGOMOGO_LIB ?? join(here, '../lib/mogomogo'))
const esbuild = createRequire(join(NODE_MODULES, 'x.js'))('esbuild')
const sha256 = (/** @type {Buffer | string} */ content) => createHash('sha256').update(content).digest('hex')
const json = (/** @type {unknown} */ value) => `${JSON.stringify(value, null, '\t')}\n`

/** @param {string} tree 画面の木の根 @param {string} stage 束ねる前の写しを作る場所 */
function gather(tree, stage) {
  rmSync(stage, { recursive: true, force: true })
  // 束に入れてよい物と、取り次ぎ・置き換えの表だけを写す。ほかを読んでいたら、置き換えの表か、解決できずに失敗する
  for (const part of ['app/mogomogo', 'app/misskey', 'shared', 'tools/plugin-library']) cpSync(join(tree, part), join(stage, part), { recursive: true })
  cpSync(join(here, 'src'), join(stage, 'client'), { recursive: true })
  // 試験の file（*.spec.ts）は束に入らない
  for (const part of ['client', 'util', 'error.ts']) cpSync(join(LIBRARY, 'src', part), join(stage, 'mogomogo', part), { recursive: true })
  writeFileSync(join(stage, 'package.json'), '{"type":"module"}\n')
}

/** @param {string} stage @param {string} outfile */
async function bundle(stage, outfile) {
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
  return Object.fromEntries(Object.entries(LANGUAGES).map(([name, short]) => [name, { _manifest: { title: TEXTS[short].mogomogo, description: TEXTS[short].own.about, ...MANIFEST_NAMES[short], config: CONFIG[short] }, ...TEXTS[short] }]))
}

/** @param {string} tree 画面の木の根 */
export async function buildPackage(tree) {
  const out = join(here, 'dist/mogomogo')
  const stage = join(here, '.build')
  try {
    gather(resolve(tree), stage)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(join(out, 'client'), { recursive: true })
    const inputs = await bundle(stage, join(out, 'client/index.js'))
    const { description: _inLocaleFiles, ...server } = JSON.parse(readFileSync(join(here, 'server/manifest.json'), 'utf8'))
    writeFileSync(join(out, 'manifest.json'), json({
      ...server,
      version: VERSION,
      icon: 'ti ti-microphone',
      achievements: ACHIEVEMENTS,
      client: { apiVersion: 1, entry: 'client/index.js', pages: [{ path: '/mogomogo' }], uses: USES, coreApi: CORE_API },
    }))
    cpSync(join(here, 'server/plugin.component.wasm'), join(out, 'plugin.component.wasm'))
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
  const [tree] = process.argv.slice(2)
  if (tree === undefined) {
    console.error(`使い方: node ${basename(process.argv[1])} <画面の木の根>`)
    process.exit(2)
  }
  console.log(JSON.stringify(await buildPackage(tree), null, 2))
}
