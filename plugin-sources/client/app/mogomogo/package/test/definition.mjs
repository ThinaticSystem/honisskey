// 宣言を 1 つ組み立てて、ホストが受け取る物（settings と describe()）を JSON で出す。使い方: node definition.mjs <bundle|tree> <lang> <画面の木の写し> [束の client/index.js]
// bundle: 仮のライブラリを置いて束の launch(host) を呼ぶ。tree: 束ねる前の file を、束の入口（package/entry.js）と同じ順で組み立てる。ライブラリはどちらも同じ写しの物
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { libraryFrom } from './library-of.mjs'

const [mode, hostLanguage, tree, bundle] = process.argv.slice(2)
const load = (/** @type {string} */ path) => import(pathToFileURL(resolve(path)).href)

const realSetInterval = globalThis.setInterval
globalThis.setInterval = /** @type {any} */ ((/** @type {() => void} */ run, /** @type {number} */ ms) => realSetInterval(run, ms).unref())
const requested = []
globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
  requested.push(new URL(url).pathname)
  const answer = url.endsWith('/api/i')
    ? { avatarUrl: null, policies: { 'mogomogo:canMogomogo': true, 'mogomogo:canListenMogomogo': true } }
    : [{ id: 'u1', username: 'mogu1', name: 'モゴ1' }]

  return { status: 200, ok: true, json: async () => answer }
})
globalThis.WebSocket = /** @type {any} */ (class { static OPEN = 1; readyState = 0; send() {} close() {} })

// ホストの通信の口（利用者の分は account。プラグインは `i` を呼ばない）
const { fakePorts } = await load(join(tree, 'app/mogomogo/infra/host.fixture.js'))
const { ports } = fakePorts({
  origin: 'https://example.invalid',
  token: 'fake-token',
  account: { policies: { canMogomogo: true, canListenMogomogo: true }, settings: null },
})
const host = {
  origin: 'https://example.invalid',
  token: () => 'fake-token',
  user: () => ({ id: 'me', username: 'honi', isAdmin: true }),
  language: () => hostLanguage,
  claimAchievement: () => {},
  knowUsers: () => {},
  ...ports,
}
/** @type {[any, any] | null} */
let registered = null
const start = async (/** @type {any} */ definition, /** @type {any} */ settings) => { registered = [definition, settings] }

if (mode === 'bundle') {
  // ホストがする順: ライブラリを置いてから、束を読み込む。install は、ここでは登録の中身を控えるだけの物
  const install = (/** @type {unknown} */ passed) => {
    if (passed !== host) throw new Error('install に、launch が受けた口と違う物が渡った')
    return { register: start }
  }

  Object.assign(globalThis, { honiplugLibrary: { ...(await libraryFrom(tree)), install } })
  const { launch } = await load(bundle)
  await launch(host)
} else {
  const { mogomogo } = await load(join(tree, 'app/mogomogo/app.js'))
  const { mogomogoSettings } = await load(join(tree, 'app/mogomogo/placement.js'))
  const { createInfra } = await load(join(tree, 'app/mogomogo/infra/session.js'))
  const { fakeClient } = await load(join(tree, 'app/mogomogo/infra/server.fixture.js'))
  // 機器を空にするのは、束の側と describe() をそろえるため
  const language = () => (host.language().startsWith('ja') ? 'ja' : 'en')
  const infra = await createInfra(host, { language, client: fakeClient({ devices: [] }) })
  await start(mogomogo(infra), mogomogoSettings(infra.language()))
}
const [definition, settings] = /** @type {[any, any]} */ (/** @type {unknown} */ (registered))
// 起こした直後の一覧の取り込みが済むのを待つ
await new Promise((done) => { setTimeout(done, 50) })
const views = definition.connect({ kind: 'person', client: null, identity: 'me' }).describe()
console.log(JSON.stringify({ name: definition.name, protocol: definition.protocol, vocabularies: definition.vocabularies, settings, views, requested }))
process.exit(0)
