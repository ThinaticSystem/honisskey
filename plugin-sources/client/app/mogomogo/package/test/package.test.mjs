// 入れ物の試験。使い方: sh test/run.sh <サーバー側の manifest.json と WASM がある所>（画面の木の写しを作ってから、ここを流す）
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { libraryFrom } from './library-of.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const tree = process.env.TREE_COPY ?? join(root, '../../../work/tree')
const server = /** @type {string} */ (process.env.SERVER_DIR)
const out = join(root, '../../../work/dist/mogomogo')
const bundle = join(out, 'client/index.js')
const node = (/** @type {string[]} */ ...args) => JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
const read = (/** @type {string} */ path) => JSON.parse(readFileSync(path, 'utf8'))
const sha256 = (/** @type {string} */ path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const libraryOf = () => libraryFrom(tree)

const build = () => node(join(root, 'build.mjs'), tree, server, out)
const first = build()

test('2 回作っても同じ中身', () => {
  assert.deepEqual(build().files, first.files)
})

test('画面の file は、サーバーが載せる拡張子と名前だけ', () => {
  const names = readdirSync(join(out, 'client'), { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory())
    .map((entry) => relative(out, join(entry.parentPath, entry.name)))
  assert.deepEqual(names, ['client/index.js'])
  for (const name of names) assert.match(name, /^client(\/[A-Za-z0-9._-]+)+\.(js|json|svg|png|webp|woff2|wasm)$/)
})

test('束に入るのは app/mogomogo/・取り次ぎ・通話のライブラリの client だけで、zod・lit・画面のライブラリは入らない', () => {
  const allowed = /^(app\/mogomogo\/|tools\/plugin-library\/shim\.js$|mogomogo\/(client\/|util\/|error\.js$))/
  for (const input of first.inputs) assert.match(input, allowed)
  assert.doesNotMatch(readFileSync(bundle, 'utf8'), /Invalid input|LitElement|customElements|msie-surface|from\s*["']|import\(/)
  assert.ok(first.inputs.includes('mogomogo/client/session.js'))
  assert.match(readFileSync(bundle, 'utf8'), /MIT License\. Copyright \(c\) ThinaticSystem\n \* Permission is hereby granted/)
})

// 束ねたライブラリが出す名前は、ここで並べる module の名前と同じ（画面の木の host/misskey.library.test.js が確かめる）
test('束が読み込みの時にライブラリから読む名前は、ライブラリが出す名前の中にある', async () => {
  const placed = await libraryOf()
  /** @type {Set<string>} */
  const read_ = new Set()
  globalThis.honiplugLibrary = new Proxy(placed, { get: (target, name) => { read_.add(String(name)); return Reflect.get(target, name) } })
  await import(`${bundle}?names`)
  delete globalThis.honiplugLibrary

  assert.ok(read_.size > 5, [...read_].join(' '))
  assert.deepEqual([...read_].filter((name) => !(name in placed)), [])
})

test('manifest は、サーバー側の宣言（版も）と WASM を変えず、client・icon を足し、説明を訳語へ移す', () => {
  const base = read(join(server, 'manifest.json'))
  const { client, icon: _icon, achievements: _achievements, ...rest } = read(join(out, 'manifest.json'))
  const { description, ...expected } = base
  assert.deepEqual(rest, expected)
  assert.equal(typeof description, 'string')

  // 宣言の決まりは、サーバーの宣言にある真偽の決まりで、ウィジェットの題の鍵は訳語に在る
  const declared = read(join(out, 'manifest.json'))
  assert.deepEqual(
    [...client.pages[0].navigation.policies, ...client.widgets[0].policies, ...client.timelineButton.policies].filter(
      (name) => declared.policies[name]?.type !== 'boolean',
    ),
    [],
  )

  assert.equal(sha256(join(out, 'plugin.component.wasm')), sha256(join(server, 'plugin.component.wasm')))
})

/** 差し込み口を使う印: 画面の宣言の設定の鍵から、uses の名前へ */
const SLOT_USES = {
  page: ['page'],
  navigation: ['navigation'],
  widget: ['widget'],
  timelineButton: ['timelineButton'],
  persistent: ['persistent'],
  avatarMark: ['place:avatar'],
  userActions: ['place:user.header', 'place:user.popup'],
  adminUserActions: ['place:admin.user'],
  settings: ['userSettings'],
  notification: ['notifications'],
}
/** 通信とブラウザーの機能を使う印: uses の名前から、束の中の書き方へ */
const CODE_USES = {
  api: /\.api\(/,
  stream: /\.stream\b/,
  policies: /\.policies\b/,
  deviceStore: /\blocalStorage\b/,
  onLeave: /\bpagehide\b/,
  microphone: /\.getUserMedia\(/,
  webrtc: /\bRTCPeerConnection\b/,
  audioPlayback: /\bnew Audio\b/,
}

test('manifest が挙げる物は、画面の宣言と束が使う物と同じ', () => {
  const { client, icon, achievements } = read(join(out, 'manifest.json'))
  const { misskeyPlugin: declared } = node(join(root, 'test/definition.mjs'), 'bundle', 'ja-JP', tree, bundle).settings
  const code = readFileSync(bundle, 'utf8')

  const used = [
    ...Object.keys(declared).flatMap((slot) => SLOT_USES[slot]),
    ...Object.entries(CODE_USES).flatMap(([use, sign]) => (sign.test(code) ? [use] : [])),
  ]

  const { pages: [page], widgets: [widget] } = client

  assert.deepEqual([...client.uses].sort(), used.sort())
  assert.deepEqual([icon, page.path, widget.name, widget.page], [declared.page.icon, declared.page.path, declared.widget.state, declared.page.path])
  assert.deepEqual([...client.coreApi, ...achievements.map(({ name }) => name)].filter((name) => !code.includes(name)), [])
})

/** @param {unknown} value @returns {Record<string, string>} 語の道筋から、型へ */
const shapeOf = (value, path = '') => (typeof value === 'object' && value !== null
  ? Object.assign({}, ...Object.entries(value).map(([key, inner]) => shapeOf(inner, `${path}.${key}`)))
  : { [path]: typeof value })

test('訳語は _manifest だけで、2 つの言語の形が同じ', async () => {
  const { TEXTS } = await import(join(tree, 'app/mogomogo/texts.js'))
  for (const [language, short] of [['ja-JP', 'ja'], ['en-US', 'en']]) {
    const { _manifest, ...rest } = read(join(out, `locale.${language}.json`))
    assert.deepEqual(rest, {})

    const manifest = read(join(out, 'manifest.json'))
    // 名前（権限の名前を含む）
    assert.deepEqual([_manifest.title, _manifest.description], [TEXTS[short].mogomogo, TEXTS[short].own.about])
    assert.deepEqual(Object.keys(_manifest.policies), Object.keys(manifest.policies))
    assert.deepEqual(Object.keys(_manifest.moderationLogTypes), manifest.moderationLogTypes)
    assert.deepEqual(Object.keys(_manifest.achievements), manifest.achievements.map(({ name }) => name))
    assert.deepEqual(Object.keys(_manifest.names), manifest.client.widgets.flatMap(({ titles }) => titles))

    // サーバーが口の宣言から作る権限の名前の全部に、説明が在る
    const declared = Object.values(/** @type {Record<string, { permission?: string }>} */ (manifest.endpoints)).flatMap(({ permission }) =>
      permission ? [`${permission}:plugin:${manifest.id}`] : [],
    )

    assert.deepEqual(Object.keys(_manifest.permissions).sort(), [...new Set(declared)].sort())
  }

  const shapes = ['ja-JP', 'en-US'].map((language) => shapeOf(read(join(out, `locale.${language}.json`))))
  assert.deepEqual(shapes[0], shapes[1])
  assert.ok(Object.values(shapes[0]).every((type) => type === 'string'))
})

test('設定の欄の見出しと説明（_manifest.config）は、宣言の設定の道筋の全部に在る', () => {
  const manifest = read(join(out, 'manifest.json'))
  /** @param {any} schema @returns {string[]} 宣言の設定の道筋（組の見出しも） */
  const pathsOf = (schema, prefix = '') =>
    Object.entries(schema.properties ?? {}).flatMap(([key, field]) => [`${prefix}${key}`, ...pathsOf(field, `${prefix}${key}.`)])
  const [ja, en] = ['ja-JP', 'en-US'].map((language) => read(join(out, `locale.${language}.json`))._manifest.config)

  assert.deepEqual(Object.keys(ja), pathsOf(manifest.config))
  assert.deepEqual(Object.keys(en), pathsOf(manifest.config))

  for (const [path, words] of Object.entries(en)) assert.deepEqual(Object.keys(/** @type {object} */ (words)), Object.keys(ja[path]), path)
})

for (const language of ['ja-JP', 'en-US']) {
  test(`${language}: 束の宣言は、束ねる前と同じ`, () => {
    const script = join(root, 'test/definition.mjs')
    const bundled = node(script, 'bundle', language, tree, bundle)
    const unbundled = node(script, 'tree', language, tree)
    assert.ok(bundled.views.length > 10)
    assert.deepEqual(bundled, unbundled)
  })
}

test('定義の名前は、プラグインの id', () => {
  assert.equal(node(join(root, 'test/definition.mjs'), 'bundle', 'ja-JP', tree, bundle).name, read(join(out, 'manifest.json')).id)
})

test('ライブラリが置かれていない・足りないと、足りない名前を言って読み込みに失敗する', async () => {
  delete globalThis.honiplugLibrary
  await assert.rejects(import(`${bundle}?none`), /honiplugLibrary に \S+ がありません/)
  globalThis.honiplugLibrary = { ...(await libraryOf()), ref: undefined }
  await assert.rejects(import(`${bundle}?partial`), /honiplugLibrary に ref がありません/)
  delete globalThis.honiplugLibrary
})
