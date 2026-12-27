/**
 * build.js の仕様。入口ごとの単一の HTML と、ブラウザー用ホストの束を、一時ディレクトリへ作って確かめる。
 * 作った HTML を実際に動かす確認は、host/*.test.js・app/misskey/main.test.js・dist.browser.test.js が行う。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build, buildHost, toPolyglotHtml } from './build.js'

const NAMES = ['csv', 'job', 'job-arktype', 'job-valibot', 'misskey', 'reservation']

let outputDirectory = ''
let built = []
let host = { script: '', sizeInBytes: 0 }
before(async () => {
  outputDirectory = mkdtempSync(join(tmpdir(), 'msie-build-'))
  built = await build({ outputDirectory })
  host = await buildHost({ outputDirectory })
})
after(() => {
  rmSync(outputDirectory, { recursive: true, force: true })
})

/** @param {string} html @returns {string} script 要素の中身（開きタグと閉じタグのあいだ） */
const scriptContentOf = (html) => html.slice(html.indexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'))

describe('build（単一HTMLの生成）', () => {
  describe('基本', () => {
    test('入口（main.js と main.<変種>.js）ごとに HTML を一つ作り、Node が CommonJS として読むための package.json を添える。テストのファイルは入口にしない', () => {
      assert.deepEqual(readdirSync(outputDirectory).sort(), [...NAMES.map((name) => `${name}.html`), 'host-browser.js', 'package.json'].sort())
      assert.deepEqual(JSON.parse(readFileSync(join(outputDirectory, 'package.json'), 'utf8')), { type: 'commonjs' })
      assert.deepEqual(built.map(({ name, html }) => [name, html]).sort(), NAMES.map((name) => [name, join(outputDirectory, `${name}.html`)]))
    })

    test('どの HTML も、本体は空の body とスクリプトだけで、外のファイルも、動的な読み込みも持たない', () => {
      for (const { html: file, sizeInBytes } of built) {
        const html = readFileSync(file, 'utf8')
        const [head, rest] = html.split('<body><script>\n//*/\n')

        assert.equal(Buffer.byteLength(html), sizeInBytes)
        assert.match(head, /^<!--\n\/\*-->\n<!doctype html>\n/)
        assert.match(rest, /\n<!----><\/script>\n<!----><\/body>\n<!----><\/html>\n$/)
        assert.equal(/<(link|img|iframe|style|script src)\b/i.test(head), false)
        // メソッドの名前としての import / require（arktype が持つ）は数えない
        assert.equal(/(?<![.}\w$])(import|require)\s*\(/.test(rest), false)
      }
    })

    test('どの HTML の CSP も、既定をすべて禁止にし、スクリプトは、その文書の script の中身のハッシュだけを許す（unsafe-inline も unsafe-eval も無い）', () => {
      for (const { html: file } of built) {
        const html = readFileSync(file, 'utf8')
        const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? ''
        const hash = createHash('sha256').update(scriptContentOf(html), 'utf8').digest('base64')

        assert.deepEqual(policy.split('; '), [
          "default-src 'none'",
          `script-src 'sha256-${hash}'`,
          'img-src https:',
          'connect-src https: http://localhost:* http://127.0.0.1:*',
          "base-uri 'none'",
          "form-action 'none'",
        ])
      }
    })

    test('最小化しない束も同じ形の文書になり、最小化した束より大きい', async () => {
      const directory = mkdtempSync(join(outputDirectory, 'plain-'))

      const plain = await build({ outputDirectory: directory, minify: false })

      assert.deepEqual(plain.map(({ name }) => name).sort(), NAMES)
      for (const { name, sizeInBytes } of plain) {
        assert.ok(sizeInBytes > (built.find((page) => page.name === name)?.sizeInBytes ?? Infinity), name)
      }
    })
  })

  describe('buildHost（ブラウザー用ホストの束）', () => {
    test('document の無い環境で評価しても落ちず、install を持つ msieHost が置かれる', () => {
      const sandbox = {}

      runInNewContext(readFileSync(host.script, 'utf8'), sandbox)

      assert.equal(host.script, join(outputDirectory, 'host-browser.js'))
      assert.equal(typeof sandbox.msieHost.install, 'function')
    })

    test('document の無い環境で install すると入口が置かれ、使えるアダプターが無いので、登録は何もせずに終わる', async () => {
      const sandbox = { console }
      runInNewContext(readFileSync(host.script, 'utf8'), sandbox)

      sandbox.msieHost.install()

      assert.equal(sandbox.msie.protocol, 1)
      await sandbox.msie.register({ protocol: 1, name: 'fixture', connect: () => { throw new Error('このテストでは接続しない') } })
    })
  })

  describe('toPolyglotHtml（HTML と JavaScript の両方として読める文書）', () => {
    test('JavaScript として実行すると、文書の部分は読み飛ばされ、スクリプトだけが動く', () => {
      const sandbox = { seen: [] }

      runInNewContext(toPolyglotHtml('題名', 'seen.push("</" + "script>", `<` + `!--`, 1 + 1)'), sandbox)

      assert.deepEqual(sandbox.seen, ['</script>', '<!--', 2])
    })

    test('HTML として読むと、script の中身が、渡したスクリプトそのものになり、CSP のハッシュがその中身と合う', () => {
      const html = toPolyglotHtml('題名', 'const answer = 42')
      const content = '\n//*/\nconst answer = 42\n<!---->'

      assert.equal(scriptContentOf(html), content)
      assert.equal(html.includes('<title>題名</title>'), true)
      assert.equal(html.includes(`script-src 'sha256-${createHash('sha256').update(content, 'utf8').digest('base64')}'`), true)
    })

    describe('境目が崩れる中身は、文書を作らずに例外にする', () => {
      const cases = [
        ['スクリプトの中の、script の閉じタグ', '題名', 'const a = "</script>"', /<\/script か <!--/],
        ['大文字の閉じタグ', '題名', 'const a = "</SCRIPT>"', /<\/script か <!--/],
        ['スクリプトの中の、HTML のコメントの始まり', '題名', 'const a = "<!--"', /<\/script か <!--/],
        ['題名の中の、ブロックコメントの終わり', '*/ alert(1) /*', 'const a = 1', /\*\/ があります/],
        ['スクリプトの中の CR（ブラウザーの見る中身が変わり、ハッシュが合わなくなる）', '題名', 'const a = 1\r\nconst b = 2', /CR があります/],
      ]
      for (const [name, title, script, pattern] of cases) {
        test(name, () => {
          assert.throws(() => toPolyglotHtml(title, script), pattern)
        })
      }
    })
  })
})
