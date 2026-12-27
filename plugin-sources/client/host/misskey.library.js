/**
 * Misskey のプラグインの束が受け取る、ライブラリの 1 つの入口。tools/plugin-library/build.mjs が、zod・lit ごと 1 file に束ね、ホストは、その module の名前空間を、
 * そのまま globalThis.interactiveUiLibrary に置く（プラグインの束は、そこから読む。tools/plugin-library/shim.js）。
 * core は WeakMap と Symbol で宣言を見分けるので、ライブラリの写しを 2 つにしない: プラグインの束には、この入口の先の file を 1 つも入れない。
 * 出す名前は、公開の名前の全部（core・schema/zod・Misskey の語彙）と、zod の z と、Misskey のホストの install。名前を足したら shim.js にも足す（名前の一覧は、試験が保つ）
 */
export * from '../core/index.js'
export * from '../schema/zod.js'
export * from '../kit/misskey/vocabulary.js'
export { z } from 'zod'
export { install } from './misskey.js'
