/**
 * 配るものを dist/ へ作る。
 * - 各アプリの入口を、ブラウザーでも Node でも実行できる単一の HTML（HTML と JavaScript のどちらとしても読めるファイル）へ束ねる。
 *   app/<題>/main.js → dist/<題>.html、app/<題>/main.<変種>.js → dist/<題>-<変種>.html
 * - ブラウザー用のホスト（host/browser.js）を、一つのスクリプト dist/host-browser.js へ束ねる。
 *   拡張機能やユーザースクリプトが document の開始時に注入し、`msieHost.install(…)` を呼ぶ想定
 * 本体は空の body と CSP だけで、題材ごとの HTML は書かない。
 * 実行: `node build.js`（`npm run build:pages`）。dist/ は生成物
 */
import { build as bundle } from 'esbuild'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = import.meta.dirname

/** 入口のファイル名。main.js か、main.<変種>.js。テスト（main.test.js）は入口ではない */
const ENTRY_FILE = /^main(?:\.(?!test\.)([a-z][a-z0-9]*))?\.js$/

/**
 * 文書に付ける CSP。実行できるスクリプトは、ハッシュの合う、この文書の script の中身だけ。
 * スタイルは、dom アダプターが影の木へ adoptedStyleSheets で渡すので、style-src を開けない。
 * 画像は https: だけ（文章の中の画像）。通信は https: と、自機（misskey の模擬サーバーや手元のインスタンス）だけ。
 * @param {string} scriptContent script 要素の中身
 */
const contentSecurityPolicy = (scriptContent) => [
  "default-src 'none'",
  `script-src 'sha256-${createHash('sha256').update(scriptContent, 'utf8').digest('base64')}'`,
  'img-src https:',
  'connect-src https: http://localhost:* http://127.0.0.1:*',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/**
 * スクリプトを、HTML としても JavaScript としても読める一つの文書にする。
 * HTML としては、先頭のコメントのあとに文書が続き、script の中身が渡したスクリプトになる。
 * JavaScript としては、文書の部分がブロックコメントに、閉じタグの行が行コメントになる。
 * @param {string} title 文書の題名
 * @param {string} script 束ねたスクリプト。esbuild は文字列の中の `</script` を逃がして出すが、`<!--` は逃がさない
 * @returns {string}
 * @throws 題名かスクリプトの中身のせいで、二つの読み方の境目が崩れるとき
 */
export function toPolyglotHtml(title, script) {
  const scriptContent = `\n//*/\n${script}\n<!---->`
  // 文書の部分は JavaScript のブロックコメントなので、途中で閉じてはいけない
  if (title.includes('*/')) throw new Error(`${title}: 文書の部分に */ があります`)
  // script の中身は、HTML として途中で閉じたり、コメントを開いたりしてはいけない
  if (/<\/script|<!--/i.test(script)) throw new Error(`${title}: スクリプトに </script か <!-- があります`)
  // HTML の読み込みは改行を LF に揃える。CR が残っていると、ブラウザーの見る中身が変わって、CSP のハッシュが合わなくなる
  if (script.includes('\r')) throw new Error(`${title}: スクリプトに CR があります`)
  return `<!--
/*-->
<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(scriptContent)}">
<title>${title}</title></head><body><script>${scriptContent}</script>
<!----></body>
<!----></html>
`
}

/**
 * app/<題>/ の入口ごとに、dist/<名前>.html を作る。
 * @param {object} [options]
 * @param {string} [options.outputDirectory]
 * @param {boolean} [options.minify] 束を最小化するか。読める束が要るときに偽にする
 * @returns {Promise<{ name: string, html: string, sizeInBytes: number }[]>} 作ったページ。html は絶対パス
 */
export async function build({ outputDirectory = join(root, 'dist'), minify = true } = {}) {
  mkdirSync(outputDirectory, { recursive: true })
  // このプロジェクトは ESM（"type": "module"）なので、dist の中だけを CommonJS にして、node dist/<名前>.html で実行できるようにする
  writeAtomically(join(outputDirectory, 'package.json'), `${JSON.stringify({ type: 'commonjs' })}\n`)
  const entries = readdirSync(join(root, 'app')).flatMap((title) => readdirSync(join(root, 'app', title)).flatMap((file) => {
    const match = ENTRY_FILE.exec(file)
    return match === null ? [] : [{ name: match[1] === undefined ? title : `${title}-${match[1]}`, entry: join(root, 'app', title, file) }]
  }))
  return Promise.all(entries.map(async ({ name, entry }) => {
    const html = toPolyglotHtml(name, reportingDirectRun(await bundleScript(entry, { minify })))
    const file = join(outputDirectory, `${name}.html`)
    writeAtomically(file, html)
    return { name, html: file, sizeInBytes: Buffer.byteLength(html) }
  }))
}

/**
 * ブラウザー用のホストを、一つのスクリプトへ束ねる。
 * @param {object} [options]
 * @param {string} [options.outputDirectory]
 * @returns {Promise<{ script: string, sizeInBytes: number }>} script は絶対パス
 */
export async function buildHost({ outputDirectory = join(root, 'dist') } = {}) {
  mkdirSync(outputDirectory, { recursive: true })
  const text = await bundleScript(join(root, 'host', 'browser.js'), {
    minify: true,
    globalName: 'msieHost',
    // 注入する側がスクリプトを関数で包むと、var の宣言はグローバルにならない。包まれても見えるよう、明示して置く
    footer: { js: 'globalThis.msieHost = msieHost;' },
  })
  const script = join(outputDirectory, 'host-browser.js')
  writeAtomically(script, text)
  return { script, sizeInBytes: Buffer.byteLength(text) }
}

/**
 * @param {string} entry 入口のファイル
 * @param {{ minify: boolean, globalName?: string, footer?: { js: string } }} options
 * @returns {Promise<string>} モジュールではない、一つのスクリプト
 */
async function bundleScript(entry, options) {
  const result = await bundle({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    write: false,
    logLevel: 'warning',
    ...options,
  })
  return result.outputFiles[0].text
}

/**
 * `node dist/<名前>.html` と直接実行したときだけ、起動時の失敗を文言の1行と非ゼロ終了にする。
 * ブラウザーとホスト経由の読み込みでは、失敗をそのまま呼び出し元へ伝える。
 * @param {string} script 束ねたスクリプト
 */
const reportingDirectRun = (script) => `try {
${script}} catch (error) {
  if (typeof require !== 'function' || typeof module !== 'object' || require.main !== module) throw error
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}`

/**
 * 並行して走るテストや、読んでいる側に、書きかけを見せないよう、別名で書いてから置き換える。
 * @param {string} file
 * @param {string} text
 */
function writeAtomically(file, text) {
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, text)
  renameSync(temporary, file)
}

if (import.meta.main) {
  for (const { html, sizeInBytes } of await build()) console.log(`${html} (${sizeInBytes} bytes)`)
  const host = await buildHost()
  console.log(`${host.script} (${host.sizeInBytes} bytes)`)
}
