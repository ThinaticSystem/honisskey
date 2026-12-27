/**
 * csv は関係を書かない。入口（main.js）が、app.js の組み立て関数をそのまま使っていて、定義が配置を持たないことの仕様。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { csv } from './app.js'

describe('csv は関係を書かない', () => {
  test('どの呼び出し元にも、配置は無い', () => {
    for (const kind of /** @type {const} */ (['person', 'agent', 'machine'])) {
      assert.equal(csv(undefined).connect({ kind, client: null, identity: null }).arrange(), null, kind)
    }
  })

  test('関係のファイルが無く、入口は app.js の組み立て関数をそのまま start へ渡す', () => {
    assert.equal(readdirSync(import.meta.dirname).includes('relations.js'), false)
    assert.match(readFileSync(join(import.meta.dirname, 'main.js'), 'utf8'), /\bstart\(csv\(undefined\)/)
  })
})
