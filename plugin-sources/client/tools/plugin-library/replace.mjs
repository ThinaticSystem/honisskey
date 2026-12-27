/**
 * プラグインの束を esbuild で作るときの置き換えの表。束に入れないライブラリ（下の LIBRARY_PACKAGES と LIBRARY_MODULES）の読み込みは、取り次ぎ（shim.js）へ向ける。
 * ほかのライブラリの file と、npm の package（lit など）を読んでいたら、束は作らずに失敗させる（ライブラリの写しが束に入ると、core の見分けが壊れる）。
 * 束に入るのは、プラグインの app/ だけ
 */
import { join, relative, resolve, sep } from 'node:path'

/** 取り次ぎへ向ける package の読み込み。host/misskey.library.js が出す名前の出どころ */
export const LIBRARY_PACKAGES = Object.freeze(['msie', 'msie/schema/zod.js', 'zod'])
/** 取り次ぎへ向ける file（木の根から）。同じく、出どころ */
export const LIBRARY_MODULES = Object.freeze(['kit/misskey/vocabulary.js', 'host/misskey.js'])
/** ライブラリの中にある directory。LIBRARY_MODULES 以外を、束が読んではいけない */
const LIBRARY_DIRECTORIES = Object.freeze(['adapter', 'host', 'kit'])
export const SHIM = join(import.meta.dirname, 'shim.js')

/**
 * @param {string} tree 束ねる木の根（app/ と shared/ の在る所）。取り次ぎの先の file は、この根からの場所で見分ける（在っても無くてもよい）
 * @returns {import('esbuild').Plugin}
 */
export function libraryReplacement(tree) {
  return {
    name: 'honiplug-library',
    setup: (build) => {
      build.onResolve({ filter: /.*/ }, ({ path, resolveDir, importer, kind }) => {
        // 束の入口と、取り次ぎそのものは、そのまま
        if (kind === 'entry-point' || importer === SHIM) return null
        if (LIBRARY_PACKAGES.includes(path)) return { path: SHIM }
        if (!path.startsWith('.') && !path.startsWith('/')) return { errors: [{ text: `束に入れない package を読んでいる: ${path}` }] }
        const target = relative(resolve(tree), resolve(resolveDir, path)).split(sep).join('/')
        if (LIBRARY_MODULES.includes(target)) return { path: SHIM }
        if (LIBRARY_DIRECTORIES.includes(target.split('/')[0])) return { errors: [{ text: `束に入れないライブラリの file を読んでいる: ${target}` }] }
        return null
      })
    },
  }
}
