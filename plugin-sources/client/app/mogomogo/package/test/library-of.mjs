// 画面の木の写しから、Node で読める globalThis.honiplugLibrary を作る（本物は、本体の Vite が作る束。束は lit のブラウザー版を持ち、Node では読めないので、
// ここは同じ出どころの module を並べる。名前が束と同じことは package.test.mjs が確かめる）
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** @param {string} tree 画面の木の写し（node_modules を持つ） */
export async function libraryFrom(tree) {
  const parts = await Promise.all(
    ['node_modules/msie/core/index.js', 'node_modules/msie/schema/zod.js', 'kit/misskey/vocabulary.js', 'host/misskey.js', 'node_modules/zod/index.js'].map(
      (path) => import(pathToFileURL(join(tree, path)).href),
    ),
  )

  const [core, schema, vocabulary, host, zod] = parts
  const named = [core, schema, vocabulary, { install: host.install }, { z: zod.z }]
  const placed = Object.assign({}, ...named)
  // 平らに置くので、名前がぶつかったら気づけるようにする
  if (Object.keys(placed).length !== named.reduce((count, part) => count + Object.keys(part).length, 0)) throw new Error('ライブラリの名前がぶつかった')

  return placed
}
