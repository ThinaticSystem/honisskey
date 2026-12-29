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
/** 画面側のコードが宣言する、ホストの口とブラウザーの機能（サーバーの CLIENT_USES の名前）。実際に使うものだけ */
const USES = [
  'page',
  'navigation',
  'widget',
  'timelineButton',
  'persistent',
  'place:avatar',
  'place:user.header',
  'place:user.popup',
  'place:admin.user',
  'api',
  'stream',
  'policies',
  'deviceStore',
  'userSettings',
  'onLeave',
  'notifications',
  'microphone',
  'webrtc',
  'audioPlayback',
]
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
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN \
THE SOFTWARE.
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
    banner: {
      js: `/*! mogomogo screen. AGPL-3.0-only (SPDX-FileCopyrightText: syuilo and misskey-project) */\n${licenseOf(JSON.parse(readFileSync(join(LIBRARY,
        'package.json'), 'utf8')))}`,
    },
  })
  const outside = Object.keys(metafile.inputs).filter((input) => !resolve(stage, input).startsWith(`${stage}/`))
  if (outside.length > 0) throw new Error(`束に、写しの外の file が入った: ${outside.join(', ')}`)
  return Object.keys(metafile.inputs).sort()
}

/** @param {string} stage @returns {Promise<Record<string, object>>} 言語の名前から、訳語の file の中身へ（texts.js の文と _manifest） */
async function locales(stage, { CONFIG, MANIFEST_NAMES, namesOf }) {
  const { TEXTS } = await import(`${pathToFileURL(join(stage, 'app/mogomogo/texts.js')).href}?t=${Date.now()}`)
  return Object.fromEntries(
    Object.entries(LANGUAGES).map(([name, short]) => [
      name,
      {
        _manifest: {
          title: TEXTS[short].mogomogo,
          description: TEXTS[short].own.about,
          ...MANIFEST_NAMES[short],
          names: namesOf(TEXTS[short]),
          config: CONFIG[short],
        },
        ...TEXTS[short],
      },
    ]),
  )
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
    const words = await import(`${pathToFileURL(join(stage, 'app/mogomogo/package.js')).href}?t=${Date.now()}`)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(join(out, 'client'), { recursive: true })
    const inputs = await bundle(stage, join(out, 'client/index.js'))
    writeFileSync(join(out, 'manifest.json'), json({
      ...manifest,
      icon: 'ti ti-microphone',
      achievements: words.ACHIEVEMENTS,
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
    for (const [language, messages] of Object.entries(await locales(stage, words))) writeFileSync(join(out, `locale.${language}.json`), json(messages))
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
