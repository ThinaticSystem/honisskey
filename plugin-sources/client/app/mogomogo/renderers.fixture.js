/**
 * 語彙を知らないレンダラー（cli・webmcp・rest）の出力を、モゴモゴの宣言について、取る道具。
 * 語彙の仕組みと、汎用の属性を足す前（本体の木 9370889）に取った控え（renderers.snapshot.json）と、renderers.test.js が比べる。
 * インフラ層は、偽物（infra.fake.js）。通信しない（rest は、127.0.0.1 の、空いているポートだけ）
 */
import { cli } from 'msie/adapter/cli.js'
import { rest } from 'msie/adapter/rest.js'
import { webmcp } from 'msie/adapter/webmcp.js'
import { mogomogo, mogomogoSettings } from './app.js'
import { ME, createFakeInfra } from './infra.fake.js'

/**
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {Record<string, unknown>} Outputs 出力の名前から、出力へ（文字か、JSON にできる値）
 */

/**
 * @param {Definition} definition
 * @param {string[]} argv
 * @param {string} identity
 * @returns {Promise<string>} 標準出力
 */
async function cliOutput(definition, argv, identity) {
  let stdout = ''
  await cli({
    argv,
    stdin: { readLine: async () => null, readAll: async () => '' },
    stdout: { write: (text) => { stdout += text } },
    stderr: { write: () => {} },
    readFile: async () => { throw new Error('ファイルがありません') },
    writeFile: async () => {},
    identify: () => identity,
    setExitCode: () => {},
  }).mount(definition)
  return stdout
}

/**
 * @param {Definition} definition
 * @param {import('msie/adapter/webmcp.js').WebmcpSettings} settings webmcp 宛ての設定
 * @param {string} identity
 * @returns {Promise<unknown[]>} 登録されたツール（名前・題・説明・入力と出力の JSON Schema・注釈）
 */
async function webmcpTools(definition, settings, identity) {
  /** @type {Record<string, unknown>[]} */
  const tools = []
  const adapter = webmcp({ modelContext: { registerTool: async (/** @type {Record<string, unknown>} */ tool) => { tools.push(tool) } }, identify: () => identity, confirm: () => true })
  await adapter.mount(definition, settings)
  const dumped = tools.map(({ name, title, description, inputSchema, outputSchema, annotations }) => ({ name, title, description, inputSchema, outputSchema, annotations }))
  adapter.close()
  return JSON.parse(JSON.stringify(dumped))
}

/** @param {Definition} definition @returns {Promise<unknown>} OpenAPI の文書（身元なし） */
async function openApi(definition) {
  const adapter = rest({ port: 0 })
  await adapter.mount(definition)
  try {
    return await (await fetch(`${adapter.url()}/openapi.json`)).json()
  } finally {
    await adapter.close()
  }
}

/** @returns {Promise<Outputs>} 語彙を知らないレンダラーの出力 */
export async function unawareOutputs() {
  return {
    'mogomogo cli help': await cliOutput(mogomogo(createFakeInfra({})), [], ME.id),
    'mogomogo cli broadcast': await cliOutput(mogomogo(createFakeInfra({})), ['broadcast'], ME.id),
    'mogomogo cli broadcasters': await cliOutput(mogomogo(createFakeInfra({})), ['broadcasters'], ME.id),
    'mogomogo cli start': await cliOutput(mogomogo(createFakeInfra({})), ['start', '--broadcast', ME.id], ME.id),
    'mogomogo webmcp': await webmcpTools(mogomogo(createFakeInfra({})), mogomogoSettings('ja').webmcp, ME.id),
    'mogomogo rest': await openApi(mogomogo(createFakeInfra({}))),
  }
}

/** 注釈の鍵（語彙の印と、この回に足した汎用の属性）と、流用していた標準の鍵。JSON Schema から、これを除くと、足す前と同じになる */
const ANNOTATIONS = /^x-(misskey-|itemprop$|value-text$|short-value-text$|tone$|current$|unit-text$)|^contentMediaType$/

/**
 * @template TValue
 * @param {TValue} value JSON にできる値
 * @returns {TValue} 注釈の鍵を、深さを問わず除いた写し
 */
export function withoutAnnotations(value) {
  if (Array.isArray(value)) return /** @type {never} */ (value.map(withoutAnnotations))
  if (typeof value !== 'object' || value === null) return value
  return /** @type {never} */ (Object.fromEntries(Object.entries(value).filter(([key]) => !ANNOTATIONS.test(key)).map(([key, inner]) => [key, withoutAnnotations(inner)])))
}

/**
 * @param {unknown} value JSON にできる値
 * @param {string} [at]
 * @returns {string[]} 注釈の鍵の在りか（「位置: 鍵 = 値」）
 */
export function annotationsIn(value, at = '') {
  if (Array.isArray(value)) return value.flatMap((inner, index) => annotationsIn(inner, `${at}/${index}`))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, inner]) => (ANNOTATIONS.test(key) ? [`${at}: ${key} = ${JSON.stringify(inner)}`] : annotationsIn(inner, `${at}/${key}`)))
}
