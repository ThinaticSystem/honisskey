/**
 * ライブラリを zod・lit ごと 1 file に束ねる。試験と、入れ物の確かめが使う（本番の束は、本体の Vite が host/misskey.library.js から作る）。
 * 出す先に index.js（束）と notification-sw.js（束が登録する、通知の Service Worker。写し）を置く。出す先のほかの file には触らない。
 * install はしない（この木の node_modules の esbuild・msie・zod・lit を読む）
 */
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const ROOT = resolve(import.meta.dirname, '..', '..')
const ENTRY = 'host/misskey.library.js'

/**
 * @param {string} out 出す先の directory（無ければ作る）
 * @returns {Promise<{ bytes: number, sha256: string, names: string[] }>}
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
  const content = readFileSync(outfile)
  return { bytes: content.length, sha256: createHash('sha256').update(content).digest('hex'), names: [...output.exports].sort() }
}
