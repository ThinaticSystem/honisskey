// MSIE の型の定義を、依存の置き場所（types/）に作る。tarball の URL で読む依存は、pnpm がその prepare を動かさない。
// tsc は node_modules の下の JavaScript からは相対の読み込みの定義を書かないので、外へ写して作る
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const client = join(import.meta.dirname, '..')
const msie = join(client, 'node_modules/msie')
// この木の中に写す。写しから lit と zod が読める
const stage = mkdtempSync(join(client, '.msie-types-'))
try {
  for (const part of ['core', 'schema', 'adapter', 'package.json', 'tsconfig.types.json']) {
    cpSync(join(msie, part), join(stage, part), { recursive: true })
  }
  // 使わないスキーマの library は入れないので、この 2 つは定義が any になる。作らない
  for (const unused of ['schema/arktype.js', 'schema/valibot.js']) rmSync(join(stage, unused))
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
  execFileSync(process.execPath, [tsc, '-p', join(stage, 'tsconfig.types.json')], { stdio: 'inherit' })
  cpSync(join(stage, 'types'), join(msie, 'types'), { recursive: true })
} finally {
  rmSync(stage, { recursive: true, force: true })
}
