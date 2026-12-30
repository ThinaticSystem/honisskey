/**
 * 端末の通知の押下を受ける、ライブラリの小さい Service Worker（登録するのは notification.js）。
 * 何も import しない 1 ファイル（配る側は、これを、notification.js の隣に、同じ origin で、別のファイルとして置く）。ページは支配せず、要求にも触らない。
 * どの宣言にも同じ受け口（題材を知らない）:
 * - 通知のボタンが押されたら、出したタブに知らせる（開いているタブの全部に送り、出したタブだけが受ける）。タブが応えなくても、ここでは何もしない
 * - 通知の本文が押されたら、通知を出した利用者（data.userId）のタブに行き先を知らせて前に出す。開いているタブに「だれか」を聞いて選ぶ。無ければ、`?loginId=<id>` を付けて開く
 *   （ホストが、起動の時に、その利用者へ切り替える）。出し続ける通知（data.keep）は、閉じない。利用者の分からない通知は、開いているタブのどれかへ
 * NOTE: 別の Service Worker（ホストのもの）が出した通知の押下は、ここには届かない
 */

/** 通知の data の種類（notification.js と同じ文字） */
const TYPE = 'honiplug:notification'
/** タブが「だれか」に答えるのを待つ長さ。前に出す操作（focus・openWindow）が許されるのは、押下の直後の短い間だけ */
const WHO_IN_MS = 500
// NOTE: 型の検査は、木の全部を、文書の型で見る。Service Worker の型は、混ぜられないので、ここだけ、型を付けない
const worker = /** @type {any} */ (self)

worker.addEventListener('install', () => { worker.skipWaiting() })

worker.addEventListener('notificationclick', (/** @type {any} */ event) => {
  const { data } = event.notification
  if (data?.type !== TYPE) return

  if (event.action !== '') {
    event.waitUntil(tell({ type: TYPE, tabId: data.tabId, action: event.action }))
    return
  }

  if (data.keep !== true) event.notification.close()
  event.waitUntil(open(data))
})

/** @param {object} message 開いているタブの全部へ送る */
async function tell(message) {
  for (const client of await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })) client.postMessage(message)
}

/** @param {any} client @returns {Promise<string | null>} そのタブの利用者の id。答えないタブ（ライブラリの無いページ・ログインしていない）は null */
function whoIs(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()

    /** @param {string | null} userId 口を閉じて、答えを返す */
    const answered = (userId) => {
      clearTimeout(timer)
      channel.port1.close()
      resolve(userId)
    }

    const timer = setTimeout(() => { answered(null) }, WHO_IN_MS)
    channel.port1.onmessage = (/** @type {any} */ event) => { answered(typeof event.data?.userId === 'string' ? event.data.userId : null) }
    client.postMessage({ type: TYPE, who: true }, [channel.port2])
  })
}

/** @param {{ url?: string, userId?: string }} data 本文が押された通知の data */
async function open({ url, userId }) {
  if (url === undefined) return

  const target = new URL(url, worker.location.origin)
  if (target.origin !== worker.location.origin) return

  const clients = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })
  // 通知を出した利用者のタブ（分からない通知は、どれでもよい）
  const users = userId === undefined ? [] : await Promise.all(clients.map(whoIs))
  const client = userId === undefined ? clients[0] : clients[users.indexOf(userId)]
  if (client === undefined) {
    const opened = new URL(target)
    if (userId !== undefined) opened.searchParams.set('loginId', userId)
    await worker.clients.openWindow(opened.href)
    return
  }

  client.postMessage({ type: TYPE, url: target.href })
  // 前に出せるのは、利用者の操作の中だけ
  await client.focus().catch(() => {})
}
