#!/usr/bin/env node
/**
 * HTTP 用のホスト。`node host/rest.js <app.html> [--port n] [--tokens <対応表.json>]`
 * rest アダプターを持つ入口を用意してからアプリの HTML を読み込み、待ち受けた URL を1行出す。SIGINT か SIGTERM で止まる。
 */
import { readFileSync } from 'node:fs'
import { createHost } from '../core/index.js'
import { rest } from '../adapter/rest.js'
import { failProcess, processArguments } from '../adapter/cli-process.js'
import { loadApp } from './load.js'

/**
 * @typedef {import('../adapter/rest.js').RestOptions} RestOptions
 */

/**
 * アプリの HTML を読み込み、127.0.0.1 で待ち受ける。
 * @param {object} options
 * @param {string} options.htmlPath
 * @param {number} [options.port] 0 か省略で、空いているポート
 * @param {RestOptions['identify']} [options.identify] 要求ごとに身元を返す。省くと、どの要求も身元なし
 * @returns {Promise<{ url: string, close: () => Promise<void> }>} 待ち受けを始めると解決する
 * @throws HTML を読み込めないとき、HTML が定義を登録しなかったとき、待ち受けられないとき。待ち受けは残さない
 */
export async function serve({ htmlPath, port = 0, identify }) {
  const adapter = rest({ port, identify })
  try {
    await loadApp(htmlPath, createHost([adapter]))
    const url = adapter.url()
    if (url === null) throw new Error('待ち受けを始められませんでした')
    return { url, close: adapter.close }
  } catch (error) {
    await adapter.close()
    throw error
  }
}

/**
 * 固定の対応表で身元を決める identify を作る。`Authorization: Bearer <トークン>` のトークンが表にあれば、その身元を返す。
 * 表に無いトークンや、ほかのヘッダーでの自己申告は、身元として扱わない。
 * @param {Readonly<Record<string, string>>} identityByToken トークン → 身元
 * @returns {NonNullable<RestOptions['identify']>}
 */
export function bearerIdentities(identityByToken) {
  return ({ headers }) => {
    const match = /^Bearer (.+)$/.exec(typeof headers.authorization === 'string' ? headers.authorization : '')
    return match !== null && Object.hasOwn(identityByToken, match[1]) ? identityByToken[match[1]] : null
  }
}

/**
 * @param {readonly string[]} args
 * @returns {{ htmlPath: string, port: number, tokensPath: string | null } | null} 形が違えば null
 */
function parseArguments([htmlPath, ...options]) {
  if (htmlPath === undefined || htmlPath.startsWith('--') || options.length % 2 !== 0) return null
  let port = 0
  /** @type {string | null} */
  let tokensPath = null
  for (let index = 0; index < options.length; index += 2) {
    if (options[index] === '--port' && /^\d+$/.test(options[index + 1])) port = Number(options[index + 1])
    else if (options[index] === '--tokens') tokensPath = options[index + 1]
    else return null
  }
  return { htmlPath, port, tokensPath }
}

/**
 * @param {string} path トークン → 身元 の JSON
 * @returns {Readonly<Record<string, string>>}
 * @throws 読めないとき、文字列から文字列への対応でないとき。文言に中身は含めない
 */
function readIdentities(path) {
  /** @type {unknown} */
  let value
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error('対応表を読めません')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !Object.values(value).every((identity) => typeof identity === 'string')) {
    throw new Error('対応表は、トークンから身元（文字列）への対応にします')
  }
  return /** @type {Record<string, string>} */ (value)
}

if (import.meta.main) {
  const parsed = parseArguments(processArguments())
  if (parsed === null) {
    failProcess('使い方: node host/rest.js <app.html> [--port n] [--tokens <対応表.json>]', 2)
  } else {
    try {
      const server = await serve({
        htmlPath: parsed.htmlPath,
        port: parsed.port,
        identify: parsed.tokensPath === null ? undefined : bearerIdentities(readIdentities(parsed.tokensPath)),
      })
      process.stdout.write(`${server.url}\n`)
      // NOTE: close は拒否されない。待ち受けをやめると、プロセスは自然に終わる
      for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) process.once(signal, () => { void server.close() })
    } catch (error) {
      failProcess(error instanceof Error ? error.message : '起動に失敗しました', 1)
    }
  }
}
