/**
 * 端末の通知の押下を受ける、ライブラリの小さい Service Worker（登録するのは notification.js）。
 * 何も import しない 1 ファイル（配る側は、これを、notification.js の隣に、同じ origin で、別のファイルとして置く）。ページは支配せず、要求にも触らない。
 * どの宣言にも同じ受け口（題材を知らない）:
 * - 通知のボタンが押されたら、出したタブに知らせる（開いているタブの全部に送り、出したタブだけが受ける）。タブが応えなくても、ここでは何もしない
 * - 通知の本文が押されたら、開いているタブに行き先を知らせて前に出す。無ければ開く。出し続ける通知（data.keep）は、閉じない
 * NOTE: 別の Service Worker（ホストのもの）が出した通知の押下は、ここには届かない
 */

/** 通知の data の種類（notification.js と同じ文字） */
const TYPE = 'interactive-ui:notification'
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

/** @param {{ url?: string }} data 本文が押された通知の data */
async function open({ url }) {
  if (url === undefined) return
  const target = new URL(url, worker.location.origin)
  if (target.origin !== worker.location.origin) return
  const [client] = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (client === undefined) {
    await worker.clients.openWindow(target.href)
    return
  }
  client.postMessage({ type: TYPE, url: target.href })
  // 前に出せるのは、利用者の操作の中だけ
  await client.focus().catch(() => {})
}
