/**
 * フォローの宣言を、ページで動かすテスト（kit/misskey.course.test.js）が使う道具: 利用者の身元と、ホストが見せているユーザー。
 */
import { toShownUser } from './api.js'
import { ME as ME_USER } from './mock-server.fixture.js'

/**
 * @typedef {import('./port.js').ShownUser} ShownUser
 * @typedef {Awaited<ReturnType<typeof import('./mock-server.fixture.js').startMockServer>>} MockServer
 */

/** 模擬サーバーに向けた、ページの利用者の身元 */
export const ME = 'me'

/** ホストが、詳しい形で見せているユーザー（鍵つきかと、関係が入っている）。最後は、自分自身（詳しい形でも、関係は入らない） */
const SHOWN_DETAILED = Object.freeze(['user002', 'user003', 'user004', 'user005', 'user006', 'user007', 'user008', 'user011', 'user012', ME_USER])
/** ホストが、短い形で見せているユーザー（鍵つきかも、関係も、まだ分からない） */
const SHOWN_LITE = Object.freeze(['user009', 'user010'])
/** ホストは見せているが、サーバーから消えたユーザー */
const GONE = Object.freeze({ id: 'user900', name: 'ゴーン', username: 'gone', side: /** @type {const} */ ('notFollowing'), isFollowed: false, isLocked: false })
/**
 * ホストが見せているユーザー。画面を開いたときに、サーバーから受け取ったまま（あとの変化は、入らない）。
 * @param {MockServer} server
 * @returns {ShownUser[]}
 */
export const shownFrom = (server) => [
  ...SHOWN_DETAILED.map((id) => toShownUser(server.pack(id, 'detailed'))),
  ...SHOWN_LITE.map((id) => toShownUser(server.pack(id, 'lite'))),
  GONE,
]
