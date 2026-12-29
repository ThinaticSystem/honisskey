/**
 * Misskey の知らせ: 端末の通知の許可の求め（わけの窓）と、知らせ（画面を見ていればトースト、裏にあれば端末の通知）と、出し続ける通知（続いていることを、端末の通知に出しておく。ボタンで操作できる）。
 * どの宣言にも同じ決まり（出す文と絵と行き先は、アダプターが、宣言の状態から渡す。ここは、題材を知らない）。
 * 窓とトーストは、ホストの口（lent.js。本家の MkDialog・MkWaitingDialog・MkToast）が出す。分かれ方は、本家の画面のお知らせの出し方を写した。
 *
 * 端末の通知は、ライブラリの小さい Service Worker（notification-sw.js）の登録で出す（ホストの Service Worker は、こちらの通知の押下を知らない）。
 * その 1 ファイルは、このモジュールの隣に、同じ origin で、別のファイルとして置く（配る側の約束。adapter/misskey.contract.js）。
 * 範囲は、既定（そのファイルの在るディレクトリ）で、ページは、何も支配しない。登録できなければ、ページから出す通知（new Notification）にする。
 *
 * 出し続ける通知の決まり（どれも、本家の画面の常時表示の通知を写した）:
 * - ボタン（actions）に対応する端末だけで出す（ボタンで止められない通知は、出さない）。許可が無ければ、出さない
 * - タブごとに 1 件（印 tag に、タブの印を入れる）。中身が変わったら、0.8 秒まとめて、同じ印を、音無しで置き換える
 * - 同じ持ち主の知らせは、出し続ける通知が出ていれば、それを、見出しを替えて鳴らす（2 件にしない）
 * - ページを離れるときに消す。落ちて残ったものは、次に開いたタブが、生きているタブに問い合わせて消す
 * NOTE: 名前（misskey…）は仮
 */
import { announce } from './announce.js'
import { showToast, windows } from './lent.js'

/**
 * @typedef {{ tag: string, group: string, title: string, body: string, icon?: string, url?: string }} Notice
 *   知らせ 1 つ。tag は、同じ知らせを置き換える印。group は、持ち主（同じ持ち主の、出し続ける通知が出ていれば、それを鳴らす）。url は、通知の本文が押されたときの行き先
 * @typedef {{ title: string, body: string, icon?: string, url?: string, actions: readonly { action: string, title: string }[] }} Pinned 出し続ける通知の、いまの中身
 * @typedef {{ set: (content: Pinned | null) => void }} PinnedHandle set は、中身を置き換える（null なら消す）
 * @typedef {{ title: string, body: string, ok: string, cancel: string, answered: (agreed: boolean) => void }} Question 問いの窓の中身。ok と cancel は、口の名前
 * @typedef {object} Notifier 知らせと許可を扱うポート
 * @property {(notice: Notice) => void} alert いま知らせる
 * @property {(text: string, spoken?: string) => void} tell 画面の中だけで知らせる（トーストと、読み上げ。端末の通知にはしない）。spoken は、読み上げる文が出す文と違う時の、その文
 * @property {(question: Question) => { close: () => void }} question
 *   画面の外で起きたことについて問う確かめの窓を開く（本家の os.confirm の type: 'warning'。題は読み上げにも伝える）。実行する口か、やめる口（Esc と窓の外の押下も）で、1 回だけ answered を呼ぶ。
 *   close は、答えを返さずに閉じる（問いが、要らなくなった）
 * @property {(message: string) => void} fail 誤りの窓を出す（本家の os.alert の type: 'error'。問いに答えて始めた操作が、失敗した時）
 * @property {() => boolean} askable 通知の許可を、これから求められるか（通知が在り、まだ答えていない）
 * @property {(reason: string) => Promise<void>} ask
 *   許可を求める（askable でなければ、何もしない）。利用者の操作の中で、ほかの待ちより前に呼ぶ。答えまで、わけの文の窓を出す。断られても、失敗しても、解決する
 * @property {(group: string, name: string, act: (action: string) => void) => PinnedHandle} pin
 *   出し続ける通知の口を 1 つ用意する。group は持ち主、name は、ほかの口と分ける名前。ボタンが押されたら、act に、そのボタンの action を渡す
 */

/** ホストが配っている、通知の小さい絵（本家のお知らせと同じ） */
const BADGE = '/static-assets/tabler-badges/bell.png'
/** 通知の data の種類と、生きているタブを確かめる口の名前（notification-sw.js と同じ文字） */
const TYPE = 'honiplug:notification'
/** 出し続ける通知の、続けて変わった分をまとめる長さ */
const SETTLE_IN_MS = 800
/** ほかのタブの返事を待つ長さ */
const ROLL_CALL_IN_MS = 1_500
/**
 * 通知の Service Worker の場所。範囲は、その場所（束ねる道具が、このモジュールと別の directory へ移しても、合う）。
 * NOTE: `?no-inline` は、Vite への印。無いと、小さい file は data: の URL に替えられ、登録できない。
 * NOTE: 使う時に作る。読み込んだ時に作ると、import.meta.url の無い束（iife）で、このモジュールごと読み込めない
 */
const workerUrl = () => new URL('./notification-sw.js?no-inline', import.meta.url)
/** このタブ（文書）の印 */
const TAB = Math.random().toString(36).slice(2, 12)

/** @returns {typeof Notification | null} 端末の通知。無い端末では null */
const notifications = () => ('Notification' in window ? window.Notification : null)

/** @returns {boolean} ボタンの付いた通知を出せるか（ブラウザーの名前ではなく、機能で判断する） */
function supportsActions() {
  const notification = /** @type {(typeof Notification & { maxActions?: number }) | null} */ (notifications())
  return notification !== null && workers() !== null && 'actions' in notification.prototype && (notification.maxActions ?? 0) > 0
}

/** @returns {ServiceWorkerContainer | null} Service Worker を使えるときだけ。サンドボックスの iframe などでは、読んだだけで例外になる */
function workers() {
  try {
    return 'serviceWorker' in navigator ? navigator.serviceWorker ?? null : null
  } catch {
    return null
  }
}

/** @param {string} text 画面に出して（見るためだけのトースト）、読み上げにも伝える @param {string} [spoken] 読み上げる文が、出す文と違う時の、その文 */
function tell(text, spoken = text) {
  showToast(text)
  announce(spoken)
}

/** @type {Promise<ServiceWorkerRegistration | null> | null} */
let registering = null

/** @returns {Promise<ServiceWorkerRegistration | null>} ライブラリの Service Worker の登録（動き始めるまで待つ）。使えなければ null（次に、やり直す） */
function libraryWorker() {
  const container = workers()
  if (container === null) return Promise.resolve(null)
  registering ??= (async () => {
    try {
      const registered = await container.register(workerUrl())
      // register が何もしない所（登録を止めている文書）では、無いものとして扱う
      if (registered === undefined) return null
      await active(registered)
      return registered
    } catch {
      registering = null
      return null
    }
  })()
  return registering
}

/** @param {ServiceWorkerRegistration} registered @returns {Promise<void>} 動き始めると解決する（showNotification は、動いている登録にしか出せない） @throws 入れられなかったとき */
function active(registered) {
  const worker = registered.installing ?? registered.waiting
  if (registered.active !== null || worker === null) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const check = () => {
      if (worker.state === 'activated') resolve()
      else if (worker.state === 'redundant') reject(new Error('Service Worker を入れられません'))
    }
    worker.addEventListener('statechange', check)
    check()
  })
}

/** @returns {Promise<ServiceWorkerRegistration | null>} 前に登録した、ライブラリの Service Worker（新しくは、登録しない） */
async function registered() {
  const container = workers()
  const scope = new URL('./', workerUrl()).href
  const found = await container?.getRegistration(scope)
  return found?.scope === scope ? found : null
}

/**
 * 出し続ける通知 1 つ。
 * @param {string} name ほかの口と分ける名前
 * @param {(action: string) => void} act ボタンが押された
 * @param {() => { userId?: string }} owner 通知に添える、このタブの利用者
 * @returns {PinnedHandle & { ring: (title: string) => Promise<boolean> }} ring は、出ていれば、見出しを替えて鳴らす（鳴らせたか）
 */
function pinnedNotification(name, act, owner) {
  const prefix = `honiplug:pinned:${name}:`
  const tag = `${prefix}${TAB}`
  /** @type {Pinned | null} 出したい中身 */
  let wanted = null
  /** @type {Pinned | null} 出している中身（鳴らすときに、同じ中身で出し直す） */
  let shown = null
  /** 直近に受けた中身（同じ中身では、出し直さない） */
  let heard = 'null'
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  const enabled = () => supportsActions() && notifications()?.permission === 'granted'

  /** @param {ServiceWorkerRegistration} registration @param {Pinned} content @param {boolean} alert 音や振動で知らせるか */
  const show = async (registration, { title, body, icon, url, actions }, alert) => {
    /** @type {NotificationOptions & { renotify: boolean, actions: Pinned['actions'] }} */
    const options = {
      body, ...(icon === undefined ? {} : { icon }), badge: BADGE, tag, silent: !alert, renotify: alert, actions,
      data: { type: TYPE, tabId: TAB, keep: true, ...owner(), ...(url === undefined ? {} : { url }) },
    }
    await registration.showNotification(title, options)
  }
  const close = async () => {
    shown = null
    const registration = await registered()
    for (const found of (await registration?.getNotifications({ tag })) ?? []) found.close()
  }
  const apply = async () => {
    if (!enabled()) return
    if (wanted === null) {
      await close()
      return
    }
    const content = wanted
    const registration = await libraryWorker()
    if (registration === null) return
    await show(registration, content, false)
    shown = content
  }

  const container = workers()
  if (container !== null && supportsActions()) {
    container.addEventListener('message', (event) => {
      const data = /** @type {{ type?: unknown, tabId?: unknown, action?: unknown } | null} */ (event.data)
      if (data?.type === TYPE && data.tabId === TAB && typeof data.action === 'string') act(data.action)
    })
    container.startMessages()
    // NOTE: 消せなくても、ページは閉じる。残った分は、次に開いたタブが消す
    window.addEventListener('pagehide', () => { close().catch(() => {}) })
    // ほかのタブからの「生きている？」に答え、落ちたタブが残した通知を消す（答えるタブの分は、残す）
    const channel = new BroadcastChannel(TYPE)
    /** @type {Set<string>} 答えたタブの印 */
    const alive = new Set()
    channel.addEventListener('message', (event) => {
      const data = /** @type {{ ping?: unknown, pong?: unknown }} */ (event.data)
      if (data.ping === name) channel.postMessage({ pong: TAB })
      else if (typeof data.pong === 'string') alive.add(data.pong)
    })
    void (async () => {
      const registration = await registered()
      const others = ((await registration?.getNotifications()) ?? []).filter((found) => found.tag.startsWith(prefix) && found.tag !== tag)
      if (others.length === 0) return
      channel.postMessage({ ping: name })
      await new Promise((resolve) => { setTimeout(resolve, ROLL_CALL_IN_MS) })
      for (const found of others) if (!alive.has(found.tag.slice(prefix.length))) found.close()
    })().catch(() => {})
  }

  return {
    set: (content) => {
      const given = JSON.stringify(content)
      if (given === heard) return
      heard = given
      wanted = content
      if (timer !== null) clearTimeout(timer)
      // NOTE: 出せなくても、ほかは動かす（通知は、添え物）
      timer = setTimeout(() => { apply().catch(() => {}) }, SETTLE_IN_MS)
    },
    ring: async (title) => {
      if (shown === null || !enabled()) return false
      const registration = await libraryWorker()
      if (registration === null) return false
      try {
        await show(registration, { ...shown, title }, true)
      } catch {
        return false
      }
      // 中身が次に変わるまで、知らせの見出しのまま（本家の画面も、状態が変わるまで、戻さない）
      return true
    },
  }
}

/**
 * Misskey の知らせのポートを作る。
 * @param {(path: string) => void} navigate ホストの、クライアントの中の経路へ移る口
 * @param {() => string | null} [userId] このタブの利用者の id。通知に添えて、本文の押下で、同じ利用者のタブを前に出す（notification-sw.js）
 * @returns {Notifier}
 */
export function misskeyNotifications(navigate, userId = () => null) {
  /** @param {string} url 同じ origin の行き先へ移る */
  const go = (url) => {
    const target = new URL(url, location.origin)
    if (target.origin === location.origin) navigate(`${target.pathname}${target.search}${target.hash}`)
  }
  let listening = false
  /** Service Worker から届く、押されたことの知らせを受け始める（1 度だけ） */
  const listen = () => {
    const container = workers()
    if (listening || container === null) return
    listening = true
    container.addEventListener('message', (event) => {
      const data = /** @type {{ type?: unknown, url?: unknown, who?: unknown } | null} */ (event.data)
      if (data?.type !== TYPE) return
      // Service Worker が、このタブの利用者を聞く（通知を出した利用者のタブを選ぶため）
      if (data.who === true) event.ports[0]?.postMessage({ userId: userId() })
      else if (typeof data.url === 'string') go(data.url)
    })
    container.startMessages()
  }
  // 通知を出す前（前に開いたタブが出した通知の押下）にも、聞かれたら答える
  listen()

  /** @returns {{ userId?: string }} 通知の data に添える、このタブの利用者（分からなければ、何も添えない） */
  const owner = () => {
    const id = userId()
    return id === null ? {} : { userId: id }
  }

  /** @type {Map<string, Set<(title: string) => Promise<boolean>>>} 持ち主から、その出し続ける通知を鳴らす口へ */
  const ringers = new Map()

  /** @param {Notice} notice */
  const alert = async ({ tag, group, title, body, icon, url }) => {
    const text = `${title} ${body}`
    const notification = notifications()
    const looking = document.visibilityState === 'visible' && document.hasFocus()
    if (looking || notification === null || notification.permission !== 'granted') {
      tell(text)
      return
    }
    // 出し続ける通知が出ていれば、それを鳴らして知らせる（通知を 2 件にしない）
    for (const ring of ringers.get(group) ?? []) if (await ring(text)) return

    /** @type {NotificationOptions & { renotify: boolean }} 同じ印でも、鳴らし直す */
    const options = {
      body, ...(icon === undefined ? {} : { icon }), badge: BADGE, tag, renotify: true,
      data: { type: TYPE, ...owner(), ...(url === undefined ? {} : { url }) },
    }
    try {
      const found = await libraryWorker()
      if (found !== null) {
        await found.showNotification(title, options)
        return
      }
      const shown = new notification(title, options)
      shown.addEventListener('click', () => {
        window.focus()
        if (url !== undefined) go(url)
        shown.close()
      })
    } catch {
      showToast(text)
    }
  }

  const askable = () => notifications()?.permission === 'default'

  return {
    // NOTE: 呼ぶ側は待たない。出せなかったときは、中でトーストにする
    alert: (notice) => { void alert(notice) },
    tell,
    question: ({ title, body, ok, cancel, answered }) => {
      announce(title)
      const window = windows().confirm({ title, text: body, ok, cancel })
      // null は、答えを返さずに閉じた
      void window.answered.then((agreed) => { if (agreed !== null) answered(agreed) })
      return { close: window.close }
    },
    fail: (message) => { windows().alert({ text: message }) },
    askable,
    pin: (group, name, act) => {
      const pinned = pinnedNotification(name, act, owner)
      const known = ringers.get(group) ?? new Set()
      ringers.set(group, known.add(pinned.ring))
      return { set: pinned.set }
    },
    ask: async (reason) => {
      const notification = notifications()
      if (notification === null || !askable()) return
      // 利用者の操作の中で求めるため、ほかの何より先に呼ぶ
      const answered = notification.requestPermission()
      const waiting = windows().waiting({ label: reason, text: reason })
      try {
        await answered
      } catch {
        // 断られた・求められない端末。知らせは、画面を見ているときだけになる
      }
      waiting.close()
    },
  }
}
