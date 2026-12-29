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
const tree = process.env.TREE_COPY ?? join(root, '../work/tree')
const server = /** @type {string} */ (process.env.SERVER_DIR)
const out = join(root, 'dist/mogomogo')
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
  const allowed = /^(app\/mogomogo\/|client\/entry\.js$|tools\/plugin-library\/shim\.js$|mogomogo\/(client\/|util\/|error\.js$))/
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
  const { client, icon, achievements, ...rest } = read(join(out, 'manifest.json'))
  const { description, ...expected } = base
  assert.deepEqual(rest, expected)
  assert.equal(icon, 'ti ti-microphone')
  // 実績は 3 つ
  assert.deepEqual(
    achievements.map((/** @type {{ name: string, image: string, background: string[], frame: string }} */ { name, image, background, frame }) => [
      name,
      image,
      ...background,
      frame,
    ]),
    [
      ['mogomogo1', '/fluent-emoji/1f399.png', '#ffa8fc', '#90e0ff', 'bronze'],
      ['prickEars1', '/fluent-emoji/1f430.png', '#ffa8fc', '#90e0ff', 'bronze'],
      ['mogomogoListeners5', '/fluent-emoji/1f442.png', '#ffe486', '#ffa8fc', 'silver'],
    ],
  )
  assert.equal(typeof description, 'string')
  assert.deepEqual(
    {
      apiVersion: client.apiVersion,
      entry: client.entry,
      load: client.load,
      pages: client.pages,
      widgets: client.widgets,
      timelineButton: client.timelineButton,
      coreApi: client.coreApi,
    },
    {
      apiVersion: 1,
      entry: 'client/index.js',
      load: { signedIn: 'shown', signedOut: 'opened' },
      pages: [{ path: '/mogomogo', navigation: { before: 'games', policies: ['canMogomogo', 'canListenMogomogo'] } }],
      widgets: [{ name: 'broadcasters', titles: ['widget.broadcasters'], page: '/mogomogo', policies: ['canListenMogomogo'] }],
      timelineButton: { policies: ['canMogomogo'] },
      coreApi: ['i/plugin-settings/update'],
    },
  )
  // 宣言の決まりは、サーバーの宣言にある真偽の決まりで、ウィジェットの題の鍵は訳語に在る
  const declared = read(join(out, 'manifest.json'))
  assert.deepEqual(
    [...client.pages[0].navigation.policies, ...client.widgets[0].policies, ...client.timelineButton.policies].filter(
      (name) => declared.policies[name]?.type !== 'boolean',
    ),
    [],
  )
  assert.deepEqual(client.uses, [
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
  ])
  assert.equal(sha256(join(out, 'plugin.component.wasm')), sha256(join(server, 'plugin.component.wasm')))
})

/** @param {unknown} value @returns {Record<string, string>} 語の道筋から、型へ */
const shapeOf = (value, path = '') => (typeof value === 'object' && value !== null
  ? Object.assign({}, ...Object.entries(value).map(([key, inner]) => shapeOf(inner, `${path}.${key}`)))
  : { [path]: typeof value })

test('訳語は texts.js の文の全部と _manifest で、2 つの言語の形が同じ', async () => {
  const { TEXTS } = await import(join(tree, 'app/mogomogo/texts.js'))
  for (const [language, short] of [['ja-JP', 'ja'], ['en-US', 'en']]) {
    const { _manifest, ...words } = read(join(out, `locale.${language}.json`))
    assert.deepEqual(words, TEXTS[short])
    // 名前（権限の名前を含む）
    const names =
      short === 'ja'
        ? {
            policies: { canMogomogo: 'モゴモゴを許可', canListenMogomogo: '聞き耳を許可' },
            moderationLogTypes: { stopMogomogo: 'モゴモゴを止める' },
            permissions: {
              'read:plugin:mogomogo': 'モゴモゴを見る',
              'write:plugin:mogomogo': 'モゴモゴしたり、聞き耳を立てたりする',
              'write:admin:plugin:mogomogo': 'ほかの人のモゴモゴを止める',
            },
          }
        : {
            policies: { canMogomogo: 'Allow mogomogo', canListenMogomogo: 'Allow eavesdropping' },
            moderationLogTypes: { stopMogomogo: 'Stop mogomogo' },
            permissions: {
              'read:plugin:mogomogo': 'View mogomogo',
              'write:plugin:mogomogo': 'Mogomogo and eavesdrop',
              'write:admin:plugin:mogomogo': 'Stop other people\'s mogomogos',
            },
          }
    const earned =
      short === 'ja'
        ? {
            mogomogo1: ['はじめてのモゴモゴ', '初めてモゴモゴした', 'なにか聞こえる…？'],
            prickEars1: ['耳初め', '初めて聞き耳を立てた', '壁に耳あり'],
            mogomogoListeners5: ['ひそひそ話のはずが', '一度に5人に聞き耳を立てられた'],
          }
        : {
            mogomogo1: ['My first mogomogo', 'Mogomogo-ed for the first time', 'Can you hear something...?'],
            prickEars1: ['All ears', 'Pricked up your ears for the first time', 'The walls have ears.'],
            mogomogoListeners5: ['Not so secret after all', 'Five people pricked up their ears to your mogomogo at once'],
          }
    const { achievements, config, ...about } = _manifest
    assert.deepEqual(about, {
      title: TEXTS[short].mogomogo,
      description: TEXTS[short].own.about,
      ...names,
      names: { 'widget.broadcasters': TEXTS[short].mogomogoingUsers },
    })
    assert.deepEqual(
      Object.fromEntries(Object.entries(achievements).map(([name, words]) => [name, Object.values(/** @type {Record<string, string>} */ (words))])),
      earned,
    )
    const manifest = read(join(out, 'manifest.json'))
    assert.equal(manifest.version, read(join(server, 'manifest.json')).version)
    assert.deepEqual(Object.keys(names.policies), Object.keys(manifest.policies))
    assert.deepEqual(Object.keys(names.moderationLogTypes), manifest.moderationLogTypes)
    // サーバーが口の宣言から作る権限の名前の全部に、説明が在る
    const declared = Object.values(/** @type {Record<string, { permission?: string }>} */ (manifest.endpoints)).flatMap(({ permission }) =>
      permission ? [`${permission}:plugin:${manifest.id}`] : [],
    )
    assert.deepEqual(Object.keys(names.permissions).sort(), [...new Set(declared)].sort())
  }
  const shapes = ['ja-JP', 'en-US'].map((language) => shapeOf(read(join(out, `locale.${language}.json`))))
  assert.deepEqual(shapes[0], shapes[1])
  assert.ok(Object.values(shapes[0]).every((type) => type === 'string'))
})

test('設定の欄の見出しと説明（_manifest.config）は、宣言の設定の道筋の全部に在る。日本語は指示の表のまま', () => {
  const manifest = read(join(out, 'manifest.json'))
  /** @param {any} schema @returns {string[]} 宣言の設定の道筋（組の見出しも） */
  const pathsOf = (schema, prefix = '') =>
    Object.entries(schema.properties ?? {}).flatMap(([key, field]) => [`${prefix}${key}`, ...pathsOf(field, `${prefix}${key}.`)])
  const [ja, en] = ['ja-JP', 'en-US'].map((language) => read(join(out, `locale.${language}.json`))._manifest.config)
  assert.deepEqual(Object.keys(ja), pathsOf(manifest.config))
  assert.deepEqual(Object.keys(en), pathsOf(manifest.config))
  assert.deepEqual(ja, {
    cloudflareRealtime: {
      title: 'Cloudflare Realtime',
      description:
        '音声を中継するサービスです。Cloudflare のダッシュボードの「Realtime」→「Serverless SFU」でアプリを作成して、App ID と App Token を設定します。',
    },
    'cloudflareRealtime.appId': { title: 'App ID' },
    'cloudflareRealtime.appToken': { title: 'App Token' },
    'cloudflareRealtime.baseUrl': { title: 'API の URL', description: '通常は変更する必要はありません。' },
    iceServers: {
      title: 'ICE サーバー',
      description:
        'ブラウザーに渡す STUN/TURN サーバーの一覧です。ここに書いた値は、モゴモゴを使う人のブラウザーに送られます。TURN のパスワード（credential）は値を書かず、サーバーの環境変数を {"env": ' +
          '"HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD"} の形で指定します。',
    },
    audio: { title: '音声' },
    'audio.maxBitrate': { title: '最大ビットレート（bps）', description: '32000〜510000 の範囲で指定します。範囲の外の値は、近い方の端の値になります。' },
  })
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
