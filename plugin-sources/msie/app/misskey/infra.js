/**
 * misskey のインフラ層。サーバーとの通信と、接続設定の保存。
 * 実行環境（ブラウザー／Node）による分岐は、このファイルにだけ置く。
 */
import { instanceOrigin } from './origin.js'

/**
 * @typedef {import('./app.js').MisskeyInfra} MisskeyInfra
 * @typedef {import('./app.js').Connection} Connection
 * @typedef {import('./app.js').Note} Note
 * @typedef {import('./app.js').Notice} Notice
 */

/**
 * @typedef {{ method: 'POST', headers: Record<string, string>, credentials: 'omit', redirect: 'error', body: string }} ApiRequest
 * @typedef {(url: string, init: ApiRequest) => Promise<{ ok: boolean, status: number, json: () => Promise<unknown> }>} Fetch
 *   通信のポート。globalThis.fetch が合う
 * @typedef {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }} KeyValueStore
 *   文字列の保存先。ブラウザーの localStorage が合う
 */

const BROWSER_STORAGE_KEY = 'msie-misskey-config'
const CONFIG_DIRECTORY_NAME = 'msie-misskey'

/**
 * 実行環境に合ったインフラ層を作る。
 * ブラウザーでは接続設定を localStorage に置く（暗号化されず、同じオリジンのスクリプトから読める）。
 * Node では XDG の設定ディレクトリ（`$XDG_CONFIG_HOME`、無ければ `~/.config`）の下のファイルに置く。
 * @returns {MisskeyInfra}
 */
export function createInfra() {
  return {
    storage: typeof document === 'undefined' ? createFileStorage(defaultConfigDirectory()) : createBrowserStorage(globalThis.localStorage),
    api: createApi((url, init) => globalThis.fetch(url, init)),
  }
}

/**
 * サーバーとの通信。応答を、アプリのスキーマの形（ノートの本文は { text, images }）へ写して返す。
 * 失敗の文言には、サーバーの応答の中身も、通信の例外の中身も含めない（鍵や、信頼できない内容を写さないため）。
 * @param {Fetch} fetchImpl
 * @returns {MisskeyInfra['api']}
 */
export function createApi(fetchImpl) {
  /**
   * @param {Connection} connection
   * @param {string} endpoint
   * @param {object} body
   * @returns {Promise<unknown>} 応答の JSON。本文の無い応答は null
   */
  const call = async ({ host, token }, endpoint, body) => {
    let response
    try {
      response = await fetchImpl(`${host}/api/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        credentials: 'omit',
        // 転送先へ鍵を送らない
        redirect: 'error',
        body: JSON.stringify(body),
      })
    } catch {
      throw new Error('通信できません（ブラウザの場合はインスタンスのCORS設定も確認してください）')
    }
    if (!response.ok) throw new Error(`Misskey APIが拒否しました (HTTP ${response.status})`)
    if (response.status === 204) return null
    try {
      return await response.json()
    } catch {
      throw new Error('JSONの応答形式が不正です')
    }
  }
  return {
    timeline: async (connection) => {
      const result = await call(connection, 'notes/hybrid-timeline', { limit: 20 })
      if (!Array.isArray(result)) throw new Error('タイムラインの応答形式が不正です')
      return result.map(toNote)
    },
    notifications: async (connection) => {
      const result = await call(connection, 'i/notifications', { limit: 20, markAsRead: false })
      if (!Array.isArray(result)) throw new Error('通知の応答形式が不正です')
      return result.map(toNotice)
    },
    post: async (connection, text) => {
      const result = await call(connection, 'notes/create', { text })
      if (!isRecord(result) || !isRecord(result.createdNote)) throw new Error('投稿の応答形式が不正です')
    },
    react: async (connection, noteId, reaction) => {
      await call(connection, 'notes/reactions/create', { noteId, reaction })
    },
  }
}

/**
 * 接続設定を、ディレクトリの中の config.json に置く。ディレクトリは 0700、ファイルは 0600 で作り、
 * 一時ファイルへ書いてから名前を替えるので、書きかけのファイルが残らない。
 * @param {string} directory
 * @returns {MisskeyInfra['storage']} load は、ファイルが無ければ null、読めないか中身が不正なら例外（文言に中身を含めない）
 */
export function createFileStorage(directory) {
  const fs = process.getBuiltinModule('node:fs')
  const path = process.getBuiltinModule('node:path')
  const file = path.join(directory, 'config.json')
  return {
    load: () => {
      /** @type {string} */
      let text
      try {
        text = fs.readFileSync(file, 'utf8')
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
        throw new Error('設定ファイルを読めません')
      }
      const connection = parseConnection(text)
      if (connection === null) throw new Error('設定ファイルが不正です')
      return connection
    },
    save: (connection) => {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
      const temporary = path.join(directory, `config-${process.pid}.tmp`)
      try {
        fs.writeFileSync(temporary, JSON.stringify(connection), { mode: 0o600, flag: 'wx' })
        fs.renameSync(temporary, file)
      } finally {
        fs.rmSync(temporary, { force: true })
      }
    },
  }
}

/** @returns {string} Node での、設定ファイルを置くディレクトリ */
function defaultConfigDirectory() {
  const os = process.getBuiltinModule('node:os')
  const path = process.getBuiltinModule('node:path')
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), CONFIG_DIRECTORY_NAME)
}

/**
 * @param {KeyValueStore} store
 * @returns {MisskeyInfra['storage']} load は、保存が無いときも、中身が不正なときも null
 */
export function createBrowserStorage(store) {
  return {
    load: () => parseConnection(store.getItem(BROWSER_STORAGE_KEY) ?? ''),
    save: (connection) => { store.setItem(BROWSER_STORAGE_KEY, JSON.stringify(connection)) },
  }
}

/**
 * @param {string} text 保存してあった JSON
 * @returns {Connection | null} 形か接続先が正しくなければ null
 */
function parseConnection(text) {
  /** @type {unknown} */
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.host !== 'string' || typeof value.token !== 'string' || value.token.trim() === '') return null
  const checked = instanceOrigin(value.host)
  return checked.ok ? { host: checked.origin, token: value.token } : null
}

/**
 * @param {unknown} note サーバーの応答のノート
 * @returns {Note}
 */
function toNote(note) {
  if (!isRecord(note) || typeof note.id !== 'string' || note.id === '') throw new Error('ノートの応答形式が不正です')
  return {
    id: note.id,
    author: authorOf(note),
    text: { text: typeof note.text === 'string' ? note.text : '', images: entriesOf(note.emojis, isText) },
    reactions: entriesOf(note.reactions, isCount),
  }
}

/**
 * @param {unknown} item サーバーの応答の通知
 * @returns {Notice}
 */
function toNotice(item) {
  if (!isRecord(item) || typeof item.id !== 'string' || item.id === '') throw new Error('通知の応答形式が不正です')
  return { id: item.id, author: authorOf(item), type: typeof item.type === 'string' ? item.type : 'unknown' }
}

/** @param {Record<string, unknown>} item */
const authorOf = (item) => (isRecord(item.user) && typeof item.user.username === 'string' ? item.user.username : '?')

/**
 * @template TEntry
 * @param {unknown} value
 * @param {(entry: unknown) => entry is TEntry} accepts
 * @returns {Record<string, TEntry>} object のうち、accepts を通った値の項目だけ
 */
function entriesOf(value, accepts) {
  /** @type {Record<string, TEntry>} */
  const accepted = {}
  if (!isRecord(value)) return accepted
  for (const [key, entry] of Object.entries(value)) {
    if (accepts(entry)) accepted[key] = entry
  }
  return accepted
}

/** @param {unknown} value @returns {value is string} */
const isText = (value) => typeof value === 'string'

/** @param {unknown} value @returns {value is number} 0 以上の安全な整数か */
const isCount = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
