/**
 * テスト用のページ: follow の宣言を、API を呼ぶ所（app/follow/api.js）と一緒に組み立てる。
 * 接続先（pageOptions.origin。テストが起こした 127.0.0.1 の模擬サーバーの前の中継）と、トークン（pageOptions.token）と、
 * ホストが見せているユーザー（pageOptions.shown）は、テストが渡す。画面の身元は pageOptions.identity。表示名は日本語。
 * 関係が変わったことを受ける口は、持たない（受けない実行環境）。
 */
import { createApi } from '../../app/follow/api.js'
import { follow } from '../../app/follow/app.js'
import { followMotion } from '../../kit/misskey/motion.js'
import { start } from './observe.js'

const { origin, token = null, shown = [], motion = true } = globalThis.pageOptions
// ホストの口（animation）の代わり。偽なら、利用者が、動きを減らしている
followMotion(() => motion)

const definition = follow({
  api: createApi({ send: (url, init) => globalThis.fetch(url, init), origin, token }),
  shown: () => shown,
  watch: () => () => {},
  alwaysConfirmFollow: () => false,
  language: () => 'ja',
})

globalThis.started = start(definition)
