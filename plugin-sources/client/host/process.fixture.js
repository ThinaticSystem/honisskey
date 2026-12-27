/**
 * ホストの実行ファイルと、作った単一の HTML を、子プロセスで動かすための、テスト用の道具。
 * 子プロセスの設定ディレクトリ（XDG_CONFIG_HOME）は、指定が無ければ一時ディレクトリにする。利用者の実際の設定ファイルには触れない。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const root = join(import.meta.dirname, '..')

/** @param {string} name ページの名前 @returns {string} 作った HTML の絶対パス */
export const dist = (name) => join(root, 'dist', `${name}.html`)

const TIMEOUT_IN_MS = 20_000

/** @type {string | null} */
let isolatedConfigHome = null

/** @returns {string} このテストのプロセスのあいだだけある、空から始まる設定ディレクトリ */
function configHome() {
  if (isolatedConfigHome === null) {
    const directory = mkdtempSync(join(tmpdir(), 'interactive-ui-config-'))
    process.once('exit', () => { rmSync(directory, { recursive: true, force: true }) })
    isolatedConfigHome = directory
  }
  return isolatedConfigHome
}

/** @param {Readonly<Record<string, string>>} env @returns {NodeJS.ProcessEnv} */
const childEnv = (env) => ({ ...process.env, XDG_CONFIG_HOME: configHome(), ...env })

/**
 * スクリプトを最後まで実行する。終わらなければ止めて失敗にする。
 * @param {string} script プロジェクトの根からのパス
 * @param {readonly string[]} args
 * @param {{ input?: string, env?: Readonly<Record<string, string>>, cwd?: string, keepInputOpen?: boolean }} [options]
 *   input は標準入力へ書く文字列。keepInputOpen が真なら、書いたあとも標準入力を閉じない
 * @returns {Promise<{ status: number | null, stdout: string, stderr: string }>}
 */
export function run(script, args, { input = '', env = {}, cwd = root, keepInputOpen = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, script), ...args], { cwd, env: childEnv(env) })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${script} ${args.join(' ')} が ${TIMEOUT_IN_MS}ms で終わりませんでした\n${stdout}\n${stderr}`))
    }, TIMEOUT_IN_MS)
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr })
    })
    if (keepInputOpen) child.stdin.write(input)
    else child.stdin.end(input)
  })
}

/**
 * 待ち受けを続けるスクリプトを起動し、標準出力の最初の1行（待ち受けた URL）を待つ。
 * @param {string} script
 * @param {readonly string[]} args
 * @param {{ env?: Readonly<Record<string, string>> }} [options]
 * @returns {Promise<{ url: string, stdout: () => string, stderr: () => string, stop: () => Promise<number | null> }>}
 *   stdout と stderr は、その時点までの出力の全文。stop は止めて、終了コードを返す
 */
export function launch(script, args, { env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, script), ...args], { cwd: root, env: childEnv(env) })
    let stdout = ''
    let stderr = ''
    /** @type {Promise<number | null>} */
    const closed = new Promise((done) => { child.on('close', done) })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${script} が待ち受けを始めませんでした\n${stderr}`))
    }, TIMEOUT_IN_MS)
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk
      if (!stdout.includes('\n')) return
      clearTimeout(timer)
      resolve({
        url: stdout.split('\n')[0],
        stdout: () => stdout,
        stderr: () => stderr,
        stop: () => {
          child.kill('SIGTERM')
          return closed
        },
      })
    })
    child.on('error', reject)
    child.on('close', (status) => {
      clearTimeout(timer)
      reject(new Error(`${script} が待ち受ける前に終わりました（${status}）\n${stderr}`))
    })
  })
}
