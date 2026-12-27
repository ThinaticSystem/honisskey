/**
 * アプリの HTML（HTML と JavaScript のどちらとしても読める単一のファイル）を Node で読み込み、ホストへ定義を登録させる。
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { compileFunction } from 'node:vm'

/**
 * @typedef {import('../core/host.js').Host} Host
 */

const ENTRY = 'interactiveUi'

/**
 * 入口 `globalThis.interactiveUi` を host にしてから HTML を CommonJS として実行し、登録（mount）が終わるのを待つ。
 * 入口は実行のあいだだけ置き、終わったら元へ戻す。
 * HTML の置き場所の package.json に左右されないよう、Node のモジュール解決には任せず、中身を読んで実行する。
 * @param {string} htmlPath
 * @param {Host} host
 * @returns {Promise<void>} 登録が終わると解決する
 * @throws HTML を読めない・実行できないとき、HTML が定義を登録しなかったとき、mount が失敗したとき
 */
export async function loadApp(htmlPath, host) {
  const file = resolve(htmlPath)
  const execute = compileFunction(readSource(file), ['require', 'module', 'exports', '__filename', '__dirname'], { filename: file })
  /** @type {Promise<void> | null} */
  let registration = null
  const globals = /** @type {Record<string, unknown>} */ (globalThis)
  const hadEntry = Object.hasOwn(globals, ENTRY)
  const previousEntry = globals[ENTRY]
  globals[ENTRY] = {
    protocol: host.protocol,
    /** @type {Host['register']} */
    register: (definition, settings) => {
      const registering = host.register(definition, settings)
      registration = registering
      // 失敗はこの関数の呼び出し元へ伝える。アプリ側が待たずに捨てた Promise で、プロセスを落とさない
      return registering.catch(() => {})
    },
  }
  try {
    const module = { exports: {} }
    execute(createRequire(file), module, module.exports, file, dirname(file))
  } finally {
    if (hadEntry) globals[ENTRY] = previousEntry
    else delete globals[ENTRY]
  }
  if (registration === null) throw new Error(`${htmlPath} は、定義を登録しませんでした`)
  await registration
}

/**
 * @param {string} file 絶対パス
 * @returns {string}
 * @throws 読めないとき。文言には、Node が付けた失敗の種類だけを含める
 */
function readSource(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '不明'
    throw new Error(code === 'ENOENT' ? `${file} がありません` : `${file} を読めません（${code}）`)
  }
}
