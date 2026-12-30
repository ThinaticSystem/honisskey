// 通知の部品は、import.meta.url の無い束（iife など）でも読み込める。Service Worker の場所は、登録する時に作る
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const esbuild = createRequire(import.meta.url)('esbuild')

test('iife に束ねた通知の部品を読み込んでも、例外にならない', async () => {
  const built = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('./notification.js', import.meta.url))],
    bundle: true,
    format: 'iife',
    write: false,
    logOverride: { 'empty-import-meta': 'silent' },
  })

  assert.doesNotThrow(() => { // 部品の土台（lit）が、読み込む時に触る物だけを置く
    runInNewContext(built.outputFiles[0].text, {
      URL,
      Math,
      HTMLElement: class {},
      document: { createElement: () => ({}), createTreeWalker: () => ({}), createComment: () => ({}) },
      window: {},
      navigator: {},
      console,
    }) 
})
})
