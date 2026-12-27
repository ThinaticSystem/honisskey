#!/usr/bin/env node
/**
 * ライブラリを zod・lit ごと 1 file に束ねる。使い方: node tools/plugin-library/build.mjs <出す先の directory>
 * 出す先に index.js（束）・notification-sw.js（束が登録する、通知の Service Worker。写し）・index.d.ts（名前の型。全部 any）・source.json（元の commit と、束の sha256。作業木に未 commit の変更があれば dirty: true）を置く。
 * 出す先はほかの file には触らない。install はしない（この木の node_modules の esbuild・zod・lit を読む）。同じ commit なら同じ byte
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT = resolve(import.meta.dirname, '..', '..')
const ENTRY = 'host/misskey.library.js'
/** 束の中身を決める所。ここに未 commit の変更があれば、source.json に dirty を立てる */
const SOURCES = ['core', 'schema', 'adapter', 'host', 'kit', 'tools/plugin-library', 'package-lock.json']

const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim()

/**
 * @param {string} out 出す先の directory（無ければ作る）
 * @returns {Promise<{ commit: string, dirty: boolean, bytes: number, sha256: string, names: string[] }>}
 */
export async function buildLibrary(out) {
  const outfile = join(resolve(out), 'index.js')
  mkdirSync(resolve(out), { recursive: true })
  const { metafile } = await build({
    absWorkingDir: ROOT,
    entryPoints: [ENTRY],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    metafile: true,
    logLevel: 'warning',
  })
  copyFileSync(join(ROOT, 'kit/misskey/notification-sw.js'), join(resolve(out), 'notification-sw.js'))
  const [output] = Object.values(metafile.outputs)
  const names = [...output.exports].sort()
  const content = readFileSync(outfile)
  const source = {
    commit: git('rev-parse', 'HEAD'),
    dirty: git('status', '--porcelain', '--', ...SOURCES) !== '',
    sha256: createHash('sha256').update(content).digest('hex'),
  }
  writeFileSync(join(resolve(out), 'index.d.ts'), [
    '// tools/plugin-library/build.mjs が作る。型は持たない（全部 any）',
    ...names.map((name) => `export declare const ${name}: any;`),
    '',
  ].join('\n'))
  writeFileSync(join(resolve(out), 'source.json'), `${JSON.stringify(source, null, '\t')}\n`)
  return { commit: source.commit, dirty: source.dirty, bytes: content.length, sha256: source.sha256, names }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [out] = process.argv.slice(2)
  if (out === undefined) {
    console.error('使い方: node tools/plugin-library/build.mjs <出す先の directory>')
    process.exit(2)
  }
  const { names, ...built } = await buildLibrary(out)
  console.log(JSON.stringify({ ...built, names: names.length }))
}
