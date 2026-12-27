/**
 * ライブラリを束ねた 1 file と、プラグインの束の側の取り次ぎ（tools/plugin-library/shim.js）と置き換えの表（replace.mjs）。
 * 名前の一覧は、束ねた module の export と、取り次ぎの export が同じであること（増やし忘れ・余り・名前のぶつかりを落とす）
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { buildLibrary } from '../tools/plugin-library/build.mjs'
import { SHIM, libraryReplacement } from '../tools/plugin-library/replace.mjs'

const ROOT = join(import.meta.dirname, '..')
/** 出所の module ごとに、束ねる前の公開の名前 */
const SOURCES = ['core/index.js', 'schema/zod.js', 'kit/misskey/vocabulary.js']

/** @type {string} */
let out
/** @type {Awaited<ReturnType<typeof buildLibrary>>} */
let built
before(async () => {
  out = mkdtempSync(join(tmpdir(), 'interactive-ui-library-'))
  built = await buildLibrary(out)
})
after(() => { rmSync(out, { recursive: true, force: true }) })

/** @returns {Promise<string[]>} 公開の名前（core・schema・語彙の全部と z と install）。2 つの module が同じ名前を出したら、落ちる */
async function publicNames() {
  const all = (await Promise.all(SOURCES.map(async (path) => Object.keys(await import(pathToFileURL(join(ROOT, path)).href))))).flat()
  assert.equal(new Set(all).size, all.length, 'export * は、ぶつかった名前を黙って落とす')
  return [...all, 'z', 'install'].sort()
}

describe('束ねたライブラリ', () => {
  test('出す名前は、公開の名前の全部（core・schema/zod・Misskey の語彙）と z と install', async () => {
    assert.deepEqual(built.names, await publicNames())
  })

  test('取り次ぎの名前は、束ねたライブラリの名前と同じ', async () => {
    const source = readFileSync(SHIM, 'utf8')
    const named = [...source.matchAll(/^export const (\w+) = \/\* @__PURE__ \*\/ pick\('(\w+)'\)$/gm)]
    assert.ok(named.every(([, exported, picked]) => exported === picked))
    assert.deepEqual(named.map(([, exported]) => exported).sort(), built.names)
  })

  test('束は 1 file で、外の module を読まない。もう 1 度束ねても同じ byte', async () => {
    // もう 1 度束ねて、読んだ file が束の 1 つだけ・外へ向けた読み込みが無いことを見る（文字列の中の import を数えないように）
    const { metafile } = await build({ entryPoints: [join(out, 'index.js')], bundle: true, format: 'esm', platform: 'browser', write: false, outdir: out, metafile: true, logLevel: 'silent' })
    assert.equal(Object.keys(metafile.inputs).length, 1)
    assert.deepEqual(Object.values(metafile.outputs).flatMap((output) => output.imports), [])
    assert.equal((await buildLibrary(out)).sha256, built.sha256)
  })

  test('束が登録する Service Worker を、束の隣に置く', () => {
    const [, path] = readFileSync(join(out, 'index.js'), 'utf8').match(/new URL\("(\.\/[\w-]+\.js)\?no-inline", import\.meta\.url\)/) ?? []
    assert.equal(path, './notification-sw.js')
    assert.deepEqual(readFileSync(join(out, path)), readFileSync(join(ROOT, 'kit/misskey/notification-sw.js')))
  })

  test('型の file と、元の commit の印を添える', () => {
    const declared = readFileSync(join(out, 'index.d.ts'), 'utf8')
    for (const name of built.names) assert.ok(declared.includes(`export declare const ${name}: any`), name)
    assert.match(JSON.parse(readFileSync(join(out, 'source.json'), 'utf8')).commit, /^[0-9a-f]{40}$/)
  })
})

/** @param {string} contents 束の入口（木の根からの読み込みを書く） @returns 置き換えの表を通して束ねたもの */
const bundled = (contents) => build({
  absWorkingDir: ROOT, stdin: { contents, resolveDir: ROOT, sourcefile: 'entry.js' }, bundle: true, format: 'esm', write: false, logLevel: 'silent', metafile: true,
  plugins: [libraryReplacement(ROOT)],
})

describe('プラグインの束の置き換えの表', () => {
  test('ライブラリと zod の読み込みは取り次ぎへ向き、使う名前だけが残る', async () => {
    const { outputFiles, metafile } = await bundled("import { refuse } from './core/index.js'\nimport { z } from 'zod'\nimport { install } from './host/misskey.js'\nconsole.log(refuse, z, install)")
    assert.deepEqual(Object.keys(metafile.inputs).sort(), ['entry.js', 'tools/plugin-library/shim.js'])
    const picked = [...outputFiles[0].text.matchAll(/pick\("(\w+)"\)/g)].map(([, name]) => name).sort()
    assert.deepEqual(picked, ['install', 'refuse', 'z'])
  })

  for (const [label, contents] of [
    ['取り次ぎの先でないライブラリの file', "import './core/memory.js'"],
    ['npm の package', "import 'lit'"],
    ['adapter の file', "import './adapter/dom.js'"],
  ]) {
    test(`${label}を読んでいたら、束ねない`, async () => {
      await assert.rejects(bundled(contents), /束に入れない/)
    })
  }

  test('ライブラリに無い名前を読む束は、読み込みの時に、その名前を言って失敗する', async () => {
    const { outputFiles } = await bundled("export { refuse } from './core/index.js'")
    Reflect.set(globalThis, 'interactiveUiLibrary', {})
    try {
      await assert.rejects(import(`data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`), /interactiveUiLibrary に refuse がありません/)
    } finally {
      Reflect.deleteProperty(globalThis, 'interactiveUiLibrary')
    }
  })
})
