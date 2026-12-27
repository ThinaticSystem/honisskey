/**
 * cli アダプターを、Node の process（引数・標準入出力・ファイル・終了コード）へ繋ぐ。
 * process に触れるのは、このファイルだけ。
 */
import { cli } from './cli.js'

/**
 * @typedef {import('./cli.js').CliPorts} CliPorts
 * @typedef {import('./cli.js').CliAdapter} CliAdapter
 */

/**
 * process に繋いだ cli アダプターを作る。
 * @param {object} [options]
 * @param {readonly string[]} [options.argv] コマンドの引数。省くと、実行したスクリプトより後ろの引数
 * @returns {CliAdapter & { available: () => boolean }} available は、process のある実行環境でだけ真。
 *   mount は、コマンドが終わると解決し、読みかけの標準入力を手放す。失敗があれば終了コードを 1 にする。
 *   身元は OS のユーザー名。--out は、既にあるファイルを上書きしない
 */
export function processCli({ argv } = {}) {
  return {
    name: 'cli',
    available: () => typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function',
    mount: async (definition) => {
      const { readFile, writeFile } = process.getBuiltinModule('node:fs/promises')
      const { userInfo } = process.getBuiltinModule('node:os')
      const adapter = cli({
        argv: argv ?? processArguments(),
        stdin: createInput(process.stdin),
        stdout: process.stdout,
        stderr: process.stderr,
        readFile: async (path) => {
          try {
            return await readFile(path, 'utf8')
          } catch (error) {
            throw new Error(codeOf(error) === 'ENOENT' ? 'ファイルがありません' : `読めません（${codeOf(error)}）`)
          }
        },
        writeFile: async (path, text) => {
          try {
            await writeFile(path, text, { flag: 'wx' })
          } catch (error) {
            throw new Error(codeOf(error) === 'EEXIST' ? 'すでにファイルがあります（上書きしません）' : `書けません（${codeOf(error)}）`)
          }
        },
        isTerminal: process.stdin.isTTY === true,
        identify: () => userInfo().username,
        setExitCode: (code) => { process.exitCode = code },
      })
      try {
        await adapter.mount(definition)
      } finally {
        // 読みかけの標準入力が、終わったプロセスを引き止めないようにする
        process.stdin.destroy()
      }
    },
  }
}

/**
 * @param {unknown} error ファイルの読み書きが投げたもの
 * @returns {string} Node が付けた失敗の種類（ENOENT など）。付いていなければ「不明」
 */
const codeOf = (error) => (error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '不明')

/** @returns {string[]} 実行したスクリプトより後ろの引数 */
export function processArguments() {
  return process.argv.slice(2)
}

/**
 * 起動の失敗を標準エラーへ1行で伝え、終了コードを決める。
 * @param {string} message
 * @param {number} exitCode
 */
export function failProcess(message, exitCode) {
  process.stderr.write(`${message}\n`)
  process.exitCode = exitCode
}

/**
 * 標準入力を、行単位と全文の両方で読めるようにする。
 * @param {NodeJS.ReadStream} stream
 * @returns {CliPorts['stdin']}
 */
function createInput(stream) {
  /** @type {AsyncIterator<string> | null} 最初に読むときまで、標準入力に触れない */
  let chunks = null
  let buffer = ''
  let ended = false
  const pull = async () => {
    if (chunks === null) {
      stream.setEncoding('utf8')
      chunks = stream[Symbol.asyncIterator]()
    }
    const { done, value } = await chunks.next()
    if (done) ended = true
    else buffer += value
  }
  return {
    readLine: async ({ hidden = false } = {}) => {
      // 端末で入力を表示しないために、1文字ずつ受け取る。このとき Enter は \r で届く
      const raw = hidden && stream.isTTY === true
      if (raw) stream.setRawMode(true)
      try {
        for (;;) {
          const end = raw ? buffer.search(/[\r\n\u0003\u0004]/) : buffer.indexOf('\n')
          if (end !== -1) {
            const line = buffer.slice(0, end)
            const terminator = buffer[end]
            buffer = buffer.slice(end + 1)
            if (terminator === '\u0003') throw new Error('中断しました')
            return raw ? applyBackspaces(line) : line.replace(/\r$/, '')
          }
          if (ended) {
            const rest = buffer
            buffer = ''
            return rest === '' ? null : rest
          }
          await pull()
        }
      } finally {
        if (raw) {
          stream.setRawMode(false)
          process.stderr.write('\n')
        }
      }
    },
    readAll: async () => {
      while (!ended) await pull()
      const all = buffer
      buffer = ''
      return all
    },
  }
}

/** @param {string} typed 表示しないで受け取った1行。後退のキーは、直前の1文字を消す */
function applyBackspaces(typed) {
  let line = ''
  for (const char of typed) line = char === '\u007f' || char === '\b' ? line.slice(0, -1) : line + char
  return line
}
